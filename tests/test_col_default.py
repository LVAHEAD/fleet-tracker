"""НекстБилд: порядок колонок Флота по умолчанию."""
import os
import unittest

ST = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "static")


class ColDefault(unittest.TestCase):
    def test_default_order_and_reset(self):
        js = open(os.path.join(ST, "col-order.js"), encoding="utf-8").read()
        self.assertIn("dflt = N === 11 ? [0, 1, 8, 9, 2, 3, 4, 5, 6, 7, 10] : natural.slice();", js)
        self.assertIn("return dflt.slice();", js)                       # нет сохранённого порядка — по умолчанию
        self.assertIn("order = dflt.slice(); save(); applyAll();", js)  # «Сброс колонок» — тоже
        self.assertIn('DEFAULT_REV = "2"', js)                            # разовый сброс сохранённого порядка у всех
        self.assertIn("localStorage.removeItem(KEY)", js)
        self.assertIn("var ord = mobile.matches ? natural : order;", js)  # телефон — по-прежнему исходный порядок


if __name__ == "__main__":
    unittest.main()
