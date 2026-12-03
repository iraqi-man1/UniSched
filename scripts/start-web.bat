@echo off
rem Run UniSched in the browser without installing.
cd /d "%~dp0.."
if not exist app\dist (pushd app & call npm ci & call npm run build & popd)
start "" http://127.0.0.1:8765
cd engine
python -m unisched --web 127.0.0.1:8765 --static ..\app\dist
