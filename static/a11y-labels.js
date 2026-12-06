/* v3.448: кнопкам-значкам без текста — aria-label из title (читалки экрана); пересчёт с паузой при изменении страницы */
(function () {
  "use strict";
  var timer = null;
  function label() {
    timer = null;
    var list = document.querySelectorAll("button[title]:not([aria-label]), [role=button][title]:not([aria-label])");
    for (var i = 0; i < list.length; i++) {
      var t = list[i].getAttribute("title");
      if (t) list[i].setAttribute("aria-label", t);
    }
  }
  function schedule() { if (!timer) timer = setTimeout(label, 400); }
  function start() {
    label();
    try { new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true }); } catch (e) { /* без наблюдателя — только первый проход */ }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
