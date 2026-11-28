@echo off
chcp 65001 >nul
title Muse 多账号工作台 - 启动中
cd /d "%~dp0"

where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [错误] 未检测到 Node.js，请先安装 Node.js 18 或更高版本：
  echo https://nodejs.org/
  echo.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [1/2] 首次运行，正在安装桌面端依赖（Electron）...
  call npm install
  if %errorlevel% neq 0 (
    echo.
    echo [提示] 默认源安装失败，正在尝试使用国内镜像源重新安装...
    set ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/
    call npm install --registry=https://registry.npmmirror.com
    if %errorlevel% neq 0 (
      echo [错误] 依赖安装失败，请检查网络连接或代理设置。
      pause
      exit /b 1
    )
  )
)

echo [2/2] 正在启动 Muse 多账号工作台...
call npm start
if %errorlevel% neq 0 (
  echo [错误] 启动失败，请查看上方报错信息。
  pause
)
