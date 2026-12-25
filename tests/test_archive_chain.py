"""«Архив трипов»: пометка «цепочка неполная», когда в точке не было тягача трипа, и подгрузка «Всех» по 100."""
import json
import unittest

from unittest import mock

from fetat.domain.trip_archive import apart, archive_row, far_points
from fetat.services import trip_hist as TH
from fetat.store.fleet_store import FLEET_DONE
from tests import A

RIGA, KESKO, SPAIN = (56.95, 24.03), (60.28, 25.08), (39.9, -0.1)
GEO = {"Loading": SPAIN, "KESKO": KESKO}
H = 3600


def stop(a, b, at):
    return [0, a, b, 0, at[0], at[1]]


class FarTest(unittest.TestCase):
    def setUp(self):
        self.row = {"unit": "OI-1", "target": "Loading", "lo": "L", "extra": [{"target": "KESKO", "lo": "O"}]}
        self.given = [{"i": 0, "at": "x", "auto": True}, {"i": 1, "at": "x", "auto": True}]
        self.marks = [{"n": 1, "ts": 10 * H * 1000}, {"n": 2, "ts": 80 * H * 1000}]

    def far(self, segs, **kw):
        a = dict(row=self.row, given=self.given, marks=self.marks, raw=[{"unit": "OI-1", "segs": segs}], place=GEO.get)
        a.update(kw)
        return far_points(**a)

    def test_truck_elsewhere(self):
        r = self.far([stop(8 * H, 10 * H, SPAIN), stop(70 * H, 90 * H, RIGA)])
        self.assertEqual([x[0] for x in r], [2])
        self.assertAlmostEqual(r[0][1], 376, delta=5)

    def test_truck_was_there(self):
        self.assertEqual(self.far([stop(8 * H, 10 * H, SPAIN), stop(78 * H, 80 * H, KESKO)]), [])

    def test_no_verdict_without_data(self):
        there = stop(8 * H, 10 * H, SPAIN)
        away = stop(70 * H, 90 * H, RIGA)
        self.assertEqual(self.far([there]), [])                                             # стоянки у ✓ нет
        self.assertEqual(self.far([there, [1, 70 * H, 90 * H, 500, *RIGA]]), [])            # тягач ехал
        self.assertEqual(self.far([there, [0, 70 * H, 90 * H, 0, None, None]]), [])         # места стоянки нет
        self.assertEqual(self.far([there, away], place=lambda n: None), [])                 # точка неизвестна
        click = [self.given[0], {"i": 1, "at": "x", "msrc": "click"}]
        self.assertEqual(self.far([there, away], given=click), [])                          # ✓ руками — время нажатия
        self.row["extra"][0]["swap"] = {"from": "A", "to": "B"}
        self.assertEqual(self.far([there, away]), [])                                       # сам перецеп

    def test_goes_to_list(self):
        rec = {"id": "1", "row": json.dumps(self.row), "hist_state": "ok", "hist_far": "[[2, 376]]"}
        self.assertEqual(archive_row(rec)["far"], [[2, 376]])
        self.assertEqual(archive_row({"id": "1", "row": "{}"})["far"], [])


class ApartTest(unittest.TestCase):
    """Груз едет в прицепе: сравниваем, где стояли прицеп и тягач трипа."""
    def run_(self, truck, trailer):
        return apart([{"unit": "OI-1", "segs": truck}], trailer, 0, 100 * H)

    def test_together(self):
        s = [stop(0, 10 * H, SPAIN), [1, 10 * H, 60 * H, 3500, *SPAIN], stop(60 * H, 100 * H, KESKO)]
        self.assertEqual(self.run_(s, s), {"tkm": 3500})

    def test_trailer_left_with_other_truck(self):
        truck = [stop(0, 10 * H, SPAIN), [1, 10 * H, 60 * H, 3100, *SPAIN], stop(60 * H, 100 * H, RIGA)]
        trl = [stop(0, 10 * H, SPAIN), [1, 10 * H, 60 * H, 3100, *SPAIN], stop(60 * H, 62 * H, RIGA), [1, 62 * H, 72 * H, 400, *RIGA],
               stop(72 * H, 100 * H, KESKO)]
        r = self.run_(truck, trl)
        self.assertEqual((r["from"], r["to"], r["tkm"]), (72 * H * 1000, 100 * H * 1000, 3500))
        self.assertAlmostEqual(r["km"], 376, delta=5)

    def test_not_apart(self):
        near = (RIGA[0] + 0.15, RIGA[1])                                        # тягач ночует в ~17 км
        go = [1, 0, 1 * H, 50, *RIGA]
        self.assertNotIn("km", self.run_([stop(0, 9 * H, near)], [go, stop(0, 9 * H, RIGA)]))
        self.assertNotIn("km", self.run_([stop(0, H // 2, KESKO)], [go, stop(0, H // 2, RIGA)]))        # полчаса
        self.assertIsNone(self.run_([stop(0, 9 * H, KESKO)], []))                 # у прицепа нет пути
        self.assertIsNone(self.run_([stop(0, 9 * H, KESKO)], [stop(0, 9 * H, RIGA)]))  # прицеп не двигался весь трип — GPS молчит

    def test_fields_prefer_trailer(self):
        now = 1_000_000_000
        a, b = now - 200 * H, now - 100 * H
        rec = {"row": json.dumps({"unit": "OI-1", "trailer": "C-1", "target": "KESKO"}), "hist_marks": "[]"}
        hist = {"hist": json.dumps({"from": a * 1000, "to": b * 1000, "marks": [{"n": 1, "ts": b * 1000}]}),
                "raw": json.dumps([{"unit": "OI-1", "segs": [stop(a, b, RIGA)]}])}
        iso = lambda t: {"time": __import__("datetime").datetime.fromtimestamp(t, __import__("datetime").timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")}
        raw = [{"type": "route", "start": {**iso(a), "lat": RIGA[0], "lng": RIGA[1]}, "end": iso(a + 9 * H), "distance": 400000},
               {"type": "stop", "start": {**iso(a + 9 * H), "lat": KESKO[0], "lng": KESKO[1]}, "end": iso(b)}]
        with mock.patch.object(TH, "_trip_hist_raw", return_value=raw):
            f = TH.chain_fields(rec, hist, lambda no: {"unit_id": 7}, now, units=[])
        self.assertEqual((json.loads(f["hist_apart"])["tkm"], json.loads(f["hist_far"])), (400, []))
        self.assertGreater(json.loads(f["hist_apart"])["km"], 300)
        with mock.patch("fetat.services.trip_codes.trip_far", return_value=[[1, 376]]):   # прицепа нет в Mapon — по точкам
            f = TH.chain_fields(rec, hist, lambda no: None, now, units=[])
        self.assertEqual((f["hist_apart"], f["hist_far"]), ("null", "[[1, 376]]"))


class PageTest(unittest.TestCase):
    def setUp(self):
        old, FLEET_DONE.docs = FLEET_DONE.docs, {str(i): {"id": str(i), "row": json.dumps({"unit": f"U{i}", "target": "A"}), "completed_at": 1000 + i} for i in range(250)}
        self.addCleanup(lambda: setattr(FLEET_DONE, "docs", old))
        self.c = A.app.test_client()

    def get(self, q):
        return self.c.get("/api/fleet/archive?" + q).get_json()

    def test_pages_cover_all(self):
        before, seen, n = 9999, [], 0
        while True:
            d = self.get(f"before={before}&limit=100")
            seen += [r["id"] for r in d["rows"] if r["id"] not in seen]
            n += 1
            if not d["more"]:
                break
            before = d["rows"][-1]["at"]
        self.assertEqual((n, len(seen), seen[0], seen[-1]), (3, 250, "249", "0"))

    def test_period_as_before(self):
        d = self.get("since=1200")
        self.assertEqual((len(d["rows"]), d["more"]), (50, False))
        self.assertEqual(self.c.get("/api/fleet/archive?before=x").status_code, 400)


if __name__ == "__main__":
    unittest.main()
