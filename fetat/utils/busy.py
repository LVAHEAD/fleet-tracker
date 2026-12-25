"""Счётчик расчётов, которых сейчас ждёт человек. Фоновый прогрев Mapon уступает им места в очереди запросов."""
import threading
import time

_cv = threading.Condition()
_n = 0


class active:
    """with active(): … — идёт расчёт строки для открытой страницы."""
    def __enter__(self):
        global _n
        with _cv:
            _n += 1

    def __exit__(self, *exc):
        global _n
        with _cv:
            _n -= 1
            if _n <= 0:
                _cv.notify_all()


def wait_idle(until):
    """Ждать, пока расчётов нет, но не дольше момента until (time.monotonic)."""
    with _cv:
        while _n > 0 and time.monotonic() < until:
            _cv.wait(max(0.0, min(1.0, until - time.monotonic())))
