"""Расходы Google Cloud за месяц — из выгрузки биллинга в BigQuery (набор billing_export, включена 27.12).

Читаем раз в сутки (после 07:00 по Риге): выгрузка обновляется несколько раз в день, чаще не нужно.
"""
import os
from datetime import datetime, timedelta, timezone

import requests

from fetat.config import GOOGLE_PROJECT_ID
from fetat.utils.timefmt import to_riga

TABLE = os.environ.get("BILLING_TABLE") or f"{GOOGLE_PROJECT_ID}.billing_export.gcp_billing_export_v1_01874D_40B2CA_8933CB"

# net — к оплате (цена минус скидки и бесплатные объёмы); месяц — месяц счёта Google
SQL = f"""
SELECT service.description AS service,
       SUM(cost) AS gross,
       SUM(cost + IFNULL((SELECT SUM(c.amount) FROM UNNEST(credits) c), 0)) AS net,
       ANY_VALUE(currency) AS currency,
       UNIX_SECONDS(MAX(usage_end_time)) AS upto
FROM `{TABLE}`
WHERE invoice.month = @month AND _PARTITIONTIME >= TIMESTAMP(@since)
GROUP BY service
"""

_cache = {"key": None, "at": None, "data": None}


def _query(month, since):
    import google.auth
    import google.auth.transport.requests
    creds, _ = google.auth.default(scopes=["https://www.googleapis.com/auth/bigquery"])
    creds.refresh(google.auth.transport.requests.Request())
    par = [{"name": n, "parameterType": {"type": "STRING"}, "parameterValue": {"value": v}} for n, v in (("month", month), ("since", since))]
    r = requests.post(f"https://bigquery.googleapis.com/bigquery/v2/projects/{GOOGLE_PROJECT_ID}/queries",
                      json={"query": SQL, "useLegacySql": False, "location": "EU", "timeoutMs": 20000, "queryParameters": par},
                      headers={"Authorization": f"Bearer {creds.token}"}, timeout=30)
    if r.status_code == 403:
        raise PermissionError("нет доступа к BigQuery у сервисного аккаунта Cloud Run")
    r.raise_for_status()
    js = r.json()
    if not js.get("jobComplete", False):
        raise RuntimeError("BigQuery не ответил вовремя")
    names = [f["name"] for f in (js.get("schema") or {}).get("fields") or []]
    return [dict(zip(names, (c.get("v") for c in row.get("f") or []))) for row in js.get("rows") or []]


def summarize(rows, month):
    """Строки запроса → итог месяца и разбивка по сервисам (дороже — выше)."""
    items = sorted(({"name": x.get("service") or "прочее", "net": float(x.get("net") or 0), "gross": float(x.get("gross") or 0)} for x in rows),
                   key=lambda x: (-x["net"], -x["gross"]))
    upto = max((float(x.get("upto") or 0) for x in rows), default=0)
    return {"month": month, "net": round(sum(x["net"] for x in items), 2), "gross": round(sum(x["gross"] for x in items), 2),
            "currency": next((x.get("currency") for x in rows if x.get("currency")), "EUR"),
            "upto": to_riga(datetime.fromtimestamp(upto, timezone.utc)).strftime("%d.%m %H:%M") if upto else None,
            "services": [{"name": x["name"], "net": round(x["net"], 2)} for x in items if round(x["net"], 2)], "empty": not items}


def month_cost(now=None, fresh=False):
    """Расходы за текущий месяц; из памяти до следующего утра. Пустой ответ и ошибку перепроверяем через час."""
    now = now or datetime.now(timezone.utc)
    key = (to_riga(now) - timedelta(hours=7)).strftime("%Y-%m-%d")     # «сутки» начинаются в 07:00
    old = _cache["data"]
    if old and not fresh and _cache["key"] == key and not ((old.get("empty") or old.get("error")) and now - _cache["at"] > timedelta(hours=1)):
        return old
    month = to_riga(now).strftime("%Y%m")
    since = (now.replace(day=1) - timedelta(days=3)).strftime("%Y-%m-%d")
    try:
        data = summarize(_query(month, since), month)
    except Exception as e:
        data = {"month": month, "error": str(e)}
    _cache.update(key=key, at=now, data=data)
    return data
