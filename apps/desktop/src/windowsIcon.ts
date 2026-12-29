import {dlopen, ptr, type Pointer} from "bun:ffi";

/** EXE resources cover shortcuts; the native HWND needs its own caption/taskbar icons. */
export function setWindowsWindowIcons(window: Pointer | null, iconPath: string): () => void {
    if (process.platform !== "win32") return () => {
    };
    if (!window) throw new Error("无法获取桌面窗口句柄");
    const library = dlopen("user32.dll", {
        IsWindow: {args: ["ptr"], returns: "i32"},
        GetDpiForWindow: {args: ["ptr"], returns: "u32"},
        GetSystemMetricsForDpi: {args: ["i32", "u32"], returns: "i32"},
        LoadImageW: {args: ["ptr", "ptr", "u32", "i32", "i32", "u32"], returns: "ptr"},
        SendMessageW: {args: ["ptr", "u32", "u64", "ptr"], returns: "ptr"},
        DestroyIcon: {args: ["ptr"], returns: "i32"},
    });
    const icons: Array<Pointer | bigint> = [];
    let released = false;
    const release = () => {
        if (released) return;
        released = true;
        for (const icon of icons) library.symbols.DestroyIcon(icon);
        library.close();
    };
    try {
        if (!library.symbols.IsWindow(window)) throw new Error("桌面窗口句柄无效");
        const path = Buffer.from(iconPath + "\0", "utf16le");
        const dpi = library.symbols.GetDpiForWindow(window) || 96;
        // SM_CXSMICON/SM_CYSMICON and SM_CXICON/SM_CYICON, at the window's current DPI.
        for (const [widthMetric, heightMetric] of [[49, 50], [11, 12]] as const) {
            const width = library.symbols.GetSystemMetricsForDpi(widthMetric, dpi);
            const height = library.symbols.GetSystemMetricsForDpi(heightMetric, dpi);
            const icon = library.symbols.LoadImageW(null, ptr(path), 1, width, height, 0x10);
            if (!icon) throw new Error(`无法加载桌面图标：${iconPath}`);
            icons.push(icon);
        }
        // WM_SETICON with ICON_SMALL (0) and ICON_BIG (1). Keep the handles until close.
        icons.forEach((icon, kind) => library.symbols.SendMessageW(window, 0x80, BigInt(kind), icon));
        return release;
    } catch (error) {
        release();
        throw error;
    }
}
