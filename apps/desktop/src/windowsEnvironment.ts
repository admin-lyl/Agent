import {dlopen, ptr} from "bun:ffi";

/** Electrobun's UI thread reads the process environment, not Bun's worker copy. */
export function setNativeWindowsEnvironment(name: string, value: string) {
    if (process.platform !== "win32") return;
    const library = dlopen("kernel32.dll", {
        SetEnvironmentVariableW: {args: ["ptr", "ptr"], returns: "i32"},
        GetLastError: {args: [], returns: "u32"},
    });
    try {
        const key = Buffer.from(name + "\0", "utf16le");
        const data = Buffer.from(value + "\0", "utf16le");
        if (!library.symbols.SetEnvironmentVariableW(ptr(key), ptr(data))) {
            throw new Error(`设置桌面运行环境失败（Windows ${library.symbols.GetLastError()}）`);
        }
    } finally {
        library.close();
    }
}
