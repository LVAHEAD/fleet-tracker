"""Вкладка «Паром EE-FIN» открывается на сегодняшней дате, а не на первой дате расписания."""
import os
import re
import shutil
import subprocess
import unittest

from tests import ROOT


class FerryEeTodayTest(unittest.TestCase):
    def test_opens_on_today(self):
        with open(os.path.join(ROOT, "static", "ferry-ee-fin.html"), encoding="utf8") as f:
            s = f.read()
        self.assertIn('timeZone:"Europe/Tallinn"', s)
        self.assertIn("month(shownDay.slice(0,7),shownDay);", s)
        self.assertNotIn('month("2026-12",FIRST)', s)

    def test_tallink_has_every_day(self):
        """По одному шаблону на каждый день 16.12.2026–30.11.2027: пропуск сдвигает все даты после него."""
        with open(os.path.join(ROOT, "static", "ferry-ee-fin.html"), encoding="utf8") as f:
            m = re.search(r"const TK=\{H:\[([\d,]*)\],\s*T:\[([\d,]*)\]\}", f.read())
        self.assertEqual([len(x.split(",")) for x in m.groups()], [350, 350])

    @unittest.skipUnless(shutil.which("node"), "нет node")
    def test_page_scripts_parse(self):
        for page in ("ferry-ee-fin.html", "palletnik.html"):
            with open(os.path.join(ROOT, "static", page), encoding="utf8") as f:
                for js in re.findall(r"<script>(.*?)</script>", f.read(), re.S):
                    r = subprocess.run(["node", "--check", "-"], input=js, capture_output=True, text=True)
                    self.assertEqual(r.returncode, 0, f"{page}: {r.stderr[:300]}")


if __name__ == "__main__":
    unittest.main()
