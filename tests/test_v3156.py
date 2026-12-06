"""v3.156: «Флот (N)» на вкладке; автообновление не считает скрытые фильтром строки."""
import os as _os, sys as _sys; _sys.path.insert(0, _os.path.dirname(_os.path.abspath(__file__))); from appjs import APP_JS, appjs_io  # noqa: E402  v3.444
import pathlib
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent


def read(*p):
    with open(ROOT.joinpath(*p), encoding="utf-8") as f:
        return f.read()


class FleetCountTest(unittest.TestCase):
    def test_tab_has_counter_span(self):
        html = read("templates", "index.html")
        self.assertIn('data-tab="fleet">Флот<span id="fleet-count"', html)

    def test_counter_counts_all_rows_with_unit(self):
        js = APP_JS
        self.assertIn("function updateFleetCount()", js)
        self.assertIn("rows.filter((r) => r.unit).length", js)
        self.assertIn("updateFleetCount();\n}", js)           # вызов в конце renderRows
        self.assertIn('if (field === "unit") updateFleetCount();', js)   # v3.268: ✓ при смене машины не сбрасываем

    def test_auto_refresh_skips_hidden_rows(self):
        js = APP_JS
        self.assertIn('const queue = kind === "auto" ? [] : rest.filter(', js)


if __name__ == "__main__":
    unittest.main()
