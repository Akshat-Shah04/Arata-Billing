; Billing Software installer (Inno Setup 6.3 or newer).
; Build:  powershell installer\build.ps1   then   ISCC.exe /DAppVersion=1.1.1 installer\billing.iss
; The GitHub Actions workflow .github/workflows/release.yml does both automatically.

; Two editions are built from this one script:
;   the standard one (no extra option), and
;   /DEdition=Arata   a separate copy for Arata Associates LLP: one administrator and no staff accounts, with payroll.
; Everything that identifies an installed copy differs (id, folders, service, firewall rule, usual port), so both can be on
; the same PC without touching each other's data.

#ifndef AppVersion
  #define AppVersion "0.0.0-dev"
#endif
#ifndef Edition
  #define Edition "Standard"
#endif
#if Edition == "Arata"
  #define AppName "Arata Billing"
  #define FirmName "Arata Associates LLP"
  #define AppGuid "{{2D7B9E64-0A5C-4C1F-9E38-B1C64A7F5D20}"
  #define ServiceName "ArataBilling"
  #define DefaultPort "4100"
  #define SetupName "ArataBilling-Setup"
  #define OpenNote " and finish the setup"
  #define ArtFolder "arata"
  #define AppIcon "arata\app.ico"
  #define ProjectUrl "https://github.com/Akshat-Shah04/Arata-Billing"
  ; Where the installed copy looks once a day for a newer release. It works while the project is public.
  #define UpdateUrl "https://api.github.com/repos/Akshat-Shah04/Arata-Billing/releases/latest"
#else
  #define AppName "Billing Software"
  #define FirmName "Billing Software"
  #define AppGuid "{{8F0C3B52-6B1E-4D0B-9B64-5C2E1F7A9D31}"
  #define ServiceName "BillingSoftware"
  #define DefaultPort "4000"
  #define SetupName "BillingSoftware-Setup"
  #define OpenNote ""
  #define ArtFolder "assets"
  #define AppIcon "assets\billing.ico"
  #define ProjectUrl "https://github.com/Akshat-Shah04/billing-software"
#endif
#define DataFolder ServiceName
#define FirewallRule AppName

[Setup]
AppId={#AppGuid}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher=Akshat Shah
AppPublisherURL={#ProjectUrl}
AppSupportURL={#ProjectUrl}/issues
DefaultDirName={autopf}\{#AppName}
DefaultGroupName={#AppName}
DisableProgramGroupPage=yes
OutputDir=output
OutputBaseFilename={#SetupName}-{#AppVersion}
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
; Large enough to read from a chair's distance, and still inside a 1366 x 768 laptop screen. The type is larger too: [LangOptions].
WizardSizePercent=122,120
DisableWelcomePage=no
LicenseFile=staging\terms.rtf
AppCopyright=Copyright (c) 2026-2027 Akshat Shah
SetupIconFile={#AppIcon}
; The dark panel at the left of every page, drawn by installer/panel.py. Setup picks the one for the screen's scaling.
WizardImageFile={#ArtFolder}\wizard-100.bmp,{#ArtFolder}\wizard-125.bmp,{#ArtFolder}\wizard-150.bmp,{#ArtFolder}\wizard-175.bmp,{#ArtFolder}\wizard-200.bmp
WizardSmallImageFile={#ArtFolder}\wizard-small-100.bmp,{#ArtFolder}\wizard-small-125.bmp,{#ArtFolder}\wizard-small-150.bmp,{#ArtFolder}\wizard-small-175.bmp,{#ArtFolder}\wizard-small-200.bmp
PrivilegesRequired=admin
; One setup file for every Windows 10 and 11 PC: 64-bit Intel/AMD, ARM (Snapdragon) and 32-bit.
; The matching Node.js is chosen in [Files] below. 64-bit and ARM PCs install into "Program Files".
ArchitecturesInstallIn64BitMode=x64compatible or arm64
; Windows 10 version 1607 (Anniversary Update) or newer, which includes .NET Framework 4.6.2 for the service wrapper.
MinVersion=10.0.14393
UninstallDisplayName={#AppName}
UninstallDisplayIcon={app}\billing.ico
VersionInfoDescription={#AppName} Setup
CloseApplications=no
SetupLogging=yes
InfoBeforeFile=staging\info-before.rtf
InfoAfterFile=staging\info-after.rtf
DisableReadyPage=no

[LangOptions]
DialogFontName=Segoe UI
DialogFontSize=10
WelcomeFontName=Segoe UI Semibold
WelcomeFontSize=18

[Messages]
WindowsVersionNotSupported={#AppName} needs Windows 10 (version 1607 or newer) or Windows 11. Please update Windows first: Settings > Update & Security > Windows Update.
SetupAppTitle={#AppName} Setup
SetupWindowTitle={#AppName} {#AppVersion}
WelcomeLabel1=Welcome to {#AppName}
WelcomeLabel2=This puts version {#AppVersion} on this computer. It takes about five minutes.%n%nEveryone in the office then uses it in a web browser, so nothing has to be installed on the other computers. All your data stays here, on this computer.%n%nClose other programs, then press Next.
ClickNext=
WizardLicense=Terms of use
LicenseLabel=Please read these before you go on.
LicenseLabel3=What you may do with the software, and what it does not promise. Accept the terms to go on.
LicenseAccepted=I &accept the terms
LicenseNotAccepted=I &do not accept them
WizardInfoBefore=Before you start
InfoBeforeLabel=Which computer to use, what it needs, and what setup changes.
InfoBeforeClickLabel=Press Next when you are ready.
WizardReady=Ready to install
ReadyLabel1=Setup has everything it needs.
ReadyLabel2a=Look through this once, then press Install. Press Back to change something.
ReadyLabel2b=Press Install to begin.
WizardPreparing=Getting ready
PreparingDesc=Setup is getting ready to install {#AppName}.
WizardInstalling=Installing
InstallingLabel=Please wait. Keep this window open and the computer on.
WizardInfoAfter=First steps
InfoAfterLabel=What to do after this window closes.
InfoAfterClickLabel=Press Next to finish.
FinishedHeadingLabel={#AppName} is ready
ClickFinish=Press Finish to close setup.

[Tasks]
Name: "desktopicon"; Description: "Create a &desktop shortcut that opens {#AppName}"; GroupDescription: "Shortcuts:"

[Dirs]
Name: "{commonappdata}\{#DataFolder}"
Name: "{commonappdata}\{#DataFolder}\logs"

[InstallDelete]
; Remove files from an older version before copying the new ones.
Type: filesandordirs; Name: "{app}\server\dist"
Type: filesandordirs; Name: "{app}\server\node_modules"
Type: filesandordirs; Name: "{app}\server\assets"
Type: filesandordirs; Name: "{app}\client\dist"
Type: filesandordirs; Name: "{app}\node"

[Files]
; Exactly one Node.js is installed, the one that runs natively on this PC.
Source: "staging\node\arm64\*"; DestDir: "{app}\node"; Check: UseNodeArm64; Flags: ignoreversion
Source: "staging\node\x64\*"; DestDir: "{app}\node"; Check: UseNodeX64; Flags: ignoreversion
Source: "staging\node\x86\*"; DestDir: "{app}\node"; Check: UseNodeX86; Flags: ignoreversion
Source: "staging\server\*"; DestDir: "{app}\server"; Flags: recursesubdirs createallsubdirs ignoreversion
Source: "staging\client\*"; DestDir: "{app}\client"; Flags: recursesubdirs createallsubdirs ignoreversion
Source: "staging\service\*"; DestDir: "{app}\service"; Flags: recursesubdirs createallsubdirs ignoreversion
Source: "staging\tools\*"; DestDir: "{app}\tools"; Flags: recursesubdirs createallsubdirs ignoreversion
Source: "staging\legal\*"; DestDir: "{app}\legal"; Flags: ignoreversion
Source: "{#AppIcon}"; DestDir: "{app}"; DestName: "billing.ico"; Flags: ignoreversion
#if Edition == "Arata"
; The firm's own logo, used until another one is uploaded in Settings.
Source: "arata\brand\*"; DestDir: "{app}\brand"; Flags: ignoreversion
#endif

[INI]
Filename: "{app}\{#AppName}.url"; Section: "InternetShortcut"; Key: "URL"; String: "http://localhost:{code:GetPort}"
Filename: "{app}\{#AppName}.url"; Section: "InternetShortcut"; Key: "IconFile"; String: "{app}\billing.ico"
Filename: "{app}\{#AppName}.url"; Section: "InternetShortcut"; Key: "IconIndex"; String: "0"

[Icons]
Name: "{group}\Open {#AppName}"; Filename: "{app}\{#AppName}.url"; IconFilename: "{app}\billing.ico"
Name: "{group}\Backups folder"; Filename: "{commonappdata}\{#DataFolder}\backups"
Name: "{group}\Log files"; Filename: "{commonappdata}\{#DataFolder}\logs"
Name: "{group}\Reset administrator password"; Filename: "{app}\tools\reset-password.cmd"; IconFilename: "{app}\billing.ico"
Name: "{group}\Terms of use"; Filename: "{app}\legal\Terms of use.txt"
Name: "{group}\Uninstall {#AppName}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\{#AppName}.url"; IconFilename: "{app}\billing.ico"; Tasks: desktopicon

[Run]
Filename: "http://localhost:{code:GetPort}"; Description: "Open {#AppName} now{#OpenNote}"; Flags: postinstall shellexec skipifsilent

[UninstallDelete]
Type: files; Name: "{app}\{#AppName}.url"
Type: filesandordirs; Name: "{app}\server"
Type: filesandordirs; Name: "{app}\service"
Type: dirifempty; Name: "{app}"

[Code]
const
  // Changes when the terms change, so that an update asks for them once and not every time.
  TermsDate = '2027-01-01';
  StepCount = 7;
var
  Side: TPanel;
  SideBar: TPanel;
  StepLabels: array of TLabel;
  StepShown: array of Boolean;
  Running: Boolean; // it answered after it was started
  PortPage: TInputQueryWizardPage;
  ClientDirPage: TInputDirWizardPage;
  AdminPage: TInputQueryWizardPage;
  PasswordPage: TInputQueryWizardPage;
  ExistingData: Boolean;

// ---- Which Node.js to install ----
function UseNodeArm64: Boolean;
begin
  Result := IsArm64;
end;

function UseNodeX64: Boolean;
begin
  Result := IsWin64 and not IsArm64;
end;

function UseNodeX86: Boolean;
begin
  Result := not IsWin64;
end;

function DataDir: String;
begin
  Result := ExpandConstant('{commonappdata}\{#DataFolder}');
end;

function RunHidden(const FileName, Params, WorkDir: String): Integer;
var
  ResultCode: Integer;
begin
  if not Exec(FileName, Params, WorkDir, SW_HIDE, ewWaitUntilTerminated, ResultCode) then
    ResultCode := -1;
  Result := ResultCode;
end;

// True when another program is already listening on this TCP port. Reads netstat's numeric columns only,
// because the state words ("LISTENING") are translated on non-English Windows.
function PortInUse(Port: Integer): Boolean;
var
  Tmp: String;
  Lines: TArrayOfString;
  I, Code: Integer;
begin
  Result := False;
  Tmp := ExpandConstant('{tmp}\netstat.txt');
  if not Exec(ExpandConstant('{cmd}'), '/C netstat -ano -p TCP > "' + Tmp + '"', '', SW_HIDE, ewWaitUntilTerminated, Code) then Exit;
  if not LoadStringsFromFile(Tmp, Lines) then Exit;
  for I := 0 to GetArrayLength(Lines) - 1 do
    // A listening socket has this port as its local address and ":0" as its remote address.
    if (Pos(':' + IntToStr(Port) + ' ', Lines[I]) > 0) and (Pos(':0 ', Lines[I]) > 0) then
    begin
      Result := True;
      Exit;
    end;
end;

// Waits until the server answers on /api/health (the first start creates the database, which takes a few seconds).
function WaitForServer(Port: String; Seconds: Integer): Boolean;
var
  Http: Variant;
  I: Integer;
begin
  Result := False;
  for I := 1 to Seconds do
  begin
    try
      Http := CreateOleObject('WinHttp.WinHttpRequest.5.1');
      Http.SetTimeouts(1000, 1000, 1000, 2000);
      Http.Open('GET', 'http://127.0.0.1:' + Port + '/api/health', False);
      Http.Send('');
      if Http.Status = 200 then
      begin
        Result := True;
        Exit;
      end;
    except
    end;
    Sleep(1000);
  end;
end;

function SavedPort: String;
var
  Saved: AnsiString;
begin
  Result := '';
  if LoadStringFromFile(DataDir + '\port.txt', Saved) then Result := Trim(String(Saved));
end;

function GetPort(Param: String): String;
begin
  Result := Trim(PortPage.Values[0]);
end;

function XmlEscape(S: String): String;
begin
  StringChangeEx(S, '&', '&amp;', True);
  Result := S;
end;

function Slashes(S: String): String;
begin
  StringChangeEx(S, '\', '/', True);
  Result := S;
end;

function IsSafeUsernameChar(C: Char): Boolean;
begin
  Result := ((C >= 'a') and (C <= 'z')) or ((C >= '0') and (C <= '9')) or (C = '.') or (C = '_') or (C = '-');
end;

function GetClientDir: String;
begin
  Result := RemoveBackslashUnlessRoot(Trim(ClientDirPage.Values[0]));
end;

#if Edition == "Arata"
// Uses the port of the earlier installation, or else the first one from {#DefaultPort} up that no other program uses.
procedure PickFreePort;
var
  P: Integer;
begin
  if SavedPort <> '' then Exit;
  for P := {#DefaultPort} to {#DefaultPort} + 20 do
    if not PortInUse(P) then
    begin
      PortPage.Values[0] := IntToStr(P);
      Exit;
    end;
end;
#endif

function TermsAccepted: Boolean;
var
  S: AnsiString;
begin
  Result := LoadStringFromFile(DataDir + '\terms-accepted.txt', S) and (Trim(String(S)) = TermsDate);
end;

// Which step of the list at the left a page belongs to.
function StepOf(PageID: Integer): Integer;
begin
  if PageID = wpWelcome then Result := 0
  else if PageID = wpLicense then Result := 1
  else if PageID = wpInfoBefore then Result := 2
  else if (PageID = AdminPage.ID) or (PageID = PasswordPage.ID) then Result := 4
  else if (PageID = wpReady) or (PageID = wpPreparing) or (PageID = wpInstalling) then Result := 5
  else if (PageID = wpInfoAfter) or (PageID = wpFinished) then Result := 6
  else Result := 3;
end;

// The dark panel at the left with the logo and the steps. It is there on every page, so it is always clear how much is left.
procedure BuildSide;
var
  W, I, Y: Integer;
  Art: TBitmapImage;
  Names: array of String;
  Foot: TLabel;
begin
  W := ScaleX(214);
  WizardForm.ClientWidth := WizardForm.ClientWidth + W;
  WizardForm.OuterNotebook.Left := W;
  WizardForm.OuterNotebook.Width := WizardForm.ClientWidth - W;
  WizardForm.Bevel.Left := W;
  WizardForm.Bevel.Width := WizardForm.ClientWidth - W;

  Side := TPanel.Create(WizardForm);
  Side.Parent := WizardForm;
  Side.SetBounds(0, 0, W, WizardForm.ClientHeight);
  Side.Anchors := [akLeft, akTop, akBottom]; // setup makes the window taller after this
  Side.BevelOuter := bvNone;
  Side.ParentBackground := False;
  Side.Color := $1A0E07;

  Art := TBitmapImage.Create(WizardForm);
  Art.Parent := Side;
  Art.SetBounds(0, 0, W, WizardForm.ClientHeight);
  Art.Anchors := [akLeft, akTop, akBottom];
  Art.Stretch := True;
  Art.Bitmap := WizardForm.WizardBitmapImage.Bitmap;

  Names := ['Welcome', 'Terms of use', 'Before you start', 'Client folders', 'Your login', 'Install', 'Ready'];
#if Edition != "Arata"
  Names[3] := 'Your choices';
#endif
  SetArrayLength(StepLabels, StepCount);
  SetArrayLength(StepShown, StepCount);
  for I := 0 to StepCount - 1 do StepShown[I] := True;
  if ExistingData then
  begin
    StepShown[1] := not TermsAccepted;
    StepShown[4] := False;
#if Edition == "Arata"
    StepShown[2] := False;
    StepShown[3] := False;
#endif
  end;
  Y := ScaleY(150);
  for I := 0 to StepCount - 1 do
    if StepShown[I] then
    begin
      StepLabels[I] := TLabel.Create(WizardForm);
      StepLabels[I].Parent := Side;
      StepLabels[I].Transparent := True;
      StepLabels[I].AutoSize := True;
      StepLabels[I].Left := ScaleX(30);
      StepLabels[I].Top := Y;
      StepLabels[I].Caption := Names[I];
      StepLabels[I].Font.Name := 'Segoe UI';
      StepLabels[I].Font.Size := 11;
      Y := Y + ScaleY(31);
    end;
  SideBar := TPanel.Create(WizardForm);
  SideBar.Parent := Side;
  SideBar.BevelOuter := bvNone;
  SideBar.ParentBackground := False;
  SideBar.Color := $FF9A5B;
  SideBar.SetBounds(ScaleX(18), 0, ScaleX(3), ScaleY(20));

  Foot := TLabel.Create(WizardForm);
  Foot.Parent := Side;
  Foot.Transparent := True;
  Foot.AutoSize := True;
  Foot.Left := ScaleX(30);
  Foot.Top := WizardForm.ClientHeight - ScaleY(34);
  Foot.Anchors := [akLeft, akBottom];
  Foot.Caption := 'Version {#AppVersion}';
  Foot.Font.Color := $B7A38F;
  Foot.Font.Size := 9;

  // The tall picture of the first and last page is the panel now: their words get the whole width.
  WizardForm.WizardBitmapImage.Visible := False;
  WizardForm.WizardBitmapImage2.Visible := False;
  WizardForm.WelcomeLabel1.Left := ScaleX(40);
  WizardForm.WelcomeLabel1.Top := ScaleY(46);
  WizardForm.WelcomeLabel1.Width := WizardForm.OuterNotebook.Width - ScaleX(80);
  WizardForm.WelcomeLabel2.Left := ScaleX(40);
  WizardForm.WelcomeLabel2.Top := ScaleY(110);
  WizardForm.WelcomeLabel2.Width := WizardForm.OuterNotebook.Width - ScaleX(80);
  WizardForm.WelcomeLabel2.Font.Size := 11;
  if ExistingData then
  begin
    WizardForm.WelcomeLabel1.Caption := 'Update {#AppName}';
    WizardForm.WelcomeLabel2.Caption := 'This brings {#AppName} on this computer to version {#AppVersion}. It takes about two minutes.' + #13#10 + #13#10 +
      'Your clients, bills, settings and password stay as they are. A copy of the data is saved before anything changes.' + #13#10 + #13#10 +
      'Ask the others to save their work, then press Next.';
  end;
  WizardForm.ReadyMemo.ScrollBars := ssVertical;
  WizardForm.ReadyMemo.WordWrap := True;
  WizardForm.FinishedHeadingLabel.Left := ScaleX(40);
  WizardForm.FinishedHeadingLabel.Top := ScaleY(46);
  WizardForm.FinishedHeadingLabel.Width := WizardForm.OuterNotebook.Width - ScaleX(80);
  WizardForm.FinishedLabel.Left := ScaleX(40);
  WizardForm.FinishedLabel.Width := WizardForm.OuterNotebook.Width - ScaleX(80);
  WizardForm.FinishedLabel.Font.Size := 11;
  WizardForm.RunList.Left := ScaleX(40);
  WizardForm.RunList.Width := WizardForm.OuterNotebook.Width - ScaleX(80);
  WizardForm.PageNameLabel.Font.Name := 'Segoe UI Semibold';
  WizardForm.PageNameLabel.Font.Size := 14;
  WizardForm.PageNameLabel.Font.Color := $3A2314;
  WizardForm.WizardSmallBitmapImage.Visible := False; // the logo is in the panel
  WizardForm.PageNameLabel.Left := WizardForm.InnerNotebook.Left;
  WizardForm.PageNameLabel.Width := WizardForm.InnerNotebook.Width;
  WizardForm.PageDescriptionLabel.Left := WizardForm.InnerNotebook.Left;
  WizardForm.PageDescriptionLabel.Width := WizardForm.InnerNotebook.Width;
  WizardForm.PageNameLabel.Top := ScaleY(9);
  WizardForm.PageNameLabel.Height := ScaleY(28);
  WizardForm.PageDescriptionLabel.Top := ScaleY(37);
  WizardForm.WelcomeLabel1.Font.Color := $3A2314;
  WizardForm.FinishedHeadingLabel.Font.Color := $3A2314;
end;

procedure ShowStep(Now: Integer);
var
  I: Integer;
begin
  for I := 0 to StepCount - 1 do
    if StepShown[I] then
      if I = Now then
      begin
        StepLabels[I].Font.Color := clWhite;
        StepLabels[I].Font.Style := [fsBold];
        SideBar.Top := StepLabels[I].Top;
        SideBar.Height := StepLabels[I].Height;
      end
      else
      begin
        StepLabels[I].Font.Style := [];
        if I < Now then StepLabels[I].Font.Color := $FFC79B else StepLabels[I].Font.Color := $A08E7E;
      end;
end;

procedure InitializeWizard;
var
  Saved, SavedDir: AnsiString;
begin
  ExistingData := DirExists(DataDir + '\db');
  BuildSide;

  PortPage := CreateInputQueryPage(wpSelectTasks,
    'Network settings',
    'Choose the port other computers will use to reach {#AppName}',
    'Staff open {#AppName} in a web browser using this computer''s name followed by a port number, ' +
    'for example http://OFFICE-PC:{#DefaultPort}.' + #13#10 + #13#10 +
    'Keep {#DefaultPort} unless another program on this computer already uses it. A number between 1024 and 65535 is best. ' +
    'The installer will allow this port through Windows Firewall for private and domain networks only.');
  PortPage.Add('Port number:', False);
  PortPage.Values[0] := '{#DefaultPort}';
  if LoadStringFromFile(DataDir + '\port.txt', Saved) then
    if StrToIntDef(Trim(String(Saved)), 0) > 0 then
      PortPage.Values[0] := Trim(String(Saved));

  ClientDirPage := CreateInputDirPage(PortPage.ID,
    'Client folders',
    'Where they are kept on this computer.',
    '{#AppName} keeps a folder for every client, named after the client. Each folder holds the client''s ' +
    'details and a printable copy of every bill, and is updated automatically whenever something changes. ' +
    'It is a second, human-readable copy of your records that you can open, copy to a USB drive or send to the client.' + #13#10 + #13#10 +
    'Choose a folder on this computer. The default is visible to everyone who uses this computer. ' +
    'To choose a different folder, click Browse. Folders are never deleted by {#AppName} or by the uninstaller.',
    False, '');
  ClientDirPage.Add('');
  ClientDirPage.Values[0] := ExpandConstant('{commondocs}\{#AppName} Client Files');
  if LoadStringFromFile(DataDir + '\client-files-dir.txt', SavedDir) then
    if Trim(String(SavedDir)) <> '' then
      ClientDirPage.Values[0] := Trim(String(SavedDir));

#if Edition == "Arata"
  // Made for someone who has never installed a server: the port is chosen here, and its page is not shown.
  PickFreePort;
  ClientDirPage.SubCaptionLabel.Caption :=
    'Every client gets a folder here with a copy of their bills, so you can always open them, even without this software.' + #13#10 + #13#10 +
    'Not sure? Leave it as it is and press Next.';
#endif

  // Two short pages instead of one long one, so every box is visible at any screen size and display scaling.
  AdminPage := CreateInputQueryPage(ClientDirPage.ID,
    'Your login',
    'The name and username of the administrator.',
#if Edition == "Arata"
    'This is the only account. No staff accounts can be added.' + #13#10 + #13#10 +
#else
    'The administrator can create accounts for the rest of the staff and change the organisation settings.' + #13#10 + #13#10 +
#endif
    'Username: 3 to 30 characters: lowercase letters, numbers, dot, dash or underscore.');
  AdminPage.Add('Full name:', False);
  AdminPage.Add('Username:', False);
  AdminPage.Values[1] := 'admin';

  PasswordPage := CreateInputQueryPage(AdminPage.ID,
    'Your password',
    'You need it every time you log in.',
    'At least 8 characters, using normal keyboard characters. Write it down and keep it safe: ' +
    '"Forgot password" works only after you set up Email in Settings.');
  PasswordPage.Add('Password:', True);
  PasswordPage.Add('Confirm password:', True);
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  // An update asks for the terms only when they are new.
  if (PageID = wpLicense) and ExistingData and TermsAccepted then begin Result := True; Exit; end;
  // On an upgrade the administrator already exists in the kept database.
  Result := ((PageID = AdminPage.ID) or (PageID = PasswordPage.ID)) and ExistingData;
#if Edition == "Arata"
  // Nothing to decide on these: the usual program folder, a desktop shortcut, and the port chosen above.
  if (PageID = wpSelectDir) or (PageID = wpSelectTasks) or (PageID = PortPage.ID) then Result := True;
  // An update asks nothing: the folders and the login are known, and the welcome texts are about a first installation.
  if ExistingData and ((PageID = ClientDirPage.ID) or (PageID = wpInfoBefore) or (PageID = wpInfoAfter)) then Result := True;
#endif
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  Port, I: Integer;
  User, Pass: String;
begin
  Result := True;

  if CurPageID = PortPage.ID then
  begin
    Port := StrToIntDef(Trim(PortPage.Values[0]), 0);
    if (Port < 1) or (Port > 65535) then
    begin
      MsgBox('Please enter a port number between 1 and 65535 (for example {#DefaultPort}).', mbError, MB_OK);
      Result := False;
    end
    // On an upgrade the old {#AppName} service is still using its own port, which is fine.
    else if (IntToStr(Port) <> SavedPort) and PortInUse(Port) then
    begin
      if MsgBox('Another program on this computer is already using port ' + IntToStr(Port) + '.' + #13#10 + #13#10 +
                '{#AppName} would not be able to start on it. Choose another number, for example 4200 or 8040.' + #13#10 + #13#10 +
                'Use port ' + IntToStr(Port) + ' anyway?', mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDNO then
        Result := False;
    end;
  end;

  if CurPageID = ClientDirPage.ID then
  begin
    if (Trim(ClientDirPage.Values[0]) = '') or (Length(ExtractFilePath(AddBackslash(GetClientDir))) < 4) then
    begin
      MsgBox('Please choose a folder, not just a drive (for example C:\Users\Public\Documents\{#AppName} Client Files).', mbError, MB_OK);
      Result := False;
    end
    else if not ForceDirectories(GetClientDir) then
    begin
      MsgBox('That folder could not be created. Please choose another folder.', mbError, MB_OK);
      Result := False;
    end;
  end;

  if CurPageID = AdminPage.ID then
  begin
    User := Trim(AdminPage.Values[1]);

    if Trim(AdminPage.Values[0]) = '' then
    begin
      MsgBox('Please enter the administrator''s full name.', mbError, MB_OK);
      Result := False;
      Exit;
    end;
    if Pos('"', AdminPage.Values[0]) > 0 then
    begin
      MsgBox('The full name cannot contain a double quote character.', mbError, MB_OK);
      Result := False;
      Exit;
    end;
    if (Length(User) < 3) or (Length(User) > 30) then
    begin
      MsgBox('The username must be 3 to 30 characters long.', mbError, MB_OK);
      Result := False;
      Exit;
    end;
    for I := 1 to Length(User) do
      if not IsSafeUsernameChar(User[I]) then
      begin
        MsgBox('The username can only contain lowercase letters, numbers, dot, dash and underscore.', mbError, MB_OK);
        Result := False;
        Exit;
      end;
  end;

  if CurPageID = PasswordPage.ID then
  begin
    Pass := PasswordPage.Values[0];
    if Length(Pass) < 8 then
    begin
      MsgBox('The password must be at least 8 characters long.', mbError, MB_OK);
      Result := False;
      Exit;
    end;
    for I := 1 to Length(Pass) do
      if (Ord(Pass[I]) < 32) or (Ord(Pass[I]) > 126) then
      begin
        MsgBox('The password can only use normal keyboard characters (letters, numbers and symbols).', mbError, MB_OK);
        Result := False;
        Exit;
      end;
    if Pass <> PasswordPage.Values[1] then
    begin
      MsgBox('The two passwords do not match. Please type them again.', mbError, MB_OK);
      Result := False;
    end;
  end;
end;

function UpdateReadyMemo(Space, NewLine, MemoUserInfoInfo, MemoDirInfo, MemoTypeInfo, MemoComponentsInfo, MemoGroupInfo, MemoTasksInfo: String): String;
var
  S: String;
begin
#if Edition == "Arata"
  if ExistingData then
    S := 'This updates {#AppName} to version {#AppVersion}. Press Install; it takes about two minutes.' + NewLine + NewLine +
         'Nobody can use it during that time, so ask the others to save their work first.' + NewLine + NewLine
  else
    S := 'Everything is ready. Press Install; it takes about two minutes.' + NewLine + NewLine;
  if ExistingData then
    S := S + 'Your clients, bills, settings and password are kept. A copy of the data is saved before anything changes.' + NewLine + NewLine
  else
    S := S + 'You will log in as:' + NewLine + Space + Lowercase(Trim(AdminPage.Values[1])) + '  (with the password you just chose)' + NewLine + NewLine;
  S := S + 'Client folders:' + NewLine + Space + GetClientDir + NewLine + NewLine +
       'Your data and daily backups:' + NewLine + Space + DataDir;
  Result := S;
  Exit;
#endif
  S := 'Program files:' + NewLine + Space + WizardDirValue + NewLine + NewLine;
  S := S + 'Data folder (database, backups, logs):' + NewLine + Space + DataDir + NewLine;
  if ExistingData then
    S := S + Space + 'Existing data was found and will be KEPT.' + NewLine + NewLine
  else
    S := S + Space + 'A new, empty database will be created.' + NewLine + NewLine;

  S := S + 'Client folders (details and bills of every client, one folder per client):' + NewLine +
       Space + GetClientDir + NewLine +
       Space + 'These folders are never deleted by {#AppName} or by the uninstaller.' + NewLine + NewLine;

  S := S + 'Network:' + NewLine +
       Space + 'Port ' + Trim(PortPage.Values[0]) + NewLine +
       Space + 'This computer: http://localhost:' + Trim(PortPage.Values[0]) + NewLine +
       Space + 'Other computers: http://' + GetComputerNameString + ':' + Trim(PortPage.Values[0]) + NewLine + NewLine;

  if ExistingData then
    S := S + 'Administrator:' + NewLine + Space + 'The existing accounts are kept. No new account will be created.' + NewLine + NewLine
  else
    S := S + 'First administrator:' + NewLine +
         Space + 'Name: ' + Trim(AdminPage.Values[0]) + NewLine +
         Space + 'Username: ' + Lowercase(Trim(AdminPage.Values[1])) + NewLine +
         Space + 'Password: (the one you typed, hidden)' + NewLine + NewLine;

  S := S + 'Windows service:' + NewLine +
       Space + 'Name: {#AppName} (service id {#ServiceName})' + NewLine +
       Space + 'Starts automatically with Windows and restarts itself if it stops unexpectedly.' + NewLine + NewLine;

  S := S + 'Windows Firewall:' + NewLine +
       Space + 'Adds an inbound rule "{#FirewallRule}" for TCP port ' + Trim(PortPage.Values[0]) + NewLine +
       Space + 'Applies to private and domain networks only, not public networks.' + NewLine + NewLine;

  S := S + 'Backups:' + NewLine +
       Space + 'A backup is made at startup and every 24 hours in ' + DataDir + '\backups' + NewLine +
       Space + 'The 14 most recent backups are kept. After installing, add a second location' + NewLine +
       Space + '(USB drive, network or cloud folder) in Settings > Backups.' + NewLine + NewLine;

  S := S + 'This computer:' + NewLine + Space;
  if IsArm64 then
    S := S + 'Windows on ARM: the ARM version of Node.js will be installed.'
  else if IsWin64 then
    S := S + '64-bit Windows: the 64-bit version of Node.js will be installed.'
  else
    S := S + '32-bit Windows: the 32-bit version of Node.js will be installed.';
  S := S + NewLine + NewLine;

  if MemoTasksInfo <> '' then
    S := S + MemoTasksInfo + NewLine + NewLine;

  S := S + 'Click Install to continue, or Back to change anything above.';
  Result := S;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Svc: String;
begin
  Result := '';
  Svc := ExpandConstant('{app}\service\billing-service.exe');
  if FileExists(Svc) then
  begin
    // Upgrading: the old service must be stopped before its files are replaced.
    WizardForm.PreparingLabel.Caption := 'Stopping the existing {#AppName} service...';
    RunHidden(Svc, 'stop', '');
    RunHidden(Svc, 'uninstall', '');
  end;
end;

procedure WriteConfigFiles;
var
  App, Data, Port, Xml, Env: String;
begin
  App := ExpandConstant('{app}');
  Data := DataDir;
  Port := Trim(PortPage.Values[0]);

  SaveStringToFile(Data + '\port.txt', Port, False);
  SaveStringToFile(Data + '\terms-accepted.txt', TermsDate, False);
  SaveStringToFile(Data + '\client-files-dir.txt', GetClientDir, False);

  // Read by the server (and by the seed/restore tools) from its working directory.
  Env := 'NODE_ENV=production' + #13#10 +
         'PORT=' + Port + #13#10 +
         'DATA_DIR=' + Slashes(Data) + #13#10 +
         'DATABASE_URL=pglite:' + Slashes(Data) + '/db' + #13#10 +
         'CLIENT_FILES_DIR=' + Slashes(GetClientDir) + #13#10;
#if Edition == "Arata"
  Env := Env + 'APP_NAME={#FirmName}' + #13#10 +
         'SINGLE_ADMIN=true' + #13#10 +
         'PAYROLL=true' + #13#10 +
         'DOCUMENT_STYLE=letterhead' + #13#10 +
         'BRAND_DIR=' + Slashes(App) + '/brand' + #13#10 +
         'UPDATE_URL={#UpdateUrl}' + #13#10;
#endif
  SaveStringToFile(App + '\server\.env', Env, False);

  Xml := '<service>' + #13#10 +
         '  <id>{#ServiceName}</id>' + #13#10 +
         '  <name>{#AppName}</name>' + #13#10 +
         '  <description>{#AppName} web server for the office network.</description>' + #13#10 +
         '  <executable>' + XmlEscape(App) + '\node\node.exe</executable>' + #13#10 +
         '  <arguments>dist\index.js</arguments>' + #13#10 +
         '  <workingdirectory>' + XmlEscape(App) + '\server</workingdirectory>' + #13#10 +
         '  <startmode>Automatic</startmode>' + #13#10 +
         '  <onfailure action="restart" delay="10 sec"/>' + #13#10 +
         '  <onfailure action="restart" delay="30 sec"/>' + #13#10 +
         '  <resetfailure>1 hour</resetfailure>' + #13#10 +
         '  <stoptimeout>20 sec</stoptimeout>' + #13#10 +
         '  <logpath>' + XmlEscape(Data) + '\logs</logpath>' + #13#10 +
         '  <log mode="roll-by-size"><sizeThreshold>5120</sizeThreshold><keepFiles>5</keepFiles></log>' + #13#10 +
         '</service>' + #13#10;
  SaveStringToFile(App + '\service\billing-service.xml', Xml, False);
end;

procedure CreateAdminAccount;
var
  App, PwFile: String;
  Code: Integer;
begin
  App := ExpandConstant('{app}');
  PwFile := ExpandConstant('{tmp}\admin-password.txt');
  // The password goes through a temporary file, never on a command line.
  SaveStringToFile(PwFile, PasswordPage.Values[0], False);
  Code := RunHidden(App + '\node\node.exe',
    'dist\scripts\seed.js --username "' + Lowercase(Trim(AdminPage.Values[1])) +
    '" --full-name "' + Trim(AdminPage.Values[0]) +
    '" --password-file "' + PwFile + '"',
    App + '\server');
  DeleteFile(PwFile);
  if Code <> 0 then
    MsgBox('The administrator account could not be created (error code ' + IntToStr(Code) + ').' + #13#10 + #13#10 +
           '{#AppName} was installed, but you will not be able to log in. ' +
           'Please run the installer again, or ask for help on the project''s GitHub page.', mbError, MB_OK);
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Svc, Port: String;
begin
  if CurStep = ssPostInstall then
  begin
    Svc := ExpandConstant('{app}\service\billing-service.exe');
    Port := Trim(PortPage.Values[0]);

    WizardForm.StatusLabel.Caption := 'Writing configuration...';
    WriteConfigFiles;

    if not ExistingData then
    begin
      WizardForm.StatusLabel.Caption := 'Creating the database and the administrator account...';
      CreateAdminAccount;
    end;

    WizardForm.StatusLabel.Caption := 'Allowing the network port through Windows Firewall...';
    RunHidden(ExpandConstant('{sys}\netsh.exe'), 'advfirewall firewall delete rule name="{#FirewallRule}"', '');
    RunHidden(ExpandConstant('{sys}\netsh.exe'),
      'advfirewall firewall add rule name="{#FirewallRule}" dir=in action=allow protocol=TCP localport=' + Port +
      ' profile=private,domain', '');

    WizardForm.StatusLabel.Caption := 'Installing and starting the {#AppName} service...';
    RunHidden(Svc, 'install', '');
    if RunHidden(Svc, 'start', '') <> 0 then
      MsgBox('The {#AppName} service was installed but could not be started right now.' + #13#10 + #13#10 +
             'Restart the computer, or open "Services" in Windows and start "{#AppName}". ' +
             'If it still does not start, look in ' + DataDir + '\logs for the reason.', mbError, MB_OK)
    else
    begin
      WizardForm.StatusLabel.Caption := 'Waiting for {#AppName} to start (the first start sets up the database)...';
      Running := WaitForServer(Port, 90);
      if not Running then
        MsgBox('The {#AppName} service started, but it is not answering on port ' + Port + ' yet.' + #13#10 + #13#10 +
               'Wait a minute and open http://localhost:' + Port + ' in your browser. If it still does not open, ' +
               'look in ' + DataDir + '\logs for the reason, or run this installer again and choose another port.',
               mbInformation, MB_OK);
    end;
  end;
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  ShowStep(StepOf(CurPageID));
  if CurPageID = wpFinished then
  begin
    WizardForm.FinishedLabel.Top := ScaleY(104);
    WizardForm.RunList.Height := ScaleY(30);
    WizardForm.RunList.Top := WizardForm.OuterNotebook.Height - ScaleY(52);
    WizardForm.FinishedLabel.Height := WizardForm.RunList.Top - WizardForm.FinishedLabel.Top - ScaleY(8);
    if not Running then
    begin
      WizardForm.FinishedHeadingLabel.Caption := 'Installed, but not started yet';
      WizardForm.FinishedLabel.Caption := 'The files of {#AppName} are on this computer, but it did not answer when it was started.' + #13#10 + #13#10 +
        'Restart the computer, wait two minutes, and open http://localhost:' + GetPort('') + #13#10 + #13#10 +
        'If the page still does not open, the reason is in the newest file in' + #13#10 + '    ' + DataDir + '\logs';
      Exit;
    end;
  end;
  if CurPageID = wpFinished then
#if Edition == "Arata"
  begin
    if ExistingData then
      WizardForm.FinishedLabel.Caption :=
        '{#AppName} is updated to version {#AppVersion} and running. Everything you had is still there.' + #13#10 + #13#10 +
        'Press Finish and log in as before. The version is shown under the menu.' + #13#10 + #13#10 +
        'A computer that was never allowed here has to be allowed once, under Office, Computers.'
    else
    WizardForm.FinishedLabel.Caption :=
      '{#AppName} is installed and running.' + #13#10 + #13#10 +
      'Press Finish. Your browser opens: log in with the username and password you chose. The software then takes you ' +
      'through the few things it still needs, one at a time.' + #13#10 + #13#10 +
      'Next time, use the {#AppName} icon on the desktop.' + #13#10 + #13#10 +
      'On the staff''s computers, open this address and press "Ask to connect". Then allow them here, under Office, Computers:' + #13#10 +
      '    http://' + GetComputerNameString + ':' + GetPort('');
  end;
#else
    WizardForm.FinishedLabel.Caption :=
      '{#AppName} is installed and running.' + #13#10 + #13#10 +
      'On this computer open:' + #13#10 +
      '    http://localhost:' + GetPort('') + #13#10 + #13#10 +
      'On other computers in the office open:' + #13#10 +
      '    http://' + GetComputerNameString + ':' + GetPort('') + #13#10 + #13#10 +
      'Each client''s folder (details and bills) is kept in:' + #13#10 +
      '    ' + GetClientDir + #13#10 + #13#10 +
      'Daily database backups are saved in ' + DataDir + '\backups. In Settings > Backups, add a second ' +
      'location (a USB drive or a cloud folder) so a copy survives if this computer fails.';
#endif
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  Svc: String;
  ClientDirSaved: AnsiString;
begin
  if CurUninstallStep = usUninstall then
  begin
    Svc := ExpandConstant('{app}\service\billing-service.exe');
    if FileExists(Svc) then
    begin
      RunHidden(Svc, 'stop', '');
      RunHidden(Svc, 'uninstall', '');
    end;
    RunHidden(ExpandConstant('{sys}\netsh.exe'), 'advfirewall firewall delete rule name="{#FirewallRule}"', '');
  end;

  if CurUninstallStep = usPostUninstall then
  begin
    if not LoadStringFromFile(DataDir + '\client-files-dir.txt', ClientDirSaved) then
      ClientDirSaved := '(the client folders location)';
    if DirExists(DataDir) then
      if MsgBox('{#AppName} has been removed.' + #13#10 + #13#10 +
                'Do you also want to permanently delete all of its data (the database, your backups and the logs) in ' +
                DataDir + '?' + #13#10 + #13#10 +
                'Your client folders in ' + Trim(String(ClientDirSaved)) + ' are NOT deleted either way.' + #13#10 + #13#10 +
                'This cannot be undone. Choose No to keep your data.',
                mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES then
        DelTree(DataDir, True, True, True);
  end;
end;
