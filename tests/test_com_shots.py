"""Скриншоты в комментариях Флота: проверка картинки, выдача, права (Firestore подменён)."""
import base64
import unittest
from unittest import mock

from tests import A  # noqa: F401
from fetat.api import com_shots as cs

ME = {"X-Goog-Authenticated-User-Email": "accounts.google.com:vladimirs.head@gmail.com"}
PIX = base64.b64encode(b"\xff\xd8\xff\xe0JFIF").decode()
IMG = "data:image/jpeg;base64," + PIX
THUMB = "data:image/jpeg;base64," + PIX
SID = "a" * 32


class ComShotTest(unittest.TestCase):
    def setUp(self):
        self.c = A.app.test_client()

    def test_add_needs_login(self):
        self.assertEqual(self.c.post("/api/com-shot", json={"image": IMG, "thumb": THUMB}).status_code, 401)

    def test_add_saves_both_and_returns_id(self):
        with mock.patch.object(cs, "fs_insert") as ins:
            r = self.c.post("/api/com-shot", json={"image": IMG, "thumb": THUMB}, headers=ME)
        self.assertEqual(r.status_code, 201)
        sid = r.get_json()["id"]
        self.assertRegex(sid, r"^[0-9a-f]{32}$")
        self.assertEqual(ins.call_args.args[:2], (cs.SHOT_COLLECTION, sid))
        self.assertEqual(ins.call_args.args[2]["author"], "vladimirshead@gmail.com")

    def test_add_rejects_bad_and_huge(self):
        for body in ({"image": "http://x", "thumb": THUMB}, {"image": IMG}, {"image": "data:text/html;base64,AAAA", "thumb": THUMB},
                     {"image": IMG[:23] + "A" * (cs.SHOT_IMAGE_MAX + 1), "thumb": THUMB}):
            with mock.patch.object(cs, "fs_insert") as ins:
                self.assertEqual(self.c.post("/api/com-shot", json=body, headers=ME).status_code, 400, body.keys())
            ins.assert_not_called()

    def test_get_image_and_thumb(self):
        with mock.patch.object(cs, "fs_get", return_value={"image": IMG, "thumb": THUMB}) as g:
            r = self.c.get(f"/api/com-shot/{SID}")
            self.assertEqual((r.status_code, r.mimetype, r.data), (200, "image/jpeg", base64.b64decode(PIX)))
            self.assertEqual(g.call_args.kwargs["fields"], ["image"])
            self.c.get(f"/api/com-shot/{SID}?t=1")
            self.assertEqual(g.call_args.kwargs["fields"], ["thumb"])

    def test_get_missing_or_bad_id(self):
        with mock.patch.object(cs, "fs_get", return_value=None):
            self.assertEqual(self.c.get(f"/api/com-shot/{SID}").status_code, 404)
        self.assertEqual(self.c.get("/api/com-shot/../x").status_code, 404)
        self.assertEqual(self.c.get("/api/com-shot/notanid").status_code, 404)

    def test_delete(self):
        self.assertEqual(self.c.delete(f"/api/com-shot/{SID}").status_code, 401)
        with mock.patch.object(cs, "fs_delete") as d:
            self.assertEqual(self.c.delete(f"/api/com-shot/{SID}", headers=ME).status_code, 200)
            self.assertEqual(self.c.delete("/api/com-shot/bad", headers=ME).status_code, 404)
        d.assert_called_once_with(cs.SHOT_COLLECTION, SID)


if __name__ == "__main__":
    unittest.main()
