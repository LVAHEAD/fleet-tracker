"""«Архив трипов»: боковые панели закрываются при входе, открытая там не сужает страницу."""
import unittest

from tests import ROOT


def read(name):
    with open(f"{ROOT}/static/{name}", encoding="utf-8") as f:
        return f.read()


class ArchiveSideTest(unittest.TestCase):
    def test_wired(self):
        self.assertIn("sideForTab(target);", read("app.js"))
        self.assertIn('b.classList.add("tab-archive")', read("side-panels.js"))
        self.assertIn("window.leftPanel = {", read("left-panel.js"))

    def test_page_not_narrowed(self):
        css = read("style.css")
        self.assertIn(":is(body.map-open, body.nb-open, body.calc-open, body.bell-open):where(:not(.tab-archive)) {", css)
        self.assertEqual(css.count("margin-right: calc(var(--side-res) + 6px)"), 1)


if __name__ == "__main__":
    unittest.main()
