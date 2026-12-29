"""v3.446: вынесено из mapon.py — история стоянок (где паркуются), заметки и карта паркингов."""
import time as _time

from flask import jsonify, request

from fetat.clients.mapon import (
    fetch_units,
)
from fetat.config import MAPON_API_KEY
from fetat.utils.log import warn
from fetat.api.mapon import bp


# ---------- v3.368: история стоянок — где паркуются (Локатор: зона / город) ----------
@bp.route("/api/stops-where")
def api_stops_where():
    """/api/stops-where?code=ES46 | city=Barcelona [&days=28][&min_h=2][&format=csv] -> статистика и топ мест."""
    from fetat.domain.stops_history import status, where
    try:
        days = int(request.args.get("days") or 0) or None
        min_h = float(request.args.get("min_h") or 2)
    except ValueError:
        return jsonify({"error": "days / min_h — числа"}), 400
    code, city = request.args.get("code") or "", request.args.get("city") or ""
    if not code.strip() and not city.strip():
        return jsonify({"error": "нужен code (ES46) или city"}), 400
    try:
        names = {str(u["unit_id"]): (u.get("number") or u.get("label")) for u in fetch_units(MAPON_API_KEY)}
    except Exception:
        names = {}
    res = where(code=code, city=city, days=days, min_h=min_h, names=names, from_side=request.args.get("from_side") or None)
    try:
        from fetat.domain.parking_notes import attach
        attach(res["top"])
    except Exception as e:   # заметки не должны ронять отчёт
        warn("parking:attach", e)
    res["collector"] = status()
    if request.args.get("format") == "csv":
        import csv
        import io
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow(["n", "hours", "units", "lat", "lng", "address"])
        for t in res["top"]:
            w.writerow([t["n"], t["hours"], t["units"], t["lat"], t["lng"], t["address"]])
        return buf.getvalue(), 200, {"Content-Type": "text/csv; charset=utf-8"}
    return jsonify(res)


@bp.route("/api/stops-collect")
def api_stops_collect():
    """Ручной запуск сбора стоянок (первая выгрузка за ~28 дней) в фоне; ответ — состояние сборщика."""
    import threading

    from fetat.domain.stops_history import _unit_ids, collect_all, status
    if not MAPON_API_KEY:
        return jsonify({"error": "MAPON_API_KEY не настроен"}), 500
    st = status()
    if not st.get("running") and _time.time() - (st.get("last") or 0) >= 3600:   # v3.391: не чаще раза в час
        try:
            ids = _unit_ids()
        except Exception as e:
            return jsonify({"error": f"Mapon: {e}"}), 502
        threading.Thread(target=collect_all, args=(ids,), daemon=True).start()
    return jsonify(dict(status(), started=True))


# ---------- визиты у точки адресной базы ----------
@bp.route("/api/point-visits")
def api_point_visits():
    """/api/point-visits?lat=&lng=&cc=ES -> {visits, total, hours[24], median_min}."""
    from fetat.domain.point_visits import for_point
    try:
        lat, lng = float(request.args["lat"]), float(request.args["lng"])
    except (KeyError, ValueError):
        return jsonify({"error": "нужны lat и lng"}), 400
    try:
        names = {str(u["unit_id"]): (u.get("number") or u.get("label")) for u in fetch_units(MAPON_API_KEY)}
    except Exception:
        names = {}
    return jsonify(for_point(lat, lng, request.args.get("cc") or "", names))


# ---------- v3.381: заметки о паркингах ----------
@bp.route("/api/parking-note", methods=["POST"])
def api_parking_note():
    """POST {lat, lng, ok: yes|no|"", pay: paid|free|"", tags: [...], text} -> сохранённая заметка места."""
    from fetat.api.meta import current_user_email
    from fetat.domain.parking_notes import TAGS, save
    d = request.get_json(silent=True) or {}
    try:
        lat, lng = float(d["lat"]), float(d["lng"])
    except (KeyError, TypeError, ValueError):
        return jsonify({"error": "нужны lat и lng"}), 400
    return jsonify({"note": save(lat, lng, d, current_user_email()), "tags": TAGS})


@bp.route("/api/parking-map")
def api_parking_map():
    """Слой «Паркинги»: ?s=&w=&n=&e=границы карты &z=зум -> {places: [...], с заметками}."""
    from fetat.domain.parking_notes import attach
    from fetat.domain.stops_history import places
    from fetat.store.parking_store import PARKING
    try:
        s_, w_, n_, e_ = (float(request.args[k]) for k in ("s", "w", "n", "e"))
        z = int(float(request.args.get("z") or 12))
    except (KeyError, ValueError):
        return jsonify({"error": "нужны s, w, n, e (границы) и z"}), 400
    try:
        names = {str(u["unit_id"]): (u.get("number") or u.get("label")) for u in fetch_units(MAPON_API_KEY)}
    except Exception:
        names = {}
    try:
        notes = PARKING.all()
    except Exception as e:
        warn("parking:notes", e)
        notes = {}
    hot = [(r["lat"], r["lng"]) for r in notes.values() if "fuel" in (r.get("tags") or []) and r.get("lat") is not None]
    res = places(s_, w_, n_, e_, zoom=z, min_n=2 if z < 9 else 1, names=names, hot=hot)
    attach(res, notes)
    return jsonify({"places": res})
