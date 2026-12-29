"""Запомненные ✓ не стираются у точек после непройденной; время клика — не проезд точки (NV-8372)."""
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def node(files, code):
    js = "".join((ROOT / f).read_text(encoding="utf-8") for f in files)
    subprocess.run(["node", "-e", js + code], check=True)


@unittest.skipUnless(shutil.which("node"), "нет node")
class DoneKeep(unittest.TestCase):
    def test_gated_mark_survives(self):
        node(["static/done-marks.js"], """
        function saveRows() {}
        const row = { target: "A", doneSeen: { A: "1" }, doneArr: { A: "0" }, doneTrl: { A: "C-1" } };
        keepDoneSeen(row, { points_done: [{ done: false, gated: true }] });
        if (row.doneSeen.A !== "1" || row.doneArr.A !== "0" || row.doneTrl.A !== "C-1") throw new Error("отметка стёрта");
        keepDoneSeen(row, { points_done: [{ done: false, manual: false }] });
        if (row.doneSeen) throw new Error("ручное «не пройдена» должно забывать");
        """)

    def test_click_time_is_not_a_passage(self):
        src = (ROOT / "static/side-panels.js").read_text(encoding="utf-8")
        start = src.index("function tripPts(")
        fn = src[start:src.index("\n}\n", start) + 3]
        subprocess.run(["node", "-e", fn + """
        const c = { extra: [{}], doneFlags: [{ done: true, at: "1", msrc: "click" }, { done: true, at: "2" }] };
        const p = tripPts({ target: "A", extra: [{ target: "B" }] }, c);
        if (p[0].hat !== null || p[1].hat !== "2") throw new Error("hat " + p[0].hat + " " + p[1].hat);
        """], check=True)


if __name__ == "__main__":
    unittest.main()
