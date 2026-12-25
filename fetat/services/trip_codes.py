"""v3.495: архив трипов — код зоны первой загрузки (lc) и последней выгрузки (uc): «ES30», «SE25», как плашки во Флоте.
Место — по названию точки (адресная база, зоны Mapon, GPS — как во Флоте), не нашлось — где стоял трак при ✓ (fleet_hist.raw).
Пишется при «✓ Завершён»; старым трипам — дозапись через /api/fleet/hist-fill {codes: N}."""
import json
import time

from fetat.domain.points import resolve_fleet_target, target_badge_info
from fetat.domain.trip_archive import ends, far_points, place_at, trip_points
from fetat.utils.log import warn


def _units():
    from fetat.clients.mapon import fetch_units
    from fetat.config import MAPON_API_KEY
    return fetch_units(MAPON_API_KEY) or []


def _by_name(target, units):
    try:
        t = resolve_fleet_target(target, units)
        if t.get("target_is_truck") or t.get("lat") is None:
            return ""
        return target_badge_info(target, t["lat"], t["lng"], t.get("target_address"))[0] or ""
    except Exception:                  # названия нет ни в базе, ни на карте — обычное дело
        return ""


def trip_codes(row, units, hist=None, memo=None):
    """-> (lc, uc); "" — точки нет или место неизвестно. hist — документ fleet_hist (или None), memo — {название: код} на пачку."""
    memo = {} if memo is None else memo
    out = []
    for x in ends(row):
        if not x:
            out.append("")
            continue
        n, name = x[0], str(x[1]["target"]).strip()
        if name not in memo:
            memo[name] = _by_name(name, units)
        code = memo[name]
        if not code and hist:
            m = next((m for m in json.loads(hist.get("hist") or "{}").get("marks") or [] if m.get("n") == n), None)
            at = place_at(json.loads(hist.get("raw") or "[]"), m["ts"] / 1000) if m else None
            code = (target_badge_info(name, at[0], at[1])[0] or "") if at else ""
        out.append(code)
    return tuple(out)


def _place(units, memo):
    """place(название) для far_points: координаты точки, как во Флоте; точка-машина и неизвестное место — None."""
    def place(name):
        if name not in memo:
            try:
                t = resolve_fleet_target(name, units)
                memo[name] = None if t.get("target_is_truck") or t.get("lat") is None else (t["lat"], t["lng"])
            except Exception:          # названия нет ни в базе, ни на карте — обычное дело
                memo[name] = None
        return memo[name]
    return place


def trip_far(rec, hist, units, memo=None):
    """Точки архивного трипа, где не было его тягача (far_points). rec — запись fleet_done, hist — документ fleet_hist."""
    return far_points(json.loads(rec.get("row") or "{}"), json.loads(rec.get("hist_marks") or "[]"),
                      json.loads(hist.get("hist") or "{}").get("marks"), json.loads(hist.get("raw") or "[]"),
                      _place(units, {} if memo is None else memo))


def fill_far(limit, save=False, budget=25.0):
    """Пометка «цепочка неполная» старым трипам с хронологией. save=False — только показать. -> {ok, left, found: [[id, машина, точки]]}."""
    from fetat.store.fleet_store import FLEET_DONE, FLEET_HIST
    t0, memo, units = time.time(), {}, _units()
    todo = [r for r in FLEET_DONE.all() if r.get("hist_state") == "ok" and "hist_far" not in r]
    res = {"ok": 0, "left": len(todo), "found": []}
    for r in todo[:limit]:
        if time.time() - t0 > budget:
            break
        rid = str(r["id"])
        try:
            far = trip_far(r, FLEET_HIST.get(rid) or {}, units, memo)
            if save:
                FLEET_DONE.update(rid, {"hist_far": json.dumps(far)})
            if far:
                names = dict((n, p["target"]) for n, p in trip_points(json.loads(r.get("row") or "{}")))
                res["found"].append([rid, json.loads(r["row"]).get("unit"), [[n, km, names.get(n), memo.get(str(names.get(n)).strip())] for n, km in far]])
            res["ok"] += 1
            res["left"] -= 1
        except Exception as e:
            warn("trip-far", e)
    return res


def save_codes(rid, row):
    """Коды только что завершённого трипа (точки уже в кеше расчёта строки). Ошибка завершению не мешает."""
    from fetat.store.fleet_store import FLEET_DONE
    try:
        lc, uc = trip_codes(row, _units())
        FLEET_DONE.update(rid, {"lc": lc, "uc": uc})
    except Exception as e:
        warn("trip-codes", e)


def fill_codes(limit, budget=20.0):
    """Дозаписать коды трипам, у которых их ещё нет. -> {ok, empty, left}."""
    from fetat.store.fleet_store import FLEET_DONE, FLEET_HIST
    t0, memo, units = time.time(), {}, _units()
    todo = [r for r in FLEET_DONE.all() if "lc" not in r]
    res = {"ok": 0, "empty": 0, "left": len(todo)}
    for r in todo[:limit]:
        if time.time() - t0 > budget:
            break
        rid = str(r["id"])
        try:
            lc, uc = trip_codes(json.loads(r.get("row") or "{}"), units, FLEET_HIST.get(rid) if r.get("hist_state") == "ok" else None, memo)
            FLEET_DONE.update(rid, {"lc": lc, "uc": uc})
            res["ok" if lc and uc else "empty"] += 1
            res["left"] -= 1
        except Exception as e:
            warn("trip-codes", e)
    return res
