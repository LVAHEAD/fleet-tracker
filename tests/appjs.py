"""v3.444: app.js разбит на части (грузятся по порядку, общие глобальные переменные).
Тесты, которые ищут текст во фронтенде Флота, читают все части вместе — как раньше один app.js."""
import io
import os

APP_JS_PARTS = ["fleet-data.js", "side-panels.js", "fleet-rows.js", "row-calc.js", "app.js"]
_ST = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "static")
APP_JS = "\n".join(open(os.path.join(_ST, f), encoding="utf-8").read() for f in APP_JS_PARTS)


def appjs_io():
    """Замена open(".../static/app.js") в тестах: все части app.js одним текстом."""
    return io.StringIO(APP_JS)
