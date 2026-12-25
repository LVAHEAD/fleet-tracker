"""v3.499: одна история route/list на машину — вождение по суткам и смена по GPS без своих запросов; зоны Mapon после сбоя."""
import time
import unittest
from unittest import mock

from fetat.clients import mapon as M
from tests.test_v3242 import H, seg


class OneHistoryTest(unittest.TestCase):
    def setUp(self):
        for c in (M._routes_cache, M._drive_days_cache):
            c.clear()
        self.now = time.time()
        n = self.now
        self.week = [seg("route", n - 170 * H, n - 160 * H), seg("stop", n - 160 * H, n - 50 * H),
                     seg("route", n - 50 * H, n - 47 * H), seg("stop", n - 47 * H, n - 5 * H), seg("route", n - 5 * H, None)]
        self.calls = []

        def fake(uid, frm, till, polyline=True):
            self.calls.append(frm)
            return [r for r in self.week if (M._rts(r["end"]) or n) > frm]
        for p in (mock.patch.object(M, "_route_list", side_effect=fake), mock.patch.object(M, "MAPON_API_KEY", "k")):
            p.start()
            self.addCleanup(p.stop)

    def test_one_request_for_all(self):
        days = M.unit_driving_days(1)
        segs = M.unit_route_segments(1)
        M.unit_stops(1)
        M.unit_passes(1)
        self.assertEqual(len(self.calls), 1)
        self.assertAlmostEqual(self.calls[0], self.now - 7 * 86400, delta=5)
        self.assertAlmostEqual(sum(days.values()), 18 * H, delta=5)          # вся неделя: 10 + 3 + 5 ч
        self.assertEqual([g["k"] for g in segs], ["route", "stop", "route"])  # отрезок на границе 48 ч — целиком
        self.assertAlmostEqual(segs[0]["s"], self.now - 50 * H, delta=2)
        self.assertEqual(len(M._routes_cache[1]["routes"]), 4)                # общая история — по-прежнему 4 суток

    def test_tail_not_shorter_than_day(self):
        M.unit_routes(1)
        M._routes_cache[1]["at"] -= M.ROUTE_SEG_TTL + 1
        M.unit_route_segments(1)
        self.assertEqual(len(self.calls), 2)
        self.assertLessEqual(self.calls[1], self.now - 24 * H + 5)

    def test_days_reload_after_6h(self):
        M.unit_driving_days(1)
        M._drive_days_cache[1]["at"] -= M.DRIVE_DAYS_TTL
        M._routes_cache[1]["full_at"] -= M.ROUTES_FULL_SEC      # at свежий: общая история ещё не просрочена
        M.unit_driving_days(1)
        self.assertEqual(len(self.calls), 2)
        self.assertAlmostEqual(self.calls[1], self.now - 7 * 86400, delta=5)

    def test_mapon_down(self):
        with mock.patch.object(M, "_route_list", side_effect=RuntimeError("limit")):
            self.assertEqual((M.unit_driving_days(9), M.unit_route_segments(9)), ({}, []))
        M.unit_driving_days(1)
        M._drive_days_cache[1]["at"] -= M.DRIVE_DAYS_TTL
        M._routes_cache[1]["full_at"] -= M.ROUTES_FULL_SEC
        with mock.patch.object(M, "_route_list", side_effect=RuntimeError("limit")):
            self.assertAlmostEqual(sum(M.unit_driving_days(1).values()), 18 * H, delta=5)   # сбой — прежние сутки


class ObjectsRetryTest(unittest.TestCase):
    def test_failed_first_load_retries_in_minute(self):
        old = dict(M._mobj_cache)
        self.addCleanup(lambda: M._mobj_cache.update(old))
        M._mobj_cache.update(at=0.0, items=None)
        ok = {"data": {"objects": [{"name": "Z", "wkt": "POLYGON((1 1,1 2,2 2,1 1))"}]}}
        with mock.patch.object(M, "mapon_get", side_effect=[RuntimeError("limit"), ok]) as g:
            self.assertEqual(M._load_objects(), [])
            self.assertEqual(M._load_objects(), [])      # минуту не дёргаем
            self.assertEqual(g.call_count, 1)
            M._mobj_cache["at"] -= 61
            self.assertEqual(len(M._load_objects()), 1)


if __name__ == "__main__":
    unittest.main()
