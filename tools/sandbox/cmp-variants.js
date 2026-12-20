/* Песочница: ⏱ компактнее по высоте (20.12, следующий шаг после верхнего ряда).
   A «Состав / Отдых»: кнопка «🌙 отдых» — в строку «Состав» справа; у экипажа «отдых всегда 9 ч» — в ту же строку (вместо 3 строк — 1),
     у соло остаётся строка «Отдых» с 9 / 11 и 9-к. Форма отдыха (после клика по кнопке) — как была, своей строкой.
   B «Подсказка и легенда»: подсказка под «Шкала» — в значок ⓘ (наведение), легенда — свёрнута под ссылкой «легенда».
   Переключатели — в нижней ленте. Высота панели от полей до карты — справа в ленте (px). */
(function () {
  "use strict";
  var A = true, B = true;
  var $ = function (s) { return document.querySelector(s); };

  function ensure() {
    var p = $(".ec-body") || $(".ec-panel");
    if (!p) return;
    var btn = $(".ec-rn-btn"), rl = $(".ec-g2 .ec-rl"), home = $(".ec-restnow");
    if (btn && rl && home) {
      if (A && btn.parentNode !== rl) rl.appendChild(btn);
      if (!A && btn.parentNode !== home) home.insertBefore(btn, home.firstChild);
    }
    if (rl && !rl.querySelector(".cmp-t9")) { var t = document.createElement("span"); t.className = "cmp-t9 ec-mut2"; t.textContent = "· отдых всегда 9 ч"; rl.insertBefore(t, rl.querySelector(".ec-wk")); }
    var h = $(".ec-strip") && $(".ec-strip").parentNode.querySelector(".ec-h"), note = h && h.parentNode.querySelector(".ec-note");
    if (h && note && !h.querySelector(".cmp-i")) {
      var box = document.createElement("span"); box.className = "cmp-hd";
      box.innerHTML = '<span class="cmp-i" tabindex="0">ⓘ</span><a href="#" class="cmp-lg">легенда ▸</a>';
      box.querySelector(".cmp-i").title = note.textContent;
      box.querySelector(".cmp-lg").addEventListener("click", function (e) { e.preventDefault(); document.body.classList.toggle("cmp-legopen"); this.textContent = document.body.classList.contains("cmp-legopen") ? "легенда ▾" : "легенда ▸"; });
      h.insertBefore(box, h.querySelector(".ec-rst"));
    }
    document.body.classList.toggle("cmpA", A);
    document.body.classList.toggle("cmpB", B);
    measure();
  }
  function measure() {
    var a = $(".ec-three"), m = $(".ec-msec"), o = bar.querySelector(".cmp-h");
    if (a && m && o) o.textContent = "до карты " + Math.round(m.getBoundingClientRect().top - a.getBoundingClientRect().top) + " px";
  }
  var q = false;
  new MutationObserver(function () { if (!q) { q = true; requestAnimationFrame(function () { q = false; ensure(); }); } })
    .observe(document.body, { childList: true, subtree: true });

  var bar = document.createElement("div");
  bar.id = "cmp-bar";
  bar.innerHTML = '<span>⏱ компактно:</span><button type="button" data-k="A" class="on">A · состав / отдых</button><button type="button" data-k="B" class="on">B · подсказка и легенда</button><span class="cmp-h"></span>';
  bar.addEventListener("click", function (e) {
    var b = e.target.closest("button[data-k]");
    if (!b) return;
    if (b.dataset.k === "A") A = !A; else B = !B;
    b.classList.toggle("on", b.dataset.k === "A" ? A : B);
    ensure();
  });
  document.body.appendChild(bar);
})();
