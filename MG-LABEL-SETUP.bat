@echo off
title Mohsin Garments - Label printer program setup
echo.
echo  Mohsin Garments - label printer program (ek dafa ka setup)
echo  ----------------------------------------------------------
set "SRC=%~dp0mg-label.ps1"
set "D=C:\mg-label"
set "S=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\mg-label.vbs"
if not exist "%SRC%" goto nofile
if not exist "%D%" mkdir "%D%"
copy /y "%SRC%" "%D%\mg-label.ps1" >nul
if errorlevel 1 goto nocopy
powershell -NoProfile -ExecutionPolicy Bypass -Command "Unblock-File -LiteralPath 'C:\mg-label\mg-label.ps1' -ErrorAction SilentlyContinue"
> "%S%" echo Set s = CreateObject("WScript.Shell")
>> "%S%" echo s.Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""C:\mg-label\mg-label.ps1""", 0, False
echo  1/3 File C:\mg-label mein rakh di, Windows khulne par khud chalega
powershell -NoProfile -ExecutionPolicy Bypass -Command "$me = $PID; Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'powershell.exe' -and $_.ProcessId -ne $me -and $_.CommandLine -like '*mg-label\mg-label.ps1*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"
start "" wscript.exe "%S%"
echo  2/3 Program shuru kiya, 5 second intezar...
timeout /t 5 /nobreak >nul
powershell -NoProfile -ExecutionPolicy Bypass -Command "try { $r = Invoke-RestMethod -Uri 'http://127.0.0.1:47920/ping' -TimeoutSec 8; Write-Host ''; Write-Host ('  HO GAYA - label program chal raha hai (v' + $r.v + ')') -ForegroundColor Green; Write-Host ('  Printers: ' + ($r.printers -join ' | ')) } catch { Write-Host ''; Write-Host '  NAHI HUA - program shuru nahi hua. Is window ki photo bhej dein.' -ForegroundColor Red }"
echo.
echo  3/3 Ab app: Items - Barcode - Print. Chrome poochhe to Allow dabayein.
echo.
pause
exit /b 0

:nofile
echo  mg-label.ps1 is folder mein nahi mili. Pehle poori zip Extract karein, phir yeh file chalayein.
pause
exit /b 1

:nocopy
echo  C:\mg-label mein file nahi rakhi ja saki.
pause
exit /b 1
