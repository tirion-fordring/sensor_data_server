# SecCPT 428 Handling Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (\`- [ ]\`) syntax for tracking.

**Goal:** Implement \`Akamai.sec_cpt(response)\` so a 428 challenge is submitted to MeshPrivacy, its result is merged into the active cookie jar, and the original login request is retried exactly once.

**Architecture:** Keep challenge solving and login transport separate. \`sec_cpt()\` extracts the challenge, performs the MeshPrivacy submit/poll protocol, and updates \`self.cookies\`; \`get_data()\` owns the target request and performs one bounded retry after solving.

**Tech Stack:** Python 3.14, \`requests\`, \`requests-go\`, \`unittest\`, \`unittest.mock\`.

---

## File map

- Modify \`process/akamai.py\`: add the MeshPrivacy client flow and bounded login retry.
- Create \`tests/__init__.py\`: make tests importable by \`unittest\`.
- Create \`tests/test_akamai_sec_cpt.py\`: deterministic unit coverage with no real MeshPrivacy calls.

The repository has pre-existing staged and unstaged changes in \`process/akamai.py\`. Preserve that index state and leave implementation uncommitted unless the user explicitly asks to commit the combined file.

### Task 1: Successful SecCPT submit, poll, and cookie merge

**Files:**
- Modify: \`process/akamai.py:1-20,693-696\`
- Create: \`tests/__init__.py\`
- Create: \`tests/test_akamai_sec_cpt.py\`

- [ ] **Step 1: Write the failing success-path tests**

Create a fake response, instantiate \`Akamai\` without invoking its networked constructor, and cover header extraction, polling, returned cookies, and a token-only result:

~~~python
import unittest
from unittest.mock import patch

from requests.cookies import RequestsCookieJar

from process.akamai import Akamai


class FakeResponse:
    def __init__(
        self,
        *,
        status_code=200,
        headers=None,
        payload=None,
        text="",
        url="https://event.thaiticketmajor.com/inc/check_user_signin.php",
    ):
        self.status_code = status_code
        self.headers = headers or {}
        self._payload = payload
        self.text = text
        self.url = url

    def json(self):
        if isinstance(self._payload, Exception):
            raise self._payload
        return self._payload


class SecCptTests(unittest.TestCase):
    def make_akamai(self):
        akamai = Akamai.__new__(Akamai)
        akamai.cookies = RequestsCookieJar()
        return akamai

    @patch("process.akamai.time.sleep")
    @patch("process.akamai.requests.get")
    @patch("process.akamai.requests.post")
    def test_submits_header_challenge_and_merges_returned_cookies(self, post, get, sleep):
        post.return_value = FakeResponse(payload={"task_id": "task-1"})
        get.side_effect = [
            FakeResponse(payload={"status": "processing"}),
            FakeResponse(
                payload={
                    "status": "completed",
                    "cookies": {"sec_cpt": "cookie-value", "bm_sz": "bm-value"},
                }
            ),
        ]
        akamai = self.make_akamai()
        challenge_response = FakeResponse(
            headers={"Sec-Cpt-Challenge": "challenge-value"}
        )

        result = akamai.sec_cpt(challenge_response, poll_interval=0)

        self.assertEqual(result["status"], "completed")
        self.assertEqual(akamai.cookies.get("sec_cpt"), "cookie-value")
        self.assertEqual(akamai.cookies.get("bm_sz"), "bm-value")
        payload = post.call_args.kwargs["json"]
        self.assertEqual(payload["service"], "sec_cpt")
        self.assertEqual(payload["challenge"], "challenge-value")
        self.assertEqual(payload["url"], challenge_response.url)
        self.assertIn("X-API-Key", post.call_args.kwargs["headers"])
        self.assertEqual(get.call_count, 2)
        sleep.assert_called_once_with(0)

    @patch("process.akamai.requests.get")
    @patch("process.akamai.requests.post")
    def test_creates_sec_cpt_cookie_from_token_only_result(self, post, get):
        post.return_value = FakeResponse(payload={"task_id": "task-2"})
        get.return_value = FakeResponse(
            payload={"status": "completed", "sec_cpt_token": "token-value"}
        )
        akamai = self.make_akamai()

        akamai.sec_cpt(FakeResponse(payload={"challenge": "json-challenge"}))

        cookie = next(cookie for cookie in akamai.cookies if cookie.name == "sec_cpt")
        self.assertEqual(cookie.value, "token-value")
        self.assertEqual(cookie.domain, "event.thaiticketmajor.com")
        self.assertEqual(cookie.path, "/")
~~~

- [ ] **Step 2: Run the focused tests and verify RED**

Run:

~~~bash
python -m unittest \
  tests.test_akamai_sec_cpt.SecCptTests.test_submits_header_challenge_and_merges_returned_cookies \
  tests.test_akamai_sec_cpt.SecCptTests.test_creates_sec_cpt_cookie_from_token_only_result -v
~~~

Expected: both tests fail because \`sec_cpt()\` does not accept a challenge response or perform HTTP work.

- [ ] **Step 3: Implement the minimal success path**

Add \`import requests\`. Change the signature to \`def sec_cpt(self, response, *, timeout=120, poll_interval=1):\`, retain the existing hard-coded \`key\` assignment unchanged as its first statement, then add:

~~~python
        headers = {str(name).lower(): value for name, value in response.headers.items()}
        challenge = headers.get("sec-cpt-challenge")
        if not challenge:
            challenge = next(
                (
                    value
                    for name, value in headers.items()
                    if (
                        name.startswith("sec-cpt")
                        and ("challenge" in name or name == "sec-cpt")
                    )
                    or name == "x-akamai-sitekey"
                ),
                None,
            )

        body = None
        try:
            body = response.json()
        except (TypeError, ValueError):
            pass
        if not challenge and isinstance(body, dict):
            for name in ("challenge", "sec_cpt_challenge", "sec-cpt-challenge"):
                value = body.get(name)
                if isinstance(value, str) and value.strip():
                    challenge = value.strip()
                    break
        if not challenge:
            response_text = str(getattr(response, "text", "")).strip()
            challenge = response_text or None
        if not challenge:
            raise RuntimeError("428 响应中没有可提交的 SecCPT challenge")

        target_url = getattr(response, "url", "") or self.href
        api_headers = {"Content-Type": "application/json", "X-API-Key": key}
        submit_response = requests.post(
            "https://api.meshprivacy.com/v1/tasks/submit",
            headers=api_headers,
            json={
                "service": "sec_cpt",
                "challenge": challenge,
                "url": target_url,
                "user_agent": USER_AGENT,
            },
            timeout=20,
        )
        if not 200 <= submit_response.status_code < 300:
            detail = str(submit_response.text).strip()[:300]
            raise RuntimeError(
                f"MeshPrivacy 提交失败：HTTP {submit_response.status_code}: {detail}"
            )
        try:
            submit_result = submit_response.json()
        except (TypeError, ValueError) as exc:
            raise RuntimeError("MeshPrivacy 提交响应不是有效 JSON") from exc
        task_id = (
            submit_result.get("task_id")
            if isinstance(submit_result, dict)
            else None
        )
        if not task_id:
            raise RuntimeError("MeshPrivacy 提交响应缺少 task_id")

        deadline = time.monotonic() + timeout
        while True:
            result_response = requests.get(
                f"https://api.meshprivacy.com/v1/tasks/result/{task_id}",
                headers={"X-API-Key": key},
                timeout=20,
            )
            if not 200 <= result_response.status_code < 300:
                detail = str(result_response.text).strip()[:300]
                raise RuntimeError(
                    f"MeshPrivacy 查询失败：HTTP {result_response.status_code}: {detail}"
                )
            try:
                result = result_response.json()
            except (TypeError, ValueError) as exc:
                raise RuntimeError("MeshPrivacy 查询响应不是有效 JSON") from exc
            if not isinstance(result, dict):
                raise RuntimeError("MeshPrivacy 查询响应必须是 JSON 对象")

            status = str(result.get("status", "")).lower()
            if result.get("cookies") or result.get("sec_cpt_token"):
                break
            if status in {"failed", "error", "cancelled", "canceled", "expired"}:
                detail = result.get("error") or result.get("message") or status
                raise RuntimeError(f"MeshPrivacy SecCPT 任务失败：{detail}")
            if time.monotonic() >= deadline:
                raise TimeoutError(
                    f"MeshPrivacy SecCPT 任务在 {timeout} 秒内未完成"
                )
            time.sleep(poll_interval)

        domain = urlsplit(target_url).hostname
        returned_cookies = result.get("cookies") or {}
        if not isinstance(returned_cookies, dict):
            raise RuntimeError("MeshPrivacy cookies 字段必须是 JSON 对象")
        for name, value in returned_cookies.items():
            if value is not None:
                self.cookies.set(str(name), str(value), domain=domain, path="/")

        token = result.get("sec_cpt_token")
        if token and "sec_cpt" not in returned_cookies:
            self.cookies.set("sec_cpt", str(token), domain=domain, path="/")
        if not returned_cookies and not token:
            raise RuntimeError(
                "MeshPrivacy 结果不包含 cookies 或 sec_cpt_token"
            )
        return result
~~~

- [ ] **Step 4: Re-run the focused tests and verify GREEN**

Run the command from Step 2. Expected: both tests pass and no network request occurs.

### Task 2: Challenge fallbacks and error handling

**Files:**
- Modify: \`tests/test_akamai_sec_cpt.py\`
- Modify: \`process/akamai.py:693-790\` only when a failing edge test proves a mismatch

- [ ] **Step 1: Add failing edge-case tests**

Add separate tests for raw-body fallback, empty challenge, missing task ID, service failure, and timeout:

~~~python
    @patch("process.akamai.requests.get")
    @patch("process.akamai.requests.post")
    def test_uses_raw_body_when_json_has_no_named_challenge(self, post, get):
        post.return_value = FakeResponse(payload={"task_id": "task-body"})
        get.return_value = FakeResponse(payload={"cookies": {"sec_cpt": "solved"}})
        akamai = self.make_akamai()
        response = FakeResponse(
            payload={"chlge_content_url": "/challenge"},
            text='{"chlge_content_url":"/challenge"}',
        )

        akamai.sec_cpt(response)

        self.assertEqual(
            post.call_args.kwargs["json"]["challenge"],
            response.text,
        )

    @patch("process.akamai.requests.post")
    def test_rejects_empty_challenge_response(self, post):
        akamai = self.make_akamai()
        with self.assertRaisesRegex(RuntimeError, "没有可提交"):
            akamai.sec_cpt(FakeResponse(payload={}, text=""))
        post.assert_not_called()

    @patch("process.akamai.requests.post")
    def test_rejects_submit_response_without_task_id(self, post):
        post.return_value = FakeResponse(payload={"status": "processing"})
        with self.assertRaisesRegex(RuntimeError, "缺少 task_id"):
            self.make_akamai().sec_cpt(
                FakeResponse(headers={"sec-cpt-challenge": "challenge"})
            )

    @patch("process.akamai.requests.get")
    @patch("process.akamai.requests.post")
    def test_reports_failed_task(self, post, get):
        post.return_value = FakeResponse(payload={"task_id": "failed-task"})
        get.return_value = FakeResponse(
            payload={"status": "failed", "message": "bad challenge"}
        )
        with self.assertRaisesRegex(RuntimeError, "bad challenge"):
            self.make_akamai().sec_cpt(
                FakeResponse(headers={"sec-cpt-challenge": "challenge"})
            )

    @patch("process.akamai.time.monotonic", side_effect=[10.0, 11.0])
    @patch("process.akamai.requests.get")
    @patch("process.akamai.requests.post")
    def test_times_out_pending_task(self, post, get, monotonic):
        post.return_value = FakeResponse(payload={"task_id": "slow-task"})
        get.return_value = FakeResponse(payload={"status": "processing"})
        with self.assertRaisesRegex(TimeoutError, "1 秒"):
            self.make_akamai().sec_cpt(
                FakeResponse(headers={"sec-cpt-challenge": "challenge"}),
                timeout=1,
                poll_interval=0,
            )
~~~

- [ ] **Step 2: Run all SecCPT tests and verify RED where behavior is missing**

~~~bash
python -m unittest tests.test_akamai_sec_cpt.SecCptTests -v
~~~

Expected: any mismatch fails with a specific assertion; no test reaches the network.

- [ ] **Step 3: Make only the correction demonstrated by each failing assertion**

Adjust only extraction, validation, or deadline logic. Do not add proxy configuration, a logging framework, repeated target retries, or unrelated refactoring.

- [ ] **Step 4: Re-run and verify GREEN**

Run the command from Step 2. Expected: all \`SecCptTests\` pass.

### Task 3: Retry the original login request once

**Files:**
- Modify: \`process/akamai.py:697-730\`
- Modify: \`tests/test_akamai_sec_cpt.py\`

- [ ] **Step 1: Write the failing retry-boundary tests**

~~~python
    @patch("builtins.print")
    @patch("process.akamai.requests_go.post")
    def test_get_data_solves_428_and_retries_once(self, post, _print):
        first = FakeResponse(status_code=428, text="challenge")
        second = FakeResponse(status_code=200, text="ok")
        post.side_effect = [first, second]
        akamai = self.make_akamai()
        akamai.tls = object()
        akamai.ttk = "ttk-value"
        with patch.object(akamai, "update_cookies") as update_cookies:
            with patch.object(akamai, "sec_cpt") as sec_cpt:
                result = akamai.get_data()

        self.assertIs(result, second)
        self.assertEqual(post.call_count, 2)
        sec_cpt.assert_called_once_with(first)
        self.assertEqual(update_cookies.call_count, 2)

    @patch("builtins.print")
    @patch("process.akamai.requests_go.post")
    def test_get_data_does_not_loop_when_retry_is_still_428(self, post, _print):
        post.side_effect = [
            FakeResponse(status_code=428, text="challenge-1"),
            FakeResponse(status_code=428, text="challenge-2"),
        ]
        akamai = self.make_akamai()
        akamai.tls = object()
        akamai.ttk = "ttk-value"
        with patch.object(akamai, "update_cookies"):
            with patch.object(akamai, "sec_cpt") as sec_cpt:
                result = akamai.get_data()

        self.assertEqual(result.status_code, 428)
        self.assertEqual(post.call_count, 2)
        sec_cpt.assert_called_once()
~~~

- [ ] **Step 2: Run the retry tests and verify RED**

~~~bash
python -m unittest \
  tests.test_akamai_sec_cpt.SecCptTests.test_get_data_solves_428_and_retries_once \
  tests.test_akamai_sec_cpt.SecCptTests.test_get_data_does_not_loop_when_retry_is_still_428 -v
~~~

Expected: failure because \`get_data()\` neither passes the 428 response nor returns a bounded retry result.

- [ ] **Step 3: Implement one bounded retry**

Replace the final send/428 block with:

~~~python
        def send_login_request():
            return requests_go.post(
                url,
                headers=headers,
                cookies=self.cookies,
                data=params,
                tls_config=self.tls,
            )

        response = send_login_request()
        print(response.status_code)
        print(response.text)
        self.update_cookies(response)
        if response.status_code == 428:
            self.sec_cpt(response)
            response = send_login_request()
            print(response.status_code)
            print(response.text)
            self.update_cookies(response)
        return response
~~~

- [ ] **Step 4: Re-run the retry tests and verify GREEN**

Run the command from Step 2. Expected: both pass and \`post.call_count\` is exactly two.

### Task 4: Full verification and secret-output check

**Files:**
- Verify: \`process/akamai.py\`
- Verify: \`tests/test_akamai_sec_cpt.py\`

- [ ] **Step 1: Run all Python tests**

~~~bash
python -m unittest discover -s tests -v
~~~

Expected: all tests pass with zero real HTTP calls.

- [ ] **Step 2: Compile modified Python files**

~~~bash
python -m py_compile process/akamai.py tests/test_akamai_sec_cpt.py
~~~

Expected: exit code 0 and no output.

- [ ] **Step 3: Check whitespace and scoped diff**

~~~bash
git diff --check -- process/akamai.py tests/test_akamai_sec_cpt.py
git diff -- process/akamai.py tests/test_akamai_sec_cpt.py
~~~

Expected: no whitespace errors; the new diff is limited to the import, \`sec_cpt()\`, bounded retry, and tests. Do not print the hard-coded Key in the final report.

- [ ] **Step 4: Preserve repository staging**

Run \`git status --short\` and confirm all pre-existing staged entries remain staged. Leave implementation uncommitted because committing \`process/akamai.py\` would also capture unrelated existing work in that file.
