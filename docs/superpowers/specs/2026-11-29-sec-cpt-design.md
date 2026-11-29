# SecCPT 428 处理设计

## 目标

在现有 Akamai `_abck` sensor 流程之后处理登录接口返回的 HTTP 428：提取 SecCPT challenge，调用 MeshPrivacy `sec_cpt` 服务取得 token/cookies，合并到当前会话，并将原登录请求重试一次。

## 范围

- 完成 `Akamai.sec_cpt(response)`。
- 调整 `Akamai.get_data()`，把首次 428 响应传给 `sec_cpt()`，求解成功后重试原请求一次。
- 复用 `sec_cpt()` 中现有的硬编码 MeshPrivacy API Key，不改变其存放方式，也不输出该 Key。
- 不修改现有页面请求、`_abck` sensor 生成、TLS 配置和 cookie jar 实现。

## 接口与数据流

`sec_cpt(response)` 接收首次登录请求的 428 响应，并执行以下流程：

1. 按大小写不敏感方式检查响应 headers：优先读取 `sec-cpt-challenge`，随后检查其他 `sec-cpt*` challenge header 和 `x-akamai-sitekey`。
2. 若 headers 中没有 challenge，则依次读取 JSON 响应中的 `challenge`、`sec_cpt_challenge`、`sec-cpt-challenge`；仍未找到时使用去除首尾空白后的非空响应正文。没有可用内容时抛出明确错误。
3. 向 `https://api.meshprivacy.com/v1/tasks/submit` 提交任务，字段包括：
   - `service: "sec_cpt"`
   - `challenge`
   - 首次 428 响应对应的 URL
   - 当前 `USER_AGENT`
4. 读取 `task_id`，轮询 `/v1/tasks/result/{task_id}`，最长等待 120 秒。处理中状态继续轮询；成功状态或已经包含 token/cookies 的响应结束轮询；失败状态和畸形响应立即报错。
5. 将结果中的 cookies 合并到 `self.cookies`，目标 domain 使用 428 URL 的 hostname，path 使用 `/`。若结果只提供 `sec_cpt_token`，则将其写入名为 `sec_cpt` 的 cookie。
6. 返回求解结果字典，便于调用方记录状态或测试；函数自身不发送原登录请求。

`get_data()` 在首次响应为 428 时调用 `self.sec_cpt(response)`，随后使用原 URL、headers、params、TLS 配置和已更新的 `self.cookies` 重试一次。重试结果仍为 428 时直接返回该结果，不递归求解。

## 错误处理

- 缺少 challenge：抛出 `RuntimeError`，说明 428 响应中没有可提交的 challenge。
- 提交或轮询返回非 2xx：携带状态码和经过长度限制的响应文本抛出错误，不包含 API Key。
- 缺少 `task_id`、结果结构异常或服务返回失败状态：抛出带上下文的 `RuntimeError`。
- 超过 120 秒：抛出 `TimeoutError`。
- 成功结果既无 cookies 也无 `sec_cpt_token`：视为无效结果并抛出错误。

## 测试

使用标准库 `unittest`，通过 `Akamai.__new__(Akamai)` 绕过会发起网络请求的构造函数，并替换 MeshPrivacy HTTP 调用和等待函数。覆盖：

1. 从 header 提取 challenge，提交正确 payload，轮询后合并 cookies。
2. header 缺失时从 JSON/body 提取 challenge。
3. 仅返回 `sec_cpt_token` 时生成 `sec_cpt` cookie。
4. 缺少 challenge、缺少 task ID、服务失败、结果无 token/cookies 和轮询超时。
5. `get_data()` 在 428 后只重试一次，并在重试时使用更新后的 cookie jar。

测试不得访问真实 MeshPrivacy API，不得输出或断言硬编码 API Key 的具体值。
