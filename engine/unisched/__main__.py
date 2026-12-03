"""python -m unisched --stdio | --web HOST:PORT [--data-dir DIR] [--static DIR]"""
from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

from . import APP_ID, __version__


def default_data_dir() -> Path:
    if sys.platform == "win32":
        base = Path(os.environ.get("APPDATA", Path.home() / "AppData" / "Roaming"))
    elif sys.platform == "darwin":
        base = Path.home() / "Library" / "Application Support"
    else:
        base = Path(os.environ.get("XDG_DATA_HOME", Path.home() / ".local" / "share"))
    return base / APP_ID


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="unisched-engine")
    g = p.add_mutually_exclusive_group(required=True)
    g.add_argument("--stdio", action="store_true", help="JSON-RPC over stdin/stdout (desktop app)")
    g.add_argument("--web", metavar="HOST:PORT", help="serve the UI and /rpc on localhost")
    g.add_argument("--version", action="store_true")
    p.add_argument("--data-dir", type=Path, default=None)
    p.add_argument("--static", type=Path, default=None, help="built UI folder for --web")
    a = p.parse_args(argv)
    if a.version:
        print(__version__)
        return 0
    from .rpc.server import Dispatcher
    d = Dispatcher(a.data_dir or default_data_dir())
    if a.stdio:
        d.serve_stdio()
    else:
        host, _, port = a.web.rpartition(":")
        if host not in ("127.0.0.1", "localhost", "::1"):
            p.error("--web only listens on localhost")
        static = a.static or (Path(__file__).resolve().parents[2] / "app" / "dist")
        d.serve_web(host, int(port), static if static.exists() else None)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
