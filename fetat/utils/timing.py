"""v3.439: замер времени по этапам внутри одного расчёта (поток): сколько ушло на Mapon, Google Routes, Firestore.
Копится, только если поток включил замер (start); иначе add ничего не делает. Отдаётся заголовком Server-Timing."""
import threading

_tl = threading.local()


def start():
    _tl.acc = {}


def stop():
    acc = getattr(_tl, "acc", None)
    _tl.acc = None
    return acc or {}


def add(kind, sec):
    acc = getattr(_tl, "acc", None)
    if acc is not None:
        c = acc.setdefault(kind, [0, 0.0])
        c[0] += 1
        c[1] += sec


def kind_of(url):
    u = str(url)
    if "mapon" in u:
        return "mapon"
    if "routes.googleapis" in u or "maps.googleapis" in u:
        return "routes"
    if "firestore" in u:
        return "firestore"
    return "http"
