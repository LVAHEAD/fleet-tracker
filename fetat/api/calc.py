"""Расчёты: строка Флота (/api/calc) и From → To (/api/route). Логика — fetat/services/."""

import json
import threading
import time
from concurrent.futures import ThreadPoolExecutor

from flask import Blueprint, jsonify, request

from fetat.api.meta import current_user_email
from fetat.clients.google_routes import set_route_ctx
from fetat.domain.tacho import calc_plan
from fetat.services import last_calc
from fetat.services.corridors import corridor_options
from fetat.services.fleet_calc import calc_row
from fetat.services.route_calc import from_crew, route_calc, unit_seed
from fetat.services.trip_gap import trip_gap, trip_gap_line
from fetat.utils import busy, timing
from fetat.utils.log import warn

bp = Blueprint("calc", __name__)

# Кеш готового расчёта строки: Флот общий, автообновление идёт из каждой открытой вкладки.
# Автопроход (why=auto) берёт свежий результат того же запроса, если он моложе CALC_RESULT_TTL;
# правка и ручной ↻ всегда считают заново и кладут результат в кеш.
CALC_RESULT_TTL = 180
# v3.443: открытие страницы (why=open) тоже берёт готовый расчёт, если он моложе CALC_OPEN_TTL: Флот открыт у нескольких
# диспетчеров, и каждый заход раньше пересчитывал все строки заново. Правка и ручной ↻ по-прежнему считают всегда.
CALC_OPEN_TTL = 90
_calc_cache = {}
_calc_cache_lock = threading.Lock()


def _calc_key(payload):
    p = {k: v for k, v in payload.items() if k != "why"}
    return json.dumps(p, sort_keys=True, ensure_ascii=False, default=str)


def _calc_cached(key, now, ttl=CALC_RESULT_TTL):
    with _calc_cache_lock:
        hit = _calc_cache.get(key)
    if hit and now - hit[0] < ttl:
        return hit[1]
    return None


def _calc_store(key, body, now):
    with _calc_cache_lock:
        for k in [k for k, v in _calc_cache.items() if now - v[0] >= CALC_RESULT_TTL]:
            del _calc_cache[k]
        _calc_cache[key] = (now, body)


def _calc_one(payload, user):
    """Расчёт одной строки с кешем автопрохода -> (ответ, код). Общий для /api/calc и /api/calc-batch."""
    why = payload.get("why") or "edit"
    key, now = _calc_key(payload), time.time()
    if why in ("auto", "open"):
        hit = _calc_cached(key, now, CALC_RESULT_TTL if why == "auto" else CALC_OPEN_TTL)
        if hit is not None:
            return hit, 200
    set_route_ctx(why, user, payload.get("unit"))   # v3.13: разбивка в счётчике
    with busy.active():       # фоновый прогрев Mapon ждёт, пока считаем для человека
        body, code = calc_row(payload)
    if code == 200 and isinstance(body, dict) and not body.get("error"):
        _calc_store(key, body, now)
        last_calc.remember(payload, body)
    return body, code


@bp.route("/api/calc", methods=["POST"])
def api_calc():
    """Строка Флота — fetat/services/fleet_calc.py: calc_row."""
    body, code = _calc_one(request.get_json(force=True, silent=True) or {}, current_user_email())
    return jsonify(body), code


# v3.243: пакетный расчёт — ↻, загрузка и автообновление шлют строки пачками, а не по запросу на строку
# (каждый запрос идёт через IAP). Строки пачки считаются параллельно в общем пуле: на весь сервер
# не больше CALC_POOL расчётов пачек сразу, как и раньше примерно ограничивали 16 потоков gunicorn.
CALC_BATCH_MAX = 12
CALC_POOL = 12
_calc_pool = ThreadPoolExecutor(max_workers=CALC_POOL, thread_name_prefix="calcb")


@bp.route("/api/calc-batch", methods=["POST"])
def api_calc_batch():
    """body: {"items": [payload строки как у /api/calc, ...]} (1–CALC_BATCH_MAX) -> {"results": [ответ строки, ...]}
    в том же порядке. Ошибка строки — {"error": ...} на её месте, остальные строки не страдают."""
    items = (request.get_json(force=True, silent=True) or {}).get("items")
    if not isinstance(items, list) or not 1 <= len(items) <= CALC_BATCH_MAX:
        return jsonify({"error": f"Нужен список items (1–{CALC_BATCH_MAX} строк)"}), 400
    user = current_user_email()
    if request.args.get("profile") == "1":
        return _profile_batch(items, user)
    t0 = time.perf_counter()
    stats = []   # v3.439: по строке — (ожидание в пуле, время строки, замер по сервисам)

    def one(p):
        t1 = time.perf_counter()
        timing.start()
        try:
            if not isinstance(p, dict):
                return {"error": "Плохие данные строки"}
            try:
                return _calc_one(p, user)[0]
            except Exception as e:
                warn("calc-batch", e)
                return {"error": "Ошибка расчёта"}
        finally:
            stats.append((t1 - t0, time.perf_counter() - t1, timing.stop()))

    resp = jsonify({"results": list(_calc_pool.map(one, items))})
    resp.headers["Server-Timing"] = _server_timing(stats, time.perf_counter() - t0)
    return resp


def _profile_batch(items, user):
    """v3.440: ?profile=1 (только админы) — пачка в одном потоке под cProfile, без кеша результата;
    ответ — время по строкам и топ функций по собственному (tottime) и полному (cumtime) времени. Расчёт тот же."""
    import cProfile
    import os
    import io
    import pstats

    from fetat.config import FLEET_ADMINS
    from fetat.utils.text import canon_email

    if not user or canon_email(user) not in FLEET_ADMINS:
        return jsonify({"error": "только для админов"}), 403
    prof, rows = cProfile.Profile(), []
    for p in items:
        if not isinstance(p, dict):
            continue
        timing.start()
        t = time.perf_counter()
        prof.enable()
        try:
            calc_row(dict(p))
        except Exception as e:
            warn("calc-profile", e)
        finally:
            prof.disable()
        rows.append({"unit": p.get("unit"), "ms": round((time.perf_counter() - t) * 1000),
                     "net": {k: [n, round(s * 1000)] for k, (n, s) in timing.stop().items()}})
    out = {"rows": rows}
    for key in ("tottime", "cumulative"):
        buf = io.StringIO()
        pstats.Stats(prof, stream=buf).sort_stats(key).print_stats(30)
        out[key] = [ln.replace(os.getcwd() + "/", "") for ln in buf.getvalue().split("\n")[6:40]]
    return jsonify(out)


def _server_timing(stats, total):
    """v3.439: Server-Timing для calc-batch: total — весь запрос; row — самая долгая строка; wait — самое долгое
    ожидание свободного потока; mapon / routes / firestore / http — сумма по строкам (строки идут параллельно)."""
    ms = lambda s: round(s * 1000)
    parts = [f'total;dur={ms(total)};desc="{len(stats)} rows"']
    if stats:
        parts.append(f"row;dur={ms(max(s[1] for s in stats))}")
        parts.append(f"wait;dur={ms(max(s[0] for s in stats))}")
        fresh = sum(1 for s in stats if s[2])
        parts.append(f'net;dur=0;desc="{fresh} of {len(stats)} rows called APIs"')
        agg = {}
        for _w, _d, acc in stats:
            for k, (n, sec) in acc.items():
                a = agg.setdefault(k, [0, 0.0])
                a[0] += n
                a[1] += sec
        for k, (n, sec) in sorted(agg.items()):
            parts.append(f'{k};dur={ms(sec)};desc="{n} calls"')
    return ", ".join(parts)


@bp.route("/api/route", methods=["POST"])
def api_route():
    """From → To — fetat/services/route_calc.py: route_calc."""
    set_route_ctx("route", current_user_email())
    body, code = route_calc(request.get_json(force=True, silent=True) or {})
    return jsonify(body), code


@bp.route("/api/trip-gap", methods=["POST"])
def api_trip_gap():
    """v3.277: км по дороге между трипами одной машины (карточка «трипов во Флоте») — fetat/services/trip_gap.py.
    body: {"from": текст последней точки трипа 1, "to": текст ① трипа 2}."""
    p = request.get_json(force=True, silent=True) or {}
    set_route_ctx("tripgap", current_user_email())
    # v3.305: "line": true — ещё координаты концов и линия плеча (карта Флота, машина в 2 трипах)
    body, code = (trip_gap_line if p.get("line") else trip_gap)(p.get("from"), p.get("to"))
    return jsonify(body), code


@bp.route("/api/unit-seed", methods=["POST"])
def api_unit_seed():
    """v3.114: ⏱ калькулятор — данные машины из From без маршрута (fetat/services/route_calc.py: unit_seed).
    body: {"from": "NU-8704", "from_crew": "solo" | "team" (из строки Флота, необязательно), "from_crew_seen": сек}. Google не нужен."""
    payload = request.get_json(force=True, silent=True) or {}
    body, code = unit_seed(payload.get("from"), *from_crew(payload))
    return jsonify(body), code


@bp.route("/api/eta-plan", methods=["POST"])
def api_eta_plan():
    """v3.39: ⏱ калькулятор — расклад рейса тем же движком, что Флот (domain/tacho: calc_plan). Google не нужен."""
    try:
        return jsonify(calc_plan(request.get_json(force=True, silent=True) or {}))
    except (TypeError, ValueError) as e:
        return jsonify({"error": f"плохие данные: {e}"}), 400


@bp.route("/api/corridors", methods=["POST"])
def api_corridors():
    """v3.32: меню выбора коридора ИТ ↔ Бенелюкс — км через каждый коридор. body: {"leg": [lat1, lng1, lat2, lng2],
    "countries": [a, b] (From → To; без них — страны по кодам регионов, как во Флоте)}."""
    payload = request.get_json(force=True, silent=True) or {}
    try:
        lat1, lng1, lat2, lng2 = (float(x) for x in payload.get("leg") or [])
    except (TypeError, ValueError):
        return jsonify({"error": "Нужен отрезок: leg = [lat1, lng1, lat2, lng2]"}), 400
    cc = payload.get("countries") or [None, None]
    set_route_ctx("corridor", current_user_email())
    body = corridor_options(lat1, lng1, lat2, lng2, *(cc[:2] if len(cc) >= 2 and all(cc[:2]) else (None, None)))
    return jsonify(body), (400 if "error" in body else 200)
