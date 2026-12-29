"""v3.510: «Паллетник» — общие шаблоны раскладок паллет (вкладка static/palletnik.html).

Документ Firestore `fetat_pallet_tmpl/<id>` = один шаблон {name, wall, ps, st, by, at}. Стандартные раскладки — в коде (STD);
удалили или заменили стандартную — документ с тем же id её перекрывает (удаление — {gone: true}).
Паллета — строка «eL80,120#rrggbb»: e / f — eur / fin, L — вдоль, C — поперёк, x и y в см от левого переднего угла, цвет — если не обычный.
Сохраняют все, удаляет только FLEET_ADMINS, шаблон с тем же названием заменяет его автор или FLEET_ADMINS.
"""
import re
import time
import uuid

from flask import Blueprint, jsonify, request

from fetat.api.meta import current_user_email
from fetat.clients.firestore import fs_delete, fs_query, fs_set
from fetat.config import FLEET_ADMINS
from fetat.store.fleet_store import FLEET_STORE, FleetStoreMem

bp = Blueprint("pallets", __name__)

COLLECTION = "fetat_pallet_tmpl"
MAX_NAME = 44
MAX_PALLETS = 60
MAX_POLES = 30
MAX_TEMPLATES = 200
WALL_MIN, WALL_MAX = 80, 1080          # стенка: не дальше 10,8 м — 2-я камера не меньше 2 рядов по 3 eur
POLE_RE = re.compile(r"\d{1,4},\d{1,4}")     # вертикальная стойка: «x,y» центра в см
PALLET_RE = re.compile(r"[ef][LC]\d{1,4}(\.\d)?,\d{1,4}(\.\d)?(#[0-9a-fA-F]{6})?")
_MEM = {}   # FLEET_STORE=memory — локальная проверка без Firestore


def _rows(n, y):
    """n рядов eur вдоль, по 3 в ряд."""
    return [f"eL{80 * j},{y + 120 * i}" for i in range(n) for j in range(3)]


def _candle(y):
    """«Свечка»: 1–2–1 eur поперёк, 2,4 м."""
    return [f"eC60,{y}", f"eC0,{y + 80}", f"eC120,{y + 80}", f"eC60,{y + 160}"]


STD = {
    "std-eur33": {"name": "33 eur", "ps": _rows(11, 0)},
    "std-eur32": {"name": "32 eur", "ps": ["eL40,0", "eL120,0"] + _rows(10, 120)},
    "std-eur31": {"name": "31 eur, свечка", "ps": _candle(0) + _rows(9, 240)},
    "std-eur29": {"name": "29 eur, две свечки", "ps": _candle(0) + _candle(240) + _rows(7, 480)},
    "std-fin26": {"name": "26 fin", "ps": [f"fC{120 * j},{100 * i}" for i in range(13) for j in range(2)]},
}


def _mem():
    return isinstance(FLEET_STORE, FleetStoreMem)


def _load():
    """id → шаблон: стандартные + сохранённые, без удалённых."""
    docs = {k: dict(v) for k, v in _MEM.items()} if _mem() else {d["id"]: d for d in fs_query(COLLECTION)}
    out = {k: {**v, "wall": 0, "by": None} for k, v in STD.items()}
    out.update(docs)
    return {k: v for k, v in out.items() if not v.get("gone")}


def _save(tid, doc):
    if _mem():
        _MEM[tid] = doc
    else:
        fs_set(COLLECTION, tid, doc)


def _is_admin(user):
    return user in FLEET_ADMINS if user else _mem()      # без IAP — только локальный запуск


def _reply(items, user, **more):
    boss = _is_admin(user)
    rows = [{"id": k, "name": v.get("name"), "wall": v.get("wall") or 0, "ps": v.get("ps") or [], "st": v.get("st") or [], "by": v.get("by"),
             "own": boss or bool(user and v.get("by") == user)} for k, v in items.items()]
    rows.sort(key=lambda t: (-len(t["ps"]), str(t["name"]).lower()))
    return jsonify({"templates": rows, "can_del": boss, **more})


def _clean(body):
    """Проверенный шаблон из запроса или None."""
    name = " ".join(str(body.get("name") or "").split())[:MAX_NAME]
    ps, wall = body.get("ps"), body.get("wall") or 0
    if not name or not isinstance(ps, list) or not 0 < len(ps) <= MAX_PALLETS:
        return None
    if not all(isinstance(p, str) and PALLET_RE.fullmatch(p) for p in ps):
        return None
    if isinstance(wall, bool) or not isinstance(wall, (int, float)) or (wall and not WALL_MIN <= wall <= WALL_MAX):
        return None
    st = body.get("st") or []
    if not isinstance(st, list) or len(st) > MAX_POLES or not all(isinstance(s, str) and POLE_RE.fullmatch(s) for s in st):
        return None
    return {"name": name, "wall": wall, "ps": ps, "st": st}


@bp.route("/api/pallet-templates", methods=["GET", "POST"])
def pallet_templates():
    """Шаблоны раскладок паллет: GET — список, POST {name, wall, ps, st} — сохранить (то же название — заменить свой)."""
    user = current_user_email()
    try:
        items = _load()
        if request.method == "GET":
            return _reply(items, user)
        doc = _clean(request.get_json(silent=True) or {})
        if not doc:
            return jsonify({"error": "Раскладка не сохранена: нет названия или паллет"}), 400
        same = next((k for k, v in items.items() if str(v.get("name")).lower() == doc["name"].lower()), None)
        if same and not (_is_admin(user) or (user and items[same].get("by") == user)):
            return jsonify({"error": f"Шаблон «{items[same]['name']}» уже есть — возьмите другое название"}), 403
        if not same and len(items) >= MAX_TEMPLATES:
            return jsonify({"error": "Слишком много шаблонов — удалите лишние"}), 400
        tid = same or uuid.uuid4().hex[:12]
        doc.update(by=(items[same].get("by") if same else None) or user or "local", at=int(time.time()))
        _save(tid, doc)
        items[tid] = doc
        return _reply(items, user, saved=tid)
    except Exception as e:  # noqa: BLE001 — ошибка хранилища: показываем, список на экране не трогаем
        return jsonify({"error": f"База не ответила: {e}"}), 502


@bp.route("/api/pallet-templates/<tid>", methods=["DELETE"])
def pallet_template_delete(tid):
    """Удалить шаблон раскладки паллет (только FLEET_ADMINS)."""
    user = current_user_email()
    if not _is_admin(user):
        return jsonify({"error": "Удалять шаблоны может только администратор"}), 403
    try:
        items = _load()
        if tid in items:
            if tid in STD:
                _save(tid, {"gone": True})
            elif _mem():
                _MEM.pop(tid, None)
            else:
                fs_delete(COLLECTION, tid)
            items.pop(tid)
        return _reply(items, user)
    except Exception as e:  # noqa: BLE001
        return jsonify({"error": f"База не ответила: {e}"}), 502
