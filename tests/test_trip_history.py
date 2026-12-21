"""v3.486: ⏱ «История трипа» — разметка стоянок и раскладка по суткам (Europe/Berlin)."""
import unittest
from datetime import datetime
from zoneinfo import ZoneInfo

from fetat.domain.trip_history import build, parse_marks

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
        self.assertEqual(datetime.fromtimestamp(m[0]["ts"], ZoneInfo("Europe/Riga")).strftime("%d/%m %H:%M"), "16/12 21:28")


if __name__ == "__main__":
    unittest.main()
