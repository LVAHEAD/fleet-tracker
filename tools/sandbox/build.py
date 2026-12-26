"""Сборка папки макета: настоящие static/*.js|css аппы + index.html из шаблона + stub.js + данные.
Запуск: python3 -I build.py <work> <dist>"""
import sys, os, re, json, shutil, glob
W, D = sys.argv[1], sys.argv[2]
SCR = os.path.dirname(os.path.abspath(__file__))
ST = "/home/claude/fleet-tracker/static"
shutil.rmtree(D, ignore_errors=True); os.makedirs(D)

for f in glob.glob(ST + "/*.js") + glob.glob(ST + "/*.css"):
    shutil.copy(f, D)
shutil.copy(SCR + "/stub.js", D)

html = open(W + "/index_raw.html", encoding="utf-8").read()
html = re.sub(r'<script[^>]*maps\.googleapis\.com[^>]*></script>', "", html)          # ключ Google в макет не попадает
html = re.sub(r'/static/([A-Za-z0-9_\-./]+?)(\?v=[0-9A-Za-z.]+)?(?=["\'])', r"\1", html)       # относительные пути
body = re.search(r"<body[^>]*>(.*)</body>", html, re.S).group(1)
links = "\n".join(re.findall(r'<link rel="stylesheet"[^>]*>', html))
shutil.copy(SCR + "/variants.css", D); shutil.copy(SCR + "/variants.js", D)
shutil.copy(SCR + "/menu-variants.css", D); shutil.copy(SCR + "/menu-variants.js", D)   # 26.12: верхнее меню
shutil.copy(SCR + "/density.css", D); shutil.copy(SCR + "/density.js", D)
html = ('<title>Песочница Флота</title>\n<script src="stub.js"></script>\n'
        '<style>body{background:#fff}</style>\n' + links + '\n<link rel="stylesheet" href="variants.css">\n<link rel="stylesheet" href="density.css">\n<link rel="stylesheet" href="menu-variants.css">\n' + body +
        '\n<script src="variants.js"></script>\n<script src="density.js"></script>\n<script src="menu-variants.js"></script>')   # оболочку (doctype/head/body) дописывает публикация
assert "maps/api/js" not in html and "key=" not in html, "ключ Google в HTML"
if os.environ.get("INLINE"):   # 26.12: все js / css — внутрь index.html: в тот же артефакт уходит один файл, данные в нём остаются
    js = lambda m: "<script>" + open(D + "/" + m.group(1), encoding="utf-8").read().replace("</script", "<\\/script") + "</script>"
    html = re.sub(r'<script[^>]*\bsrc="([A-Za-z0-9_\-]+\.js)"[^>]*></script>', js, html)
    html = re.sub(r'<link rel="stylesheet"[^>]*href="([A-Za-z0-9_\-]+\.css)"[^>]*>', lambda m: "<style>" + open(D + "/" + m.group(1), encoding="utf-8").read() + "</style>", html)
    html = '<!DOCTYPE html>\n<meta charset="utf-8">\n' + html
open(D + "/index.html", "w", encoding="utf-8").write(html)

if os.environ.get("SKIP_DATA"):   # v3.409: snap.json / fleet.json / ferries / postcode-maps копируются между артефактами на сервере (copy_file), changelog.json — свежий
    shutil.copy(W + "/changelog.json", D + "/changelog.json")
    if os.path.exists(W + "/eta-plan.json"): shutil.copy(W + "/eta-plan.json", D + "/eta-plan.json")   # 20.12: ⏱ примеры (eta_plan_snap.py)
    if os.path.exists(W + "/trip-history.json"): shutil.copy(W + "/trip-history.json", D + "/trip-history.json")   # 20.12: ⏱ «История трипа» (trip_history_snap.py)
    print("files", sum(len(fs) for _, _, fs in os.walk(D)), "SKIP_DATA"); sys.exit(0)
snap = json.load(open(W + "/snap.json", encoding="utf-8"))
# диспетчеры — обезличить
dm = snap["gets"]["/api/dispatchers"]["json"]
n = 2
REAL = os.environ.get("REAL")   # 20.12: настоящие данные (выгрузка со страницы аппы) — почту диспетчеров не трогаем, пользователь — из /api/me
for x in ([] if REAL else dm["dispatchers"]):
    e = x["email"]
    if e.endswith("@example.com"): continue   # уже обезличено (пересборка из опубликованной песочницы)
    if "vladimirs.head" in e: x["email"] = "dispatcher1@example.com"
    elif "jzemesarajs" in e: x["email"] = "dispatcher2@example.com"
    else:
        n += 1; x["email"] = "dispatcher%d@example.com" % n
if REAL:
    me = (snap["gets"]["/api/me"]["json"] or {}).get("email") or "dispatcher1@example.com"
    st = open(D + "/stub.js", encoding="utf-8").read().replace('var USER = "dispatcher1@example.com";', 'var USER = %s;' % json.dumps(me))
    open(D + "/stub.js", "w", encoding="utf-8").write(st)
    ix = open(D + "/index.html", encoding="utf-8").read().replace("dispatcher1@example.com", me)   # шапка «кто вошёл»
    open(D + "/index.html", "w", encoding="utf-8").write(ix)
else:
    dm["user"] = "dispatcher1@example.com"
    snap["gets"]["/api/me"]["json"] = {"email": "dispatcher1@example.com", "iap": True}
dm["error"] = None
for k in ("error", "settings_error"):
    snap["gets"]["/api/freights"]["json"][k] = None
    snap["gets"]["/api/links"]["json"][k] = None
snap["gets"]["/api/addresses"]["json"]["error"] = None
snap["calc"] = {json.dumps(json.loads(k), ensure_ascii=False, separators=(",", ":")): v for k, v in snap["calc"].items()}   # ключ как у JSON.stringify
json.dump(snap, open(D + "/snap.json", "w", encoding="utf-8"), ensure_ascii=False)
shutil.copy(W + "/fleet_anon.json", D + "/fleet.json")
shutil.copy(W + "/changelog.json", D + "/changelog.json")
if os.path.exists(W + "/eta-plan.json"): shutil.copy(W + "/eta-plan.json", D + "/eta-plan.json")
if os.path.exists(W + "/trip-history.json"): shutil.copy(W + "/trip-history.json", D + "/trip-history.json")   # 20.12: ⏱ «История трипа» (trip_history_snap.py)
for dd in ("ferries", "postcode-maps"):
    if os.path.isdir(ST + "/" + dd): shutil.copytree(ST + "/" + dd, D + "/" + dd)
tot = sum(os.path.getsize(os.path.join(r, f)) for r, _, fs in os.walk(D) for f in fs)
print("files", sum(len(fs) for _, _, fs in os.walk(D)), "bytes", tot)
