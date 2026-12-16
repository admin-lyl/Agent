param([long]$WindowHandle, [string]$BundleDirectory, [string]$OutputDirectory, [string]$Phase)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
if (-not ('XiaoFDesktop.BrandingProbe' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
namespace XiaoFDesktop {
    public static class BrandingProbe {
        [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
        [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
        [DllImport("user32.dll")] public static extern IntPtr GetMenu(IntPtr window);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetMenuStringW(IntPtr menu, uint item, StringBuilder text, int capacity, uint flags);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr window, StringBuilder text, int capacity);
        [DllImport("user32.dll")] public static extern IntPtr SendMessageW(IntPtr window, uint message, IntPtr wparam, IntPtr lparam);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr LoadImageW(IntPtr instance, string path, uint type, int width, int height, uint flags);
        [DllImport("user32.dll")] public static extern bool DestroyIcon(IntPtr icon);
        [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr window, out Rect rectangle);
        [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr window, IntPtr destination, uint flags);
    }
}
'@
}
[XiaoFDesktop.BrandingProbe]::SetProcessDPIAware() | Out-Null
$window = [IntPtr]$WindowHandle
$iconPath = Join-Path $BundleDirectory 'Resources\app\branding\app.ico'
$title = [Text.StringBuilder]::new(256)
$menu = [Text.StringBuilder]::new(256)
[XiaoFDesktop.BrandingProbe]::GetWindowTextW($window, $title, $title.Capacity) | Out-Null
[XiaoFDesktop.BrandingProbe]::GetMenuStringW([XiaoFDesktop.BrandingProbe]::GetMenu($window), 0, $menu, $menu.Capacity, 0x400) | Out-Null
if ($title.ToString() -ne 'XiaoF Video' -or $menu.ToString().Replace('&', '') -ne 'XiaoF Video') {
    throw ('Desktop branding mismatch: title=' + $title + ', menu=' + $menu)
}

$targets = @(
    @{ Name = 'window-small'; Kind = 0 },
    @{ Name = 'window-large'; Kind = 1 },
    @{ Name = 'launcher'; File = Join-Path $BundleDirectory 'bin\launcher.exe' },
    @{ Name = 'runtime'; File = Join-Path $BundleDirectory 'bin\bun.exe' }
)
$icons = foreach ($target in $targets) {
    # Check what Windows actually displays, including the default EXE icon group.
    if ($target.ContainsKey('Kind')) {
        $handle = [XiaoFDesktop.BrandingProbe]::SendMessageW($window, 0x7f, [IntPtr]$target.Kind, [IntPtr]::Zero)
        if ($handle -eq [IntPtr]::Zero) { throw ('Native window icon is missing: ' + $target.Name) }
        $actual = [Drawing.Icon]::FromHandle($handle)
    } else {
        $actual = [Drawing.Icon]::ExtractAssociatedIcon($target.File)
    }
    $bitmap = $actual.ToBitmap()
    $expectedHandle = [XiaoFDesktop.BrandingProbe]::LoadImageW([IntPtr]::Zero, $iconPath, 1, $bitmap.Width, $bitmap.Height, 16)
    if ($expectedHandle -eq [IntPtr]::Zero) { throw 'Cannot load the packaged logo' }
    $expected = [Drawing.Icon]::FromHandle($expectedHandle)
    $expectedBitmap = $expected.ToBitmap()
    try {
        $mismatches = 0
        for ($y = 0; $y -lt $bitmap.Height; $y++) { for ($x = 0; $x -lt $bitmap.Width; $x++) {
            if ($bitmap.GetPixel($x, $y).ToArgb() -ne $expectedBitmap.GetPixel($x, $y).ToArgb()) { $mismatches++ }
        } }
        $bitmap.Save((Join-Path $OutputDirectory ('icon-' + $Phase + '-' + $target.Name + '.png')), [Drawing.Imaging.ImageFormat]::Png)
        if ($mismatches) { throw ('Desktop icon does not match the logo: ' + $target.Name) }
        [pscustomobject]@{ name = $target.Name; width = $bitmap.Width; height = $bitmap.Height; matchingPixels = $bitmap.Width * $bitmap.Height }
    } finally {
        $expectedBitmap.Dispose(); $expected.Dispose()
        [XiaoFDesktop.BrandingProbe]::DestroyIcon($expectedHandle) | Out-Null
        $bitmap.Dispose(); $actual.Dispose()
    }
}

$rectangle = [XiaoFDesktop.BrandingProbe+Rect]::new()
[XiaoFDesktop.BrandingProbe]::GetWindowRect($window, [ref]$rectangle) | Out-Null
$capture = [Drawing.Bitmap]::new($rectangle.Right - $rectangle.Left, $rectangle.Bottom - $rectangle.Top)
$graphics = [Drawing.Graphics]::FromImage($capture)
$context = $graphics.GetHdc()
try { $captured = [XiaoFDesktop.BrandingProbe]::PrintWindow($window, $context, 2) } finally { $graphics.ReleaseHdc($context) }
try {
    if ($captured) {
        $capture.Save((Join-Path $OutputDirectory ('desktop-window-' + $Phase + '.png')), [Drawing.Imaging.ImageFormat]::Png)
        $crop = $capture.Clone([Drawing.Rectangle]::new(0, 0, [Math]::Min(500, $capture.Width), [Math]::Min(150, $capture.Height)), $capture.PixelFormat)
        try { $crop.Save((Join-Path $OutputDirectory ('desktop-branding-' + $Phase + '.png')), [Drawing.Imaging.ImageFormat]::Png) } finally { $crop.Dispose() }
    }
} finally { $graphics.Dispose(); $capture.Dispose() }
@{ title = $title.ToString(); menu = $menu.ToString(); icons = @($icons); captured = $captured } | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $OutputDirectory ('window-branding-' + $Phase + '.json')) -Encoding UTF8
Write-Output ('Native desktop branding passed: ' + $Phase)
