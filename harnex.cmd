@echo off
setlocal
cd /d "%~dp0"

if not exist "dist\cli\index.js" (
  echo [harnex] Compilando proyecto por primera vez...
  call pnpm run build
  if errorlevel 1 (
    echo [harnex] Error al compilar.
    pause
    exit /b 1
  )
)

echo [harnex] Iniciando panel en http://127.0.0.1:4321 ...
node dist\cli\index.js %*
if errorlevel 1 (
  pause
  exit /b %errorlevel%
)
