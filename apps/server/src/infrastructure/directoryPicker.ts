import {execFile} from "node:child_process";
import {isAbsolute, join} from "node:path";
import {promisify} from "node:util";
import type {Express} from "express";
import {z} from "zod";
import {directoryExists} from "../modules/project/workspace";

// IFileOpenDialog gives local browser sessions the same modern Windows folder
// picker as the desktop host. Paths and titles are data, never PowerShell code.
export const windowsDirectoryPickerScript = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class H3DirectoryPicker {
    [ComImport, Guid("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7")]
    private class FileOpenDialog { }

    [ComImport, Guid("D57C7288-D4AD-4768-BE02-9D969532D960"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IFileOpenDialog {
        [PreserveSig] int Show(IntPtr owner);
        void SetFileTypes(uint count, IntPtr filters);
        void SetFileTypeIndex(uint index);
        void GetFileTypeIndex(out uint index);
        void Advise(IntPtr events, out uint cookie);
        void Unadvise(uint cookie);
        void SetOptions(uint options);
        void GetOptions(out uint options);
        void SetDefaultFolder(IShellItem folder);
        void SetFolder(IShellItem folder);
        void GetFolder(out IShellItem folder);
        void GetCurrentSelection(out IShellItem item);
        void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string name);
        void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string name);
        void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
        void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string label);
        void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string label);
        void GetResult(out IShellItem item);
    }

    [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellItem {
        void BindToHandler(IntPtr context, ref Guid handler, ref Guid iid, out IntPtr result);
        void GetParent(out IShellItem parent);
        void GetDisplayName(uint kind, out IntPtr name);
        void GetAttributes(uint mask, out uint attributes);
        void Compare(IShellItem other, uint hint, out int order);
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
    private static extern void SHCreateItemFromParsingName(string path, IntPtr context, ref Guid iid, out IShellItem item);

    public static string Choose(string initialPath, string title) {
        var dialog = (IFileOpenDialog)new FileOpenDialog();
        IShellItem folder = null, selected = null;
        IntPtr name = IntPtr.Zero;
        try {
            uint options;
            dialog.GetOptions(out options);
            // FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST | FOS_NOCHANGEDIR
            dialog.SetOptions(options | 0x20 | 0x40 | 0x800 | 0x8);
            dialog.SetTitle(title);
            if (!String.IsNullOrEmpty(initialPath)) {
                Guid iid = typeof(IShellItem).GUID;
                SHCreateItemFromParsingName(initialPath, IntPtr.Zero, ref iid, out folder);
                dialog.SetFolder(folder);
            }
            int result = dialog.Show(IntPtr.Zero);
            if (result == unchecked((int)0x800704C7)) return null;
            Marshal.ThrowExceptionForHR(result);
            dialog.GetResult(out selected);
            selected.GetDisplayName(0x80058000, out name); // SIGDN_FILESYSPATH
            return Marshal.PtrToStringUni(name);
        } finally {
            if (name != IntPtr.Zero) Marshal.FreeCoTaskMem(name);
            if (selected != null) Marshal.ReleaseComObject(selected);
            if (folder != null) Marshal.ReleaseComObject(folder);
            Marshal.ReleaseComObject(dialog);
        }
    }
}
'@
$selected = [H3DirectoryPicker]::Choose($env:H3_PICKER_PATH, $env:H3_PICKER_TITLE)
@{ path = $selected } | ConvertTo-Json -Compress
`;

export async function chooseSystemDirectory(initialPath: string, title: string): Promise<string | null> {
    const executable = join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const {stdout} = await promisify(execFile)(executable, [
        "-NoLogo", "-NoProfile", "-NonInteractive", "-STA", "-EncodedCommand",
        Buffer.from(windowsDirectoryPickerScript, "utf16le").toString("base64"),
    ], {
        windowsHide: true,
        encoding: "utf8",
        env: {...process.env, H3_PICKER_PATH: initialPath, H3_PICKER_TITLE: title},
    });
    const result = JSON.parse(stdout.replace(/^\uFEFF/, "").trim()) as { path: string | null };
    return result.path || null;
}

export function installDirectoryPicker(app: Express, options: {
    defaultPath: () => string;
    supported?: boolean;
    choose?: typeof chooseSystemDirectory;
}) {
    let busy = false;
    app.post("/api/workspace/directory-picker", async (req, res) => {
        res.setHeader("Cache-Control", "no-store");
        const host = req.hostname.replace(/^\[|\]$/g, "");
        const origin = req.get("origin");
        if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress || "")
            || !["localhost", "127.0.0.1", "::1"].includes(host)
            || req.get("sec-fetch-site") === "cross-site"
            || req.get("x-forwarded-for") || req.get("forwarded")
            || origin && origin !== `${req.protocol}://${req.get("host")}`) {
            res.status(403).json({available: false, message: "系统目录选择器仅支持本机访问"});
            return;
        }
        if (!(options.supported ?? process.platform === "win32")) {
            res.json({available: false});
            return;
        }
        if (busy) {
            res.status(409).json({message: "目录选择器已打开"});
            return;
        }
        const input = z.object({
            path: z.string().max(4096).optional(),
            title: z.string().max(200).optional()
        }).safeParse(req.query);
        if (!input.success) {
            res.status(400).json({message: "目录选择参数无效"});
            return;
        }
        busy = true;
        try {
            const requestedPath = input.data.path || options.defaultPath();
            const initialPath = isAbsolute(requestedPath) && directoryExists(requestedPath) ? requestedPath : options.defaultPath();
            const path = await (options.choose || chooseSystemDirectory)(directoryExists(initialPath) ? initialPath : "", input.data.title || "选择文件夹");
            res.json({available: true, path});
        } catch {
            res.status(500).json({message: "系统目录选择器打开失败，请使用目录浏览器选择"});
        } finally {
            busy = false;
        }
    });
}
