"""Обновление Флота: старый статус не затирается «…» (calc-busy), 16 потоков, подробный замер шага route."""
import os as _os, sys as _sys; _sys.path.insert(0, _os.path.dirname(_os.path.abspath(__file__))); from appjs import APP_JS, appjs_io  # noqa: E402  v3.444
import os
import unittest

from tests import ROOT


def read(*p):
    with open(os.path.join(ROOT, *p), encoding="utf-8") as f:
        return f.read()


class CalcBusy(unittest.TestCase):
    def test_threads(self):
        self.assertIn("--threads 16", read("Procfile"))

if __name__ == "__main__":
    unittest.main()
