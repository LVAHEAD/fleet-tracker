"""Принудительные маршруты: Италия ↔ Германия через Инсбрук, паромы на Норвегию/Швецию,
v3.26 — Италия ↔ Бенелюкс и восток Франции в обход Швейцарии (Инсбрук / Монблан / Фрежюс),
v3.29 — коридор Инсбрук выходит из Тироля только через Куфштайн (не Фернпасс / Арльберг)."""


from fetat.domain.regions import _country_at, get_region_country
from fetat.utils.geo import haversine_km


INNSBRUCK = (47.2692, 11.4041)


# v3.29: выезд из Тироля в Германию — через Куфштайн: заправка на A12 у Куфштайна (наша, есть в Mapon)
KUFSTEIN = (47.56638, 12.15587)


# v3.29: коридор Инсбрук по ходу из Италии на север; в Италию — в обратном порядке
VIA_INNSBRUCK = (INNSBRUCK, KUFSTEIN)


# v3.26: туннели во Францию — точка в середине туннеля (Google притягивает её к дороге в туннеле)
MONT_BLANC = (45.854, 6.914)


FREJUS = (45.1365, 6.6855)


# v3.84: Монблан — после туннеля Google ехал к Бенелюксу кратчайшим путём через Женеву и Базель, т. е. по Швейцарии.
# Точки привязки во Франции держат маршрут: туннель → Анси (A40 / A410, мимо Женевы) → Бур-ан-Брес (дальше A6 / A31 / A36).
ANNECY = (45.899, 6.129)


BOURG_EN_BRESSE = (46.2056, 5.2256)


FRANCE_ANCHORS = {"Монблан": (ANNECY, BOURG_EN_BRESSE)}     # после туннеля по ходу из Италии; в Италию — в обратном порядке


# v3.26: обход Швейцарии — коридоры и правило «впритык» (два лучших ближе этой доли — решает Google)
SWISS_BYPASS = (("Инсбрук", VIA_INNSBRUCK), ("Монблан", (MONT_BLANC,)), ("Фрежюс", (FREJUS,)))


CORRIDOR_TIE = 0.05


BENELUX = {"BE", "NL", "LU"}


PUTTGARDEN = (54.5008, 11.2158)


RODBY = (54.6559, 11.3600)


ROSTOCK_FERRY = (54.1766, 12.0894)   # Warnemünde, паромный терминал у Ростока

ROSTOCK_EAST_LNG = 11.8   # v3.160 / v3.187: точка восточнее этой долготы (≈ 19 км западнее терминала Варнемюнде, 12.09) — паром через Росток


GEDSER = (54.5730, 11.9250)


HELSINGOR = (56.0360, 12.6136)


HELSINGBORG = (56.0465, 12.6945)


BENELUX_FR = {"BE", "NL", "LU", "FR"}


ES_PT = {"ES", "PT"}


SCANDI = {"NO", "SE"}


def innsbruck_corridor(to_italy):
    """v3.29: точки коридора Инсбрук по ходу: из Италии — Инсбрук → Куфштайн, в Италию — Куфштайн → Инсбрук."""
    return [KUFSTEIN, INNSBRUCK] if to_italy else [INNSBRUCK, KUFSTEIN]


def _ferry_pair_for_country(other_country, other_lat, other_lng):
    """Южная пара паромных портов (материк -> Дания) для страны other_country."""
    if other_country == "IT":
        return (ROSTOCK_FERRY, GEDSER)
    if other_country in ES_PT or other_country in BENELUX_FR:
        return (PUTTGARDEN, RODBY)
    if other_country == "DE":
        # v3.160 (решено 19.10, Владимир): из Германии всегда Путтгарден, Росток — только если машина явно восточнее Ростока
        return (ROSTOCK_FERRY, GEDSER) if other_lng is not None and other_lng >= ROSTOCK_EAST_LNG else (PUTTGARDEN, RODBY)
    return None


def in_zealand_zone(lat, lng):
    """v3.83: Дания восточнее Большого Бельта — Зеландия, Лолланн, Фальстер, Мён (не Ютландия и Фюн, не Борнхольм).
    Туда с материка только паромами (Путтгарден — Рёдбю / Росток — Гедсер), не по мосту через Ютландию."""
    if lat is None or lng is None or not (54.5 <= lat <= 56.2):
        return False
    return 11.0 <= lng <= 12.8 or (lat >= 55.6 and 10.8 <= lng < 11.0)   # второе — Кальдборг и Рёснес


def _swiss_risk(country, lat, lng):
    """v3.26: точка, куда из Италии Google может повести через Швейцарию: Бенелюкс и восток / северо-восток
    Франции (Эльзас, Лотарингия, Франш-Конте). Юг Франции (через Вентимилью) и запад — нет."""
    if country in BENELUX:
        return True
    return country == "FR" and lat is not None and lng is not None and lat > 46.5 and lng > 4.5


def swiss_bypass_candidates(from_country, from_lat, from_lng, to_country, to_lat, to_lng):
    """v3.26: Италия ↔ Бенелюкс / восток Франции — коридоры в обход Швейцарии по длине по прямой
    (откуда → точка коридора → куда), короткий первым: [(имя, [точка]), ...], или None, если правило не про эту пару."""
    if from_country == "IT" and _swiss_risk(to_country, to_lat, to_lng):
        to_italy = False
    elif to_country == "IT" and _swiss_risk(from_country, from_lat, from_lng):
        to_italy = True
    else:
        return None
    est = []
    for name, pts in SWISS_BYPASS:
        pts = list(reversed(pts)) if to_italy else list(pts)
        chain = [(from_lat, from_lng)] + pts + [(to_lat, to_lng)]
        km = sum(haversine_km(a[0], a[1], b[0], b[1]) for a, b in zip(chain, chain[1:]))   # выбор коридора — по самому туннелю
        anchors = list(FRANCE_ANCHORS.get(name, ()))        # v3.84: точки привязки во Франции — только в маршрут
        if anchors:
            pts = list(reversed(anchors)) + pts if to_italy else pts + anchors
        est.append((km, name, pts))
    est.sort(key=lambda x: x[0])
    return [(name, pts, round(km)) for km, name, pts in est]


def corridor_is_tie(cands):
    """v3.26: два лучших коридора по прямой ближе CORRIDOR_TIE — по прямой не различить, решает Google."""
    return bool(cands) and len(cands) > 1 and cands[1][2] - cands[0][2] <= cands[0][2] * CORRIDOR_TIE


# v3.525 (решение Владимира 28.12): JYLHA (Любек) ↔ DELTA FLEISCH — через Bad Segeberg (B206, A7). Google строит план как
# для легковой, местными дорогами через Bad Oldesloe (72 км против 92 у машины)
JYLHA = (53.8995, 10.8063)
DELTA_FLEISCH = (53.7379, 9.9844)
BAD_SEGEBERG = (53.933, 10.27)      # на B206, из трека NV-8372 27.12
PAIR_KM = 3.0


def _segeberg_pair(a_lat, a_lng, b_lat, b_lng):
    def near(lat, lng, p):
        return lat is not None and lng is not None and haversine_km(lat, lng, p[0], p[1]) <= PAIR_KM
    return any(near(a_lat, a_lng, x) and near(b_lat, b_lng, y) for x, y in ((JYLHA, DELTA_FLEISCH), (DELTA_FLEISCH, JYLHA)))


def waypoints_label(waypoints):
    """v3.26: подпись правила для отрезка: «через Монблан», «паромы», «через Инсбрук» — для разбивки From → To."""
    wps = [tuple(p) for p in (waypoints or [])]
    if not wps:
        return ""
    if set(wps) == set(VIA_INNSBRUCK) or wps == [INNSBRUCK]:
        return "через Инсбрук"
    if MONT_BLANC in wps:                      # v3.84: Монблан — туннель + точки привязки во Франции
        return "через Монблан"
    if wps == [FREJUS]:
        return "через Фрежюс"
    if wps == [KUFSTEIN]:
        return "через Куфштайн"
    if wps == [BAD_SEGEBERG]:
        return "через Bad Segeberg"
    return "паромы"


def pick_waypoints(from_str, from_lat, from_lng, to_str, to_lat, to_lng):
    """Старый интерфейс (страна только из кода региона) — оставлен для совместимости."""
    return pick_waypoints_by_country(
        get_region_country(from_str), from_lat, from_lng,
        get_region_country(to_str), to_lat, to_lng,
    )


def _pick_waypoints_base(from_country, from_lat, from_lng, to_country, to_lat, to_lng):
    """Возвращает список [(lat,lng), ...] промежуточных точек по известным правилам
    для пары стран, или None, если ни одно правило не подходит."""
    if not from_country or not to_country:
        return None

    # Италия <-> Германия: всегда через Австрию (Инсбрук), v3.29 — выезд на Куфштайн
    if {from_country, to_country} == {"IT", "DE"}:
        return innsbruck_corridor(to_italy=(to_country == "IT"))

    # v3.26: Италия <-> Бенелюкс / восток Франции — в обход Швейцарии, самый короткий коридор по прямой
    # (если два лучших впритык — services.corridors спрашивает Google, см. resolve_waypoints)
    cands = swiss_bypass_candidates(from_country, from_lat, from_lng, to_country, to_lat, to_lng)
    if cands:
        return cands[0][1]

    # v2.03: трак уже в Дании (после Рёдбю/Гедсера) — на Норвегию/Швецию только через Хельсингёр–Хельсингборг
    if from_country == "DK" and to_country in SCANDI:
        return [HELSINGOR, HELSINGBORG]
    if from_country in SCANDI and to_country == "DK":
        return [HELSINGBORG, HELSINGOR]

    # Паромы на/из Норвегии-Швеции
    if from_country in SCANDI and to_country not in SCANDI:
        pair = _ferry_pair_for_country(to_country, to_lat, to_lng)
        if pair:
            south_port, dk_port = pair
            # едем с севера на юг — сначала датская сторона паромов, потом материковая
            return [HELSINGBORG, HELSINGOR, dk_port, south_port]
    elif to_country in SCANDI and from_country not in SCANDI:
        pair = _ferry_pair_for_country(from_country, from_lat, from_lng)
        if pair:
            south_port, dk_port = pair
            # едем с юга на север
            return [south_port, dk_port, HELSINGOR, HELSINGBORG]


    # v3.83: материк <-> Дания восточнее Большого Бельта (Зеландия, Лолланн, Фальстер) — только паромами
    if to_country == "DK" and from_country not in SCANDI | {"DK"} and in_zealand_zone(to_lat, to_lng):
        pair = _ferry_pair_for_country(from_country, from_lat, from_lng)
        if pair:
            return [pair[0], pair[1]]          # материковый порт -> датский порт
    if from_country == "DK" and to_country not in SCANDI | {"DK"} and in_zealand_zone(from_lat, from_lng):
        pair = _ferry_pair_for_country(to_country, to_lat, to_lng)
        if pair:
            return [pair[1], pair[0]]          # датский порт -> материковый порт

    return None


def in_tyrol(lat, lng):
    """v3.325: Тироль (долина Инна, Фернпасс, Бреннер) — прямоугольник вокруг Инсбрука."""
    return lat is not None and lng is not None and 46.9 <= lat <= 47.65 and 10.5 <= lng <= 12.3


def pick_waypoints_by_country(from_country, from_lat, from_lng, to_country, to_lat, to_lng):
    """Точки маршрута по правилам; сначала — пары точек с заданной дорогой; v3.325: отрезок между Тиролем и севером (Германия, Бенелюкс, Скандинавия,
    Балтика…) — всегда через Куфштайн, а не Фернпасс / Арльберг (грузовые там не ездят)."""
    if _segeberg_pair(from_lat, from_lng, to_lat, to_lng):
        return [BAD_SEGEBERG]
    wp = _pick_waypoints_base(from_country, from_lat, from_lng, to_country, to_lat, to_lng)
    try:
        a, b = in_tyrol(from_lat, from_lng), in_tyrol(to_lat, to_lng)
        if a != b:
            o_lat, o_cc = (to_lat, to_country) if a else (from_lat, from_country)
            if o_lat is not None and o_lat > 48.0 and o_cc not in ("IT", "AT", "CH", "LI") \
                    and not any(tuple(p) == KUFSTEIN for p in (wp or [])):
                wp = ([KUFSTEIN] + list(wp or [])) if a else (list(wp or []) + [KUFSTEIN])
    except Exception:
        pass
    return wp



def fleet_waypoints(lat1, lng1, lat2, lng2):
    """v2.03: правила маршрутов (паромы на Скандинавию, Инсбрук) и для строк Флота —
    страны точек по ближайшему коду региона."""
    try:
        return pick_waypoints_by_country(_country_at(lat1, lng1), lat1, lng1, _country_at(lat2, lng2), lat2, lng2)
    except Exception:
        return None
