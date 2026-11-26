@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo 请先安装 Node.js 22.20 或更高版本。
  pause
  exit /b 1
)
if not exist node_modules (
  call npm install
  if errorlevel 1 (
    pause
    exit /b 1
  )
)
echo 正在启动知序企业知识工作台...
echo 页面：http://127.0.0.1:5173
echo 账号：admin；首次密码请查看 backend\data\bootstrap-admin.txt
call npm run dev
pause
