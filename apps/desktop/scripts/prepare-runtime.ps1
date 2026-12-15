param([switch]$Installer)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\..'))
$cacheRoot = Join-Path $projectRoot '.cache\desktop'
$downloads = Join-Path $cacheRoot 'downloads'
$runtime = Join-Path $cacheRoot 'runtime'
New-Item -ItemType Directory -Path $downloads, $runtime -Force | Out-Null

function Get-VerifiedDownload($name, $url, $sha256) {
    $target = Join-Path $downloads $name
    if (-not (Test-Path -LiteralPath $target)) {
        Write-Host ('Downloading ' + $name)
        Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile ($target + '.partial') -TimeoutSec 900
        $actual = (Get-FileHash -LiteralPath ($target + '.partial') -Algorithm SHA256).Hash
        if ($actual -ne $sha256) { throw ('SHA256 mismatch: ' + $name) }
        Move-Item -LiteralPath ($target + '.partial') -Destination $target
    }
    if ((Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash -ne $sha256) { throw ('Cached download failed SHA256 verification: ' + $target) }
    return $target
}
function Confirm-Publisher($file, $publisher) {
    $signature = Get-AuthenticodeSignature -LiteralPath $file
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notlike ('*' + $publisher + '*')) {
        throw ('Invalid publisher signature: ' + $file + ' (' + $signature.Status + ')')
    }
}

$webviewVersion = '159.0.4402.55'
$ffmpegVersion = '9.1'
$webviewArchive = Get-VerifiedDownload 'webview2-159.0.4402.55-x64.cab' 'https://msedge.sf.dl.delivery.mp.microsoft.com/filestreamingservice/files/23187849-6448-4ddb-a795-f73e2e5381e5/Microsoft.WebView2.FixedVersionRuntime.159.0.4402.55.x64.cab' '959CD7B6A485455E48C4434C8A91D41D35D2F46412AB4C9A75DEF82320BE3FE4'
$ffmpegArchive = Get-VerifiedDownload 'ffmpeg-9.1-essentials_build.zip' 'https://github.com/GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-essentials_build.zip' 'B9BBBB3ACECE000CBEEC994F856649354E52C773807841E78908374B24D658FD'
$webviewTarget = Join-Path $runtime ('webview2\' + $webviewVersion)
$ffmpegTarget = Join-Path $runtime ('ffmpeg\' + $ffmpegVersion)

if (-not (Test-Path -LiteralPath (Join-Path $webviewTarget 'msedgewebview2.exe'))) {
    $expanded = Join-Path $cacheRoot ('expanded-webview2-' + $webviewVersion)
    New-Item -ItemType Directory -Path $expanded, $webviewTarget -Force | Out-Null
    & expand.exe '-F:*' $webviewArchive $expanded | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Expanding WebView2 failed' }
    $executables = @(Get-ChildItem -LiteralPath $expanded -Filter 'msedgewebview2.exe' -Recurse -File)
    if ($executables.Count -ne 1) { throw 'WebView2 archive layout is unexpected' }
    Confirm-Publisher $executables[0].FullName 'Microsoft Corporation'
    Get-ChildItem -LiteralPath $executables[0].Directory.FullName -Force | Copy-Item -Destination $webviewTarget -Recurse -Force
}
Confirm-Publisher (Join-Path $webviewTarget 'msedgewebview2.exe') 'Microsoft Corporation'
if (-not (Test-Path -LiteralPath (Join-Path $ffmpegTarget 'ffprobe.exe'))) {
    $expanded = Join-Path $cacheRoot ('expanded-ffmpeg-' + $ffmpegVersion)
    New-Item -ItemType Directory -Path $expanded, $ffmpegTarget -Force | Out-Null
    Expand-Archive -LiteralPath $ffmpegArchive -DestinationPath $expanded -Force
    $ffmpeg = @(Get-ChildItem -LiteralPath $expanded -Filter 'ffmpeg.exe' -Recurse -File)
    if ($ffmpeg.Count -ne 1) { throw 'FFmpeg archive layout is unexpected' }
    Copy-Item -LiteralPath $ffmpeg[0].FullName, (Join-Path $ffmpeg[0].Directory.FullName 'ffprobe.exe') -Destination $ffmpegTarget -Force
    # Retain the distributor's licenses, version and build/source information.
    Get-ChildItem -LiteralPath $ffmpeg[0].Directory.Parent.FullName -File | Copy-Item -Destination $ffmpegTarget -Force
    $documentation = Join-Path $ffmpeg[0].Directory.Parent.FullName 'doc'
    if (Test-Path -LiteralPath $documentation) { Copy-Item -LiteralPath $documentation -Destination $ffmpegTarget -Recurse -Force }
}
foreach ($tool in @('ffmpeg.exe', 'ffprobe.exe')) {
    & (Join-Path $ffmpegTarget $tool) '-version' | Select-Object -First 1 | Write-Host
    if ($LASTEXITCODE -ne 0) { throw ('Bundled media tool failed: ' + $tool) }
}
# Required by the WebView2 fixed runtime's AppContainer on Windows 10.
& icacls.exe $webviewTarget '/grant' '*S-1-15-2-1:(OI)(CI)(RX)' '*S-1-15-2-2:(OI)(CI)(RX)' '/T' '/Q' | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Setting WebView2 runtime read permissions failed' }
Copy-Item -LiteralPath (Join-Path $PSScriptRoot '..\THIRD_PARTY_NOTICES.md') -Destination $runtime -Force
$manifest = @{ platform = 'win32'; arch = 'x64'; webview2 = @{ version = $webviewVersion; directory = ('webview2/' + $webviewVersion) }; ffmpeg = @{ version = $ffmpegVersion; executable = ('ffmpeg/' + $ffmpegVersion + '/ffmpeg.exe'); probe = ('ffmpeg/' + $ffmpegVersion + '/ffprobe.exe') } }
[IO.File]::WriteAllText((Join-Path $runtime 'runtime.json'), ($manifest | ConvertTo-Json -Depth 4), [Text.UTF8Encoding]::new($false))

if ($Installer) {
    $compilerSetup = Get-VerifiedDownload 'innosetup-7.1.1-x64.exe' 'https://github.com/jrsoftware/issrc/releases/download/is-7_1_1/innosetup-7.1.1-x64.exe' '8A5A6711C3766A6E5FB74F280BA0E3551E719CE94538D901FDBD1F8F9920B3F0'
    $compilerDirectory = Join-Path $cacheRoot 'inno-7.1.1'
    if (-not (Test-Path -LiteralPath (Join-Path $compilerDirectory 'ISCC.exe'))) {
        Confirm-Publisher $compilerSetup 'Pyrsys B.V.'
        $setupProcess = Start-Process -FilePath $compilerSetup -ArgumentList @('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/SP-', '/CURRENTUSER', '/NOICONS', '/PORTABLE=1', ('/DIR="' + $compilerDirectory + '"')) -WindowStyle Hidden -PassThru -Wait
        if ($setupProcess.ExitCode -ne 0) { throw ('Installing Inno Setup compiler failed: ' + $setupProcess.ExitCode) }
    }
    if (-not (Test-Path -LiteralPath (Join-Path $compilerDirectory 'ISCC.exe'))) { throw 'Inno Setup compiler not found' }
}
Write-Host ('Windows runtimes ready: ' + $runtime)
