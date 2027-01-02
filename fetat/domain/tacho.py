"""Тахограф (EU 561/2006 в упрощении проекта): простой ETA, тахо-ETA, недельный отдых, лимиты 56/90 ч.
Правила — CLAUDE.md → Предметные правила."""
from datetime import datetime, timedelta, timezone

from fetat.clients.mapon import ACT_DAYS, get_driver_rests
from fetat.domain.rests_history import remember
from fetat.utils.timefmt import _hm, ceil_15min, ts_west, ts_zone, to_west


def calc_eta(dist_km):
    duration_h = dist_km / 70
    now_utc = datetime.now(timezone.utc)
    eta_utc = now_utc + timedelta(hours=duration_h)
    eta_local = ceil_15min(to_west(eta_utc))   # v3.39: вверх до 15 мин
    return duration_h, eta_local


TACHO_SPEED_KMH = 70


REST_MARGIN_DAILY = 0           # v3.39: отдых — чистые 9 / 11 ч (было +1 ч запаса)


STOP_SEC = 30 * 60               # v3.482: стоянка на промежуточной точке в ⏱ — как UNLOAD_STOP_SEC во Флоте (fleet_calc)
REST_MARGIN_WEEKLY = 0          # v3.39: без запаса (было +30 мин)


BREAK_SEC = 2700                # перерыв 45 мин (одиночка), без запаса


CONT_DRIVE_SEC = 16200          # 4:30 непрерывного вождения


WEEKLY_MIN_SEC = 24 * 3600      # отдых от 24 ч — недельный (сокращённый)


WEEKLY_FULL_SEC = 45 * 3600     # от 45 ч — обычный недельный


WEEKLY_PERIOD_SEC = 144 * 3600  # следующий недельный — не позже 6×24 ч после конца прошлого


CARD_SRC = ("ddd", "card")      # источники отдыха, подтверждённые картой / файлом тахографа


def clip_rests_by_moving(rests, moving):
    """v3.327: у одиночки отдых «без карты» (Mapon заливает время без карты как REST, источник can / unkn) не может быть
    там, где трак ехал по GPS. Из таких отдыхов вычитаем поездки moving [(start, end)]; куски короче 1 мин отбрасываем.
    Отдых с источником ddd / card не трогаем. Обрезанные куски получают clipped=True."""
    out = []
    for r in rests:
        if any(x in CARD_SRC for x in r.get("src") or []):
            out.append(r)
            continue
        pieces, cur, hit = [], r["start"], False
        for ms, me in moving or []:
            if me <= cur or ms >= r["end"]:
                continue
            hit = True
            if ms > cur:
                pieces.append((cur, ms))
            cur = max(cur, me)
        if not hit:
            out.append(r)
            continue
        if cur < r["end"]:
            pieces.append((cur, r["end"]))
        out += [dict(r, start=a, end=b, clipped=True) for a, b in pieces if b - a >= 60]
    return out


def weekly_status(driver_id, now_ts=None, ddd_only=False, moving=None):
    """Недельный отдых водителя по истории:
    last — последний отдых от 24 ч (идёт сейчас или завершён), prev — предыдущий;
    deadline — начать следующий недельный не позже (конец last + 144 ч);
    need_sec — какой нужен следующий (после сокращённого — 45 ч, иначе 24 ч).
    Если недельный отдых идёт прямо сейчас — ongoing=True, can_go — когда он станет
    достаточным (начало + need текущего).
    v3.327: moving — поездки трака по GPS (только у одиночки): отдых «без карты» обрезается по ним."""
    import time
    now = float(now_ts or time.time())
    hist, err = get_driver_rests(driver_id)
    if not hist:
        return None, err
    remember(driver_id, hist, now)               # v3.355: завершённые отдыхи окна — в хранилище (60 дн.)
    if moving:
        hist = dict(hist, rests=clip_rests_by_moving(hist["rests"], moving))
    weekly = [r for r in hist["rests"] if r["end"] - r["start"] >= WEEKLY_MIN_SEC
              and r["start"] > hist["from"] + 60          # отдых, обрезанный началом окна, не берём
              and (not ddd_only or "ddd" in r["src"])]    # v3.233: ddd_only — только подтверждённые тахографом
    last_rest = hist["rests"][-1] if hist["rests"] else None
    ongoing_rest = last_rest if last_rest and now - last_rest["end"] < 1800 else None
    res = {"weekly": [{"start": r["start"], "end": r["end"], "hours": round((r["end"] - r["start"]) / 3600, 1),
                       "full": r["end"] - r["start"] >= WEEKLY_FULL_SEC, "src": r["src"],
                       "clipped": bool(r.get("clipped"))} for r in weekly][-12:],   # v3.355: было [-4:] — Truck Info показывает до 56 дней
           "ongoing": False, "resting_sec": 0}
    if ongoing_rest:
        res["resting_sec"] = int(now - ongoing_rest["start"])
    if not weekly:
        res["error"] = f"за {ACT_DAYS} дн. нет отдыха от 24 ч"
        return res, None
    last = weekly[-1]
    prev = weekly[-2] if len(weekly) >= 2 else None
    ongoing = ongoing_rest is last
    # какой недельный нужен "этот" (для идущего) и следующий
    prev_reduced = prev is not None and prev["end"] - prev["start"] < WEEKLY_FULL_SEC
    if ongoing:
        need_now = WEEKLY_FULL_SEC if prev_reduced else WEEKLY_MIN_SEC
        can_go = last["start"] + need_now
        # если отдых дойдёт до 45 ч — следующий может быть сокращённым; считаем по минимуму
        end_est = max(now, can_go)
        full_now = end_est - last["start"] >= WEEKLY_FULL_SEC
        res.update(ongoing=True, can_go=can_go, need_now=need_now,
                   deadline=end_est + WEEKLY_PERIOD_SEC,
                   need_sec=WEEKLY_MIN_SEC if full_now else WEEKLY_FULL_SEC)
    else:
        last_reduced = last["end"] - last["start"] < WEEKLY_FULL_SEC
        res.update(deadline=last["end"] + WEEKLY_PERIOD_SEC,
                   need_sec=WEEKLY_FULL_SEC if last_reduced else WEEKLY_MIN_SEC)
    return res, None


def weekly_rest_info(tacho, now_ts=None):
    """v3.233: срок и тип недельного отдыха для значка у ETA и окна Тахографа. Срок — Mapon, норма — Mapon
    плюс правило Truck Info «после сокращённого — 45ка» (rule45): need — weekly_rest_min (24 / 45 ч, у экипажа более строгий),
    mapon — ближайший weekly_rest_start (последний отдых от 24 ч + 6 суток), ddd — срок от последнего
    отдыха из файла тахографа (.ddd); unconfirmed — срок Mapon построен на отдыхе только из CAN (расходится с ddd)."""
    import time
    now = float(now_ts or time.time())
    mins, starts, ddd = [], [], []
    for d in (tacho.get("drivers") or [])[:2]:
        w = d.get("week") or {}
        m, st = w.get("weekly_rest_min"), w.get("weekly_rest_start")
        if isinstance(m, (int, float)) and m > 0:
            mins.append(float(m))
        if isinstance(st, (int, float)) and st > 1e9:
            starts.append(float(st))
        did = d.get("driver_id")
        if did:
            try:
                r, _ = weekly_status(did, now, ddd_only=True)
            except Exception:
                r = None
            if r and r.get("deadline"):
                ddd.append(float(r["deadline"]))
    if not mins and not starts:
        return None
    out = {"need": int(max(mins)) if mins else None,
           "mapon": int(min(starts)) if starts else None,
           "ddd": int(min(ddd)) if ddd else None}
    out["unconfirmed"] = bool(out["mapon"] and (not out["ddd"] or abs(out["mapon"] - out["ddd"]) > 3600))
    # Правило Truck Info — везде (решение Владимира 26.12, OI-7554): последний недельный сокращённый (24–45 ч) —
    # следующий 45ка, даже если Mapon пишет 24 (раньше, v3.233, — только если срок попадал на следующую неделю)
    # Срок (dl) — тоже по цепочке Truck Info, самый ранний в экипаже: Mapon при идущем отдыхе или просрочке сдвигает свой
    # на «последний отдых + 6 суток», хотя недельного не было, и предупреждение пропадало (OI-7554, 27.12). Нет истории — срок Mapon
    crew_nx = _weekly_next_crew(tacho, now)
    nx = [x for x in crew_nx if x]
    if nx:
        out["dl"] = int(min(x["dl"] for x in nx))
        if now > out["dl"] and all(x["rest_since"] and x["rest_since"] <= out["dl"] for x in nx):
            out["rest_since"] = int(max(x["rest_since"] for x in nx))      # встали вовремя, но норму ещё не отстояли
    if not out["need"] or out["need"] < WEEKLY_FULL_SEC:
        red = next((x["reduced_at"] for x in nx if x["reduced_at"]), None)
        if red:
            out.update(rule45=True, need_mapon=out["need"], need=int(WEEKLY_FULL_SEC), reduced_at=red)
    elif crew_nx and all(x and not x["reduced_at"] for x in crew_nx):
        # Обратное расхождение (решение Владимира 27.12, ON-3917): по Truck Info прошлый недельный полный — сейчас хватит 24ки,
        # даже если Mapon требует 45 (у него все отдыхи 24ки). Только когда история есть по каждому водителю
        out.update(rule24=True, need_mapon=out["need"], need=int(WEEKLY_MIN_SEC))
    return out


DAILY_REST_SEC = 11 * 3600       # обычный суточный отдых (в зачёт компенсации с 15.12 не используется: там база 9 ч)
COMP_MIN_REST_SEC = 9 * 3600     # компенсацию присоединяют к отдыху не короче 9 ч (561/2006, ст. 8(6))


def _week_start_utc(ts):
    """Понедельник 00:00 UTC недели, в которую попадает ts."""
    d = datetime.fromtimestamp(ts, timezone.utc)
    return (d - timedelta(days=d.weekday())).replace(hour=0, minute=0, second=0, microsecond=0).timestamp()


WEEKLY_MIN_GAP_SEC = 6 * 3600   # 1.12 (Владимир): следующий недельный — отдых от 24 ч, начатый не раньше чем через 6 ч после прошлого (было 12 ч, v3.377; OS-2438: 25.11 09:01 после 24.11 21:16 — теперь 24ка; меньше 6 ч — «9ка», как OI-4311 08.11 через 5:39); было 48 ч → 24 ч (v3.376)


def designate_weekly(rests, t0=0, idle=()):
    """Недельный отдых по цепочке (22.11, правило Владимира: следующий не позже 6 суток от конца прошлого).
    Первый — самый длинный из отдыхов от 24 ч в первые 6 суток истории; дальше от конца прошлого недельного E:
    самый длинный отдых от 24 ч, начатый в [E + 12 ч, E + 6 суток]; нет такого — первый отдых от 24 ч после E + 12 ч
    (опоздание). Остальные отдыхи от 24 ч — суточные («большая 9-ка»). Только для Truck Info: расчёт ETA
    (`weekly_status`) не трогаем. Отдых, обрезанный началом окна, не берём (кроме уже от 45 ч)."""
    cand = sorted((r for r in rests
                   if r["end"] - r["start"] >= WEEKLY_MIN_SEC
                   and not (r["start"] <= t0 + 60 and r["end"] - r["start"] < WEEKLY_FULL_SEC)),
                  key=lambda r: r["start"])
    if not cand and not idle:
        return []
    # v3.399 (правило Владимира 27.11): каденция недельных начинается с выезда с Базы. Простой на Базе (idle, ≥66 ч) и всё, что
    # было до его конца, в цепочку не входит (OM-8211: простой 166 ч до 08.11; OM-8218: 122 ч до 22.11, выехали 22.11 — до выезда
    # нарушений нет). Цепочка — с первого отдыха после конца последнего простоя; Мапон считает срок от конца простоя (OM-8218: 28.11).
    idle_end = max((r["end"] for r in idle), default=None)
    if idle_end is not None:
        cand = [r for r in cand if r["start"] >= idle_end - 60 and id(r) not in {id(x) for x in idle}]
        if not cand:
            return []
    longest = lambda xs: max(xs, key=lambda r: r["end"] - r["start"])
    def chain_end(r):
        # v3.391: склейки пауз нет (правило Владимира 25.11: отдых только непрерывный; исключение — паромы, пока не сделано)
        r["chain_end"] = r["end"]
        return r["end"]
    def pick(win):
        # v3.402: в окне 6 суток есть полный отдых от 45 ч — берём самый длинный; все сокращённые — недельный тот, что позже всех
        # (остальные — «9ка+»; OS-2438: простой = 45ка, 13–15.11 — 9ка+, недельный — 16–17.11, Владимир 27.11)
        full = [r for r in win if r["end"] - r["start"] >= WEEKLY_FULL_SEC]
        return longest(full) if full else max(win, key=lambda r: r["start"])
    if idle_end is not None:
        out, e = [], idle_end                 # простой на Базе — якорь цепочки (= 45ка)
    else:
        first = longest([r for r in cand if r["start"] <= cand[0]["start"] + WEEKLY_PERIOD_SEC])
        out, e = [first], chain_end(first)
    while True:
        # v3.400: полный отдых от 45 ч — недельный и при коротком промежутке (OI-3572: 45ка до 30.10 07:20, через 5 ч ещё 45 ч — 30.10–01.11);
        # 12 ч промежутка нужны только для сокращённых (24–45 ч), иначе это «тот же отдых»
        nxt = [r for r in cand if r["start"] >= e + (0 if r["end"] - r["start"] >= WEEKLY_FULL_SEC else WEEKLY_MIN_GAP_SEC)
               and all(r is not o for o in out)]
        if not nxt:
            return out
        win = [r for r in nxt if r["start"] <= e + WEEKLY_PERIOD_SEC]
        out.append(pick(win) if win else nxt[0])
        e = chain_end(out[-1])


def weekly_late(desig):
    """На сколько секунд каждый недельный из цепочки начался позже, чем через 6 суток после конца предыдущего
    (0 — вовремя; у первого — 0). Нужен Truck Info, чтобы опоздание не проходило молча."""
    out = []
    for i, r in enumerate(desig):
        late = r["start"] - (desig[i - 1].get("chain_end", desig[i - 1]["end"]) + WEEKLY_PERIOD_SEC) if i else 0
        out.append(late if late > 60 else 0)
    return out


def weekly_compensation(hist, now_ts=None):
    """Компенсация сокращённых недельных отдыхов (561/2006, ст. 8(6)) по истории отдыхов водителя.
    Сокращённый отдых 24–45 ч даёт долг 45 ч − длительность; срок — конец третьей недели (пн–вс, UTC)
    после недели сокращения. Гасит долг целиком один отдых (одним куском, не суммой; старые долги первыми) после сокращённого, не короче 9 ч,
    закончившиеся до срока: излишек над 45 ч у недельного и над 9 ч у суточного. Окно — ACT_DAYS дней:
    сокращённый отдых до начала окна не виден. Возвращает список от новых к старым:
    {start, end, hours, deficit, done, left, deadline, status: ok | open | overdue} (часы — секундами)."""
    import time
    now = float(now_ts or time.time())
    rests = sorted((hist or {}).get("rests") or [], key=lambda r: r["start"])
    t0 = (hist or {}).get("from") or 0
    debts = []
    desig = {id(r) for r in designate_weekly(rests, t0)}
    for r in rests:
        dur = r["end"] - r["start"]
        if r["start"] <= t0 + 60 and dur < WEEKLY_FULL_SEC:   # отдых, обрезанный началом окна, не берём (v3.361: кроме уже длиннее 45 ч)
            continue
        if id(r) in desig and WEEKLY_MIN_SEC <= dur < WEEKLY_FULL_SEC:
            debts.append({"start": r["start"], "end": r["end"], "hours": dur, "deficit": WEEKLY_FULL_SEC - dur,
                          "done": 0.0, "deadline": _week_start_utc(r["start"]) + 28 * 86400})
            continue
        if id(r) in desig and dur >= WEEKLY_FULL_SEC:
            spare = dur - WEEKLY_FULL_SEC
        else:                                # суточный или «большая 9-ка»: излишек над 11 ч
            spare = dur - COMP_MIN_REST_SEC if dur >= COMP_MIN_REST_SEC else 0   # решение Владимира 15.12: 9 ч база + компенсация (30:10 = 9 + 21)
        for dbt in debts:
            if spare <= 0:
                break
            # компенсация — одним куском к одному отдыху (к 9-ке или 45-ке); сумма излишков разных отдыхов не годится
            if dbt["end"] <= r["start"] and r["end"] <= dbt["deadline"] and dbt["done"] == 0 and spare >= dbt["deficit"]:
                dbt["done"] = dbt["deficit"]
                dbt["done_at"] = r["end"]            # v3.357: когда закрыт долг — конец отдыха, которым он погашен
                dbt["done_start"] = r["start"]       # v3.358: сам отдых-погашение — для подсветки строки в Truck Info
                spare -= dbt["deficit"]
    for dbt in debts:
        dbt["left"] = max(0.0, dbt["deficit"] - dbt["done"])
        dbt["status"] = "ok" if dbt["left"] < 60 else ("overdue" if now > dbt["deadline"] else "open")
    return debts[::-1]


def weekly_next(driver_id, now, moving=None):
    """Следующий недельный отдых водителя — той же цепочкой, что в Truck Info (`designate_weekly`), без сроков Mapon:
    {dl — начать не позже (конец последнего недельного + 6 суток), reduced_at — начало последнего, если он сокращённый
    (тогда следующий 45ка), rest_since — отдыхает с (или None)}; None — недельного в истории нет.
    Идущий отдых становится недельным, только когда набрал свою норму: 45 ч после сокращённого, 24 ч после полного."""
    hist, _ = get_driver_rests(driver_id)
    if not hist:
        return None
    rests, t0 = hist.get("rests") or [], hist.get("from") or 0
    if moving:
        rests = clip_rests_by_moving(rests, moving)
    cur = rests[-1] if rests and now - rests[-1]["end"] < 1800 else None
    desig = designate_weekly([r for r in rests if r is not cur], t0)
    reduced = lambda ds: bool(ds) and ds[-1]["end"] - ds[-1]["start"] < WEEKLY_FULL_SEC
    if cur and cur["end"] - cur["start"] >= (WEEKLY_FULL_SEC if reduced(desig) else WEEKLY_MIN_SEC):
        desig = designate_weekly(rests, t0)
    if not desig:
        return None
    return {"dl": desig[-1]["end"] + WEEKLY_PERIOD_SEC, "reduced_at": int(desig[-1]["start"]) if reduced(desig) else None,
            "rest_since": cur["start"] if cur else None}


def _weekly_next_crew(tacho, now):
    """weekly_next по каждому водителю экипажа (до двух); не посчиталось — None на его месте."""
    out = []
    for d in (tacho.get("drivers") or [])[:2]:
        try:
            out.append(weekly_next(d["driver_id"], now, None if _team(tacho) else tacho.get("moving")) if d.get("driver_id") else None)
        except Exception:
            out.append(None)
    return out


def weekly_for_tacho(tacho):
    """Недельный отдых экипажа: самый ранний срок и самый длинный нужный отдых из водителей."""
    best = None
    for d in tacho.get("drivers") or []:
        did = d.get("driver_id")
        if not did:
            continue
        w, _ = weekly_status(did)
        if not w or not w.get("deadline"):
            continue
        if best is None or w["deadline"] < best["deadline"]:
            best = dict(w)
        best["need_sec"] = max(best["need_sec"], w["need_sec"])
    return best


TEAM_DAY_SEC = 18 * 3600         # v1.47: экипаж — 18 ч вождения в сутки (20 — крайне редко, не считаем)


WEEK_MAX_SEC = 56 * 3600         # вождение за календарную неделю (пн 00:00 – вс 24:00 UTC)


FORTNIGHT_MAX_SEC = 90 * 3600    # за две соседние недели


TEAM_HIST_DAY_SEC = 10.5 * 3600  # v3.15: трак ехал дольше этого за сутки — значит экипаж


CREW_MEMORY_SEC = 14 * 24 * 3600   # v3.105: «видели экипаж по двум картам» помним 14 суток (пока тот же трак)


def crew_mode(tacho, override=None, drive_days=None, seen_ts=None, now=None):
    """v3.15: соло или экипаж. Возвращает (team, src, hist_max_sec).
    override "solo"/"team" — ручная правка диспетчера; иначе карта во втором слоте тахографа
    (два водителя — экипаж); если карта одна — история трака за неделю (сутки с ездой
    дольше TEAM_HIST_DAY_SEC — экипаж: второй водитель мог вынуть карту на стоянке);
    v3.105: иначе память строки — seen_ts (сек), когда по тахографу видели две карты: не старше CREW_MEMORY_SEC —
    экипаж ("memory"), вторая карта могла пропасть из Mapon (OI-3194: два дня 👥, потом «соло»)."""
    hist_max = max((drive_days or {}).values(), default=0.0)
    if override in ("solo", "team"):
        return override == "team", "manual", hist_max
    if len((tacho or {}).get("drivers") or []) >= 2:
        return True, "tacho", hist_max
    if hist_max > TEAM_HIST_DAY_SEC:
        return True, "hist", hist_max
    if seen_ts:
        import time
        t = float(now or time.time())
        if 0 <= t - float(seen_ts) <= CREW_MEMORY_SEC:
            return True, "memory", hist_max
    return False, "tacho", hist_max


GPS_REST_SEC = 9 * 3600      # v3.104: стоянка по GPS от 9 ч — суточный отдых, её конец — начало смены


GPS_TINY_M = 500             # короткий проезд (до 500 м и 15 мин — манёвр) стоянку не прерывает


GPS_FERRY_SEC = 30 * 60      # длинный (от 30 мин) и медленный проезд — паром: не вождение, для смены — отдых


GPS_FERRY_KMH = 45


GPS_STAND_REST_SEC = 3 * 3600   # v3.125: идущая стоянка по GPS от 3 ч (решение Владимира 15.10) — суточный отдых уже идёт (тахограф отстаёт)
GPS_STAND_FRESH_SEC = 2400      # конец стоянки в истории не старше 40 мин (кеш истории обновляется раз в 30 мин)


GPS_BLIND_SEC = 3600         # тахограф отстаёт от GPS больше чем на час — верим GPS


def gps_shift(segs, now_ts):
    """v3.104: смена по GPS-истории Mapon (route/list за ~48 ч). segs — [{k: route | stop, s, e, m (метры)}].
    Начало смены — конец последней стоянки от GPS_REST_SEC (манёвры и паромы стоянку не прерывают); driven —
    время в движении после неё (паром не считается). Такой стоянки в окне нет — None (смену не знаем).
    Возвращает {"start": ts, "driven": сек} или None."""
    now = float(now_ts)
    stat, drive, cur = [], [], None
    for g in sorted(segs or [], key=lambda x: x["s"]):
        s, e = float(g["s"]), min(float(g["e"]), now)
        if e <= s:
            continue
        dur, m = e - s, float(g.get("m") or 0)
        still = (g["k"] == "stop" or (m < GPS_TINY_M and dur < 900)
                 or (dur >= GPS_FERRY_SEC and m > 0 and (m / dur) * 3.6 < GPS_FERRY_KMH))   # дистанции нет (идущая поездка) — не паром
        if still:
            if cur is not None and s - cur[1] <= 300:
                cur[1] = max(cur[1], e)
            else:
                cur = [s, e]
                stat.append(cur)
        else:
            cur = None
            drive.append((s, e))
    rests = [x for x in stat if x[1] - x[0] >= GPS_REST_SEC]
    last = stat[-1] if stat else None
    stand = (now - last[0]) if (last and now - last[1] <= GPS_STAND_FRESH_SEC and not (drive and drive[-1][1] > last[1])) else 0.0
    if not rests:
        return {"start": None, "driven": 0.0, "stand": stand} if stand >= GPS_STAND_REST_SEC else None
    start = rests[-1][1]
    return {"start": start, "driven": sum(e - max(s, start) for s, e in drive if e > start), "stand": stand}


def tacho_driven(tacho):
    """v3.217: вождение за сегодня по тахографу, секунды: экипаж — сумма today.driving по картам, соло — у водителя
    за рулём (иначе у первого). None — у карт нет поля driving (старые данные и тестовые заготовки)."""
    drivers = (tacho or {}).get("drivers") or []
    if not drivers:
        return None
    def drv(d):                      # смена не начата (shift_start <= 0, как у OI-3576 после недельного отдыха) — вчерашнее не считаем
        t = (d or {}).get("today") or {}
        ss = t.get("shift_start")
        return 0 if ss is not None and float(ss) <= 0 and t.get("driving") is not None else t.get("driving")
    if _team(tacho):
        vals = [drv(d) for d in drivers]
    else:
        d0 = next((d for d in drivers if d.get("current_state") == "DRIVING"), drivers[0])
        vals = [drv(d0)]
    vals = [float(v) for v in vals if v is not None]
    return sum(vals) if vals else None


def team_day_left(drivers):
    """v3.217: остаток дня экипажа — не больше 18 ч минус вождение обоих. Остаток каждого водителя Mapon считает
    от 10 ч (расширения 10 ч не использованы), и сумма остатков давала 20 ч вместо потолка 18 ч — два часа
    «лишних». Нет второй карты — за второго свежие 9 ч (v3.15). Поля driving нет — как раньше, по остаткам."""
    rem = sum(float((d.get("today") or {}).get("driving_remaining") or 0) for d in drivers) \
        + (9 * 3600 if len(drivers) < 2 else 0)
    drv = [(d.get("today") or {}).get("driving") for d in drivers]
    if drv and all(v is not None for v in drv):
        rem = min(rem, TEAM_DAY_SEC - sum(float(v) for v in drv))
    return max(0.0, min(TEAM_DAY_SEC, rem))


def gps_adjust(tacho, day_left, day_max):
    """v3.104: остаток дня по тахографу против GPS-смены (tacho["gps"] из gps_shift). Если у Mapon нет вождения
    (карты не считаны, ddd не скачан — счётчики «чистые»), а по GPS в смене езды больше на GPS_BLIND_SEC, остаток —
    day_max минус вождение по GPS. Возвращает (day_left, fix | None); fix {start, driven, tacho, kind} — поправка
    применена; kind: "nocard" — экипаж, а карта одна (вторая не считана), "lag" — тахограф отстаёт.
    v3.217: сравниваем вождение (tacho_driven), а не остаток: у экипажа с двумя картами «18 ч − остаток» занижало
    вождение на 2 ч, и тревога «тахограф отстаёт» срабатывала у каждого такого экипажа."""
    g = (tacho or {}).get("gps")
    if not g or g.get("start") is None or day_left is None:
        return day_left, None
    implied = tacho_driven(tacho)
    if implied is None:
        implied = max(0.0, day_max - float(day_left))
    if float(g["driven"]) - implied <= GPS_BLIND_SEC:
        return day_left, None
    kind = "nocard" if (_team(tacho) and len(tacho.get("drivers") or []) < 2) else "lag"
    return max(0.0, day_max - float(g["driven"])), dict(g, tacho=implied, kind=kind)


def gps_rest_now(tacho, d0, rest_now):
    """v3.125: сколько машина уже отдыхает. Тахограф Mapon отстаёт (карты не считаны, состояние не REST) — а по GPS
    она стоит от GPS_STAND_REST_SEC: считаем, что суточный отдых идёт с начала этой стоянки. Едет по тахографу — без поправки."""
    g = (tacho or {}).get("gps")
    stand = float(g.get("stand") or 0) if g else 0.0
    if stand >= GPS_STAND_REST_SEC and stand > rest_now and d0.get("current_state") != "DRIVING":
        return stand
    return rest_now


def _team(tacho):
    """Экипаж: решение crew_mode (поле "team"), без него — по числу карт в тахографе."""
    if "team" in tacho:
        return bool(tacho["team"])
    return len(tacho["drivers"]) >= 2


def week_left_info(tacho):
    """v3.15: остаток вождения на неделю для одиночки (секунды) и какой лимит режет.
    Mapon отдаёт остаток недели уже с учётом правила 90 ч за две недели."""
    d0 = next((d for d in tacho["drivers"] if d.get("current_state") == "DRIVING"), tacho["drivers"][0])
    week = d0.get("week") or {}
    left = week.get("driving_remaining")
    if left is None:
        return None
    left = max(0.0, float(left))
    out = {"left": left, "limit": "56 ч"}
    driven = week.get("driving")
    if driven is not None:
        out["driven"] = float(driven)
        if left < WEEK_MAX_SEC - float(driven) - 60:
            out["limit"] = "90 ч за 2 недели"
    nfw = week.get("next_fixed_week_driving_remaining")
    if nfw is not None:
        out["next"] = float(nfw)
    return out


def _next_monday_utc(ts):
    """Ближайший понедельник 00:00 UTC после ts (граница недели тахографа)."""
    d = datetime.fromtimestamp(ts, timezone.utc)
    mon = (d - timedelta(days=d.weekday())).replace(hour=0, minute=0, second=0, microsecond=0)
    return (mon + timedelta(days=7)).timestamp()


# ---------- v3.39: один движок ETA — Флот, From → To и ⏱ калькулятор (правила — BACKLOG / CLAUDE.md) ----------
SOLO_DAY_SEC = 9 * 3600           # соло — 9 ч; 10-й час — вручную (ext_days)
EXT_SEC = 3600
BREAK_AFTER_SEC = 4.5 * 3600
SHIFT_SOLO_SEC = 15 * 3600        # окно смены соло
SHIFT_NIGHT_SEC = 11 * 3600       # смена хоть частично в 00:00–04:00 — 11 ч (9 вождения + 2 остальное)
SHIFT_TEAM_SEC = 21 * 3600
NIGHT_END_HOUR = 4
TZ_DEFAULT = ("Europe/Berlin", 1)
# страна, где машина -> пояс (ночь по местному времени)
COUNTRY_TZ = {
    "PT": ("Europe/Lisbon", 0), "IE": ("Europe/Dublin", 0), "GB": ("Europe/London", 0), "UK": ("Europe/London", 0),
    "LV": ("Europe/Riga", 2), "LT": ("Europe/Vilnius", 2), "EE": ("Europe/Tallinn", 2), "FI": ("Europe/Helsinki", 2),
    "RO": ("Europe/Bucharest", 2), "BG": ("Europe/Sofia", 2), "GR": ("Europe/Athens", 2), "UA": ("Europe/Kyiv", 2),
    "MD": ("Europe/Chisinau", 2), "TR": ("Europe/Istanbul", 3),
}


def country_tz(cc):
    return COUNTRY_TZ.get(str(cc or "").upper()[:2], TZ_DEFAULT)


def shift_window_end(start_ts, team=False, tz=TZ_DEFAULT):
    """Конец окна смены, начатой в start_ts. Экипаж — 21 ч. Соло: открыта 00:00–04:00 — 11 ч; после 04:00 — до 15 ч,
    но не дальше 00:00, а если ночь не обойти — 11 ч от начала (что больше)."""
    if team:
        return start_ts + SHIFT_TEAM_SEC
    loc = ts_zone(start_ts, tz[0], tz[1])
    if loc.hour < NIGHT_END_HOUR:
        return start_ts + SHIFT_NIGHT_SEC
    to_midnight = (24 * 3600) - (loc.hour * 3600 + loc.minute * 60 + loc.second)
    return start_ts + max(SHIFT_NIGHT_SEC, min(SHIFT_SOLO_SEC, to_midnight))


def plan(start_ts, dist_km, team=False, day_left=None, since_drive=0.0, rest_pref=9, shorts=3, first_rest=None,
         ext_days=(), extras=None, shifts=None, week_left=None, shift_start=None, tz=TZ_DEFAULT, stops=None):
    """Расклад рейса с start_ts (сек). Скорость 70 км/ч. Соло: 9 ч в день (+1 ч в днях ext_days), 4:30 → перерыв
    45 мин, отдых 9 ч (rest_pref 9 и остались сокращения shorts) или 11 ч, первый — first_rest, если задан; экипаж:
    18 ч, отдых 9 ч. Отдых — чистый, без запаса. Окно смены — shift_window_end (день 0 — от shift_start).
    extras {№ отдыха: +сек} — отдых длиннее (от 24 ч — недельный: неделя и сокращения заново); shifts {№ отдыха: сек}
    — встать на отдых раньше (вождения в этот день меньше). Неделя (week_left, соло) — только отметка wk.
    stops — км промежуточных точек: на каждой стоянка STOP_SEC (k: s); это работа — не перерыв 45 мин, since не сбрасывается (v3.482).
    Возвращает {ev: [{k: d|b|r|s, t0, t1 (сек), km0, km1, i, short, extra, shift}], eta_ts, wk: {ts, km} | None}."""
    v = TACHO_SPEED_KMH / 3600.0
    extras, shifts, ext = extras or {}, shifts or {}, set(ext_days or ())
    eps = 1e-6

    def m(i):
        return TEAM_DAY_SEC if team else SOLO_DAY_SEC + (EXT_SEC if i in ext else 0)

    cut = {}

    def allow(base, i):
        cut[i] = min(float(shifts.get(i, 0) or 0), base)
        return base - cut[i]

    t = float(start_ts)
    km_left, km_done = max(0.0, float(dist_km or 0)), 0.0
    since = 0.0 if team else float(since_drive or 0)
    sl = int(shorts or 0)
    d0 = m(0) if day_left is None else min(float(day_left), m(0))
    day = allow(max(0.0, d0), 0)
    win_end = shift_window_end(float(shift_start if shift_start is not None else t), team, tz)
    monday = _next_monday_utc(t)
    week_cap = None if (team or week_left is None) else max(0.0, float(week_left))
    week_driven, wk = 0.0, None
    if week_cap is not None and week_cap <= 0:
        wk = {"ts": t, "km": 0.0}
    ev = []
    n_rest = 0
    # точка — км или (км, ts): на выгрузке раньше своей даты ждём до ts (k: z — отдых в ожидании, q — просто ждём)
    stops = sorted(((float(x[0]), float(x[1])) if isinstance(x, (list, tuple)) else (float(x), 0.0)) for x in (stops or ()))
    stops = [s for s in stops if s[0] > 0.05]
    si = 0
    for _ in range(2000):
        if km_left <= 0.01:
            break
        while si < len(stops) and stops[si][0] <= km_done + 0.05:   # v3.482: дошли до промежуточной точки — стоим 30 мин (как Флот)
            wait = stops[si][1] - t
            if wait > 60:
                here = {"km0": km_done, "km1": km_done}
                if wait >= 9 * 3600:   # хватает на суточный отдых: день и окно смены новые; от 24 ч — недельный
                    ln = min(wait, 45 * 3600.0)
                    ev.append(dict(here, k="z", t0=t, t1=t + ln))
                    if wait - ln > 60:
                        ev.append(dict(here, k="q", t0=t + ln, t1=t + wait))
                    t += wait
                    since = 0.0
                    day = allow(m(n_rest), n_rest)
                    win_end = shift_window_end(t, team, tz)
                    if wait >= WEEKLY_MIN_SEC:
                        sl = 3
                        if wk is None and week_cap is not None:
                            week_driven, week_cap, monday = 0.0, WEEK_MAX_SEC, _next_monday_utc(t)
                else:
                    ev.append(dict(here, k="q", t0=t, t1=t + wait))
                    t += wait
                    if wait >= BREAK_SEC:
                        since = 0.0
            ev.append({"k": "s", "t0": t, "t1": t + STOP_SEC, "km0": km_done, "km1": km_done})
            t += STOP_SEC
            si += 1
        win = win_end - t
        can = day if team else min(day, BREAK_AFTER_SEC - since)
        can = min(can, win)
        if can <= eps:
            if not team and since >= BREAK_AFTER_SEC - eps and day > eps and win > BREAK_SEC + eps:
                ev.append({"k": "b", "t0": t, "t1": t + BREAK_SEC, "km0": km_done, "km1": km_done})
                t += BREAK_SEC
                since = 0.0
                continue
            i = n_rest
            if team:
                base = 9 * 3600
            elif i == 0 and first_rest:
                base = float(first_rest)
            else:
                base = 9 * 3600 if (rest_pref == 9 and sl > 0) else 11 * 3600
            add = float(extras.get(i, 0) or 0)
            ln = base + add
            short = (not team) and ln < 11 * 3600 and sl > 0
            if short:
                sl -= 1
            ev.append({"k": "r", "t0": t, "t1": t + ln, "km0": km_done, "km1": km_done, "i": i, "short": short,
                       "extra": add, "shift": cut.get(i, 0.0)})
            t += ln
            n_rest += 1
            since = 0.0
            day = allow(m(n_rest), n_rest)
            win_end = shift_window_end(t, team, tz)
            if ln >= WEEKLY_MIN_SEC:                 # недельный — неделя и сокращения заново
                sl = 3
                if wk is None and week_cap is not None:
                    week_driven, week_cap, monday = 0.0, WEEK_MAX_SEC, _next_monday_utc(t)
            continue
        d = min(can, km_left / v)
        if si < len(stops):
            d = min(d, max(eps, (stops[si][0] - km_done) / v))   # не проезжаем точку: у неё стоянка
        if wk is None and week_cap is not None:
            room = week_cap - week_driven
            if d >= room - 1e-9 and t + room < monday:
                wk = {"ts": t + room, "km": km_done + room * v}
        last = ev[-1] if ev else None
        if last and last["k"] == "d":
            last["t1"] += d
            last["km1"] += d * v
        else:
            ev.append({"k": "d", "t0": t, "t1": t + d, "km0": km_done, "km1": km_done + d * v})
        if t < monday:
            week_driven += min(d, max(0.0, monday - t))
        t += d
        km_left -= d * v
        km_done += d * v
        day -= d
        since += d
    # v3.229: остаток вождения дня и смены на момент прибытия — для вердикта фикс-времени точки
    return {"ev": ev, "eta_ts": t, "wk": wk, "day_left": max(0.0, day), "win_left": max(0.0, win_end - t)}


GPS_START_MAX_SEC = 24 * 3600   # v3.106: начало смены по GPS старше суток — не верим (стоянку не распознали)


def _shift_mapon(tacho, d0, team, fresh, pre, p, t_now):
    """v3.388: остаток смены на приезде по Mapon (shift_remaining), без ночного правила аппы (11 ч от начала) —
    для красного «опоздуна» по ТиО. Был отдых по пути или свежий день — окно смены уже новое, берём расчётное."""
    sr = (d0.get("today") or {}).get("shift_remaining")
    if team or fresh or pre or sr is None or any(e["k"] == "r" for e in p["ev"]):
        return p["win_left"]
    return max(p["win_left"], t_now + float(sr) - p["eta_ts"])


def _shift_start(tacho, d0, team, short_left, t):
    """v3.106: когда началась текущая смена (ts). Соло — по shift_remaining Mapon (13/15 ч). Экипаж — окно 21 ч:
    при двух картах по shift_remaining тахографа (самый ранний конец окна), и/или по GPS-стоянке ≥ 9 ч
    (tacho["gps"]); нет ни того ни другого — от сейчас."""
    if not team:
        sr = ((d0.get("today") or {}).get("shift_remaining"))
        if sr is None:
            return t
        return t - max(0.0, (SHIFT_SOLO_SEC if short_left > 0 else 13 * 3600) - float(sr))
    cands = []
    drivers = tacho.get("drivers") or []
    if len(drivers) >= 2:
        srs = [float((d.get("today") or {}).get("shift_remaining")) for d in drivers
               if (d.get("today") or {}).get("shift_remaining") is not None]
        if srs:
            cands.append(t - max(0.0, SHIFT_TEAM_SEC - min(srs)))
    g = tacho.get("gps")
    if g and g.get("start") is not None and 0 <= t - float(g["start"]) <= GPS_START_MAX_SEC:
        cands.append(float(g["start"]))
    return min(cands) if cands else t


def tacho_eta(tacho, dist_km, now_ts=None, weekly=None, no_week=False, ext_days=(), tz=TZ_DEFAULT):
    """Тахо-ETA машины по данным Mapon (v3.39 — через plan, правила калькулятора). Старт: стоит дольше нормы
    отдыха — свежий день; идёт перерыв 45 мин — дождаться конца; на суточном отдыхе и дня не осталось — добыть
    отдых до нормы (чисто) и свежий день; иначе — остаток дня из Mapon, окно смены — от её начала по Mapon.
    Неделя кончилась — только отметка (week.hit), ETA не сдвигаем. Возвращает eta_ts, stops [{kind, start, end}],
    team, first_limit_sec, week {left, need, next, hit}."""
    import time
    t = float(now_ts or time.time())
    t_now = t
    ext_days = ext_days or tacho.get("ext") or ()       # v3.39: 10-й час — отметка у строки Флота
    tz = tacho.get("tz") or tz                          # пояс страны, где машина (ночная смена)
    drivers = tacho["drivers"]
    team = _team(tacho)
    d0 = next((d for d in drivers if d.get("current_state") == "DRIVING"), drivers[0])
    today, week, nowd = d0.get("today", {}) or {}, d0.get("week", {}) or {}, d0.get("now", {}) or {}
    short_left = int(week.get("9h_rest_shortening_remaining") or 0)
    pre = []
    if team:
        day_left = team_day_left(drivers)   # v3.15: карта второго не вставлена — свежий; v3.217: потолок 18 ч минус вождение
        since = 0.0
    else:
        day_left = float(today.get("driving_remaining") or 0)
        since = float(nowd.get("driving") or 0)
    day_left, gfix = gps_adjust(tacho, day_left, TEAM_DAY_SEC if team else SOLO_DAY_SEC)   # v3.104
    shift_start = _shift_start(tacho, d0, team, short_left, t)   # v3.106: и для экипажа
    if gfix:
        shift_start = min(shift_start, gfix["start"])   # v3.104: окно смены — от начала по GPS
    first_rest = None if team else (float(today.get("daily_rest_min")) if today.get("daily_rest_min") else None)
    resting = d0.get("current_state") == "REST"
    rest_now = float(nowd.get("rest") or 0) if resting else 0.0
    rest_gps = gps_rest_now(tacho, d0, rest_now)     # v3.125: стоит по GPS, а тахограф отстаёт
    gstand, rest_now = rest_gps > rest_now, rest_gps
    need_rest = 9 * 3600 if (team or short_left > 0) else 11 * 3600
    fresh = False
    if rest_now >= need_rest:
        fresh = True                                   # стоит дольше суточного отдыха — едет сразу
    elif not team and resting and 0 < rest_now < BREAK_SEC:
        pre.append({"kind": "break", "start": t, "end": t + BREAK_SEC - rest_now})
        t += BREAK_SEC - rest_now
        since = 0.0
    elif not team and rest_now >= BREAK_SEC:
        since = 0.0                                    # перерыв уже отбыт
    if not fresh and rest_now >= 3 * 3600 and (day_left < 3600 or gstand):
        end = t + (need_rest - rest_now)               # добыть отдых до нормы — чисто
        pre.append({"kind": "daily", "start": t, "end": end})
        if need_rest == 9 * 3600 and not team:
            short_left -= 1
        t = end
        fresh = True
    if fresh:
        day_left, since, shift_start, first_rest, gfix = None, 0.0, t, None, None
    elif not team and 0 in set(ext_days or ()):
        day_left = day_left + EXT_SEC                 # 10-й час сегодня — к остатку из Mapon +1 ч
    week_left = None
    if not team and not no_week:
        week_left = float(week.get("driving_remaining") if week.get("driving_remaining") is not None else WEEK_MAX_SEC)
    p = plan(t, dist_km, team=team, day_left=day_left, since_drive=since, rest_pref=9, shorts=short_left,
             first_rest=first_rest, ext_days=ext_days, week_left=week_left, shift_start=shift_start, tz=tz)
    stops = pre + [{"kind": "break" if e["k"] == "b" else "daily", "start": e["t0"], "end": e["t1"]}
                   for e in p["ev"] if e["k"] != "d"]
    first_stop = next((s for s in stops), None)
    first_limit = (first_stop["start"] - float(now_ts or t)) if first_stop else None
    week_info = {"left": week_left, "need": max(0.0, float(dist_km or 0)) / (TACHO_SPEED_KMH / 3600.0),
                 "next": None, "hit": p["wk"] is not None}
    return {"eta_ts": p["eta_ts"], "stops": stops, "team": team, "first_limit_sec": first_limit, "week": week_info,
            "wk": p["wk"], "gps_fix": gfix, "left": {"drive": p["day_left"], "shift": p["win_left"], "shift_mapon": _shift_mapon(tacho, d0, team, fresh, pre, p, t_now)}}


def tacho_summary(tacho, sim=None, weekly=None):
    """Короткие строки для подсказки: "сегодня осталось 3:24", "отдых 26/09 01:15–11:15",
    недельный лимит вождения (одиночка)."""
    p = tacho_summary_parts(tacho, sim, weekly)
    return [x for x in p["head"] + p["stop"] + p["day"] + p["plan"] if x]


def tacho_summary_parts(tacho, sim=None, weekly=None):
    """v3.217: те же строки, но по частям: head — «экипаж», состояние; stop — «до остановки»; day — остаток дня
    (или «суточный отдых выполнен»); plan — неделя и отдыхи по плану. Всплывашке нужны plan / stop и день отдельно."""
    d0 = next((d for d in tacho["drivers"] if d.get("current_state") == "DRIVING"), tacho["drivers"][0])
    nowd, today = d0.get("now", {}) or {}, d0.get("today", {}) or {}
    loc = lambda ts: ts_west(ts).strftime("%d/%m %H:%M")
    head, stop, day, plan = [], [], [], []
    parts = head
    state ={"DRIVING": "едет", "REST": "отдыхает", "AVAILABLE": "готовность", "WORK": "работа"}.get(d0.get("current_state"), d0.get("current_state") or "")
    team = _team(tacho)
    if team:
        parts.append({"manual": "экипаж (вручную)", "hist": "экипаж (по истории: ехал > 10 ч за сутки)",
                      "memory": "экипаж (из памяти: две карты видели раньше, сейчас одна)"}
                     .get(tacho.get("crew_src"), "экипаж"))
    if state:
        rest_now = float(nowd.get("rest") or 0)
        parts.append(state + (f" {_hm(rest_now)}" if d0.get("current_state") == "REST" and rest_now >= 3600 else ""))
    parts = stop
    if d0.get("current_state") == "DRIVING" and nowd.get("driving_remaining") is not None:
        parts.append(f"до остановки {_hm(nowd.get('driving_remaining'))}")
    parts = day
    rest_now = float(nowd.get("rest") or 0) if d0.get("current_state") == "REST" else 0.0
    short_left = int((d0.get("week") or {}).get("9h_rest_shortening_remaining") or 0)
    gf = sim.get("gps_fix") if sim else None
    if rest_now >= (9 * 3600 if (team or short_left > 0) else 11 * 3600):
        parts.append("суточный отдых выполнен — может ехать")
    elif gf:        # v3.104: тахограф отстаёт от GPS — остаток по GPS
        day_max = TEAM_DAY_SEC if team else SOLO_DAY_SEC
        parts.append(f"сегодня осталось {_hm(max(0.0, day_max - gf['driven']))} (по GPS)")
        if gf.get("kind") == "nocard":      # v3.217: экипаж, а карта одна — это не «отстаёт»
            parts.append(f"⚠ вторая карта не считана: тахограф видит одного водителя ({_hm(gf['tacho'])}), в смене с "
                         f"{loc(gf['start'])} по GPS {_hm(gf['driven'])} вождения — считаем по GPS")
        else:
            parts.append(f"⚠ тахограф отстаёт от GPS: в смене с {loc(gf['start'])} по GPS {_hm(gf['driven'])} вождения, "
                         f"по тахографу {_hm(gf['tacho'])} — считаем по GPS")
    else:
        parts.append(f"сегодня осталось {_hm(today.get('driving_remaining'))}")
    parts = plan
    if sim and not team and sim.get("week"):
        w = sim["week"]
        if w.get("left") is not None:
            ok = w["left"] >= w["need"]
            parts.append(f"неделя: осталось {_hm(w['left'])}, нужно {_hm(w['need'])}"
                         + (" — хватает" if ok else f" — не хватает {_hm(w['need'] - w['left'])}"))
        if w.get("next") is not None:
            parts.append(f"с пн доступно {_hm(w['next'])} (правило 90 ч)")
    if sim:
        for st in [x for x in sim["stops"] if x["kind"] in ("daily", "weeklimit")][:3]:
            s_txt, e_txt = loc(st["start"]), loc(st["end"])
            same_day = s_txt[:5] == e_txt[:5]
            span = f"{s_txt}–{e_txt[-5:] if same_day else e_txt}"
            parts.append(f"отдых {span}" if st["kind"] == "daily" else f"стоп {span}: исчерпан лимит недели")
    return {"head": head, "stop": stop, "day": day, "plan": plan}


def _ni(v):
    """Число в целые секунды или None (Mapon может не прислать поле)."""
    try:
        return None if v is None else int(round(float(v)))
    except (TypeError, ValueError):
        return None


def _blk(d, keys):
    """Выбрать из блока Mapon (now / today / week) нужные поля, числами."""
    return {k: _ni((d or {}).get(src)) for k, src in keys}


def tacho_panel(tacho, sim=None, weekly=None, now_ts=None):
    """v3.217: числа для всплывашки статуса «как Mapon» (static/tacho-pop.js): по каждому водителю now / today /
    week из driving_time_extended, смена и отдыхи (метки времени — UTC, время рисует браузер по Риге), сверка с GPS,
    остаток дня экипажа / соло, строки «План» (до остановки, отдых по плану, неделя). Только показ — расчёт ETA не трогает."""
    import time
    t = float(now_ts or time.time())
    team = _team(tacho)
    drivers = tacho.get("drivers") or []
    day_max = TEAM_DAY_SEC if team else SOLO_DAY_SEC
    out_d = []
    nxt = _weekly_next_crew(tacho, t)
    for d in drivers[:2]:
        w = d.get("week") or {}
        out_d.append({
            "name": " ".join(filter(None, [(d.get("driver_name") or "").strip(), (d.get("driver_surname") or "").strip()])),
            "state": d.get("current_state"),
            "now": _blk(d.get("now"), [("driving", "driving"), ("rem", "driving_remaining"), ("avail", "driving_available"),
                                       ("rest", "rest")]),
            "today": _blk(d.get("today"), [("driving", "driving"), ("rem", "driving_remaining"), ("avail", "driving_available"),
                                           ("shift", "shift"), ("shift_start", "shift_start"), ("shift_avail", "shift_available"),
                                           ("rest_start", "daily_rest_start")]),
            "week": dict(_blk(w, [("driving", "driving"), ("rem", "driving_remaining"), ("avail", "driving_available"),
                                  ("prev", "previous_week_driving"), ("next", "next_fixed_week_driving_remaining"),
                                  ("rest_start", "weekly_rest_start"), ("rest_min", "weekly_rest_min")]),
                         ext=[_ni(w.get("10h_driving_extensions_used")), _ni(w.get("10h_driving_extensions_available"))],
                         short=[_ni(w.get("9h_rest_shortening_used")), _ni(w.get("9h_rest_shortening_available"))]),
        })
        own = nxt[len(out_d) - 1]                          # срок недельного — как в Truck Info и во Флоте; Mapon — в подсказке
        if own:
            wk = out_d[-1]["week"]
            wk["rest_start_mapon"], wk["rest_start"] = wk.get("rest_start"), _ni(own["dl"])
    p = tacho_summary_parts(tacho, sim, weekly)
    # v3.223: недельный отдых экипажа — один на всех, по более строгому водителю (Mapon: weekly_rest_min, 24 / 45 ч)
    mins = [m for m in ((d["week"] or {}).get("rest_min") for d in out_d) if isinstance(m, (int, float)) and m > 0]
    need = max(mins) if mins else None
    if need is None:                                      # Mapon поля не дал — считаем по истории отдыхов
        try:
            wk = weekly_for_tacho(tacho)
            need = wk.get("need_sec") if wk else None
        except Exception:
            need = None
    rule45, need_mapon = False, None
    try:                                                  # v3.234: правило 45ка (как у значка у ETA) — и в плитке
        wr = weekly_rest_info(tacho, t)
        if wr and (wr.get("rule45") or wr.get("rule24")):
            rule45, need_mapon, need = bool(wr.get("rule45")), wr.get("need_mapon"), wr["need"]
    except Exception:
        pass
    rest_done = any(x.startswith("суточный отдых выполнен") for x in p["day"])
    d0 = next((d for d in drivers if d.get("current_state") == "DRIVING"), drivers[0]) if drivers else {}
    base = team_day_left(drivers) if team else float((d0.get("today") or {}).get("driving_remaining") or 0)
    left, fix = (day_max, None) if rest_done else gps_adjust(tacho, base, day_max)
    g = tacho.get("gps") or {}
    return {
        "at": int(t), "team": bool(team), "day_max": int(day_max),
        "drivers": out_d,
        "weekly_need": _ni(need), "weekly_mixed": len(set(mins)) > 1,
        "weekly_rule45": rule45, "weekly_need_mapon": _ni(need_mapon),
        "gps": {"start": _ni(g.get("start")), "driven": _ni(g.get("driven"))} if g.get("start") is not None else None,
        "tacho_driven": _ni(tacho_driven(tacho)),
        "fix": {"kind": fix.get("kind"), "driven": _ni(fix["driven"]), "tacho": _ni(fix["tacho"])} if fix else None,
        "left": _ni(left), "left_src": "gps" if fix else "tacho",
        "plan": [x for x in p["stop"] + [y for y in p["day"] if y.startswith("суточный отдых выполнен")] + p["plan"] if x],
    }


def tacho_no_subscription(err):
    """v3.30: Mapon 1015 «Endpoint needs Tachograph remote download subscription» — у юнита не подключено
    удалённое считывание тахографа: данных не будет, пока не подключат (не временный сбой)."""
    e = str(err or "")
    return "1015" in e or "remote download subscription" in e.lower()


def calc_seed(tacho, now_ts=None):
    """v3.31: стартовые данные машины для ⏱ ETA-калькулятора (клик по строке Флота): экипаж / соло, остаток
    вождения на момент выезда, через сколько выезд (стоит на суточном отдыхе — до конца отдыха, чистого,
    без запаса: запас в калькуляторе диспетчер добавляет сам), оставшиеся 9-ки и недельный остаток (соло).
    Начало — то же, что у tacho_eta: стоит дольше нормы отдыха — свежий день; на отдыхе и дня не осталось —
    выезд после отдыха со свежим днём; иначе — сколько осталось сегодня. Часы, с точностью до 15 мин."""
    drivers = tacho["drivers"]
    team = _team(tacho)
    d0 = next((d for d in drivers if d.get("current_state") == "DRIVING"), drivers[0])
    today = d0.get("today", {}) or {}
    week = d0.get("week", {}) or {}
    nowd = d0.get("now", {}) or {}
    short_left = int(week.get("9h_rest_shortening_remaining") or 0)
    day_max = TEAM_DAY_SEC if team else 9 * 3600
    if team:
        day_left = team_day_left(drivers)
    else:
        day_left = float(today.get("driving_remaining") or 0)
    day_left, gfix = gps_adjust(tacho, day_left, day_max)    # v3.104: остаток по GPS, если тахограф отстаёт
    rest_now = float(nowd.get("rest") or 0) if d0.get("current_state") == "REST" else 0.0
    rest_tacho = rest_now                            # v3.145: отдых по тахографу (резерв, если GPS не даёт стоянку)
    rest_gps = gps_rest_now(tacho, d0, rest_now)     # v3.125
    gstand, rest_now = rest_gps > rest_now, rest_gps
    need_rest = 9 * 3600 if (team or short_left > 0) else 11 * 3600
    shift = 0.0
    if rest_now >= need_rest:
        day_left, gfix = day_max, None
    elif rest_now >= 3 * 3600 and (day_left < 3600 or gstand):
        shift = need_rest - rest_now
        day_left = day_max
        if need_rest == 9 * 3600 and not team:
            short_left -= 1
    q = lambda sec: round(max(0.0, sec) / 900) / 4   # noqa: E731 — часы с шагом 15 мин
    out = {"team": team, "left_h": min(q(day_left), day_max / 3600), "shift_h": q(shift),
           "resting": shift > 0, "shorts": max(0, min(3, short_left))}
    if not team:
        wl = week.get("driving_remaining")
        out["week_left_h"] = min(56.0, q(float(wl))) if wl is not None else None
    if tacho.get("nocard"):              # v3.29: подменный тахограф «отдохнул» — недельного остатка не знаем
        out["nocard"] = True
        out.pop("week_left_h", None)
    if gfix:
        out["gps_fix"] = True            # v3.104: остаток вождения — по GPS (тахограф отстаёт)
    g0 = tacho.get("gps")
    if g0 and float(g0.get("stand") or 0) > 0 and d0.get("current_state") != "DRIVING":
        out["stand_h"] = round(float(g0["stand"]) / 3600, 2)   # v3.125: сколько уже стоит — калькулятор прибавляет к сдвигу выезда
    if rest_tacho > 0:
        out["rest_h"] = round(rest_tacho / 3600, 2)            # v3.145: сколько уже стоит по тахографу — «N:MM назад» в ⏱, если GPS молчит
    if shift <= 0 and rest_now < need_rest:      # v3.106: сколько окна смены уже съедено — калькулятору
        import time
        t = float(now_ts or time.time())
        st = _shift_start(tacho, d0, team, short_left, t)
        if gfix:
            st = min(st, gfix["start"])
        used = max(0.0, t - st)
        if used > 0:
            out["used_h"] = round(used / 3600, 2)
            out["start_ts"] = int(st)                                   # v3.107: для заметки калькулятора
            out["end_ts"] = int(shift_window_end(st, team, tacho.get("tz") or TZ_DEFAULT))
            g = tacho.get("gps")
            if g:
                out["driven_h"] = round(float(g["driven"]) / 3600, 2)
            out["shift_src"] = "gps" if (gfix or (g and not (team and len(tacho["drivers"]) >= 2))) else "tacho"
    return out


FRESH_SOLO_TACHO = {"drivers": [{
    "current_state": "REST", "now": {"rest": 11 * 3600, "driving": 0},
    "today": {"driving_remaining": 9 * 3600, "shift_remaining": 13 * 3600, "daily_rest_min": 11 * 3600},
    "week": {"driving_remaining": 56 * 3600, "10h_driving_extensions_remaining": 2,
             "9h_rest_shortening_remaining": 3, "weekly_rest_min": 45 * 3600}}]}


def _calc_shift_start(p, etd, now):
    """v3.106: начало смены в калькуляторе — реальное (shiftStartMs из seed), а не ETD; не раньше суток назад."""
    ms = p.get("shiftStartMs")
    try:
        st = float(ms) / 1000.0 if ms not in (None, "") else None
    except (TypeError, ValueError):
        st = None
    if st is None or st >= etd or now - st > GPS_START_MAX_SEC:
        return etd
    if shift_window_end(st, bool(p.get("team")), TZ_DEFAULT) <= etd:
        return etd   # сдвиг выезда ушёл за конец окна старой смены — между ними был отдых, смена новая: с выезда
    return st


def calc_plan(p):
    """v3.39: ⏱ калькулятор — расклад тем же движком (plan), что Флот и From → To. p — поля калькулятора:
    dist (км), shiftH (сдвиг выезда, ч), leftH (остаток вождения, ч), team, rest (9 | 11), shorts, wkLeft (ч, соло),
    extras / shifts ({№ отдыха: ч}), ext ([№ дня с 10-м часом]), nowMs. Времена в ответе — часы от ETD (как раньше
    в браузере), etd / eta — мс, EU time считает браузер."""
    H = 3600.0
    now = float(p.get("nowMs") or 0) / 1000.0
    if not now:
        import time
        now = time.time()
    etd = -(-now // 900) * 900 + max(0.0, float(p.get("shiftH") or 0)) * H     # ETD — вверх до 15 мин + сдвиг
    team = bool(p.get("team"))
    hrs = lambda d: {int(k): float(v) * H for k, v in (d or {}).items() if float(v or 0) > 0}   # noqa: E731
    wk_left = None if team or p.get("wkLeft") in (None, "") else max(0.0, float(p.get("wkLeft"))) * H
    day_left = max(0.0, float(p.get("leftH") or 0)) * H
    shift_start = _calc_shift_start(p, etd, now)
    shift_sec = max(0.0, float(p.get("shiftH") or 0)) * H
    manual_left = bool(p.get("leftManual"))   # v3.185: остаток вводил диспетчер — при сдвиге ≥ отдыха не сбрасываем на свежий день
    # свежий день: 9 ч (экипаж 18); 10-й час первого дня («д1 +1 ч») сохраняем — раньше он терялся при сдвиге выезда
    fresh_day = TEAM_DAY_SEC if team else SOLO_DAY_SEC + (EXT_SEC if 0 in {int(x) for x in (p.get("ext") or [])} else 0)
    if shift_sec > 0 and float(p.get("standH") or 0) * H + shift_sec >= int(p.get("rest") or 9) * H:
        day_left, shift_start = (day_left if manual_left else fresh_day), etd   # v3.125: стоит + сдвиг = отдых отбыт — свежий день (v3.185: остаток, введённый диспетчером руками, сохраняем — «холодный» расчёт с уменьшенной сменой)
    rest_end = float(p.get("restEndMs") or 0) / 1000.0
    if rest_end and etd >= rest_end:   # v3.140: диспетчер отметил «встал на отдых» — выезд после его конца = свежий день
        day_left, shift_start = (day_left if manual_left else fresh_day), etd
    r = plan(etd, float(p.get("dist") or 0), team=team, day_left=day_left,
             rest_pref=int(p.get("rest") or 9), shorts=int(p.get("shorts") or 0),
             ext_days=[int(x) for x in (p.get("ext") or [])], extras=hrs(p.get("extras")), shifts=hrs(p.get("shifts")),
             week_left=wk_left, shift_start=shift_start, tz=TZ_DEFAULT,
             stops=[x if isinstance(x, (list, tuple)) else float(x) for x in (p.get("stops") or [])])
    ev = []
    for e in r["ev"]:
        x = dict(e, t0=(e["t0"] - etd) / H, t1=(e["t1"] - etd) / H)
        if e["k"] == "r":
            x.update(extra=e["extra"] / H, shift=e["shift"] / H)
        ev.append(x)
    eta = -(-r["eta_ts"] // 900) * 900
    dist = max(0.0, float(p.get("dist") or 0))
    return {"ev": ev, "etd": etd * 1000, "eta": eta * 1000, "dist": dist, "drive": dist / TACHO_SPEED_KMH,
            "wk": {"ms": r["wk"]["ts"] * 1000, "km": r["wk"]["km"]} if r["wk"] else None,
            "wkLeft": (wk_left / H) if wk_left is not None else None,
            "dayLeft": r["day_left"] / H, "winLeft": r["win_left"] / H,   # остаток вождения дня и окна смены на прибытии (ч) — штриховка на шкале дней
            "win0": shift_window_end(float(shift_start if shift_start is not None else etd), team, TZ_DEFAULT) * 1000}   # конец окна смены дня 1 (подсказка у «д1 +1 ч»)
