"""v3.502: документы трипа — имена, загрузка, права, удаление с возвратом, zip, подключение Диска (Диск подменён)."""
import io
import json
import unittest
import zipfile
from unittest import mock

from tests import A
from fetat.clients import gdrive
from fetat.domain import trip_docs as dom
from fetat.services import trip_docs as srv
from fetat.store.docs_store import FLEET_DOCS
from fetat.store.fleet_store import FLEET_DONE, FLEET_STORE

H = lambda e: {"X-Goog-Authenticated-User-Email": "accounts.google.com:" + e, "X-Fetat": "1"}  # noqa: E731
OWNER, OTHER, BOSS = H("janis@gmail.com"), H("petr@gmail.com"), H("vladimirs.head@gmail.com")
AT = 1798225200000      # 25.12.2026 20:00 Берлин
ROW = {"unit": "AB-1207", "trailer": "K-415T", "client": "NordFrukt", "ref": "NF-2218", "disp": "janis@gmail.com", "target": "Huerta", "lo": "L",
       "delivery": "21.12, 07:00", "extra": [{"target": "Oslo", "lo": "O", "delivery": "25.12"}, {"target": "Bergen", "lo": "O"}]}
PDF = b"%PDF-1.4 test"


def rec(**kw):
    return {"id": "777", "row": json.dumps(dict(ROW, **kw)), "owner": "janis@gmail.com", "completed_at": AT, "docs_n": 0}


class FakeDrive:
    """Диск в памяти: папки по метке, файлы, корзина."""
    def __init__(self):
        self.dirs, self.files, self.gone, self.made = {}, {}, set(), []

    def folder(self, name, key, parent=None):
        if key not in self.dirs or self.dirs[key] in self.gone:
            self.dirs[key] = f"d{len(self.made)}"
            self.made.append((name, key, parent))
        return self.dirs[key]

    def upload(self, name, mime, data, parent):
        fid = f"f{len(self.files)}"
        self.files[fid] = (name, mime, data, parent)
        return fid

    def patch(self):
        return mock.patch.multiple(gdrive, folder=self.folder, folder_ok=lambda f: f not in self.gone, upload=self.upload,
                                   download=lambda f: self.files[f][2] if f in self.files else None,
                                   trash=lambda f, on=True: f in self.files and ((self.gone.add if on else self.gone.discard)(f) or True),
                                   connection=lambda fresh=False: {"refresh": "r", "email": "v@gmail.com"})


class NamesTest(unittest.TestCase):
    def test_folder(self):
        self.assertEqual(dom.folder_names(rec()), ("2026-12", "261221_K-415T_AB-1207_NordFrukt_NF-2218"))

    def test_folder_day_is_arrival_at_loading(self):
        self.assertEqual(dom.folder_names(rec(doneArr={"Huerta": "20/12 23:10"}))[1][:6], "261220")

    def test_folder_blank_fields_and_bad_chars(self):
        self.assertEqual(dom.folder_names(rec(ref="", client="A/B: \"C\" ", trailer=""))[1], "261221_NOTRAILER_AB-1207_A B C_NOREF")

    def test_folder_year_edge(self):
        r = dict(rec(delivery="30.12, 08:00"), completed_at=AT + 9 * 86400000)       # завершён 3 января 2027
        self.assertEqual(dom.folder_names(r), ("2026-12", "261230_K-415T_AB-1207_NordFrukt_NF-2218"))

    def test_trucks_from_last(self):
        sw = lambda a, b: {"target": b, "swap": {"from": a, "to": b}}   # noqa: E731
        r = rec(unit="OM-6746", extra=[sw("OS-2431", "OM-6746"), {"target": "Oslo", "lo": "O"}])
        self.assertEqual(dom.folder_names(r)[1], "261221_K-415T_OM-6746_OS-2431_NordFrukt_NF-2218")
        self.assertEqual(dom.file_name(r, "CMR", "jpeg", []), "261221_CMR_K-415T_OM-6746_OS-2431_NordFrukt_NF-2218.jpg")
        r = rec(unit="A-1", extra=[sw("A-1", "B-2"), sw("B-2", "C-3"), sw("C-3", "A-1")])      # вернулся первый — один раз
        self.assertEqual(dom.folder_names(r)[1], "261221_K-415T_A-1_C-3_B-2_NordFrukt_NF-2218")

    def test_folder_no_date(self):
        self.assertEqual(dom.folder_names(rec(delivery="asap"))[1][:6], "261225")

    def test_file_name(self):
        b = "261221_CMR_K-415T_AB-1207_NordFrukt_NF-2218"
        self.assertEqual(dom.file_name(rec(), "CMR", "pdf", []), b + ".pdf")
        self.assertEqual(dom.file_name(rec(), "CMR", "jpeg", [b + ".pdf", b.replace("CMR", "CMR_2") + ".pdf"]), "261221_CMR_3_K-415T_AB-1207_NordFrukt_NF-2218.jpg")
        self.assertEqual(dom.file_name(rec(ref=""), "Thermo", "pdf", []), "261221_Thermo_K-415T_AB-1207_NordFrukt_NOREF.pdf")

    def test_ext_and_view(self):
        self.assertEqual([dom.file_ext(x) for x in ("a.PDF", "a.b.jpeg", "a.exe", "a.html", "a.svg", "pdf")], ["pdf", "jpeg", None, None, None, None])
        self.assertEqual(dom.view_mime(PDF), "application/pdf")
        self.assertIsNone(dom.view_mime(b"<html><script>1</script>"))


class DocsApiTest(unittest.TestCase):
    def setUp(self):
        self.c, self.d = A.app.test_client(), FakeDrive()
        FLEET_DONE.put("777", rec())
        self.addCleanup(FLEET_DONE.remove, "777")
        self.addCleanup(FLEET_DOCS.docs.clear)
        self.addCleanup(srv._dirs.clear)
        p = self.d.patch()
        p.start()
        self.addCleanup(p.stop)

    def add(self, h=OWNER, name="CMR_skan.pdf", typ="CMR", pt="0", data=PDF, rid="777"):
        return self.c.post("/api/fleet/docs", headers=h, data={"id": rid, "type": typ, "pt": pt, "file": (io.BytesIO(data), name)})

    def docs(self, h=OWNER):
        return self.c.get("/api/fleet/docs?id=777", headers=h).get_json()

    def test_upload_folders_and_count(self):
        r = self.add(pt="2").get_json()
        self.assertEqual((r["ok"], r["n"], r["doc"]["name"], r["doc"]["pt"]), (True, 1, "261221_CMR_K-415T_AB-1207_NordFrukt_NF-2218.pdf", 2))
        self.assertEqual(self.add().get_json()["n"], 2)
        self.assertEqual([m[0] for m in self.d.made], ["Fleet ETA — документы", "2026-12", "261221_K-415T_AB-1207_NordFrukt_NF-2218"])
        self.assertEqual([m[2] for m in self.d.made], [None, "d0", "d1"])
        self.assertEqual({f[3] for f in self.d.files.values()}, {"d2"})
        self.assertEqual(FLEET_DONE.get("777")["docs_n"], 2)
        row = next(x for x in self.c.get(f"/api/fleet/archive?since={AT - 1}", headers=OTHER).get_json()["rows"] if x["id"] == "777")
        self.assertEqual(row["docs"], 2)

    def test_change_type(self):
        did = self.add().get_json()["doc"]["id"]
        head = dict(OWNER, **{"X-Fetat": "1"})
        with mock.patch.object(gdrive, "rename", lambda f, n: True):
            r = self.c.post("/api/fleet/docs/type", headers=head, json={"doc": did, "type": "Order"}).get_json()
        self.assertEqual((r["doc"]["type"], r["doc"]["name"]), ("Order", "261221_Order_K-415T_AB-1207_NordFrukt_NF-2218.pdf"))
        self.assertEqual(self.docs()["docs"][0]["type"], "Order")
        self.assertEqual(self.c.post("/api/fleet/docs/type", headers=head, json={"doc": did, "type": "X"}).status_code, 400)

    def test_open_trip(self):
        FLEET_STORE.patch("555", dict(ROW), (), {"created_by": "janis@gmail.com"})
        self.addCleanup(FLEET_STORE.purge, "555")
        self.addCleanup(FLEET_DONE.remove, "555")
        r = self.add(rid="555", typ="Order", name="order.pdf").get_json()
        self.assertEqual((r["ok"], r["n"]), (True, 1))
        self.assertEqual(FLEET_STORE.get("555")["data"]["docs_n"], 1)
        self.assertIsNone(FLEET_DONE.get("555"))          # открытый трип в архив не попадает
        self.assertEqual(len(self.c.get("/api/fleet/docs?id=555", headers=OTHER).get_json()["docs"]), 1)
        FLEET_STORE.patch("555", {"unit": "CD-99"})       # сменили тягач — при ✓ имена по итоговому трипу
        renamed = []
        with mock.patch.object(gdrive, "rename", lambda f, n: renamed.append(n) or True):
            self.assertTrue(self.c.post("/api/fleet/complete", headers=OWNER, json={"id": "555"}).get_json()["ok"])
        self.assertEqual(FLEET_DONE.get("555")["docs_n"], 1)
        self.assertTrue(renamed and all("CD-99" in n for n in renamed), renamed)

    def test_deleted_trip_folder_is_marked(self):
        FLEET_STORE.patch("556", dict(ROW), (), {"created_by": "janis@gmail.com"})
        self.addCleanup(FLEET_STORE.purge, "556")
        self.add(rid="556")
        names = []
        with mock.patch.object(gdrive, "rename", lambda f, n: names.append(n) or True):
            self.c.post("/api/fleet/sync", headers=OWNER, json={"ops": [{"id": "556", "delete": True}]})
            self.c.post("/api/fleet/restore", headers=OWNER, json={"id": "556"})
        self.assertTrue(names[0].startswith("DELETED-"), names)
        self.assertEqual(names[1], names[0][len("DELETED-"):])

    def test_folder_in_trash_is_made_again(self):
        self.add()
        self.d.gone.add("d2")
        self.add()
        self.assertEqual([m[1] for m in self.d.made], ["root", "month:2026-12", "trip:777", "trip:777"])

    def test_rejects(self):
        no = {k: v for k, v in OWNER.items() if k != "X-Fetat"}
        self.assertEqual(self.add(h=no).status_code, 403)
        for kw in ({"name": "a.exe"}, {"name": "a.html"}, {"typ": "ЦМР"}, {"pt": "x"}, {"data": b""}, {"data": b"x" * (dom.DOC_MAX + 1)}):
            self.assertEqual(self.add(**kw).status_code, 400, list(kw))
        self.assertEqual(self.add(data=b"x" * (dom.DOC_MAX + 200_000)).status_code, 413)
        self.assertEqual(self.add(rid="99999999901").status_code, 404)
        self.assertEqual(self.d.files, {})

    def test_view_and_download(self):
        did = self.add().get_json()["doc"]["id"]
        r = self.c.get(f"/api/fleet/doc/{did}", headers=OTHER)
        self.assertEqual((r.data, r.mimetype, r.headers["X-Content-Type-Options"]), (PDF, "application/pdf", "nosniff"))
        self.assertTrue(r.headers["Content-Disposition"].startswith("inline"))
        r = self.c.get(f"/api/fleet/doc/{did}?dl=1", headers=OTHER)
        self.assertTrue(r.headers["Content-Disposition"].startswith("attachment; filename*=UTF-8''261221_CMR_K-415T"))
        bad = self.add(name="x.pdf", data=b"<html><script>alert(1)</script>").get_json()["doc"]["id"]      # не PDF внутри — только скачать
        r = self.c.get(f"/api/fleet/doc/{bad}", headers=OTHER)
        self.assertEqual((r.mimetype, r.headers["Content-Disposition"][:10]), ("application/octet-stream", "attachment"))
        self.assertEqual(self.c.get("/api/fleet/doc/zz", headers=OTHER).status_code, 400)
        self.assertEqual(self.c.get("/api/fleet/doc/" + "0" * 32, headers=OTHER).status_code, 404)

    def test_delete_rights_and_undo(self):
        did = self.add().get_json()["doc"]["id"]
        self.assertEqual([self.docs(h)["docs"][0]["can"] for h in (OWNER, OTHER, BOSS)], [True, False, True])
        self.assertEqual(self.c.post("/api/fleet/docs/del", headers=OTHER, json={"doc": did}).status_code, 403)
        r = self.c.post("/api/fleet/docs/del", headers=BOSS, json={"doc": did}).get_json()
        self.assertEqual((r["n"], FLEET_DONE.get("777")["docs_n"], self.d.gone), (0, 0, {"f0"}))
        self.assertTrue(self.docs()["docs"][0]["gone"])
        self.assertEqual(self.c.get(f"/api/fleet/doc/{did}", headers=OWNER).status_code, 404)
        self.assertEqual(self.c.post("/api/fleet/docs/undo", headers=OWNER, json={"doc": did}).get_json()["n"], 1)
        self.assertEqual(self.d.gone, set())
        FLEET_DOCS.update(did, {"gone_at": 1})       # удалён давно — из списка пропадает
        self.assertEqual(self.docs()["docs"], [])

    def test_folder_link_only_for_drive_owner(self):
        self.add()
        self.assertEqual(self.docs(OTHER)["folder"], "")
        self.assertIn("/folders/d2", self.docs(BOSS)["folder"])
        self.assertEqual(self.c.get("/api/drive/folder", headers=OTHER).status_code, 403)
        self.assertIn("/folders/d0", self.c.get("/api/drive/folder", headers=BOSS).headers["Location"])

    def test_zip(self):
        self.assertEqual(self.c.get("/api/fleet/docs-zip?id=777", headers=OTHER).status_code, 404)
        self.add()
        self.add(typ="Thermo", data=b"%PDF-t")
        r = self.c.get("/api/fleet/docs-zip?id=777", headers=OTHER)
        z = zipfile.ZipFile(io.BytesIO(r.data))
        self.assertEqual(z.namelist(), ["261221_CMR_K-415T_AB-1207_NordFrukt_NF-2218.pdf", "261221_Thermo_K-415T_AB-1207_NordFrukt_NF-2218.pdf"])
        self.assertEqual(z.read(z.namelist()[1]), b"%PDF-t")

    def test_rename_old_names(self):
        did = self.add(name="a.jpeg", data=b"\xff\xd8\xffx").get_json()["doc"]["id"]
        FLEET_DOCS.update(did, {"name": "CMR AB-1207 K-415T NF-2218.jpeg"})
        self.assertEqual(self.c.post("/api/fleet/docs/rename", headers=OWNER, json={"id": "777"}).status_code, 403)
        with mock.patch.object(gdrive, "rename", return_value=True) as rn:
            r = [self.c.post("/api/fleet/docs/rename", headers=BOSS, json={"id": "777"}).get_json()["renamed"] for _ in range(2)]
        new = "261221_CMR_K-415T_AB-1207_NordFrukt_NF-2218.jpg"
        self.assertEqual(r, [[["CMR AB-1207 K-415T NF-2218.jpeg", new]], []])
        self.assertEqual([c.args for c in rn.call_args_list], [("d2", "261221_K-415T_AB-1207_NordFrukt_NF-2218"), ("f0", new), ("d2", "261221_K-415T_AB-1207_NordFrukt_NF-2218")])

    def test_drive_off(self):
        with mock.patch.object(gdrive, "folder", side_effect=gdrive.DriveOff("Google Диск ещё не подключён")):
            r = self.add()
        self.assertEqual((r.status_code, r.get_json()["off"]), (409, True))
        with mock.patch.object(gdrive, "upload", side_effect=gdrive.DriveError("на Google Диске закончилось место")):
            r = self.add()
        self.assertEqual((r.status_code, r.get_json()["error"]), (503, "на Google Диске закончилось место"))
        self.assertEqual(FLEET_DOCS.docs, {})

    def test_complete_marks_no_docs_and_reopen_keeps_files(self):
        FLEET_STORE.patch("778", dict(ROW), (), {"created_by": "janis@gmail.com", "created_at": 1})
        self.addCleanup(FLEET_DONE.remove, "778")
        go = lambda u: self.c.post(f"/api/fleet/{u}", headers=OWNER, json={"id": "778"}).status_code   # noqa: E731
        self.assertEqual(go("complete"), 200)
        self.assertEqual(FLEET_DONE.get("778")["docs_n"], 0)
        self.assertTrue(self.add(rid="778").get_json()["ok"])
        self.assertEqual((go("reopen"), go("complete")), (200, 200))
        self.assertEqual(FLEET_DONE.get("778")["docs_n"], 1)

    def test_old_trip_has_no_mark(self):
        FLEET_DONE.put("777", {k: v for k, v in rec().items() if k != "docs_n"})
        row = next(x for x in self.c.get(f"/api/fleet/archive?since={AT - 1}", headers=OTHER).get_json()["rows"] if x["id"] == "777")
        self.assertIsNone(row["docs"])


class Resp:
    def __init__(self, code=200, js=None, headers=None, content=b""):
        self.status_code, self._js, self.headers, self.content = code, js or {}, headers or {}, content

    def json(self):
        return self._js


class DriveTest(unittest.TestCase):
    def setUp(self):
        self.c, self.saved = A.app.test_client(), {}
        for p in (mock.patch.object(gdrive, "GDRIVE_CLIENT_ID", "cid"), mock.patch.object(gdrive, "GDRIVE_CLIENT_SECRET", "sec"),
                  mock.patch.object(gdrive, "fs_get", lambda c, i: dict(self.saved) or None),
                  mock.patch.object(gdrive, "fs_set", lambda c, i, d: (self.saved.clear(), self.saved.update(d)))):
            p.start()
            self.addCleanup(p.stop)
        self.addCleanup(self.reset)
        self.reset()

    def reset(self):
        gdrive._tok.update(tok=None, exp=0.0)
        gdrive._conn.update(doc=None, at=0.0)

    def test_connect_flow(self):
        self.assertEqual(self.c.get("/api/drive/connect", headers=OWNER).status_code, 403)
        r = self.c.get("/api/drive/connect", headers=BOSS)
        url = r.headers["Location"]
        self.assertIn("drive.file", url)
        self.assertIn("access_type=offline", url)
        state = url.split("state=")[1].split("&")[0]
        cb = "/api/drive/callback?code=CODE&state="
        with mock.patch.object(gdrive.http, "post", return_value=Resp(js={"refresh_token": "RT", "access_token": "AT", "scope": gdrive.SCOPE, "expires_in": 3599})) as post, \
                mock.patch.object(gdrive.http, "get", return_value=Resp(js={"user": {"emailAddress": "disk@gmail.com"}})):
            jar = {"base_url": "https://localhost", "headers": BOSS}
            self.assertEqual(A.app.test_client().get(cb + state, **jar).status_code, 400)            # куки нет
            self.c.set_cookie("fetat_gd", state, domain="localhost", path="/api/drive/")
            self.assertEqual(self.c.get(cb + "other", **jar).status_code, 400)
            post.assert_not_called()
            self.assertEqual(self.c.get(cb + state, base_url="https://localhost", headers=OWNER).status_code, 403)
            r = self.c.get(cb + state, **jar)
        self.assertEqual(r.status_code, 200)
        self.assertIn("disk@gmail.com", r.get_data(as_text=True))
        self.assertNotIn("RT", r.get_data(as_text=True))
        self.assertEqual((self.saved["refresh"], self.saved["broken"]), ("RT", False))
        s = self.c.get("/api/drive/status", headers=BOSS).get_json()
        self.assertEqual((s["on"], s["admin"], s["email"]), (True, True, "disk@gmail.com"))
        s = self.c.get("/api/drive/status", headers=OTHER).get_json()
        self.assertEqual((s["on"], s["admin"], "email" in s), (True, False, False))

    def test_revoked_access(self):
        self.saved.update(refresh="RT", email="d", broken=False)
        with mock.patch.object(gdrive.http, "post", return_value=Resp(400, {"error": "invalid_grant"})):
            with self.assertRaises(gdrive.DriveOff):
                gdrive.folder("a", "root")
        self.assertTrue(self.saved["broken"])
        self.assertEqual(self.saved["refresh"], "RT")
        self.assertFalse(self.c.get("/api/drive/status", headers=OTHER).get_json()["on"])

    def test_upload_and_errors(self):
        gdrive._tok.update(tok="AT", exp=9e12)
        seq = [Resp(headers={"Location": "https://up/1"}), Resp(js={"id": "F1"})]
        with mock.patch.object(gdrive.http, "call", side_effect=seq) as call:
            self.assertEqual(gdrive.upload("a.pdf", "application/pdf", PDF, "D"), "F1")
        self.assertEqual([c.args[:2] for c in call.call_args_list], [("post", gdrive.UPLOAD), ("put", "https://up/1")])
        self.assertEqual(call.call_args_list[1].kwargs["data"], PDF)
        with mock.patch.object(gdrive.http, "call", return_value=Resp(403, {"error": {"message": "x", "errors": [{"reason": "storageQuotaExceeded"}]}})):
            with self.assertRaisesRegex(gdrive.DriveError, "закончилось место"):
                gdrive.upload("a.pdf", "application/pdf", PDF, "D")

    def test_privacy(self):
        self.assertIn("Google Диску", self.c.get("/privacy", headers=OTHER).get_data(as_text=True))


if __name__ == "__main__":
    unittest.main()
