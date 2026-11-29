import asyncio
import json
import re
import shutil
import tempfile
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.parse import urldefrag, urlsplit
from uuid import UUID

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

from .sensor_bridge import (
    BridgeError,
    BridgeFinished,
    NodeSensorBridge,
    cookie_header_records,
)


ROOT = Path(__file__).resolve().parents[1]
SERVER_DIR = Path(__file__).resolve().parent
TEMPLATE_PATH = ROOT / "config" / "js" / "temp_click.js"
SOURCE_HTML_PATH = Path("/Users/mitty/workplace/Frontend/sensor/core/source.html")
USER_AGENT_CONFIG_PATH = ROOT / "config" / "js" / "env" / "user_agent.json"
BRIDGE_PATH = SERVER_DIR / "sensor_bridge.cjs"
NODE_PATH = Path("/Users/mitty/.nvm/versions/node/v17.9.1/bin/node")


class SensorRequestError(ValueError):
    pass


class SessionConflict(RuntimeError):
    pass


class SensorRequest(BaseModel):
    request_id: UUID
    index: int

    # index=1 时用于初始化；cookie 每次请求都必须提供。
    js_code: str | None = None
    href: str | None = None
    js_file_url: str | None = None
    cookie: str | None = None
    user_agent: str | None = None


def _json_literal(value):
    return json.dumps(value, ensure_ascii=False)


def _replace_quoted_placeholder(template, placeholder, value):
    encoded = _json_literal(value)
    rendered = template.replace(f'"{placeholder}"', encoded)
    rendered = rendered.replace(f"'{placeholder}'", encoded)
    return rendered


def _user_agent_profile_key(user_agent):
    profiles = json.loads(USER_AGENT_CONFIG_PATH.read_text(encoding="utf-8"))
    match = re.search(r"(?:Chrome|Chromium)/(\d+)", user_agent)
    if match and match.group(1) in profiles:
        return match.group(1)
    return "158" if "158" in profiles else next(iter(profiles))


def render_target_js(
    *,
    js_code,
    href,
    js_file_url,
    user_agent,
    template=None,
    source_html=None,
):
    """Render one isolated target script without mutating shared JS assets."""
    if template is None:
        template = TEMPLATE_PATH.read_text(encoding="utf-8")
    if source_html is None:
        source_html = SOURCE_HTML_PATH.read_text(encoding="utf-8")
    for placeholder in (
        "占位符source",
        "占位符href",
        "占位符js_file_url",
        "占位符js_code",
    ):
        if placeholder not in template:
            raise ValueError(f"sensor template is missing {placeholder}")
    if template.count("占位符js_code") != 1:
        raise ValueError("sensor template must contain one js_code placeholder")

    rendered = template.replace("占位符source", _json_literal(source_html))
    rendered = _replace_quoted_placeholder(rendered, "占位符href", href)
    rendered = _replace_quoted_placeholder(
        rendered, "占位符js_file_url", js_file_url
    )
    rendered, bridge_replacements = re.subn(
        r"const sensorBridgePath\s*=\s*path\.join\(jsDIR,\s*['\"]sensor_bridge\.cjs['\"]\s*\);",
        f"const sensorBridgePath = {_json_literal(str(BRIDGE_PATH))};",
        rendered,
        count=1,
    )
    if bridge_replacements != 1:
        raise ValueError("sensor template is missing sensorBridgePath")

    profile_key = _user_agent_profile_key(user_agent)
    rendered = rendered.replace(
        'userAgentObject["158"]', f'userAgentObject[{_json_literal(profile_key)}]'
    )
    profile_override = "\n".join(
        [
            f"const requestedUserAgent = {_json_literal(user_agent)};",
            f"const requestedUserAgentProfile = userAgentObject[{_json_literal(profile_key)}];",
            "if (requestedUserAgentProfile) {",
            "    requestedUserAgentProfile.userAgent = requestedUserAgent;",
            "    requestedUserAgentProfile.appVersion = requestedUserAgent.replace(/^Mozilla\\//, '');",
            "}",
        ]
    )
    rendered, profile_replacements = re.subn(
        r"(const userAgentObject\s*=\s*[^;]+;)",
        lambda match: match.group(1) + "\n" + profile_override,
        rendered,
        count=1,
    )
    if profile_replacements != 1:
        raise ValueError("sensor template is missing userAgentObject")
    rendered = rendered.replace("占位符js_code", js_code, 1)
    return rendered


def _valid_http_url(value):
    try:
        parsed = urlsplit(value)
    except (TypeError, ValueError):
        return False
    return parsed.scheme in ("http", "https") and bool(parsed.hostname)


def validate_sensor_request(request):
    if request.index < 1:
        raise SensorRequestError("index must start at 1")
    if request.cookie is None:
        raise SensorRequestError("cookie is required on every request")
    if request.index == 1:
        for field in ("js_code", "href", "js_file_url", "user_agent"):
            if not getattr(request, field):
                raise SensorRequestError(f"{field} is required when index=1")
        if not _valid_http_url(request.href):
            raise SensorRequestError("href must be an absolute HTTP(S) URL")
        if not _valid_http_url(request.js_file_url):
            raise SensorRequestError(
                "js_file_url must be an absolute HTTP(S) URL"
            )


class SensorSession:
    def __init__(self, request, bridge_factory):
        self.request_id = request.request_id
        self.next_index = 1
        self.href = request.href
        self.js_file_url = request.js_file_url
        self.bridge_factory = bridge_factory
        self.lock = asyncio.Lock()
        self.bridge = None
        self.closed = False
        self.runtime_dir = Path(
            tempfile.mkdtemp(
                prefix=f"sensor-{self.request_id}-", dir=SERVER_DIR
            )
        )
        self.target_path = self.runtime_dir / "target.cjs"
        try:
            rendered = render_target_js(
                js_code=request.js_code,
                href=request.href,
                js_file_url=request.js_file_url,
                user_agent=request.user_agent,
            )
            self.target_path.write_text(rendered, encoding="utf-8")
        except BaseException:
            shutil.rmtree(self.runtime_dir, ignore_errors=True)
            raise

    def _start_bridge(self, cookies):
        try:
            self.bridge = self.bridge_factory(
                NODE_PATH,
                BRIDGE_PATH,
                self.target_path,
                self.href,
                cookies,
                timeout=60,
            )
        except OSError as exc:
            raise BridgeError("Unable to start Node sensor process") from exc
        return self.bridge

    def _parse_sensor(self, message):
        if message.get("method") != "POST":
            raise BridgeError("Node produced a non-POST sensor request")
        if urldefrag(message.get("url", ""))[0] != urldefrag(
            self.js_file_url
        )[0]:
            raise BridgeError("Node produced an unexpected sensor URL")
        try:
            payload = json.loads(message["body"])
        except (KeyError, TypeError, json.JSONDecodeError) as exc:
            raise BridgeError("Node produced an invalid sensor body") from exc
        if not isinstance(payload, dict):
            raise BridgeError("Node sensor body must be a JSON object")
        sensor_data = payload.get("sensor_data")
        if not isinstance(sensor_data, str) or not sensor_data:
            raise BridgeError("Node sensor body is missing sensor_data")
        return sensor_data

    def next_sensor(self, index, cookie_header):
        if self.closed:
            raise SessionConflict("request_id session is closed")
        if index != self.next_index:
            raise SessionConflict(
                f"expected index {self.next_index}, received {index}"
            )
        cookies = cookie_header_records(cookie_header, self.href)
        if self.bridge is None:
            message = self._start_bridge(cookies).next_request()
        else:
            try:
                message = self.bridge.next_request(cookies)
            except BridgeFinished:
                self.bridge.close()
                self.bridge = None
                message = self._start_bridge(cookies).next_request()
        sensor_data = self._parse_sensor(message)
        self.next_index += 1
        return sensor_data

    def close(self):
        if self.closed:
            return
        self.closed = True
        if self.bridge is not None:
            self.bridge.close()
            self.bridge = None
        shutil.rmtree(self.runtime_dir, ignore_errors=True)


class SessionRegistry:
    def __init__(self, bridge_factory=NodeSensorBridge):
        self.bridge_factory = bridge_factory
        self._sessions = {}
        self._lock = asyncio.Lock()

    @property
    def session_count(self):
        return len(self._sessions)

    async def _resolve_session(self, request):
        async with self._lock:
            session = self._sessions.get(request.request_id)
            if request.index == 1:
                if session is not None:
                    raise SessionConflict("request_id already exists")
                try:
                    session = SensorSession(request, self.bridge_factory)
                except ValueError as exc:
                    raise SensorRequestError(str(exc)) from exc
                self._sessions[request.request_id] = session
                return session
            if session is None:
                raise SessionConflict("unknown request_id; start with index=1")
            return session

    async def _discard(self, request_id, session):
        async with self._lock:
            if self._sessions.get(request_id) is session:
                self._sessions.pop(request_id, None)
        await asyncio.to_thread(session.close)

    async def generate(self, request):
        validate_sensor_request(request)
        session = await self._resolve_session(request)
        async with session.lock:
            operation = asyncio.create_task(
                asyncio.to_thread(
                    self._capture_next_sensor,
                    session,
                    request.index,
                    request.cookie,
                )
            )
            try:
                succeeded, result = await asyncio.shield(operation)
                if not succeeded:
                    raise result
                return result
            except asyncio.CancelledError:
                await self._discard(request.request_id, session)
                await asyncio.gather(operation, return_exceptions=True)
                raise
            except SessionConflict:
                raise
            except ValueError as exc:
                await self._discard(request.request_id, session)
                raise SensorRequestError(str(exc)) from exc
            except BridgeError:
                await self._discard(request.request_id, session)
                raise

    @staticmethod
    def _capture_next_sensor(session, index, cookie):
        try:
            return True, session.next_sensor(index, cookie)
        except Exception as exc:
            return False, exc

    async def close_all(self):
        async with self._lock:
            sessions = list(self._sessions.values())
            self._sessions.clear()
        if sessions:
            await asyncio.gather(
                *(asyncio.to_thread(session.close) for session in sessions)
            )


_registry = SessionRegistry()


@asynccontextmanager
async def lifespan(_app):
    try:
        yield
    finally:
        await _registry.close_all()


app = FastAPI(lifespan=lifespan)


@app.post("/sensor-data")
async def get_sensor_data(request: SensorRequest) -> dict[str, str]:
    try:
        sensor_data = await _registry.generate(request)
    except SensorRequestError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except SessionConflict as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except BridgeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    return {"sensor_data": sensor_data}
