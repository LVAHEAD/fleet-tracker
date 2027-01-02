/*
fleet-sort-filter.js — сортировка Флота (L → O / O → L / руками) и фильтр L/O (v3.79, вынесено из app.js).
sortMode / manualOrder / displayOrder / loFilter (состояние из localStorage читается при загрузке), computeOrder, resort, orderedRows,
pointOf, firstOpenIdx, rowLoKind, stripeRow, rowPassesFilter. Переменные присваиваются и из app.js — общая область видимости скриптов страницы, как и раньше.
Опирается на глобалы app.js (rows, lastCalcText, renderRows, rowPassesOwn, parseDeliveryWindow), вызываемые во время работы. Грузится ДО app.js.
*/

// ---------- v1.53: сортировка Флота ----------
// LO / OL — погрузки/выгрузки первыми, внутри по срочности;
// manual — руками (перетаскивание ⠿, на телефоне ↑/↓ в меню ⋯; новые строки — в конец). Строки без L/O — в конце.
// v3.29: режима «как добавляли» больше нет — сохранённый (и умолчание) стал «руками» с порядком добавления.
// Пересортировка только при загрузке, "Обновить всё" и смене режима — не при автообновлении.
const SORT_MODES = ["LO", "OL", "manual", "load"];
let sortMode = "manual";
let manualOrder = [];
try {
  const saved = localStorage.getItem("fleetSort");
  if (SORT_MODES.includes(saved)) {
    sortMode = saved;
    manualOrder = JSON.parse(localStorage.getItem("fleetManualOrder") || "[]");
  } else {
    // было «как добавляли» или ничего: старый ручной порядок не берём — таблица не сдвинется
    localStorage.setItem("fleetSort", "manual");
    localStorage.setItem("fleetManualOrder", "[]");
  }
} catch (e) { /* без localStorage — порядок по умолчанию */ }
let displayOrder = null;   // зафиксированный порядок id между пересортировками

// v3.173: последнее направление (LO / OL) для кнопки «L → O ⇄ O → L»; после «руками» кнопка показывает его же
function sortDir() {
  if (sortMode === "LO" || sortMode === "OL") return sortMode;
  try { const d = localStorage.getItem("fleetSortDir"); if (d === "LO" || d === "OL") return d; } catch (e) { /* ignore */ }
  return "LO";
}

function saveSortState() {
  try {
    if (sortMode === "LO" || sortMode === "OL") localStorage.setItem("fleetSortDir", sortMode);
    localStorage.setItem("fleetSort", sortMode);
    localStorage.setItem("fleetManualOrder", JSON.stringify(manualOrder));
  } catch (e) { /* ignore */ }
}

// v3.10: ключ сортировки — TimeSlot первой непройденной точки (начало окна, иначе срок);
// без TimeSlot — null (такие строки в конце своей группы, в порядке добавления).
// Опаздывающие наверх не поднимаем.
function slotKey(row) {
  const k = firstOpenIdx(row);
  if (k < 0) return null;
  // v3.100: у открытой точки TimeSlot пустой — берём TimeSlot следующих точек (первая заполненная)
  const n = 1 + (row.extra ? row.extra.length : 0);
  let j = k;
  while (j < n - 1 && !String((pointOf(row, j) || {}).delivery || "").trim()) j++;
  const p = pointOf(row, j);
  const w = p ? parseDeliveryWindow(p.delivery) : null;
  const t = w ? (w.start || w.end) : null;
  return t ? t.getTime() : null;
}

// Сортировка «загрузка»: по дате Delivery первой точки ① (день, ДД.ММ — как в плашке под клиентом), ранняя выше;
// внутри одной даты — по клиенту (алфавит, регистр не важен), затем по времени, затем по порядку добавления.
// Пройдена точка ① или нет — не важно (дата загрузки трипа); без даты — в конец, в порядке добавления.
function loadKey(row) {
  const w = String(row.delivery || "").trim() ? parseDeliveryWindow(row.delivery) : null;
  const t = w ? (w.start || w.end) : null;
  if (!t) return null;
  return { day: new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime(), t: t.getTime() };
}

// v3.81: трип ждёт «✓ Завершён» — все точки пройдены и этот человек может его завершить
function awaitsComplete(row) {
  const c = lastCalcText[row.id] || (row && row.unit && typeof manualDoneCalc === "function" ? manualDoneCalc(row) : null);   // 13.11: без расчёта — по ручным ✓
  return !!(row && row.unit && c && c.allDone && window.fleetCanComplete && window.fleetCanComplete(row));
}
// v3.81: такие трипы всегда наверху при любой сортировке (порядок между ними и остальных — прежний)
function computeOrder() {
  const base = computeBaseOrder();
  const byId = new Map(rows.map((r) => [r.id, r]));
  const up = base.filter((id) => byId.has(id) && awaitsComplete(byId.get(id)));
  if (!up.length) return base;
  const upSet = new Set(up);
  return up.concat(base.filter((id) => !upSet.has(id)));
}
function computeBaseOrder() {
  if (sortMode === "manual") {
    const pos = new Map(manualOrder.map((id, i) => [id, i]));
    const known = rows.filter((r) => pos.has(r.id)).sort((a, b) => pos.get(a.id) - pos.get(b.id));
    const rest = rows.filter((r) => !pos.has(r.id));
    manualOrder = known.concat(rest).map((r) => r.id);
    saveSortState();
    return manualOrder.slice();
  }
  if (sortMode === "LO" || sortMode === "OL") {
    const rank = sortMode === "LO" ? { L: 0, O: 1 } : { O: 0, L: 1 };
    const idx = new Map(rows.map((r, i) => [r.id, i]));
    return loadPairs(rows.slice().sort((a, b) => {
      const la = rowLoKind(a), lb = rowLoKind(b);
      const ra = la in rank ? rank[la] : 2, rb = lb in rank ? rank[lb] : 2;
      if (ra !== rb) return ra - rb;
      if (ra === 2) return idx.get(a.id) - idx.get(b.id);
      const ka = slotKey(a), kb = slotKey(b);
      if (ka != null && kb != null && ka !== kb) return ka - kb;
      if ((ka == null) !== (kb == null)) return ka == null ? 1 : -1;
      return idx.get(a.id) - idx.get(b.id);
    }));
  }
  if (sortMode === "load") {
    const idx = new Map(rows.map((r, i) => [r.id, i]));
    const key = new Map(rows.map((r) => [r.id, loadKey(r)]));
    const cl = (r) => String(r.client || "").trim();
    const sorted = rows.slice().sort((x, y) => {
      const kx = key.get(x.id), ky = key.get(y.id);
      if ((kx == null) !== (ky == null)) return kx == null ? 1 : -1;
      if (kx && kx.day !== ky.day) return kx.day - ky.day;
      const c = cl(x).localeCompare(cl(y), "ru", { sensitivity: "base" });   // пустой клиент — раньше имён
      if (c) return c;
      if (kx && kx.t !== ky.t) return kx.t - ky.t;
      return idx.get(x.id) - idx.get(y.id);
    });
    return loadPairs(sorted);
  }
  return rows.map((r) => r.id);
}

// v3.255: при «только машины с 2+ трипами» трипы одной машины идут подряд; пара стоит там, где стоит первый из её трипов по сортировке.
// Внутри машины: трип на выгрузке (первая непройденная точка O) — сверху, на загрузке (L) — ниже
function loadPairs(sorted) {
  const ids = sorted.map((r) => r.id);
  if (typeof unitMultiOnly === "undefined" || !unitMultiOnly) return ids;
  const by = new Map();
  const live = (r) => !awaitsComplete(r);   // v3.256: «Завершить» в пары не входит
  sorted.forEach((r) => { const k = r.unit && live(r) ? unitKey(r.unit) : ""; if (k) { if (!by.has(k)) by.set(k, []); by.get(k).push(r.id); } });
  const rank = { O: 0, L: 2 }, byId = new Map(sorted.map((r) => [r.id, r]));
  const kind = (id) => { const k = rowLoKind(byId.get(id)); return k in rank ? rank[k] : 1; };
  by.forEach((g) => g.sort((a, b) => kind(a) - kind(b)));   // равные — в прежнем порядке
  const out = [], done = new Set();
  sorted.forEach((r) => {
    if (done.has(r.id)) return;
    const g = r.unit && live(r) ? by.get(unitKey(r.unit)) : null;
    (g && g.length > 1 ? g : [r.id]).forEach((id) => { out.push(id); done.add(id); });
  });
  return out;
}

function resort() {
  displayOrder = computeOrder();
  renderRows();
}

function orderedRows() {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const out = [];
  const seen = new Set();
  (displayOrder || rows.map((r) => r.id)).forEach((id) => {
    if (byId.has(id)) { out.push(byId.get(id)); seen.add(id); }
  });
  rows.forEach((r) => { if (!seen.has(r.id)) out.push(r); });   // новые строки — в конец
  return out;
}

// ---------- v1.78: фильтр L/O во Флоте ----------
// v3.10: строка — по L/O первой НЕПРОЙДЕННОЙ точки; если у неё нет отметки — по следующей;
// иначе только в "Все". Пустые строки (без машины) видны всегда. v3.26: и на карте — спрятанные строки без машинок и целей.
// Тот же признак — полоска строки и сортировка L → O / O → L.
let loFilter = "all";
// только что добавленные пустые строки (до перезагрузки) видны и при «O» — иначе строка пропадает, не успев получить машину
const freshEmptyIds = new Set();
try { loFilter = localStorage.getItem("fleet-lo-filter") || "all"; } catch (e) {}
if (!["all", "L", "O"].includes(loFilter)) loFilter = "all";
// точка k: 0 — основная (row.lo / row.delivery), k ≥ 1 — row.extra[k - 1]
function pointOf(row, k) {
  // v3.108: у встречи с траком / перецепа тип нейтральный (ptLo, trailer-swap.js)
  if (k === 0) return { lo: ptLo(row), delivery: row.delivery };
  const x = row.extra && row.extra[k - 1];
  return x ? { lo: ptLo(x), delivery: x.delivery } : null;
}
// v3.136: последние известные авто-✓ строки. Пока lastCalcText сброшен (вставили / убрали точку, идёт пересчёт),
// тип строки считается по ним — иначе пройденная ① на миг «открывалась», строка меняла L / O и пряталась фильтром.
const lastDoneFlags = {};
// после вставки (delta > 0) / удаления (delta < 0) точки с номером pos флаги сдвигаются вместе с точками
function shiftDoneFlags(id, pos, delta) {
  const c = lastCalcText[id];
  const src = (c && c.doneFlags) || lastDoneFlags[id];
  if (!Array.isArray(src)) return;
  const fl = src.slice();
  if (delta > 0) fl.splice(pos, 0, { done: false }); else fl.splice(pos, 1);
  lastDoneFlags[id] = fl;
}
// индекс первой непройденной точки (ручные отметки row.done важнее авто), -1 — все пройдены
function firstOpenIdx(row) {
  const n = 1 + (row.extra ? row.extra.length : 0);
  const c = lastCalcText[row.id];
  const fl = c ? c.doneFlags : lastDoneFlags[row.id];
  const man = row.done || {};
  for (let k = 0; k < n; k++) {
    const d = man[k] === true ? true : man[k] === false ? false : !!(fl && fl[k] && fl[k].done);
    if (!d) return k;
  }
  return -1;
}
function rowLoKind(row) {
  const k = firstOpenIdx(row);
  if (k < 0) return "";
  // v3.110: цвет — первая непройденная точка с меткой L или O (точки без метки пропускаем)
  const isLo = (p) => p && (p.lo === "L" || p.lo === "O");
  for (let i = k; ; i++) {
    const p = pointOf(row, i);
    if (!p) return "";
    if (isLo(p)) return p.lo;
  }
}
function stripeRow(tr, row) {
  tr.classList.remove("lo-row-L", "lo-row-O");
  const kind = rowLoKind(row);
  if (kind) tr.classList.add(`lo-row-${kind}`);
}
function rowHasLo(row) {
  for (let i = 0; ; i++) {
    const p = pointOf(row, i);
    if (!p) return false;
    if (p.lo === "L" || p.lo === "O") return true;
  }
}
function rowPassesFilter(row) { return rowPassesFilterWith(row, rowPassesOwn); }
// ownPass — проверка «диспетчер»: таблица — rowPassesOwn, Карта Флота — свой фильтр (map-disp-filter.js); L / O и клиент общие
function rowPassesFilterWith(row, ownPass) {
  // v3.321: «только эта машина» (кнопка в карточке трипов, unit-filter.js) — поверх диспетчера, L / O, клиента, даты и фильтра машин
  if (typeof unitFocus !== "undefined" && unitFocus) return !!row.unit && unitKey(row.unit) === unitFocus;
  const listed = typeof listUnits === "function" ? listUnits() : null;   // v3.466: список машин — поверх всех фильтров
  if (listed) return !!row.unit && listed.includes(unitKey(row.unit));
  // пустая строка (трип в подготовке, без машины) — только у своего диспетчера; клиент и L не относятся; фильтр «O» её прячет
  // v3.188: дата (TimeSlot) относится и к ней; только что добавленную пустую строку не прячем, чтобы не пропала при вводе
  if (!row.unit) {
    if (loFilter === "O" && !freshEmptyIds.has(row.id)) return false;
    return ownPass(row) && rowPassesClient(row) && ((freshEmptyIds.has(row.id) && !clientName(row)) || rowPassesSlot(row));   // v3.278: если клиент уже вписан — фильтр по клиентам действует; v3.313: и фильтр по дате тоже
  }
  if (!ownPass(row)) return false;   // v2.01 / v3.11
  // v3.246: строку, созданную в этой вкладке, не прячем фильтрами L / O, клиента, машин и даты, пока у её точек нет метки L / O (v3.278: и пока не вписан клиент)
  if (freshEmptyIds.has(row.id) && !rowHasLo(row) && !clientName(row)) return true;   // v3.278: «свежая» — только пока не вписан клиент; дальше — фильтры как у всех (раньше такая строка висела до перезагрузки вкладки)
  // v3.278: ждущие «✓ Завершён» (v3.81) тоже подчиняются фильтрам — при любом включённом фильтре видны только подходящие трипы (решение Владимира 05.11); наверху списка они по-прежнему
  if (!rowPassesClient(row)) return false;   // v3.114: фильтр по клиентам (client-filter.js)
  if (!rowPassesUnit(row)) return false;     // v3.204: фильтр по машинам (unit-filter.js)
  if (!rowPassesSlot(row)) return false;     // v3.144: фильтр-календарь по TimeSlot (slot-filter.js)
  if (loFilter === "all") return true;
  // 13.11: ждущие «✓ Завершён» видны у диспетчера в фильтре O; фильтры клиента / машин / даты выше действуют на них по-прежнему (v3.278)
  const waitsDone = loFilter === "O" && awaitsComplete(row);
  return waitsDone || rowLoKind(row) === loFilter;
}
