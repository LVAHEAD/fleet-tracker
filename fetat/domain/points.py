"""Точки и таргеты: разбор ввода (код, GPS, город, адрес, машина), подписи, ✓ пройдено, «на объекте»."""

from fetat.utils.timefmt import ts_west
from fetat.clients.geocode import geocode, geocode_city
from fetat.clients.mapon import mapon_objects, mapon_group_names, unit_stops, unit_passes
from fetat.config import MAPON_API_KEY
from fetat.domain.addresses import (
    address_public, base_point, dovoz_country, find_address, is_base_word,
)
from fetat.domain.regions import (
    get_region_country, nearest_region_code, nearest_region_code_geo, OUR_COUNTRIES, REGION_CODES, _country_at,
)
from fetat.utils.geo import haversine_km, parse_gps, poly_dist_km, _point_in_poly
from fetat.utils.log import warn
from fetat.utils.text import normalize
from fetat.utils.timefmt import format_duration


STATUS_RU = {"standing": "стоит", "driving": "едет"}


def find_unit_by_label(units, label_query):
    q = normalize(label_query)
    return [
        u for u in units
        if q in normalize(u.get("label", "")) or q in normalize(u.get("number", ""))
    ]


def resolve_target(target_str):
    """Определяет тип таргета (GPS / код региона / город) и возвращает (lat, lng)."""
    target_str = (target_str or "").strip()
    if not target_str:
        return None, None

    # 1. GPS: "lat, lng"
    if "," in target_str:
        parts = target_str.split(",")
        if len(parts) == 2:
            try:
                lat, lng = float(parts[0].strip()), float(parts[1].strip())
                return lat, lng
            except ValueError:
                pass

    # 2. Код региона (например NO01, SE25) — короткая буквенно-цифровая строка без пробелов
    key = target_str.upper().replace(" ", "")
    if key in REGION_CODES:
        return REGION_CODES[key]["lat"], REGION_CODES[key]["lng"]

    # v1.62: "lv" / "Латвия" — это База (Рига)
    if is_base_word(target_str):
        blat, blng, _ = base_point()
        return blat, blng

    # 3. Город/адрес — геокодинг (кеш + запасной геокодер)
    g = geocode(target_str)
    if not g:
        raise ValueError(f"Не удалось распознать таргет: {target_str}")
    return g["lat"], g["lng"]


def resolve_place_label(target_str):
    """Возвращает (lat, lng, label) — то же, что resolve_target, плюс человекочитаемое
    название места (из REGION_CODES для кодов регионов, иначе сам ввод пользователя)."""
    key = (target_str or "").strip().upper().replace(" ", "")
    lat, lng = resolve_target(target_str)
    if lat is None:
        return None, None, None
    if key in REGION_CODES:
        label = f"{key} — {REGION_CODES[key]['place']}"
    else:
        label = target_str.strip()
    return lat, lng, label


NEAR_LABEL_MAX_KM = 80      # дальше этого "около XX" в подписи не показываем (страну всё равно берём)
BADGE_ANCHORS = [("ES04", 37.39475, -1.74072, 5.0)]   # точки, где код плашки задан вручную (код, lat, lng, радиус км): PEREGRIN


def find_unit_exact(units, query):
    """Точное совпадение номера/названия машины (без учёта регистра, пробелов и дефисов).
    Точное — чтобы город вроде "Oslo" случайно не совпал с частью номера."""
    q = normalize(query)
    if not q:
        return None
    return _unit_index(units).get(q)


_unit_idx = (None, 0, {})


def _unit_index(units):
    """v3.441: номер / название → машина для того же списка units (раньше — перебор с normalize на каждый вызов,
    профиль v3.440: ~0,7 с на 8 строк). Первая машина в порядке списка, как у перебора."""
    global _unit_idx
    src, n, idx = _unit_idx
    if src is not units or n != len(units):
        idx = {}
        for u in units:
            for k in (normalize(u.get("number")), normalize(u.get("label"))):
                if k and k not in idx:
                    idx[k] = u
        _unit_idx = (units, len(units), idx)
    return idx


def is_gps_text(s):
    """v3.263: таргет набран именно координатами (не код зоны ES04, не название, не город)."""
    s = (s or "").strip()
    return looks_like_gps_or_code(s) and s.upper().replace(" ", "") not in REGION_CODES


def looks_like_gps_or_code(s):
    s = (s or "").strip()
    if s.upper().replace(" ", "") in REGION_CODES:
        return True
    parts = s.split(",")
    if len(parts) == 2:
        try:
            float(parts[0]); float(parts[1])
            return True
        except ValueError:
            pass
    return False


def _near(lat, lng, country=None):
    """Ближайший код региона и «код для подписи», если он не дальше NEAR_LABEL_MAX_KM.
    v3.285: country — страна адреса из базы: код ищем в ней (у границы иначе выигрывает сосед)."""
    code, d = nearest_region_code(lat, lng, country)
    return code, d, (code if d <= NEAR_LABEL_MAX_KM else None)


def _unit_point(raw, unit):
    lat, lng = unit.get("lat"), unit.get("lng")
    if lat is None or lng is None:
        raise ValueError(f"У машины {raw} нет текущих координат в Mapon")
    state = unit.get("state", {}) or {}
    status_name = state.get("name")
    status_txt = f"{STATUS_RU.get(status_name, status_name or '')} {format_duration(state.get('duration', 0))}".strip()
    code, d, near_code = _near(lat, lng)
    near = f", около {code}" if d <= NEAR_LABEL_MAX_KM else ""
    return {
        "lat": lat, "lng": lng,
        "label": f"{unit.get('number') or raw} ({status_txt}{near})",
        "country": code[:2] if code else None,
        "near_code": code,
        "code": near_code,
        "is_truck": True,
        "unit": unit,   # v1.83: марка для ночного запрета AT
    }


def _base_point(dovoz=None):
    """v1.62: «lv» / «Латвия» — просто База; v1.40: страна через Базу (fin / ee ...) — плюс «довоз»."""
    blat, blng, bname = base_point()
    code, d, near_code = _near(blat, blng)
    out = {
        "lat": blat, "lng": blng,
        "label": f"База ({bname})",
        "country": "LV",
        "near_code": code,
        "code": near_code,
        "is_truck": False,
    }
    if dovoz:
        out["dovoz"] = dovoz
    return out


def _address_point(addr):
    """v1.28: точка из адресной базы."""
    lat, lng = addr["lat"], addr["lng"]
    code, d, near_code = _near(lat, lng, addr.get("country"))
    near = f" (около {code})" if code and d <= NEAR_LABEL_MAX_KM else ""
    return {
        "lat": lat, "lng": lng,
        "label": f"{addr['name']}{near}",
        "country": addr["country"] or (code[:2] if code else None),
        "near_code": code,
        "code": near_code,
        "is_truck": False,
        "address": address_public(addr),
    }


def _place_point(raw):
    """Код региона / GPS / город или адрес через геокодер."""
    geo = None
    key0 = raw.upper().replace(" ", "")
    if key0 not in REGION_CODES and not parse_gps(raw):
        # v1.37: город/адрес — запоминаем, что нашёл геокодер, и проверяем на странность
        glat, glng, gname, gcc = geocode_city(raw)
        if glat is None:
            raise ValueError(f"Не удалось распознать: {raw}")
        short_name = ", ".join([x.strip() for x in gname.split(",")][:3])
        suspicious = len(raw.strip()) <= 4 or (gcc is not None and gcc not in OUR_COUNTRIES)
        geo = {"found": short_name, "cc": gcc, "suspicious": suspicious}
        lat, lng, label = glat, glng, f"{raw} → {short_name}"
    else:
        lat, lng, label = resolve_place_label(raw)
    if lat is None:
        raise ValueError(f"Не удалось распознать: {raw}")
    country = get_region_country(raw)
    near_code = None
    code = None
    if country:
        code = raw.strip().upper().replace(" ", "")  # введён сам код региона
    else:
        near_code, d = nearest_region_code_geo(lat, lng)   # v3.286: у границы страна по координате
        country = near_code[:2] if near_code else None
        if near_code and d <= NEAR_LABEL_MAX_KM:
            label = f"{label} (около {near_code})"
            code = near_code
    if geo and geo.get("cc") and not get_region_country(raw):
        country = geo["cc"]
    return {"lat": lat, "lng": lng, "label": label, "country": country,
            "near_code": near_code, "code": code, "is_truck": False, "geo": geo}


def find_mapon_object_by_name(query):
    """v3.458: таргет, совпавший по имени с объектом Mapon (подставлен автоопределением по GPS, v3.272), а в адресной базе
    его нет — берём центр зоны. Точное совпадение без регистра / пробелов / дефисов; нет Mapon или совпало несколько — None."""
    q = normalize(query)
    if not q or not MAPON_API_KEY:
        return None
    try:
        hits = [o for o in mapon_objects() if normalize(o["name"]) == q]
    except Exception:
        return None
    return hits[0] if len(hits) == 1 else None


def resolve_point(raw, units_getter):
    """Разбирает одно поле From/To: машина / GPS / код региона / город.
    Возвращает dict: lat, lng, label, country, near_code, is_truck."""
    raw = (raw or "").strip()
    unit = None
    if not looks_like_gps_or_code(raw) and MAPON_API_KEY:
        unit = find_unit_exact(units_getter(), raw)
    if unit is not None:
        return _unit_point(raw, unit)
    if is_base_word(raw):
        return _base_point()
    dv = dovoz_country(raw)
    if dv:
        return _base_point(dv)
    addr = None if looks_like_gps_or_code(raw) else find_address(raw)
    if addr is not None:
        return _address_point(addr)
    mo = None if looks_like_gps_or_code(raw) else find_mapon_object_by_name(raw)
    if mo is not None:
        lat, lng = mo["c"]
        code, d, near_code = _near(lat, lng)
        return {"lat": lat, "lng": lng, "label": mo["name"], "country": code[:2] if code else None,
                "near_code": code, "code": near_code, "is_truck": False}
    return _place_point(raw)


# v1.64: разбор таргета строки Флота (машина-перецеп / довоз / адресная база / код / GPS / город).
# Возвращает dict: lat, lng + поля для ответа (target_is_truck, target_unit, target_dovoz,
# target_address). Ошибки — ValueError с понятным текстом.
def resolve_fleet_target(target_str, units, unit=None):
    target_unit = None
    if target_str and not looks_like_gps_or_code(target_str):
        target_unit = find_unit_exact(units, target_str)
    if target_unit is not None:
        if unit is not None and (target_unit is unit or target_unit.get("unit_id") == unit.get("unit_id")):
            raise ValueError("Таргет — та же машина")
        if target_unit.get("lat") is None or target_unit.get("lng") is None:
            raise ValueError(f"У машины-таргета {target_str} нет координат в Mapon")
        return {"lat": target_unit["lat"], "lng": target_unit["lng"],
                "target_is_truck": True, "target_unit": target_unit.get("number")}
    if dovoz_country(target_str):
        blat, blng, _bn = base_point()
        return {"lat": blat, "lng": blng, "target_dovoz": dovoz_country(target_str)}
    addr = None
    if target_str and not looks_like_gps_or_code(target_str):
        addr = find_address(target_str)
    if addr is not None:
        return {"lat": addr["lat"], "lng": addr["lng"], "target_address": address_public(addr)}
    mo = None if (not target_str or looks_like_gps_or_code(target_str)) else find_mapon_object_by_name(target_str)
    if mo is not None:   # v3.458: нет в адресной базе, но есть зона Mapon с таким именем — центр зоны
        return {"lat": mo["c"][0], "lng": mo["c"][1], "target_mapon": mo["name"]}
    lat, lng = resolve_target(target_str)
    return {"lat": lat, "lng": lng}


def target_badge_info(target_str, lat, lng, address=None):
    """Плашка кода региона таргета: (badge, hint)."""
    key = str(target_str or "").strip().upper().replace(" ", "")
    if key in REGION_CODES:
        tcode, tcc, td = key, key[:2], 0.0
    else:
        acc = (address or {}).get("country")
        tcode, td = nearest_region_code_geo(lat, lng, acc)   # v3.286: нет адреса — страна по координате; # v3.285: страна адреса известна — код из неё (La Jonquera: ES17, не FR66)
        tcc = acc or (tcode[:2] if tcode else None)
        for a_code, a_lat, a_lng, a_r in BADGE_ANCHORS:
            if lat is not None and lng is not None and haversine_km(lat, lng, a_lat, a_lng) <= a_r:
                tcode, td, tcc = a_code, 0.0, a_code[:2]
                break
    badge = tcode if tcode and td <= NEAR_LABEL_MAX_KM else tcc
    hint = (f"{tcc} · около {tcode}" + (f" ({round(td)} км)" if td > NEAR_LABEL_MAX_KM else "")) if tcode else tcc
    return badge, hint


STOCKHOLM_LL = (59.3293, 18.0686)
STOCKHOLM_CHAIN_KM = 200.0


def chain_geo(lat, lng, badge=None):
    """v3.226: точка в Норвегии (код NO…) или в 200 км от Стокгольма — клиент делает «C» (цепи) ярче,
    если на такой точке плашка O (в том числе у пройденной)."""
    if str(badge or "").upper().startswith("NO"):
        return True
    if lat is None or lng is None:
        return False
    return haversine_km(lat, lng, STOCKHOLM_LL[0], STOCKHOLM_LL[1]) <= STOCKHOLM_CHAIN_KM


DONE_RADIUS_KM = 0.5        # стоял ближе 500 м от точки


DONE_MIN_STOP_SEC = 15 * 60 # не меньше 15 мин
DONE_GLUE_GAP_SEC = 5 * 60   # куски стоянки с перерывом не дольше 5 мин…
DONE_GLUE_KM = 0.3           # …и не дальше 300 м друг от друга — одна стоянка
DONE_GLUE_PIECE_SEC = 60     # кусок короче минуты не берём


DONE_LEFT_KM = 1.0          # и уже уехал дальше 1 км (иначе ещё грузится/ждёт)


DONE_HISTORY_DAYS = 4       # v3.17: смотрим последние 96 ч (дальше — запомненные ✓ строки)


def glue_stops(stops):
    """Соседние короткие стоянки на одном месте — одна (передвинулся к рампе): перерыв ≤ DONE_GLUE_GAP_SEC и
    не дальше DONE_GLUE_KM. NV-8372, CATERGRONT: 9 + 14 мин по отдельности не проходили порог 15 мин.
    Координаты — от более долгого куска. Исходный список (общий кеш) не меняется."""
    out, longest = [], 0
    for st in stops or []:
        p = out[-1] if out else None
        dur = (st.get("end") or 0) - (st.get("start") or 0)
        if (p and st.get("start") and p.get("end") and st["start"] - p["end"] <= DONE_GLUE_GAP_SEC
                and st.get("lat") is not None and p.get("lat") is not None
                and haversine_km(p["lat"], p["lng"], st["lat"], st["lng"]) <= DONE_GLUE_KM):
            p["end"], p["now"] = st.get("end"), st.get("now")
            if dur > longest:
                longest = dur
                p.update(lat=st["lat"], lng=st["lng"], address=st.get("address"))
        else:
            out.append(dict(st))
            longest = dur
    return out


def recent_stops(unit_id):
    """v3.242: кеш — общий в unit_routes (fetat/clients/mapon.py): хвост раз в 10 мин, 4 суток раз в 6 ч."""
    raw = unit_stops(unit_id, days=DONE_HISTORY_DAYS, min_sec=DONE_GLUE_PIECE_SEC)
    return [x for x in glue_stops(raw) if x.get("now") or x["end"] - x["start"] >= DONE_MIN_STOP_SEC]


# v3.49: проездные точки (границы) — машина проходит без остановки ≥ 15 мин, ✓ ставим по факту проезда
TRANSIT_WORDS = ("border", "grense", "grenze", "tull", "zoll", "customs", "граница")
TRANSIT_NEAR_KM = 5          # трек проверяем только у точек не дальше 5 км (дешёвый префильтр)


def is_transit(tstr):
    t = str(tstr or "").lower()
    return any(w in t for w in TRANSIT_WORDS)


def recent_passes(unit_id):
    return unit_passes(unit_id, days=DONE_HISTORY_DAYS)


def _near_point(a, b, lat, lng, obj):
    """v3.99: стоянка (a, b) «у точки» — в зоне Mapon (до DONE_IN_ZONE_KM) или рядом с самой точкой
    (до DONE_RADIUS_KM). Точка из адресной базы точная, зона может захватить соседний участок (ES08, 250 м)."""
    if obj and poly_dist_km(a, b, obj["poly"]) <= DONE_IN_ZONE_KM:
        return True
    return haversine_km(a, b, lat, lng) <= DONE_RADIUS_KM


def _auto_done(tstr, t, lat, lng, unit, stops_box, since=None):
    """Автоматическое ✓ по истории Mapon. -> (отъезд ts | None, приезд ts | None, имя зоны | None).
    Ошибка посреди проверки не теряет уже найденное (как и раньше).
    v3.200: since — нижняя граница (ts отъезда с предыдущей пройденной точки): стоянки и проезды, закончившиеся раньше, — прошлый груз, не считаем."""
    auto_at = auto_arr = zone = None
    since = since or 0
    try:
        # точка-машина (перецеп) двигается — по истории не проверяем
        if lat is not None and not t.get("target_is_truck"):
            obj = target_object(lat, lng)          # v3.29: зона Mapon у точки
            if obj:
                left = poly_dist_km(unit["lat"], unit["lng"], obj["poly"]) > DONE_LEFT_ZONE_KM
                near = lambda a, b: _near_point(a, b, lat, lng, obj)   # v3.99: зона или радиус
            else:
                left = haversine_km(unit["lat"], unit["lng"], lat, lng) > DONE_LEFT_KM
                near = lambda a, b: haversine_km(a, b, lat, lng) <= DONE_RADIUS_KM
            if left and is_transit(tstr):          # v3.49: проезд — трек / короткие стоянки в зоне
                dlat = TRANSIT_NEAR_KM / 111.19 + 1e-9   # v3.441: дальше по широте — заведомо дальше (haversine ≥ R·|Δφ|)
                for p in recent_passes(unit.get("unit_id")) or []:
                    if any(abs(a - lat) <= dlat and haversine_km(a, b, lat, lng) <= TRANSIT_NEAR_KM and near(a, b) for a, b in p["pts"]):
                        if p["end"] >= since and p["end"] > (auto_at or 0):
                            auto_at, auto_arr = p["end"], None   # проезд: приезда по треку нет
            if left and not auto_at:
                if stops_box[0] is None:
                    stops_box[0] = recent_stops(unit.get("unit_id")) or []
                for st in stops_box[0]:
                    if st.get("now") or st.get("lat") is None:
                        continue
                    if near(st["lat"], st["lng"]) and st["end"] >= since and st["end"] > (auto_at or 0):
                        auto_at, auto_arr = st["end"], st.get("start")
            if left and obj and auto_at:
                zone = obj["name"]
    except Exception as e:
        warn("points:auto_done", e)     # v3.98: раньше молча — ✓ не ставился без следа
    return auto_at, auto_arr, zone


def _geo_far(geo, lat, lng):
    """v3.527: запомненные координаты «lat,lng» дальше SEEN_GEO_KM от точки. Нет или не разобрать — False."""
    try:
        a, b = (float(v) for v in str(geo).split(","))
    except ValueError:
        return False
    return haversine_km(a, b, lat, lng) > SEEN_GEO_KM


def done_row_debug(row, unit, units):
    """v3.264: /api/done-debug?unit=… без target — то же, что считает расчёт строки Флота по её сохранённым отметкам:
    по каждой точке — ручная отметка, запомненная ✓, «закрыта порядком» (gated), нижняя граница по времени, итог.
    Только чтение."""
    pts = [str(row.get("target") or "").strip()] + [str((x or {}).get("target") or "").strip() for x in (row.get("extra") or [])][:11]
    d = row.get("done") or {}
    by = row.get("doneBy") or {}
    g = lambda m, k: m.get(str(k), m.get(k)) if isinstance(m, dict) else None
    manual = [(g(d, i) if g(d, i) in (True, False) else None) for i in range(len(pts))]
    seen = [((row.get("doneSeen") or {}).get(t) if t else None) for t in pts]
    seen_arr = [((row.get("doneArr") or {}).get(t) if t else None) for t in pts]
    click = [((g(by, i) or {}).get("eu") if g(d, i) is True and isinstance(g(by, i), dict) else None) for i in range(len(pts))]
    trace = []
    lo = [row.get("lo")] + [(x or {}).get("lo") for x in (row.get("extra") or [])][:11]
    geo = [((row.get("doneGeo") or {}).get(t) if t else None) for t in pts]
    out = points_done(pts, manual, unit, units, seen, seen_arr, click, trace, lo, geo)
    for tr, o in zip(trace, out):
        tr["result"] = {k: o.get(k) for k in ("done", "auto", "at", "arr", "by", "kept", "gated", "stood_later", "zone", "msrc") if k in o}
    return {"row_id": row.get("id"), "number": unit.get("number"), "points": trace,
            "raw": {"done": row.get("done"), "doneSeen": row.get("doneSeen"), "doneArr": row.get("doneArr"), "doneBy": row.get("doneBy")}}


def site_arrival(unit):
    """v3.82: трак стоит на объекте точки — время ПРИЕЗДА «dd/mm HH:MM»: начало текущей стоянки из истории Mapon
    (стоянка «сейчас» рядом с траком), запасной вариант — «сейчас минус длительность состояния». Нет данных — None."""
    import time
    try:
        for st in recent_stops(unit.get("unit_id")) or []:
            if (st.get("now") and st.get("start") and st.get("lat") is not None
                    and haversine_km(unit["lat"], unit["lng"], st["lat"], st["lng"]) <= 0.5):
                return ts_west(st["start"]).strftime("%d/%m %H:%M")
    except Exception:
        pass
    try:
        dur = float((unit.get("state") or {}).get("duration") or 0)
        if dur > 0:
            return ts_west(time.time() - dur).strftime("%d/%m %H:%M")
    except Exception:
        pass
    return None


def done_debug(tstr, unit, units):
    """v3.98: что видит авто-✓ для одной точки — для отладки, только чтение (в Флот ничего не пишет).
    -> разрешённая точка, зона или радиус, «уехал», стоянки с расстояниями и итог _auto_done.
    Ошибки разрешения и стоянок не глотаются: попадают в rep["errors"]."""
    rep = {"target": tstr, "number": unit.get("number"), "unit_id": unit.get("unit_id"),
           "truck": [unit.get("lat"), unit.get("lng")], "errors": []}
    try:
        t = resolve_fleet_target(tstr, units, unit)
    except Exception as e:
        rep["errors"].append(f"resolve: {type(e).__name__}: {e}")
        return rep
    lat, lng = t.get("lat"), t.get("lng")
    rep["point"] = [lat, lng]
    rep["by"] = "машина" if t.get("target_is_truck") else ("адресная база" if t.get("target_address") else "геокод")
    if lat is None or unit.get("lat") is None:
        rep["errors"].append("нет координат точки или машины")
        return rep
    if t.get("target_is_truck"):
        rep["errors"].append("точка — машина: по истории не проверяется")
        return rep
    obj = target_object(lat, lng)
    rep["zone"] = obj["name"] if obj else None
    if obj:
        left_km = poly_dist_km(unit["lat"], unit["lng"], obj["poly"])
        near_fn = lambda a, b: _near_point(a, b, lat, lng, obj)
        near_lim, left_lim = DONE_RADIUS_KM, DONE_LEFT_ZONE_KM
    else:
        left_km = haversine_km(unit["lat"], unit["lng"], lat, lng)
        near_fn = lambda a, b: haversine_km(a, b, lat, lng)
        near_lim, left_lim = DONE_RADIUS_KM, DONE_LEFT_KM
    rep.update(left_km=round(left_km, 3), left_need_km=left_lim, left_ok=left_km > left_lim,
               near_limit_km=near_lim)
    try:
        stops = recent_stops(unit.get("unit_id")) or []
    except Exception as e:
        rep["errors"].append(f"stops: {type(e).__name__}: {e}")
        stops = []
    rep["stops"] = []
    for st in stops:
        row = {"start": ts_west(st["start"]).strftime("%d/%m %H:%M"), "now": bool(st.get("now")),
               "address": st.get("address")}
        if st.get("end"):
            row["end"] = ts_west(st["end"]).strftime("%d/%m %H:%M")
        if st.get("lat") is not None:
            row["dist_km"] = round(haversine_km(st["lat"], st["lng"], lat, lng), 3)
            if obj:
                row["zone_km"] = round(poly_dist_km(st["lat"], st["lng"], obj["poly"]), 3)
            row["in"] = bool(near_fn(st["lat"], st["lng"]) and not st.get("now"))
        rep["stops"].append(row)
    auto_at, auto_arr, zone = _auto_done(tstr, t, lat, lng, unit, [stops])
    rep["auto"] = {"end": ts_west(auto_at).strftime("%d/%m %H:%M") if auto_at else None,
                   "arr": ts_west(auto_arr).strftime("%d/%m %H:%M") if auto_arr else None,
                   "zone": zone}
    return rep


MANUAL_DONE_RADIUS_KM = 0.1   # v3.172: ручная ✓ — время берём из ближайшей стоянки Mapon не дальше 100 м от точки
_CLICK_RE = None


def _manual_done_stop(unit, stops_box, lat, lng):
    """v3.172: стоянка Mapon (закончившаяся) ближайшая к точке в радиусе 100 м -> (конец, начало|None) или None.
    При равном расстоянии — более поздняя. Стоянка «сейчас» (трак ещё стоит) не берётся: отъезда нет."""
    if lat is None or lng is None or not unit.get("unit_id"):
        return None
    if stops_box[0] is None:
        stops_box[0] = recent_stops(unit.get("unit_id")) or []
    best = None
    for st in stops_box[0]:
        if st.get("now") or st.get("lat") is None or not st.get("end"):
            continue
        d = haversine_km(st["lat"], st["lng"], lat, lng)
        if d > MANUAL_DONE_RADIUS_KM:
            continue
        key = (d, -float(st["end"]))
        if best is None or key < best[0]:
            best = (key, st)
    return (best[1]["end"], best[1].get("start")) if best else None


def _click_time(click, i):
    """v3.172: время нажатия ✓ из строки трипа («dd/mm HH:MM», по Берлину, как остальные времена) или None."""
    import re
    global _CLICK_RE
    if _CLICK_RE is None:
        _CLICK_RE = re.compile(r"\d{2}/\d{2} \d{2}:\d{2}")
    v = click[i] if click and i < len(click) else None
    return v if isinstance(v, str) and _CLICK_RE.fullmatch(v) else None


def _parse_west_ts(v):
    """v3.200: «dd/mm HH:MM» (местное время ts_west) -> ts или None. Год — текущий (если дата далеко в будущем — прошлый)."""
    import time, calendar
    from datetime import datetime, timezone
    try:
        now = time.time()
        y0 = datetime.fromtimestamp(now, timezone.utc).year
        for y in (y0, y0 - 1):
            d = datetime.strptime(f"{y} {v}", "%Y %d/%m %H:%M")   # v3.454: год в разборе явно (без года — устаревший режим strptime)
            naive = calendar.timegm(d.timetuple())
            off = (ts_west(naive).replace(tzinfo=None) - datetime.fromtimestamp(naive, timezone.utc).replace(tzinfo=None)).total_seconds()
            ts = naive - off
            if ts <= now + 86400:
                return ts
    except Exception as e:
        warn("points:parse_west_ts", e)
    return None


# v3.515 (NV-8372): соседние погрузки проходят не в порядке строки — ② 23/12, ① 24/12
NEAR_LOAD_KM = 100            # «соседние»: обе точки L и не дальше 100 км друг от друга
NEAR_LOAD_SEC = 48 * 3600     # насколько раньше отъезда с прошлой точки может быть визит на такую погрузку


def points_done(pts, manual, unit, units, seen=None, seen_arr=None, click=None, trace=None, lo=None, seen_geo=None):
    """pts — строки точек (① + следующие), manual — [True/False/None] ручные отметки,
    seen — [время|None] уже запомненные в строке авто-✓ (v3.17: не теряются, когда стоянка
    уходит из окна истории Mapon); seen_arr — [время приезда|None] к ним (v3.57).
    -> список {done, auto, at, arr}: пройдена ли точка (ручная отметка важнее автоматической);
    at — отъезд, arr — приезд на точку (v3.57; у проезда по треку приезда нет — None).
    v3.29: у точки есть зона Mapon — стоянка внутри зоны, «уехал» = вышел из зоны;
    пройдена следующая — пройдены и все предыдущие (by — номер точки, по которой поставлен ✓, без времени)."""
    seen = seen or []
    lo = lo or []
    prev_load = None      # координаты последней пройденной точки, если это погрузка
    out = []
    stops_box = [None]    # стоянки из Mapon — один раз на вызов, лениво
    floor = None          # v3.200: ts отъезда с последней пройденной точки — раньше этого стоянки не считаем
    # v3.210: авто-✓ и запомненная ✓ у точки i > 0 — только когда в трипе уже есть пройденная точка (есть нижняя граница):
    # иначе это проезд прошлого груза (OS-2602). Дальше — как раньше (v3.29: пропущенную точку закрывает следующая).
    # Ручная ✓ на точке k снимает запрет для всех точек до k
    last_manual = max((i for i, v in enumerate(manual[:len(pts)]) if v is True), default=-1)
    any_done = False      # в трипе уже есть пройденная точка
    for i, tstr in enumerate(pts):
        m = manual[i] if i < len(manual) else None
        floor_in, any_in = floor, any_done      # для trace (done-debug по строке)
        # v3.236: ещё и когда раньше есть непройденная точка — стоянка на ⑤ не закрывает открытую ④ (OI-2078)
        # (точки раньше ручной ✓ закроет каскад v3.29 — их не считаем, кроме ручного «не пройдена»)
        prev_open = next((k for k in range(i) if pts[k] and not out[k]["done"]
                          and not (k < last_manual and out[k]["manual"] is not False)), None)
        gated = i > 0 and i > last_manual and (not any_done or prev_open is not None)
        info = {"done": False, "auto": False, "at": None, "manual": m}
        if gated:
            info["gated"] = True      # фронт не хранит запомненную ✓ такой точки (keepDoneSeen)
        auto_at = None
        t, lat, lng = None, None, None
        if tstr:
            try:
                t = resolve_fleet_target(tstr, units, unit)
                lat, lng = t.get("lat"), t.get("lng")
                if lat is not None:       # v1.80: код региона и у пройденной точки
                    info["badge"], info["badge_hint"] = target_badge_info(tstr, lat, lng, t.get("target_address"))
                    info["chain_geo"] = chain_geo(lat, lng, info["badge"])   # v3.226
                    info["cc"] = _country_at(lat, lng)   # v3.143: страна точки — для местного времени ✓
                    if is_gps_text(tstr) and not t.get("target_address") and not t.get("target_is_truck"):
                        try:                              # v3.263: объект Mapon у точки по ГПС (ошибка — просто без названия)
                            _on = (object_at(lat, lng) or {}).get("name")
                            if _on:
                                info["obj"] = _on
                        except Exception as _e:
                            warn("points:obj", _e)
            except Exception as e:
                warn("points:resolve", e)   # v3.98: раньше молча — точка «не пройдена» без следа
                t = None
        seen_at = seen[i] if i < len(seen) and isinstance(seen[i], str) and seen[i] else None
        seen_bad = False
        if lat is not None and not (t or {}).get("target_is_truck"):
            info["pt"] = f"{lat:.5f},{lng:.5f}"    # v3.527: где точка — запоминается вместе с ✓
            if seen_at and seen_geo and i < len(seen_geo) and _geo_far(seen_geo[i], lat, lng):
                seen_at, seen_bad = None, True     # ✓ поставлена по другой точке — не переносим
                info["seen_bad"] = True
        is_load = i < len(lo) and lo[i] == "L" and lat is not None and not (t or {}).get("target_is_truck")
        since = floor
        if floor and is_load and prev_load and haversine_km(prev_load[0], prev_load[1], lat, lng) <= NEAR_LOAD_KM:
            since = floor - NEAR_LOAD_SEC
        if seen_at and floor:       # v3.453: запомненная ✓ старше отъезда с предыдущей пройденной точки — прошлый груз (OS-3302, граница 04/12 при ① 08/12)
            _sf = _parse_west_ts(seen_at)
            if _sf and _sf < since:
                seen_at = None
        seen_arr_at = None
        if not seen_bad and seen_arr and i < len(seen_arr) and isinstance(seen_arr[i], str) and seen_arr[i]:
            seen_arr_at = seen_arr[i]
        auto_arr = None      # v3.57: приезд на точку — начало стоянки, которая дала ✓
        if t is not None and m is None and seen_at is None and not gated and unit.get("lat") is not None:
            auto_at, auto_arr, zone = _auto_done(tstr, t, lat, lng, unit, stops_box, since)
            if zone:
                info["zone"] = zone
        if gated and any_done and prev_open is not None and m is None and t is not None and unit.get("lat") is not None \
                and "stood_later" not in out[prev_open]:
            try:        # v3.236: после открытой точки уже была стоянка на этой — подсказка «отметьте ✓ вручную, если проехали»
                ev = seen_at or _auto_done(tstr, t, lat, lng, unit, stops_box, since)[0]
                if ev:
                    out[prev_open]["stood_later"] = i
            except Exception as e:
                warn("points:stood_later", e)
        if m is True:
            info["done"] = True
            # v3.172: время ручной ✓ — отъезд с ближайшей стоянки Mapon в 100 м, иначе время нажатия (msrc: mapon / click).
            # Это не авто-✓ (auto остаётся False): в «запомненные» авто-отметки строки не попадает
            try:
                stop = None
                if t is not None and not t.get("target_is_truck"):
                    stop = _manual_done_stop(unit, stops_box, lat, lng)
                if stop:
                    info.update(at=ts_west(stop[0]).strftime("%d/%m %H:%M"), msrc="mapon",
                                arr=ts_west(stop[1]).strftime("%d/%m %H:%M") if stop[1] else None)
                else:
                    ct = _click_time(click, i)
                    if ct:
                        info.update(at=ct, msrc="click")
            except Exception as e:
                warn("points:manual_done", e)
                ct = _click_time(click, i)
                if ct:
                    info.update(at=ct, msrc="click")
        elif m is None and seen_at and not gated:
            info.update(done=True, auto=True, at=seen_at, kept=True, arr=seen_arr_at)
        elif m is None and auto_at:
            info.update(done=True, auto=True,
                        at=ts_west(auto_at).strftime("%d/%m %H:%M"),
                        arr=ts_west(auto_arr).strftime("%d/%m %H:%M") if auto_arr else None)
        if info["done"]:      # v3.200: граница для следующих точек
            # v3.266 (OM-6749): время нажатия ручной ✓ (msrc=click) — не отъезд: отметили позже, чем трак проехал дальше;
            # нижней границей его не берём, иначе точки, пройденные до нажатия, уже не поймать. Остаётся граница прошлой точки
            f = auto_at or (None if info.get("msrc") == "click" else _parse_west_ts(info.get("at")))
            if f and (floor is None or f > floor):
                floor = f
        if info["done"]:
            any_done = True
            prev_load = (lat, lng) if is_load else None
        if trace is not None:     # v3.264: done-debug по строке — почему у точки есть / нет ✓
            trace.append({"i": i, "target": tstr, "manual": m, "seen": seen_at, "gated": bool(gated), "prev_open": prev_open,
                          "last_manual": last_manual, "any_done_before": any_in, "since": floor_in,
                          "since_loc": ts_west(floor_in).strftime("%d/%m %H:%M") if floor_in else None,
                          "auto_at": auto_at, "resolved": t is not None and lat is not None,
                          "is_truck_point": bool(t and t.get("target_is_truck")), "done": info["done"]})
        out.append(info)
    # v3.29: пройдена следующая точка — значит, пройдены и предыдущие (ручное «не пройдена» не трогаем)
    last = max((i for i, x in enumerate(out) if x["done"]), default=-1)
    for i in range(last):
        x = out[i]
        if not x["done"] and x["manual"] is not False and pts[i]:
            x.update(done=True, auto=True, at=None, by=last)
    return out


SEEN_GEO_KM = 1.0          # v3.527: запомненная ✓ держится, пока точка не уехала дальше
ON_TARGET_OBJ_KM = 0.5      # объект Mapon относится к таргету, если таргет внутри или центр ближе 500 м


STRICT_EDGE_KM = 0.025     # v3.300: подстановка имени объекта по введённому GPS — внутри зоны или не дальше 25 м от края
ON_TARGET_EDGE_KM = 0.3     # v3.29: …или край зоны ближе 300 м (длинные зоны: границы, порты, терминалы)


ON_TARGET_RADIUS_KM = 0.3   # без объекта — трак в радиусе 300 м от точки таргета
ON_TARGET_ZONE_KM = 0.12    # v3.447: трак «на точке» — внутри зоны Mapon таргета или не дальше 120 м от её края (было: только полигон)


DONE_IN_ZONE_KM = 0.1       # v3.29: стоянка «в зоне» — внутри полигона или не дальше 100 м (шум GPS)


DONE_LEFT_ZONE_KM = 0.5     # v3.29: «уехал» — дальше 500 м от зоны


def target_object(glat, glng, strict=False):
    """v3.29: объект Mapon, связанный с точкой (glat, glng): точка внутри полигона, край ближе ON_TARGET_EDGE_KM
    или центр ближе ON_TARGET_OBJ_KM; из нескольких — ближайший. -> объект или None."""
    best = None
    for o in mapon_objects():
        b = o["bbox"]
        if not (b[0] - 0.01 <= glat <= b[1] + 0.01 and b[2] - 0.02 <= glng <= b[3] + 0.02):
            continue
        edge = poly_dist_km(glat, glng, o["poly"])
        center = haversine_km(glat, glng, o["c"][0], o["c"][1])
        if strict:   # v3.300: GPS, введённый вручную — только внутри зоны или у самого края (склады рядом друг с другом)
            if edge > STRICT_EDGE_KM:
                continue
            d = edge
        elif edge <= ON_TARGET_EDGE_KM or center <= ON_TARGET_OBJ_KM:
            d = min(edge, center)
        else:
            continue
        if best is None or d < best[0]:
            best = (d, o)
    return best[1] if best else None


def object_at(lat, lng, strict=False):
    """v3.231: объект Mapon у точки (для карточки адреса) -> {"name", "group"} или None; правило то же, что у target_object."""
    o = target_object(lat, lng, strict)
    if not o:
        return None
    return {"name": o["name"], "group": mapon_group_names().get(o.get("gid") or "", "")}


def on_target(tlat, tlng, glat, glng):
    """Трак (tlat,tlng) у таргета (glat,glng)? По полигону объекта Mapon, связанного с таргетом,
    иначе по радиусу. -> {"how": "object"|"radius", "name": ...} или None."""
    o = target_object(glat, glng)
    if o:
        b = o["bbox"]
        near_box = b[0] - 0.002 <= tlat <= b[1] + 0.002 and b[2] - 0.003 <= tlng <= b[3] + 0.003
        # v3.447: в полигоне или у его края (ON_TARGET_ZONE_KM) — машина на границе зоны тоже «на точке» (OI-4307)
        if near_box and (poly_dist_km(tlat, tlng, o["poly"]) <= ON_TARGET_ZONE_KM or haversine_km(tlat, tlng, glat, glng) <= 0.1):
            return {"how": "object", "name": o["name"]}
        return None
    if haversine_km(tlat, tlng, glat, glng) <= ON_TARGET_RADIUS_KM:
        return {"how": "radius", "name": ""}
    return None
