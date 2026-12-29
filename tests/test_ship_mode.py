"""v3.319: машина на пароме (в море) — маршрут от порта прибытия, ETA со схода, а не ошибка."""
import time
import unittest
from unittest import mock

from fetat.services import fleet_calc as fc


class ShipMode(unittest.TestCase):
    def test_on_line_mid_sea(self):
        # Любек (Seelandkai) → Ханко, середина рейса; таргет в Финляндии (Kesko)
        st = fc._ship_state(57.0, 17.0, 60.97, 28.2)
        self.assertIsNotNone(st)
        self.assertEqual(st["to_name"] in ("Hanko Port", "Vuosaari Port", "Turku Port"), True)
        self.assertGreater(st["left_sec"], 3600)

    def test_land_or_port_is_not_ship(self):
        self.assertIsNone(fc._ship_state(53.9, 10.78, 60.97, 28.2))     # в порту — маршрут обычный
        self.assertIsNone(fc._ship_state(48.1, 11.5, 60.97, 28.2))      # Мюнхен — далеко от линий
        self.assertIsNone(fc._ship_state(None, None, 60.97, 28.2))

    def test_route_by_ship_sets_eta_after_landing(self):
        unit = {"lat": 57.0, "lng": 17.0}
        res = {}
        with mock.patch.object(fc, "GOOGLE_API_KEY", "k"), \
                mock.patch.object(fc, "road_distance_km_google", return_value=(250.0, "poly")), \
                mock.patch.object(fc, "fleet_waypoints", return_value=None):
            ok = fc._add_route_by_ship(res, unit, 60.97, 28.2, {})
        self.assertTrue(ok)
        self.assertEqual(res["dist_km"], 250.0)
        self.assertGreater(res["_ship_arr_ts"], time.time())
        self.assertIn("arr", res["ship"])

    def test_silent_in_port_means_sailed(self):
        from datetime import datetime, timezone
        ago = lambda h: datetime.fromtimestamp(time.time() - h * 3600, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        unit = lambda h: {"lat": 53.94068, "lng": 10.85824, "last_update": ago(h)}     # Травемюнде
        st = fc._sailed_state(unit(20), 60.97, 28.2)
        self.assertAlmostEqual(st["left_sec"] / 3600, 11, delta=0.1)                  # 31 ч рейса − 20 ч
        self.assertEqual(fc._sailed_state(unit(35), 60.97, 28.2)["left_sec"], 0)      # уже должна сойти
        for h in (1, 50):                                                             # свежий GPS / молчит слишком долго
            self.assertIsNone(fc._sailed_state(unit(h), 60.97, 28.2))
        self.assertIsNone(fc._sailed_state(unit(20), 52.52, 13.40))                   # таргет не за морем

    def test_sailed_departure_from_port_date(self):
        now = 1_000_000.0
        self.assertEqual(fc.sailed_ts(now - 10 * 3600, 31, now, now - 8 * 3600), now - 8 * 3600)
        self.assertIsNone(fc.sailed_ts(now - 10 * 3600, 31, now, now + 3600))         # отход по «Дате» ещё впереди

    def test_not_ship_keeps_error(self):
        res = {}
        with mock.patch.object(fc, "GOOGLE_API_KEY", "k"):
            self.assertFalse(fc._add_route_by_ship(res, {"lat": 48.1, "lng": 11.5}, 60.97, 28.2, {}))
        self.assertNotIn("ship", res)


if __name__ == "__main__":
    unittest.main()


class SailedChain(unittest.TestCase):
    """Порт отправления ещё активная точка ①, машина замолчала в нём 20 ч назад, ② — в Финляндии."""

    def test_eta_of_next_point_counts_from_departure(self):
        from datetime import datetime, timezone
        last = datetime.fromtimestamp(time.time() - 20 * 3600, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        unit = {"lat": 53.94068, "lng": 10.85824, "last_update": last}
        first = {"target_lat": 53.94068, "target_lng": 10.85824, "dist_km": 0}
        tgt = {"lat": 60.97, "lng": 28.2}
        with mock.patch.object(fc, "resolve_fleet_target", side_effect=lambda *a: dict(tgt)), \
                mock.patch.object(fc, "road_distance_km_google", return_value=(140.0, None)), \
                mock.patch.object(fc, "target_badge_info", return_value=(None, None)), \
                mock.patch.object(fc, "chain_geo", return_value=None):
            it = fc.calc_extra_stops(["KESKO"], [unit], unit, first, None, None)[0]
        self.assertIn("sailed", first["ship"])
        arrive = fc.ceil_15min(fc.ts_west(time.time() + 11 * 3600)).strftime("%d/%m %H:%M")
        self.assertEqual(it["ferry"]["arrive"], arrive)                              # 31 ч рейса − 20 ч
