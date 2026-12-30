@echo off
setlocal
cd /d "%~dp0"
where node.exe >nul 2>&1 || (echo Node.js 24.12 or later is required. & pause & exit /b 1)
node -e "let [v,m]=process.versions.node.split('.').map(Number);process.exit(v>24||v===24&&m>=12?0:1)" || (echo Node.js 24.12 or later is required. & pause & exit /b 1)
node apps\desktop\server.mjs %*
if errorlevel 1 pause
