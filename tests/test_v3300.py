"""v3.300: подсказки целей и машин — только по набранному тексту, пустое поле без списка."""
import os as _os, sys as _sys; _sys.path.insert(0, _os.path.dirname(_os.path.abspath(__file__))); from appjs import APP_JS, appjs_io  # noqa: E402  v3.444
import pathlib

S = APP_JS


def test_points_empty_has_no_list():
    assert "if (!toks.length) { dl.replaceChildren(); return; }" in S


def test_units_lists_are_dynamic():
    assert "function fillUnitList(dlId, q)" in S
    assert 'UNIT_LIST_KIND = { "units-list": null, "trailers-list": "trailer", "trucks-list": "truck" }' in S
    # список машин больше не заливается целиком при загрузке
    assert 'datalist.innerHTML = "";' not in S


def test_calc_live_unit():
    js = (pathlib.Path(__file__).resolve().parents[1] / "static" / "eta-calc.js").read_text(encoding="utf-8")
    assert "LIVE_POLL_MS = 30000" in js and "LIVE_IDLE_MS = 5 * 60 * 1000" in js
    assert '"/api/positions?t="' in js
    assert "function glideUnit(to, ms)" in js
    assert "unitMk = add(new google.maps.Marker" in js
