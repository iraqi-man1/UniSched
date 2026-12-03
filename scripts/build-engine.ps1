# Freeze the engine into a one-folder executable and copy it next to the Tauri shell.
$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..\engine")
$deps = python -c "import tomllib; print('\n'.join(tomllib.load(open('pyproject.toml','rb'))['project']['dependencies']))"
$deps | Set-Content -Encoding utf8 requirements.tmp.txt
python -m pip install -q -r requirements.tmp.txt -c constraints.txt pyinstaller
Remove-Item requirements.tmp.txt
python -m PyInstaller --noconfirm --clean --onedir --name unisched-engine `
  --collect-data unisched --collect-all pypdfium2 --collect-all pypdfium2_raw `
  --collect-submodules reportlab --hidden-import bidi --hidden-import arabic_reshaper `
  unisched_engine.py
$dest = "..\app\src-tauri\resources\engine"
if (Test-Path $dest) { Remove-Item -Recurse -Force $dest }
New-Item -ItemType Directory -Force $dest | Out-Null
Copy-Item -Recurse -Force "dist\unisched-engine\*" $dest
Write-Host "engine copied to $dest"
