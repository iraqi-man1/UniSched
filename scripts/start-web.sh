#!/usr/bin/env bash
# Run UniSched in the browser without installing: builds the UI once, then serves it on localhost.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -d app/dist ] || (cd app && npm ci && npm run build)
cd engine && python -m unisched --web 127.0.0.1:8765 --static ../app/dist &
sleep 1 && (xdg-open http://127.0.0.1:8765 2>/dev/null || open http://127.0.0.1:8765 2>/dev/null || true)
wait
