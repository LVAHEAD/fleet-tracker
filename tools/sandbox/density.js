/* Только песочница: плотность = CSS zoom на всю страницу (то же, что масштаб браузера 90 / 85 / 80%) */
(function () {
  const bar = document.createElement("div");
  bar.id = "dn-bar";
  bar.innerHTML = "<span>Плотность</span>" + [100, 90, 85, 80].map((z) => `<button data-z="${z}">${z}%</button>`).join("");
  document.body.appendChild(bar);
  const set = (z) => {
    document.documentElement.style.zoom = z / 100;
    bar.querySelectorAll("button").forEach((b) => b.classList.toggle("on", +b.dataset.z === z));
  };
  bar.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) set(+b.dataset.z); });
  set(90);
})();
