param(
  [switch]$SkipModelService,
  [switch]$NoBrowser,
  [switch]$NoInstall
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new()

$projectRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$webPort = if ($env:H3_WEB_PORT) { [int]$env:H3_WEB_PORT } else { 5174 }
$apiPort = if ($env:PORT) { [int]$env:PORT } else { 3100 }
if ($webPort -lt 1 -or $webPort -gt 65535 -or $apiPort -lt 1 -or $apiPort -gt 65535 -or $webPort -eq $apiPort) {
  throw "H3_WEB_PORT and PORT must be distinct integers between 1 and 65535."
}
$webUrl = "http://localhost:$webPort/app/home"
$modelUrl = if ($env:H3_BASE_URL) { ($env:H3_BASE_URL).TrimEnd("/") } else { "http://127.0.0.1:8188" }
$bun = Get-Command bun.exe -ErrorAction SilentlyContinue
if (-not $bun) {
  $bunCandidate = Join-Path $env:USERPROFILE ".bun\bin\bun.exe"
  if (Test-Path $bunCandidate) { $bun = Get-Item $bunCandidate }
}
if ($bun) {
  $bunCommand = $bun.Source
  $bunArgs = @()
} else {
  $npm = Get-Command npm.cmd -ErrorAction SilentlyContinue
  if (-not $npm) {
    throw "Bun was not found. Install Bun 1.4 or newer: https://bun.sh/"
  }
  $bunCommand = $npm.Source
  $bunArgs = @("exec", "--yes", "bun", "--")
}

function Write-Step([string]$Message) {
  Write-Host "`n==> $Message" -ForegroundColor Cyan
}

function Test-TcpPort([int]$Port) {
  $client = [System.Net.Sockets.TcpClient]::new()
  try {
    $result = $client.BeginConnect("127.0.0.1", $Port, $null, $null)
    if (-not $result.AsyncWaitHandle.WaitOne(500)) { return $false }
    $client.EndConnect($result)
    return $true
  } catch {
    return $false
  } finally {
    $client.Dispose()
  }
}

function Test-Http([string]$Url, [int]$TimeoutSeconds = 2) {
  try {
    Invoke-WebRequest -UseBasicParsing -Uri $Url -TimeoutSec $TimeoutSeconds | Out-Null
    return $true
  } catch {
    return $false
  }
}

function Open-WhenReady([string]$Url) {
  $escapedUrl = $Url.Replace("'", "''")
  $command = "for (`$attempt = 0; `$attempt -lt 90; `$attempt++) { try { Invoke-WebRequest -UseBasicParsing -Uri '$escapedUrl' -TimeoutSec 1 | Out-Null; Start-Process '$escapedUrl'; exit 0 } catch { Start-Sleep -Seconds 1 } }"
  $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($command))
  Start-Process powershell.exe -WindowStyle Hidden -ArgumentList @(
    "-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", $encoded
  ) | Out-Null
}

Set-Location $projectRoot
Write-Host "H3 Video Studio one-click startup" -ForegroundColor Green
Write-Host "Project: $projectRoot"

$webRunning = Test-TcpPort $webPort
$apiRunning = Test-TcpPort $apiPort
if ($webRunning -xor $apiRunning) {
  $occupied = if ($webRunning) { $webPort } else { $apiPort }
  throw "Port $occupied is already in use. Close the program using it, then try again."
}

if (-not $SkipModelService -and $modelUrl -eq "http://127.0.0.1:8188") {
  Write-Step "Checking the local MiniMax H3 service"
  if (Test-Http "$modelUrl/system_stats") {
    Write-Host "The local H3 service is already running." -ForegroundColor Green
  } else {
    $wsl = Get-Command wsl.exe -ErrorAction SilentlyContinue
    if ($wsl) {
      $launcherName = "$([char]0x542F)$([char]0x52A8)_H3.sh"
      $h3Launcher = "/home/h3/H3_project_app/$launcherName"
      & $wsl.Source -u h3 -- test -f $h3Launcher
      if ($LASTEXITCODE -eq 0) {
        Write-Host "Starting the H3 service in WSL. This may take a moment..."
        & $wsl.Source -u h3 -- bash $h3Launcher --services-only
        if ($LASTEXITCODE -ne 0) {
          Write-Warning "The H3 startup script reported an error. The Studio will still start."
        }
      } else {
        Write-Warning "The WSL H3 startup script was not found. Video generation will be unavailable."
      }
    } else {
      Write-Warning "WSL was not found. Video generation will be unavailable."
    }
  }
} elseif (-not $SkipModelService) {
  Write-Host "Using external H3 service: $modelUrl"
}

if ($webRunning -and $apiRunning) {
  Write-Host "H3 Video Studio is already running: $webUrl" -ForegroundColor Green
  if (-not $NoBrowser) { Start-Process $webUrl }
  exit 0
}

if (-not $NoInstall -and -not (Test-Path (Join-Path $projectRoot "node_modules"))) {
  Write-Step "Checking project dependencies"
  & $bunCommand @bunArgs install --frozen-lockfile
  if ($LASTEXITCODE -ne 0) { throw "Dependency installation failed." }
}

Write-Step "Starting H3 Video Studio"
Write-Host "Open: $webUrl"
Write-Host "Press Ctrl+C to stop the Studio." -ForegroundColor DarkGray
if (-not $NoBrowser) { Open-WhenReady $webUrl }

& $bunCommand @bunArgs run dev
if ($LASTEXITCODE -ne 0) {
  throw ("H3 Video Studio exited with code {0}." -f $LASTEXITCODE)
}
