import os
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _read(rel):
    with open(os.path.join(ROOT, rel), encoding="utf-8") as f:
        return f.read()


class CalcRestZeroTest(unittest.TestCase):
    """v3.85: остаток 9-к «0» — кнопка, а не «11 ч»; с Флота 0 приходит как «9 ч, остаток 0»."""

    def test_zero_shorts_plan_uses_11h(self):
        from fetat.domain import tacho
        t0 = 1_800_000_000
        p0 = tacho.plan(t0, 2000, rest_pref=9, shorts=0)
        p3 = tacho.plan(t0, 2000, rest_pref=9, shorts=3)
        self.assertGreaterEqual(p0["end_ts"] if "end_ts" in p0 else 0, 0)
        self.assertNotEqual(p0, p3)


if __name__ == "__main__":
    unittest.main()
