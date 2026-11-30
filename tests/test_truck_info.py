import unittest

from fetat.domain.trailers import truck_info


class TruckInfoTest(unittest.TestCase):
    def test_np7449(self):
        # v3.409: реальный ответ Mapon NP-7449 (include fuel, can, weights); AdBlue нет — ключа в ответе нет
        u = {"fuel": [{"type": "CAN", "metrics": "L", "value": 520, "last_update": "2026-11-30T06:51:45Z"}],
             "can": {"can_fuel": {"value": "44.8"}, "service": {"value": "25285"}, "fuel_total": {"value": "145982.5"}},
             "weights": {"axis": {"2": {"value": "10834"}}, "combination_weight": {"value": "40140"}}}
        t = truck_info(u)
        self.assertEqual((t["fuel_l"], t["fuel_pct"], t["comb_kg"], t["service_km"], t["fuel_total_l"]), (520, 45, 40140, 25285, 145982))
        self.assertEqual(t["axes"], [["2", 10834]])
        self.assertNotIn("adblue_pct", t)

    def test_adblue_key_and_empty(self):
        self.assertEqual(truck_info({"can": {"adblue_level": {"value": "53"}}})["adblue_pct"], 53)
        self.assertIsNone(truck_info({}))
        self.assertIsNone(truck_info(None))


if __name__ == "__main__":
    unittest.main()
