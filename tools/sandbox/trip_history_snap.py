"""⏱ «История трипа» в песочнице: ответы /api/trip-history (настоящий движок trip_history.build) по отрезкам Mapon.
Запуск из корня репо: python3 tools/sandbox/trip_history_snap.py <hist_raw.json> <bodies.json> <work>/trip-history.json
hist_raw.json — снимок со страницы аппы ({now, units: {номер: {segments}}}, /api/unit-track без точек);
bodies.json — тела запросов ⏱ (строки, как ушли из браузера), ключ ответа — тело как есть."""
import sys, json
sys.path.insert(0, ".")
from fetat.domain.trip_history import build, parse_marks

raw = json.load(open(sys.argv[1], encoding="utf-8"))
now = raw["now"] / 1000
out = {}
for body in json.load(open(sys.argv[2], encoding="utf-8")):
    b = json.loads(body)
    u = raw["units"].get(b.get("unit"))
    marks = parse_marks(b.get("marks"), now)
    if not u or not marks:
        continue
    r = build(u["segments"], min(m["ts"] for m in marks), now, marks)
    r["unit"] = b["unit"]
    out[body] = r
json.dump(out, open(sys.argv[3], "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
print("trip-history", len(out))
