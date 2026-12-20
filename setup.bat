@echo off
rem Switch console to GBK so the Chinese messages below render correctly
chcp 936 >nul 2>nul
title Campus Radar Setup
cd /d "%~dp0"

echo ================================================
echo   校园雷达 Campus Radar - 一键安装并启动
echo ================================================
echo.

REM 1. 检查 Node.js
where node >nul 2>nul
if errorlevel 1 (
  echo [错误] 未检测到 Node.js。请先安装 Node.js 20 或更高版本：https://nodejs.org/
  echo.
  pause
  exit /b 1
)
for /f "delims=" %%v in ('node -v') do set NODE_VER=%%v
echo [检查] Node.js %NODE_VER%

REM 2. 检查默认 Key 配置
if not exist ".env.local" (
  if exist ".env.example" (
    echo [提示] 未找到 .env.local，已从 .env.example 复制。
    echo        如需 AI 解析，请在设置页填写自己的 API Key，或在 .env.local 中配置 DEEPSEEK_API_KEY。
    copy /y ".env.example" ".env.local" >nul
  ) else (
    echo [警告] 未找到 .env.local，AI 解析需要在设置页填写自己的 API Key。
  )
) else (
  echo [检查] 已找到 .env.local（默认 AI Key 配置）
)

REM 3. 安装依赖（首次）
if not exist "node_modules" (
  echo.
  echo [1/3] 正在安装依赖（npm install），首次约需 1-2 分钟，请耐心等待...
  echo       提示：npm 打印的 warn 警告（ERESOLVE / EBADENGINE）属正常现象，不是错误，耐心等待安装完成即可。
  call npm install
  if errorlevel 1 (
    echo [错误] 依赖安装失败，请检查网络后重试。
    pause
    exit /b 1
  )
) else (
  echo [1/3] 依赖已存在，跳过 npm install
)

REM 4. 生产构建（首次）
if not exist ".next\BUILD_ID" (
  echo.
  echo [2/3] 正在构建项目（npm run build）...
  call npm run build
  if errorlevel 1 (
    echo [错误] 构建失败，请把上方日志发给开发者。
    pause
    exit /b 1
  )
) else (
  echo [2/3] 构建产物已存在，跳过 npm run build（如需重建请先删除 .next 文件夹）
)

REM 5. 启动服务并打开浏览器（参数 --no-open 可跳过自动打开，便于测试）
echo.
echo [3/3] 正在启动服务：http://localhost:3000
echo       保持本窗口打开；按 Ctrl+C 可停止服务。
echo.
if /i not "%~1"=="--no-open" (
  start "" powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 3; Start-Process 'http://localhost:3000'"
)
call npm start
echo.
echo 服务已停止。
pause
