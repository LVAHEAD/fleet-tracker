// Заполняет «New Booking» данными из ссылки #fetat&route=…&date=ГГГГ-ММ-ДД&truck=…&trailer=…&drivers=…&load=loaded|empty
// Галочку про опасный груз не ставит и Book now не нажимает — это делает диспетчер.
(() => {
  const KEY = "fetat", TTL = 10 * 60 * 1000;   // данные ждут входа в портал не дольше 10 минут
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July",
    "August", "September", "October", "November", "December"];
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const shown = e => e.getClientRects().length > 0;

  async function until(fn, ms = 10000) {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) {
      const v = fn();
      if (v) return v;
    }
    return null;
  }

  // первое видимое поле после подписи
  function field(name) {
    const all = [...document.querySelectorAll("label, input, select")];
    for (let i = 0; i < all.length; i++) {
      const l = all[i];
      if (l.tagName !== "LABEL" || l.textContent.replace("*", "").trim() !== name) continue;
      const f = all.slice(i + 1).find(e => e.tagName !== "LABEL" && e.type !== "checkbox" && shown(e));
      if (f) return f;
    }
    return null;
  }

  function fire(el, types) {
    types.forEach(t => el.dispatchEvent(new Event(t, { bubbles: true })));
  }

  async function type(name, value) {
    const el = await until(() => { const f = field(name); return f && !f.disabled && f; });
    if (!el) return false;
    el.value = value;
    fire(el, ["input", "change", "blur"]);
    return true;
  }

  async function choose(name, test) {
    const hit = await until(() => {
      const s = field(name);
      const i = s && !s.disabled ? [...s.options].findIndex(test) : -1;
      return i >= 0 && [s, i];
    });
    if (!hit) return false;
    hit[0].selectedIndex = hit[1];
    fire(hit[0], ["input", "change"]);
    return true;
  }

  // дата — только через календарь: поле само ввод не принимает
  async function pickDate(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    const input = await until(() => field("Date"));
    if (!input) return false;
    const all = [...document.querySelectorAll("input, button")];
    const opener = all.slice(all.indexOf(input) + 1).find(e => e.tagName === "BUTTON" && shown(e));
    const title = () => [...document.querySelectorAll("button")]
      .find(b => shown(b) && /^[A-Z][a-z]+ \d{4}$/.test(b.textContent.trim()));
    if (!title()) opener && opener.click();
    for (let step = 0; step < 24; step++) {
      const t = await until(title, 3000);
      if (!t) return false;
      const [mon, year] = t.textContent.trim().split(" ");
      const diff = (y - Number(year)) * 12 + (m - 1 - MONTHS.indexOf(mon));
      const table = t.closest("table");
      if (!diff) {
        const days = [...table.querySelectorAll("tbody button")];
        const first = days.findIndex(b => b.textContent.trim() === "01");
        const day = days.slice(first).find(b => Number(b.textContent.trim()) === d);
        if (!day || day.disabled) return false;
        day.click();
        return true;
      }
      const head = [...t.closest("tr").querySelectorAll("button")];
      head[diff > 0 ? head.length - 1 : 0].click();
      await sleep(150);
    }
    return false;
  }

  async function openTicket() {
    const box = await until(() => {
      const l = [...document.querySelectorAll("label")].find(x => x.textContent.trim() === "Open ticket");
      return l && (l.control || l.parentElement.querySelector("input[type=checkbox]")
        || l.previousElementSibling);
    });
    if (!box) return false;
    if (!box.checked) box.click();
    return true;
  }

  async function radio(name) {
    const el = await until(() => {
      const l = [...document.querySelectorAll("label")].find(x => x.textContent.trim() === name);
      return l && (l.control || l.parentElement.querySelector("input[type=radio]") || l.previousElementSibling);
    });
    if (!el) return false;
    el.click();
    return true;
  }

  function note(text, bad) {
    const n = document.createElement("div");
    n.textContent = text;
    n.style.cssText = "position:fixed;right:16px;top:16px;z-index:99999;max-width:340px;padding:12px 16px;" +
      "border-radius:8px;font:14px/1.4 Arial,sans-serif;color:#fff;background:" + (bad ? "#c0392b" : "#2f6fd6");
    n.onclick = () => n.remove();
    document.body.appendChild(n);
  }

  async function fill(data) {
    const missed = [];
    const step = async (name, job) => { if (!await job) missed.push(name); };
    await step("Route", choose("Route", o => o.value === data.route));
    await step("Date", pickDate(data.date));
    await step("Open ticket", openTicket());
    await step("Vehicle Type", choose("Vehicle Type", o => o.text.trim().startsWith("Lorry (10")));
    await step("Length", type("Length", "17"));
    await step("Height", type("Height", "400"));
    await step("Width", type("Width", "255"));
    await step("Truck reg no", type("Truck reg no", data.truck));
    await step("Trailer reg no", type("Trailer reg no", data.trailer));
    await step("Drivers", type("Drivers", data.drivers));
    if (data.load === "empty") await step("Empty", radio("Empty"));
    note(missed.length ? "F.ETA.T: не заполнилось — " + missed.join(", ")
      : "F.ETA.T: заполнено. Проверьте, поставьте галочку и нажмите Book now.", missed.length);
  }

  async function run() {
    const p = new URLSearchParams(location.hash.slice(1));
    if (p.has(KEY)) {
      p.delete(KEY);
      await chrome.storage.local.set({ [KEY]: { data: Object.fromEntries(p), at: Date.now() } });
    }
    if (!/\/bookingview\/bookingcreate/i.test(location.pathname)) {
      // после входа портал может открыть не форму заказа
      const saved = (await chrome.storage.local.get(KEY))[KEY];
      if (saved && !saved.moved && Date.now() - saved.at < TTL && location.hostname === "cargoweb.scandlines.com") {
        await chrome.storage.local.set({ [KEY]: { ...saved, moved: true } });
        location.replace("/bookingView/BookingCreate");
      }
      return;
    }
    const saved = (await chrome.storage.local.get(KEY))[KEY];
    if (!saved) return;
    if (Date.now() - saved.at > TTL) return chrome.storage.local.remove(KEY);
    if (!await until(() => field("Route"), 20000)) return;
    await chrome.storage.local.remove(KEY);
    await fill(saved.data);
  }

  if (document.readyState === "loading") addEventListener("DOMContentLoaded", run);
  else run();
})();
