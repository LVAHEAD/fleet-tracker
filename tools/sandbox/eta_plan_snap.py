"""⏱ в песочнице: ответы /api/eta-plan (настоящий движок calc_plan) для примеров ЭКИПАЖ / СОЛО (eta-variants.js).
Запуск из корня репо: python3 tools/sandbox/eta_plan_snap.py <bodies.json> <work>/eta-plan.json
bodies.json — тела запросов ⏱, снятые Playwright-ом с локальной песочницы; ключ — как epKey() в stub.js."""
import sys, json
sys.path.insert(0, ".")
from fetat.domain.tacho import calc_plan

def key(b):
    k = dict(b); n = b.get("nowMs") or 0
    k.pop("nowMs", None)
    if k.get("shiftStartMs"): k["shiftStartMs"] = round((k["shiftStartMs"] - n) / 60000)
    if k.get("restEndMs"): k["restEndMs"] = round((k["restEndMs"] - n) / 60000)
    return json.dumps(k, ensure_ascii=False, separators=(",", ":"))

items, seen = [], set()
for b in json.load(open(sys.argv[1], encoding="utf-8")):
    k = key(b)
    if k in seen: continue
    seen.add(k)
    items.append({"key": k, "team": bool(b.get("team")), "dist": b.get("dist") or 0, "now": b["nowMs"], "res": calc_plan(dict(b))})
json.dump({"items": items}, open(sys.argv[2], "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
print("items", len(items), [(i["team"], i["dist"], "error" in i["res"]) for i in items])
