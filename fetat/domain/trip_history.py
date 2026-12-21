"""⏱ «История трипа» (v3.486): факт по дням с начала трипа из отрезков Mapon route/list (до 31 суток).
Только прошлое: без плана и без линии «сейчас». Сутки — по «западному» времени (Europe/Berlin), как шкала ⏱.

Разметка стоянок — по длительности (тахограф не нужен) и по меткам пройденных точек (время ✓):
  D — езда (route), P — короткая стоянка (< 40 мин), B — перерыв (40 мин … 7 ч), S — стоянка на точке
  (в стоянку попадает время ✓ точки, ± 30 мин), R — суточный отдых (7 … 24 ч), W — недельный (от 24 ч).
Итоги: езда, отдых (R + W), на точках (S), перерывы (B), км."""
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from fetat.config import RIGA_TZ_NAME, WEST_TZ_NAME

BREAK_MIN_SEC = 40 * 60
DAILY_MIN_SEC = 7 * 3600
WEEKLY_MIN_SEC = 24 * 3600
MARK_SLACK_SEC = 30 * 60


def _ts(v):
    """ISO «2026-12-16T02:16:55Z» / число → секунды UTC."""
    if v is None:
        return None
    if isinstance(v, (int, float)):
        return float(v)
    return datetime.fromisoformat(str(v).replace("Z", "+00:00")).timestamp()


def norm_segments(raw):
    """Отрезки route/list (сырые Mapon или как в /api/unit-track) → [(тип, нач, кон, км)] по времени, без дублей."""
    out, seen = [], set()
    for r in raw or []:
        st, en = r.get("start"), r.get("end")
        a = _ts(st.get("time") if isinstance(st, dict) else st)
        b = _ts(en.get("time") if isinstance(en, dict) else en)
        if a is None or b is None or b <= a or (r.get("type"), a) in seen:
            continue
        seen.add((r.get("type"), a))
        km = r.get("distance_km")
        if km is None:
            km = float(r.get("distance") or 0) / 1000
        out.append((r.get("type"), a, b, float(km or 0)))
    out.sort(key=lambda x: x[1])
    return out


def classify(segs, marks):
    """[(тип, нач, кон, км)] → [(вид, нач, кон, км)]; соседние стоянки склеиваются (Mapon рвёт их нулевыми «поездками»)."""
    merged = []
    for t, a, b, km in segs:
        kind = "D" if t == "route" and km > 0.05 else "stop"
        if merged and merged[-1][0] == kind == "stop" and a - merged[-1][2] < 120:
            merged[-1] = ("stop", merged[-1][1], max(b, merged[-1][2]), 0.0)
        elif merged and merged[-1][0] == "stop" and kind == "D" and km <= 0.05:
            continue
        else:
            merged.append((kind, a, b, km))
    mts = [m["ts"] for m in marks or [] if m.get("ts")]
    out = []
    for kind, a, b, km in merged:
        if kind == "D":
            out.append(("D", a, b, km))
            continue
        dur = b - a
        at_point = any(a - MARK_SLACK_SEC <= t <= b + MARK_SLACK_SEC for t in mts)
        if dur >= WEEKLY_MIN_SEC:
            k = "W"
        elif dur >= DAILY_MIN_SEC:
            k = "R"
        elif at_point and dur >= 10 * 60:
            k = "S"
        elif dur >= BREAK_MIN_SEC:
            k = "B"
        else:
            k = "P"
        out.append((k, a, b, 0.0))
    return out


def parse_marks(marks, now_ts):
    """[{n, at: «дд/мм ЧЧ:ММ»}] (время ✓ по Риге, как во Флоте) → [{n, ts}]; год — ближайший прошлый."""
    tz, out = ZoneInfo(RIGA_TZ_NAME), []
    now = datetime.fromtimestamp(now_ts, tz)
    for m in marks or []:
        try:
            dd, mm = str(m.get("at") or "").split()[0].split("/")[:2]
            hh, mi = str(m.get("at")).split()[1].split(":")[:2]
            t = datetime(now.year, int(mm), int(dd), int(hh), int(mi), tzinfo=tz)
        except (ValueError, IndexError, AttributeError):
            continue
        if t.timestamp() > now_ts + 86400:
            t = t.replace(year=now.year - 1)
        out.append({"n": m.get("n"), "ts": t.timestamp()})
    return out


def _tot():
    return {"D": 0, "B": 0, "S": 0, "R": 0, "km": 0.0}


def _add(tot, k, sec, km):
    if k in ("R", "W"):
        tot["R"] += sec
    elif k in tot:
        tot[k] += sec
    tot["km"] += km


def build(raw_segments, start_ts, now_ts, marks=None, tz_name=WEST_TZ_NAME):
    """История трипа: {"from", "to", "days": [{"d", "w", "t0", "t1", "segs": [[мс, мс, вид]], "tot"}], "tot", "marks"}.
    start_ts — начало трипа (первая пройденная точка или дата ①), секунды; marks — [{"n": номер точки, "ts": время ✓}]."""
    tz = ZoneInfo(tz_name)
    marks = [m for m in (marks or []) if m.get("ts")]
    norm = norm_segments(raw_segments)
    if norm and norm[-1][2] < now_ts - 600:   # v3.489: идущая стоянка (Mapon отдаёт отрезок только когда он кончился) — до «сейчас»
        norm.append(("stop", norm[-1][2], now_ts, 0.0))
    segs = [(k, max(a, start_ts), min(b, now_ts), km * (min(b, now_ts) - max(a, start_ts)) / (b - a) if b > a else 0)
            for k, a, b, km in classify(norm, marks) if b > start_ts and a < now_ts]
    day0 = datetime.fromtimestamp(start_ts, tz).replace(hour=0, minute=0, second=0, microsecond=0)
    days, tot, d = [], _tot(), day0
    while d.timestamp() < now_ts:
        nxt = (d + timedelta(days=1, hours=3)).replace(hour=0)   # сутки по календарю пояса (23 / 25 ч при переводе часов)
        t0, t1 = d.timestamp(), nxt.timestamp()
        row = {"d": d.strftime("%Y-%m-%d"), "w": int(d.strftime("%w")), "t0": int(t0 * 1000), "t1": int(t1 * 1000), "segs": [], "tot": _tot()}
        for k, a, b, km in segs:
            lo, hi = max(a, t0), min(b, t1)
            if hi <= lo:
                continue
            part = km * (hi - lo) / (b - a) if b > a else 0
            row["segs"].append([int(lo * 1000), int(hi * 1000), k])
            _add(row["tot"], k, hi - lo, part)
            _add(tot, k, hi - lo, part)
        row["tot"]["km"] = round(row["tot"]["km"])
        days.append(row)
        d = nxt
    tot["km"] = round(tot["km"])
    return {"from": int(start_ts * 1000), "to": int(now_ts * 1000), "days": days, "tot": tot,
            "marks": [{"n": m.get("n"), "ts": int(m["ts"] * 1000)} for m in marks]}
