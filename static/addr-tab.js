// v3.152: вкладка «Адреса» (📍) — поиск по базе, карточка, проверка дубля и форма нового адреса.
// Отправка на аппрув пока не подключена (лист «Предложения» — BACKLOG.md). Весь текст — через textContent.
(function () {
  "use strict";
  if (!document.getElementById("addrQuery")) return;

  const SEARCH_DELAY_MS = 180;
  const SHOW_MAX = 30;
  const DUP_RADIUS_M = 150;
  const DUP_MAX = 5;
  const TYPE_RU = { load: "погрузка", unload: "выгрузка", port: "порт", customs: "таможня", misc: "прочее" };

  const $ = (id) => document.getElementById(id);
  // v3.171: правка адреса прямо в таблицу — только vladimirs.head и ladins (флаг с сервера; сервер проверяет сам)
  const CAN_EDIT = !!($("lp-addr") && $("lp-addr").dataset.canEdit === "1");

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function norm(s) {
    return String(s || "").toLowerCase().replace(/ё/g, "е").replace(/[^\p{L}\p{N} ]+/gu, " ").replace(/\s+/g, " ").trim();
  }

  function parseGps(text) {
    const m = String(text || "").match(/(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)/);
    if (!m) return null;
    const lat = Number(m[1]), lng = Number(m[2]);
    return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat: lat, lng: lng } : null;
  }

  function distM(a, b) {
    const R = 6371000, t = Math.PI / 180;
    const dLat = (b.lat - a.lat) * t, dLng = (b.lng - a.lng) * t;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * t) * Math.cos(b.lat * t) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  function baseList() {
    return Array.isArray(window.addressList) ? window.addressList : [];
  }

  function addrGps(a) {
    return a && a.lat != null && a.lng != null ? { lat: a.lat, lng: a.lng } : null;
  }

  function gpsText(g) {
    return g ? g.lat + ", " + g.lng : "";
  }

  function matches(a, q) {
    return [a.name, a.alias, a.full, a.city, a.supplier].some((f) => norm(f).includes(q));
  }

  function describe(a) {
    return [a.country, a.city, TYPE_RU[a.type] || a.type].filter(Boolean).join(" · ");
  }

  // ---------- поиск ----------
  let searchTimer = null;

  function runSearch() {
    const q = norm($("addrQuery").value);
    const res = $("addrResults"), info = $("addrSearchInfo");
    res.textContent = "";
    if (!q) { info.textContent = ""; return; }
    const list = baseList();
    if (!list.length) { info.textContent = "База ещё загружается…"; return; }
    const found = list.filter((a) => matches(a, q));
    if (!found.length) {
      info.textContent = "Ничего не нашли. Можно добавить новый адрес.";
      // v3.231: старая карточка не остаётся под «Ничего не нашли» (кроме открытой правки / формы нового адреса)
      const card = $("addrCard");
      if (!card.classList.contains("addr-card-editing") && $("addrForm").hidden) card.hidden = true;
    }
    else if (found.length > SHOW_MAX) info.textContent = "Найдено " + found.length + ", показаны первые " + SHOW_MAX + " — уточните запрос.";
    else info.textContent = "Найдено: " + found.length;
    found.slice(0, SHOW_MAX).forEach((a) => res.appendChild(addressRow(a)));
  }

  function addressRow(a) {
    const b = el("button", "addr-row", null);
    b.type = "button";
    b.appendChild(el("div", "addr-row-name", a.name));
    b.appendChild(el("div", "addr-row-meta", describe(a)));
    b.addEventListener("click", () => showCard(a));
    return b;
  }

  // ---------- копирование значения из карточки ----------
  // значок «два листа» — SVG собирается через DOM
  function copyIcon() {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    const set = (n, o) => { Object.keys(o).forEach((k) => n.setAttribute(k, o[k])); return n; };
    set(svg, { viewBox: "0 0 24 24", width: "14", height: "14", fill: "none", stroke: "currentColor",
      "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" });
    svg.appendChild(set(document.createElementNS(NS, "rect"), { x: "9", y: "9", width: "11", height: "11", rx: "2" }));
    svg.appendChild(set(document.createElementNS(NS, "path"), { d: "M5 15V6a2 2 0 0 1 2-2h9" }));
    return svg;
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text);
    return new Promise((resolve, reject) => {
      const t = document.createElement("textarea");
      t.value = text;
      t.style.position = "fixed";
      t.style.opacity = "0";
      document.body.appendChild(t);
      t.select();
      let ok = false;
      try { ok = document.execCommand("copy"); } catch (e) {}
      t.remove();
      ok ? resolve() : reject(new Error("copy failed"));
    });
  }

  function copyButton(label, text) {
    const b = el("button", "addr-copy");
    b.type = "button";
    b.title = "Копировать: " + label;
    b.setAttribute("aria-label", "Копировать: " + label);
    b.appendChild(copyIcon());
    b.addEventListener("click", () => {
      copyText(text).then(() => {
        b.classList.add("ok");
        setTimeout(() => b.classList.remove("ok"), 1500);
      }).catch(() => {});
    });
    return b;
  }

  // ---------- карта в карточке (v3.171): объект в центре, зум 15; один экземпляр карты на все карточки ----------
  const CARD_MAP_ZOOM = 15;
  let cardMapBox = null, cardMap = null, cardMarker = null;
  let mapTok = 0;   // v3.231: номер выбранной карточки — ответ Mapon для старой игнорируем

  function placeCardMap(card, a, tries) {
    const g = addrGps(a);
    if (!g) return;
    if (!cardMapBox) { cardMapBox = el("div", "addr-card-map"); }
    card.appendChild(cardMapBox);
    if (!window.googleMapsReady || !window.google || !window.MapsCommon) {   // Google Maps ещё грузится — повторим
      cardMapBox.hidden = true;
      if ((tries || 0) < 5) setTimeout(() => { if (cardMapBox.parentNode === card) placeCardMap(card, a, (tries || 0) + 1); }, 1500);
      return;
    }
    cardMapBox.hidden = false;
    // «Map ▾» (карта / спутник) оставляем — на спутнике при большом зуме видно двор, въезд, ворота
    if (!cardMap) {
      // v3.176: без «Пр»; объекты Mapon (🏭) и все машины (🚚) — по кнопкам, клик по машине ничего не делает
      cardMap = MapsCommon.make(cardMapBox, { disableDefaultUI: true, noTraffic: true });
      if (window.ObjLayer) ObjLayer.attach(cardMap);
      if (window.UnitsLayer) UnitsLayer.attach(cardMap);
    }
    const pos = { lat: g.lat, lng: g.lng };
    if (!cardMarker) {
      cardMarker = new google.maps.Marker({ map: cardMap, position: pos, zIndex: 5,
        icon: { path: google.maps.SymbolPath.CIRCLE, scale: 7, fillColor: "#2f6fd6", fillOpacity: 1, strokeColor: "#fff", strokeWeight: 2 } });
    }
    cardMarker.setPosition(pos);
    cardMarker.setTitle(a.name || "");
    const fit = () => { google.maps.event.trigger(cardMap, "resize"); cardMap.setCenter(pos); cardMap.setZoom(CARD_MAP_ZOOM); };
    fit();
    setTimeout(fit, 350);   // панель могла только выехать — карта пересчитывает размер
  }

  // ---------- визиты траков у точки (load / unload) ----------
  function visitsBlock(a, g, tok) {
    const box = el("div", "addr-visits");
    const btn = el("button", "addr-btn", "Визиты (…)");
    btn.type = "button";
    btn.setAttribute("aria-expanded", "false");
    const body = el("div", "addr-visits-body");
    body.hidden = true;
    btn.addEventListener("click", () => {
      body.hidden = !body.hidden;
      btn.setAttribute("aria-expanded", String(!body.hidden));
    });
    box.appendChild(btn);
    box.appendChild(body);
    fetch("/api/point-visits?lat=" + g.lat + "&lng=" + g.lng + "&cc=" + encodeURIComponent(a.country || ""))
      .then((r) => r.json())
      .then((d) => {
        if (tok !== mapTok) return;
        btn.textContent = "Визиты (" + d.total + ")";
        if (!d.total) { body.textContent = "Визитов пока нет"; return; }
        const max = Math.max(1, ...d.hours);
        const bars = el("div", "addr-visits-hours");
        d.hours.forEach((n, h) => {
          const bar = el("span", n ? "on" : "");
          bar.style.height = n ? Math.max(20, Math.round(n / max * 100)) + "%" : "2px";
          bar.title = h + ":00 — приездов: " + n;
          bars.appendChild(bar);
        });
        body.appendChild(el("div", "addr-visits-head", "Часы приезда (местное время)"));
        body.appendChild(bars);
        const axis = el("div", "addr-visits-axis");
        ["00", "06", "12", "18", "24"].forEach((t) => axis.appendChild(el("span", "", t)));
        body.appendChild(axis);
        if (d.median_min != null) body.appendChild(el("div", "addr-visits-head", "Обычно стоят: около " + d.median_min + " мин"));
        d.visits.forEach((v) => {
          const row = el("div", "addr-visits-row" + (v.long ? " long" : ""));
          const dur = v.min >= 60 ? Math.floor(v.min / 60) + " ч " + (v.min % 60) + " мин" : v.min + " мин";
          [v.day, v.unit, v.from + "–" + v.to, dur].forEach((t) => row.appendChild(el("span", "", t)));
          if (v.long) row.title = "Долгая стоянка — в часы и среднее время не входит";
          body.appendChild(row);
        });
      })
      .catch(() => { if (tok === mapTok) btn.textContent = "Визиты: нет данных"; });
    return box;
  }

  // ---------- карточка найденного адреса ----------
  function showCard(a) {
    const card = $("addrCard");
    formToHome();   // v3.176: форма правки живёт в карточке — вернуть на место до очистки
    if (card.classList.contains("addr-card-editing")) { $("addrForm").hidden = true; editSource = null; }   // выбрали другой адрес — правка закрыта
    card.classList.remove("addr-card-editing");
    card.textContent = "";
    card.hidden = false;   // v3.171: карта создаётся в видимом контейнере
    card.appendChild(el("div", "addr-card-name", a.name));
    // v3.170: порядок Адрес, GPS, Open, Тип, Alias, Client, Supplier (подписи как в листе); пустые поля скрыты (кроме Open и Заметка — v3.231: показываем прочерком).
    // Страна (код + флаг) стоит под подписью «Адрес»; у «Адрес» и GPS справа внизу значок «копировать».
    const rows = [
      ["Адрес", a.full, true], ["GPS", gpsText(addrGps(a)), true], ["Open", a.open], ["Тип", TYPE_RU[a.type] || a.type],
      ["Alias", a.alias], ["Client", a.client], ["Supplier", a.supplier], ["Заметка", a.notes],
    ];
    rows.forEach(([k, v, copy]) => {
      const withCountry = k === "Адрес" && a.country;
      const always = k === "Open" || k === "Заметка";   // v3.231: эти поля видны и пустыми (прочерк) — их заполняют чаще всего
      if (!v && !withCountry && !always) return;
      const r = el("div", "addr-card-row");
      const key = el("span", "addr-card-key", k);
      if (withCountry) {
        key.classList.add("addr-card-key-col");
        const flag = typeof FLAG_BG !== "undefined" ? FLAG_BG[a.country] : "";
        const cc = el("span", "cc-badge" + (flag ? " cc-flag" : ""), a.code || a.country);   // код региона (ES30), флаг — по стране
        if (flag) cc.style.background = flag;
        key.appendChild(cc);
      }
      r.appendChild(key);
      const val = el("span", "addr-card-val" + (!v && always ? " addr-card-empty" : ""), v || (always ? "—" : ""));
      if (copy && v) {
        val.classList.add("has-copy");
        const cb = copyButton(k, v);
        val.appendChild(cb);
        val.title = "Клик — копировать";
        val.addEventListener("click", (e) => {   // клик по тексту копирует так же, как значок; выделение мышью не мешаем
          if (e.target.closest(".addr-copy")) return;
          if (String(window.getSelection() || "")) return;
          cb.click();
        });
      }
      r.appendChild(val);
      card.appendChild(r);
    });
    // v3.231: строка «Mapon» — объект (зона) у этого адреса и его группа; грузится отдельно, чтобы карточка не ждала Mapon
    const mrow = el("div", "addr-card-row");
    mrow.appendChild(el("span", "addr-card-key", "Mapon"));
    const mval = el("span", "addr-card-val addr-card-empty", "…");
    mrow.appendChild(mval);
    card.appendChild(mrow);
    const tok = ++mapTok;
    const g0 = addrGps(a);
    if (a.lat != null && a.lng != null) {
      fetch("/api/mapon-object-at?lat=" + encodeURIComponent(a.lat) + "&lng=" + encodeURIComponent(a.lng))
        .then((r) => r.json())
        .then((d) => {
          if (tok !== mapTok) return;   // выбрали другой адрес
          const o = d && d.object;
          if (o) { mval.classList.remove("addr-card-empty"); mval.textContent = o.name + (o.group ? " · " + o.group : ""); }
          else mval.textContent = d && d.error ? "нет данных (" + d.error + ")" : "нет объекта (зоны) в Mapon";
        })
        .catch(() => { if (tok === mapTok) mval.textContent = "нет данных"; });
    } else mval.textContent = "—";
    if (g0 && (a.type === "load" || a.type === "unload")) card.appendChild(visitsBlock(a, g0, tok));
    placeCardMap(card, a, 0);
    // v3.171: одна кнопка «Редактировать» — только у тех, кто правит сразу (data-can-edit); у остальных кнопок нет,
    // пока не подключено хранилище предложений. «Предложить правку» и «Это другая площадка» убраны.
    if (CAN_EDIT && a.row) {
      const bar = el("div", "addr-actions");
      const edit = el("button", "addr-btn-primary", "Редактировать");
      edit.type = "button";
      edit.addEventListener("click", () => openForm("edit", a));
      bar.appendChild(edit);
      card.appendChild(bar);
    }
    card.hidden = false;
  }

  // ---------- форма ----------
  let editSource = null;

  function setVal(id, v) {
    $(id).value = v == null ? "" : String(v);
  }

  // форма правки на время правки лежит внутри карточки; здесь — её место в панели
  function formToHome() {
    const f = $("addrForm"), home = $("lp-addr");
    if (f.parentNode !== home) home.appendChild(f);
  }

  function openForm(mode, a) {
    editSource = mode === "edit" ? a : null;
    $("addrFormTitle").textContent = mode === "edit" ? "Правка: " + a.name : "Новый адрес";
    $("addrSubmitBtn").textContent = mode === "edit" ? "Сохранить" : "Отправить на аппрув";
    setVal("af-name", a ? a.name : "");
    setVal("af-alias", a ? a.alias : "");
    setVal("af-open", a ? a.open : "");
    setVal("af-country", a ? a.country : "");
    setVal("af-gps", a ? gpsText(addrGps(a)) : "");
    setVal("af-full", a ? a.full : "");
    setVal("af-type", a ? a.type : "");
    setVal("af-client", a ? a.client : "");
    setVal("af-supplier", a ? a.supplier : "");
    setVal("af-notes", a ? a.notes : "");
    document.querySelectorAll("#addrForm .addr-err").forEach((e) => { e.textContent = ""; });
    $("addrFormMsg").textContent = "";
    $("addrForm").hidden = false;
    checkDup();
    if (mode === "edit") {
      // v3.176: правка прямо в карточке — заголовок, карта (видна точка при правке GPS), поля строками как в карточке
      const card = $("addrCard");
      formToHome();
      card.textContent = "";
      card.classList.add("addr-card-editing");
      card.appendChild(el("div", "addr-card-name", "Правка: " + a.name));
      card.hidden = false;
      placeCardMap(card, a, 0);
      card.appendChild($("addrForm"));
    } else {
      formToHome();
      $("addrCard").classList.remove("addr-card-editing");
      $("lp-addr").classList.add("addr-editing");   // новый адрес — форма вверху панели вместо поиска и карточки
      $("lp-addr").scrollTop = 0;
    }
  }

  function readForm() {
    const gpsRaw = $("af-gps").value.trim();
    return {
      name: $("af-name").value.trim(),
      country: $("af-country").value.trim().toUpperCase(),
      gpsRaw: gpsRaw,
      gps: parseGps(gpsRaw),
    };
  }

  // проверка дубля: тот же Name или GPS в радиусе DUP_RADIUS_M (сама редактируемая запись не в счёт)
  function checkDup() {
    const box = $("addrDup");
    box.textContent = "";
    box.hidden = true;
    const f = readForm();
    const n = norm(f.name);
    const hits = baseList().filter((a) => {
      if (editSource && a === editSource) return false;
      const g = addrGps(a);
      const sameName = n && norm(a.name) === n;
      const near = f.gps && g && distM(f.gps, g) <= DUP_RADIUS_M;
      return sameName || near;
    }).slice(0, DUP_MAX);
    if (!hits.length) return;
    box.hidden = false;
    box.appendChild(el("div", "addr-dup-title", "Похоже, это уже есть в базе:"));
    hits.forEach((a) => {
      const g = addrGps(a);
      const d = f.gps && g ? Math.round(distM(f.gps, g)) : null;
      const row = addressRow(a);
      const meta = row.querySelector(".addr-row-meta");
      if (d != null) meta.textContent = meta.textContent + " · " + d + " м от введённых координат";
      box.appendChild(row);
    });
  }

  function setErr(id, msg) {
    const e = document.querySelector('#addrForm .addr-err[data-for="' + id + '"]');
    if (e) e.textContent = msg || "";
  }

  function validate(f) {
    let ok = true;
    setErr("af-name", "");
    setErr("af-country", "");
    setErr("af-gps", "");
    if (!f.name) { setErr("af-name", "Введите Name"); ok = false; }
    if (!/^[A-Z]{2}$/.test(f.country)) { setErr("af-country", "Две латинские буквы, например LV"); ok = false; }
    if (!f.gps) { setErr("af-gps", "Координаты вида 51.48302, 4.72959"); ok = false; }
    return ok;
  }

  // ---------- подключение ----------
  $("addrQuery").addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(runSearch, SEARCH_DELAY_MS);
  });

  $("addrNewBtn").addEventListener("click", () => openForm("new", null));

  // v3.163: Ctrl+клик по полю таргета — вкладка «Адреса» с текстом поля и карточкой найденного адреса
  // v3.164: если в тексте ГПС — список адресов в радиусе 150 м (ближайшие сверху); иначе — поиск по названию
  window.addrOpenFor = (text) => {
    if (window.leftPanelOpen) window.leftPanelOpen("addr");
    const raw = String(text || "").trim();
    $("addrQuery").value = raw;
    const g = parseGps(raw);
    if (g) { nearbyByGps(g); return; }
    runSearch();
    const q = norm(raw);
    if (!q) return;
    const list = baseList();
    const hit = list.find((a) => norm(a.name) === q) || list.find((a) => matches(a, q));
    if (hit) showCard(hit);
  };

  function nearbyByGps(g) {
    const res = $("addrResults"), info = $("addrSearchInfo");
    res.textContent = "";
    const near = baseList()
      .map((a) => ({ a: a, d: addrGps(a) ? distM(g, addrGps(a)) : Infinity }))
      .filter((x) => x.d <= DUP_RADIUS_M)
      .sort((x, y) => x.d - y.d);
    if (!near.length) { info.textContent = "В радиусе " + DUP_RADIUS_M + " м по ГПС адресов в базе нет."; return; }
    info.textContent = "Рядом с ГПС (до " + DUP_RADIUS_M + " м): " + near.length;
    near.slice(0, SHOW_MAX).forEach((x) => {
      const r = addressRow(x.a);
      r.querySelector(".addr-row-meta").textContent = Math.round(x.d) + " м · " + describe(x.a);
      res.appendChild(r);
    });
  }

  // закрыть форму: вернуть поиск и карточку (карте после display:none нужен пересчёт размера)
  function closeForm() {
    const src = editSource;
    $("addrForm").hidden = true;
    $("lp-addr").classList.remove("addr-editing");
    editSource = null;
    if (src) showCard(src);   // v3.176: после правки в карточке — обычный вид карточки
    else if (cardMap) setTimeout(() => google.maps.event.trigger(cardMap, "resize"), 0);
  }
  $("addrCancelBtn").addEventListener("click", closeForm);

  ["af-name", "af-gps"].forEach((id) => $(id).addEventListener("input", checkDup));

  document.querySelectorAll("#addrForm .addr-input").forEach((i) => {
    i.addEventListener("input", () => setErr(i.id, ""));
  });

  // ---------- правка существующего адреса (v3.171) ----------
  const EDIT_FIELDS = { name: "af-name", alias: "af-alias", country: "af-country", gps: "af-gps", full: "af-full",
    open: "af-open", type: "af-type", client: "af-client", supplier: "af-supplier", notes: "af-notes" };

  function origValues(a) {
    return { name: a.name || "", alias: a.alias || "", country: a.country || "", gps: gpsText(addrGps(a)), full: a.full || "",
      open: a.open || "", type: a.type || "", client: a.client || "", supplier: a.supplier || "", notes: a.notes || "" };
  }

  // только изменённые поля: у адресов с пустым Country или нестандартным Type остальное сохраняется без придирок
  function changedFields(a) {
    const orig = origValues(a), out = {};
    Object.keys(EDIT_FIELDS).forEach((k) => {
      let v = $(EDIT_FIELDS[k]).value.trim();
      if (k === "country") v = v.toUpperCase();
      if (v !== String(orig[k]).trim()) out[k] = v;
    });
    return out;
  }

  function validateChanges(ch) {
    let ok = true;
    setErr("af-name", ""); setErr("af-country", ""); setErr("af-gps", "");
    if ("name" in ch && !ch.name) { setErr("af-name", "Введите Name"); ok = false; }
    if ("country" in ch && !/^[A-Z]{2}$/.test(ch.country)) { setErr("af-country", "Две латинские буквы, например LV"); ok = false; }
    if ("gps" in ch && !parseGps(ch.gps)) { setErr("af-gps", "Координаты вида 51.48302, 4.72959"); ok = false; }
    return ok;
  }

  // v3.458: новый адрес — POST /api/addresses/add; пустые необязательные поля не пишем
  function saveNew() {
    const msg = $("addrFormMsg"), btn = $("addrSubmitBtn");
    const fields = {};
    Object.keys(EDIT_FIELDS).forEach((k) => {
      let v = $(EDIT_FIELDS[k]).value.trim();
      if (k === "country") v = v.toUpperCase();
      if (v) fields[k] = v;
    });
    msg.textContent = "Сохраняем…";
    btn.disabled = true;
    fetch("/api/addresses/add", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fields: fields }),
    }).then((r) => r.json().then((j) => ({ ok: r.ok, j: j }))).then((res) => {
      btn.disabled = false;
      if (!res.ok) { msg.textContent = res.j && res.j.error ? res.j.error : "Не удалось сохранить"; return; }
      msg.textContent = "";
      closeForm();
      runSearch();
      $("addrSearchInfo").textContent = "Добавлено в таблицу";
    }).catch(() => {
      btn.disabled = false;
      msg.textContent = "Нет связи с сервером. Попробуйте ещё раз.";
    });
  }

  function saveEdit() {
    const a = editSource, msg = $("addrFormMsg"), btn = $("addrSubmitBtn");
    const ch = changedFields(a);
    if (!Object.keys(ch).length) { msg.textContent = "Ничего не изменено."; return; }
    if (!validateChanges(ch)) { msg.textContent = ""; return; }
    msg.textContent = "Сохраняем…";
    btn.disabled = true;
    fetch("/api/addresses/update", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ row: a.row, orig_name: a.name, changes: ch }),
    }).then((r) => r.json().then((j) => ({ ok: r.ok, j: j }))).then((res) => {
      btn.disabled = false;
      if (!res.ok) { msg.textContent = res.j && res.j.error ? res.j.error : "Не удалось сохранить"; return; }
      if (res.j.address) Object.assign(a, res.j.address);
      closeForm();
      runSearch();
      $("addrSearchInfo").textContent = res.j.address ? "Сохранено в таблицу" : "Сохранено в таблицу, обновите список адресов";
    }).catch(() => {
      btn.disabled = false;
      msg.textContent = "Нет связи с сервером. Попробуйте ещё раз.";
    });
  }

  $("addrForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const msg = $("addrFormMsg");
    if (editSource) { saveEdit(); return; }
    if (!validate(readForm())) { msg.textContent = ""; return; }
    saveNew();   // v3.458: новый адрес — строка в лист «Адреса»
  });

  // v3.165: ГПС в поле точки → Name ближайшего адреса из базы в радиусе 150 м. Срабатывает при уходе из поля и по Enter.
  // v3.166: все адреса в радиусе, по имени без повторов, ближайшие сверху
  function gpsCandidates(g) {
    const seen = new Set(), out = [];
    baseList().forEach((a) => {
      const ag = addrGps(a);
      if (!ag || !a.name || seen.has(a.name)) return;
      const d = distM(g, ag);
      if (d <= DUP_RADIUS_M) { seen.add(a.name); out.push({ a: a, d: d }); }
    });
    return out.sort((x, y) => x.d - y.d);
  }

  function applyPoint(inp, name) {
    inp.value = name;
    inp.dispatchEvent(new Event("input", { bubbles: true }));
    inp.dispatchEvent(new Event("change", { bubbles: true }));
  }

  // один адрес — подставляем сразу; несколько — выбор у поля (v3.166)
  // v3.272: координаты → адрес из базы (в 150 м) или объект Mapon в точке; ничего нет — поле не меняем
  function gpsSubstitute(inp) {
    const g = parseGps(inp.value);
    if (!g) return false;
    const list = gpsCandidates(g);
    if (list.length === 1) { applyPoint(inp, list[0].a.name); return true; }
    if (list.length > 1) { showGpsPick(inp, list); return true; }
    const typed = inp.value;
    fetch("/api/mapon-object-at?lat=" + encodeURIComponent(g.lat) + "&lng=" + encodeURIComponent(g.lng) + "&strict=1")
      .then((r) => r.json())
      .then((d) => { const o = d && d.object; if (o && o.name && inp.value === typed) applyPoint(inp, o.name); })
      .catch(() => {});
    return false;
  }

  let gpsPickEl = null;
  function closeGpsPick() {
    if (gpsPickEl) { gpsPickEl.remove(); gpsPickEl = null; }
  }

  function showGpsPick(inp, list) {
    closeGpsPick();
    const box = el("div", "gps-pick");
    box.appendChild(el("div", "gps-pick-head", "Рядом несколько адресов — выберите:"));
    list.slice(0, 8).forEach((x) => {
      const b = el("button", "gps-pick-row", null);
      b.type = "button";
      b.appendChild(el("span", "gps-pick-name", x.a.name));
      b.appendChild(el("span", "gps-pick-d", Math.round(x.d) + " м"));
      b.addEventListener("click", () => { closeGpsPick(); applyPoint(inp, x.a.name); });
      box.appendChild(b);
    });
    const r = inp.getBoundingClientRect();
    box.style.left = (r.left + window.scrollX) + "px";
    box.style.top = (r.bottom + window.scrollY + 4) + "px";
    box.style.minWidth = Math.max(r.width, 211) + "px";
    document.body.appendChild(box);
    gpsPickEl = box;
  }

  document.addEventListener("mousedown", (e) => {
    if (gpsPickEl && !gpsPickEl.contains(e.target)) closeGpsPick();
  }, true);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeGpsPick();
  }, true);
  const isPointInput = (t) => t && t.matches && t.matches('input[list="points-list"]');
  document.addEventListener("focusout", (e) => {
    if (isPointInput(e.target)) gpsSubstitute(e.target);
  }, true);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && isPointInput(e.target)) gpsSubstitute(e.target);
  }, true);

  // v3.164: Ctrl/Cmd+клик по любому полю ввода точки (таргет, From / To, From → To, Локатор) — «Адреса».
  // Поля таргета во Флоте обрабатывает app.js (там же строка трипа); здесь — все остальные.
  document.addEventListener("click", (e) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    const inp = e.target && e.target.closest && e.target.closest('input[list="points-list"]');
    if (!inp || inp.closest("#fleet-tbody")) return;
    e.preventDefault();
    window.addrOpenFor(inp.value);
  }, true);
})();
