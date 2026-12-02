/*
bell-panel.js — вкладка 🔔 «Напоминания» (v3.422): четвёртый язычок справа (под ⏱), панель со списком всех напоминалок «до точки» (km-bell.js).
Вариант D «Приоритеты» (песочница https://claude.ai/artifact/4Kc9SstZTTdEUUuK1qskZf): секции Сработали → Скоро (≤150 км или ≤2 ч) → Ждут → Отложено →
История (подтверждённые, свёрнута). Внутри секции — по ожидаемому моменту срабатывания (у дат — срок; у км — ETA точки минус дорога до порога).
«Мои» (по умолчанию) / «Все» (чужие — только просмотр). Заголовок строки: «Номер – Клиент – Реф – (x) Точка» (клиент и реф — трипа).
Данных не хранит: читает `bell` из строк Флота (rows) и расчёт (lastCalcText) через window.kmBell (km-bell.js). На иконке — число сработавших (мои, без «Ок»).
Опирается на глобалы app.js: rows, lastCalcText, saveRows, STOP_NUM, escapeHtml, rowIsMine, sidePanelW, sideMarginFix; parseEta (delivery-check.js).
*/
(function () {
  if (typeof document === "undefined") return;
  const KEY = "fleet-bell-who", SNOOZE_MS = 15 * 60 * 1000, SOON_KM = 150, SOON_MS = 2 * 3600e3, SPEED_KMH = 70;
  let panel = null, tab = null, who = "me", histFold = true, timer = 0;
  try { if (localStorage.getItem(KEY) === "all") who = "all"; } catch (e) { /* ignore */ }

  const esc = (s) => (typeof escapeHtml === "function" ? escapeHtml(String(s == null ? "" : s)) : String(s));   // escapeHtml аппы берёт только строки (id строки — число)
  const rowsNow = () => window.rows || (typeof rows !== "undefined" ? rows : []);
  const KB = () => window.kmBell;
  const isOpen = () => !!panel && panel.classList.contains("open");
  const numOf = (k) => (typeof STOP_NUM !== "undefined" && STOP_NUM[k + 1]) || String(k + 1);
  const p2 = (n) => String(n).padStart(2, "0");
  const fmtD = (d) => `${p2(d.getDate())}.${p2(d.getMonth() + 1)} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
  const rel = (ms) => {
    const m = Math.round((ms - Date.now()) / 60000);
    if (m <= 0) return "срок прошёл";
    if (m < 60) return `через ${m} мин`;
    if (m < 48 * 60) return `через ${Math.round(m / 60)} ч`;
    return `через ${Math.round(m / 1440)} дн`;
  };

  // ---------- сбор напоминалок из строк Флота ----------
  function collect() {
    const kb = KB(), out = [];
    if (!kb) return out;
    const now = Date.now();
    rowsNow().forEach((row) => {
      if (!row) return;
      const mineR = typeof rowIsMine !== "function" || rowIsMine(row);
      if (who === "me" && !mineR) return;
      const c = typeof lastCalcText !== "undefined" ? lastCalcText[row.id] : null;
      const ow = kb.owner(row), n = 1 + (row.extra || []).length;
      for (let k = 0; k < n; k++) {
        const p = kb.pointOf(row, k), bl = p && p.bell;
        if (!kb.hasBell(bl)) continue;
        const km = c ? kb.kmOf(c, k) : null, eta = c ? kb.etaOf(c, k) : "";
        const th = bl.th || [], fired = bl.fired || {};
        const hit = km == null ? [] : th.filter((x) => x > 0 && km <= x);
        const zone = th.includes(0) && !!(c && c.doneFlags && c.doneFlags[k] && c.doneFlags[k].done);
        if (zone) hit.push(0);
        const atT = bl.at ? new Date(bl.at).getTime() : NaN, atOk = !isNaN(atT), atHit = atOk && atT <= now;
        if (atHit) hit.push("at");
        const keys = th.concat(bl.at ? ["at"] : []);
        const confirmed = keys.length > 0 && keys.every((x) => fired[x] === ow);
        const open = hit.filter((x) => fired[x] !== ow);
        const t = hit.includes("at") ? "at" : hit.includes(0) ? 0 : hit.length ? Math.min.apply(null, hit.filter((x) => x > 0)) : null;
        const snzTo = t != null && bl.snz && bl.snz[t] > now ? bl.snz[t] : 0;
        const state = confirmed ? "done" : open.length ? (snzTo ? "snoozed" : "fired") : "waiting";
        // ожидаемый момент срабатывания (для порядка внутри секции)
        let moment = Infinity;
        if (state === "fired") moment = -1;
        else if (state !== "done") {
          const cand = [];
          if (atOk && !atHit) cand.push(atT);
          if (km != null) {
            const next = th.filter((x) => x < km && fired[x] !== ow).sort((a, b) => b - a)[0];
            if (next != null) {
              const etaD = typeof parseEta === "function" ? parseEta(eta) : null;
              const toEta = etaD && etaD.getTime() > now ? etaD.getTime() - now : (km / SPEED_KMH) * 3600e3;
              cand.push(now + ((km - next) / km) * toEta);
            }
          }
          if (cand.length) moment = Math.min.apply(null, cand);
        }
        const soon = state === "waiting" && ((km != null && km <= SOON_KM) || (atOk && !atHit && atT - now <= SOON_MS));
        out.push({ row, k, p, bl, km, eta, th, fired, hit, open, t, state, soon, snzTo, zone, atHit, atT: atOk ? atT : null, moment, mine: mineR, ow });
      }
    });
    return out;
  }
  const byMoment = (a, b) => a.moment - b.moment || (a.km == null ? 9e9 : a.km) - (b.km == null ? 9e9 : b.km);

  // ---------- вид ----------
  function chips(it) {
    let h = "";
    it.th.forEach((t) => { if (t > 0) h += `<span class="bp-chip${it.km != null && it.km <= t ? " hit" : ""}">${t} км</span>`; });
    if (it.th.includes(0)) h += `<span class="bp-chip${it.zone ? " hit" : ""}">на точке</span>`;
    if (it.bl.at) h += `<span class="bp-chip${it.atHit ? " hit" : ""}">🕒 ${esc(KB().fmtAt(it.bl.at))}</span>`;
    return h;
  }
  function bar(it) {
    const pos = it.th.filter((x) => x > 0);
    if (it.km == null || !pos.length) return "";
    const mx = Math.max.apply(null, pos), fill = Math.max(0, Math.min(100, (1 - it.km / mx) * 100));
    return `<div class="bp-pb"><div class="bp-pf" style="width:${fill}%"></div>${pos.map((t) => `<i style="left:${(1 - t / mx) * 100}%"></i>`).join("")}<i class="z" style="left:100%"></i></div>`
      + `<div class="bp-pbl">${pos.map((t) => `<span style="left:${(1 - t / mx) * 100}%">${t}</span>`).join("")}<span style="left:100%">0</span></div>`;
  }
  const leftTxt = (it) => {
    if (it.state === "done") return "подтверждено";
    if (it.state === "snoozed") return "отложено до " + fmtD(new Date(it.snzTo));
    if (it.zone) return "на точке";
    if (it.km != null && it.th.some((x) => x > 0)) return Math.round(it.km) + " км";   // только по времени — справа срок
    if (it.atT != null) return it.atHit ? "срок прошёл" : rel(it.atT);
    return "";
  };
  const heading = (it) => {
    const r = it.row, mid = [r.client, r.ref].map((x) => String(x || "").trim()).filter(Boolean).join(" – ");
    return `<span class="bp-dot"></span><span class="bp-u">${esc(r.unit || "—")}</span>${mid ? " – " + esc(mid) : ""} – ${esc(numOf(it.k))} ${esc(it.p.target || "")}`;
  };
  function actions(it) {
    const id = `data-id="${esc(it.row.id)}" data-k="${it.k}"`;
    if (!it.mine) return `<span class="bp-ro">${esc(KB().tag(it.ow))} · только просмотр</span>`;
    if (it.state === "fired") return `<button data-a="ok" ${id}>Ок</button><button data-a="snz" ${id}>Отложить 15 мин</button><button data-a="edit" ${id}>Изменить</button>`;
    if (it.state === "done") return `<button data-a="again" ${id}>Вернуть</button><button data-a="off" ${id}>Убрать</button>`;
    return `<button data-a="edit" ${id}>Изменить</button><button data-a="off" ${id}>Снять</button>`;
  }
  function item(it) {
    const cls = "s-" + (it.state === "waiting" && it.soon ? "soon" : it.state);
    const sub = it.km != null && it.state !== "done" && !it.zone ? `осталось ${Math.round(it.km)} км${it.eta ? " · ETA " + esc(it.eta) : ""}` : "";
    return `<div class="bp-it ${cls}" data-go="${esc(it.row.id)}" data-k="${it.k}"><div class="bp-l1"><span class="bp-h">${heading(it)}</span><span class="bp-r">${esc(leftTxt(it))}</span></div>`
      + bar(it) + `<div>${chips(it)}</div>`
      + (it.bl.txt ? `<div class="bp-txt">${esc(it.bl.txt)}</div>` : "")
      + (sub ? `<div class="bp-mut">${sub}</div>` : "") + `<div class="bp-acts">${actions(it)}</div></div>`;
  }
  function render() {
    if (!isOpen()) return;
    const all = collect();
    const sec = [["Сработали", (i) => i.state === "fired", "f"], ["Скоро", (i) => i.state === "waiting" && i.soon, "s"],
      ["Ждут", (i) => i.state === "waiting" && !i.soon], ["Отложено", (i) => i.state === "snoozed"]];
    let h = `<div class="bp-pills">${sec.map(([t, fn, c]) => `<span class="bp-pill ${c || ""}">${t}: ${all.filter(fn).length}</span>`).join("")}</div>`;
    sec.forEach(([t, fn]) => {
      const a = all.filter(fn).sort(byMoment);
      if (a.length) h += `<div class="bp-sec">${t} <span>${a.length}</span></div>` + a.map(item).join("");
    });
    const hs = all.filter((i) => i.state === "done").sort(byMoment);
    if (hs.length) h += `<div class="bp-sec bp-fold" data-fold="1">${histFold ? "▸" : "▾"} История <span>${hs.length}</span></div>` + (histFold ? "" : hs.map(item).join(""));
    if (!all.length) h = `<div class="bp-empty">Напоминалок нет.<br>Поставить — 🔔 справа в поле «Дата» точки.</div>`;
    const body = panel.querySelector(".bp-body"), top = body.scrollTop;
    body.innerHTML = h;
    body.scrollTop = top;
    panel.querySelector(".bp-cnt").textContent = `· ${all.length}`;
    panel.querySelectorAll(".bp-who button").forEach((b) => b.classList.toggle("on", b.dataset.w === who));
  }
  function badge() {
    if (!tab) return;
    const kb = KB();
    let n = 0;
    if (kb) { const w = who; who = "me"; try { n = collect().filter((i) => i.state === "fired").length; } finally { who = w; } }
    const b = tab.querySelector(".bell-badge");
    b.textContent = String(n);
    b.hidden = !n;
  }
  let pend = 0;
  function refresh() {   // можно дёргать часто — склеивает вызовы
    if (pend) return;
    pend = setTimeout(() => { pend = 0; badge(); render(); }, 150);
  }

  // ---------- действия ----------
  function find(el) {
    const id = el.dataset.id, k = +el.dataset.k;
    const row = rowsNow().find((r) => String(r.id) === String(id));
    return { row, k, p: row ? KB().pointOf(row, k) : null, id };
  }
  function act(a, el) {
    const kb = KB(), { row, k, p } = find(el), now = Date.now();
    if (!row || !p || !p.bell) return;
    const bl = p.bell, ow = kb.owner(row);
    const it = collect().find((i) => i.row === row && i.k === k);
    if (a === "ok" && it) { bl.fired = bl.fired || {}; it.open.forEach((x) => { bl.fired[x] = ow; }); }
    else if (a === "snz" && it && it.t != null) { bl.snz = bl.snz || {}; bl.snz[it.t] = now + SNOOZE_MS; kb.forget(row.id, k, it.t); }
    else if (a === "again") { bl.fired = {}; bl.snz = {}; kb.forget(row.id, k, null); }
    else if (a === "off") { delete p.bell; kb.repaint(row.id, k); }
    else if (a === "edit") { kb.openSetup(el, row.id, k); return; }
    if (typeof saveRows === "function") saveRows();
    refresh();
  }
  function go(id, k) {
    const tr = document.querySelector(`#fleet-tbody tr[data-id="${id}"]`);
    if (!tr) return;
    tr.scrollIntoView({ behavior: "smooth", block: "center" });
    tr.classList.add("bp-flash");
    setTimeout(() => tr.classList.remove("bp-flash"), 1800);
  }

  // ---------- панель ----------
  function build() {
    panel = document.createElement("aside");
    panel.className = "bp-panel";
    panel.id = "bell-panel";
    panel.setAttribute("aria-hidden", "true");
    panel.innerHTML = `<div class="bp-resize" title="Потянуть — шире / уже (ширина запоминается)"></div>
      <div class="bp-head"><div class="bp-title">🔔 Напоминания <span class="bp-cnt"></span></div>
        <span class="bp-who"><button data-w="me" title="Только мои трипы">Мои</button><button data-w="all" title="Все диспетчеры (чужие — только просмотр)">Все</button></span>
        <button type="button" class="bp-x" title="Закрыть (Esc)">✕</button></div>
      <div class="bp-body"></div>`;
    document.body.appendChild(panel);
    panel.querySelector(".bp-x").addEventListener("click", close);
    panel.querySelector(".bp-resize").addEventListener("mousedown", (e) => window.sidePanelW.drag(e, "bp-resizing"));
    panel.addEventListener("click", (e) => {
      const w = e.target.closest(".bp-who button");
      if (w) { who = w.dataset.w; try { localStorage.setItem(KEY, who); } catch (err) { /* ignore */ } badge(); return render(); }
      if (e.target.closest("[data-fold]")) { histFold = !histFold; return render(); }
      const a = e.target.closest("button[data-a]");
      if (a) { e.stopPropagation(); return act(a.dataset.a, a); }
      const g = e.target.closest("[data-go]");
      if (g) go(g.dataset.go, +g.dataset.k);
    });
  }
  function open() {
    if (window.matchMedia("(max-width: 767px)").matches) return;
    if (!panel) build();
    if (typeof Notebook !== "undefined" && Notebook.close) Notebook.close();   // открыта одна панель за раз
    if (window.fleetMapPanel) window.fleetMapPanel.close();
    if (window.etaCalc) window.etaCalc.close();
    if (typeof sideMarginFix === "function") sideMarginFix();
    panel.classList.add("open");
    panel.setAttribute("aria-hidden", "false");
    document.body.classList.add("bell-open");
    render();
    clearInterval(timer);
    timer = setInterval(refresh, 15 * 1000);   // «через N мин», срок и км живут сами
  }
  function close() {
    if (!isOpen()) return;
    panel.classList.remove("open");
    panel.setAttribute("aria-hidden", "true");
    document.body.classList.remove("bell-open");
    clearInterval(timer);
    timer = setInterval(badge, 30 * 1000);
  }
  document.addEventListener("DOMContentLoaded", () => {
    tab = document.getElementById("bell-tab");
    if (!tab) return;
    tab.addEventListener("click", (e) => { e.stopPropagation(); isOpen() ? close() : open(); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && isOpen() && !document.querySelector(".kb-pop")) close(); });
    timer = setInterval(badge, 30 * 1000);
    setTimeout(badge, 3000);
  });
  window.fleetBellPanel = { open, close, isOpen, refresh };
})();
