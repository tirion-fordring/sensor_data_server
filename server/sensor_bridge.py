"""Persistent, pausable JSONL bridge between Python and one Node worker."""

import json
import os
import queue
import subprocess
import threading
from pathlib import Path
from urllib.parse import urlsplit


MAX_LINE = 8 * 1024 * 1024
_MISSING = object()


class BridgeError(RuntimeError):
    pass


class BridgeFinished(BridgeError):
    def __init__(self, result):
        super().__init__("Node sensor round finished")
        self.result = result


def cookie_header_records(cookie_header, document_url):
    """Convert a complete Cookie header into a document-scoped snapshot."""
    parsed = urlsplit(document_url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise ValueError("document_url must be an absolute HTTP(S) URL")
    records = []
    for part in str(cookie_header).split(";"):
        part = part.strip()
        if not part:
            continue
        name, separator, value = part.partition("=")
        name = name.strip()
        if not separator or not name:
            raise ValueError("cookie must be a valid Cookie header")
        records.append(
            {
                "name": name,
                "value": value.strip(),
                "domain": parsed.hostname,
                "path": "/",
                "hostOnly": True,
                "secure": parsed.scheme == "https",
                "expires": None,
                "httpOnly": False,
                "sameSite": None,
            }
        )
    return records


class NodeSensorBridge:
    """Keep Node paused on each outgoing XHR until the next API call resumes it."""

    def __init__(
        self,
        node,
        controller,
        target,
        document_url,
        cookies,
        timeout=60,
    ):
        if timeout <= 0:
            raise ValueError("timeout must be positive")
        if not isinstance(cookies, list):
            raise ValueError("cookies must be a list")
        self.timeout = timeout
        self._messages = queue.Queue()
        self._closed = False
        self._ready = False
        self._pending_seq = None
        self._count = 0

        node_env = os.environ.copy()
        node_env.update(
            {
                "LANG": "zh_CN.UTF-8",
                "LC_ALL": "zh_CN.UTF-8",
                "TZ": "Asia/Shanghai",
            }
        )
        self.process = subprocess.Popen(
            [str(node), "--no-warnings", str(controller), str(target)],
            cwd=str(Path(target).resolve().parent),
            env=node_env,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        self._reader = threading.Thread(target=self._read, daemon=True)
        self._drainer = threading.Thread(target=self._drain_errors, daemon=True)
        self._reader.start()
        self._drainer.start()
        try:
            self._write(
                {
                    "type": "init",
                    "protocol": 2,
                    "documentUrl": document_url,
                    "cookies": cookies,
                }
            )
        except BaseException:
            self.close()
            raise

    def _read(self):
        try:
            while True:
                raw = self.process.stdout.readline(MAX_LINE + 1)
                if not raw:
                    break
                if len(raw) > MAX_LINE or not raw.endswith(b"\n"):
                    raise BridgeError("Invalid or oversized Node frame")
                value = json.loads(raw)
                if not isinstance(value, dict):
                    raise BridgeError("Node frame must be an object")
                self._messages.put(value)
        except Exception:
            self._messages.put({"type": "error", "code": "PROTOCOL_READ_ERROR"})
        finally:
            self._messages.put({"type": "eof"})

    def _drain_errors(self):
        # Drain continuously so a noisy target script cannot deadlock the pipe.
        while self.process.stderr.read(4096):
            pass

    def _write(self, message):
        raw = (
            json.dumps(
                message,
                ensure_ascii=False,
                separators=(",", ":"),
                allow_nan=False,
            )
            + "\n"
        ).encode()
        if len(raw) > MAX_LINE:
            raise BridgeError("Outgoing frame too large")
        try:
            self.process.stdin.write(raw)
            self.process.stdin.flush()
        except (BrokenPipeError, OSError, ValueError) as exc:
            raise BridgeError("Node input pipe closed") from exc

    def _next_message(self):
        try:
            return self._messages.get(timeout=self.timeout)
        except queue.Empty:
            raise BridgeError("Timed out waiting for Node to generate sensor_data") from None

    def next_request(self, cookies=_MISSING):
        """Return one Node request; a later call resumes it with fresh cookies."""
        if self._closed:
            raise BridgeError("Node bridge is closed")
        if self._pending_seq is not None:
            if cookies is _MISSING or cookies is None:
                raise ValueError("fresh cookies are required to resume Node")
            if not isinstance(cookies, list):
                raise ValueError("cookies must be a list")
            pending_seq = self._pending_seq
            self._write(
                {"type": "resume", "seq": pending_seq, "cookies": cookies}
            )
            self._pending_seq = None
        elif cookies is not _MISSING:
            raise ValueError("there is no pending Node request to resume")

        while True:
            item = self._next_message()
            kind = item.get("type")
            if kind == "ready":
                if self._ready or item.get("pid") != self.process.pid:
                    raise BridgeError("Unexpected Node initialization")
                self._ready = True
            elif kind == "request":
                expected_seq = self._count + 1
                if (
                    not self._ready
                    or self._pending_seq is not None
                    or item.get("seq") != expected_seq
                    or item.get("pid") != self.process.pid
                ):
                    raise BridgeError("Node request sequence mismatch")
                self._count = expected_seq
                self._pending_seq = expected_seq
                return item
            elif kind == "done":
                if self._pending_seq is not None or item.get("count") != self._count:
                    raise BridgeError("Node finished with incomplete state")
                try:
                    status = self.process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    raise BridgeError("Node did not exit after done") from None
                if status:
                    raise BridgeError("Node exited unsuccessfully")
                raise BridgeFinished(item)
            elif kind == "error":
                code = str(item.get("code", "UNKNOWN"))[:80]
                raise BridgeError("Node bridge failed: " + code)
            else:
                raise BridgeError("Node closed before producing sensor_data")

    def close(self):
        if self._closed:
            return
        self._closed = True
        if self.process.poll() is None:
            try:
                self._write({"type": "abort"})
            except BridgeError:
                pass
            self.process.terminate()
            try:
                self.process.wait(timeout=3)
            except subprocess.TimeoutExpired:
                self.process.kill()
                self.process.wait(timeout=3)
        for stream in (
            self.process.stdin,
            self.process.stdout,
            self.process.stderr,
        ):
            if stream:
                stream.close()
        self._reader.join(timeout=1)
        self._drainer.join(timeout=1)

    def __enter__(self):
        return self

    def __exit__(self, *_exc):
        self.close()
