"""Откреплённая Карта Флота (/map-window): страница, зеркало состояния, окно карты."""
import unittest
from pathlib import Path

from tests import A

ROOT = Path(__file__).resolve().parent.parent


def src(name):
    return (ROOT / "static" / name).read_text(encoding="utf-8")


class MapWindowTest(unittest.TestCase):
    def test_page(self):
        r = A.app.test_client().get("/map-window")
        self.assertEqual(r.status_code, 200)
        html = r.get_data(as_text=True)
        for s in ("map-core.js", "map-window.js", "MAP_DISP_KEY", "IS_MAP_WINDOW"):
            self.assertIn(s, html)

if __name__ == "__main__":
    unittest.main()
