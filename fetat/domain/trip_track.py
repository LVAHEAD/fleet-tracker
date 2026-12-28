"""Пройденный путь живого трипа на карте Флота: стоянки дольше положенного и перегоны между пройденными точками.

Стоянка помечается, если она вне точек трипа и паромных портов и:
  - от 30 мин и это не положенный перерыв (до 75 мин после 3 ч езды с прошлой паузы);
  - суточный отдых дольше 11 ч + 30 мин (берём 11 ч, чтобы не помечать законный отдых);
  - недельный дольше 45 ч + 30 мин."""
from fetat.domain.ferries import PORTS, TERMINALS
from fetat.utils.geo import haversine_km

STOP_MIN_SEC = 30 * 60
BREAK_OK_SEC = 75 * 60          # перерыв 45 мин + допуск 30 мин
BREAK_AFTER_SEC = 3 * 3600      # столько езды с прошлой паузы — перерыв уже положен
PAUSE_SEC = 40 * 60             # такая пауза обнуляет счёт езды
DAILY_OK_SEC = 11 * 3600 + 30 * 60
WEEKLY_OK_SEC = 45 * 3600 + 30 * 60
NEAR_POINT_KM = 1.5
NEAR_PORT_KM = 3.0
DETOUR_KM = 20.0
DETOUR_SHARE = 0.03          # на длинном плече крюк — не меньше 3 % плана


def _near(pos, places, km):
    return any(haversine_km(pos[0], pos[1], p[0], p[1]) <= km for p in places)


def flag_stops(segs, points):
    """segs — [(вид, нач, кон, км, (lat, lng) | None)] по времени (вид — как в trip_history.classify);
    points — [(lat, lng)] точек трипа. -> [{from, to, lat, lng, kind: "stop" | "rest" | "week", over}] (сек)."""
    ports = [(p[0], p[1]) for p in PORTS.values()] + list(TERMINALS)
    out, drive = [], 0.0
    for k, a, b, _km, pos in segs:
        if k == "D":
            drive += b - a
            continue
        dur, since = b - a, drive
        if dur >= PAUSE_SEC:
            drive = 0.0
        if k == "S" or dur < STOP_MIN_SEC or not pos or _near(pos, points, NEAR_POINT_KM) or _near(pos, ports, NEAR_PORT_KM):
            continue
        if k == "W":
            kind, over = "week", dur - WEEKLY_OK_SEC
        elif k == "R":
            kind, over = "rest", dur - DAILY_OK_SEC
        else:
            legit = dur <= BREAK_OK_SEC and since >= BREAK_AFTER_SEC
            kind, over = "stop", 0 if legit else dur
        if over > 0:
            out.append({"from": int(a), "to": int(b), "lat": pos[0], "lng": pos[1], "kind": kind, "over": int(over)})
    return out


def point_legs(marks, now_ts, count):
    """Перегоны между пройденными точками: [(номер от, номер до, с, по)]; последний — от последней ✓ до «сейчас»
    к следующей точке (номер до == None — точки дальше нет). Номера — с 1."""
    ms = []
    for m in sorted(marks, key=lambda x: x["ts"]):
        n = m.get("n")
        if isinstance(n, int) and 1 <= n <= count and (not ms or n > ms[-1][0]):
            ms.append((n, m["ts"]))
    out = [(a[0], b[0], a[1], b[1]) for a, b in zip(ms, ms[1:])]
    if ms and ms[-1][0] < count and now_ts > ms[-1][1]:
        out.append((ms[-1][0], None, ms[-1][1], now_ts))
    return out
