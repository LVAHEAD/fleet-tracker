"""v3.152: вкладка «Адреса» — поиск, карточка, проверка дубля и форма (без отправки на аппрув)."""
import os as _os, sys as _sys; _sys.path.insert(0, _os.path.dirname(_os.path.abspath(__file__))); from appjs import APP_JS, appjs_io  # noqa: E402  v3.444
import os
import unittest

from tests import ROOT


def read(*p):
    with open(os.path.join(ROOT, *p), encoding="utf-8") as f:
        return f.read()


class AddrTab(unittest.TestCase):
    def test_script_is_safe_and_has_limits(self):
        js = read("static", "addr-tab.js")
        self.assertNotIn("innerHTML", js)          # весь текст — через textContent
        self.assertIn("SHOW_MAX = 30", js)
        self.assertIn("SEARCH_DELAY_MS = 180", js)
        self.assertIn("DUP_RADIUS_M = 150", js)

    def test_submit_does_not_write(self):
        js = read("static", "addr-tab.js")
        # v3.171: правка существующего адреса («Редактировать»); v3.458: новый адрес — POST /api/addresses/add
        # v3.231 / v3.272: два fetch — только чтение (GET объекта Mapon у адреса)
        self.assertEqual(js.count("fetch("), 5)   # пятый — GET визитов у точки
        self.assertIn('fetch("/api/addresses/update"', js)
        self.assertIn('fetch("/api/addresses/add"', js)
        self.assertIn('fetch("/api/mapon-object-at?', js)
        self.assertNotIn("никуда не сохраняются", js)


if __name__ == "__main__":
    unittest.main()
