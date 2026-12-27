"""Чистка скриншотов: удаляются только старые и нигде не упомянутые."""
import unittest
from datetime import datetime, timezone
from unittest import mock

from tests import A  # noqa: F401
from fetat.services import shot_clean as S
from fetat.store import fleet_store as F

LIVE, DONE, LOST, NEW = ("a" * 32, "b" * 32, "c" * 32, "d" * 32)
OLD = "2026-11-01T00:00:00+00:00"


class CleanShots(unittest.TestCase):
    def run_clean(self, delete):
        shots = [{"id": i, "created_at": OLD} for i in (LIVE, DONE, LOST)] + [{"id": NEW, "created_at": "2026-12-26T00:00:00+00:00"}]
        gone = []
        store = mock.Mock(query=lambda *a: [{"id": "1", "data": {"com": f"x {{img:{LIVE}}}"}, "meta": {}}])
        done = mock.Mock(all=lambda: [{"row": '{"extra": [{"com": "{img:%s}"}]}' % DONE}])
        with mock.patch.object(S, "fs_query", lambda *a, **k: shots), mock.patch.object(S, "fs_delete", lambda c, i: gone.append(i)), \
                mock.patch.object(F, "FLEET_STORE", store), mock.patch.object(F, "FLEET_DONE", done):
            return S.clean_shots(delete, datetime(2026, 12, 27, tzinfo=timezone.utc)), gone

    def test_dry_run_deletes_nothing(self):
        res, gone = self.run_clean(False)
        self.assertEqual((res["total"], res["used"], res["fresh"], res["orphans"], res["deleted"], gone), (4, 2, 1, 1, 0, []))

    def test_delete_only_orphan(self):
        res, gone = self.run_clean(True)
        self.assertEqual((res["deleted"], gone), (1, [LOST]))


if __name__ == "__main__":
    unittest.main()
