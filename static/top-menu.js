// v3.506: верхнее меню — синяя шапка одной строкой: название, разделы, инструменты, версия и почта (от 1100 px; уже — как раньше).
// Подключается сразу после <nav>, чтобы страница не перестраивалась на глазах. Тесно — ужимаем по шагам tm-1 … tm-9.
(function () {
  "use strict";
  const nav = document.querySelector(".main-tabs"), h1 = document.getElementById("app-title");
  if (!nav || !h1) return;
  const top = h1.parentNode, wide = window.matchMedia("(min-width: 1100px)"), body = document.body;
  const ver = h1.querySelector(".title-version"), user = h1.querySelector(".title-user"), hint = document.getElementById("disp-hint");
  const meta = document.createElement("span");
  meta.className = "tm-meta";
  const STEPS = ["tm-1", "tm-2", "tm-3", "tm-4", "tm-5", "tm-6", "tm-7", "tm-8", "tm-9"];
  const PANELS = { "calc-open": ".ec-panel", "nb-open": ".nb-panel", "bell-open": ".bp-panel", "map-open": ".map-panel", "left-open": ".left-panel" };

  // ноутбук: панель ложится поверх страницы — меню заканчиваем у её края
  function under() {
    nav.style.paddingLeft = nav.style.paddingRight = "";
    const n = nav.getBoundingClientRect();
    for (const cls in PANELS) {
      const el = body.classList.contains(cls) && document.querySelector(PANELS[cls]);
      const w = el ? el.offsetWidth : 0;
      if (!w) continue;
      if (cls === "left-open") { if (w > n.left) nav.style.paddingLeft = w - n.left + 12 + "px"; }
      else if (innerWidth - w < n.right) nav.style.paddingRight = n.right - (innerWidth - w) + 12 + "px";
    }
  }
  function fit() {
    body.classList.remove(...STEPS);
    if (body.classList.contains("tm")) {
      under();
      const end = nav.getBoundingClientRect().right - (parseFloat(nav.style.paddingRight) || 0) + 1;
      // открыта правая панель — вторую строку (tm-9) из-за G и € не делаем: пусть уходят под панель, пока кнопки перед ними помещаются
      const covered = ["calc-open", "nb-open", "bell-open", "map-open"].some((c) => body.classList.contains(c));
      const chg = covered && document.getElementById("chgClearAllBtn");
      for (const c of STEPS) {
        if (meta.getBoundingClientRect().right <= end || (c === "tm-9" && chg && chg.getBoundingClientRect().right <= end)) break;
        body.classList.add(c);
      }
    }
    document.documentElement.style.setProperty("--tabs-h", nav.offsetHeight + "px");
  }
  function place() {
    const on = wide.matches;
    if (on !== body.classList.contains("tm")) {
      body.classList.toggle("tm", on);
      if (on) {
        nav.prepend(h1); nav.append(meta); meta.append(...[ver, user].filter(Boolean));
        if (hint) nav.after(hint);
      } else {
        nav.style.paddingLeft = nav.style.paddingRight = "";
        top.prepend(h1); h1.querySelector(".tm-long").after(...[ver, user].filter(Boolean)); meta.remove();
        if (hint) h1.after(hint);
      }
    }
    fit();
  }
  place();
  wide.addEventListener("change", place);
  window.addEventListener("resize", fit);
  let w = nav.clientWidth;
  if (window.ResizeObserver) new ResizeObserver(() => { if (nav.clientWidth !== w) { w = nav.clientWidth; fit(); } }).observe(nav);
  // боковая панель открылась / закрылась; в шапке сменились ☁, «кто в аппе», счётчик
  const bare = (s) => String(s || "").split(/\s+/).filter((c) => c && !/^tm(-\d)?$/.test(c)).sort().join(" ");
  new MutationObserver((l) => { if (l.some((m) => bare(m.oldValue) !== bare(body.className))) fit(); }).observe(body, { attributes: true, attributeFilter: ["class"], attributeOldValue: true });
  new MutationObserver(fit).observe(nav, { childList: true, subtree: true, characterData: true });
})();
