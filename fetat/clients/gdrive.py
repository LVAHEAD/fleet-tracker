"""v3.502: Google Диск — документы трипов. REST без библиотек; доступ владельца Диска (OAuth, scope drive.file):
аппа видит только то, что создала сама. Refresh-токен лежит в Firestore (`fetat_secrets/gdrive`) и наружу не отдаётся."""
import json
import threading
import time
from urllib.parse import urlencode

from fetat.clients import http
from fetat.clients.firestore import fs_get, fs_set
from fetat.config import GDRIVE_CLIENT_ID, GDRIVE_CLIENT_SECRET

SCOPE = "https://www.googleapis.com/auth/drive.file"
AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_URL = "https://oauth2.googleapis.com/token"
API = "https://www.googleapis.com/drive/v3"
UPLOAD = "https://www.googleapis.com/upload/drive/v3/files"
FOLDER = "application/vnd.google-apps.folder"
SECRET_COLL, SECRET_ID = "fetat_secrets", "gdrive"

_lock = threading.Lock()
_tok = {"tok": None, "exp": 0.0}
_conn = {"doc": None, "at": 0.0}
CONN_TTL = 300          # с: другой инстанс мог переподключить Диск


class DriveError(Exception):
    """Диск не смог; текст — для диспетчера."""


class DriveOff(DriveError):
    """Диск не подключён или доступ отозван."""


def configured():
    return bool(GDRIVE_CLIENT_ID and GDRIVE_CLIENT_SECRET)


def connection(fresh=False):
    """{refresh, email, at, broken} или {} — не подключали."""
    if fresh or _conn["doc"] is None or time.time() - _conn["at"] > CONN_TTL:
        _conn.update(doc=fs_get(SECRET_COLL, SECRET_ID) or {}, at=time.time())
    return _conn["doc"]


def _save(doc):
    fs_set(SECRET_COLL, SECRET_ID, doc)
    _conn.update(doc=dict(doc), at=time.time())


def auth_url(redirect_uri, state):
    return AUTH_URL + "?" + urlencode({"client_id": GDRIVE_CLIENT_ID, "redirect_uri": redirect_uri, "response_type": "code", "scope": SCOPE,
                                       "access_type": "offline", "prompt": "consent select_account", "state": state})


def connect(code, redirect_uri, by):
    """Код от Google → токены; сохраняет подключение. -> e-mail Диска."""
    r = http.post(TOKEN_URL, data={"code": code, "client_id": GDRIVE_CLIENT_ID, "client_secret": GDRIVE_CLIENT_SECRET,
                                   "redirect_uri": redirect_uri, "grant_type": "authorization_code"}, timeout=20)
    d = _json(r)
    if r.status_code != 200 or not d.get("refresh_token"):
        raise DriveError("Google не дал доступ: " + str(d.get("error_description") or d.get("error") or r.status_code))
    if SCOPE not in str(d.get("scope") or ""):
        raise DriveError("доступ к Диску не отмечен на странице Google")
    a = http.get(f"{API}/about", headers={"Authorization": "Bearer " + d["access_token"]}, params={"fields": "user(emailAddress)"}, timeout=20)
    email = str((_json(a).get("user") or {}).get("emailAddress") or "")
    with _lock:
        _save({"refresh": d["refresh_token"], "email": email, "by": by, "at": int(time.time() * 1000), "broken": False})
        _tok.update(tok=d["access_token"], exp=time.time() + int(d.get("expires_in") or 3600) - 120)
    return email


def _json(r):
    try:
        d = r.json()
        return d if isinstance(d, dict) else {}
    except ValueError:
        return {}


def _token(force=False):
    with _lock:
        if not force and _tok["tok"] and time.time() < _tok["exp"]:
            return _tok["tok"]
        if not configured():
            raise DriveOff("Google Диск не настроен")
        c = connection(fresh=force)
        if not c.get("refresh"):
            raise DriveOff("Google Диск ещё не подключён")
        r = http.post(TOKEN_URL, data={"refresh_token": c["refresh"], "client_id": GDRIVE_CLIENT_ID, "client_secret": GDRIVE_CLIENT_SECRET,
                                       "grant_type": "refresh_token"}, timeout=20)
        d = _json(r)
        if d.get("error") == "invalid_grant":       # доступ отозван или сменили пароль
            _tok.update(tok=None, exp=0.0)
            if not c.get("broken"):
                _save(dict({k: v for k, v in c.items() if k != "id"}, broken=True))
            raise DriveOff("доступ к Google Диску пропал — подключите Диск заново")
        if r.status_code != 200 or not d.get("access_token"):
            raise DriveError(f"Google Диск не ответил ({r.status_code})")
        if c.get("broken"):
            _save(dict({k: v for k, v in c.items() if k != "id"}, broken=False))
        _tok.update(tok=d["access_token"], exp=time.time() + int(d.get("expires_in") or 3600) - 120)
        return _tok["tok"]


def _call(method, url, headers=None, **kw):
    """Запрос с токеном; на 401 — новый токен и один повтор. Ошибка → DriveError с понятным текстом. 404 → None."""
    for force in (False, True):
        r = http.call(method, url, headers={"Authorization": "Bearer " + _token(force), **(headers or {})}, **{"timeout": 60, **kw})
        if r.status_code != 401:
            break
    if r.status_code == 404:
        return None
    if r.status_code >= 400:
        err = _json(r).get("error") or {}
        err = err if isinstance(err, dict) else {}
        why = [str(x.get("reason") or "") for x in err.get("errors") or []]
        if "storageQuotaExceeded" in why:
            raise DriveError("на Google Диске закончилось место")
        raise DriveError(f"Google Диск: {str(err.get('message') or r.status_code)[:160]}")
    return r


def _q(s):
    return str(s).replace("\\", "\\\\").replace("'", "\\'")


def folder_ok(fid):
    """Папка на месте: не удалена и не в корзине (сама или вместе с родителем)."""
    r = _call("get", f"{API}/files/{fid}", params={"fields": "trashed"})
    return r is not None and not _json(r).get("trashed")


def folder(name, key, parent=None):
    """Папка аппы с меткой key (переименовали или перенесли на Диске — всё равно найдём); нет — создать. -> id."""
    r = _call("get", f"{API}/files", params={"q": f"appProperties has {{ key='fetat' and value='{_q(key)}' }} and mimeType='{FOLDER}' and trashed=false",
                                            "fields": "files(id)", "orderBy": "createdTime", "pageSize": 1})
    found = (_json(r).get("files") or []) if r is not None else []
    if found:
        return found[0]["id"]
    meta = {"name": name, "mimeType": FOLDER, "appProperties": {"fetat": key}, **({"parents": [parent]} if parent else {})}
    r = _call("post", f"{API}/files", params={"fields": "id"}, json=meta)
    if r is None:
        raise DriveError("не удалось создать папку на Google Диске")
    return _json(r)["id"]


def upload(name, mime, data, parent):
    """Файл в папку parent (resumable: одним куском, до 20 МБ). -> id файла."""
    r = _call("post", UPLOAD, params={"uploadType": "resumable", "fields": "id"}, json={"name": name, "parents": [parent]},
              headers={"X-Upload-Content-Type": mime, "X-Upload-Content-Length": str(len(data))})
    url = r.headers.get("Location") if r is not None else None
    if not url:
        raise DriveError("Google Диск не принял файл")
    r = _call("put", url, data=data, headers={"Content-Type": mime}, timeout=120)
    fid = _json(r).get("id") if r is not None else None
    if not fid:
        raise DriveError("Google Диск не принял файл")
    return fid


def download(fid):
    """Байты файла; удалён на Диске — None."""
    r = _call("get", f"{API}/files/{fid}", params={"alt": "media"}, timeout=120)
    return r.content if r is not None else None


def trash(fid, on=True):
    """В корзину Диска (там 30 дней) / вернуть. -> False — файла на Диске уже нет."""
    return _call("patch", f"{API}/files/{fid}", params={"fields": "id"}, data=json.dumps({"trashed": bool(on)}),
                 headers={"Content-Type": "application/json"}) is not None


def rename(fid, name):
    """-> False — файла на Диске уже нет."""
    return _call("patch", f"{API}/files/{fid}", params={"fields": "id"}, data=json.dumps({"name": name}),
                 headers={"Content-Type": "application/json"}) is not None


def folder_url(fid):
    return f"https://drive.google.com/drive/folders/{fid}"
