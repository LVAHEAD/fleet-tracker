"""v3.497: копия Флота в памяти (snapshot), «Что нового» только с новых версий, картинка паромов — по показу."""
import unittest

from tests import A, ROOT
from fetat.store import fleet_store as FS


def doc(rid, upd, **data):
    return {"id": rid, "data": data, "meta": {"updated_at": upd}}


class SnapshotTest(unittest.TestCase):
    def setUp(self):
        self.now = 1_000_000.0
        self.real = FS.time.time
        FS.time.time = lambda: self.now
        self.addCleanup(lambda: setattr(FS.time, "time", self.real))
        self.db = {"1": doc("1", 1, unit="A"), "2": doc("2", 2, unit="B")}
        self.asked = []
        self.st = FS.FleetStoreFS()

        def query(since=None):
            self.asked.append(since)
            return [d for d in self.db.values() if since is None or d["meta"]["updated_at"] >= since]
        self.st.query = query

    def test_full_once_then_only_changes(self):
        self.assertEqual(len(self.st.snapshot()), 2)
        self.now += 60
        self.db["2"] = doc("2", int(self.now * 1000), unit="C")
        self.db["3"] = doc("3", int(self.now * 1000), unit="D")
        got = {d["id"]: d["data"]["unit"] for d in self.st.snapshot()}
        self.assertEqual(got, {"1": "A", "2": "C", "3": "D"})
        self.assertIsNone(self.asked[0])
        self.assertEqual(self.asked[1], 1_000_000_000 - FS.SNAP_MARGIN_MS)

    def test_late_write_is_seen(self):
        """Правка с updated_at чуть раньше прошлого чтения (пачка легла в базу позже) не теряется."""
        self.st.snapshot()
        self.db["1"] = doc("1", int(self.now * 1000) - 20_000, unit="Z")
        self.now += 60
        self.assertIn("Z", [d["data"]["unit"] for d in self.st.snapshot()])

    def test_full_again_and_copy(self):
        self.st.snapshot()[0]["data"]["unit"] = "порча"
        self.now += 5
        self.assertNotIn("порча", [d["data"]["unit"] for d in self.st.snapshot()])
        del self.db["1"]                       # строку стёрли из базы — уйдёт при полном чтении
        self.now += FS.SNAP_FULL_SEC + 1
        self.assertEqual([d["id"] for d in self.st.snapshot()], ["2"])
        self.assertIsNone(self.asked[-1])

    def test_error_keeps_state(self):
        self.st.snapshot()
        at, ok = self.st._snap["at_ms"], self.st.query

        def boom(since=None):
            raise RuntimeError("Firestore 503")
        self.st.query, self.now = boom, self.now + 60
        with self.assertRaises(RuntimeError):
            self.st.snapshot()
        self.assertEqual(self.st._snap["at_ms"], at)   # следующее чтение возьмёт изменения с того же места
        self.st.query = ok
        self.assertEqual(len(self.st.snapshot()), 2)


class ChangelogSinceTest(unittest.TestCase):
    def setUp(self):
        self.c = A.app.test_client()

    def test_since(self):
        full = self.c.get("/api/changelog").get_json()["items"]
        part = self.c.get("/api/changelog?since=3.490").get_json()["items"]
        self.assertGreater(len(full), 500)
        self.assertEqual([i["ver"] for i in part], [i["ver"] for i in full[:len(part)]])
        self.assertEqual(part[-1]["ver"], "3.491")
        self.assertEqual(self.c.get("/api/changelog?since=" + full[0]["ver"]).get_json()["items"], [])
        self.assertEqual(len(self.c.get("/api/changelog?since=мусор").get_json()["items"]), len(full))

    def test_number_not_text_order(self):
        vers = [i["ver"] for i in self.c.get("/api/changelog?since=3.99").get_json()["items"]]
        self.assertIn("3.100", vers)
        self.assertNotIn("3.98", vers)


class StaticTest(unittest.TestCase):
    def test_ferries_img_lazy(self):
        with open(ROOT + "/templates/index.html", encoding="utf-8") as f:
            self.assertIn('<img loading="lazy" src="{{ url_for(\'static\', filename=\'ferries/ferries.jpg\')', f.read())


if __name__ == "__main__":
    unittest.main()
