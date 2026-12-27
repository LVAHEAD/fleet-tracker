/*
Fleet ETA Tracker — расходы Google Cloud за месяц, плашка «€» рядом со счётчиком G. Видна только аккаунтам Владимира
(плашка есть в разметке только у них). Сервер читает выгрузку биллинга раз в сутки, после 07:00.
*/
(function () {
  const el = document.getElementById("g-cost");
  if (!el) return;
  const eur = (n, c) => Number(n || 0).toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + (c === "EUR" ? " €" : " " + c);
  async function load() {
    try {
      const d = await (await fetch("/api/gcp-cost")).json();
      el.hidden = false;
      el.classList.remove("gu-ok", "gu-err");
      if (d.error || d.empty) {
        el.textContent = "€ ?";
        el.classList.add("gu-err");
        el.title = d.error ? "Расходы Google Cloud недоступны: " + d.error : "Расходы Google Cloud: в выгрузке пока нет данных за этот месяц";
        return;
      }
      el.textContent = eur(d.net, d.currency);
      el.classList.add("gu-ok");
      el.title = [
        "Google Cloud — к оплате за этот месяц",
        `${eur(d.net, d.currency)} (без скидок и бесплатных объёмов было бы ${eur(d.gross, d.currency)})`,
        ...d.services.map((s) => `  ${s.name}: ${eur(s.net, d.currency)}`),
        d.upto ? `Данные по ${d.upto}` : "",
        "Обновляется раз в сутки. Клик — отчёт в Google Cloud",
      ].filter(Boolean).join("\n");
    } catch (e) { el.hidden = false; el.textContent = "€ ?"; el.classList.add("gu-err"); el.title = "Расходы Google Cloud: ошибка запроса"; }
  }
  load();
  setInterval(load, 60 * 60 * 1000);
})();
