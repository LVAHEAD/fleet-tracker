"""Скриншоты комментариев, на которые больше нет ссылок (трип или точку удалили окончательно).

Ссылка — метка {img:<id>} в строке Флота (включая корзину) или в архиве завершённых. Свежие (моложе GRACE_DAYS) не трогаем:
скриншот могли загрузить, а комментарий ещё не сохранить, и удалённую строку ещё можно восстановить.
Ошибка чтения Флота или архива — не удаляем ничего (исключение уходит наверх)."""
import json
import re
from datetime import datetime, timedelta, timezone

from fetat.clients.firestore import fs_delete, fs_query
from fetat.utils.log import warn

SHOT_COLLECTION = "fetat_com_shots"
GRACE_DAYS = 8
_ID = re.compile(r"(?<![0-9a-f])[0-9a-f]{32}(?![0-9a-f])")


def clean_shots(delete=False, now=None):
    """-> {total, used, fresh, orphans, deleted, err}. delete=False — только посчитать."""
    from fetat.store.fleet_store import FLEET_DONE, FLEET_STORE
    shots = fs_query(SHOT_COLLECTION, fields=["created_at"])      # сами картинки не тянем
    used = set()
    for d in list(FLEET_STORE.query(None)) + list(FLEET_DONE.all()):
        used.update(_ID.findall(json.dumps(d, ensure_ascii=False, default=str)))
    edge = ((now or datetime.now(timezone.utc)) - timedelta(days=GRACE_DAYS)).isoformat()
    res = {"total": len(shots), "used": 0, "fresh": 0, "orphans": 0, "deleted": 0, "err": 0}
    for s in shots:
        sid = str(s.get("id") or "")
        if sid in used:
            res["used"] += 1
        elif not s.get("created_at") or str(s["created_at"]) > edge:
            res["fresh"] += 1
        else:
            res["orphans"] += 1
            if delete:
                try:
                    fs_delete(SHOT_COLLECTION, sid)
                    res["deleted"] += 1
                except Exception as e:
                    res["err"] += 1
                    warn("shot-clean", e)
    return res
