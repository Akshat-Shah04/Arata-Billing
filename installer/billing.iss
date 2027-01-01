; Billing Software installer (Inno Setup 6.3 or newer).
; Build:  powershell installer\build.ps1   then   ISCC.exe /DAppVersion=1.1.0 installer\billing.iss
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
WizardSizePercent=110
SetupIconFile={#AppIcon}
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
InfoBeforeFile=staging\info-before.txt
InfoAfterFile=staging\info-after.txt
DisableReadyPage=no

[Messages]
WindowsVersionNotSupported={#AppName} needs Windows 10 (version 1607 or newer) or Windows 11. Please update Windows first: Settings > Update & Security > Windows Update.
WelcomeLabel2=This wizard will install [name/ver] on this computer.%n%n{#AppName} runs here as a background Windows service. Everyone in the office then uses it from a web browser, so nothing needs to be installed on their computers.%n%nThe next page explains exactly what will be installed and changed. It is recommended that you close other programs before continuing.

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
var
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

procedure InitializeWizard;
var
  Saved, SavedDir: AnsiString;
begin
  ExistingData := DirExists(DataDir + '\db');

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
    'Where should each client''s folder be kept?',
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
    'Administrator account',
    'Create the first administrator login',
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
    'Administrator password',
    'Choose the administrator''s password',
    'At least 8 characters, using normal keyboard characters. Write it down and keep it safe: ' +
    '"Forgot password" works only after you set up Email in Settings.');
  PasswordPage.Add('Password:', True);
  PasswordPage.Add('Confirm password:', True);
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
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
      if not WaitForServer(Port, 90) then
        MsgBox('The {#AppName} service started, but it is not answering on port ' + Port + ' yet.' + #13#10 + #13#10 +
               'Wait a minute and open http://localhost:' + Port + ' in your browser. If it still does not open, ' +
               'look in ' + DataDir + '\logs for the reason, or run this installer again and choose another port.',
               mbInformation, MB_OK);
    end;
  end;
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  if CurPageID = wpFinished then
#if Edition == "Arata"
  begin
    if ExistingData then
      WizardForm.FinishedLabel.Caption :=
        '{#AppName} is updated to version {#AppVersion} and running. Everything you had is still there.' + #13#10 + #13#10 +
        'Press Finish and log in as before. The version is shown under the menu.' + #13#10 + #13#10 +
        'Other computers have to be allowed once, under Office, Computers. Billing no longer opens on staff computers.'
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
