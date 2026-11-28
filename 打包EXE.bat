@echo off
chcp 65001 >nul
title Muse 多账号工作台 - 打包 Windows EXE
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
  echo [1/2] 正在安装依赖...
  set ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/
  call npm install
  if %errorlevel% neq 0 (
    echo [错误] 依赖安装失败，请检查网络连接。
    pause
    exit /b 1
  )
)

echo [2/2] 正在打包 Windows 便携版与安装版 EXE（输出到 dist 目录）...
set ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/
set ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/
call npm run build:win
if %errorlevel% neq 0 (
  echo [错误] 打包失败，请检查上方日志。
  pause
  exit /b 1
)

echo.
echo [完成] 打包成功！EXE 文件已生成在 dist 文件夹中。
explorer dist
pause
