"""v3.103: подсказка автообновления — время последнего пересчёта."""
import os as _os, sys as _sys; _sys.path.insert(0, _os.path.dirname(_os.path.abspath(__file__))); from appjs import APP_JS, appjs_io  # noqa: E402  v3.444
import os
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class AutoTipTest(unittest.TestCase):
    def test_tip_shows_last_update(self):
        with appjs_io() as f:
            js = f.read()
        self.assertIn("function updateAutoTip()", js)
        self.assertIn("Последнее обновление: ", js)
        self.assertIn("lastCalcAt = Date.now(); updateAutoTip();", js)


if __name__ == "__main__":
    unittest.main()
