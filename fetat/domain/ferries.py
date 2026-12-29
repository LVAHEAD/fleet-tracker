"""v3.191: паромы Германия ↔ Финляндия — отрезок порт → порт считается константой линии, а не Google.

Включается только когда диспетчер сам поставил точку-порт (предыдущая точка в радиусе PORT_RADIUS_KM от порта из таблицы)
и следующая точка в Финляндии (или, в обратную сторону, в Германии). По стране без порта — не включаем: рейсы по суше
через Прибалтику остаются как есть. Часы — верхняя граница из файла Владимира (22.10): 31 / 36 / 33 / 38 / 43 ч;
Gate-In для тягача с водителем 2 ч прибавляется. Отход по расписанию — билд 2, меню выбора линии — билд 3."""

from fetat.domain.regions import _country_at
from fetat.utils.geo import haversine_km

PORT_RADIUS_KM = 3.0      # предыдущая точка ближе этого к порту — «мы в порту»
GATE_IN_H = 2.0           # тягач с водителем: заезд на терминал за 1,5–2 ч до отхода (берём 2)
SAILED_STALE_H = 3.0      # нет GPS в паромном порту дольше — считаем, что машина на пароме
SAILED_MAX_EXTRA_H = 12.0 # молчит дольше «рейс + столько» — это уже не паром, считаем как обычно

# Точные Name из листа «Адреса» (Type = port): (широта, долгота, страна, подпись по-русски)
PORTS = {
    "Lubeck (Travemünde) Port": (53.94068, 10.85824, "DE", "Травемюнде"),
    "Lubeck (Seelandkai) Port": (53.90090, 10.77848, "DE", "Любек (Seelandkai)"),
    "Rostock Port": (54.14616, 12.09899, "DE", "Росток"),
    "Vuosaari Port": (60.22304, 25.18172, "FI", "Хельсинки (Vuosaari)"),
    "Hanko Port": (59.82215, 22.95575, "FI", "Ханко"),
    "Turku Port": (60.4333, 22.2166, "FI", "Турку"),
}

# Все паромные терминалы (копия координат TERMINAL_LL из static/ferries.js): стоянка там — ожидание парома
TERMINALS = (
    (53.94068, 10.85824), (53.90090, 10.77848), (54.14616, 12.09899), (60.22304, 25.18172),
    (59.82215, 22.95575), (60.43330, 22.21660), (55.37354, 13.14173), (59.35150, 18.11280),
    (57.59270, 9.98330), (53.90130, 14.26290), (59.48199, 24.97981), (59.44430, 24.76450),
    (55.42620, 13.82910), (58.93963, 17.97497), (57.69538, 11.91533), (57.70167, 11.94636),
    (57.43459, 10.54365), (58.14513, 7.98472), (59.72140, 19.06280), (60.16433, 24.96730),
    (60.15014, 24.91509), (60.16113, 24.95743), (59.31563, 18.09775), (54.31972, 10.13872),
    (54.33352, 10.17716), (54.31577, 10.13948), (56.16581, 15.63422), (56.16569, 14.83013),
    (55.62872, 12.99936), (56.04079, 12.69393), (56.03273, 12.61464), (56.65133, 12.85834),
    (56.40755, 10.92517), (54.53298, 18.54457), (54.40465, 18.67864), (57.39818, 21.57524),
    (56.52804, 20.99718), (56.95760, 24.09700), (59.35504, 24.04243), (55.70144, 12.59575),
    (59.04124, 10.04633), (58.92047, 5.58226), (60.38920, 5.31290), (54.49901, 11.22377),
    (54.65741, 11.35564), (54.57711, 11.92499), (60.45904, 22.04067), (63.68227, 20.33961),
    (63.08819, 21.55793), (55.68420, 21.14440), (55.65370, 21.16590), (59.90523, 10.74465),
    (59.91030, 10.71070),
)


# auto=False — линия только для несопровождаемых прицепов, сама не выбирается (билд 3 — выбор руками)
LINES = [
    {"id": "fin-trv-hel", "operator": "Finnlines", "de": "Lubeck (Travemünde) Port", "fi": "Vuosaari Port", "hours": 31, "auto": True},
    {"id": "tf-lub-han", "operator": "Transfennica", "de": "Lubeck (Seelandkai) Port", "fi": "Hanko Port", "hours": 36, "auto": True},
    {"id": "fin-ros-han", "operator": "Finnlines", "de": "Rostock Port", "fi": "Hanko Port", "hours": 33, "auto": True},
    {"id": "fin-ros-tku", "operator": "Finnlines", "de": "Rostock Port", "fi": "Turku Port", "hours": 38, "auto": True},
    {"id": "tf-ros-han", "operator": "Transfennica", "de": "Rostock Port", "fi": "Hanko Port", "hours": 43, "auto": False},
]


def _near(lat, lng, port):
    p = PORTS[port]
    return haversine_km(lat, lng, p[0], p[1]) <= PORT_RADIUS_KM


def _pick(cands, lat, lng, far_port_key):
    """Из нескольких линий — та, чей дальний порт ближе к таргету; при равенстве — короче по времени."""
    return min(cands, key=lambda ln: (haversine_km(lat, lng, PORTS[ln[far_port_key]][0], PORTS[ln[far_port_key]][1]), ln["hours"]))


def find_ferry(prev_lat, prev_lng, lat, lng, line_id=None):
    """Паром для отрезка prev → target или None. Вперёд: prev у немецкого порта, таргет в FI; назад: prev у финского
    порта, таргет в DE. Возвращает {id, operator, label, from_name, to_name, from, to, hours, gate_in_h, sec, to_fi}."""
    if None in (prev_lat, prev_lng, lat, lng):
        return None
    cc = _country_at(lat, lng)
    if cc == "FI":
        cands = [ln for ln in LINES if ln["auto"] and _near(prev_lat, prev_lng, ln["de"])]
        key, to_fi = "fi", True
    elif cc == "DE":
        cands = [ln for ln in LINES if ln["auto"] and _near(prev_lat, prev_lng, ln["fi"])]
        key, to_fi = "de", False
    else:
        return None
    if line_id:                                    # v3.193: ручной выбор диспетчера — любая линия направления, в т.ч. не-auto
        man = [ln for ln in LINES if ln["id"] == line_id and _near(prev_lat, prev_lng, ln["de" if to_fi else "fi"])]
        cands = man or cands
    if not cands:
        return None
    ln = _pick(cands, lat, lng, key)
    a, b = (ln["de"], ln["fi"]) if to_fi else (ln["fi"], ln["de"])
    ru_a, ru_b = PORTS[a][3], PORTS[b][3]
    hours = ln["hours"]
    return {
        "id": ln["id"], "operator": ln["operator"], "label": f"{ln['operator']} {ru_a} → {ru_b}",
        "from_name": a, "to_name": b, "from": (PORTS[a][0], PORTS[a][1]), "to": (PORTS[b][0], PORTS[b][1]),
        "hours": hours, "gate_in_h": GATE_IN_H, "sec": (hours + GATE_IN_H) * 3600.0, "to_fi": to_fi,
        "manual": bool(line_id and ln["id"] == line_id),
    }


def ferry_sec(fr, arr_ts, dep_ts=None):
    """v3.192: сколько секунд от прихода в порт (arr_ts) до схода с парома. Без отхода — Gate-In + рейс.
    Отход (из «Даты» точки-порта) задан и успеваем к Gate-In — ждём отхода: сход = отход + рейс.
    Не успеваем — (sec, True): считаем как раньше (следующий рейс неизвестен), диспетчеру — предупреждение."""
    base = fr["sec"]
    if not dep_ts:
        return base, False
    if arr_ts + fr["gate_in_h"] * 3600 <= dep_ts:
        return dep_ts + fr["hours"] * 3600.0 - arr_ts, False
    return base, True


def sailed_ts(last_ts, hours, now, dep_ts=None):
    """Паром без GPS: когда машина, замолчавшая в порту, отплыла, или None. Отход — последний сигнал GPS;
    отход из «Даты» точки-порта позже сигнала — берём его, а если он ещё впереди — машина не отплыла."""
    if not last_ts or not SAILED_STALE_H * 3600 <= now - last_ts <= (hours + SAILED_MAX_EXTRA_H) * 3600:
        return None
    if dep_ts and dep_ts > last_ts:
        return dep_ts if dep_ts <= now else None
    return last_ts


def ferry_options(prev_lat, prev_lng, lat, lng):
    """v3.193: все линии направления для меню выбора: [{id, label, hours, auto}] (от порта prev); пусто — не паромный отрезок."""
    cc = _country_at(lat, lng)
    if cc not in ("FI", "DE"):
        return []
    to_fi = cc == "FI"
    out = []
    for ln in LINES:
        if not _near(prev_lat, prev_lng, ln["de" if to_fi else "fi"]):
            continue
        a, b = (ln["de"], ln["fi"]) if to_fi else (ln["fi"], ln["de"])
        out.append({"id": ln["id"], "label": f"{ln['operator']} {PORTS[a][3]} → {PORTS[b][3]}", "hours": ln["hours"], "auto": ln["auto"]})
    return out


def clean_line_id(v):
    """Ручной выбор линии из запроса — только известные id."""
    v = str(v or "")
    return v if any(ln["id"] == v for ln in LINES) else None
