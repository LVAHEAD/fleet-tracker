import unittest
from datetime import datetime, timedelta, timezone
from unittest import mock

from app import app
from fetat.clients import billing

ROWS = [{"service": "Cloud Run", "gross": "3.5", "net": "0.4", "currency": "EUR", "upto": "1798300000"},
        {"service": "Maps API", "gross": "4.0", "net": "0.91", "currency": "EUR", "upto": "1798200000"}]


class BillingTest(unittest.TestCase):
    def setUp(self):
        billing._cache.update(key=None, at=None, data=None)

    def test_summary_and_daily_cache(self):
        now = datetime(2026, 12, 27, 9, 0, tzinfo=timezone.utc)
        with mock.patch.object(billing, "_query", return_value=ROWS) as q:
            d = billing.month_cost(now)
            billing.month_cost(now + timedelta(hours=8))
            self.assertEqual(q.call_count, 1)
            billing.month_cost(now + timedelta(days=1))
            self.assertEqual(q.call_count, 2)
        self.assertEqual((d["net"], d["gross"], d["services"][0]["name"]), (1.31, 7.5, "Maps API"))

    def test_only_owner(self):
        c = app.test_client()
        head = {"X-Goog-Authenticated-User-Email": "accounts.google.com:someone@example.com"}
        self.assertEqual(c.get("/api/gcp-cost", headers=head).status_code, 403)
        self.assertNotIn(b'id="g-cost"', c.get("/", headers=head).data)
        self.assertIn(b'id="g-cost"', c.get("/").data)


if __name__ == "__main__":
    unittest.main()
