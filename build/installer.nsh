!include nsDialogs.nsh
!include LogicLib.nsh

; Top level, not customHeader: this file is included ahead of the generated
; script, while customHeader is inserted after the install page has expanded
; MUI_LANGDLL_SAVELANGUAGE. Defined there, the language dialog reads the value
; but nothing ever writes it, so it asks again on every interactive install.
!define MUI_LANGDLL_REGISTRY_ROOT "HKCU"
!define MUI_LANGDLL_REGISTRY_KEY "Software\WFHelper"
!define MUI_LANGDLL_REGISTRY_VALUENAME "InstallerLanguage"

!macro customUnInstall
  ${IfNot} ${isUpdated}
    DeleteRegValue HKCU "Software\WFHelper" "InstallerLanguage"
    DeleteRegKey /ifempty HKCU "Software\WFHelper"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "WFHelperWarframeWatcher"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "WFHelperWarframeWatcher"
    Delete "$APPDATA\WFHelper\warframe-watcher.json"
    Delete "$APPDATA\WFHelper\warframe-watcher.ps1"
    Delete "$APPDATA\WFHelper\warframe-watcher-task.xml"
    nsExec::Exec '"$SYSDIR\schtasks.exe" /Delete /TN "WFHelperWarframeWatcher" /F'
    Pop $0
    ReadEnvStr $0 "USERNAME"
    ${If} $0 != ""
      nsExec::Exec '"$SYSDIR\schtasks.exe" /Delete /TN "WFHelper\WarframeWatcher-$0" /F'
      Pop $0
    ${EndIf}
    ; A running watcher sees its config gone within one 2 s poll and logs its exit;
    ; wait it out so the log removed here is not written again.
    Sleep 3000
    Delete "$APPDATA\WFHelper\warframe-watcher-heartbeat.json"
    Delete "$APPDATA\WFHelper\logs\warframe-watcher.log"
    Delete "$APPDATA\WFHelper\logs\warframe-watcher.old.log"
  ${EndIf}
!macroend
