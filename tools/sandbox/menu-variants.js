/* Только песочница (26.12, //диз): переключатель верхнего меню «сейчас / A / B / C». Меню настоящее, меняется только вид. */
(function () {
  "use strict";
  const nav = document.querySelector(".main-tabs"), h1 = document.querySelector(".topbar h1");
  if (!nav || !h1) return;
  const top = h1.parentNode, meta = document.createElement("span");
  meta.className = "tm-meta";
  const ver = h1.querySelector(".title-version"), user = h1.querySelector(".title-user");
  for (const n of [...h1.childNodes]) if (n.nodeType === 3 && /Tracker/.test(n.data)) { const s = document.createElement("span"); s.innerHTML = 'Fleet ETA<span class="tm-long"> Tracker</span> '; n.replaceWith(s); }
  if (user) { const m = user.textContent.replace("👤", "").trim(); user.innerHTML = '👤<span class="tm-mail"> </span>'; user.lastChild.append(m); user.title = m; }
  const FIT = ["tm-1", "tm-2", "tm-3", "tm-4"];
  // второй монитор (1536): страница под боковую панель не сужается — меню заканчиваем у края панели
  function under() {
    nav.style.paddingRight = nav.style.paddingLeft = "";
    if (!document.body.classList.contains("tm")) return;
    const n = nav.getBoundingClientRect();
    for (const el of document.querySelectorAll(".ec-panel, .nb-panel, .bp-panel, .map-panel, .left-panel")) {
      const cs = getComputedStyle(el), w = el.offsetWidth;
      if (cs.display === "none" || cs.visibility === "hidden" || !w) continue;
      const left = el.classList.contains("left-panel");
      if (left ? document.body.classList.contains("left-open") : ["calc-open", "nb-open", "bell-open", "map-open"].some((c, i) => document.body.classList.contains(c) && el.matches([".ec-panel", ".nb-panel", ".bp-panel", ".map-panel"][i]))) {
        if (left && w > n.left) nav.style.paddingLeft = w - n.left + 12 + "px";
        if (!left && innerWidth - w < n.right) nav.style.paddingRight = n.right - (innerWidth - w) + 12 + "px";
      }
    }
  }
  // по одному шагу ужимаем, пока строка не поместится
  function fit() {
    under();
    document.body.classList.remove(...FIT);
    if (document.body.classList.contains("tm")) for (const c of FIT) { if (meta.getBoundingClientRect().right <= nav.getBoundingClientRect().right - (parseFloat(nav.style.paddingRight) || 0) + 1) break; document.body.classList.add(c); }
    document.documentElement.style.setProperty("--tabs-h", nav.offsetHeight + "px");
  }
  function set(v) {
    const on = v !== "0";
    document.body.classList.remove("tm-A", "tm-B", "tm-C");
    document.body.classList.toggle("tm", on);
    if (on) {
      document.body.classList.add("tm-" + v);
      nav.prepend(h1); nav.append(meta);
      [ver, user].forEach((x) => x && meta.append(x));
    } else { top.prepend(h1); meta.remove(); [user, ver].forEach((x) => x && h1.firstElementChild.after(x)); }
    bar.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.v === v));
    fit();
  }
  const bar = document.createElement("div");
  bar.id = "tm-bar";
  bar.innerHTML = "<span>Верхнее меню</span>" + [["0", "сейчас"], ["A", "A · светлая полоса"], ["B", "B · подчёркивание"], ["C", "C · синяя шапка"]].map(([v, t]) => `<button data-v="${v}">${t}</button>`).join("");
  bar.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) set(b.dataset.v); });
  document.body.appendChild(bar);
  let w = 0;
  new ResizeObserver(() => { if (nav.clientWidth !== w) { w = nav.clientWidth; fit(); } }).observe(nav);
  new MutationObserver(() => setTimeout(fit, 0)).observe(h1, { childList: true, subtree: true, characterData: true });
  new MutationObserver((l) => { if (l.some((m) => (m.oldValue || "").replace(/ ?\btm\S*/g, "").trim() !== document.body.className.replace(/ ?\btm\S*/g, "").trim())) setTimeout(fit, 0); }).observe(document.body, { attributes: true, attributeFilter: ["class"], attributeOldValue: true });
  window.addEventListener("resize", () => setTimeout(fit, 0));
  set("C");
  setTimeout(() => { const d = document.querySelector('#sbx-bar button[data-m="off"]'); if (d) d.click(); fit(); }, 900);   // «Дневник» по умолчанию выключен
})();
