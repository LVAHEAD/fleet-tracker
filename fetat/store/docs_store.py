"""v3.502: документы трипов — коллекция Firestore `fleet_docs`: один документ на файл, сами файлы на Google Диске.
Поля: rid (id трипа), type, pt (номер точки, 0 — весь трип), name, orig, ext, mime, size, gid и dir (файл и папка на Диске),
by, at, gone_at / gone_by (удалён; 7 дней можно вернуть)."""
import os

from fetat.clients.firestore import FS_BASE, _decode_doc, _fs_check, fs_get, fs_insert, fs_request, fs_update

DOCS_COLL = "fleet_docs"


class DocsFS:
    def trip(self, rid):
        """Все документы трипа, по времени загрузки."""
        q = {"from": [{"collectionId": DOCS_COLL}],
             "where": {"fieldFilter": {"field": {"fieldPath": "rid"}, "op": "EQUAL", "value": {"stringValue": str(rid)}}}}
        r = _fs_check(fs_request("post", f"{FS_BASE}:runQuery", json={"structuredQuery": q}, timeout=20))
        return sorted((_decode_doc(x["document"]) for x in r.json() if x.get("document")), key=lambda d: d.get("at") or 0)

    def get(self, did):
        return fs_get(DOCS_COLL, did)

    def add(self, did, rec):
        fs_insert(DOCS_COLL, did, rec)

    def update(self, did, fields):
        fs_update(DOCS_COLL, did, fields)


class DocsMem:
    def __init__(self):
        self.docs = {}

    def trip(self, rid):
        return sorted((dict(d) for d in self.docs.values() if d["rid"] == str(rid)), key=lambda d: d.get("at") or 0)

    def get(self, did):
        d = self.docs.get(did)
        return dict(d) if d else None

    def add(self, did, rec):
        self.docs[did] = dict(rec, id=did)

    def update(self, did, fields):
        self.docs[did].update(fields)


FLEET_DOCS = DocsMem() if os.environ.get("FLEET_STORE") == "memory" else DocsFS()
