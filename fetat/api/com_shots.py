"""Скриншоты в комментариях Флота (v3.472): отдельная коллекция Firestore `fetat_com_shots`.

Комментарий хранит в тексте только метку `{img:<id>}`: картинка в документе Флота не помещается (лимит 1 МБ).
Картинку сжимает браузер (JPEG ~1280 px) и присылает с миниатюрой ~200 px. Видят и грузят все вошедшие (IAP).
Идентификатор — случайный uuid: узнать чужой нельзя, поэтому отдельных прав на чтение нет.
"""
import base64
import re
import uuid
from datetime import datetime, timezone

from flask import Blueprint, Response, jsonify, request

from fetat.api.meta import current_user_email
from fetat.clients.firestore import fs_delete, fs_get, fs_insert

bp = Blueprint("com_shots", __name__)

SHOT_COLLECTION = "fetat_com_shots"
SHOT_IMAGE_MAX = 750_000   # символов data URL; документ Firestore — до 1 МБ
SHOT_THUMB_MAX = 80_000
_ID = re.compile(r"^[0-9a-f]{32}$")
_DATA = re.compile(r"^data:(image/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$")


def _check_image(v, limit):
    """data URL картинки → (mime, байты); плохая — ValueError."""
    m = _DATA.match(v) if isinstance(v, str) else None
    if not m:
        raise ValueError("картинка должна быть data:image/…;base64")
    if len(v) > limit:
        raise ValueError(f"картинка слишком большая ({len(v) // 1024} КБ)")
    return m.group(1), v


@bp.route("/api/com-shot", methods=["POST"])
def com_shot_add():
    """JSON: image, thumb (data URL). -> {id}"""
    user = current_user_email()
    if not user:
        return jsonify({"error": "нужен вход через Google"}), 401
    data = request.get_json(silent=True) or {}
    try:
        _check_image(data.get("image"), SHOT_IMAGE_MAX)
        _check_image(data.get("thumb"), SHOT_THUMB_MAX)
    except ValueError as e:
        return jsonify({"error": str(e)}), 400
    sid = uuid.uuid4().hex
    try:
        fs_insert(SHOT_COLLECTION, sid, {"image": data["image"], "thumb": data["thumb"], "author": user,
                                         "created_at": datetime.now(timezone.utc).isoformat()})
    except Exception as e:
        return jsonify({"error": f"Firestore: {e}"}), 502
    return jsonify({"id": sid}), 201


@bp.route("/api/com-shot/<sid>", methods=["GET"])
def com_shot_get(sid):
    """Сама картинка (?t=1 — миниатюра) — чтобы работал обычный <img src>."""
    if not _ID.match(sid):
        return jsonify({"error": "нет такого скриншота"}), 404
    try:
        doc = fs_get(SHOT_COLLECTION, sid, fields=["thumb" if request.args.get("t") == "1" else "image"])
    except Exception as e:
        return jsonify({"error": f"Firestore: {e}"}), 502
    v = doc and (doc.get("thumb") if request.args.get("t") == "1" else doc.get("image"))
    m = _DATA.match(v) if isinstance(v, str) else None
    if not m:
        return jsonify({"error": "нет такого скриншота"}), 404
    return Response(base64.b64decode(m.group(2)), mimetype=m.group(1),
                    headers={"Cache-Control": "private, max-age=86400"})


@bp.route("/api/com-shot/<sid>", methods=["DELETE"])
def com_shot_delete(sid):
    """Убрать скриншот из комментария (комментарий уже сохранён без метки)."""
    if not current_user_email():
        return jsonify({"error": "нужен вход через Google"}), 401
    if not _ID.match(sid):
        return jsonify({"error": "нет такого скриншота"}), 404
    try:
        fs_delete(SHOT_COLLECTION, sid)
    except Exception as e:
        return jsonify({"error": f"Firestore: {e}"}), 502
    return jsonify({"ok": True})
