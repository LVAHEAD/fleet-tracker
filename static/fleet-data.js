// v3.444: вынесено из app.js — строки Флота (rows, localStorage), списки машин и адресов, экипаж. Грузится первым из частей app.js.
/*
Fleet ETA Tracker — фронтенд
Версия: 1.57 (км до таргета на плашке трака на карте).
Ранее 1.56 (комментарий строки: жёлтый уголок, всплывающая заметка, правка).
Ранее 1.55 (сортировка по Delivery; ссылки в блокноте).
Ранее 1.54 (окна Delivery: 09-15, before 15, between 01 to 04…; "раньше окна").
Ранее 1.53 (сортировка Флота: как добавляли / L→O / O→L / руками).
Ранее 1.50 (Delivery/Примечание без пересчёта маршрута).
Ранее 1.48 (NoBan — кнопка в ETA; вернулась бледная заливка строк L/O).
Ранее 1.46 (плашка 56 — недельный лимит одиночки).
Ранее 1.45 (🚫 в ETA — полный запрет по пути).
Ранее 1.44 (меню ⋯ поверх страницы, у нижних строк — вверх).
Ранее 1.43 (Флот, вариант A: статус и ETA в одну строку, полоска L/O, меню ⋯, красный ETA при опоздании к Delivery).
Ранее 1.33 (ETA по тахографу во второй строке ETA, ⏸ в Статусе).
Ранее 1.31 (плашки страны в Статусе и кода региона в Таргете).
Ранее 1.30 (плашки машин и таргетов на карте, стрелка курса).
Ранее 1.28 (адресная база: подсказки points-list, L/O из Type, цвета port/customs/misc).
Ранее 1.23 (Таргет может быть номером другой машины — перецеп; подсказки номеров в Таргет).
Ранее 1.22 (подсветка всей строки по L/O, кроме ячейки Статус).
Ранее 1.21 (кнопка L/O перед Таргетом: погрузка / выгрузка — цвет кнопки,
цвет флажка таргета на карте и подсказка в поле Delivery; статус строго в две строки)

Хранение состояния: localStorage браузера (ключ "fleet-rows"), переживает
закрытие вкладки. Каждая строка: { id, unit, lo, target, delivery, note },
lo — "" | "L" (погрузка) | "O" (выгрузка). У старых строк поля lo нет — считается "".
Статус/км/ETA не хранятся — пересчитываются заново при каждом обновлении.
*/

const STORAGE_KEY = "fleet-rows";
let rows = [];
let unitsCache = [];
let lastGoodCalc = {};   // v3.298: последний удачный расчёт строки — показываем серым, пока свежего нет (паром)
let lastCalcText = {}; // rowId -> {status, statusClass, dist, eta} — чтобы renderRows не стирал уже посчитанное


let rowIdCounter = 1;

function loadRows() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    rows = raw ? JSON.parse(raw) : [];
  } catch (e) {
    rows = [];
  }
  // Счётчик id должен продолжаться после максимального загруженного id,
  // иначе новая строка может получить id, совпадающий с уже существующей,
  // и тогда правки/удаление начинают путать строки.
  const maxId = rows.reduce((max, r) => (r.id > max ? r.id : max), 0);
  rowIdCounter = maxId + 1;

  if (rows.length === 0) {
    rows.push(emptyRow());
  }
}

function saveRows() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(rows));
  } catch (e) {
    // localStorage недоступен — молча продолжаем без сохранения
  }
  if (window.fleetSync) window.fleetSync.schedule();   // v2.00: общий Флот на сервере
  if (window.PrepMap) window.PrepMap.sync();   // v3.178: флажки трипов без машины на карте
}

// v3.177: цветная метка клиента (до v3.205 — только у VL, теперь у всех)
const MARK_NAMES = ["без цвета", "оранжевый", "cyan", "зелёный", "жёлтый", "красный"];
// v3.205: метка клиента (с датой и шестью цветами), быстрые кнопки T / +1 / +2 и цвет флажков на карте — для всех диспетчеров (решение Владимира 25.10)
function markAllowed() {
  return true;
}
// v3.202: в плашке — дата точки ① (Delivery первой строки), ДД.ММ; по ней же сортировка «загрузка»
function markDateText(row) {
  const v = String((row && row.delivery) || "").trim();
  if (!v) return "";
  let w = null;
  try { w = parseDeliveryWindow(v); } catch (e) { /* дата не разобралась — плашка без текста */ }
  const t = w && (w.start || w.end);
  return t ? String(t.getDate()).padStart(2, "0") + "." + String(t.getMonth() + 1).padStart(2, "0") : "";
}
// v3.202: при наведении плашка делится на 6 сегментов (без цвета + 5 цветов), клик по сегменту ставит цвет сразу
function markBtnHtml(row) {
  if (!markAllowed()) return "";
  const c = Number(row.mark) || 0;
  const seg = MARK_NAMES.map((n, i) => `<button type="button" class="cl-seg-b${i === c ? " on" : ""}" data-c="${i}" title="${n}"></button>`).join("");
  return `<span class="cl-mark-wrap"><button type="button" class="cl-mark" data-c="${c}" title="Метка: ${MARK_NAMES[c]} — клик, следующий цвет">${markDateText(row)}</button><span class="cl-seg">${seg}</span></span>`;
}

function markSegSync(tr, c) {
  tr.querySelectorAll(".cl-seg-b").forEach((b) => b.classList.toggle("on", Number(b.dataset.c) === c));
}

function emptyRow(disp) {
  const r = { id: window.newRowId ? window.newRowId() : rowIdCounter++, unit: "", lo: "", target: "", delivery: "", note: "" };
  if (typeof fleetMe === "function" && fleetMe()) r.disp = fleetMe();   // v2.01: ответственный — кто создал
  // v3.246: админ / назначающий — диспетчер из фильтра Флота («+ строка») или строки выше («+ строка ниже»)
  const S = window.fleetSync;
  if (disp && String(disp).includes("@") && S && (S.admin || S.canAssign)) r.disp = canonEmail(disp);
  return r;   // v2.00: уникальный id на всех
}

// Строка, добавленная кнопкой («+ строка» / «+ строка ниже»): при фильтре «Показывать: L» (или «O») первая точка сразу L (или O),
// иначе строка пропадает из списка, как только вписан клиент (rowPassesFilterWith); при «все» — пустая
function newRowLo(nr) {
  if (typeof loFilter !== "undefined" && (loFilter === "L" || loFilter === "O") && !nr.lo) nr.lo = loFilter;
  return nr;
}

// v3.300: подсказки машин по набранному тексту: units-list — все, trailers-list — прицепы, trucks-list — тягачи; пустое поле — без списка
const UNIT_LIST_KIND = { "units-list": null, "trailers-list": "trailer", "trucks-list": "truck" };
function fillUnitList(dlId, q) {
  const dl = document.getElementById(dlId);
  if (!dl) return;
  const t = ptsNorm(q).replace(/\s/g, "");
  if (!t) { dl.replaceChildren(); return; }
  const kind = UNIT_LIST_KIND[dlId];
  const frag = document.createDocumentFragment();
  let n = 0;
  for (const u of unitsCache || []) {
    if (kind && u.kind !== kind) continue;
    if (!ptsNorm(u.number).replace(/\s/g, "").includes(t)) continue;
    const o = document.createElement("option");
    o.value = u.number;
    if (u.kind === "trailer" && !kind) o.label = "прицеп";
    frag.appendChild(o);
    if (++n >= PTS_MAX) break;
  }
  dl.replaceChildren(frag);
}
["input", "focusin"].forEach((ev) => document.addEventListener(ev, (e) => {
  const inp = e.target.closest && e.target.closest("input[list]");
  const id = inp && inp.getAttribute("list");
  if (id && id in UNIT_LIST_KIND) fillUnitList(id, inp.value);
}));

async function loadUnitsList() {
  try {
    const res = await fetch("/api/units");
    const data = await res.json();
    if (data.units) {
      unitsCache = data.units;
      // v3.300: списки машин не заливаем целиком — подсказки по набранному тексту (fillUnitList), пустое поле — без списка
      ["units-list", "trailers-list", "trucks-list"].forEach((dlId) => { const dl = document.getElementById(dlId); if (dl) dl.replaceChildren(); });
      rebuildPointsList();
      // v3.108: точки с траком в цели узнаём по списку машин — если строки уже нарисованы без него, перерисовать
      if (typeof rows !== "undefined" && rows.some((r) => ptTruckNo(r) || (r.extra || []).some((x) => ptTruckNo(x)))) renderRows();
    }
  } catch (e) {
    console.error("Не удалось загрузить список машин", e);
  }
}

// v3.167: фон плашки страны у машины — цвета флага (приблизительно, для стран парка)
const FLAG_BG = {
  ES: "linear-gradient(#AA151B 0 25%,#F1BF00 25% 75%,#AA151B 75%)",
  IT: "linear-gradient(to right,#009246 0 33.3%,#fff 33.3% 66.6%,#CE2B37 66.6%)",
  DE: "linear-gradient(#000 0 33.3%,#DD0000 33.3% 66.6%,#FFCE00 66.6%)",
  FR: "linear-gradient(to right,#002395 0 33.3%,#fff 33.3% 66.6%,#ED2939 66.6%)",
  NL: "linear-gradient(#AE1C28 0 33.3%,#fff 33.3% 66.6%,#21468B 66.6%)",
  BE: "linear-gradient(to right,#000 0 33.3%,#FAE042 33.3% 66.6%,#ED2939 66.6%)",
  LU: "linear-gradient(#ED2939 0 33.3%,#fff 33.3% 66.6%,#00A1DE 66.6%)",
  DK: "#C8102E",
  SE: "linear-gradient(90deg,transparent 35%,#FECC00 35% 45%,transparent 45%),linear-gradient(transparent 40%,#FECC00 40% 50%,transparent 50%),#006AA7",
  NO: "linear-gradient(90deg,transparent 33%,#00205B 33% 39%,transparent 39%),linear-gradient(transparent 43%,#00205B 43% 49%,transparent 49%),linear-gradient(90deg,transparent 30%,#fff 30% 42%,transparent 42%),linear-gradient(transparent 40%,#fff 40% 52%,transparent 52%),#BA0C2F",
  FI: "linear-gradient(90deg,transparent 30%,#003580 30% 42%,transparent 42%),linear-gradient(transparent 40%,#003580 40% 52%,transparent 52%),#fff",
  PL: "linear-gradient(#fff 0 50%,#DC143C 50%)",
  CZ: "linear-gradient(#fff 0 50%,#D7141A 50%)",
  SK: "linear-gradient(#fff 0 33.3%,#0B4EA2 33.3% 66.6%,#EE1C25 66.6%)",
  HU: "linear-gradient(#CE2939 0 33.3%,#fff 33.3% 66.6%,#477050 66.6%)",
  AT: "linear-gradient(#ED2939 0 33.3%,#fff 33.3% 66.6%,#ED2939 66.6%)",
  CH: "#DA291C",
  PT: "linear-gradient(to right,#006600 0 40%,#FF0000 40%)",
  GB: "#012169",
  IE: "linear-gradient(to right,#169B62 0 33.3%,#fff 33.3% 66.6%,#FF883E 66.6%)",
  LT: "linear-gradient(#FDB913 0 33.3%,#006A44 33.3% 66.6%,#C1272D 66.6%)",
  LV: "linear-gradient(#9E3039 0 40%,#fff 40% 60%,#9E3039 60%)",
  EE: "linear-gradient(#0072CE 0 33.3%,#000 33.3% 66.6%,#fff 66.6%)",
  RO: "linear-gradient(to right,#002B7F 0 33.3%,#FCD116 33.3% 66.6%,#CE1126 66.6%)",
  BG: "linear-gradient(#fff 0 33.3%,#00966E 33.3% 66.6%,#D62612 66.6%)",
  HR: "linear-gradient(#FF0000 0 33.3%,#fff 33.3% 66.6%,#171796 66.6%)",
  SI: "linear-gradient(#fff 0 33.3%,#003DA5 33.3% 66.6%,#ED1C24 66.6%)",
  GR: "linear-gradient(#0D5EAF 0 11.1%,#fff 11.1% 22.2%,#0D5EAF 22.2% 33.3%,#fff 33.3% 44.4%,#0D5EAF 44.4% 55.5%,#fff 55.5% 66.6%,#0D5EAF 66.6% 77.7%,#fff 77.7% 88.8%,#0D5EAF 88.8%)",
  TR: "#E30A17",
  UA: "linear-gradient(#005BBB 0 50%,#FFD500 50%)",
  RU: "linear-gradient(#fff 0 33.3%,#0039A6 33.3% 66.6%,#D52B1E 66.6%)",
  RS: "linear-gradient(#C6363C 0 33.3%,#0C4076 33.3% 66.6%,#fff 66.6%)",
  BY: "linear-gradient(#CF101A 0 50%,#007C30 50%)",
};
// v3.169: плашка точки (ES04, NO17) — флаг страны под прозрачностью 4%, при наведении 10%
const ptFlagCls = (code) => (FLAG_BG[String(code || "").slice(0, 2).toUpperCase()] ? " cc-pt-flag" : "");
const ptFlagStyle = (code) => {
  const bg = FLAG_BG[String(code || "").slice(0, 2).toUpperCase()];
  return bg ? ` style="--f:${bg}"` : "";
};

// --- v1.28: адресная база (Google-таблица) и общий список подсказок points-list ---
window.addressList = [];
const ADDR_TYPE_RU = { load: "погрузка", unload: "выгрузка", port: "порт", customs: "таможня", misc: "прочее" };

async function loadAddressList(refresh) {
  try {
    const res = await fetch("/api/addresses" + (refresh ? "?refresh=1" : ""));
    const data = await res.json();
    window.addressList = data.addresses || [];
    if (window.PrepMap) window.PrepMap.sync();   // v3.178: адреса загрузились — можно ставить флажки
    window.addressStatus = data;
    rebuildPointsList();
    if (window.onAddressStatus) window.onAddressStatus(data);
    return data;
  } catch (e) {
    console.error("Не удалось загрузить адресную базу", e);
    return null;
  }
}

// Подсказки для Таргет / From → To / Локатора: машины + склады из базы
// v3.286: поиск быстрее (вариант А): индекс строится один раз при загрузке списков, в datalist — только до 40 совпадений
// после паузы 200 мс (раньше в нём лежали тысячи option, браузер их фильтровал при каждой букве).
let ptsIndex = [];
const PTS_MAX = 40;
const ptsNorm = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
function rebuildPointsList() {
  const idx = [];
  (unitsCache || []).forEach((u) => idx.push({ v: u.number, l: u.kind === "trailer" ? "прицеп" : "машина", k: ptsNorm(u.number) }));
  (window.addressList || []).forEach((a) => {
    const extra = [a.supplier, ADDR_TYPE_RU[a.type] || a.type, a.city, a.country].filter(Boolean).join(" · ");
    const k2 = ptsNorm([a.city, a.country].filter(Boolean).join(" "));
    [a.name, a.alias].filter(Boolean).forEach((v) => idx.push({ v, l: extra, k: ptsNorm(v), k2 }));
  });
  ptsIndex = idx;
  const dl = document.getElementById("points-list");
  if (dl && !dl.childNodes.length) fillPointsList("");
}
function fillPointsList(q) {
  const dl = document.getElementById("points-list");
  if (!dl) return;
  const toks = ptsNorm(q).split(" ").filter(Boolean);
  if (!toks.length) { dl.replaceChildren(); return; }   // v3.300: пустое поле — без «простыни» из первых 40 машин; список — после первой буквы
  const starts = [], rest = [];
  for (const it of ptsIndex) {
    if (starts.length + rest.length >= PTS_MAX * 4) break;
    if (toks.length && !toks.every((t) => it.k.includes(t) || (it.k2 && it.k2.includes(t)))) continue;
    (toks.length && it.k.startsWith(toks[0]) ? starts : rest).push(it);
  }
  const all = starts.concat(rest);
  const part = all.slice(0, PTS_MAX);
  const frag = document.createDocumentFragment();
  part.forEach((it) => {
    const o = document.createElement("option");
    o.value = it.v;
    o.label = it.l;
    frag.appendChild(o);
  });
  if (all.length > PTS_MAX) {
    const o = document.createElement("option");
    o.value = String(q || "");
    o.label = "уточните запрос — показаны первые " + PTS_MAX;
    frag.appendChild(o);
  }
  dl.replaceChildren(frag);
}
// v3.340: выбор из подсказки (datalist) сразу применяется — раньше «change» приходил только при уходе из поля (второй клик).
// Выбор даёт input с inputType "insertReplacementText": шлём свой change, а настоящий (при уходе из поля) гасим один раз.
document.addEventListener("input", (e) => {
  const t = e.target;
  // выбор из datalist: Chrome шлёт обычный Event (не InputEvent) — inputType нет; Firefox / новый Chrome — "insertReplacementText"; обычный ввод — InputEvent с другим inputType
  const picked = !(e instanceof InputEvent) || e.inputType === "insertReplacementText";
  if (!picked || !t || !t.matches || !t.matches("input[list]")) return;
  t.dataset.dlSent = t.value;
  t.dispatchEvent(new Event("change", { bubbles: true }));
  // v3.345: на время снимаем list — без него Chrome не может снова показать подсказку (мышь по пункту / повторный фокус)
  const lst = t.getAttribute("list");
  if (lst) { t.removeAttribute("list"); setTimeout(() => t.setAttribute("list", lst), 900); }
  t.blur();   // v3.343: иначе список подсказок открывается снова (поле в фокусе, значение совпало) — это и был «второй клик»
});
// v3.344: диагностика — localStorage.setItem("dl-debug", "1") и F5: в Console печатаются события полей со списком подсказок
try {
  if (localStorage.getItem("dl-debug") === "1") {
    ["input", "change", "focus", "blur", "click"].forEach((n) => document.addEventListener(n, (e) => {
      if (e.target && e.target.matches && e.target.matches("input[list]")) console.log("[dl]", n, e.constructor.name, e.inputType || "", e.isTrusted, JSON.stringify(e.target.value));
    }, true));
  }
} catch (err) { /* ignore */ }
// v3.344: настоящий change (выбор подсказки мышью или Enter) — поле списка теряет фокус, иначе Chrome открывает список заново («второй клик»)
document.addEventListener("change", (e) => {
  const t = e.target;
  if (e.isTrusted && t && t.matches && t.matches("input[list]") && document.activeElement === t) setTimeout(() => { if (document.activeElement === t) t.blur(); }, 0);
});
document.addEventListener("change", (e) => {
  const t = e.target;
  if (e.isTrusted && t && t.dataset && t.dataset.dlSent !== undefined && t.dataset.dlSent === t.value) {
    delete t.dataset.dlSent;
    e.stopImmediatePropagation();
  }
}, true);
let ptsTimer = null;
document.addEventListener("input", (e) => {
  const inp = e.target.closest && e.target.closest('input[list="points-list"]');
  if (!inp) return;
  clearTimeout(ptsTimer);
  ptsTimer = setTimeout(() => fillPointsList(inp.value), 200);
});
document.addEventListener("focusin", (e) => {
  const inp = e.target.closest && e.target.closest('input[list="points-list"]');
  if (inp) fillPointsList(inp.value);   // при фокусе список свежий под текущий текст
});

// v3.155: при наведении на любое поле таргета (points-list) — полный адрес из «Full address» и второй строкой type · client · supplier
function addressTipFor(v) {
  const q = String(v || "").trim().toLowerCase();
  if (!q) return "";
  const a = (window.addressList || []).find((x) =>
    String(x.name || "").trim().toLowerCase() === q || String(x.alias || "").trim().toLowerCase() === q);
  if (!a) return "";
  const head = a.full || a.name;
  const extra = [ADDR_TYPE_RU[a.type] || a.type, a.client, a.supplier].filter(Boolean).join(" · ");
  return extra ? head + "\n" + extra : head;
}
document.addEventListener("mouseover", (e) => {
  const inp = e.target.closest && e.target.closest('input[list="points-list"]');
  if (!inp) return;
  if (inp.dataset.tipOrig === undefined) inp.dataset.tipOrig = inp.title || "";
  inp.title = addressTipFor(inp.value) || inp.dataset.tipOrig;
});

function addressTooltip(a) {
  if (!a) return "";
  return [a.name, a.open && `Open: ${a.open}`, a.notes && `Notes: ${a.notes}`].filter(Boolean).join("\n");
}

// Обновить всё, что зависит от L/O в строке таблицы
function applyLoToRow(tr, row) {
  const btn = tr.querySelector(".lo-btn");
  btn.className = `lo-btn ${ptBtnClass(row)}`;   // v3.108: у встречи с траком / перецепа — нейтральный L/O или ⇄
  btn.textContent = ptBtnText(row);
  btn.title = ptBtnTitle(row);
  tr.querySelector(".delivery-input").placeholder = deliveryPlaceholder(ptLo(row));
  stripeRow(tr, row);   // v3.10: по первой непройденной точке
  recolorTargetMarker(row.id, row.unit, markerKind(row));
  const chip = row.extra && row.extra.length ? tr.querySelector(".target-wrap:not(.x-stop) .stop-n") : null;
  if (chip) chip.innerHTML = numChip(1, ptLo(row));
}

// v3.15: соло / экипаж. Авто — по второму слоту тахографа (+ история трака за неделю),
// клик по кругу: авто → 👤 соло вручную → 👥 экипаж вручную → авто.
// У одиночки справа — остаток вождения на неделю целыми часами (вниз).
function crewOf(data) {
  return data.crew ? { crew: data.crew, src: data.crew_src, wl: data.week_left_sec, lim: data.week_limit,
                       driven: data.week_driven_sec, next: data.week_next_sec, hmax: data.crew_hist_max_h,
                       short: data.week_short_last || null, names: data.crew_names || null,
                       nocard: !!data.crew_nocard, nosub: !!data.crew_nosub, gpsfix: data.tacho_gps_fix || null, seenAt: data.crew_seen_at || null } : null;
}
// v3.105: память «экипаж». Две карты в тахографе — запоминаем в строке (трак + время), метку обновляем раз в сутки;
// Mapon потом может потерять вторую карту (OI-3194), а режим остаётся экипажем до 14 суток. Другой трак — память сбрасываем.
function keepCrewSeen(row, data) {
  const u = row.unit || "", cs = row.crewSeen;
  if (data && data.crew === "team" && data.crew_src === "tacho" && u) {
    if (!cs || cs.u !== u || Date.now() - cs.t > 24 * 3600 * 1000) { row.crewSeen = { u, t: Date.now() }; saveRows(); }
  } else if (cs && cs.u !== u) {
    delete row.crewSeen;
    saveRows();
  }
}
// v3.115: соло / экипаж и память «экипаж», которые диспетчер поставил этой машине во Флоте, — для From → To и ⏱ калькулятора
// (там строки нет, а ручной 👤 / 👥 важнее истории GPS). Нет в Флоте / ничего не ставили — пусто.
function fleetCrewFor(name) {
  const k = (s) => String(s || "").toUpperCase().replace(/[\s-]/g, "");
  const key = k(name), out = {};
  if (!key) return out;
  const mine = rows.filter((r) => r.unit && k(r.unit) === key);
  const rc = mine.find((r) => r.crew), rs = mine.find((r) => r.crewSeen && r.crewSeen.u === r.unit);
  if (rc) out.from_crew = rc.crew;
  if (rs) out.from_crew_seen = Math.floor(rs.crewSeen.t / 1000);
  return out;
}
function crewHtml(row, cached) {
  const c = cached && cached.crew;
  const crew = row.crew || (c && c.crew);
  if (!crew) return '<button class="crew-b" hidden></button>';
  const man = !!row.crew;
  const hm = (sec) => `${Math.floor(sec / 3600)}:${String(Math.floor((sec % 3600) / 60)).padStart(2, "0")}`;
  const tip = [];
  let txt = crew === "team" ? "👥" : "👤", cls = "";
  // v3.29: Mapon не видит карт водителя — значок бледный, соло / экипаж по истории недели
  const nocard = !!(c && c.nocard);
  if (nocard) {
    cls += " crew-nocard";
    tip.push(c.nosub ? "⚠ Нет подписки Mapon на тахограф (Tachograph remote download) — данных тахографа не будет"
      : "⚠ Mapon не видит карт водителя — тахографа нет");
  }
  if (crew === "team") {
    tip.push(man ? "Экипаж — поставлено вручную" :
      c && c.src === "memory" ? "⚠ Экипаж — из памяти: две карты в тахографе видели " +
        (c.seenAt ? new Date(c.seenAt * 1000).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "раньше") +
        ", сейчас Mapon видит одну (если это уже соло — клик: соло вручную)" :
      c && c.src === "hist" ? `Экипаж — по истории: трак ехал ${c.hmax} ч за сутки` + (nocard ? "" : " (карта второго сейчас не вставлена)") :
      "Экипаж — две карты в тахографе");
  } else {
    tip.push(man ? "Одиночка — поставлено вручную" : (nocard ? "Одиночка — по истории недели" : "Одиночка — одна карта в тахографе") +
      (c && c.hmax ? `, за неделю максимум ${c.hmax} ч езды в сутки` : ""));
    if (c && c.crew === "solo" && c.wl != null) {
      txt += " " + Math.floor(c.wl / 3600);
      cls = c.wl < 4.5 * 3600 ? " crew-red" : c.wl < 9 * 3600 ? " crew-warn" : "";
      tip.push(`Осталось вождения на неделю: ${hm(c.wl)} (режет лимит ${c.lim || "56 ч"})`);
      if (c.short) {   // v3.16: до последней точки не хватает — только предупреждение
        txt += " ⚠";
        cls = " crew-red";
        tip.push(`⚠ До последней точки не хватит: нужно ${hm(c.short.need)}, осталось ${hm(c.short.left)}, не хватает ${hm(c.short.short)}`,
          "Стоп по недельному лимиту в ETA учтён только до первой точки");
      }
      if (c.driven != null) tip.push(`Наезжено на этой неделе: ${hm(c.driven)}`);
      if (c.next != null) tip.push(`С понедельника доступно: ${hm(c.next)}`);
      tip.push("Неделя тахографа — с пн 00:00 UTC");
    } else if (c && c.crew === "team") {
      tip.push("Остаток недели не показан: по тахографу это экипаж");
    }
  }
  // v3.104: тахограф Mapon отстаёт от GPS (карты не считаны) — остаток дня и начало смены по GPS
  if (c && c.gpsfix) {
    tip.push(`⚠ Тахограф отстаёт от GPS: в смене по GPS ${hm(c.gpsfix.driven)} вождения, по тахографу ${hm(c.gpsfix.tacho)} — ETA по GPS`);
  }
  // v3.18: имена водителей — первой строкой подсказки
  const nm = c && c.names && c.names.length ? c.names : null;
  tip.unshift((crew === "team" ? "Экипаж: " : "Соло: ") + (nm ? (crew === "team" ? nm.join(", ") : nm[0]) : "имя не указано в Mapon"));
  tip.push(man ? "Клик — " + (row.crew === "solo" ? "экипаж вручную" : "снова авто") : "Клик — поставить вручную: одиночка");
  return `<button class="crew-b${man ? " crew-man" : ""}${cls}" title="${escapeHtml(tip.join("\n"))}">${txt}</button>`;
}
