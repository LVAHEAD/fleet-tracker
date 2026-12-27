"""Машины и прицепы из Mapon: список, позиции, поиск водителя, трек, Truck Info, ближайшие. v3.446: остальное — mapon_objects / _rating / _reefer / _check / _stops."""
import re
import time as _time

from flask import Blueprint, current_app, jsonify, request

from fetat.clients.mapon import (
    driver_has_data, fetch_group_unit_ids, fetch_units, get_driver_history, get_driver_rests,
    fetch_reefer_units, get_tacho, unit_stop_at, _route_list,
    ACT_DAYS, unit_moving, unit_stops,
)
from fetat.config import HEAD_TRUCK_GROUP_ID, MAPON_API_KEY
from fetat.domain.points import find_unit_exact
from fetat.domain.regions import nearest_region_code
from fetat.domain.rests_history import long_history
from fetat.domain.tacho import _team, clip_rests_by_moving, tacho_panel, WEEKLY_FULL_SEC, WEEKLY_MIN_SEC, WEEKLY_PERIOD_SEC, designate_weekly, weekly_compensation, weekly_late, weekly_status
from fetat.domain.trailers import is_trailer, truck_info
from fetat.utils.geo import haversine_km
from fetat.utils.timefmt import _hm, _lv, _utc_iso
from fetat.utils.log import warn

bp = Blueprint("mapon", __name__)


def _near_code(lat, lng):
    """Код региона рядом (до 150 км по прямой), иначе None."""
    if lat is None or lng is None:
        return None
    code, d = nearest_region_code(lat, lng)
    return code if code and d <= 150 else None


@bp.route("/api/units")
def api_units():
    """Список машин из группы HEAD TRUCK — для дропдауна на фронтенде."""
    if not MAPON_API_KEY:
        return jsonify({"error": "MAPON_API_KEY не настроен на сервере"}), 500
    try:
        all_units = fetch_units(MAPON_API_KEY)
        group_ids = fetch_group_unit_ids(MAPON_API_KEY, HEAD_TRUCK_GROUP_ID)
        # v3.38: у тягачей — где стоят / едут и курс: слой «все машины» на картах Локатора и From → To
        result = [
            {"unit_id": u["unit_id"], "number": u.get("number") or u.get("label"), "kind": "truck",
             "lat": u.get("lat"), "lng": u.get("lng"),
             "st": "driving" if (u.get("state") or {}).get("name") == "driving" else "standing",
             "dir": next((u.get(k) for k in ("direction", "course", "heading", "angle")
                          if isinstance(u.get(k), (int, float))), None),
             # v3.41: скорость, сколько в текущем состоянии (сек) и ближайший код региона — для подсказки на карте
             "spd": u.get("speed") if isinstance(u.get("speed"), (int, float)) else None,
             "dur": (u.get("state") or {}).get("duration"),
             "code": _near_code(u.get("lat"), u.get("lng"))}
            for u in all_units
            if u["unit_id"] in group_ids
        ]
        # v1.70: прицепы (type == "trailer") — после тягачей
        result.sort(key=lambda x: x["number"] or "")
        result += sorted(({"unit_id": u["unit_id"], "number": u.get("number") or u.get("label"), "kind": "trailer"}
                          for u in all_units if is_trailer(u) and u["unit_id"] not in group_ids),
                         key=lambda x: x["number"] or "")
        return jsonify({"units": result})
    except Exception as e:
        return jsonify({"error": str(e)}), 502


@bp.route("/api/positions")
def api_positions():
    """v3.299: лёгкий список позиций тягачей для живой карты Флота — номер, координаты, едет / стоит, курс.
    Без прицепов, кодов регионов, скорости и длительности; тот же кеш Mapon, что у /api/units."""
    if not MAPON_API_KEY:
        return jsonify({"error": "MAPON_API_KEY не настроен на сервере"}), 500
    try:
        all_units = fetch_units(MAPON_API_KEY)
        group_ids = fetch_group_unit_ids(MAPON_API_KEY, HEAD_TRUCK_GROUP_ID)
        result = [
            {"number": u.get("number") or u.get("label"), "kind": "truck", "lat": u.get("lat"), "lng": u.get("lng"),
             "st": "driving" if (u.get("state") or {}).get("name") == "driving" else "standing",
             "dir": next((u.get(k) for k in ("direction", "course", "heading", "angle")
                          if isinstance(u.get(k), (int, float))), None)}
            for u in all_units
            if u["unit_id"] in group_ids and u.get("lat") is not None and u.get("lng") is not None
        ]
        return jsonify({"units": result})
    except Exception as e:
        return jsonify({"error": str(e)}), 502


def _find_unit(q_raw):
    norm = lambda x: re.sub(r"[^0-9a-zа-я]", "", str(x or "").lower())
    q = norm(q_raw)
    if not q:
        return None
    units = fetch_units(MAPON_API_KEY)
    return (next((u for u in units if str(u["unit_id"]) == q), None)
            or next((u for u in units if norm(u.get("number")) == q or norm(u.get("label")) == q), None)
            or next((u for u in units if q in norm(u.get("number")) or q in norm(u.get("label"))), None))


_drv_index = {"at": 0, "rows": []}


DRV_INDEX_TTL = 600             # индекс «водитель → трак» — раз в 10 мин, тахограф каждой машины и так в кеше на 5 мин


def _driver_index():
    """Водители с картой в тахографах тягачей группы HEAD TRUCK: [{name, unit_id, number, state, driver_id}]."""
    import time
    from concurrent.futures import ThreadPoolExecutor
    if time.time() - _drv_index["at"] < DRV_INDEX_TTL and _drv_index["rows"]:
        return _drv_index["rows"]
    group_ids = fetch_group_unit_ids(MAPON_API_KEY, HEAD_TRUCK_GROUP_ID)
    units = [u for u in fetch_units(MAPON_API_KEY) if u["unit_id"] in group_ids]

    def one(u):
        try:
            tacho, _ = get_tacho(u["unit_id"])
        except Exception as e:
            warn("mapon:drv_index", e)
            return []
        return [{"name": " ".join(filter(None, [d.get("driver_name"), d.get("driver_surname")])),
                 "unit_id": u["unit_id"], "number": u.get("number") or u.get("label"),
                 "state": d.get("current_state"), "driver_id": d.get("driver_id")}
                for d in (tacho or {}).get("drivers") or [] if driver_has_data(d)]

    with ThreadPoolExecutor(max_workers=6) as ex:
        rows = [r for part in ex.map(one, units) for r in part if r["name"]]
    _drv_index.update(at=time.time(), rows=rows)
    return rows


@bp.route("/api/driver-search")
def api_driver_search():
    """Поиск водителя по имени / фамилии среди тех, у кого сейчас карта в тахографе тягача."""
    if not MAPON_API_KEY:
        return jsonify({"error": "MAPON_API_KEY не настроен"}), 500
    norm = lambda x: re.sub(r"[^0-9a-zа-яёāčēģīķļņšūž]", "", str(x or "").lower())
    q = norm(request.args.get("q"))
    if len(q) < 2:
        return jsonify({"drivers": []})
    try:
        rows = _driver_index()
    except Exception as e:
        return jsonify({"error": f"Mapon: {e}"}), 502
    hit = [r for r in rows if q in norm(r["name"])][:15]
    return jsonify({"drivers": [{"name": r["name"], "unit_id": r["unit_id"], "number": r["number"],
                                 "state": r["state"]} for r in hit]})


def _unit_st(u):
    """v3.328: едет / стоит (как в /api/positions) — для значка найденного трака."""
    return "driving" if (u.get("state") or {}).get("name") == "driving" else "standing"


def _unit_dir(u):
    return next((u.get(k) for k in ("direction", "course", "heading", "angle") if isinstance(u.get(k), (int, float))), None)


def _track_ts(v, default):
    """Время из параметра: ts, «ГГГГ-ММ-ДД», «ГГГГ-ММ-ДД ЧЧ:ММ» или ISO с Z — всё в UTC."""
    from datetime import datetime, timezone
    v = (v or "").strip()
    if not v:
        return default
    try:
        return float(v)
    except ValueError:
        pass
    for f in ("%Y-%m-%dT%H:%M:%SZ", "%Y-%m-%dT%H:%M", "%Y-%m-%d %H:%M", "%Y-%m-%d"):
        try:
            return datetime.strptime(v, f).replace(tzinfo=timezone.utc).timestamp()
        except ValueError:
            continue
    raise ValueError(f"не понял время «{v}»")


@bp.route("/api/unit-track")
def api_unit_track():
    """Трек трака из Mapon route/list: ?unit=номер&from=ГГГГ-ММ-ДД[ ЧЧ:ММ]&to=…[&format=csv] (время UTC, до 31 суток; по умолчанию последние 2 суток)."""
    import csv
    import io
    from fetat.utils.geo import _decode_polyline
    if not MAPON_API_KEY:
        return jsonify({"error": "MAPON_API_KEY не настроен"}), 500
    try:
        till = _track_ts(request.args.get("to"), _time.time())
        frm = _track_ts(request.args.get("from"), till - 2 * 86400)
    except ValueError as e:
        return jsonify({"error": str(e)}), 400
    if till <= frm:
        return jsonify({"error": "интервал пустой"}), 400
    if till - frm > 31 * 86400:
        return jsonify({"error": "не больше 31 суток"}), 400
    try:
        unit = _find_unit(request.args.get("unit"))
    except Exception as e:
        return jsonify({"error": f"Mapon: {e}"}), 502
    if not unit:
        return jsonify({"error": "трак не найден"}), 404
    raw, a = [], frm
    try:
        while a < till:                       # Mapon — кусками по 7 суток
            b = min(till, a + 7 * 86400)
            raw += _route_list(unit["unit_id"], a, b)
            a = b
    except Exception as e:
        return jsonify({"error": f"Mapon route/list: {e}"}), 502
    segs, seen = [], set()
    for r in raw:
        st, en = r.get("start") or {}, r.get("end") or {}
        key = (r.get("type"), st.get("time"))
        if key in seen:                       # куски на границе недель не дублируем
            continue
        seen.add(key)
        pts = []
        pl = r.get("polyline")
        if isinstance(pl, str) and pl:
            try:
                pts = [[float(x), float(y)] for x, y in _decode_polyline(pl)]
            except Exception as _e:
                warn("mapon:track", _e)
        segs.append({"type": r.get("type"), "start": st.get("time"), "end": en.get("time"),
                     "start_lat": st.get("lat"), "start_lng": st.get("lng"), "start_address": st.get("address"),
                     "end_lat": en.get("lat"), "end_lng": en.get("lng"), "end_address": en.get("address"),
                     "distance_km": round(float(r.get("distance") or 0) / 1000, 1), "points": pts})
    segs.sort(key=lambda x: x["start"] or "")
    if request.args.get("format") == "csv":
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow(["seg", "type", "start", "end", "km", "lat", "lng", "address"])
        for i, g in enumerate(segs):
            if g["points"]:
                for lat, lng in g["points"]:
                    w.writerow([i, g["type"], g["start"], g["end"], g["distance_km"], lat, lng, ""])
            else:
                w.writerow([i, g["type"], g["start"], g["end"], g["distance_km"], g["start_lat"], g["start_lng"], g["start_address"] or ""])
        return current_app.response_class(buf.getvalue(), mimetype="text/csv; charset=utf-8")
    return jsonify({"unit": unit.get("number") or unit.get("label"), "unit_id": unit["unit_id"],
                    "from": _utc_iso(frm), "till": _utc_iso(till), "segments": segs})


@bp.route("/api/trip-history", methods=["POST"])
def api_trip_history():
    """v3.486: ⏱ «История трипа» — факт по дням с начала трипа. Тело: {unit, marks: [{n, at: «дд/мм ЧЧ:ММ»}]} (время ✓ по Берлину),
    swaps — перецепы [{n, from, to, at, msrc, auto, swap_at}] (v3.492): история за грузом, участки по тягачам.
    Отрезки Mapon route/list (до 31 суток, кусками по 7) — кеш 10 мин на машину и начало трипа."""
    if not MAPON_API_KEY:
        return jsonify({"error": "MAPON_API_KEY не настроен"}), 500
    from fetat.domain.trip_history import leg_marks, parse_marks, swap_moments
    from fetat.services.trip_hist import trip_history
    b = request.get_json(silent=True) or {}
    now = _time.time()
    marks = parse_marks(b.get("marks"), now)   # [{n, at: «дд/мм ЧЧ:ММ»}] → [{n, ts}]
    moments = swap_moments(b.get("swaps"), now)
    marks = leg_marks(marks, moments)
    start = min((m["ts"] for m in marks), default=0)   # начало трипа — первая пройденная точка
    if not start or start >= now:
        return jsonify({"error": "точек ещё не пройдено"}), 400
    start = max(start, now - 31 * 86400 + 600)
    try:
        unit = _find_unit(b.get("unit"))
    except Exception as e:
        return jsonify({"error": f"Mapon: {e}"}), 502
    if not unit:
        return jsonify({"error": "трак не найден"}), 404
    try:
        out, _parts = trip_history(unit, b.get("unit"), marks, moments, start, now, now, _find_unit)
    except Exception as e:
        return jsonify({"error": f"Mapon route/list: {e}"}), 502
    out["unit"] = unit.get("number") or unit.get("label")
    return jsonify(out)


@bp.route("/api/trip-track", methods=["POST"])
def api_trip_track():
    """Пройденный путь живого трипа для карты Флота. Тело: как у /api/trip-history (unit, marks, swaps) плюс
    points — тексты точек ①②…, left_km — от машины до следующей точки, corridor — выбор коридора."""
    if not MAPON_API_KEY:
        return jsonify({"error": "MAPON_API_KEY не настроен"}), 500
    from fetat.domain.trip_history import leg_marks, parse_marks, swap_moments
    from fetat.services.trip_track import trip_track
    b = request.get_json(silent=True) or {}
    now = _time.time()
    moments = swap_moments(b.get("swaps"), now)
    marks = leg_marks(parse_marks(b.get("marks"), now), moments)
    start = min((m["ts"] for m in marks), default=0)
    if not start or start >= now:
        return jsonify({"error": "точек ещё не пройдено"}), 400
    start = max(start, now - 31 * 86400 + 600)
    texts = [str(x or "")[:120] for x in (b.get("points") or [])][:12]
    try:
        left_km = float(b.get("left_km"))
    except (TypeError, ValueError):
        left_km = None
    try:
        unit = _find_unit(b.get("unit"))
        if not unit:
            return jsonify({"error": "трак не найден"}), 404
        units = fetch_units(MAPON_API_KEY)
        out = trip_track(unit, b.get("unit"), units, texts, marks, moments, start, now, left_km, b.get("corridor"), _find_unit)
    except Exception as e:
        warn("trip-track", e)
        return jsonify({"error": f"Не удалось получить путь: {e}"}), 502
    return jsonify(out)


@bp.route("/api/truck-rest-stop")
def api_truck_rest_stop():
    """v3.360: где трак стоял во время отдыха водителя (Truck Info, клик по строке отдыха): ?unit=номер&from=ts&to=ts."""
    if not MAPON_API_KEY:
        return jsonify({"error": "MAPON_API_KEY не настроен"}), 500
    try:
        frm, till = float(request.args.get("from")), float(request.args.get("to"))
    except (TypeError, ValueError):
        return jsonify({"error": "нет интервала"}), 400
    if till <= frm:
        return jsonify({"error": "интервал пустой"}), 400
    try:
        unit = _find_unit(request.args.get("unit"))
    except Exception as e:
        return jsonify({"error": f"Mapon: {e}"}), 502
    if not unit:
        return jsonify({"error": "трак не найден"}), 404
    st, err = unit_stop_at(unit["unit_id"], frm, till)
    if not st:
        return jsonify({"error": err}), 404
    return jsonify({"lat": st["lat"], "lng": st["lng"], "address": st.get("address") or "",
                    "from": _lv(st["start"]), "to": "сейчас" if st["now"] else _lv(st["end"]),
                    "hours": _hm(st["end"] - st["start"])})


BASE_IDLE_SEC = 66 * 3600      # v3.392: отдых от 66 ч на Базе — простой, каденцию недельного не начинает (Nizomov, 11.11)
BASE_IDLE_KM = 15.0      # район Базы: Румбула (11 км) тоже считается
_base_idle_cache = {}


def _base_idle(uid, rest, dbg=None):
    """Отдых от 66 ч, где трак всё время был в районе Базы (до 15 км от Baza Parking из «Адресов» или от запасной точки Базы;
    OM-8211 01–08.11 стоял и на Базе, и в Румбуле, 11 км). Две пробы Mapon по 3 ч: начало и середина отдыха — обе в районе Базы (конец не смотрим: OM-8211 08.11 до конца отдыха успел съездить в Эстонию с другим водителем).
    Нет данных — не простой. dbg — список для разбора: что вернул Mapon и сколько км до Базы."""
    if rest["end"] - rest["start"] < BASE_IDLE_SEC:
        return False
    key = (uid, int(rest["start"]), int(rest["end"]))
    if key in _base_idle_cache:
        if dbg is not None:
            dbg.extend(_base_idle_cache[key][1])
        return _base_idle_cache[key][0]
    from fetat.domain.addresses import BASE_FALLBACK, base_point
    infos = []
    blat, blng, _n = base_point()
    mid = (rest["start"] + rest["end"]) / 2
    H3 = 3 * 3600
    res = True
    for a, b in ((rest["start"], rest["start"] + H3), (mid - H3 / 2, mid + H3 / 2)):
        st, err = unit_stop_at(uid, a, b)
        info = {"from": int(a), "to": int(b), "err": err}
        if not st:
            if dbg is not None:
                dbg.extend(infos + [info])
            return False                  # не кешируем: Mapon мог не ответить
        km = min(haversine_km(st["lat"], st["lng"], blat, blng),
                 haversine_km(st["lat"], st["lng"], BASE_FALLBACK[0], BASE_FALLBACK[1]))
        ok = km <= BASE_IDLE_KM
        info.update(lat=st["lat"], lng=st["lng"], address=st.get("address") or "", km_to_base=round(km, 2), idle=ok)
        infos.append(info)
        res = res and ok
    _base_idle_cache[key] = (res, infos)
    if dbg is not None:
        dbg.extend(infos)
    return res


BASE_STAY_SEC = 45 * 3600      # v3.449: домик в Truck Info — отдых от 45 ч, где трак стоял на Базе (простой на Базе — по-прежнему от 66 ч)
_base_stay_cache = {}


def _base_stay(uid, rest):
    """v3.449: отдых от 45 ч, в одной из проб (начало / середина) трак был в районе Базы — значок «домик» в Truck Info.
    Только вид: на каденцию недельного не влияет (её решает _base_idle: от 66 ч и все пробы на Базе).
    От 66 ч берёт пробы из кеша _base_idle, 45–66 ч — свои две пробы Mapon (как в _base_idle)."""
    try:
        dur = rest["end"] - rest["start"]
        if dur < BASE_STAY_SEC:
            return False
        key = (uid, int(rest["start"]), int(rest["end"]))
        if dur >= BASE_IDLE_SEC:
            _base_idle(uid, rest)
            c = _base_idle_cache.get(key)
            return bool(c and any(i.get("idle") for i in c[1]))
        if key in _base_stay_cache:
            return _base_stay_cache[key]
        from fetat.domain.addresses import BASE_FALLBACK, base_point
        blat, blng, _n = base_point()
        mid = (rest["start"] + rest["end"]) / 2
        H3 = 3 * 3600
        res, full = False, True
        for a, b in ((rest["start"], rest["start"] + H3), (mid - H3 / 2, mid + H3 / 2)):
            st, err = unit_stop_at(uid, a, b)
            if not st:
                full = False                # Mapon не ответил — не кешируем
                continue
            km = min(haversine_km(st["lat"], st["lng"], blat, blng),
                     haversine_km(st["lat"], st["lng"], BASE_FALLBACK[0], BASE_FALLBACK[1]))
            res = res or km <= BASE_IDLE_KM
        if full:
            _base_stay_cache[key] = res
        return res
    except Exception:
        return False


@bp.route("/api/truck-info")
def api_truck_info():
    """Truck Info: данные машины из Mapon (GET, по номеру)."""
    if not MAPON_API_KEY:
        return jsonify({"error": "MAPON_API_KEY не настроен"}), 500
    try:
        unit = _find_unit(request.args.get("unit"))
    except Exception as e:
        return jsonify({"error": f"Mapon: {e}"}), 502
    if not unit:
        return jsonify({"error": "трак не найден"}), 404
    uid = unit["unit_id"]
    if is_trailer(unit):   # v3.258: у прицепа нет водителей и тахографа — страница покажет лог рефа (/api/reefer-log)
        return jsonify({"unit_id": uid, "number": unit.get("number") or unit.get("label"), "trailer": True, "drivers": [],
                        "lat": unit.get("lat"), "lng": unit.get("lng"), "st": _unit_st(unit), "dir": _unit_dir(unit)})
    try:
        days = max(1, min(int(request.args.get("days") or 3), ACT_DAYS))
    except ValueError:
        days = 3
    out = {"unit_id": uid, "number": unit.get("number") or unit.get("label"), "drivers": [], "days": days,
           "lat": unit.get("lat"), "lng": unit.get("lng"), "st": _unit_st(unit), "dir": _unit_dir(unit)}
    tacho, terr = get_tacho(uid)
    if not tacho:
        out["tacho_error"] = terr
    else:
        if not _team(tacho):                    # одиночка: отдых «без карты» не там, где трак ехал, — и в окне Тахографа
            try:
                tacho = dict(tacho, moving=unit_moving(uid))
            except Exception as _e:
                warn("truck-info:moving", _e)
        try:                                    # v3.362: панель «Tachograph» как всплывашка Флота (static/tacho-pop.js), без плана поездки
            out["panel"] = tacho_panel(tacho)
            ti = truck_info(fetch_reefer_units().get(uid))   # v3.409: блок «Грузовик» в панели Tachograph
            if ti:
                out["panel"]["truck"] = ti
        except Exception as _e:
            out["panel_error"] = str(_e)[:120]
    for d in (tacho or {}).get("drivers") or []:
        week, today = d.get("week") or {}, d.get("today") or {}
        row = {"name": " ".join(filter(None, [d.get("driver_name"), d.get("driver_surname")])) or "—",
               "state": d.get("current_state"),
               "today_left": _hm(today.get("driving_remaining")) if today.get("driving_remaining") is not None else None,
               "week_left": _hm(week.get("driving_remaining")) if week.get("driving_remaining") is not None else None,
               "ext_left": week.get("10h_driving_extensions_remaining"),
               "short_left": week.get("9h_rest_shortening_remaining"),
               "mapon_weekly": _lv(week["weekly_rest_start"]) if week.get("weekly_rest_start") else None}
        did = d.get("driver_id")
        if did:
            moving = None
            if tacho and not _team(tacho):   # v3.327: одиночка — отдых «без карты» не там, где трак ехал
                try:
                    moving = unit_moving(uid)
                except Exception as _e:
                    warn("truck-info:moving", _e)
            w, werr = weekly_status(did, moving=moving)
            if w:
                hist_cur, _ = get_driver_rests(did)
                lh = long_history(did, hist_cur)          # v3.355: окно Mapon + хранилище (до 56 дн.)
                cur_starts = {x["start"] for x in w["weekly"]}
                # v3.361: отдых, начатый до начала данных (идёт с края окна), берём, если виден уже от 45 ч (edge — начало раньше)
                older = [{"start": r["start"], "end": r["end"], "full": r["end"] - r["start"] >= WEEKLY_FULL_SEC,
                          "src": r["src"], "clipped": False, "edge": r["start"] <= lh["from"] + 60}
                         for r in lh["rests"]
                         if r["end"] - r["start"] >= WEEKLY_MIN_SEC
                         and (r["start"] > lh["from"] + 60 or r["end"] - r["start"] >= WEEKLY_FULL_SEC)
                         and r["start"] <= lh["window_from"] + 60 and r["start"] not in cur_starts]
                wsrc = older + list(w["weekly"])
                row["weekly"] = [{"from": _lv(x["start"]), "to": _lv(x["end"]), "hours": _hm(x["end"] - x["start"]),
                                  "full": x["full"], "nocard": any(s in ("can", "unkn") for s in x["src"]),
                                  "clipped": x.get("clipped", False), "ts": x["start"], "te": x["end"], "edge": bool(x.get("edge"))}
                                 for x in wsrc]
                row["ongoing"] = w.get("ongoing")
                row["resting"] = _hm(w.get("resting_sec")) if w.get("resting_sec") else None
                if w.get("can_go"):
                    row["can_go"] = _lv(w["can_go"])
                if w.get("deadline"):
                    import time
                    row["deadline"] = _lv(w["deadline"])
                    row["deadline_in"] = _hm(w["deadline"] - time.time())
                    row["need"] = "45 ч" if w["need_sec"] >= WEEKLY_FULL_SEC else "24 ч (можно сокращённый)"
                row["weekly_error"] = w.get("error")
                hist = lh
                if moving:   # v3.404: отдых «без карты» не там, где трак ехал, — и в компенсации / цепочке недельных (OI-4307: 32:50 «без карты» гасили долг 19 ч)
                    hist = dict(lh, rests=clip_rests_by_moving(lh["rests"], moving))
                row["comp_days"] = max(1, int((_time.time() - lh["from"]) // 86400))
                row["comp"] = [{"from": _lv(c["start"]), "to": _lv(c["end"]), "hours": _hm(c["hours"]),
                                "deficit": _hm(c["deficit"]),      # v3.301: ЧЧ:ММ (раньше — целые часы вверх)
                                "left": _hm(c["left"]) if c["left"] >= 60 else None,
                                "deadline": _lv(c["deadline"]), "status": c["status"],
                                "until21": _lv(c["end"] + 21 * 86400).split(" ")[0],
                                "done_at": _lv(c["done_at"]).split(" ")[0] if c.get("done_at") else None,
                                "ts": c["start"], "te": c["end"], "dts": c.get("done_start"), "dte": c.get("done_at")}      # v3.357: «до» = конец отдыха + 21 день
                               for c in weekly_compensation(hist)]
                # правило диспетчеров (только Truck Info): недельный — один в неделе, самый длинный; остальные — «большая 9-ка»
                all_rests = (hist or {}).get("rests") or []
                idle_dbg = []
                idle = [r for r in all_rests if _base_idle(uid, r, idle_dbg)]      # v3.392: простой на Базе — вне цепочки недельных
                row["idle_dbg"] = idle_dbg
                desig = designate_weekly(all_rests, (hist or {}).get("from") or 0, idle)
                for x, src in zip(row["weekly"], wsrc):   # недельный — если лежит внутри выбранного (допуск 1 мин)
                    x["daily"] = not any(d["start"] - 60 <= src["start"] and src["end"] <= d["end"] + 60 for d in desig)
                    x["base_idle"] = any(abs(r["start"] - src["start"]) <= 60 and abs(r["end"] - src["end"]) <= 60 for r in idle)
                    x["base_stay"] = _base_stay(uid, src)      # v3.449: только вид — домик в строке, если в отдыхе трак стоял на Базе
                    if x["base_idle"]:
                        x["daily"] = False
                late = weekly_late(desig)
                for x, src in zip(row["weekly"], wsrc):   # v3.383: недельный начался позже 6 суток от прошлого — «поздно на Х ч»
                    for d, lt in zip(desig, late):
                        if lt and d["start"] - 60 <= src["start"] and src["end"] <= d["end"] + 60:
                            x["late"] = _hm(lt)
                if not desig and idle and not w.get("ongoing"):
                    # v3.399: выехали с Базы после простоя, недельного после него ещё нет — срок 6 суток от конца простоя (как у Мапон)
                    import time
                    dl = max(r["end"] for r in idle) + WEEKLY_PERIOD_SEC
                    row["deadline"], row["deadline_in"] = _lv(dl), _hm(dl - time.time())
                    row["need"] = "24 ч (можно сокращённый)"
                if desig and not w.get("ongoing"):
                    import time
                    last = desig[-1]
                    red = last["end"] - last["start"] < WEEKLY_FULL_SEC
                    dl = last["end"] + WEEKLY_PERIOD_SEC
                    row["deadline"], row["deadline_in"] = _lv(dl), _hm(dl - time.time())
                    row["need"] = "45 ч" if red else "24 ч (можно сокращённый)"
                    # «или-или» (23.11): последний недельный сокращённый и окно 6 суток от прошлого недельного ещё открыто —
                    # успеют встать ещё на 24ку до конца окна, тогда последний станет «9кой»; не успеют — он остаётся недельным
                    # v3.401: единственный недельный после простоя на Базе — «прошлый недельный» это конец простоя (OI-1779: 24H 25.11 после простоя до 23.11)
                    prev_end = desig[-2]["end"] if len(desig) >= 2 else (max(r["end"] for r in idle) if idle else None)
                    if red and prev_end is not None:
                        wend = prev_end + WEEKLY_PERIOD_SEC
                        if wend > time.time():
                            row["alt"] = {"until": _lv(wend), "until_in": _hm(wend - time.time()),
                                          "from": _lv(last["start"]), "to": _lv(last["end"])}
                row["cards"] = [{"at": _lv(c["ts"]), "what": "вставил" if c["what"] == "CARD_INSERTED" else "вынул"}
                                for c in (hist or {}).get("cards", [])][-6:]
            else:
                row["weekly_error"] = werr
            hist, herr = get_driver_history(did, days)
            if hist:
                row["history"] = [{"from": _lv(g["start"]), "to": _lv(g["end"]), "status": g["status"],
                                   "hours": _hm(g["end"] - g["start"]), "src": g["src"]} for g in hist["acts"]]
                row["history_cards"] = [{"at": _lv(c["ts"]), "what": c["what"]} for c in hist["cards"]]
            else:
                row["history_error"] = herr
        out["drivers"].append(row)
    try:
        out["stops"] = [{"from": _lv(x["start"]), "to": "сейчас" if x["now"] else _lv(x["end"]),
                         "hours": _hm(x["end"] - x["start"]), "address": x["address"]}
                        for x in unit_stops(uid)][-8:]
    except Exception as e:
        out["stops_error"] = str(e)
    return jsonify(out)


@bp.route("/api/nearest-units")
def api_nearest_units():
    """v1.72: ближайшие к машине прицепы (kind=trailer) или тягачи (kind=truck) — для окна сцепки.
    /api/nearest-units?unit=OI-4310&kind=trailer -> {"items": [{"number", "km", "state"}...]} (до 3 шт.)"""
    if not MAPON_API_KEY:
        return jsonify({"error": "MAPON_API_KEY не настроен"}), 500
    try:
        units = fetch_units(MAPON_API_KEY)
        truck_ids = fetch_group_unit_ids(MAPON_API_KEY, HEAD_TRUCK_GROUP_ID)
    except Exception as e:
        return jsonify({"error": f"Mapon: {e}"}), 502
    me = find_unit_exact(units, request.args.get("unit"))
    if not me or me.get("lat") is None:
        return jsonify({"items": []})
    want_trailer = request.args.get("kind") != "truck"
    items = []
    for o in units:
        if o is me or o.get("lat") is None or o.get("lng") is None:
            continue
        if want_trailer and not is_trailer(o):
            continue
        if not want_trailer and o.get("unit_id") not in truck_ids:
            continue
        items.append({"number": o.get("number") or o.get("label"),
                      "km": round(haversine_km(me["lat"], me["lng"], o["lat"], o["lng"]), 3),
                      "state": (o.get("state") or {}).get("name")})
    items.sort(key=lambda x: x["km"])
    return jsonify({"items": items[:3]})


# v3.446: маршруты по темам — в соседних модулях (тот же bp, имена эндпоинтов прежние «mapon.*»)
from fetat.api import mapon_check, mapon_objects, mapon_rating, mapon_reefer, mapon_stops  # noqa: E402,F401
