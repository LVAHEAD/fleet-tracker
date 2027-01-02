// v3.444: вынесено из app.js — отрисовка строк Флота, ячейки ETA / КМ / точек, обработчики строки, правка полей.
// v3.244: onlyIds — перерисовать только эти строки (чужие правки из sync). Если порядок или состав строк
// на экране изменился — полная перерисовка, как раньше. Хуки после перерисовки (обёртка ниже) — в обоих случаях.
function renderRows(onlyIds) {
  const tbody = document.getElementById("fleet-tbody");
  document.body.classList.toggle("sort-manual", sortMode === "manual");
  const order = orderedRows();
  if (Array.isArray(onlyIds) && onlyIds.length) {
    const trs = Array.from(tbody.querySelectorAll("tr[data-id]"));
    if (trs.length === order.length && order.every((r, i) => trs[i].dataset.id === String(r.id))) {
      const want = new Set(onlyIds.map(String));
      order.forEach((row, i) => {
        if (!want.has(String(row.id))) return;
        const tr = buildRowTr(row);
        trs[i].replaceWith(tr);
        finishRowTr(tr, row);
        attachRowHandlers(tr);
      });
      renderRowsTail();
      return;
    }
  }
  tbody.innerHTML = "";
  order.forEach((row) => {
    const tr = buildRowTr(row);
    tbody.appendChild(tr);
    finishRowTr(tr, row);
  });
  attachRowHandlers();
  renderRowsTail();
}

function renderRowsTail() {
  if (window.PrepMap) window.PrepMap.sync();   // v3.179: плашки кодов у трипов без машины
  if (window.slotQuickUpdate) window.slotQuickUpdate();   // v3.180: быстрые кнопки T / +1 / +2 (v3.205 — у всех)
  if (typeof markMultiTrips === "function") markMultiTrips();   // v3.247: машина в нескольких трипах — пунктир под номером
  updateFleetCount();
}

// v3.244: строка таблицы целиком (без обработчиков: attachRowHandlers; после вставки в DOM — finishRowTr)
function buildRowTr(row) {
    const tr = document.createElement("tr");
    tr.dataset.id = row.id;
    if (!rowPassesFilter(row)) tr.classList.add("lo-filtered");
    stripeRow(tr, row);
    const multi = !!(row.extra && row.extra.length);
    if (multi) tr.classList.add("multi");
    const cached = lastCalcText[row.id];
    const statusHtml = cached ? cached.status : "—";
    const statusClass = cached ? cached.statusClass : "muted";
    const distHtml = cached ? distCellHtml(row, cached) : "—";
    const distMuted = cached ? "" : "muted";
    const composedEta = cached && cached.etaCore ? composeEta(row, cached) : null;
    // v1.80: строка без основного ETA (① пройдена) — всё равно рисуем ETA следующих точек
    const etaHtml = composedEta ? etaCellHtml(row, cached, composedEta)
      : (cached && cached.extra && cached.extra.length ? etaCellHtml(row, cached, null) : (cached ? cached.eta : "—"));
    const etaMuted = cached ? "" : "muted";
    tr.innerHTML = `
      <td class="unit-cell"${dispTag(rowDisp(row)) ? ` data-dc="${dispTag(rowDisp(row))}"` : ""}><span class="drag-h" draggable="true" title="Перетащить строку">⠿</span><input list="units-list" class="unit-input" name="unit-${row.id}" autocomplete="off" value="${escapeHtml(row.unit)}" title="${escapeHtml(window.fleetMetaTitle ? window.fleetMetaTitle(row.id) : "")}" placeholder="номер" /><span class="disp-row">${blinkIcoHtml()}${dispHtml(row)}</span><div class="row3"><button class="cmpl-btn" hidden title="Все точки пройдены — завершить трип (уйдёт в «Завершённые», оттуда можно вернуть)">✓ Завершить</button></div></td>
      <td class="chain-cell"><input type="checkbox" class="chain-cb" name="chain-${row.id}"${row.chain ? " checked" : ""} title="Цепи: есть / нет" /></td>
      <td class="status-cell ${statusClass}">${statusHtml}</td>
      <td>
        <div class="target-wrap${hideK(row, 0) ? " fold-hide" : ""}">
          <span class="lead">${!folded(row) || foldVisible(row)[0] === 0 ? foldBtnHtml(row, cached) : ""}</span><span class="stop-n">${multi ? numChip(1, ptLo(row)) : ""}</span>
          <button class="lo-btn ${ptBtnClass(row)}"${ptkAttr(pointKind(row.target, cached && cached.targetAddress, ptTruckNo(row)))} title="${escapeHtml(ptBtnTitle(row))}">${ptBtnText(row)}</button>
          ${cached && cached.targetBadge ? cached.targetBadge : '<span class="cc-badge target-cc" hidden></span>'}
          <input list="points-list" class="target-input" name="target-${row.id}" autocomplete="off" value="${escapeHtml(row.target)}" title="${escapeHtml(row.target) || 'ГПС, название, машина, код, город'}" placeholder="ГПС, название, машина, код, город" />
          ${multi ? '<button class="stop-x" data-k="0" title="Убрать эту точку">×</button>' + addStopHtml(row, 0) : '<span class="stop-x-sp"></span><button class="add-stop" data-k="0" title="Добавить ещё таргет (следующая выгрузка / погрузка)\nCtrl+клик — вставить выше ①">+</button>'}
        </div>
        ${extraTargetsHtml(row, cached)}
      </td>
      <td class="delivery-td"><input class="delivery-input${hideK(row, 0) ? " fold-hide" : ""}" name="delivery-${row.id}" autocomplete="off" value="${escapeHtml(row.delivery)}" title="${escapeHtml(row.delivery)}" placeholder="${deliveryPlaceholder(ptLo(row))}" />${(row.extra || []).map((x, i) =>
        `<input class="xd-input${hideK(row, i + 1) ? " fold-hide" : ""}" data-k="${i + 1}" name="delivery-${row.id}-${i + 1}" autocomplete="off" value="${escapeHtml(x.delivery)}" title="${escapeHtml(x.delivery)}" placeholder="${deliveryPlaceholder(ptLo(x))}" />`).join("")}</td>
      <td class="dist-cell ${distMuted}">${distHtml}</td>
      <td class="eta-cell ${etaMuted}${cached && cached.late ? " eta-late" : ""}" title="${escapeHtml(composedEta ? composedEta.title : (cached && cached.etaTip ? cached.etaTip : ""))}">${etaHtml}</td>
      <td class="note-cell"><div class="note-wrap${hideK(row, 0) ? " fold-hide" : ""}"><input class="note-input" name="note-${row.id}" autocomplete="off" value="${escapeHtml(row.note)}" title="${escapeHtml(row.note)}" placeholder="примечание" />${comBtnHtml(row.com, 0)}</div>${(row.extra || []).map((x, i) =>
        `<div class="note-wrap xn-wrap${hideK(row, i + 1) ? " fold-hide" : ""}"><input class="xn-input" data-k="${i + 1}" name="note-${row.id}-${i + 1}" autocomplete="off" value="${escapeHtml(x.note || "")}" title="${escapeHtml(x.note || "")}" placeholder="примечание к ${i + 2}" />${comBtnHtml(x.com, i + 1)}</div>`).join("")}</td>
      <td class="cl-cell"><input class="cl-input" name="client-${row.id}" autocomplete="off" value="${escapeHtml(row.client || "")}" title="${escapeHtml(row.client || "")}" placeholder="client" />${markBtnHtml(row)}</td>
      <td class="ref-cell"><div class="note-wrap ref-wrap"><input class="ref-input" name="ref-${row.id}" autocomplete="off" value="${escapeHtml(row.ref || "")}" title="${escapeHtml(row.ref || "")}" placeholder="ref" />${comBtnHtml(row.tcom, -1, row.docs_n)}</div></td>
      <td class="row-actions">
        <button class="refresh-row-btn" title="Обновить строку">↻</button>
        <span class="wide-acts">
          <button class="refresh-row-btn-w" title="Обновить строку">↻</button>
          <button class="add-btn-w" title="Добавить строку ниже">+</button>
          <button class="trl-btn-w" title="Сцепка: у тягача — привязать прицеп, у прицепа — привязать к тягачу">🔗</button>
          <span class="acts-br"></span>
          <button class="del-btn-w" title="Удалить строку">🗑</button>
          <button class="mv-up-w manual-inline" title="Выше">↑</button>
          <button class="mv-down-w manual-inline" title="Ниже">↓</button>
          <span class="drag-h drag-h-w" draggable="true" title="Перетащить строку">⠿</span>
        </span>
        <span class="row-menu-wrap">
          <button class="more-btn" title="Ещё">⋯</button>
          <span class="row-menu" hidden>
            <button class="mv-up manual-only">↑ выше</button>
            <button class="mv-down manual-only">↓ ниже</button>
            <button class="add-btn">+ строка ниже</button>
            <button class="trl-btn">🔗 сцепка…</button>
            <button class="x10-btn" title="Соло: сегодня 10 ч вождения вместо 9 (продление) — ETA с учётом">${row.x10 ? "✓ " : ""}+1 ч сегодня (10-й час)</button>
            <button class="cmpl-menu-btn"${window.fleetCanComplete && window.fleetCanComplete(row) ? "" : " hidden"}>✓ завершить трип</button>
            <button class="del-btn">✕ удалить строку</button>
          </span>
        </span>
      </td>
    `;
    if (blinkRows.has(row.id)) tr.classList.add("row-blink");
    applyFuelBlink(tr, row.id);
    if (typeof kmBellDecorate === "function") kmBellDecorate(tr, row);   // v3.334: колокольчик у «Даты»
    applyReeferBlink(tr, row.id);   // v3.34
    // v2.02: 🔒 строку сейчас правит другой — только смотреть; 🗑 — только создатель / диспетчер
    const lockBy = window.fleetLockedBy ? window.fleetLockedBy(row.id) : "";
    if (lockBy) {
      tr.classList.add("row-locked");
      tr.querySelectorAll("input, select, button").forEach((el) => { if (!el.classList.contains("refresh-row-btn") && !el.classList.contains("refresh-row-btn-w")) el.disabled = true; });
      const ch = document.createElement("span");
      ch.className = "lock-chip";
      ch.textContent = "🔒 " + dispShort(lockBy);
      ch.title = `Строку сейчас правит ${lockBy}. Блокировка снимается, когда он выйдет из строки (или через минуту).`;
      if (window.fleetIsAdmin && window.fleetIsAdmin()) {   // админ: два клика — снять чужую блокировку
        ch.classList.add("lock-chip-adm");
        ch.title += "\nАдмин: два клика по замку — снять блокировку.";
        ch.addEventListener("click", (e) => { e.stopPropagation(); lockChipForce(ch, row.id, lockBy); });
      }
      tr.querySelector("td").appendChild(ch);
    }
    if (window.fleetCanDelete && !window.fleetCanDelete(row)) tr.classList.add("no-del");
    return tr;
}

// админ: первый клик по замку — «снять?» (3 с), второй — снять блокировку (window.fleetForceUnlock, sync.js)
function lockChipForce(ch, id, lockBy) {
  if (!ch.classList.contains("armed")) {
    ch.classList.add("armed");
    ch.textContent = "🔒 снять?";
    setTimeout(() => { ch.classList.remove("armed"); ch.textContent = "🔒 " + dispShort(lockBy); }, 3000);
    return;
  }
  window.fleetForceUnlock(id);
}

function finishRowTr(tr, row) {
    markForeign(tr, row);   // v3.20: чужие правки — красным до клика хозяина трипа
    markDeliveryInput(tr, row);
    applyDoneClasses(tr, row, lastCalcText[row.id]);
}

// v3.156: «Флот (N)» — все активные строки с машиной, фильтры на число не влияют
function updateFleetCount() {
  const el = document.getElementById("fleet-count");
  if (!el) return;
  const n = rows.filter((r) => r.unit).length;
  el.textContent = n ? ` (${n})` : "";
}

// Есть ли машина с таким номером в таблице (для перецепа: тогда флажок не нужен)
function truckInTable(number) {
  const norm = (s) => String(s || "").toUpperCase().replace(/[\s\-]/g, "");
  const n = norm(number);
  return !!n && rows.some((r) => norm(r.unit) === n);
}

// --- L/O: погрузка / выгрузка ---
const LO_CYCLE = { "": "L", "L": "O", "O": "" }; // пусто → L → O → пусто

function loText(lo)  { return lo === "L" ? "L" : lo === "O" ? "O" : "L/O"; }
function loClass(lo) { return lo === "L" ? "lo-L" : lo === "O" ? "lo-O" : ""; }
function loTitle(lo) {
  if (lo === "L") return "Погрузка (клик — сменить на выгрузку)";
  if (lo === "O") return "Выгрузка (клик — снять отметку)";
  return "Отметить таргет как погрузку (L) или выгрузку (O)";
}
function deliveryPlaceholder(lo) {
  if (lo === "L") return "окно погрузки";
  if (lo === "O") return "окно выгрузки";
  return "дата, время / окно";
}

function escapeHtml(s) {
  return (s || "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

// v3.244: one — только эта строка (частичная перерисовка); без него — все строки таблицы
function attachRowHandlers(one) {
  (one ? [one] : document.querySelectorAll("#fleet-tbody tr")).forEach((tr) => {
    const id = Number(tr.dataset.id);

    tr.querySelector(".unit-input").addEventListener("change", (e) => {
      const v = e.target.value;
      updateRowField(id, "unit", v);
      if (typeof markMultiTrips === "function") markMultiTrips();   // v3.247: пунктир у всех строк этой машины (и снять у прежней)
      if (v.trim() && typeof multiTripWarn === "function") multiTripWarn(id, v);   // v3.247: у машины уже есть трип во Флоте
      if (v.trim() && typeof tripBasicsPopup === "function") setTimeout(() => tripBasicsPopup(id), 0);   // v3.352: нет прицепа / даты ①
    });
    const dsel = tr.querySelector(".disp-sel");
    if (dsel) {
      dsel.addEventListener("change", (e) => {   // v2.01; v3.254: строка остаётся в виде до ухода из поля
        setRowField(id, "disp", e.target.value);
        pinnedRowId = id;
        refreshBadgeLooks();
      });
      dsel.addEventListener("blur", () => {
        if (pinnedRowId != null && String(pinnedRowId) === String(id)) { pinnedRowId = null; renderRows(); }
      });
    }
    tr.querySelector(".target-input").addEventListener("change", (e) => {
      updateRowField(id, "target", e.target.value);
    });
    // v1.50: Delivery и Примечание не пересчитывают маршрут (экономия запросов к Google)
    tr.querySelector(".delivery-input").addEventListener("change", (e) => {
      e.target.title = e.target.value;
      setRowField(id, "delivery", e.target.value);
      const mdb = tr.querySelector(".cl-mark");
      if (mdb) mdb.textContent = markDateText(rows.find((r) => r.id === id));   // v3.202: дата в плашке
      recheckLate(id);
      markDeliveryInput(tr, rows.find((r) => r.id === id));
    });
    tr.querySelector(".note-input").addEventListener("change", (e) => {
      e.target.title = e.target.value;
      setRowField(id, "note", e.target.value);
    });
    // Цепи — галочка есть / нет (поле строки chain)
    tr.querySelector(".chain-cb").addEventListener("change", (e) => {
      setRowField(id, "chain", e.target.checked ? true : null);
    });
    // v3.35: Client / Reference — простые текстовые поля трипа (задел под v5)
    [["cl-input", "client"], ["ref-input", "ref"]].forEach(([cls, f]) => {
      tr.querySelector("." + cls).addEventListener("change", (e) => {
        e.target.title = e.target.value;
        setRowField(id, f, e.target.value.trim());
      });
    });

    // v3.177: цветная метка под клиентом — клик: прозрачная → оранж → cyan → зелёная → жёлтая; поле строки mark (0–4)
    const markB = tr.querySelector(".cl-mark");
    if (markB) markB.addEventListener("click", (e) => {
      e.stopPropagation();
      const row = rows.find((r) => r.id === id);
      if (!row) return;
      const c = ((Number(row.mark) || 0) + 1) % MARK_NAMES.length;
      setRowField(id, "mark", c || null);
      markB.dataset.c = String(c);
      markB.title = "Метка: " + MARK_NAMES[c] + " — клик, следующий цвет";
      markSegSync(tr, c);
    });
    // v3.202: наведение на плашку (с задержкой ~150 мс) раскрывает 6 сегментов; клик по сегменту — цвет сразу
    const markW = tr.querySelector(".cl-mark-wrap");
    if (markW) {
      let tm = null;
      markW.addEventListener("mouseenter", () => { clearTimeout(tm); tm = setTimeout(() => markW.classList.add("seg-open"), 1000); });   // v3.203: 1 сек (выбрано в песочнице)
      markW.addEventListener("mouseleave", () => { clearTimeout(tm); markW.classList.remove("seg-open"); });
      markW.querySelectorAll(".cl-seg-b").forEach((sb) => sb.addEventListener("click", (e) => {
        e.stopPropagation();
        const c = Number(sb.dataset.c) || 0;
        setRowField(id, "mark", c || null);
        const mb = markW.querySelector(".cl-mark");
        mb.dataset.c = String(c);
        mb.title = "Метка: " + MARK_NAMES[c] + " — клик, следующий цвет";
        markSegSync(tr, c);
        markW.classList.remove("seg-open");
      }));
    }

    tr.querySelector(".lo-btn").addEventListener("click", (e) => {
      e.stopPropagation();
      const row = rows.find((r) => r.id === id);
      if (!row) return;
      if (row.swap) return;   // v3.108: у перецепа тип не меняем (v3.287: у точки-машины L / O меняется, значок тягача остаётся)
      row.lo = LO_CYCLE[row.lo || ""];
      saveRows();
      applyLoToRow(tr, row);
    });

    tr.querySelector(".refresh-row-btn").addEventListener("click", (e) => {
      e.stopPropagation();
      Promise.resolve(calcRow(id)).finally(() => ecResync(id));   // v3.459: открытый ⏱ с этой машиной — сразу новые данные
    });

    tr.querySelector(".more-btn").addEventListener("click", (e) => {
      e.stopPropagation();
      const menu = tr.querySelector(".row-menu");
      const open = menu.hidden;
      closeRowMenus();
      if (!open) return;
      // v1.44: меню поверх страницы (position: fixed), у нижнего края — вверх
      menu.hidden = false;
      rowMenuOpenedAt = Date.now();
      const r = e.currentTarget.getBoundingClientRect();
      const h = menu.offsetHeight, w = menu.offsetWidth;
      const up = r.bottom + 4 + h > window.innerHeight;
      menu.style.top = (up ? r.top - 4 - h : r.bottom + 4) + "px";
      menu.style.left = Math.max(8, r.right - w) + "px";
    });

    // v3.22: «✓ Завершён» — кнопка у строки, где все точки пройдены, и пункт меню ⋯ (хозяин и назначающие)
    tr.querySelector(".cmpl-btn").addEventListener("click", (e) => { e.stopPropagation(); completeTrip(id); });
    tr.querySelector(".cmpl-menu-btn").addEventListener("click", (e) => {
      e.stopPropagation();
      const c = lastCalcText[id];
      closeRowMenus();
      completeTrip(id, !(c && c.allDone));   // v3.502: «не все точки пройдены» — предупреждение в окне завершения
    });
    tr.querySelector(".add-btn-w").addEventListener("click", (e) => { e.stopPropagation(); tr.querySelector(".add-btn").click(); });
    tr.querySelector(".refresh-row-btn-w").addEventListener("click", (e) => { e.stopPropagation(); tr.querySelector(".refresh-row-btn").click(); });   // v3.35
    tr.querySelector(".mv-up-w").addEventListener("click", (e) => { e.stopPropagation(); moveManual(id, -1); });
    tr.querySelector(".mv-down-w").addEventListener("click", (e) => { e.stopPropagation(); moveManual(id, 1); });
    // v3.287: удаление — карточка у места клика (было: два клика v1.66, взвод 🗑)
    const delW = tr.querySelector(".del-btn-w");
    delW.title = "Удалить строку";
    delW.addEventListener("click", (e) => {
      e.stopPropagation();
      openSwapPop(delW, "Удалить строку", "Уйдёт в корзину, вернуть можно.",
        [{ text: "Отмена" }, { text: "Удалить", ok: true, fn: () => tr.querySelector(".del-btn").click() }]);
    });

    tr.querySelector(".add-btn").addEventListener("click", (e) => {
      e.stopPropagation();
      const idx = rows.findIndex((r) => r.id === id);
      const nr = newRowLo(emptyRow(idx >= 0 ? rowDisp(rows[idx]) : ""));
      freshEmptyIds.add(nr.id);
      rows.splice(idx + 1, 0, nr);
      if (displayOrder) {
        const di = displayOrder.indexOf(id);
        displayOrder.splice(di + 1, 0, nr.id);
      }
      if (sortMode === "manual") {
        const mi = manualOrder.indexOf(id);
        manualOrder.splice(mi + 1, 0, nr.id);
        saveSortState();
      }
      saveRows();
      renderRows();
    });

    tr.querySelectorAll(".com-ic").forEach((b) => b.addEventListener("click", (e) => {   // v3.11: и у точек
      e.stopPropagation();
      closeRowMenus();
      openComEditor(id, e.currentTarget, Number(b.dataset.k || 0));   // k = -1 — весь трип (v3.412)
    }));

    // v1.64: несколько таргетов в строке
    tr.querySelectorAll(".add-stop").forEach((b) => b.addEventListener("click", (e) => {
      e.stopPropagation();
      const row = rows.find((r) => r.id === id);
      if (!row) return;
      if ((row.extra || []).length + 1 >= MAX_STOPS) return;   // v1.74: максимум 12 точек
      if (e.ctrlKey || e.metaKey) {   // v3.351: Ctrl+клик — вставить пустую точку ВЫШЕ этой (у ① старая ① уходит в ②)
        const above = insertStopAbove(row, Number(b.dataset.k || 0));
        row.open = true;
        shiftDoneFlags(id, above, 1);
        removeTargetMarker(id);
        delete lastCalcText[id]; delete lastGoodCalc[id];
        saveRows();
        renderRows();
        const ai = document.querySelector(`#fleet-tbody tr[data-id="${id}"] ` + (above === 0 ? ".target-input" : `.xt-input[data-k="${above}"]`));
        if (ai) ai.focus();
        calcRow(id);
        return;
      }
      // v3.13: вставка после точки k (0 — ①); точки ниже сдвигаются со своими полями
      const ex = row.extra || [];
      const k = Math.min(Number(b.dataset.k || ex.length), ex.length);
      ex.splice(k, 0, { lo: "", target: "", delivery: "", note: "" });
      row.extra = ex;
      if (row.done) {   // ручные ✓ — по новым номерам
        const nd = {};
        Object.keys(row.done).forEach((j) => { nd[Number(j) > k ? Number(j) + 1 : Number(j)] = row.done[j]; });
        row.done = nd;
      }
      row.open = true;
      shiftDoneFlags(id, k + 1, 1);   // v3.136: авто-✓ едут вместе с точками — строка не меняет L / O и не прячется фильтром
      delete lastCalcText[id]; delete lastGoodCalc[id];
      saveRows();
      renderRows();
      const inp = document.querySelector(`#fleet-tbody tr[data-id="${id}"] .xt-input[data-k="${k + 1}"]`);
      if (inp) inp.focus();
      if (k + 1 < row.extra.length) calcRow(id);   // вставили в середину — нумерация на сервере сдвинулась
    }));
    tr.querySelectorAll(".fold-t, .fold-more").forEach((b) => b.addEventListener("click", (e) => {
      e.stopPropagation();
      const row = rows.find((r) => r.id === id);
      if (!row) return;
      row.open = !row.open;
      saveRows();
      renderRows();
    }));
    tr.querySelectorAll(".stop-x").forEach((b) => b.addEventListener("click", (e) => {
      e.stopPropagation();
      removeStop(id, Number(b.dataset.k), b);
    }));
    tr.querySelectorAll(".xt-input").forEach((inp) => inp.addEventListener("change", (e) => {
      const row = rows.find((r) => r.id === id);
      const x = row && row.extra && row.extra[Number(inp.dataset.k) - 1];
      if (!x) return;
      x.target = e.target.value;
      e.target.title = e.target.value;
      // v3.268: правка текста точки не сбрасывает её ручную ✓ (состояние трипа не меняем при редактировании)
      saveRows();
      calcRow(id);
    }));
    tr.querySelectorAll(".xn-input").forEach((inp) => inp.addEventListener("change", (e) => {
      const row = rows.find((r) => r.id === id);
      const x = row && row.extra && row.extra[Number(inp.dataset.k) - 1];
      if (!x) return;
      x.note = e.target.value;
      e.target.title = e.target.value;
      saveRows();
    }));
    tr.querySelectorAll(".xd-input").forEach((inp) => inp.addEventListener("change", (e) => {
      const row = rows.find((r) => r.id === id);
      const x = row && row.extra && row.extra[Number(inp.dataset.k) - 1];
      if (!x) return;
      x.delivery = e.target.value;
      e.target.title = e.target.value;
      saveRows();
      recheckLate(id);   // v3.10: красный ETA у этой точки — без пересчёта маршрута
    }));
    tr.querySelectorAll(".xlo-btn").forEach((b) => b.addEventListener("click", (e) => {
      e.stopPropagation();
      const row = rows.find((r) => r.id === id);
      const k = Number(b.dataset.k);
      const x = row && row.extra && row.extra[k - 1];
      if (!x) return;
      if (x.swap) return;   // v3.108 (v3.287: точка-машина — L / O меняется)
      x.lo = LO_CYCLE[x.lo || ""];
      saveRows();
      b.className = `lo-btn xlo-btn ${loClass(x.lo)}`;
      b.textContent = loText(x.lo);
      b.title = loTitle(x.lo);
      const d = tr.querySelector(`.xd-input[data-k="${k}"]`);
      if (d) d.placeholder = deliveryPlaceholder(x.lo);
      recolorTargetMarker(id + "_" + k, row.unit, x.lo);
      const chip = tr.querySelector(`.x-stop[data-k="${k}"] .stop-n`);
      if (chip) chip.innerHTML = numChip(k + 1, x.lo);
      stripeRow(tr, row);
    }));
    tr.querySelector(".trl-btn-w").addEventListener("click", (e) => {
      e.stopPropagation();
      openTrailerEditor(id, e.currentTarget);
    });
    tr.querySelector(".trl-btn").addEventListener("click", (e) => {
      e.stopPropagation();
      closeRowMenus();
      openTrailerEditor(id, tr.querySelector(".more-btn"));
    });
    tr.querySelector(".mv-up").addEventListener("click", (e) => { e.stopPropagation(); moveManual(id, -1); });
    tr.querySelector(".mv-down").addEventListener("click", (e) => { e.stopPropagation(); moveManual(id, 1); });

    // v3.39: 10-й час — отметка у строки (соло, первый день), ETA пересчитывается
    tr.querySelector(".x10-btn").addEventListener("click", (e) => {
      e.stopPropagation();
      closeRowMenus();
      const row = rows.find((r) => r.id === id);
      if (!row) return;
      if (row.x10) delete row.x10; else row.x10 = true;
      saveRows();
      renderRows();
      calcRow(id);
    });

    tr.querySelector(".del-btn").addEventListener("click", (e) => {
      e.stopPropagation();
      rows = rows.filter((r) => r.id !== id);
      removeMarker(id);
      removeTargetMarker(id);
      delete rowPositions[id];
      delete lastCalcText[id]; delete lastGoodCalc[id];
      if (rows.length === 0) rows.push(emptyRow());
      saveRows();
      renderRows();
    });

    tr.addEventListener("click", (e) => {
      if (blinkRows.delete(id)) tr.classList.remove("row-blink");   // v1.59: клик — "увидел"
      if (typeof setWorkRow === "function") setWorkRow(id);          // v3.149: любой клик в трипе — строка «в работе»
      fuelSeenClick(tr, id);                                          // v3.30: мало топлива — тоже
      reeferSeenClick(tr, id);                                        // v3.34: тревога рефа — тоже
      // v3.163: Ctrl/Cmd+клик по полю таргета — вкладка «Адреса» с карточкой адреса из поля
      if (e.target.tagName === "INPUT" && (e.ctrlKey || e.metaKey) && window.addrOpenFor
          && (e.target.classList.contains("target-input") || e.target.classList.contains("xt-input"))) {
        window.addrOpenFor(e.target.value);
        return;
      }
      // v3.362: Ctrl/Cmd+клик по номеру машины — вкладка Truck Info с этой машиной
      if (e.target.tagName === "INPUT" && (e.ctrlKey || e.metaKey) && e.target.classList.contains("unit-input") && window.tiOpenUnit && e.target.value.trim()) {
        e.preventDefault();
        window.tiOpenUnit(e.target.value);
        return;
      }
      // v3.280: Ctrl/Cmd+клик по свободному месту трипа (статус, КМ, ETA, пустые поля ячеек) — обновить трип, как ↻ в строке
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !(e.target.closest && e.target.closest("input, button, select, textarea, a, .com-tri"))) {
        const rb = tr.querySelector(".refresh-row-btn");
        if (rb && !rb.disabled) rb.click();
        return;
      }
      if (e.target.tagName === "INPUT" || e.target.tagName === "BUTTON") return;
      if (e.target.closest && e.target.closest(".com-tri")) return;
      const chip = e.target.closest && e.target.closest(".stop-n");
      if (chip && chip.querySelector(".pn-chip")) {                 // v1.79: ✓ пройдена / нет
        const w = chip.closest(".target-wrap");
        const kk = w.classList.contains("x-stop") ? Number(w.dataset.k) : 0;
        if (swapChipClick(id, kk, chip)) return;   // v3.108: точка с траком в цели — вопрос про перецеп
        openDonePop(chip, id, kk);                 // v3.287: карточка выбора «Пройдена / Не пройдена / Авто» (было: два клика v3.159)
        return;
      }
      const cc = e.target.closest && e.target.closest(".cc-badge");
      if (cc && !cc.hidden && cc.closest(".status-cell")) {           // v3.271: флаг в «Статусе» без таргета — машина на карте, зум 15
        const row0 = rows.find((r) => r.id === id);
        const c0 = lastCalcText[id];
        if (row0 && !row0.target && c0 && c0.unit_lat != null && c0.unit_lng != null) {
          showUnitOnMap(c0.unit_lat, c0.unit_lng, 15);
          return;
        }
      }
      if (cc && !cc.hidden) {                                         // v3.48: значок страны — открыть ⏱ с данными строки
        const w = cc.closest(".x-stop");                              // у точки ②③… — расчёт до неё
        drawRoute(id);   // карта Флота — на эту же строку, иначе после переключения с ⏱ там остаётся прежний трип
        ecFromRow(id, true, w ? Number(w.dataset.k) : null);
        return;
      }
      if (e.target.closest && e.target.closest(".ot-pill")) { otPillClick(id); return; }   // v3.130: плашка «на точке»
      const etaT = e.target.closest && e.target.closest(".eta-cell .eta-tacho, .eta-cell .eta-x-t, .eta-cell .eta-arr");
      if (etaT) copyEtaTime(etaT);                                    // НекстБилд: клик по времени ETA — в буфер
      // клик по трипу без открытых карт — открываем карту Флота (не при копировании ETA, выделении текста и клике с Ctrl/⌘/Shift)
      const own = e.target.closest && e.target.closest("button, a, label, select, .trl-copy, .hitch-link, .trl-unlink, .rf-tog, .cor-b, .fer-b, .crew-b, .eta-nb");   // у них своё действие
      const opened = !etaT && !own && !e.ctrlKey && !e.metaKey && !e.shiftKey && !String(window.getSelection() || "")
        && window.fleetMapPanel && window.fleetMapPanel.openForRow && window.fleetMapPanel.openForRow();
      drawRoute(id);
      if (opened) setTimeout(() => drawRoute(id), 320);               // панель выехала — маршрут вписываем заново
      ecFromRow(id);                                                  // v3.31: открыт ⏱ — данные машины в калькулятор
    });
  });
}


// ---------- v1.64: несколько таргетов в строке (2-я, 3-я выгрузка ...) ----------
// row.extra = [{lo, target, delivery}] — точки после основной (row.lo/target/delivery).
// Сортировка и "опаздывает" — только по первой точке; NoBan — один на машину.
const COM_SVG = (has) => has
  ? '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z"/></svg>'
  : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z"/></svg>';

function extraTargetsHtml(row, cached) {
  const ex = row.extra || [];
  return ex.map((x, i) => {
    const k = i + 1;
    const ce = cached && cached.extra && cached.extra[i];
    const badge = ce && ce.badge
      ? `<span class="cc-badge x-cc${ptFlagCls(ce.badge)}"${ptFlagStyle(ce.badge)} title="${escapeHtml(ce.badgeHint || ce.badge)}">${escapeHtml(ce.badge)}</span>`
      : '<span class="cc-badge x-cc" hidden></span>';   // v3.22: пустое место той же ширины — поля ровные
    const last = k === ex.length;
    const hide = hideK(row, k) ? " fold-hide" : "";
    const fv = folded(row) ? foldVisible(row) : null;
    return `<div class="target-wrap x-stop${hide}" data-k="${k}">
      <span class="lead">${fv && fv[0] === k ? foldBtnHtml(row, cached) : ""}</span><span class="stop-n">${numChip(k + 1, ptLo(x))}</span>
      <button class="lo-btn xlo-btn ${ptBtnClass(x)}"${ptkAttr(pointKind(x.target, ce && ce.address, ptTruckNo(x)))} data-k="${k}" title="${escapeHtml(ptBtnTitle(x))}">${ptBtnText(x)}</button>
      ${badge}
      <input list="points-list" class="xt-input" data-k="${k}" name="target-${row.id}-${k}" autocomplete="off" value="${escapeHtml(x.target)}" title="${escapeHtml(ce && ce.error ? ce.error : x.target)}" placeholder="следующая точка" />
      <button class="stop-x" data-k="${k}" title="Убрать эту точку">×</button>
      ${fv && fv[1] === k
        ? `<button class="fold-more${hiddenHasCom(row) ? " has-com" : ""}" title="${escapeHtml(foldTitle(row, cached))}">${foldMoreLabel(row)}</button>`
        : addStopHtml(row, k)}
    </div>`;
  }).join("");
}

// v3.13: «+» у каждой точки — вставить новую точку сразу после неё (у последней — в конец)
function addStopHtml(row, k) {
  const n = 1 + (row.extra ? row.extra.length : 0);
  if (n >= MAX_STOPS) return `<span class="add-stop-sp" title="Максимум ${MAX_STOPS} точек"></span>`;
  const last = k === n - 1;
  return `<button class="add-stop${last ? "" : " add-mid"}" data-k="${k}" title="${(last ? "Добавить ещё таргет" : `Вставить точку после ${STOP_NUM[k + 1]}`) + `\nCtrl+клик — вставить выше ${STOP_NUM[k + 1]}`}">+</button>`;
}

// v1.66: 3 и больше точек — по умолчанию свёрнуто: видны ① ②, дальше сводка
function foldable(row) { return !!(row.extra && row.extra.length >= 2); }
function folded(row) { return foldable(row) && !row.open; }
// v3.11: свёрнутая строка — видны две точки: первая непройденная и следующая за ней
// (все пройдены — две последние). k: 0 — ①, k ≥ 1 — extra[k - 1].
function foldVisible(row) {
  const n = 1 + (row.extra ? row.extra.length : 0);
  let a = firstOpenIdx(row);
  if (a < 0) a = n - 1;
  let b = a + 1;
  if (b > n - 1) { b = a; a = Math.max(0, a - 1); }
  return [a, b];
}
function hideK(row, k) {
  if (!folded(row)) return false;
  const v = foldVisible(row);
  return k !== v[0] && k !== v[1];
}
let renderT = null;
function scheduleRender() {
  clearTimeout(renderT);
  renderT = setTimeout(() => { renderRows(); refreshBadgeLooks(); }, 80);
}
function foldBtnHtml(row, cached) {
  return foldable(row) ? `<button class="fold-t" title="${row.open ? "Свернуть точки" : escapeHtml(foldTitle(row, cached))}">${row.open ? "▾" : "▸"}</button>` : "";
}
// подпись свёрнутых точек: ✓N — пройденные спрятаны, +M — дальние
function foldMoreLabel(row) {
  const n = 1 + row.extra.length;
  const v = foldVisible(row);
  const before = v[0], after = n - 1 - v[1];
  // v3.22: в квадрат 22 px, как «+»: при обеих частях — в две строки (✓N сверху, +M снизу)
  if (before && after) return `<span class="fm2">✓${before}<br>+${after}</span>`;
  return before ? `✓${before}` : after ? `+${after}` : "";
}
function hiddenHasCom(row) {
  return (hideK(row, 0) && !!row.com) || (row.extra || []).some((x, i) => x.com && hideK(row, i + 1));
}
function plTochek(n) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return "точка";
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return "точки";
  return "точек";
}
// v1.74: подсказка к ▸ / "+N" — все скрытые точки: номер, название, ETA, примечание
function foldTitle(row, cached) {
  // v3.11: все точки строки; пройденные — ✓, 💬 — у точки есть комментарий
  const lines = ["Все точки — клик, чтобы раскрыть"];
  const fl = (cached && cached.doneFlags) || [];
  const man = row.done || {};
  const isDone = (k) => (man[k] === true ? true : man[k] === false ? false : !!(fl[k] && fl[k].done));
  const pts = [{ x: { target: row.target, note: "", com: "" }, ce: null }]
    .concat((row.extra || []).map((x, i) => ({ x, ce: cached && cached.extra && cached.extra[i] })));
  pts.forEach((p, k) => {
    const e = p.ce && (p.ce.eta_tacho || p.ce.eta_local);
    lines.push(`${isDone(k) ? "✓" : " "} ${STOP_NUM[k + 1]} ${(p.ce && p.ce.badge ? p.ce.badge + " " : "") + (p.x.target || "—")}`
      + `${!isDone(k) && e ? " — " + e : ""}${p.x.note ? " · «" + p.x.note + "»" : ""}${p.x.com ? " 💬" : ""}`);
  });
  return lines.join("\n");
}

function distCellHtml(row, c) {
  if (!row.extra || !row.extra.length) return c.dist;   // v3.45: плашка коридора — полоской между строками (applyCorStrip)
  const lines = [`<div class="sl${hideK(row, 0) ? " fold-hide" : ""}">${c.dist}</div>`];
  // v3.45: общее расстояние от ① до последней точки — второй строкой в подсказках ②③…
  const totalLegs = row.extra.reduce((s, _, i) => { const e = c.extra && c.extra[i]; return s + (e && e.leg_km != null ? e.leg_km : 0); }, 0);
  const totalTip = totalLegs > 0 ? `\nОбщее расстояние от ① до последней точки: ${Math.round(totalLegs)} км` : "";
  row.extra.forEach((x, i) => {
    const ce = c.extra && c.extra[i];
    // v1.65: у 2-й и следующих точек — плечо от предыдущей точки, сумма только в подсказке
    const dkm = ce && ce.done && ce.done_leg_km != null ? Math.round(ce.done_leg_km) : null;   // v3.122: км пройденной точки — серым, зачёркнуто
    const txt = ce && ce.done ? (dkm != null ? `<span class="done-km done-km-n">${dkm}</span>` : '<span class="done-km">✓</span>') : ce && ce.leg_km != null ? String(Math.round(ce.leg_km)) : "—";   // v3.35: без десятых
    const tip = dkm != null ? `${dkm} км от точки ${STOP_NUM[i + 1]} (пройдена)` : ce && ce.leg_km != null ?`${Math.round(ce.leg_km)} км от точки ${STOP_NUM[i + 1]} (от машины всего ${Math.round(ce.dist_km)})${totalTip}` : (ce && ce.error) || "";   // v3.45: км до целого
    lines.push(`<div class="sl${hideK(row, i + 1) ? " fold-hide" : ""}" title="${escapeHtml(tip)}">${txt}</div>`);
  });
  return lines.join("");
}

// v3.233: значок недельного отдыха у ETA — «24ка» / «45ка» + срок по Mapon и по тахографу (ddd) в подсказке
function weeklyChipHtml(w) {
  if (!w || !w.need) return "";
  const h = Math.round(w.need / 3600), fmt = (ts) => new Date(ts * 1000).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  const soon = w.mapon && w.mapon * 1000 - Date.now() < 48 * 3600 * 1000;
  const tip = [w.rule45 ? `Недельный отдых: нужна 45ка — как в Truck Info (у Mapon: ${w.need_mapon ? Math.round(w.need_mapon / 3600) + "ка" : "—"})` : `Недельный отдых: нужна ${h}ка (по Mapon)`];
  if (w.rule45) tip.push(`Правило: последний недельный был сокращённый (с ${fmt(w.reduced_at)}) — следующий 45ка`);
  if (w.mapon) tip.push(`Срок по Mapon: ${fmt(w.mapon)}`);
  if (w.ddd) tip.push(`Срок по тахографу (ddd): ${fmt(w.ddd)}`);
  if (w.unconfirmed) tip.push(w.ddd ? "⚠ Срок Mapon построен на отдыхе только из CAN — тахографом не подтверждён, ближе срок по ddd" : "⚠ Срок Mapon не подтверждён тахографом (нет недельного отдыха в ddd)");
  tip.push("Неделя тахографа — с пн 00:00 UTC");
  return ` <span class="wk-rest${soon ? " wk-soon" : ""}${w.unconfirmed ? " wk-unc" : ""}" title="" data-wk-note="${escapeHtml(tip.join("\n"))}">${h}ка${w.rule45 ? "*" : ""}${w.unconfirmed ? "?" : ""}</span>`;
}
// v3.295: ETA точки позже срока начала недельного отдыха (срок Mapon, как в окне Тахографа) — мигающая пометка у ETA, сам ETA не меняем
// v3.319: delivery — текст «Даты» точки: если окно выгрузки начинается ПОЗЖЕ срока недельного отдыха (приедет раньше и ждёт слота,
// а срок отдыха наступает во время ожидания) — тоже метка: 24ка / 45ка начнётся раньше окна, выгрузиться в окно не успеть
function weeklyOverHtml(w, etaStr, delivery) {
  if (!w || !w.need) return "";
  const dl = w.dl > 1e9 ? w.dl : w.mapon > 1e9 ? w.mapon : w.ddd; // срок как в Truck Info; Mapon / ddd — только если истории отдыхов нет
  if (!(dl > 1e9)) return "";
  const e = parseEta(etaStr);
  if (!e) return "";
  const fmt = (ts) => new Date(ts * 1000).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  let ws = null;   // начало окна выгрузки
  try { const w0 = delivery ? parseDeliveryWindow(delivery) : null; ws = w0 && w0.start ? w0.start.getTime() : null; } catch (x) { ws = null; }
  // отдых целиком помещается между приездом и окном (решение Владимира 27.12) — не опоздун: зелёная метка «via 24ка / 45ка»
  const wait = w.rest_since ? Math.max(0, (w.rest_since + w.need) * 1000 - Date.now()) : w.need * 1000;
  if (ws != null && (w.rest_since || e.getTime() > dl * 1000 || ws > dl * 1000) && e.getTime() + wait <= ws) {
    return ` <span class="wk-via" title="${escapeHtml(`Недельный отдых (${Math.round(w.need / 3600)}ка) помещается до окна выгрузки (${fmt(ws / 1000)}): приезд с отдыхом — ${fmt((e.getTime() + wait) / 1000)}. ${w.rest_since ? `Стоит с ${fmt(w.rest_since)}` : `Начать не позже ${fmt(dl)}`}`)}">⚠ via ${Math.round(w.need / 3600)}ка</span>`;
  }
  if (w.rest_since) {   // встали вовремя, но недельный ещё не отстояли — ETA без этого отдыха, поэтому метка остаётся
    return ` <span class="wk-over" title="${escapeHtml(`Стоит с ${fmt(w.rest_since)}, недельный отдых (${Math.round(w.need / 3600)}ка) закончится ${fmt(w.rest_since + w.need)}. ETA этот отдых не учитывает; уедет раньше — недельный не выполнен (срок был ${fmt(dl)})`)}">⚠ ${Math.round(w.need / 3600)}ка</span>`;
  }
  if (e.getTime() <= dl * 1000) {
    if (ws == null || ws <= dl * 1000) return "";
    return ` <span class="wk-over" title="${escapeHtml(`Недельный отдых (${Math.round(w.need / 3600)}ка) должен начаться до ${fmt(dl)} — раньше начала окна выгрузки (${fmt(ws / 1000)}). Приедет ${fmt(e.getTime() / 1000)}, до окна ждать нельзя: отдых начнётся раньше, выгрузиться в окно не успеть`)}">⚠ ${Math.round(w.need / 3600)}ка</span>`;
  }
  return ` <span class="wk-over" title="${escapeHtml(`ETA позже срока начала недельного отдыха (${Math.round(w.need / 3600)}ка) — ${fmt(dl)}. Раньше этого срока машина не доедет без нарушения`)}">⚠ ${Math.round(w.need / 3600)}ка</span>`;
}
// v3.236: у открытой точки j после неё уже была стоянка на более поздней — подсказка отметить ✓ вручную
function holdHtml(c, j) {
  const h = c && c.hold;
  if (!h || h.open !== j) return "";
  return ` <span class="hold-mark" title="${escapeHtml(`После этой точки уже была стоянка на точке ${STOP_NUM[h.later + 1]}. Авто-✓ ${STOP_NUM[h.later + 1]} не ставим, пока эта не пройдена — если проехали, отметьте ✓ вручную`)}">⚠</span>`;
}
// v3.425: свёрнутый трип — плашка недельного отдыха (24ка / 45ка) не должна пропадать вместе со скрытыми строками:
// если она была только на скрытых точках — ставим её на первую видимую строку
function foldWeeklyFix(row, c, lines) {
  if (!folded(row) || !c.weekly || !c.weekly.need) return;
  const v0 = foldVisible(row)[0], h = Math.round(c.weekly.need / 3600);
  const has = (k, cls) => lines[k].includes('class="' + cls);
  const idx = lines.map((_, k) => k);
  const hidOver = idx.filter((k) => hideK(row, k) && has(k, "wk-over"));
  let add = "";
  if (hidOver.length && !idx.some((k) => !hideK(row, k) && has(k, "wk-over"))) {
    add = ` <span class="wk-over" title="${escapeHtml(`Свёрнутые точки ${hidOver.map((k) => STOP_NUM[k + 1]).join(", ")}: ETA позже срока недельного отдыха (${h}ка) — раскройте трип, чтобы увидеть, на какой точке`)}">⚠ ${h}ка</span>`;
  }
  if (add) lines[v0] = lines[v0].replace(/<\/div>$/, add + "</div>");
}
// клик по времени ETA в ячейке — копируем «дд/мм чч:мм» (без ⏱ / ≈ / 📍 и без метки пояса) и показываем тост
function copyEtaTime(el) {
  const m = /\d{2}\/\d{2}\s+\d{1,2}:\d{2}/.exec(el.textContent || "");
  if (!m) return;
  const text = m[0].replace(/\s+/, " ");
  const done = () => { if (window.fleetToast) window.fleetToast("Скопировано: " + text); };
  const fallback = () => {
    const t = document.createElement("textarea");
    t.value = text; t.style.cssText = "position:fixed;opacity:0";
    document.body.appendChild(t); t.select();
    let ok = false; try { ok = document.execCommand("copy"); } catch (err) { /* нет доступа */ }
    t.remove();
    if (ok) done();
  };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fallback);
  else fallback();
}
function etaCellHtml(row, c, composed) {
  // v1.82: ① пройдена — кнопка NB/🚫 на строке первой непройденной точки (c.nbAt — её индекс в extra)
  const nbAt = c.nbAt != null ? c.nbAt : null;
  const firstEta = c.eta_tacho || c.eta_local || c.eta;
  const first = (composed && nbAt == null ? composed.html : (c.eta || "—"))   // v3.431: серая плашка 24ка/45ка убрана (решение Владимира 6.12) — остаётся только красная ⚠
    + (c.eta && !c.done && !/✓|пройден/.test(c.eta) ? weeklyOverHtml(c.weekly, firstEta, row.delivery) : "") + holdHtml(c, 0);
  if (!row.extra || !row.extra.length) return `<div class="sl">${first}</div>`;   // v3.425: в .sl — плашка 24ка/45ка встаёт в правый слот, как у трипов
  const lines = [`<div class="sl${hideK(row, 0) ? " fold-hide" : ""}">${first}</div>`];
  row.extra.forEach((x, i) => {
    const ce = c.extra && c.extra[i];
    let inner = '<span class="eta-x-t">—</span>';
    let tip = "";
    // v3.10: опоздание к TimeSlot любой непройденной точки — красным
    const chk = ce && !ce.done && !ce.error ? slotCheck(x.delivery, (nbAt === i && c.onArr) || ce.eta_tacho || ce.eta_local, nbAt === i && c.onArr ? null : ce.tacho_left) : { late: false, lines: [] };
    const lateCls = chk.late || (nbAt === i && c.actShort) ? " sl-late" : "";
    if (ce && ce.done) {
      inner = doneEtaHtml(ce);
      tip = ce.done_by != null ? `Точка пройдена: пройдена следующая ${STOP_NUM[ce.done_by + 1]}`
        : ce.done_auto ? `Точка пройдена: ${ce.done_by_trailer ? "прицеп" : "трак"} стоял ${ce.done_zone ? "в зоне «" + ce.done_zone + "»" : "здесь"}${ce.done_arr ? " с " + ce.done_arr : ""}, уехал ${ce.done_at}`
        : (ce.done_msrc && ce.done_at ? `Отмечена пройденной вручную, время ${ce.done_at} (${ce.done_msrc === "mapon" ? "отъезд со стоянки Mapon" : "момент нажатия"})` : "Отмечена пройденной вручную");
    } else if (ce && ce.error) {
      inner = `<span class="eta-x-err">${escapeHtml(ce.error)}</span>`;
      tip = ce.error;
    } else if (ce && (ce.eta_tacho || ce.eta_local)) {
      const wk = ce.tacho_weeklimit ? '<span class="wk-mark" title="Недельный лимит вождения кончится по пути">56</span>' : "";
      const fb = ce.ferry ? `<button type="button" class="fer-b${ce.ferry.manual ? " fer-man" : ""}${ce.ferry.late ? " fer-late" : ""}" data-i="${i}" title="Паром: ${escapeHtml(ce.ferry.label)}${ce.ferry.manual ? " (выбран вручную)" : " (авто)"}. Клик — выбрать другую линию">⛴${ce.ferry.late ? "⚠" : ""}</button>` : "";   // v3.193
      inner = `<span class="eta-x-t"><span class="eta-ic">⏱${c.etaGps ? "≈" : ""}</span>${escapeHtml(ce.eta_tacho || ce.eta_local)}${tzBadge(ce.eta_tz)}</span>${wk}${weeklyOverHtml(c.weekly, ce.eta_tacho || ce.eta_local, x.delivery)}${fb}`;
      const fv = fixViewAllowed() ? fixVerdict(x.delivery, ce.eta_tacho || ce.eta_local, ce.tacho_left) : null;   // v3.229
      if (fv && !(nbAt === i && c.onArr)) { inner = fixRollHtml(inner, fv); chk.lines.unshift("🎯 " + fv.text); }
      tip = [`Точка ${STOP_NUM[i + 2]}: ${x.target}`,
             `${ce.leg_km.toFixed(1)} км от точки ${STOP_NUM[i + 1]}, всего ${ce.dist_km.toFixed(1)} км`,
             ce.ferry ? `⛴ ${ce.ferry.label}: ${ce.ferry.hours} ч + Gate-In ${ce.ferry.gate_in_h} ч${ce.ferry.dep ? `, отход ${ce.ferry.dep}` : ""}, в порту назначения ~${ce.ferry.arrive}` : "",   // v3.191
             ce.ferry && ce.ferry.late ? `⚠ Не успевает к Gate-In: в порту ~${ce.ferry.port_arr}, отход ${ce.ferry.dep} (минус ${ce.ferry.gate_in_h} ч) — считаем как без расписания` : "",   // v3.192
             `+30 мин на каждой точке до неё`,
             ce.eta_tacho ? `⏱ По тахографу: ${ce.eta_tacho}` : "",
             `Простой ETA: ${ce.eta_local}`].filter(Boolean).join("\n");
    }
    if (chk.lines.length) tip = chk.lines.join("\n") + (tip ? "\n" + tip : "");
    if (nbAt === i && composed) {
      const t = (chk.lines.length ? chk.lines.join("\n") + "\n" : "") + (composed.title || tip);
      lines.push(`<div class="sl${lateCls}${hideK(row, i + 1) ? " fold-hide" : ""}" title="${escapeHtml(t)}">${composed.html}${nbAt === i && !c.onArr && ce && !ce.done && !ce.error ? weeklyOverHtml(c.weekly, ce.eta_tacho || ce.eta_local, x.delivery) : ""}${holdHtml(c, i + 1)}</div>`);   // v3.320: метка 24ка и у первой открытой точки ②+ (① пройдена)
      return;
    }
    lines.push(`<div class="sl${lateCls}${hideK(row, i + 1) ? " fold-hide" : ""}" title="${escapeHtml(tip)}"><span class="eta-nb-sp"></span>${inner}${holdHtml(c, i + 1)}</div>`);
  });
  foldWeeklyFix(row, c, lines);
  return lines.join("");
}

function removeStop(id, k, anchor, confirmed) {
  const row = rows.find((r) => r.id === id);
  if (!row || !row.extra || !row.extra.length) return;
  // v3.11: у точки свой комментарий — спросить; v3.146: карточка у крестика, не системное окно
  const own = k > 0 ? row.extra[k - 1] : null;
  if (own && own.com && !confirmed && anchor) {
    openSwapPop(anchor, `У точки ${STOP_NUM[k + 1]} есть комментарий`, "Удалить вместе с ним?",
      [{ text: "Удалить", ok: true, fn: () => removeStop(id, k, null, true) }, { text: "Отмена" }]);
    return;
  }
  // v1.79 / v3.267: ручные ✓ по номерам точек — сдвигаем вместе с точками: у удалённой точки ✓ уходит, у следующих номер на -1
  if (row.done) {
    const nd = {};
    Object.keys(row.done).forEach((key) => {
      const i = Number(key);
      if (i === k) return;
      nd[i > k ? i - 1 : i] = row.done[key];
    });
    if (Object.keys(nd).length) row.done = nd; else delete row.done;
  }
  if (k === 0) {
    const nx = row.extra.shift();
    row.lo = nx.lo || "";
    row.target = nx.target || "";
    row.delivery = nx.delivery || "";
    // v3.11: своё примечание и комментарий ② не теряются — дописываются в общие
    const nNote = String(nx.note || "").trim();
    if (nNote) row.note = row.note && row.note.trim() ? `${row.note.trim()} · ${nNote}` : nNote;
    const nCom = String(nx.com || "").trim();
    if (nCom) row.com = row.com && row.com.trim() ? `${row.com.replace(/\s+$/, "")}\n— бывш. ②: ${nCom}` : nCom;
  } else {
    row.extra.splice(k - 1, 1);
  }
  if (!row.extra.length) delete row.extra;
  removeTargetMarker(id);
  shiftDoneFlags(id, k, -1);   // v3.136: то же при удалении точки
  delete lastCalcText[id]; delete lastGoodCalc[id];
  saveRows();
  renderRows();
  calcRow(id);
}

// v1.59: строки, которые стали опаздывать при обновлении, мигают до клика
const blinkRows = new Set();
// v1.59: Delivery с датой сильно в прошлом (опечатка "27.06" вместо "27.09") — жёлтым
function markDeliveryInput(tr, row) {
  const inp = tr && tr.querySelector(".delivery-input");
  if (!inp || !row) return;
  const w = parseDeliveryWindow(row.delivery);
  const ref = w ? (w.end || w.start) : null;
  // v3.13: точка ① уже пройдена (✓ авто или вручную) — дата в прошлом нормальна
  const c = lastCalcText[row.id];
  const passed = (row.done && row.done[0] === true) || !!(c && c.doneFlags && c.doneFlags[0] && c.doneFlags[0].done);
  const bad = !passed && !!(ref && Date.now() - ref.getTime() > 2 * 86400000);
  inp.classList.toggle("del-suspect", bad);
  inp.title = bad ? `${row.delivery}\n⚠ Дата в прошлом — проверь (опечатка?)` : (row.delivery || "");
}

// v1.48: NoBan — кнопка в начале ETA. 🚫 (розовая) — полный запрет по пути, клик → NoBan;
// NB (зелёная) — NoBan включён, запреты не показываем; ⊘ (бледная) — запретов нет.
// v3.82: трак стоит на объекте первой непройденной точки k — в её ETA время ПРИЕЗДА вместо расчётного ⏱
// (зелёное; красное, если приехал позже окна TimeSlot). Уехал — дальше работает «✓ время отъезда».
function onSiteArr(row, data, k) {
  const ot = data.on_target;
  if (!ot || !ot.arr) return null;
  const pt = k === 0 ? row : ((row.extra && row.extra[k - 1]) || {});
  const chk = slotCheck(pt.delivery, ot.arr);
  const tip = `📍 Приехал ${ot.arr}, стоит на объекте${data.duration_str ? " " + data.duration_str : ""}. Уедет — здесь будет время отъезда`;
  return { arr: ot.arr, late: chk.late, lines: chk.lines, tip,
           html: `<span class="eta-x-t eta-arr${chk.late ? " eta-arr-late" : ""}" title="${escapeHtml(tip)}"><span class="eta-ic">📍</span>${escapeHtml(ot.arr)}${tzBadge(data.eta_tz)}</span>` };
}
function composeEta(row, c) {
  const bans = c.bansR || [];
  const near = c.nearR || [];
  let btn;
  // v3.13: клик по кнопке — по кругу: авто → NB (груз без запретов) → 🚫 вручную (запрет на всю строку) → авто
  if (row.fban) {
    btn = `<button class="eta-nb nb-force" title="Запрет поставлен вручную — груз под запретом на всём маршруте. Клик — снова по фиду">🚫</button>`;
  } else if (row.noban) {
    btn = `<button class="eta-nb nb-on" title="NoBan включён — запреты по пути не показываются. Клик — поставить запрет вручную">NB</button>`;
  } else if (bans.length) {
    btn = `<button class="eta-nb nb-ban" title="${escapeHtml("Запрет по пути:\n" + bans.join("\n") + "\nКлик — NoBan (груз без запретов)")}">🚫</button>`;
  } else if (near.length) {   // v3.12: запрета по расчёту нет, но выезд из страны меньше чем за 2 ч до его начала
    btn = `<button class="eta-nb nb-near" title="${escapeHtml("Впритык к запрету:\n" + near.join("\n") + "\nКлик — NoBan")}">⚠</button>`;
  } else {
    btn = `<button class="eta-nb" title="Запретов по пути нет. Клик — NoBan, ещё клик — запрет вручную">⊘</button>`;
  }
  const tip = (c.tipLines || []).slice();
  if (row.fban) tip.push("🚫 Запрет поставлен вручную (груз не освобождён, ETA не сдвинут)");
  if (bans.length) {
    tip.push(row.noban && !row.fban ? "NoBan — запреты по пути скрыты:" : "🚫 Запрет по пути (ETA не сдвинут):", ...bans);
  } else if (row.noban && !row.fban) {
    tip.push("NoBan включён");
  }
  if (!bans.length && near.length) tip.push("⚠ Впритык к запрету (ETA не сдвинут):", ...near);
  tip.push(...(c.banInfo || []));
  return { html: btn + (c.etaCore || ""), title: tip.join("\n") };
}

// v3.12: «впритык» по всем плечам маршрута
function banNearLines(data) {
  const out = (data.bans_near || []).slice();
  (data.extra || []).forEach((x, i) => (x.bans_near || []).forEach((b) => out.push(`${STOP_NUM[i + 1]}→${STOP_NUM[i + 2]} ${b}`)));
  return out;
}
// v3.12: по каким странам и когда едет трак + состояние фида запретов
function banInfoLines(data) {
  const out = [];
  if (data.bans_times) out.push("По странам: " + data.bans_times);
  const st = data.bans_status;
  if (st === "ok") out.push("Фид запретов: загружен");
  else if (st === "loading") out.push("Фид запретов ещё грузится — проверка неполная, обнови строку позже");
  else if (st) out.push("Фид запретов: " + st);
  return out;
}

document.getElementById("fleet-tbody").addEventListener("click", (e) => {
  const b = e.target.closest(".eta-nb");
  if (!b) return;
  e.stopPropagation();
  const tr = b.closest("tr");
  const id = Number(tr.dataset.id);
  const row = rows.find((r) => r.id === id);
  const c = lastCalcText[id];
  if (!row) return;
  // v3.13: авто → NB → запрет вручную → авто
  if (row.fban) { delete row.fban; delete row.noban; }
  else if (row.noban) { delete row.noban; row.fban = true; }
  else row.noban = true;
  saveRows();
  if (c && c.etaCore) {
    const composed = composeEta(row, c);
    const cell = tr.querySelector(".eta-cell");
    cell.innerHTML = etaCellHtml(row, c, composed);
    cell.title = composed.title;
    if (c.nbAt == null) c.eta = composed.html;
    c.etaTip = composed.title;
  }
});

// v3.22: завершить трип — сервер кладёт его в архив «Завершённые», во Флоте строка исчезает
// v3.502: сначала окно с документами (static/trip-docs.js); early — не все точки пройдены
function completeTrip(id, early) {
  const row = rows.find((r) => r.id === id);
  if (!window.fleetComplete || !row) return;
  window.tripDocs.finish(row, !early, async () => {
    const ok = await window.fleetComplete(id);
    if (ok) renderRows();
    return ok;
  });
}
function dropRow(id) {
  rows = rows.filter((r) => r.id !== id);
  removeMarker(id);
  removeTargetMarker(id);
  removeExtraTargets(id);
  delete rowPositions[id];
  delete lastCalcText[id]; delete lastGoodCalc[id];
  if (displayOrder) displayOrder = displayOrder.filter((x) => x !== id);
  if (sortMode === "manual") { manualOrder = manualOrder.filter((x) => x !== id); saveSortState(); }
}
function insertRowAfter(id, nr) {
  const idx = rows.findIndex((r) => r.id === id);
  rows.splice(idx + 1, 0, nr);
  if (displayOrder) { const di = displayOrder.indexOf(id); displayOrder.splice(di + 1, 0, nr.id); }
  if (sortMode === "manual") { const mi = manualOrder.indexOf(id); manualOrder.splice(mi + 1, 0, nr.id); saveSortState(); }
}
function closeRowMenus() {
  document.querySelectorAll("#fleet-tbody .row-menu").forEach((m) => { m.hidden = true; });
}
document.addEventListener("click", closeRowMenus);
let rowMenuOpenedAt = 0;
window.addEventListener("scroll", () => { if (Date.now() - rowMenuOpenedAt > 300) closeRowMenus(); }, true);
window.addEventListener("resize", closeRowMenus);

// v1.54: Delivery (свободный текст) -> окно {start, end} для сравнения с ETA.
// Дата: "28/09", "29.09.2026", "2026-09-27". Время:
//   окно  "09-15", "09:00-15:00", "09.00–15.00", "9-15h", "between 01 to 04 AM", "22-04" (через полночь)
//   срок  "before 15:00", "до 15", "DO 19.00", одиночное "06.00", "09am", "01.30", "17"
//   начало "after 10", "from 10", "с 10", "после 10" (конца нет)
// Только время без даты ("22.00", "09-15", "до 15") — сегодня (v1.68).
// Без времени — срок до конца дня. Не распознано — null (без подсветки).
function setRowField(id, field, value) {
  const row = rows.find((r) => r.id === id);
  if (row) { row[field] = value; saveRows(); }
}

// v1.50: после правки Delivery — только перепроверить "позже Delivery" по уже посчитанному ETA
function recheckLate(id) {
  const row = rows.find((r) => r.id === id);
  const c = lastCalcText[id];
  const tr = document.querySelector(`#fleet-tbody tr[data-id="${id}"]`);
  if (!row || !c || !c.etaCore || !tr) return;
  // v3.229: «не раньше» по точкам изменилось (правка фикса / окна) — ожидание сдвигает ETA следующих точек: пересчёт строки
  if (fixViewAllowed() && JSON.stringify(fixAtList(row)) !== (c.fixSig || "[]")) { calcRow(id, "edit"); return; }
  // v3.10: ① пройдена — её TimeSlot не проверяем; следующие точки проверяет etaCellHtml
  const firstDone = c.nbAt != null || !!(c.doneFlags && c.doneFlags[0] && c.doneFlags[0].done);
  const chk = firstDone ? { late: false, lines: [] } : deliveryCheck(row, c.etaStr, c.onArr ? null : c.tacho_left);
  c.late = chk.late;
  c.anyLate = c.late || !!c.actShort || extrasLate(row, c.extra, c.nbAt, c.onArr);
  c.tipLines = (c.tipLines || []).filter((l) => !l.startsWith("Позже TimeSlot") && !l.startsWith("⏳ Раньше окна") && !l.startsWith("⚠ Дата TimeSlot"));
  c.tipLines.unshift(...chk.lines);
  const composed = composeEta(row, c);
  const cell = tr.querySelector(".eta-cell");
  cell.classList.toggle("eta-late", c.late);
  cell.innerHTML = etaCellHtml(row, c, composed);
  cell.title = composed.title;
  c.eta = composed.html;
  c.etaTip = composed.title;
}

function updateRowField(id, field, value) {
  const row = rows.find((r) => r.id === id);
  if (row) {
    row[field] = value;
    // v3.268: правка машины / таргета не сбрасывает ручные ✓ — отметки остаются у точек трипа
    if (field === "unit") updateFleetCount();
    // v3.401: убрали машину — привязанный прицеп уходит сразу (без машины его не отвязать: плашка прицепа живёт у тягача)
    const unlinked = field === "unit" && !String(value || "").trim() && !!row.trailer;
    if (unlinked) { row.trailer = ""; if (typeof removeTrailerLink === "function") removeTrailerLink(id); }
    saveRows();
    if (unlinked) renderRows();
    calcRow(id);
  }
}
