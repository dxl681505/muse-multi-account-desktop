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
  echo [1/3] 正在安装依赖...
  set ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/
  call npm install
  if %errorlevel% neq 0 (
    echo [错误] 依赖安装失败，请检查网络连接。
    pause
    exit /b 1
  )
)

echo.
echo 请选择打包模式：
echo   [1] 同时打包 Windows 安装版 + 绿色便携版（默认）
echo   [2] 仅打包 Windows 安装版（NSIS 向导）
echo   [3] 仅打包绿色便携版（单文件 EXE）
echo.
set "BUILD_MODE="
set /p BUILD_MODE=请输入序号 (1/2/3，直接回车选 1): 
if "%BUILD_MODE%"=="" set BUILD_MODE=1

set NPM_BUILD_SCRIPT=build:win
if "%BUILD_MODE%"=="2" set NPM_BUILD_SCRIPT=build:installer
if "%BUILD_MODE%"=="3" set NPM_BUILD_SCRIPT=build:portable

echo.
echo [2/3] 正在执行语法校验与打包 (%NPM_BUILD_SCRIPT%)...
call npm run check
if %errorlevel% neq 0 (
  echo [错误] 语法校验未通过，已中止打包。
  pause
  exit /b 1
)

set ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/
set ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/
call npm run %NPM_BUILD_SCRIPT%
if %errorlevel% neq 0 (
  echo [错误] 打包失败，请检查上方日志。
  pause
  exit /b 1
)

echo.
echo [3/3] 正在归档成品到「成品」目录...
if not exist "成品" mkdir "成品"
if exist "dist\Muse多账号工作台-*-安装版.exe" copy /Y "dist\Muse多账号工作台-*-安装版.exe" "成品\" >nul
if exist "dist\Muse多账号工作台-*-绿色便携版.exe" copy /Y "dist\Muse多账号工作台-*-绿色便携版.exe" "成品\" >nul

echo.
echo [完成] 打包成功！成品 EXE 已保存至「成品」目录（中间构建文件位于 dist）。
explorer "成品"
pause
