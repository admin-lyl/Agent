import {spawn} from "node:child_process";
import {existsSync, statfsSync, statSync} from "node:fs";
import {arch, freemem, platform, release, totalmem} from "node:os";
import {dirname, isAbsolute, resolve} from "node:path";
import {packageBytes} from "./catalog";
import type {LocalCompatibility, LocalHardware, LocalModelPackage} from "./types";

export function capture(executable: string, args: string[], timeoutMs = 10_000): Promise<string> {
    return new Promise((done, fail) => {
        const child = spawn(executable, args, {windowsHide: true, shell: false, stdio: ["ignore", "pipe", "pipe"]});
        let stdout = "", stderr = "";
        const timer = setTimeout(() => {
            child.kill();
            fail(new Error("检测超时"));
        }, timeoutMs);
        child.stdout.on("data", data => {
            stdout = (stdout + data).slice(-256_000);
        });
        child.stderr.on("data", data => {
            stderr = (stderr + data).slice(-8000);
        });
        child.on("error", error => {
            clearTimeout(timer);
            fail(error);
        });
        child.on("close", code => {
            clearTimeout(timer);
            code === 0 ? done(stdout) : fail(new Error(stderr || `检测程序退出：${code}`));
        });
    });
}

export function parseNvidiaGpus(output: string): LocalHardware["gpus"] {
    return output.trim().split(/\r?\n/).flatMap(line => {
        const [index, name, memory, driver, compute] = line.split(",").map(value => value.trim());
        if (!name || !driver || !Number.isFinite(Number(index)) || !(Number(memory) > 0)) return [];
        return [{
            index: Number(index),
            name,
            vramBytes: Number(memory) * 1024 ** 2,
            driver,
            computeCapability: Number(compute) || 0
        }];
    });
}

export function existingDirectory(input: string) {
    const invalid = (message: string) => Object.assign(new Error(message), {status: 400});
    if (!isAbsolute(input) || /[\x00-\x1f]/.test(input)) throw invalid("请选择本机的绝对目录路径");
    if (process.platform === "win32" && !/^[a-z]:[\\/]/i.test(input)) throw invalid("本地模型需要安装到本机磁盘，暂不支持网络共享路径");
    let path = resolve(input);
    while (!existsSync(path)) {
        const parent = dirname(path);
        if (parent === path) throw invalid("找不到所选磁盘");
        path = parent;
    }
    if (!statSync(path).isDirectory()) throw invalid("请选择文件夹，而不是文件");
    return path;
}

export async function inspectHardware(directory: string): Promise<LocalHardware> {
    const result: LocalHardware = {
        platform: platform(),
        arch: arch(),
        release: release(),
        ramTotal: totalmem(),
        ramFree: freemem(),
        gpus: [],
        storage: null,
        warnings: [],
        checkedAt: Date.now()
    };
    try {
        const path = existingDirectory(directory);
        const disk = statfsSync(path);
        result.storage = {
            path,
            freeBytes: Number(disk.bavail) * Number(disk.bsize),
            totalBytes: Number(disk.blocks) * Number(disk.bsize)
        };
    } catch (error) {
        result.warnings.push(`无法读取磁盘空间：${error instanceof Error ? error.message : error}`);
    }
    if (process.platform === "win32") {
        const candidates = [resolve(process.env.SystemRoot || "C:/Windows", "System32/nvidia-smi.exe"), resolve(process.env.ProgramFiles || "C:/Program Files", "NVIDIA Corporation/NVSMI/nvidia-smi.exe")];
        const executable = candidates.find(existsSync);
        if (executable) {
            try {
                result.gpus = parseNvidiaGpus(await capture(executable, ["--query-gpu=index,name,memory.total,driver_version,compute_cap", "--format=csv,noheader,nounits"]));
            } catch {
                result.warnings.push("无法读取 NVIDIA 显卡信息，请检查显卡驱动后重新检测。");
            }
        } else result.warnings.push("未发现 NVIDIA 驱动检测工具。");
    }
    return result;
}

export function evaluateHardware(hardware: LocalHardware, pkg: LocalModelPackage, remainingBytes = packageBytes(pkg)): LocalCompatibility {
    const blockers: string[] = [], warnings = [...hardware.warnings];
    if (hardware.platform !== "win32" || hardware.arch !== "x64" || Number(hardware.release.split(".")[2]) < 19041) blockers.push("此安装方案需要 Windows 10 2004 或以上的 x64 系统。");
    if (hardware.ramTotal < pkg.minRamBytes) blockers.push("此 H3 方案需要约 32 GB 系统内存。");
    const gpu = hardware.gpus.filter(item => item.vramBytes >= pkg.minVramBytes && item.computeCapability >= 8 && Number.parseFloat(item.driver) >= pkg.minDriver)
        .sort((a, b) => b.vramBytes - a.vramBytes)[0];
    if (!gpu) blockers.push(`需要单张约 16 GB 显存的 NVIDIA RTX 30/40/50 系列或兼容显卡，驱动至少 ${pkg.minDriver}。多张显卡的显存不会相加。`);
    const requiredDiskBytes = Math.max(0, remainingBytes) + pkg.extraDiskBytes;
    if (!hardware.storage) blockers.push("尚未确认安装磁盘的可用空间，请重新选择目录并检测。");
    else if (hardware.storage.freeBytes < requiredDiskBytes) blockers.push(`所选磁盘还需至少 ${(requiredDiskBytes / 1024 ** 3).toFixed(1)} GiB 可用空间（包含解压和临时文件）。`);
    if (hardware.ramTotal < 60 * 1024 ** 3) warnings.push("32 GB 内存属于基础配置，生成时请关闭高内存程序并保留 Windows 系统管理的分页文件；64 GB 内存更充裕。");
    if (hardware.ramFree < 12 * 1024 ** 3) warnings.push("当前空闲内存不足 12 GiB，启动生成前请释放内存。");
    warnings.push("硬件检测代表安装条件；实际生成耗时和可用分辨率还取决于驱动、模型与空闲资源。");
    return {supported: blockers.length === 0, blockers, warnings, gpuIndex: gpu?.index, requiredDiskBytes};
}
