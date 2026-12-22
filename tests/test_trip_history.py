"""v3.486: ⏱ «История трипа» — разметка стоянок и раскладка по суткам (Europe/Berlin)."""
import unittest
from datetime import datetime
from zoneinfo import ZoneInfo

from fetat.domain.trip_history import build, leg_marks, parse_marks, split_legs, swap_moments

B = ZoneInfo("Europe/Berlin")


def t(s):
    return datetime.fromisoformat(s).replace(tzinfo=B).timestamp()


def seg(tp, a, b, km=0):
    return {"type": tp, "start": t(a), "end": t(b), "distance_km": km}


class TripHistoryTest(unittest.TestCase):
    def test_kinds_and_days(self):
        raw = [seg("stop", "2026-12-16 08:00", "2026-12-16 09:00"),          # на точке (✓ в 08:30)
               seg("route", "2026-12-16 09:00", "2026-12-16 13:30", 360),
               seg("stop", "2026-12-16 13:30", "2026-12-16 14:15"),          # перерыв 45 мин
               seg("route", "2026-12-16 14:15", "2026-12-16 18:00", 300),
               seg("stop", "2026-12-16 18:00", "2026-12-17 05:00"),          # суточный 11 ч — через полночь
               seg("route", "2026-12-17 05:00", "2026-12-17 06:00", 80)]
        r = build(raw, t("2026-12-16 08:30"), t("2026-12-17 07:00"), [{"n": 1, "ts": t("2026-12-16 08:30")}])
        self.assertEqual([d["d"] for d in r["days"]], ["2026-12-16", "2026-12-17"])
        kinds = [s[2] for s in r["days"][0]["segs"]]
        self.assertEqual(kinds, ["S", "D", "B", "D", "R"])
        self.assertEqual(r["tot"]["D"], (4.5 + 3.75 + 1) * 3600)
        self.assertEqual(r["tot"]["R"], 11 * 3600)
        self.assertEqual(r["tot"]["km"], 740)
        self.assertEqual(r["days"][1]["tot"]["R"], 5 * 3600)

    def test_open_stop_till_now(self):
        """v3.489: машина стоит сейчас — Mapon ещё не отдал этот отрезок; стоянка тянется до «сейчас»."""
        r = build([seg("route", "2026-12-20 12:00", "2026-12-20 22:00", 800)], t("2026-12-20 12:00"), t("2026-12-21 07:00"))
        self.assertEqual(r["days"][1]["segs"][-1][2], "R")
        self.assertEqual(r["tot"]["R"], 9 * 3600)

    def test_weekly_and_parse(self):
        r = build([seg("stop", "2026-12-16 00:00", "2026-12-17 06:00")], t("2026-12-16 00:00"), t("2026-12-17 06:00"))
        self.assertEqual({s[2] for d in r["days"] for s in d["segs"]}, {"W"})
        m = parse_marks([{"n": 2, "at": "16/12 21:28"}, {"n": 3, "at": "плохо"}], t("2026-12-20 12:00"))
        self.assertEqual(len(m), 1)
        self.assertEqual(datetime.fromtimestamp(m[0]["ts"], B).strftime("%d/%m %H:%M"), "16/12 21:28")

    def test_swap_moment(self):
        now, at = t("2026-12-20 12:00"), t("2026-12-19 10:00") * 1000
        s = {"n": 5, "from": "OS-1", "to": "OM-2", "at": "19/12 15:00", "swap_at": at}
        self.assertEqual(swap_moments([dict(s, msrc="click")], now)[0]["ts"], t("2026-12-19 10:00"))    # ручная ✓ — время нажатия, берём swap.at
        self.assertEqual(swap_moments([dict(s, auto=True)], now)[0]["ts"], t("2026-12-19 15:00"))
        self.assertEqual(swap_moments([dict(s, msrc="mapon")], now)[0]["ts"], t("2026-12-19 15:00"))
        self.assertEqual(swap_moments([dict(s, msrc="click", swap_at=None)], now)[0]["ts"], t("2026-12-19 15:00"))
        self.assertEqual(swap_moments([{"n": 5, "from": "OS-1"}, None], now), [])

    def test_swap_legs(self):
        """v3.492: до перецепа — путь старого тягача, после — нового; чужой путь нового до встречи не показываем."""
        start, sw, now = t("2026-12-18 08:00"), t("2026-12-18 14:00"), t("2026-12-18 20:00")
        mom = swap_moments([{"n": 2, "from": "OS-1", "to": "OM-2", "swap_at": sw * 1000}], now)
        legs = split_legs(mom, "OM-2", start, now)
        self.assertEqual(legs, [("OS-1", start, sw), ("OM-2", sw, now)])
        raws = [[seg("route", "2026-12-18 08:00", "2026-12-18 13:30", 400), seg("route", "2026-12-18 16:00", "2026-12-18 18:00", 150)],
                [seg("route", "2026-12-18 09:00", "2026-12-18 12:00", 240), seg("stop", "2026-12-18 12:00", "2026-12-18 15:00"),
                 seg("route", "2026-12-18 15:00", "2026-12-18 19:00", 300)]]
        marks = leg_marks([{"n": 1, "ts": start}, {"n": 2, "ts": now - 60}], mom)
        self.assertEqual([(m["n"], m["ts"]) for m in marks], [(1, start), (2, sw)])
        r = build(None, start, now, marks, legs=[{"unit": u, "from": a, "to": b, "raw": w} for (u, a, b), w in zip(legs, raws)])
        self.assertEqual([(s[2], s[3]) for s in r["days"][0]["segs"]], [("D", 0), ("S", 0), ("S", 1), ("D", 1), ("B", 1)])
        self.assertEqual([(g["unit"], g["tot"]["km"]) for g in r["legs"]], [("OS-1", 400), ("OM-2", 300)])
        self.assertEqual(r["tot"]["km"], 700)
        self.assertEqual(r["marks"][1]["swap"], ["OS-1", "OM-2"])

    def test_double_swap(self):
        now = t("2026-12-20 12:00")
        mom = swap_moments([{"n": 4, "from": "B-2", "to": "C-3", "swap_at": t("2026-12-19 10:00") * 1000},
                            {"n": 2, "from": "A-1", "to": "B-2", "swap_at": t("2026-12-18 10:00") * 1000}], now)
        self.assertEqual([x[0] for x in split_legs(mom, "C-3", t("2026-12-17 08:00"), now)], ["A-1", "B-2", "C-3"])


if __name__ == "__main__":
    unittest.main()
