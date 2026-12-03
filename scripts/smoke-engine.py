"""CI smoke test of the frozen engine: system info, Arabic round-trip, update check, a report."""
import json
import subprocess
import sys
import tempfile

sys.stdout.reconfigure(encoding="utf-8", errors="replace")  # Windows CI console is cp1252
exe = sys.argv[1]
data = tempfile.mkdtemp()
p = subprocess.Popen([exe, "--stdio", "--data-dir", data], stdin=subprocess.PIPE, stdout=subprocess.PIPE)


def call(i, method, **params):
    p.stdin.write((json.dumps({"id": i, "method": method, "params": params}, ensure_ascii=False) + "\n").encode("utf-8"))
    p.stdin.flush()
    reply = json.loads(p.stdout.readline().decode("utf-8"))
    print(method, "->", str(reply)[:160])
    return reply


assert call(1, "app.systemInfo")["result"]["frozen"] is True
assert call(2, "app.echo", text="مرحبا بالعالم")["result"]["text"] == "مرحبا بالعالم"
assert "result" in call(3, "demo.load")
r = call(4, "reports.export", kind="distribution", format="pdf")
assert r["result"]["bytes"] > 1000
r = call(5, "reports.export", kind="cards", format="docx")
assert r["result"]["bytes"] > 1000
assert call(6, "reports.preview", kind="staff", max_pages=1)["result"]["pages"]
u = call(7, "updates.check", force=True)
# a real HTTPS call: either releases, or a clean classified error (never a crash)
assert "result" in u or u["error"]["code"] in ("not_found", "rate_limited", "offline", "dns", "timeout", "blocked", "http")
p.stdin.close()
p.wait(timeout=10)
print("smoke test passed")
