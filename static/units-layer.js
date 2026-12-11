/*
Fleet ETA Tracker — слой «все машины» (v3.38) для карт Локатора и From → To.
Все тягачи группы HEAD TRUCK из /api/units (координаты, едет / стоит, курс — тот же запрос к Mapon, Google не нужен).
Кружок — как на карте Флота: заливка цветом диспетчера трипа, где эта машина (без трипа — серый), обводка — едет
(зелёная) / стоит (красная), у едущей — стрелка курса; при отдалении близкие — кружок с числом (клик приближает).
Номер — в подсказке при наведении и (v3.40) плашкой над кружком с зума 6 (v3.44); кнопка «№» прячет / показывает плашки. Позиции — при открытии вкладки и по кнопке ↻ (v3.51 — справа сверху, общая кнопка карт). Слой вкл / выкл — помнит браузер.
UnitsLayer.attach(map, { onPick(number) }) — onPick: клик по машине (From → To ставит её в From1).
*/
(function () {
  const VIS_KEY = "units-layer";
  const NUM_KEY = "units-layer-num";
  const CLUSTER_MAX_ZOOM = (window.MapsCommon && MapsCommon.ZOOM.cluster) || 9;   // как на карте Флота
  const CLUSTER_PX = 34;
  const NUM_MIN_ZOOM = (window.MapsCommon && MapsCommon.ZOOM.num) || 6;       // v3.44: плашка с номером — у любой не склеенной машины с зума 6 (уровень страны)
  const GRP_KEY = "units-layer-group";
  function groupSaved() {      // v3.50: «Группировать» — по умолчанию выкл
    try { return localStorage.getItem(GRP_KEY) === "1"; } catch (e) { return false; }
  }
  function saveGroup(v) {
    try { localStorage.setItem(GRP_KEY, v ? "1" : "0"); } catch (e) { /* ignore */ }
  }
  const layers = [];
  let units = [];
  let loading = null;

  const norm = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const digits = (s) => String(s || "").replace(/\D/g, "");

  function visibleSaved() {
    try { return localStorage.getItem(VIS_KEY) !== "0"; } catch (e) { return true; }
  }
  function saveVisible(v) {
    try { localStorage.setItem(VIS_KEY, v ? "1" : "0"); } catch (e) { /* ignore */ }
  }
  function numsSaved() {
    try { return localStorage.getItem(NUM_KEY) !== "0"; } catch (e) { return true; }
  }
  function saveNums(v) {
    try { localStorage.setItem(NUM_KEY, v ? "1" : "0"); } catch (e) { /* ignore */ }
  }

  // трип во Флоте с этой машиной
  function fleetRow(number) {
    if (typeof rows === "undefined") return null;
    const n = norm(number), d = digits(number);
    return rows.find((r) => r.unit && (norm(r.unit) === n || (d && digits(r.unit) === d && norm(r.unit).length <= d.length))) || null;
  }
  // цвет диспетчера трипа
  function dispColor(number) {
    if (typeof rowDisp !== "function" || typeof dispEntry !== "function") return "";
    const row = fleetRow(number);
    const e = row ? dispEntry(rowDisp(row)) : null;
    return e && e.color ? e.color : "";
  }
  // «3 ч 20 мин», «45 мин», «2 д 4 ч»
  function fmtDur(sec) {
    if (sec == null || isNaN(sec)) return "";
    const m = Math.floor(sec / 60);
    if (m < 60) return Math.max(m, 1) + " мин";
    const h = Math.floor(m / 60);
    if (h < 24) return h + " ч" + (m % 60 ? " " + (m % 60) + " мин" : "");
    return Math.floor(h / 24) + " д" + (h % 24 ? " " + (h % 24) + " ч" : "");
  }
  // подсказка при наведении: едет — скорость и куда (таргет трипа во Флоте); стоит — сколько и где (код региона)
  function unitTitle(u) {
    if (u.st === "driving") {
      const row = fleetRow(u.number);
      const tg = row && row.target ? String(row.target).trim() : "";
      const ma = row && typeof markerArgs !== "undefined" ? markerArgs[row.id] : null;   // v3.460: + км до точки, как на карте Флота
      const km = ma && ma.km != null && typeof fmtKm === "function" ? fmtKm(ma.km) : "";
      return u.number + " · едет" + (u.spd != null ? " " + Math.round(u.spd) + " км/ч" : "") + (tg || km ? "\n→ " + tg + (km ? (tg ? " · " : "") + km : "") : "");
    }
    const dur = fmtDur(u.dur);
    return u.number + " · стоит" + (dur ? " " + dur : "") + (u.code ? "\n" + u.code : "");
  }


  // v3.461: при наведении — та же плашка, что на карте Флота (номер, ↗, км до точки, скорость, таргет; цвет диспетчера)
  function hoverBadge(map, u) {
    if (typeof makeBadge !== "function" || typeof truckBadgeHtml !== "function") return null;
    const row = fleetRow(u.number);
    const ma = row && typeof markerArgs !== "undefined" ? markerArgs[row.id] : null;
    let tgt = row && typeof badgeTargetText === "function" ? badgeTargetText(row) : "";
    if (!tgt && u.st !== "driving") tgt = [u.dur != null ? "стоит " + fmtDur(u.dur) : "", u.code || ""].filter(Boolean).join(" · ");
    const html = truckBadgeHtml(u.number, u.st, u.dir, ma ? ma.km : null, tgt, u.spd);
    const b = makeBadge(u.lat, u.lng, html, "mk-badge " + (u.st === "driving" ? "mk-driving" : "mk-standing"), 14, null, map);
    const c = dispColor(u.number);
    if (c && b.setLook) b.setLook({ bg: c, bd: typeof shadeHex === "function" ? (shadeHex(c, 0.42) || "#999") : "#999", st: u.st === "driving" ? "#1D9E75" : "#E24B4A", pale: false });
    if (b.setTop) b.setTop(true);
    return b;
  }

  // v3.461: клик по машине в Локаторе — маршрут трипа Флота, как на карте Флота (линии берём из rowPositions, посчитанные строкой)
  function clearRoute(L) { (L.routeLines || []).forEach((l) => l.setMap(null)); L.routeLines = []; }
  function showRoute(L, map, u) {
    clearRoute(L);
    const row = fleetRow(u.number);
    const pos = row && typeof rowPositions !== "undefined" ? rowPositions[row.id] : null;
    if (!pos || !pos.polyline || !google.maps.geometry) return;
    const bounds = new google.maps.LatLngBounds();
    const line = (enc, op) => {
      const path = google.maps.geometry.encoding.decodePath(enc);
      L.routeLines.push(new google.maps.Polyline({ path, strokeColor: "#4285F4", strokeOpacity: op, strokeWeight: 4, map, zIndex: 5 }));
      path.forEach((q) => bounds.extend(q));
    };
    line(pos.polyline, 0.85);
    (pos.extraPolys || []).forEach((enc) => { if (enc) line(enc, 0.55); });
    (pos.ferries || []).forEach((f) => {
      const path = f.map((q) => ({ lat: q[0], lng: q[1] }));
      L.routeLines.push(new google.maps.Polyline({ path, strokeOpacity: 0, map, zIndex: 5,
        icons: [{ icon: { path: "M 0,-1 0,1", strokeOpacity: 0.8, strokeColor: "#4285F4", scale: 3 }, offset: "0", repeat: "14px" }] }));
      path.forEach((q) => bounds.extend(q));
    });
    map.fitBounds(bounds, 40);
  }

  function unitIcon(u) {
    const fill = dispColor(u.number) || "#c9ced6";
    const st = u.st === "driving" ? "#1D9E75" : "#E24B4A";
    const arrow = u.st === "driving" && u.dir != null
      ? `<path d="M12 0.5 L15.6 6 L8.4 6 Z" fill="${st}" stroke="#fff" stroke-width="0.8" transform="rotate(${Math.round(u.dir)} 12 12)"/>` : "";
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24">${arrow}`
      + `<circle cx="12" cy="12" r="6.2" fill="${fill}" stroke="${st}" stroke-width="2.6"/>`
      + `<circle cx="12" cy="12" r="7.9" fill="none" stroke="rgba(0,0,0,.45)" stroke-width="1"/></svg>`;
    return { url: "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(svg),
             scaledSize: new google.maps.Size(24, 24), anchor: new google.maps.Point(12, 12), labelOrigin: new google.maps.Point(12, -9) };
  }
  // v3.53: на плашке номера — стрелка направления, если машина едет (курс Mapon, 8 направлений)
  const ARROWS = ["↑", "↗", "→", "↘", "↓", "↙", "←", "↖"];
  function dirArrow(u) {
    if (u.st !== "driving" || u.dir == null) return "";
    const i = Math.round((((u.dir % 360) + 360) % 360) / 45) % 8;
    return ARROWS[i] + " ";
  }
  function clusterIcon(n) {
    const r = n < 10 ? 13 : 15;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${2 * r + 2}" height="${2 * r + 2}">`
      + `<circle cx="${r + 1}" cy="${r + 1}" r="${r}" fill="#5f6b7a" stroke="#fff" stroke-width="2"/>`
      + `<text x="${r + 1}" y="${r + 5}" text-anchor="middle" font-family="Arial" font-size="12" font-weight="700" fill="#fff">${n}</text></svg>`;
    return { url: "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(svg),
             scaledSize: new google.maps.Size(2 * r + 2, 2 * r + 2), anchor: new google.maps.Point(r + 1, r + 1) };
  }
  function px(lat, lng, zoom) {
    const scale = 256 * Math.pow(2, zoom);
    const s = Math.min(Math.max(Math.sin((lat * Math.PI) / 180), -0.9999), 0.9999);
    return { x: ((lng + 180) / 360) * scale, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * scale };
  }

  async function load(fresh) {
    if (loading && !fresh) return loading;
    loading = fetch("/api/units" + (fresh ? "?t=" + Date.now() : ""))
      .then((r) => r.json())
      .then((d) => { units = (d.units || []).filter((u) => u.kind === "truck" && u.lat != null && u.lng != null); })
      .catch(() => {});
    await loading;
    layers.forEach((L) => L.draw());
  }

  function attach(map, opts) {
    opts = opts || {};
    // v3.341: карта Флота (opts.follow) — без кнопок «№» и «Группировать»: номера плашками (с зума 6) и склейка (ниже зума 9) всегда включены
    const L = { map, on: visibleSaved(), nums: opts.follow ? true : numsSaved(), group: opts.follow ? true : groupSaved(), marks: [] };

    // кнопки на карте: «🚚 Машины» (вкл / выкл), «№», «Группировать»
    const box = document.createElement("div");
    box.className = "ul-ctl";
    box.innerHTML = '<button type="button" class="ul-tg" title="Все машины HEAD TRUCK на карте — показать / спрятать">🚚 Машины</button>'
      + '<button type="button" class="ul-nm" title="Номера машин плашками (с зума 6) — показать / спрятать">№</button>'
      + '<button type="button" class="ul-gr" title="Группировать близкие машины в кружок с числом (ниже зума 9) — вкл / выкл">Группировать</button>';
    const tg = box.querySelector(".ul-tg"), nm = box.querySelector(".ul-nm"), gr = box.querySelector(".ul-gr");
    // v3.51: ↻ — общая кнопка карт справа сверху (MapsCommon.refreshBtn)
    // v3.180: opts.follow — слой включается снаружи (карта Флота: фильтр «Все»), своего ↻ и кнопки «🚚» нет; opts.skip(u) — машину не рисовать
    const rf = window.MapsCommon && !opts.follow ? MapsCommon.refreshBtn(map, () => load(true)) : document.createElement("button");
    const ui = () => { tg.classList.toggle("on", L.on); rf.hidden = !L.on; nm.hidden = !L.on; gr.hidden = !L.on; nm.classList.toggle("on", L.nums); gr.classList.toggle("on", L.group); };
    tg.addEventListener("click", () => { L.on = !L.on; saveVisible(L.on); ui(); if (L.on && !units.length) load(true); else L.draw(); });
    gr.addEventListener("click", () => { L.group = !L.group; saveGroup(L.group); ui(); L.draw(); });
    nm.addEventListener("click", () => { L.nums = !L.nums; saveNums(L.nums); ui(); L.draw(); });
    ui();
    if (!opts.follow) map.controls[google.maps.ControlPosition.TOP_LEFT].push(box);

    // v3.58: машины в одной точке — счётчик и веер (overlap-spider.js); создаём до слушателя зума
    const overlap = window.OverlapSpider ? OverlapSpider.create(map, {}) : { apply() {} };
    L.clear = () => { L.marks.forEach((m) => { if (m._hb) m._hb.setMap(null); m.setMap(null); }); L.marks = []; };
    L.draw = () => {
      L.clear();
      const items = [];
      if (opts.follow) {   // v3.180
        const want = !!opts.follow();
        if (want !== L.on) { L.on = want; ui(); }
        if (L.on && !units.length && !L.tried) { L.tried = true; load(true); }   // одна попытка — без цикла при сбое Mapon
      }
      const list = opts.skip ? units.filter((u) => !opts.skip(u)) : units;
      if (!L.on || !list.length) { overlap.apply([]); return; }
      const z = map.getZoom() || 0;
      const groups = [];
      if (L.group && z < CLUSTER_MAX_ZOOM) {
        list.forEach((u) => {
          const p = px(u.lat, u.lng, z);
          const g = groups.find((x) => Math.abs(x.p.x - p.x) < CLUSTER_PX && Math.abs(x.p.y - p.y) < CLUSTER_PX);
          if (g) g.items.push(u); else groups.push({ p, items: [u] });
        });
      } else list.forEach((u) => groups.push({ items: [u] }));
      groups.forEach((g) => {
        if (g.items.length === 1) {
          const u = g.items[0];
          const opt = { position: { lat: u.lat, lng: u.lng }, map, icon: unitIcon(u), zIndex: 15,
            title: typeof makeBadge === "function" && typeof truckBadgeHtml === "function" ? (opts.onPick ? "Клик — поставить в From1" : "") : unitTitle(u) + (opts.onPick ? "\nКлик — поставить в From1" : "") };
          if (L.nums && z >= NUM_MIN_ZOOM) {
            opt.label = { text: dirArrow(u) + String(u.number), className: u.st === "driving" ? "ul-lab ul-drv" : "ul-lab ul-std", color: "#1a1a1a", fontSize: "12px", fontWeight: "600" };
            opt.zIndex = 17;
          }
          const m = new google.maps.Marker(opt);
          m.addListener("mouseover", () => { if (m._hb) m._hb.setMap(null); m._hb = hoverBadge(map, u); });
          m.addListener("mouseout", () => { if (m._hb) { m._hb.setMap(null); m._hb = null; } });
          if (opts.onPick) m.addListener("click", () => opts.onPick(u.number));
          else if (opts.route) m.addListener("click", () => showRoute(L, map, u));
          L.marks.push(m);
          items.push({ id: u.number, lat: u.lat, lng: u.lng, marker: m, st: u.st, title: String(u.number) });
        } else {
          const lat = g.items.reduce((a, u) => a + u.lat, 0) / g.items.length;
          const lng = g.items.reduce((a, u) => a + u.lng, 0) / g.items.length;
          const m = new google.maps.Marker({ position: { lat, lng }, map, icon: clusterIcon(g.items.length), zIndex: 16,
            title: g.items.map((u) => u.number).join(", ") });
          m.addListener("click", () => { map.setCenter({ lat, lng }); map.setZoom(Math.min(CLUSTER_MAX_ZOOM, z + 2)); });
          L.marks.push(m);
        }
      });
      overlap.apply(items);
    };
    map.addListener("zoom_changed", () => L.draw());
    if (opts.route) map.addListener("click", () => clearRoute(L));   // клик по пустому месту — убрать маршрут
    layers.push(L);
    if (opts.follow) { tg.hidden = true; L.draw(); }
    else if (L.on) load(true);
    return { refresh: () => load(true), draw: () => L.draw() };
  }

  // при открытии вкладки — свежие позиции (если слой где-то включён)
  function refreshOnShow() {
    if (layers.some((L) => L.on)) load(true);
  }

  // v3.51: для мини-карты ⏱ — одна машина: найти по номеру (свежие позиции), кружок как на картах
  async function findUnit(number, fresh) {
    if (fresh || !units.length) await load(fresh);
    const n = norm(number), d = digits(number);
    return units.find((u) => norm(u.number) === n) || units.find((u) => d && digits(u.number) === d) || null;
  }
  window.UnitsLayer = { attach, refreshOnShow, findUnit, icon: (u) => unitIcon(u), title: (u) => unitTitle(u) };
})();
