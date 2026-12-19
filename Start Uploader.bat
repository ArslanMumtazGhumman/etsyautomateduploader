@echo off
cd /d "%~dp0"
if not exist "ui\dist\ui\browser\index.html" (
  echo Building the app for the first time, this takes a minute...
  call npm run setup || goto :fail
)
echo Starting Listing Uploader. Keep this window open while you use it.
node server.mjs
pause
exit /b
:fail
echo Build failed. See the messages above.
pause
