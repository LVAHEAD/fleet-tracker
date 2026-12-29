/*
Fleet ETA Tracker — общий конфиг и стиль карт Google (v3.50).
MapsCommon.make(элемент, настройки) создаёт карту с общими настройками: старт (центр Европы, зум 4), кнопки + / − справа
сверху, без значков Google и Street View, точки интересов Google видны (v3.52), подписи транспорта скрыты,
цифра зума и зум колесом без Ctrl (ZoomBadge). Настройки карты переопределяют общие.
MapsCommon.ZOOM — пороги зума для слоя машин: cluster — ниже склеиваем, num — с него плашки номеров.
v3.353: «Сат» / «Карта» — свой переключатель слева сверху вместо родного «Map ▾».
v3.51: MapsCommon.refreshBtn(map, onClick) — ↻ «Обновить позиции машин» справа сверху (над + / −) на всех картах;
onClick может вернуть Promise — пока он идёт, кнопка неактивна. Возвращает кнопку (hidden — спрятать).
*/
(function () {
  const ZOOM = { cluster: 9, num: 6 };
  const STYLES = [
    { featureType: "transit", elementType: "labels", stylers: [{ visibility: "off" }] },
  ];
  // колесо мыши зумит карту без Ctrl на всём, кроме телефонов и планшетов (ZoomBadge.desktop — по User-Agent; zoom-badge.js грузится раньше)
  const WHEEL = !!(window.ZoomBadge && window.ZoomBadge.desktop());
  function make(el, opts) {
    const map = new google.maps.Map(el, Object.assign({
      gestureHandling: WHEEL ? "greedy" : "auto",
      scrollwheel: WHEEL,
      center: { lat: 50.5, lng: 10.0 },   // примерно центр Европы
      zoom: 4,
      clickableIcons: false,
      streetViewControl: false,
      styles: STYLES,
      zoomControl: false,     // v3.93: свои кнопки + / − (zoomBtns), одного размера с ↻ и 🏭
      mapTypeControl: false,  // v3.353: вместо родного «Map ▾» (v3.92) — своя кнопка «Сат» / «Карта» (mapTypeBtn)
      cameraControl: false,   // родная «крестовина» Google занимала угол у ↻ — не нужна ни на одной карте
      fullscreenControl: false,   // своя ⛶ в общем стиле (fullBtn)
    }, opts || {}));
    // все карты одинаково: ⛶ над + / − (на мини-картах без кнопок Google — не нужна), «зум» и «Сат» — одной строкой слева внизу
    const row = document.createElement("div");
    row.className = "mc-row";
    if (!(opts && opts.disableDefaultUI)) fullBtn(map);
    map.controls[google.maps.ControlPosition.LEFT_BOTTOM].push(row);
    zoomBtns(map);
    if (!(opts && opts.noTraffic)) trafficBtn(map);   // v3.95: «Пр» — слой пробок (вкл / выкл); v3.176: opts.noTraffic — без неё (карта в «Адресах»)
    if (window.ZoomBadge) window.ZoomBadge.attach(map, row);
    mapTypeBtn(map, row);
    return map;
  }
  // v3.353: «Сат» / «Карта» слева сверху одной кнопкой: на карте — «Сат» (клик → спутник), на спутнике — «Карта»; стиль «Синий Кальк»
  function mapTypeBtn(map, row) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "mc-mt";
    const sync = () => {
      const sat = map.getMapTypeId() === "satellite";
      b.textContent = sat ? "Карта" : "Сат";
      b.title = sat ? "Показать обычную карту" : "Показать спутник";
      b.setAttribute("aria-label", b.title);
    };
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      map.setMapTypeId(map.getMapTypeId() === "satellite" ? "roadmap" : "satellite");
    });
    map.addListener("maptypeid_changed", sync);
    sync();
    row.appendChild(b);
    return b;
  }
  // ⛶ в том же стиле вместо родной кнопки Google; где полноэкранный режим недоступен (iPhone) — не показываем
  function fullBtn(map) {
    if (!document.fullscreenEnabled) return;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "mc-fs";
    b.title = "Карта на весь экран";
    b.setAttribute("aria-label", b.title);
    b.textContent = "⛶";
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      if (document.fullscreenElement) document.exitFullscreen();
      else map.getDiv().requestFullscreen();
    });
    map.controls[google.maps.ControlPosition.RIGHT_TOP].push(b);
  }
  // v3.93: + / − справа сверху, 30 px, стиль калькулятора (белая кнопка, тонкая рамка, синий значок)
  function zoomBtns(map) {
    const box = document.createElement("div");
    box.className = "mc-zoom";
    [["+", 1, "Приблизить"], ["−", -1, "Отдалить"]].forEach(([sign, d, title]) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "mc-zb";
      b.title = title;
      b.setAttribute("aria-label", title);
      b.textContent = sign;
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        const z = map.getZoom();
        if (z == null) return;
        map.setZoom(Math.max(0, Math.min(21, z + d)));
      });
      box.appendChild(b);
    });
    map.controls[google.maps.ControlPosition.RIGHT_TOP].push(box);
    return box;
  }
  // v3.95: «Пр» под + / − — слой пробок Google (только отображение, расчёт ETA не трогаем); стиль калькулятора, включённое — синее
  function trafficBtn(map) {
    const layer = new google.maps.TrafficLayer();
    const b = document.createElement("button");
    b.type = "button";
    b.className = "mc-tr";
    b.title = "Пробки";
    b.setAttribute("aria-label", "Пробки");
    b.textContent = "Пр";
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      const on = !b.classList.contains("on");
      b.classList.toggle("on", on);
      layer.setMap(on ? map : null);
    });
    map.controls[google.maps.ControlPosition.RIGHT_TOP].push(b);
    return b;
  }
  function refreshBtn(map, onClick) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "mc-rf";
    b.title = "Обновить позиции машин (Mapon)";
    b.textContent = "↻";
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      if (b.disabled) return;
      b.disabled = true;
      Promise.resolve(onClick && onClick()).catch(() => {}).then(() => { b.disabled = false; });
    });
    map.controls[google.maps.ControlPosition.RIGHT_BOTTOM].push(b);   // ↻ — справа снизу, отдельно от + / −
    return b;
  }
  window.MapsCommon = { make, ZOOM, refreshBtn };
})();
