"""Общий Флот: чтение, синхронизация полей, 🔒 блокировка, корзина и восстановление, перенос из браузера;
v3.22 — завершённые трипы (архив навсегда)."""
import json
import re

from flask import Blueprint, jsonify, request

from fetat.api.meta import current_user_email
from fetat.config import FLEET_ADMINS
from fetat.utils.text import canon_email
from fetat.domain.dispatchers import _disp_cache, can_assign, get_dispatchers
from fetat.domain.presence import presence_tags
from fetat.domain.trip_archive import archive_row
from fetat.domain.trip_history import clean_marks
from fetat.store.docs_store import FLEET_DOCS
from fetat.store.fleet_store import (
    _fleet_can_delete, _fleet_clean, FLEET_DONE, FLEET_HIST, FLEET_FIELD_RE, FLEET_LOCK_MS, _fleet_rid, _fleet_row_out,
    FLEET_STORE, FLEET_TRASH_MS, chg_apply, done_out, done_record, fleet_owner,
)
from fetat.utils.timefmt import _now_ms
from fetat.utils.log import warn

bp = Blueprint("fleet", __name__)


def _fleet_user():
    return current_user_email() or "local"


@bp.route("/api/fleet")
def api_fleet():
    """Общий Флот. Без since — все живые строки; с since (мс) — изменения с этого момента,
    включая удалённые (deleted=true). now — метка для следующего запроса."""
    now = _now_ms()
    since = request.args.get("since")
    try:
        if since:
            docs = FLEET_STORE.query(int(since) - 2000)   # запас на разницу часов инстансов
            return jsonify({"ok": True, "now": now, "user": _fleet_user(),
                            "changes": [dict(_fleet_row_out(d), deleted=_gone(d["meta"])) for d in docs]})
        docs = FLEET_STORE.query(None)
        live, trash = [], []
        for d in docs:
            m = d["meta"]
            if m.get("completed"):
                # v3.22: завершённый трип лежит в архиве fleet_done; из fleet_rows стираем через FLEET_TRASH_MS
                if now - (m.get("completed_at") or 0) > FLEET_TRASH_MS:
                    try:
                        FLEET_STORE.purge(d["id"])
                    except Exception as _e:
                        warn("fleet:44", _e)
                        pass
                continue
            if m.get("deleted"):
                if now - (m.get("deleted_at") or 0) > FLEET_TRASH_MS:
                    try:
                        FLEET_STORE.purge(d["id"])
                    except Exception as _e:
                        warn("fleet:51", _e)
                        pass
                else:
                    trash.append(_fleet_row_out(d))
            else:
                live.append(_fleet_row_out(d))
        live.sort(key=lambda x: (x["meta"].get("created_at") or 0, str(x["row"]["id"])))
        return jsonify({"ok": True, "now": now, "user": _fleet_user(), "rows": live, "trash_count": len(trash),
                        "admin": _fleet_user() in FLEET_ADMINS, "can_assign": can_assign(_fleet_user()),
                        "lock_ms": FLEET_LOCK_MS})
    except Exception as e:
        return jsonify({"ok": False, "error": str(e)}), 503


def _gone(meta):
    """Строки больше нет во Флоте: удалена или завершена (v3.22)."""
    return bool(meta.get("deleted") or meta.get("completed"))


# ---------- v3.22: «✓ Завершён» ----------
def _docs_mark(rid, d, deleted):
    """Есть документы — пометить папку трипа на Диске. Сбой Диска удалению и восстановлению не мешает."""
    if not d["data"].get("docs_n"):
        return
    try:
        from fetat.services.trip_docs import mark_deleted
        mark_deleted(rid, done_record(d, "", _now_ms()), deleted)
    except Exception as _e:
        warn("fleet:docs_mark", _e)


def can_complete(user, d):
    """Завершить / вернуть трип: хозяин трипа или назначающий (админ или «Назначает = да» в листе «Диспетчеры»)."""
    u = str(user or "").lower()
    if u == "local" or can_assign(u):
        return True
    owner = fleet_owner(d)
    return not owner or u == owner


@bp.route("/api/fleet/complete", methods=["POST"])
def api_fleet_complete():
    """{id, marks: [{i, at, msrc, auto}] — времена ✓ на экране (v3.493)} — трип целиком в архив fleet_done (навсегда), во Флоте строка помечается завершённой."""
    body = request.get_json(force=True, silent=True) or {}
    user, now = _fleet_user(), _now_ms()
    try:
        rid = _fleet_rid(body.get("id"))
        d = FLEET_STORE.get(rid)
        if d is None or _gone(d["meta"]):
            return jsonify({"ok": False, "error": "строки уже нет во Флоте"}), 404
        if not can_complete(user, d):
            return jsonify({"ok": False, "error": "завершить трип может его хозяин или назначающий"}), 403
        # v3.502: docs_n — сколько документов (0 — «No DOCS»); у трипов до v3.502 поля нет. Вернули и завершили снова — документы на месте
        try:
            docs_n = sum(not x.get("gone_at") for x in FLEET_DOCS.trip(rid))
        except Exception as _e:
            warn("fleet:docs", _e)
            docs_n = 0
        done = dict(done_record(d, user, now, clean_marks(body.get("marks"))), docs_n=docs_n)
        FLEET_DONE.put(rid, done)
        FLEET_STORE.patch(rid, meta={"completed": True, "completed_by": user, "completed_at": now,
                                     "updated_by": user, "updated_at": now, "lock_by": "", "lock_until": 0})
        from fetat.services.trip_codes import save_codes
        save_codes(rid, d.get("data") or {})     # v3.495: коды загрузки и выгрузки для архива
        if docs_n:      # приложены до ✓: тягач или прицеп могли смениться — имена по итоговому трипу
            try:
                from fetat.services.trip_docs import rename_trip
                rename_trip(rid, done)
            except Exception as _e:
                warn("fleet:docs_rename", _e)
        return jsonify({"ok": True, "now": now})
    except Exception as e:
        return jsonify({"ok": False, "error": str(e)}), 503


@bp.route("/api/fleet/reopen", methods=["POST"])
def api_fleet_reopen():
    """{id} — вернуть завершённый трип во Флот (из архива; запись архива убирается)."""
    body = request.get_json(force=True, silent=True) or {}
    user, now = _fleet_user(), _now_ms()
    try:
        rid = _fleet_rid(body.get("id"))
        rec = FLEET_DONE.get(rid)
        if rec is None:
            return jsonify({"ok": False, "error": "в завершённых такого трипа нет"}), 404
        row = json.loads(rec.get("row") or "{}")
        meta = json.loads(rec.get("meta") or "{}")
        if not can_complete(user, {"data": row, "meta": meta}):
            return jsonify({"ok": False, "error": "вернуть трип может его хозяин или назначающий"}), 403
        row.pop("id", None)
        if "docs_n" in rec:
            row["docs_n"] = rec["docs_n"]     # добавленные в архиве — тоже на значке во Флоте
        FLEET_STORE.patch(rid, _fleet_clean(row), (), {
            "created_by": meta.get("created_by") or user, "created_at": meta.get("created_at") or now,
            "deleted": False, "completed": False, "completed_by": "", "completed_at": 0,
            "updated_by": user, "updated_at": now, "edited_at": now})
        FLEET_DONE.remove(rid)
        try:
            FLEET_HIST.remove(rid)      # v3.493: завершат снова — хронология запишется заново
        except Exception as _e:
            warn("fleet:hist", _e)
        return jsonify({"ok": True, "now": now})
    except Exception as e:
        return jsonify({"ok": False, "error": str(e)}), 503


@bp.route("/api/fleet/hist")
def api_fleet_hist():
    """v3.493: ?id= — сохранённая хронология завершённого трипа: hist (как /api/trip-history) и raw — отрезки Mapon;
    &track=1 — ещё и путь по дорогам (v3.494): [{unit, segs: [[нач, кон, polyline]]}]."""
    try:
        rid = _fleet_rid(request.args.get("id"))
        rec = FLEET_HIST.get(rid)
        if rec is None:
            from fetat.services.trip_hist import preview
            pre = preview(rid)          # только что завершённый — что Mapon уже отдаёт, без записи
            if pre:
                return jsonify({**pre, "ok": True, "prelim": True})
            return jsonify({"ok": False, "error": "хронологии нет"}), 404
        trk = {"track": json.loads(rec.get("track") or "[]")} if request.args.get("track") else {}
        return jsonify({**trk, "has_track": bool(rec.get("track")), "ok": True, "unit": rec.get("unit"), "at": rec.get("at"), "completed_at": rec.get("completed_at"),
                        "hist": json.loads(rec.get("hist") or "{}"), "raw": json.loads(rec.get("raw") or "[]")})
    except Exception as e:
        return jsonify({"ok": False, "error": str(e)}), 503


@bp.route("/api/fleet/hist-fill", methods=["POST"])
def api_fleet_hist_fill():
    """v3.493: дозаписать хронологию завершённых трипов сейчас, не дожидаясь /api/warm: {limit, rescan}. Только назначающий.
    v3.495: {codes: N} — вместо этого коды загрузки / выгрузки N старым трипам."""
    from fetat.services.trip_hist import fill_pending
    if not can_assign(_fleet_user()) and _fleet_user() != "local":
        return jsonify({"ok": False, "error": "только назначающий"}), 403
    body = request.get_json(force=True, silent=True) or {}
    try:
        if body.get("codes"):
            from fetat.services.trip_codes import fill_codes
            return jsonify({"ok": True, "res": fill_codes(max(1, min(int(body["codes"]), 300)))})
        if body.get("chain"):       # {chain: N, save: true} — пометка «цепочка неполная» старым трипам; без save — только показать
            from fetat.services.trip_hist import fill_chain
            return jsonify({"ok": True, "res": fill_chain(max(1, min(int(body["chain"]), 500)), save=body.get("save") is True,
                                                          skip=max(0, int(body.get("skip") or 0)))})
        n = max(1, min(int(body.get("limit") or 5), 20))
        return jsonify({"ok": True, "res": fill_pending(n, force=bool(body.get("rescan")))})
    except Exception as e:
        return jsonify({"ok": False, "error": str(e)}), 503


@bp.route("/api/com-shot-clean", methods=["POST"])
def api_com_shot_clean():
    """Скриншоты без ссылок из комментариев: {delete: true} — удалить, без него — только посчитать. Только назначающий."""
    from fetat.services.shot_clean import clean_shots
    if not can_assign(_fleet_user()) and _fleet_user() != "local":
        return jsonify({"ok": False, "error": "только назначающий"}), 403
    body = request.get_json(force=True, silent=True) or {}
    try:
        return jsonify({"ok": True, "res": clean_shots(delete=body.get("delete") is True)})
    except Exception as e:
        return jsonify({"ok": False, "error": str(e)}), 503


@bp.route("/api/fleet/archive")
def api_fleet_archive():
    """v3.495: вкладка «Архив трипов»: ?since=мс (0 — все) — трипы, завершённые с этого момента, свежие сверху. Видят все;
    can — этот пользователь может вернуть трип во Флот.
    ?before=мс&limit=100 — вместо периода: столько трипов, завершённых не позже before («Все» — частями); more — есть ещё."""
    user = _fleet_user()
    try:
        since = max(0, int(request.args.get("since") or 0))
        before = int(request.args.get("before") or 0)
        limit = max(1, min(int(request.args.get("limit") or 100), 1000))
    except ValueError:
        return jsonify({"ok": False, "error": "since, before и limit — числа"}), 400
    try:
        boss = user == "local" or can_assign(user)
        rows = [archive_row(r) for r in (FLEET_DONE.page(before, limit) if before else FLEET_DONE.period(since))]
        for r in rows:
            r["can"] = boss or not r["owner"] or r["owner"].lower() == user.lower()
        rows.sort(key=lambda r: r["at"], reverse=True)
        return jsonify({"ok": True, "now": _now_ms(), "rows": rows, "more": bool(before) and len(rows) >= limit})
    except Exception as e:
        return jsonify({"ok": False, "error": str(e)}), 503


@bp.route("/api/fleet/done")
def api_fleet_done():
    """Последние завершённые трипы, свежие сверху (?limit=20) — окошко «✓ завершённые»: вернуть завершённый по ошибке.
    v3.496: читаем только их, а не весь архив; поиск — на вкладке «Архив трипов» (/api/fleet/archive)."""
    try:
        limit = max(1, min(int(request.args.get("limit", 20)), 1000))
    except ValueError:
        limit = 20
    user = _fleet_user()
    try:
        out = []
        for r in FLEET_DONE.last(limit):
            x = done_out(r)
            x["can_reopen"] = can_assign(user) or user == "local" or not x["owner"] or user.lower() == x["owner"]
            out.append(x)
        return jsonify({"ok": True, "rows": out})
    except Exception as e:
        return jsonify({"ok": False, "error": str(e)}), 503


# v3.17: поля, которые браузер пишет сам (не человек): не меняют «кто изменил»
AUTO_FIELDS = {"doneSeen", "doneArr", "doneGeo", "crewSeen", "chg"}   # v3.57: doneArr — приезд к авто-✓; v3.105: crewSeen — память «экипаж» (служебное)


@bp.route("/api/fleet/sync", methods=["POST"])
def api_fleet_sync():
    """ops: [{id, set:{поле: значение}, unset:[поля], new:true} | {id, delete:true}]."""
    body = request.get_json(force=True, silent=True) or {}
    ops = body.get("ops") or []
    if not isinstance(ops, list) or len(ops) > 300:
        return jsonify({"ok": False, "error": "плохой запрос"}), 400
    user, now, done, errors = _fleet_user(), _now_ms(), 0, []
    for op in ops:
        try:
            rid = _fleet_rid(op.get("id"))
            if op.get("delete"):
                d = FLEET_STORE.get(rid)
                if d is None:
                    done += 1
                    continue
                if not _fleet_can_delete(user, d):
                    raise PermissionError("удалить строку может только тот, кто её создал, или её диспетчер")
                FLEET_STORE.patch(rid, meta={"deleted": True, "deleted_by": user, "deleted_at": now,
                                             "updated_by": user, "updated_at": now, "lock_by": "", "lock_until": 0})
                _docs_mark(rid, d, True)
            else:
                meta = {"updated_by": user, "updated_at": now, "edited_at": now}
                keys = set((op.get("set") or {}).keys()) | set(op.get("unset") or [])
                if not op.get("new") and keys and keys <= AUTO_FIELDS:
                    meta = {"updated_at": now}   # v3.17: служебное поле — не «правка» человека
                if op.get("new"):
                    meta.update(created_by=user, created_at=now, deleted=False)
                unset = [k for k in (op.get("unset") or []) if FLEET_FIELD_RE.match(str(k)) and k != "id"]
                data = _fleet_clean(op.get("set"))
                if not op.get("new") and ("disp" in data or "disp" in unset):
                    _check_disp_change(user, rid, data.get("disp", ""))
                # v3.20: метки чужой правки. Снять их (поле chg) может хозяин трипа, а также админ («Погасить везде» в Справке).
                cur = None if op.get("new") else FLEET_STORE.get(rid)
                if "chg" in data or "chg" in unset:
                    if cur is None or (fleet_owner(cur) and user.lower() != fleet_owner(cur)
                                       and canon_email(user) not in FLEET_ADMINS):
                        data.pop("chg", None)
                        unset = [k for k in unset if k != "chg"]
                elif cur is not None:
                    chg = chg_apply(cur, user, data, unset, now)
                    if chg is not None:
                        if chg:
                            data["chg"] = chg
                        else:
                            unset = unset + ["chg"]
                if not data and not unset:
                    done += 1
                    continue
                FLEET_STORE.patch(rid, data, unset, meta)
            done += 1
        except Exception as e:
            errors.append({"id": op.get("id"), "error": str(e)})
    code = 200 if not errors else (207 if done else 503)
    return jsonify({"ok": not errors, "now": now, "done": done, "errors": errors}), code


def _check_disp_change(user, rid, new_disp):
    """v3.11: сменить диспетчера строки может только назначающий (админ или «Назначает = да»).
    Если значение не меняется — пропускаем (браузер может прислать то же самое)."""
    d = FLEET_STORE.get(rid)
    if d is None:
        return
    cur = canon_email(d["data"].get("disp") or d["meta"].get("created_by"))
    if canon_email(new_disp) == cur:
        return
    if not can_assign(user):
        raise PermissionError("назначать диспетчера строки может только назначающий (см. лист «Диспетчеры»)")


@bp.route("/api/dispatchers")
def api_dispatchers():
    """v3.11: список диспетчеров из листа «Диспетчеры» + может ли текущий пользователь назначать."""
    force = request.args.get("refresh") == "1"
    lst = get_dispatchers(force=force)
    return jsonify({"ok": True, "dispatchers": lst, "source": _disp_cache["source"],
                    "error": _disp_cache["error"], "user": _fleet_user(),
                    "can_assign": can_assign(_fleet_user())})


@bp.route("/api/presence")
def api_presence():
    """v3.110: пинг «аппа открыта» + инициалы других онлайн-диспетчеров (себя не включаем)."""
    from fetat import APP_VERSION   # v3.132: страница сравнивает со своей версией (тихое обновление)
    if request.args.get("peek"):   # v3.132: скрытая вкладка спрашивает только версию — онлайн-статус не продлеваем
        return jsonify({"ok": True, "tags": [], "version": APP_VERSION})
    return jsonify({"ok": True, "tags": presence_tags(current_user_email()), "version": APP_VERSION})


# Прогрев зовёт каждая открытая вкладка; один прогрев на всех раз в WARM_MIN_GAP с.
WARM_MIN_GAP = 200
_warm_last = {"at": 0.0}


@bp.route("/api/warm", methods=["POST"])
def api_warm():
    """v3.124: прогрев кешей Mapon (тахограф, история водителей) для машин, которые открыты в таблице.
    Зовёт сама страница раз в ~4 мин, пока вкладка видна, — к ↻ данные уже свежие. v3.493: заодно дописывает хронологию завершённых трипов."""
    from fetat.services.warm import warm_units
    import time as _t
    if _t.time() - _warm_last["at"] < WARM_MIN_GAP:
        return jsonify({"ok": True, "warmed": 0, "skipped": True})
    _warm_last["at"] = _t.time()
    body = request.get_json(force=True, silent=True) or {}
    names = [str(x) for x in (body.get("units") or [])][:60]
    n = warm_units(names, workers=6)   # v3.442: то же, что прогрев при старте инстанса (fetat/services/warm.py)
    try:
        from fetat.services.trip_hist import fill_pending
        fill_pending(3)      # v3.493: хронология завершённых трипов — понемногу в архив
    except Exception as e:
        warn("trip-hist", e)
    return jsonify({"ok": True, "warmed": n})


@bp.route("/api/fleet/lock", methods=["POST"])
def api_fleet_lock():
    """v2.02: 🔒 строку правит один человек. {id} — занять/продлить на 60 с, {id, release:true} — отпустить.
    Занято другим — 409 {locked_by}. Админ: {id, force:true} — забрать чужой замок себе (иначе 403)."""
    body = request.get_json(force=True, silent=True) or {}
    user, now = _fleet_user(), _now_ms()
    try:
        rid = _fleet_rid(body.get("id"))
        d = FLEET_STORE.get(rid)
        if d is None or _gone(d["meta"]):
            return jsonify({"ok": True, "now": now, "none": True})
        m = d["meta"]
        other = m.get("lock_by") and m.get("lock_by") != user and (m.get("lock_until") or 0) > now
        if body.get("force"):
            # админ забирает замок себе на 60 с (владелец с зависшей вкладкой не снимается иначе): его продление получит 409 и не перехватит строку
            if user not in FLEET_ADMINS and user != "local":
                return jsonify({"ok": False, "error": "Снять чужую блокировку может только админ"}), 403
            FLEET_STORE.patch(rid, meta={"lock_by": user, "lock_until": now + FLEET_LOCK_MS, "updated_at": now})
            return jsonify({"ok": True, "now": now, "lock_until": now + FLEET_LOCK_MS, "forced": True})
        if body.get("release"):
            if m.get("lock_by") == user:
                FLEET_STORE.patch(rid, meta={"lock_by": "", "lock_until": 0, "updated_at": now})
            return jsonify({"ok": True, "now": now})
        if other:
            return jsonify({"ok": False, "now": now, "locked_by": m["lock_by"], "lock_until": m["lock_until"]}), 409
        FLEET_STORE.patch(rid, meta={"lock_by": user, "lock_until": now + FLEET_LOCK_MS, "updated_at": now})
        return jsonify({"ok": True, "now": now, "lock_until": now + FLEET_LOCK_MS})
    except Exception as e:
        return jsonify({"ok": False, "error": str(e)}), 503


@bp.route("/api/fleet/trash")
def api_fleet_trash():
    """v2.02: корзина — удалённые за последние 24 ч, новые сверху."""
    now = _now_ms()
    try:
        out = []
        for d in FLEET_STORE.query(None):
            m = d["meta"]
            if m.get("deleted") and now - (m.get("deleted_at") or 0) <= FLEET_TRASH_MS:
                out.append(_fleet_row_out(d))
        out.sort(key=lambda x: -(x["meta"].get("deleted_at") or 0))
        return jsonify({"ok": True, "now": now, "rows": out})
    except Exception as e:
        return jsonify({"ok": False, "error": str(e)}), 503


@bp.route("/api/fleet/restore", methods=["POST"])
def api_fleet_restore():
    """Восстановить строку Флота из корзины."""
    body = request.get_json(force=True, silent=True) or {}
    user, now = _fleet_user(), _now_ms()
    try:
        rid = _fleet_rid(body.get("id"))
        d = FLEET_STORE.get(rid)
        if d is None:
            return jsonify({"ok": False, "error": "строка уже удалена насовсем"}), 404
        FLEET_STORE.patch(rid, meta={"deleted": False, "deleted_by": "", "deleted_at": 0,
                                     "updated_by": user, "updated_at": now, "edited_at": now})
        _docs_mark(rid, d, False)
        return jsonify({"ok": True, "now": now})
    except Exception as e:
        return jsonify({"ok": False, "error": str(e)}), 503


@bp.route("/api/fleet/import", methods=["POST"])
def api_fleet_import():
    """Перенос Флота из браузера: новые строки с новыми id; пропускаем то, что на сервере уже есть
    (тот же номер машины и тот же таргет) и пустые строки."""
    body = request.get_json(force=True, silent=True) or {}
    rows_in = body.get("rows") or []
    if not isinstance(rows_in, list) or len(rows_in) > 500:
        return jsonify({"ok": False, "error": "плохой запрос"}), 400
    norm = lambda s: re.sub(r"[\s\-]", "", str(s or "")).upper()
    try:
        existing = [d for d in FLEET_STORE.query(None) if not d["meta"].get("deleted")]
        have = {(norm(d["data"].get("unit")), norm(d["data"].get("target"))) for d in existing}
        used = {d["id"] for d in existing}
        user, now = _fleet_user(), _now_ms()
        import random
        added = skipped = 0
        for i, r in enumerate(rows_in):
            if not isinstance(r, dict) or not (r.get("unit") or r.get("target")):
                skipped += 1
                continue
            key = (norm(r.get("unit")), norm(r.get("target")))
            if key in have:
                skipped += 1
                continue
            rid = str(now * 100 + i)
            while rid in used:
                rid = str(now * 100 + random.randint(0, 99999))
            used.add(rid)
            have.add(key)
            FLEET_STORE.patch(rid, _fleet_clean(r), (), {"created_by": user, "created_at": now + i, "deleted": False,
                                                          "updated_by": user, "updated_at": now})
            added += 1
        return jsonify({"ok": True, "added": added, "skipped": skipped, "now": _now_ms()})
    except Exception as e:
        return jsonify({"ok": False, "error": str(e)}), 503


@bp.route("/api/done-debug")
def api_done_debug():
    """v3.98: что видит авто-✓ для точки строки, только чтение:
    /api/done-debug?unit=NU-8704&target=Bonfred%20S.A"""
    from fetat.clients.mapon import fetch_units
    from fetat.config import MAPON_API_KEY
    from fetat.domain.points import done_debug, find_unit_exact
    if not MAPON_API_KEY:
        return jsonify({"error": "MAPON_API_KEY не настроен"}), 500
    try:
        units = fetch_units(MAPON_API_KEY)
    except Exception as e:
        return jsonify({"error": f"Mapon: {e}"}), 502
    unit = find_unit_exact(units, request.args.get("unit"))
    if not unit:
        return jsonify({"error": "машина не найдена"}), 404
    if not request.args.get("target"):
        # v3.264: без target — по сохранённой строке Флота этой машины (/api/done-debug?unit=OM-6749[&row=<id>])
        from fetat.domain.points import done_row_debug
        want = request.args.get("row")
        rows = [dict(_fleet_row_out(d)["row"]) for d in FLEET_STORE.query(None) if not d["meta"].get("deleted")]
        rows = [r for r in rows if str(r.get("id")) == str(want)] if want else [
            r for r in rows if str(r.get("unit") or "").upper().replace(" ", "").replace("-", "")
            == str(unit.get("number") or "").upper().replace(" ", "").replace("-", "")]
        if not rows:
            return jsonify({"error": "строка Флота с этой машиной не найдена"}), 404
        return jsonify({"rows": [done_row_debug(r, unit, units) for r in rows]})
    return jsonify(done_debug(request.args.get("target") or "", unit, units))
