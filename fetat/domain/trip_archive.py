"""v3.495: вкладка «Архив трипов» — завершённый трип для списка и карточки (из записи fleet_done)."""
import json

from fetat.domain.trip_history import point_mark


def _js(v, empty):
    try:
        return json.loads(v) if v else empty
    except (TypeError, ValueError):
        return empty


def trip_points(row):
    """Точки строки с таргетом: [(номер с 1, точка)]."""
    pts = [row] + [x for x in row.get("extra") or [] if isinstance(x, dict)]
    return [(i + 1, p) for i, p in enumerate(pts) if str(p.get("target") or "").strip()]


def ends(row):
    """Первая загрузка (L) и последняя выгрузка (O): ((n, точка) | None, (n, точка) | None); точки-перецепы не в счёт."""
    pts = [(n, p) for n, p in trip_points(row) if not p.get("swap")]
    first = next((x for x in pts if x[1].get("lo") == "L"), None)
    last = next((x for x in reversed(pts) if x[1].get("lo") == "O"), None)
    return first, last


def archive_row(rec):
    """Запись fleet_done → трип для вкладки. pts: n, lo, t — название, plan, a / d — приехал / уехал «ДД/ММ ЧЧ:ММ» (Берлин),
    click — время нажатия ✓, а не отъезда; swap — [с кого, на кого]."""
    row = _js(rec.get("row"), {})
    by_i = {m["i"]: m for m in _js(rec.get("hist_marks"), [])}
    arr, done, pts = row.get("doneArr") or {}, row.get("done") or {}, []
    for n, p in trip_points(row):
        m = {} if done.get(str(n - 1)) is False else point_mark(row, n - 1, p, by_i)
        sw = p.get("swap") if isinstance(p.get("swap"), dict) else None
        pts.append({"n": n, "lo": p.get("lo") or "", "t": str(p["target"]).strip(), "plan": str(p.get("delivery") or "").strip(),
                    "a": arr.get(p["target"]) or "", "d": m.get("at") or "", "click": m.get("msrc") == "click",
                    "com": str(p.get("com") or ""), "swap": [sw.get("from") or "", sw.get("to") or ""] if sw else None})
    ok = rec.get("hist_state") == "ok"
    return {"id": str(rec.get("id")), "unit": str(row.get("unit") or ""), "trl": str(row.get("trailer") or ""),
            "cl": str(row.get("client") or "").strip(), "ref": str(row.get("ref") or ""), "disp": str(row.get("disp") or rec.get("owner") or ""),
            "owner": rec.get("owner") or "", "at": int(rec.get("completed_at") or 0), "by": rec.get("completed_by") or "",
            "team": row.get("crew") == "team", "com": str(row.get("tcom") or ""), "lc": rec.get("lc") or "", "uc": rec.get("uc") or "", "pts": pts,
            "state": rec.get("hist_state") or "", "flags": [f for f in str(rec.get("hist_flags") or "").split(",") if f],
            "from": rec.get("hist_from") if ok else None, "to": rec.get("hist_to") if ok else None,
            "tot": _js(rec.get("hist_tot"), None) if ok else None}


def place_at(raw, ts, tol=900):
    """Где стоял трак в момент ts (сек): начало / конец ближайшего отрезка fleet_hist.raw не дальше tol. -> (lat, lng) или None."""
    best = None
    for g in raw or []:
        for kind, a, b, _km, lat, lng in g.get("segs") or []:
            if lat is None:
                continue
            for t in ((a,) if kind else (a, b)):       # у езды известно только место начала
                if best is None or abs(t - ts) < best[0]:
                    best = (abs(t - ts), lat, lng)
    return best[1:] if best and best[0] <= tol else None
