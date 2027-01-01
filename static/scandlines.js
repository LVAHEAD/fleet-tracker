// «⛴ Scandlines» под референсом (пока только у VL): открывает Cargo Web с данными трипа (расширение tools/scandlines-ext
// заполняет форму), «✓ Заказан» — общая отметка row.sc. Book now нажимает диспетчер. Грузится после app.js.
(function () {
  const ROUTES = [["10", "Puttgarden-Rødby + Helsingør-Helsingborg"], ["8", "Rostock-Gedser + Helsingør-Helsingborg"],
    ["2", "Puttgarden-Rødby"], ["4", "Rostock-Gedser"]];
  const NORD = /^(SE|NO|DK)/;
  const FORM = "https://cargoweb.scandlines.com/bookingView/BookingCreate#fetat";
  let pop = null, timer = null, obs = null;

  const allowed = () => typeof fleetMe === "function" && dispTag(fleetMe()) === "VL";
  const pad = (n) => String(n).padStart(2, "0");
  const dm = (iso) => iso.slice(8, 10) + "." + iso.slice(5, 7);
  const plate = (s) => String(s || "").trim().replace("-", " ");

  // дата точки ① + 3 дня; без даты — сегодня + 3
  function sailDate(row) {
    let w = null;
    try { w = parseDeliveryWindow(String(row.delivery || "")); } catch (e) { /* без даты */ }
    const d = new Date((w && (w.start || w.end)) || Date.now());
    d.setDate(d.getDate() + 3);
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  }

  function tripOf(tr) {
    const row = rows.find((r) => String(r.id) === tr.dataset.id);
    if (!row || !String(row.unit || "").trim()) return null;
    const nord = [...tr.querySelectorAll(".target-wrap .cc-badge")].some((c) => NORD.test(c.textContent.trim()));
    if (!nord && !row.sc) return null;
    const st = tr.querySelector(".status-cell");
    const text = st ? st.textContent : "";
    const seen = /🔗\s*([A-Z]-?\d{3}[A-Z])/.exec(text);
    return { row, trailer: row.trailer || (seen ? seen[1] : ""), drivers: text.includes("👤") ? "1" : "2" };
  }

  function draw() {
    obs.disconnect();
    for (const tr of document.querySelectorAll("#fleet-tbody tr[data-id]")) {
      const cell = tr.querySelector(".ref-cell");
      if (!cell) continue;
      const t = allowed() ? tripOf(tr) : null;
      let b = cell.querySelector(".sc-btn");
      if (!t) { if (b) b.remove(); continue; }
      if (!b) {
        b = document.createElement("button");
        b.type = "button";
        b.className = "sc-btn";
        cell.appendChild(b);
      }
      const sc = t.row.sc;
      b.classList.toggle("ok", !!sc);
      b.textContent = sc ? "✓ " + (sc.nr || dm(sc.date)) : "⛴ " + dm(sailDate(t.row));
      b.title = sc ? "Scandlines: заказан" + (sc.nr ? ", бронь " + sc.nr : "") + ", дата " + dm(sc.date) : "Scandlines: открыть заполненную форму заказа";
    }
    obs.observe(document.getElementById("fleet-tbody"), { childList: true, subtree: true });
  }

  function close() { if (pop) { pop.remove(); pop = null; } }

  function open(at, html) {
    close();
    pop = document.createElement("div");
    pop.className = "sc-pop";
    pop.innerHTML = html;
    document.body.appendChild(pop);
    const r = at.getBoundingClientRect();
    pop.style.left = Math.max(8, Math.min(r.left, innerWidth - pop.offsetWidth - 8)) + "px";
    pop.style.top = Math.max(8, Math.min(r.bottom + 6, innerHeight - pop.offsetHeight - 8)) + "px";
  }

  function seg(name, list, cur) {
    return list.map(([v, label]) => `<button type="button" data-g="${name}" data-v="${v}" class="${v === cur ? "on" : ""}">${label}</button>`).join(" ");
  }

  const nrInput = (v) => `<input type="text" class="sc-nr" maxlength="20" placeholder="Booking nr. (S27…)" value="${escapeHtml(v || "")}">`;

  function card(tr, btn) {
    const t = tripOf(tr);
    if (!t) return;
    const row = t.row;
    if (row.sc) {
      open(btn, `<b>Scandlines · ${escapeHtml(row.unit)} · заказан</b><div>Дата ${dm(row.sc.date)}</div><div>${nrInput(row.sc.nr)}</div>
        <div><button type="button" class="on" data-a="save">Сохранить</button> <button type="button" data-a="unmark">Снять отметку</button> <button type="button" data-a="close">Закрыть</button></div>
        <div>Снятие отметки бронь в Scandlines не отменяет.</div>`);
    } else {
      open(btn, `<b>Scandlines · ${escapeHtml(row.unit)}${t.trailer ? " / " + escapeHtml(t.trailer) : ""}</b>
        <div>Маршрут<br><select class="sc-route">${ROUTES.map(([v, n]) => `<option value="${v}">${n}</option>`).join("")}</select></div>
        <div>Дата <input type="date" class="sc-date" value="${sailDate(row)}"> · Open ticket</div>
        <div>Водители ${seg("drivers", [["1", "1"], ["2", "2"]], t.drivers)}</div>
        <div>${seg("load", [["loaded", "Loaded"], ["empty", "Empty"]], "loaded")}</div>
        <div><button type="button" class="on" data-a="go">Открыть Cargo Web</button> <button type="button" data-a="close">Закрыть</button></div>
        <div>${nrInput("")} <button type="button" data-a="mark">Уже заказан</button></div>`);
    }
    pop.dataset.id = tr.dataset.id;
    pop.dataset.trailer = t.trailer;
    pop.dataset.date = row.sc ? row.sc.date : "";
  }

  function act(b) {
    const id = Number(pop.dataset.id);
    const row = rows.find((r) => r.id === id);
    if (b.dataset.g) {
      for (const x of b.parentNode.querySelectorAll("button")) x.classList.toggle("on", x === b);
      return;
    }
    if (!row || b.dataset.a === "close") return close();
    if (b.dataset.a === "unmark") { setRowField(id, "sc", null); close(); return draw(); }
    const field = pop.querySelector(".sc-nr");
    const nr = field ? field.value.replace(/\s+/g, "").toUpperCase() : "";
    if (b.dataset.a === "save") { setRowField(id, "sc", { ...row.sc, nr }); close(); return draw(); }
    if (b.dataset.a === "mark") {
      const picked = pop.querySelector(".sc-date");
      setRowField(id, "sc", { nr, date: (picked && picked.value) || pop.dataset.date || sailDate(row), by: dispTag(fleetMe()), at: Date.now() });
      close();
      return draw();
    }
    const val = (g) => pop.querySelector(`[data-g="${g}"].on`).dataset.v;
    const date = pop.querySelector(".sc-date").value || sailDate(row);
    const q = new URLSearchParams({ route: pop.querySelector(".sc-route").value, date, truck: plate(row.unit),
      trailer: plate(pop.dataset.trailer), drivers: val("drivers"), load: val("load") });
    window.open(FORM + "&" + q.toString().replace(/\+/g, "%20"), "_blank", "noopener");
    pop.dataset.date = date;
    pop.innerHTML = `<div>После Book now отметьте паром:</div>
      <div>${nrInput("")}</div>
      <div><button type="button" class="on" data-a="mark">✓ Заказан</button> <button type="button" data-a="close">Ещё нет</button></div>`;
  }

  // перехват раньше обработчиков строки и боковых панелей
  addEventListener("click", (e) => {
    const btn = e.target.closest && e.target.closest(".sc-btn");
    const inPop = pop && pop.contains(e.target);
    if (!btn && !inPop) return close();
    e.stopPropagation();
    if (btn) return card(btn.closest("tr"), btn);
    const b = e.target.closest("button");
    if (b) act(b);
  }, true);
  addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });

  obs = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(draw, 200); });
  draw();
  setTimeout(draw, 3000);   // вход и лист «Диспетчеры» приходят позже
})();
