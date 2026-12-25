"""Быстрое открытие /m: карточки сразу, расчёты по частям; общие списки Mapon качает один поток; прогрев уступает расчётам."""
import threading
import time
import unittest

from fetat.api import mobile as M
from fetat.clients import mapon as MP
from fetat.store.fleet_store import FLEET_STORE
from fetat.utils import busy
from tests import A


class PartTest(unittest.TestCase):
    def setUp(self):
        self.docs, FLEET_STORE.docs = FLEET_STORE.docs, {}
        self.calc, self.part = M._calc_one, M.M_PART_SEC
        self.gate, self.calls = threading.Event(), []
        M._m_jobs.clear()
        M.M_PART_SEC = 0.05

        def calc(payload, user):
            self.calls.append(payload["unit"])
            if payload["unit"] == "SLOW":
                self.gate.wait(5)
            if payload["unit"] == "BAD":
                raise RuntimeError("сбой")
            return {"active_idx": [0], "dist_km": 7, "eta_local": "25/12 18:00", "status": "driving"}, 200
        M._calc_one = calc
        self.c = A.app.test_client()

    def tearDown(self):
        self.gate.set()
        FLEET_STORE.docs, M._calc_one, M.M_PART_SEC = self.docs, self.calc, self.part
        M._m_jobs.clear()

    def add(self, *units):
        for i, u in enumerate(units):
            FLEET_STORE.patch(str(i + 1), {"unit": u, "target": "LV10"}, (), {"created_at": i, "updated_at": i})

    def get(self, q="?all=1&part=1"):
        return self.c.get("/api/m/trips" + q).get_json()

    def test_cards_first_then_ready(self):
        self.add("FAST", "SLOW")
        d = self.get()
        t = {x["unit"]: x for x in d["trips"]}
        self.assertEqual((d["wait"], t["SLOW"].get("wait"), t["SLOW"].get("error")), (1, True, None))
        self.assertEqual(t["SLOW"]["pts"][0]["t"], "LV10")
        self.assertEqual(t["FAST"]["pts"][0]["eta"], "25/12 18:00")
        self.get()                                   # повторный вопрос не запускает расчёт заново
        self.gate.set()
        M.M_PART_SEC = 5
        d = self.get()
        self.assertEqual((d["wait"], self.calls.count("SLOW"), self.calls.count("FAST")), (0, 1, 1))
        self.assertNotIn("wait", d["trips"][1])

    def test_without_part_waits_all(self):
        self.add("SLOW")
        threading.Timer(0.2, self.gate.set).start()
        d = self.get("?all=1")
        self.assertEqual((d["wait"], d["trips"][0]["pts"][0]["km"]), (0, 7))

    def test_error_row(self):
        M.M_PART_SEC = 5
        self.add("BAD", "FAST")
        d = self.get()
        self.assertEqual((d["wait"], d["trips"][0]["error"]), (0, "Ошибка расчёта"))

    def test_more_than_40(self):
        M.M_PART_SEC = 5
        self.add(*[f"U{i}" for i in range(55)])
        self.assertEqual(len(self.get()["trips"]), 55)


class OneLoadTest(unittest.TestCase):
    def run12(self, fn):
        out = []
        th = [threading.Thread(target=lambda: out.append(fn())) for _ in range(12)]
        [t.start() for t in th]
        [t.join() for t in th]
        return out

    def test_lists_loaded_once(self):
        real, objs, grp, n = MP.mapon_get, dict(MP._mobj_cache), dict(MP._group_ids_cache), []

        def slow(url, params, timeout=20):
            n.append(url)
            time.sleep(0.05)
            return {"data": {"objects": [{"name": "Z", "wkt": "POLYGON((1 1,1 2,2 2,1 1))"}], "units": [{"id": 5}]}}
        MP.mapon_get = slow
        try:
            MP._mobj_cache.update(at=0.0, items=None)
            MP._group_ids_cache.clear()
            a = self.run12(MP.mapon_objects)
            b = self.run12(lambda: MP.fetch_group_unit_ids("k", 1))
        finally:
            MP.mapon_get = real
            MP._mobj_cache.update(objs)
            MP._group_ids_cache.clear()
            MP._group_ids_cache.update(grp)
        self.assertEqual(len(n), 2)
        self.assertTrue(all(len(x) == 1 for x in a) and all(x == {5} for x in b))


class BusyTest(unittest.TestCase):
    def test_wait_idle(self):
        t = time.monotonic()
        busy.wait_idle(t + 5)
        self.assertLess(time.monotonic() - t, 0.5)        # никто не считает — не ждём
        with busy.active():
            t = time.monotonic()
            busy.wait_idle(t + 0.1)
            self.assertGreaterEqual(time.monotonic() - t, 0.09)   # считают — ждём, но не дольше срока


if __name__ == "__main__":
    unittest.main()
