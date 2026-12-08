// 鼠标轨迹生成
const path = require('node:path');
const Module = require('node:module');

const electronModules = '/Users/mitty/workplace/Frontend/sensor/node_modules';
process.env.NODE_PATH = [electronModules, process.env.NODE_PATH]
    .filter(Boolean)
    .join(path.delimiter);
Module._initPaths();

const { generateTrace } = require(
    '/Users/mitty/workplace/PyCharmMiscProject/sensor_data_server/config/mouse_trace_generate/mousemove_new.js'
);

// 把 await 包进 async 函数
generateTrace({
        duration: 3.5,
        distance: 'medium',
        windowWidth: 1000,
        windowHeight: 700,
    })    .then((result) => {
        console.log(result);
        console.log(123123);   // 在 then 里，保证在结果之后
    })
    .catch(err => { console.error(err); process.exit(1); });

console.log(123123)