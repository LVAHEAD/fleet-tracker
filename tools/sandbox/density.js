/* Только песочница: плотность = CSS zoom на всю страницу (то же, что масштаб браузера 90–125 %; по умолчанию 100 — как боевая апп после v3.437) */
(function () {
  const bar = document.createElement("div");
  bar.id = "dn-bar";
  bar.innerHTML = "<span>Плотность</span>" + [90, 100, 110, 125].map((z) => `<button data-z="${z}">${z}%</button>`).join("");
  document.body.appendChild(bar);
  const set = (z) => {
    document.documentElement.style.zoom = z / 100;
    bar.querySelectorAll("button").forEach((b) => b.classList.toggle("on", +b.dataset.z === z));
  };
  bar.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) set(+b.dataset.z); });
  set(100);   // с v3.437 в аппе нет body zoom — по умолчанию 100 %
})();

/* Только песочница: собираем нижние панельки в одну ленту #sbx-bars (они создаются разными скриптами и не должны перекрываться) */
(function () {
  const IDS = ["dn-bar", "tkv-bar", "etv-bar", "cmp-bar", "sbx-bar", "sbx-bar2", "tip-bar", "tm-bar"];
  let box = null;
  function gather() {
    IDS.forEach((id) => {
      const el = document.getElementById(id);
      if (!el || (box && el.parentNode === box)) return;
      if (!box) { box = document.createElement("div"); box.id = "sbx-bars"; document.body.appendChild(box); }
      box.appendChild(el);
    });
  }
  gather();
  setTimeout(gather, 800); setTimeout(gather, 2500);
  try { new MutationObserver(gather).observe(document.body, { childList: true }); } catch (e) { /* без наблюдателя — только три прохода */ }
})();
