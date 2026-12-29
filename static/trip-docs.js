/* v3.502: документы трипа (CMR, Order, Thermo, PalletReport, Other). Файлы хранятся на Google Диске, список — /api/fleet/docs.
   Окно «✓ Завершить» во Флоте (сначала трип завершается, потом грузятся файлы — сбой Диска завершению не мешает)
   и блок «Документы» в карточке архива и в окне комментария ко всему трипу (tripDocs.mount). */
(function () {
  "use strict";
  const TYPES = ["CMR", "Order", "Thermo", "PalletReport", "Other"], MAX = 20 * 1048576;
  const EXT = ["pdf", "jpg", "jpeg", "png", "webp", "gif", "heic", "heif", "tif", "tiff", "doc", "docx", "xls", "xlsx", "csv", "txt", "msg", "eml"];
  const VIEW = ["pdf", "jpg", "jpeg", "png", "webp", "gif"];
  const N = ["", "①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨", "⑩", "⑪", "⑫", "⑬", "⑭", "⑮", "⑯", "⑰", "⑱", "⑲", "⑳"];
  const E = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
  const mb = (b) => (b >= 104858 ? (b / 1048576).toFixed(1).replace(".", ",") + " МБ" : Math.max(1, Math.round(b / 1024)) + " КБ");
  const ext = (n) => { const m = /\.([a-z0-9]{1,5})$/i.exec(n || ""); return m ? m[1].toLowerCase() : ""; };
  const toast = (m) => { if (window.fleetToast) window.fleetToast(m); };
  const FT = new Intl.DateTimeFormat("ru", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  const ft = (ms) => FT.format(ms).replace(".", "/").replace(",", "");
  const who = (e) => { const d = typeof dispEntry === "function" && dispEntry(e); return d ? d.tag : String(e || "").split("@")[0]; };
  const guess = (n, had) => {
    n = n.toLowerCase();
    return /cmr|цмр/.test(n) ? "CMR" : /therm|term|temp|терм/.test(n) ? "Thermo" : /pall?et|палл?ет/.test(n) ? "PalletReport"
      : /order|ордер|zajavka|заявк|\.(msg|eml)$/.test(n) ? "Order" : had ? "Other" : "CMR";
  };
  const outs = (pts) => pts.filter((p) => p.lo === "O" && !p.swap);
  async function js(url, opt) {
    let r;
    try { r = await fetch(url, opt); } catch (e) { throw new Error("нет связи с сервером"); }
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.ok) { const e = new Error(d.error || "ошибка " + r.status); e.off = !!d.off; throw e; }
    return d;
  }
  const post = (url, body) => js(url, { method: "POST", headers: { "Content-Type": "application/json", "X-Fetat": "1" }, body: JSON.stringify(body) });

  // ---------- состояние Диска ----------
  let drv = null, drvAt = 0;
  async function drive(fresh) {
    if (!drv || fresh || Date.now() - drvAt > 6e4) {
      try { drv = await js("/api/drive/status"); drvAt = Date.now(); } catch (e) { return drv || { on: true }; }   // не узнали — пробуем грузить
    }
    return drv;
  }

  // ---------- файлы ----------
  // большое фото — до 2400 px, JPEG: текст CMR читается, а весит в разы меньше
  async function shrink(file) {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return file;
    const url = URL.createObjectURL(file);
    try {
      const im = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = url; });
      const big = Math.max(im.naturalWidth, im.naturalHeight);
      if (file.size < 700000 && big <= 2400) return file;
      const k = Math.min(1, 2400 / big), c = document.createElement("canvas");
      c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
      const g = c.getContext("2d");
      g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
      g.drawImage(im, 0, 0, c.width, c.height);
      const b = await new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.82));
      return b && b.size < file.size ? new File([b], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" }) : file;
    } catch (e) { return file; } finally { URL.revokeObjectURL(url); }
  }
  // ZIP (WhatsApp, почта) раскрываем в браузере: файлы внутри — как выбранные по одному
  const ZIP_MAX = 100 * 1048576, ZIP_N = 60;
  async function unzip(file) {
    if (file.size > ZIP_MAX) throw new Error("архив больше 100 МБ");
    const b = await file.arrayBuffer(), v = new DataView(b), out = [];
    let e = b.byteLength - 22;
    while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error("архив не читается");
    let p = v.getUint32(e + 16, true), sum = 0;
    for (let i = v.getUint16(e + 10, true); i > 0 && p + 46 <= b.byteLength && v.getUint32(p, true) === 0x02014b50; i--) {
      const flag = v.getUint16(p + 8, true), how = v.getUint16(p + 10, true), len = v.getUint32(p + 20, true), size = v.getUint32(p + 24, true), nl = v.getUint16(p + 28, true), at = v.getUint32(p + 42, true);
      const path = new TextDecoder(flag & 2048 ? "utf-8" : "ibm866").decode(new Uint8Array(b, p + 46, nl)), name = path.split("/").pop();
      p += 46 + nl + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
      if (!name || name[0] === "." || path.startsWith("__MACOSX")) continue;
      if (flag & 1) throw new Error("архив с паролем");
      sum += size;
      if (out.length >= ZIP_N || sum > 3 * ZIP_MAX) throw new Error("в архиве слишком много файлов");
      const from = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true), raw = new Blob([b.slice(from, from + len)]);
      if (how !== 0 && how !== 8) throw new Error("архив не читается");
      const data = how ? await new Response(raw.stream().pipeThrough(new DecompressionStream("deflate-raw"))).blob() : raw;
      const x = ext(name), type = /^jpe?g$/.test(x) ? "image/jpeg" : /^(png|webp|gif)$/.test(x) ? "image/" + x : "";
      out.push(new File([data], name, { type }));
    }
    return out;
  }
  async function send(rid, f) {
    const file = await shrink(f.file);
    if (file.size > MAX) throw new Error("файл больше 20 МБ");
    const fd = new FormData();
    fd.append("id", rid); fd.append("type", f.type); fd.append("pt", f.pt); fd.append("file", file, file.name);
    return js("/api/fleet/docs", { method: "POST", headers: { "X-Fetat": "1" }, body: fd });
  }

  // ---------- окно ----------
  // D: {rid, title, sub, warn, pts, had, files: [{file, type, pt, url, st: ""|up|ok|err, err}], complete — завершить трип (null — только добавить), done, busy, bad}
  let D = null, dim = null, working = 0;
  const pick = document.createElement("input");
  pick.type = "file"; pick.multiple = true; pick.hidden = true; pick.accept = EXT.concat("zip").map((x) => "." + x).join(",");
  pick.setAttribute("aria-label", "Файлы документов");
  document.body.appendChild(pick);
  pick.addEventListener("change", () => { const l = [...pick.files]; pick.value = ""; add(l); });

  function show(d) {
    if (D) close();
    D = d;
    dim = document.createElement("div");
    dim.className = "td-dim";
    dim.innerHTML = '<div class="td-dlg" role="dialog" aria-modal="true" aria-label="Документы трипа"></div>';
    dim.addEventListener("mousedown", (e) => { e.stopPropagation(); if (e.target === dim) close(); });
    dim.addEventListener("click", click);
    dim.addEventListener("change", (e) => {
      const a = e.target.dataset;
      if (a.ty) { D.files[+a.ty].type = e.target.value; D.files[+a.ty].hand = true; } else if (a.pt) D.files[+a.pt].pt = +e.target.value;
      else if ("all" in a && e.target.value) { D.files.forEach((f) => { if (f.st !== "ok") f.type = e.target.value; }); draw(); }
    });
    document.body.appendChild(dim);
    draw();
    const b = dim.querySelector(".td-main");
    if (b) b.focus();
    drive(true).then(() => { if (D === d) draw(); });
  }
  function close() {
    if (dim) dim.remove();
    if (D && !D.busy) D.files.forEach((f) => f.url && URL.revokeObjectURL(f.url));
    D = dim = null;
  }
  async function add(list) {
    const d = D, bad = [], all = [];
    if (!d || d.busy || !list.length) return;
    for (const file of list) {
      if (ext(file.name) !== "zip") { all.push(file); continue; }
      try {
        const inside = await unzip(file);
        all.push(...inside);
        if (!inside.length) bad.push(file.name + " — архив пустой");
      } catch (e) { bad.push(file.name + " — " + (/[а-я]/.test(e.message) ? e.message : "архив не читается")); }
    }
    if (D !== d || d.busy) return;
    for (const file of all) {
      if (!EXT.includes(ext(file.name))) { bad.push(file.name + " — такие файлы не принимаем"); continue; }
      if (!file.size) { bad.push(file.name + " — пустой"); continue; }
      if (file.size > MAX && !/^image\/(jpeg|png|webp)$/.test(file.type)) { bad.push(file.name + " — больше 20 МБ"); continue; }
      const had = D.had || D.files.some((f) => f.type === "CMR");
      D.files.push({ file, type: guess(file.name, had), pt: 0, st: "", err: "", url: /^image\/(jpeg|png|webp|gif)$/.test(file.type) ? URL.createObjectURL(file) : "" });
    }
    D.bad = bad.join("; ");
    draw();
  }
  const tile = (e, url) => `<span class="td-t ${e === "pdf" ? "pdf" : ""}"${url ? ` style="background-image:url(${url})"` : ""}>${url ? "" : E(e.toUpperCase().slice(0, 4))}</span>`;
  // у загруженных картинок вместо «PNG» / «JPG» — миниатюра самого файла
  const thumb = (x) => tile(x.ext, VIEW.includes(x.ext) && x.ext !== "pdf" ? "/api/fleet/doc/" + encodeURIComponent(x.id) : "");
  function draw() {
    if (!D || !dim) return;
    const d = D, old = d.complete ? live(mem.get(d.rid) || {}) : [], had = old.length || d.old || 0, many = outs(d.pts).length > 1, off = drv && !drv.on, left = d.files.filter((f) => f.st !== "ok"), err = left.some((f) => f.st === "err");
    const row = (f, i) => `<div class="td-f${many ? "" : " one"}">${tile(ext(f.file.name), f.url)}<div class="td-n"><b>${E(f.file.name)}</b><small>${f.st === "up" ? "загружаю…" : f.st === "ok" ? "✓ загружен" : f.st === "err" ? `<span class="td-e">не загрузился: ${E(f.err)}</span>` : mb(f.file.size)}</small></div>` +
      `<select data-ty="${i}" aria-label="Тип документа"${d.busy || f.st === "ok" ? " disabled" : ""}>${TYPES.map((x) => `<option${x === f.type ? " selected" : ""}>${x}</option>`).join("")}</select>` +
      (many ? `<select data-pt="${i}" aria-label="Выгрузка"${d.busy || f.st === "ok" ? " disabled" : ""}><option value="0">весь трип</option>${outs(d.pts).map((p) => `<option value="${p.n}"${f.pt === p.n ? " selected" : ""}>${N[p.n] || p.n} ${E(p.t)}</option>`).join("")}</select>` : "") +
      `<button type="button" class="ar-x" data-rm="${i}" title="Убрать файл"${d.busy || f.st === "ok" ? " disabled" : ""}>×</button></div>`;
    const main = d.busy ? (d.done || !d.complete ? `Загружаю ${Math.min(d.files.length, d.files.length - left.length + 1)} из ${d.files.length}…` : "Завершаю…")
      : d.done || !d.complete ? (err ? `Повторить (${left.length})` : `Загрузить${left.length ? ` (${left.length})` : ""}`) : (d.files.length && !off) || had ? "✓ Завершить" : "✓ Завершить без документов";
    const box = dim.firstChild, top = box.scrollTop;
    box.innerHTML = `<div class="ar-ch"><h2>${E(d.title)}</h2><button type="button" class="ar-x" data-no title="Закрыть">×</button></div><div class="td-sub">${E(d.sub)}</div>` +
      (d.warn && !d.done ? `<p class="ar-warn">${E(d.warn)}</p>` : "") +
      // уже приложенные к трипу (до завершения) — видно в окне «Завершить»; клик — посмотреть
      (had ? `<div class="td-h"><b>Уже приложено (${had})</b></div>` + (old.length ? old.map((x) => `<div class="td-d"><button type="button" class="td-see" data-see="${x.id}" title="${VIEW.includes(x.ext) ? "Посмотреть" : "Скачать"}">${thumb(x)}</button><div class="td-n"><b>${E(x.type)}</b><small>${E(x.orig)} · ${mb(x.size)} · ${E(who(x.by))}, ${ft(x.at)}</small></div></div>`).join("") : '<p class="ar-sm">Загружаю список…</p>') : "") +
      (off ? `<p class="ar-warn">${drv.broken ? "Доступ к Google Диску пропал" : "Google Диск ещё не подключён"}: файлы сейчас не загрузить.${d.complete && !d.done ? " Трип можно завершить, документы добавить потом — в «Архиве трипов»." : ""}${drv.admin ? ' <button type="button" class="ar-btn" data-conn>Подключить Диск</button>' : ""}</p>`
        : d.busy || (d.done && err) ? "" : `<div class="td-drop"><span>${d.files.length || had ? "Ещё файлы: перетащите" : "Перетащите сюда CMR и другие документы"}, вставьте (Ctrl+V) или <button type="button" class="td-lnk" data-pick>выберите</button></span><small>PDF, фото, Word, Excel — до 20 МБ; ZIP раскроется сам. Большие фото сжимаются</small></div>`) +
      (d.bad ? `<p class="ar-warn">${E(d.bad)}</p>` : "") +
      (left.length > 1 && !d.busy ? `<div class="td-all">Тип всем: <select data-all aria-label="Тип всем файлам"><option value="">—</option>${TYPES.map((x) => `<option>${x}</option>`).join("")}</select></div>` : "") + d.files.map(row).join("") +
      `<div class="td-foot">${d.files.length || had ? "" : d.complete ? '<span class="td-p no">No DOCS</span><span class="ar-mut">добавить можно потом, в архиве</span>' : ""}<i></i>` +
      `<button type="button" class="ar-btn" data-no>${d.busy || d.done ? "Закрыть" : "Отмена"}</button><button type="button" class="ar-btn td-main" data-ok${d.busy || ((d.done || !d.complete) && (!left.length || off)) ? " disabled" : ""}>${main}</button></div>`;
    box.scrollTop = top;
  }
  function click(e) {
    const b = e.target.closest("button");
    if (!b || !D) return;
    const a = b.dataset;
    if (a.see) {
      const l = live(mem.get(D.rid) || {}), x = l.find((y) => y.id === a.see);
      if (!x) return;
      if (VIEW.includes(x.ext)) see(l.filter((y) => VIEW.includes(y.ext)), x); else location.href = `/api/fleet/doc/${x.id}?dl=1`;
    } else if ("no" in a) close();
    else if ("pick" in a) pick.click();
    else if ("conn" in a) window.open("/api/drive/connect", "_blank");
    else if (a.rm) { const f = D.files.splice(+a.rm, 1)[0]; if (f.url) URL.revokeObjectURL(f.url); draw(); } else if ("ok" in a) run();
  }
  const bg = new Set();
  let bgEl = null;
  function bgDraw() {
    if (!bg.size) { if (bgEl) bgEl.remove(); bgEl = null; return; }
    if (!bgEl) { bgEl = document.createElement("div"); bgEl.className = "td-bg"; bgEl.setAttribute("role", "status"); document.body.appendChild(bgEl); }
    bgEl.innerHTML = [...bg].map((d) => {
      const n = d.files.length, k = d.files.filter((f) => f.st === "ok").length;
      return `<div>Документы ${E(d.name)}: ${Math.min(n, k + 1)} из ${n}<u><i style="width:${Math.round(k / n * 100)}%"></i></u></div>`;
    }).join("") + "<small>Не закрывайте вкладку</small>";
  }
  async function run() {
    const d = D, me = () => { if (D === d) draw(); };
    if (d.busy) return;
    d.busy = true; d.bad = "";
    me();
    if (d.complete && !d.done) {
      const ok = await d.complete();
      if (!ok) { d.busy = false; me(); return; }
      d.done = true;
      if (window.tripArchive) window.tripArchive.stale();
      if (!d.files.length || (drv && !drv.on)) { d.busy = false; if (D === d) close(); return; }
    }
    // окно закрываем сразу, файлы грузятся в фоне: ход — плашка справа внизу; не загрузилось — окно вернётся с «Повторить»
    working++;
    bg.add(d);
    if (D === d) close();
    bgDraw();
    let n = 0;
    try {
      for (const f of d.files) {
        if (f.st === "ok") continue;
        f.st = "up"; f.err = ""; me(); bgDraw();
        try {
          const r = await send(d.rid, f);
          f.st = "ok"; n++;
          if (d.onAdd) d.onAdd(r);
        } catch (e) {
          f.st = "err"; f.err = e.message;
          if (e.off) { drvAt = 0; d.files.forEach((x) => { if (x.st !== "ok") { x.st = "err"; x.err = e.message; } }); break; }
        }
      }
    } finally { working--; d.busy = false; bg.delete(d); bgDraw(); }
    if (d.complete && window.tripArchive) window.tripArchive.stale();
    const bad = d.files.filter((f) => f.st === "err").length;
    if (!bad) {
      if (D === d) close(); else d.files.forEach((f) => f.url && URL.revokeObjectURL(f.url));
      toast(`✓ Документов загружено: ${n} — ${d.name}`);
    } else if (D === d) { await drive(true); me(); } else if (!D) { show(d); } else toast(`Документы ${d.name}: не загрузилось ${bad}. Добавьте их в «Архиве трипов»`);
  }
  // «✓ Завершить» во Флоте: complete() — завершить на сервере, true — получилось
  function finish(row, allDone, complete) {
    const pts = [row].concat(row.extra || []).map((p, i) => ({ n: i + 1, lo: p.lo, swap: p.swap, t: String(p.target || "").trim() })).filter((p) => p.t);
    const name = [row.unit, row.trailer].filter(Boolean).join(" · ") || "трип";
    const d = { rid: String(row.id), name, title: "Завершить " + name, sub: [row.client, row.ref].filter(Boolean).join(" · "), warn: allDone ? "" : "Не все точки трипа пройдены.", pts, files: [], complete, old: row.docs_n || 0 };
    show(d);
    if (d.old) fetchDocs(d.rid).then(() => {
      const m = mem.get(d.rid);
      if (!m || !m.docs) return;
      d.old = live(m).length;
      d.had = live(m).some((x) => x.type === "CMR");     // CMR уже есть — новый файл без подсказки в имени не «CMR»
      if (D === d) draw();
    });
  }

  // ---------- блок «Документы» в карточке архива ----------
  const mem = new Map();        // id трипа → {docs, folder, at, err}
  let box = null, under = null; // {el, t, cb}; under — карточка архива, пока открыт блок в комментарии
  const live = (m) => (m.docs || []).filter((x) => !x.gone);
  function unmount(el) { if (box && box.el === el) { box = under; under = null; } }
  function mount(el, t, cb) {
    if (box && box.el !== el && box.el.isConnected && !box.el.closest(".com-ed")) under = box;
    box = { el, t, cb };
    const m = mem.get(t.id);
    paint();
    if (!m || Date.now() - m.at > 1e4) fetchDocs(t.id);
  }
  async function fetchDocs(id) {
    if (mem.size > 80) mem.clear();
    const old = mem.get(id) || {};
    mem.set(id, Object.assign(old, { at: Date.now() }));
    try { const d = await js("/api/fleet/docs?id=" + encodeURIComponent(id)); mem.set(id, { docs: d.docs, folder: d.folder, at: Date.now() }); row(id, live(d).length); } catch (e) { mem.set(id, { docs: old.docs, folder: old.folder, at: 0, err: e.message }); }
    if (box && box.t.id === id) paint();
  }
  const row = (id, n) => { if (window.fleetDocsN) window.fleetDocsN(id, n); };     // значок в строке Флота
  const count = (id, n) => { row(id, n); if (box && box.t.id === id && box.cb) box.cb(n); };
  function paint() {
    if (!box || !box.el.isConnected) return;
    const { el, t } = box, m = mem.get(t.id) || {}, l = live(m), name = (n) => (t.pts.find((p) => p.n === n) || { t: "" }).t;
    const links = (m.folder ? `<a class="td-lnk" href="${E(m.folder)}" target="_blank" rel="noopener">Папка на Диске</a>` : "") +
      (l.length > 1 ? `<a class="ar-btn" href="/api/fleet/docs-zip?id=${encodeURIComponent(t.id)}">Скачать всё</a>` : "");
    const head = el.closest("details") && el.closest("details").querySelector("summary .ar-dh");   // карточка архива: ссылки — в строке заголовка, видны и в свёрнутом блоке
    if (head) head.innerHTML = links;
    el.innerHTML = (head ? "" : `<div class="td-h"><b>Документы${m.docs ? ` (${l.length})` : ""}</b><i></i>${links}</div>`) +
      (m.err ? `<p class="ar-warn">${E(m.err)}</p>` : !m.docs ? '<p class="ar-sm">Загружаю список…</p>' : "") +
      (m.docs || []).map((x) => (x.gone ? `<div class="td-g">${E(x.type)} — удалён ${x.can ? `<button type="button" class="td-lnk" data-undo="${x.id}">вернуть</button>` : ""}</div>`
        : `<div class="td-d"><button type="button" class="td-see" data-see="${x.id}" title="${VIEW.includes(x.ext) ? "Посмотреть" : "Скачать"}">${thumb(x)}</button><div class="td-n">${x.can ? `<select class="td-ty" data-tydoc="${x.id}" aria-label="Тип документа" title="Изменить тип">${TYPES.map((y) => `<option${y === x.type ? " selected" : ""}>${y}</option>`).join("")}</select>` : `<b>${E(x.type)}</b>`}<small title="${E(x.orig)}">${x.pt ? (N[x.pt] || x.pt) + " " + E(name(x.pt)) + " · " : ""}${mb(x.size)} · ${E(who(x.by))}, ${ft(x.at)}</small></div>` +
          `<a class="ar-btn" href="/api/fleet/doc/${x.id}?dl=1" title="Скачать ${E(x.name)}">↓</a>${x.can ? `<button type="button" class="ar-btn" data-del="${x.id}" title="Удалить (7 дней можно вернуть)">×</button>` : ""}</div>`)).join("") +
      '<div class="td-drop sm"><span>Перетащите файлы сюда, вставьте (Ctrl+V) или <button type="button" class="td-lnk" data-add>выберите</button></span></div>';
    // у точек карточки — типы приложенных к ним документов
    document.querySelectorAll("#ar-card .ar-pt[data-n]").forEach((r) => {
      r.querySelectorAll(".td-p").forEach((x) => x.remove());
      const s = r.children[2];
      if (s) [...new Set(l.filter((x) => x.pt === +r.dataset.n).map((x) => x.type))].forEach((x) => s.insertAdjacentHTML("beforeend", ` <span class="td-p">${E(x)}</span>`));
    });
  }
  // колонка справа во всплывающем комментарии: приложенные файлы сверху вниз; клик — посмотреть
  function side(el, id) {
    const draw = () => {
      const m = mem.get(id) || {}, l = live(m);
      el.innerHTML = `<div class="com-hd">Документы${m.docs ? ` (${l.length})` : ""}</div>` + (m.err ? `<p class="ar-warn">${E(m.err)}</p>` : !m.docs ? '<p class="ar-sm">Загружаю список…</p>' : "") +
        l.map((x) => `<button type="button" class="td-d" data-id="${x.id}" title="${E(x.orig)}">${thumb(x)}<span class="td-n"><b>${E(x.type)}</b><small>${E(x.orig)}</small><small>${mb(x.size)} · ${E(who(x.by))}, ${ft(x.at)}</small></span></button>`).join("");
    };
    el.addEventListener("click", (e) => {
      // клик по файлу — просмотр; мимо файлов — дальше, в попап: откроется редактор
      const b = e.target.closest("button[data-id]");
      if (!b) return;
      e.stopPropagation();
      const l = live(mem.get(id) || {}), x = l.find((y) => y.id === b.dataset.id);
      if (!x) return;
      if (VIEW.includes(x.ext)) see(l.filter((y) => VIEW.includes(y.ext)), x); else location.href = `/api/fleet/doc/${x.id}?dl=1`;
    });
    draw();
    const m = mem.get(id);
    if (!m || !m.docs || Date.now() - m.at > 1e4) fetchDocs(id).then(() => { if (el.isConnected) draw(); });
  }
  function addTo(t, list) {
    const nm = [t.unit, t.trl].filter(Boolean).join(" · ") || "трип";
    show({ rid: t.id, name: nm, title: "Документы " + nm, sub: [t.cl, t.ref].filter(Boolean).join(" · "), pts: t.pts, files: [], complete: null, had: live(mem.get(t.id) || {}).some((x) => x.type === "CMR"),
      onAdd: (r) => { const m = mem.get(t.id); if (m && m.docs) m.docs.push(r.doc); count(t.id, r.n); if (box && box.t.id === t.id) { paint(); if (m && !m.folder) fetchDocs(t.id); } } });
    if (list) add(list);
  }
  async function boxClick(e) {
    const b = box && box.el.contains(e.target) && e.target.closest("button");
    if (!b) return;
    const a = b.dataset, id = box.t.id, m = mem.get(id);
    if ("add" in a) return addTo(box.t);
    if (a.see) {
      const x = m.docs.find((y) => y.id === a.see);
      if (VIEW.includes(x.ext)) see(live(m).filter((y) => VIEW.includes(y.ext)), x); else location.href = `/api/fleet/doc/${x.id}?dl=1`;
      return;
    }
    const did = a.del || a.undo;
    if (!did) return;
    b.disabled = true;
    try {
      const r = await post(a.del ? "/api/fleet/docs/del" : "/api/fleet/docs/undo", { doc: did });
      m.docs.find((y) => y.id === did).gone = !!a.del;
      count(id, r.n);
      paint();
    } catch (err) { b.disabled = false; toast((a.del ? "Не удалось удалить: " : "Не удалось вернуть: ") + err.message); }
  }
  document.addEventListener("click", boxClick);
  // смена типа у уже загруженного файла — в блоке «Документы»
  document.addEventListener("change", async (e) => {
    const s = e.target, did = s.dataset && s.dataset.tydoc;
    if (!did || !box || !box.el.contains(s)) return;
    const m = mem.get(box.t.id), x = m && m.docs.find((y) => y.id === did);
    if (!x) return;
    s.disabled = true;
    try {
      const r = await post("/api/fleet/docs/type", { doc: did, type: s.value });
      Object.assign(x, { type: r.doc.type, name: r.doc.name });
      toast("✓ Тип: " + r.doc.type);
    } catch (err) { toast("Не удалось изменить тип: " + err.message); }
    paint();
  });
  // файл не-картинка, брошенный в текст комментария, — в документы
  const drop = (l) => { if (box && l.length) addTo(box.t, l); };

  // ---------- просмотр ----------
  let vw = null;                // {el, l, i}
  function see(l, x) {
    unsee();
    const el = document.createElement("div");
    el.className = "td-view";
    el.addEventListener("mousedown", (e) => e.stopPropagation());
    el.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (b && b.dataset.st) { vw.i += +b.dataset.st; page(); } else if ((b && "x" in b.dataset) || e.target.classList.contains("td-pg")) unsee();
    });
    document.body.appendChild(el);
    vw = { el, l, i: l.indexOf(x) };
    page();
  }
  function page() {
    const x = vw.l[vw.i], u = "/api/fleet/doc/" + x.id, n = vw.l.length;
    vw.el.innerHTML = `<div class="td-vh"><b>${E(x.name)}</b><i></i>${n > 1 ? `<button type="button" data-st="-1" title="Предыдущий (←)"${vw.i ? "" : " disabled"}>‹</button><span>${vw.i + 1} из ${n}</span><button type="button" data-st="1" title="Следующий (→)"${vw.i < n - 1 ? "" : " disabled"}>›</button>` : ""}` +
      `<a href="${u}?dl=1">Скачать</a><button type="button" data-x title="Закрыть (Esc)">×</button></div><div class="td-pg">${x.ext === "pdf" ? `<iframe src="${u}" title="${E(x.name)}"></iframe>` : `<img src="${u}" alt="${E(x.name)}">`}</div>`;
    const im = vw.el.querySelector("img");
    if (im) im.addEventListener("error", () => { im.replaceWith("Не удалось открыть файл — попробуйте скачать."); });
  }
  function unsee() { if (vw) { vw.el.remove(); vw = null; } }

  // ---------- общие события ----------
  document.addEventListener("keydown", (e) => {
    if (!vw && !D) return;
    // Enter — главная кнопка окна («✓ Завершить» / «Загрузить»); на кнопке или списке внутри окна — их обычное действие
    if (e.key === "Enter" && D && !vw) {
      if (dim.contains(e.target) && e.target.closest("button, select, a")) return;
      e.stopImmediatePropagation(); e.preventDefault();
      const b = dim.querySelector(".td-main");
      if (!e.repeat && b && !b.disabled) run();
      return;
    }
    const go = vw && ({ ArrowLeft: -1, ArrowRight: 1 })[e.key];
    if (e.key !== "Escape" && !go) return;
    e.stopImmediatePropagation(); e.preventDefault();
    if (go) { if (vw.l[vw.i + go]) { vw.i += go; page(); } } else if (vw) unsee(); else close();
  }, true);
  const isFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes("Files");
  const zone = (e) => (dim ? dim.querySelector(".td-drop") : box && box.el.isConnected && box.el.offsetParent && box.el.contains(e.target) ? box.el.querySelector(".td-drop") : null);
  ["dragover", "dragleave", "drop"].forEach((ev) => document.addEventListener(ev, (e) => {
    if (!isFiles(e)) return;
    const z = zone(e);
    if (z || dim) e.preventDefault();       // мимо зоны файл не должен открыться вместо аппы
    if (!z) return;
    z.classList.toggle("over", ev === "dragover");
    if (ev === "drop") { const l = [...e.dataTransfer.files]; if (dim) add(l); else addTo(box.t, l); }
  }));
  // Ctrl+V: файлы из Проводника, картинка из буфера; в поле ввода вставка остаётся обычной
  document.addEventListener("paste", (e) => {
    const card = !dim && !vw && box && box.el.isConnected && box.el.offsetParent, a = document.activeElement;
    if (!dim && (!card || (a && a.matches("input, textarea, [contenteditable]")))) return;
    const c = e.clipboardData, l = c ? [...c.files] : [];
    if (l.length) { e.preventDefault(); if (dim) add(l); else addTo(box.t, l); } else if (dim && D && !D.busy) { D.bad = "В буфере нет файла. Сохраните его на компьютер или перетащите сюда."; draw(); }
  });
  window.addEventListener("beforeunload", (e) => { if (working) { e.preventDefault(); e.returnValue = ""; } });
  // вернулись со страницы Google — Диск уже подключён?
  window.addEventListener("focus", () => { if (drv && !drv.on) drive(true).then(() => { draw(); bar(); }); });

  // ---------- кнопка Диска на вкладке архива ----------
  async function bar() {
    const el = document.getElementById("ar-drive");
    if (!el) return;
    const d = await drive();
    el.innerHTML = d.ready && !d.on && d.admin ? `<button type="button" class="ar-btn" title="Документы трипов будут храниться на вашем Google Диске">${d.broken ? "Подключить Диск заново" : "Подключить Диск"}</button>`
      : d.on && d.folder ? `<a class="td-lnk" href="/api/drive/folder" target="_blank" rel="noopener" title="${E(d.email)}">Папка на Диске</a>` : "";
    const b = el.querySelector("button");
    if (b) b.addEventListener("click", () => window.open("/api/drive/connect", "_blank"));
  }
  window.tripDocs = { finish, mount, unmount, boxClick, drop, side, bar };
})();
