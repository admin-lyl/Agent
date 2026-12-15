param([string]$BundleDirectory, [string]$Installer)
$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\..'))
$testRoot = Join-Path $projectRoot ('build\desktop\first-run-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $testRoot | Out-Null
if ($Installer) {
    $BundleDirectory = Join-Path $testRoot 'installed app'
    $startMenuShortcuts = @('H3 Video Studio', 'XiaoF Video') | ForEach-Object { Join-Path $env:APPDATA ('Microsoft\Windows\Start Menu\Programs\' + $_ + '\' + $_ + '.lnk') }
    $shortcutBefore = @($startMenuShortcuts | ForEach-Object { if (Test-Path -LiteralPath $_) { (Get-FileHash -LiteralPath $_).Hash } else { '' } }) -join '|'
    $isolatedInstaller = Join-Path $testRoot 'Setup.exe'
    Copy-Item -LiteralPath ([IO.Path]::GetFullPath($Installer)) -Destination $isolatedInstaller
    $installProcess = Start-Process -FilePath $isolatedInstaller -ArgumentList @('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/NOICONS', '/SMOKETEST=1', ('/DIR="' + $BundleDirectory + '"'), ('/LOG="' + (Join-Path $testRoot 'install.log') + '"')) -WindowStyle Hidden -PassThru -Wait
    if ($installProcess.ExitCode -ne 0) { throw ('Installer failed: ' + $installProcess.ExitCode) }
    $shortcutAfter = @($startMenuShortcuts | ForEach-Object { if (Test-Path -LiteralPath $_) { (Get-FileHash -LiteralPath $_).Hash } else { '' } }) -join '|'
    if ($shortcutBefore -ne $shortcutAfter) { throw 'The isolated test installation changed a Start Menu shortcut' }
}
if (-not $BundleDirectory) { throw 'Specify -BundleDirectory or -Installer' }
$bundleRoot = [IO.Path]::GetFullPath($BundleDirectory)
$launcher = Join-Path $bundleRoot 'bin\launcher.exe'
$bun = Join-Path $bundleRoot 'bin\bun.exe'
function Test-Processes {
    @(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($bundleRoot + '\', [StringComparison]::OrdinalIgnoreCase) })
}
if ((Test-Processes).Count) { throw 'The test bundle is already running' }
$reservedPort = $null
try {
    # The desktop gets no development tools in PATH and no model/media settings.
    $env:H3_DATA_DIR = Join-Path $testRoot (([char]0x7528).ToString() + [char]0x6237 + ' data')
    $env:H3_BASE_URL = $null
    $env:H3_STORYBOARD_URL = $null
    $env:FFMPEG_PATH = $null
    $env:FFPROBE_PATH = $null
    $env:WEBVIEW2_BROWSER_EXECUTABLE_FOLDER = Join-Path $testRoot 'missing-system-webview'
    $env:Path = $env:SystemRoot + '\System32;' + $env:SystemRoot
    foreach ($phase in @('first', 'restart')) {
        $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
        $listener.Start()
        $debugPort = $listener.LocalEndpoint.Port
        $listener.Stop()
        $env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $testRoot ('webview-' + $phase)
        $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--remote-debugging-port=' + $debugPort
        Start-Process -FilePath $launcher -WorkingDirectory (Split-Path -Parent $launcher) -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $testRoot ($phase + '.stdout.log')) -RedirectStandardError (Join-Path $testRoot ($phase + '.stderr.log')) | Out-Null
        & $bun (Join-Path $PSScriptRoot 'first-run.mjs') $debugPort $phase $testRoot
        if ($LASTEXITCODE -ne 0) { throw ('Native first-run test failed: ' + $phase) }
        $webviews = @(Test-Processes | Where-Object { $_.Name -eq 'msedgewebview2.exe' })
        if (-not $webviews.Count) { throw 'The private WebView2 runtime was not launched' }
        $window = Test-Processes | ForEach-Object { Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue } | Where-Object MainWindowHandle -ne 0 | Select-Object -First 1
        if (-not $window) { throw 'Cannot find the isolated desktop window' }
        & (Join-Path $PSScriptRoot 'window-branding.ps1') -WindowHandle $window.MainWindowHandle -BundleDirectory $bundleRoot -OutputDirectory $testRoot -Phase $phase
        if (-not $window.CloseMainWindow()) { throw 'Cannot close the isolated desktop window' }
        $deadline = [DateTime]::UtcNow.AddSeconds(35)
        while ((Test-Processes).Count -and [DateTime]::UtcNow -lt $deadline) { Start-Sleep -Milliseconds 200 }
        if ((Test-Processes).Count) { throw 'Desktop did not finish its save/quit handshake' }
        if ($phase -eq 'first') {
            $first = Get-Content -LiteralPath (Join-Path $testRoot 'first-run-first.json') -Raw -Encoding UTF8 | ConvertFrom-Json
            $reservedPort = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, ([uri]$first.origin).Port)
            $reservedPort.Start()
        }
    }
    & $bun (Join-Path $PSScriptRoot 'media-smoke.ts') $bundleRoot $testRoot
    if ($LASTEXITCODE -ne 0) { throw 'Native FFmpeg processing failed' }
    Write-Output ('FIRST_RUN_PASS ' + $testRoot)
} finally {
    if ($reservedPort) { $reservedPort.Stop() }
    # Restrict cleanup to processes belonging to this test's exclusive bundle.
    Test-Processes | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}
