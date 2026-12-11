@echo off
cd /d "%~dp0"
echo === npm install ===
call npm install || goto :fail
echo === npm run db:migrate:local ===
call npm run db:migrate:local || goto :fail
echo === npm run dev (http://localhost:3000) ===
call npm run dev
goto :eof
:fail
echo.
echo A step failed - see the error above.
pause
