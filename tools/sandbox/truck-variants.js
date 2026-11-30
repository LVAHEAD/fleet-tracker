/* Песочница Флота: «Грузовик» в попапе Tachograph — три варианта (30.11, //обс Владимира: информация о самом грузовике между плитками
   и строкой «Тахограф … · GPS … — сходится»). Наведите курсор на статус водителя в строке Флота — попап покажет блок.
   A — таблица «название / значение» (как в аппе, v3.409); B — плашки в строку; C — шкалы топлива и AdBlue + строка параметров.
   Данные — настоящие значения Mapon с 14 тягачей (30.11, номера не сохранены; подмешивает stub.js по номеру машины). AdBlue и вес прицепа Mapon по API не отдаёт — в макете их нет.
   Внизу слева переключатель варианта. Блок читается из того, что рисует аппа (.tp-truck), и перерисовывается под выбранный вариант. */
(function () {
  "use strict";
  var MODE = "A";
  var MODES = [["A", "A · таблица"], ["B", "B · плашки"], ["C", "C · шкалы"]];

  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }

  function read(box) {   // [{k, v, warn}] из таблицы аппы
    var ks = box.querySelectorAll(".tk"), vs = box.querySelectorAll(".tv"), out = [];
    for (var i = 0; i < ks.length; i++) out.push({ k: ks[i].textContent, v: vs[i].textContent, warn: vs[i].classList.contains("warn") });
    return out;
  }
  function pct(v) { var m = /(\d+)%/.exec(v); return m ? +m[1] : null; }

  function viewB(rows) {
    return '<b>Грузовик</b><div class="tkv-chips">' + rows.map(function (r) {
      return '<span class="tkv-chip' + (r.warn ? " warn" : "") + '"><i>' + esc(r.k) + "</i>" + esc(r.v) + "</span>";
    }).join("") + "</div>";
  }
  function bar(r) {
    var p = pct(r.v), w = p == null ? 0 : Math.max(2, Math.min(100, p));
    var cls = r.warn ? " warn" : "";
    return '<div class="tkv-g"><span class="tkv-gk">' + esc(r.k) + '</span><span class="tkv-bar"><u class="' + cls.trim() + '" style="width:' + w + '%"></u></span>' +
      '<span class="tkv-gv' + cls + '">' + esc(r.v) + "</span></div>";
  }
  function viewC(rows) {
    var gauges = rows.filter(function (r) { return /^(Топливо|AdBlue)$/.test(r.k); }), rest = rows.filter(function (r) { return !/^(Топливо|AdBlue)$/.test(r.k); });
    return "<b>Грузовик</b>" + gauges.map(bar).join("") + (rest.length ? '<div class="tkv-line">' + rest.map(function (r) {
      return '<span class="' + (r.warn ? "warn" : "") + '"><i>' + esc(r.k) + "</i> " + esc(r.v) + "</span>";
    }).join("") + "</div>" : "");
  }

  function apply(box) {
    if (box.getAttribute("data-v") === MODE) return;
    if (!box.__rows) box.__rows = read(box);
    if (!box.__orig) box.__orig = box.innerHTML;
    box.className = "tp-truck" + (MODE === "A" ? "" : " tkv-" + MODE.toLowerCase());
    box.innerHTML = MODE === "B" ? viewB(box.__rows) : MODE === "C" ? viewC(box.__rows) : box.__orig;
    box.setAttribute("data-v", MODE);
  }
  function scan() { Array.prototype.forEach.call(document.querySelectorAll(".tp-truck"), apply); }
  new MutationObserver(scan).observe(document.body, { childList: true, subtree: true });

  var bar_ = document.createElement("div");
  bar_.id = "tkv-bar";
  bar_.innerHTML = "<span>Грузовик в попапе:</span>" + MODES.map(function (m) {
    return '<button type="button" data-m="' + m[0] + '"' + (m[0] === MODE ? ' class="on"' : "") + ">" + m[1] + "</button>";
  }).join("") + "<small>наведите на статус водителя в строке</small>";
  bar_.addEventListener("click", function (e) {
    var b = e.target.closest("button[data-m]");
    if (!b) return;
    MODE = b.getAttribute("data-m");
    Array.prototype.forEach.call(bar_.querySelectorAll("button"), function (x) { x.classList.toggle("on", x === b); });
    Array.prototype.forEach.call(document.querySelectorAll(".tp-truck"), function (x) { x.removeAttribute("data-v"); });
    scan();
  });
  document.body.appendChild(bar_);
})();
