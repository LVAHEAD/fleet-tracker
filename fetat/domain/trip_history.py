"""⏱ «История трипа» (v3.486): факт по дням с начала трипа из отрезков Mapon route/list (до 31 суток).
Только прошлое: без плана и без линии «сейчас». Сутки — по «западному» времени (Europe/Berlin), как шкала ⏱.

Разметка стоянок — по длительности (тахограф не нужен) и по меткам пройденных точек (время ✓):
  D — езда (route), P — короткая стоянка (< 40 мин), B — перерыв (40 мин … 7 ч), S — стоянка на точке
  (в стоянку попадает время ✓ точки, ± 30 мин), R — суточный отдых (7 … 24 ч), W — недельный (от 24 ч).
Итоги: езда, отдых (R + W), на точках (S), перерывы (B), км.
Перецепы (v3.492): история идёт за грузом — участки по тягачам (swap_moments → split_legs → build(legs=…)):
старый тягач до перецепа, новый после; езда соседних участков — разных водителей, поэтому итоги есть и по тягачам."""
import re
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from fetat.config import WEST_TZ_NAME
from fetat.utils.geo import _decode_polyline, _encode_polyline, haversine_km, simplify_line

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


# ---------- v3.493: хронология завершённого трипа (архив) — всё берём из сохранённой строки ----------
KEEP_SEC = 31 * 86400 - 600        # столько Mapon отдаёт route/list
_AT_RE = re.compile(r"\d{2}/\d{2} \d{2}:\d{2}")


def clean_marks(v):
    """Отметки ✓ из браузера при «✓ Завершён»: [{i, at, msrc, auto}] — только верный формат."""
    out = []
    for m in (v if isinstance(v, list) else [])[:40]:
        if isinstance(m, dict) and isinstance(m.get("i"), int) and _AT_RE.fullmatch(str(m.get("at") or "")):
            out.append({"i": m["i"], "at": m["at"], "auto": bool(m.get("auto")),
                        "msrc": m["msrc"] if m.get("msrc") in ("mapon", "click") else None})
    return out


def point_mark(row, i, p, by_i):
    """Время ✓ точки i (0 — таргет строки): {at, auto, msrc} или {}. msrc "click" — время нажатия, а не отъезда."""
    m, tgt = by_i.get(i), p.get("target")
    if m:
        return m
    if (row.get("doneSeen") or {}).get(tgt):
        return {"at": row["doneSeen"][tgt], "auto": True}
    done, by = row.get("done") or {}, (row.get("doneBy") or {}).get(str(i)) or {}
    if done.get(str(i), done.get(i)) is True and by.get("eu"):
        return {"at": by["eu"], "msrc": "click"}
    return {}


def row_marks(row, given=None):
    """Строка трипа → (метки [{n, at}], перецепы — как у /api/trip-history). given — clean_marks (точнее: ручная ✓ со
    временем отъезда по Mapon); без них — запомненная авто-✓ (doneSeen), иначе время нажатия (doneBy.eu)."""
    by_i = {m["i"]: m for m in given or []}
    done = row.get("done") or {}
    marks, swaps = [], []
    for i, p in enumerate([row] + [x for x in row.get("extra") or [] if isinstance(x, dict)]):
        tgt = p.get("target")
        man = done.get(str(i), done.get(i))
        if not tgt or man is False:
            continue
        m = point_mark(row, i, p, by_i)
        if m.get("at"):
            marks.append({"n": i + 1, "at": m["at"]})
        sw = p.get("swap")
        if isinstance(sw, dict) and sw.get("from") and sw.get("to"):
            swaps.append({"n": i + 1, "from": sw["from"], "to": sw["to"], "swap_at": sw.get("at"),
                          "at": m.get("at"), "msrc": m.get("msrc"), "auto": m.get("auto")})
    return marks, swaps


def chain_ok(moments, unit):
    """Цепочка тягачей без разрывов: каждый следующий перецеп — с того, кто вёз, последний — на машину строки."""
    norm = lambda x: re.sub(r"[^0-9a-zа-я]", "", str(x or "").lower())
    nxt = [m["from"] for m in moments[1:]] + [unit]
    return all(norm(m["to"]) == norm(f) for m, f in zip(moments, nxt))


def done_window(row, created, completed, now, given=None):
    """Завершённый трип → {marks, moments, start, end, flags} или None, если времени нет / старше 31 суток.
    Начало — первая пройденная точка (она одна — когда завели трип, флаг created); конец — ✓ последней точки, нет её — завершение
    (дальше машина везёт уже другой груз). Флаги: cut — начало старше 31 суток; chain — цепочка тягачей неполная."""
    raw, swaps = row_marks(row, given)
    moments = swap_moments(swaps, completed + 60)
    marks = leg_marks(parse_marks(raw, completed), moments)
    if not marks:
        return None
    pts = [row] + [x for x in row.get("extra") or [] if isinstance(x, dict)]
    last = max((i + 1 for i, p in enumerate(pts) if p.get("target")), default=0)
    end = min([m["ts"] for m in marks if m["n"] == last] + [completed])
    start, flags = min(m["ts"] for m in marks), []
    if start >= end - 60:
        if not created or created >= end - 60:
            return None
        start = created
        flags.append("created")
    if end <= now - KEEP_SEC:
        return None
    if start < now - KEEP_SEC:
        start = now - KEEP_SEC
        flags.append("cut")
    if not chain_ok(moments, row.get("unit")) or len(moments) < len(swaps):
        flags.append("chain")
    return {"marks": marks, "moments": [m for m in moments if m["ts"] <= end], "start": start, "end": end, "flags": flags}


def compact(raw, a, b):
    """Отрезки Mapon для хранения: [[0 стоянка / 1 езда, нач, кон, км, lat, lng]] (секунды, место начала) — из них можно пересчитать разметку."""
    pos = {}
    for r in raw or []:
        st = r.get("start")
        if isinstance(st, dict) and st.get("lat") is not None:
            pos[_ts(st.get("time"))] = (st["lat"], st.get("lng"))
    return [[1 if t == "route" else 0, int(s), int(e), round(km, 1), *pos.get(s, (None, None))]
            for t, s, e, km in norm_segments(raw) if e > a and s < b]


def cut_line(pts, f0, f1):
    """Кусок линии от доли f0 до доли f1 её длины (0…1): отрезок Mapon шире участка — на стыке перецепа, в начале и в конце трипа."""
    if len(pts) < 2 or (f0 <= 0 and f1 >= 1):
        return pts
    acc = [0.0]
    for p, q in zip(pts, pts[1:]):
        acc.append(acc[-1] + haversine_km(p[0], p[1], q[0], q[1]))
    lo, hi = f0 * acc[-1], f1 * acc[-1]
    return [p for p, d in zip(pts, acc) if lo <= d <= hi]


def track(raw, a, b):
    """v3.494: путь тягача за [a, b] для карты: [[нач, кон, линия]] по отрезкам езды (секунды; линия — polyline, упрощена до ~50 м)."""
    out, seen = [], set()
    for r in raw or []:
        st, en = r.get("start") or {}, r.get("end") or {}
        if r.get("type") != "route" or not r.get("polyline") or not isinstance(r["polyline"], str):
            continue
        s, e = _ts(st.get("time")), _ts(en.get("time"))
        if s is None or e is None or e <= s or e <= a or s >= b or s in seen:
            continue
        seen.add(s)
        lo, hi = max(s, a), min(e, b)
        try:
            pts = _decode_polyline(r["polyline"])
        except (IndexError, TypeError, ValueError):     # битая линия одного отрезка — без неё
            continue
        pts = simplify_line(cut_line(pts, (lo - s) / (e - s), (hi - s) / (e - s)))
        if len(pts) > 1:
            out.append([int(lo), int(hi), _encode_polyline(pts)])
    return sorted(out)
