"""Прицепы: тип юнита, сводка рефа, угадывание сцепки тягач–прицеп."""

import re
from fetat.utils.timefmt import ts_west
from fetat.domain.addresses import base_point
from fetat.utils.geo import haversine_km
from fetat.utils.timefmt import _iso_ts, time_now_ts


HITCH_DRIVING_KM = 0.5     # оба едут и ближе 500 м — сцепка


HITCH_STANDING_KM = 0.05   # оба стоят и ближе 50 м — вероятно сцепка


HITCH_BASE_KM = 1.5        # на Базе прицепы стоят кучей — сцепку не угадываем


REEFER_DEV_WARN = 3.0      # отклонение возврата от уставки, °C — подсветка и тревога (охлаждёнка)


REEFER_DEV_WARN_FROZEN = 5.0   # v3.34: заморозка (уставка ниже REEFER_FROZEN_SP) — порог шире


REEFER_FROZEN_SP = -10.0


WEIGHT_NO_TRAILER_KG = 12000   # v3.34: вес состава меньше — тягач без прицепа (NP-7453: 7 940)


WEIGHT_LOADED_KG = 24000       # v3.34: вес состава от — гружён (пустой реф-состав NP-7454: 20 200)


WEIGHT_TRAILER_LOADED_KG = 12000   # v3.34: нагрузка на оси прицепа (есть у Volvo) от — гружён (OS-2438: 20 298)


WEIGHT_MAX_AGE_SEC = 3 * 86400     # вес старше — не верим


REEFER_STALE_SEC = 2 * 3600


REEFER_FUEL_LOW_L = 40     # v1.71: мало топлива в баке рефа, л


TRUCK_FUEL_LOW_L = 100    # v3.30: мало топлива у тягача (сумма баков), л


TRAILER_FAR_KM = 1.0       # v1.71: привязанный прицеп дальше — предупреждение


def truck_fuel(u):
    """v3.30: топливо тягача из unit/list (include fuel), л -> {"l", "parts", "low"} или None.
    Литры — сумма баков (как «Total fuel» в Mapon); проценты пропускаем; CAN берём, только если баков нет."""
    items = []
    for f in (u or {}).get("fuel") or []:
        if not isinstance(f, dict) or not isinstance(f.get("value"), (int, float)):
            continue
        if str(f.get("units") or f.get("unit") or "").strip() == "%":
            continue
        tag = " ".join(str(f.get(k) or "") for k in ("type", "name", "source", "title")).lower()
        items.append(("can" in tag, float(f["value"])))
    tanks = [v for is_can, v in items if not is_can]
    can = [v for is_can, v in items if is_can]
    parts = tanks or can[:1]
    if not parts:
        return None
    total = sum(parts)
    return {"l": round(total), "parts": [round(v) for v in parts], "low": total < TRUCK_FUEL_LOW_L}


def _num(x):
    try:
        return float(x)
    except (TypeError, ValueError):
        return None


def truck_weight(u):
    """v3.34: вес с CAN тягача (unit/list include weights) -> {"comb", "trl", "at", "state"} или None.
    state: "notrailer" — без прицепа; "loaded" — гружён; "light" — пустой или неполный груз
    (вес не решает — решают отметки L / O). Вес состава тягач считает на ходу, у стоящей — последнее значение."""
    w = (u or {}).get("weights")
    if not isinstance(w, dict):
        return None
    comb_r = w.get("combination_weight") or {}
    trl_r = w.get("trailer_axle_load_total") or {}
    comb = _num(comb_r.get("value")) if isinstance(comb_r, dict) else None
    trl = _num(trl_r.get("value")) if isinstance(trl_r, dict) else None
    at = _iso_ts((comb_r if comb is not None else trl_r).get("gmt")) if (comb is not None or trl is not None) else None
    if comb is None and trl is None:
        return None
    if at and time_now_ts() - at > WEIGHT_MAX_AGE_SEC:
        return None
    if comb is not None and comb < WEIGHT_NO_TRAILER_KG:
        state = "notrailer"
    elif trl is not None:
        state = "loaded" if trl >= WEIGHT_TRAILER_LOADED_KG else "light"
    else:
        state = "loaded" if comb >= WEIGHT_LOADED_KG else "light"
    return {"comb": round(comb) if comb is not None else None, "trl": round(trl) if trl is not None else None,
            "at": ts_west(at).strftime("%d/%m %H:%M") if at else None, "state": state}


def _can_val(u, *keys):
    """Число из unit/list include can: значения приходят строками ({"value": "44.8", "gmt": …}); ключи — по точному имени."""
    can = (u or {}).get("can")
    if not isinstance(can, dict):
        return None
    for k in keys:
        r = can.get(k)
        if isinstance(r, dict) and _num(r.get("value")) is not None:
            return _num(r.get("value"))
    return None


def truck_info(u):
    """v3.409: «грузовик» для попапа Tachograph (unit/list include fuel, can, weights) -> dict или None.
    Только показ: топливо (л, % бака), AdBlue (%, если Mapon отдаёт), вес состава / прицепа, оси (кг), до ТО (км), расход за всё время (л)."""
    if not isinstance(u, dict):
        return None
    out = {}
    tf = truck_fuel(u)
    if tf:
        out["fuel_l"], out["fuel_low"] = tf["l"], tf["low"]
    pct = _can_val(u, "can_fuel")
    if pct is not None:
        out["fuel_pct"] = round(pct)
    can = u.get("can") if isinstance(u.get("can"), dict) else {}
    for k in can:
        if re.search(r"adblue|urea|def_level", str(k).lower()):
            v = _can_val(u, k)
            if v is not None:
                out["adblue_pct"] = round(v)
                break
    w = u.get("weights") if isinstance(u.get("weights"), dict) else {}
    for key, name in (("combination_weight", "comb_kg"), ("trailer_axle_load_total", "trl_kg")):
        r = w.get(key)
        v = _num(r.get("value")) if isinstance(r, dict) else None
        if v is not None:
            out[name] = round(v)
    if "trl_kg" not in out:   # вес прицепа у Mapon приходит под разными ключами (trailer_weight, trailer_total_weight …)
        for k, r in w.items():
            if k != "axis" and re.search(r"trailer", str(k).lower()) and isinstance(r, dict):
                v = _num(r.get("value"))
                if v is not None:
                    out["trl_kg"] = round(v)
                    break
    axes = []
    for n, r in sorted((w.get("axis") or {}).items(), key=lambda kv: str(kv[0])):
        v = _num(r.get("value")) if isinstance(r, dict) else None
        if v is not None:
            axes.append([str(n), round(v)])
    if axes:
        out["axes"] = axes
    for key, name in (("service", "service_km"), ("fuel_total", "fuel_total_l")):
        v = _can_val(u, key)
        if v is not None:
            out[name] = round(v)
    return out or None


def reefer_dev_limit(setpoint):
    """v3.34: допустимое |возврат − уставка|: заморозка — 5°, охлаждёнка — 3°."""
    return REEFER_DEV_WARN_FROZEN if isinstance(setpoint, (int, float)) and setpoint < REEFER_FROZEN_SP else REEFER_DEV_WARN


# v3.366: прицеп и по номеру вида C-196U (буква-3 цифры-буква): у части прицепов в Mapon не тот тип
_TRAILER_NO = re.compile(r"^[A-Za-z]-\d{3}[A-Za-z]$")


def is_trailer(u):
    u = u or {}
    return str(u.get("type") or "").lower() == "trailer" or bool(
        _TRAILER_NO.match(str(u.get("number") or u.get("label") or "").strip()))


def reefer_summary(u):
    """Рефка прицепа -> {type, compartments:[{n, on, set, ret, sup, dev, stale, at}], fuel_l, warn}."""
    rf = (u or {}).get("reefer")
    fuel = next((f.get("value") for f in (u or {}).get("fuel") or []
                 if isinstance(f, dict) and f.get("value") is not None), None)
    fuel_low = fuel is not None and fuel < REEFER_FUEL_LOW_L
    if not isinstance(rf, dict):
        return {"compartments": [], "fuel_l": fuel, "fuel_low": fuel_low} if fuel is not None else None
    try:
        count = int(rf.get("refrigerator_compartment_count") or 0)
    except (TypeError, ValueError):
        count = 0
    now = time_now_ts()
    comps = []
    keys = sorted((k for k in rf if str(k).isdigit()), key=int)
    for k in keys:
        if count and int(k) >= count:
            continue
        c = rf.get(k) or {}
        t = c.get("temperature") or {}
        val = lambda n: (t.get(n) or {}).get("value")
        state = str((c.get("state") or {}).get("value") or "").lower()
        ret, sp, sup = val("return"), val("setpoint"), val("supply")
        at = _iso_ts((t.get("return") or {}).get("gmt") or (c.get("state") or {}).get("gmt"))
        on = state == "on"
        dev = round(ret - sp, 1) if on and isinstance(ret, (int, float)) and isinstance(sp, (int, float)) else None
        comps.append({"n": int(k) + 1, "on": on, "set": sp, "ret": ret, "sup": sup, "dev": dev, "lim": reefer_dev_limit(sp),
                      "stale": bool(at and now - at > REEFER_STALE_SEC), "ts": at,
                      "at": ts_west(at).strftime("%d/%m %H:%M") if at else None})
    warn = any(c["dev"] is not None and abs(c["dev"]) > c["lim"] and not c["stale"] for c in comps)
    return {"type": rf.get("refrigerator_type"), "compartments": comps, "fuel_l": fuel,
            "fuel_low": fuel_low, "warn": warn,
            "diesel_h": _reefer_first(rf, keys, ("hours", "diesel")), "run": _reefer_first(rf, keys, ("mode", "run"))}


def _reefer_first(rf, keys, path):
    """v3.222: первое значение поля рефа по отсекам (моточасы лежат только в отсеке 0, режим — в каждом)."""
    for k in keys:
        v = rf.get(k) or {}
        for p in path:
            v = v.get(p) if isinstance(v, dict) else None
        v = v.get("value") if isinstance(v, dict) else None
        if isinstance(v, (int, float)):
            return v
    return None


def find_hitch(unit, units, truck_ids):
    """Сцепка: для прицепа — тягач рядом, для тягача — прицеп рядом.
    Mapon их не связывает, угадываем по координатам. -> {"number", "sure", "km"} или None."""
    lat, lng = unit.get("lat"), unit.get("lng")
    if lat is None or lng is None:
        return None
    try:
        blat, blng, _ = base_point()
        if haversine_km(lat, lng, blat, blng) <= HITCH_BASE_KM:
            return None
    except Exception:
        pass
    me_trailer = is_trailer(unit)
    driving = ((unit.get("state") or {}).get("name") == "driving")
    best = None
    for o in units:
        if o is unit or o.get("lat") is None or o.get("lng") is None:
            continue
        if me_trailer and o.get("unit_id") not in truck_ids:
            continue
        if not me_trailer and not is_trailer(o):
            continue
        o_driving = (o.get("state") or {}).get("name") == "driving"
        d = haversine_km(lat, lng, o["lat"], o["lng"])
        if driving and o_driving and d <= HITCH_DRIVING_KM:
            sure = True
        elif not driving and not o_driving and d <= HITCH_STANDING_KM:
            sure = False
        else:
            continue
        if best is None or (sure, -d) > (best["sure"], -best["km"]):
            best = {"number": o.get("number") or o.get("label"), "sure": sure, "km": round(d, 3)}
    return best


# v3.258: лог рефа прицепа (Truck Info): включения по истории Mapon reefer/historic_period
REEFER_LOG_GAP_MIN = 5      # паузы короче — одно включение
REEFER_LOG_OK_MIN = 60      # подзарядка аккумулятора: не меньше часа
REEFER_LOG_GOOD_MIN = 120   # желательно два


def reefer_log_events(state):
    """state: {"compartment_0": [{"value": "on"|"off", "gmt": ISO}], ...} -> [(ts, on)] по времени; реф включён, если включён любой отсек."""
    from datetime import datetime, timezone
    ev = []
    for comp, lst in (state or {}).items():
        if not isinstance(lst, list):
            continue
        for x in lst:
            try:
                t = datetime.strptime(str(x.get("gmt")), "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc).timestamp()
            except (ValueError, AttributeError):
                continue
            ev.append((t, comp, str(x.get("value")).lower() == "on"))
    ev.sort()
    cur, out = {}, []
    for t, comp, on in ev:
        cur[comp] = on
        out.append((t, any(cur.values())))
    return out


def reefer_log_kind(minutes):
    return "good" if minutes >= REEFER_LOG_GOOD_MIN else "ok" if minutes >= REEFER_LOG_OK_MIN else "low"


def reefer_log(events, frm, till):
    """events [(ts, on)] -> {"on": [{from, till, min, kind}], "summary": {...}}; ts — секунды UTC, интервал [frm, till].
    До первого события реф считаем выключенным; включён на конец — работает до till; паузы короче REEFER_LOG_GAP_MIN склеиваем."""
    spans, since = [], None
    for t, on in events:
        if on and since is None:
            since = t
        elif not on and since is not None:
            spans.append([since, t])
            since = None
    if since is not None:
        spans.append([since, till])
    merged = []
    for a, b in spans:
        a, b = max(a, frm), min(b, till)
        if b <= a:
            continue
        if merged and a - merged[-1][1] < REEFER_LOG_GAP_MIN * 60:
            merged[-1][1] = max(merged[-1][1], b)
        else:
            merged.append([a, b])
    on = [{"from": a, "till": b, "min": (b - a) / 60.0, "kind": reefer_log_kind((b - a) / 60.0)} for a, b in merged]
    gaps, t = [], frm
    for o in on:
        gaps.append(o["from"] - t)
        t = o["till"]
    gaps.append(till - t)
    ok = [o for o in on if o["min"] >= REEFER_LOG_OK_MIN]
    return {"on": on, "summary": {
        "count": len(on), "ok": len(ok), "good": sum(1 for o in on if o["min"] >= REEFER_LOG_GOOD_MIN),
        "total_min": sum(o["min"] for o in on), "longest_idle_min": max(gaps) / 60.0,
        "last_on": on[-1]["till"] if on else None, "last_ok": ok[-1]["till"] if ok else None}}
