"""v3.442: прогрев кешей Mapon для машин живого Флота — при старте инстанса (после деплоя кеш пустой, первая загрузка
Флота ждала Mapon 13–14 с) и из /api/warm (страница, раз в ~4 мин). Только чтение Mapon / Firestore; Google Routes не зовёт."""
import threading
import time
from concurrent.futures import ThreadPoolExecutor

from fetat.utils import busy
from fetat.utils.log import warn

YIELD_MAX_SEC = 60   # дольше расчёты не пропускаем: прогрев всё равно должен закончиться

_started = {"done": False}
_lock = threading.Lock()


def fleet_unit_names():
    """Номера машин и прицепов живых строк Флота (без удалённых и завершённых)."""
    from fetat.store.fleet_store import FLEET_STORE
    names = []
    for d in FLEET_STORE.query(None):
        m, data = d.get("meta") or {}, d.get("data") or {}
        if m.get("deleted") or m.get("completed"):
            continue
        for k in ("unit", "trailer"):
            v = str(data.get(k) or "").strip()
            if v and v not in names:
                names.append(v)
    return names


def warm_units(names, workers=8):
    """Данные Mapon, которые нужны расчёту строки: тахограф и отдыхи водителей, дни вождения, стоянки и проезды
    (✓), трек 48 ч (смена по GPS), имена водителей. -> сколько машин прогрето."""
    from fetat.clients.mapon import (fetch_group_unit_ids, fetch_reefer_units, fetch_units, get_driver_rests, get_tacho,
                                     unit_driver_names, unit_driving_days, unit_route_segments)
    from fetat.config import HEAD_TRUCK_GROUP_ID, MAPON_API_KEY
    from fetat.domain.points import recent_passes, recent_stops
    from fetat.services.fleet_calc import _find_unit

    units = fetch_units(MAPON_API_KEY)
    for f in (lambda: fetch_group_unit_ids(MAPON_API_KEY, HEAD_TRUCK_GROUP_ID), fetch_reefer_units):
        try:
            f()
        except Exception as e:
            warn("warm", e)

    until = time.monotonic() + YIELD_MAX_SEC

    def one(q):
        try:
            busy.wait_idle(until)      # сначала расчёты, которых ждёт открытая страница
            unit, err = _find_unit(units, q)
            uid = unit and unit.get("unit_id")
            if err or not uid:
                return 0
            tacho, _e = get_tacho(uid, max_age=150)
            for d in (tacho or {}).get("drivers") or []:
                if d.get("driver_id"):
                    get_driver_rests(d["driver_id"], max_age=1500)
            for f in (unit_driving_days, recent_stops, recent_passes, unit_route_segments, unit_driver_names):
                try:
                    busy.wait_idle(until)
                    f(uid)
                except Exception as e:
                    warn("warm", e)
            return 1
        except Exception as e:
            warn("warm", e)
            return 0
    with ThreadPoolExecutor(max_workers=workers) as ex:
        return sum(ex.map(one, names))


def warm_on_start():
    """Один раз на инстанс, в фоне: первый запрос после деплоя запускает прогрев всего Флота."""
    with _lock:
        if _started["done"]:
            return
        _started["done"] = True

    def job():
        t = time.time()
        try:
            names = fleet_unit_names()
            n = warm_units(names)
            print(f"[warm] старт инстанса: {n} из {len(names)} машин, {time.time() - t:.1f}s", flush=True)
        except Exception as e:
            warn("warm-start", e)
    threading.Thread(target=job, name="warm-start", daemon=True).start()
