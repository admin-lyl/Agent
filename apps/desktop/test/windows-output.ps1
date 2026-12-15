param([Parameter(Mandatory = $true)][string]$BunExecutable)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '..\scripts\prepare-windows.ps1')
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\..'))
$testId = [guid]::NewGuid().ToString('N')
$fixture = Join-Path $projectRoot ('build\desktop\windows-output-test-' + $testId)
$dataPath = Join-Path ([IO.Path]::GetTempPath()) ('h3-desktop-output-test-' + $testId)
New-Item -ItemType Directory -Path $fixture, $dataPath | Out-Null
$runtime = (Resolve-Path -LiteralPath $BunExecutable).Path
$binary = Join-Path $fixture 'bin\bun.exe'
New-Item -ItemType Directory -Path (Split-Path -Parent $binary) | Out-Null
Copy-Item -LiteralPath $runtime -Destination $binary
$probe = Join-Path $fixture 'write-probe.mjs'
@'
import { Database } from "bun:sqlite";
import { join } from "node:path";
try {
  const database = new Database(join(process.argv[2], "probe.sqlite"));
  database.exec("CREATE TABLE IF NOT EXISTS probe(value TEXT); INSERT INTO probe VALUES ('ok');");
  database.close();
} catch { process.exit(23); }
'@ | Set-Content -LiteralPath $probe -Encoding UTF8

function Assert-Test([bool]$Condition, [string]$Message) {
  if (-not $Condition) { throw $Message }
}

try {
  # A fresh test directory normally inherits the workspace's low label. Make
  # the fixture explicit so this regression also works in a normal checkout.
  foreach ($item in @(Get-H3OutputItems $fixture)) {
    $access = Get-Acl -LiteralPath $item.FullName
    $temporary = Get-Acl -LiteralPath $item.FullName
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $temporary.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($identity.User, [Security.AccessControl.FileSystemRights]::TakeOwnership, [Security.AccessControl.AccessControlType]::Allow)))
    try {
      Set-Acl -LiteralPath $item.FullName -AclObject $temporary
      $label = if ($item.PSIsContainer) { '(OI)(CI)L' } else { 'L' }
      & "$env:SystemRoot\System32\icacls.exe" $item.FullName /setintegritylevel $label | Out-Null
      if ($LASTEXITCODE -ne 0) { throw 'Creating the low integrity fixture failed' }
    } finally { Set-Acl -LiteralPath $item.FullName -AclObject $access }
  }
  $beforeAcl = (Get-Acl -LiteralPath $binary).Sddl
  $beforeHash = (Get-FileHash -LiteralPath $binary -Algorithm SHA256).Hash
  Assert-Test (-not (Test-H3LowIntegrity $dataPath)) 'The test data directory must have normal integrity'
  & $binary $probe $dataPath
  Assert-Test ($LASTEXITCODE -eq 23) 'The low integrity runtime should fail to write normal user data'
  $rejected = $false
  try { Repair-H3OutputDirectory $fixture -InspectOnly | Out-Null } catch { $rejected = $true }
  Assert-Test $rejected 'Check-only mode must reject low integrity output'

  Assert-Test ((Repair-H3OutputDirectory $fixture -RootOnly) -eq 1) 'The generated parent directory must be repaired'
  Assert-Test (Test-H3LowIntegrity $binary) 'Root-only repair must not traverse unrelated existing output'
  $repaired = Repair-H3OutputDirectory $fixture
  Assert-Test ($repaired -ge 2) 'Existing directories and executables must be repaired'
  Assert-Test ((Get-Acl -LiteralPath $binary).Sddl -eq $beforeAcl) 'Repair changed the runtime DACL'
  Assert-Test ((Get-FileHash -LiteralPath $binary -Algorithm SHA256).Hash -eq $beforeHash) 'Repair changed executable bytes'
  & $binary $probe $dataPath
  Assert-Test ($LASTEXITCODE -eq 0) 'The repaired runtime could not write normal user data'
  $newDirectory = Join-Path $fixture 'new-build'
  New-Item -ItemType Directory -Path $newDirectory | Out-Null
  $newBinary = Join-Path $newDirectory 'bun.exe'
  Copy-Item -LiteralPath $runtime -Destination $newBinary
  Assert-Test (-not (Test-H3LowIntegrity $newBinary)) 'New builds must inherit normal integrity'
  Assert-Test ((Repair-H3OutputDirectory $fixture) -eq 0) 'A repeated repair must make no changes'
  Repair-H3OutputDirectory $fixture -InspectOnly | Out-Null
  Write-Output 'WINDOWS_OUTPUT_PASS: reproduced write denial; repaired existing and future executables; preserved bytes and DACL; repeat/check-only passed.'
} finally {
  # Delete only the two uniquely named directories created by this test.
  foreach ($entry in @(
    @{ Path = $fixture; Parent = (Join-Path $projectRoot 'build\desktop') },
    @{ Path = $dataPath; Parent = [IO.Path]::GetTempPath() }
  )) {
    $resolved = [IO.Path]::GetFullPath($entry.Path)
    $parentPrefix = [IO.Path]::GetFullPath($entry.Parent).TrimEnd('\') + '\'
    if (-not $resolved.StartsWith($parentPrefix, [StringComparison]::OrdinalIgnoreCase) -or
        -not $resolved.EndsWith($testId, [StringComparison]::Ordinal)) { throw 'Unexpected test cleanup path' }
    Remove-Item -LiteralPath $resolved -Recurse -Force
  }
}
