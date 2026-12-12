/* v3.204: фильтр по машинам во Флоте. Клик по заголовку «Машина» — окно со списком машин, которые сейчас есть
во Флоте (по алфавиту, `НОМЕР · число трипов`), галочки (несколько сразу), поиск сверху, «ОК» и «Сбросить» справа от поиска.
v3.465: фильтр применяется по «ОК» или Enter; клик мимо окна / Esc — отмена; «Сбросить» и «2+ трипами» — сразу.
Фильтруем только по номеру машины (тягач); прицеп не трогаем. Пока фильтр включён, заголовок подсвечен синим.
Складывается с «Мои / Все», диспетчером, L / O, клиентом и TimeSlot (rowPassesFilter в fleet-sort-filter.js, он же — Карта Флота);
порядок строк не меняет; запоминается после F5 (localStorage, как остальные фильтры). Строки без машины видны всегда.
Трипы, ждущие «✓ Завершён», видны при любом фильтре по машинам (awaitsComplete раньше rowPassesUnit).
Список в окне считает только трипы выбранного диспетчера («Все» — весь Флот).
Клик по заголовку отличается от перетаскивания колонки (col-order.js): drag не даёт click.
Чистые функции — unitKey, unitList, rowPassesUnit, unitSlot (тест на node: tests/test_v3204.py).
Опирается на глобалы app.js (rows, renderRows) — во время работы. Грузится ДО app.js. */

// v3.205: свой набор машин у каждой пары «диспетчер × режим»: ключ «кто|режим» (кто: all или e-mail диспетчера, режим: all / L / O).
// Переключился на другого диспетчера или на L / O, выбрал своё, вернулся — прежний набор на месте.
let unitFilters = {};
try {
  const v = JSON.parse(localStorage.getItem("fleet-unit-filter") || "null");
  const clean = (x) => (Array.isArray(x) ? x.filter((k) => typeof k === "string" && k) : []);
  if (Array.isArray(v)) ["all", "L", "O"].forEach((m) => { unitFilters["all|" + m] = clean(v); });   // v3.204: был один общий набор — переносим во все режимы «Все»
  else if (v && typeof v === "object") Object.keys(v).forEach((k) => {
    if (k.includes("|")) unitFilters[k] = clean(v[k]);
    else if (["all", "L", "O"].includes(k)) unitFilters["all|" + k] = clean(v[k]);   // набор по режимам без диспетчера
  });
} catch (e) {}
// v3.247: галочка «только машины с 2+ трипами» (одна на все режимы, запоминается после F5); трипы считаем по всему Флоту
let unitMultiOnly = false;
try { unitMultiOnly = localStorage.getItem("fleet-unit-multi") === "1"; } catch (e) {}
function unitTripCount(unit) {
  const k = unitKey(unit);
  if (!k || typeof rows === "undefined") return 0;
  // v3.256: трип, ждущий «✓ Завершить», в счёт не идёт
  return rows.filter((r) => r && r.unit && unitKey(r.unit) === k && !(typeof awaitsComplete === "function" && awaitsComplete(r))).length;
}
function unitSlot() {
  let who = "all", lo = "all";
  try { who = ownFilter === "mine" ? fleetMe() : ownFilter; } catch (e) { /* dispatchers.js ещё не загружен */ }
  try { if (loFilter === "L" || loFilter === "O") lo = loFilter; } catch (e) { /* fleet-sort-filter.js ещё не загружен */ }
  return String(who || "all").toLowerCase() + "|" + lo;
}
function curUnits() { return unitFilters[unitSlot()] || []; }

function unitKey(unit) { return String(unit || "").toUpperCase().replace(/\s+/g, ""); }

// список для окна: машины строк Флота + выбранные, которых сейчас нет (count 0)
function unitList(rowsArr, selected) {
  const by = new Map();
  (rowsArr || []).forEach((r) => {
    if (!r || !r.unit) return;
    const key = unitKey(r.unit);
    if (!key) return;
    const it = by.get(key);
    if (it) it.count++;
    else by.set(key, { key, name: String(r.unit).trim().replace(/\s+/g, " "), count: 1, on: false });
  });
  (selected || []).forEach((k) => {
    if (by.has(k)) by.get(k).on = true;
    else by.set(k, { key: k, name: k, count: 0, on: true });
  });
  return [...by.values()].sort((a, b) => a.name.localeCompare(b.name, "ru", { sensitivity: "base", numeric: true }));
}

function rowPassesUnit(row) {
  const f = curUnits();
  if (!f.length && !unitMultiOnly) return true;
  if (!row || !row.unit) return true;     // пустые строки видны всегда, как у остальных фильтров
  if (unitMultiOnly && unitTripCount(row.unit) < 2) return false;   // v3.247
  if (!f.length) return true;
  return f.includes(unitKey(row.unit));
}

// заголовок «Машина»: синий, пока в текущем режиме (все / L / O) выбраны машины; зовётся и при смене L / O (app.js)
function unitFilterMark() {
  if (typeof document === "undefined") return;
  const th = document.getElementById("unit-flt-th");
  if (!th) return;
  const n = curUnits().length;
  th.classList.toggle("unit-on", n > 0 || unitMultiOnly);
  th.title = n ? `Фильтр по машинам: выбрано ${n} — клик, чтобы изменить`
    : unitMultiOnly ? "Фильтр по машинам: только машины с 2+ трипами — клик, чтобы изменить" : "Фильтр по машинам — клик";
}

(function () {
  if (typeof document === "undefined") return;
  const th = document.getElementById("unit-flt-th");
  if (!th) return;
  let pop = null;
  let draft = new Set();   // v3.465: галочки окна; в фильтр попадают только по «ОК»
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const save = () => {
    Object.keys(unitFilters).forEach((k) => { if (!unitFilters[k].length) delete unitFilters[k]; });   // пустые наборы не храним
    try { localStorage.setItem("fleet-unit-filter", JSON.stringify(unitFilters)); } catch (e) {}
  };
  const mark = unitFilterMark;
  const rerender = () => { mark(); if (typeof renderRows === "function") renderRows(); };

  function fillList() {
    const q = unitKey(pop.querySelector(".cf-search").value);
    const items = unitList(rows.filter((r) => rowPassesOwn(r)), [...draft]).filter((it) => !q || it.key.includes(q));
    pop.querySelector(".cf-list").innerHTML = items.length
      ? items.map((it) => `<label class="cf-item"><input type="checkbox" data-k="${esc(it.key)}"${it.on ? " checked" : ""}>`
        + `<span class="cf-name">${esc(it.name)}</span><span class="cf-n">${it.count}</span></label>`).join("")
      : '<div class="cf-empty">Машин нет</div>';
  }
  function close() { if (pop) { pop.remove(); pop = null; } }
  const okText = () => { pop.querySelector(".cf-ok").textContent = draft.size ? `ОК (${draft.size})` : "ОК"; };
  function apply() {
    unitFilters[unitSlot()] = [...draft];
    save();
    rerender();
    close();
  }
  function open() {
    close();
    draft = new Set(curUnits());
    document.dispatchEvent(new CustomEvent("fleet-popup-open", { detail: "unit" }));   // другое окно фильтра закрываем
    pop = document.createElement("div");
    pop.id = "unit-flt-pop";
    pop.className = "client-flt-pop unit-flt-pop";   // вид и разметка окна — как у фильтра по клиентам
    pop.innerHTML = '<div class="cf-top"><input type="search" class="cf-search" placeholder="Поиск машины" autocomplete="off">'
      + '<button type="button" class="cf-ok">ОК</button><button type="button" class="cf-reset">Сбросить</button></div>'
      + `<label class="mt-only"><input type="checkbox"${unitMultiOnly ? " checked" : ""}> только машины с 2+ трипами</label><div class="cf-list"></div>`;
    document.body.appendChild(pop);
    const r = th.getBoundingClientRect();
    pop.style.left = Math.max(8, Math.min(r.left, window.innerWidth - pop.offsetWidth - 8)) + "px";
    pop.style.top = (r.bottom + 4) + "px";
    fillList();
    okText();
    pop.querySelector(".cf-search").addEventListener("input", fillList);
    pop.querySelector(".cf-list").addEventListener("change", (e) => {
      const k = e.target && e.target.dataset && e.target.dataset.k;
      if (!k) return;
      if (e.target.checked) draft.add(k); else draft.delete(k);
      okText();
    });
    pop.querySelector(".cf-ok").addEventListener("click", apply);
    pop.addEventListener("keydown", (e) => {   // Enter = «ОК»; на кнопках Enter жмёт саму кнопку
      if (e.key === "Enter" && e.target.tagName !== "BUTTON") { e.preventDefault(); apply(); }
    });
    pop.querySelector(".mt-only input").addEventListener("change", (e) => {   // v3.247
      const on = e.target.checked;
      if (on) {   // v3.255: включили — полный сброс остальных фильтров (клиент, дата / T +1 +2, машины, диспетчер, L / O)
        (window.fleetFltResets || []).forEach((f) => { try { f(); } catch (err) {} });
        ["button[data-own=\"all\"]", "button[data-flt=\"all\"]"].forEach((q) => { const b = document.querySelector(q); if (b) b.click(); });
      }
      unitMultiOnly = on;
      try { localStorage.setItem("fleet-unit-multi", unitMultiOnly ? "1" : ""); } catch (err) {}
      mark();
      if (typeof resort === "function") resort(); else rerender();   // v3.255: пары собираются при пересортировке
    });
    pop.querySelector(".cf-reset").addEventListener("click", () => {
      unitMultiOnly = false;
      try { localStorage.setItem("fleet-unit-multi", ""); } catch (err) {}
      unitFilters[unitSlot()] = [];
      save();
      rerender();
      close();   // v3.205: «Сбросить» закрывает окно
    });
    pop.querySelector(".cf-search").focus();
  }
  // правый клик по шапке Флота сбрасывает фильтры Машина / Клиент / Дата (слушатель — в slot-filter.js)
  (window.fleetFltResets = window.fleetFltResets || []).push(() => {
    unitMultiOnly = false;
    try { localStorage.setItem("fleet-unit-multi", ""); } catch (err) {}
    unitFilters[unitSlot()] = [];
    save(); mark(); close();
  });

  th.addEventListener("click", (e) => { e.stopPropagation(); if (pop) close(); else open(); });
  // слушаем в фазе перехвата — клик вне окна закрывает его, даже если ниже по дереву стоит stopPropagation
  document.addEventListener("click", (e) => { if (pop && !pop.contains(e.target) && !th.contains(e.target)) close(); }, true);
  document.addEventListener("fleet-popup-open", (e) => { if (e.detail !== "unit") close(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
  window.addEventListener("scroll", (e) => { if (pop && !pop.contains(e.target)) close(); }, true);
  mark();
})();

// v3.321: «только эта машина» — клик в карточке «трипов во Флоте» (multi-trip.js): таблица и карта показывают только трипы машины,
// остальные фильтры не трогаем и не сбрасываем; выход — плашка «🔎 НОМЕР ✕» в панели (верхней и нижней). Не запоминается после F5.
let unitFocus = "";
function setUnitFocus(unit) {
  unitFocus = unitKey(unit);
  const n = typeof unitTripCount === "function" ? unitTripCount(unit) : 0;
  document.querySelectorAll(".unit-focus-chip").forEach((b) => {
    b.hidden = !unitFocus;
    b.textContent = unitFocus ? `🔎 ${String(unit).trim().toUpperCase()}${n ? " · " + n : ""} ✕` : "";
    b.title = "Показана только эта машина (остальные фильтры не учитываются). Клик — вернуть прежний вид";
  });
  if (typeof renderRows === "function") renderRows();
}
if (typeof document !== "undefined") document.addEventListener("click", (e) => { if (e.target.closest && e.target.closest(".unit-focus-chip")) setUnitFocus(""); });
