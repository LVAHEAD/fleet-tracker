"""Пройденный путь живого трипа (кнопка на карте Флота): отрезки Mapon с линиями → перегоны между пройденными точками,
сравнение с обычным маршрутом Google (плечи «точка → точка», кеш 30 дней) и стоянки дольше положенного (domain/trip_track).
Только показ: на ETA и ✓ не влияет."""
from fetat.clients.google_routes import road_distance_km_google
from fetat.clients.mapon import _route_list
from fetat.config import GOOGLE_API_KEY
from fetat.domain.ferries import find_ferry
from fetat.domain.points import resolve_fleet_target
from fetat.domain.trip_history import _ts, leg_segments, split_legs, track
from fetat.domain.trip_track import DETOUR_KM, DETOUR_SHARE, flag_stops, point_legs
from fetat.services.corridors import fleet_waypoints_resolved
from fetat.utils.log import warn

_RAW = {}   # (unit_id, начало, конец) → (когда взяли, отрезки с линиями), 10 мин


def _raw_lines(unit_id, a, b, now):
    key = (unit_id, int(a // 600), int(min(b, now - 600) // 600))
    hit = _RAW.get(key)
    if hit and now - hit[0] < 600:
        return hit[1]
    raw, t = [], a
    while t < b:                                   # Mapon — кусками по 7 суток
        c = min(b, t + 7 * 86400)
        raw += _route_list(unit_id, t, c)
        t = c
    if len(_RAW) > 40:
        _RAW.clear()
    _RAW[key] = (now, raw)
    return raw


def _positions(raw):
    """[(время, lat, lng)] — где тягач был в начале и в конце каждого отрезка."""
    out = []
    for r in raw or []:
        for p in (r.get("start"), r.get("end")):
            if isinstance(p, dict) and p.get("lat") is not None and p.get("lng") is not None and p.get("time"):
                out.append((_ts(p["time"]), float(p["lat"]), float(p["lng"])))
    return sorted(out)


def _pos_at(pos, a, b, last):
    """Место стоянки [a, b]: первая позиция внутри, иначе последняя до неё, иначе где тягач сейчас."""
    inside = [p for p in pos if a - 120 <= p[0] <= b + 120]
    before = [p for p in pos if p[0] < a]
    p = inside[0] if inside else before[-1] if before else None
    return (p[1], p[2]) if p else last


def _coords(texts, units, unit):
    """Точки трипа → [(lat, lng, это машина) | None]."""
    out = []
    for s in texts:
        try:
            t = resolve_fleet_target(str(s).strip(), units, unit) if str(s or "").strip() else {}
        except ValueError:
            t = {}
        out.append((t["lat"], t["lng"], bool(t.get("target_is_truck"))) if t.get("lat") is not None else None)
    return out


def _plan(pts, corridor):
    """Обычный маршрут по цепочке точек → (км, [линии]) или (None, []): паром, точка-машина, не распознана, нет ответа."""
    if len(pts) < 2 or any(p is None or p[2] for p in pts):
        return None, []
    total, lines = 0.0, []
    for p, q in zip(pts, pts[1:]):
        if find_ferry(p[0], p[1], q[0], q[1]):
            return None, []
        try:
            wps = fleet_waypoints_resolved(p[0], p[1], q[0], q[1], corridor)
            km, line = road_distance_km_google(p[0], p[1], q[0], q[1], GOOGLE_API_KEY, wps, kind="leg")
        except Exception as e:
            warn("trip-track:plan", e)
            return None, []
        if km is None or not line:
            return None, []
        total += km
        lines.append(line)
    return total, lines


def trip_track(unit, unit_name, units, texts, marks, moments, start, now, left_km, corridor, find):
    """-> {"legs": [...], "stops": [...], "km", "extra_km"}. left_km — сколько от машины до следующей точки (из расчёта строки)."""
    drivers = []      # (тягач, с, по, отрезки)
    for no, a, b in [g for g in split_legs(moments, unit_name, start, now) if g[2] > g[1]]:
        u = unit if no == unit_name else find(no)
        drivers.append((u, a, b, _raw_lines(u["unit_id"], a, b, now) if u else []))
    coords = _coords(texts, units, unit)

    segs = []
    for u, a, b, raw in drivers:
        pos = _positions(raw)
        last = (u["lat"], u["lng"]) if u and b >= now - 60 and u.get("lat") is not None else None
        segs += [(k, s, e, km, None if k == "D" else _pos_at(pos, s, e, last)) for k, s, e, km in leg_segments(raw, a, b, marks)]

    legs, extra_sum = [], 0.0
    for n_from, n_to, a, b in point_legs(marks, now, len(texts)):
        current = n_to is None
        to = n_to or n_from + 1
        km = sum(x[3] * (min(x[2], b) - max(x[1], a)) / (x[2] - x[1]) for x in segs if x[0] == "D" and x[2] > a and x[1] < b)
        path = [p[2] for u, da, db, raw in drivers if db > a and da < b for p in track(raw, max(a, da), min(b, db))]
        plan_km, plan = _plan(coords[n_from - 1:to], corridor)
        done_km = km + left_km if current and left_km is not None else None if current else km
        extra = done_km - plan_km if plan_km is not None and done_km is not None else None
        flag = extra is not None and extra >= max(DETOUR_KM, DETOUR_SHARE * plan_km)
        if flag:
            extra_sum += extra
        legs.append({"from": n_from, "to": to, "current": current, "km": round(km), "path": path, "plan": plan,
                     "plan_km": None if plan_km is None else round(plan_km), "extra": None if extra is None else round(extra),
                     "flag": flag})
    points = [(c[0], c[1]) for c in coords if c and not c[2]]
    return {"legs": legs, "stops": flag_stops(segs, points), "km": round(sum(g["km"] for g in legs)), "extra_km": round(extra_sum)}
