; The service lives in $INSTDIR\service. It stops by itself once the app is gone,
; but its files stay locked until then. Removing the old service whole also keeps
; modules that a new version dropped from staying behind.
;
; python312._pth marks the folder as ours: someone may install into a folder that
; already has a "service" folder of its own.
!macro RemoveService
  ${If} ${FileExists} "$INSTDIR\service\python\python312._pth"
    !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
    StrCpy $R8 0
    ${Do}
      ; The marker goes last, so an interrupted removal can be repeated.
      RMDir /r "$INSTDIR\service\python\DLLs"
      RMDir /r "$INSTDIR\service\python\Lib"
      Delete "$INSTDIR\service\python\*.exe"
      Delete "$INSTDIR\service\python\*.dll"
      ${IfNot} ${FileExists} "$INSTDIR\service\python\Lib\*.*"
      ${AndIfNot} ${FileExists} "$INSTDIR\service\python\DLLs\*.*"
      ${AndIfNot} ${FileExists} "$INSTDIR\service\python\*.exe"
      ${AndIfNot} ${FileExists} "$INSTDIR\service\python\*.dll"
        ${ExitDo}
      ${EndIf}
      IntOp $R8 $R8 + 1
      ${If} $R8 > 60
        SetErrorLevel 1
        MessageBox MB_OK|MB_ICONSTOP "Fovica is still running. Close it and try again." /SD IDOK
        Abort "Fovica is still running."
      ${EndIf}
      Sleep 500
    ${Loop}
    RMDir /r "$INSTDIR\service\sidecar"
    RMDir /r "$INSTDIR\service\schema"
    RMDir /r "$INSTDIR\service\python"
    RMDir "$INSTDIR\service"
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro RemoveService
  SetOutPath $INSTDIR
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro RemoveService
!macroend
