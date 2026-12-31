// Лёгкая мобильная страница /m (просмотр). Один запрос /api/m/trips; последний снимок — в localStorage, чтобы карточки были сразу.
(function () {
  const KEY = "fetat_m_v1", POLL_MS = 60000;
  const list = document.getElementById("m-list"), cntEl = document.getElementById("m-cnt"), qEl = document.getElementById("m-q");
  const refBtn = document.getElementById("m-ref"), hdr = document.querySelector(".mh8"), clBox = document.getElementById("m-cl");
  const NUM = ["①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨", "⑩"];
  let showAll = false, busy = false, openIds = new Set(), cur = null;
  let loF = "all", days = [];   // фильтр L/O и сдвиги дней (0 = Сег, 1 = Зав, 2 = +2)
  let clF = [], q = "", stale = false, offline = false;   // v3.455: буквы клиентов B G K, поиск
  let dispCol = Object.assign({}, M_DISP_COLORS), myTag = "";   // цвета диспетчеров (лист «Диспетчеры», /api/dispatchers) и мой тег
  try {
    showAll = localStorage.getItem(KEY + "_all") === "1";
    loF = localStorage.getItem(KEY + "_lo") || "all";
    days = JSON.parse(localStorage.getItem(KEY + "_days") || "[]");
    clF = JSON.parse(localStorage.getItem(KEY + "_cl") || "[]");
    const dc = JSON.parse(localStorage.getItem(KEY + "_disp") || "null");
    if (dc && dc.col) { Object.assign(dispCol, dc.col); myTag = dc.me || ""; }
  } catch (e) { /* ignore */ }
  if (!["all", "L", "O"].includes(loF)) loF = "all";
  if (!Array.isArray(days)) days = [];
  if (!Array.isArray(clF)) clF = [];
  clF = clF.filter((x) => M_LETTERS[x]);

  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  // та же логика, что на десктопе (fleet-sort-filter.js): тип строки — L / O первой непройденной точки с отметкой
  const firstOpen = (t) => (t.pts || []).findIndex((p) => !p.done);
  function loKind(t) {
    const pts = t.pts || [];
    for (let i = firstOpen(t); i >= 0 && i < pts.length; i++) if (pts[i].lo === "L" || pts[i].lo === "O") return pts[i].lo;
    return "";
  }
  const dayKey = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  function winDays(txt) {   // дни окна TimeSlot точки
    let w = null;
    try { w = parseDeliveryWindow(txt); } catch (e) { /* ignore */ }
    if (!w) return [];
    const a = w.start || w.end, b = w.end || w.start;
    if (!a || !b) return [];
    const d = new Date(a.getFullYear(), a.getMonth(), a.getDate()), last = new Date(b.getFullYear(), b.getMonth(), b.getDate()), out = [];
    for (let i = 0; i < 14 && d <= last; i++) { out.push(dayKey(d)); d.setDate(d.getDate() + 1); }
    return out;
  }
  function passDays(t) {
    if (!days.length) return true;
    const k = firstOpen(t);
    if (k < 0) return true;
    const set = new Set();
    t.pts.slice(k).forEach((p) => winDays(p.w).forEach((x) => set.add(x)));
    if (!set.size) return true;   // даты нет — не прячем
    return days.some((n) => { const d = new Date(); d.setDate(d.getDate() + n); return set.has(dayKey(d)); });
  }
  function loadKey(t) {   // «Загрузка»: дата Delivery первой точки ①
    let w = null;
    try { w = t.pts[0] && t.pts[0].w ? parseDeliveryWindow(t.pts[0].w) : null; } catch (e) { /* ignore */ }
    const x = w ? (w.start || w.end) : null;
    return x ? { day: new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(), t: x.getTime() } : null;
  }
  const lettersOn = () => M_LETTER_TAGS.includes(myTag);
  const passClient = (t) => !lettersOn() || mClientOk(clF, t.cl);
  function passQ(t) {   // поиск: машина, клиент, реф, текст точек
    if (!q) return true;
    const h = [t.unit, t.cl, t.ref].concat((t.pts || []).map((p) => p.t)).join(" ").toLowerCase();
    return h.includes(q.toLowerCase());
  }
  function view(trips) {
    const keyed = trips.map((t, i) => ({ t, i, k: loadKey(t) }));
    keyed.sort((x, y) => {
      if ((x.k == null) !== (y.k == null)) return x.k == null ? 1 : -1;
      if (x.k && x.k.day !== y.k.day) return x.k.day - y.k.day;
      const c = String(x.t.cl || "").localeCompare(String(y.t.cl || ""), "ru", { sensitivity: "base" });
      if (c) return c;
      if (x.k && x.k.t !== y.k.t) return x.k.t - y.k.t;
      return x.i - y.i;
    });
    return keyed.map((x) => x.t).filter((t) => (loF === "all" || loKind(t) === loF) && passDays(t) && passClient(t) && passQ(t));
  }

  // v3.317: ETA на /m считается без окон «Даты» и отхода парома (десктоп их учитывает) — помечаем такие трипы значком «≈»
  function approxEta(t) {
    const pts = t.pts || [], k = firstOpen(t);
    if (k < 0) return false;
    return pts.slice(k).some((p) => {
      let w = null;
      try { w = p.w ? parseDeliveryWindow(p.w) : null; } catch (e) { /* ignore */ }
      return !!(w && w.start);
    });
  }

  // v3.322: вердикт точки для плитки: опоздает +N / ждёт N / вовремя; без окна — нейтральный
  function fmtDur(ms) {
    const m = Math.max(1, Math.round(ms / 60000));
    return m >= 60 ? Math.floor(m / 60) + " ч" + (m % 60 && m < 600 ? " " + (m % 60) + " м" : "") : m + " м";
  }
  // опоздание — «Late 1h40m» (от 10 часов без минут)
  function lateDur(ms) {
    const m = Math.max(1, Math.round(ms / 60000));
    return m >= 60 ? Math.floor(m / 60) + "h" + (m % 60 && m < 600 ? (m % 60) + "m" : "") : m + "m";
  }
  // сколько стоит на объекте: время приезда и «сейчас» — оба по западному времени (как в строке приезда)
  function onSite(arr) {
    const a = parseEta(arr);
    if (!a) return "";
    const n = {};
    new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", hourCycle: "h23" })
      .formatToParts(new Date()).forEach((x) => { n[x.type] = +x.value; });
    const ms = new Date(n.year, n.month - 1, n.day, n.hour, n.minute) - a;
    return ms > 0 ? fmtDur(ms) : "";
  }
  function verdict(p) {
    const s = p.arr || p.eta;
    if (!s || p.done || !p.w) return { k: "na", txt: "" };
    try {
      const w = parseDeliveryWindow(p.w), e = parseEta(s);
      if (!w || !e) return { k: "na", txt: "" };
      if (deliveryCheck({ delivery: p.w }, s).late && w.end) return { k: "bad", txt: "Late " + lateDur(e - w.end) };
      if (w.start && e < w.start - 3600000) return { k: "wt", txt: "ждёт " + fmtDur(w.start - e) };
      return { k: "ok", txt: "вовремя" };
    } catch (x) { return { k: "na", txt: "" }; }
  }

  // прежние цифры, пока идёт расчёт: «на 22:40» (не сегодня — с датой); моложе 5 мин не помечаем
  function oldTxt(ms) {
    if (!ms || Date.now() - ms < 300000) return "";
    const d = new Date(ms), z = (n) => String(n).padStart(2, "0"), hm = z(d.getHours()) + ":" + z(d.getMinutes());
    return "на " + (d.toDateString() === new Date().toDateString() ? "" : z(d.getDate()) + "/" + z(d.getMonth() + 1) + " ") + hm;
  }

  const DEF_BG = "#eef0f4";
  function card(t) {
    const pts = t.pts || [];
    let k = pts.findIndex((p) => !p.done);
    const allDone = k < 0;
    if (allDone) k = pts.length - 1;
    const nx = pts[k] || {}, nxt = allDone ? null : pts[k + 1];
    const st = t.st === "driving" ? '<i class="go">▶</i>' : (t.st ? '<i class="stop">■</i>' : "");
    const chips = (t.wk ? '<span class="chip">56</span>' : "") + (t.out ? '<span class="chip">аутсорс</span>' : "") + (approxEta(t) ? '<span class="chip" title="ETA без учёта окон «Даты» и парома — на десктопе может быть позже">≈</span>' : "");
    // шапка в цвет диспетчера: слева машина · страна · едет/стоит · время, справа клиент · реф · диспетчер
    const bg = t.disp ? mDeep(dispCol[t.disp] || "") : DEF_BG, tx = mTextOn(bg);
    const band = `<div class="mc-band${tx === "#fff" ? " dk" : ""}" style="background:${bg};color:${tx}"><span class="bl"><span class="un">${esc(t.unit)}</span><span class="cc">${esc(t.cc || "")}</span>${st}<span class="du">${esc(t.dur || "")}</span></span><span class="br"><span class="cl">${esc(t.cl || "")}</span>${t.ref ? `<span class="rf">${esc(t.ref)}</span>` : ""}${t.disp ? `<b class="dd">${esc(t.disp)}</b>` : ""}</span></div>`;
    // плитка слева: время ETA (или приезда), под ним дата и вердикт
    const v = t.error || allDone ? { k: "na", txt: "" } : verdict(nx);
    const src = nx.arr || nx.eta || "";
    const m = String(src).match(/^(\d{1,2}\/\d{1,2})\s+(\d{1,2}:\d{2})/);
    const tile = t.error ? '<div class="mc-tile v-na"><b>!</b><span>нет расчёта</span></div>'
      : t.wait && !src && !allDone ? '<div class="mc-tile v-na"><b>…</b><span>считаю</span></div>'
      : allDone ? '<div class="mc-tile v-na"><b>✓</b><span>все точки</span></div>'
      : `<div class="mc-tile v-${v.k}"><b>${m ? esc(m[2]) : "—"}</b><span>${m ? esc(m[1]) : ""}${nx.arr ? "<br>на объекте" + (onSite(nx.arr) ? "<br>" + onSite(nx.arr) : "") : ""}${v.k === "ok" ? "<br>вовремя" : v.k === "bad" ? `<br>${esc(v.txt)}` : v.k === "wt" ? `<br>ждёт<br>${esc(v.txt.replace(/^ждёт /, ""))}` : ""}</span></div>`;
    // основной блок: ① точка — её окно; км до неё · 🕓 ETA; следующая точка мелко
    const win = (w) => (w ? esc(mFmtWin(w)) : "");
    let body;
    if (allDone) body = '<div class="l2">все точки пройдены</div>';
    else {
      const km = nx.km != null ? Math.round(nx.km) + " км · " : "";
      const l1 = `<div class="l1"><span class="n">${NUM[k] || k + 1}</span><span class="tg1">${esc(nx.t)}</span><span class="wd">${nx.w ? win(nx.w) : "окна нет"}</span></div>`;
      const l2 = `<div class="l2">${km}🕓 ${m ? esc(m[1] + " " + m[2]) : "—"}${chips}${t.wait && oldTxt(t.old) ? `<span class="old" title="Прежний расчёт, новый идёт">${oldTxt(t.old)}</span>` : ""}${t.error ? `<span class="mc-err"> ${esc(t.error)}</span>` : ""}</div>`;
      const l3 = nxt && !nxt.done ? `<div class="l3"><span class="n3">${NUM[k + 1] || k + 2}</span><span class="t3">${esc(nxt.t)}</span><span class="w3">${win(nxt.w)}${nxt.km != null ? (nxt.w ? " · " : "") + Math.round(nxt.km) + " км" : ""}</span></div>` : "";
      body = l1 + l2 + l3;
    }
    // v3.456: раскрытие — таймлайн: пройденные серым (приехал–уехал), текущая «сейчас», у открытых ETA · км · оценка
    const rng = (p) => { const a = p.d_arr, b = p.d_at; if (a && b) return a.slice(0, 5) === b.slice(0, 5) ? a + "–" + b.slice(6) : a + " – " + b; return a || b || ""; };
    const vt = (v) => (v.k === "bad" || v.k === "wt" ? v.txt : "");
    const rows = pts.map((p, i) => {
      const isCur = !allDone && i === k, v = p.done ? { k: "na", txt: "" } : verdict(p), e = p.arr ? "📍 " + p.arr : (p.eta || "");
      const right = p.done ? `<div class="pr dn"><span>${esc(rng(p))}</span></div>`
        : `<div class="pr"><b class="vt-${v.k}">${e ? esc(e) : "—"}</b><span>${p.km != null ? Math.round(p.km) + " км" : ""}${vt(v) ? (p.km != null ? " · " : "") + esc(vt(v)) : ""}</span></div>`;
      return `<li class="${p.done ? "d" : isCur ? "c" + (p.arr ? " here" : "") : "f"}"><span class="dot"></span><div class="pn"><b>${p.done ? "✓ " : (NUM[i] || i + 1) + " "}${esc(p.t)}</b><span>${isCur ? '<em class="now">сейчас</em>' : ""}${p.w ? "окно " + win(p.w) : ""}</span></div>${right}</li>`;
    }).join("");
    const lg = [approxEta(t) ? "≈ — ETA без учёта окон «Даты» и парома" : "", t.wk ? "56 — недельный лимит вождения кончится по пути" : "", t.out ? "аутсорс — номера нет в Mapon, ETA не считаем" : ""].filter(Boolean);
    const copy = t.ref ? `<button class="mb" data-ref="${esc(t.ref)}">📋 Реф ${esc(t.ref)}</button>` : "";
    const more = `<div class="mc-more"><ol class="tlv">${rows}</ol>${lg.length ? `<div class="lg">${lg.join(" · ")}</div>` : ""}${t.trailer ? `<div class="mc-com"><b>Прицеп</b> ${esc(t.trailer)}</div>` : ""}${t.comment ? `<div class="cmt">💬 ${esc(t.comment)}</div>` : ""}${copy ? `<div class="mc-act">${copy}</div>` : ""}</div>`;
    const lk = loKind(t);
    return `<div class="mc${lk ? " lo-" + lk : ""}${openIds.has(t.id) ? " open" : ""}${t.wait ? " wait" : ""}" data-id="${esc(t.id)}">${band}<div class="mc-top">${tile}<div class="mc-main${!allDone && nx.arr ? " here" : ""}">${body}</div></div>${more}</div>`;
  }

  function showTime(txt, cls) {
    cntEl.querySelector("i").textContent = txt;
    cntEl.querySelector("i").className = cls || "";
  }
  function render(d, isStale) {
    stale = !!isStale;
    cur = d;
    hdr.querySelectorAll("[data-all]").forEach((b) => b.classList.toggle("on", (b.dataset.all === "1") === showAll));
    hdr.querySelectorAll("[data-lo]").forEach((b) => b.classList.toggle("on", b.dataset.lo === loF));
    hdr.querySelectorAll("[data-day]").forEach((b) => b.classList.toggle("on", days.includes(+b.dataset.day)));
    clBox.hidden = !lettersOn();
    hdr.querySelectorAll("[data-cl]").forEach((b) => b.classList.toggle("on", clF.includes(b.dataset.cl)));
    const v = view(d.trips);
    list.innerHTML = v.length ? v.map(card).join("") : '<p class="m-empty">Трипов нет</p>';
    cntEl.querySelector("b").textContent = v.length === d.trips.length ? String(v.length) : v.length + " из " + d.trips.length;   // «11/12» читали как дату
    const t = new Date(d.at || Date.now());
    const hm = String(t.getHours()).padStart(2, "0") + ":" + String(t.getMinutes()).padStart(2, "0");
    const wait = !stale && d.wait ? d.trips.length - d.wait + " из " + d.trips.length : "";
    showTime(offline ? "нет связи" : wait ? "⏳ " + wait : hm, offline || stale || wait ? "stale" : "");
    cntEl.title = "Показано трипов: " + v.length + " из " + d.trips.length + "; " + (wait ? "считаю: готово " + wait : stale ? "из памяти телефона, обновление идёт" : "обновлено " + hm);
  }

  // v3.455: цвета диспетчеров из листа «Диспетчеры» (как на десктопе) и мой тег — для шапки карточки и кнопок B G K
  async function loadDisp() {
    try {
      const r = await fetch("/api/dispatchers", { credentials: "same-origin" });
      const d = await r.json();
      if (!d || !d.ok || !Array.isArray(d.dispatchers)) return;
      const col = {};
      d.dispatchers.forEach((x) => { if (x.tag && x.color) col[x.tag] = x.color; });
      const me = String(d.user || "").toLowerCase();
      const mine = d.dispatchers.find((x) => String(x.email || "").toLowerCase() === me);
      Object.assign(dispCol, col);
      myTag = mine ? mine.tag || "" : "";
      try { localStorage.setItem(KEY + "_disp", JSON.stringify({ col, me: myTag })); } catch (e) { /* ignore */ }
      if (cur) render(cur, stale);
    } catch (e) { /* остаются запасные цвета */ }
  }

  // карточка ещё считается (wait): если такая же уже на экране — оставляем прежние цифры, пока не придут новые
  const ptsKey = (t) => t.unit + "|" + (t.pts || []).map((p) => p.t).join("|");
  function keepOld(trips) {
    const old = new Map(((cur && cur.trips) || []).map((t) => [t.id, t]));
    return trips.map((t) => {
      const o = t.wait ? old.get(t.id) : null;
      if (!o || ptsKey(o) !== ptsKey(t) || (o.wait && !o.old)) return t;
      const at = o.old || cur.at || 0;         // на какое время цифры на экране
      return (t.old || 0) > at ? t : Object.assign({}, o, { wait: true, old: at });
    });
  }

  // сервер отдаёт готовое по частям (?part=сек): карточки видны сразу, расчёты приходят по мере готовности
  const PART_GAP_MS = 300, PART_MAX_MS = 120000;
  let abort = null;   // переключили «Мои / Все» — прошлый запрос не ждём
  async function load() {
    if (busy) return;
    busy = true; refBtn.classList.add("spin");
    const all = showAll, t0 = Date.now();
    try {
      for (let n = 0; ; n++) {
        abort = new AbortController();
        const r = await fetch("/api/m/trips?part=" + (n ? "1.5" : "0.2") + (all ? "&all=1" : ""), { credentials: "same-origin", signal: abort.signal });
        const d = await r.json();
        if (all !== showAll) break;   // пока ждали, переключили «Мои / Все» — ответ не от этого списка
        if (!d.ok) throw new Error(d.error || "ошибка");
        d.at = Date.now();
        offline = false;
        d.trips = keepOld(d.trips);
        render(d, false);
        if (!d.wait) {
          try { localStorage.setItem(KEY + (all ? "_a" : "_m"), JSON.stringify(d)); } catch (e) { /* ignore */ }
          break;
        }
        if (document.hidden || Date.now() - t0 > PART_MAX_MS) break;
        await new Promise((ok) => setTimeout(ok, PART_GAP_MS));
        if (all !== showAll) break;
      }
    } catch (e) {
      if (all === showAll) {
        offline = true;
        showTime("нет связи", "stale");
      }
    } finally { busy = false; refBtn.classList.remove("spin"); }
    if (all !== showAll) load();
  }

  // мгновенно — последний снимок, потом свежие данные
  function renderSaved() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY + (showAll ? "_a" : "_m")) || "null");
      if (s && s.trips) { render(s, true); return true; }
    } catch (e) { /* ignore */ }
    return false;
  }
  renderSaved();

  list.addEventListener("click", (ev) => {
    if (ev.target.closest("a")) return;
    const cb = ev.target.closest("[data-ref]");
    if (cb) {   // v3.456: «Реф» — копирование номера
      const o = cb.textContent;
      try { navigator.clipboard.writeText(cb.dataset.ref); cb.textContent = "✓ Скопировано"; } catch (e) { cb.textContent = "Не вышло"; }
      setTimeout(() => { cb.textContent = o; }, 1200);
      return;
    }
    if (ev.target.closest(".mc-more")) return;   // внутри раскрытого блока тап карточку не сворачивает
    const c = ev.target.closest(".mc");
    if (!c) return;
    const id = c.dataset.id;
    c.classList.toggle("open");
    if (c.classList.contains("open")) openIds.add(id); else openIds.delete(id);
  });
  refBtn.addEventListener("click", load);
  qEl.addEventListener("input", () => { q = qEl.value.trim(); if (cur) render(cur, stale); });
  hdr.addEventListener("click", (ev) => {
    const b = ev.target.closest("button");
    if (!b || b === refBtn) return;
    const save = (k, v) => { try { localStorage.setItem(KEY + k, v); } catch (e) { /* ignore */ } };
    if (b.dataset.all != null) {
      const a = b.dataset.all === "1";
      if (a === showAll) return;
      showAll = a; save("_all", a ? "1" : "0");
      if (!renderSaved()) {
        hdr.querySelectorAll("[data-all]").forEach((x) => x.classList.toggle("on", x === b));
        list.innerHTML = '<p class="m-empty">Загрузка…</p>';
      }
      if (busy && abort) abort.abort(); else load();   // прерванный load сам начнёт заново
      return;
    }
    if (!cur) return;
    if (b.dataset.lo) { loF = b.dataset.lo; save("_lo", loF); }
    if (b.dataset.day) { const n = +b.dataset.day; days = days.includes(n) ? days.filter((x) => x !== n) : days.concat(n); save("_days", JSON.stringify(days)); }
    if (b.dataset.cl) { const l = b.dataset.cl; clF = clF.includes(l) ? clF.filter((x) => x !== l) : clF.concat(l); save("_cl", JSON.stringify(clF)); }
    render(cur, stale);
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) load(); });
  setInterval(() => { if (!document.hidden) load(); }, POLL_MS);
  loadDisp();
  load();
})();
// v3.317: PWA — service worker (оболочка без сети)
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw-m.js", { scope: "/m" }).catch(() => { /* не критично */ });
