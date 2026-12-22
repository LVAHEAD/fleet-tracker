"""⏱ «История трипа» (v3.486): факт по дням с начала трипа из отрезков Mapon route/list (до 31 суток).
Только прошлое: без плана и без линии «сейчас». Сутки — по «западному» времени (Europe/Berlin), как шкала ⏱.

Разметка стоянок — по длительности (тахограф не нужен) и по меткам пройденных точек (время ✓):
  D — езда (route), P — короткая стоянка (< 40 мин), B — перерыв (40 мин … 7 ч), S — стоянка на точке
  (в стоянку попадает время ✓ точки, ± 30 мин), R — суточный отдых (7 … 24 ч), W — недельный (от 24 ч).
Итоги: езда, отдых (R + W), на точках (S), перерывы (B), км.
Перецепы (v3.492): история идёт за грузом — участки по тягачам (swap_moments → split_legs → build(legs=…)):
старый тягач до перецепа, новый после; езда соседних участков — разных водителей, поэтому итоги есть и по тягачам."""
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from fetat.config import WEST_TZ_NAME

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
    """[{n, at: «дд/мм ЧЧ:ММ»}] (время ✓ по Берлину — points_done.at) → [{n, ts}]; год — ближайший прошлый.
    v3.492: раньше читали как время Риги — метки и начало трипа стояли на час раньше."""
    tz, out = ZoneInfo(WEST_TZ_NAME), []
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


def swap_moments(swaps, now_ts):
    """Следы перецепа [{n, from, to, at, msrc, auto, swap_at}] → [{n, from, to, ts}] по времени.
    Момент — ✓ точки (авто или отъезд со стоянки Mapon); ручная ✓ без стоянки — это время нажатия, поэтому
    сначала swap_at (мс, когда передали груз), и только без него — время нажатия."""
    out = []
    for s in swaps or []:
        if not isinstance(s, dict) or not s.get("from") or not s.get("to"):
            continue
        pt = parse_marks([s], now_ts)
        pt = pt[0]["ts"] if pt else None
        try:
            sw = float(s.get("swap_at") or 0) / 1000 or None
        except (TypeError, ValueError):
            sw = None
        ts = (pt or sw) if s.get("auto") or s.get("msrc") == "mapon" else (sw or pt)
        if ts and ts < now_ts:
            out.append({"n": s.get("n"), "from": str(s["from"]), "to": str(s["to"]), "ts": ts})
    out.sort(key=lambda x: x["ts"])
    return out


def leg_marks(marks, moments):
    """Метки точек: у точки-перецепа время — момент перецепа (и значок тягача); нет её ✓ со временем — добавляем."""
    by_n = {m["n"]: m for m in moments}
    out = [m for m in marks if m["n"] not in by_n] + [{"n": m["n"], "ts": m["ts"], "swap": [m["from"], m["to"]]} for m in moments]
    return sorted(out, key=lambda m: m["ts"])


def split_legs(moments, unit, start_ts, now_ts):
    """Кто вёз груз: [(тягач, с, по)] от начала трипа до «сейчас». Последний участок — машина строки."""
    legs, a = [], start_ts
    for m in moments:
        if m["ts"] > a:
            legs.append((m["from"], a, m["ts"]))
            a = m["ts"]
    legs.append((unit, a, now_ts))
    return legs


def leg_segments(raw, a, b, marks):
    """Участок одного тягача → [(вид, нач, кон, км)], обрезан по [a, b] до разметки (отдых тягача до встречи — не отдых груза).
    Дыры по краям — стоянка: Mapon отдаёт отрезок стоянки, только когда она кончилась."""
    norm = [(t, max(s, a), min(e, b), km * (min(e, b) - max(s, a)) / (e - s)) for t, s, e, km in norm_segments(raw) if e > a and s < b]
    if raw and not norm:   # тягач простоял весь участок
        norm = [("stop", a, b, 0.0)]
    if norm and norm[0][1] > a + 600:
        norm.insert(0, ("stop", a, norm[0][1], 0.0))
    if norm and norm[-1][2] < b - 600:
        norm.append(("stop", norm[-1][2], b, 0.0))
    return classify(norm, marks)


def _tot():
    return {"D": 0, "B": 0, "S": 0, "R": 0, "km": 0.0}


def _add(tot, k, sec, km):
    if k in ("R", "W"):
        tot["R"] += sec
    elif k in tot:
        tot[k] += sec
    tot["km"] += km


def build(raw_segments, start_ts, now_ts, marks=None, tz_name=WEST_TZ_NAME, legs=None):
    """История трипа: {"from", "to", "days": [{"d", "w", "t0", "t1", "segs": [[мс, мс, вид]], "tot"}], "tot", "marks"}.
    start_ts — начало трипа (первая пройденная точка или дата ①), секунды; marks — [{"n": номер точки, "ts": время ✓}].
    legs — перецепы: [{"unit", "from", "to", "raw"}]; тогда отрезок — [мс, мс, вид, № участка], в ответе — "legs" с итогами."""
    tz = ZoneInfo(tz_name)
    marks = [m for m in (marks or []) if m.get("ts")]
    norm = [] if legs else norm_segments(raw_segments)
    if norm and norm[-1][2] < now_ts - 600:   # v3.489: идущая стоянка (Mapon отдаёт отрезок только когда он кончился) — до «сейчас»
        norm.append(("stop", norm[-1][2], now_ts, 0.0))
    segs = [(k, max(a, start_ts), min(b, now_ts), km * (min(b, now_ts) - max(a, start_ts)) / (b - a) if b > a else 0, 0)
            for k, a, b, km in classify(norm, marks) if b > start_ts and a < now_ts]
    ltot = [_tot() for _ in legs or []]
    for i, g in enumerate(legs or []):
        segs += [(k, a, b, km, i) for k, a, b, km in leg_segments(g["raw"], g["from"], g["to"], marks)]
    day0 = datetime.fromtimestamp(start_ts, tz).replace(hour=0, minute=0, second=0, microsecond=0)
    days, tot, d = [], _tot(), day0
    while d.timestamp() < now_ts:
        nxt = (d + timedelta(days=1, hours=3)).replace(hour=0)   # сутки по календарю пояса (23 / 25 ч при переводе часов)
        t0, t1 = d.timestamp(), nxt.timestamp()
        row = {"d": d.strftime("%Y-%m-%d"), "w": int(d.strftime("%w")), "t0": int(t0 * 1000), "t1": int(t1 * 1000), "segs": [], "tot": _tot()}
        for k, a, b, km, i in segs:
            lo, hi = max(a, t0), min(b, t1)
            if hi <= lo:
                continue
            part = km * (hi - lo) / (b - a) if b > a else 0
            row["segs"].append([int(lo * 1000), int(hi * 1000), k] + ([i] if legs else []))
            _add(row["tot"], k, hi - lo, part)
            _add(tot, k, hi - lo, part)
            if legs:
                _add(ltot[i], k, hi - lo, part)
        row["tot"]["km"] = round(row["tot"]["km"])
        days.append(row)
        d = nxt
    tot["km"] = round(tot["km"])
    out = {"from": int(start_ts * 1000), "to": int(now_ts * 1000), "days": days, "tot": tot,
           "marks": [dict({"n": m.get("n"), "ts": int(m["ts"] * 1000)}, **({"swap": m["swap"]} if m.get("swap") else {})) for m in marks]}
    if legs:
        for x in ltot:
            x["km"] = round(x["km"])
        out["legs"] = [{"unit": g["unit"], "from": int(g["from"] * 1000), "to": int(g["to"] * 1000), "tot": x, "empty": not g["raw"]}
                       for g, x in zip(legs, ltot)]
    return out
