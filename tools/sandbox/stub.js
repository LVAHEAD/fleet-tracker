/* Заглушка сети и Google Maps для макета Флота (песочница F.ETA.T, без деплоя).
   Все /api/* отдаются из snap.json (ответы настоящего движка аппы на обезличенных данных, модельные позиции машин и маршруты),
   Google Maps — «пустой» объект: карты в макете серые, вёрстка и логика строк — настоящие. */
(function () {
  "use strict";
  var origFetch = window.fetch.bind(window);
  var snapP = origFetch("snap.json").then(function (r) { return r.json(); });
  var fleetP = origFetch("fleet.json").then(function (r) { return r.json(); });
  var USER = "dispatcher1@example.com";
  var histP = origFetch("trip-history.json").then(function (r) { return r.json(); }).catch(function () { return {}; });
  var etaPlanP = origFetch("eta-plan.json").then(function (r) { return r.json(); }).catch(function () { return { items: [] }; });
  function epKey(b) {   // ключ параметров ⏱ без «сейчас»: начало смены / конец отдыха — в минутах от «сейчас»
    var k = Object.assign({}, b), n = b.nowMs || 0;
    delete k.nowMs;
    if (k.shiftStartMs) k.shiftStartMs = Math.round((k.shiftStartMs - n) / 60000);
    if (k.restEndMs) k.restEndMs = Math.round((k.restEndMs - n) / 60000);
    return JSON.stringify(k);
  }
  function shiftTs(o, d) {   // метки времени ответа (мс и с) — на «сейчас»
    if (typeof o === "number") return o > 1e12 && o < 1e13 ? o + d : o > 1e9 && o < 1e10 ? o + d / 1000 : o;
    if (Array.isArray(o)) return o.map(function (x) { return shiftTs(x, d); });
    if (o && typeof o === "object") { var r = {}; for (var x in o) r[x] = shiftTs(o[x], d); return r; }
    return o;
  }
  function etaPlan(ep, b) {
    var items = ep.items || [], key = epKey(b), hit = null;
    for (var i = 0; i < items.length; i++) if (items[i].key === key) { hit = items[i]; break; }
    if (!hit) {
      var same = items.filter(function (x) { return x.team === !!b.team && Math.abs(x.dist - (b.dist || 0)) < 300; });
      if (!same.length) return { error: "в песочнице расклад посчитан только для строк Флота и примеров" };
      same.sort(function (x, y) { return Math.abs(x.dist - (b.dist || 0)) - Math.abs(y.dist - (b.dist || 0)); });
      hit = same[0];   // правка полей: ближайший по км ответ того же состава (цифры — от исходных значений)
    }
    return shiftTs(hit.res, (b.nowMs || Date.now()) - hit.now);
  }
  // v3.409: профили «грузовика» — настоящие значения Mapon (unit/list include fuel, can, weights; 30.11, 14 тягачей группы HEAD TRUCK, номера не сохранены).
  // AdBlue и вес прицепа / остальные оси Mapon по API этим тягачам не отдаёт — в макете их нет (в интерфейсе Mapon AdBlue показан).
  var TRUCKS = [
    { fuel_l: 417, fuel_pct: 37, comb_kg: 7550, axes: [["2", 2271]], service_km: 61060, fuel_total_l: 163260 },
    { fuel_l: 399, fuel_pct: 36, comb_kg: 7390, axes: [["2", 2267]], service_km: 69875, fuel_total_l: 175986 },
    { fuel_l: 260, fuel_pct: 22, comb_kg: 7370, axes: [["2", 2100]], service_km: 73950, fuel_total_l: 166300 },
    { fuel_l: 362, fuel_pct: 31, comb_kg: 17250, axes: [["2", 4211]], service_km: 41325, fuel_total_l: 159200 },
    { fuel_l: 691, fuel_pct: 60, comb_kg: 14810, axes: [["2", 4518]], service_km: 33580, fuel_total_l: 164840 },
    { fuel_l: 520, fuel_pct: 45, comb_kg: 40140, axes: [["2", 10834]], service_km: 25285, fuel_total_l: 145983 },
    { fuel_l: 854, fuel_pct: 74, comb_kg: 13610, axes: [["2", 5221]], service_km: 41940, fuel_total_l: 141881 },
    { fuel_l: 422, fuel_pct: 36, comb_kg: 33020, axes: [["2", 10994]], service_km: 9950, fuel_total_l: 157259 },
    { fuel_l: 599, fuel_pct: 52, comb_kg: 8420, axes: [["2", 2211]], service_km: 21760, fuel_total_l: 151658 },
    { fuel_l: 979, fuel_pct: 84, comb_kg: 18740, axes: [["2", 5344]], service_km: 131725, fuel_total_l: 163546 },
    { fuel_l: 302, fuel_pct: 26, comb_kg: 7200, axes: [["2", 2004]], service_km: 31330, fuel_total_l: 158054 },
    { fuel_l: 1035, fuel_pct: 89, comb_kg: 21700, axes: [["2", 5079]], service_km: 19960, fuel_total_l: 156154 },
    { fuel_l: 817, fuel_pct: 70, comb_kg: 7670, axes: [["2", 2448]], service_km: 124640, fuel_total_l: 162902 },
    { fuel_l: 947, fuel_pct: 82, comb_kg: 7280, axes: [["2", 2451]], service_km: 27405, fuel_total_l: 147701 }];
  // демо-панель тахографа (числа похожи на живого одиночку: готов к рейсу, 10 ч на сегодня, недельный отдых 45 ч впереди)
  function demoPanel() {
    var now = Math.floor(Date.now() / 1000);
    return { at: now, day_max: 32400, team: false, left: 36000, left_src: "tacho", tacho_driven: 0, fix: null, gps: null, weekly_need: 162000, weekly_mixed: false,
      weekly_rule45: true, weekly_need_mapon: 86400, plan: ["суточный отдых выполнен — может ехать"],
      drivers: [{ name: "Водитель (демо)", card: true, state: "AVAILABLE", now: { avail: 0, driving: 0, rem: 0, rest: 0 },
        today: { avail: 36000, driving: 0, rem: 36000, rest_start: now + 12 * 3600, shift: 5793, shift_avail: 54000, shift_start: now - 5800 },
        week: { avail: 201600, driving: 38280, ext: [0, 2], next: 201600, prev: 107279, rem: 163320, rest_min: 86400, rest_start: now + 3.4 * 86400, short: [0, 3] } }] };
  }
  function demoTruck(unit) {
    var h = 0, s = String(unit || "");
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 9973;
    return TRUCKS[h % TRUCKS.length];
  }

  function J(obj, status) {
    return new Response(JSON.stringify(obj), { status: status || 200, headers: { "Content-Type": "application/json" } });
  }
  function bodyOf(opts) {
    try { return opts && opts.body ? JSON.parse(opts.body) : {}; } catch (e) { return {}; }
  }

  window.fetch = function (input, opts) {
    var url = typeof input === "string" ? input : (input && input.url) || "";
    var u = new URL(url, location.href);
    var p = u.pathname;
    if (p.indexOf("/api/") !== 0) return origFetch(input, opts);
    var method = ((opts && opts.method) || "GET").toUpperCase();
    if (window.__STUBLOG) console.log("STUB " + method + " " + p);
    return Promise.all([snapP, fleetP]).then(function (all) {
      var snap = all[0], fleet = all[1];
      if (p === "/api/fleet" && method === "GET") {
        // v3.244: «чужие правки» для проверки sync — очередь window.__stubChanges (кладёт панель в variants.js)
        if (u.searchParams.get("since")) return J({ ok: true, now: Date.now(), user: USER, changes: (window.__stubChanges || []).splice(0) });
        return J(Object.assign({}, fleet, { now: Date.now() }));
      }
      var calcOne = function (b) {
        var hit = snap.calc[JSON.stringify([b.unit, b.target || "", b.extra || []])];
        if (hit && !hit.error && !hit.tacho_panel) hit = Object.assign({}, hit, { tacho_panel: demoPanel() });   // в снимке у строк нет тахографа — демо-панель, чтобы открывался попап
        if (hit && hit.tacho_panel && !hit.tacho_panel.truck) {   // v3.409: данные блока «Грузовик» (настоящие значения Mapon) — набор по номеру машины
          hit = Object.assign({}, hit, { tacho_panel: Object.assign({}, hit.tacho_panel, { truck: demoTruck(b.unit) }) });
        }
        return hit || { error: "нет данных в макете" };
      };
      if (p === "/api/calc") return J(calcOne(bodyOf(opts)));
      if (p === "/api/calc-batch") return J({ results: (bodyOf(opts).items || []).map(calcOne) });   // v3.243
      if (p === "/api/changelog" && method === "GET") return origFetch("changelog.json");   // свежий журнал изменений (из кода аппы)
      // 20.12 (v3.485): ⏱ расклад — ответы настоящего движка (calc_plan) для строк Флота и примеров «экипаж / соло» из eta-plan.json,
      // время сдвинуто на «сейчас»; правка полей — ближайший ответ того же примера (числа на шкале — от исходных значений)
      // 20.12 (v3.486): ⏱ «История трипа» — ответы настоящего движка (trip_history.build) по отрезкам Mapon, снятым со страницы аппы
      if (p === "/api/trip-history") return histP.then(function (h) { var k = (opts && opts.body) || ""; return J(h[k] || { error: "в песочнице истории для этой строки нет" }); });
      if (p === "/api/eta-plan") return etaPlanP.then(function (ep) { return J(etaPlan(ep, bodyOf(opts))); });
      var g = snap.gets[p];
      if (g && method === "GET") return J(g.json || {}, g.status === 200 ? 200 : 200);
      if (p === "/api/fleet/archive") {   // 26.12: «Архив трипов» — несколько выдуманных трипов (хронологии и карты нет)
        var A = [["AB-1207", "K-415T", "NordFrukt", "NF-2218", "Huerta Clara", "ES30", "Oslo", "NO30", 2], ["CD-2041", "K-118B", "Kelvinia", "KF-90413", "Campo Lindo", "ES12", "Helsinki", "FI04", 0],
          ["AB-1311", "K-207A", "Bremtrans", "BT-774", "Verde Sur", "ES41", "Goteborg", "SE25", 5], ["EF-3308", "K-390M", "GreenLine", "G-415", "Finca Alta", "ES46", "Aarhus", "DK82", 0]];
        return J({ ok: true, now: Date.now(), more: false, rows: A.map(function (a, i) { return { id: "9" + i, unit: a[0], trl: a[1], cl: a[2], ref: a[3], disp: USER, owner: USER, by: USER, team: false, state: "", flags: [], far: [], apart: null, from: null, to: null, tot: null, at: Date.now() - (i + 1) * 2e7, docs: a[8], lc: a[5], uc: a[7], com: "",
          pts: [{ n: 1, t: a[4], lo: "L", d: "", a: "", plan: "", com: "", click: false, swap: null }, { n: 2, t: a[6], lo: "O", d: "", a: "", plan: "", com: "", click: false, swap: null }] }; }) });
      }
      if (p === "/api/drive/status") return J({ ok: true, ready: true, on: true, admin: false, folder: true, email: "" });
      if (p === "/api/fleet/docs") return J({ ok: true, docs: [], folder: "" });
      if (p.indexOf("/api/fleet/") === 0) return J({ ok: true, now: Date.now(), user: USER });
      if (p === "/api/warm" || p === "/api/presence") return J({ ok: true, tags: [], version: "3.184" });
      if (p === "/api/notebook" || p.indexOf("/api/notebook") === 0) return J({ ok: true, items: [], notes: [] });
      if (p === "/api/fuel-stations") return J({ ok: true, stations: [], items: [] });
      // v3.231: объект Mapon у адреса — модель: у каждого третьего адреса зоны нет, у остальных зона из списка объектов макета
      if (p === "/api/mapon-object-at") {
        var la = parseFloat(u.searchParams.get("lat")), ln = parseFloat(u.searchParams.get("lng"));
        var objs = ((snap.gets["/api/mapon-objects"] || {}).json || {}).objects || [];
        if (!objs.length) objs = [   // в снимке объектов Mapon нет — вымышленные зоны с группами, как в аппе
          { name: "Зона погрузки 1", group: "GFI Clients" }, { name: "Склад клиента", group: "Fish Clients" },
          { name: "Паркинг у терминала", group: "PARKING" }, { name: "Зона выгрузки", group: "Bama Supliers" }];
        var h = Math.abs(Math.round(la * 1000) + Math.round(ln * 1000));
        if (h % 3 === 0) return J({ object: null });
        var o = objs[h % objs.length];
        return J({ object: { name: o.name, group: o.group || "" } });
      }
      return J({ error: "в макете недоступно" });
    });
  };

  // Google Maps: «пустышка» — любой вызов возвращает такую же пустышку, чтобы код аппы не падал
  function mk() {
    var f = function () {};
    return new Proxy(f, {
      get: function (t, k) {
        if (k === Symbol.toPrimitive) return function () { return 0; };
        if (k === "then") return undefined;
        return mk();
      },
      apply: function () { return mk(); },
      construct: function () { return mk(); }
    });
  }
  window.google = { maps: mk() };
  window.gm_authFailure = function () {};
  window.addEventListener("load", function () {
    try { if (typeof window.initMap === "function") window.initMap(); } catch (e) { console.warn("initMap (макет):", e); }
  });
})();
