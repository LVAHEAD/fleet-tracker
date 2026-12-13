"""Стоянка со сливами остаётся отдельной меткой на мелком масштабе."""
import unittest
from unittest import mock

from fetat.domain import stops_history as sh


class FuelSpot(unittest.TestCase):
    def test_hot_spot_not_merged_not_dropped(self):
        stop = lambda lat: {"lat": lat, "lng": 5.0, "s": 0, "e": sh.MIN_SEC + 1, "a": ""}
        data = {"1": {"stops": [stop(48.000), stop(48.012), stop(48.0121)]}}
        with mock.patch.object(sh, "_all_cached", return_value=data):
            res = sh.places(47, 4, 49, 6, zoom=8, min_n=2, hot=[(48.0, 5.0)])
        self.assertEqual([r["n"] for r in res], [1, 2])
        self.assertEqual(res[0]["lat"], 48.0)


if __name__ == "__main__":
    unittest.main()
