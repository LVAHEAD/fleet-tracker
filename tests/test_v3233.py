"""v3.233: срок и тип недельного отдыха (24ка / 45ка) у ETA, история водителя 28 суток."""
import os as _os, sys as _sys; _sys.path.insert(0, _os.path.dirname(_os.path.abspath(__file__))); from appjs import APP_JS, appjs_io  # noqa: E402  v3.444
import os
import unittest
from unittest import mock

from fetat.clients import mapon as cm
from fetat.domain import tacho as T
from tests import ROOT
from tests.test_v3104 import blank_team


def rd(*p):
    with open(os.path.join(ROOT, *p), encoding="utf-8") as f:
        return f.read()


def crew(mins, starts, ids=("a", "b")):
    t = blank_team(len(mins))
    for d, m, s, i in zip(t["drivers"], mins, starts, ids):
        w = d.setdefault("week", {})
        w["weekly_rest_min"], w["weekly_rest_start"], d["driver_id"] = m, s, i
    return t


class V3233(unittest.TestCase):
    def test_depth_28(self):
        self.assertEqual(cm.ACT_DAYS, 28)

    def test_info_mapon_only(self):
        with mock.patch.object(T, "weekly_status", return_value=(None, "нет данных")):
            r = T.weekly_rest_info(crew([86400], [1_800_000_000]))
        self.assertEqual((r["need"], r["mapon"], r["ddd"], r["unconfirmed"]), (86400, 1_800_000_000, None, True))

    def test_info_ddd_confirms(self):
        with mock.patch.object(T, "weekly_status", return_value=({"deadline": 1_800_000_600}, None)):
            r = T.weekly_rest_info(crew([162000], [1_800_000_000]))
        self.assertEqual((r["need"], r["ddd"], r["unconfirmed"]), (162000, 1_800_000_600, False))

    def test_info_can_only_differs(self):                      # OI-1780: Mapon 03.11, ddd 31.10
        with mock.patch.object(T, "weekly_status", return_value=({"deadline": 1_800_000_000 - 2 * 86400}, None)):
            r = T.weekly_rest_info(crew([86400], [1_800_000_000]))
        self.assertTrue(r["unconfirmed"])

    def test_info_none_without_fields(self):
        self.assertIsNone(T.weekly_rest_info(crew([None], [None])))

    def test_ddd_only_filter(self):
        rests = [{"start": 1_000_000, "end": 1_000_000 + 30 * 3600, "src": ["can"]},
                 {"start": 2_000_000, "end": 2_000_000 + 30 * 3600, "src": ["ddd"]}]
        hist = {"rests": rests, "from": 0}
        with mock.patch.object(T, "get_driver_rests", return_value=(hist, None)):
            allr, _ = T.weekly_status("x", now_ts=3_000_000)
            ddd, _ = T.weekly_status("x", now_ts=3_000_000, ddd_only=True)
        self.assertEqual(len(allr["weekly"]), 2)
        self.assertEqual(len(ddd["weekly"]), 1)

if __name__ == "__main__":
    unittest.main()


class V3233Rule45(unittest.TestCase):
    NOW = 1_793_000_000 + 3 * 86400          # чт 2026-10-29 07:33 UTC

    def _wk(self):
        return T._next_monday_utc(self.NOW) - 7 * 86400

    def _info(self, rests, mapon_off, need=86400):
        ws = self._wk()
        t = crew([need], [T._next_monday_utc(self.NOW) + mapon_off])
        hist = {"rests": [{"start": ws + a, "end": ws + a + h * 3600, "src": ["ddd"]} for a, h in rests], "from": 0}
        with mock.patch.object(T, "weekly_status", return_value=(None, None)), \
                mock.patch.object(T, "get_driver_rests", return_value=(hist, None)):
            return T.weekly_rest_info(t, self.NOW)

    def test_reduced_this_week_deadline_next_week(self):
        r = self._info([(3600, 30)], 3600)
        self.assertTrue(r["rule45"])
        self.assertEqual((r["need"], r["need_mapon"]), (162000, 86400))

    def test_deadline_this_week_rule_too(self):         # OI-7554 26.12: срок в вс той же недели — тоже 45ка
        r = self._info([(3600, 30)], -3600)
        self.assertEqual((r["rule45"], r["need"]), (True, 162000))

    def test_oi7554_reduced_started_last_week(self):    # 48 ч, потом 24:17 с вс на пн — следующий 45ка
        r = self._info([(-6 * 86400, 48), (-86400 + 6300, 24.3)], -3600)
        self.assertEqual((r["rule45"], r["need"]), (True, 162000))

    def test_reduced_then_full_no_rule(self):
        r = self._info([(-6 * 86400, 30), (3600, 46)], 3600)
        self.assertNotIn("rule45", r)

    def test_ongoing_24_after_full_is_done(self):      # идёт 26 ч после полного — недельный готов, следующий 45ка (как в Truck Info)
        a = self.NOW - 26 * 3600 - self._wk()
        r = self._info([(-5 * 86400, 46), (a, 26)], 3600)
        self.assertEqual((r["rule45"], r["dl"]), (True, self.NOW + 6 * 86400))

    def test_full_rest_no_rule(self):
        r = self._info([(3600, 46)], 3600)
        self.assertNotIn("rule45", r)

    def test_already_45_no_rule(self):
        r = self._info([(3600, 30)], 3600, need=162000)
        self.assertNotIn("rule45", r)


class TruckInfoBeatsMapon(V3233Rule45):
    def test_full_last_means_24_even_if_mapon_says_45(self):   # ON-3917
        r = self._info([(3600, 46)], 3600, need=162000)
        self.assertEqual((r["rule24"], r["need"], r["need_mapon"]), (True, 86400, 162000))

    def test_reduced_last_keeps_45(self):
        r = self._info([(3600, 30)], 3600, need=162000)
        self.assertNotIn("rule24", r)
        self.assertEqual(r["need"], 162000)


class V3234Panel(unittest.TestCase):
    def test_panel_applies_rule45(self):
        t = crew([86400], [1_800_000_000])
        with mock.patch.object(T, "weekly_rest_info", return_value={"rule45": True, "need": 162000, "need_mapon": 86400}):
            p = T.tacho_panel(t)
        self.assertEqual((p["weekly_need"], p["weekly_rule45"], p["weekly_need_mapon"]), (162000, True, 86400))

    def test_panel_without_rule(self):
        t = crew([86400], [1_800_000_000])
        with mock.patch.object(T, "weekly_rest_info", return_value={"need": 86400}):
            p = T.tacho_panel(t)
        self.assertEqual((p["weekly_need"], p["weekly_rule45"]), (86400, False))

class WeeklyNextOwnDeadline(unittest.TestCase):
    """27.12: срок недельного — цепочка Truck Info, а не Mapon (OI-7554: Mapon сдвинул 27.12 04:02 на 01.01, ⚠ пропал)."""
    H = 3600
    DL = 1_800_000_000

    def _info(self, now, cur_start=None, last_h=24.3, n=2, mapon_off=5 * 86400):
        end = self.DL - 6 * 86400
        a = end - last_h * self.H
        rests = [{"start": a - 5 * 86400 - 48 * self.H, "end": a - 5 * 86400, "src": ["ddd"]},
                 {"start": a, "end": end, "src": ["ddd"]}]
        if cur_start is not None:
            rests.append({"start": cur_start, "end": now, "src": ["ddd"]})
        t = crew([86400] * n, [now + mapon_off] * n)
        with mock.patch.object(T, "weekly_status", return_value=(None, None)), \
                mock.patch.object(T, "get_driver_rests", return_value=({"rests": rests, "from": 0}, None)):
            return T.weekly_rest_info(t, now), T.tacho_panel(t, now_ts=now)

    def test_oi7554_resting_12h(self):
        since = self.DL - 2 * self.H
        r, p = self._info(since + 12 * self.H, since)
        self.assertEqual((r["dl"], r["need"], r["rest_since"]), (self.DL, 162000, since))
        self.assertEqual(p["drivers"][0]["week"]["rest_start"], self.DL)
        self.assertGreater(p["drivers"][0]["week"]["rest_start_mapon"], self.DL)

    def test_30h_not_enough_after_reduced(self):
        since = self.DL - 2 * self.H
        r, _ = self._info(since + 30 * self.H, since)
        self.assertEqual((r["dl"], r["rest_since"]), (self.DL, since))

    def test_45h_done(self):
        since = self.DL - 2 * self.H
        now = since + 46 * self.H
        r, _ = self._info(now, since)
        self.assertEqual((r["dl"], r["need"]), (int(now + 6 * 86400), 86400))
        self.assertNotIn("rest_since", r)

    def test_24h_done_after_full(self):
        since = self.DL - 2 * self.H
        now = since + 25 * self.H
        r, _ = self._info(now, since, last_h=46)
        self.assertEqual((r["dl"], r["need"]), (int(now + 6 * 86400), 162000))

    def test_driving_past_deadline(self):
        r, _ = self._info(self.DL + 3600)
        self.assertEqual(r["dl"], self.DL)
        self.assertNotIn("rest_since", r)

    def test_no_history_keeps_mapon(self):
        t = crew([86400], [self.DL])
        with mock.patch.object(T, "weekly_status", return_value=(None, None)), \
                mock.patch.object(T, "get_driver_rests", return_value=(None, "нет")):
            r = T.weekly_rest_info(t, self.DL - 3600)
        self.assertEqual(r["mapon"], self.DL)
        self.assertNotIn("dl", r)
