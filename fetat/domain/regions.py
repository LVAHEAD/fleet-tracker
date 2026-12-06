"""Коды регионов (ESxx, NO01…): справочник, страна по коду, ближайший код, страна точки."""
import json
import math
import os

from fetat.config import DATA_DIR
from fetat.utils.geo import haversine_km


with open(os.path.join(DATA_DIR, "region_codes.json"), encoding="utf-8") as _f:
    REGION_CODES = json.load(_f)


# v1.37: страны, где мы реально ездим (погрузки/выгрузки + транзит) — для
# фильтра "Запретов" и проверки подозрительного геокодинга
OUR_COUNTRIES = {"ES", "PT", "FR", "BE", "LU", "NL", "DE", "DK", "SE", "NO",
                 "FI", "EE", "LV", "LT", "PL", "IT", "AT",
                 "HU", "CZ", "SK", "SI", "HR", "RO", "BG"}   # 17.10: + транзит / Балканы (решено Владимиром)


# v1.27: дополнительные коды из GeoNames (data/region_codes_geonames.json, строится
# скриптом tools/build_region_codes.py). Добавляются только коды, которых нет в
# GPS_Codes.xlsx — ваши коды главнее. Нет файла — работаем как раньше.
def _load_geonames_codes():
    import json as _json
    path = os.path.join(DATA_DIR, "region_codes_geonames.json")
    try:
        with open(path, encoding="utf-8") as f:
            extra = _json.load(f).get("codes", {})
    except (OSError, ValueError):
        return 0
    added = 0
    for code, v in extra.items():
        code = code.upper()
        if code not in REGION_CODES and "lat" in v and "lng" in v:
            REGION_CODES[code] = {"lat": v["lat"], "lng": v["lng"], "place": v.get("place", ""), "src": "geonames"}
            added += 1
    return added


GEONAMES_CODES_ADDED = _load_geonames_codes()


def get_region_country(code_str):
    """Возвращает код страны (первые 2 буквы), если строка — известный код региона."""
    key = (code_str or "").strip().upper().replace(" ", "")
    return key[:2] if key in REGION_CODES else None


# v3.441: сетка 1° × 1° по кодам регионов — ближайший код ищется по соседним клеткам, а не перебором всех ~2000
# (профиль v3.440: перебор давал ~4 с CPU на 8 строк). Результат тот же: при равном расстоянии — первый код
# в порядке справочника (индекс), как у прежнего перебора; кольца расширяются, пока дальние клетки не могут быть ближе.
_grid = None
_EARTH_KM = 6371.0


def _region_grid():
    global _grid
    if _grid is None:
        g = {}
        for i, (code, v) in enumerate(REGION_CODES.items()):
            g.setdefault((math.floor(v["lat"]), math.floor(v["lng"])), []).append((i, code, v["lat"], v["lng"]))
        _grid = g
    return _grid


def _ring(ci, cj, r):
    if r == 0:
        yield ci, cj
        return
    for dj in range(-r, r + 1):
        yield ci - r, cj + dj
        yield ci + r, cj + dj
    for di in range(-r + 1, r):
        yield ci + di, cj - r
        yield ci + di, cj + r


def _nearest(lat, lng, keep, dist, bound, max_ring=60):
    """Ближайший код из сетки: keep(code) — фильтр, dist(la, ln) — расстояние, bound(r) — нижняя граница расстояния
    до кодов в клетках дальше кольца r. -> (code, d) или (None, inf). Больше max_ring колец — полный перебор."""
    g = _region_grid()
    ci, cj = math.floor(lat), math.floor(lng)
    best = (float("inf"), -1, None)
    for r in range(max_ring + 1):
        for cell in _ring(ci, cj, r):
            for i, code, la, ln in g.get(cell, ()):
                if keep(code):
                    d = dist(la, ln)
                    if (d, i) < best[:2]:
                        best = (d, i, code)
        if best[2] is not None and bound(r) > best[0]:
            return best[2], best[0]
    for i, (code, v) in enumerate(REGION_CODES.items()):   # редкий случай: подходящих кодов рядом нет
        if keep(code):
            d = dist(v["lat"], v["lng"])
            if (d, i) < best[:2]:
                best = (d, i, code)
    return best[2], best[0]


def _hav_bound(lat):
    """Нижняя граница haversine (км) до клеток дальше кольца r: |Δφ| ≥ r° или |Δλ| ≥ r° (широта не выше |lat| + r + 1)."""
    def b(r):
        if r <= 0:
            return 0.0
        by_lat = _EARTH_KM * math.radians(r)
        cmax = math.cos(math.radians(min(89.9, abs(lat) + r + 1)))
        by_lng = 2 * _EARTH_KM * math.asin(min(1.0, cmax * math.sin(math.radians(min(r, 180)) / 2)))
        return min(by_lat, by_lng)
    return b


def nearest_region_code(lat, lng, country=None):
    """Ближайший код региона из REGION_CODES по прямой: (code, dist_km).
    Нужен, чтобы узнать страну точки, заданной GPS/городом/машиной, — по ней
    выбираются правила маршрутов. Для стран без кодов в справочнике (AT, CH,
    LU, HU...) вернётся код соседней страны.
    v3.285: country (ES, FR…) — страна точки известна (адресная база): ищем среди кодов этой страны, иначе у границы
    (La Jonquera → FR66 вместо ES17) выигрывает центр соседнего региона. Нет кодов этой страны — как без country."""
    cc = (country or "").strip().upper()[:2]
    best_code, best_d = _nearest(lat, lng, (lambda c: c[:2] == cc) if cc else (lambda c: True),
                                 lambda la, ln: haversine_km(lat, lng, la, ln), _hav_bound(lat))
    if best_code is None and cc:
        return nearest_region_code(lat, lng)
    return best_code, best_d


BORDER_NEAR_KM = 60.0   # v3.286: центр зоны другой страны не дальше чем на столько дальше ближайшего — точка «у границы»


def nearest_region_code_geo(lat, lng, country=None):
    """v3.286: как nearest_region_code, но для точки без адреса (страна неизвестна) у границы страну берём по координате
    (обратный геокодинг, кеш): иначе выигрывает центр соседней страны. Вдали от границы запросов нет."""
    code, d = nearest_region_code(lat, lng, country)
    if country or not code:
        return code, d
    oc, other = _nearest(lat, lng, lambda c: c[:2] != code[:2], lambda la, ln: haversine_km(lat, lng, la, ln), _hav_bound(lat))
    if oc is None or other - d > BORDER_NEAR_KM:
        return code, d
    try:
        from fetat.clients.geocode import country_at
        cc = country_at(lat, lng)
    except Exception:
        cc = None
    if cc and cc != code[:2]:
        return nearest_region_code(lat, lng, cc)
    return code, d


_cc_points = None


def _country_at(lat, lng):
    """Страна точки — по ближайшему коду региона (быстрая плоская метрика)."""
    k = math.cos(math.radians(lat))
    code, _d = _nearest(lat, lng, lambda c: True, lambda la, ln: (la - lat) ** 2 + ((ln - lng) * k) ** 2,
                        lambda r: (max(0, r) * k) ** 2)   # v3.441: сетка вместо перебора; метрика прежняя
    return code[:2] if code else None
