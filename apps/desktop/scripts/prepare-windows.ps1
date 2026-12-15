param([switch]$CheckOnly)

$ErrorActionPreference = 'Stop'

# Read only the mandatory label. Reading the complete SACL would require admin
# privileges; a normal desktop build must work with the current user's token.
if (-not ('H3Desktop.FileIntegrity' -as [type])) {
  Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;

namespace H3Desktop {
  public static class FileIntegrity {
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, EntryPoint = "GetNamedSecurityInfoW")]
    private static extern uint GetNamedSecurityInfo(string path, int type, uint information,
      out IntPtr owner, out IntPtr group, out IntPtr dacl, out IntPtr sacl, out IntPtr descriptor);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true,
      EntryPoint = "ConvertSecurityDescriptorToStringSecurityDescriptorW")]
    private static extern bool ConvertDescriptor(IntPtr descriptor, uint revision, uint information,
      out IntPtr text, out uint length);
    [DllImport("kernel32.dll")]
    private static extern IntPtr LocalFree(IntPtr memory);

    public static string ReadLabel(string path) {
      IntPtr owner, group, dacl, sacl, descriptor;
      uint error = GetNamedSecurityInfo(path, 1, 0x10, out owner, out group, out dacl, out sacl, out descriptor);
      if (error != 0) throw new Win32Exception((int)error, path);
      try {
        IntPtr text;
        uint length;
        if (!ConvertDescriptor(descriptor, 1, 0x10, out text, out length))
          throw new Win32Exception(Marshal.GetLastWin32Error(), path);
        try { return Marshal.PtrToStringUni(text); }
        finally { LocalFree(text); }
      } finally { LocalFree(descriptor); }
    }
  }
}
'@
}

function Test-H3LowIntegrity([string]$Path) {
  $label = [H3Desktop.FileIntegrity]::ReadLabel($Path)
  return $label -match ';;;(?:LW|UN|S-1-16-(?:0|4096))\)'
}

function Assert-H3PlainPath([string]$Path) {
  $cursor = [IO.Path]::GetFullPath($Path)
  while ($cursor) {
    if (Test-Path -LiteralPath $cursor) {
      $item = Get-Item -LiteralPath $cursor -Force
      if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
        throw "Refusing to change build labels through a link or junction: $cursor"
      }
    }
    $cursor = [IO.Path]::GetDirectoryName($cursor)
  }
}

function Get-H3OutputItems([string]$Path) {
  $item = Get-Item -LiteralPath $Path -Force
  if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
    throw "Refusing to change a linked build output: $Path"
  }
  if ($item.PSIsContainer) {
    $item
    foreach ($child in Get-ChildItem -LiteralPath $Path -Force) {
      Get-H3OutputItems $child.FullName
    }
  } elseif ($item.Extension -ieq '.exe') {
    $item
  }
}

function Repair-H3OutputDirectory([string]$Path, [switch]$InspectOnly, [switch]$RootOnly) {
  Assert-H3PlainPath $Path
  if (-not (Test-Path -LiteralPath $Path)) {
    if ($InspectOnly) { return 0 }
    New-Item -ItemType Directory -Path $Path -Force | Out-Null
  }
  # Enumerate and reject reparse points before changing any existing item.
  $items = if ($RootOnly) { @(Get-Item -LiteralPath $Path -Force) } else { @(Get-H3OutputItems $Path) }
  $changed = 0
  foreach ($item in $items) {
    if (-not (Test-H3LowIntegrity $item.FullName)) { continue }
    if ($InspectOnly) { throw "Low integrity desktop output: $($item.FullName). Run bun run repair:desktop in a normal PowerShell window." }

    $originalAcl = Get-Acl -LiteralPath $item.FullName
    $originalAccess = $originalAcl.GetSecurityDescriptorSddlForm([Security.AccessControl.AccessControlSections]::Access)
    $modifiedAcl = Get-Acl -LiteralPath $item.FullName
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    # Setting a mandatory label needs WRITE_OWNER. Grant it only to the current
    # owner for this operation, then restore the original DACL in finally.
    $rule = New-Object Security.AccessControl.FileSystemAccessRule($identity.User, [Security.AccessControl.FileSystemRights]::TakeOwnership, [Security.AccessControl.AccessControlType]::Allow)
    $modifiedAcl.AddAccessRule($rule)
    $accessChanged = $false
    try {
      Set-Acl -LiteralPath $item.FullName -AclObject $modifiedAcl
      $accessChanged = $true
      $level = if ($item.PSIsContainer) { '(OI)(CI)M' } else { 'M' }
      $result = & "$env:SystemRoot\System32\icacls.exe" $item.FullName /setintegritylevel $level 2>&1
      if ($LASTEXITCODE -ne 0) { throw ($result -join [Environment]::NewLine) }
    } finally {
      if ($accessChanged) {
        $restoreAcl = Get-Acl -LiteralPath $item.FullName
        $restoreAcl.SetSecurityDescriptorSddlForm($originalAccess, [Security.AccessControl.AccessControlSections]::Access)
        Set-Acl -LiteralPath $item.FullName -AclObject $restoreAcl
      }
    }
    if (Test-H3LowIntegrity $item.FullName) { throw "Build output still has low integrity: $($item.FullName)" }
    $changed++
  }
  return $changed
}

function Initialize-H3WindowsOutput {
  $groups = (& "$env:SystemRoot\System32\whoami.exe" /groups /fo csv /nh) -join "`n"
  if ($LASTEXITCODE -ne 0 -or $groups -notmatch 'S-1-16-(\d+)' -or [int]$Matches[1] -lt 8192) {
    throw 'Desktop builds require a normal Windows user process. Run the command in a normal PowerShell window, outside a low integrity sandbox.'
  }
  $projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\..'))
  # Electrobun replaces the artifacts directory during packaging. Its parent
  # must also have a normal inheritable label so the new directory stays usable.
  # Existing diagnostics under this parent are deliberately not traversed.
  $changed = Repair-H3OutputDirectory (Join-Path $projectRoot 'build\desktop') -InspectOnly:$CheckOnly -RootOnly
  foreach ($relativePath in @('build\desktop\app', 'build\desktop\artifacts')) {
    $changed += Repair-H3OutputDirectory (Join-Path $projectRoot $relativePath) -InspectOnly:$CheckOnly
  }
  Write-Output "Windows desktop output labels checked ($changed repaired)."
}

if ($MyInvocation.InvocationName -ne '.') { Initialize-H3WindowsOutput }
