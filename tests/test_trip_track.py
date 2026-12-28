"""Пройденный путь: какие стоянки помечаем и как режем на перегоны."""
import unittest

from fetat.domain.trip_track import flag_stops, point_legs

H = 3600
AWAY, POINT, PORT = (50.0, 8.0), (48.0, 2.0), (60.22304, 25.18172)


def seg(k, start, hours, pos=AWAY):
    return (k, start, start + hours * H, 0.0, None if k == "D" else pos)


class FlagStops(unittest.TestCase):
    def kinds(self, *segs):
        return [(x["kind"], round(x["over"] / H, 2)) for x in flag_stops(list(segs), [POINT])]

    def test_break_after_long_drive_is_ok(self):
        self.assertEqual(self.kinds(seg("D", 0, 4.5), seg("B", 5 * H, 0.75)), [])

    def test_stop_without_drive_is_flagged(self):
        self.assertEqual(self.kinds(seg("D", 0, 1), seg("B", H, 0.75)), [("stop", 0.75)])

    def test_long_stop_is_flagged(self):
        self.assertEqual(self.kinds(seg("D", 0, 4), seg("B", 4 * H, 2)), [("stop", 2.0)])

    def test_point_port_and_short_are_skipped(self):
        self.assertEqual(self.kinds(seg("B", 0, 2, POINT), seg("S", 3 * H, 2), seg("B", 6 * H, 3, PORT), seg("P", 10 * H, 0.4)), [])

    def test_short_ferry_wait_is_skipped(self):
        puttgarden = (54.49924, 11.22401)
        self.assertEqual(self.kinds(seg("B", 0, 3, puttgarden)), [])

    def test_rest_over_norm(self):
        self.assertEqual(self.kinds(seg("R", 0, 11.4), seg("R", 20 * H, 13)), [("rest", 1.5)])


class PointLegs(unittest.TestCase):
    def test_legs_and_current(self):
        marks = [{"n": 1, "ts": 100}, {"n": 3, "ts": 300}]
        self.assertEqual(point_legs(marks, 500, 4), [(1, 3, 100, 300), (3, None, 300, 500)])
        self.assertEqual(point_legs(marks, 500, 3), [(1, 3, 100, 300)])


if __name__ == "__main__":
    unittest.main()


class Service(unittest.TestCase):
    def test_detour_and_stop(self):
        from unittest import mock
        from fetat.services import trip_track as S
        from fetat.utils.geo import _encode_polyline

        def iso(t):
            from datetime import datetime, timezone
            return datetime.fromtimestamp(t, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

        def part(kind, a, b, p, q, km=0.0):
            r = {"type": kind, "start": {"time": iso(a), "lat": p[0], "lng": p[1]}, "end": {"time": iso(b), "lat": q[0], "lng": q[1]},
                 "distance": km * 1000}
            if kind == "route":
                r["polyline"] = _encode_polyline([p, q])
            return r

        t0 = 1_700_000_000
        a, mid, b = (48.0, 2.0), (50.0, 5.0), (49.0, 8.0)
        raw = [part("route", t0, t0 + 3600, a, mid, 300), part("stop", t0 + 3600, t0 + 3 * 3600, mid, mid),
               part("route", t0 + 3 * 3600, t0 + 7 * 3600, mid, b, 280)]
        unit = {"unit_id": 1, "number": "AA-1", "lat": b[0], "lng": b[1]}
        coords = [(a[0], a[1], False), (b[0], b[1], False)]
        S._RAW.clear()
        with mock.patch.object(S, "_route_list", lambda *x, **k: raw), mock.patch.object(S, "_coords", lambda *x: coords), \
                mock.patch.object(S, "road_distance_km_google", lambda *x, **k: (500.0, _encode_polyline([a, b]))), \
                mock.patch.object(S, "fleet_waypoints_resolved", lambda *x: None):
            out = S.trip_track(unit, "AA-1", [unit], ["A", "B"], [{"n": 1, "ts": t0}, {"n": 2, "ts": t0 + 7 * 3600}], [], t0,
                               t0 + 8 * 3600, None, None, lambda q: unit)
        g = out["legs"][0]
        self.assertEqual((g["km"], g["plan_km"], g["extra"], g["flag"]), (580, 500, 80, True))
        self.assertEqual([(x["kind"], x["over"]) for x in out["stops"]], [("stop", 7200)])
        self.assertTrue(g["path"] and g["plan"])
