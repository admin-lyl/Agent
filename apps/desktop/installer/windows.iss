#ifndef SourceDir
  #error SourceDir must point to the extracted Electrobun application
#endif
#ifndef OutputDir
  #error OutputDir must point to the desktop artifact directory
#endif
#ifndef AppVersion
  #define AppVersion "0.2.0"
#endif
#ifndef AppName
  #define AppName "XiaoF Video"
#endif
#ifndef AppFileName
  #define AppFileName "XiaoFVideo"
#endif

[Setup]
AppId={{24C04C95-3A84-46A9-9222-1E70C66E8BB4}
AppName={#AppName}
AppVersion={#AppVersion}
DefaultDirName={localappdata}\local.h3video.studio\stable\app
DefaultGroupName={#AppName}
UsePreviousGroup=no
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.19041
DisableProgramGroupPage=yes
AllowNoIcons=yes
SetupIconFile={#SourceDir}\Resources\app\branding\app.ico
UninstallDisplayIcon={app}\Resources\app\branding\app.ico
Uninstallable=not SmokeTest
OutputDir={#OutputDir}
OutputBaseFilename={#AppFileName}-{#AppVersion}-Setup-x64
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

[InstallDelete]
Type: files; Name: "{userprograms}\H3 Video Studio\H3 Video Studio.lnk"; Check: not SmokeTest
Type: dirifempty; Name: "{userprograms}\H3 Video Studio"; Check: not SmokeTest
Type: files; Name: "{userdesktop}\H3 Video Studio.lnk"; Check: not SmokeTest

[Icons]
Name: "{group}\{#AppName}"; Filename: "{app}\bin\launcher.exe"; WorkingDir: "{app}\bin"; IconFilename: "{app}\Resources\app\branding\app.ico"; Check: not SmokeTest
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\bin\launcher.exe"; WorkingDir: "{app}\bin"; IconFilename: "{app}\Resources\app\branding\app.ico"; Tasks: desktopicon; Check: not SmokeTest

[Run]
Filename: "{app}\bin\launcher.exe"; WorkingDir: "{app}\bin"; Description: "{cm:LaunchProgram,{#AppName}}"; Flags: nowait postinstall skipifsilent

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
