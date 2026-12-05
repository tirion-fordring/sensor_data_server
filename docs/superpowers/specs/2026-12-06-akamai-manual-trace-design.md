# Akamai 手动轨迹模式设计

## 目标

为 `Akamai` 增加可选的 `manual` 参数：

```python
Akamai(manual=True)
```

默认值为 `False`，因此现有调用方式和自动生成轨迹的行为保持不变。

## 数据流

`Akamai.__init__(manual=False)` 保存模式。`run_sensor_exchange()` 在启动
`NodeSensorBridge` 前选择轨迹来源：

- `manual=False`：继续调用 `generate_trace()`。
- `manual=True`：同步打开现有 pywebview GUI，等待用户完成两次完整点击，
  然后直接取得已经校验的 `first` 和 `full` 快照。

两种来源最终都组装为相同的 Bridge 参数：

```python
replay = {
    "first": trace["first"],
    "full": trace["full"],
}
```

Node、HTTP 交换和回放代码不需要识别轨迹来源。

## GUI 接口

在 `config/mouse_event/mousemove_new.py` 增加一个供业务代码调用的同步函数。
它复用现有 HTML、`_UiApi`、`PointerAwareRecorder` 和校验逻辑，但在第二次
完整点击后把录制结果送回 Python 并关闭窗口。保存手动 JSON 仍可保留，
但业务数据通过内存返回，不再重新读取文件。

GUI 必须在调用线程中运行。手动模式用于本机交互运行，不进入无界面的并发
服务路径。

## 异常处理

- 缺少 `pywebview`：抛出说明依赖缺失的异常。
- 用户在两次完整点击前关闭窗口：抛出“手动轨迹录制未完成”。
- 事件顺序、坐标或快照前缀无效：沿用现有校验错误。
- 手动录制失败后不回退到自动轨迹，避免调用者以为使用的是人工数据。

`Akamai.__init__` 现有的 `finally` 清理临时 JavaScript 文件继续执行。

## 测试

- `Akamai()` 和 `Akamai(manual=False)` 仍调用 `generate_trace()`。
- `Akamai(manual=True)` 调用手动录制入口，不调用 `generate_trace()`。
- 手动返回的 `first/full` 原样进入 `NodeSensorBridge`。
- GUI 完整录制返回有效快照。
- 提前关闭窗口和无效录制均产生明确异常。

