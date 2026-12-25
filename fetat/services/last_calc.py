"""Последний готовый расчёт каждой строки Флота — чтобы пустой сервер (после ночи или деплоя) сразу показал прежние ETA
с пометкой «на ЧЧ:ММ», пока считается новое. На сам расчёт не влияет: отсюда только показ.

Хранится в памяти и одним документом Firestore (fleet_last_calc/all): запись не чаще раза в SAVE_EVERY на инстанс,
чтение — раз при старте и перед записью (чтобы не затереть расчёты другого инстанса). Это до ~300 операций в сутки
при бесплатных 20 000 записей и 50 000 чтений."""
import atexit
import json
import os
import threading
import time

from fetat.utils.log import warn

COLL, DOC = "fleet_last_calc", "all"
SAVE_EVERY = 600            # с
KEEP_SEC = 16 * 3600        # старше не показываем: с вечера до утра хватает
MAX_ROWS = 150
MAX_BYTES = 700_000         # документ Firestore — до 1 МБ

_lock = threading.Lock()
_io_lock = threading.Lock()
_rows = {}                  # ключ строки -> {"at": сек, "r": минимум ответа для карточки}
_st = {"loaded": False, "saved_at": 0.0, "dirty": False}

_TOP = ("status", "duration_str", "unit_country", "tacho_weeklimit", "outsource", "active_idx", "dist_km", "eta_tacho", "eta_local")
_NEXT = ("leg_km", "eta_tacho", "eta_local", "error")
_DONE = ("done", "auto", "by", "msrc", "at", "at_loc", "arr", "arr_loc")


def _on():
    return os.environ.get("FLEET_STORE") != "memory"


def row_key(payload):
    """Та же строка в том же виде: машина, прицеп, точки и ручные ✓. Поменяли точку — прежний расчёт не подходит."""
    pts = [payload.get("target") or ""] + list(payload.get("extra") or [])
    done = [x if x in (True, False) else None for x in payload.get("done") or []]
    return json.dumps([str(payload.get("unit") or "").strip().upper(), payload.get("trailer") or "", pts, done], ensure_ascii=False)


def _slim(body):
    """Только то, что нужно карточке /m (без линий маршрута — они тяжёлые)."""
    pick = lambda d, ks: {k: d[k] for k in ks if d.get(k) is not None}
    r = pick(body, _TOP)
    r["extra"] = [pick(x, _NEXT) if isinstance(x, dict) else {} for x in body.get("extra") or []]
    r["points_done"] = [pick(x, _DONE) if isinstance(x, dict) else {} for x in body.get("points_done") or []]
    ot = body.get("on_target")
    if isinstance(ot, dict) and ot.get("arr"):
        r["on_target"] = {"arr": ot["arr"]}
    return r


def remember(payload, body, now=None):
    """Запомнить готовый расчёт; пора — записать в базу (в фоне)."""
    now = now or time.time()
    try:
        rec = {"at": int(now), "r": _slim(body)}
        with _lock:
            _rows[row_key(payload)] = rec
            _st["dirty"] = True
            due = _on() and now - _st["saved_at"] >= SAVE_EVERY
            if due:
                _st["saved_at"] = now
        if due:
            threading.Thread(target=save, name="last-calc", daemon=True).start()
    except Exception as e:
        warn("last-calc", e)


def _merge(other, now):
    """Чужие / прежние записи: по каждой строке остаётся более свежая. Вызывать под _lock."""
    for k, v in (other or {}).items():
        if isinstance(v, dict) and v.get("at") and v["at"] > (_rows.get(k) or {}).get("at", 0):
            _rows[k] = v
    for k in [k for k, v in _rows.items() if now - v["at"] > KEEP_SEC]:
        del _rows[k]
    for k in sorted(_rows, key=lambda k: _rows[k]["at"])[:max(0, len(_rows) - MAX_ROWS)]:
        del _rows[k]


def _read():
    from fetat.clients.firestore import fs_get
    return json.loads((fs_get(COLL, DOC) or {}).get("rows") or "{}")


def save():
    """Дописать в базу: сначала берём оттуда то, что посчитал другой инстанс."""
    from fetat.clients.firestore import fs_set
    with _io_lock:
        try:
            other = _read()
            now = time.time()
            with _lock:
                _merge(other, now)
                _st["loaded"] = True
                _st["dirty"] = False
                txt = json.dumps(_rows, ensure_ascii=False, separators=(",", ":"))
            if len(txt.encode("utf-8")) <= MAX_BYTES:
                fs_set(COLL, DOC, {"rows": txt, "at": int(now)})
        except Exception as e:
            _st["dirty"] = True
            warn("last-calc:save", e)


def last(payload, now=None):
    """(ответ, когда посчитан) последнего расчёта этой строки или (None, None)."""
    now = now or time.time()
    if not _st["loaded"] and _on():
        with _io_lock:
            if not _st["loaded"]:
                try:
                    other = _read()
                    with _lock:
                        _merge(other, now)
                except Exception as e:
                    warn("last-calc:load", e)
                _st["loaded"] = True      # не вышло — живём без прежних цифр, базу не дёргаем на каждый запрос
    with _lock:
        v = _rows.get(row_key(payload))
    return (v["r"], v["at"]) if v and now - v["at"] <= KEEP_SEC else (None, None)


def _save_at_exit():
    if _on() and _st["dirty"] and _rows:
        save()


atexit.register(_save_at_exit)
