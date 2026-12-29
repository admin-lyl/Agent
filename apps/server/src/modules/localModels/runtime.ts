import {copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {join, resolve} from "node:path";
import {ownedPath} from "./download";
import {launchOwned, runOwned} from "./process";
import type {LocalModelInstallation, LocalModelPackage} from "./types";

export const runtimeRoot = (directory: string) => ownedPath(directory, "runtime/ComfyUI_windows_portable");
const pythonPath = (directory: string) => join(runtimeRoot(directory), "python_embeded/python.exe");
export const comfyRoot = (directory: string) => join(runtimeRoot(directory), "ComfyUI");
const runtimeRevision = 2;

// Run from a real file: Triton needs inspectable source to compile a JIT kernel.
// A successful import does not verify the C toolchain, CUDA driver or GPU code.
const gpuProbe = `import sys
import torch
import triton
import triton.language as tl
assert sys.version_info[:3] == (3, 13, 14), 'Unexpected bundled Python version'
assert torch.cuda.is_available(), 'CUDA unavailable; check NVIDIA driver'
@triton.jit
def add_kernel(x, y, output, size: tl.constexpr, BLOCK: tl.constexpr):
    offsets = tl.program_id(0) * BLOCK + tl.arange(0, BLOCK)
    mask = offsets < size
    tl.store(output + offsets, tl.load(x + offsets, mask=mask) + tl.load(y + offsets, mask=mask), mask=mask)
x = torch.arange(1024, device='cuda', dtype=torch.float32)
y = torch.ones_like(x)
output = torch.empty_like(x)
add_kernel[(4,)](x, y, output, x.numel(), 256)
torch.cuda.synchronize()
torch.testing.assert_close(output, x + y)
import av
print('GPU kernel verified; Python:', sys.version.split()[0], 'PyTorch:', torch.__version__, 'CUDA:', torch.version.cuda, 'Triton:', triton.__version__)
`;

function environment(directory: string, gpuIndex?: number): NodeJS.ProcessEnv {
    const triton = join(runtimeRoot(directory), "python_embeded/Lib/site-packages/triton");
    const env: NodeJS.ProcessEnv = {
        ...process.env,
        PYTHONNOUSERSITE: "1",
        PYTHONUNBUFFERED: "1",
        PYTHONUTF8: "1",
        HF_HOME: join(directory, "cache/huggingface"),
        TORCH_HOME: join(directory, "cache/torch"),
        TORCHINDUCTOR_CACHE_DIR: join(directory, "cache/inductor"),
        CC: join(triton, "runtime/tcc/tcc.exe"),
        CUDA_PATH: join(triton, "backends/nvidia"),
        CUDA_HOME: join(triton, "backends/nvidia"),
        ...(gpuIndex === undefined ? {} : {CUDA_VISIBLE_DEVICES: String(gpuIndex)})
    };
    delete env.PYTHONHOME;
    delete env.PYTHONPATH;
    // Triton's native getenv decodes Windows ANSI paths as UTF-8. Relative ASCII
    // cache paths avoid that bug even with a Chinese user name or install folder.
    // Python subprocesses always run with runtimeRoot(directory) as their cwd.
    for (const key of Object.keys(env)) if (key.startsWith("TRITON_")) delete env[key];
    Object.assign(env, {
        TRITON_HOME: "../../cache/triton-home",
        TRITON_CACHE_DIR: "../../cache/triton",
        TRITON_DEFAULT_FP_FUSION: "1"
    });
    return env;
}

export async function prepareRuntime(pkg: LocalModelPackage, state: LocalModelInstallation, signal: AbortSignal, log: (line: string) => void, phase: (message: string, configuring?: boolean) => void, gpuIndex?: number) {
    const root = state.directory;
    const file = (kind: string) => ownedPath(root, pkg.files.find(item => item.kind === kind)!.path);
    const tools = ownedPath(root, "tools");
    mkdirSync(tools, {recursive: true});
    const options = {cwd: root, env: environment(root, gpuIndex), log};
    phase("正在准备解压工具");
    await runOwned(resolve(process.env.SystemRoot || "C:/Windows", "System32/tar.exe"), ["-xf", file("extractor"), "-C", tools], options, signal);
    const extractor = ownedPath(root, "tools/x64/7za.exe");
    if (!existsSync(extractor)) throw new Error("解压工具缺失，请重试安装");
    phase("正在解压 ComfyUI、Python 和 PyTorch，此步骤可能需要几分钟");
    const runtime = ownedPath(root, "runtime");
    mkdirSync(runtime, {recursive: true});
    await runOwned(extractor, ["x", file("runtime"), `-o${runtime}`, "-y", "-aoa", "-bsp0", "-bso0"], options, signal);
    phase("正在安装 H3 节点");
    await runOwned(extractor, ["x", file("nodes"), `-o${ownedPath(root, "runtime/ComfyUI_windows_portable/ComfyUI/custom_nodes")}`, "-y", "-aoa", "-bsp0", "-bso0"], options, signal);
    phase("正在补齐独立 Python 的 GPU 编译依赖", true);
    const development = ownedPath(root, "tools/python-dev");
    await runOwned(extractor, ["x", file("python-dev"), `-o${development}`, "tools/include/*", "tools/libs/*", "tools/LICENSE.txt", "-y", "-aoa", "-bsp0", "-bso0"], options, signal);
    for (const name of ["include", "libs"]) cpSync(join(development, "tools", name), ownedPath(root, `runtime/ComfyUI_windows_portable/python_embeded/${name}`), {recursive: true});
    copyFileSync(join(development, "tools/LICENSE.txt"), ownedPath(root, "runtime/ComfyUI_windows_portable/python_embeded/LICENSE.dev.txt"));
    phase("正在配置独立 Python 环境", true);
    const pythonOptions = {...options, cwd: runtimeRoot(root)};
    await runOwned(pythonPath(root), ["-s", "-m", "pip", "install", "--no-index", "--no-deps", "--disable-pip-version-check", file("wheel")], pythonOptions, signal, 5 * 60_000);
    // Do not mark an installation usable just because its archives extracted.
    phase("正在编译并验证 GPU 加速，首次检查可能需要几分钟", true);
    const probe = ownedPath(root, "tools/h3-runtime-check.py");
    writeFileSync(probe, gpuProbe);
    await runOwned(pythonPath(root), ["-s", probe], pythonOptions, signal, 5 * 60_000);
    for (const path of [pythonPath(root), join(comfyRoot(root), "main.py"), join(comfyRoot(root), "custom_nodes/ComfyUI-sol-attn-main/__init__.py")]) {
        if (!existsSync(path)) throw new Error("运行环境文件缺失，请重试安装");
    }
    writeFileSync(ownedPath(root, "runtime-ready.json"), JSON.stringify({
        packageId: pkg.id,
        version: pkg.version,
        runtimeRevision,
        installationId: state.installationId
    }));
}

export function assertRuntime(state: LocalModelInstallation) {
    const file = ownedPath(state.directory, "runtime-ready.json");
    const ready = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
    if (ready?.installationId !== state.installationId || ready?.version !== state.version || ready?.runtimeRevision !== runtimeRevision || !existsSync(pythonPath(state.directory))) throw new Error("运行环境不完整，请使用“校验并修复”");
}

export async function launchService(state: LocalModelInstallation, port: number, gpuIndex: number, log: (line: string) => void) {
    assertRuntime(state);
    const root = state.directory;
    // This tiny extension identifies only the process launched by this installation.
    // It prevents an unrelated listener on a reused port from being adopted.
    const extension = ownedPath(root, "runtime/ComfyUI_windows_portable/ComfyUI/custom_nodes/H3_Studio_Managed");
    mkdirSync(extension, {recursive: true});
    writeFileSync(join(extension, "__init__.py"), `import os\nfrom aiohttp import web\nfrom server import PromptServer\n@PromptServer.instance.routes.get('/h3-studio/identity')\nasync def identity(request):\n    return web.json_response({'installationId': ${JSON.stringify(state.installationId)}, 'pid': os.getpid()})\nNODE_CLASS_MAPPINGS = {}\n`);
    const user = ownedPath(root, "user");
    mkdirSync(user, {recursive: true});
    // Keep memory usage bounded on 32 GB Windows machines: do not pin 40% of
    // host RAM or retain compiler graphs and node outputs between generations.
    return launchOwned(pythonPath(root), ["-s", "ComfyUI/main.py", "--windows-standalone-build", "--listen", "127.0.0.1", "--port", String(port), "--disable-auto-launch", "--offline", "--disable-pinned-memory", "--async-offload", "1", "--cache-none", "--disable-comfy-compiler", "--user-directory", user], {
        cwd: runtimeRoot(root), env: environment(root, gpuIndex), log,
    });
}
