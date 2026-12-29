/*
«Пройденный путь» на карте Флота: рисуется сам по клику на строке (карта открыта), сводка — над картой. Факт (Mapon) — зелёным поверх обычного маршрута
(серый пунктир), крюк от 20 км — красным с «+N км», лишние стоянки — оранжевые кружки. Запрос
(/api/trip-track) — только по выбранной строке. Только показ: ETA и ✓ не меняет.
*/
(function () {
  const OFF_DEG = 0.045;   // ~5 км: дальше от обычного маршрута — красным (только на перегоне с крюком)
  let rowId = null, key = "", seq = 0, shapes = [], box = null, info = null;

  const request = (id) => {
    const row = rows.find((r) => r.id === id);
    if (!row || !row.unit) return null;
    const c = lastCalcText[id] || {};
    const pts = tripPts(row, c);
    const marks = pts.filter((p) => p.done && p.hat).map((p) => ({ n: p.n, at: p.hat }));
    if (!marks.length) return null;
    const next = pts.find((p) => p.n === marks[marks.length - 1].n + 1);
    return {
      unit: row.unit, marks, corridor: row.corridor || null,
      swaps: pts.filter((p) => p.done && p.swap).map((p) => Object.assign({ n: p.n, at: p.hat }, p.swap)),
      points: [row.target].concat((row.extra || []).map((x) => x.target)),
      left_km: next && next.km != null ? next.km : null,
    };
  };

  function mount() {
    if (box || !map || !window.google) return;
    box = document.createElement("div");
    box.className = "tt-box";
    box.innerHTML = '<div class="tt-info" hidden></div>';
    info = box.firstChild;
    map.getDiv().appendChild(box);   // своё место над нижним рядом кнопок: элементы управления Google сдвигают друг друга
  }
  function clear() { shapes.forEach((s) => s.setMap(null)); shapes = []; }
  function say(html) { info.innerHTML = html; info.hidden = !html; }
  function hide() { seq++; key = ""; clear(); say(""); }

  async function show(body, fit) {
    const my = ++seq;
    say("загружаю…");
    let d;
    try { d = await fetch("/api/trip-track", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json()); }
    catch (e) { d = { error: "нет связи" }; }
    if (my !== seq) return;      // строку сменили, пока грузили
    if (d.error) { say(escapeAttr(d.error)); return; }
    draw(d, fit);
  }

  const line = (opts) => { const l = new google.maps.Polyline(Object.assign({ map }, opts)); shapes.push(l); return l; };
  const hm = (sec) => Math.floor(sec / 3600) + ":" + String(Math.floor(sec % 3600 / 60)).padStart(2, "0");
  const when = (sec) => new Date(sec * 1000).toLocaleString("ru-RU", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  const STOP = { stop: "Стоянка", rest: "Отдых дольше нормы на", week: "Недельный дольше нормы на" };

  function draw(d, fit) {
    clear();
    const enc = google.maps.geometry.encoding, bounds = new google.maps.LatLngBounds();
    d.legs.forEach((g) => {
      const plan = g.plan.map((p) => enc.decodePath(p));
      plan.forEach((path) => line({ path, strokeOpacity: 0, zIndex: 5,
        icons: [{ icon: { path: "M 0,-1 0,1", strokeOpacity: 0.9, strokeColor: "#4a5160", scale: 3 }, offset: "0", repeat: "12px" }] }));
      const planLines = plan.map((path) => new google.maps.Polyline({ path }));
      let longest = [];
      g.path.forEach((p) => {
        const path = enc.decodePath(p);
        path.forEach((q) => bounds.extend(q));
        line({ path, strokeColor: "#1e8e5a", strokeOpacity: 0.95, strokeWeight: 4, zIndex: 6 });
        if (!g.flag) return;
        let run = [];
        path.concat([null]).forEach((q) => {
          if (q && !planLines.some((l) => google.maps.geometry.poly.isLocationOnEdge(q, l, OFF_DEG))) { run.push(q); return; }
          if (run.length > 1) line({ path: run, strokeColor: "#d32f2f", strokeOpacity: 1, strokeWeight: 5, zIndex: 7 });
          if (run.length > longest.length) longest = run;
          run = [];
        });
      });
      if (g.flag) {
        const all = longest.length ? longest : g.path.length ? enc.decodePath(g.path[g.path.length - 1]) : [];
        if (all.length) shapes.push(new google.maps.Marker({ map, position: all[Math.floor(all.length / 2)], zIndex: 2000,
          title: "Перегон " + g.from + " → " + g.to + ": обычный маршрут " + g.plan_km + " км, крюк +" + g.extra + " км",
          icon: { path: "M -30,-11 H 30 V 11 H -30 Z", fillColor: "#d32f2f", fillOpacity: 1, strokeColor: "#fff", strokeWeight: 1.5 },
          label: { text: "+" + g.extra + " км", color: "#fff", fontSize: "12px", fontWeight: "700" } }));
      }
    });
    d.stops.forEach((s) => {
      const t = hm(s.kind === "stop" ? s.to - s.from : s.over);
      shapes.push(new google.maps.Marker({ map, position: { lat: s.lat, lng: s.lng }, zIndex: 1900,
        title: STOP[s.kind] + " " + t + " · " + when(s.from) + " – " + when(s.to),
        icon: { path: google.maps.SymbolPath.CIRCLE, scale: 15, fillColor: "#ef8a17", fillOpacity: 1, strokeColor: "#fff", strokeWeight: 2 },
        label: { text: t, color: "#1b1f26", fontSize: "11px", fontWeight: "700" } }));
    });
    const skip = d.legs.filter((g) => g.extra == null).map((g) => g.from + " → " + g.to);
    say("Пройдено <b>" + d.km + " км</b> · крюки: <b class=\"" + (d.extra_km ? "bad" : "") + "\">" + (d.extra_km ? "+" + d.extra_km + " км" : "нет") + "</b>" +
      " · лишние стоянки: <b class=\"" + (d.stops.length ? "warn" : "") + "\">" + (d.stops.length || "нет") + "</b>" +
      (skip.length ? "<br><small>км не сравнивали: " + skip.join(", ") + "</small>" : ""));
    // путь не помещается — отдаляем ровно настолько, чтобы остался и текущий вид (только при выборе строки)
    const v = map.getBounds();
    if (fit && v && !bounds.isEmpty() && !(v.contains(bounds.getNorthEast()) && v.contains(bounds.getSouthWest()))) map.fitBounds(bounds.union(v), 0);
  }

  // из drawRoute и при открытии карты: та же строка и те же точки — не перезапрашиваем (свежий трек — раз в 10 мин)
  window.TripTrack = {
    select(id) {
      mount();
      if (!box) return;
      if (id != null) {
        if (Number(id) !== rowId) hide();
        rowId = Number(id);
      }
      if (!document.body.classList.contains("map-open")) return;
      const body = request(rowId);
      box.hidden = !body;
      if (!body) { hide(); return; }
      const next = JSON.stringify([rowId, body.unit, body.marks, body.points, body.swaps, body.corridor, Math.floor(Date.now() / 600000)]);
      if (next === key) return;
      const fit = key === "";
      key = next;
      show(body, fit);
    },
  };
})();
