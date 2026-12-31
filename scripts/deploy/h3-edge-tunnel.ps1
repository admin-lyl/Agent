param(
  [string]$KeyPath = (Join-Path $env:USERPROFILE '.ssh/id_ed25519_h3_edge')
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$webRoot = Join-Path $projectRoot 'apps/web'
$vite = Join-Path $webRoot 'node_modules/vite/bin/vite.js'
$node = (Get-Command node.exe).Source
$ssh = Join-Path $env:WINDIR 'System32/OpenSSH/ssh.exe'
$knownHosts = Join-Path $env:USERPROFILE '.ssh/known_hosts'
$logPath = Join-Path $projectRoot '.cache/h3-edge-tunnel.local.log'
$sshLogPath = Join-Path $projectRoot '.cache/h3-edge-tunnel.ssh.log'

if (-not (Test-Path -LiteralPath $vite)) { throw "Vite not found: $vite" }
if (-not (Test-Path -LiteralPath $ssh)) { throw "Windows OpenSSH not found: $ssh" }
if (-not (Test-Path -LiteralPath $KeyPath)) { throw "SSH key not found: $KeyPath" }

$mutex = [Threading.Mutex]::new($false, 'Local\H3VideoEdgeTunnelSupervisor')
if (-not $mutex.WaitOne(0, $false)) { exit 0 }

$forward = @(
  '-N', '-T', '-i', $KeyPath,
  '-o', 'BatchMode=yes',
  '-o', 'ExitOnForwardFailure=yes',
  '-o', 'ServerAliveInterval=30',
  '-o', 'ServerAliveCountMax=3',
  '-o', 'StrictHostKeyChecking=yes',
  '-o', "UserKnownHostsFile=$knownHosts",
  '-E', $sshLogPath,
  '-R', '127.0.0.1:25174:127.0.0.1:5175',
  '-R', '127.0.0.1:23100:127.0.0.1:3100',
  'h3-tunnel@123.56.23.79'
)

$existingTunnel = Get-CimInstance Win32_Process -Filter "Name = 'ssh.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -like '*id_ed25519_h3_edge*' -and $_.CommandLine -like '*25174*' } |
  Select-Object -First 1
$sshProcess = if ($existingTunnel) { Get-Process -Id $existingTunnel.ProcessId -ErrorAction SilentlyContinue } else { $null }
try {
  while ($true) {
    $viteListening = Get-NetTCPConnection -State Listen -LocalPort 5175 -ErrorAction SilentlyContinue
    if (-not $viteListening) {
      Start-Process -FilePath $node -ArgumentList @($vite, '--host', '127.0.0.1', '--port', '5175', '--strictPort', '--base', '/edge/') -WorkingDirectory $webRoot -WindowStyle Hidden
      Start-Sleep -Seconds 2
    }

    if (-not $sshProcess -or $sshProcess.HasExited) {
      $stamp = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'
      Add-Content -LiteralPath $logPath -Value "[$stamp] Starting SSH reverse tunnels"
      $sshProcess = Start-Process -FilePath $ssh -ArgumentList $forward -WindowStyle Hidden -PassThru
    }
    Start-Sleep -Seconds 10
  }
} finally {
  $mutex.ReleaseMutex()
  $mutex.Dispose()
}
