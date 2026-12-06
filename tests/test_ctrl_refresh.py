"""v3.280: Ctrl/Cmd+клик по свободному месту трипа обновляет трип (static/app.js, обработчик клика строки)."""
import os as _os, sys as _sys; _sys.path.insert(0, _os.path.dirname(_os.path.abspath(__file__))); from appjs import APP_JS, appjs_io  # noqa: E402  v3.444
import os
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class CtrlRefreshTest(unittest.TestCase):
    def test_wired(self):
        src = APP_JS
        i = src.index("v3.280: Ctrl/Cmd+клик")
        blk = src[i:i + 700]
        self.assertIn('tr.querySelector(".refresh-row-btn")', blk)
        self.assertIn('closest("input, button, select, textarea, a, .com-tri")', blk)
        # Ctrl+клик по полю таргета (карточка адреса, v3.163) идёт раньше и не затронут
        self.assertLess(src.index("window.addrOpenFor(e.target.value)"), i)


if __name__ == "__main__":
    unittest.main()
