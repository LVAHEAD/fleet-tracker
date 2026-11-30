/* Заглушка сети и Google Maps для макета Флота (песочница F.ETA.T, без деплоя).
   Все /api/* отдаются из snap.json (ответы настоящего движка аппы на обезличенных данных, модельные позиции машин и маршруты),
   Google Maps — «пустой» объект: карты в макете серые, вёрстка и логика строк — настоящие. */
(function () {
  "use strict";
  var origFetch = window.fetch.bind(window);
  var snapP = origFetch("snap.json").then(function (r) { return r.json(); });
  var fleetP = origFetch("fleet.json").then(function (r) { return r.json(); });
  var USER = "dispatcher1@example.com";
  // v3.409: четыре профиля «грузовика» (значения — с живых траков Mapon): полный, мало топлива и AdBlue, без AdBlue и прицепа, почти пусто
  var TRUCKS = [
    { fuel_l: 520, fuel_pct: 45, adblue_pct: 53, comb_kg: 40140, trl_kg: 17360, axes: [["1", 7980], ["2", 7300]], service_km: 25285, fuel_total_l: 108563 },
    { fuel_l: 78, fuel_low: true, fuel_pct: 7, adblue_pct: 12, comb_kg: 29790, trl_kg: 17360, axes: [["2", 7840], ["3", 8870]], service_km: 980, fuel_total_l: 141880 },
    { fuel_l: 640, fuel_pct: 58, comb_kg: 18000, axes: [["2", 10834]], service_km: 41940, fuel_total_l: 145982 },
    { fuel_l: 310, fuel_pct: 28, adblue_pct: 77, comb_kg: 13840, axes: [["2", 5320]], service_km: 12300 }];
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
        if (hit && hit.tacho_panel && !hit.tacho_panel.truck) {   // v3.409: демо-данные блока «Грузовик» (в макете Mapon нет) — набор по номеру машины
          hit = Object.assign({}, hit, { tacho_panel: Object.assign({}, hit.tacho_panel, { truck: demoTruck(b.unit) }) });
        }
        return hit || { error: "нет данных в макете" };
      };
      if (p === "/api/calc") return J(calcOne(bodyOf(opts)));
      if (p === "/api/calc-batch") return J({ results: (bodyOf(opts).items || []).map(calcOne) });   // v3.243
      if (p === "/api/changelog" && method === "GET") return origFetch("changelog.json");   // свежий журнал изменений (из кода аппы)
      var g = snap.gets[p];
      if (g && method === "GET") return J(g.json || {}, g.status === 200 ? 200 : 200);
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
