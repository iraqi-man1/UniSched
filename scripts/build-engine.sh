#!/usr/bin/env bash
# Freeze the engine into a one-folder executable and copy it next to the Tauri shell.
set -euo pipefail
cd "$(dirname "$0")/../engine"
python -m pip install -q -r <(python - <<'PY'
import tomllib; print("\n".join(tomllib.load(open("pyproject.toml","rb"))["project"]["dependencies"]))
PY
) -c constraints.txt pyinstaller
python -m PyInstaller --noconfirm --clean --onedir --name unisched-engine \
  --collect-data unisched --collect-all pypdfium2 --collect-all pypdfium2_raw \
  --collect-submodules reportlab --hidden-import bidi --hidden-import arabic_reshaper \
  unisched_engine.py
rm -rf ../app/src-tauri/resources/engine
mkdir -p ../app/src-tauri/resources/engine
cp -r dist/unisched-engine/. ../app/src-tauri/resources/engine/
echo "engine copied to app/src-tauri/resources/engine"
