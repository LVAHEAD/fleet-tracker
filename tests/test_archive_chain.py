"""«Архив трипов»: пометка «цепочка неполная», когда в точке не было тягача трипа, и подгрузка «Всех» по 100."""
import json
import unittest

from fetat.domain.trip_archive import archive_row, far_points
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
