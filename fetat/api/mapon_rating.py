"""v3.446: вынесено из mapon.py — подписки тахографа, смены по трекам, рейтинг экипажей (км за сутки)."""

from flask import current_app, jsonify, request

from fetat.clients.mapon import (
    fetch_group_unit_ids, fetch_units, get_tacho, MAPON_BASE, mapon_get,
)
from fetat.config import HEAD_TRUCK_GROUP_ID, MAPON_API_KEY
from fetat.domain.tacho import tacho_no_subscription
from fetat.domain.trailers import is_trailer
from fetat.utils.timefmt import _utc_iso


def _tacho_subscriptions():
    """v3.30: тахограф по тягачам группы HEAD: нет подписки (1015) / нет карт / ошибка / есть данные."""
    import json
    from concurrent.futures import ThreadPoolExecutor
    try:
        units = fetch_units(MAPON_API_KEY)
        ids = set(fetch_group_unit_ids(MAPON_API_KEY, HEAD_TRUCK_GROUP_ID))
    except Exception as e:
        return jsonify({"error": f"unit/list: {e}"}), 502
    trucks = [u for u in units if u.get("unit_id") in ids and not is_trailer(u)]
    with ThreadPoolExecutor(max_workers=4) as ex:
        res = list(ex.map(lambda u: get_tacho(u["unit_id"]), trucks))
    nosub, nocard, err, ok = [], [], {}, []
    for u, (data, e) in zip(trucks, res):
        num = u.get("number") or u.get("label") or str(u.get("unit_id"))
        if data:
            ok.append(num)
        elif tacho_no_subscription(e):
            nosub.append(num)
        elif e == "нет данных водителя":
            nocard.append(num)
        else:
            err[num] = e
    out = {"тягачей": len(trucks),
           "нет подписки на тахограф (Mapon 1015 — Tachograph remote download)": sorted(nosub),
           "подписка есть, карт в тахографе нет сейчас": sorted(nocard),
           "другая ошибка": err,
           "тахограф отвечает": len(ok)}
    return current_app.response_class(json.dumps(out, ensure_ascii=False, indent=1),
                                      mimetype="application/json; charset=utf-8")

def _shift_segments(unit_id, frm, till):
    """Отрезки route/list за [frm, till] кусками по 7 суток: [(тип, start_ts, end_ts, метры)]."""
    import time
    from datetime import datetime, timezone
    out, a = [], frm
    while a < till:
        b = min(till, a + 7 * 86400)
        d = mapon_get(MAPON_BASE + "route/list.json",
                      {"key": MAPON_API_KEY, "unit_id": unit_id, "from": _utc_iso(a), "till": _utc_iso(b)}, timeout=40)
        for u in (d.get("data") or {}).get("units") or []:
            for r in u.get("routes") or []:
                k = r.get("type")
                if k not in ("route", "stop"):
                    continue
                try:
                    f = lambda t: datetime.strptime(t, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc).timestamp()
                    s_ts = f((r.get("start") or {})["time"])
                    e_raw = (r.get("end") or {}).get("time")
                    e_ts = f(e_raw) if e_raw else min(b, time.time())
                except Exception:
                    continue
                dist = float(r.get("distance") or 0)
                if k == "route" and e_ts - s_ts >= 1800 and dist > 0 and dist / (e_ts - s_ts) * 3.6 < 45:
                    continue            # паром (≥30 мин и медленно, как в gps_shift): не вождение и не км
                out.append((k, s_ts, e_ts, dist))
        a = b
    out.sort(key=lambda x: x[1])
    uniq, seen = [], set()
    for x in out:                       # куски на границе недель не дублируем
        if (x[0], x[1]) not in seen:
            seen.add((x[0], x[1]))
            uniq.append(x)
    return uniq


def _shifts_from_segments(segs, rest_h, min_km, frm, till):
    """Смена = поездки между стоянками >= rest_h часов. Смены на краях окна (неполные) отбрасываем."""
    shifts, cur = [], None
    for k, s, e, m in segs:
        if k == "stop":
            if e - s >= rest_h * 3600:
                if cur:
                    shifts.append(cur)
                cur = None
            continue
        if cur is None:
            cur = {"s": s, "e": e, "m": m, "drive": e - s}
        else:
            cur["e"] = e
            cur["m"] += m
            cur["drive"] += e - s
    if cur:
        shifts.append(cur)
    out = [x for x in shifts if x["s"] > frm + rest_h * 3600 and x["e"] < till - 600 and x["m"] / 1000 >= min_km]
    return out


TEAM_DAY_OVER_SEC = 10.5 * 3600      # как TEAM_HIST_DAY_SEC: больше за сутки — одиночке нельзя, значит экипаж


def _days_from_segments(segs, frm, till):
    """{день UTC (ts начала): [метры, секунды в движении]} по полным суткам окна; отрезок через полночь делим по времени."""
    days = {}
    for k, s, e, m in segs:
        if k != "route" or e <= s:
            continue
        a = s
        while a < e:
            d0 = a - a % 86400
            b = min(e, d0 + 86400)
            part = days.setdefault(d0, [0.0, 0.0])
            part[0] += m * (b - a) / (e - s)
            part[1] += b - a
            a = b
    first = frm - frm % 86400 + 86400          # первые и последние сутки окна неполные
    last = till - till % 86400
    return {d: v for d, v in days.items() if first <= d < last}


def _crew_row(num, segs, frm, till, min_km):
    """Строка рейтинга экипажа или None: трак — экипаж, если ≥3 суток и ≥25% рабочих суток с вождением > 10,5 ч."""
    import statistics
    days = _days_from_segments(segs, frm, till)
    work = {d: v for d, v in days.items() if v[0] / 1000 >= min_km}
    if not work:
        return None
    over = sum(1 for v in work.values() if v[1] > TEAM_DAY_OVER_SEC)
    if over < 3 or over < 0.25 * len(work):
        return None
    kms = [v[0] / 1000 for v in work.values()]
    drive_h = sum(v[1] for v in work.values()) / 3600
    return {"truck": num, "shifts": len(work), "avg": round(statistics.mean(kms)),
            "median": round(statistics.median(kms)), "max": round(max(kms)),
            "speed": round(sum(kms) / drive_h, 1) if drive_h else None,
            "drive_h": round(drive_h / len(work), 1), "over": over, "total": round(sum(kms))}


def _shift_km_ranking():
    """/api/mapon-check?shiftkm=1&days=30&rest_h=9&min_km=100[&format=csv] — км за смену по GPS (route/list), ранг по среднему."""
    import json, time, statistics
    from concurrent.futures import ThreadPoolExecutor
    try:
        days = max(3, min(int(request.args.get("days") or 30), 60))
        rest_h = max(4.0, min(float(request.args.get("rest_h") or 9), 24.0))
        mode = "shift" if request.args.get("mode") == "shift" else "crew"
        min_km = max(0.0, float(request.args.get("min_km") or (100 if mode == "shift" else 300)))
    except ValueError:
        return jsonify({"error": "days / rest_h / min_km — числа"}), 400
    try:
        units = fetch_units(MAPON_API_KEY)
        ids = set(fetch_group_unit_ids(MAPON_API_KEY, HEAD_TRUCK_GROUP_ID))
    except Exception as e:
        return jsonify({"error": f"unit/list: {e}"}), 502
    trucks = [u for u in units if u.get("unit_id") in ids and not is_trailer(u)]
    till = time.time()
    frm = till - days * 86400

    def one(u):
        try:
            return _shift_segments(u["unit_id"], frm, till), None
        except Exception as e:
            return [], str(e)[:120]
    with ThreadPoolExecutor(max_workers=4) as ex:
        res = list(ex.map(one, trucks))
    rows, errs = [], {}
    diag = {"ok": 0, "moving": 0, "segs": 0, "max_km": 0}
    cand = []
    for u, (segs, e) in zip(trucks, res):
        num = u.get("number") or u.get("label") or str(u.get("unit_id"))
        if e:
            errs[num] = e
            continue
        diag["ok"] += 1
        diag["segs"] += len(segs)
        if any(x[0] == "route" for x in segs):
            diag["moving"] += 1
            dd = _days_from_segments(segs, frm, till)
            wk = [v for v in dd.values() if v[0] / 1000 >= min_km]
            cand.append({"truck": num, "work": len(wk), "over": sum(1 for v in wk if v[1] > TEAM_DAY_OVER_SEC),
                         "max_h": round(max((v[1] for v in dd.values()), default=0) / 3600, 1),
                         "max_km": round(max((v[0] for v in dd.values()), default=0) / 1000)})
            if mode == "crew":
                dm = max((v[0] for v in dd.values()), default=0)
            else:
                dm = max((x["m"] for x in _shifts_from_segments(segs, rest_h, 0, frm, till)), default=0)
            diag["max_km"] = max(diag["max_km"], round(dm / 1000))
        if mode == "crew":
            row = _crew_row(num, segs, frm, till, min_km)
            if row:
                rows.append(row)
            continue
        if _crew_row(num, segs, frm, till, 300):     # экипаж: смены склеиваются, ему — режим «Экипажи»
            diag["crews_skipped"] = diag.get("crews_skipped", 0) + 1
            continue
        sh = _shifts_from_segments(segs, rest_h, min_km, frm, till)
        if not sh:
            continue
        kms = [x["m"] / 1000 for x in sh]
        drive_h = sum(x["drive"] for x in sh) / 3600
        rows.append({"truck": num, "shifts": len(sh), "avg": round(statistics.mean(kms)),
                     "median": round(statistics.median(kms)), "max": round(max(kms)),
                     "speed": round(sum(kms) / drive_h, 1) if drive_h else None,
                     "drive_h": round(drive_h / len(sh), 1), "total": round(sum(kms))})
    rows.sort(key=lambda r: -r["avg"])
    for i, r in enumerate(rows, 1):
        r["n"] = i
    if request.args.get("format") == "csv":
        import csv, io
        buf = io.StringIO()
        cols = ["n", "truck", "shifts", "avg", "median", "max", "speed", "drive_h", "total"] + (["over"] if mode == "crew" else [])
        w = csv.writer(buf, delimiter=";")
        u = "суток" if mode == "crew" else "смен"
        w.writerow(["#", "Трак", u.capitalize(), f"Км за {'сутки' if mode == 'crew' else 'смену'} (среднее)", "Медиана", "Макс", "Км/ч в движении", f"Ч в движении ({'в сутки' if mode == 'crew' else 'за смену'})", "Всего км"] + (["Суток >10,5 ч"] if mode == "crew" else []))
        for r in rows:
            w.writerow([r.get(c) for c in cols])
        return current_app.response_class("\ufeff" + buf.getvalue(), mimetype="text/csv; charset=utf-8",
                                          headers={"Content-Disposition": "attachment; filename=shift_km.csv"})
    out = {"mode": mode, "период, дней": days, "смена = между стоянками от, ч": rest_h, "смены короче, км — не считаем": min_km,
           "тягачей": len(trucks), "trucks": len(trucks), "в рейтинге": len(rows), "in_rating": len(rows), "diag": dict(diag, top=sorted(cand, key=lambda c: (-c["over"], -c["max_h"]))[:6], max_day_h=max((c["max_h"] for c in cand), default=0)), "ошибки": errs, "errors": errs, "рейтинг": rows, "rating": rows}
    return current_app.response_class(json.dumps(out, ensure_ascii=False, indent=1),
                                      mimetype="application/json; charset=utf-8")
