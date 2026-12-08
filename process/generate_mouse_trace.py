import json
import os
import subprocess
from middleware.mq import MouseTraceQueue

def generate_trace(
        duration=None,  # 1～7；省略或 null 时随机
        distance="random",  # random、near、medium、far
        window_width=1000,  # 隐藏窗口宽度，默认与 UI 一致
        window_height=700,  # 隐藏窗口高度，默认与 UI 一致
        timeout_ms=15000,  # 超时时间
        node_modules=None,
        node=None,
        generate=None,
):
    options = {
        "duration": duration,
        "distance": distance,
        "windowWidth": window_width,
        "windowHeight": window_height,
        "timeoutMs": timeout_ms,
    }

    node_code = r"""
const generatorPath = process.argv[1];
const options = JSON.parse(process.argv[2]);
const {generateTrace} = require(generatorPath);

generateTrace(options)
    .then(result => {
        process.stdout.write(JSON.stringify(result));
    })
    .catch(error => {
        console.error(error.stack || error.message || String(error));
        process.exit(1);
    });
"""
    try:
        env = os.environ.copy()
        old_node_path = env.get("NODE_PATH")

        env["NODE_PATH"] = (
            node_modules
            if not old_node_path
            else node_modules + os.pathsep + old_node_path
        )

        completed = subprocess.run(
            [
                node,
                "-e",
                node_code,
                generate,
                json.dumps(options, ensure_ascii=False),
            ],
            env=env,
            text=True,
            capture_output=True,
            check=True,
            timeout=timeout_ms / 1000 + 5,
        )
        mouse_trace = json.loads(completed.stdout)
        first = json.dumps(mouse_trace["first"])
        full = json.dumps(mouse_trace["full"])
        return first, full
    except Exception as e:
        # 如果想查看错误但不显示完整 traceback，可以保留这段。
        if isinstance(e, subprocess.CalledProcessError):
            message = e.stderr.strip() or str(e)
        else:
            message = str(e)

        print(f"生成鼠标轨迹失败：{message}")

        return "", ""


if __name__ == '__main__':
    TRACE_NODE = "/Users/mitty/.nvm/versions/node/v24.22.1/bin/node"

    GENERATOR = (
        "/Users/mitty/workplace/PyCharmMiscProject/"
        "sensor_data_server/config/mouse_trace_generate/mousemove_new.js"
    )

    NODE_MODULES = "/Users/mitty/workplace/Frontend/sensor/node_modules"
    #
    # a, b = generate_trace(node_modules=NODE_MODULES, node=NODE, generate=GENERATOR)
    # print(a)
    # print(b)


    with MouseTraceQueue() as queue:
        for index in range(100):
            first, full = generate_trace(
                node=TRACE_NODE,
                node_modules=NODE_MODULES,
                generate=GENERATOR,
            )

            if not first or not full:
                print(f"第 {index + 1} 条生成失败")
                continue

            trace_id = queue.publish(first, full)
            print(f"{index + 1}/10000 已上传：{trace_id}")