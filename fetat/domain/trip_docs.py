"""v3.502: документы трипа — имена папки и файла, тип по расширению, что можно показывать прямо в аппе."""
import re
from datetime import datetime
from zoneinfo import ZoneInfo

from fetat.config import WEST_TZ_NAME
from fetat.domain.trip_archive import archive_row

DOC_TYPES = ("CMR", "Order", "Thermo", "PalletReport", "Other")
DOC_MAX = 20 * 1024 * 1024
ROOT_NAME = "Fleet ETA — документы"
MIMES = {"pdf": "application/pdf", "jpg": "image/jpeg", "jpeg": "image/jpeg", "png": "image/png", "webp": "image/webp", "gif": "image/gif",
         "heic": "image/heic", "heif": "image/heif", "tif": "image/tiff", "tiff": "image/tiff", "doc": "application/msword",
         "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "xls": "application/vnd.ms-excel",
         "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "csv": "text/csv", "txt": "text/plain",
         "msg": "application/vnd.ms-outlook", "eml": "message/rfc822"}


def view_mime(data):
    """Что браузер покажет сам, — по содержимому, а не по имени: PDF и картинки. Остальное только скачивается (None)."""
    if data[:1024].lstrip()[:5] == b"%PDF-":
        return "application/pdf"
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return "image/gif"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def _clean(s, n):
    """Часть имени: без знаков, которые не любят Диск и Windows."""
    return re.sub(r"\s+", " ", re.sub(r'[\\/:*?"<>|\x00-\x1f]+', " ", str(s or ""))).strip(" .")[:n].strip(" .")


def _day(s, end):
    """«ДД/ММ …» или «25.12, 07:00» → дата; год — ближайший к завершению трипа."""
    m = re.search(r"(?<!\d)(\d{1,2})[./](\d{1,2})(?!\d)", str(s or ""))
    if not m:
        return None
    best = None
    for y in (end.year - 1, end.year, end.year + 1):
        try:
            d = datetime(y, int(m.group(2)), int(m.group(1)))
        except ValueError:
            continue
        if best is None or abs(d - end) < abs(best - end):
            best = d
    return best


def load_day(rec):
    """День загрузки (первая L, нет — первая точка): приезд, отъезд, план; нажатие ✓ и день завершения — в последнюю очередь."""
    t = archive_row(rec)
    end = datetime.fromtimestamp(t["at"] / 1000, ZoneInfo(WEST_TZ_NAME)).replace(tzinfo=None)
    pts = [p for p in t["pts"] if not p["swap"]]
    p = next((x for x in pts if x["lo"] == "L"), pts[0] if pts else None)
    if p:
        for s in (p["a"], "" if p["click"] else p["d"], p["plan"], p["d"]):
            d = _day(s, end)
            if d:
                return d
    return end


def trucks(t):
    """Тягачи трипа от последнего к первому (перецепы): машина строки, потом те, с кого прицеп передавали."""
    seq = []
    for a, b in (p["swap"] for p in t["pts"] if p["swap"]):
        seq += [a, b]
    out = []
    for u in [t["unit"]] + seq[::-1]:
        u = _clean(u, 30)
        if u and u not in out:
            out.append(u)
    return out


def folder_names(rec):
    """Запись fleet_done → («2026-12», «261221_K-415T_AB-1207_NordFrukt_NF-2218»); был перецеп — все тягачи, от последнего."""
    t, d = archive_row(rec), load_day(rec)
    parts = [d.strftime("%y%m%d"), _clean(t["trl"], 30) or "NOTRAILER", "_".join(trucks(t)) or "NOUNIT", _clean(t["cl"], 50) or "NOCLIENT", _clean(t["ref"], 80) or "NOREF"]
    return d.strftime("%Y-%m"), "_".join(parts)


def file_name(rec, typ, ext, used):
    """Как папка, тип — после даты: «261220_CMR_C-475C_OM-6746_Bama_1840551.jpg», второй такой же — «261220_CMR_2_C-475C_…». used — имена документов трипа."""
    day, rest = folder_names(rec)[1].split("_", 1)
    taken = {str(u).rsplit(".", 1)[0].lower() for u in used}
    n, name = 2, f"{day}_{typ}_{rest}"
    while name.lower() in taken:
        name, n = f"{day}_{typ}_{n}_{rest}", n + 1
    return f"{name}.{'jpg' if ext == 'jpeg' else ext}"


def file_ext(orig):
    m = re.search(r"\.([A-Za-z0-9]{1,5})$", str(orig or ""))
    e = m.group(1).lower() if m else ""
    return e if e in MIMES else None


def orig_name(s):
    return _clean(re.split(r"[\\/]", str(s or ""))[-1], 120)
