# Node 17 Math 兼容层

## 安装与边界

`installMathCompatibility(realm)` 安装 `atanh`、`tanh`、`f16round`、`sumPrecise`，保留原生 `expm1` 与其他方法的函数引用、常量描述符、扩展属性及 Symbol。常规 Math 的 45 个 own-name 顺序由测试显式检查。存在用户扩展属性时保留扩展，属性总数自然大于 45。

**对象身份取舍：** 原生 Math 常量是不可配置属性。在原对象上删除重建方法，会把方法放到常量之后，无法同时保持原对象身份和目标属性顺序。因此本实现创建目标 realm 的新 Math facade，一次性替换全局 Math；同一 realm 重复安装保持该 facade 不变。此前已经捕获的旧 Math 引用保持原状。`temp_click.js` 在任何业务脚本前为 host 安装，并通过 jsdom `beforeParse` 为文档安装。没有覆盖反射 API，也没有伪造 `Function.prototype.toString` 或 `[native code]`。

新方法使用目标 realm 的方法语法创建，具有正确的名称、长度、不可构造性和 Function 原型。数值参数采用 unary `+` 的 ToNumber 语义，拒绝 BigInt；迭代器访问在目标 realm 进行，包含 revoked Proxy 产生的错误。`sumPrecise` 遇到无效元素会按 IteratorClose 关闭迭代器，迭代器自身的 `next`/`done`/`value` 异常则直接传播。

## 数值实现

- `atanh`：按输入的确切 binary64 位模式形成有理数，将 `(1+x)/(1-x)` 约减到 `[1,2)`，通过 `atanh(z)` 正项级数求对数。BigInt 定点区间每步向外舍入，并显式包含尾项界。
- `tanh`：对 `exp(2|x|)` 做二进制约减，在 `[0,1/8]` 上求 Taylor 级数区间，再反复平方和求 `(exp-1)/(exp+1)`。极小值与饱和值使用有误差界的通用分支。
- 两者从 160 位定点精度开始；只有区间两端舍入到同一 binary64 才返回，否则倍增精度。无固定结果表、按输入查值或统一 ULP 偏移。最坏精度/运行时间没有统一上界，不据此声称所有浏览器的原生 Math 结果一致。
- `f16round`：直接分解 binary64，按 binary16 的 normal/subnormal 量化单位 ties-to-even 舍入，避免经过 float32 的双重舍入。
- `sumPrecise`：以 `2^-1074` 为单位做 BigInt 精确累加，最后一次 ties-to-even 舍入；中间大数溢出及抵消不会提前丢失精度。

运行时无 Python、原生扩展、新依赖或 Chrome。`core/fixtures/math-high-precision.json` 是独立数学测试数据，不参与运行时；其生成器和来源由 fixture 的 provenance 描述。

## jsdom iframe 生命周期

`installJSDOMMathCompatibility` 针对当前 jsdom 22.1.0 的 `Window.createWindow` 增加窄范围 hook，且同时匹配根文档的 `resourceLoader` 与该窗口家族的 `commonForOrigin` 身份集合。jsdom 访问新源时会创建新的 origin map；hook 将每个已接纳子窗口的新 map 纳入该根的 WeakSet。安装前已存在的跨源后代也在遍历时登记，因此多层新源和跨源重载继续继承。这覆盖初始、动态、嵌套、重载、重新插入的 iframe，并在 `contentWindow`、`contentDocument.defaultView` 或 `frames[index]` 被读取前完成安装。不同根共用 ResourceLoader 时也不串改；最后一个登记根窗口关闭后恢复 hook；若外部代码后来套了自己的 wrapper，则保留它。每代 hook 用闭包固定本代前驱，因此外部 wrapper 保留旧 hook 后再次安装也不会形成递归环。现有模板的 chrome/navigator/canvas `contentWindow` hook 保留不动。

这是针对当前 jsdom 内部接口的兼容点，升级 jsdom 后应重跑生命周期测试。调用方应正常关闭不再使用的 JSDOM 根窗口，以清理 hook 登记。

## 验证命令

保留 Node 17：

```sh
cd /Users/mitty/workplace/Frontend/sensor
/Users/mitty/.nvm/versions/node/v17.9.1/bin/node core/math-compatibility.test.cjs
/Users/mitty/.nvm/versions/node/v17.9.1/bin/node tools/verify-math-readers.cjs
```

当前 PATH 的 Node：`npm run test:math`、`npm run verify:math-readers`。原有 `npm test` 增加同一数值套件，仍使用原有 `node --test`，需要支持该测试运行器的 Node 版本（例如现有 Node 24）。

数值套件覆盖 1976 个独立高精度 atanh/tanh 案例、130 个精确求和案例、全部有限 binary16 位模式及相邻中点、域边界、描述符/realm、迭代器异常和真实模板前缀/iframe hook。

读取器审计校验两份原始源码 SHA-256，经 Babel 定位唯一审计哨兵，仅在哨兵前初始化原读取器并抛异常停止。每次执行设 15 秒 VM 超时，网络与定时器入口禁用；未执行完整 SDK。报告分别记录安装前后结果，在 host-like VM、jsdom 和 iframe 中断言原读取器实际计算出 `71365dc2-45`。目标值只存在测试/审计代码，不在生产数值实现中。审计依赖本机已保存的 current source snapshot，默认报告目录为本任务 artifact；可用 `MATH_REPORT_DIR` 指定输出目录。

这些检查只证明离线 Math 兼容回归，不是全浏览器一致性证明，也不涉及网站登录、sensor 请求或 428 状态修复。
