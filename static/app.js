/* Fleet ETA Tracker — фронтенд, запуск. v3.444: app.js разбит на части (грузятся по порядку до этого файла):
   fleet-data.js → side-panels.js → fleet-rows.js → row-calc.js → app.js. Общие переменные — глобальные, как раньше. */

function moveManual(id, dir) {
  if (sortMode !== "manual") return;
  const i = manualOrder.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= manualOrder.length) return;
  [manualOrder[i], manualOrder[j]] = [manualOrder[j], manualOrder[i]];
  saveSortState();
  displayOrder = manualOrder.slice();
  renderRows();
}

// перетаскивание строк за ⠿ (режим "руками")
(function () {
  const tbody = document.getElementById("fleet-tbody");
  let dragId = null;
  tbody.addEventListener("dragstart", (e) => {
    const h = e.target.closest && e.target.closest(".drag-h");
    if (!h || sortMode !== "manual") { e.preventDefault(); return; }
    dragId = Number(h.closest("tr").dataset.id);
    e.dataTransfer.effectAllowed = "move";
    try { e.dataTransfer.setData("text/plain", String(dragId)); } catch (err) { /* ignore */ }
  });
  tbody.addEventListener("dragover", (e) => {
    if (dragId == null) return;
    const tr = e.target.closest("tr");
    if (!tr) return;
    e.preventDefault();
    tbody.querySelectorAll(".drop-before,.drop-after").forEach((x) => x.classList.remove("drop-before", "drop-after"));
    const r = tr.getBoundingClientRect();
    tr.classList.add(e.clientY < r.top + r.height / 2 ? "drop-before" : "drop-after");
  });
  tbody.addEventListener("drop", (e) => {
    if (dragId == null) return;
    e.preventDefault();
    const tr = e.target.closest("tr");
    tbody.querySelectorAll(".drop-before,.drop-after").forEach((x) => x.classList.remove("drop-before", "drop-after"));
    if (tr) {
      const targetId = Number(tr.dataset.id);
      if (targetId !== dragId) {
        const r = tr.getBoundingClientRect();
        const after = e.clientY >= r.top + r.height / 2;
        manualOrder = manualOrder.filter((x) => x !== dragId);
        let ti = manualOrder.indexOf(targetId);
        manualOrder.splice(after ? ti + 1 : ti, 0, dragId);
        saveSortState();
        displayOrder = manualOrder.slice();
        renderRows();
      }
    }
    dragId = null;
  });
  tbody.addEventListener("dragend", () => {
    dragId = null;
    tbody.querySelectorAll(".drop-before,.drop-after").forEach((x) => x.classList.remove("drop-before", "drop-after"));
  });
})();

// переключатель режима сортировки
// v3.09: панель продублирована под таблицей (#sort-bar-bottom), обе синхронны
// v3.11: «свернуть / развернуть все» переехала в шапку колонки «Таргет»
(function () {
  const top = document.getElementById("sort-bar");
  if (!top) return;
  const bottom = document.createElement("div");
  bottom.id = "sort-bar-bottom";
  bottom.className = "sort-bar sort-bar-bottom";
  // v3.43: нижняя панель — точная копия верхней (три зоны); id снимаем, кнопки «+ строка» / ↻ и автообновление — через верхние
  top.querySelectorAll(".sb-l, .sb-c, .sb-r").forEach((zone) => bottom.appendChild(zone.cloneNode(true)));
  bottom.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));
  const m = bottom.querySelector(".m-edit-btn");
  if (m) m.remove();   // «✎ правка» — только на телефоне, у верхней панели
  const topAdd = top.querySelector(".bar-add"), topRef = top.querySelector(".bar-refresh");
  const botAdd = bottom.querySelector(".bar-add"), botRef = bottom.querySelector(".bar-refresh");
  if (botAdd) botAdd.addEventListener("click", () => topAdd.click());
  if (botRef) botRef.addEventListener("click", () => topRef.click());
  const topSel = top.querySelector("select"), botSel = bottom.querySelector("select");
  if (topSel && botSel) {
    botSel.value = topSel.value;
    botSel.addEventListener("change", () => { topSel.value = botSel.value; topSel.dispatchEvent(new Event("change")); });
    topSel.addEventListener("change", () => { botSel.value = topSel.value; });
  }
  const table = document.getElementById("fleet-table");
  if (table) table.after(bottom);
  const bars = [top, bottom];
  // v3.11: «свернуть / развернуть все» — значок ▸/▾ в шапке колонки «Таргет», над построчными ▸
  const fb = document.getElementById("fold-all-btn");
  const anyOpen = () => rows.some((r) => foldable(r) && r.open);
  const mark = () => {
    bars.forEach((bar) => {
      bar.querySelectorAll("button[data-sort]").forEach((b) => {
        if (b.hasAttribute("data-sort-toggle")) {   // v3.173: одна кнопка направления — «L → O» ⇄ «O → L»
          const d = sortDir();
          b.dataset.sort = d;
          b.textContent = d === "LO" ? "L → O" : "O → L";
          b.title = d === "LO" ? "Сначала погрузки, потом выгрузки; клик — переключить на O → L"
            : "Сначала выгрузки, потом погрузки; клик — переключить на L → O";
        }
        b.classList.toggle("on", b.dataset.sort === sortMode);
      });
      bar.querySelectorAll("button[data-flt]").forEach((b) => b.classList.toggle("on", b.dataset.flt === loFilter));
      if (typeof unitFilterMark === "function") unitFilterMark();   // v3.205: у L / O свой набор машин
      resolveMine();
      const ownL = ownList();
      bar.querySelectorAll("button[data-own]").forEach((b) => b.classList.toggle("on", ownL ? ownL.includes(b.dataset.own)
        : b.dataset.own === ownFilter || (ownFilter === "mine" && b.dataset.own === fleetMe())));
      bar.classList.toggle("has-own", !!fleetMe());
    });
    if (window.clientLetters) window.clientLetters.render();   // v3.228: «B G K» в шапке «Статус» (только VL)
    if (fb) {
      const has = rows.some((r) => foldable(r));
      fb.disabled = !has;   // без строк с 3+ точками — бледный
      fb.textContent = has && anyOpen() ? "▾" : "▸";
      fb.title = !has ? "Свернуть / развернуть все: сворачиваются строки с 3 и более точками — сейчас таких нет"
        : anyOpen() ? "Свернуть точки во всех строках" : "Развернуть точки во всех строках";
    }
  };
  window.fleetMarkBar = mark;
  if (fb) fb.addEventListener("click", (e) => {
    e.stopPropagation();
    const open = !anyOpen();
    rows.forEach((r) => { if (foldable(r)) r.open = open; });
    saveRows();
    renderRows();
    mark();
  });
  const onClick = (e) => {
    const o = e.target.closest("button[data-own]");
    if (o) {
      const was = typeof listOff === "function" && listOff();   // v3.466
      setOwnFilter(o.dataset.own, e.ctrlKey || e.metaKey);
      if (was) renderRows();
      return;
    }
    const f = e.target.closest("button[data-flt]");
    if (f) {
      if (typeof listOff === "function") listOff();
      loFilter = f.dataset.flt;
      try { localStorage.setItem("fleet-lo-filter", loFilter); } catch (err) {}
      mark();
      renderRows();
      return;
    }
    const b = e.target.closest("button[data-sort]");
    if (!b) return;
    if (b.dataset.sort === "manual" && sortMode !== "manual") {
      // руками — стартуем с того порядка, что сейчас на экране
      manualOrder = orderedRows().map((r) => r.id);
    }
    if (b.hasAttribute("data-sort-toggle")) {
      // уже сортируем по направлению — переключаем на обратное; были «руками» — возвращаем последнее направление
      sortMode = sortMode === "LO" ? "OL" : sortMode === "OL" ? "LO" : sortDir();
    } else sortMode = b.dataset.sort;
    saveSortState();
    mark();
    resort();
  };
  bars.forEach((bar) => bar.addEventListener("click", onClick));
  // v3.11: выбор одного диспетчера
  // v3.421: обычный клик — один диспетчер (снимает мультивыбор; повторный клик по единственному выбранному — «Все»);
  // Ctrl / Cmd + клик — добавить / убрать диспетчера (пусто — «Все»); «Все» — всегда «Все»
  const setOwnFilter = (v, multi) => {
    if (!v || v === "all") ownFilter = "all";
    else if (multi) ownFilter = ownToggle(v);
    else {
      const L = ownList();
      const single = ownFilter === v || (ownFilter === "mine" && v === fleetMe()) || (L && L.length === 1 && L[0] === v);
      ownFilter = single ? "all" : v;
    }
    try { localStorage.setItem("fleet-own-filter", ownFilter); } catch (err) {}
    mark();
    renderRows();
    refreshBadgeLooks();
  };
  fillDispSelects();
  // после каждой перерисовки строк — обновить подпись «свернуть / развернуть все»
  const origRender = renderRows;
  renderRows = function () { origRender.apply(this, arguments); mark(); emptyOwnRow(); applyMyDispLook(); markSelectedRow(); scheduleMapSync(); };
  mark();
})();

// v3.15: фильтр «мои» / диспетчер, а строк с машинами у него нет — подсказка вместо пустой таблицы
function emptyOwnRow() {
  const tbody = document.getElementById("fleet-tbody");
  const old = tbody.querySelector("tr.own-empty");
  if (old) old.remove();
  if (typeof listUnits === "function" && listUnits()) return;
  if (ownFilter === "all" || (ownFilter === "mine" && (!fleetMe() || !meInSheet()))) return;
  if (rows.some((r) => r.unit && rowPassesOwn(r))) return;
  const ownL = ownList();
  const who = ownFilter === "mine" ? "У тебя пока нет рейсов"
    : ownL && ownL.length > 1 ? `У ${ownL.map((e) => escapeHtml(dispTag(e) || dispShort(e))).join(" + ")} пока нет рейсов`
    : `У ${escapeHtml(dispTag(ownFilter) || dispShort(ownFilter))} пока нет рейсов`;
  const tr = document.createElement("tr");
  tr.className = "own-empty";
  tr.innerHTML = `<td colspan="20">${who} · <button type="button" class="own-empty-all">показать все</button>`
    + ` <button type="button" class="own-empty-add">+ Добавить строку</button></td>`;
  tbody.prepend(tr);
  tr.querySelector(".own-empty-all").addEventListener("click", () => {
    const b = document.querySelector('.own-flt button[data-own="all"]');
    if (b) b.click();
  });
  tr.querySelector(".own-empty-add").addEventListener("click", () => document.getElementById("add-row-btn").click());
}

document.getElementById("add-row-btn").addEventListener("click", () => {
  if (typeof listOff === "function") listOff();   // v3.466: пустую строку список бы спрятал
  const nr = newRowLo(emptyRow((ownList() || []).length === 1 ? ownList()[0] : ""));
  freshEmptyIds.add(nr.id);
  rows.push(nr);
  saveRows();
  // пустая строка видна только своему диспетчеру: при чужом фильтре переключаемся на себя, иначе строка сразу пропадёт
  if (!rowPassesOwn(nr)) {
    const b = document.querySelector(`.own-flt button[data-own="${fleetMe()}"]`) || document.querySelector('.own-flt button[data-own="all"]');
    if (b) b.click();
  }
  renderRows();
  // новая строка — в конце длинной таблицы: прокручиваем к ней и ставим курсор в поле машины
  const added = document.querySelector(`#fleet-tbody tr[data-id="${nr.id}"]`);
  if (added) {
    added.scrollIntoView({ behavior: "smooth", block: "center" });
    const inp = added.querySelector(".unit-input");
    if (inp) inp.focus();
  }
});

document.getElementById("refresh-btn").addEventListener("click", () => calcAllRows({ kind: "manual" }));

// --- Переключение вкладок (Флот / Карты стран / From → To) ---
let routeTabShown = false;
document.querySelectorAll(".main-tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".main-tab-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");

    const target = btn.dataset.tab;
    if (target !== "truckinfo" && typeof clearTruckPin === "function") clearTruckPin();   // v3.330: маркер Truck Info живёт, пока открыта его вкладка
    document.querySelectorAll(".tab-panel").forEach((panel) => {
      panel.hidden = panel.id !== `tab-${target}`;
    });

    sideForTab(target);   // «Архив трипов»: боковые панели закрыть, при уходе — вернуть

    if (target === "route" && !routeTabShown) {
      routeTabShown = true;
      if (window.googleMapsReady && window.initRouteTab) {
        window.initRouteTab();
      } else {
        window.onGoogleMapsReady = () => { if (window.initRouteTab) window.initRouteTab(); };
      }
    } else if (target === "route" && window.google && window.routeMap) {
      google.maps.event.trigger(window.routeMap, "resize");
      if (window.UnitsLayer) window.UnitsLayer.refreshOnShow();   // v3.38: свежие позиции машин
    }
  });
});

loadRows();
renderRows();
loadUnitsList();
loadAddressList(false);
// v1.37: маленькая ↻ в заголовке таблицы = "Обновить всё"
(function () {
  const top = document.getElementById("refresh-btn-top");
  const main = document.getElementById("refresh-btn");
  if (top && main) top.addEventListener("click", () => main.click());
})();
// v2.00: общий Флот — сначала загрузка с сервера (там же calcAllRows), без сервера — как раньше
if (window.fleetSync) window.fleetSync.start(); else calcAllRows({ kind: "open" });

// v3.11: диспетчеры из листа
applyDispColors();
loadDispatchers();

// v3.32: плашка коридора — меню выбора; выбор хранится в трипе (общий Флот), строка пересчитывается
document.getElementById("fleet-tbody").addEventListener("click", (e) => {
  const b = e.target.closest(".cor-b");
  if (!b) return;
  e.stopPropagation();
  const id = Number(b.closest("tr").dataset.id);
  const row = rows.find((r) => r.id === id);
  const c = lastCalcText[id];
  if (!row || !c || !c.corridor) return;
  corridorMenu(b, c.corridor, row.corridor || null, (name) => {
    if (name) row.corridor = name; else delete row.corridor;
    saveRows();
    dimRoute(id);                                                  // v3.84: старая линия бледнее, пока считаем
    Promise.resolve(calcRow(id, "edit")).finally(() => refreshRoute(id));   // v3.84: новая линия — сразу, без сдвига карты
  });
});

// v3.193: ⛴ у ETA точки после порта — меню выбора линии парома; выбор хранится в трипе, строка пересчитывается
document.getElementById("fleet-tbody").addEventListener("click", (e) => {
  const b = e.target.closest(".fer-b");
  if (!b) return;
  e.stopPropagation();
  const id = Number(b.closest("tr").dataset.id);
  const row = rows.find((r) => r.id === id);
  const ce = row && lastCalcText[id] && (lastCalcText[id].extra || [])[Number(b.dataset.i)];
  if (!ce || !ce.ferry) return;
  ferryMenu(b, ce.ferry, row.ferry || null, (lineId) => {
    if (lineId) row.ferry = lineId; else delete row.ferry;
    saveRows();
    dimRoute(id);
    Promise.resolve(calcRow(id, "edit")).finally(() => refreshRoute(id));
  });
});

// v3.15: 👤/👥 — авто → соло вручную → экипаж вручную → авто; пересчёт строки (тахо-ETA меняется)
document.getElementById("fleet-tbody").addEventListener("click", (e) => {
  const b = e.target.closest(".crew-b");
  if (!b) return;
  e.stopPropagation();
  const id = Number(b.closest("tr").dataset.id);
  const row = rows.find((r) => r.id === id);
  if (!row) return;
  if (!row.crew) row.crew = "solo";
  else if (row.crew === "solo") row.crew = "team";
  else delete row.crew;
  saveRows();
  b.outerHTML = crewHtml(row, lastCalcText[id]);
  calcRow(id, "edit");
});

// v3.203: «C» розовым — у трипа есть НЕ пройденная точка в Швеции (SE) или Норвегии (NO) (закон Норвегии о зимней езде).
// Страна — по коду значка точки (NO17, SE25); транзит по линии маршрута не считаем. Класс chain-need ставим на ячейку «C»,
// розовым она становится только пока цепи не отмечены (правило в style.css по :not(:checked)). Всем диспетчерам.
(function () {
  const tb = document.getElementById("fleet-tbody");
  if (!tb) return;
  function pass() {
    tb.querySelectorAll(":scope > tr").forEach((tr) => {
      const cell = tr.querySelector(".chain-cell");
      if (!cell) return;
      let need = false;
      tr.querySelectorAll(".cc-badge.cc-pt-flag").forEach((b) => {
        if (b.closest(".status-cell")) return;
        const w = b.closest(".target-wrap");
        if (w && w.classList.contains("pt-done")) return;
        if (/^(NO|SE)/i.test(b.textContent.trim())) need = true;
      });
      if (cell.classList.contains("chain-need") !== need) cell.classList.toggle("chain-need", need);
      // v3.336: цепи отмечены, а непройденных точек в SE / NO нет — зелёная «C» (лишние цепи: Испания, Латвия и т. п.)
      const cb = cell.querySelector(".chain-cb"), ok = !!(cb && cb.checked) && !need;
      if (cell.classList.contains("chain-ok") !== ok) cell.classList.toggle("chain-ok", ok);
      // v3.226: «C» насыщеннее — в трипе есть точка с плашкой O в Норвегии или в 200 км от Стокгольма (пройденные ✓ тоже считаем)
      let hi = false;
      const row = rows.find((r) => r.id === Number(tr.dataset.id)), c = lastCalcText[Number(tr.dataset.id)];
      if (row && c) {
        if (c.chainGeo0 && ptLo(row) === "O") hi = true;
        (row.extra || []).forEach((p, i) => { const ce = c.extra && c.extra[i]; if (ce && ce.chain_geo && ptLo(p) === "O") hi = true; });
      }
      if (cell.classList.contains("chain-hi") !== hi) cell.classList.toggle("chain-hi", hi);
    });
  }
  let q = null;
  new MutationObserver(() => { clearTimeout(q); q = setTimeout(pass, 50); })
    .observe(tb, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
  tb.addEventListener("change", (e) => { if (e.target.classList && e.target.classList.contains("chain-cb")) pass(); });   // v3.336
  pass();
})();

// v3.271: показать точку с зумом z. Открыт ⏱ — показываем в его карте; иначе — панель 🗺 Флота (выезжает, если закрыта)
// v3.326 / v3.328 / v3.330: Truck Info — маркер найденного трака (только трак / прицеп, которых нет во Флоте) на карте Флота или мини-карте ⏱ — пока открыта вкладка Truck Info; значок и плашка как у машинок Флота
// (прицеп — квадратик; цвет — диспетчера тягача; статус и курс — из Mapon); один маркер на обе карты, переезжает при новом поиске
let tiPin = null, tiBadge = null;
function dropTruckPin(m, lat, lng, label, o) {
  if (!m || !window.google || !google.maps) return;
  o = o || window.tiPinOpts || {};
  const hm = new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  const st = o.st === "driving" ? "driving" : "standing";
  if (!tiPin) tiPin = new google.maps.Marker({ zIndex: 9999 });
  tiPin.setOptions({
    map: m, position: { lat, lng }, title: o.title || `${label || ""} · ${hm} (позиция на момент поиска)`,   // v3.360: o.title — подпись стоянки отдыха
    icon: truckIconFor(o.fill, st, o.dir, !!o.trailer),
  });
  if (tiBadge) { tiBadge.setMap(null); tiBadge = null; }
  const text = o.tractor ? `${label} ← ${o.tractor}` : label;
  const html = truckBadgeHtml(text, st, o.dir, null, "");
  tiBadge = makeBadge(lat, lng, html, `mk-badge mk-${st}${o.trailer ? " mk-trailer" : ""}`, 14, null, m);
  if (o.fill && tiBadge.setLook) tiBadge.setLook({ bg: o.fill, bd: shadeHex(o.fill, 0.42) || "#999", st: st === "driving" ? "#1D9E75" : "#E24B4A", pale: false });
}
window.dropTruckPin = dropTruckPin;
function clearTruckPin() {
  if (tiPin) { tiPin.setMap(null); tiPin = null; }
  if (tiBadge) { tiBadge.setMap(null); tiBadge = null; }
}
window.clearTruckPin = clearTruckPin;
function showUnitOnMap(lat, lng, z, label) {
  clearTruckPin();   // v3.330: прежний маркер Truck Info снимаем при любом показе
  if (window.etaCalc && window.etaCalc.isOpen()) { window.etaCalc.focusMap(lat, lng, z, label); return; }
  const panel = document.getElementById("map-panel");
  const tab = document.getElementById("map-tab");
  const go = () => { if (typeof map !== "undefined" && map) { map.setCenter({ lat, lng }); map.setZoom(z); if (label) dropTruckPin(map, lat, lng, label); } };
  if (panel && tab && !panel.classList.contains("open")) { tab.click(); setTimeout(go, 320); } else go();
}
