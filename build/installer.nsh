!macro customWelcomePage
  !insertmacro MUI_PAGE_WELCOME
!macroend

!macro customInstallMode
  ; Lock installer to current user directory without requiring UAC elevation
  StrCpy $isForceCurrentInstall "1"
!macroend

!macro customUnWelcomePage
  !insertmacro MUI_UNPAGE_WELCOME

  Var /GLOBAL DeleteUserDataDialog
  Var /GLOBAL DeleteUserDataCheckbox
  Var /GLOBAL DeleteUserDataChecked

  Function un.DeleteDataPageCreate
    !insertmacro MUI_HEADER_TEXT "卸载选项" "选择是否保留本地账号配置与登录缓存"
    nsDialogs::Create 1018
    Pop $DeleteUserDataDialog

    ${If} $DeleteUserDataDialog == error
      Abort
    ${EndIf}

    ${NSD_CreateLabel} 0u 0u 300u 36u "默认情况下，卸载程序会保留您的账号配置、隔离登录态及独立浏览器配置，方便以后重装直接恢复。"
    Pop $0

    ${NSD_CreateCheckbox} 0u 48u 300u 20u "同时彻底删除本地账号配置、登录缓存与独立浏览器配置目录"
    Pop $DeleteUserDataCheckbox
    ${If} $DeleteUserDataChecked == ${BST_CHECKED}
      ${NSD_Check} $DeleteUserDataCheckbox
    ${EndIf}

    nsDialogs::Show
  FunctionEnd

  Function un.DeleteDataPageLeave
    ${NSD_GetState} $DeleteUserDataCheckbox $DeleteUserDataChecked
  FunctionEnd

  UninstPage custom un.DeleteDataPageCreate un.DeleteDataPageLeave
!macroend

!macro customUnInstall
  ; Only delete user data on manual uninstall when explicitly checked (never on upgrade)
  ${IfNot} ${isUpdated}
    ${If} $DeleteUserDataChecked == ${BST_CHECKED}
      SetShellVarContext current
      RMDir /r "$APPDATA\${APP_FILENAME}"
      !ifdef APP_PRODUCT_FILENAME
        RMDir /r "$APPDATA\${APP_PRODUCT_FILENAME}"
      !endif
      !ifdef APP_PACKAGE_NAME
        RMDir /r "$APPDATA\${APP_PACKAGE_NAME}"
      !endif
    ${EndIf}
  ${EndIf}
!macroend
