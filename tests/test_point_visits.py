"""Визиты у точек адресной базы: склейка, радиус, ближайшая точка, местное время."""
import unittest
from datetime import datetime, timezone
from unittest import mock

from fetat.domain import point_visits as V
from fetat.domain import stops_history as S
from fetat.store.stops_store import STOPS_STORE, VISITS_STORE

NOW = datetime(2026, 12, 20, 12, 0, tzinfo=timezone.utc).timestamp()
LAT, LNG = 36.91155, -2.16992


def iso(ts):
    return datetime.fromtimestamp(ts, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def stop(start, minutes, lat=LAT, lng=LNG, addr="x"):
    return {"type": "stop", "start": {"time": iso(start), "lat": lat, "lng": lng, "address": addr},
            "end": {"time": iso(start + minutes * 60)}}


def pts(*coords):
    return mock.patch.object(V, "get_addresses", return_value=[{"type": "load", "lat": a, "lng": b} for a, b in coords])


class PointVisitsTest(unittest.TestCase):
    def setUp(self):
        STOPS_STORE.docs.clear()
        VISITS_STORE.docs.clear()
        V.TTL = 0

    def test_glue_radius_and_repeat(self):
        t = NOW - 86400
        routes = [stop(t, 6), stop(t + 7 * 60, 18, addr="y"), stop(t - 7200, 5), stop(t - 3600, 30, lat=LAT + 0.01)]
        with pts((LAT, LNG)):
            S.collect_unit(1, NOW, lambda *a, **k: routes)
            S.collect_unit(1, NOW + 3600, lambda *a, **k: routes)
            got = V.for_point(LAT, LNG, "ES", {"1": "OI-1"})
        self.assertEqual(got["total"], 1)                    # склеено; 5 мин и стоянка за 1 км не в счёт
        self.assertEqual((got["visits"][0]["min"], got["visits"][0]["unit"]), (25, "OI-1"))
        self.assertEqual(got["visits"][0]["from"], "13:00")  # 12:00 UTC -> Испания зимой

    def test_goes_to_nearest_point(self):
        near = (LAT + 0.0015, LNG)
        with pts((LAT, LNG), near):
            S.collect_unit(1, NOW, lambda *a, **k: [stop(NOW - 86400, 20)])
            self.assertEqual(V.for_point(LAT, LNG)["total"], 1)
            self.assertEqual(V.for_point(*near)["total"], 0)


if __name__ == "__main__":
    unittest.main()
