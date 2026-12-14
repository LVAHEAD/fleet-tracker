"""v3.446: вынесено из mapon.py — лог рефа прицепа и служебная проба методов reefer."""
import re

from flask import jsonify, request

from fetat.clients.mapon import (
    fetch_reefer_units, fetch_units, MAPON_BASE, mapon_get,
)
from fetat.config import MAPON_API_KEY
from fetat.domain.trailers import reefer_log, reefer_log_events, reefer_summary
from fetat.api.mapon import bp, _find_unit


# v3.258: лог рефа прицепа — включения за N суток (Mapon reefer/historic_period; нужны права ключа на reefer/*)
REEFER_LOG_TTL = 300
_reefer_log_cache = {}


def _iso_z(ts):
    from datetime import datetime, timezone
    return datetime.fromtimestamp(ts, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _with_now(out, uid):
    """Текущее состояние рефа (режим, уставка, возврат) — мимо кеша лога; не получили — лог без него."""
    try:
        now = reefer_summary(fetch_reefer_units().get(uid))
    except Exception:
        now = None
    return dict(out, now=now) if now else out


@bp.route("/api/reefer-log")
def api_reefer_log():
    """/api/reefer-log?unit=<номер или id>&days=14 — интервалы работы рефа, сводка, время UTC (ISO)."""
    import time
    if not MAPON_API_KEY:
        return jsonify({"error": "MAPON_API_KEY не настроен"}), 500
    try:
        days = max(1, min(int(request.args.get("days") or 14), 30))
    except ValueError:
        days = 14
    try:
        unit = _find_unit(request.args.get("unit"))
    except Exception as e:
        return jsonify({"error": f"Mapon: {e}"}), 502
    if not unit:
        return jsonify({"error": "юнит не найден"}), 404
    uid = unit["unit_id"]
    key = (uid, days)
    hit = _reefer_log_cache.get(key)
    if hit and time.time() - hit[0] < REEFER_LOG_TTL:
        return jsonify(_with_now(hit[1], uid))
    till = int(time.time())
    frm = till - days * 86400
    try:
        d = mapon_get(MAPON_BASE + "reefer/historic_period.json",
                      {"key": MAPON_API_KEY, "unit_id": uid, "from": _iso_z(frm), "till": _iso_z(till)}, timeout=40)
    except Exception as e:
        return jsonify({"error": f"Mapon: {e}"}), 502
    data = d.get("data") if isinstance(d, dict) else None
    state = (data or {}).get("state") if isinstance(data, dict) else None
    out = {"unit_id": uid, "number": unit.get("number") or unit.get("label"), "days": days,
           "from": _iso_z(frm), "till": _iso_z(till)}
    if not isinstance(state, dict) or not state:
        out["no_reefer"] = True       # у юнита нет данных рефа за период
    else:
        res = reefer_log(reefer_log_events(state), frm, till)
        iso = lambda t: _iso_z(t) if t else None
        out["on"] = [{"from": _iso_z(o["from"]), "till": _iso_z(o["till"]), "min": round(o["min"], 1), "kind": o["kind"]} for o in res["on"]]
        sm = dict(res["summary"])
        sm["last_on"], sm["last_ok"] = iso(sm["last_on"]), iso(sm["last_ok"])
        sm["total_min"], sm["longest_idle_min"] = round(sm["total_min"]), round(sm["longest_idle_min"])
        out["summary"] = sm
    _reefer_log_cache[key] = (time.time(), out)
    return jsonify(_with_now(out, uid))



# v3.257: пробный запрос истории рефа прицепа — есть ли у Mapon история за N суток (не для постоянной работы)
REEFER_PROBE_METHODS = ("reefer/runmodes", "reefer/list_temperature_data", "reefer/alert_list")


@bp.route("/api/reefer-probe")
def api_reefer_probe():
    """/api/reefer-probe?unit=<номер или id>&days=14[&m=reefer/runmodes][&raw=1]: что отдают методы reefer/* Mapon за период.
    Показывает число записей, первую / последнюю запись и ключи; raw=1 — сырой ответ (до 20 КБ на метод)."""
    import json
    from datetime import datetime, timedelta, timezone
    if not MAPON_API_KEY:
        return jsonify({"error": "MAPON_API_KEY не настроен"}), 500
    norm = lambda x: re.sub(r"[^0-9a-zа-я]", "", str(x or "").lower())
    q = norm(request.args.get("unit"))
    if not q:
        return jsonify({"error": "укажите ?unit=<номер или id прицепа>"}), 400
    try:
        days = max(1, min(60, int(request.args.get("days") or 14)))
    except ValueError:
        days = 14
    try:
        units = fetch_units(MAPON_API_KEY)
    except Exception as e:
        return jsonify({"error": f"unit/list: {e}"}), 502
    unit = next((u for u in units if str(u["unit_id"]) == q), None) or next(
        (u for u in units if q in norm(u.get("number")) or q in norm(u.get("label"))), None)
    if not unit:
        return jsonify({"error": f"юнит '{request.args.get('unit')}' не найден"}), 404
    till = datetime.now(timezone.utc).replace(microsecond=0)
    frm = till - timedelta(days=days)
    fmt = lambda d: d.strftime("%Y-%m-%dT%H:%M:%SZ")
    raw = request.args.get("raw") == "1"
    methods = [request.args["m"]] if request.args.get("m") else REEFER_PROBE_METHODS
    out = {"юнит": {"unit_id": unit["unit_id"], "номер": unit.get("number") or unit.get("label")},
           "период": {"from": fmt(frm), "till": fmt(till), "суток": days}, "методы": {}}
    for m in methods:
        if not str(m).startswith(("reefer/", "unit_data/")):
            out["методы"][m] = {"ok": False, "ошибка": "только reefer/* и unit_data/*"}
            continue
        try:
            d = mapon_get(f"https://mapon.com/api/v1/{m}.json",
                          {"key": MAPON_API_KEY, "unit_id": unit["unit_id"], "from": fmt(frm), "till": fmt(till), "datetime": fmt(till)}, timeout=40)
            data = d.get("data") if isinstance(d, dict) else d
            items = data if isinstance(data, list) else None
            if items is None and isinstance(data, dict):   # вложенный список (units → [..]) — берём самый длинный
                lists = [v for v in data.values() if isinstance(v, list)]
                items = max(lists, key=len) if lists else None
            info = {"ok": True, "тип": type(data).__name__}
            if items is not None:
                info["записей"] = len(items)
                if items:
                    info["первая"], info["последняя"] = items[0], items[-1]
                    if isinstance(items[0], dict):
                        info["ключи"] = sorted(items[0].keys())
            else:
                info["ответ"] = data
            if raw:
                info["raw"] = json.dumps(data, ensure_ascii=False)[:20000]
            out["методы"][m] = info
        except Exception as e:
            out["методы"][m] = {"ok": False, "ошибка": str(e)[:300]}
    return jsonify(out)
