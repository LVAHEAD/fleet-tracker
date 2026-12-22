"""История трипа: отрезки Mapon route/list → раскладка по дням (domain/trip_history).
Живой трип — /api/trip-history (⏱); v3.493 — хронология завершённых трипов: дозапись в архив (fleet_hist).

Mapon хранит отрезки ~31 сутки, поэтому хронологию пишем сами. Очередь — завершённые за 31 сутки без hist_state; заполняет
/api/warm (страницы зовут раз в ~4 мин) понемногу, спустя DELAY после завершения: Mapon отдаёт отрезок, только когда он кончился.
Ошибка Mapon — трип остаётся в очереди."""
import json
import threading
import time

from fetat.clients.mapon import _route_list
from fetat.domain.trip_history import KEEP_SEC, build, compact, done_window, split_legs
from fetat.utils.log import warn

_TRIP_HIST = {}   # (unit_id, начало, конец) → (когда взяли, отрезки route/list); v3.486


def _trip_hist_raw(unit_id, frm, till, now):
    """Отрезки route/list за [frm, till] кусками по 7 суток, кеш 10 мин (открытый конец «сейчас» — один ключ)."""
    frm = max(frm, now - KEEP_SEC)
    key = (unit_id, int(frm // 600), 0 if till >= now else int(till // 60))
    hit = _TRIP_HIST.get(key)
    if hit and now - hit[0] < 600:
        return hit[1]
    raw, a = [], frm
    while a < till:
        c = min(till, a + 7 * 86400)
        raw += _route_list(unit_id, a, c, polyline=False)
        a = c
    if len(_TRIP_HIST) > 200:
        _TRIP_HIST.clear()
    _TRIP_HIST[key] = (now, raw)
    return raw


def trip_history(unit, unit_name, marks, moments, start, end, now, find):
    """-> (раскладка build, участки [{unit, from, to, raw}]). find(номер) → машина Mapon или None."""
    legs = [g for g in split_legs(moments, unit_name, start, end) if g[2] > g[1]]
    parts = []
    for i, (no, a, till) in enumerate(legs):
        u = unit if no == unit_name else find(no)
        # запас 12 ч до участка: стоянка тягача перед встречей началась раньше
        raw = _trip_hist_raw(u["unit_id"], a - (12 * 3600 if len(legs) > 1 else 3600), till, now) if u else []
        parts.append({"unit": (u and (u.get("number") or u.get("label"))) or no, "from": a, "to": till, "raw": raw})
    if len(legs) == 1 and legs[0][0] == unit_name:
        return build(parts[0]["raw"], start, end, marks), parts
    return build(None, start, end, marks, legs=parts), parts


# ---------- v3.493: архив ----------
DELAY = 6 * 3600          # после завершения ждём: последний отрезок (до 4:30 езды) должен закончиться
SCAN_TTL = 3 * 3600       # очередь перечитываем из Firestore не чаще
EMPTY_TRIES = 3           # Mapon ответил, но отрезков нет — столько попыток, потом «нет данных»
_queue = {"at": 0.0, "ids": []}
_lock = threading.Lock()


def _find_by_name():
    from fetat.clients.mapon import fetch_units
    from fetat.config import MAPON_API_KEY
    from fetat.services.fleet_calc import _find_unit
    units = fetch_units(MAPON_API_KEY)
    if not units:
        raise RuntimeError("Mapon не отдал список машин")
    return lambda q: _find_unit(units, q)[0]


def fill_one(rid, find, now):
    """Хронология одного завершённого трипа. -> "ok" | "none" | "skip" (вернули во Флот / уже записана); ошибка Mapon — исключение."""
    from fetat.store.fleet_store import FLEET_DONE, FLEET_HIST
    rec = FLEET_DONE.get(rid)
    if not rec or rec.get("hist_state"):
        return "skip"

    def none(note):
        FLEET_DONE.update(rid, {"hist_state": "none", "hist_note": note, "hist_at": int(now * 1000)})
        return "none"
    row, meta = json.loads(rec.get("row") or "{}"), json.loads(rec.get("meta") or "{}")
    completed = int(rec.get("completed_at") or 0) / 1000
    created = int(rec.get("created_at") or meta.get("created_at") or 0) / 1000
    w = done_window(row, created, completed, now, json.loads(rec.get("hist_marks") or "[]"))
    if not w:
        return none("нет времени ✓ или трип старше 31 суток")
    unit = find(row.get("unit"))
    if not unit and not w["moments"]:
        return none("машины нет в Mapon")
    out, parts = trip_history(unit, row.get("unit"), w["marks"], w["moments"], w["start"], w["end"], now, find)
    if not any(g["raw"] for g in parts):
        n = int(rec.get("hist_tries") or 0) + 1
        if n >= EMPTY_TRIES:
            return none("Mapon не отдал отрезков")
        FLEET_DONE.update(rid, {"hist_tries": n})
        raise RuntimeError("Mapon не отдал отрезков")
    out["flags"] = w["flags"]
    FLEET_HIST.put(rid, {"unit": str(row.get("unit") or ""), "v": 1, "at": int(now * 1000), "completed_at": int(completed * 1000),
                         "hist": json.dumps(out, ensure_ascii=False),
                         "raw": json.dumps([{"unit": g["unit"], "segs": compact(g["raw"], g["from"], g["to"])} for g in parts], ensure_ascii=False)})
    try:
        FLEET_DONE.update(rid, {"hist_state": "ok", "hist_at": int(now * 1000), "hist_flags": ",".join(w["flags"]),
                                "hist_from": out["from"], "hist_to": out["to"], "hist_tot": json.dumps(out["tot"])})
    except Exception:
        FLEET_HIST.remove(rid)      # трип успели вернуть во Флот — хронология не нужна
        raise
    return "ok"


def _scan(now, force=False):
    if force or now - _queue["at"] > SCAN_TTL:
        from fetat.store.fleet_store import FLEET_DONE
        lst = [r for r in FLEET_DONE.recent(int((now - KEEP_SEC) * 1000)) if not r.get("hist_state")]
        lst.sort(key=lambda r: (int(r.get("hist_tries") or 0), int(r.get("completed_at") or 0)))   # старые раньше: у них Mapon скоро всё сотрёт
        _queue.update(at=now, ids=[(str(r["id"]), int(r.get("completed_at") or 0) / 1000) for r in lst])
    return _queue["ids"]


def fill_pending(limit=3, force=False, budget=20.0):
    """Дозаписать до limit трипов из очереди (не дольше budget с). -> {ok, none, skip, err, left}."""
    res = {"ok": 0, "none": 0, "skip": 0, "err": 0, "left": 0}
    if not _lock.acquire(blocking=False):
        return dict(res, busy=True)
    try:
        now = time.time()
        ready = [x for x in _scan(now, force) if x[1] <= now - DELAY]
        find = _find_by_name() if ready else None
        for x in ready[:limit]:
            if time.time() - now > budget:
                break
            _queue["ids"].remove(x)     # ошибка — вернётся в очередь при следующем перечитывании
            try:
                res[fill_one(x[0], find, time.time())] += 1
            except Exception as e:
                res["err"] += 1
                res["last_err"] = str(e)[:200]
                warn("trip-hist", e)
        res["left"] = len(_queue["ids"])
        return res
    finally:
        _lock.release()
