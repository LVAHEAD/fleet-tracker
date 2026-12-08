"""Лёгкая мобильная страница /m: тело расчёта строки и карточка."""
import unittest

from fetat.api.mobile import _card, _row_payload


class MobilePage(unittest.TestCase):
    def test_payload_like_desktop(self):
        row = {"unit": "NU-8704", "target": "Riga", "extra": [{"target": "Tallinn"}], "trailer": "T1",
               "done": {"0": True}, "doneBy": {"0": {"eu": "14/11 08:00"}}, "doneSeen": {"Riga": "14/11 09:00"}}
        p = _row_payload(row)
        self.assertEqual(p["extra"], ["Tallinn"])
        self.assertEqual(p["done"], [True, None])
        self.assertEqual(p["done_click"], ["14/11 08:00", None])
        self.assertEqual(p["done_seen"], ["14/11 09:00", None])
        self.assertEqual(p["why"], "auto")

    def test_card_error_and_points(self):
        row = {"unit": "A", "target": "X", "extra": [{"target": "Y"}]}
        c = _card("1", row, "VL", {"error": "нет данных"})
        self.assertEqual(c["error"], "нет данных")
        self.assertEqual(len(c["pts"]), 2)
        c = _card("1", row, "VL", {"dist_km": 10, "eta_local": "14/11 10:00", "points_done": [{"done": True}, {}],
                                    "extra": [{"leg_km": 5, "eta_tacho": "14/11 12:00"}]})
        self.assertTrue(c["pts"][0]["done"])
        self.assertIsNone(c["pts"][0]["eta"])                  # пройденная — без ETA
        self.assertEqual(c["pts"][1]["eta"], "14/11 10:00")    # основной ETA — первой непройденной

    def test_card_on_target_arrival(self):
        row = {"unit": "A", "target": "P1"}
        res = {"active_idx": [0], "dist_km": 0, "eta_local": "15/11 01:45", "on_target": {"arr": "15/11 01:15"}}
        p = _card("1", row, "VL", res)["pts"][0]
        self.assertEqual(p["arr"], "15/11 01:15")

    def test_card_eta_follows_open_points(self):
        row = {"unit": "A", "target": "P1", "extra": [{"target": "P2"}, {"target": "P3"}]}
        res = {"active_idx": [1, 2], "dist_km": 100, "eta_local": "15/11 09:00", "points_done": [{"done": True}, {}, {}],
               "extra": [{"leg_km": 50, "eta_local": "15/11 12:00"}]}
        p = _card("1", row, "VL", res)["pts"]
        self.assertEqual([x["eta"] for x in p], [None, "15/11 09:00", "15/11 12:00"])
        self.assertEqual([x["km"] for x in p], [None, 100, 50])

    def test_pwa_routes(self):
        from app import app
        c = app.test_client()
        r = c.get("/m.webmanifest")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.get_json(force=True)["start_url"], "/m")
        r = c.get("/sw-m.js")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.headers.get("Service-Worker-Allowed"), "/m")

    def test_phone_redirect(self):
        from app import app
        c = app.test_client()
        ua = {"User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)"}
        r = c.get("/", headers=ua)
        self.assertEqual((r.status_code, r.headers["Location"]), (302, "/m"))
        r = c.get("/?full=1", headers=ua)                       # «Полная версия» — ставит cookie
        self.assertIn("fetat_full=1", r.headers.get("Set-Cookie", ""))
        self.assertEqual(c.get("/", headers=ua).status_code, 200)   # cookie есть — не редиректим
        self.assertEqual(app.test_client().get("/", headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0)"}).status_code, 200)
        ipad = {"User-Agent": "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)"}
        self.assertEqual(app.test_client().get("/", headers=ipad).status_code, 200)

class MobileDoneTimes(unittest.TestCase):
    def test_done_point_has_arrival_and_departure(self):
        """v3.456: у пройденной точки в карточке — когда приехали / уехали; у открытой этих полей нет."""
        row = {"unit": "A", "target": "P1", "extra": [{"target": "P2"}]}
        res = {"active_idx": [1], "dist_km": 10, "eta_local": "15/11 09:00",
               "points_done": [{"done": True, "auto": True, "arr": "14/11 10:00", "at": "14/11 10:40"}, {}]}
        p = _card("1", row, "VL", res)["pts"]
        self.assertEqual((p[0]["d_arr"], p[0]["d_at"]), ("14/11 10:00", "14/11 10:40"))
        self.assertNotIn("d_arr", p[1])

    def test_done_time_like_desktop(self):
        """Время — только у авто-✓ и ручной ✓ с msrc; ручная без источника и «✓ по следующей» — без времени (OI-4305, 8.12)."""
        row = {"unit": "A", "target": "P1", "extra": [{"target": "P2"}, {"target": "P3"}, {"target": "P4"}]}
        res = {"active_idx": [3], "dist_km": 1, "eta_local": "15/11 09:00", "points_done": [
            {"done": True, "manual": True, "msrc": "mapon", "at": "14/11 10:40"},
            {"done": True, "manual": True, "at": "14/11 11:30"},
            {"done": True, "by": 3, "at": "14/11 12:00"}, {}]}
        p = _card("1", row, "VL", res)["pts"]
        self.assertEqual(p[0].get("d_at"), "14/11 10:40")
        self.assertNotIn("d_at", p[1])
        self.assertNotIn("d_at", p[2])

    def test_card_has_no_route_button(self):
        """v3.456: кнопки «Маршрут» (навигация от текущего положения) в раскрытии больше нет."""
        js = open("static/m.js", encoding="utf-8").read()
        self.assertNotIn("Маршрут", js)
        self.assertIn("data-ref", js)


if __name__ == "__main__":
    unittest.main()
