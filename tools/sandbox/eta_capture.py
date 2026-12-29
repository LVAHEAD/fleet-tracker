import sys, json, threading, http.server, functools
from playwright.sync_api import sync_playwright
D, out = sys.argv[1], sys.argv[2]
html = open(D + "/index.html", encoding="utf-8").read().replace("<!DOCTYPE html>", "")
open(D + "/_t.html", "w", encoding="utf-8").write('<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>' + html + "</body></html>")
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 8767), functools.partial(Q, directory=D)); threading.Thread(target=srv.serve_forever, daemon=True).start()
with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome"); pg = b.new_page(viewport={"width": 1700, "height": 1000})
    errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto("http://127.0.0.1:8767/_t.html"); pg.wait_for_timeout(5000)
    pg.evaluate("""() => { window.__ep = []; const f = window.fetch; window.fetch = (i, o) => { const u = typeof i === 'string' ? i : i.url; if (u.includes('/api/eta-plan')) window.__ep.push(JSON.parse(o.body)); return f(i, o); }; }""")
    ids = pg.evaluate("rows.filter(r => r.unit).map(r => [r.id, (r.extra||[]).length])")
    for rid, n in ids:
        for k in [None] + list(range(n + 1)):
            pg.evaluate(f"ecFromRow({rid}, true, {'null' if k is None else k})"); pg.wait_for_timeout(350)
    for t in ("true", "false"):
        pg.evaluate(f"window.__etvDemo && window.__etvDemo({t})"); pg.wait_for_timeout(400)
    bodies = pg.evaluate("window.__ep")
    json.dump(bodies, open(out, "w"), ensure_ascii=False)
    print("rows", len(ids), "bodies", len(bodies), "errors", errs[:3])
    b.close()
