/*
row-comments.js — комментарий строки и точек (жёлтый уголок, всплывашка, редактор) (v3.75, вынесено из app.js).
comBtnHtml / comOf / comHead, placeFloat, showComPop / hideComPop, openComEditor / closeComEditor и слушатели таблицы и страницы.
Опирается на глобалы app.js (rows, STOP_NUM, escapeHtml, saveRows, renderRows…), вызываемые во время работы.
Грузится ДО app.js (таблица #fleet-tbody к этому моменту уже в DOM). «Чужая правка» (chgSel…markForeign) осталась в app.js.
*/

// ---------- v1.56: комментарий строки (как заметка в Google Таблицах) ----------
// Жёлтый уголок у Примечания; наведение — всплывает текст; клик по уголку/окошку или
// ⋯ → "📝 Комментарий" — правка. Клик мимо / "Готово" — сохранить, Esc — отмена.
let comPop = null, comDocs = null, comEd = null, comHideT = null;

// v3.11: комментарий точки — k = 0 общий (строка), k ≥ 1 — своя точка extra[k - 1]
function comBtnTitle(com, k, docs) {
  if (docs) return `Документы: ${docs}${com ? " и комментарий" : ""} — клик, чтобы открыть`;
  return com ? "Комментарий — клик, чтобы изменить" : (k < 0 ? "Комментарий и документы всего трипа" : k ? "Добавить комментарий к точке " + STOP_NUM[k + 1] : "Добавить комментарий");
}
const comBtnInner = (com, docs) => COM_SVG(!!(com || docs));     // есть документы — тот же значок, только зелёный (.docs)
// docs — сколько документов у трипа (только значок всего трипа, k = -1)
function comBtnHtml(com, k, docs) {
  return `${com ? `<span class="com-tri" data-k="${k}" title="Комментарий"></span>` : ""}`
    + `<button class="com-ic${com || docs ? " has" : ""}${docs ? " docs" : ""}" data-k="${k}" title="${comBtnTitle(com, k, docs)}">${comBtnInner(com, docs)}</button>`;
}
// число документов изменилось — правим значок на месте (строку не перерисовываем)
window.fleetDocsN = function (id, n) {
  const cur = rows.find((r) => String(r.id) === String(id));
  if (!cur || (cur.docs_n || 0) === n || !window.fleetServerField) return;
  const row = window.fleetServerField(id, "docs_n", n);
  const b = document.querySelector(`#fleet-tbody tr[data-id="${row.id}"] .com-ic[data-k="-1"]`);
  if (!b) return;
  b.classList.toggle("has", !!(row.tcom || n));
  b.classList.toggle("docs", !!n);
  b.title = comBtnTitle(row.tcom, -1, n);
  b.innerHTML = comBtnInner(row.tcom, n);
};
// блок «Документы» в окне комментария ко всему трипу
function comDocsMount(ed, row) {
  const el = ed.querySelector(".com-docs");
  if (!el || !window.tripDocs) return;
  const pts = [row].concat(row.extra || []).map((p, i) => ({ n: i + 1, lo: p.lo, swap: p.swap, t: String(p.target || "").trim() })).filter((p) => p.t);
  window.tripDocs.mount(el, { id: String(row.id), unit: row.unit, trl: row.trailer, cl: row.client, ref: row.ref, pts });
  // список подгрузился и окно выросло — не выпускаем его за нижний край
  new ResizeObserver(() => {
    const r = ed.getBoundingClientRect();
    if (r.height && r.bottom > window.innerHeight - 8) ed.style.top = Math.max(8, window.innerHeight - 8 - r.height) + "px";
  }).observe(ed);
}
// v3.412: k = -1 — комментарий ко всему трипу (поле row.tcom, кнопка в ячейке «Референс»)
function comOf(row, k) {
  if (k < 0) return row.tcom || "";
  if (!k) return row.com || "";
  const x = row.extra && row.extra[k - 1];
  return (x && x.com) || "";
}
function comHead(row, k) {
  return escapeHtml(row.unit || "строка") + (k < 0 ? " · весь трип" : k ? " · " + STOP_NUM[k + 1] : "");
}

// ---------- v3.215: разметка комментария — как в WhatsApp: *жирный*, _курсив_; цвет — {r:красный}, {b:синий} ----------
// В поле `com` по-прежнему обычная строка (сервер и «чужие правки» не меняются); старые комментарии с *…* сразу видны жирными.
const COM_COLORS = { r: "#d93025", b: "#2f6fd6" };
// v3.472: скриншот в комментарии — метка {img:<id>} (картинки лежат отдельно, /api/com-shot/<id>)
const COM_IMG_RE = /\{img:([0-9a-f]{32})\}/g;
const COM_IMG_MAX = 5;
function comImgIds(text) { return Array.from(String(text || "").matchAll(COM_IMG_RE), (m) => m[1]); }
function comImgHtml(id) {
  return `<img class="com-img" data-id="${id}" src="/api/com-shot/${id}?t=1" alt="скриншот" title="Клик — открыть на весь экран" contenteditable="false">`;
}
function comMdToHtml(text) {
  let h = escapeHtml(String(text || ""));
  h = h.replace(COM_IMG_RE, (m, id) => comImgHtml(id));
  h = h.replace(/\{([rb]):([^{}]*)\}/g, (m, c, t) => `<span style="color:${COM_COLORS[c]}">${t}</span>`);
  h = h.replace(/(^|[^\p{L}\p{N}*])\*(?![\s*])([^*\n]+?)(?<!\s)\*(?![\p{L}\p{N}*])/gu, "$1<b>$2</b>");
  h = h.replace(/(^|[^\p{L}\p{N}_])_(?![\s_])([^_\n]+?)(?<!\s)_(?![\p{L}\p{N}_])/gu, "$1<i>$2</i>");
  return h;
}
// для копирования в WhatsApp: цвета там нет — остаётся *жирный* и _курсив_
function comPlain(text) {
  let t = String(text || "").replace(/\{img:[0-9a-f]{32}\}\n?/g, ""), prev;   // картинки в WhatsApp-текст не идут
  do { prev = t; t = t.replace(/\{[rb]:([^{}]*)\}/g, "$1"); } while (t !== prev);
  return t;
}
// пробелы по краям выделения — за знаки (иначе WhatsApp не форматирует)
function comWrap(mark, inner) {
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(inner);
  return m[2] ? m[1] + mark + m[2] + mark + m[3] : inner;
}
function comColorKey(el) {
  const raw = String((el.style && el.style.color) || (el.getAttribute && el.getAttribute("color")) || "").trim();
  let r, g, b, m;
  if ((m = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(raw))) { r = +m[1]; g = +m[2]; b = +m[3]; }
  else if ((m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(raw))) { r = parseInt(m[1], 16); g = parseInt(m[2], 16); b = parseInt(m[3], 16); }
  else return "";
  if (r > g + 80 && r > b + 80) return "r";
  if (b > r + 80 && b > g + 40) return "b";
  return "";
}
function comKidsToMd(node) {
  let out = "", prevBlock = false;
  Array.from(node.childNodes || []).forEach((ch) => {
    const t = ch.nodeType === 1 ? String(ch.nodeName).toUpperCase() : "";
    const block = t === "DIV" || t === "P";
    if ((block || prevBlock) && out && !out.endsWith("\n")) out += "\n";
    out += comNodeToMd(ch);
    prevBlock = block;
  });
  return out;
}
function comNodeToMd(node) {
  if (node.nodeType === 3) return node.nodeValue || "";
  if (node.nodeType !== 1) return "";
  const tag = String(node.nodeName).toUpperCase();
  if (tag === "BR") return "\n";
  if (tag === "IMG") return node.dataset && /^[0-9a-f]{32}$/.test(node.dataset.id || "") ? `{img:${node.dataset.id}}` : "";
  let inner = comKidsToMd(node);
  const st = node.style || {};
  if (tag === "I" || tag === "EM" || st.fontStyle === "italic") inner = comWrap("_", inner);
  if (tag === "B" || tag === "STRONG" || st.fontWeight === "bold" || Number(st.fontWeight) >= 600) inner = comWrap("*", inner);
  const c = (tag === "FONT" || tag === "SPAN") ? comColorKey(node) : "";
  if (c) {   // вложенный другой цвет остаётся за внутренним: внешний красит только куски между его тегами
    inner = inner.split(/(\{[rb]:[^{}]*\})/).map((part) => (!part || /^\{[rb]:/.test(part) || !part.trim()) ? part : `{${c}:${part}}`).join("");
  }
  return inner;
}
// разделитель отдельной строкой в позиции курсива: перенос перед ним — только если курсор не в начале строки
const COM_SEP = "-".repeat(27);
function comInsertSep(ed) { comInsertLine(ed, COM_SEP); }
function comInsertLine(ed, html) {
  ed.focus();
  let lead = "";
  try {
    const sel = window.getSelection();
    if (sel.rangeCount && ed.contains(sel.anchorNode)) {
      const pre = document.createRange();
      pre.selectNodeContents(ed);
      pre.setEnd(sel.anchorNode, sel.anchorOffset);
      const box = document.createElement("div");
      box.appendChild(pre.cloneContents());
      const t = comKidsToMd(box);
      lead = !t || /\n$/.test(t) ? "" : "<br>";
    }
  } catch (err) { /* без позиции — просто с новой строки */ lead = "<br>"; }
  document.execCommand("insertHTML", false, lead + html + "<br>");
}

function comEditorToMd(ed) {
  return comKidsToMd(ed).replace(/ /g, " ").replace(/\s+$/, "");
}

function placeFloat(el, anchor, dx) {
  const a = anchor.getBoundingClientRect();
  if (el.classList.contains("com-ed")) el.style.maxHeight = Math.max(162, Math.floor(window.innerHeight) - 13) + "px";   // v3.223: окно целиком в экране, поле ввода прокручивается
  const w = el.offsetWidth, h = el.offsetHeight;
  const W = w, H = h;
  el.style.left = Math.max(40, Math.min(window.innerWidth - W - 8, a.right - W + (dx || 0))) + "px";   // v3.419: слева 40 px — не под боковыми вкладками (🚫 🔗 ? 📍)
  const top = a.bottom + 6 + H < window.innerHeight ? a.bottom + 6 : Math.max(8, a.top - 6 - H);
  el.style.top = Math.max(8, Math.min(top, window.innerHeight - H - 8)) + "px";   // v3.223: нижний край не уходит за экран
}

// ---------- v3.472: скриншоты в комментарии ----------
function comShotDel(ids) {
  ids.forEach((sid) => { fetch("/api/com-shot/" + sid, { method: "DELETE" }).catch(() => {}); });
}
function comJpeg(im, px, q) {
  const k = Math.min(1, px / Math.max(im.naturalWidth, im.naturalHeight));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(im.naturalWidth * k)); c.height = Math.max(1, Math.round(im.naturalHeight * k));
  const g = c.getContext("2d");
  g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
  g.drawImage(im, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", q);
}
// JPEG до 1280 px (в лимит 750 тыс. знаков) + миниатюра 200 px
async function comShotPrepare(file) {
  const url = URL.createObjectURL(file);
  try {
    const im = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error("не картинка")); i.src = url; });
    let image = null;
    for (const [px, q] of [[1280, 0.85], [1280, 0.7], [1024, 0.7], [800, 0.65], [640, 0.6]]) {
      image = comJpeg(im, px, q);
      if (image.length <= 700000) break;
    }
    if (image.length > 700000) throw new Error("скриншот слишком большой");
    return { image, thumb: comJpeg(im, 200, 0.7) };
  } finally { URL.revokeObjectURL(url); }
}
let comHintT = null;
function comHint(msg) {
  const h = comEd && comEd.querySelector(".com-hint");
  if (!h) return;
  h.textContent = msg;
  clearTimeout(comHintT);
  comHintT = setTimeout(() => { if (h.isConnected) h.textContent = "Esc — отмена"; }, 3500);
}
let comUpBusy = 0;
async function comAddShots(ed, files) {
  const box = comEd;
  for (const f of files) {
    if (!comEd || comEd !== box) return;
    if (ed.querySelectorAll("img.com-img").length + comUpBusy >= COM_IMG_MAX) { comHint(`Не больше ${COM_IMG_MAX} скриншотов в комментарии`); return; }
    comUpBusy++;
    try {
      comHint("Загружаю скриншот…");
      const body = await comShotPrepare(f);
      const r = await fetch("/api/com-shot", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.id) throw new Error(d.error || "не загрузилось");
      (box._up = box._up || []).push(d.id);
      if (comEd !== box) { comShotDel([d.id]); return; }   // редактор закрыли, пока грузилось
      comInsertLine(ed, comImgHtml(d.id));
      comHint("Скриншот добавлен");
    } catch (err) {
      comHint("Скриншот: " + (err.message || err));
    } finally { comUpBusy--; }
  }
}
// просмотр на весь экран: клик по любому скриншоту комментария; Esc / клик — закрыть
let comLb = null, comLbIds = [], comLbI = 0;
function comLightbox(id, ids) {
  closeComLightbox();
  comLbIds = ids && ids.length ? ids : [id];
  comLbI = Math.max(0, comLbIds.indexOf(id));
  comLb = document.createElement("div");
  comLb.className = "com-lb";
  comLb.innerHTML = '<img alt="скриншот"><button type="button" class="com-lb-x" title="Закрыть (Esc)">×</button>'
    + '<button type="button" class="com-lb-nav com-lb-prev" title="Предыдущий (←)">‹</button><button type="button" class="com-lb-nav com-lb-next" title="Следующий (→)">›</button><span class="com-lb-n"></span>';
  comLb.addEventListener("mousedown", (e) => e.stopPropagation());   // редактор под ним не закрываем
  comLb.addEventListener("click", (e) => {
    const nav = e.target.closest && e.target.closest(".com-lb-nav");
    if (nav) { e.stopPropagation(); comLbGo(nav.classList.contains("com-lb-next") ? 1 : -1); return; }
    closeComLightbox();
  });
  document.body.appendChild(comLb);
  comLbShow();
}
function comLbShow() {
  if (!comLb) return;
  const n = comLbIds.length;
  comLb.querySelector("img").src = "/api/com-shot/" + comLbIds[comLbI];
  comLb.querySelectorAll(".com-lb-nav").forEach((b) => { b.hidden = n < 2; });
  comLb.querySelector(".com-lb-n").textContent = n > 1 ? `${comLbI + 1} / ${n}` : "";
}
function comLbGo(d) {
  const n = comLbIds.length;
  if (n < 2) return;
  comLbI = (comLbI + d + n) % n;
  comLbShow();
}
function closeComLightbox() { if (comLb) { comLb.remove(); comLb = null; } }
document.addEventListener("click", (e) => {
  const im = e.target.closest && e.target.closest("img.com-img");
  if (!im) return;
  e.preventDefault(); e.stopPropagation();
  const box = (comEd && comEd.contains(im) ? comEd : null) || (comPop && comPop.contains(im) ? comPop : null) || im.closest(".com-pop") || im.parentElement;
  const ids = [...box.querySelectorAll("img.com-img")].map((x) => x.dataset.id).filter(Boolean);
  comLightbox(im.dataset.id, ids);
}, true);
document.addEventListener("keydown", (e) => {
  if (!comLb) return;
  if (e.key === "Escape") { e.stopImmediatePropagation(); closeComLightbox(); }
  else if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); e.stopImmediatePropagation(); comLbGo(e.key === "ArrowRight" ? 1 : -1); }
}, true);

function hideComPop() {
  if (comPop) { comPop.remove(); comPop = null; }
  if (comDocs) { comDocs.remove(); comDocs = null; }
}

function showComPop(tri) {
  if (comEd) return;
  clearTimeout(comHideT);
  hideComPop();
  const tr = tri.closest("tr");
  const row = rows.find((r) => r.id === Number(tr.dataset.id));
  const k = Number(tri.dataset.k || 0);
  if (!row) return;
  const docs = k < 0 && window.tripDocs ? row.docs_n || 0 : 0;
  if (!comOf(row, k)) { if (docs) showComDocs(row, tri); return; }
  comPop = document.createElement("div");
  comPop.className = "com-pop";
  comPop.innerHTML = `<div class="com-hd">${comHead(row, k)} · комментарий — клик, чтобы изменить</div>${comMdToHtml(comOf(row, k))}`;
  document.body.appendChild(comPop);
  placeFloat(comPop, tri, 6);
  comPop.addEventListener("mouseenter", () => clearTimeout(comHideT));
  comPop.addEventListener("mouseleave", () => { comHideT = setTimeout(hideComPop, 250); });
  // v3.18: клик по полосе прокрутки — просто прокрутка, редактор не открываем
  const onBar = (e) => e.offsetX > comPop.clientWidth || e.offsetY > comPop.clientHeight;
  comPop.addEventListener("mousedown", (e) => { if (onBar(e)) e.stopPropagation(); });
  comPop.addEventListener("click", (e) => { e.stopPropagation(); if (onBar(e)) return; openComEditor(row.id, tri, k); });
  if (docs) showComDocs(row, tri);
}

// отдельная панель с документами трипа — справа от всплывающего комментария (нет места — слева; нет текста — у значка)
function showComDocs(row, tri) {
  comDocs = document.createElement("div");
  comDocs.className = "com-pop com-pop-docs";
  document.body.appendChild(comDocs);
  comDocs.addEventListener("mouseenter", () => clearTimeout(comHideT));
  comDocs.addEventListener("mouseleave", () => { comHideT = setTimeout(hideComPop, 250); });
  window.tripDocs.side(comDocs, String(row.id));
  const low = window.innerHeight * 0.51 - 8;     // панель не выше 49vh — вырастет после загрузки списка и не уйдёт за нижний край
  if (!comPop) { placeFloat(comDocs, tri, 6); comDocs.style.top = Math.max(8, Math.min(parseFloat(comDocs.style.top), low)) + "px"; return; }
  const r = comPop.getBoundingClientRect(), w = comDocs.offsetWidth;
  comDocs.style.left = (r.right + 6 + w <= window.innerWidth - 6 ? r.right + 6 : Math.max(6, r.left - w - 6)) + "px";
  comDocs.style.top = Math.max(8, Math.min(r.top, low)) + "px";
}

function closeComEditor(save) {
  if (!comEd) return;
  const id = Number(comEd.dataset.id);
  const k = Number(comEd.dataset.k || 0);
  const val = comEditorToMd(comEd.querySelector(".com-body"));
  const uploaded = comEd._up || [];
  if (window.tripDocs) window.tripDocs.unmount(comEd.querySelector(".com-docs"));
  comEd.remove();
  comEd = null;
  {   // v3.472: убранные из комментария скриншоты и загруженные в отменённой правке — удаляем (корзина трипов их не трогает)
    const row0 = rows.find((r) => r.id === id), before = row0 ? comImgIds(comOf(row0, k)) : [];
    const keep = save ? comImgIds(val) : before;
    // v3.478: с сервера удаляем только загруженное и не сохранённое; убранные из сохранённого комментария остаются
    // (иначе случайное «Удалить» стирало скриншоты безвозвратно); сироты — на разбор позже
    comShotDel(uploaded.filter((x) => !keep.includes(x) && !before.includes(x)));
  }
  if (save) {
    const row = rows.find((r) => r.id === id);
    if (row && comOf(row, k) !== val) {
      if (k < 0) { if (val) row.tcom = val; else delete row.tcom; }
      else if (!k) row.com = val;
      else if (row.extra && row.extra[k - 1]) {
        if (val) row.extra[k - 1].com = val; else delete row.extra[k - 1].com;
      }
      saveRows();
      renderRows();
    }
  }
}

function openComEditor(id, anchor, k) {
  hideComPop();
  closeComEditor(true);
  const row = rows.find((r) => r.id === id);
  if (!row) return;
  k = Number(k || 0);
  if (k > 0 && !(row.extra && row.extra[k - 1])) return;
  comEd = document.createElement("div");
  comEd.className = "com-ed";
  comEd.dataset.id = id;
  comEd.dataset.k = k;
  const ph = k < 0 ? "Заметка ко всему трипу: заказ, договорённости, что важно помнить…" : k ? "Адрес, контакты, окно, особенности точки…" : "Инструкция водителю, рефы, адрес, контакты…";
  comEd.innerHTML = `<div class="com-ed-hd">${comHead(row, k)} <span>· ${k < 0 ? "комментарий ко всему трипу" : k ? "комментарий к точке" : "комментарий"}</span></div>
    <div class="com-tb">
      <button type="button" data-a="b" title="Жирный (Ctrl+B)"><b>Ж</b></button>
      <button type="button" data-a="i" title="Курсив (Ctrl+I)"><i>К</i></button>
      <span class="com-tsep"></span>
      <button type="button" data-a="c" data-c="#222222" class="com-col" style="--c:#222222" title="Чёрный"></button>
      <button type="button" data-a="c" data-c="${COM_COLORS.b}" class="com-col" style="--c:${COM_COLORS.b}" title="Синий"></button>
      <button type="button" data-a="c" data-c="${COM_COLORS.r}" class="com-col" style="--c:${COM_COLORS.r}" title="Красный"></button>
      <span class="com-tsep"></span>
      <button type="button" data-a="undo" title="Отменить (Ctrl+Z)">↶</button>
      <button type="button" data-a="redo" title="Повторить (Ctrl+Y)">↷</button>
      <span class="com-tsep"></span>
      <button type="button" data-a="hr" title="Вставить разделитель отдельной строкой">———</button>
      <span class="com-tsep"></span>
      <button type="button" data-a="img" title="Скриншот: Ctrl+V, перетащить или выбрать файлы (до ${COM_IMG_MAX} на комментарий)">📎 Скриншот</button>
      <input type="file" class="com-file" accept="image/*" multiple hidden>
    </div>
    <div class="com-body" contenteditable="true" role="textbox" aria-multiline="true" data-ph="${ph}"></div>
    ${k < 0 ? '<div class="com-docs"></div>' : ""}
    <div class="com-ed-row">
      <button type="button" data-a="copy" title="Копирует текст для WhatsApp: *жирный*, _курсив_, без цветов">Скопировать</button>
      <button type="button" data-a="del" class="com-del">Удалить</button>
      <span class="com-sp"></span><span class="com-hint">Esc — отмена</span>
      <button type="button" data-a="ok" class="com-ok">Готово</button>
    </div>`;
  document.body.appendChild(comEd);
  const ed = comEd.querySelector(".com-body");
  ed.innerHTML = comMdToHtml(comOf(row, k));
  try { document.execCommand("styleWithCSS", false, false); } catch (err) { /* не критично */ }
  placeFloat(comEd, anchor);
  if (k < 0) comDocsMount(comEd, row);
  ed.focus();
  try {
    const rg = document.createRange();
    rg.selectNodeContents(ed);
    rg.collapse(false);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(rg);
  } catch (err) { /* курсор в конец — не критично */ }
  // кнопки панели не забирают фокус и выделение у поля
  comEd.querySelector(".com-tb").addEventListener("mousedown", (e) => e.preventDefault());
  // вставка — как простой текст; разметка WhatsApp (*…*, _…_) сразу становится видимой
  ed.addEventListener("paste", (e) => {
    e.preventDefault();
    const cd = e.clipboardData || window.clipboardData;
    const pics = Array.from((cd && cd.items) || []).filter((it) => it.kind === "file" && it.type.startsWith("image/")).map((it) => it.getAsFile()).filter(Boolean);
    // PDF и другие файлы (не картинки) из буфера — в документы трипа
    const other = k < 0 && window.tripDocs ? Array.from((cd && cd.files) || []).filter((f) => !f.type.startsWith("image/")) : [];
    if (other.length) { e.stopPropagation(); window.tripDocs.drop(other); }     // иначе окно документов примет тот же файл второй раз
    if (pics.length) comAddShots(ed, pics);
    if (pics.length || other.length) return;
    const t = (cd.getData("text/plain") || "").replace(/\r\n?/g, "\n");
    if (!t && k < 0) { comHint("В буфере нет файла — сохраните и перетащите"); return; }
    document.execCommand("insertHTML", false, comMdToHtml(t).replace(/\n/g, "<br>"));
  });
  ed.addEventListener("dragover", (e) => { if (Array.from(e.dataTransfer.types || []).includes("Files")) e.preventDefault(); });
  ed.addEventListener("drop", (e) => {
    const all = Array.from(e.dataTransfer.files || []);
    const pics = all.filter((f) => f.type.startsWith("image/"));
    if (k < 0 && window.tripDocs && all.length > pics.length) { e.preventDefault(); window.tripDocs.drop(all.filter((f) => !pics.includes(f))); }
    if (!pics.length) return;
    e.preventDefault();
    comAddShots(ed, pics);
  });
  const fileIn = comEd.querySelector(".com-file");
  fileIn.addEventListener("change", () => { comAddShots(ed, Array.from(fileIn.files || [])); fileIn.value = ""; });
  comEd.addEventListener("click", (e) => {
    e.stopPropagation();
    if (e.target.closest && e.target.closest(".com-docs")) { window.tripDocs.boxClick(e); return; }
    const btn = e.target.closest && e.target.closest("[data-a]");
    const a = btn && btn.dataset.a;
    if (a === "b") document.execCommand("bold");
    else if (a === "i") document.execCommand("italic");
    else if (a === "c") document.execCommand("foreColor", false, btn.dataset.c);
    else if (a === "undo") document.execCommand("undo");
    else if (a === "redo") document.execCommand("redo");
    else if (a === "hr") comInsertSep(ed);
    else if (a === "img") comEd.querySelector(".com-file").click();
    else if (a === "copy") {
      const txt = comPlain(comEditorToMd(ed));
      try {
        navigator.clipboard.writeText(txt).catch(() => {});
      } catch (err) { /* без буфера — ничего */ }
      btn.textContent = "Скопировано ✓";
      setTimeout(() => { if (btn) btn.textContent = "Скопировать"; }, 1200);
    } else if (a === "del") {
      // v3.478: удаление — карточка у места клика (раньше срабатывало сразу, комментарий и скриншоты пропадали без вопроса)
      const cur = comEditorToMd(ed);
      const doDel = () => { if (!comEd) return; ed.innerHTML = ""; closeComEditor(true); };
      if (!cur.trim()) { doDel(); return; }
      const n = comImgIds(cur).length;
      openSwapPop(btn, "Удалить комментарий", n ? `Вместе с ним уйдёт скриншотов: ${n}.` : "Текст комментария будет стёрт.",
        [{ text: "Отмена" }, { text: "Удалить", ok: true, fn: doDel }]);
    } else if (a === "ok") {
      closeComEditor(true);
    }
  });
}

(function () {
  const tbody = document.getElementById("fleet-tbody");
  tbody.addEventListener("mouseover", (e) => {
    const t = e.target.closest && e.target.closest(".com-tri, .com-ic.has");
    if (t) showComPop(t);
  });
  tbody.addEventListener("mouseout", (e) => {
    if (e.target.closest && e.target.closest(".com-tri, .com-ic.has")) comHideT = setTimeout(hideComPop, 250);
  });
  tbody.addEventListener("click", (e) => {
    const t = e.target.closest && e.target.closest(".com-tri");
    if (!t) return;
    e.stopPropagation();
    openComEditor(Number(t.closest("tr").dataset.id), t, Number(t.dataset.k || 0));
  });
  document.addEventListener("mousedown", (e) => {
    if (comEd && !comEd.contains(e.target)) closeComEditor(true);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && comEd) closeComEditor(false);
  });
  // v3.19: прокрутка внутри попапа/редактора комментария его не закрывает
  window.addEventListener("scroll", (e) => {
    const t = e.target;
    if (t && t.nodeType === 1 && t.closest && t.closest(".com-pop, .com-ed")) return;
    hideComPop();
  }, true);
})();
