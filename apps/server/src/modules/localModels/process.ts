import {spawn, type ChildProcess} from "node:child_process";
import {dlopen, FFIType, ptr} from "bun:ffi";

/** A Windows job closes all of our descendants if the desktop crashes. Never
 * attach a user-owned service or recover a process by a persisted PID. */
function windowsJob(pid: number) {
    const library = dlopen("kernel32.dll", {
        CreateJobObjectW: {args: [FFIType.ptr, FFIType.ptr], returns: FFIType.ptr},
        SetInformationJobObject: {args: [FFIType.ptr, FFIType.u32, FFIType.ptr, FFIType.u32], returns: FFIType.bool},
        OpenProcess: {args: [FFIType.u32, FFIType.bool, FFIType.u32], returns: FFIType.ptr},
        AssignProcessToJobObject: {args: [FFIType.ptr, FFIType.ptr], returns: FFIType.bool},
        TerminateJobObject: {args: [FFIType.ptr, FFIType.u32], returns: FFIType.bool},
        CloseHandle: {args: [FFIType.ptr], returns: FFIType.bool},
    });
    const api = library.symbols;
    const job = api.CreateJobObjectW(null, null);
    const process = api.OpenProcess(0x0101, false, pid);
    const limits = new Uint8Array(144);
    new DataView(limits.buffer).setUint32(16, 0x2000, true); // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    if (!job || !process || !api.SetInformationJobObject(job, 9, ptr(limits), limits.length) || !api.AssignProcessToJobObject(job, process)) {
        if (process) api.CloseHandle(process);
        if (job) api.CloseHandle(job);
        library.close();
        throw new Error("无法为本地模型创建进程保护，请重试启动");
    }
    api.CloseHandle(process);
    let closed = false;
    return () => {
        if (closed) return;
        closed = true;
        api.TerminateJobObject(job, 1);
        api.CloseHandle(job);
        library.close();
    };
}

export interface OwnedProcess {
    pid: number;
    exited: Promise<number>;

    stop(): Promise<void>;
}

export async function launchOwned(executable: string, args: string[], options: {
    cwd: string;
    env?: NodeJS.ProcessEnv;
    log: (line: string) => void
}): Promise<OwnedProcess> {
    const child: ChildProcess = spawn(executable, args, {
        cwd: options.cwd,
        env: options.env,
        windowsHide: true,
        shell: false,
        detached: process.platform !== "win32",
        stdio: ["ignore", "pipe", "pipe"]
    });
    let releaseJob: (() => void) | undefined;
    let ended = false;
    const exited = new Promise<number>(resolve => {
        child.once("error", error => {
            options.log(error.message);
            ended = true;
            releaseJob?.();
            resolve(-1);
        });
        child.once("close", code => {
            ended = true;
            releaseJob?.();
            resolve(code ?? -1);
        });
    });
    child.stdout?.on("data", data => options.log(data.toString()));
    child.stderr?.on("data", data => options.log(data.toString()));
    await new Promise<void>((resolve, reject) => {
        child.once("spawn", resolve);
        child.once("error", reject);
    });
    try {
        if (process.platform === "win32") releaseJob = windowsJob(child.pid!);
    } catch (error) {
        child.kill();
        await exited;
        throw error;
    }
    return {
        pid: child.pid!, exited, async stop() {
            if (ended) return;
            if (releaseJob) releaseJob();
            else {
                try {
                    process.kill(-child.pid!, "SIGTERM");
                } catch {
                    child.kill();
                }
            }
            const timer = setTimeout(() => {
                if (!ended) child.kill("SIGKILL");
            }, 5000);
            try {
                await exited;
            } finally {
                clearTimeout(timer);
            }
        }
    };
}

export async function runOwned(executable: string, args: string[], options: Parameters<typeof launchOwned>[2], signal: AbortSignal, timeoutMs = 20 * 60_000) {
    signal.throwIfAborted();
    const child = await launchOwned(executable, args, options);
    const cancel = () => {
        void child.stop();
    };
    signal.addEventListener("abort", cancel, {once: true});
    if (signal.aborted) cancel();
    let expired = false;
    const timer = setTimeout(() => {
        expired = true;
        void child.stop();
    }, timeoutMs);
    try {
        const code = await child.exited;
        signal.throwIfAborted();
        if (expired) throw new Error("准备运行环境超时，请查看日志后重试");
        if (code !== 0) throw new Error(`准备运行环境失败（退出码 ${code}），请查看日志后重试`);
    } finally {
        clearTimeout(timer);
        signal.removeEventListener("abort", cancel);
    }
}
