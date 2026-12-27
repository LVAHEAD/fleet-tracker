"""NV-8372: погрузки не в порядке строки (② 23/12, ① 24/12) — ✓ соседней погрузки не считаем прошлым грузом."""
import time
import unittest
from unittest import mock

from fetat.domain import points
from fetat.domain.points import points_done
from fetat.utils.timefmt import ts_west

UNIT = {"lat": 55.0, "lng": 20.0, "unit_id": 1}
NOW = time.time() - 5 * 86400
LL = {"A": (39.40, -0.40), "B": (39.50, -0.45), "FAR": (41.40, 2.10)}
STOPS = {"A": NOW, "B": NOW - 16 * 3600, "FAR": NOW - 16 * 3600}     # B и FAR посетили раньше, чем уехали с A


def fake_auto(tstr, t, lat, lng, unit, stops_box, since):
    end = STOPS[tstr]
    return (end if end >= (since or 0) else None), None, None


def run(second, lo, seen=None):
    with mock.patch.object(points, "resolve_fleet_target", side_effect=lambda s, *a: dict(zip(("lat", "lng"), LL[s]))), \
         mock.patch.object(points, "target_badge_info", return_value=(None, None)), \
         mock.patch.object(points, "_country_at", return_value="ES"), \
         mock.patch.object(points, "_auto_done", side_effect=fake_auto):
        return points_done(["A", second], [None, None], UNIT, {}, seen, lo=lo)


class NearLoads(unittest.TestCase):
    def test_near_load_found_and_remembered(self):
        self.assertTrue(run("B", ["L", "L"])[1]["done"])
        at = ts_west(STOPS["B"]).strftime("%d/%m %H:%M")
        self.assertTrue(run("B", ["L", "L"], seen=[None, at])[1].get("kept"))

    def test_old_rule_for_unload_and_far_points(self):
        self.assertFalse(run("B", ["L", "O"])[1]["done"])
        self.assertFalse(run("B", None)[1]["done"])
        self.assertFalse(run("FAR", ["L", "L"])[1]["done"])


if __name__ == "__main__":
    unittest.main()
