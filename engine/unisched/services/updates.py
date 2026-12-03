"""In-app updates from GitHub releases, verified with SHA-256."""
from __future__ import annotations

import hashlib
import json
import re
import ssl
import threading
import time
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

from .. import APP_NAME, REPO, __version__
from .errors import ServiceError

API = f"https://api.github.com/repos/{REPO}"
WEB = f"https://github.com/{REPO}"
_cache: dict = {"at": 0.0, "data": None}
_download: dict = {"state": "idle"}
_lock = threading.Lock()


def _ssl_context() -> ssl.SSLContext:
    try:
        import certifi
        ctx = ssl.create_default_context(cafile=certifi.where())
    except Exception:
        ctx = ssl.create_default_context()
    try:
        ctx.load_default_certs()  # Windows store too
    except Exception:
        pass
    return ctx


def _get(url: str, timeout: float = 15) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": f"{APP_NAME}/{__version__}",
                                               "Accept": "application/vnd.github+json"})
    with urllib.request.urlopen(req, timeout=timeout, context=_ssl_context()) as r:
        return r.read()


def _vtuple(v: str) -> tuple:
    return tuple(int(x) for x in re.findall(r"\d+", v)[:3]) or (0,)


def _classify(e: Exception) -> ServiceError:
    text = str(e)
    if isinstance(e, urllib.error.HTTPError):
        if e.code in (403, 429):
            return ServiceError("rate_limited", "GitHub limited the requests; try again later", {"detail": text})
        if e.code == 404:
            return ServiceError("not_found", "No releases found", {"detail": text})
        return ServiceError("http", f"HTTP {e.code}", {"detail": text})
    if isinstance(e, ssl.SSLError) or "CERTIFICATE" in text.upper():
        return ServiceError("certificate", "Certificate problem", {"detail": text})
    if "getaddrinfo" in text or "Name or service" in text or "nodename" in text:
        return ServiceError("dns", "Could not find the server", {"detail": text})
    if "timed out" in text.lower():
        return ServiceError("timeout", "The server took too long", {"detail": text})
    if "refused" in text.lower() or "forbidden" in text.lower():
        return ServiceError("blocked", "The connection was blocked", {"detail": text})
    return ServiceError("offline", "No internet connection", {"detail": text})


def _asset(assets: list[dict], pattern: str) -> dict | None:
    return next((a for a in assets if re.search(pattern, a.get("name", ""), re.I)), None)


def _norm(rel: dict) -> dict:
    assets = rel.get("assets", [])
    setup = _asset(assets, r"setup\.exe$")
    sums = _asset(assets, r"SHA256SUMS")
    body = rel.get("body") or ""
    return {"version": rel.get("tag_name", "").lstrip("v"), "name": rel.get("name") or rel.get("tag_name"),
            "date": rel.get("published_at"), "notes": body.split("<!-- install -->")[0].strip(),
            "url": rel.get("html_url"), "setup": setup and {"name": setup["name"], "url": setup["browser_download_url"],
                                                              "size": setup.get("size", 0)},
            "sums": sums and sums["browser_download_url"]}


def _from_api() -> list[dict]:
    rels = json.loads(_get(f"{API}/releases?per_page=30"))
    try:
        latest = json.loads(_get(f"{API}/releases/latest"))
        if not any(r.get("id") == latest.get("id") for r in rels):
            rels.insert(0, latest)
    except Exception:
        pass
    return [_norm(r) for r in rels if not r.get("draft")]


def _from_atom() -> list[dict]:
    root = ET.fromstring(_get(f"{WEB}/releases.atom"))
    ns = {"a": "http://www.w3.org/2005/Atom"}
    out = []
    for e in root.findall("a:entry", ns):
        tag = (e.findtext("a:title", "", ns) or "").strip()
        m = re.search(r"\d+\.\d+\.\d+", tag)
        if not m:
            continue
        v = m.group(0)
        notes = ""
        try:
            cl = _get(f"https://raw.githubusercontent.com/{REPO}/v{v}/CHANGELOG.md").decode("utf-8")
            sec = re.search(rf"## v{re.escape(v)}\s*\n(.*?)(?=\n## v|\Z)", cl, re.S)
            notes = sec.group(1).strip() if sec else ""
        except Exception:
            pass
        out.append({"version": v, "name": f"{APP_NAME} v{v}", "date": e.findtext("a:updated", "", ns), "notes": notes,
                    "url": f"{WEB}/releases/tag/v{v}",
                    "setup": {"name": f"{APP_NAME}_{v}_x64-setup.exe",
                              "url": f"{WEB}/releases/download/v{v}/{APP_NAME}_{v}_x64-setup.exe", "size": 0},
                    "sums": f"{WEB}/releases/download/v{v}/SHA256SUMS.txt"})
    return out


def check(ctx, force: bool = False) -> dict:
    if not force and _cache["data"] and time.time() - _cache["at"] < 600:
        return _cache["data"]
    try:
        releases = _from_api()
    except Exception as api_error:
        try:
            releases = _from_atom()
        except Exception:
            raise _classify(api_error)
    releases.sort(key=lambda r: _vtuple(r["version"]), reverse=True)
    latest = releases[0] if releases else None
    data = {"current": __version__, "latest": latest, "releases": releases,
            "available": bool(latest and _vtuple(latest["version"]) > _vtuple(__version__)),
            "page": f"{WEB}/releases", "checked_at": time.time()}
    _cache.update(at=time.time(), data=data)
    return data


def _run_download(folder: Path, rel: dict):
    try:
        setup = rel["setup"]
        dest = folder / setup["name"]
        req = urllib.request.Request(setup["url"], headers={"User-Agent": f"{APP_NAME}/{__version__}"})
        with urllib.request.urlopen(req, timeout=30, context=_ssl_context()) as r:
            total = int(r.headers.get("Content-Length") or setup.get("size") or 0)
            got, h = 0, hashlib.sha256()
            with open(dest, "wb") as f:
                while chunk := r.read(256 * 1024):
                    if _download.get("cancel"):
                        raise InterruptedError
                    f.write(chunk)
                    h.update(chunk)
                    got += len(chunk)
                    _download.update(state="downloading", done=got, total=total)
        _download.update(state="verifying")
        sums = _get(rel["sums"]).decode("utf-8", "replace") if rel.get("sums") else ""
        expected = next((ln.split()[0].lower() for ln in sums.splitlines() if ln.strip().endswith(setup["name"])), None)
        if not expected or expected != h.hexdigest():
            dest.unlink(missing_ok=True)
            _download.update(state="error", error={"code": "checksum", "message": "The download failed verification"})
            return
        _download.update(state="ready", file=setup["name"])
    except InterruptedError:
        _download.update(state="idle")
    except Exception as e:
        err = _classify(e)
        _download.update(state="error", error={"code": err.code, "message": err.message, "data": err.data})


def download(ctx, version: str | None = None) -> dict:
    data = check(ctx)
    rel = next((r for r in data["releases"] if r["version"] == version), None) if version else data["latest"]
    if not rel or not rel.get("setup"):
        raise ServiceError("no_installer", "This release has no installer")
    with _lock:
        if _download.get("state") in ("downloading", "verifying"):
            return dict(_download)
        folder = Path(ctx.data_dir) / "updates"
        folder.mkdir(parents=True, exist_ok=True)
        _download.clear()
        _download.update(state="downloading", done=0, total=rel["setup"].get("size", 0), version=rel["version"])
        threading.Thread(target=_run_download, args=(folder, rel), daemon=True).start()
    return dict(_download)


def status(ctx) -> dict:
    return {k: v for k, v in _download.items() if k != "cancel"}


def cancel(ctx) -> dict:
    _download["cancel"] = True
    return {"ok": True}
