"""v3.493: хронология завершённого трипа — отметки из строки, окно, цепочка тягачей, дозапись в fleet_hist."""
import json
import unittest
from datetime import datetime
from unittest import mock
from zoneinfo import ZoneInfo

from tests import A
from fetat.domain.trip_history import clean_marks, done_window, row_marks
from fetat.services import trip_hist
from fetat.store.fleet_store import FLEET_DONE, FLEET_HIST, done_record

B = ZoneInfo("Europe/Berlin")


def t(s):
    return datetime.fromisoformat(s).replace(tzinfo=B).timestamp()


NOW = t("2026-12-22 23:00")
ROW = {"unit": "AB-1", "target": "X", "extra": [{"target": "Y"}, {"target": ""}],
       "doneSeen": {"X": "18/12 10:00", "Y": "20/12 12:00"}}


def seg(tp, a, b, km=0):
    return {"type": tp, "start": {"time": t(a), "lat": 1.5, "lng": 2.5}, "end": {"time": t(b)}, "distance": km * 1000}


RAW = [seg("stop", "2026-12-18 07:00", "2026-12-18 10:00"), seg("route", "2026-12-18 10:00", "2026-12-18 14:00", 300),
       seg("stop", "2026-12-18 14:00", "2026-12-20 08:00"), seg("route", "2026-12-20 08:00", "2026-12-20 11:00", 200),
       seg("stop", "2026-12-20 11:00", "2026-12-20 12:00"), seg("route", "2026-12-20 12:00", "2026-12-20 16:00", 333)]


class WindowTest(unittest.TestCase):
    def test_window_from_row(self):
        w = done_window(ROW, 0, t("2026-12-21 09:00"), NOW)
        self.assertEqual((w["start"], w["end"], w["flags"]), (t("2026-12-18 10:00"), t("2026-12-20 12:00"), []))

    def test_marks_priority(self):
        row = dict(ROW, doneSeen={"X": "18/12 10:00"}, done={"1": True}, doneBy={"1": {"eu": "21/12 08:00"}})
        self.assertEqual(row_marks(row)[0], [{"n": 1, "at": "18/12 10:00"}, {"n": 2, "at": "21/12 08:00"}])
        given = clean_marks([{"i": 1, "at": "20/12 12:00", "msrc": "mapon"}, {"i": 0, "at": "мусор"}, 5])
        self.assertEqual(row_marks(row, given)[0][1], {"n": 2, "at": "20/12 12:00"})
        self.assertEqual(len(row_marks(dict(row, done={"1": False}))[0]), 1)

    def test_one_point_and_old(self):
        one = {"unit": "AB-1", "target": "X", "doneSeen": {"X": "20/12 12:00"}}
        self.assertIsNone(done_window(one, 0, t("2026-12-21 09:00"), NOW))
        w = done_window(one, t("2026-12-19 09:00"), t("2026-12-21 09:00"), NOW)
        self.assertEqual((w["start"], w["flags"]), (t("2026-12-19 09:00"), ["created"]))
        self.assertIsNone(done_window(ROW, 0, t("2026-12-21 09:00"), NOW + 40 * 86400))
        self.assertEqual(done_window(ROW, 0, t("2026-12-21 09:00"), NOW + 27.5 * 86400)["flags"], ["cut"])

    def test_chain(self):
        sw = {"from": "ZZ-9", "to": "AB-1", "at": t("2026-12-19 10:00") * 1000}
        row = dict(ROW, extra=[{"target": "M", "swap": sw}, {"target": "Y"}])
        self.assertEqual(done_window(row, 0, t("2026-12-21 09:00"), NOW)["flags"], [])
        self.assertEqual(done_window(dict(row, unit="CC-3"), 0, t("2026-12-21 09:00"), NOW)["flags"], ["chain"])


class FillTest(unittest.TestCase):
    def setUp(self):
        FLEET_DONE.docs.clear()
        FLEET_HIST.docs.clear()
        trip_hist._TRIP_HIST.clear()
        trip_hist._queue.update(at=0.0, ids=[])
        for p in (mock.patch.object(trip_hist, "_find_by_name", return_value=lambda q: {"unit_id": 1, "number": q}),
                  mock.patch.object(trip_hist.time, "time", return_value=NOW)):
            p.start()
            self.addCleanup(p.stop)
        self.addCleanup(FLEET_DONE.docs.clear)
        self.addCleanup(trip_hist._queue.update, at=0.0, ids=[])

    def _done(self, rid, completed, row=ROW):
        FLEET_DONE.put(rid, done_record({"data": row, "meta": {}}, "a", completed * 1000))

    def test_fill_saves_history(self):
        self._done("1", t("2026-12-21 09:00"))
        self._done("2", NOW - 3600)                 # завершён час назад — рано
        with mock.patch.object(trip_hist, "_route_list", return_value=RAW):
            r = trip_hist.fill_pending(5)
        self.assertEqual((r["ok"], r["err"], r["left"]), (1, 0, 1))
        rec = FLEET_HIST.get("1")
        h = json.loads(rec["hist"])
        self.assertEqual((h["tot"]["km"], h["tot"]["D"]), (500, 7 * 3600))      # езда после последней точки не попала
        self.assertEqual(json.loads(rec["raw"])[0]["segs"][0], [1, int(t("2026-12-18 10:00")), int(t("2026-12-18 14:00")), 300.0, 1.5, 2.5])
        self.assertEqual(FLEET_DONE.get("1")["hist_state"], "ok")
        j = A.app.test_client().get("/api/fleet/hist?id=1").get_json()
        self.assertEqual(j["hist"]["tot"]["km"], 500)

    def test_mapon_error_retries(self):
        self._done("1", t("2026-12-21 09:00"))
        with mock.patch.object(trip_hist, "_route_list", side_effect=RuntimeError("limit")):
            self.assertEqual(trip_hist.fill_pending(5)["err"], 1)
        self.assertFalse(FLEET_DONE.get("1").get("hist_state"))
        with mock.patch.object(trip_hist, "_route_list", return_value=RAW):
            self.assertEqual(trip_hist.fill_pending(5)["ok"], 0)                # до перечитывания очереди не трогаем
            self.assertEqual(trip_hist.fill_pending(5, force=True)["ok"], 1)

    def test_empty_gives_up(self):
        self._done("1", t("2026-12-21 09:00"))
        with mock.patch.object(trip_hist, "_route_list", return_value=[]):
            for _ in range(3):
                trip_hist._TRIP_HIST.clear()
                trip_hist.fill_pending(5, force=True)
        self.assertEqual(FLEET_DONE.get("1")["hist_state"], "none")

    def test_swap_legs(self):
        sw = {"from": "ZZ-9", "to": "AB-1", "at": t("2026-12-19 10:00") * 1000}
        self._done("1", t("2026-12-21 09:00"), dict(ROW, extra=[{"target": "M", "swap": sw}, {"target": "Y"}]))
        with mock.patch.object(trip_hist, "_route_list", return_value=RAW):
            self.assertEqual(trip_hist.fill_pending(5)["ok"], 1)
        self.assertEqual([g["unit"] for g in json.loads(FLEET_HIST.get("1")["hist"])["legs"]], ["ZZ-9", "AB-1"])


if __name__ == "__main__":
    unittest.main()
