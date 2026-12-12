"""v3.466: личные списки отслеживания машин."""
import unittest
from unittest import mock

from tests import A
from fetat.api import unit_lists as ul
from fetat.store.fleet_store import FleetStoreMem


def hdr(mail):
    return {"X-Goog-Authenticated-User-Email": "accounts.google.com:" + mail}


class UnitListsTest(unittest.TestCase):
    def setUp(self):
        ul._MEM.clear()
        p = mock.patch.object(ul, "FLEET_STORE", FleetStoreMem())
        p.start()
        self.addCleanup(p.stop)
        self.c = A.app.test_client()

    def test_lists_are_personal_and_cleaned(self):
        body = {"lists": [{"name": " Norway ", "units": ["np-7544", "NP-7544", "OI 3571"]}, {"name": "", "units": ["X"]}]}
        r = self.c.put("/api/unit-lists", json=body, headers=hdr("a@example.com"))
        self.assertEqual(r.status_code, 200)
        saved = r.get_json()["lists"]
        self.assertEqual([(x["name"], x["units"]) for x in saved], [("Norway", ["NP-7544", "OI3571"])])
        self.assertEqual(self.c.get("/api/unit-lists", headers=hdr("a@example.com")).get_json()["lists"], saved)
        self.assertEqual(self.c.get("/api/unit-lists", headers=hdr("b@example.com")).get_json()["lists"], [])

    def test_bad_put_keeps_lists(self):
        self.c.put("/api/unit-lists", json={"lists": [{"name": "A", "units": ["X1"]}]}, headers=hdr("a@example.com"))
        self.assertEqual(self.c.put("/api/unit-lists", json={}, headers=hdr("a@example.com")).status_code, 400)
        self.assertEqual(len(self.c.get("/api/unit-lists", headers=hdr("a@example.com")).get_json()["lists"]), 1)


if __name__ == "__main__":
    unittest.main()
