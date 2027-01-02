"""v3.548: ⏱ — выгрузка раньше даты: ждём (с отдыхом), потом стоянка и едем дальше."""
from fetat.domain.tacho import plan


def test_wait_until_unload_date():
    t0 = 1_800_000_000.0
    base = plan(t0, 100, team=True, stops=[70])
    late = plan(t0, 100, team=True, stops=[[70, t0 + 3600 + 72 * 3600]])
    kinds = [e["k"] for e in late["ev"]]
    assert kinds == ["d", "z", "q", "s", "d"]
    assert late["eta_ts"] - base["eta_ts"] == 72 * 3600


def test_no_wait_when_date_passed():
    t0 = 1_800_000_000.0
    assert plan(t0, 100, team=True, stops=[[70, t0]])["ev"] == plan(t0, 100, team=True, stops=[70])["ev"]
