"""v3.502: документы завершённых трипов: загрузка на Google Диск, список, удаление с возвратом, zip."""
import io
import threading
import uuid
import zipfile

from fetat.clients import gdrive
from fetat.domain.trip_docs import DOC_TYPES, MIMES, ROOT_NAME, file_ext, file_name, folder_names, orig_name
from fetat.store.docs_store import FLEET_DOCS
from fetat.store.fleet_store import FLEET_DONE, FLEET_STORE
from fetat.utils.log import warn
from fetat.utils.timefmt import _now_ms

UNDO_MS = 7 * 86400 * 1000      # удалённый документ виден с кнопкой «вернуть»
ZIP_MAX = 30 * 1024 * 1024      # ответ Cloud Run — до 32 МБ
_lock = threading.Lock()        # папки создаёт один поток — без двойников
_dirs = {}                      # (e-mail Диска, метка) → id папки


def _dir(name, key, parent=None):
    """Папка по метке: помним id, но каждый раз проверяем, что она не в корзине."""
    k = (gdrive.connection().get("email"), key)
    fid = _dirs.get(k)
    if not fid or not gdrive.folder_ok(fid):
        fid = _dirs[k] = gdrive.folder(name, key, parent)
    return fid


def trip_dir(rid, rec):
    """Папка трипа «Fleet ETA — документы / 2026-12 / ГГММДД_прицеп_тягач_клиент_реф». -> id"""
    month, name = folder_names(rec)
    with _lock:
        k = (gdrive.connection().get("email"), "trip:" + rid)
        fid = _dirs.get(k)
        if fid and gdrive.folder_ok(fid):
            return fid
        fid = _dirs[k] = gdrive.folder(name, "trip:" + rid, _dir(month, "month:" + month, _dir(ROOT_NAME, "root")))
        return fid


def root_dir():
    with _lock:
        return _dir(ROOT_NAME, "root")


def live(docs):
    return [d for d in docs if not d.get("gone_at")]


def recount(rid):
    """Сколько документов у трипа → docs_n: у завершённого — fleet_done (столбец и фильтр архива), у открытого — строка Флота (значок)."""
    n = len(live(FLEET_DOCS.trip(rid)))
    if FLEET_DONE.get(rid) is not None:
        FLEET_DONE.update(rid, {"docs_n": n})
    elif FLEET_STORE.get(rid) is not None:
        FLEET_STORE.patch(rid, {"docs_n": n}, (), {"updated_at": _now_ms()})     # служебное поле — не «правка» человека
    return n


def _recount(rid):
    try:
        return recount(rid)
    except Exception as e:
        warn("docs:count", e)       # файл уже на месте — из-за счётчика не падаем
        return len(live(FLEET_DOCS.trip(rid)))


def add(rid, rec, typ, pt, orig, data, user):
    """Файл → Диск + запись. -> (запись, сколько документов у трипа)."""
    ext = file_ext(orig)
    if typ not in DOC_TYPES or not ext or not data:
        raise ValueError("не тот тип документа или файл")
    folder = trip_dir(rid, rec)
    name = file_name(rec, typ, ext, [d.get("name") for d in live(FLEET_DOCS.trip(rid))])
    gid = gdrive.upload(name, MIMES[ext], data, folder)
    did = uuid.uuid4().hex
    doc = {"rid": rid, "type": typ, "pt": int(pt), "name": name, "orig": orig_name(orig), "ext": ext, "mime": MIMES[ext],
           "size": len(data), "gid": gid, "dir": folder, "by": user, "at": _now_ms(), "gone_at": 0, "gone_by": ""}
    try:
        FLEET_DOCS.add(did, doc)
    except Exception:
        try:
            gdrive.trash(gid)       # записи нет — файл на Диске не бросаем
        except Exception as e:
            warn("docs:orphan", e)
        raise
    return dict(doc, id=did), _recount(rid)


def set_type(doc, rec, typ):
    """Сменить тип документа; имя файла на Диске — по новому типу (трипа уже нет — имя прежнее). -> изменённые поля"""
    if typ not in DOC_TYPES:
        raise ValueError("не тот тип документа")
    fields = {"type": typ}
    if rec is not None and typ != doc.get("type"):
        used = [d.get("name") for d in live(FLEET_DOCS.trip(doc["rid"])) if d["id"] != doc["id"]]
        name = file_name(rec, typ, doc["ext"], used)
        if not gdrive.rename(doc["gid"], name):
            raise gdrive.DriveError("на Диске этого файла уже нет")
        fields["name"] = name
    FLEET_DOCS.update(doc["id"], fields)
    return fields


def rename_trip(rid, rec):
    """Имена папки и файлов трипа — по нынешней схеме (загруженные раньше назывались иначе). -> [[было, стало]] по файлам"""
    out, used = [], []
    for fid in {d["dir"] for d in live(FLEET_DOCS.trip(rid)) if d.get("dir")}:
        gdrive.rename(fid, folder_names(rec)[1])
    for d in live(FLEET_DOCS.trip(rid)):
        name = file_name(rec, d["type"], d["ext"], used)
        used.append(name)
        if name != d["name"] and gdrive.rename(d["gid"], name):
            FLEET_DOCS.update(d["id"], {"name": name})
            out.append([d["name"], name])
    return out


def mark_deleted(rid, rec, deleted):
    """Строку удалили, не завершив трип, — папке на Диске имя «DELETED-…»; восстановили из корзины — прежнее."""
    name = ("DELETED-" if deleted else "") + folder_names(rec)[1]
    for fid in {d["dir"] for d in live(FLEET_DOCS.trip(rid)) if d.get("dir")}:
        gdrive.rename(fid, name)


def set_gone(doc, gone, user):
    """Удалить (в корзину Диска) или вернуть. -> сколько документов осталось."""
    there = gdrive.trash(doc["gid"], gone)
    if not there and not gone:
        raise gdrive.DriveError("на Диске этого файла уже нет")
    FLEET_DOCS.update(doc["id"], {"gone_at": _now_ms() if gone else 0, "gone_by": user if gone else ""})
    return _recount(doc["rid"])


def zip_all(docs):
    """Все документы одним zip (без сжатия: PDF и фото уже сжаты)."""
    if sum(int(d.get("size") or 0) for d in docs) > ZIP_MAX:
        raise ValueError("документов больше 30 МБ — скачайте по одному")
    buf, names = io.BytesIO(), set()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_STORED) as z:
        for d in docs:
            data, name = gdrive.download(d["gid"]), d["name"]
            if data is None:
                continue
            while name in names:
                name = "_" + name
            names.add(name)
            z.writestr(name, data)
    if not names:
        raise ValueError("на Диске этих файлов уже нет")
    return buf.getvalue()
