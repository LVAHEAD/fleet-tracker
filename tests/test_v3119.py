"""v3.119: Temp / NoTemp на плашке рефа (поле строки noTemp)."""
import os as _os, sys as _sys; _sys.path.insert(0, _os.path.dirname(_os.path.abspath(__file__))); from appjs import APP_JS, appjs_io  # noqa: E402  v3.444
import os
import unittest

from tests import ROOT


def read(*p):
    with open(os.path.join(ROOT, *p), encoding="utf-8") as f:
        return f.read()


class V3119(unittest.TestCase):
    def test_alerts_off_for_notemp(self):
        s = read("static", "row-alerts.js")
        self.assertIn("if (row && row.noTemp) return [];", s)
        self.assertIn("comps.some((c) => c.on)) {", s)

    def test_pill_toggle(self):
        s = APP_JS
        self.assertIn("rf-nt rf-tog", s)
        self.assertIn("${un}${reeferPillHtml(lt, row)}${far}", s)
        self.assertIn("toggleNoTemp", read("static", "trailer-link.js"))

    def test_foreign_edit_tracked(self):
        from fetat.store.fleet_store import CHG_TOP
        self.assertIn("noTemp", CHG_TOP)
