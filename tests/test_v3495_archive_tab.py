"""v3.495: вкладка «Архив трипов» — выборка за период, точки и время ✓, права на возврат, коды загрузки / выгрузки."""
import json
import unittest
from unittest import mock

from tests import A
from fetat.api import fleet as fleet_api
from fetat.domain.trip_archive import archive_row, ends, place_at
from fetat.services import trip_codes
from fetat.store.fleet_store import FLEET_DONE, FLEET_HIST, done_record

OWNER = {"X-Goog-Authenticated-User-Email": "accounts.google.com:janis@gmail.com"}
OTHER = {"X-Goog-Authenticated-User-Email": "accounts.google.com:ladins@gmail.com"}
ROW = {"unit": "AB-1", "trailer": "C-1", "client": "Bama ", "disp": "janis@gmail.com", "target": "ES08", "lo": "L", "crew": "team",
       "extra": [{"target": "M", "lo": "L", "swap": {"from": "ZZ-9", "to": "AB-1", "at": 1}}, {"target": "SE10", "lo": "O"}, {"target": ""}],
       "doneSeen": {"ES08": "18/12 10:00"}, "doneArr": {"ES08": "18/12 09:00"}, "done": {"2": True}, "doneBy": {"2": {"eu": "20/12 12:00"}}}


class ArchiveTabTest(unittest.TestCase):
    def setUp(self):
        FLEET_DONE.docs.clear()
        FLEET_HIST.docs.clear()
        self.addCleanup(FLEET_DONE.docs.clear)
        self.addCleanup(FLEET_HIST.docs.clear)
        p = mock.patch.object(fleet_api, "can_assign", return_value=False)
        p.start()
        self.addCleanup(p.stop)
        self.c = A.app.test_client()

    def test_row(self):
        r = archive_row(dict(done_record({"data": ROW, "meta": {}}, "u", 5000), id="7"))
        self.assertEqual([(p["n"], p["lo"], p["a"], p["d"], p["click"]) for p in r["pts"]],
                         [(1, "L", "18/12 09:00", "18/12 10:00", False), (2, "L", "", "", False), (3, "O", "", "20/12 12:00", True)])
        self.assertEqual((r["cl"], r["team"], r["pts"][1]["swap"], r["tot"], r["state"]), ("Bama", True, ["ZZ-9", "AB-1"], None, ""))

    def test_period_order_and_rights(self):
        for rid, at in (("1", 1000), ("2", 3000), ("3", 2000)):
            FLEET_DONE.put(rid, done_record({"data": ROW, "meta": {}}, "u", at))
        j = self.c.get("/api/fleet/archive?since=2000", headers=OWNER).get_json()
        self.assertEqual([r["id"] for r in j["rows"]], ["2", "3"])
        self.assertTrue(j["rows"][0]["can"])
        self.assertFalse(self.c.get("/api/fleet/archive", headers=OTHER).get_json()["rows"][0]["can"])
        self.assertEqual(self.c.get("/api/fleet/archive?since=x").status_code, 400)

    def test_codes(self):
        self.assertEqual([x[0] for x in ends(ROW)], [1, 3])                       # перецеп — не загрузка
        self.assertEqual(ends({"target": "X", "lo": "O"})[0], None)
        with mock.patch.object(trip_codes, "_units", return_value=[]):
            FLEET_DONE.put("1", done_record({"data": ROW, "meta": {}}, "u", 1000))
            self.assertEqual(trip_codes.fill_codes(5), {"ok": 1, "empty": 0, "left": 0})
        self.assertEqual((FLEET_DONE.get("1")["lc"], FLEET_DONE.get("1")["uc"]), ("ES08", "SE10"))

    def test_code_by_place_when_name_unknown(self):
        row = {"target": "Неизвестно где", "lo": "L"}
        h = {"hist": json.dumps({"marks": [{"n": 1, "ts": 5000_000}]}), "raw": json.dumps([{"unit": "A", "segs": [[1, 5000, 9000, 9, 41.39, 2.17]]}])}
        with mock.patch.object(trip_codes, "_by_name", return_value=""):
            self.assertEqual(trip_codes.trip_codes(row, [], h)[0][:2], "ES")
            self.assertEqual(trip_codes.trip_codes(row, [], None), ("", ""))

    def test_place_at_far_is_none(self):
        raw = [{"segs": [[0, 1000, 2000, 0, 1.0, 2.0]]}]
        self.assertEqual(place_at(raw, 2100), (1.0, 2.0))
        self.assertIsNone(place_at(raw, 9000))

    def test_page_has_tab(self):
        html = self.c.get("/").get_data(as_text=True)
        for s in ('data-tab="archive"', 'id="tab-archive"', "trip-archive.js", "trip-archive.css"):
            self.assertIn(s, html)


if __name__ == "__main__":
    unittest.main()
