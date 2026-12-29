"""Склейка коротких стоянок одного места для авто-✓ (NV-8372, CATERGRONT)."""
import unittest
from unittest import mock

from fetat.domain import points


def st(a, b, lat=55.385, lng=11.314, now=False):
    return {"start": a * 60, "end": b * 60, "lat": lat, "lng": lng, "address": "X", "now": now}


class GlueStops(unittest.TestCase):
    def recent(self, stops):
        with mock.patch("fetat.clients.mapon.unit_stops", return_value=stops), \
             mock.patch.object(points, "unit_stops", return_value=stops, create=True):
            return points.recent_stops(1)

    def test_two_short_pieces_count_as_one(self):
        out = self.recent([st(0, 9), st(10, 24, lat=55.3851)])
        self.assertEqual([(x["start"], x["end"]) for x in out], [(0, 24 * 60)])
        self.assertEqual(out[0]["lat"], 55.3851)   # от более долгого куска

    def test_long_gap_or_far_not_glued(self):
        self.assertEqual(self.recent([st(0, 9), st(15, 24)]), [])
        self.assertEqual(self.recent([st(0, 9), st(10, 24, lat=55.39)]), [])

    def test_source_not_changed(self):
        src = [st(0, 9), st(10, 24)]
        self.recent(src)
        self.assertEqual(src[0]["end"], 9 * 60)


if __name__ == "__main__":
    unittest.main()
