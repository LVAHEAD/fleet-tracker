"""v3.510: «Паллетник» — вкладка и общие шаблоны раскладок."""
import os
import re
import unittest
from unittest import mock

from tests import A, ROOT
from fetat.api import pallets as pl
from fetat.store.fleet_store import FleetStoreMem

URL = "/api/pallet-templates"
BOSS, SECOND, ANN, BOB = ("vladimirs.head@gmail.com", "ladins@gmail.com", "ann@example.com", "bob@example.com")
SIZE = {"eL": (80, 120), "eC": (120, 80), "fL": (100, 120), "fC": (120, 100)}


def hdr(mail):
    return {"X-Goog-Authenticated-User-Email": "accounts.google.com:" + mail}


class PalletTemplatesTest(unittest.TestCase):
    def setUp(self):
        pl._MEM.clear()
        p = mock.patch.object(pl, "FLEET_STORE", FleetStoreMem())
        p.start()
        self.addCleanup(p.stop)
        self.c = A.app.test_client()

    def names(self, mail=ANN):
        return [t["name"] for t in self.c.get(URL, headers=hdr(mail)).get_json()["templates"]]

    def save(self, mail, name="Моя", ps=("eL0,0",), wall=0):
        return self.c.post(URL, json={"name": name, "ps": list(ps), "wall": wall}, headers=hdr(mail))

    def test_standard_layouts_fit_without_overlap(self):
        self.assertEqual([(k, len(v["ps"])) for k, v in pl.STD.items()],
                         [("std-eur33", 33), ("std-eur32", 32), ("std-eur31", 31), ("std-eur29", 29), ("std-fin26", 26)])
        for k, v in pl.STD.items():
            boxes = []
            for p in v["ps"]:
                self.assertTrue(pl.PALLET_RE.fullmatch(p), p)
                x, y = map(int, p[2:].split(","))
                w, h = SIZE[p[:2]]
                self.assertLessEqual(x + w, 240, k)
                self.assertLessEqual(y + h, 1334, k)
                self.assertFalse(any(x < a + c and a < x + w and y < b + d and b < y + h for a, b, c, d in boxes), (k, p))
                boxes.append((x, y, w, h))

    def test_everyone_saves_and_sees(self):
        self.assertEqual(self.save(ANN).status_code, 200)
        self.assertIn("Моя", self.names(BOB))
        own = {t["name"]: t["own"] for t in self.c.get(URL, headers=hdr(ANN)).get_json()["templates"]}
        self.assertTrue(own["Моя"])
        self.assertFalse(own["33 eur"])

    def test_only_owner_account_deletes(self):
        tid = self.save(ANN).get_json()["saved"]
        for mail in (ANN, BOB, SECOND):
            self.assertEqual(self.c.delete(f"{URL}/{tid}", headers=hdr(mail)).status_code, 403)
            self.assertFalse(self.c.get(URL, headers=hdr(mail)).get_json()["can_del"])
        self.assertEqual(self.c.delete(f"{URL}/{tid}", headers=hdr(BOSS)).status_code, 200)
        self.assertNotIn("Моя", self.names())
        self.c.delete(f"{URL}/std-eur29", headers=hdr(BOSS))        # стандартный из кода тоже не возвращается
        self.assertNotIn("29 eur, две свечки", self.names())

    def test_same_name_replaces_only_own(self):
        first = self.save(ANN).get_json()["saved"]
        self.assertEqual(self.save(BOB, "МОЯ").status_code, 403)
        self.assertEqual(self.save(BOB, "33 eur").status_code, 403)
        r = self.save(ANN, "моя", ("eL0,0", "eL80,0")).get_json()
        self.assertEqual(r["saved"], first)
        self.save(BOSS, "Моя", ("fC0,0",))
        t = next(t for t in self.c.get(URL, headers=hdr(ANN)).get_json()["templates"] if t["id"] == first)
        self.assertEqual((t["ps"], t["by"]), (["fC0,0"], ANN))      # автор остаётся прежним

    def test_poles_saved_with_template(self):
        body = {"name": "Со стойкой", "ps": ["eL0,0"], "st": ["60,128"]}
        tid = self.c.post(URL, json=body, headers=hdr(ANN)).get_json()["saved"]
        t = next(t for t in self.c.get(URL, headers=hdr(BOB)).get_json()["templates"] if t["id"] == tid)
        self.assertEqual(t["st"], ["60,128"])
        for st in (["x"], [1], "60,128", ["1,1"] * 31):
            self.assertEqual(self.c.post(URL, json={**body, "st": st}, headers=hdr(ANN)).status_code, 400, st)

    def test_bad_layout_rejected(self):
        for ps in ([], ["x"], ["eL0,0<b>"], [1], ["eL0,0"] * 61):
            self.assertEqual(self.save(ANN, "Плохая", ps).status_code, 400, ps)
        self.assertEqual(self.save(ANN, " ").status_code, 400)
        self.assertEqual(self.save(ANN, wall=1100).status_code, 400)
        self.assertEqual(self.save(ANN, wall="x").status_code, 400)
        self.assertEqual(self.save(ANN, wall=1080).status_code, 200)

    def test_store_error_is_502(self):
        with mock.patch.object(pl, "FLEET_STORE", object()), mock.patch.object(pl, "fs_query", side_effect=RuntimeError("нет связи")):
            self.assertEqual(self.c.get(URL, headers=hdr(ANN)).status_code, 502)


class PalletTabTest(unittest.TestCase):
    def html(self, mail):
        return A.app.test_client().get("/", headers=hdr(mail)).get_data(as_text=True)

    def test_tab_for_all_rating_only_in_notes(self):
        for mail, rating in ((BOSS, True), (SECOND, True), (ANN, False)):
            h = self.html(mail)
            self.assertIn('data-tab="pallets"', h)
            self.assertRegex(h, r'<iframe class="palletnik-frame"[^>]*palletnik\.html\?v=')
            self.assertEqual(bool(re.search(r'main-tab-btn[^>]*data-tab="rating"', h)), rating)
            self.assertEqual(bool(re.search(r'main-tab-btn[^>]*data-tab="gf"', h)), rating)

    def test_page_limits_match_server(self):
        with open(os.path.join(ROOT, "static", "palletnik.html"), encoding="utf8") as f:
            s = f.read()
        self.assertIn(f"WMAX={pl.WALL_MAX},WMIN={pl.WALL_MIN},", s)
        self.assertIn(f'maxlength="{pl.MAX_NAME}"', s)
        self.assertIn("/api/pallet-templates", s)


if __name__ == "__main__":
    unittest.main()
