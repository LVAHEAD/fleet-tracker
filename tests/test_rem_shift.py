"""⏱ — остаток вождения и окна смены на прибытии (штриховка на шкале дней): calc_plan отдаёт dayLeft / winLeft."""
import unittest

from fetat.domain.tacho import calc_plan


class RemShiftTest(unittest.TestCase):
    def test_keys_and_ranges(self):
        d = calc_plan({"dist": 300, "leftH": 9, "team": False, "nowMs": 0})
        self.assertIn("dayLeft", d)
        self.assertIn("winLeft", d)
        self.assertGreaterEqual(d["dayLeft"], 0)
        self.assertGreaterEqual(d["winLeft"], 0)

    def test_day_left_decreases_with_distance(self):
        a = calc_plan({"dist": 100, "leftH": 9, "nowMs": 0})
        b = calc_plan({"dist": 300, "leftH": 9, "nowMs": 0})
        self.assertGreater(a["dayLeft"], b["dayLeft"])
        # проехали 300 км (4 ч 17 мин): из 9 ч осталось ≈ 4 ч 43 мин
        self.assertAlmostEqual(b["dayLeft"], 9 - 300 / 70, delta=0.05)


if __name__ == "__main__":
    unittest.main()
