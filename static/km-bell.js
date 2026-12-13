/*
km-bell.js — напоминание «до точки осталось N км» (v3.334); v3.420: порог «на точке» (вход в зону = ✓), дата-время, текст.
Колокольчик 🔔 справа в поле «Дата» каждой точки (серый — нет напоминания, синий — есть). Клик по колокольчику или Ctrl+клик по полю —
карточка: пороги 500 / 300 / 100 км и «на точке» (0 = точка пройдена ✓ / вход в зону), дата-время (`at`, «ГГГГ-ММ-ДДTЧЧ:ММ», срабатывает любое из условий), текст (`txt`, ≤ 200), звук.
Хранится в точке: `bell = {th: [500, 300, 0], at: "2026-12-04T09:00", txt: "…", sound: true, fired: {"500": "<хозяин>", "0": …, "at": …}, snz: {"500": ms}}`
(для ① — в строке, для ②+ — в `row.extra[i]`), уходит в Firestore вместе со строкой (`saveRows`).
Когда КМ до точки (по расчёту строки) упал до порога — всплывающая карточка в углу: «Ок» / «Отложить на 15 мин», звук и системное
уведомление (вкладка в фоне). Видит только хозяин трипа (`rowIsMine`); при смене хозяина «уже показано» не считается.
Если вкладка была закрыта — карточка покажется после первого расчёта при открытии. Опирается на глобалы app.js:
rows, lastCalcText, saveRows, STOP_NUM, escapeHtml, rowIsMine, rowDisp.
*/
(function () {
  if (typeof document === "undefined") return;
  const TH = [500, 300, 100, 0], TXT_MAX = 200, SNOOZE_MS = 15 * 60 * 1000;
  const BELL = '<svg viewBox="0 0 24 24" width="11" height="11" fill="currentColor" aria-hidden="true"><path d="M12 22a2.2 2.2 0 0 0 2.2-2.2h-4.4A2.2 2.2 0 0 0 12 22zm6.5-6.2V11c0-3.2-1.7-5.8-4.7-6.5V3.8a1.8 1.8 0 0 0-3.6 0v.7C7.2 5.2 5.5 7.8 5.5 11v4.8L3.7 17.6v1h16.6v-1l-1.8-1.8z"/></svg>';
  const shown = new Set();   // уже показанные в этой вкладке: row.id/k/порог
  let pop = null, stack = null;

  const esc = (s) => (typeof escapeHtml === "function" ? escapeHtml(String(s == null ? "" : s)) : String(s));
  const pointOf = (row, k) => (k === 0 ? row : (row.extra || [])[k - 1]);
  const owner = (row) => (typeof rowDisp === "function" ? rowDisp(row) || "" : "");
  const mine = (row) => typeof rowIsMine !== "function" || rowIsMine(row);

  const bump = () => { if (window.fleetBellPanel) window.fleetBellPanel.refresh(); };   // v3.422: вкладка 🔔 перерисуется
  const hasBell = (bl) => !!(bl && ((bl.th && bl.th.length) || bl.at));
  const fmtAt = (v) => { const m = /^\d{4}-(\d\d)-(\d\d)T(\d\d:\d\d)/.exec(v || ""); return m ? `${m[2]}.${m[1]} ${m[3]}` : ""; };
  const MON = ["Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"];
  const p2 = (n) => String(n).padStart(2, "0");
  const toIso = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}`;
  // поле даты-времени — текстом «дд.мм чч:мм» (год — если не текущий); свой календарь с неделей с понедельника (родной зависит от языка браузера)
  const fmtIn = (v) => { const m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d:\d\d)/.exec(v || ""); return m ? `${m[3]}.${m[2]}${+m[1] === new Date().getFullYear() ? "" : "." + m[1]} ${m[4]}` : ""; };
  function parseIn(str) {   // "" — пусто, null — не разобрать, иначе «ГГГГ-ММ-ДДTЧЧ:ММ»
    const s = String(str || "").trim();
    if (!s) return "";
    const m = /^(\d{1,2})[./](\d{1,2})(?:[./](\d{2}|\d{4}))?(?:\s+(\d{1,2})[:.](\d{2}))?$/.exec(s);
    if (!m) return null;
    const now = new Date(), y = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : now.getFullYear();
    const mo = +m[2], d = +m[1], hh = m[4] != null ? +m[4] : 9, mi = m[5] != null ? +m[5] : 0;
    const dt = new Date(y, mo - 1, d, hh, mi);
    if (dt.getMonth() !== mo - 1 || dt.getDate() !== d || hh > 23 || mi > 59) return null;
    if (!m[3] && now - dt > 30 * 86400000) dt.setFullYear(y + 1);   // без года и дата давно прошла — следующий год
    return toIso(dt);
  }
  // дата-время из поля «Дата» точки (начало окна, если есть, иначе срок)
  const winOf = (p) => { try { const w = typeof parseDeliveryWindow === "function" ? parseDeliveryWindow(p.delivery) : null; const d = w && (w.start || w.end); return d && !isNaN(d) ? d : null; } catch (e) { return null; } };
  const atMs = (v) => { const t = new Date(v).getTime(); return isNaN(t) ? null : t; };

  // ---------- колокольчик у поля «Дата» ----------
  function decorate(tr, row) {
    if (!tr || !row) return;
    const inputs = [tr.querySelector(".delivery-input")].concat([...tr.querySelectorAll(".xd-input")]);
    inputs.forEach((inp, k) => {
      if (!inp || (inp.parentNode && inp.parentNode.classList.contains("kb-w"))) return;
      const w = document.createElement("span");
      w.className = "kb-w" + (k > 0 ? " kb-x" : "");
      inp.parentNode.insertBefore(w, inp);
      w.appendChild(inp);
      const b = document.createElement("button");
      b.type = "button";
      b.className = "kb-b";
      b.dataset.k = String(k);
      b.innerHTML = BELL;
      w.appendChild(b);
      paint(b, pointOf(row, k));
      b.addEventListener("click", (e) => { e.stopPropagation(); openSetup(b, row.id, k); });
      inp.addEventListener("click", (e) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); openSetup(b, row.id, k); } });
    });
  }
  function paint(b, p) {
    const bl = p && p.bell, on = hasBell(bl);
    b.classList.toggle("on", on);
    const parts = [];
    if (on) {
      const km = bl.th.filter((t) => t > 0);
      if (km.length) parts.push(`за ${km.join(" / ")} км`);
      if (bl.th.includes(0)) parts.push("на точке");
      if (bl.at) parts.push(fmtAt(bl.at));
    }
    b.title = on ? `Напоминание: ${parts.join(", ")} (клик — изменить)` : "Напоминание: «до точки N км», «на точке», дата и время (клик или Ctrl+клик по полю)";
  }

  // ---------- карточка настройки ----------
  function closeSetup() { if (pop) { pop.remove(); pop = null; } }
  function openSetup(anchor, id, k) {
    closeSetup();
    const row = (window.rows || (typeof rows !== "undefined" ? rows : [])).find((r) => String(r.id) === String(id));
    const p = row && pointOf(row, k);
    if (!p) return;
    const bl = p.bell || { th: [], sound: true };
    const dn = (() => { const c = typeof lastCalcText !== "undefined" ? lastCalcText[id] : null; return !!(c && c.doneFlags && c.doneFlags[k] && c.doneFlags[k].done) || !!(row.done && row.done[k] === true); })();
    pop = document.createElement("div");
    pop.className = "trl-ed kb-pop";
    pop.innerHTML = `<div class="trl-ed-t">🔔 Напоминание: до точки ${esc((typeof STOP_NUM !== "undefined" && STOP_NUM[k + 1]) || k + 1)} ${esc(p.target || "")}</div>`
      + `<div class="kb-th">${TH.map((t) => `<label><input type="checkbox" class="kb-t" value="${t}"${(bl.th || []).includes(t) ? " checked" : ""}> ${t ? t + " км" : "на точке"}</label>`).join("")}</div>`
      + `<div class="kb-r"><span>или в</span><input type="text" class="kb-dt" placeholder="дд.мм чч:мм" autocomplete="off" value="${esc(fmtIn(bl.at))}"><button type="button" class="kb-cal" title="Календарь (неделя с понедельника)">📅</button></div><div class="kb-cl" hidden></div>`
      + `<textarea class="kb-tx" rows="3" maxlength="${TXT_MAX}" placeholder="Текст напоминания (до ${TXT_MAX} символов)">${esc(bl.txt || "")}</textarea>`
      + `<label class="kb-snd"><input type="checkbox" class="kb-s"${bl.sound === false ? "" : " checked"}> звук и уведомление браузера</label>`
      + `<div class="trl-ed-b"><button class="trl-ed-cancel" data-a="off">Снять</button><button class="trl-ed-ok" data-a="ok">Сохранить</button></div>`;
    document.body.appendChild(pop);
    const r = anchor.getBoundingClientRect();
    pop.style.width = "219px";
    pop.style.top = Math.max(8, Math.min(window.innerHeight - pop.offsetHeight - 8, r.bottom + 4)) + "px";
    pop.style.left = Math.max(8, Math.min(r.left, window.innerWidth - pop.offsetWidth - 8)) + "px";
    pop.addEventListener("mousedown", (e) => e.stopPropagation());
    // окно растёт (календарь) — поднимаем, чтобы низ с кнопками не уходил за край экрана
    const box = pop;
    if (window.ResizeObserver) new ResizeObserver(() => {
      const max = window.innerHeight - box.offsetHeight - 8;
      if (parseFloat(box.style.top) > max) box.style.top = Math.max(8, max) + "px";
    }).observe(box);
    // --- дата-время: текст + календарь с понедельника; клик по пустому полю подставляет дату-время из «Даты» ---
    const inp = pop.querySelector(".kb-dt"), cal = pop.querySelector(".kb-cl");
    let cy = 0, cm = 0;
    const cur = () => { const v = parseIn(inp.value); return v ? new Date(v) : null; };
    function drawCal() {
      const sel = cur(), td = new Date(), off = (new Date(cy, cm, 1).getDay() + 6) % 7, nd = new Date(cy, cm + 1, 0).getDate();
      let h = `<div class="kb-ch"><button type="button" data-n="-1">‹</button><span>${MON[cm]} ${cy}</span><button type="button" data-n="1">›</button></div><div class="kb-cg">`
        + ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"].map((x) => `<i>${x}</i>`).join("") + "<b></b>".repeat(off);
      for (let d = 1; d <= nd; d++) {
        const isSel = sel && sel.getFullYear() === cy && sel.getMonth() === cm && sel.getDate() === d;
        const isTd = td.getFullYear() === cy && td.getMonth() === cm && td.getDate() === d;
        h += `<button type="button" class="kb-d${isSel ? " sel" : ""}${isTd ? " td" : ""}" data-d="${d}">${d}</button>`;
      }
      cal.innerHTML = h + "</div>";
    }
    function openCal() {
      if (!inp.value.trim()) { const w = winOf(p); if (w) inp.value = fmtIn(toIso(w)); }
      const base = cur() || winOf(p) || new Date();
      cy = base.getFullYear(); cm = base.getMonth(); drawCal(); cal.hidden = false;
    }
    inp.addEventListener("focus", openCal);
    inp.addEventListener("click", openCal);
    inp.addEventListener("input", () => inp.classList.remove("kb-bad"));
    pop.querySelector(".kb-cal").addEventListener("click", () => { if (cal.hidden) openCal(); else cal.hidden = true; });
    cal.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      if (b.dataset.n) { cm += +b.dataset.n; if (cm < 0) { cm = 11; cy--; } else if (cm > 11) { cm = 0; cy++; } drawCal(); }
      else if (b.dataset.d) {
        const t = cur();
        inp.value = fmtIn(toIso(new Date(cy, cm, +b.dataset.d, t ? t.getHours() : 9, t ? t.getMinutes() : 0)));
        inp.classList.remove("kb-bad"); cal.hidden = true;
      }
    });
    pop.addEventListener("click", (e) => {
      const a = e.target.closest("button");
      if (!a || !a.dataset.a) return;
      if (a.dataset.a === "off") delete p.bell;
      else {
        const th = [...pop.querySelectorAll(".kb-t:checked")].map((x) => Number(x.value)).sort((x, y) => y - x);
        const sound = pop.querySelector(".kb-s").checked;
        const at = parseIn(inp.value);
        if (at === null) { inp.classList.add("kb-bad"); inp.focus(); return; }   // не разобрали «дд.мм чч:мм» — не закрываем
        const txt = pop.querySelector(".kb-tx").value.trim().slice(0, TXT_MAX);
        if (th.length || at) {
          p.bell = { th, sound, fired: {}, snz: {} };
          if (at) p.bell.at = at;
          if (txt) p.bell.txt = txt;
          if (th.includes(0) && dn) p.bell.fired["0"] = owner(row);   // точка уже пройдена — «на точке» не срабатывает задним числом
        } else delete p.bell;
        if (hasBell(p.bell) && sound && window.Notification && Notification.permission === "default") { try { Notification.requestPermission(); } catch (x) { /* ignore */ } }
      }
      closeSetup();
      document.querySelectorAll(`#fleet-tbody tr[data-id="${id}"] .kb-b[data-k="${k}"]`).forEach((b) => paint(b, p));
      if (typeof saveRows === "function") saveRows();
      check(id);
      bump();
    });
  }
  document.addEventListener("mousedown", closeSetup);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeSetup(); });

  // ---------- срабатывание ----------
  function kmOf(c, k) {
    if (!c) return null;
    const at = c.ecAt || 0;
    if (k < at) return null;
    if (k === at) return c.ecKm != null ? Number(c.ecKm) : null;
    const ce = c.extra && c.extra[k - 1];
    return ce && !ce.done && ce.dist_km != null ? Number(ce.dist_km) : null;
  }
  function etaOf(c, k) {
    if (k === (c.ecAt || 0)) return c.etaStr || "";
    const ce = c.extra && c.extra[k - 1];
    return ce ? ce.eta_tacho || ce.eta_local || "" : "";
  }
  function check(id) {
    const list = window.rows || (typeof rows !== "undefined" ? rows : []);
    const row = list.find((r) => String(r.id) === String(id));
    const c = typeof lastCalcText !== "undefined" ? lastCalcText[id] : null;
    if (!row || !mine(row) || !owner(row)) return;   // без диспетчера напоминание молчит
    const ow = owner(row), now = Date.now();
    const n = 1 + (row.extra || []).length;
    for (let k = 0; k < n; k++) {
      const p = pointOf(row, k), bl = p && p.bell;
      if (!hasBell(bl)) continue;
      const km = c ? kmOf(c, k) : null, th = bl.th || [];
      const hit = km == null ? [] : th.filter((x) => x > 0 && km <= x);
      if (th.includes(0) && c && c.doneFlags && c.doneFlags[k] && c.doneFlags[k].done) hit.push(0);
      if (bl.at && atMs(bl.at) != null && atMs(bl.at) <= now) hit.push("at");
      if (!hit.length) continue;
      const t = hit.includes("at") ? "at" : hit.includes(0) ? 0 : Math.min.apply(null, hit.filter((x) => x > 0));
      const fired = bl.fired || {};
      if (hit.every((x) => fired[x] === ow)) continue;                 // уже показано этому хозяину
      if ((bl.snz && bl.snz[t] || 0) > now) continue;                  // отложено
      const key = id + "/" + k + "/" + t;
      if (shown.has(key)) continue;
      shown.add(key);
      showCard(row, k, p, t, km, c ? etaOf(c, k) : "", hit);
    }
  }

  // ---------- карточка-напоминание ----------
  function beep() {
    try {
      const A = window.AudioContext || window.webkitAudioContext;
      if (!A) return;
      const ctx = new A(), o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "sine"; o.frequency.value = 880; g.gain.value = 0.15;
      o.connect(g); g.connect(ctx.destination); o.start();
      setTimeout(() => { o.frequency.value = 660; }, 180);
      setTimeout(() => { o.stop(); ctx.close(); }, 420);
    } catch (e) { /* ignore */ }
  }
  function showCard(row, k, p, t, km, eta, hit) {
    if (!stack) { stack = document.createElement("div"); stack.className = "kb-stack"; document.body.appendChild(stack); }
    const num = (typeof STOP_NUM !== "undefined" && STOP_NUM[k + 1]) || k + 1, unit = row.unit || "";
    const card = document.createElement("div");
    card.className = "trl-ed kb-card";
    const what = t === "at" ? `напоминание на ${esc(fmtAt(p.bell.at))}` : t === 0 ? `на точке ${esc(num)}` : `до точки ${esc(num)} ≤ ${t} км`;
    card.innerHTML = `<div class="kb-h">🔔 ${esc(unit)} — ${what}</div>`
      + `<div class="kb-l"><b>${esc(p.target || "")}</b></div>`
      + (km != null ? `<div class="kb-l">Осталось ${Math.round(km)} км${eta ? ` · ETA ${esc(eta)}` : ""}</div>` : "")
      + (p.delivery ? `<div class="kb-l">Окно «Дата»: ${esc(p.delivery)}</div>` : "")
      + (p.bell.txt ? `<div class="kb-txt">${esc(p.bell.txt)}</div>` : (typeof t === "number" && t > 0 ? `<div class="kb-hint">Пора звонить клиенту / согласовывать окно.</div>` : ""))
      + `<div class="trl-ed-b"><button class="trl-ed-cancel" data-a="snz">Отложить на 15 мин</button><button class="trl-ed-ok" data-a="ok">Ок</button></div>`;
    stack.appendChild(card);
    const bl = p.bell;
    if (bl.sound !== false) {
      beep();
      if (document.hidden && window.Notification && Notification.permission === "granted") {
        try { new Notification(`${unit}: ${t === "at" ? "напоминание" : t === 0 ? "на точке " + num : "до точки " + num + " ≤ " + t + " км"}`, { body: `${p.target || ""}${km != null ? " · осталось " + Math.round(km) + " км" : ""}${eta ? " · ETA " + eta : ""}${p.bell.txt ? " · " + p.bell.txt : ""}` }); } catch (e) { /* ignore */ }
      }
    }
    card.addEventListener("click", (e) => {
      const a = e.target.closest("button");
      if (!a) return;
      const b2 = p.bell;
      if (b2) {
        if (a.dataset.a === "ok") { b2.fired = b2.fired || {}; hit.forEach((x) => { b2.fired[x] = owner(row); }); }
        else { b2.snz = b2.snz || {}; b2.snz[t] = Date.now() + SNOOZE_MS; shown.delete(row.id + "/" + k + "/" + t); }
        if (typeof saveRows === "function") saveRows();
        bump();
      }
      card.remove();
    });
  }

  // дата-время не ждёт пересчёта: раз в 30 с проверяем все строки (и сразу после загрузки — если срок прошёл при закрытой вкладке)
  setInterval(() => { (window.rows || (typeof rows !== "undefined" ? rows : [])).forEach((r) => { if (r && r.id != null) check(r.id); }); bump(); }, 30 * 1000);

  window.kmBellDecorate = decorate;
  window.kmBellCheck = (id) => { check(id); bump(); };
  // v3.422: для вкладки 🔔 (bell-panel.js)
  window.kmBell = {
    pointOf, kmOf, etaOf, hasBell, fmtAt, owner, openSetup,
    tag: (e) => (typeof dispTag === "function" ? dispTag(e) || String(e || "").split("@")[0] : String(e || "")),
    forget: (id, k, t) => { if (t == null) [...shown].forEach((x) => { if (x.indexOf(id + "/" + k + "/") === 0) shown.delete(x); }); else shown.delete(id + "/" + k + "/" + t); },
    repaint: (id, k) => {   // кнопка 🔔 у поля «Дата» после снятия напоминания из панели
      const row = (window.rows || (typeof rows !== "undefined" ? rows : [])).find((r) => String(r.id) === String(id));
      const b = document.querySelector(`#fleet-tbody tr[data-id="${id}"] .kb-b[data-k="${k}"]`);
      if (row && b) paint(b, pointOf(row, k));
    },
  };
})();
