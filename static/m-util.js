/* v3.455: чистые функции мобильной страницы /m (карточка 11 и шапка 8 из песочницы 8.12): единый вид даты окна «дд/мм чч:мм»,
цвет шапки карточки по цвету диспетчера (контраст текста), буквы клиентов B G K. Опирается на parseDeliveryWindow (delivery-check.js —
грузится раньше). Тест на node: tests/test_m_util.py (нет node — пропуск). */

const M_LETTERS = { B: "bama", G: "greenfood", K: "kesko" };   // как CLIENT_LETTERS в client-filter.js (по началу названия клиента)
const M_LETTER_TAGS = ["VL", "VJ"];                             // кнопки B G K — только у этих диспетчеров (решение Владимира 8.12)
const M_DISP_COLORS = { VL: "#d9d9d9", VJ: "#f6b26b", JZ: "#8e7cc3", JB: "#93c47d", AA: "#ff00ff", VV: "#ff6969" };   // запасные, пока не пришёл лист «Диспетчеры»

function mClientOk(letters, name) {
  if (!letters || !letters.length) return true;
  const k = String(name || "").toLowerCase().replace(/\s+/g, "");
  return letters.some((l) => M_LETTERS[l] && k.startsWith(M_LETTERS[l]));
}

// окно точки в одном виде: «дд/мм чч:мм»; только день — «дд/мм»; дни подряд — «дд/мм–дд/мм»; в пределах дня — «дд/мм чч:мм–чч:мм»
function mFmtWin(s) {
  if (!s) return "";
  let w = null;
  try { w = parseDeliveryWindow(s); } catch (e) { /* ignore */ }
  if (!w) return String(s);
  const p2 = (n) => String(n).padStart(2, "0");
  const dm = (d) => p2(d.getDate()) + "/" + p2(d.getMonth() + 1), hm = (d) => p2(d.getHours()) + ":" + p2(d.getMinutes());
  const same = (a, b) => a.toDateString() === b.toDateString();
  const at = (x, h, m) => x && x.getHours() === h && x.getMinutes() === m;
  const a = w.start, b = w.end;
  if (a && b && at(a, 0, 0) && at(b, 23, 59)) return same(a, b) ? dm(a) : dm(a) + "–" + dm(b);
  if (!a && b) return at(b, 23, 59) ? dm(b) : dm(b) + " " + hm(b);
  if (a && b) {
    if (+a === +b) return dm(a) + " " + hm(a);
    if (same(a, b)) return dm(a) + " " + hm(a) + "–" + hm(b);
    return dm(a) + " " + hm(a) + " – " + dm(b) + " " + hm(b);
  }
  return String(s);
}

function mLum(h) {
  const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
const M_DARK = "#1d2330";
// фон шапки: цвет диспетчера; если тёмный текст на нём даёт контраст < 5.5 (фиолетовый, малиновый) — фон темнее на 32 %
function mDeep(h) {
  if (!/^#[0-9a-f]{6}$/i.test(h || "")) return "#eef0f4";
  if ((mLum(h) + 0.05) / (mLum(M_DARK) + 0.05) >= 5.5) return h;
  return "#" + [1, 3, 5].map((i) => Math.round(parseInt(h.slice(i, i + 2), 16) * 0.68).toString(16).padStart(2, "0")).join("");
}
// цвет текста на фоне: тёмный или белый — с большим контрастом
function mTextOn(h) {
  const L = mLum(h);
  return (L + 0.05) / (mLum(M_DARK) + 0.05) >= 1.05 / (L + 0.05) ? M_DARK : "#fff";
}
