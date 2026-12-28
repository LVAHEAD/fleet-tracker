/* v3.495: вкладка «Архив трипов» — завершённые трипы: список с фильтрами, карточка справа, путь на карте.
   Данные: /api/fleet/archive?since= (список за период), /api/fleet/hist?id=&track=1 (хронология и путь — при открытии карточки).
   Набор и порядок столбцов, свёрнутые блоки карточки — в браузере, у каждого свои. Карта Google одна на вкладку (один платный показ):
   её div переезжает из карточки в карточку. */
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const tabBtn = document.querySelector('.main-tab-btn[data-tab="archive"]');
  if (!tabBtn || !$("tab-archive")) return;
  const E = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
  const N = ["", "①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨", "⑩", "⑪", "⑫", "⑬", "⑭", "⑮", "⑯", "⑰", "⑱", "⑲", "⑳"];
  const WD = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"], DAY = 864e5, PAGE = 100;
  const KN = { D: "езда", P: "короткая стоянка", B: "перерыв", S: "на точке", R: "суточный отдых", W: "недельный отдых" };
  const LEG = ["#2f6fd6", "#d6452f", "#7b3fb5", "#0b8a7a", "#b8860b"];   // линии по тягачам
  const FT = new Intl.DateTimeFormat("ru", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  const FD = new Intl.DateTimeFormat("sv", { timeZone: "Europe/Berlin" });
  const ft = (ms) => FT.format(ms).replace(".", "/").replace(",", ""), iso = (ms) => FD.format(ms);
  const hm = (s) => { const m = Math.round(s / 60); return Math.floor(m / 60) + ":" + String(m % 60).padStart(2, "0"); };
  const dhm = (ms) => {
    const m = Math.round(ms / 6e4), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60);
    return (d ? d + "д " : "") + (d || h ? h + "ч " : "") + String(m % 60).padStart(2, "0") + "м";
  };
  const km = (v) => Math.round(v).toLocaleString("ru");
  const get = (k, def) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? def : v; } catch (e) { return def; } };
  const put = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* без хранилища — до перезагрузки */ } };
  const no = '<span class="ar-mut">—</span>';
  const disp = (e) => (typeof dispEntry === "function" && dispEntry(e)) || null;
  const tag = (t) => { const d = disp(t.disp); return d ? `<span class="ar-tg" style="background:${E(d.color)}">${E(d.tag)}</span>` : (t.disp ? `<span title="${E(t.disp)}">${E(t.disp.split("@")[0])}</span>` : no); };

  // T — загруженные трипы, свежие сверху, без пропусков: всё, что завершено с low; full — загружен весь архив
  let T = [], low = Infinity, full = false, loadedAt = 0, seq = 0, curHist = null;
  const hist = new Map();
  const st = { q: "", cl: "", per: 31, d1: "", d2: "", dsp: "", swp: false, nd: false, s: "at", up: false, n: PAGE, id: null, cols: null };

  // ---------- столбцы ----------
  const tv = (t, k) => (t.tot ? t.tot[k] || 0 : -1), tm = (t, k) => (t.tot ? hm(t.tot[k] || 0) : no), has = (k) => st.cols.includes(k);
  const dur = (t) => (t.tot ? t.to - t.from : -1), perDay = (t) => (t.tot ? t.tot.km / Math.max(dur(t) / DAY, .25) : -1);
  const cmt = (t) => [t.com].concat(t.pts.map((p) => p.com)).filter(Boolean).join(" · ");
  const cnt = (t, k) => t.pts.filter((p) => !p.swap && p.lo === k).length;
  const trk = (t) => { const o = []; t.pts.forEach((p) => (p.swap || []).forEach((x) => { if (x && !o.includes(x)) o.push(x); })); return o; };
  // цепочка тягачей неполная: прицеп был не с тягачом трипа (apart), в точке стоял не он (far) или между перецепами дыра (chain)
  const inc = (t) => (t.apart && t.apart.km ? "прицеп был без тягача трипа, до " + km(t.apart.km) + " км" : t.far && t.far.length ? "в точке " + t.far.map((f) => N[f[0]] || f[0]).join(", ") + " тягача трипа не было" : t.flags.includes("chain") ? "между перецепами не хватает смены тягача" : "");
  const mini = (t) => {
    const w = ["D", "B", "S", "R"].reduce((a, k) => a + (t.tot[k] || 0), 0) || 1;
    return `<span class="ar-mini" title="езда ${hm(t.tot.D)} · перерывы ${hm(t.tot.B)} · на точках ${hm(t.tot.S)} · отдых ${hm(t.tot.R)}">` +
      ["D", "B", "S", "R"].map((k) => `<i class="ar-k${k}" style="width:${(t.tot[k] || 0) / w * 100}%"></i>`).join("") + "</span>";
  };
  // h — заголовок, tt — подсказка, k — класс ячейки, g — по чему сортируем, c — содержимое
  const C = {
    dsp: { h: "Дисп.", g: (t) => (disp(t.disp) || { tag: t.disp }).tag, c: tag },
    at: { h: "Завершён", k: "nw", g: (t) => t.at, c: (t) => ft(t.at) },
    unit: { h: "Машина", k: "nw", g: (t) => t.unit, c: (t) => `<b>${E(t.unit) || "—"}</b>${t.team && !has("team") ? ' <span title="экипаж">👥</span>' : ""}${trk(t).length && !has("trk") ? ' <span title="был перецеп">⇄</span>' : ""}${inc(t) ? ` <span class="ar-inc" title="Цепочка неполная: ${inc(t)}">неполная</span>` : ""}${has("trl") ? "" : `<br><small>${E(t.trl)}</small>`}` },
    docs: { h: "Док.", tt: "Документы трипа; «—» — завершён до появления документов", k: "nw", g: (t) => (t.docs == null ? -1 : t.docs), c: (t) => (t.docs ? `<span class="td-p">DOCS</span> <small>${t.docs}</small>` : t.docs === 0 ? '<span class="td-p no">No DOCS</span>' : no) },
    cl: { h: "Клиент", g: (t) => t.cl.toLowerCase(), c: (t) => (E(t.cl) || no) + (has("ref") ? "" : `<br><small>${E(t.ref)}</small>`) },
    from: { h: "Начало", tt: "✓ первой точки", k: "nw", g: (t) => t.from || 0, c: (t) => (t.tot ? ft(t.from) : no) },
    lc: { h: "Загр.", tt: "Код зоны первой загрузки", k: "nw", g: (t) => t.lc, c: (t) => (t.lc ? `<span class="ar-cd">${E(t.lc)}</span>` : no) },
    pn: { h: "Точки", k: "way", g: (t) => t.pts.length, c: (t) => {
      const p = t.pts, way = p.map((x) => x.t).join(" → ");
      return `<span title="${E(way)}">${p.length ? E(p[0].t) : no}${p.length > 1 ? " → " + E(p[p.length - 1].t) : ""}${p.length > 2 ? ` <small>+${p.length - 2}</small>` : ""}</span>`; } },
    uc: { h: "Выгр.", tt: "Код зоны последней выгрузки", k: "nw", g: (t) => t.uc, c: (t) => (t.uc ? `<span class="ar-cd o">${E(t.uc)}</span>` : no) },
    to: { h: "Конец", tt: "✓ последней точки", k: "nw", g: (t) => t.to || 0, c: (t) => (t.tot ? ft(t.to) : no) },
    dur: { h: "В пути", k: "n", g: dur, c: (t) => (t.tot ? dhm(dur(t)) : no) },
    km: { h: "Км", k: "n", g: (t) => tv(t, "km"), c: (t) => (t.tot ? km(t.tot.km) : no) },
    D: { h: "Езда / отдых", k: "nw", g: (t) => tv(t, "D"), c: (t) => (t.tot ? `${hm(t.tot.D)} / ${hm(t.tot.R)}${mini(t)}` : '<span class="ar-mut">нет хронологии</span>') },
    trl: { h: "Прицеп", k: "nw", g: (t) => t.trl, c: (t) => E(t.trl) || no },
    ref: { h: "Референс", g: (t) => t.ref, c: (t) => E(t.ref) || no },
    plan: { h: "План выгрузки", k: "nw", g: (t) => (t.pts[t.pts.length - 1] || {}).plan || "", c: (t) => E((t.pts[t.pts.length - 1] || {}).plan) || no },
    lo: { h: "Погр. / выгр.", k: "n", g: (t) => t.pts.length, c: (t) => cnt(t, "L") + " / " + cnt(t, "O") },
    dr: { h: "Езда", k: "n", g: (t) => tv(t, "D"), c: (t) => tm(t, "D") },
    rs: { h: "Отдых", k: "n", g: (t) => tv(t, "R"), c: (t) => tm(t, "R") },
    sp: { h: "На точках", k: "n", g: (t) => tv(t, "S"), c: (t) => tm(t, "S") },
    br: { h: "Перерывы", k: "n", g: (t) => tv(t, "B"), c: (t) => tm(t, "B") },
    kd: { h: "Км / сутки", k: "n", g: perDay, c: (t) => (t.tot ? km(perDay(t)) : no) },
    trk: { h: "Тягачи", g: (t) => trk(t).length, c: (t) => trk(t).map(E).join(" → ") || no },
    team: { h: "Экипаж", g: (t) => (t.team ? 1 : 0), c: (t) => (t.team ? "экипаж" : "соло") },
    com: { h: "Комментарий", k: "cm", g: cmt, c: (t) => { const x = cmt(t); return x ? `<span title="${E(x)}">${E(x)}</span>` : no; } },
  };
  const DEF = ["dsp", "at", "unit", "docs", "cl", "from", "lc", "pn", "uc", "to", "dur", "km", "D"];
  const saved = get("archive_cols", null);
  st.cols = Array.isArray(saved) ? saved.filter((k) => C[k]) : [];
  // v3.502: у кого набор столбцов свой — новый «Док.» один раз добавляем сами; убрали — не возвращаем
  if (st.cols.length && !st.cols.includes("docs") && !get("archive_cols_docs", 0)) { st.cols.splice(st.cols.indexOf("unit") + 1 || st.cols.length, 0, "docs"); put("archive_cols", st.cols); }
  put("archive_cols_docs", 1);
  if (!st.cols.length) st.cols = DEF.slice();
  function setCols(c) {
    if (c.length) {
      st.cols = c;
      if (!has(st.s)) { st.s = has("at") ? "at" : c[0]; st.up = false; }
      put("archive_cols", c);
      table();
    }
    picker();
  }
  function picker() {
    const row = (k) => `<label><input type="checkbox" data-c="${k}"${has(k) ? " checked" : ""}>${C[k].h}</label>`;
    $("ar-cp").innerHTML = "<h4>В таблице (порядок — потянуть за заголовок)</h4>" + st.cols.map(row).join("") +
      "<h4>Можно добавить</h4>" + Object.keys(C).filter((k) => !has(k)).map(row).join("") + '<p><button type="button" class="ar-btn" data-def>Вернуть как было</button></p>';
  }

  // ---------- загрузка и фильтры ----------
  // «Все» (период не задан) дальше загруженного сами не читаем — по 100 кнопкой «Подгрузить ещё»; задано только «по» — месяц до этой даты, дальше тоже кнопкой
  // свой календарь вместо браузерного: неделя всегда с понедельника, дата — «дд.мм.гггг», ISO — в data-iso
  const ru = (v) => (v ? v.split("-").reverse().join(".") : "");
  function dateField(el) {
    let pop = null, y = 0, m = 0;
    const close = () => { if (pop) { pop.remove(); pop = null; document.removeEventListener("mousedown", out, true); } };
    const out = (e) => { if (e.target !== el && !pop.contains(e.target)) close(); };
    const set = (v) => { el.dataset.iso = v; el.value = ru(v); close(); el.dispatchEvent(new CustomEvent("picked")); };
    const draw = () => {
      const off = (new Date(y, m, 1).getDay() + 6) % 7, days = new Date(y, m + 1, 0).getDate();
      let c = '<span class="sf-c sf-e"></span>'.repeat(off);
      for (let d = 1; d <= days; d++) {
        const k = iso(new Date(y, m, d, 12).getTime());
        c += `<button type="button" class="sf-c${k === el.dataset.iso ? " sf-on" : ""}${k === iso(Date.now()) ? " sf-today" : ""}" data-k="${k}"><b>${d}</b></button>`;
      }
      const title = new Date(y, m, 1).toLocaleString("ru-RU", { month: "long" });
      pop.innerHTML = `<div class="sf-head"><button type="button" class="sf-nav" data-m="-1">‹</button><span class="sf-title">${title[0].toUpperCase() + title.slice(1)} ${y}</span><button type="button" class="sf-nav" data-m="1">›</button></div>`
        + `<div class="sf-wd">${["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"].map((w) => `<span>${w}</span>`).join("")}</div><div class="sf-grid">${c}</div>`
        + `<div class="sf-foot"><button type="button" class="sf-today-btn" data-k="${iso(Date.now())}">Сегодня</button><button type="button" class="sf-reset" data-k="">Очистить</button></div>`;
    };
    el.addEventListener("click", () => {
      if (pop) return;
      const b = el.dataset.iso ? new Date(el.dataset.iso + "T12:00") : new Date();
      y = b.getFullYear(); m = b.getMonth();
      pop = document.createElement("div"); pop.className = "slot-flt-pop"; document.body.appendChild(pop); draw();
      const r = el.getBoundingClientRect();
      pop.style.left = Math.max(8, Math.min(r.left, window.innerWidth - pop.offsetWidth - 8)) + "px";
      pop.style.top = r.bottom + 4 + "px";
      pop.addEventListener("click", (e) => {
        e.stopPropagation();
        const t = e.target.closest("button");
        if (!t) return;
        if (t.dataset.m) { const d = new Date(y, m + Number(t.dataset.m), 1); y = d.getFullYear(); m = d.getMonth(); draw(); }
        else set(t.dataset.k);
      });
      document.addEventListener("mousedown", out, true);
    });
    el.addEventListener("keydown", (e) => { if (e.key === "Escape" || e.key === "Tab") close(); });
    el.addEventListener("change", () => {          // набрали руками: дд.мм или дд.мм.гггг
      const x = /^\s*(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?\s*$/.exec(el.value);
      const d = x && new Date(+(x[3] || new Date().getFullYear()), x[2] - 1, +x[1], 12);
      if (d && d.getDate() === +x[1]) set(iso(d.getTime()));
      else if (!el.value.trim()) set("");
      else el.value = ru(el.dataset.iso);
    });
  }
  const allMode = () => !st.per && !st.d1;
  const wantSince = () => (st.d1 ? new Date(st.d1 + "T00:00").getTime() - DAY : st.d2 ? new Date(st.d2 + "T00:00").getTime() - 31 * DAY
    : st.per ? Date.now() - (st.per + 1) * DAY : Math.min(low, Date.now() - 32 * DAY));
  const api = async (q) => {
    const d = await fetch("/api/fleet/archive?" + q).then((r) => r.json());
    if (!d.ok) throw new Error(d.error || "нет ответа");
    d.rows.forEach((t) => {
      t.day = iso(t.at);
      t.hay = [t.unit, t.trl, t.cl, t.ref, t.lc, t.uc].concat(t.pts.map((p) => p.t + (p.swap ? " " + p.swap.join(" ") : ""))).join(" ").toLowerCase();
    });
    return d;
  };
  async function load() {
    const want = full ? 0 : Math.min(low, wantSince()), older = !full && want < low;
    if (!older && Date.now() - loadedAt < 3e5) return;
    // старое уже есть — обновляем только последний месяц: давние трипы не меняются
    const since = older ? want : Math.max(want, Date.now() - 32 * DAY), my = ++seq;
    $("ar-sum").textContent = "Загружаю трипы…";
    try {
      const d = await api("since=" + Math.max(0, Math.round(since)));
      if (my !== seq) return;
      T = d.rows.concat(T.filter((t) => t.at < since));
      low = Math.min(low, since); loadedAt = Date.now();
      ui(); table();
    } catch (e) {
      if (my === seq) $("ar-sum").textContent = "Не удалось загрузить архив: " + e.message;
    }
  }
  // «Все»: следующие 100 (или весь остаток — для поиска по всему архиву)
  async function older(rest) {
    const my = ++seq, m = $("ar-more"), w = $("ar-whole");
    m.disabled = w.disabled = true;
    (rest ? w : m).textContent = "Загружаю…";
    try {
      do {
        const n = rest ? 1000 : PAGE, d = await api(`before=${Math.round(low)}&limit=${n}`);
        if (my !== seq) return;
        const has = new Set(T.map((t) => t.id)), add = d.rows.filter((t) => !has.has(t.id));   // граница включительно — повторы отсеиваем
        T = T.concat(add);
        full = !d.more || !add.length;
        low = full ? 0 : d.rows[d.rows.length - 1].at;
        st.n += PAGE;
      } while (rest && !full);
      ui(); table();
    } catch (e) {
      if (my === seq) { table(); $("ar-sum").textContent = "Не удалось загрузить архив: " + e.message; }
    } finally { m.disabled = w.disabled = false; }
  }
  function list() {
    const q = st.q.toLowerCase().trim(), a = st.d1 || (st.per && !st.d2 ? iso(Date.now() - st.per * DAY) : ""), b = st.d2, g = C[st.s].g;
    return T.filter((t) => (!st.cl || t.cl.toLowerCase() === st.cl) && (!st.dsp || (disp(t.disp) || {}).tag === st.dsp) &&
      (!st.swp || trk(t).length) && (!st.nd || t.docs === 0) && (!a || t.day >= a) && (!b || t.day <= b) && (!q || t.hay.includes(q)))
      .sort((x, y) => { const i = g(x), j = g(y); return (i < j ? -1 : i > j ? 1 : 0) * (st.up ? 1 : -1) || y.at - x.at; });
  }
  function ui() {
    $("ar-per").innerHTML = [[7, "7 дн"], [14, "14 дн"], [31, "31 дн"], [0, "Все"]].map((p) => `<button type="button" class="ar-btn${!st.d1 && !st.d2 && st.per === p[0] ? " on" : ""}" data-p="${p[0]}">${p[1]}</button>`).join("");
    const ds = new Map();
    T.forEach((t) => { const d = disp(t.disp); if (d) ds.set(d.tag, d.color); });
    $("ar-dsp").innerHTML = [...ds].sort().map(([k, c]) => `<button type="button" class="ar-dc${st.dsp === k ? " on" : ""}" data-d="${E(k)}" aria-pressed="${st.dsp === k}" style="border-left-color:${E(c)}">${E(k)}</button>`).join("");
    const cs = {};
    T.forEach((t) => { if (t.cl) { const k = t.cl.toLowerCase(); (cs[k] = cs[k] || [t.cl, 0])[1]++; } });   // GreenFood и Greenfood — один клиент
    if (st.cl && !cs[st.cl]) cs[st.cl] = [st.cl, 0];
    $("ar-cl").innerHTML = '<option value="">Все клиенты</option>' + Object.entries(cs).sort((a, b) => b[1][1] - a[1][1]).map(([k, v]) => `<option value="${E(k)}">${E(v[0])} (${v[1]})</option>`).join("");
    $("ar-cl").value = st.cl;
    $("ar-swp").classList.toggle("on", st.swp);
    $("ar-nd").classList.toggle("on", st.nd);
    ["d1", "d2"].forEach((k) => { $("ar-" + k).dataset.iso = st[k]; $("ar-" + k).value = ru(st[k]); });
    if ($("ar-q").value !== st.q) $("ar-q").value = st.q;
  }
  function table() {
    const r = list(), w = r.filter((t) => t.tot), sk = w.reduce((s, t) => s + t.tot.km, 0);
    const part = allMode() && !full, flt = !!(st.q.trim() || st.cl || st.dsp || st.swp || st.nd || st.d2);
    $("ar-sum").innerHTML = (part ? `Загружено последних: <b>${T.length}</b> · ` : "") + `${part && flt ? "Найдено среди них" : "Трипов"}: <b>${r.length}</b> · с хронологией: <b>${w.length}</b>` +
      (w.length ? ` · <b>${km(sk)}</b> км · в среднем ${km(sk / w.length)} км и ${dhm(w.reduce((s, t) => s + dur(t), 0) / w.length)} на трип` : "");
    const nd = T.filter((t) => t.docs === 0).length;
    $("ar-nd").textContent = "No DOCS" + (nd ? ` (${nd})` : "");
    $("ar-hd").innerHTML = "<tr>" + st.cols.map((k) => `<th data-s="${k}" class="${C[k].k === "n" ? "n" : ""}${st.s === k ? " s" : ""}" title="${C[k].tt ? C[k].tt + ". " : ""}Клик — сортировка, потянуть — переставить">${C[k].h}${st.s === k ? (st.up ? " ▲" : " ▼") : ""}</th>`).join("") + "</tr>";
    $("ar-tb").innerHTML = r.slice(0, st.n).map((t) => `<tr class="ar-r${t.id === st.id ? " on" : ""}" data-id="${E(t.id)}" tabindex="0">${st.cols.map((k) => `<td class="${C[k].k || ""}">${C[k].c(t)}</td>`).join("")}</tr>`).join("") ||
      `<tr><td colspan="${st.cols.length}" class="ar-mut">Ничего не найдено. Измените фильтры или период.</td></tr>`;
    const m = $("ar-more");
    const rest = r.length - st.n;
    m.hidden = rest <= 0 && !part;
    m.textContent = rest > 0 ? `Показать ещё ${Math.min(PAGE, rest)} из ${rest}` : `Подгрузить ещё ${PAGE}`;
    const wh = $("ar-whole");
    wh.hidden = !(part && flt);
    wh.textContent = "Искать во всём архиве";
  }
  const go = (o) => { Object.assign(st, o, { n: PAGE }); ui(); table(); load(); };

  // ---------- карточка ----------
  let closed = get("archive_closed", {}) || {};
  const blk = (k, h, sub, body) => `<details data-b="${k}"${closed[k] ? "" : " open"}><summary>${h}<small>${sub}</small></summary>${body}</details>`;
  const ts = (s) => new Date(2026, +s.slice(3, 5) - 1, +s.slice(0, 2), +s.slice(6, 8), +s.slice(9, 11)).getTime();
  const stay = (p) => { if (!p.a || !p.d || p.click) return 0; const v = ts(p.d) - ts(p.a); return v < -300 * DAY ? v + 365 * DAY : v; };
  async function open(id) {
    st.id = id; curHist = null;
    document.querySelectorAll("#ar-tb .ar-r").forEach((r) => r.classList.toggle("on", r.dataset.id === id));
    const t = T.find((x) => x.id === id);
    mapOff();
    $("ar-lay").classList.toggle("open", !!t);
    $("ar-card").hidden = !t;
    if (!t) { $("ar-card").innerHTML = ""; return; }
    let h = hist.get(id) || null, err = "";
    if (h && h.prelim) h = null;      // предварительную перезапрашиваем: могла появиться окончательная
    card(t, h, t.state !== "none" && !h ? "Загружаю хронологию…" : "");
    $("ar-card").scrollTop = 0;
    if (t.state === "none" || h) return;
    try {
      const d = await fetch("/api/fleet/hist?track=1&id=" + encodeURIComponent(id)).then((r) => r.json());
      if (!d.ok) throw new Error(d.error || "нет ответа");
      h = d;
      if (hist.size > 60) hist.clear();
      hist.set(id, h);
    } catch (e) { if (t.state === "ok") err = "Не удалось загрузить хронологию: " + e.message; }
    if (st.id === id) card(t, h, err);
  }
  function card(t, d, msg) {
    const h = d && d.hist, W = [];
    curHist = h || null;
    const pre = !!(d && d.prelim), own = t;      // own — сама запись списка (значок документов пишем в неё)
    if (pre) {
      t = Object.assign({}, t, { tot: h.tot, from: h.from, to: h.to });
      W.push("Предварительная хронология: по данным Mapon на сейчас. Окончательная соберётся примерно через 6 часов после завершения.");
    }
    if (t.flags.includes("cut")) W.push("Начало трипа было старше 31 суток: Mapon его уже не отдал, история неполная.");
    if (t.flags.includes("chain")) W.push("Цепочка неполная: между перецепами не хватает смены тягача.");
    if (t.apart && t.apart.km) {
      W.push(`Цепочка неполная: прицеп ${t.trl} был не с тягачом трипа с ${ft(t.apart.from)} по ${ft(t.apart.to)} (до ${km(t.apart.km)} км). Груз там вёз другой тягач, смену не отметили или отметили не в то время. Прицеп прошёл ${km(t.apart.tkm)} км, а км, езда и путь ниже — по тягачу.`);
    }
    if (t.far && t.far.length) {
      W.push("Цепочка неполная: " + t.far.map((f) => `в ${N[f[0]] || f[0]} ${(t.pts.find((p) => p.n === f[0]) || { t: "" }).t} — ${km(f[1])} км`).join(", ") +
        " до тягача трипа. Груз там вёз другой тягач, смену не отметили: км, езда и путь могут быть не по этому грузу.");
    }
    if (t.flags.includes("created")) W.push("Пройдена одна точка: история начинается с момента, когда завели трип.");
    if (t.state !== "ok" && !pre) W.push(t.state === "none" ? "Хронологии нет: Mapon не отдал данных по этой машине." : Date.now() - t.at < 2 * DAY ? "Хронология появится примерно через 6 часов после завершения." : "Хронологии нет: трип завершён раньше, чем мы начали её хранить.");
    if (msg) W.push(msg);
    let s = `<div class="ar-ch"><h2>${E(t.unit) || "—"}${t.trl ? " · " + E(t.trl) : ""}</h2><button type="button" class="ar-x" data-x title="Закрыть">×</button></div>` +
      `<div class="ar-meta">${[E(t.cl), E(t.ref)].filter(Boolean).join(" · ") || "без клиента"} · ${tag(t)}${t.team ? " · экипаж" : ""}<br><span class="ar-mut">Завершён ${ft(t.at)}${t.tot ? ` · в пути ${ft(t.from)} – ${ft(t.to)} (${dhm(dur(t))})` : ""}</span></div>` +
      W.map((x) => `<p class="ar-warn">${E(x)}</p>`).join("");
    if (t.tot) {
      const x = t.tot, w = x.D + x.B + x.S + x.R || 1;
      s += `<div class="ar-tot"><div><b>${km(x.km)}</b>км</div><div><b>${hm(x.D)}</b>езда</div><div><b>${hm(x.R)}</b>отдых</div><div><b>${hm(x.S)}</b>на точках</div><div><b>${hm(x.B)}</b>перерывы</div></div>` +
        `<div class="ar-bar">${["D", "R", "S", "B"].map((k) => `<i class="ar-k${k}" style="width:${x[k] / w * 100}%"></i>`).join("")}</div>`;
    }
    s += blk("docs", `<span>Документы (<span id="ar-dn">${t.docs || 0}</span>)</span><span class="ar-dh"></span>`, "", '<div class="ar-docs" id="ar-docs"></div>');
    const markAt = (n) => { const m = h && h.marks.find((y) => y.n === n); return m ? ft(m.ts) : '<span class="ar-mut">без времени</span>'; };
    s += blk("pts", `Точки (${t.pts.length})`, t.pts.length ? E(t.pts[0].t) + (t.pts.length > 1 ? " → " + E(t.pts[t.pts.length - 1].t) : "") : "", t.pts.map((p) => {
      const sv = stay(p), clk = p.click && !p.swap;
      const when = p.swap ? markAt(p.n) : p.d ? (p.a && !clk ? E(p.a) + " – " + E(p.a.slice(0, 5) === p.d.slice(0, 5) ? p.d.slice(6) : p.d) : E(p.d)) : markAt(p.n);
      const sub = [p.plan && "план " + E(p.plan), sv > 0 && "стояли " + hm(sv / 1000), clk && "✓ нажата руками: время нажатия", E(p.com)].filter(Boolean).join(" · ");
      return `<div class="ar-pt${clk ? " click" : ""}" data-n="${p.n}"><span class="c">${N[p.n] || p.n}</span><span class="ar-lo ${p.swap ? "" : E(p.lo)}">${p.swap ? "⇄" : E(p.lo)}</span>` +
        `<span>${p.swap ? `Перецеп ${E(p.swap[0])} → ${E(p.swap[1])}` : E(p.t)}</span><span class="t">${when}</span>${sub ? `<span class="w">${sub}</span>` : ""}</div>`;
    }).join(""));
    if (h) {
      const legs = h.legs || [], drawn = (d.track || []).some((g) => g.segs.length);
      s += blk("map", "История движения по карте", `${km(h.tot.km)} км`, !drawn ? '<p class="ar-sm">Пути нет: Mapon хранит его 31 сутки, к началу записи он уже был стёрт.</p>' :
        `<div class="ar-mw" id="ar-mw"><div class="ar-gm" id="ar-gm-slot"></div><div class="ar-pl"><button type="button" class="ar-btn" data-play title="Проиграть">▶</button><input type="range" min="0" max="1000" value="0" aria-label="Время трипа"><span></span><button type="button" class="ar-btn" data-fit title="Весь путь">◻</button><button type="button" class="ar-btn" data-big title="Крупно">⤢</button></div><div class="ar-now"></div>` +
        (legs.length > 1 ? `<div class="ar-lg">${legs.map((g, i) => `<span><i style="background:${LEG[i % LEG.length]}"></i>${E(g.unit)}</span>`).join("")}</div>` : "") + "</div>");
      s += blk("hist", "История трипа", `езда ${hm(h.tot.D)} · отдых ${hm(h.tot.R)} · ${km(h.tot.km)} км`, h.days.map((y) => dayHtml(y, h, t)).join("") +
        `<div class="ar-lg">${["D", "B", "S", "R", "W", "P"].map((k) => `<span><i class="ar-k${k}"></i>${KN[k]}</span>`).join("")}</div>`);
      if (legs.length) s += blk("trk", `По тягачам (${legs.length})`, legs.map((g) => E(g.unit)).join(" → "), legs.map((g) => `<div class="ar-sm"><b>${E(g.unit)}</b> ${ft(g.from)} – ${ft(g.to)}: ${g.empty ? "нет данных Mapon" : `езда ${hm(g.tot.D)} · отдых ${hm(g.tot.R)} · ${km(g.tot.km)} км`}</div>`).join(""));
    }
    if (t.com) s += blk("com", "Комментарий", E(t.com.split("\n")[0]), `<div class="ar-note">${E(t.com)}</div>`);
    if (t.can) s += '<div class="ar-foot"><button type="button" class="ar-btn" data-back title="Трип вернётся во Флот, хронология запишется заново после нового завершения">↩ вернуть во Флот</button> <span class="ar-sm" id="ar-err"></span></div>';
    mapOff();
    $("ar-card").innerHTML = s;
    window.tripDocs.mount($("ar-docs"), own, (n) => { own.docs = n; if ($("ar-dn")) $("ar-dn").textContent = n; table(); });
    if (h) mapOn(t, d);
  }
  function dayHtml(d, h, t) {
    const len = d.t1 - d.t0, pc = (ms) => ((ms - d.t0) / len * 100).toFixed(2) + "%", dt = new Date(d.d + "T12:00"), legs = h.legs || [];
    const seg = d.segs.map((g) => `<i class="ar-k${E(g[2])}" style="left:${pc(g[0])};width:${((g[1] - g[0]) / len * 100).toFixed(2)}%" title="${KN[g[2]] || ""} ${ft(g[0]).slice(-5)}–${ft(g[1]).slice(-5)} (${hm((g[1] - g[0]) / 1000)})${legs[g[3]] ? " · " + E(legs[g[3]].unit) : ""}"></i>`).join("");
    const mk = h.marks.filter((m) => m.ts >= d.t0 && m.ts < d.t1).map((m) => {
      const p = t.pts.find((x) => x.n === m.n), clk = !m.swap && p && p.click;
      return `<b class="${m.swap ? "s" : ""}${clk ? " click" : ""}" style="left:${pc(m.ts)}" title="${m.swap ? `перецеп ${E(m.swap[0])} → ${E(m.swap[1])}` : "точка " + m.n + (clk ? ": ✓ нажата руками" : " пройдена")} ${ft(m.ts)}">${m.swap ? "⇄" : N[m.n] || m.n}</b>`;
    }).join("");
    return `<div class="ar-day"><span>${WD[dt.getDay()]} ${d.d.slice(8)}/${d.d.slice(5, 7)}</span><div class="ar-ln" data-t="${d.t0}" data-e="${d.t1}">${seg}${[25, 50, 75].map((x) => `<u style="left:${x}%"></u>`).join("")}${mk}</div>` +
      `<span class="ar-sm">езда ${hm(d.tot.D)} · отдых ${hm(d.tot.R)}${d.tot.S ? " · на точках " + hm(d.tot.S) : ""} · ${km(d.tot.km)} км</span></div>`;
  }
  async function back(btn) {
    btn.disabled = true;
    try {
      const d = await fetch("/api/fleet/reopen", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: st.id }) }).then((r) => r.json());
      if (!d.ok) throw new Error(d.error || "нет ответа");
      if (window.fleetSync && window.fleetSync.completed) window.fleetSync.completed.delete(st.id);   // иначе эта вкладка минуту не примет строку
      hist.delete(st.id);
      T = T.filter((t) => t.id !== st.id);
      open(null); ui(); table();
      $("ar-sum").innerHTML += " · <b>↩ трип возвращён во Флот</b>";
    } catch (e) {
      btn.disabled = false;
      const el = $("ar-err");
      if (el) el.textContent = "Не удалось вернуть: " + e.message;
    }
  }

  // ---------- карта ----------
  let gmDiv = null, gm = null, M = null;
  const tip = document.createElement("div");
  tip.id = "ar-tip"; tip.hidden = true;
  document.body.appendChild(tip);
  function mapOff() {
    if (!M) return;
    M.off(); M = null; tip.hidden = true;
  }
  const decode = (e) => {
    const o = []; let i = 0, a = 0, b = 0;
    while (i < e.length) {
      for (const w of [0, 1]) {
        let s = 0, r = 0, c;
        do { c = e.charCodeAt(i++) - 63; r |= (c & 31) << s; s += 5; } while (c >= 32);
        const d = r & 1 ? ~(r >> 1) : r >> 1;
        if (w) b += d; else a += d;
      }
      o.push({ lat: a / 1e5, lng: b / 1e5 });
    }
    return o;
  };
  const kindAt = (h, ms) => { const d = h.days.find((x) => ms >= x.t0 && ms < x.t1), g = d && d.segs.find((x) => ms >= x[0] && ms < x[1]); return g ? g[2] : ""; };
  function mapOn(t, d) {
    const slot = $("ar-gm-slot"), box = slot && slot.closest("details");
    if (!slot || !box.open || M) return;
    if (!window.googleMapsReady) { window.whenGoogleMaps(() => { if (st.id === t.id) mapOn(t, d); }); return; }
    const h = d.hist, G = google.maps, el = $("ar-mw"), [rg, lbl, now, pb] = ["input", ".ar-pl span", ".ar-now", "[data-play]"].map((q) => el.querySelector(q));
    if (!gm) {
      gmDiv = document.createElement("div");
      gmDiv.style.cssText = "width:100%;height:100%";
      slot.appendChild(gmDiv);
      gm = MapsCommon.make(gmDiv, { noTraffic: true });
    } else slot.appendChild(gmDiv);
    const objs = [], ln = [], bounds = new G.LatLngBounds();
    (d.track || []).forEach((g, i) => g.segs.forEach((s) => {
      const p = decode(s[2]), k = [0];
      for (let j = 1; j < p.length; j++) k.push(k[j - 1] + Math.hypot((p[j].lng - p[j - 1].lng) * Math.cos(p[j].lat * Math.PI / 180), p[j].lat - p[j - 1].lat));
      p.forEach((q) => bounds.extend(q));
      ln.push({ a: s[0] * 1e3, b: s[1] * 1e3, p, k, i });
      objs.push(new G.Polyline({ map: gm, path: p, strokeColor: "#fff", strokeWeight: 6, zIndex: 1, clickable: false }),
        new G.Polyline({ map: gm, path: p, strokeColor: LEG[i % LEG.length], strokeWeight: 3.5, zIndex: 2, clickable: false }));
    }));
    ln.sort((a, b) => a.a - b.a);
    const at = (ms) => {
      let q = ln[0];
      for (const s of ln) { if (s.a > ms) break; q = s; }
      const last = q.p.length - 1;
      if (ms <= q.a) return { p: q.p[0], i: q.i };
      if (ms >= q.b) return { p: q.p[last], i: q.i };
      const v = (ms - q.a) / (q.b - q.a) * q.k[last];
      let j = 1;
      while (j < last && q.k[j] < v) j++;
      const f = (v - q.k[j - 1]) / (q.k[j] - q.k[j - 1] || 1), x = q.p[j - 1], y = q.p[j];
      return { p: { lat: x.lat + (y.lat - x.lat) * f, lng: x.lng + (y.lng - x.lng) * f }, i: q.i };
    };
    const hover = (mk, text, ms) => {
      mk.addListener("mouseover", (e) => {
        const ev = e.domEvent || {};
        tip.textContent = text; tip.hidden = false;
        tip.style.left = Math.max(4, Math.min((ev.clientX || 0) + 12, innerWidth - tip.offsetWidth - 6)) + "px";
        tip.style.top = Math.min((ev.clientY || 0) + 12, innerHeight - tip.offsetHeight - 6) + "px";
      });
      mk.addListener("mouseout", () => { tip.hidden = true; });
      mk.addListener("click", () => { stop(); set(ms); });
    };
    const dot = (pos, color, scale, z, label, stroke) => {
      const mk = new G.Marker({ map: gm, position: pos, zIndex: z, label: label ? { text: String(label), color: stroke || "#fff", fontSize: "10px", fontWeight: "600" } : undefined,
        icon: { path: G.SymbolPath.CIRCLE, scale, fillColor: color, fillOpacity: 1, strokeColor: stroke || "#fff", strokeWeight: 1.5 } });
      objs.push(mk);
      return mk;
    };
    // стоянки от 15 мин (соседние отрезки без движения склеиваем)
    const stops = [];
    d.raw.forEach((g) => g.segs.forEach((s) => {
      if (s[0] || s[4] == null) return;
      const a = Math.max(s[1] * 1e3, h.from), b = Math.min(s[2] * 1e3, h.to), z = stops[stops.length - 1];
      if (b <= a) return;
      if (z && a >= z.a && a - z.b < 18e4) z.b = Math.max(z.b, b); else stops.push({ a, b, p: { lat: s[4], lng: s[5] } });
    }));
    const stopTxt = (s, k) => `${KN[k]} ${hm((s.b - s.a) / 1e3)} · ${ft(s.a)} – ${ft(s.b)}`;
    stops.filter((s) => s.b - s.a > 9e5).forEach((s) => {
      const k = kindAt(h, (s.a + s.b) / 2) || "P";
      if (k === "S") return;
      hover(dot(s.p, { R: "#6f7783", W: "#3f4650", B: "#f0a030" }[k] || "#aab0ba", k === "R" || k === "W" ? 6 : k === "B" ? 5 : 3.5, 10), stopTxt(s, k), (s.a + s.b) / 2);
    });
    h.marks.filter((m) => m.ts >= h.from - 6e4 && m.ts <= h.to + 6e4).forEach((m) => {
      const p = t.pts.find((x) => x.n === m.n), clk = !m.swap && p && p.click, mk = dot(at(m.ts).p, m.swap ? "#2f6fd6" : "#fff", 9, 20 + m.n, m.swap ? "⇄" : m.n, m.swap ? "#fff" : "#2f6fd6");
      if (clk) mk.setOpacity(.55);
      hover(mk, m.swap ? `Перецеп ${m.swap[0]} → ${m.swap[1]} · ${ft(m.ts)}` : `${N[m.n] || m.n} ${p ? p.t : ""} · ✓ ${ft(m.ts)}${clk ? " (нажата руками)" : ""}`, m.ts);
    });
    const car = new G.Marker({ map: gm, zIndex: 100, clickable: false, icon: { path: G.SymbolPath.CIRCLE, scale: 7, fillColor: "#d11", fillOpacity: 1, strokeColor: "#fff", strokeWeight: 2.5 } });
    objs.push(car);
    let cur = h.from, tm = 0;
    function stop() { clearInterval(tm); tm = 0; pb.textContent = "▶"; }
    function set(ms, still) {
      cur = Math.max(h.from, Math.min(h.to, ms));
      const q = at(cur), k = kindAt(h, Math.min(cur, h.to - 1)) || "P", s = k === "D" ? null : stops.find((x) => cur >= x.a && cur < x.b), legs = h.legs || [];
      car.setPosition(q.p);
      if (!still && gm.getBounds() && !gm.getBounds().contains(q.p)) gm.panTo(q.p);
      rg.value = (cur - h.from) / (h.to - h.from) * 1000;
      lbl.textContent = ft(cur);
      now.textContent = (legs.length > 1 && legs[q.i] ? legs[q.i].unit + " · " : "") + (s ? stopTxt(s, k) : KN[k]);
      document.querySelectorAll("#ar-card .cu").forEach((c) => c.remove());
      const l = [...document.querySelectorAll("#ar-card .ar-ln")].find((x) => cur >= +x.dataset.t && cur < +x.dataset.e);
      if (l) { const c = document.createElement("u"); c.className = "cu"; c.style.left = (cur - l.dataset.t) / (l.dataset.e - l.dataset.t) * 100 + "%"; l.appendChild(c); }
    }
    const fit = () => gm.fitBounds(bounds, 34);
    pb.addEventListener("click", () => {
      if (tm) return stop();
      if (cur >= h.to) set(h.from);
      pb.textContent = "❚❚";
      tm = setInterval(() => { if (cur >= h.to || !el.offsetParent) return stop(); set(cur + (h.to - h.from) / 400); }, 50);
    });
    rg.addEventListener("input", () => { stop(); set(h.from + (h.to - h.from) * rg.value / 1000); });
    el.querySelector("[data-fit]").addEventListener("click", fit);
    el.querySelector("[data-big]").addEventListener("click", (e) => { const big = el.classList.toggle("big"); e.target.textContent = big ? "×" : "⤢"; e.target.title = big ? "Свернуть" : "Крупно"; setTimeout(fit, 60); });
    M = { set: (ms) => { stop(); set(ms); }, off: () => { stop(); objs.forEach((o) => { G.event.clearInstanceListeners(o); o.setMap(null); }); if (gmDiv.parentNode) gmDiv.parentNode.removeChild(gmDiv); } };
    fit();
    set(h.from, true);
  }

  // ---------- события ----------
  $("ar-q").addEventListener("input", (e) => go({ q: e.target.value }));
  $("ar-cl").addEventListener("change", (e) => go({ cl: e.target.value }));
  dateField($("ar-d1")); dateField($("ar-d2"));
  $("ar-d1").addEventListener("picked", (e) => go({ d1: e.target.dataset.iso }));
  $("ar-d2").addEventListener("picked", (e) => go({ d2: e.target.dataset.iso, per: e.target.dataset.iso && !st.d1 ? 0 : st.per }));
  $("ar-per").addEventListener("click", (e) => { const b = e.target.closest("[data-p]"); if (b) go({ per: +b.dataset.p, d1: "", d2: "" }); });
  $("ar-dsp").addEventListener("click", (e) => { const b = e.target.closest("[data-d]"); if (b) go({ dsp: st.dsp === b.dataset.d ? "" : b.dataset.d }); });
  $("ar-swp").addEventListener("click", () => go({ swp: !st.swp }));
  $("ar-nd").addEventListener("click", () => go({ nd: !st.nd }));
  $("ar-rst").addEventListener("click", () => go({ q: "", cl: "", per: 31, d1: "", d2: "", dsp: "", swp: false, nd: false }));
  $("ar-more").addEventListener("click", () => { if (list().length > st.n) { st.n += PAGE; table(); } else older(false); });
  $("ar-whole").addEventListener("click", () => older(true));
  $("ar-tb").addEventListener("click", (e) => { const r = e.target.closest(".ar-r"); if (r) open(st.id === r.dataset.id ? null : r.dataset.id); });
  $("ar-tb").addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches(".ar-r")) open(st.id === e.target.dataset.id ? null : e.target.dataset.id); });
  $("ar-card").addEventListener("click", (e) => {
    if (e.target.closest("[data-x]")) open(null);
    const b = e.target.closest("[data-back]");
    if (b) back(b);
  });
  $("ar-card").addEventListener("toggle", (e) => {
    const k = e.target.dataset && e.target.dataset.b;
    if (!k || !e.target.isConnected || !!closed[k] === !e.target.open) return;
    closed[k] = !e.target.open;
    put("archive_closed", closed);
    if (k === "map" && e.target.open) { const t = T.find((x) => x.id === st.id), d = hist.get(st.id); if (t && d) mapOn(t, d); }
  }, true);
  $("ar-card").addEventListener("pointermove", (e) => {
    const l = e.target.closest(".ar-ln");
    if (!l || !M) return;
    const r = l.getBoundingClientRect();
    M.set(+l.dataset.t + (e.clientX - r.left) / r.width * (l.dataset.e - l.dataset.t));
  });
  $("ar-cb").addEventListener("click", () => { const c = $("ar-cp"); c.hidden = !c.hidden; $("ar-cb").setAttribute("aria-expanded", String(!c.hidden)); picker(); });
  $("ar-cp").addEventListener("change", (e) => { const k = e.target.dataset.c; if (k) setCols(has(k) ? st.cols.filter((x) => x !== k) : st.cols.concat(k)); });
  $("ar-cp").addEventListener("click", (e) => { if (e.target.closest("[data-def]")) setCols(DEF.slice()); });
  // перетаскивание столбца за заголовок: синяя линия — куда встанет; без сдвига — сортировка
  let dg = null, skip = false;
  const dgEnd = () => {
    if (!dg) return;
    if ($("ar-gh")) $("ar-gh").remove();
    document.body.classList.remove("ar-drag");
    document.querySelectorAll("#ar-hd th").forEach((t) => t.classList.remove("mv", "dl", "dr"));
    dg = null;
  };
  $("ar-hd").addEventListener("click", (e) => {
    if (skip) { skip = false; return; }
    const h = e.target.closest("[data-s]");
    if (h) { st.up = st.s === h.dataset.s ? !st.up : false; st.s = h.dataset.s; st.n = PAGE; table(); }
  });
  $("ar-hd").addEventListener("pointerdown", (e) => { skip = false; const h = e.target.closest("[data-s]"); if (h && !e.button) dg = { k: h.dataset.s, x: e.clientX, on: false, to: null }; });
  document.addEventListener("pointermove", (e) => {
    if (!dg) return;
    if (!dg.on) {
      if (Math.abs(e.clientX - dg.x) < 6) return;
      dg.on = true;
      document.body.classList.add("ar-drag");
      const g = document.createElement("div");
      g.id = "ar-gh"; g.textContent = C[dg.k].h;
      document.body.appendChild(g);
      document.querySelector(`#ar-hd [data-s="${dg.k}"]`).classList.add("mv");
    }
    $("ar-gh").style.left = e.clientX + 10 + "px"; $("ar-gh").style.top = e.clientY + 8 + "px";
    const ths = [...document.querySelectorAll("#ar-hd th")];
    ths.forEach((t) => t.classList.remove("dl", "dr"));
    let i = ths.findIndex((t) => { const q = t.getBoundingClientRect(); return e.clientX < q.left + q.width / 2; });
    if (i < 0) i = ths.length;
    dg.to = i;
    const c = st.cols.indexOf(dg.k);
    if (i !== c && i !== c + 1) { if (i < ths.length) ths[i].classList.add("dl"); else ths[ths.length - 1].classList.add("dr"); }
  });
  document.addEventListener("pointerup", () => {
    if (dg && dg.on) {
      skip = true; setTimeout(() => { skip = false; }, 0);
      const k = dg.k, to = dg.to, c = st.cols.slice(), i = c.indexOf(k);
      dgEnd();
      c.splice(i, 1); c.splice(to > i ? to - 1 : to, 0, k);
      if (c.join() !== st.cols.join()) setCols(c);
    } else dgEnd();
  });
  document.addEventListener("pointercancel", dgEnd);
  document.addEventListener("pointerdown", (e) => { if (!e.target.closest(".ar-cw")) { $("ar-cp").hidden = true; $("ar-cb").setAttribute("aria-expanded", "false"); } });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || $("tab-archive").hidden) return;
    if (dg) return dgEnd();
    const big = document.querySelector(".ar-mw.big [data-big]");
    if (big) big.click(); else if (st.id) open(null);
  });
  new ResizeObserver((r) => { const w = r[0].contentRect.width; if (w) $("ar-lay").classList.toggle("narrow", w < 1000); }).observe($("tab-archive"));
  tabBtn.addEventListener("click", () => { load(); window.tripDocs.bar(); });
  // stale — завершили трип: при следующем показе вкладки перечитать список
  window.tripArchive = { show: () => tabBtn.click(), stale: () => { loadedAt = 0; } };
})();
