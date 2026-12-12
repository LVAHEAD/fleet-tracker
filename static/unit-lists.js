/* v3.466: личные списки отслеживания машин («★ Norway»). Хранятся на сервере по Google-аккаунту (/api/unit-lists).
Включённый список перекрывает диспетчера, L / O, клиента, дату и галочки машин, не стирая их
(rowPassesFilterWith, Карта Флота — map-core.js и map-mirror.js). Клик по этим фильтрам или по плашке
«★ … ✕» выключает список. Кнопки списков — в окне «Машина ▼» (unit-filter.js). Грузится ДО unit-filter.js. */
let unitLists = [];          // [{id, name, units: [НОМЕР]}]
let unitListsReady = false;  // пока не загрузили — не сохраняем, чтобы не затереть списки
let listActive = "";
try { listActive = localStorage.getItem("fleet-unit-list-on") || ""; } catch (e) {}

function activeList() { return listActive ? unitLists.find((l) => l.id === listActive) || null : null; }
function listUnits() { const l = activeList(); return l ? l.units : null; }

function listMark() {
  if (typeof document === "undefined") return;
  const l = activeList();
  document.body.classList.toggle("list-on", !!l);
  document.querySelectorAll(".list-chip").forEach((b) => {
    b.hidden = !l;
    b.textContent = l ? `★ ${l.name} · ${l.units.length} ✕` : "";
    b.title = "Показаны все трипы машин списка, остальные фильтры не учитываются. Клик — выключить";
  });
  if (typeof unitFilterMark === "function") unitFilterMark();
}
function setList(id) {
  listActive = id || "";
  try { localStorage.setItem("fleet-unit-list-on", listActive); } catch (e) {}
  if (listActive && typeof unitFocus !== "undefined" && unitFocus) setUnitFocus("");
  listMark();
}
// выключить список; перерисовку делает вызывающий
function listOff() {
  if (!listActive) return false;
  setList("");
  return true;
}

async function unitListsRequest(opts) {
  const r = await fetch("/api/unit-lists", opts);
  const j = await r.json();
  if (!r.ok || !Array.isArray(j.lists)) throw new Error(j.error || "HTTP " + r.status);
  return j.lists;
}
async function loadUnitLists() {
  try {
    const before = JSON.stringify(listUnits());
    unitLists = await unitListsRequest();
    unitListsReady = true;
    if (listActive && !activeList()) setList("");
    listMark();
    if (JSON.stringify(listUnits()) !== before && typeof renderRows === "function") renderRows();
  } catch (e) { console.warn("Списки машин не загрузились", e); }
}
// заменить все списки на сервере; true — сохранено
async function saveUnitLists(next) {
  if (!unitListsReady) return false;
  try {
    unitLists = await unitListsRequest({ method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lists: next }) });
    return true;
  } catch (e) { console.warn("Списки машин не сохранились", e); return false; }
}

if (typeof document !== "undefined") {
  document.addEventListener("DOMContentLoaded", loadUnitLists);
  document.addEventListener("click", (e) => {
    if (e.target.closest && e.target.closest(".list-chip") && listOff() && typeof renderRows === "function") renderRows();
  });
}
