"""Последний готовый расчёт строки: показ прежних ETA на пустом сервере, запись в базу редкая."""
import json
import threading
import time
import unittest
from unittest import mock

from fetat.api import mobile as M
from fetat.clients import firestore as FS
from fetat.services import last_calc as L
from fetat.store.fleet_store import FLEET_STORE
from tests import A

BODY = {"status": "driving", "dist_km": 100.5, "eta_tacho": "26/12 09:00", "active_idx": [0, 1], "route_polyline": "x" * 5000,
        "extra": [{"leg_km": 20, "eta_tacho": "26/12 12:00", "polyline": "y" * 5000}], "points_done": [{"done": False, "zone": "z"}, {}]}
PAY = {"unit": "OI-1", "target": "A", "extra": ["B"], "done": [None, None], "why": "auto"}


class Db:
    """Firestore в словаре; время чтений и записей считаем."""
    def __init__(self):
        self.doc, self.gets, self.sets = None, 0, 0

    def get(self, coll, did, fields=None):
        self.gets += 1
        return self.doc

    def set(self, coll, did, data):
        self.sets += 1
        self.doc = dict(data)


class LastCalcTest(unittest.TestCase):
    def setUp(self):
        self.db = Db()
        self.saved = (dict(L._rows), dict(L._st))
        for p in (mock.patch.object(L, "_on", lambda: True), mock.patch.object(FS, "fs_get", self.db.get),
                  mock.patch.object(FS, "fs_set", self.db.set),
                  mock.patch.object(L.threading, "Thread", lambda target, **k: mock.Mock(start=target))):   # запись — сразу
            p.start()
            self.addCleanup(p.stop)
        self.fresh()

    def tearDown(self):
        L._rows.clear()
        L._rows.update(self.saved[0])
        L._st.update(self.saved[1])

    def fresh(self):
        """Новый пустой инстанс."""
        L._rows.clear()
        L._st.update(loaded=False, saved_at=0.0, dirty=False)

    def test_survives_restart(self):
        L.remember(PAY, BODY)
        self.assertNotIn("xxx", self.db.doc["rows"])                 # линии маршрута в базу не пишем
        self.fresh()
        r, at = L.last(dict(PAY, why="open"))
        self.assertEqual((r["eta_tacho"], r["extra"][0]["leg_km"]), ("26/12 09:00", 20))
        self.assertAlmostEqual(at, time.time(), delta=3)

    def test_changed_trip_has_no_old_numbers(self):
        L.remember(PAY, BODY)
        for other in ({"target": "C"}, {"extra": ["B", "C"]}, {"unit": "OI-2"}, {"done": [True, None]}):
            self.assertEqual(L.last(dict(PAY, **other)), (None, None))

    def test_few_operations(self):
        now = time.time()
        for i in range(200):                                          # 200 расчётов за 5 минут
            L.remember(dict(PAY, unit=f"U{i % 40}"), BODY, now + i)
        self.assertEqual((self.db.gets, self.db.sets), (1, 1))
        L.remember(PAY, BODY, now + L.SAVE_EVERY + 1)
        self.assertEqual((self.db.gets, self.db.sets), (2, 2))
        n = self.db.gets
        for _ in range(50):
            L.last(PAY)
        self.assertEqual(self.db.gets, n)

    def test_other_instance_not_lost_and_old_dropped(self):
        now = int(time.time())
        k = lambda u: L.row_key(dict(PAY, unit=u))
        self.db.doc = {"rows": json.dumps({k("NEW"): {"at": now - 60, "r": {"dist_km": 1}}, k("OLD"): {"at": now - L.KEEP_SEC - 5, "r": {}},
                                           k("OI-1"): {"at": now - 999, "r": {"dist_km": 2}}})}
        L.remember(PAY, BODY)
        rows = json.loads(self.db.doc["rows"])
        self.assertEqual(set(rows), {k("NEW"), k("OI-1")})
        self.assertEqual(rows[k("OI-1")]["r"]["dist_km"], 100.5)       # свежий расчёт важнее записанного

    def test_db_down(self):
        with mock.patch.object(FS, "fs_get", side_effect=RuntimeError("503")) as g:
            self.assertEqual(L.last(PAY), (None, None))
            L.last(PAY)
            self.assertEqual(g.call_count, 1)
            L.remember(PAY, BODY)                                     # не бросает
        self.assertEqual(L.last(PAY)[0]["dist_km"], 100.5)

    def test_mobile_shows_old_then_new(self):
        docs, FLEET_STORE.docs = FLEET_STORE.docs, {}
        self.addCleanup(lambda: setattr(FLEET_STORE, "docs", docs))
        FLEET_STORE.patch("1", {"unit": "OI-1", "target": "A", "extra": [{"target": "B"}]}, (), {"created_at": 1, "updated_at": 1})
        L.remember(M._row_payload(FLEET_STORE.get("1")["data"]), BODY)
        self.fresh()
        M._m_jobs.clear()
        ev = threading.Event()
        self.addCleanup(ev.set)
        fut = M._calc_pool.submit(lambda: (ev.wait(5), dict(BODY, eta_tacho="26/12 10:00"))[1])
        with mock.patch.object(M, "_m_job", lambda p, u: fut):
            t = A.app.test_client().get("/api/m/trips?all=1&part=0.05").get_json()["trips"][0]
            self.assertEqual((t["wait"], t["pts"][0]["eta"], t["pts"][1]["km"]), (True, "26/12 09:00", 20))
            self.assertAlmostEqual(t["old"] / 1000, time.time(), delta=5)
            ev.set()
            t = A.app.test_client().get("/api/m/trips?all=1").get_json()["trips"][0]
        self.assertEqual((t.get("wait"), t.get("old"), t["pts"][0]["eta"]), (None, None, "26/12 10:00"))

    def test_memory_mode_has_no_db(self):
        with mock.patch.object(L, "_on", lambda: False):
            L.remember(PAY, BODY)
            L.last(PAY)
        self.assertEqual((self.db.gets, self.db.sets), (0, 0))


if __name__ == "__main__":
    unittest.main()
