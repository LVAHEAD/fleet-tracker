// v3.444: вынесено из app.js — общая ширина правых панелей, SIDE_KEEP, очередь Google Maps, ⏱ из строки.

// v1.24: несколько вкладок могут ждать загрузки Google Maps — очередь вместо одного колбэка
// v3.34: одна ширина всех боковых панелей (🗺, 📓, ⏱): потянул одну — такими же стали остальные.
// --sidepw — ширина панелей (помнит браузер, "side-w2"), умолчание 500, тянуть можно от 400; --sidew (500) — запасное значение: таблица сужается на --sidepw — за счёт колонки «Примечание» (v3.490).
window.sidePanelW = (() => {
  // v3.437: без zoom 0,81 — px экрана: 500 → 405, 380 → 308; ширина хранится под новым ключом, старая (×0,81) переносится
  const KEY = "side-w2", OLD_KEY = "side-w", DEF = 500, MIN = 400;
  const root = document.documentElement;
  let cur = DEF;
  const clamp = (w) => Math.max(MIN, Math.min(Math.round(window.innerWidth * 0.85), Math.round(w)));
  function set(w) {
    cur = clamp(w);
    root.style.setProperty("--sidepw", cur + "px");
    document.querySelectorAll(".w-label").forEach((l) => { l.textContent = cur + " px"; });
    document.querySelectorAll(".map-resize, .ec-resize, .nb-resize, .bp-resize").forEach((h) => {
      h.title = `Ширина ${cur} px (по умолчанию ${DEF}, у всех панелей одна) — потянуть шире / уже; шире ${DEF} — наползает на таблицу`;
    });
    return cur;
  }
  function save() { try { localStorage.setItem(KEY, String(cur)); } catch (e) { /* ignore */ } }
  // тянуть за левый край: bodyCls — класс на body на время (прячет переходы, показывает px), onEnd — после
  function drag(e, bodyCls, onEnd) {
    e.preventDefault();
    document.body.classList.add(bodyCls);
    const move = (ev) => set((window.innerWidth - ev.clientX));
    const up = () => {
      document.removeEventListener("mousemove", move);
      document.removeEventListener("mouseup", up);
      document.body.classList.remove(bodyCls);
      save();
      if (onEnd) onEnd();
    };
    document.addEventListener("mousemove", move);
    document.addEventListener("mouseup", up);
  }
  try {
    cur = Number(localStorage.getItem(KEY)) || Math.round(Number(localStorage.getItem(OLD_KEY)) * 0.81) || DEF;
  } catch (e) { /* ignore */ }
  set(cur);
  window.addEventListener("resize", () => set(cur));
  return { get: () => cur, set, save, drag, DEF };
})();

/* v3.32: левый край страницы не скачет при открытии боковой панели. Без панели страница по центру (большой экран)
   или от края (до 1500 px); перед открытием замеряем, где левый край, и держим его там (--side-ml, в px страницы
   с учётом зума). Пока панель открыта и меняется окно — двигаем пропорционально ширине окна. */
let sideMlFrac = null;
function sideMarginFix() {
  const b = document.body;
  if (!b.classList.contains("map-open") && !b.classList.contains("nb-open") && !b.classList.contains("calc-open") && !b.classList.contains("bell-open")) {
    const left = b.getBoundingClientRect().left;
    sideMlFrac = window.innerWidth ? Math.max(0, left) / window.innerWidth : 0;
  }
  sideMarginApply();
}
function sideMarginApply() {
  if (sideMlFrac == null) return;
  const frac = window.innerWidth >= 1100 ? sideMlFrac : 0;   // v3.35: страница во всю ширину — отступ 0, без подстановки 2,5 %
  document.documentElement.style.setProperty("--side-ml", Math.round(frac * window.innerWidth) + "px");
}
window.addEventListener("resize", sideMarginApply);

/* v3.31: исключения из закрытия боковых панелей кликом мимо (с v3.53 такого закрытия нет, список — для notebook.js) (клик по строке —
   маршрут на карте, данные машины в калькулятор), всплывашек из строки (комментарий, прицеп, корзина,
   ✓ завершённые), фильтров и сортировки над таблицей. Нажатие ловим до обработчиков (capture): всплывашка
   может закрыться раньше, чем мы посмотрим, где был клик. */
const SIDE_KEEP = [
  ".map-panel", ".nb-panel", ".ec-panel", ".map-tab", ".nb-tab", ".calc-tab",
  "#fleet-tbody tr", ".sort-bar",
  ".com-pop", ".com-ed", ".trl-ed", ".trl-ed-near", ".trash-pop", ".trash-btn", ".done-pop", ".done-btn",
  ".nb-modal-bg", ".tabs-more-wrap", ".fleet-toast", ".pac-container", ".cor-pop",
  "[data-tab]",   // v3.36: смена вкладки аппы панель не закрывает (карта вернётся при возврате во Флот)
].join(", ");
/* v3.53: правые панели сами не закрываются — ни кликом мимо, ни при смене вкладки. Закрывает только свой ярлык
   или крестик; открытие одной панели закрывает другую (это действие диспетчера). SIDE_KEEP читает notebook.js
   (страница /notebook), поэтому константа оставлена. */

/* «Архив трипов» (решение Владимира 25.12): при входе боковые панели закрываются, а открытая там ложится поверх таблицы
   (body.tab-archive в style.css). Уходим из архива — возвращаем те, что были открыты, если вместо них не открыли другую. */
let sideBack = null;
function sideForTab(target) {
  const b = document.body, arch = target === "archive" || target === "pallets";   // v3.510: «Паллетнику» тоже нужна вся ширина
  if (arch === b.classList.contains("tab-archive")) return;
  const nb = typeof Notebook !== "undefined" ? { open: Notebook.open, close: Notebook.close, isOpen: () => b.classList.contains("nb-open") } : null;
  const right = [window.fleetMapPanel, nb, window.etaCalc, window.fleetBellPanel].filter(Boolean);
  if (arch) {
    const unit = window.etaCalcUnit;                 // ⏱ при закрытии забывает машину строки — вернём её вместе с панелью
    const r = right.find((p) => p.isOpen()), l = window.leftPanel && window.leftPanel.isOpen();
    sideBack = { r, l, ec: r && r === window.etaCalc && unit && ecLast ? ecLast : null };
    right.forEach((p) => { if (p.isOpen()) p.close(); });
    if (l) window.leftPanel.close();
    b.classList.add("tab-archive");
    return;
  }
  b.classList.remove("tab-archive");
  const back = sideBack || {};
  sideBack = null;
  if (back.r && !right.some((p) => p.isOpen())) {
    if (back.ec) ecFromRow(back.ec.id, true, back.ec.k); else back.r.open();
  }
  if (back.l && !window.leftPanel.isOpen()) window.leftPanel.open();
}

window.whenGoogleMaps = function (fn) {
  if (window.googleMapsReady) fn();
  else (window._gmQueue = window._gmQueue || []).push(fn);
};

// все точки трипа: номер, имя, км, ETA, пройденные — со временем факта (⏱ и «Пройденный путь» на карте)
function tripPts(row, c) {
  const first = c.ecAt || 0;
  // v3.481: все точки трипа для меток на шкале ⏱: номер, имя, км от машины, ETA как во Флоте; пройденные — со временем факта
  const pts = [{ target: row.target }].concat(row.extra || []).map((x, j) => {
    const ce = j >= 1 ? (c.extra || [])[j - 1] : null, fl = (c.doneFlags || [])[j] || {};
    const man = (row.done || {})[j], done = man === true ? true : man === false ? false : !!fl.done;
    const sw = j === 0 ? row.swap : x.swap;   // v3.492: перецеп — «История трипа» идёт за грузом
    if (ce && ce.error && !sw) return null;
    const at = done ? (j >= 1 ? (ce && ce.done_at) : fl.at) : null;
    const kmj = done ? null : (j === first ? c.ecKm : (ce && ce.dist_km != null ? Number(ce.dist_km) : null));
    const eta = done ? null : (j === first ? c.etaStr : ce && (ce.eta_tacho || ce.eta_local));
    return { n: j + 1, name: String(x.target || "").trim(), done, lo: (j === 0 ? row.lo : x.lo) || "", delivery: (j === 0 ? row.delivery : x.delivery) || "", at: at ? String(at) : null, km: kmj != null && !isNaN(kmj) ? kmj : null, eta: eta || null,
      // время клика ручной ✓ — не проезд точки: в пройденный путь и «Историю трипа» не берём (NV-8372, крюк +2000 км); у перецепа оно и есть момент
      hat: done && fl.at && (sw || fl.msrc !== "click") ? String(fl.at) : null,   // v3.492: ✓ по Берлину (at у ②+ — местное время страны точки)
      swap: sw && sw.from && sw.to ? { from: sw.from, to: sw.to, swap_at: sw.at || null, msrc: fl.msrc || null, auto: !!fl.auto } : null };
  }).filter(Boolean);
  return pts;
}

// v3.31: открыт ⏱ калькулятор — клик по строке передаёт ему км до первой непройденной точки, линию маршрута
// и данные тахографа (всё из последнего расчёта строки, без новых запросов)
// v3.48: клик по значку страны — калькулятор открывается сам (force), расчёт — от точки k (если кликнули у точки Таргета)
let ecLast = null;   // v3.459: какая строка и точка (k) сейчас в ⏱ — чтобы ↻ строки обновил именно её
function ecResync(id) {   // v3.459: ↻ у строки — открытый ⏱ с этой машиной сразу получает свежие км, маршрут и позицию
  if (!window.etaCalc || !window.etaCalc.isOpen()) return;
  const row = rows.find((r) => r.id === id);
  if (!row || !row.unit || window.etaCalcUnit !== row.unit) return;
  ecFromRow(id, false, ecLast && ecLast.id === id ? ecLast.k : null);
}
function ecFromRow(id, force, k) {
  if (!window.etaCalc) return;
  ecLast = { id, k: k != null ? k : null };
  if (!window.etaCalc.isOpen()) {
    if (!force) return;
    window.etaCalc.open();
    if (!window.etaCalc.isOpen()) return;       // телефон — калькулятора нет
  }
  const row = rows.find((r) => r.id === id);
  if (!row) return;
  const c = lastCalcText[id] || {};
  const at = k != null ? k : (c.ecAt || 0);
  const pt = at === 0 ? row.target : ((row.extra || [])[at - 1] || {}).target;
  const pos = rowPositions[id];
  let km = c.ecKm != null ? c.ecKm : null;
  if (k != null && k !== (c.ecAt || 0)) {        // у другой точки — км от машины до неё по цепочке
    const ce = k >= 1 ? (c.extra || [])[k - 1] : null;
    km = ce && !ce.done && ce.dist_km != null ? Number(ce.dist_km) : null;
  }
  // v3.52: линия — до той точки, у значка которой кликнули: машина → первая непройденная + плечи extraPolys до точки k
  let poly = (pos && pos.polyline) || null;
  const first = c.ecAt || 0;
  let via = null;   // v3.450: промежуточные точки до той, у значка которой кликнули — номерные маркеры на карте ⏱ (цель и ETA — в подсказке)
  if (k != null && k !== first) {
    poly = null;
    if (pos && pos.polyline && k > first && window.google && google.maps.geometry) {
      const enc = google.maps.geometry.encoding;
      const legs = [pos.polyline].concat((pos.extraPolys || []).slice(first, k));
      if (legs.every(Boolean)) {
        const path = [];
        legs.forEach((e) => enc.decodePath(e).forEach((p) => path.push(p)));
        poly = enc.encodePath(path);
        via = [];
        for (let j = first; j < k; j++) {          // точка j (0 — основной таргет) лежит в конце плеча j - first
          const lp = enc.decodePath(legs[j - first]), end = lp[lp.length - 1];
          const ce = j >= 1 ? (c.extra || [])[j - 1] : null;
          const tgt = j === 0 ? row.target : ((row.extra || [])[j - 1] || {}).target;
          const eta = j === 0 ? c.etaStr : (ce && (ce.eta_tacho || ce.eta_local));
          if (end) via.push({ lat: end.lat(), lng: end.lng(), n: j + 1, target: String(tgt || "").trim(), eta: eta || "" });
        }
      }
    }
  }
  // v3.112: км 0 (машина уже на точке) — маркеры машины и первой непройденной точки вместо маршрута
  // (после v3.116: «первая непройденная» — не обязательно ①: у OI-1781 ① пройдена, машина стоит на ②, клик у ②)
  const pinPos = rowPositions[id];
  const pins = km === 0 && at === first && pinPos && pinPos.unitLat != null && pinPos.targetLat != null
    ? { unit: [pinPos.unitLat, pinPos.unitLng], target: [pinPos.targetLat, pinPos.targetLng] } : null;
  // v3.159: пройденная точка — на карте ⏱ только маркер машины, центр на ней, зум 5 (маршрут не рисуем)
  const passed = !!(c.doneFlags && c.doneFlags[at] && c.doneFlags[at].done);
  // завершённый трип (все точки ✓): клик по строке или флагу — тоже машина на карте, подпись — последняя точка
  const finished = !!(c.doneFlags && c.doneFlags.length && c.doneFlags.every((f) => f.done));
  const pts = tripPts(row, c);
  if ((k != null || finished) && passed && pinPos && pinPos.unitLat != null) {
    const n = k != null ? at : c.doneFlags.length - 1;
    const tgt = n === 0 ? row.target : ((row.extra || [])[n - 1] || {}).target;
    window.etaCalc.fromRow({ unit: row.unit || "", point: ((STOP_NUM[n + 1] || "") + " " + String(tgt || "").trim()).trim(),
      unitOnly: { lat: pinPos.unitLat, lng: pinPos.unitLng }, pts });   // v3.491: pts — для «Истории трипа» и у пройденной точки / завершённого трипа
    return;
  }
  window.etaCalc.fromRow({
    unit: row.unit || "", pts, point: ((STOP_NUM[at + 1] || "") + " " + String(pt || "").trim()).trim(),
    km, seed: c.ecSeed || null, tz: (k == null || k === first) ? (c.ecTz || null) : null, polyline: poly, via, pins, weekly: c.weekly || null,   // v3.333: срок недельного отдыха — красные отметки в ⏱
  });
}

// v3.130: клик по плашке «(N) на точке» — зум 17 на машине. Открыт ⏱ — остаётся, зум 17 на его мини-карте;
// иначе выбираем строку и открываем Карту Флота (панели делят место — ⏱ при этом не закрываем лишний раз).
function otPillClick(id) {
  drawRoute(id);
  const pos0 = rowPositions[id];
  if (window.etaCalc && window.etaCalc.isOpen()) {
    ecFromRow(id);
    if (pos0 && pos0.unitLat != null) window.etaCalc.focusMap(pos0.unitLat, pos0.unitLng, 17);   // v3.131: зум 17 при любом км
    return;
  }
  if (window.fleetMapPanel && !window.fleetMapPanel.isOpen()) window.fleetMapPanel.open();
  const pos = rowPositions[id];
  if (typeof map !== "undefined" && map && pos && pos.unitLat != null) {
    map.setCenter({ lat: pos.unitLat, lng: pos.unitLng });
    map.setZoom(17);
    setTimeout(() => { map.setCenter({ lat: pos.unitLat, lng: pos.unitLng }); map.setZoom(17); }, 320);   // панель выехала — карта пересчитала размер
  }
}
