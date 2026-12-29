"""v3.527: запомненная ✓ не переносится на другую точку; устаревший ответ расчёта не прикладывается."""
import shutil
import subprocess
import unittest
from pathlib import Path
from unittest import mock

from fetat.domain import points

ROOT = Path(__file__).resolve().parents[1]
UNIT = {"unit_id": 1, "number": "OM-1", "lat": 50.0, "lng": 10.0}


class SeenGeo(unittest.TestCase):
    def run_one(self, geo):
        with mock.patch.object(points, "resolve_fleet_target", return_value={"lat": 45.0, "lng": 9.0}), \
             mock.patch.object(points, "_auto_done", return_value=(None, None, None)), \
             mock.patch.object(points, "target_badge_info", return_value=(None, None)), \
             mock.patch.object(points, "chain_geo", return_value=False), \
             mock.patch.object(points, "_country_at", return_value=None):
            return points.points_done(["A"], [None], UNIT, [], ["28/12 17:19"], seen_geo=[geo])[0]

    def test_far_point_drops_mark(self):
        r = self.run_one("45.20000,9.00000")
        self.assertFalse(r["done"])
        self.assertTrue(r["seen_bad"])

    def test_same_point_or_no_geo_keeps_mark(self):
        for geo in ("45.00100,9.00000", None):
            self.assertTrue(self.run_one(geo)["done"])


@unittest.skipUnless(shutil.which("node"), "нет node")
class Front(unittest.TestCase):
    def test_bad_mark_forgotten(self):
        js = (ROOT / "static/done-marks.js").read_text(encoding="utf-8")
        js += """
        function saveRows() {}
        const row = { target: "A", doneSeen: { A: "1" }, doneGeo: { A: "1,1" } };
        keepDoneSeen(row, { points_done: [{ done: false, seen_bad: true }] });
        if (row.doneSeen || row.doneGeo) throw new Error("отметка осталась");
        keepDoneSeen(row, { points_done: [{ done: true, auto: true, at: "2", pt: "3,3" }] });
        if (row.doneGeo.A !== "3,3") throw new Error("координаты не запомнены");
        """
        subprocess.run(["node", "-e", js], check=True)


if __name__ == "__main__":
    unittest.main()
