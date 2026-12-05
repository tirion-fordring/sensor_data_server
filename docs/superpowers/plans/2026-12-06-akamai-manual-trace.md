# Akamai Manual Trace Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add `Akamai(manual=True)` so an interactive pywebview recording supplies the exact `first/full` replay data used by the sensor bridge.

**Architecture:** Extend the existing `_UiApi` with an optional completion callback and make the embedded page report a validated, successfully saved recording through it. Add a synchronous `record_trace()` wrapper that owns the GUI lifetime and returns the captured result, then make `Akamai` select either `record_trace()` or the existing `generate_trace()` before constructing the unchanged Bridge payload.

**Tech Stack:** Python 3, pywebview, embedded JavaScript, `unittest`/`unittest.mock`, existing `NodeSensorBridge` replay schema.

---

### Task 1: Return a completed GUI recording to Python

**Files:**
- Modify: `config/mouse_event/mousemove_new.py:1066-1145`
- Modify: `config/mouse_event/mousemove_new.py:1406-1411`
- Test: `config/mouse_event/mousemove_new.py:1880-1950`

- [ ] **Step 1: Write failing `_UiApi` callback and HTML-contract tests**

Add a fake completion callback to the existing UI API self-test, call `complete_recording(recording)`, and assert that the callback receives the validated object. Extend the embedded HTML contract assertion with `api.complete_recording(result)`.

- [ ] **Step 2: Run the focused self-tests and verify failure**

Run:

```bash
uv run python config/mouse_event/mousemove_new.py --self-test
```

Expected: FAIL because `_UiApi.complete_recording` and the JavaScript call do not exist.

- [ ] **Step 3: Add the optional callback and completion method**

Change `_UiApi.__init__` to accept `on_recorded=None`, store it, and add:

```python
def complete_recording(self, result: dict) -> bool:
    validated = validate_pointer_aware_result(result)
    if self._on_recorded is not None:
        self._on_recorded(validated)
    return True
```

After `save_recording(result)` succeeds in `finishCapture()`, await `api.complete_recording(result)`. Normal standalone UI behavior remains unchanged when no callback is supplied.

- [ ] **Step 4: Run the self-tests and verify pass**

Run the command from Step 2. Expected: all `_SelfTests` pass.

### Task 2: Add a synchronous manual-recording entry point

**Files:**
- Modify: `config/mouse_event/mousemove_new.py:1440-1610`
- Test: `config/mouse_event/mousemove_new.py:1880-1950`

- [ ] **Step 1: Write failing tests for success, early close, and missing pywebview**

Use fake `webview` and fake window objects. Verify that the wrapper returns the callback result, raises `RuntimeError("手动轨迹录制未完成")` when `webview.start()` returns without a result, and raises a clear dependency error when importing `webview` fails.

- [ ] **Step 2: Run self-tests and verify failure**

Run:

```bash
uv run python config/mouse_event/mousemove_new.py --self-test
```

Expected: FAIL because `record_trace` does not exist.

- [ ] **Step 3: Implement `record_trace()`**

Implement a synchronous wrapper with this public shape:

```python
def record_trace(output_dir=None) -> dict:
    """Open the recorder UI and return a validated two-click capture."""
```

It imports `webview` lazily, creates `_UiApi(..., on_recorded=...)`, opens the existing `HTML`, and starts the GUI. The completion callback stores the result and schedules `window.destroy()` after the RPC returns. If the window exits without a result, raise `RuntimeError("手动轨迹录制未完成")`.

- [ ] **Step 4: Run self-tests and verify pass**

Run the command from Step 2. Expected: all `_SelfTests` pass.

### Task 3: Select manual or generated replay in Akamai

**Files:**
- Modify: `process/akamai.py:1-20`
- Modify: `process/akamai.py:315-340`
- Modify: `process/akamai.py:402-430`
- Create: `tests/test_akamai_manual_trace.py`

- [ ] **Step 1: Write failing replay-selection tests**

Patch `process.akamai.generate_trace` and `process.akamai.record_trace`. Create an instance with `object.__new__(Akamai)`, set `manual`, call `_build_replay()`, and verify that only the selected provider is called and its `first/full` objects are returned unchanged.

- [ ] **Step 2: Run focused tests and verify failure**

Run:

```bash
uv run python -m unittest tests.test_akamai_manual_trace -v
```

Expected: FAIL because `_build_replay`, `record_trace`, and the `manual` constructor state do not exist.

- [ ] **Step 3: Implement the mode selection**

Import `record_trace`, add `manual: bool = False` to `Akamai.__init__`, normalize it with `self.manual = bool(manual)`, and move replay selection into:

```python
def _build_replay(self) -> dict:
    if self.manual:
        trace = record_trace()
    else:
        trace = generate_trace(
            duration=None,
            distance="random",
            width=VIEWPORT_WIDTH,
            height=VIEWPORT_HEIGHT,
            origin_x=0,
            origin_y=0,
            first_move_limit=random.randint(10, 17),
        )
    return {"first": trace["first"], "full": trace["full"]}
```

Call `_build_replay()` from `run_sensor_exchange()`. Do not change Node or HTTP exchange behavior.

- [ ] **Step 4: Run focused and regression tests**

Run:

```bash
uv run python -m unittest tests.test_akamai_manual_trace -v
uv run python config/mouse_event/mousemove_new.py --self-test
node --test config/js/replay-capture.test.cjs
```

Expected: all commands pass.

### Task 4: Verify public usage and preserve the dirty worktree

**Files:**
- Verify: `main.py`
- Verify: `process/akamai.py`
- Verify: `config/mouse_event/mousemove_new.py`

- [ ] **Step 1: Verify constructor signatures without starting network work**

Run:

```bash
uv run python - <<'PY'
import inspect
from process.akamai import Akamai
from config.mouse_event.mousemove_new import record_trace
print(inspect.signature(Akamai))
print(inspect.signature(record_trace))
PY
```

Expected signatures include `manual: bool = False` and `output_dir=None`.

- [ ] **Step 2: Check syntax and unintended diffs**

Run:

```bash
uv run python -m py_compile process/akamai.py config/mouse_event/mousemove_new.py
git diff --check -- process/akamai.py config/mouse_event/mousemove_new.py tests/test_akamai_manual_trace.py
```

Expected: both commands exit successfully.

- [ ] **Step 3: Do not commit overlapping implementation files**

The implementation files already contain user changes. Leave the verified edits in the working tree and report the exact files changed rather than committing unrelated pre-existing work.

