"""Обновление Флота: старый статус не затирается «…» (calc-busy), 16 потоков, подробный замер шага route."""
import os as _os, sys as _sys; _sys.path.insert(0, _os.path.dirname(_os.path.abspath(__file__))); from appjs import APP_JS, appjs_io  # noqa: E402  v3.444
import os
import unittest

from tests import ROOT


def read(*p):
    with open(os.path.join(ROOT, *p), encoding="utf-8") as f:
        return f.read()


class CalcBusy(unittest.TestCase):
    def test_busy_class_instead_of_blanking(self):
        s = APP_JS
        self.assertIn('tr.classList.add("calc-busy")', s)
        self.assertIn('tr.classList.remove("calc-busy")', s)        # снимается при любом исходе (finally)
        self.assertIn("calc-busy", read("static", "style.css"))

    def test_threads(self):
        self.assertIn("--threads 16", read("Procfile"))

    def test_route_substeps_timed(self):
        s = read("fetat", "services", "fleet_calc.py")
        for name in ("r_wps", "r_cor", "r_gmaps"):
            self.assertIn(f'tm.mark("{name}")', s)


if __name__ == "__main__":
    unittest.main()
