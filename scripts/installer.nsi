Unicode True
!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "StrFunc.nsh"
${StrStr}
${UnStrStr}
!ifndef APP_DIR
!error "Pass /DAPP_DIR=the compiled runtime directory."
!endif
!ifndef SOURCE_DIR
!error "Pass /DSOURCE_DIR=the source directory."
!endif
!ifndef OUT_FILE
!error "Pass /DOUT_FILE=an absolute installer filename."
!endif
Name "Bilibili Live Toolbox 1.6.6"
OutFile "${OUT_FILE}"
InstallDir "$LOCALAPPDATA\Programs\BilibiliLiveToolbox"
InstallDirRegKey HKCU "Software\BilibiliLiveToolbox" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 32
VIProductVersion "1.6.6.0"
VIAddVersionKey /LANG=2052 "ProductName" "Bilibili Live Toolbox"
VIAddVersionKey /LANG=2052 "FileDescription" "Bilibili Live Toolbox Installer"
VIAddVersionKey /LANG=2052 "FileVersion" "1.6.6"
VIAddVersionKey /LANG=2052 "LegalCopyright" "GPL-3.0"
!define MUI_ICON "${SOURCE_DIR}\src-tauri\icons\toolbox.ico"
!define MUI_UNICON "${SOURCE_DIR}\src-tauri\icons\toolbox.ico"
!define MUI_ABORTWARNING
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\bilibili-live-toolbox.exe"
!define MUI_FINISHPAGE_RUN_NOTCHECKED
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

Section "直播工具箱"
    SetShellVarContext current
    nsExec::ExecToStack '"$SYSDIR\tasklist.exe" /FI "IMAGENAME eq toolbox-server.exe" /FO CSV /NH'
    Pop $1
    Pop $2
    ${If} $1 != 0
        MessageBox MB_OK|MB_ICONEXCLAMATION "无法检查后台进程，请关闭工具箱后重新尝试。"
        Abort
    ${EndIf}
    ${StrStr} $3 $2 "toolbox-server.exe"
    ${If} $3 != ""
        MessageBox MB_OK|MB_ICONEXCLAMATION "请先退出网页模式后端 toolbox-server.exe，再继续。"
        Abort
    ${EndIf}
    FindWindow $0 "" "B 站直播工具箱"
    ${If} $0 != 0
        MessageBox MB_OK|MB_ICONEXCLAMATION "请先通过托盘菜单退出直播工具箱，再重新安装。"
        Abort
    ${EndIf}
    SetOutPath "$INSTDIR"
    SetOverwrite on
    File "${APP_DIR}\bilibili-live-toolbox.exe"
    File "${APP_DIR}\toolbox-server.exe"
    File "${APP_DIR}\WebView2Loader.dll"
    File "${SOURCE_DIR}\bilibili-live-toolbox.user.js"
    File "${SOURCE_DIR}\README.md"
    File "${SOURCE_DIR}\LICENSE"
    File "${SOURCE_DIR}\NODE-LICENSE.txt"
    File "${SOURCE_DIR}\THIRD-PARTY-LICENSES.txt"
    WriteUninstaller "$INSTDIR\uninstall.exe"
    CreateDirectory "$SMPROGRAMS\Bilibili Live Toolbox"
    CreateShortCut "$SMPROGRAMS\Bilibili Live Toolbox\直播工具箱.lnk" "$INSTDIR\bilibili-live-toolbox.exe"
    CreateShortCut "$SMPROGRAMS\Bilibili Live Toolbox\网页模式.lnk" "$INSTDIR\toolbox-server.exe" "--open"
    CreateShortCut "$SMPROGRAMS\Bilibili Live Toolbox\卸载.lnk" "$INSTDIR\uninstall.exe"
    WriteRegStr HKCU "Software\BilibiliLiveToolbox" "InstallDir" "$INSTDIR"
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\BilibiliLiveToolbox" "DisplayName" "Bilibili Live Toolbox"
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\BilibiliLiveToolbox" "DisplayVersion" "1.6.6"
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\BilibiliLiveToolbox" "UninstallString" '"$INSTDIR\uninstall.exe"'
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\BilibiliLiveToolbox" "DisplayIcon" "$INSTDIR\bilibili-live-toolbox.exe"
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\BilibiliLiveToolbox" "InstallLocation" "$INSTDIR"
    WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\BilibiliLiveToolbox" "NoModify" 1
    WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\BilibiliLiveToolbox" "NoRepair" 1
SectionEnd

Section "Uninstall"
    SetShellVarContext current
    nsExec::ExecToStack '"$SYSDIR\tasklist.exe" /FI "IMAGENAME eq toolbox-server.exe" /FO CSV /NH'
    Pop $1
    Pop $2
    ${If} $1 != 0
        MessageBox MB_OK|MB_ICONEXCLAMATION "无法检查后台进程，请关闭工具箱后重新尝试。"
        Abort
    ${EndIf}
    ${UnStrStr} $3 $2 "toolbox-server.exe"
    ${If} $3 != ""
        MessageBox MB_OK|MB_ICONEXCLAMATION "请先退出网页模式后端 toolbox-server.exe，再继续。"
        Abort
    ${EndIf}
    FindWindow $0 "" "B 站直播工具箱"
    ${If} $0 != 0
        MessageBox MB_OK|MB_ICONEXCLAMATION "请先退出直播工具箱，再卸载。"
        Abort
    ${EndIf}
    Delete "$SMPROGRAMS\Bilibili Live Toolbox\直播工具箱.lnk"
    Delete "$SMPROGRAMS\Bilibili Live Toolbox\网页模式.lnk"
    Delete "$SMPROGRAMS\Bilibili Live Toolbox\卸载.lnk"
    RMDir "$SMPROGRAMS\Bilibili Live Toolbox"
    Delete "$INSTDIR\bilibili-live-toolbox.exe"
    Delete "$INSTDIR\toolbox-server.exe"
    Delete "$INSTDIR\WebView2Loader.dll"
    Delete "$INSTDIR\bilibili-live-toolbox.user.js"
    Delete "$INSTDIR\README.md"
    Delete "$INSTDIR\LICENSE"
    Delete "$INSTDIR\NODE-LICENSE.txt"
    Delete "$INSTDIR\THIRD-PARTY-LICENSES.txt"
    Delete "$INSTDIR\uninstall.exe"
    RMDir "$INSTDIR"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "BilibiliLiveToolbox"
    DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\BilibiliLiveToolbox"
    DeleteRegKey HKCU "Software\BilibiliLiveToolbox"
SectionEnd
