"""Визиты траков у точек адресной базы (load / unload): стоянки от 10 мин в радиусе 300 м.
Пишет тот же фоновый сбор, что и стоянки (stops_history.collect_unit), без лишних запросов в Mapon.
Храним координаты стоянки, а не номер строки листа: правка таблицы не теряет историю; точка определяется при чтении."""
import time
from datetime import datetime, timezone
from statistics import median

from fetat.config import WEST_TZ_NAME
from fetat.domain.addresses import get_addresses
from fetat.domain.tacho import COUNTRY_TZ
from fetat.store.stops_store import VISITS_STORE
from fetat.utils.geo import haversine_km

RADIUS_KM = 0.3
MIN_SEC = 10 * 60
GLUE_MIN_SEC = 60        # куски стоянки до склейки
GLUE_GAP_SEC = 15 * 60   # переезд по двору не рвёт визит
LONG_SEC = 8 * 3600      # дольше — отдых у склада: в часы и длительность не идёт
OVERLAP_SEC = 48 * 3600  # перечитываем хвост: стоянка могла ещё идти


def _points():
    return [(a["lat"], a["lng"]) for a in get_addresses()
            if a.get("type") in ("load", "unload") and a.get("lat") is not None and a.get("lng") is not None]


def _km(lat1, lng1, lat2, lng2):
    if abs(lat1 - lat2) > 0.01:      # больше километра по широте — дальше не считаем
        return 999.0
    return haversine_km(lat1, lng1, lat2, lng2)


def since(unit_id, now, first_days):
    """С какого времени нужны отрезки Mapon."""
    till = (VISITS_STORE.get(unit_id) or {}).get("till") or 0
    return max(till - OVERLAP_SEC, now - first_days * 86400)


def merge(old, fresh):
    out = []
    for x in sorted([*old, *fresh], key=lambda v: v["s"]):
        x = {k: x[k] for k in ("s", "e", "lat", "lng")}
        last = out[-1] if out else None
        if last and x["s"] - last["e"] <= GLUE_GAP_SEC and _km(last["lat"], last["lng"], x["lat"], x["lng"]) <= RADIUS_KM:
            last["e"] = max(last["e"], x["e"])
        else:
            out.append(x)
    return out


def save(unit_id, stops, now, keep_days):
    pts = _points()
    if not pts:          # лист не прочитался — не двигаем till, заберём в следующий раз
        return
    old = (VISITS_STORE.get(unit_id) or {}).get("visits") or []
    near = [x for x in stops if any(_km(x["lat"], x["lng"], *p) <= RADIUS_KM for p in pts)]
    lo = now - keep_days * 86400
    VISITS_STORE.put(unit_id, {"visits": [v for v in merge(old, near) if v["e"] >= lo], "till": int(now)})


_cache = [0.0, None]
TTL = 60


def _all():
    now = time.time()
    if TTL and _cache[1] is not None and now - _cache[0] < TTL:
        return _cache[1]
    _cache[0], _cache[1] = now, VISITS_STORE.all()
    return _cache[1]


def for_point(lat, lng, cc="", names=None):
    """Визиты у точки (новые сверху), время — местное для страны cc. Стоянка идёт к ближайшей точке базы."""
    from zoneinfo import ZoneInfo
    tz = ZoneInfo((COUNTRY_TZ.get(str(cc).upper()[:2]) or (WEST_TZ_NAME,))[0])
    pts = _points()
    rows, hours, durs = [], [0] * 24, []
    for uid, rec in _all().items():
        for v in rec.get("visits") or []:
            d = _km(v["lat"], v["lng"], lat, lng)
            sec = v["e"] - v["s"]
            if d > RADIUS_KM or sec < MIN_SEC or any(_km(v["lat"], v["lng"], *p) < d - 0.01 for p in pts):
                continue
            a = datetime.fromtimestamp(v["s"], timezone.utc).astimezone(tz)
            b = datetime.fromtimestamp(v["e"], timezone.utc).astimezone(tz)
            long = sec >= LONG_SEC
            if not long:
                hours[a.hour] += 1
                durs.append(sec)
            rows.append({"ts": v["s"], "unit": (names or {}).get(str(uid)) or str(uid), "day": a.strftime("%d.%m"),
                         "from": a.strftime("%H:%M"), "to": b.strftime("%H:%M"), "min": round(sec / 60), "long": long})
    rows.sort(key=lambda r: -r["ts"])
    return {"visits": rows[:50], "total": len(rows), "hours": hours,
            "median_min": round(median(durs) / 60) if durs else None}
