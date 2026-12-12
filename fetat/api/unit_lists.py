"""v3.466: личные списки отслеживания машин («фавориты») — свой набор у каждого Google-аккаунта.

Один документ Firestore `fetat_unit_lists/<e-mail>`; GET отдаёт списки, PUT заменяет их целиком.
"""
import uuid

from flask import Blueprint, jsonify, request

from fetat.api.meta import current_user_email
from fetat.clients.firestore import fs_get, fs_set
from fetat.store.fleet_store import FLEET_STORE, FleetStoreMem

bp = Blueprint("unit_lists", __name__)

COLLECTION = "fetat_unit_lists"
MAX_LISTS = 20
MAX_NAME = 30
MAX_UNITS = 200
MAX_UNIT_LEN = 20
_MEM = {}   # FLEET_STORE=memory — локальная проверка без Firestore


def _clean(raw):
    out = []
    for item in (raw if isinstance(raw, list) else [])[:MAX_LISTS]:
        if not isinstance(item, dict):
            continue
        name = str(item.get("name") or "").strip()[:MAX_NAME]
        units = item.get("units") if isinstance(item.get("units"), list) else []
        keys = ["".join(u.split()).upper()[:MAX_UNIT_LEN] for u in units if isinstance(u, str)]
        keys = list(dict.fromkeys(k for k in keys if k))[:MAX_UNITS]
        if name and keys:
            lid = str(item.get("id") or "")[:40] or uuid.uuid4().hex[:12]
            out.append({"id": lid, "name": name, "units": keys})
    return out


@bp.route("/api/unit-lists", methods=["GET", "PUT"])
def unit_lists():
    """Личные списки отслеживания машин: GET — списки аккаунта, PUT {lists:[{id,name,units}]} — заменить."""
    user = current_user_email() or "local"
    mem = isinstance(FLEET_STORE, FleetStoreMem)
    try:
        if request.method == "PUT":
            body = request.get_json(silent=True) or {}
            if not isinstance(body.get("lists"), list):
                return jsonify({"error": "Нет списков в запросе"}), 400
            lists = _clean(body["lists"])
            if mem:
                _MEM[user] = lists
            else:
                fs_set(COLLECTION, user, {"lists": lists})
        else:
            doc = {"lists": _MEM.get(user, [])} if mem else fs_get(COLLECTION, user)
            lists = _clean((doc or {}).get("lists"))
    except Exception as e:  # noqa: BLE001 — ошибка хранилища: клиент не должен перезаписать списки пустыми
        return jsonify({"error": str(e)}), 502
    return jsonify({"lists": lists})
