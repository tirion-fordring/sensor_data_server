await (async () => {
    // 1. 首先检查 API 是否存在（这是之前输出 undefined 的根源）
    if (!navigator.userAgentData) {
        console.error("当前浏览器不支持 navigator.userAgentData。请使用 Chrome 或 Edge，并确保页面在 HTTPS 或 localhost 下。");
        return;
    }

    try {
        // 2. 获取低熵信息（API 对象自带的属性）
        const lowEntropy = navigator.userAgentData.toJSON();

        // 3. 请求高熵信息
        const highEntropy = await navigator.userAgentData.getHighEntropyValues([
            "architecture",
            "bitness",
            "fullVersionList",
            "model",
            "platformVersion",
            "uaFullVersion",
            "wow64"
        ]);

        // 4. 合并并格式化输出
        const result = {
            userAgent: navigator.userAgent,
            SEC_CH_UA: (function () {

                // 得到数组：[{brand:"Chromium",version:"158"}, ...]
                const brands = navigator.userAgentData.brands;

                // 格式化成 Sec-CH-UA 头的样式
                const secChUa = brands
                    .map(item => `"${item.brand}";v="${item.version}"`)
                    .join(", ");

                return secChUa;
            })(),
            appVersion: navigator.appVersion,
            lowEntropy: lowEntropy,
            highEntropy: highEntropy
        };

        return JSON.stringify(result, null, 2);

    } catch (error) {
        return "获取高熵信息失败:";
    }
})();