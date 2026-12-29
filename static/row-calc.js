// v3.444: вынесено из app.js — расчёт строк (/api/calc, /api/calc-batch), плашки машины, автообновление.

// v3.243: тело запроса расчёта строки — общее для /api/calc и /api/calc-batch
function calcPayload(row, why) {
  return Object.assign(
    { unit: row.unit, target: row.target },
    row.extra && row.extra.length ? { extra: row.extra.map((x) => x.target || "") } : {},
    row.ferry ? { ferry: row.ferry } : {},   // v3.193: линию парома выбрал диспетчер
    ferryDeps(row),   // v3.192: отход парома из «Даты» точки-порта
    fixAtList(row).length ? { fix_at: fixAtList(row) } : {},   // v3.229: «не раньше» по точкам (фикс-время) — только VL
    row.trailer ? { trailer: row.trailer } : {},
    row.crew ? { crew: row.crew } : {},
    row.crewSeen && row.crewSeen.u === row.unit ? { crew_seen: Math.floor(row.crewSeen.t / 1000) } : {},   // v3.105: память «экипаж»
    row.x10 ? { x10: true } : {},                                    // v3.39: 10-й час сегодня
    row.corridor ? { corridor: row.corridor } : {},                 // v3.32: коридор выбрал диспетчер
    { done: doneManualArray(row), done_seen: doneSeenArray(row), done_arr: doneArrArray(row), done_geo: doneGeoArray(row), done_click: doneClickArray(row), lo: [row.lo || ""].concat((row.extra || []).map((x) => x.lo || "")), why: why || "edit" });
}

// v3.527: то, от чего зависит разбор ответа по номерам точек (тягач, прицеп, тексты точек, ручные ✓)
function calcSig(row) {
  return JSON.stringify([row.unit || "", row.trailer || "", row.target || "", (row.extra || []).map((x) => x.target || ""), doneManualArray(row)]);
}

// v3.13: why — зачем считаем (edit / all / auto / sync), для разбивки запросов к Google
// v3.243: pre — готовый ответ из пачки /api/calc-batch (Promise), тогда свой запрос не шлём
async function calcRow(id, why, pre) {
  const row = rows.find((r) => r.id === id);
  if (!row || !row.unit) return;

  const tr = document.querySelector(`#fleet-tbody tr[data-id="${id}"]`);
  if (!tr) return;

  const statusCell = tr.querySelector(".status-cell");
  const distCell = tr.querySelector(".dist-cell");
  const etaCell = tr.querySelector(".eta-cell");

  // v3.124: прежний статус не затираем «…» — приглушаем строку (calc-busy), пока идёт расчёт, чтобы можно было работать;
  // «…» — только когда статуса ещё нет (первое открытие)
  if (statusCell.querySelector(".status-line")) tr.classList.add("calc-busy");
  else { statusCell.textContent = "…"; statusCell.className = "status-cell muted"; }

  const sig = calcSig(row);
  try {
    const data = pre ? await pre : await (await fetch("/api/calc", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(calcPayload(row, why)),
    })).json();
    // v3.527: пока считали, точки / тягач изменились (удалили точку, пришла правка с сервера) — ответ не прикладываем, считаем заново
    const now = rows.find((r) => r.id === id);
    if (!now) return;
    if (now !== row || calcSig(now) !== sig || !tr.isConnected) return calcRow(id, why);
    if (!data.error) { keepDoneSeen(row, data); keepCrewSeen(row, data); remapDone(data); }

    if (data.error && lastGoodCalc[id]) {   // v3.298: нет свежего расчёта (паром, нет данных Mapon) — серый последний известный, ✓ не сбрасываем
      const g = lastGoodCalc[id];
      lastCalcText[id] = g;
      statusCell.innerHTML = `<div class="status-line stale-note" title="${escapeHtml(data.error + " — показан последний расчёт. Вернётся сам, когда появятся данные")}">⛴ нет данных</div>`;
      statusCell.className = "status-cell muted";
      distCell.innerHTML = distCellHtml(row, g);
      etaCell.innerHTML = g.etaCore ? etaCellHtml(row, g, composeEta(row, g))
        : (g.extra && g.extra.length ? etaCellHtml(row, g, null) : (g.eta || "—"));
      tr.classList.add("calc-stale");
      applyDoneClasses(tr, row, g);
      return;
    }
    if (data.error) {
      statusCell.textContent = data.error;
      statusCell.className = "status-cell";
      distCell.textContent = "—";
      etaCell.textContent = "—";
      delete lastCalcText[id]; delete lastGoodCalc[id];
      // 13.11: расчёта нет (машины нет в Mapon и т. п.), но ручные ✓ работают и должны быть видны — как у аутсорса (outsource.js)
      applyDoneClasses(tr, row, null);
      return;
    }

    // v3.282: номера нет в Mapon — аутсорс: красная пометка, км по точкам, маршрут на карте (static/outsource.js)
    if (data.outsource) { renderOutsource(id, tr, data); return; }
    clearOutsource(id);

    // v1.31: плашка страны, где машина сейчас
    const flagBg = FLAG_BG[data.unit_country];   // v3.167: цвета флага страны
    const ccBadge = data.unit_country
      ? `<span class="cc-badge${flagBg ? " cc-flag" : ""}"${flagBg ? ` style="background:${flagBg}"` : ""} title="${escapeHtml(data.unit_code_hint || data.unit_country)}"${data.unit_cc_tip ? ` data-cc-tip="${escapeHtml(JSON.stringify(data.unit_cc_tip))}"` : ""}>${escapeHtml(data.unit_country)}</span>`
      : "";
    // v1.43: одна строка — страна, ■/▶, время, скорость, ⏸
    const icon = data.status === "driving"
      ? '<span class="st-ic st-go">▶</span>' : '<span class="st-ic st-stop">■</span>';
    let statusLine1 = ccBadge + icon + escapeHtml(data.duration_str);
    if (data.ship) statusLine1 += ` <span class="ship-note" title="${escapeHtml(data.ship.label + (data.ship.sailed ? ": нет GPS, отход по последнему сигналу " + data.ship.sailed : "") + ": осталось ~" + data.ship.left_h + " ч, порт прибытия — " + data.ship.port)}">⛴ сход ~${escapeHtml(data.ship.arr)}</span>`;   // v3.319: машина на пароме   // v3.37: 👤 / 👥 — после страны (ниже)
    // v3.216: значок ⏸ (v1.33) убран — смысл был неясен; отдых по плану остаётся в подсказке статуса
    const tachoTip = (data.tacho_summary || []).join("\n");
    const speedTxt = data.status === "driving" && data.speed != null
      ? escapeHtml(`${Math.round(data.speed)} км/ч`) : "";
    const extra = speedTxt ? `<span class="st-speed"> · ${speedTxt}</span>` : "";
    // v1.59: трак на объекте таргета (полигон Mapon или радиус 300 м)
    // v1.81: на какой точке стоит (первая непройденная) — номер в плашке, подсветка её строки
    const otIdx = data.on_target ? ((data.active_idx && data.active_idx.length) ? data.active_idx[0] : 0) : null;
    const otMulti = otIdx != null && row.extra && row.extra.length;
    const otLo = otIdx ? ptLo(row.extra[otIdx - 1]) : ptLo(row);
    // v3.112: булавка убрана — вместо неё номер точки в кружке (у одной точки тоже)
    const ot = data.on_target
      ? `<span class="ot-pill" title="${escapeHtml(data.on_target.how === "object" ? "На объекте Mapon: " + data.on_target.name : "В радиусе 300 м от таргета")}">${numChip(otIdx + 1, otLo)} на точке</span>` : "";
    // v1.70: прицеп — рефка; сцепка тягач ↔ прицеп (угадана по координатам)
    const trTag = data.is_trailer ? '<span class="trl-tag" title="Прицеп">П</span>' : "";
    const reeferHtml = data.is_trailer ? reeferPillHtml(data, row) : "";
    // у прицепа — вторая строка (рефка + кнопка "к тягачу"); у тягача с привязанным прицепом —
    // вторая строка с прицепом; без привязки — кнопка 🔗? в первой строке (v1.71)
    let hitchHtml = "", line2 = "";
    // v3.16: 👤/👥 — в начале второй строки статуса, слева от прицепа
    // v3.37: 👤 / 👥 — в первой строке, между страной и ▶ (Блокнот «Головы»)
    const crewB = data.is_trailer ? "" : crewHtml(row, { crew: crewOf(data) });
    const x10B = !data.is_trailer && row.x10 ? '<span class="x10-chip" title="10-й час сегодня (отметка в ⋯) — ETA с учётом">+1ч</span>' : "";
    statusLine1 = ccBadge + crewB + x10B + icon + escapeHtml(data.duration_str);
    const tfHtml = data.is_trailer ? "" : truckFuelHtml(data);   // v3.30: ⛽ тягача — только когда мало
    if (data.is_trailer) {
      hitchHtml = hitchPillHtml(data, false);
      if (reeferHtml || hitchHtml) line2 = `<div class="status-line2">${reeferHtml}${hitchHtml}</div>`;
    } else if (row.trailer) {
      line2 = `<div class="status-line2">${tfHtml}${linkedTrailerHtml(row.trailer, data.linked_trailer, row)}</div>`;
    } else {
      // v3.37: непривязанный прицеп (🔗 угадан) — во второй строке, где и привязанный
      const hp = hitchPillHtml(data, true);
      if (hp || tfHtml) line2 = `<div class="status-line2">${tfHtml}${hp}</div>`;
    }
    const tpAttr = data.tacho_panel ? ` data-tp="${escapeHtml(JSON.stringify({ p: data.tacho_panel, u: row.unit || "", h: (data.status_ru || "") + " " + (data.duration_str || "") }))}"` : "";   // v3.217: всплывашка (tacho-pop.js)
    const statusHtml = `<div class="status-line"${tpAttr} title="${escapeHtml(data.status_ru + " " + data.duration_str + (data.on_target ? "\nна объекте" + (data.on_target.name ? ": " + data.on_target.name : "") : "") + (tachoTip ? "\n" + tachoTip : ""))}">${trTag}${statusLine1}${extra}${ot}${data.is_trailer ? "" : hitchHtml}</div>${line2}`;
    const statusClass = data.status === "driving" ? "status-driving" : "status-standing";

    statusCell.innerHTML = statusHtml;
    statusCell.className = `status-cell ${statusClass}`;

    const mtKm = data.first_done ? null : mtKmOverride(row);   // v3.306: КМ ① от последней точки предыдущего трипа машины (multi-trip.js)
    let distText = "—";
    let etaText = "—";
    let etaTip = "";
    let late = false, anyLate = false, actShort = false;
    let etaCore = null, bansR = [], tipLines = [];
    let nearR = [], banInfo = [];   // v3.12: «впритык» и подробности проверки запретов
    let onArr = null;               // v3.82: время приезда, пока трак на объекте первой непройденной точки
    if (data.dist_km != null && !data.first_done) {
      distText = String(Math.round(data.dist_km));   // v3.35: без десятых
      if (mtKm != null) distText = `<span class="mt-km" title="От последней точки предыдущего трипа этой машины (от машины — ${Math.round(data.dist_km)} км)">${Math.round(mtKm)}</span>`;   // v3.306
      distCell.classList.remove("muted");
      // v1.33: две строки — простой ETA и ⏱ по тахографу; подробности в подсказке
      const tip = ["Простой ETA: км ÷ 70, без остановок"]
        .concat(data.eta_tacho ? ["⏱ По тахографу: " + data.eta_tacho].concat(data.tacho_summary || []) : [])
        .concat(data.tacho_error ? ["Тахограф: " + data.tacho_error] : [])
        .concat(data.route_countries && data.route_countries.length > 1 ? ["Страны: " + data.route_countries.join(" → ")] : []);
      // v1.43: одна строка — ⏱ по тахографу крупно, простой мелко серым
      etaText = data.eta_tacho
        ? `<span class="eta-tacho"><span class="eta-ic">⏱</span>${escapeHtml(data.eta_tacho)}${tzBadge(data.eta_tz)}</span>`   // v3.18: серое простое ETA — только в подсказке; v3.143: «лок.» — местное время страны точки
        : `<span class="eta-tacho eta-only">${escapeHtml(data.eta_local)}${tzBadge(data.eta_tz)}</span>`;
      // v1.46: "56" — одиночка упирается в недельный лимит вождения, стоп до пн 00:00 UTC
      if (data.tacho_weeklimit) {
        etaText = etaText + `<span class="wk-mark" title="Недельный лимит вождения кончится по пути — стоп до пн 00:00 UTC (02:00 CEST), учтено в ⏱ ETA">56</span>`;   // v3.430: пометка «56» — после даты, в слоте пометок
      }
      const osa = onSiteArr(row, data, 0);
      if (osa) { etaText = osa.html; onArr = osa.arr; }
      const fv0 = !osa && fixViewAllowed() ? fixVerdict(row.delivery, data.eta_tacho || data.eta_local, data.tacho_left) : null;   // v3.229
      if (fv0) { etaText = fixRollHtml(etaText, fv0); tip.unshift("🎯 " + fv0.text); }
      etaCore = etaText;
      bansR = (data.bans_route || []).slice();
      (data.extra || []).forEach((x, i) => (x.bans_route || []).forEach((b) => bansR.push(`${STOP_NUM[i + 1]}→${STOP_NUM[i + 2]} ${b}`)));
      nearR = banNearLines(data);
      banInfo = banInfoLines(data);
      const chk = deliveryCheck(row, onArr || data.eta_tacho || data.eta_local, onArr ? null : data.tacho_left);
      late = chk.late;
      anyLate = late || extrasLate(row, extraCalc(data));
      // v1.59: стала опаздывать с прошлого расчёта — мигать до клика (v3.10: любая точка)
      const prevC = lastCalcText[id];
      if (prevC && prevC.etaCore && prevC.anyLate === false && anyLate) {
        blinkRows.add(id);
        tr.classList.add("row-blink");
      }
      etaCell.classList.toggle("eta-late", late);
      tip.unshift(...chk.lines);
      if (osa) tip.unshift(osa.tip);
      tipLines = tip;
      // v1.48: кнопка NoBan / 🚫 в начале ETA
      const composed = composeEta(row, { etaCore, bansR, tipLines, nearR, banInfo });
      etaText = composed.html;
      etaTip = composed.title;
      const cx = { dist: distText, eta: etaText, extra: extraCalc(data) };
      distCell.innerHTML = distCellHtml(row, cx);
      etaCell.innerHTML = etaCellHtml(row, cx, composed);
      etaCell.title = etaTip;
      etaCell.classList.remove("muted");
    } else if (data.first_done || data.all_done || (data.extra && data.extra.length)) {
      // v1.79: ① пройдена (или все точки) — ✓ вместо км/ETA, следующие точки как обычно
      distText = data.first_done ? '<span class="done-km">✓</span>' : "—";
      etaText = data.first_done ? '<span class="eta-nb-sp"></span>' + doneEtaHtml(data.first_done) : "—";   // v1.81: ровно с остальными
      const cx = { dist: distText, eta: etaText, extra: extraCalc(data) };
      // v1.82: запреты по пути — кнопка NB/🚫 у первой непройденной точки
      let composed = null;
      const act0 = data.active_idx && data.active_idx.length ? data.active_idx[0] : null;
      if (data.first_done && act0 != null && data.target_lat != null) {
        const et = data.eta_tacho || data.eta_local;
        const wk = data.tacho_weeklimit ? '<span class="wk-mark" title="Недельный лимит вождения кончится по пути">56</span>' : "";
        const osa = onSiteArr(row, data, act0);
        if (osa) onArr = osa.arr;
        etaCore = osa ? osa.html : `<span class="eta-x-t"><span class="eta-ic">⏱${data.eta_gps ? "≈" : ""}</span>${escapeHtml(et || "—")}${tzBadge(data.eta_tz)}</span>${wk}`;
        const delA = act0 === 0 ? row.delivery : ((row.extra || [])[act0 - 1] || {}).delivery;   // v3.229: фикс у первой непройденной
        const fvA = !osa && fixViewAllowed() ? fixVerdict(delA, et, data.tacho_left) : null;
        if (fvA) etaCore = fixRollHtml(etaCore, fvA);
        if (fvA && fvA.kind === "short") actShort = true;   // v3.386: вердикт «не хватает смены» у первой открытой точки красит строку
        { const ex0 = cx.extra[act0 - 1]; if (ex0 && !ex0.tacho_left && data.tacho_left) ex0.tacho_left = data.tacho_left; }   // v3.385: у первой открытой точки ②+ смена лежит в корне расчёта — без неё опоздун по ТиО не краснил строку
        bansR = (data.bans_route || []).slice();
        (data.extra || []).forEach((x, i) => (x.bans_route || []).forEach((b) => bansR.push(`${STOP_NUM[i + 1]}→${STOP_NUM[i + 2]} ${b}`)));
        nearR = banNearLines(data);
        banInfo = banInfoLines(data);
        tipLines = ["Простой ETA: " + (data.eta_local || "—")].concat(data.eta_tacho ? ["⏱ По тахографу: " + data.eta_tacho] : [])
          .concat(data.route_countries && data.route_countries.length > 1 ? ["Страны: " + data.route_countries.join(" → ")] : []);
        if (osa) tipLines.unshift(osa.tip);
        if (fvA) tipLines.unshift("🎯 " + fvA.text);
        Object.assign(cx, { etaCore, bansR, tipLines, nearR, banInfo, nbAt: act0 - 1, onArr, actShort });
        composed = composeEta(row, cx);
      }
      anyLate = actShort || extrasLate(row, cx.extra, cx.nbAt, cx.onArr);   // v3.230: трак на объекте ② — по времени приезда
      const prevC = lastCalcText[id];
      if (prevC && prevC.etaCore && prevC.anyLate === false && anyLate) {
        blinkRows.add(id);
        tr.classList.add("row-blink");
      }
      distCell.innerHTML = distCellHtml(row, cx);
      etaCell.innerHTML = etaCellHtml(row, cx, composed);
      etaCell.title = composed ? composed.title : "";
      etaCell.classList.remove("eta-late");
      distCell.classList.remove("muted");
      etaCell.classList.remove("muted");
    } else {
      distCell.textContent = "—";
      etaCell.textContent = "—";
    }

    // v1.36: страны машины и таргета — для подсветки во вкладке "Запреты"
    window.fleetCountries = window.fleetCountries || {};
    window.fleetCountries[id] = [data.unit_country, (data.target_badge || "").slice(0, 2)].filter(Boolean);

    // v1.31: плашка кода региона таргета (между L/O и полем)
    // v1.40: "+довоз FI/EE" — основная машина везёт до Базы
    const dovoz = data.target_dovoz
      ? `<span class="dovoz-badge" title="Основная машина везёт до Базы, дальше довоз (${escapeHtml(data.target_dovoz)})">+довоз ${escapeHtml(data.target_dovoz)}</span>`
      : "";
    if (data.first_done) {                     // v1.80: у пройденной ① — её код (ESxx)
      data.target_badge = data.first_done.badge; data.target_code_hint = data.first_done.badge_hint; data.target_dovoz = null;
    }
    const targetBadge = data.target_badge
      ? `<span class="target-cc-wrap target-cc"><span class="cc-badge${ptFlagCls(data.target_badge)}"${ptFlagStyle(data.target_badge)} title="${escapeHtml(data.target_code_hint || data.target_badge)}">${escapeHtml(data.target_badge)}</span>${dovoz}</span>`
      : '<span class="cc-badge target-cc" hidden></span>';
    const oldTb = tr.querySelector(".target-cc");
    if (oldTb) oldTb.outerHTML = targetBadge;

    const wasWait = awaitsComplete(row);   // v3.81
    const fv0 = folded(row) ? foldVisible(row).join() : "";   // v3.11: окно свёрнутых точек до расчёта
    lastCalcText[id] = { targetAddress: data.first_done ? null : (data.target_address || null),   // v3.199: при пройденной ① адрес в ответе — первой активной точки, не ①
                          status: statusHtml, statusClass: statusClass, dist: distText, eta: etaText, etaTip, targetBadge, late, anyLate, actShort, etaCore, bansR, tipLines, nearR, banInfo, onArr,
                         etaStr: onArr || data.eta_tacho || data.eta_local, tacho_left: data.tacho_left || null, etaGps: !!data.eta_gps, extra: extraCalc(data),
                         fixSig: JSON.stringify(fixAtList(row)),   // v3.229: по чему считали ожидание у фикс-точек
                         crew: crewOf(data), weekly: data.weekly_rest || null, hold: data.done_hint ? { open: data.done_hint.open, later: data.done_hint.later } : null,
                         doneFlags: (data.points_done || []).map((x) => ({ done: !!x.done, auto: !!x.auto, at: x.at || null, msrc: x.msrc || null, manual: x.manual,
                           by: x.by != null ? x.by : null, zone: x.zone || null, by_trailer: x.by_trailer || null })),
                         allDone: !!data.all_done, hereIdx: otMulti ? otIdx : null, fuelLow: fuelLowOf(data),
                         rfAlerts: reeferAlertsOf(data, row),      // v3.34: тревоги рефа (без задержки)
                         // v3.31: для ⏱ калькулятора — км до первой непройденной точки, её номер, данные тахографа
                         ecKm: data.all_done ? null : (data.dist_km != null ? Number(data.dist_km) : null),
                         ecAt: data.active_idx && data.active_idx.length ? data.active_idx[0] : 0,
                         ecSeed: data.calc_seed || null, ecTz: data.eta_tz || null,
                         corridor: data.corridor || null,          // v3.32: плашка коридора ИТ ↔ Бенелюкс
                         chainGeo0: data.first_done ? !!data.first_done.chain_geo : !!data.target_chain_geo,   // v3.226: ① в NO / в 200 км от Стокгольма
                         nbAt: data.first_done && data.active_idx && data.active_idx.length ? data.active_idx[0] - 1 : null,
                         mtKm: mtKm };   // v3.310: показали ли КМ «от точек»
    lastDoneFlags[id] = lastCalcText[id].doneFlags;   // v3.136: запас для пересчёта после вставки / удаления точки
    applyDoneClasses(tr, row, lastCalcText[id]);
    lastGoodCalc[id] = lastCalcText[id];   // v3.298
    try { mtAfterCalc(row); } catch (e) { /* v3.310: следующие трипы этой машины — пересчитать, если ждали этот */ }
    tr.classList.remove("calc-stale");
    // v3.81: трип стал «ждущим завершения» (или перестал) — поднять / опустить; не во время набора текста
    if (awaitsComplete(row) !== wasWait) {
      const ae = document.activeElement;
      if (!(ae && ae.closest && ae.closest("#fleet-tbody"))) setTimeout(resort, 0);
    }
    applyFuelBlink(tr, id);
    applyReeferBlink(tr, id);
    if (typeof kmBellCheck === "function") kmBellCheck(id);   // v3.334: напоминание «до точки N км»
    const cb = tr.querySelector(".crew-b");     // v3.15: 👤/👥
    if (cb) cb.outerHTML = crewHtml(row, lastCalcText[id]);
    markDeliveryInput(tr, row);   // v3.13: у пройденной ① «дата в прошлом» не показываем
    stripeRow(tr, row);   // v3.10: пройденные точки меняют L/O строки
    // v3.11: пройденные точки сдвинули окно свёрнутой строки — перерисовать
    if (fv0 && foldVisible(row).join() !== fv0) scheduleRender();
    // v1.64: плашки кодов у следующих точек
    (lastCalcText[id].extra || []).forEach((ce, i) => {
      const w = tr.querySelector(`.x-stop[data-k="${i + 1}"]`);
      if (!w) return;
      const old = w.querySelector(".x-cc");
      if (old) old.remove();
      setPtk(w.querySelector(".xlo-btn"), pointKind(row.extra[i] && row.extra[i].target, ce.address, ptTruckNo(row.extra[i])));   // v3.195: именная плашка
      w.querySelector(".xlo-btn").insertAdjacentHTML("afterend", ce.badge
        ? `<span class="cc-badge x-cc${ptFlagCls(ce.badge)}"${ptFlagStyle(ce.badge)} title="${escapeHtml(ce.badgeHint || ce.badge)}">${escapeHtml(ce.badge)}</span>`
        : '<span class="cc-badge x-cc" hidden></span>');   // v3.22: пустое место той же ширины
      const inp = w.querySelector(".xt-input");
      if (inp) inp.title = ce.error || (row.extra[i] && row.extra[i].target) || "";
      if (ce.address && row.extra[i] && !row.extra[i].lo && (ce.address.type === "load" || ce.address.type === "unload")) {
        row.extra[i].lo = ce.address.type === "load" ? "L" : "O";
        saveRows();
        const b = w.querySelector(".xlo-btn");
        b.className = `lo-btn xlo-btn ${loClass(row.extra[i].lo)}`;
        b.textContent = loText(row.extra[i].lo);
        stripeRow(tr, row);
      }
    });

    if (data.unit_lat != null && data.unit_lng != null) {
      // ошибка отрисовки на карте не должна ломать строку таблицы
      try { updateMarker(id, data.unit_lat, data.unit_lng, data.number, data.status, data.direction, (mtTruckKm(row) ?? data.dist_km), data.is_trailer, badgeTargetText(row), data.speed); }
      catch (err) { console.error("updateMarker", err); }
      try { updateTrailerLink(id, data.unit_lat, data.unit_lng, row.trailer ? data.linked_trailer : null); }
      catch (err) { console.error("updateTrailerLink", err); }
      rowPositions[id] = {
        unitLat: data.unit_lat,
        unitLng: data.unit_lng,
        targetLat: data.target_lat != null ? data.target_lat : null,
        targetLng: data.target_lng != null ? data.target_lng : null,
        polyline: data.route_polyline || null,
        extraPolys: (data.extra || []).map((x) => x.polyline || null),
        ferries: (data.extra || []).filter((x) => x.ferry && x.ferry.from_ll).map((x) => [x.ferry.from_ll, x.ferry.to_ll]),   // v3.192: пунктир порт → порт
      };

      // v1.28: таргет из адресной базы — L/O из Type (только если отметка пустая),
      // цвет флажка для port/customs/misc, Open/Notes — подсказкой на поле
      const tInput = tr ? tr.querySelector(".target-input") : null;
      if (data.target_address) {
        const t = data.target_address.type;
        targetTypeByRow[id] = ["port", "customs", "misc"].includes(t) ? t : "";
        if (!row.lo && (t === "load" || t === "unload")) {
          row.lo = t === "load" ? "L" : "O";
          saveRows();
          if (tr) applyLoToRow(tr, row);
        }
        if (tInput) tInput.title = addressTooltip(data.target_address);
      } else {
        delete targetTypeByRow[id];
        if (tInput) tInput.title = row.target || "";
      }
      if (tr) setPtk(tr.querySelector(".lo-btn"), pointKind(row.target, data.first_done ? null : data.target_address, ptTruckNo(row)));   // v3.195: именная плашка

      if (data.first_done) {
        removeTargetMarker(id);            // v1.79: ① пройдена — флажка нет
      } else if (data.target_is_truck && truckInTable(data.target_unit)) {
        // перецеп: цель — машина, которая и так есть в таблице и видна своим маркером
        removeTargetMarker(id);
      } else if (data.target_lat != null && data.target_lng != null) {
        // если машина-цель не в таблице — флажок в её позиции, подпись "→ номер"
        const multi = row.extra && row.extra.length;
        const label = data.target_is_truck ? `${row.unit} → ${data.target_unit}` : row.unit;
        updateTargetMarker(id, data.target_lat, data.target_lng, label, markerKind(row), multi ? 1 : null,
          mtKm != null ? fmtKm(mtKm) : data.dist_km != null ? fmtKm(data.dist_km) : "", data.target_is_truck ? "" : tgtLine(row.target), !!late);   // v3.406: late — точка ① опаздывает
      } else {
        removeTargetMarker(id);
      }
      // v1.64: флажки следующих точек
      removeExtraTargets(id);
      const ptLate = extraLateFlags(row, lastCalcText[id]);   // v3.406: опаздывающие точки ②③… — плашка на карте моргает
      (data.extra || []).forEach((x, i) => {
        if (x.lat == null || x.lng == null) return;
        const ex = (row.extra || [])[i] || {};
        const kind = ex.lo || (x.target_address && ["port", "customs", "misc"].includes(x.target_address.type) ? x.target_address.type : "");
        updateTargetMarker(id + "_" + (i + 1), x.lat, x.lng, row.unit, kind, i + 2,
          x.leg_km != null ? fmtKm(x.leg_km) : "", tgtLine(ex.target), !!ptLate[i]);   // v1.78: без "+"; v3.102: таргет точки
      });
    }
  } catch (e) {
    console.error("calcRow", e);
    statusCell.textContent = "Ошибка запроса";
  } finally {
    tr.classList.remove("calc-busy");   // v3.124
    rowCalcAt[id] = Date.now();         // v3.126: фон ↻ пропускает свежие строки
  }
}

// v1.70: рефка прицепа — "❄ 8.9° / 4.5°" (возврат по отсекам), подробности в подсказке
function fmtT(v) { return v == null ? "—" : `${Number(v).toFixed(1).replace(/\.0$/, "")}°`; }
// v3.30: ⛽ тягача — только когда меньше 100 л
function truckFuelHtml(data) {
  const f = data.truck_fuel;
  if (!f || !f.low) return "";
  const tip = [`Топливо тягача: ${f.l} л — мало (< 100 л)`].concat(f.parts && f.parts.length > 1 ? [`баки: ${f.parts.join(" + ")} л`] : []);
  return `<span class="tf-pill" title="${escapeHtml(tip.join("\n"))}">⛽${f.l}</span>`;
}
// v3.119: плашка рефа — переключатель Temp / NoTemp (поле строки noTemp; NoTemp — груз без температуры, тревоги рефа выключены)
function reeferPillHtml(data, row) {
  const r = data.reefer;
  if (!r) return data.reefer_error ? `<span class="rf-pill rf-na" title="${escapeHtml("Рефка: " + data.reefer_error)}">❄ ?</span>` : "";
  const comps = r.compartments || [];
  const on = comps.filter((c) => c.on);
  const lines = [`Реф${r.type ? " " + r.type : ""}`];
  comps.forEach((c) => {
    lines.push(`Отсек ${c.n}: ${c.on ? "вкл" : "выкл"}` + (c.on
      ? ` · уставка ${fmtT(c.set)} · возврат ${fmtT(c.ret)} · подача ${fmtT(c.sup)}` + (c.dev != null ? ` (${c.dev > 0 ? "+" : ""}${c.dev}°)` : "") : "")
      + (c.at ? ` · ${c.at}` : "") + (c.stale ? " · данные старые" : ""));
  });
  if (r.fuel_l != null) lines.push(`Топливо рефа: ${Math.round(r.fuel_l)} л` + (r.fuel_low ? " — мало (< 40 л)" : ""));
  const ss = r.run === 0;                       // Carrier Start-Stop: метка S/S, в Continuous без метки
  if (ss) lines.push("Режим: Start/Stop — реф сам глохнет и заводится");
  const txt = (on.length ? "❄ " + on.map((c) => fmtT(c.ret)).join(" / ") : (comps.length ? "❄ выкл" : "")) + (ss && comps.length ? " S/S" : "");
  const fuel = r.fuel_l != null ? `<span class="rf-fuel${r.fuel_low ? " rf-fuel-low" : ""}">⛽${Math.round(r.fuel_l)}</span>` : "";
  if (!txt && !fuel) return "";
  const rp = ` data-rp="${escapeHtml(JSON.stringify(r))}"`;   // v3.222: всплывашка рефа (static/reefer-pop.js)
  if (row && row.noTemp) {
    lines.push("NoTemp: тревоги рефа выключены, клик — вернуть Temp");
    return `<span class="rf-pill rf-nt rf-tog" data-nt="1"${rp} title="${escapeHtml(lines.join("\n"))}">NoTemp${fuel}</span>`;
  }
  const cls = r.warn || r.fuel_low ? "rf-warn" : on.length ? "rf-on" : "rf-off";
  const tog = row ? " rf-tog" : "";
  if (row) lines.push("Клик — NoTemp (груз без температуры, тревоги рефа выключатся)");
  return `<span class="rf-pill ${cls}${tog}"${rp} title="${escapeHtml(lines.join("\n"))}">${escapeHtml(txt)}${fuel}</span>`;
}
function hitchPillHtml(data, compact) {
  const h = data.hitch;
  if (!h || !h.number) return "";
  const who = data.is_trailer ? "Тягач" : "Прицеп";
  const tip = `${who} ${h.number} — ${h.sure ? "едут вместе" : "стоят рядом (" + Math.round(h.km * 1000) + " м), вероятно сцепка"}\nMapon их не связывает — угадано по координатам`;
  // v1.71: клик — привязать (у тягача: этот прицеп к нему; у прицепа: к этому тягачу)
  if (compact) return `<button class="hitch-ic hitch-link${h.sure ? "" : " hitch-maybe"}" data-trailer="${escapeHtml(h.number)}" title="${escapeHtml(tip + "\nКлик — привязать прицеп к этой машине")}">🔗?</button>`;
  return `<button class="hitch-pill hitch-link${h.sure ? "" : " hitch-maybe"}" data-truck="${escapeHtml(h.number)}" title="${escapeHtml(tip + "\nКлик — привязать к тягачу")}">🔗 к ${escapeHtml(h.number)}${h.sure ? "" : "?"}</button>`;
}
// v1.71: привязанный прицеп во второй строке Статуса тягача
function linkedTrailerHtml(number, lt, row) {
  const un = `<button class="trl-unlink" title="Отвязать прицеп">×</button>`;
  // v3.221: клик по плашке с номером прицепа копирует номер (обработчик — trlCopyClick ниже)
  const cp = (n) => ` data-copy="${escapeHtml(n)}"`;
  if (!lt) return `<span class="hitch-pill trl-copy"${cp(number)} title="Клик — скопировать номер">🔗 ${escapeHtml(number)}</span>${un}`;
  if (lt.error) return `<span class="hitch-pill trl-copy rf-warn"${cp(number)} title="${escapeHtml(lt.error + "\nКлик — скопировать номер")}">🔗 ${escapeHtml(number)} ?</span>${un}`;
  const far = lt.far ? `<span class="trl-far" title="Прицеп в ${escapeHtml(fmtKm(lt.km))} от тягача — перецепили?">⚠ ${escapeHtml(fmtKm(lt.km))}</span>` : "";
  return `<span class="hitch-pill trl-copy"${cp(lt.number)} title="Привязанный прицеп${lt.km != null ? " · " + fmtKm(lt.km) + " от тягача" : ""}${lt.done_cmp ? "\n" + lt.done_cmp.text : ""}\nКлик — скопировать номер">🔗 ${escapeHtml(lt.number)}</span>${un}${reeferPillHtml(lt, row)}${far}`;
}
// v3.221: копирование номера прицепа в буфер по клику на плашку; «✓ скопировано» на секунду вместо alert
document.addEventListener("click", (e) => {
  const el = e.target.closest && e.target.closest(".trl-copy[data-copy]");
  if (!el) return;
  const txt = el.getAttribute("data-copy") || "";
  const done = () => {
    const was = el.innerHTML;
    el.textContent = "✓ скопировано";
    setTimeout(() => { if (el.isConnected) el.innerHTML = was; }, 900);
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(txt).then(done, () => {});
  } else {
    const ta = document.createElement("textarea");
    ta.value = txt; ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select();
    try { if (document.execCommand("copy")) done(); } catch (_) { /* буфер недоступен */ }
    ta.remove();
  }
});


// v3.45: плашка коридора — полоска между строками точек того плеча, где действует обход Швейцарии.
// Номер точки, к которой ведёт плечо, отдаёт сервер (corridor.to); ① — полоска над первой строкой.
// Свёрнутый трип — у ближайшей видимой точки. Во всех колонках к строке добавляется отступ (cor-g), полоска рисуется в Таргете.
function corGapIdx(row, c) {
  const to = c && c.corridor ? c.corridor.to : null;
  if (to == null) return -1;
  let i = Math.min(to, row.extra ? row.extra.length : 0);
  if (folded(row)) {
    const fv = foldVisible(row);
    i = i < fv[0] ? fv[0] : (i > fv[1] ? fv[1] : i);
  }
  return i;
}
function applyCorStrip(tr, row, c) {
  tr.querySelectorAll(".cor-strip, .cor-sp").forEach((e) => e.remove());
  tr.querySelectorAll(".cor-g").forEach((e) => e.classList.remove("cor-g"));
  if (window.matchMedia("(max-width: 767px)").matches) return;   // телефон — карточки, без полоски
  const i = corGapIdx(row, c);
  const chip = i < 0 ? "" : corridorChip(row, c);
  if (!chip) return;
  const strip = `<div class="cor-strip">${chip}</div>`;
  // над первой видимой строкой (① или первая точка свёрнутого трипа) — пустая полоса сверху у каждой ячейки,
  // в Таргете в ней полоска (иначе колонки, где у этой точки нет своей строки, съезжают)
  if (i === 0 || (folded(row) && i === foldVisible(row)[0])) {
    tr.querySelectorAll(":scope > td").forEach((td) => td.insertAdjacentHTML("afterbegin", '<div class="cor-sp"></div>'));
    const tw = i === 0 ? tr.querySelector(".target-wrap:not(.x-stop)") : tr.querySelector(`.x-stop[data-k="${i}"]`);
    const sp = tw && tw.closest("td").querySelector(".cor-sp");
    if (sp) { sp.innerHTML = strip; corStripAlign(sp.querySelector(".cor-strip"), tw); }
    return;
  }
  const xn = tr.querySelector(`.xn-input[data-k="${i}"]`);
  [tr.querySelector(`.x-stop[data-k="${i}"]`), tr.querySelector(`.xd-input[data-k="${i}"]`),
   tr.querySelectorAll(".dist-cell .sl")[i], tr.querySelectorAll(".eta-cell .sl")[i], xn && xn.closest(".xn-wrap"),
  ].forEach((el) => { if (el) el.classList.add("cor-g"); });
  const tw = tr.querySelector(`.x-stop[data-k="${i}"]`);
  if (tw) { tw.insertAdjacentHTML("afterbegin", strip); corStripAlign(tw.querySelector(".cor-strip"), tw); }
}
// плашка коридора — по левому краю поля ввода точки
function corStripAlign(el, tw) {
  const inp = tw && tw.querySelector("input");
  if (!el || !inp) return;
  requestAnimationFrame(() => {
    const r = el.getBoundingClientRect(), k = el.offsetWidth ? r.width / el.offsetWidth : 1;
    const pad = (inp.getBoundingClientRect().left - r.left) / (k || 1);
    if (pad > 0) el.style.paddingLeft = pad + "px";
  });
}

// v1.64: ответ сервера по следующим точкам -> то, что держим в lastCalcText
// v3.192: {dep: {текст точки: начало окна «Даты» (сек)}} — для расчёта отхода парома; пусто — поле не шлём
function ferryDeps(row) {
  const dep = {};
  [{ target: row.target, delivery: row.delivery }].concat(row.extra || []).forEach((p) => {
    const t = String(p.target || "").trim();
    const w = t && p.delivery ? parseDeliveryWindow(p.delivery) : null;
    if (w && w.start) dep[t.toLowerCase()] = Math.floor(w.start.getTime() / 1000);
  });
  return Object.keys(dep).length ? { dep } : {};
}

// v3.229: фикс-время точки пока только у VL (остальным — ETA как раньше, расчёт без изменений)
function fixViewAllowed() {
  return true;   // v3.384: фикс-вердикт и опоздун по ТиО — у всех диспетчеров (до этого пилот только у VL)
}
// «не раньше» (epoch, сек) по точкам [①, ②…] из их «Даты»: окно / фикс / «после» → начало минус 1 ч; пусто — нет ни одной
function fixAtList(row) {
  if (!fixViewAllowed()) return [];
  const a = [row.delivery].concat((row.extra || []).map((x) => x.delivery)).map(fixNotBefore);
  return a.some(Boolean) ? a : [];
}
// ETA со значком уезжает вверх, текст вердикта выезжает снизу: 6 с ETA, 3 с текст (вариант «Прокрутка», «Ускоренно»)
function fixRollHtml(inner, v) {
  return v ? `<span class="fx-roll fx-${v.kind}"><span class="fx-a">${inner}</span><span class="fx-b">${escapeHtml(v.short)}</span></span>` : inner;
}

// v3.406: какие из точек ②③… опаздывают — тот же расчёт, что у подсветки «sl-late» в ячейке ETA (c — кеш расчёта строки)
function extraLateFlags(row, c) {
  const nbAt = c && c.nbAt != null ? c.nbAt : null;
  return (row.extra || []).map((x, i) => {
    const ce = c && c.extra && c.extra[i];
    if (!ce || ce.done || ce.error) return false;
    const chk = slotCheck(x.delivery, (nbAt === i && c.onArr) || ce.eta_tacho || ce.eta_local, nbAt === i && c.onArr ? null : ce.tacho_left);
    return !!(chk.late || (nbAt === i && c.actShort));
  });
}
function extraCalc(data) {
  return (data.extra || []).map((x) => ({
    tacho_left: x.tacho_left || null, wait_sec: x.wait_sec || null,   // v3.229
    error: x.error || null,
    done: !!x.done, done_at: x.done_at || null, done_arr: x.done_arr || null, done_tz: x.done_tz || null, eta_tz: x.eta_tz || null, done_auto: !!x.done_auto, from_truck: !!x.from_truck,
    done_by: x.done_by != null ? x.done_by : null, done_zone: x.done_zone || null, done_by_trailer: x.done_by_trailer || null,
    dist_km: x.dist_km, leg_km: x.leg_km,
    done_leg_km: x.done_leg_km != null ? x.done_leg_km : null,   // v3.226: км пройденной точки (из кеша плеч) — до ячейки не доходили
    chain_geo: !!x.chain_geo,                                    // v3.226: точка в NO / в 200 км от Стокгольма — для яркой «C»
    eta_tacho: x.eta_tacho || null, eta_local: x.eta_local || null,
    tacho_weeklimit: !!x.tacho_weeklimit,
    badge: x.badge || null, badgeHint: x.badge_hint || null,
    address: x.target_address || null,
    ferry: x.ferry || null,   // v3.191/v3.192
  }));
}

// v3.103: подсказка автообновления — время последнего пересчёта всех строк (и автоматического, и ↻)
let lastCalcAt = 0;
function updateAutoTip() {
  const lbl = document.querySelector(".auto-lbl");
  if (!lbl) return;
  if (!lbl.dataset.tipBase) lbl.dataset.tipBase = lbl.title || "";
  const t = lastCalcAt ? new Date(lastCalcAt).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }) : "";
  lbl.title = lbl.dataset.tipBase + (t ? "\nПоследнее обновление: " + t : "");
}
// v3.243: пачка строк одним запросом; ответ каждой строки разбирает calcRow (статус, ETA, ошибка — как раньше)
const CALC_BATCH = 8;
function calcRowsBatch(ids, why) {
  const list = ids.map((id) => rows.find((r) => r.id === id))
    .filter((r) => r && r.unit && document.querySelector(`#fleet-tbody tr[data-id="${r.id}"]`));
  if (list.length < 2) return Promise.allSettled(list.map((r) => calcRow(r.id, why)));
  const req = fetch("/api/calc-batch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ items: list.map((r) => calcPayload(r, why)) }),
  }).then((res) => res.json()).then((d) => {
    if (!d || !Array.isArray(d.results) || d.results.length !== list.length) throw new Error((d && d.error) || "calc-batch");
    return d.results;
  });
  return Promise.allSettled(list.map((r, i) => calcRow(r.id, why, req.then((res) => res[i]))));
}
// v3.126: ↻ — сначала строки на экране (прошли фильтры), остальные в фоне по 2 за раз; свежие (< 2 мин) в фоне пропускаются
const rowCalcAt = {};
const BG_FRESH_MS = 2 * 60 * 1000;
let bgToken = 0;
function calcAllRows(opts) {
  const kind = (opts && opts.auto) ? "auto" : ((opts && opts.kind) || "manual");
  const todo = rows.filter((r) => r.unit);
  const vis = todo.filter((r) => rowPassesFilter(r));
  const rest = todo.filter((r) => !vis.includes(r));
  const token = ++bgToken;   // новый проход отменяет фон предыдущего
  const btns = document.querySelectorAll(".bar-refresh");   // v3.43: верхняя и нижняя панель
  let left = vis.length;
  const show = () => {
    btns.forEach((btn) => {
      btn.textContent = left > 0 ? `↻ ${vis.length - left}/${vis.length}` : "↻";
      btn.classList.toggle("busy", left > 0);
    });
  };
  show();
  const t0 = performance.now();
  let slow = { unit: "", sec: 0 };
  // v3.243: строки — пачками по CALC_BATCH одним запросом /api/calc-batch; счётчик ↻ растёт по пачкам
  const run = (list) => {
    const t1 = performance.now();
    return Promise.resolve(calcRowsBatch(list.map((r) => r.id), kind === "auto" ? "auto" : (kind === "open" ? "open" : "all"))).finally(() => {
      const sec = (performance.now() - t1) / 1000;
      if (sec > slow.sec) slow = { unit: list.map((r) => r.unit).join(", "), sec };
    });
  };
  const chunks = [];
  for (let i = 0; i < vis.length; i += CALC_BATCH) chunks.push(vis.slice(i, i + CALC_BATCH));
  const jobs = chunks.map((c) => run(c).finally(() => { left -= c.length; show(); }));
  // v1.53: после "Обновить всё" (и загрузки) — пересортировать по выбранному режиму;
  // v1.59: автообновление строки не переставляет
  const resortAfter = kind !== "auto";
  return Promise.allSettled(jobs).then(() => {
    const secVis = (performance.now() - t0) / 1000;
    lastCalcAt = Date.now(); updateAutoTip(); if (resortAfter) resort();
    // фон: невидимые строки, не свежие; при смене фильтра ставшие видимыми идут первыми
    // v3.156: автообновление считает только строки на экране; скрытые фильтром (чужие) — при загрузке, по ↻ и когда стали видимыми
    const queue = kind === "auto" ? [] : rest.filter((r) => Date.now() - (rowCalcAt[r.id] || 0) > BG_FRESH_MS);
    const worker = async () => {
      while (queue.length && token === bgToken) {
        const pick = [];
        while (queue.length && pick.length < CALC_BATCH) {
          const i = queue.findIndex((r) => rowPassesFilter(r));
          pick.push(queue.splice(i >= 0 ? i : 0, 1)[0]);
        }
        await run(pick);
      }
    };
    Promise.allSettled([worker(), worker()]).then(() => {
      if (token !== bgToken) return;   // проход вытеснен новым — не считаем
      const secFull = (performance.now() - t0) / 1000;
      try {
        fetch("/api/refresh-stat", { method: "POST", headers: { "Content-Type": "application/json" }, keepalive: true,
          body: JSON.stringify({ kind, rows: todo.length, rows_visible: vis.length, sec_visible: secVis, sec_full: secFull,
                                 slowest_unit: slow.unit, slowest_sec: slow.sec }) }).catch(() => {});
      } catch (e) { /* статистика не критична */ }
    });
  });
}

// ---------- v1.59: автообновление Флота; v1.64: период на выбор — выкл / 15 / 30 / 60 мин ----------
let autoRefreshMin = 15;
try {
  const v = localStorage.getItem("fleetAutoMin");
  if (v != null) autoRefreshMin = Number(v) || 0;
  else if (localStorage.getItem("fleetAuto") === "0") autoRefreshMin = 0;   // была снята галочка
} catch (e) { /* ignore */ }
let lastAutoAt = Date.now();
function autoTick() {
  if (!autoRefreshMin || document.hidden) return;
  if (document.querySelector(".com-ed")) return;                 // не мешать правке комментария
  const a = document.activeElement;
  if (a && a.closest && a.closest("#fleet-tbody") && a.tagName === "INPUT") return;   // идёт ввод
  if (Date.now() - lastAutoAt < autoRefreshMin * 60000 - 5000) return;
  lastAutoAt = Date.now();
  calcAllRows({ auto: true });
}
setInterval(autoTick, 30 * 1000);
// v3.264: вернулись во вкладку, а последний автопроход старше периода — сразу, не ждать тика (до 30 с)
document.addEventListener("visibilitychange", () => { if (!document.hidden) autoTick(); });
(function () {
  const sel = document.getElementById("auto-refresh");
  if (!sel) return;
  updateAutoTip();
  sel.value = String(autoRefreshMin);
  if (sel.value !== String(autoRefreshMin)) { autoRefreshMin = 15; sel.value = "15"; }
  sel.addEventListener("change", () => {
    autoRefreshMin = Number(sel.value) || 0;
    lastAutoAt = Date.now();
    try { localStorage.setItem("fleetAutoMin", String(autoRefreshMin)); } catch (e) { /* ignore */ }
  });
})();
