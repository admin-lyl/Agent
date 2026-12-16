param([Parameter(Mandatory = $true)][string]$Executable)
$ErrorActionPreference = 'Stop'

# Hutch embeds the app icon as group #1. Bun also has IDI_MYICON, which Windows
# selects first; point that group at the same branded images in the staged EXE.
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Runtime.InteropServices;

public static class XiaoFRuntimeIcon {
    private delegate bool LanguageCallback(IntPtr module, IntPtr type, IntPtr name, ushort language, IntPtr argument);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] private static extern IntPtr LoadLibraryExW(string file, IntPtr reserved, uint flags);
    [DllImport("kernel32.dll")] private static extern bool FreeLibrary(IntPtr module);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] private static extern IntPtr FindResourceW(IntPtr module, IntPtr name, IntPtr type);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern bool EnumResourceLanguagesW(IntPtr module, IntPtr type, string name, LanguageCallback callback, IntPtr argument);
    [DllImport("kernel32.dll")] private static extern uint SizeofResource(IntPtr module, IntPtr resource);
    [DllImport("kernel32.dll")] private static extern IntPtr LoadResource(IntPtr module, IntPtr resource);
    [DllImport("kernel32.dll")] private static extern IntPtr LockResource(IntPtr resource);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] private static extern IntPtr BeginUpdateResourceW(string file, bool deleteExisting);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] private static extern bool UpdateResourceW(IntPtr update, IntPtr type, string name, ushort language, byte[] data, uint size);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] private static extern bool EndUpdateResourceW(IntPtr update, bool discard);

    public static int Repair(string file) {
        var groupType = new IntPtr(14);
        IntPtr module = LoadLibraryExW(file, IntPtr.Zero, 0x22);
        if (module == IntPtr.Zero) throw new Win32Exception(Marshal.GetLastWin32Error(), file);
        var languages = new List<ushort>();
        byte[] group;
        try {
            LanguageCallback callback = (m, type, name, language, argument) => { languages.Add(language); return true; };
            EnumResourceLanguagesW(module, groupType, "IDI_MYICON", callback, IntPtr.Zero);
            if (languages.Count == 0) return 0;
            IntPtr resource = FindResourceW(module, new IntPtr(1), groupType);
            if (resource == IntPtr.Zero) throw new InvalidOperationException("The application icon was not embedded in the staged runtime");
            group = new byte[SizeofResource(module, resource)];
            IntPtr data = LockResource(LoadResource(module, resource));
            if (group.Length < 6 || data == IntPtr.Zero) throw new InvalidOperationException("The embedded application icon is invalid");
            Marshal.Copy(data, group, 0, group.Length);
        } finally { FreeLibrary(module); }

        IntPtr update = BeginUpdateResourceW(file, false);
        if (update == IntPtr.Zero) throw new Win32Exception(Marshal.GetLastWin32Error(), file);
        try {
            foreach (ushort language in languages) {
                if (!UpdateResourceW(update, groupType, "IDI_MYICON", language, group, (uint)group.Length)) throw new Win32Exception(Marshal.GetLastWin32Error());
            }
            bool committed = EndUpdateResourceW(update, false);
            update = IntPtr.Zero;
            if (!committed) throw new Win32Exception(Marshal.GetLastWin32Error());
        } finally { if (update != IntPtr.Zero) EndUpdateResourceW(update, true); }
        return languages.Count;
    }
}
'@
$executablePath = [IO.Path]::GetFullPath($Executable)
if ([IO.Path]::GetFileName($executablePath) -ine 'bun.exe') { throw 'Only the staged Bun runtime may be repaired' }
$repaired = [XiaoFRuntimeIcon]::Repair($executablePath)
Write-Output ('Runtime icon groups updated: ' + $repaired)
