"""v3.482: ⏱ — стоянка 30 мин на промежуточных точках (plan(stops=…))."""
import unittest

from fetat.domain.tacho import STOP_SEC, calc_plan, plan


class PlanStopsTest(unittest.TestCase):
    def test_stops_add_time_and_events(self):
        base = plan(0, 300)
        r = plan(0, 300, stops=[100, 200])
        ss = [e for e in r["ev"] if e["k"] == "s"]
        self.assertEqual(len(ss), 2)
        self.assertEqual([round(e["km0"]) for e in ss], [100, 200])
        self.assertAlmostEqual(r["eta_ts"] - base["eta_ts"], 2 * STOP_SEC, delta=1)

    def test_stop_is_not_a_break(self):
        # 4:30 езды без перерыва 45 мин: стоянка его не заменяет
        r = plan(0, 340, stops=[170])
        self.assertTrue(any(e["k"] == "b" for e in r["ev"]))

    def test_no_stops_unchanged(self):
        self.assertEqual(plan(0, 300)["ev"], plan(0, 300, stops=[])["ev"])

    def test_calc_plan_passes_stops(self):
        d = calc_plan({"dist": 300, "leftH": 9, "stops": [100], "nowMs": 0})
        self.assertEqual(len([e for e in d["ev"] if e["k"] == "s"]), 1)


if __name__ == "__main__":
    unittest.main()
