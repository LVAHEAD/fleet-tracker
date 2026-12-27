"""v3.502: документы трипов (открытых и завершённых) (файлы — на Google Диске Владимира) и подключение Диска."""
import secrets
from urllib.parse import quote

from flask import Blueprint, Response, jsonify, redirect, request

from fetat.api.meta import current_user_email
from fetat.clients import gdrive
from fetat.config import FLEET_ADMINS, NOTES_TAB_USERS
from fetat.domain.dispatchers import can_assign
from fetat.domain.trip_docs import DOC_MAX, DOC_TYPES, file_ext, folder_names, view_mime
from fetat.services import trip_docs
from fetat.store.docs_store import FLEET_DOCS
from fetat.store.fleet_store import FLEET_DONE, FLEET_STORE, _fleet_rid, done_record
from fetat.utils.log import warn
from fetat.utils.timefmt import _now_ms
from fetat.utils.text import canon_email

bp = Blueprint("docs", __name__)

STATE_COOKIE = "fetat_gd"
PAGE = ('<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Fleet ETA Tracker</title>'
        '<body style="font:16px/1.5 system-ui,sans-serif;max-width:640px;margin:40px auto;padding:0 16px;color:#1a1a1a">{}</body></html>')


def _user():
    return current_user_email() or "local"


def _admin(user):
    return user == "local" or user in FLEET_ADMINS


def _owner(user):
    """Аккаунты Владимира: им — ссылка на папку Диска (у остальных к ней нет доступа)."""
    return _admin(user) or user in NOTES_TAB_USERS


def _ours():
    """Меняем данные только по запросу самой страницы: чужой сайт такой заголовок не поставит."""
    return request.headers.get("X-Fetat") == "1"


def _fail(e, code=503):
    if isinstance(e, gdrive.DriveOff):
        return jsonify({"ok": False, "off": True, "error": str(e)}), 409
    if isinstance(e, ValueError):
        return jsonify({"ok": False, "error": str(e)}), 400
    if not isinstance(e, gdrive.DriveError):
        warn("docs", e)
    return jsonify({"ok": False, "error": str(e)}), code


def _doc_out(d, user, boss, owner):
    can = boss or d.get("by") == user or not owner or canon_email(owner) == user
    return {"id": d["id"], "type": d.get("type"), "pt": d.get("pt") or 0, "name": d.get("name"), "orig": d.get("orig") or "", "ext": d.get("ext"),
            "size": d.get("size") or 0, "by": d.get("by") or "", "at": d.get("at"), "gone": bool(d.get("gone_at")), "can": can}


def _trip(rid):
    """Запись трипа: из архива, а пока трип не завершён — из строки Флота. Нет ни там, ни там — None."""
    rec = FLEET_DONE.get(rid)
    if rec is not None:
        return rec
    d = FLEET_STORE.get(rid)
    if d is None or d["meta"].get("deleted"):
        return None
    return done_record(d, "", _now_ms())


# ---------- документы трипа ----------
@bp.route("/api/fleet/docs")
def api_docs():
    """?id= — документы трипа; удалённые за 7 дней — с gone. folder — ссылка на папку трипа (аккаунтам Владимира)."""
    user = _user()
    try:
        rid = _fleet_rid(request.args.get("id"))
        rec = _trip(rid) or {}
        boss = user == "local" or can_assign(user)
        docs = [d for d in FLEET_DOCS.trip(rid) if not d.get("gone_at") or _now_ms() - d["gone_at"] < trip_docs.UNDO_MS]
        dirs = [d["dir"] for d in trip_docs.live(docs) if d.get("dir")]
        return jsonify({"ok": True, "docs": [_doc_out(d, user, boss, rec.get("owner") or "") for d in docs],
                        "folder": gdrive.folder_url(dirs[-1]) if dirs and _owner(user) else ""})
    except Exception as e:
        return _fail(e)


@bp.route("/api/fleet/docs", methods=["POST"])
def api_docs_add():
    """multipart: id, type, pt, file — один файл (до 20 МБ) в папку трипа."""
    if not _ours():
        return jsonify({"ok": False, "error": "запрос не со страницы аппы"}), 403
    if (request.content_length or 0) > DOC_MAX + 100_000:
        return jsonify({"ok": False, "error": "файл больше 20 МБ"}), 413
    user = _user()
    try:
        rid = _fleet_rid(request.form.get("id"))
        f, typ, pt = request.files.get("file"), request.form.get("type"), request.form.get("pt") or "0"
        if f is None or typ not in DOC_TYPES or not pt.isdigit() or int(pt) > 99:
            return jsonify({"ok": False, "error": "нет файла, типа или точки"}), 400
        if not file_ext(f.filename):
            return jsonify({"ok": False, "error": "такие файлы не принимаем: нужен PDF, фото, Word или Excel"}), 400
        rec = _trip(rid)
        if rec is None:
            return jsonify({"ok": False, "error": "этого трипа нет ни во Флоте, ни в архиве (новая строка сохраняется пару секунд)"}), 404
        data = f.read(DOC_MAX + 1)
        if not data or len(data) > DOC_MAX:
            return jsonify({"ok": False, "error": "файл пустой" if not data else "файл больше 20 МБ"}), 400
        doc, n = trip_docs.add(rid, rec, typ, int(pt), f.filename, data, user)
        return jsonify({"ok": True, "doc": _doc_out(doc, user, True, ""), "n": n})
    except Exception as e:
        return _fail(e)


def _set_gone(gone):
    if not _ours():
        return jsonify({"ok": False, "error": "запрос не со страницы аппы"}), 403
    user = _user()
    try:
        d = FLEET_DOCS.get(_did((request.get_json(silent=True) or {}).get("doc")))
        if d is None:
            return jsonify({"ok": False, "error": "документа уже нет"}), 404
        owner = (_trip(d["rid"]) or {}).get("owner") or ""
        if not _doc_out(d, user, user == "local" or can_assign(user), owner)["can"]:
            return jsonify({"ok": False, "error": "удалить может тот, кто загрузил, хозяин трипа или назначающий"}), 403
        return jsonify({"ok": True, "n": trip_docs.set_gone(d, gone, user)})
    except Exception as e:
        return _fail(e)


@bp.route("/api/fleet/docs/del", methods=["POST"])
def api_docs_del():
    """{doc} — убрать документ: файл уходит в корзину Диска, 7 дней можно вернуть."""
    return _set_gone(True)


@bp.route("/api/fleet/docs/undo", methods=["POST"])
def api_docs_undo():
    """{doc} — вернуть удалённый документ."""
    return _set_gone(False)


@bp.route("/api/fleet/docs/type", methods=["POST"])
def api_docs_type():
    """{doc, type} — сменить тип документа (CMR / Order / …). Права — как на удаление."""
    if not _ours():
        return jsonify({"ok": False, "error": "запрос не со страницы аппы"}), 403
    user = _user()
    try:
        body = request.get_json(silent=True) or {}
        d = FLEET_DOCS.get(_did(body.get("doc")))
        if d is None or d.get("gone_at"):
            return jsonify({"ok": False, "error": "документа уже нет"}), 404
        rec = _trip(d["rid"])
        if not _doc_out(d, user, user == "local" or can_assign(user), (rec or {}).get("owner") or "")["can"]:
            return jsonify({"ok": False, "error": "изменить может тот, кто загрузил, хозяин трипа или назначающий"}), 403
        fields = trip_docs.set_type(d, rec, body.get("type"))
        return jsonify({"ok": True, "doc": _doc_out(dict(d, **fields), user, True, "")})
    except Exception as e:
        return _fail(e)


@bp.route("/api/fleet/docs/rename", methods=["POST"])
def api_docs_rename():
    """{id} — переименовать документы трипа по нынешней схеме. Только админ."""
    if not _ours() or not _admin(_user()):
        return jsonify({"ok": False, "error": "только админ, со страницы аппы"}), 403
    try:
        rid = _fleet_rid((request.get_json(silent=True) or {}).get("id"))
        rec = FLEET_DONE.get(rid)
        if rec is None:
            return jsonify({"ok": False, "error": "этого трипа нет в архиве"}), 404
        return jsonify({"ok": True, "renamed": trip_docs.rename_trip(rid, rec)})
    except Exception as e:
        return _fail(e)


def _did(v):
    s = str(v or "")
    if len(s) != 32 or any(c not in "0123456789abcdef" for c in s):
        raise ValueError("плохой номер документа")
    return s


def _file(data, name, mime, inline):
    r = Response(data, mimetype=mime)
    r.headers["Content-Disposition"] = f"{'inline' if inline else 'attachment'}; filename*=UTF-8''{quote(name)}"
    r.headers["X-Content-Type-Options"] = "nosniff"
    r.headers["Cache-Control"] = "private, max-age=3600"
    return r


@bp.route("/api/fleet/doc/<did>")
def api_doc_file(did):
    """Сам файл: PDF и картинки открываются в аппе, остальное (и ?dl=1) — скачивается."""
    try:
        d = FLEET_DOCS.get(_did(did))
        data = gdrive.download(d["gid"]) if d and not d.get("gone_at") else None
        if data is None:
            return jsonify({"ok": False, "error": "документа уже нет"}), 404
        mime = None if request.args.get("dl") else view_mime(data)
        return _file(data, d["name"], mime or "application/octet-stream", bool(mime))
    except Exception as e:
        return _fail(e)


@bp.route("/api/fleet/docs-zip")
def api_docs_zip():
    """?id= — все документы трипа одним архивом."""
    try:
        rid = _fleet_rid(request.args.get("id"))
        docs = trip_docs.live(FLEET_DOCS.trip(rid))
        if not docs:
            return jsonify({"ok": False, "error": "документов нет"}), 404
        rec = _trip(rid)
        return _file(trip_docs.zip_all(docs), (folder_names(rec)[1] if rec else "Документы") + ".zip", "application/zip", False)
    except Exception as e:
        return _fail(e)


# ---------- подключение Диска ----------
@bp.route("/api/drive/status")
def api_drive_status():
    """on — можно грузить; admin — этому пользователю показать «Подключить Диск»; email и root — аккаунтам Владимира."""
    user = _user()
    try:
        c = gdrive.connection() if gdrive.configured() else {}
        out = {"ok": True, "ready": gdrive.configured(), "on": bool(c.get("refresh") and not c.get("broken")), "broken": bool(c.get("broken")), "admin": _admin(user)}
        if _owner(user):
            out["email"] = c.get("email") or ""
            out["folder"] = bool(out["on"])
        return jsonify(out)
    except Exception as e:
        return _fail(e)


@bp.route("/api/drive/folder")
def api_drive_folder():
    """Открыть общую папку документов на Диске."""
    if not _owner(_user()):
        return jsonify({"ok": False, "error": "папка открыта только владельцу Диска"}), 403
    try:
        return redirect(gdrive.folder_url(trip_docs.root_dir()))
    except Exception as e:
        return _fail(e)


def _callback_url():
    return f"https://{request.host}/api/drive/callback"


@bp.route("/api/drive/connect")
def api_drive_connect():
    """Админ → страница согласия Google (доступ только к файлам, которые создаст аппа)."""
    if not _admin(_user()):
        return jsonify({"ok": False, "error": "подключить Диск может только админ"}), 403
    if not gdrive.configured():
        return PAGE.format("<h2>Диск не настроен</h2><p>В сервисе нет GDRIVE_CLIENT_ID и GDRIVE_CLIENT_SECRET.</p>"), 503
    state = secrets.token_urlsafe(24)
    r = redirect(gdrive.auth_url(_callback_url(), state))
    r.set_cookie(STATE_COOKIE, state, max_age=900, httponly=True, secure=True, samesite="Lax", path="/api/drive/")
    return r


@bp.route("/api/drive/callback")
def api_drive_callback():
    """Возврат от Google: код меняем на доступ и сохраняем."""
    from markupsafe import escape
    user = _user()
    state = request.cookies.get(STATE_COOKIE) or ""
    if not _admin(user):
        return PAGE.format("<h2>Подключить Диск может только админ</h2>"), 403
    if not state or not secrets.compare_digest(state.encode(), (request.args.get("state") or "").encode()):
        return PAGE.format("<h2>Диск не подключён</h2><p>Ссылка устарела. Нажмите «Подключить Диск» ещё раз.</p>"), 400
    if request.args.get("error") or not request.args.get("code"):
        return PAGE.format("<h2>Диск не подключён</h2><p>Доступ не разрешён. Можно попробовать ещё раз.</p>"), 400
    try:
        email = gdrive.connect(request.args["code"], _callback_url(), user)
        body = f"<h2>✓ Диск подключён</h2><p>Документы трипов будут на Диске <b>{escape(email)}</b>, в папке «Fleet ETA — документы».</p><p>Эту вкладку можно закрыть.</p>"
        code = 200
    except Exception as e:
        warn("drive:connect", e)
        body, code = f"<h2>Диск не подключён</h2><p>{escape(str(e))}</p>", 502
    r = Response(PAGE.format(body), status=code, mimetype="text/html")
    r.delete_cookie(STATE_COOKIE, path="/api/drive/")
    return r


@bp.route("/privacy")
def privacy():
    """Страница для экрана согласия Google."""
    return PAGE.format(
        "<h2>Fleet ETA Tracker: данные и доступ</h2><p>Внутренний инструмент диспетчеров. Вход — только по списку аккаунтов.</p>"
        "<p>Доступ к Google Диску даёт владелец аппы. Он нужен, чтобы хранить документы рейсов (CMR, заказы, термограммы) в папке «Fleet ETA — документы». "
        "Аппа видит только файлы и папки, которые создала сама, и никому их не передаёт.</p>"
        "<p>Отозвать доступ можно в любой момент: myaccount.google.com → Безопасность → Доступ сторонних приложений.</p>")
