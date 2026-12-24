Unicode true
ManifestDPIAware true
ManifestDPIAwareness PerMonitorV2
SetCompressor /SOLID lzma

{{#if signed_plugins_path}}
!addplugindir "{{signed_plugins_path}}"
{{/if}}
{{#each additional_plugins_paths}}
!addplugindir "{{this}}"
{{/each}}

!include MUI2.nsh
!include FileFunc.nsh
!include x64.nsh
!include WordFunc.nsh
!include "Win\COM.nsh"
!include "Win\Propkey.nsh"
!include "Win\RestartManager.nsh"

!define MANUFACTURER "{{manufacturer}}"
!define PRODUCTNAME "{{product_name}}"
!define VERSION "{{version}}"
!define INSTALLMODE "{{install_mode}}"
!define MAINBINARYNAME "{{main_binary_name}}"
!define MAINBINARYSRCPATH "{{main_binary_path}}"
!define BUNDLEID "{{bundle_id}}"
!define ARCH "{{arch}}"
!define INSTALLWEBVIEW2MODE "{{install_webview2_mode}}"
!define WEBVIEW2INSTALLERARGS "{{webview2_installer_args}}"
!define WEBVIEW2BOOTSTRAPPERPATH "{{webview2_bootstrapper_path}}"
!define WEBVIEW2INSTALLERPATH "{{webview2_installer_path}}"
!define MINIMUMWEBVIEW2VERSION "{{minimum_webview2_version}}"
!define APPEXE "${MAINBINARYNAME}.exe"
!define UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${PRODUCTNAME}"
!define RUNKEY "Software\Microsoft\Windows\CurrentVersion\Run"
!define APPROVEDKEY "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run"

!define SURFACE "15161A"
!define FIELD "24272D"
!define TEXT "F1F2F4"
!define MUTED "9AA0AA"
!define BAR_BLUE 0xFF9D0A
!define BAR_TRACK 0x352F2D

Var PassiveMode
Var UpdateMode
Var Relaunch
Var PreviousVersion
Var Comparison
Var Choice
Var UpdateChoice
Var RepairChoice
Var RemoveChoice
Var NoShortcuts
Var WantDesktop
Var WantStartMenu
Var WantStartup
Var WantLaunch
Var WantCleanup
Var PreviousDir
Var Page
Var PathField
Var DesktopBox
Var StartMenuBox
Var StartupBox
Var LaunchBox
Var CleanupBox

!include "console.nsh"
!include "context.nsh"
!include "dpi.nsh"
!include "shell.nsh"

Name "${PRODUCTNAME}"
OutFile "{{out_file}}"
BrandingText " "
SetFont "Segoe UI" 9
ShowInstDetails nevershow
ShowUninstDetails nevershow
AutoCloseWindow true
InstallDir "placeholder\${PRODUCTNAME}"

!if "${INSTALLMODE}" == "perMachine"
  RequestExecutionLevel admin
!else
  RequestExecutionLevel user
!endif

VIProductVersion "{{version_with_build}}"
VIAddVersionKey "ProductName" "${PRODUCTNAME}"
VIAddVersionKey "CompanyName" "${MANUFACTURER}"
VIAddVersionKey "FileDescription" "${PRODUCTNAME} Setup"
VIAddVersionKey "LegalCopyright" "${MANUFACTURER}"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"

!define MUI_ICON "{{installer_icon}}"
!define MUI_UNICON "{{uninstaller_icon}}"
!define MUI_BGCOLOR "${SURFACE}"
!define MUI_TEXTCOLOR "${TEXT}"
!define MUI_HEADERIMAGE
!define MUI_HEADERIMAGE_RIGHT
!define MUI_HEADERIMAGE_BITMAP "{{header_image}}"
!define MUI_HEADERIMAGE_UNBITMAP "{{uninstaller_header_image}}"
!define MUI_CUSTOMFUNCTION_GUIINIT DarkWindow
!define MUI_CUSTOMFUNCTION_UNGUIINIT un.DarkWindow
!define MUI_ABORTWARNING
!define MUI_ABORTWARNING_TEXT "Stop installing ${PRODUCTNAME}?"

!macro DarkControl handle
  System::Call 'uxtheme::#133(p ${handle}, i 1)'
  System::Call 'uxtheme::SetWindowTheme(p ${handle}, w "DarkMode_Explorer", p 0)'
!macroend

!macro DarkButton handle
  !insertmacro DarkControl ${handle}
  SetCtlColors ${handle} "${TEXT}" "${SURFACE}"
!macroend

!macro AlignLeft control reference row
  GetDlgItem $0 $HWNDPARENT ${reference}
  System::Call '*(i, i, i, i) p .r1'
  System::Call 'user32::GetWindowRect(p r0, p r1)'
  System::Call 'user32::MapWindowPoints(p 0, p $HWNDPARENT, p r1, i 2)'
  System::Call '*$1(i .r2, i, i, i)'
  GetDlgItem $0 $HWNDPARENT ${row}
  System::Call 'user32::GetWindowRect(p r0, p r1)'
  System::Call 'user32::MapWindowPoints(p 0, p $HWNDPARENT, p r1, i 2)'
  System::Call '*$1(i, i .r3, i, i)'
  System::Free $1
  GetDlgItem $0 $HWNDPARENT ${control}
  System::Call 'user32::SetWindowPos(p r0, p 0, i r2, i r3, i 0, i 0, i 0x15)'
!macroend

!macro LastPageButtons label
  !insertmacro AlignLeft 1 2 2
  GetDlgItem $0 $HWNDPARENT 1
  SendMessage $0 ${WM_SETTEXT} 0 "STR:${label}"
  EnableWindow $0 1
  ShowWindow $0 ${SW_SHOW}
  GetDlgItem $0 $HWNDPARENT 2
  ShowWindow $0 ${SW_HIDE}
  GetDlgItem $0 $HWNDPARENT 3
  ShowWindow $0 ${SW_HIDE}
!macroend

!macro Shared un
  Function ${un}DarkWindow
    System::Call 'uxtheme::#135(i 2)'
    System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 20, *i 1, i 4)'
    SetCtlColors $HWNDPARENT "${TEXT}" "${SURFACE}"
    Push $0
    GetDlgItem $0 $HWNDPARENT 1
    !insertmacro DarkButton $0
    GetDlgItem $0 $HWNDPARENT 2
    !insertmacro DarkButton $0
    GetDlgItem $0 $HWNDPARENT 3
    !insertmacro DarkButton $0
    GetDlgItem $0 $HWNDPARENT 1028
    ShowWindow $0 ${SW_HIDE}
    GetDlgItem $0 $HWNDPARENT 1256
    ShowWindow $0 ${SW_HIDE}
    GetDlgItem $0 $HWNDPARENT 1035
    ShowWindow $0 ${SW_HIDE}
    GetDlgItem $0 $HWNDPARENT 1036
    ShowWindow $0 ${SW_HIDE}
    GetDlgItem $0 $HWNDPARENT 1045
    ShowWindow $0 ${SW_HIDE}
    Push $1
    Push $2
    Push $3
    !insertmacro AlignLeft 1037 1038 1037
    Pop $3
    Pop $2
    Pop $1
    Pop $0
  FunctionEnd

  Function ${un}ProgressShow
    FindWindow $Page "#32770" "" $HWNDPARENT
    SetCtlColors $Page "${TEXT}" "${SURFACE}"
    GetDlgItem $0 $Page 1006
    SetCtlColors $0 "${MUTED}" "${SURFACE}"
    GetDlgItem $0 $Page 1027
    ShowWindow $0 ${SW_HIDE}
    GetDlgItem $0 $Page 1004
    System::Call 'uxtheme::SetWindowTheme(p r0, w " ", w " ")'
    SendMessage $0 0x409 0 ${BAR_BLUE}
    SendMessage $0 0x2001 0 ${BAR_TRACK}
    System::Call 'user32::GetWindowLong(p r0, i -20) i .r1'
    IntOp $1 $1 & 0xFFFDFDFF
    System::Call 'user32::SetWindowLong(p r0, i -20, i r1)'
    System::Call 'user32::SetWindowPos(p r0, p 0, i 0, i 0, i 0, i 0, i 0x37)'
    GetDlgItem $0 $HWNDPARENT 1
    System::Call 'user32::SetWindowPos(p r0, p 0, i -4000, i 0, i 0, i 0, i 0x15)'
    GetDlgItem $0 $HWNDPARENT 3
    System::Call 'user32::SetWindowPos(p r0, p 0, i -4000, i 0, i 0, i 0, i 0x15)'
  FunctionEnd

  Function ${un}ToggleFromLabel
    Pop $0
    System::Call 'user32::GetWindow(p r0, i 3) p .r0'
    Push $1
    SendMessage $0 ${BM_GETCHECK} 0 0 $1
    IntOp $1 $1 ^ 1
    SendMessage $0 ${BM_SETCHECK} $1 0
    Pop $1
  FunctionEnd
!macroend
!define PROCESS_RECORD 668
!define MOST_PROCESSES 8

!macro CloseRunningApp
  !insertmacro RestartManager_StartSession $R1
  ${If} $R1 != ""
    !insertmacro RestartManager_RegisterFile $R1 "$INSTDIR\${APPEXE}"
    System::Alloc 5344
    Pop $R2
    System::Call 'rstrtmgr::RmGetList(p R1, *i .r1, *i ${MOST_PROCESSES} r2, p R2, *i .r3) i .r0'
    !insertmacro RestartManager_EndSession $R1
    ${If} $0 = 0
    ${AndIf} $2 > 0
      ${If} $PassiveMode <> 1
      ${AndIf} ${Cmd} `MessageBox MB_OKCANCEL|MB_ICONINFORMATION "${PRODUCTNAME} is running and needs to close first.$\r$\n$\r$\nIf you are recording, press Cancel and stop the recording so it saves." /SD IDOK IDCANCEL`
        Abort "${PRODUCTNAME} is still running."
      ${EndIf}
      IntOp $2 $2 - 1
      ${For} $3 0 $2
        IntOp $4 $3 * ${PROCESS_RECORD}
        IntPtrOp $4 $R2 + $4
        System::Call '*$4(i .r5)'
        System::Call 'kernel32::OpenProcess(i 0x100001, i 0, i r5) p .r6'
        ${If} $6 P<> 0
          System::Call 'kernel32::TerminateProcess(p r6, i 0)'
          System::Call 'kernel32::WaitForSingleObject(p r6, i 5000)'
          System::Call 'kernel32::CloseHandle(p r6)'
        ${EndIf}
      ${Next}
    ${EndIf}
    System::Free $R2
  ${EndIf}
!macroend

!macro RemoveShortcut link
  !insertmacro IsShortcutTarget "${link}" "$INSTDIR\${APPEXE}"
  Pop $0
  ${If} $0 = 1
    !insertmacro UnpinShortcut "${link}"
    Delete "${link}"
  ${EndIf}
!macroend

!insertmacro Shared ""
!insertmacro Shared "un."

!macro Label y height color caption
  ${NSD_CreateLabel} 0 ${y} 100% ${height} "${caption}"
  Pop $0
  SetCtlColors $0 "${color}" "${SURFACE}"
!macroend

!macro Option un y caption state handle
  ${NSD_CreateCheckBox} 0 ${y} 8u 10u "${caption}"
  Pop ${handle}
  SetCtlColors ${handle} "${TEXT}" "${SURFACE}"
  !insertmacro DarkControl ${handle}
  ${NSD_SetState} ${handle} ${state}
  ${NSD_CreateLabel} 14u ${y} 280u 11u "${caption}"
  Pop $0
  SetCtlColors $0 "${TEXT}" "${SURFACE}"
  ${NSD_OnClick} $0 ${un}ToggleFromLabel
!macroend

!macro Radio y detail caption handle
  ${NSD_CreateRadioButton} 0 ${y} 8u 10u "${caption}"
  Pop ${handle}
  SetCtlColors ${handle} "${TEXT}" "${SURFACE}"
  !insertmacro DarkControl ${handle}
  ${NSD_CreateLabel} 14u ${y} 280u 11u "${caption}"
  Pop $0
  SetCtlColors $0 "${TEXT}" "${SURFACE}"
  ${NSD_OnClick} $0 ChooseFromLabel
  ${NSD_CreateLabel} 14u ${detail} 280u 11u ""
  Pop $0
  SetCtlColors $0 "${MUTED}" "${SURFACE}"
!macroend

Page custom ChoicePage ChoiceLeave
Page custom SetupPage SetupLeave
!define MUI_PAGE_HEADER_TEXT "Installing ${PRODUCTNAME}"
!define MUI_PAGE_HEADER_SUBTEXT "This only takes a moment."
!define MUI_INSTFILESPAGE_FINISHHEADER_TEXT "${PRODUCTNAME} is installed"
!define MUI_INSTFILESPAGE_FINISHHEADER_SUBTEXT " "
!define MUI_INSTFILESPAGE_ABORTHEADER_TEXT "${PRODUCTNAME} was not installed"
!define MUI_INSTFILESPAGE_ABORTHEADER_SUBTEXT "Close this window and run setup again."
!define MUI_PAGE_CUSTOMFUNCTION_SHOW ProgressShow
!insertmacro MUI_PAGE_INSTFILES
Page custom DonePage DoneLeave

UninstPage custom un.ConfirmPage un.ConfirmLeave
!define MUI_PAGE_HEADER_TEXT "Removing ${PRODUCTNAME}"
!define MUI_PAGE_HEADER_SUBTEXT "This only takes a moment."
!define MUI_PAGE_CUSTOMFUNCTION_SHOW un.ProgressShow
!insertmacro MUI_UNPAGE_INSTFILES
UninstPage custom un.DonePage

!insertmacro MUI_LANGUAGE "English"
{{#each language_files}}
!include "{{this}}"
{{/each}}

Function .onInit
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/P" $1
  ${IfNot} ${Errors}
    StrCpy $PassiveMode 1
  ${EndIf}
  ClearErrors
  ${GetOptions} $0 "/NS" $1
  ${IfNot} ${Errors}
    StrCpy $NoShortcuts 1
  ${EndIf}
  ClearErrors
  ${GetOptions} $0 "/R" $1
  ${IfNot} ${Errors}
    StrCpy $Relaunch 1
  ${EndIf}
  StrCpy $UpdateMode 0

  !insertmacro SetContext
  ReadRegStr $PreviousDir SHCTX "${UNINSTKEY}" "InstallLocation"
  ReadRegStr $PreviousVersion SHCTX "${UNINSTKEY}" "DisplayVersion"
  ${If} $PreviousDir != ""
    nsis_tauri_utils::SemverCompare "${VERSION}" "$PreviousVersion"
    Pop $Comparison
    StrCpy $Choice "repair"
    ${IfThen} $Comparison = 1 ${|} StrCpy $Choice "update" ${|}
  ${EndIf}
  ${If} $INSTDIR == "placeholder\${PRODUCTNAME}"
    ${If} $PreviousDir != ""
      StrCpy $INSTDIR $PreviousDir
    ${ElseIf} "${INSTALLMODE}" == "perMachine"
      StrCpy $INSTDIR "$PROGRAMFILES64\${PRODUCTNAME}"
    ${Else}
      StrCpy $INSTDIR "$LOCALAPPDATA\Programs\${PRODUCTNAME}"
    ${EndIf}
  ${EndIf}

  StrCpy $WantDesktop 1
  StrCpy $WantStartMenu 1
  ${If} $NoShortcuts = 1
    StrCpy $WantDesktop 0
    StrCpy $WantStartMenu 0
  ${ElseIf} $PreviousDir != ""
    ${IfNot} ${FileExists} "$DESKTOP\${PRODUCTNAME}.lnk"
      StrCpy $WantDesktop 0
    ${EndIf}
    ${IfNot} ${FileExists} "$SMPROGRAMS\${PRODUCTNAME}.lnk"
      StrCpy $WantStartMenu 0
    ${EndIf}
  ${EndIf}
  StrCpy $WantStartup 0
  ReadRegStr $0 HKCU "${RUNKEY}" "${PRODUCTNAME}"
  ${If} $0 != ""
    StrCpy $WantStartup 1
  ${EndIf}
  StrCpy $WantLaunch 0
FunctionEnd

Function .onInstSuccess
  ${If} $Relaunch = 1
    nsis_tauri_utils::RunAsUser "$INSTDIR\${APPEXE}" ""
  ${EndIf}
FunctionEnd

Function ChooseFromLabel
  Pop $0
  System::Call 'user32::GetWindow(p r0, i 3) p .r0'
  System::Call 'user32::IsWindowEnabled(p r0) i .r1'
  ${IfThen} $1 = 0 ${|} Return ${|}
  ${NSD_Uncheck} $UpdateChoice
  ${NSD_Uncheck} $RepairChoice
  ${NSD_Uncheck} $RemoveChoice
  ${NSD_Check} $0
FunctionEnd

Function ChoicePage
  ${If} $PreviousDir == ""
  ${OrIf} $PassiveMode = 1
    Abort
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "${PRODUCTNAME} is already installed" "You have version $PreviousVersion. Choose what to do."
  nsDialogs::Create 1018
  Pop $Page
  SetCtlColors $Page "${TEXT}" "${SURFACE}"

  !insertmacro Radio 0 12u "Update" $UpdateChoice
  ${If} $Comparison = 1
    ${NSD_SetText} $0 "Installs version ${VERSION} over $PreviousVersion."
  ${Else}
    ${NSD_SetText} $0 "This setup has version ${VERSION}, so there is nothing newer to install."
    EnableWindow $UpdateChoice 0
    System::Call 'user32::GetWindow(p r0, i 3) p .r0'
    SetCtlColors $0 "${MUTED}" "${SURFACE}"
  ${EndIf}
  !insertmacro Radio 34u 46u "Repair" $RepairChoice
  ${If} $Comparison = 0
    ${NSD_SetText} $0 "Replaces the app files and lets you put back missing shortcuts."
  ${Else}
    ${NSD_SetText} $0 "Needs the setup for version $PreviousVersion."
    EnableWindow $RepairChoice 0
    System::Call 'user32::GetWindow(p r0, i 3) p .r0'
    SetCtlColors $0 "${MUTED}" "${SURFACE}"
  ${EndIf}
  !insertmacro Radio 68u 80u "Uninstall" $RemoveChoice
  ${NSD_SetText} $0 "Removes the app. Your recordings stay."

  ${If} $Comparison = 1
    ${NSD_Check} $UpdateChoice
  ${ElseIf} $Comparison = 0
    ${NSD_Check} $RepairChoice
  ${Else}
    ${NSD_Check} $RemoveChoice
  ${EndIf}
  GetDlgItem $0 $HWNDPARENT 3
  ShowWindow $0 ${SW_HIDE}
  GetDlgItem $0 $HWNDPARENT 1
  SendMessage $0 ${WM_SETTEXT} 0 "STR:Continue"
  nsDialogs::Show
FunctionEnd

Function ChoiceLeave
  StrCpy $Choice "update"
  ${NSD_GetState} $RepairChoice $0
  ${IfThen} $0 = 1 ${|} StrCpy $Choice "repair" ${|}
  ${NSD_GetState} $RemoveChoice $0
  ${If} $0 = 1
    ${IfNot} ${FileExists} "$PreviousDir\uninstall.exe"
      MessageBox MB_ICONEXCLAMATION "The uninstaller is missing. Run Repair first, then uninstall."
      Abort
    ${EndIf}
    HideWindow
    Exec '"$PreviousDir\uninstall.exe"'
    Quit
  ${EndIf}
FunctionEnd

Function SetupPage
  ${IfThen} $PassiveMode = 1 ${|} Abort ${|}
  ${If} $PreviousDir == ""
    !insertmacro MUI_HEADER_TEXT "Install ${PRODUCTNAME}" "Choose where it goes and how you open it."
  ${ElseIf} $Choice == "repair"
    !insertmacro MUI_HEADER_TEXT "Repair ${PRODUCTNAME}" "Your settings and recordings stay as they are."
  ${Else}
    !insertmacro MUI_HEADER_TEXT "Update ${PRODUCTNAME}" "Your settings and recordings stay as they are."
  ${EndIf}
  nsDialogs::Create 1018
  Pop $Page
  SetCtlColors $Page "${TEXT}" "${SURFACE}"

  !insertmacro Label 0 10u "${MUTED}" "Install location"
  ${NSD_CreateDirRequest} 0 13u 228u 13u "$INSTDIR"
  Pop $PathField
  SetCtlColors $PathField "${TEXT}" "${FIELD}"
  System::Call 'uxtheme::#133(p $PathField, i 1)'
  System::Call 'uxtheme::SetWindowTheme(p $PathField, w "DarkMode_CFD", p 0)'
  ${NSD_CreateBrowseButton} 234u 12u 66u 15u "Browse..."
  Pop $0
  !insertmacro DarkButton $0
  ${NSD_OnClick} $0 BrowseFolder
  SectionGetSize 1 $1
  IntOp $1 $1 / 1024
  !insertmacro Label 30u 10u "${MUTED}" "Needs about $1 MB of disk space."

  !insertmacro Option "" 54u "Add a desktop shortcut" $WantDesktop $DesktopBox
  !insertmacro Option "" 71u "Add to the Start menu" $WantStartMenu $StartMenuBox
  !insertmacro Option "" 88u "Start with Windows, quietly in the tray" $WantStartup $StartupBox

  GetDlgItem $0 $HWNDPARENT 3
  ${If} $PreviousDir == ""
    ShowWindow $0 ${SW_HIDE}
  ${Else}
    ShowWindow $0 ${SW_SHOW}
    SendMessage $0 ${WM_SETTEXT} 0 "STR:Back"
    GetDlgItem $0 $HWNDPARENT 1
    ${If} $Choice == "repair"
      SendMessage $0 ${WM_SETTEXT} 0 "STR:Repair"
    ${Else}
      SendMessage $0 ${WM_SETTEXT} 0 "STR:Update"
    ${EndIf}
  ${EndIf}
  nsDialogs::Show
FunctionEnd

Function BrowseFolder
  Pop $0
  ${NSD_GetText} $PathField $1
  nsDialogs::SelectFolderDialog "Choose a folder for ${PRODUCTNAME}" "$1"
  Pop $1
  ${If} $1 != error
    ${GetFileName} $1 $2
    ${If} $2 != "${PRODUCTNAME}"
      StrCpy $2 $1 1 -1
      ${If} $2 == "\"
        StrCpy $1 $1 -1
      ${EndIf}
      StrCpy $1 "$1\${PRODUCTNAME}"
    ${EndIf}
    ${NSD_SetText} $PathField $1
  ${EndIf}
FunctionEnd

Function SetupLeave
  ${NSD_GetText} $PathField $0
  StrCpy $1 $0 2 1
  StrLen $2 $0
  ${If} $1 != ":\"
  ${OrIf} $2 < 4
    MessageBox MB_ICONEXCLAMATION "Enter a full folder path, such as C:\Program Files\${PRODUCTNAME}."
    Abort
  ${EndIf}
  ClearErrors
  CreateDirectory "$0"
  ${If} ${Errors}
    MessageBox MB_ICONEXCLAMATION "That folder could not be created. Choose another location."
    Abort
  ${EndIf}
  StrCpy $INSTDIR $0
  ${NSD_GetState} $DesktopBox $WantDesktop
  ${NSD_GetState} $StartMenuBox $WantStartMenu
  ${NSD_GetState} $StartupBox $WantStartup
FunctionEnd

!macro RemoveInstall folder
  ${If} ${FileExists} "${folder}\uninstall.exe"
    ExecWait '"${folder}\uninstall.exe" /S _?=${folder}'
    Delete "${folder}\uninstall.exe"
    RMDir "${folder}"
  ${EndIf}
!macroend

!include "webview2.nsh"

Section Install
  SetOutPath $INSTDIR
  DetailPrint "Copying files"
  !insertmacro CloseRunningApp

  ${If} $PreviousDir != ""
  ${AndIf} $PreviousDir != $INSTDIR
    !insertmacro RemoveInstall $PreviousDir
  ${EndIf}
  !if "${INSTALLMODE}" == "perMachine"
    ReadRegStr $R0 HKCU "${UNINSTKEY}" "UninstallString"
    ${If} $R0 != ""
      StrCpy $R0 $R0 -1 1
      ${GetParent} $R0 $R0
      ${If} $R0 != $INSTDIR
        !insertmacro RemoveInstall $R0
      ${EndIf}
    ${EndIf}
  !endif

  ClearErrors
  File "/oname=${APPEXE}" "${MAINBINARYSRCPATH}"
  ${If} ${Errors}
    Abort "The files could not be copied. Close ${PRODUCTNAME} and try again."
  ${EndIf}
  WriteUninstaller "$INSTDIR\uninstall.exe"

  WriteRegStr SHCTX "${UNINSTKEY}" "DisplayName" "${PRODUCTNAME}"
  WriteRegStr SHCTX "${UNINSTKEY}" "DisplayIcon" "$INSTDIR\${APPEXE}"
  WriteRegStr SHCTX "${UNINSTKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr SHCTX "${UNINSTKEY}" "Publisher" "${MANUFACTURER}"
  WriteRegStr SHCTX "${UNINSTKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr SHCTX "${UNINSTKEY}" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegStr SHCTX "${UNINSTKEY}" "QuietUninstallString" '"$INSTDIR\uninstall.exe" /S'
  WriteRegDWORD SHCTX "${UNINSTKEY}" "NoModify" 1
  WriteRegDWORD SHCTX "${UNINSTKEY}" "NoRepair" 1
  SectionGetSize 1 $0
  WriteRegDWORD SHCTX "${UNINSTKEY}" "EstimatedSize" $0

  DetailPrint "Adding shortcuts"
  ${If} $WantStartMenu = 1
    CreateShortcut "$SMPROGRAMS\${PRODUCTNAME}.lnk" "$INSTDIR\${APPEXE}"
    !insertmacro SetLnkAppUserModelId "$SMPROGRAMS\${PRODUCTNAME}.lnk"
  ${Else}
    !insertmacro RemoveShortcut "$SMPROGRAMS\${PRODUCTNAME}.lnk"
  ${EndIf}
  ${If} $WantDesktop = 1
    CreateShortcut "$DESKTOP\${PRODUCTNAME}.lnk" "$INSTDIR\${APPEXE}"
    !insertmacro SetLnkAppUserModelId "$DESKTOP\${PRODUCTNAME}.lnk"
  ${Else}
    !insertmacro RemoveShortcut "$DESKTOP\${PRODUCTNAME}.lnk"
  ${EndIf}
  ${If} $WantStartup = 1
    WriteRegStr HKCU "${RUNKEY}" "${PRODUCTNAME}" '"$INSTDIR\${APPEXE}" --background'
    DeleteRegValue HKCU "${APPROVEDKEY}" "${PRODUCTNAME}"
  ${Else}
    DeleteRegValue HKCU "${RUNKEY}" "${PRODUCTNAME}"
  ${EndIf}
SectionEnd

Function DonePage
  ${IfThen} $PassiveMode = 1 ${|} Abort ${|}
  !insertmacro MUI_HEADER_TEXT "${PRODUCTNAME} is ready" "Installed and ready to use."
  nsDialogs::Create 1018
  Pop $Page
  SetCtlColors $Page "${TEXT}" "${SURFACE}"
  !insertmacro Label 0 24u "${MUTED}" "Closing the window keeps ${PRODUCTNAME} in the tray, next to the clock. Right-click its icon there to quit."
  !insertmacro Option "" 36u "Open ${PRODUCTNAME} now" 1 $LaunchBox
  !insertmacro LastPageButtons "Finish"
  nsDialogs::Show
FunctionEnd

Function DoneLeave
  ${NSD_GetState} $LaunchBox $WantLaunch
  ${If} $WantLaunch = 1
    nsis_tauri_utils::RunAsUser "$INSTDIR\${APPEXE}" ""
  ${EndIf}
FunctionEnd

Function un.onInit
  !insertmacro SetContext
  StrCpy $PassiveMode 0
  StrCpy $WantCleanup 0
FunctionEnd

Function un.ConfirmPage
  !insertmacro MUI_HEADER_TEXT "Uninstall ${PRODUCTNAME}" "Removes the app and its shortcuts."
  nsDialogs::Create 1018
  Pop $Page
  SetCtlColors $Page "${TEXT}" "${SURFACE}"
  !insertmacro Label 0 24u "${MUTED}" "Your recordings, clips and screenshots stay in your library folder."
  !insertmacro Option "un." 36u "Also delete settings and saved edits" 0 $CleanupBox
  nsDialogs::Show
FunctionEnd

Function un.ConfirmLeave
  ${NSD_GetState} $CleanupBox $WantCleanup
FunctionEnd

Section Uninstall
  SetAutoClose true
  !insertmacro CloseRunningApp
  !insertmacro RemoveShortcut "$SMPROGRAMS\${PRODUCTNAME}.lnk"
  !insertmacro RemoveShortcut "$DESKTOP\${PRODUCTNAME}.lnk"
  Delete "$INSTDIR\${APPEXE}"
  Delete "$INSTDIR\uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey SHCTX "${UNINSTKEY}"
  DeleteRegValue HKCU "${RUNKEY}" "${PRODUCTNAME}"
  DeleteRegValue HKCU "${APPROVEDKEY}" "${PRODUCTNAME}"
  !insertmacro DeleteAppUserModelId
  ${If} $WantCleanup = 1
    SetShellVarContext current
    RMDir /r "$APPDATA\${BUNDLEID}"
    RMDir /r "$LOCALAPPDATA\${BUNDLEID}"
  ${EndIf}
SectionEnd

Function un.DonePage
  !insertmacro MUI_HEADER_TEXT "${PRODUCTNAME} was removed" " "
  nsDialogs::Create 1018
  Pop $Page
  SetCtlColors $Page "${TEXT}" "${SURFACE}"
  !insertmacro Label 0 24u "${MUTED}" "You can close this window."
  !insertmacro LastPageButtons "Close"
  nsDialogs::Show
FunctionEnd
