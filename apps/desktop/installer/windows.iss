#ifndef SourceDir
  #error SourceDir must point to the extracted Electrobun application
#endif
#ifndef OutputDir
  #error OutputDir must point to the desktop artifact directory
#endif
#ifndef AppVersion
  #define AppVersion "0.2.0"
#endif

[Setup]
AppId={{24C04C95-3A84-46A9-9222-1E70C66E8BB4}
AppName=H3 Video Studio
AppVersion={#AppVersion}
DefaultDirName={localappdata}\local.h3video.studio\stable\app
DefaultGroupName=H3 Video Studio
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.19041
DisableProgramGroupPage=yes
AllowNoIcons=yes
UninstallDisplayIcon={app}\bin\launcher.exe
Uninstallable=not SmokeTest
OutputDir={#OutputDir}
OutputBaseFilename=H3VideoStudio-{#AppVersion}-Setup-x64
Compression=lzma2/fast
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes
RestartApplications=no
SetupLogging=yes

[Languages]
Name: "chinesesimplified"; MessagesFile: "compiler:Languages\ChineseSimplified.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; Flags: unchecked

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\H3 Video Studio"; Filename: "{app}\bin\launcher.exe"; WorkingDir: "{app}\bin"; Check: not SmokeTest
Name: "{autodesktop}\H3 Video Studio"; Filename: "{app}\bin\launcher.exe"; WorkingDir: "{app}\bin"; Tasks: desktopicon; Check: not SmokeTest

[Run]
Filename: "{app}\bin\launcher.exe"; WorkingDir: "{app}\bin"; Description: "{cm:LaunchProgram,H3 Video Studio}"; Flags: nowait postinstall skipifsilent

[Code]
function SmokeTest: Boolean;
begin
  Result := ExpandConstant('{param:SMOKETEST|0}') = '1';
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  ResultCode: Integer;
  RuntimeDir: String;
begin
  if CurStep = ssPostInstall then begin
    RuntimeDir := ExpandConstant('{app}\Resources\app\runtime\webview2');
    if not Exec(ExpandConstant('{sys}\icacls.exe'), '"' + RuntimeDir + '" /grant *S-1-15-2-1:(OI)(CI)(RX) *S-1-15-2-2:(OI)(CI)(RX) /T /Q', '', SW_HIDE, ewWaitUntilTerminated, ResultCode) or (ResultCode <> 0) then
      RaiseException('Could not prepare the bundled WebView2 runtime. Please reinstall.');
  end;
end;
