"""v3.319: метка недельного отдыха, когда срок 24ка/45ка раньше начала окна выгрузки."""
import os as _os, sys as _sys; _sys.path.insert(0, _os.path.dirname(_os.path.abspath(__file__))); from appjs import APP_JS, appjs_io  # noqa: E402  v3.444
import unittest

from tests import ROOT
import os


class WkOverWindow(unittest.TestCase):
    def test_weekly_over_html_uses_delivery(self):
        js = APP_JS
        f = js[js.index("function weeklyOverHtml"):js.index("// v3.236: у открытой точки")]
        self.assertIn("delivery", f)
        self.assertIn("раньше начала окна выгрузки", f)
        self.assertIn("weeklyOverHtml(c.weekly, firstEta, row.delivery)", js)
        self.assertIn("weeklyOverHtml(c.weekly, ce.eta_tacho || ce.eta_local, x.delivery)", js)
        # v3.320: первая открытая точка ②+ (① пройдена, строка composed) тоже получает метку
        self.assertIn("nbAt === i && !c.onArr && ce && !ce.done && !ce.error ? weeklyOverHtml(", js)


if __name__ == "__main__":
    unittest.main()
