@echo off
rem Liga o Golem com dois cliques. Aceita as mesmas opcoes do npm start, como: Golem.cmd --modo ajudante
title Golem
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
	echo Falta instalar o Node.js: baixe em https://nodejs.org, instale e tente de novo.
	echo.
	pause
	exit /b 3
)
node ferramentas\porteiro.cjs apps\golem\src\main.ts %*
set RESULTADO=%ERRORLEVEL%
if "%RESULTADO%"=="0" exit /b 0
echo.
if not "%RESULTADO%"=="3" (
	echo O Golem parou. O motivo aparece acima. Conferindo o que pode ser:
	echo.
	node ferramentas\porteiro.cjs ferramentas\conferir.ts
	echo.
)
pause
exit /b %RESULTADO%
