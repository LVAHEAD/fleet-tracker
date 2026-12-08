"""v3.455: чистые функции /m (static/m-util.js): формат окна «дд/мм чч:мм», цвет шапки карточки, буквы клиентов B G K.
Через node (нет node — пропуск)."""
import json
import os
import shutil
import subprocess
import unittest

from tests import ROOT

NODE = shutil.which("node")


def run(expr):
    js = (open(os.path.join(ROOT, "static", "delivery-check.js"), encoding="utf-8").read() + "\n"
          + open(os.path.join(ROOT, "static", "m-util.js"), encoding="utf-8").read()
          + "\nconsole.log(JSON.stringify(" + expr + "));")
    r = subprocess.run([NODE, "-e", js], capture_output=True, text=True, timeout=30)
    assert r.returncode == 0, r.stderr
    return json.loads(r.stdout)


@unittest.skipUnless(NODE, "нет node")
class MUtil(unittest.TestCase):
    def test_window_format(self):
        ins = ["09.12. at 09:00", "08-09.12", "10-11/12", "09/12 20.00-21.00", "04/12 9", "12.12.", "08/12 00-04", "08/12", "нет даты"]
        out = run("[" + ",".join(json.dumps(x) for x in ins) + "].map(mFmtWin)")
        self.assertEqual(out, ["09/12 09:00", "08/12–09/12", "10/12–11/12", "09/12 20:00–21:00", "04/12 09:00", "12/12",
                               "08/12 00:00–04:00", "08/12", "нет даты"])
        self.assertEqual(run("mFmtWin('')"), "")

    def test_header_colors(self):
        # светлые цвета остаются, тёмные (JZ фиолетовый, AA малиновый) — на 32 % темнее и с белым текстом
        self.assertEqual(run("[mDeep('#d9d9d9'), mDeep('#f6b26b'), mDeep('#93c47d'), mDeep('#ff6969')]"), ["#d9d9d9", "#f6b26b", "#93c47d", "#ff6969"])
        self.assertEqual(run("[mDeep('#8e7cc3'), mDeep('#ff00ff')]"), ["#615485", "#ad00ad"])
        self.assertEqual(run("[mTextOn('#d9d9d9'), mTextOn('#615485'), mTextOn('#ad00ad')]"), ["#1d2330", "#fff", "#fff"])
        self.assertEqual(run("mDeep('')"), "#eef0f4")        # у трипа без диспетчера — нейтральный фон

    def test_client_letters(self):
        self.assertTrue(run("mClientOk([], 'Dole')"))
        self.assertTrue(run("mClientOk(['B'], 'Bama Supliers')"))      # по началу названия, как на десктопе
        self.assertTrue(run("mClientOk(['G','K'], 'Green Food')"))     # пробелы не мешают
        self.assertFalse(run("mClientOk(['B'], 'Kesko')"))
        self.assertEqual(run("[M_LETTER_TAGS.includes('VL'), M_LETTER_TAGS.includes('VJ'), M_LETTER_TAGS.includes('JB')]"), [True, True, False])


if __name__ == "__main__":
    unittest.main()
