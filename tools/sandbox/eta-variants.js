/* Песочница: ⏱ верхний ряд «Расстояние / Сдвиг / Остаток» — как показать конец окна смены (20.12, //обс Владимира).
   Сейчас — вторая строка подписи «до отдыха 20:33» (это часы до конца окна, а не время на часах; ряд выше на строку).
   5 — четвёртая колонка «Окно до» (короткие подписи); 6 — полоска под полем (зелёное — вождение, серое — окно сверх него);
   7 — в ряду ничего, «окно до» остаётся в плашке источника (выделено); 8 — время конца окна серым внутри поля.
   Кнопки «Пример» открывают ⏱ с примером машины (данные выдуманы, расклад — ответ настоящего движка из eta-plan.json).
   Окно читается из того, что рисует аппа (#ec-lf-win: текст «до отдыха ЧЧ:ММ», подсказка «Окно смены до ЧЧ:ММ»). */
(function () {
  "use strict";
  var MODE = "0";
  var MODES = [["0", "как сейчас"], ["5", "5 · колонка «Окно до»"], ["6", "6 · полоска"], ["7", "7 · только в плашке"], ["8", "8 · в поле"]];
  var WD = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
  var $ = function (s) { return document.querySelector(s); };
  var hm = function (h) { var m = Math.round(h * 60); return Math.floor(m / 60) + ":" + String(m % 60).padStart(2, "0"); };

  function win() {   // {h, end: "10:10 пн", left} или null
    var w = $("#ec-lf-win");
    if (!w || !w.textContent) return null;
    var m = /(\d+):(\d\d)/.exec(w.textContent), t = /(\d\d:\d\d)/.exec(w.title || "");
    if (!m || !t) return null;
    var h = +m[1] + m[2] / 60, e = new Date(Date.now() + h * 3600e3), d = e.toDateString() !== new Date().toDateString();
    var lf = /(\d+):(\d\d)/.exec(($("#ec-lf-n") || {}).value || "");
    return { h: h, end: t[1] + (d ? " " + WD[e.getDay()] : ""), left: lf ? +lf[1] + lf[2] / 60 : 0 };
  }
  function put(host, cls, html, before) {   // создать / обновить свой элемент, не трогая аппу лишний раз
    var el = host.querySelector(":scope > ." + cls);
    if (html == null) { if (el) el.remove(); return; }
    if (!el) { el = document.createElement("div"); el.className = cls; before ? host.insertBefore(el, before) : host.appendChild(el); }
    if (el.innerHTML !== html) el.innerHTML = html;
  }
  function render() {
    var three = $(".ec-three");
    document.body.classList.remove("etv-5", "etv-6", "etv-7", "etv-8");
    if (MODE !== "0") document.body.classList.add("etv-" + MODE);
    if (!three) return;
    var w = win(), c3 = three.children[2], ln = c3 && c3.querySelector(".ec-ln"), hmw = ln && ln.querySelector(".ec-hmw");
    put(three, "etv-c5", MODE === "5" ? '<div class="ec-lb"><span title="' + (w ? "Ещё " + hm(w.h) + " до начала суточного отдыха" : "") + '">Окно до</span></div><div class="etv-v">' + (w ? w.end : "—") + "</div>" : null);
    if (c3) put(c3, "etv-bar", MODE === "6" && w ? '<span style="flex:' + Math.min(w.left, w.h).toFixed(2) + '"></span><i style="flex:' + Math.max(0, w.h - w.left).toFixed(2) + '"></i>' : null);
    var b = c3 && c3.querySelector(":scope > .etv-bar");
    if (b) b.title = "Вождение " + hm(w.left) + " · окно смены до " + w.end + " (ещё " + hm(w.h) + ")";
    if (hmw) { put(hmw, "etv-in", MODE === "8" && w ? "окно " + w.end.split(" ")[0] : null, hmw.querySelector(".ec-spin")); var i = hmw.querySelector(".etv-in"); if (i) i.title = "Окно смены до " + w.end + " (ещё " + hm(w.h) + ")"; }
    var src = $(".ec-src");
    if (src) {
      var has = src.querySelector("b.etv-hl");
      if (MODE === "7" && !has) src.innerHTML = src.innerHTML.replace(/окно до \d\d:\d\d/, '<b class="etv-hl">$&</b>');
      if (MODE !== "7" && has) has.outerHTML = has.textContent;
    }
  }
  var q = false;
  new MutationObserver(function () { if (!q) { q = true; requestAnimationFrame(function () { q = false; render(); }); } })
    .observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["title", "hidden"] });

  function seed(team) {   // выдуманная машина: экипаж — окно 21 ч, смена только началась; соло — 7 ч смены позади, окно кончится раньше остатка
    var n = Math.floor(Date.now() / 1000);
    return team
      ? { team: true, left_h: 18, used_h: 0.5, start_ts: n - 1800, end_ts: n - 1800 + 21 * 3600, driven_h: 0.2, shift_src: "tacho", stand_h: 0, rest_h: 0 }
      : { team: false, left_h: 9, used_h: 7, start_ts: n - 7 * 3600, end_ts: n + 6 * 3600, driven_h: 4.5, shorts: 1, week_left_h: 37, shift_src: "tacho", stand_h: 0, rest_h: 0 };
  }
  window.__etvDemo = function (team) {
    if (!window.etaCalc) return;
    window.etaCalc.openWith({ unit: team ? "ЭКИПАЖ-1" : "СОЛО-1", point: team ? "Bama Nyland" : "KESKO KV2", km: team ? 1519 : 640, seed: seed(team) });
  };

  var bar = document.createElement("div");
  bar.id = "etv-bar";
  bar.innerHTML = "<span>⏱ верхний ряд:</span>" + MODES.map(function (m) {
    return '<button type="button" data-m="' + m[0] + '"' + (m[0] === MODE ? ' class="on"' : "") + ">" + m[1] + "</button>";
  }).join("") + '<span class="etv-sep">пример:</span><button type="button" data-demo="1">экипаж</button><button type="button" data-demo="0">соло</button>';
  bar.addEventListener("click", function (e) {
    var d = e.target.closest("button[data-demo]");
    if (d) { window.__etvDemo(d.getAttribute("data-demo") === "1"); return; }
    var b = e.target.closest("button[data-m]");
    if (!b) return;
    MODE = b.getAttribute("data-m");
    Array.prototype.forEach.call(bar.querySelectorAll("button[data-m]"), function (x) { x.classList.toggle("on", x === b); });
    render();
  });
  document.body.appendChild(bar);
})();
