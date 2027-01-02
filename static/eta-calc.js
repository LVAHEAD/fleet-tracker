/*
Fleet ETA Tracker — ⏱ ETA-калькулятор (v3.28): утилита «что если» без машины, панель справа (язычок под 📓).
Открыта одна панель за раз (карта 🗺, Блокнот 📓 или калькулятор); ширина тянется за левый край и запоминается
(v3.34: одна на все боковые панели — sidePanelW в app.js); Esc — закрыть. На телефоне (до 768 px) язычка нет.
v3.39: расклад считает сервер (/api/eta-plan) — тот же движок, что ETA во Флоте и From → To; Google не нужен.
Макет согласован в песочнице 05–06.10 (BACKLOG.md).
v3.31: открыт калькулятор — клик по строке Флота заполняет его данными машины (app.js → fromRow: км до первой
непройденной точки, экипаж / соло, остаток вождения, сдвиг до конца отдыха, 9-ки и недельный остаток соло);
над полями — подпись источника, правка руками её убирает. Мини-карта: линия маршрута строки, нарезанная
по раскладу (езда, перерывы, отдыхи с кодом зоны, 🏁) — карта Google создаётся один раз, Routes не нужен.

Правила расчёта:
  - скорость 70 км/ч; ETD и ETA — вверх до 15 мин;
  - экипаж: до 18 ч вождения в сутки без перерывов, суточный отдых всегда 9 ч;
  - соло: 9 ч вождения в сутки, через 4:30 — перерыв 45 мин, отдых 9 ч (пока остались сокращения) или 11 ч;
  - отдых — чистые 9 / 11 ч, без запаса: запас диспетчер добавляет сам, растягивая отдых на шкале;
  - 9-ка, растянутая до 11 ч и больше, — обычный отдых, сокращение не тратится;
  - отдых от 24 ч — недельный сокращённый, от 45 ч — недельный; после него неделя и сокращения — заново;
  - недельный остаток соло (56 ч) — только отметка на шкале, ETA не сдвигаем;
  - v3.39: 10-й час у соло — вручную, «+1 ч» на дне; окно смены соло 15 ч, ночная смена (00:00–04:00) — 11 ч;
    экипаж — 21 ч.
*/
const EtaCalc = (() => {
  const SPEED = 70, WEEK = 56, BREAK_AFTER = 4.5, BREAK = 0.75;

  // ---------- форматы ----------
  const p2 = (n) => String(n).padStart(2, "0");
  /* v3.32: все времена — EU time (Europe/Berlin, как ETA во Флоте), а не пояс браузера. Внутри — обычные мс;
     для вида и границ суток переводим в «настенное» время Берлина: wall(ms) — Date, у которого UTC-поля =
     берлинские часы; fromWall — обратно (на переходе часов — ближайшее настоящее время). */
  const EU_TZ = "Europe/Berlin";
  const euFmt = new Intl.DateTimeFormat("en-GB", { timeZone: EU_TZ, hourCycle: "h23", year: "numeric", month: "2-digit",
    day: "2-digit", hour: "2-digit", minute: "2-digit" });
  const offCache = {};
  function euOff(ms) {                    // смещение Берлина от UTC в мс (кеш по часу)
    const h = Math.floor(ms / 3600e3);
    if (offCache[h] != null) return offCache[h];
    const p = {};
    euFmt.formatToParts(new Date(h * 3600e3)).forEach((x) => { p[x.type] = x.value; });
    const w = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute);
    return (offCache[h] = w - h * 3600e3);
  }
  const wall = (ms) => new Date(ms + euOff(ms));
  const fromWall = (w) => w - euOff(w - euOff(w));
  const wallMidnight = (ms) => { const w = wall(ms); return Date.UTC(w.getUTCFullYear(), w.getUTCMonth(), w.getUTCDate()); };
  // начала суток (Берлин) от суток с ms до конца рейса: [{ms, w (Date стены)}]
  function euDays(fromMs, toMs) {
    const out = [];
    for (let w = wallMidnight(fromMs), g = 0; g < 400; g++, w += 86400e3) {
      const ms = fromWall(w);
      if (ms >= toMs && out.length) break;
      out.push({ ms, w: new Date(w) });
    }
    return out;
  }
  const fd = (d) => { const w = wall(+d); return p2(w.getUTCDate()) + "/" + p2(w.getUTCMonth() + 1); };
  const ft = (d) => { const w = wall(+d); return p2(w.getUTCHours()) + ":" + p2(w.getUTCMinutes()); };
  const fdt = (d) => fd(d) + " " + ft(d);
  // v3.344: время ETA точки — в местном поясе страны точки (как «лок.» в таблице Флота), если он не Берлин
  const CC_TZ = { PT: "Europe/Lisbon", FI: "Europe/Helsinki", EE: "Europe/Tallinn", LV: "Europe/Riga", LT: "Europe/Vilnius" };
  function etaLoc(ms) {
    const z = st.tz && CC_TZ[st.tz]; if (!z) return fdt(new Date(ms));
    const p = {}; new Intl.DateTimeFormat("en-GB", { timeZone: z, hourCycle: "h23", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })
      .formatToParts(new Date(ms)).forEach((x) => { p[x.type] = x.value; });
    return p.day + "/" + p.month + " " + p.hour + ":" + p.minute + " лок.";
  }
  const hm = (h) => { const m = Math.round(h * 60); return Math.floor(m / 60) + " ч" + (m % 60 ? " " + p2(m % 60) + " мин" : ""); };
  const hmm = (h) => { const m = Math.round(h * 60); return Math.floor(m / 60) + ":" + p2(m % 60); };
  const km = (v) => Math.round(v).toLocaleString("ru-RU") + " км";
  const up15 = (ms) => { const q = 15 * 60e3; return Math.ceil(ms / q) * q; };
  const WD = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
  function nextMonday(ms) {
    // v3.32: неделя тахографа — с понедельника 00:00 UTC (как на сервере)
    const x = new Date(ms); x.setUTCHours(0, 0, 0, 0);
    x.setUTCDate(x.getUTCDate() + ((8 - x.getUTCDay()) % 7 || 7));
    return x.getTime();
  }
  function restKind(e) {
    if (e.k !== "r") return "";
    const h = e.t1 - e.t0;
    return h >= 45 ? "недельный" : h >= 24 ? "недельный сокр." : e.short ? "сокр." : "";
  }

  // ---------- панель ----------
  const st = { shH: 0, lfH: 18,   // сдвиг выезда и остаток вождения, ч (поля — ЧЧ:ММ)
               team: true, rest: 9, shorts: 3, extras: {}, shifts: {}, ext: new Set(), drag: null,   // ext — дни с 10-м часом
               src: null,      // v3.31: {unit, point, km, polyline, note} — откуда данные (клик по строке)
               srcShown: false };   // подпись источника видна, пока ничего не правили руками
  let panel = null, tab = null, S = null;
  const $ = (sel) => panel.querySelector(sel);
  const ICO = {
    drive: '<svg class="ec-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="2.6" fill="currentColor"/><path d="M3.4 10.5 9.6 11.4M20.6 10.5 14.4 11.4M12 14.6V21" stroke="currentColor" stroke-width="2" stroke-linecap="round" fill="none"/></svg>',
    rest: '<svg class="ec-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6v13M21 13v6M3 16h18" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round"/><rect x="3" y="11.5" width="18" height="4.5" fill="currentColor"/><circle cx="6.6" cy="9.6" r="1.9" fill="currentColor"/></svg>',
  };

  function build() {
    panel = document.createElement("aside");
    panel.className = "ec-panel";
    panel.id = "eta-calc";
    panel.setAttribute("aria-hidden", "true");
    panel.innerHTML = `
      <div class="ec-resize" title="Потянуть — шире / уже (ширина запоминается)"></div>
      <div class="w-label"></div>
      <div class="ec-head"><span>⏱ ETA-калькулятор <small class="ec-tzn" title="Шкала, ETD, ETA и история трипа — по времени EU (Берлин). Во Флоте и в подсказках точек — местное время страны точки («лок.»)">время EU (Берлин)</small></span><button type="button" class="ec-x" title="Закрыть (Esc)">×</button></div>
      <div class="ec-body">
        <div class="ec-sec ec-ft">
          <div class="ec-ftg"><span class="ec-ftk">From</span><input type="text" id="ec-from" list="points-list" autocomplete="off" placeholder="машина, ГПС, город или код">
            <span class="ec-ftk">To</span><input type="text" id="ec-to" list="points-list" autocomplete="off" placeholder="ГПС, город или код"></div></div>
        <div class="ec-sec ec-three">
          <div><div class="ec-lb"><span title="Расстояние, км">Км</span></div>
            <div class="ec-ln"><input type="number" id="ec-km-n" min="70" step="10" value="1500"></div></div>
          <div><div class="ec-lb"><span title="Сдвиг выезда / отдых, ч. Через сколько часов выезд. Если машина уже стоит на отдыхе — сколько ей осталось отдыхать: остаток вождения и смена начнутся заново">Сдвиг, ч</span><span class="ec-now"></span></div>
            <div class="ec-ln"><span class="ec-hmw"><input type="text" id="ec-sh-n" class="ec-hm" inputmode="numeric" value="00:00" title="ЧЧ:ММ · ↑ ↓ — шаг 30 мин"><span class="ec-spin"><button type="button" data-d="1" tabindex="-1" title="+30 мин">▴</button><button type="button" data-d="-1" tabindex="-1" title="−30 мин">▾</button></span></span></div></div>
          <div><div class="ec-lb"><span id="ec-lf-lb">Вождение, ч</span></div>
            <div class="ec-ln"><span class="ec-hmw"><input type="text" id="ec-lf-n" class="ec-hm" inputmode="numeric" value="18:00" title="ЧЧ:ММ · ↑ ↓ — шаг 15 мин"><span class="ec-spin"><button type="button" data-d="1" tabindex="-1" title="+15 мин">▴</button><button type="button" data-d="-1" tabindex="-1" title="−15 мин">▾</button></span></span></div></div>
          <div><div class="ec-lb"><span title="Конец окна смены — начало суточного отдыха">Окно до</span></div>
            <div class="ec-ln ec-win" id="ec-lf-win">—</div></div>
        </div>
        <div class="ec-sec ec-g2">
          <span class="ec-lb">Состав</span>
          <div class="ec-rl"><span class="ec-seg ec-team"><button type="button" data-v="1" class="on">Экипаж</button><button type="button" data-v="0">Соло</button></span>
            <span class="ec-mut2 ec-t9">· отдых всегда 9 ч</span><span class="ec-wk" hidden>неделя осталось, ч <input type="number" id="ec-wk-n" min="0" max="56" step="any" value="56"> <span class="ec-mut">из 56</span></span><button type="button" class="ec-rn-btn" title="Машина уже стоит на отдыхе: сколько стоит (тахо / GPS, можно поправить) и 9 или 11 ч — выезд посчитается после отдыха, день свежий">🌙 отдых</button></div>
          <span class="ec-lb ec-rest-lb">Отдых</span><div class="ec-rest"></div>
        </div>
        <div class="ec-sec ec-restnow">   <!-- v3.486: кнопка «🌙 отдых» — в строке «Состав»; секция видна только с формой / итогом; v3.487: под «Состав» — кнопка не прыгает -->
          <div class="ec-rn-form" hidden>
            <span class="ec-hmw"><input type="text" class="ec-hm ec-rn-t" inputmode="numeric" value="00:00" title="ЧЧ:ММ · ↑ ↓ — шаг 15 мин"><span class="ec-spin"><button type="button" data-d="1" tabindex="-1" title="+15 мин">▴</button><button type="button" data-d="-1" tabindex="-1" title="−15 мин">▾</button></span></span>
            <span class="ec-rn-post">назад</span>
            <span class="ec-seg ec-sm ec-rn-len"><button type="button" data-v="9" class="on">9 ч</button><button type="button" data-v="11">11 ч</button><button type="button" data-v="24">24 ч</button><button type="button" data-v="45">45 ч</button></span>
            <button type="button" class="ec-rn-ok" title="Применить">ОК</button><button type="button" class="ec-rn-no" title="Сбросить">Сброс</button>
          </div>
          <span class="ec-mut2 ec-rn-info"></span>
        </div>
        <div class="ec-sec">
          <div class="ec-src" hidden></div>
          <div class="ec-res">
            <div><span class="ec-k">ETD</span><b class="ec-etd"></b></div><i></i>
            <div><span class="ec-k">В пути</span><b class="ec-dur"></b> <span class="ec-drv"></span></div><i></i>
            <div><span class="ec-k">ETA</span><b class="ec-eta"></b></div>
          </div>
        </div>
        <div class="ec-sec ec-hist" hidden>   <!-- v3.486: «История трипа» — факт по дням с начала трипа, свёрнута -->
          <div class="ec-h"><span><a href="#" class="ec-htg" title="Что машина делала с начала трипа: езда, перерывы, стоянки на точках, отдых — по Mapon">История трипа ▸</a> <span class="ec-mut ec-hsum"></span></span></div>
          <div class="ec-hbox" hidden></div>
        </div>
        <div class="ec-sec">
          <div class="ec-h"><span>Шкала <span class="ec-hi" tabindex="0" title="Правый край отдыха — длиннее (шаг 15 мин), левый — весь отдых раньше. Двойной клик по ручке — вернуть. Те же ручки есть в таблице по дням.">ⓘ</span> <a href="#" class="ec-lgt" title="Показать / скрыть легенду цветов">легенда ▸</a></span><a href="#" class="ec-rst">сбросить отдыхи</a></div>
          <div class="ec-ext ec-rl"></div>
          <div class="ec-strip"></div>
          <div class="ec-days"></div>
          <div class="ec-wnote"></div>
          <div class="ec-legend"><span><i class="d"></i>езда</span><span><i class="b"></i>перерыв 45 мин</span><span><i class="s"></i>стоянка на точке 30 мин</span><span><i class="r"></i>суточный отдых</span><span><i class="w"></i>недельный остаток кончился</span><span><i class="w wr"></i>срок недельного отдыха</span></div>
        </div>
        <div class="ec-sec ec-msec">
          <div class="ec-h"><a href="#" class="ec-mtg" title="Свернуть / развернуть карту">▾ Карта</a><span class="ec-mut ec-mnote"></span></div>
          <div class="ec-mbox">
            <div class="ec-map"></div>
            <div class="ec-mempty">Заполни From и To или кликни строку трипа — здесь будет маршрут с отдыхами</div>
          </div>
        </div>
      </div>`;
    document.body.appendChild(panel);

    sidePanelW.set(sidePanelW.get());   // v3.34: ширина общая для всех боковых панелей

    $(".ec-x").addEventListener("click", close);
    // v3.31: правка руками — подпись «из строки» пропадает; км поменяли — линия строки больше не та
    $(".ec-body").addEventListener("input", (e) => {
      if (!e.isTrusted || !e.target.closest(".ec-sec") || e.target.closest(".ec-msec, .ec-ft")) return;
      manual(e.target.id === "ec-km-n");
    }, true);
    $(".ec-body").addEventListener("click", (e) => { if (e.target.closest(".ec-team button, .ec-rest button")) manual(false); }, true);
    $(".ec-mtg").addEventListener("click", (e) => { e.preventDefault(); mapFold(!st.mapFolded); });
    $(".ec-htg").addEventListener("click", (e) => { e.preventDefault(); histOpen(!hist.open); });
    $(".ec-lgt").addEventListener("click", (e) => {   // v3.486: легенда шкалы свёрнута, по ссылке — показать
      e.preventDefault();
      const on = panel.classList.toggle("ec-leg-on");
      e.target.textContent = on ? "легенда ▾" : "легенда ▸";
    });
    $(".ec-ext").addEventListener("click", (e) => {        // v3.39: 10-й час — вкл / выкл на дне
      const b = e.target.closest("button[data-i]");
      if (!b) return;
      const i = Number(b.dataset.i);
      if (st.ext.has(i)) st.ext.delete(i); else st.ext.add(i);
      if (i === 0) setLf(st.lfH + (st.ext.has(0) ? 1 : 0));   // первый день: остаток +1 ч (или обратно в предел)
      manual(false);
      calc();
    });
    try { st.mapFolded = localStorage.getItem(MAP_KEY) === "0"; } catch (e) { /* ignore */ }
    mapFold(!!st.mapFolded, true);
    pair("km"); shPair(); lfPair(); restNowPair();
    $("#ec-wk-n").addEventListener("input", () => { const v = Number($("#ec-wk-n").value); if (v > 56) $("#ec-wk-n").value = 56; if (v < 0) $("#ec-wk-n").value = 0; calc(); });
    panel.querySelectorAll(".ec-team button").forEach((b) => b.addEventListener("click", () => {
      st.team = b.dataset.v === "1"; st.extras = {}; st.shifts = {};
      panel.querySelectorAll(".ec-team button").forEach((x) => x.classList.toggle("on", x === b));
      clampLeft(); restUI(); calc();
    }));
    $(".ec-rst").addEventListener("click", (e) => { e.preventDefault(); st.extras = {}; st.shifts = {}; calc(); });
    bindStrip();
    bindResize();
    bindFT();
    restUI();
  }

  // ---------- v3.31: данные машины из строки Флота ----------
  // v3.148: машина, с которой работает ⏱ — её строка во Флоте подсвечивается как «в работе»
  function setCalcUnit(u) {
    window.etaCalcUnit = u || "";
    window.workSrc = u ? "calc" : (window.workRowId != null ? "row" : "map");   // v3.149: последнее действие — ⏱ (или строка / карта, если ⏱ закрыт)
    if (typeof markSelectedRow === "function") markSelectedRow();
  }
  // v3.486: «История трипа» — /api/trip-history (Mapon route/list с первой пройденной точки), грузим при раскрытии
  const hist = { trip: null, key: "", data: null, open: false, busy: false };
  const HK = { D: "езда", P: "короткая стоянка", B: "перерыв", S: "на точке", R: "суточный отдых", W: "недельный отдых" };
  function histSet(trip) {
    const key = trip && (trip.marks.length || trip.swaps.length) ? trip.unit + "|" + trip.marks.map((m) => m.n + "@" + m.at).join(",") + "|" + trip.swaps.map((w) => [w.n, w.from, w.to, w.swap_at].join("@")).join(",") : "";
    hist.trip = key ? trip : null;
    if (key !== hist.key) { hist.key = key; hist.data = null; }
    histUI();
    if (hist.open && !hist.data) histLoad();
  }
  function histOpen(on) {
    hist.open = on;
    histUI();
    if (on && !hist.data) histLoad();
  }
  async function histLoad() {
    if (!hist.trip || hist.busy) return;
    const key = hist.key;
    hist.busy = true; histUI();
    let j;
    try { j = await fetch("/api/trip-history", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(hist.trip) }).then((r) => r.json()); }
    catch (e) { j = { error: "нет связи" }; }
    hist.busy = false;
    if (key !== hist.key) return;
    hist.data = j;
    histUI();
  }
  function histUI() {
    const sec = $(".ec-hist");
    if (!sec) return;
    sec.hidden = !hist.trip;
    if (!hist.trip) return;
    const d = hist.data, t = d && !d.error ? d.tot : null;
    $(".ec-htg").textContent = "История трипа " + (hist.open ? "▾" : "▸");
    $(".ec-hsum").textContent = hist.busy ? "загружаю…" : t ? "езда " + fmtHM(t.D / 3600) + " · отдых " + fmtHM(t.R / 3600) + " · " + t.km + " км"
      : d && d.error ? d.error : hist.trip.marks.length ? "с " + hist.trip.marks[0].at.split(" ")[0] : "";
    const box = $(".ec-hbox");
    box.hidden = !hist.open || !t;
    if (box.hidden) return;
    const mk = (ms) => d.marks.filter((m) => m.ts >= ms[0] && m.ts < ms[1]);
    const lg = d.legs || null, un = (i) => escapeAttr(lg[i].unit);   // v3.492: перецепы — участки по тягачам
    box.innerHTML = d.days.map((day) => {
      const len = day.t1 - day.t0, pc = (v) => ((v - day.t0) / len * 100).toFixed(2) + "%";
      const segs = day.segs.map(([a, b, k, g]) => `<i class="h${k}" style="left:${pc(a)};width:${((b - a) / len * 100).toFixed(2)}%" title="${HK[k]} ${hmw(a)}–${hmw(b)} (${fmtHM((b - a) / 3600000)})${lg ? " · " + un(g) : ""}"></i>`).join("");
      const ms = mk([day.t0, day.t1]).map((m) => m.swap ? `<b class="ec-hsw" style="left:${pc(m.ts)}" title="точка ${m.n} — перецеп ${escapeAttr(m.swap[0])} → ${escapeAttr(m.swap[1])} ${hmw(m.ts)}"></b>` : `<b class="ec-hmk" style="left:${pc(m.ts)}" title="точка ${m.n} пройдена ${hmw(m.ts)}">${STOPN[m.n] || m.n}</b>`).join("");
      const tt = day.tot;
      const who = lg ? `<b>${lg.map((g, i) => ({ g, i })).filter((o) => o.g.from < day.t1 && o.g.to > day.t0).map((o) => un(o.i)).join(" → ")}</b> · ` : "";
      return `<div class="ec-hrow"><span class="ec-dl">${WD[day.w]} ${day.d.slice(8, 10)}/${day.d.slice(5, 7)}</span><div class="ec-hday">${[6, 12, 18].map((h) => `<span class="gl" style="left:${h / 24 * 100}%"></span>`).join("")}${segs}${ms}</div>` +
        `<span class="ec-htot">${who}езда ${fmtHM(tt.D / 3600)} · отдых ${fmtHM(tt.R / 3600)}${tt.S ? " · на точках " + fmtHM(tt.S / 3600) : ""} · ${tt.km} км</span></div>`;
    }).join("") + `<div class="ec-hsumall">${lg ? "Груз в пути (все тягачи)" : "За трип"}: езда ${fmtHM(t.D / 3600)} · перерывы ${fmtHM(t.B / 3600)} · на точках ${fmtHM(t.S / 3600)} · отдых ${fmtHM(t.R / 3600)} · ${t.km} км</div>` +
      (lg ? lg.map((g, i) => `<div class="ec-hleg">${un(i)}: ${g.empty ? "нет данных Mapon" : `езда ${fmtHM(g.tot.D / 3600)} · отдых ${fmtHM(g.tot.R / 3600)} · ${g.tot.km} км`}</div>`).join("") : "");
  }
  const hmw = (ms) => ft(ms);
  const STOPN = ["", "①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨", "⑩"];

  function fromRow(r, fromFT) {
    if (!panel) return;
    histSet(r.unit && r.pts ? { unit: r.unit, marks: r.pts.filter((p) => p.done && p.hat).map((p) => ({ n: p.n, at: p.hat })),
      swaps: r.pts.filter((p) => p.done && p.swap).map((p) => Object.assign({ n: p.n, at: p.hat }, p.swap)) } : null);   // v3.492: перецепы
    setCalcUnit(r.unit || "");
    st.tz = r.tz || null;
    // v3.333: срок начала недельного отдыха (как в метке «⚠ 45ка» у ETA): Mapon, иначе ddd
    { const w = r.weekly || (r.seed && r.seed.weekly), dl = w && w.need ? (w.dl > 1e9 ? w.dl : w.mapon > 1e9 ? w.mapon : w.ddd) : 0;
      st.wkDl = dl > 1e9 ? { ms: dl * 1000, h: Math.round(w.need / 3600) } : null; }
    if (!fromFT) { $("#ec-from").value = ""; $("#ec-to").value = ""; ftStatus(""); ftKey = ""; }   // v3.51: строка Флота / From → To — поля From / To чистые
    if (r.unitOnly) {                           // v3.159: пройденная точка — только машина на карте, зум 5, маршрута нет
      st.srcShown = true;
      st.src = { unit: r.unit, point: r.point, km: null, polyline: null, pins: null, unitOnly: r.unitOnly, note: "точка пройдена — машина на карте" };
      srcUI(); st.focus = { lat: r.unitOnly.lat, lng: r.unitOnly.lng, z: 5 }; drawMapSoon();
      return;
    }
    if (r.km === 0 && r.pins) {                 // v3.112: машина уже на точке — маршрута нет, на карте маркеры машины и точки
      st.srcShown = true;
      st.src = { unit: r.unit, point: r.point, km: 0, polyline: null, pins: r.pins, note: "машина уже на точке" };
      // v3.424: смена строки при открытом ⏱ — расстояние 0 (раньше оставалось от прошлой строки) и карта встаёт на новую точку (раньше — только при открытии)
      $("#ec-km-n").value = 0;
      st.mapFit = true;
      srcUI(); calc(); drawMapSoon();
      return;
    }
    if (r.km == null || !(r.km > 0)) {          // строка не посчитана или ошибка — ничего не меняем
      st.srcShown = true;
      st.src = { unit: r.unit, point: r.point, km: null, polyline: null, note: "нет км у строки — не посчитана или ошибка" };
      srcUI(); drawMapSoon();
      return;
    }
    const kmv = Math.round(r.km);
    $("#ec-km-n").value = kmv;
    const notes = applySeed(r.seed, r.noSeedNote, true);   // v3.479: срок 24ки у строки Флота уже взят из r.weekly — seed строки его не несёт и не должен затирать
    st.src = { unit: r.unit, point: r.point, label: r.label || "", km: kmv, polyline: r.polyline || null, via: r.via || null, pts: r.pts || null, note: notes.join(" · ") };
    st.srcShown = true;
    st.mapFit = true;
    restUI(); srcUI(); calc();
  }
  // v3.115: откуда взят состав — чтобы было видно, почему «экипаж» или «соло» (нет crew_src — не пишем)
  function crewSrcNote(s) {
    if (!s || s.crew_src == null) return "";
    const seen = s.crew_seen_at ? new Date(s.crew_seen_at * 1000).toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit" }) : "";
    const src = {
      manual: "вручную во Флоте",
      tacho: s.team ? "две карты в тахографе" : "одна карта в тахографе",
      hist: s.team ? "езда за сутки до " + (s.crew_hist_h || "?") + " ч — если это соло, поставьте 👤 в строке Флота" : "по истории",
      memory: "две карты видели " + seen,
    }[s.crew_src] || s.crew_src;
    return (s.team ? "экипаж" : "соло") + " (" + src + ")";
  }
  // v3.114: данные машины (seed) — состав, остаток, смена, неделя; одно место для строки Флота, From → To и выбора машины в From.
  // Возвращает заметки для подписи источника.
  // срок недельного отдыха из данных машины (From → To / поле From): та же отметка, что у строки Флота
  function setWkDl(w) {
    const dl = w && w.need ? (w.dl > 1e9 ? w.dl : w.mapon > 1e9 ? w.mapon : w.ddd) : 0;
    st.wkDl = dl > 1e9 ? { ms: dl * 1000, h: Math.round(w.need / 3600) } : null;
  }
  function applySeed(s, noSeedNote, keepWk) {
    const notes = [];
    if (!keepWk) setWkDl(s && s.weekly);
    if (s) {
      st.team = !!s.team;
      const cn = crewSrcNote(s);
      if (cn) notes.push(cn);
      panel.querySelectorAll(".ec-team button").forEach((x) => x.classList.toggle("on", (x.dataset.v === "1") === st.team));
      st.lfManual = false;   // v3.185: данные машины — остаток снова не ручной
      // v3.292: остаток вождения — реальный: не больше, чем успеют до конца окна смены (начало суточного отдыха, Mapon «Daily rest start»)
      // за вычетом обязательных перерывов 45 мин после каждых 4.5 ч езды (окно идёт по часам, остаток вождения — только езда)
      let lfSeed = s.left_h || 0;
      if (s.end_ts && !s.resting && !(s.shift_h > 0)) {
        const t = (s.end_ts * 1000 - Date.now()) / 3600000;
        if (t > 0) {
          let d = t;
          if (!s.team) while (d > 0 && d + 0.75 * (Math.ceil(d / 4.5) - 1) > t) d -= 0.25;   // экипаж: пока один едет, другой отдыхает — перерывы 45 мин в окне не вычитаем
          d = Math.floor(Math.max(0, d) * 4) / 4;
          if (d < lfSeed) lfSeed = d;
        }
      }
      setLf(lfSeed);
      setSh(s.shift_h || 0);
      st.startMs = s.used_h > 0 ? Date.now() - s.used_h * 3600000 : null;   // v3.106: окно смены уже идёт
      st.winEndMs = s.end_ts && !s.resting ? s.end_ts * 1000 : null;   // v3.291: конец окна смены (начало суточного отдыха) — подсказка под остатком
      st.standH = s.stand_h || 0;   // v3.125: сколько уже стоит (GPS)
      st.restTachoH = s.rest_h || 0;   // v3.145: сколько уже стоит по тахографу — резерв
      if (!st.team) {
        st.rest = 9;   // v3.85: 0 сокращённых — это «9 ч, остаток 0» (до недельного 11 ч), а не «11 ч»
        st.shorts = Math.max(0, Math.min(3, s.shorts || 0));
        if (s.week_left_h != null) $("#ec-wk-n").value = s.week_left_h;
      }
      if (s.resting) notes.push("на отдыхе — выезд после него");
      else if (s.used_h > 0) {   // v3.107: когда началась, до скольки окно, сколько выезжено; время — по часам браузера
        const hm = (ts) => new Date(ts * 1000).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
        const hh = (h) => Math.floor(h) + ":" + String(Math.round((h % 1) * 60)).padStart(2, "0");
        let t = "смена с " + hm(s.start_ts) + " (" + s.used_h.toFixed(1) + " ч) · окно до " + hm(s.end_ts);
        if (s.driven_h != null) t += " · выезжено " + hh(s.driven_h) + " (GPS)";
        t += " · остаток " + hh(lfSeed) + (lfSeed < (s.left_h || 0) ? " (по окну; тахограф " + hh(s.left_h || 0) + ")" : "") + (s.shift_src === "gps" ? " · начало — по GPS" : " · по тахографу");
        notes.push(t);
      }
      if (s.gps_fix) notes.push("тахограф отстаёт от GPS — остаток по GPS");   // v3.104
      if (s.unknown) notes.push("тахографа нет — остаток по максимуму");
      else if (s.nocard) notes.push("тахографа нет — стоит ≥ 9 ч, свежий день");
    } else {
      setSh(0);
      st.startMs = null; st.winEndMs = null;
      st.standH = 0; st.restTachoH = 0;
      const nn = noSeedNote != null ? noSeedNote : "тахографа нет — состав и остаток прежние";
      if (nn) notes.push(nn);
    }
    st.extras = {}; st.shifts = {}; st.ext = new Set();
    st.restStartMs = null; st.restEndMs = null; restNowInfo();   // v3.140: другая машина / новые данные — ручной «встал на отдых» снят (v3.145: и начало)
    return notes;
  }
  // ---------- v3.51: From / To — км, линия и (машина в From) тахограф через /api/route, как вкладка From → To ----------
  let ftKey = "", ftSeq = 0;
  // v3.59: статус From / To выводится в ту же строку наверху, что и подпись источника
  function ftStatus(t, bad) {
    st.ftMsg = t ? { t, bad: !!bad } : null;
    srcUI();
  }
  function bindFT() {
    const f = $("#ec-from"), t = $("#ec-to");
    [f, t].forEach((el) => {
      el.addEventListener("change", ftCalc);           // выбор из подсказок и уход из поля
      el.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); ftCalc(); } });
      el.addEventListener("focus", () => el.select());
    });
  }
  async function ftCalc() {
    const from = $("#ec-from").value.trim(), to = $("#ec-to").value.trim();
    if (!from) { ftKey = ""; ftStatus(""); return; }
    if (!to) { ftSeed(from); return; }            // v3.114: в From машина, To пока пусто — данные машины без маршрута
    const key = from + "\n" + to;
    if (key === ftKey) return;
    ftKey = key;
    const seq = ++ftSeq;
    ftStatus("считаю…");
    try {
      const r = await fetch("/api/route", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(Object.assign({ from: [from], to: [to] }, fleetCrewFor(from))) });
      const d = await r.json();
      if (seq !== ftSeq) return;
      if (d.error || d.dist_km == null) { ftKey = ""; ftStatus(d.error || "не посчитать", true); return; }
      ftStatus(d.dist_km.toFixed(0) + " км по дорогам");
      const p0 = (d.points || [])[0] || {}, truck = !!p0.is_truck;
      fromRow({
        label: "From → To: " + from + " → " + to, unit: truck ? from : "", km: d.dist_km,
        polyline: d.route_polyline || null, seed: truck ? (d.calc_seed || null) : null,
        noSeedNote: truck ? "тахографа машины нет — состав и остаток прежние" : "", tz: d.eta_tz || null,
      }, true);
    } catch (e) {
      if (seq === ftSeq) { ftKey = ""; ftStatus("ошибка запроса", true); }
    }
  }
  // v3.114: машина выбрана в From, To пусто — подтянуть её данные (км не трогаем); не машина — ничего не делаем
  async function ftSeed(from) {
    const key = "seed:" + from;
    if (key === ftKey) return;
    ftKey = key;
    const seq = ++ftSeq;
    try {
      const r = await fetch("/api/unit-seed", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(Object.assign({ from }, fleetCrewFor(from))) });
      const d = await r.json();
      if (seq !== ftSeq) return;
      if (d.error) { ftKey = ""; ftStatus(d.error, true); return; }
      if (!d.truck) { ftStatus(""); return; }
      st.srcShown = false;                           // подпись «из …» относилась к прежнему маршруту
      if (st.src) st.src.ptsOff = true;
      const notes = applySeed(d.calc_seed || null, "тахографа машины нет — состав и остаток прежние");
      setCalcUnit(from);                               // v3.148
      ftStatus("🚛 " + d.unit + ": данные подтянуты" + (notes.length ? " · " + notes.join(" · ") : ""));
      restUI(); calc();
    } catch (e) {
      if (seq === ftSeq) { ftKey = ""; ftStatus("ошибка запроса", true); }
    }
  }
  function manual(kmChanged) {
    if (st.srcShown) { st.srcShown = false; srcUI(); }
    if (kmChanged && st.src) st.src.ptsOff = true;
    if (kmChanged && st.src && st.src.polyline) { st.src.polyline = null; drawMapSoon(); }
  }
  function srcUI() {
    const el = $(".ec-src"), s = st.src, fm = st.ftMsg;
    if (!el) return;
    const cap = !!(st.srcShown && s);
    el.hidden = !(cap || fm);
    if (el.hidden) return;
    el.classList.toggle("bad", fm ? fm.bad : (cap && s.km == null));
    const capHtml = cap ? (s.label ? "из " + escH(s.label) : `из <b>${escH(s.unit || "строки")}</b>${s.point ? " → " + escH(s.point) : ""}`) +
      (s.note ? `<span class="ec-mut"> · ${escH(s.note)}</span>` : "") : "";
    const fmHtml = fm ? (cap ? '<span class="ec-mut"> · </span>' : "") + escH(fm.t) : "";
    el.innerHTML = capHtml + fmHtml;
  }
  const escH = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  // v3.34: ширина — одна на все боковые панели (sidePanelW в app.js)
  function bindResize() {
    $(".ec-resize").addEventListener("mousedown", (e) => sidePanelW.drag(e, "ec-resizing", calc));
  }

  // поле ввода + ползунок одного значения
  function pair(key, clamp) {
    const n = $("#ec-" + key + "-n");   // v3.149: ползунков нет — только поле
    n.addEventListener("input", () => { if (clamp) clamp(); calc(); });
  }
  // v3.33: сдвиг выезда — ЧЧ:ММ (01:00, 00:30, 25:30), шаг 30 мин; принимает и «1,5», «2», «130»
  const fmtHM = (h) => { const m = Math.round(Math.max(0, h) * 60); return String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0"); };
  function parseHM(t) {
    t = String(t).trim().replace(",", ".");
    if (!t) return 0;
    let m = t.match(/^(\d{1,3})[:.\s](\d{0,2})$/);
    if (m && t.includes(":")) return Number(m[1]) + Math.min(59, Number(m[2] || 0)) / 60;
    if (/^\d{1,2}(\.\d+)?$/.test(t)) return Number(t);   // «2», «1.5» — часы
    m = t.match(/^(\d{1,2})(\d{2})$/);                    // «130», «2530» — ЧЧММ
    return m ? Number(m[1]) + Math.min(59, Number(m[2])) / 60 : null;
  }
  function setSh(h, keepText) {
    st.shH = Math.max(0, h);
    if (!keepText) $("#ec-sh-n").value = fmtHM(st.shH);
  }
  function shPair() {
    const n = $("#ec-sh-n");
    n.addEventListener("input", () => { const v = parseHM(n.value); if (v != null) { setSh(v, true); calc(); } });
    n.addEventListener("blur", () => setSh(st.shH));
    n.addEventListener("focus", () => n.select());
    // шаг 30 мин: клавиши ↑ ↓ и стрелочки ▴ ▾ в поле (у текстового поля браузер своих не рисует)
    const step = (d) => {
      const k = st.shH * 2;
      setSh((d > 0 ? Math.floor(k + 1e-6) + 1 : Math.ceil(k - 1e-6) - 1) / 2);
      calc();
      manual(false);   // подпись «из строки» — как при правке руками
    };
    n.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { setSh(st.shH); return; }
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      e.preventDefault();
      step(e.key === "ArrowUp" ? 1 : -1);
    });
    n.parentElement.querySelectorAll(".ec-spin button").forEach((b) => {
      b.addEventListener("mousedown", (e) => e.preventDefault());   // фокус и выделение в поле не сбиваем
      b.addEventListener("click", () => step(Number(b.dataset.d)));
    });
  }
  // v3.140: «🌙 Встал на отдых» — диспетчер говорит, с какого времени машина стоит на отдыхе 9 / 11 ч.
  // Сдвиг выезда = сколько осталось отдыхать (вверх до 15 мин); сервер при выезде после конца отдыха ставит свежий день.
  // v3.145: «🌙 Встал на отдых» — «N:MM назад» (сколько уже стоит: тахо / GPS, можно вписать своё) или «встал в ЧЧ:ММ»; 9 / 11 ч
  const restHM = (ts) => new Date(ts).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  const restAgoH = () => (st.restStartMs ? Math.max(0, (Date.now() - st.restStartMs) / 3600000) : 0);
  function restNowInfo() {
    const el = $(".ec-rn-info");
    if (!el) return;
    el.textContent = st.restEndMs
      ? "стоит " + fmtHM(restAgoH()) + " · встал в " + restHM(st.restStartMs) + " · отдых до " + restHM(st.restEndMs) + " · выезд после него, день свежий"
      : "";
  }
  function restNowPair() {
    const btn = $(".ec-rn-btn"), form = $(".ec-rn-form"), t = $(".ec-rn-t");
    const len = () => st.restLen || 9;
    const lenBtns = () => form.querySelectorAll(".ec-rn-len button").forEach((x) => x.classList.toggle("on", Number(x.dataset.v) === len()));
    // поле: сколько уже стоит, «N:MM назад»
    const show = () => {
      t.value = st.restStartMs ? fmtHM(restAgoH()) : "00:00";
      t.style.borderColor = "";
    };
    // тахо / GPS знают, сколько стоит — подставляем, пока не применено и не сброшено
    const prefill = () => {
      if (st.restStartMs) return;
      const h = st.standH || st.restTachoH || 0;
      if (h > 0) st.restStartMs = Date.now() - h * 3600000;
    };
    // что ввели — сразу становится началом отдыха (применяется кнопкой)
    const fromText = () => {
      const h = parseHM(String(t.value).trim());
      if (h == null || h < 0) return false;
      st.restStartMs = Date.now() - h * 3600000;
      return true;
    };
    // шаг 15 мин: ▴ ▾ и ↑ ↓
    const step = (d) => {
      if (!st.restStartMs) st.restStartMs = Date.now();
      st.restStartMs = Date.now() - Math.max(0, Math.round(restAgoH() * 4) + d) / 4 * 3600000;
      show();
      restNowInfo();
    };
    btn.addEventListener("click", () => {
      form.hidden = !form.hidden;
      if (!form.hidden) { prefill(); show(); lenBtns(); }
    });
    t.addEventListener("input", () => { if (fromText()) restNowInfo(); });
    t.addEventListener("blur", () => show());
    t.addEventListener("focus", () => t.select());
    t.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { show(); return; }
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      e.preventDefault();
      step(e.key === "ArrowUp" ? 1 : -1);
    });
    form.querySelectorAll(".ec-spin button").forEach((b) => {
      b.addEventListener("mousedown", (e) => e.preventDefault());
      b.addEventListener("click", () => step(Number(b.dataset.d)));
    });
    form.querySelectorAll(".ec-rn-len button").forEach((b) => b.addEventListener("click", () => { st.restLen = Number(b.dataset.v); lenBtns(); }));
    $(".ec-rn-ok").addEventListener("click", () => {
      if (!st.restStartMs || !fromText()) { t.style.borderColor = "#d33"; return; }
      st.restStartMs = Math.round(st.restStartMs / 60000) * 60000;
      st.restLen = len();
      st.restEndMs = st.restStartMs + len() * 3600000;
      setSh(Math.max(0, Math.ceil((st.restEndMs - Date.now()) / 900000) / 4));
      if (!st.team && (len() === 9 || len() === 11)) { st.rest = len(); if (len() === 9 && !st.shorts) st.shorts = 3; }   // как кнопки «9 / 11 ч» в «Отдыхе»
      restUI(); restNowInfo(); form.hidden = true; calc(); manual(false);
    });
    $(".ec-rn-no").addEventListener("click", () => { st.restStartMs = null; st.restEndMs = null; restNowInfo(); form.hidden = true; calc(); });
    // «N:MM назад» растёт со временем — обновляем, пока поле не в фокусе
    setInterval(() => {
      if (!st.restStartMs) return;
      if (!form.hidden && document.activeElement !== t) show();
      restNowInfo();
    }, 30000);
  }
  // v3.37: остаток вождения — тоже ЧЧ:ММ, шаг 15 мин; предел — 18:00 экипаж / 9:00 соло
  const lfMax = () => (st.team ? 18 : st.ext.has(0) ? 10 : 9);   // v3.39: 10-й час в первый день — до 10:00
  function setLf(h, keepText) {
    st.lfH = Math.min(lfMax(), Math.max(0, Number(h) || 0));
    if (!keepText) $("#ec-lf-n").value = fmtHM(st.lfH);
  }
  function lfPair() {
    const n = $("#ec-lf-n");
    n.addEventListener("input", () => { const v = parseHM(n.value); if (v != null) { st.lfManual = true; st.lfAutoShown = false; setLf(v, v <= lfMax()); calc(); } });
    n.addEventListener("blur", () => { if (!st.lfAutoShown) setLf(st.lfH); });
    n.addEventListener("focus", () => n.select());
    const step = (d) => {
      if (!st.lfManual && st.lfAutoShown) setLf(st.team ? 18 : 9);   // шаг от показанного свежего значения
      st.lfManual = true; st.lfAutoShown = false;
      const k = st.lfH * 4;
      setLf((d > 0 ? Math.floor(k + 1e-6) + 1 : Math.ceil(k - 1e-6) - 1) / 4);
      calc();
      manual(false);
    };
    n.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { if (!st.lfAutoShown) setLf(st.lfH); return; }
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      e.preventDefault();
      step(e.key === "ArrowUp" ? 1 : -1);
    });
    n.parentElement.querySelectorAll(".ec-spin button").forEach((b) => {
      b.addEventListener("mousedown", (e) => e.preventDefault());
      b.addEventListener("click", () => step(Number(b.dataset.d)));
    });
  }
  function clampLeft() { setLf(st.lfH); }   // смена экипаж / соло — остаток в новый предел
  function restUI() {
    const box = $(".ec-rest");
    box.closest(".ec-g2").classList.toggle("team", !!st.team);   // v3.486: у экипажа «отдых всегда 9 ч» — в строке «Состав»
    if (st.team) { box.innerHTML = ""; return; }
    box.innerHTML = '<div class="ec-rl"><span class="ec-seg ec-sm ec-r911">' +
      [9, 11].map((v) => `<button type="button" data-v="${v}" class="${st.rest === v ? "on" : ""}">${v} ч</button>`).join("") + "</span>" +
      (st.rest === 9 ? '<span class="ec-mut2">9-к осталось</span><span class="ec-seg ec-sm ec-sh">' +
        [0, 1, 2, 3].map((v) => `<button type="button" data-v="${v}" class="${st.shorts === v ? "on" : ""}">${v}</button>`).join("") +
        '</span><span class="ec-mut">' + (st.shorts ? "→ 11 ч" : "до недельного — 11 ч, потом снова 3") + '</span>' : "") + "</div>";
    box.querySelectorAll(".ec-r911 button").forEach((b) => b.addEventListener("click", () => { st.rest = Number(b.dataset.v); if (st.rest === 9 && !st.shorts) st.shorts = 3; restUI(); calc(); }));
    box.querySelectorAll(".ec-sh button").forEach((b) => b.addEventListener("click", () => { st.shorts = Number(b.dataset.v); restUI(); calc(); }));
  }

  // с какого момента принимают на выгрузке (мс, Берлин): начало окна; без часа («06/01», «до 15») — 06:00 этого дня
  function unloadFrom(q) {
    if (q.lo !== "O" || !String(q.delivery || "").trim() || typeof parseDeliveryWindow !== "function") return null;
    const w = parseDeliveryWindow(q.delivery), a = w && (w.start || w.end);
    if (!a) return null;
    const timed = w.start && (w.start.getHours() || w.start.getMinutes() || w.fixed);
    const hh = timed ? w.start.getHours() : 6, mm = timed ? w.start.getMinutes() : 0;
    const guess = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate(), hh, mm);
    return guess - (wall(guess).getTime() - guess);
  }

  function params() {
    return {
      dist: Number($("#ec-km-n").value) || 0, shiftH: st.shH, leftH: st.lfH,
      leftManual: !!st.lfManual, team: st.team, rest: st.rest, shorts: st.shorts, wkLeft: Number($("#ec-wk-n").value),
      extras: st.extras, shifts: st.shifts, ext: st.team ? [] : Array.from(st.ext), nowMs: Date.now(), shiftStartMs: st.startMs || null, standH: st.standH || 0,
      stops: tripPts().filter((q) => !q.done && q.km != null && q.km > 0.5 && q.km < (Number($("#ec-km-n").value) || 0) - 0.5).map((q) => { const u = unloadFrom(q); return u ? [q.km, u / 1000] : q.km; }),   // v3.482: стоянка 30 мин на промежуточных точках, как во Флоте; выгрузка — не раньше своей даты
      restEndMs: st.restEndMs && Date.now() - st.restEndMs < 12 * 3600000 ? st.restEndMs : null,
    };
  }

  // v3.39: расклад — с сервера (/api/eta-plan, тот же движок, что Флот); пока идёт запрос — следующий ждёт
  let inFlight = false, again = false;
  function calc() {
    if (!panel) return;
    const m = lfMax();
    for (const n of document.querySelectorAll(".ec-now:not(#ec-lf-win)")) { n.textContent = ""; const sp = n.previousElementSibling; if (sp) { if (sp.dataset.t0 == null) sp.dataset.t0 = sp.title; sp.title = (sp.dataset.t0 ? sp.dataset.t0 + "\n" : "") + "Сейчас " + fdt(new Date()); } }   // «сейчас» — в подсказке: подпись в одну строку
    // v3.185: сдвиг выезда (+ сколько уже стоит) ≥ отдыха — по умолчанию свежий день (18 ч экипаж / 9 ч соло, как считает сервер);
    // диспетчер может вписать свой остаток («холодный» расчёт с уменьшенной сменой) — тогда он учитывается (leftManual)
    const fresh = st.shH + (st.standH || 0) >= (st.rest || 9);
    const auto = fresh && !st.lfManual;
    const lf = $("#ec-lf-n");
    if (auto) { if (document.activeElement !== lf) lf.value = fmtHM(st.team ? 18 : 9 + (st.ext.has(0) ? 1 : 0)); }
    else if (st.lfAutoShown) lf.value = fmtHM(st.lfH);
    st.lfAutoShown = auto;
    $("#ec-lf-lb").textContent = "Вождение, ч";   // v3.486: короткие подписи — четыре колонки в одну строку
    $("#ec-lf-lb").title = auto ? "Остаток вождения — свежий день" : "Остаток вождения, ч";
    // v3.291: у реальной машины остаток вождения может быть больше, чем осталось до начала суточного отдыха (конец окна смены) —
    // показываем конец окна в 4-й колонке «Окно до» (значение поля и расчёт не меняем: окно в расчёте уже учтено)
    const wl = $("#ec-lf-win");
    const untilH = !auto && st.winEndMs && st.shH === 0 ? (st.winEndMs - Date.now()) / 3600000 : null;
    const wEnd = untilH != null && untilH > 0 ? new Date(st.winEndMs) : null;   // v3.486: колонка «Окно до» — время на часах (+ день недели, если не сегодня)
    wl.textContent = wEnd ? ft(wEnd) + (euDay(+wEnd) !== euDay(Date.now()) ? " " + WD[wall(+wEnd).getUTCDay()] : "") : "—";   // v3.487: EU time, как весь ⏱ (было — пояс компьютера)
    wl.title = wEnd ? "Окно смены до " + fdt(wEnd) + " — ещё " + fmtHM(untilH) + " до начала суточного отдыха" : "Окна смены нет: свежий день, отдых или сдвиг выезда";
    lf.title = auto ? `Сдвиг выезда ≥ отдыха (${st.rest || 9} ч): день свежий. Впиши свой остаток, если смену нужно уменьшить` : "ЧЧ:ММ · ↑ ↓ — шаг 15 мин";
    $(".ec-wk").hidden = st.team;
    request();
  }
  async function request() {
    if (inFlight) { again = true; return; }
    inFlight = true;
    try {
      const r = await fetch("/api/eta-plan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(params()) });
      const d = await r.json();
      if (d && d.ev) {
        S = d;
        S.at = (h) => S.etd + h * 3600e3;
        S.wr = weekDeadline();
        render();
      }
    } catch (e) { /* сеть — оставляем прошлый расклад */ }
    inFlight = false;
    if (again) { again = false; request(); }
  }
  // v3.333: срок недельного отдыха внутри расчёта (раньше ETA) — время и км по линии; иначе нет отметки
  const euDay = (ms) => new Intl.DateTimeFormat("en-CA", { timeZone: EU_TZ }).format(ms);   // сутки по поясу калькулятора (Берлин), как строки дней
  function weekDeadline() {
    const d = st.wkDl;
    // срок раньше ETA, либо после ETA, но не позже чем через 2 ч или в тот же день
    // в ожидании выгрузки успевает отстоять недельный, начав до срока — предупреждать не о чем
    if (d && S.ev.some((e) => e.k === "z" && e.t1 - e.t0 >= 24 && S.at(e.t0) <= d.ms)) return null;
    if (!d || !(d.ms > S.etd) || (d.ms >= S.eta && d.ms - S.eta > 2 * 3600e3 && euDay(d.ms) !== euDay(S.eta))) return null;
    let km = 0;
    for (const e of S.ev) {
      const a = S.at(e.t0), b = S.at(e.t1);
      if (d.ms >= b) { km = e.km1; continue; }
      km = e.k === "d" && b > a ? e.km0 + (e.km1 - e.km0) * (d.ms - a) / (b - a) : e.km0;
      break;
    }
    return { ms: d.ms, km, h: d.h, after: d.ms >= S.eta };
  }
  function render() {
    if (!panel || !S) return;
    $(".ec-etd").textContent = fdt(new Date(S.etd));
    $(".ec-eta").textContent = fdt(new Date(S.eta));
    $(".ec-dur").textContent = hm((S.eta - S.etd) / 3600e3);
    $(".ec-drv").innerHTML = "(" + ICO.drive + " " + hmm(S.drive) + ")";
    drawStrip();
    drawDays();
    drawExt();
    drawMapSoon();
  }
  // v3.39: 10-й час у соло — вручную, «+1 ч» на дне вождения (день N — до N-го отдыха)
  function drawExt() {
    const box = $(".ec-ext");
    if (!box) return;
    if (st.team) { box.innerHTML = ""; return; }
    const n = S.ev.filter((e) => e.k === "r").length + 1;
    box.innerHTML = '<span class="ec-mut2">10-й час</span>' + Array.from({ length: n }, (_, i) =>
      `<button type="button" data-i="${i}" class="${st.ext.has(i) ? "on" : ""}" title="День ${i + 1}: вождение 10 ч вместо 9">д${i + 1} +1 ч</button>`).join("") + extNote();
  }
  // подсказка: 10-й час первого дня упёрся в окно смены — отдых начинается ровно в его конце, прибавка меньше часа
  function extNote() {
    const r1 = S.ev.find((e) => e.k === "r");
    if (!st.ext.has(0) || !S.win0 || !r1 || Math.abs(S.at(r1.t0) - S.win0) > 120000) return "";
    return `<span class="ec-mut2 ec-ext-note">окно смены до ${ft(new Date(S.win0))}: 10-й час ограничен им, прибавка меньше часа</span>`;
  }

  // ---------- шкала рейса: полоса, кровати и км, полночь и даты, ручки отдыха ----------
  const pos = (ms) => Math.max(0, Math.min(100, (ms - S.etd) / ((S.eta - S.etd) || 1) * 100));
  function midnights() {
    return euDays(S.etd, S.eta).map((x) => x.ms).filter((ms) => ms > S.etd && ms < S.eta);
  }
  function span(e) {
    const a = new Date(S.at(e.t0)), b = new Date(S.at(e.t1));
    return fd(a) === fd(b) ? fd(a) + " " + ft(a) + "–" + ft(b) : fdt(a) + " – " + fdt(b);
  }
  function tip(e) {
    const h = e.t1 - e.t0;
    if (e.k === "d") return "Вождение " + span(e) + " · " + hmm(h) + " · " + Math.round(e.km0).toLocaleString("ru-RU") + " → " + km(e.km1);
    if (e.k === "b") return "Перерыв " + span(e) + " · 0:45";
    if (e.k === "z") return "Отдых в ожидании выгрузки " + span(e) + " · " + hmm(h);
    if (e.k === "q") return "Ждём выгрузку " + span(e) + " · " + hmm(h);
    if (e.k === "s") return "Стоянка на точке " + span(e) + " · 0:30 (работа, не перерыв)";
    const kind = restKind(e);
    return "Отдых " + span(e) + " · " + hmm(h) + (kind ? " · " + kind : "");
  }
  // v3.481: точки трипа (из строки Флота) на шкале и в таблице дней. Время — те же ETA, что во Флоте (местное время точки),
  // на шкале место — по км; на карте ⏱ клик по метке центрирует точку. С расчётом ⏱ (езда без остановок) метки могут расходиться — так задумано.
  const escapeAttr = (t) => String(t).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  function tripPts() { const s = st.src; return s && !s.ptsOff && Array.isArray(s.pts) ? s.pts : []; }   // точки маршрута: сдвиг, отдых, состав их не убирают — только другой маршрут или свои км
  function wallOf(txt) {
    const m = String(txt || "").match(/(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2})/);
    return m ? { d: +m[1], mo: +m[2], min: +m[3] * 60 + +m[4] } : null;
  }
  function tableDays() { return euDays(S.etd - Date.now() > 15 * 60e3 ? Date.now() : S.etd, S.eta + 1); }
  function ptInDays(w, days) { return !!w && days.some((x) => x.w.getUTCDate() === w.d && x.w.getUTCMonth() + 1 === w.mo); }
  function ptTip(p) {
    const nm = (STOP_NUM[p.n] || p.n) + " " + (p.name || "—");
    return p.done ? nm + " · пройдена" + (p.at ? " " + p.at + " лок." : "") : nm + " · ETA " + (p.eta ? p.eta + " лок." : "—") + (p.km != null ? " · " + km(p.km) : "");
  }
  function kmMs(k0) {
    const ds = S.ev.filter((e) => e.k === "d");
    const e = ds.find((x) => k0 <= x.km1 + 1e-6);
    if (!e) return S.eta;
    return S.at(e.t0 + Math.max(0, Math.min(1, (k0 - e.km0) / ((e.km1 - e.km0) || 1))) * (e.t1 - e.t0));
  }
  function ptsStripHtml() {
    const arr = tripPts().filter((p) => !p.done && p.km != null && p.km <= S.dist + 0.5).map((p) => ({ p, x: pos(kmMs(p.km)) })).sort((a, b) => a.x - b.x);
    if (!arr.length) return "";
    const last = [];
    const html = arr.map(({ p, x }) => {
      let l = 0; while (last[l] != null && x - last[l] < 3.4) l++;
      last[l] = x;
      return `<span class="ec-pt" data-n="${p.n}" data-km="${p.km}" style="left:${x.toFixed(2)}%;top:${l * 15}px" title="${escapeAttr(ptTip(p))}">${p.n}</span>`;
    }).join("");
    return `<div class="ec-ptr" style="height:${last.length * 15}px">${html}</div>`;
  }
  function ptsDayHtml(day) {
    const wd = day.w.getUTCDate(), wm = day.w.getUTCMonth() + 1, lane = [];
    // непройденная точка на пути калькулятора — там же, где на верхней полосе (по раскладу ⏱), иначе метка попадала в отдых
    const planned = (p) => { if (p.done || p.km == null || p.km > S.dist + 0.5) return null;
      const u = wall(kmMs(p.km)); return { d: u.getUTCDate(), mo: u.getUTCMonth() + 1, min: u.getUTCHours() * 60 + u.getUTCMinutes() }; };
    return tripPts().map((p) => ({ p, w: planned(p) || wallOf(p.done ? p.at : p.eta) })).filter((o) => o.w && o.w.d === wd && o.w.mo === wm)
      .sort((a, b) => a.w.min - b.w.min).map(({ p, w }) => {
        const x = w.min / 1440 * 100;
        let l = 0; while (lane[l] != null && x - lane[l] < 2.6) l++;
        lane[l] = x;
        return `<span class="ec-pt dp${p.done ? " done" : ""}" data-n="${p.n}" data-km="${p.done ? "" : p.km}" style="left:${x.toFixed(2)}%;margin-left:${l * 13}px" title="${escapeAttr(ptTip(p))}">${p.n}</span>`;
      }).join("");
  }
  function passedLine() {
    const days = tableDays(), arr = tripPts().filter((p) => p.done && !ptInDays(wallOf(p.at), days));
    return arr.length ? `<div class="ec-passed">пройдено: ${arr.map((p) => `<span title="${escapeAttr(ptTip(p))}">${STOP_NUM[p.n] || p.n}</span>`).join(" ")}</div>` : "";
  }
  function drawStrip() {
    const tot = (S.eta - S.etd) / 3600e3 || 1, rs = S.ev.filter((e) => e.k === "r"), mids = midnights(), dr = st.drag;
    const bar = S.ev.map((e) => `<div class="${e.k}" title="${tip(e)}" style="width:${((e.t1 - e.t0) / tot * 100).toFixed(3)}%"></div>`).join("");
    const pins = rs.map((e) => `<span class="ec-pin" style="left:${pos(S.at((e.t0 + e.t1) / 2))}%" title="${tip(e)}">${Math.round(e.km0)}${ICO.rest}</span>`).join("");
    const lab = (e) => '<span class="ec-dlab">' + (dr.side === "l" ? "встаёт " + fdt(new Date(S.at(e.t0))) : hm(e.t1 - e.t0) + (restKind(e) ? " · " + restKind(e) : "")) + "</span>";
    const hdls = rs.map((e) => {
      const aL = dr && dr.i === e.i && dr.side === "l", aR = dr && dr.i === e.i && dr.side === "r";
      return `<div class="ec-hdl l${aL ? " act" : ""}" tabindex="0" role="slider" aria-label="Начало отдыха ${e.i + 1}" aria-valuetext="${fdt(new Date(S.at(e.t0)))}" data-i="${e.i}" data-side="l" style="left:${pos(S.at(e.t0))}%">${aL ? lab(e) : ""}</div>` +
             `<div class="ec-hdl${aR ? " act" : ""}" tabindex="0" role="slider" aria-label="Длина отдыха ${e.i + 1}" aria-valuetext="${hm(e.t1 - e.t0)}" data-i="${e.i}" data-side="r" style="left:${pos(S.at(e.t1))}%">${aR ? lab(e) : ""}</div>`;
    }).join("");
    $(".ec-strip").innerHTML =
      `<div class="ec-above">${pins}</div><div class="ec-bar">${bar}</div>` +
      `<div class="ec-ov">${mids.map((d) => `<div class="ec-mid" style="left:${pos(d)}%"></div>`).join("")}${S.wk ? `<div class="ec-wkl" style="left:${pos(S.wk.ms)}%"></div>` : ""}${S.wr ? `<div class="ec-wkl ec-wrl" title="Срок недельного отдыха (${S.wr.h}ка) ${fdt(new Date(S.wr.ms))} — ${S.wr.after ? "срок вскоре после ETA" : "ETA позже"}" style="left:${pos(S.wr.ms)}%"></div>` : ""}</div>` +
      `<div class="ec-hs">${hdls}</div>` +
      `<div class="ec-ticks">${mids.map((d) => `<div class="ec-tick" style="left:${pos(d)}%"><span>${fd(new Date(d))}</span></div>`).join("")}</div>` + ptsStripHtml();
    $(".ec-wnote").innerHTML = passedLine() + (S.wk
      ? `<div class="ec-warn" title="Клик — показать на карте (зум 7)">⚠ Недельный остаток ${hmm(S.wkLeft)} кончается ${fdt(new Date(S.wk.ms))} на ${km(S.wk.km)} — только отметка, ETA не сдвигаем.</div>` : "")
      + (S.wr ? `<div class="ec-warn ec-warn-wr" title="Клик — показать на карте (зум 7)">⚠ Недельный отдых (${S.wr.h}ка) должен начаться до ${fdt(new Date(S.wr.ms))} (на ${km(S.wr.km)}) — ${S.wr.after ? "срок вскоре после ETA" : "ETA позже срока"}, только отметка.</div>` : "");
  }

  // ---------- остаток после выгрузки: от прибытия штриховка «вождения ещё» (зелёная) и «окно смены ещё» (серая) ----------
  // Данные — dayLeft / winLeft из /api/eta-plan (тот же движок). Рисуем от прибытия; если окно смены идёт за полночь — строкой следующего дня.
  function remInfo() {
    if (S.dayLeft == null || S.winLeft == null) return null;   // и при 0 км (машина уже на последней точке): остаток от текущего момента
    const drive = Math.max(0, Math.min(S.dayLeft, S.winLeft)), win = Math.max(0, S.winLeft);
    return { drive, win, tail: Math.max(0, win - drive), winEnd: S.eta + win * 3600e3 };
  }
  function remHatch(d0, d1, len) {
    const r = remInfo();
    if (!r || S.eta >= d1 || r.winEnd <= d0) return "";
    const cl = (x) => Math.min(d1, Math.max(d0, x));
    const x0 = cl(S.eta), xd = cl(S.eta + r.drive * 3600e3), xw = cl(r.winEnd);
    const one = (a, b, cls, t) => b > a ? `<i class="${cls}" title="${t}" style="left:${((a - d0) / len * 100).toFixed(3)}%;width:${((b - a) / len * 100).toFixed(3)}%"></i>` : "";
    return one(x0, xd, "rd", "Вождения ещё " + hmm(r.drive) + " после прибытия") +
           one(xd, xw, "rw", "Окно смены ещё " + hmm(r.tail) + " сверх вождения, до " + ft(new Date(r.winEnd)));
  }
  function remNote() {
    const r = remInfo();
    if (!r) return "";
    return `<div class="ec-rem"><span class="rd-k"></span>вождения ещё ${hmm(r.drive)} <span class="rw-k"></span>окно смены до ${ft(new Date(r.winEnd))} (ещё ${hmm(r.win)})</div>`;
  }

  // ---------- расклад по дням: строка на сутки 00–24, вождение (км), остаток ----------
  function drawDays() {
    // v3.226: блок дней начинается с сегодняшнего дня, даже если выезд сдвинут на завтра: дни до выезда — «стоим»-строки
    const nowMs = Date.now(), waiting = S.etd - nowMs > 15 * 60e3;
    const ri = remInfo(), endMs = ri ? Math.max(S.eta, ri.winEnd) : S.eta;   // день после прибытия — если там ещё окно смены
    const rows = [], days = euDays(waiting ? nowMs : S.etd, endMs + 1);
    let cum = 0;
    for (let di = 0; di < days.length; di++) {
      const day = days[di], d0 = day.ms, d1 = di + 1 < days.length ? days[di + 1].ms : fromWall(day.w.getTime() + 86400e3), len = d1 - d0;
      if (d0 >= endMs) break;
      const tail = d0 >= S.eta;   // строка после дня прибытия: только остаток смены
      let drv = 0, kmd = 0;
      const segs = S.ev.map((e) => {
        const a = S.at(e.t0), b = S.at(e.t1), s = Math.max(a, d0), f = Math.min(b, d1);
        if (f <= s) return "";
        if (e.k === "d") { drv += (f - s) / 3600e3; kmd += (f - s) / 3600e3 * SPEED; }
        return `<i class="${e.k}" title="${tip(e)}" style="left:${((s - d0) / len * 100).toFixed(3)}%;width:${((f - s) / len * 100).toFixed(3)}%"></i>`;
      }).join("");
      const rem = remHatch(d0, d1, len);
      const ws = Math.max(d0, nowMs), we = Math.min(d1, S.etd);
      const wt = waiting && we > ws
        ? `<i class="wt" title="Стоим до выезда ${fdt(new Date(S.etd))}" style="left:${((ws - d0) / len * 100).toFixed(3)}%;width:${((we - ws) / len * 100).toFixed(3)}%">выезд ${fdt(new Date(S.etd))}</i>` : "";
      const wk = S.wk && S.wk.ms >= d0 && S.wk.ms < d1 ? `<i class="w" title="Недельный остаток кончился ${ft(new Date(S.wk.ms))}" style="left:${((S.wk.ms - d0) / len * 100).toFixed(3)}%"></i>` : "";
      // v3.59: ручки отдыха и в таблице по дням — те же, что на шкале (тянуть отдых прямо здесь)
      const wr = S.wr && S.wr.ms >= d0 && S.wr.ms < d1 ? `<i class="w wr" title="Срок недельного отдыха (${S.wr.h}ка) ${ft(new Date(S.wr.ms))} — ${S.wr.after ? "срок вскоре после ETA" : "ETA позже"}" style="left:${((S.wr.ms - d0) / len * 100).toFixed(3)}%"></i>` : "";
      const hd = S.ev.filter((e) => e.k === "r").map((e) => {
        const dr = st.drag, act = (side) => dr && dr.i === e.i && dr.side === side ? " act" : "";
        const one = (side, ms, aria) => ms >= d0 && ms < d1
          ? `<div class="ec-hdl${side === "l" ? " l" : ""}${act(side)}" tabindex="0" role="slider" aria-label="${side === "l" ? "Начало" : "Длина"} отдыха ${e.i + 1}" aria-valuetext="${aria}" data-i="${e.i}" data-side="${side}" style="left:${((ms - d0) / len * 100).toFixed(3)}%"></div>` : "";
        return one("l", S.at(e.t0), fdt(new Date(S.at(e.t0)))) + one("r", S.at(e.t1), hm(e.t1 - e.t0));
      }).join("");
      cum += kmd;
      rows.push(`<span class="ec-dl">${WD[day.w.getUTCDay()]} ${fd(d0)}</span><div class="ec-day" data-len="${len}">${[6, 12, 18].map((h) => `<span class="gl" style="left:${h / 24 * 100}%"></span>`).join("")}${wt}${segs}${rem}${wk}${wr}${hd}${ptsDayHtml(day)}</div>` +
        (tail ? `<span class="ec-dv"></span><span class="ec-dr"></span>` :
        `<span class="ec-dv">${hmm(drv)} <span>(${km(kmd)})</span></span><span class="ec-dr">${S.eta <= d1 ? "🏁 " + ft(new Date(S.eta)) : km(Math.max(0, S.dist - cum))}</span>`));
    }
    const axis = Array.from({ length: 13 }, (_, k) => `<span style="left:${k * 2 / 24 * 100}%">${k * 2}</span>`).join("") +
                 Array.from({ length: 25 }, (_, h) => `<i class="${h % 2 ? "" : "e"}" style="left:${h / 24 * 100}%"></i>`).join("");
    $(".ec-days").innerHTML = remNote() + `<div class="ec-dgrid"><span></span><div class="ec-hr">${axis}</div><span class="ec-dv">${ICO.drive} <span>(км)</span></span><span class="ec-dr">остаток</span>${rows.join("")}</div>`;
  }

  // ---------- ручки отдыха: правая — длина, левая — весь отдых раньше ----------
  // v3.59: один обработчик на шкалу (.ec-strip) и на таблицу по дням (.ec-days);
  // на дне 1 px = len / ширина строки (data-len), на шкале — весь рейс / ширина шкалы
  function bindStrip() {
    [$(".ec-strip"), $(".ec-days")].forEach(bindDrag);
  }
  // синие точки тянутся мышкой: «хочу быть там позже» — растягиваем последний отдых перед точкой, а без отдыха — сдвигаем выезд.
  // Захват указателя — только после 3 px движения, иначе пропал бы клик по метке (центрует карту)
  function bindPtDrag(box) {
    let down = null;
    box.addEventListener("pointerdown", (e) => {
      const m = e.target.closest(".ec-pt:not(.done)"), q = m ? Number(m.dataset.km) : NaN;
      if (!m || e.button || !S || !(q <= S.dist + 0.5)) return;
      e.preventDefault();
      const track = m.parentElement, w = track.getBoundingClientRect().width || 1;
      const spanH = track.dataset.len ? Number(track.dataset.len) / 3600e3 : (S.eta - S.etd) / 3600e3;
      let i = null;   // отдых после последнего ожидания выгрузки: более ранний ожидание «съест»
      for (const ev of S.ev) {
        if (ev.k === "d" && q <= ev.km1 + 1e-6) break;
        if (ev.k === "r") i = ev.i; else if (ev.k === "q" || ev.k === "z") i = null;
      }
      down = { i, x0: e.clientX, hpp: spanH / w, id: e.pointerId };
    });
    box.addEventListener("pointermove", (e) => {
      if (!down) return;
      if (!e.buttons) { down = null; st.drag = null; return; }
      if (!st.drag) {
        if (Math.abs(e.clientX - down.x0) < 3) return;
        st.drag = { pt: true, i: down.i, v0: down.i == null ? st.shH : st.extras[down.i] || 0 };
        box.setPointerCapture(down.id);
      }
      const dr = st.drag, v = Math.max(0, Math.round((dr.v0 + (e.clientX - down.x0) * down.hpp) * 4) / 4);
      if (v === (dr.i == null ? st.shH : st.extras[dr.i] || 0)) return;
      if (dr.i == null) setSh(v); else st.extras[dr.i] = v;
      calc();
    });
    const up = () => { down = null; if (st.drag && st.drag.pt) { st.drag = null; calc(); } };
    box.addEventListener("pointerup", up);
    box.addEventListener("pointercancel", up);
  }
  function bindDrag(box) {
    bindPtDrag(box);
    box.addEventListener("pointerdown", (e) => {
      const h = e.target.closest(".ec-hdl");
      if (!h) return;
      e.preventDefault();
      const i = Number(h.dataset.i), side = h.dataset.side;
      const track = h.parentElement.dataset.len ? h.parentElement : box;
      const w = track.getBoundingClientRect().width || 1;
      const spanH = track.dataset.len ? Number(track.dataset.len) / 3600e3 : (S.eta - S.etd) / 3600e3;
      st.drag = { i, side, x0: e.clientX, v0: (side === "l" ? st.shifts : st.extras)[i] || 0, hpp: spanH / w };
      box.setPointerCapture(e.pointerId);
      calc();
    });
    box.addEventListener("pointermove", (e) => {
      const dr = st.drag;
      if (!dr || dr.pt) return;
      const dh = (e.clientX - dr.x0) * dr.hpp, store = dr.side === "l" ? st.shifts : st.extras;
      const v = Math.max(0, Math.round((dr.v0 + (dr.side === "l" ? -dh : dh)) * 4) / 4);
      if (v !== (store[dr.i] || 0)) { store[dr.i] = v; calc(); }
    });
    const end = () => {
      const dr = st.drag;
      if (!dr || dr.pt) return;
      if (dr.side === "l") {          // раньше начала дня не сдвинуть — запоминаем, сколько вышло на деле
        const r = S.ev.find((x) => x.k === "r" && x.i === dr.i);
        if (r) st.shifts[dr.i] = r.shift;
      }
      st.drag = null;
      calc();
    };
    box.addEventListener("pointerup", end);
    box.addEventListener("pointercancel", end);
    box.addEventListener("dblclick", (e) => {
      const h = e.target.closest(".ec-hdl");
      if (!h) return;
      delete (h.dataset.side === "l" ? st.shifts : st.extras)[Number(h.dataset.i)];
      calc();
    });
    box.addEventListener("keydown", (e) => {
      const h = e.target.closest(".ec-hdl");
      if (!h || (e.key !== "ArrowRight" && e.key !== "ArrowLeft")) return;
      e.preventDefault();
      const i = Number(h.dataset.i), side = h.dataset.side, store = side === "l" ? st.shifts : st.extras;
      store[i] = Math.max(0, (store[i] || 0) + (e.key === "ArrowRight" ? 0.25 : -0.25) * (side === "l" ? -1 : 1));
      calc();
      const again = box.querySelector(`.ec-hdl[data-i="${i}"][data-side="${side}"]`);
      if (again) again.focus();
    });
  }

  // ---------- v3.31: мини-карта — линия маршрута строки, нарезанная по раскладу ----------
  const MAP_KEY = "eta-calc-map";
  const ZONE_KM = 40;                 // точка отдыха примерная (70 км/ч) — кружок ±40 км
  const CODE_MAX_KM = 80;             // дальше — кода нет (AT, CH без своих кодов — не подставлять соседский)
  let refBtn = null, unitData = null, unitFor = "";
  async function loadUnit(fresh) {              // v3.51: своя машина на мини-карте — позиция из Mapon (/api/units)
    const num = (st.src && st.src.unit) || "";
    if (num !== unitFor) unitData = null;
    unitFor = num;
    if (!num || !window.UnitsLayer) { unitData = null; return; }
    const u = await UnitsLayer.findUnit(num, fresh).catch(() => null);
    if (unitFor === num) { unitData = u; unitShown = u ? { lat: u.lat, lng: u.lng } : null; unitGlide++; drawMapSoon(); }
  }
  // v3.300: живая машина на мини-карте — как на карте Флота (v3.299): опрос /api/positions раз в 30 с, пока Калькулятор открыт,
  // карта не свёрнута и вкладка видна; 5 мин без мыши / клавиатуры — пауза; едущая плывёт ровно 30 с, стоящая — быстро
  const LIVE_POLL_MS = 30000, LIVE_IDLE_MS = 5 * 60 * 1000, LIVE_GLIDE_MS = 30000, LIVE_QUICK_MS = 1500;
  let unitMk = null, unitShown = null, unitGlide = 0, liveAct = Date.now(), livePaused = false;
  const liveOk = () => !document.hidden && isOpen() && !st.mapFolded && !!unitFor && !!gmap;
  function liveNote() {
    liveAct = Date.now();
    if (livePaused) { livePaused = false; if (liveOk()) pollUnit(); }
  }
  ["mousemove", "keydown", "pointerdown", "wheel", "touchstart"].forEach((ev) => window.addEventListener(ev, liveNote, { passive: true, capture: true }));
  function glideUnit(to, ms) {
    const from = unitShown ? { lat: unitShown.lat, lng: unitShown.lng } : null;
    const token = ++unitGlide;
    if (!from || !window.requestAnimationFrame || Math.abs(from.lat - to.lat) + Math.abs(from.lng - to.lng) < 0.00005
        || Math.abs(from.lat - to.lat) + Math.abs(from.lng - to.lng) > 0.2) { unitShown = { lat: to.lat, lng: to.lng }; drawMapSoon(); return; }
    const t0 = performance.now();
    const step = (now) => {
      if (unitGlide !== token) return;
      const k = Math.min(1, (now - t0) / ms);
      const e = ms > LIVE_QUICK_MS ? k : (k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2);
      unitShown = { lat: from.lat + (to.lat - from.lat) * e, lng: from.lng + (to.lng - from.lng) * e };
      if (unitMk && unitMk.getMap()) unitMk.setPosition(unitShown);
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  async function pollUnit() {
    const num = unitFor;
    if (!num || !unitData) return;
    try {
      const d = await fetch("/api/positions?t=" + Date.now()).then((r) => r.json());
      if (unitFor !== num) return;
      const nrm = (x) => String(x || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
      const u = (d.units || []).find((x) => nrm(x.number) === nrm(num) && x.lat != null && x.lng != null);
      if (!u) return;
      const drv = u.st === "driving";
      unitData = Object.assign({}, unitData, { lat: u.lat, lng: u.lng, st: u.st, dir: u.dir });
      if (unitMk && unitMk.getMap()) unitMk.setIcon(UnitsLayer.icon(unitData));
      glideUnit(u, drv ? LIVE_GLIDE_MS : LIVE_QUICK_MS);
    } catch (e) { /* без сети — оставляем как есть */ }
  }
  setInterval(() => {
    if (!liveOk()) return;
    if (Date.now() - liveAct > LIVE_IDLE_MS) { livePaused = true; return; }
    pollUnit();
  }, LIVE_POLL_MS);
  let wkPt = null, wrPt = null, ptsPt = {};   // v3.419: точки «недельный остаток кончился» / «срок недельного отдыха» на карте — по клику на плашку центрируем, зум 7
  document.addEventListener("click", (ev) => {
    const w = ev.target.closest && ev.target.closest(".ec-wnote .ec-warn");
    const pt = w && (w.classList.contains("ec-warn-wr") ? wrPt : wkPt);
    if (pt && gmap) { gmap.setCenter(pt); gmap.setZoom(7); }
  });
  document.addEventListener("click", (ev) => {   // v3.481: клик по метке точки — она на мини-карте ⏱ (зум 8)
    const m = ev.target.closest && ev.target.closest(".ec-pt:not(.done)"), q = m && ptsPt[m.dataset.n];
    if (q && gmap) { gmap.setCenter(q); gmap.setZoom(8); }
  });
  let gmap = null, lays = [], codes = null, codesLoading = false, mapRaf = 0, lineKey = "", lineCache = null;
  function mapFold(folded, init) {
    st.mapFolded = folded;
    $(".ec-msec").classList.toggle("folded", folded);
    $(".ec-mtg").textContent = (folded ? "▸" : "▾") + " Карта";
    if (!init) { try { localStorage.setItem(MAP_KEY, folded ? "0" : "1"); } catch (e) { /* ignore */ } }
    if (!folded) { st.mapFit = true; drawMapSoon(); }
  }
  function drawMapSoon() {
    if (mapRaf) return;
    mapRaf = requestAnimationFrame(() => { mapRaf = 0; drawMap(); });
  }
  function loadCodes() {
    if (codes || codesLoading) return;
    codesLoading = true;
    fetch("/api/region-codes").then((r) => r.json()).then((d) => { codes = d.codes || []; drawMapSoon(); })
      .catch(() => { codes = []; });
  }
  function codeAt(lat, lng) {
    if (!codes || !codes.length) return "";
    const k = Math.cos(lat * Math.PI / 180);
    let best = Infinity, code = "";
    for (const c of codes) {
      const d = (c.lat - lat) ** 2 + ((c.lng - lng) * k) ** 2;
      if (d < best) { best = d; code = c.code; }
    }
    return Math.sqrt(best) * 111.2 <= CODE_MAX_KM ? code : "";
  }
  // линия строки: точки и накопленные метры (считаем один раз на линию)
  function line(enc) {
    if (lineKey === enc && lineCache) return lineCache;
    const path = google.maps.geometry.encoding.decodePath(enc), cum = [0];
    for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + google.maps.geometry.spherical.computeDistanceBetween(path[i - 1], path[i]));
    lineKey = enc; lineCache = { path, cum, len: cum[cum.length - 1] || 1 };
    return lineCache;
  }
  function pointAt(L, m) {
    m = Math.max(0, Math.min(L.len, m));
    let lo = 0, hi = L.cum.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (L.cum[mid] <= m) lo = mid; else hi = mid; }
    const a = L.path[lo], b = L.path[hi], seg = (L.cum[hi] - L.cum[lo]) || 1;
    return google.maps.geometry.spherical.interpolate(a, b, (m - L.cum[lo]) / seg);
  }
  function slice(L, m0, m1) {
    const out = [pointAt(L, m0)];
    for (let i = 0; i < L.path.length; i++) if (L.cum[i] > m0 && L.cum[i] < m1) out.push(L.path[i]);
    out.push(pointAt(L, m1));
    return out;
  }
  // v3.131: плашка «на точке» — после любой отрисовки (и с маркерами, и с короткой линией маршрута) центр по машине и свой зум
  function focusMap(lat, lng, z, label) {
    st.focus = { lat, lng, z, label };
    if (st.mapFolded) mapFold(false, true);   // v3.335: «Показать» из Truck Info раскрывает свёрнутую карту (выбор диспетчера не перезаписываем)
    else drawMapSoon();
  }   // v3.330: label — маркер Truck Info
  function drawMap() {
    drawMapBody();
    const f = st.focus;
    if (!f) return;
    st.focus = null;
    if (gmap && isOpen() && !st.mapFolded) {
      google.maps.event.trigger(gmap, "resize");
      gmap.setCenter({ lat: f.lat, lng: f.lng }); gmap.setZoom(f.z);
      if (f.label && window.dropTruckPin) window.dropTruckPin(gmap, f.lat, f.lng, f.label);
    }
  }
  function drawMapBody() {
    if (!panel || !isOpen() || st.mapFolded) return;
    const enc = st.src && st.src.polyline, pins = !enc && st.src && st.src.pins, box = $(".ec-mbox");
    if (enc && !S) return;
    box.classList.toggle("empty", !enc && !pins);
    $(".ec-mnote").textContent = enc ? "точки отдыха примерные: 70 км/ч, ±" + ZONE_KM + " км" : (pins ? "машина уже на точке — маршрута нет" : "");
    if (st.src && st.src.unitOnly) {            // v3.159: только маркер машины (пройденная точка), без маршрута
      box.classList.remove("empty");
      $(".ec-mnote").textContent = "";
      if (!window.googleMapsReady || !window.google) return;
      if (!gmap) {
        gmap = MapsCommon.make($(".ec-map"), { disableDefaultUI: true });
        refBtn = MapsCommon.refreshBtn(gmap, () => loadUnit(true));
        if (window.ObjLayer) ObjLayer.attach(gmap);
      }
      refBtn.hidden = true;
      lays.forEach((o) => o.setMap(null));
      const u = st.src.unitOnly;
      lays = [new google.maps.Marker({ map: gmap, position: { lat: u.lat, lng: u.lng }, title: "Машина", zIndex: 5,
        icon: { path: google.maps.SymbolPath.CIRCLE, scale: 7, fillColor: "#2f6fd6", fillOpacity: 1, strokeColor: "#fff", strokeWeight: 2 },
        label: st.src.unit ? { text: st.src.unit, className: "ul-lab ec-plate", fontSize: "11px", fontWeight: "600", color: "#1a1a1a" } : null })];
      return;
    }
    if (!enc && !pins) return;
    if (!window.googleMapsReady || !window.google || !google.maps.geometry) return;
    loadCodes();
    if (!gmap) {
      gmap = MapsCommon.make($(".ec-map"), { disableDefaultUI: true });   // v3.50: общий конфиг
      refBtn = MapsCommon.refreshBtn(gmap, () => loadUnit(true));                           // v3.51: ↻ — своя машина
      if (window.ObjLayer) ObjLayer.attach(gmap);   // v3.55: объекты Mapon — 🏭
    }
    const unitNum = (st.src && st.src.unit) || "";
    refBtn.hidden = !unitNum;
    if (unitNum && unitFor !== unitNum) loadUnit(true);
    lays.forEach((o) => o.setMap(null));
    lays = [];
    if (!enc) {                                 // v3.112: маршрута нет (км 0) — маркеры машины и точки
      const pu = pins.unit, ptg = pins.target;
      lays.push(new google.maps.Marker({ map: gmap, position: { lat: pu[0], lng: pu[1] }, title: "Машина", zIndex: 2,
        icon: { path: google.maps.SymbolPath.CIRCLE, scale: 7, fillColor: "#2f6fd6", fillOpacity: 1, strokeColor: "#fff", strokeWeight: 2 },
        label: st.src.unit ? { text: st.src.unit, className: "ul-lab ec-plate", fontSize: "11px", fontWeight: "600", color: "#1a1a1a" } : null }));
      lays.push(new google.maps.Marker({ map: gmap, position: { lat: ptg[0], lng: ptg[1] }, title: "Точка", zIndex: 3,
        icon: { path: google.maps.SymbolPath.CIRCLE, scale: 9, fillColor: "#2ea043", fillOpacity: 1, strokeColor: "#fff", strokeWeight: 2 },
        label: { text: "уже на точке", className: "ul-lab ec-plate", fontSize: "11px", fontWeight: "600", color: "#1a1a1a" } }));
      if (st.mapFit) {                          // v3.151: таргет в центре, зум 15
        gmap.setCenter({ lat: ptg[0], lng: ptg[1] }); gmap.setZoom(15);
        st.mapFit = false;
      }
      return;
    }
    const L = line(enc), k = L.len / ((S.dist || 1) * 1000);   // км расклада → метры линии
    const add = (o) => { lays.push(o); return o; };
    // v3.51: подписи — на белых плашках, как номера машин (ul-lab)
    const dot = (pos, color, scale, title, label) => add(new google.maps.Marker({
      map: gmap, position: pos, title, zIndex: label ? 3 : 2,
      icon: { path: google.maps.SymbolPath.CIRCLE, scale, fillColor: color, fillOpacity: 1, strokeColor: "#fff", strokeWeight: 2,
              labelOrigin: new google.maps.Point(0, -16 / scale) },
      label: label ? { text: label, className: "ul-lab ec-plate", fontSize: "11px", fontWeight: "600", color: "#1a1a1a" } : null,
    }));
    // v3.451: промежуточные точки (клик по ②…) — квадрат с номером и пунктирным кольцом; после первой из них линия — синий пунктир
    const viaM = (v) => {                        // метры линии до ближайшей к точке вершины
      let bi = 0, bd = Infinity;
      L.path.forEach((p, i) => { const d = google.maps.geometry.spherical.computeDistanceBetween(p, new google.maps.LatLng(v.lat, v.lng)); if (d < bd) { bd = d; bi = i; } });
      return L.cum[bi];
    };
    const vias = (st.src.via || []).map((v) => Object.assign({}, v, { m: viaM(v) }));
    const cut = vias.length ? Math.min.apply(null, vias.map((v) => v.m)) : Infinity;
    let day = 0;
    S.ev.forEach((e) => {
      if (e.k === "d") {
        const a0 = e.km0 * 1000 * k, a1 = e.km1 * 1000 * k;
        if (a0 < cut) add(new google.maps.Polyline({ map: gmap, path: slice(L, a0, Math.min(a1, cut)),
          strokeColor: day % 2 ? "#0F6E56" : "#1D9E75", strokeOpacity: 0.95, strokeWeight: 5 }));
        if (a1 > cut) add(new google.maps.Polyline({ map: gmap, path: slice(L, Math.max(a0, cut), a1), strokeOpacity: 0, clickable: false,
          icons: [{ icon: { path: google.maps.SymbolPath.CIRCLE, fillColor: "#2f6fd6", fillOpacity: 1, strokeOpacity: 0, scale: 2.5 }, offset: "0", repeat: "9px" }] }));
      } else if (e.k === "q" || e.k === "z") {
        dot(pointAt(L, e.km0 * 1000 * k), "#B4B2A9", 6, tip(e));
      } else if (e.k === "s") {
        dot(pointAt(L, e.km0 * 1000 * k), "#6f9de0", 4, "Стоянка на точке " + span(e) + " · 0:30");
      } else if (e.k === "b") {
        dot(pointAt(L, e.km0 * 1000 * k), "#EF9F27", 4, "Перерыв " + span(e) + " · 0:45");
      } else {
        day++;
        const p = pointAt(L, e.km0 * 1000 * k), code = codeAt(p.lat(), p.lng()), kind = restKind(e);
        add(new google.maps.Circle({ map: gmap, center: p, radius: ZONE_KM * 1000, strokeColor: "#5F5E5A", strokeOpacity: 0.6,
          strokeWeight: 1, fillColor: "#B4B2A9", fillOpacity: 0.25, clickable: false }));
        dot(p, "#5F5E5A", 7, "Отдых " + hm(e.t1 - e.t0) + (kind ? " (" + kind + ")" : "") + " · с " + fdt(new Date(S.at(e.t0))) +
          (code ? " · " + code : "") + " · " + km(e.km0), "🛏" + (code ? " " + code : ""));
      }
    });
    ptsPt = {}; tripPts().forEach((p) => { if (!p.done && p.km != null && p.km <= S.dist + 0.5) ptsPt[p.n] = pointAt(L, Math.min(p.km, S.dist) * 1000 * k); });
    wkPt = S.wk ? pointAt(L, S.wk.km * 1000 * k) : null; wrPt = S.wr ? pointAt(L, S.wr.km * 1000 * k) : null;
    if (S.wk) dot(pointAt(L, S.wk.km * 1000 * k), "#c0392b", 5, "Недельный остаток кончился " + fdt(new Date(S.wk.ms)));
    if (S.wr) dot(pointAt(L, S.wr.km * 1000 * k), "#9400ff", 6, "Срок недельного отдыха (" + S.wr.h + "ка) " + fdt(new Date(S.wr.ms)) + " · " + km(S.wr.km), "⚠ " + S.wr.h + "ка");
    // v3.51: старт — машина кружком, как на картах Флота / Локатора; без машины — плашка 📍 ETD
    if (unitNum && unitData && window.UnitsLayer) {
      const drv = unitData.st === "driving";
      // v3.264: машина в Mapon дальше ~20 км от начала линии — расчёт строки старый (линия и отдыхи от прежнего места)
      const p0 = L.path[0], dLat = (unitData.lat - p0.lat()) * 111, dLng = (unitData.lng - p0.lng()) * 111 * Math.cos(p0.lat() * Math.PI / 180);
      if (Math.hypot(dLat, dLng) > 20) $(".ec-mnote").textContent = "данные строки устарели — машина уже в другом месте, нажмите ↻ у строки";
      unitMk = add(new google.maps.Marker({ map: gmap, position: unitShown || { lat: unitData.lat, lng: unitData.lng }, zIndex: 5,
        icon: UnitsLayer.icon(unitData), title: UnitsLayer.title(unitData) + "\nETD " + fdt(new Date(S.etd)),
        label: { text: String(unitData.number), className: "ul-lab " + (drv ? "ul-drv" : "ul-std"), color: "#1a1a1a", fontSize: "12px", fontWeight: "600" } }));
    } else if (unitNum) {
      dot(L.path[0], "#1a1a1a", 5, unitNum + " · ETD " + fdt(new Date(S.etd)));
    } else {
      dot(L.path[0], "#1a1a1a", 5, "Старт · ETD " + fdt(new Date(S.etd)), "📍 " + fdt(new Date(S.etd)));
    }
    const etaMk = dot(L.path[L.path.length - 1], "#2f6fd6", 6, "ETA " + etaLoc(S.eta) + " · " + km(S.dist),
      ((g) => (typeof STOP_NUM !== "undefined" && g && STOP_NUM.indexOf(g) > 0 ? g : "🏁"))(String((st.src && st.src.point) || "").charAt(0)) + " " + etaLoc(S.eta));   // v3.452: вместо флажка — номер точки, до которой считаем (① … по значку, у которого кликнули)
    vias.forEach((v) => {                       // v3.451: квадрат с номером и пунктирным кольцом; подсказка — таргет и ETA
      const svg = "<svg xmlns='http://www.w3.org/2000/svg' width='36' height='36'><circle cx='18' cy='18' r='14' fill='white' fill-opacity='0.55' stroke='#2f6fd6' stroke-width='1.5' stroke-dasharray='3 3'/><rect x='10' y='10' width='16' height='16' rx='3' fill='#2f6fd6' stroke='white' stroke-width='2'/><text x='18' y='22.5' font-family='Arial,sans-serif' font-size='11' font-weight='700' fill='white' text-anchor='middle'>" + v.n + "</text></svg>";
      add(new google.maps.Marker({ map: gmap, position: { lat: v.lat, lng: v.lng }, zIndex: 4,
        title: STOP_NUM[v.n] + " " + v.target + (v.eta ? "\nETA " + v.eta : ""),
        icon: { url: "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(svg), scaledSize: new google.maps.Size(36, 36), anchor: new google.maps.Point(18, 18) } }));
    });
    etaMk.addListener("click", () => {          // v3.153: клик по плашке таргета на карте — таргет в центре, зум 15
      const tp = L.path[L.path.length - 1];
      focusMap(tp.lat(), tp.lng(), 15);
    });
    if (st.mapFit) {                            // v3.153: авто-зум — весь маршрут до таргета в кадре (зум не крупнее 15)
      st.mapFit = false;
      google.maps.event.trigger(gmap, "resize");
      const bounds = new google.maps.LatLngBounds();
      L.path.forEach((p) => bounds.extend(p));
      gmap.fitBounds(bounds, 40);
      google.maps.event.addListenerOnce(gmap, "idle", () => { if (gmap.getZoom() > 15) gmap.setZoom(15); });
    }
  }

  // ---------- открыть / закрыть ----------
  const isOpen = () => !!panel && panel.classList.contains("open");
  function open() {
    if (window.matchMedia("(max-width: 767px)").matches) return;
    if (!panel) build();
    if (typeof Notebook !== "undefined" && Notebook.close) Notebook.close();   // открыта одна панель за раз
    if (window.fleetMapPanel) window.fleetMapPanel.close();
    if (window.fleetBellPanel) window.fleetBellPanel.close();   // v3.422
    if (typeof sideMarginFix === "function") sideMarginFix();       // v3.32: левый край не скачет
    panel.classList.add("open");
    panel.setAttribute("aria-hidden", "false");
    document.body.classList.add("calc-open");
    st.mapFit = true;
    calc();
  }
  function close() {
    if (!isOpen()) return;
    setCalcUnit("");                                  // v3.148: ⏱ закрыт — строка больше не «в работе»
    panel.classList.remove("open");
    panel.setAttribute("aria-hidden", "true");
    document.body.classList.remove("calc-open");
  }

  document.addEventListener("DOMContentLoaded", () => {
    tab = document.getElementById("calc-tab");
    if (!tab) return;
    tab.addEventListener("click", (e) => { e.stopPropagation(); isOpen() ? close() : open(); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && isOpen() && !st.drag) close(); });
  });

  // v3.32: «⏱ Послать в калькулятор» из From → To — открыть и залить
  function openWith(r) {
    open();
    if (isOpen()) fromRow(r);
  }

  // v3.410: Truck Info показал тягач — подставляем номер в From (позицию подтянет калькулятор сам)
  function setFrom(no) {
    const f = $("#ec-from");
    if (!isOpen() || !f || !no || f.value.trim() === no) return;
    f.value = no;
    ftCalc();
  }

  return { open, close, isOpen, fromRow, openWith, focusMap, setFrom };
})();
window.etaCalc = EtaCalc;
