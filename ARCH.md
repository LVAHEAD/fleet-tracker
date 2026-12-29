# F.ETA.T — устройство и предметные правила

Читать только перед работой с кодом (не для обсуждений, `//нб`, `//напомни`).

## Структура

Монолит разбит на модули (v3.00–v3.05, `REFACTOR.md`). Что где искать:

| Модуль | Что внутри |
|---|---|
| `app.py` | точка входа gunicorn: `app = create_app()` |
| `fetat/__init__.py` | `APP_VERSION`, `create_app()` — Flask с `root_path` = корень проекта, регистрация Blueprints |
| `fetat/config.py` | переменные окружения, папка `data/`, часовые пояса (Europe/Riga, Europe/Berlin; перевод часов — `utils/timefmt`) |
| `fetat/utils/` | `geo` (haversine, polyline, WKT, GPS), `timefmt`, `text` |
| `fetat/clients/mapon.py` | unit/list, группы, тахограф, daily_activities, объекты, стоянки; семафор на 4 запроса, повтор при «Request limit» |
| `fetat/clients/google_routes.py` | computeRoutes, кеш маршрутов, along-route, счётчик квоты |
| `fetat/clients/geocode.py` | Nominatim / Photon |
| `fetat/clients/sheets.py` | чтение листов «Fleet Tracker — данные» |
| `fetat/clients/firestore.py` | Firestore REST |
| `fetat/clients/nakordoni.py` | фид запретов движения: запросы, кеш, блокировки |
| `fetat/clients/monitoring.py` | счётчик запросов к Routes API (Cloud Monitoring), ряд по 5 мин для `/gusage` с разбивкой по ключу, методу и коду ответа |
| `fetat/domain/tacho.py` | простой ETA, движок `plan` (v3.39 — один на Флот, From → To и калькулятор), `tacho_eta`, `calc_plan`, окно смены / ночь (`shift_window_end`, `country_tz`), недельный отдых, лимиты 56/90 ч, `FRESH_SOLO_TACHO` |
| `fetat/domain/ferries.py` | v3.191: паромы Германия ↔ Финляндия — порты, линии (часы + Gate-In), `find_ferry`; используется в `calc_extra_stops` |
| `fetat/domain/point_visits.py` | визиты траков у точек адресной базы (load / unload, ≥ 10 мин, 300 м): пишет сбор стоянок (`stops_history.collect_unit`), коллекция `point_visits`; `/api/point-visits`, блок «Визиты» в `static/addr-tab.js` |
| `fetat/domain/routing_rules.py` | паромы, Инсбрук, обход Швейцарии (кандидаты коридоров, «впритык»), waypoints |
| `fetat/domain/bans.py` | сборка фида запретов, запреты по пути, ночь Австрии для MAN, бренд по VIN, страны по маршруту |
| `fetat/domain/regions.py` | коды регионов (ESxx, NO01…), ближайший код, страна |
| `fetat/domain/points.py` | разбор точки/таргета, ✓ пройдено, «на объекте» |
| `fetat/domain/trailers.py` | реф (допуск по уставке), сцепка тягач–прицеп, вес с CAN тягача (`truck_weight`, v3.34) |
| `fetat/domain/addresses.py` | адресная база, FIN/EE → База |
| `fetat/domain/freights.py` | база фрахтов, контрактники, похожие рейсы |
| `fetat/domain/dispatchers.py` | лист «Диспетчеры»: инициалы, цвета, кто назначает; список по умолчанию; `can_assign` |
| `fetat/services/fleet_calc.py` | строка Флота: `calc_row(payload) -> (ответ, код)` и блоки `_unit_status`, `_add_trailer_info`, `_apply_points_done`, `_add_tacho`, `_add_route_context`, `_add_code_badges`; следующие точки `calc_extra_stops` |
| `fetat/services/last_calc.py` | последний готовый расчёт строк (память + документ `fleet_last_calc/all`, запись раз в 10 мин): `/m` показывает прежние ETA «на ЧЧ:ММ», пока считается новое; на расчёт не влияет |
| `fetat/services/gusage.py` | лог `/gusage`: наш счёт (`routes_stats`) и счёт Google по суткам Google и часам Риги (ключи, ошибки), текст для Claude; прогноз месяца `month_forecast` |
| `fetat/services/corridors.py` | точки маршрута по правилам + выбор коридора через Google, когда «впритык» (`resolve_waypoints`, `fleet_waypoints_resolved`); v3.32 — выбор диспетчера (`corridor` в трипе / From → To) и меню с км (`corridor_options`, `/api/corridors`) |
| `fetat/services/route_calc.py` | From → To: `route_calc(payload) -> (ответ, код)`, мультимаршрут с паромами |
| `fetat/store/fleet_store.py` | общий Флот: Firestore / память, права на удаление, 🔒, корзина 7 дней, проверка полей; архив завершённых трипов `fleet_done` (навсегда) |
| `fetat/services/trip_hist.py` | v3.493: история трипа (Mapon route/list → `domain/trip_history`) для ⏱ и архива; очередь дозаписи завершённых трипов в `fleet_hist` (зовёт `/api/warm`) |
| `fetat/api/docs.py`, `fetat/services/trip_docs.py`, `fetat/domain/trip_docs.py`, `fetat/store/docs_store.py`, `fetat/clients/gdrive.py` | v3.502: документы трипа (`static/trip-docs.js`): файлы на Google Диске (OAuth `drive.file`), записи — Firestore `fleet_docs`, счётчик `fleet_done.docs_n`, доступ к Диску — `fetat_secrets/gdrive` |
| `fetat/domain/trip_archive.py`, `fetat/services/trip_codes.py` | v3.495: вкладка «Архив трипов» (`static/trip-archive.js`): запись `fleet_done` → трип для списка; коды зон первой загрузки / последней выгрузки |
| `fetat/api/meta.py` | `/`, `/api/me`, `/api/changelog`, `/api/google-usage`, `/gusage`, `/api/google-usage/log`; `current_user_email` (IAP) |
| `fetat/api/mapon.py` | `/api/units` (v3.38: у тягачей — координаты, едет / стоит, курс — слой `static/units-layer.js`), `/api/truck-info`, `/api/nearest-units`, `/api/mapon-units`, `/api/mapon-objects`, `/api/mapon-check` ; v3.446: разбит — `mapon_objects.py` (выгрузки юнитов / объектов, объект у точки), `mapon_rating.py` (подписки тахографа, рейтинг экипажей), `mapon_reefer.py`, `mapon_check.py`, `mapon_stops.py` (стоянки, паркинги); тот же `bp`, подключаются в конце `mapon.py` |
| `fetat/api/calc.py` | `/api/calc`, `/api/route` → services; `/api/eta-plan` — расклад калькулятора (v3.39) |
| `fetat/api/pallets.py`, `static/palletnik.html` | v3.510: вкладка «Паллетник» (iframe): раскладка паллет в рефе; прицепы — в браузере, шаблоны — `/api/pallet-templates`, Firestore `fetat_pallet_tmpl`, стандартные — в коде (`STD`) |
| `fetat/api/reference.py` | `/api/region-codes`, `/api/locate`, `/api/addresses`, `/api/freights`, `/api/bans` |
| `fetat/api/fleet.py` | `/api/fleet*`: чтение, sync (смена `disp` — только назначающий), 🔒, корзина, восстановление, импорт; завершить / вернуть / список завершённых (`complete`, `reopen`, `done` — хозяин или назначающий); `/api/dispatchers` |
| `static/fleet-data.js`, `side-panels.js`, `fleet-rows.js`, `row-calc.js`, `app.js` | фронтенд Флота (v3.444: бывший один `app.js`, части грузятся по порядку, общие глобальные): данные строк и списки → правые панели → отрисовка строк и обработчики → расчёт и автообновление → запуск и вкладки. Код, который при загрузке вызывает функцию, должен стоять не раньше её части. Тесты ищут текст во всех частях — `tests/appjs.py` |
| `static/map-core.js` | карта Флота (v3.71, вынесено из app.js): `initMap`, машины, таргеты, плашки, кластеры, `drawRoute`; грузится до `app.js` |
| `static/dispatchers.js` | диспетчер строки и фильтр «Мои / Все» (v3.80, вынесено из app.js): `ownFilter`, `fleetMe`, `rowDisp`, `rowPassesOwn`, `DISP_LIST`, `loadDispatchers`, `dispHtml`; грузится до `app.js` |
| `static/fleet-sort-filter.js` | сортировка Флота и фильтр L/O (v3.79, вынесено из app.js): `sortMode`, `manualOrder`, `displayOrder`, `loFilter`, `computeOrder`, `orderedRows`, `rowLoKind`, `stripeRow`, `rowPassesFilter`; переменные присваиваются и из `app.js`; грузится до `app.js` |
| `static/unit-filter.js` | фильтр по машинам во Флоте (v3.204): клик по заголовку «Машина» — окно с галочками и поиском (как фильтр по клиентам, те же классы `.client-flt-pop`), `unitFilter` (localStorage `fleet-unit-filter`), чистые функции `unitKey`, `unitList`, `rowPassesUnit` (в `rowPassesFilterWith` после клиента, `awaitsComplete` раньше); пустые строки без машины видны всегда; тест `tests/test_v3204.py`; грузится до `app.js` |
| `static/multi-trip.js` | машина в нескольких трипах (v3.247): трипы машины по всему Флоту (`unitKey`); `markMultiTrips` (из `renderRowsTail` и после правки машины) — синий пунктир `.mt-dot` под номером, title поля переезжает в карточку; наведение 1 с — карточка `.mt-card` (по дате ①, цвет диспетчера, стык ETA последней точки ↔ ① следующего, клик — к строке); `multiTripWarn` — `openSwapPop` при вводе номера; галочка «только машины с 2+ трипами» — `unitMultiOnly` в `unit-filter.js` (localStorage `fleet-unit-multi`); v3.305 — `drawGapLines` (из `drawRoute`): у выбранного не первого трипа линии «машина → конец предыдущего (прямая)» и «конец предыдущего → ① (по дорогам, `/api/trip-gap` с `line`)» в цвет диспетчера предыдущего; v3.306 — `mtKmOverride`: КМ ① (ячейка и бейдж) от последней точки предыдущего незаконченного трипа, только показ; грузится после `unit-filter.js`, до `app.js` |
| `static/done-marks.js` | отметки ✓ «пройдено» на клиенте (v3.78, вынесено из app.js): `keepDoneSeen`, `remapDone`, `applyDoneClasses`, `toggleDone`, `doneEtaHtml`; сам расчёт — `domain/points.py`; грузится до `app.js` |
| `static/corridor-menu.js` | плашка ⛰ и меню выбора коридора (v3.77, вынесено из app.js): `corridorChip`, `corridorMenu`, `COR_TUNNEL`; для Флота и From → To (`route-tab.js`); грузится до `app.js` |
| `static/foreign-edits.js` | чужая правка (v3.76, вынесено из app.js): красная рамка и плашка «✎ кто», `markForeign`, `clearChg`; грузится до `app.js` |
| `static/row-comments.js` | комментарий строки и точек (v3.75, вынесено из app.js): `comBtnHtml`, `comOf`, `showComPop`, `openComEditor`, слушатели; грузится до `app.js` |
| `static/trailer-link.js` | привязка прицепа к тягачу (v3.74, вынесено из app.js): `linkTrailer`, `linkTrailerRowToTruck`, `unlinkTrailer`, редактор `openTrailerEditor`, клики в таблице; грузится до `app.js` |
| `static/trailer-swap.js` | перецеп — смена тягача у прицепа (v3.108; v3.109 — обмен с чужой строкой): точка с траком в цели = встреча; по ✓ вопрос «Передать …?» (галочка «Обмен»), `applyTransfer` / `undoTransfer` (след `point.swap` = {from, to, at, pair}, у ① — `row.swap`), `exchangeSlot` / `applyExchange` / `undoExchange` (встреча в чужой строке), строки сами не удаляются, `ptLo` (тип точки нейтральный у встречи и перецепа), значок ⇄; чистые функции проверяют `tests/test_v3108.py`, `tests/test_v3109.py` (node); грузится до `app.js` |
| `static/row-alerts.js` | тревоги строки Флота (v3.73, вынесено из app.js): мало топлива ⛽ и реф ❄ — мигание до клика «увидел», задержка рефа 30 мин, `alertTitle`; состояние в localStorage; грузится до `app.js` |
| `static/delivery-check.js` | окна Delivery / TimeSlot (v3.72, вынесено из app.js): `parseDeliveryWindow`, `deliveryCheck`, `slotCheck`, `extrasLate`, `parseEta`, `mkDate`; чистые функции, грузится до `app.js` |
| `static/bell-panel.js` (+ `bell-panel.css`) | 🔔 вкладка «Напоминания» (v3.422): 4-й язычок справа, панель со всеми `bell` из строк Флота (секции Сработали / Скоро / Ждут / Отложено / История), читает через `window.kmBell` (km-bell.js); данных не хранит |
| `static/eta-calc.js` | ⏱ ETA-калькулятор (v3.28): панель справа; v3.39 — расклад с сервера (`/api/eta-plan`, движок Флота), тянучка отдыха и «+1 ч» на дне — параметрами; v3.31 — `fromRow` (данные строки: `calc_seed` из `domain/tacho`), мини-карта по линии строки |
| `data/` | `region_codes.json`, `region_codes_geonames.json` |
| `tests/` | unittest + фикстуры; код через `A` из `tests/__init__.py` (ищет имя во всех модулях, подмена ставится везде) |

Новый эндпоинт — в подходящий Blueprint (`bp.route`), логика — в services/domain. Внутри обработчика `current_app`, не `app`.
Зависимости идут только вниз: `api → services → domain + clients → utils/config`.
`domain` не импортирует Flask и `requests`: в сеть — только через `fetat.clients`. Следит `tests/test_structure.py`.

## Предметные правила (не ломать)

- **Скорость для расчётов — 70 км/ч.** ETA / ETD и время в From → To — вверх до 15 мин (везде).
- **ETA — один движок** (v3.39, `domain/tacho.py`: `plan`): Флот (`tacho_eta`), From → To (ETD → ETA при выезде
  сейчас: From1 машина — по её тахографу, иначе соло со свежего дня) и ⏱ калькулятор (`calc_plan`, `/api/eta-plan`).
- **Тахограф:**
  - экипаж — до 18 ч вождения в сутки, отдых 9 ч, окно смены 21 ч;
  - одиночка — 9 ч вождения; 10-й час — только вручную (⋯ у строки Флота «+1 ч сегодня», в калькуляторе «д N +1 ч»);
    4:30 → перерыв 45 мин; отдых 9 ч (пока остались сокращения) или 11 ч, первый — по `daily_rest_min` из Mapon;
  - отдых — чистые 9 / 11 ч, без запаса (+1 ч / +30 мин убраны в v3.39);
  - окно смены соло — 15 ч; смена хоть частично в 00:00–04:00 (местное время страны, где машина) — 11 ч
    (9 вождения + 2 остальное): открыта 00:00–04:00 — 11 ч; после 04:00 — до 15 ч, но не дальше 00:00, а если ночь
    не обойти — 11 ч от начала (что больше). Первый день — от начала смены по Mapon;
  - недельные 24/45 сам расчёт не ставит (диспетчер; в калькуляторе — растянуть отдых);
  - лимит 56/90 ч — только одиночка и только отметка: ETA не сдвигаем (и на ②③);
  - погрузка / выгрузка во времени не учитывается — чистые км / время.
- **Маршруты:**
  - ИТ ↔ Бенелюкс: коридор может выбрать диспетчер (v3.32, поле `corridor` трипа) — выбор важнее правила; туннели Монблан ~261 € / Фрежюс 255 €;
  - Италия ↔ Германия — через Австрию (Инсбрук); из Тироля — только через Куфштайн (v3.29), не Фернпасс / Арльберг;
  - Тироль ↔ север (Германия, Бенелюкс, Скандинавия, Балтика; конец отрезка севернее 48.0° с.ш.) — всегда через Куфштайн (v3.325, `in_tyrol` в `routing_rules.py`: 46.9–47.65° с.ш., 10.5–12.3° в.д.), поверх паромных точек; на юг (Италия) и в Австрию — без правила;
  - Италия ↔ Бенелюкс и восток Франции (Эльзас, Лотарингия, Франш-Конте) — никогда через Швейцарию: самый короткий из Инсбрук (→ Куфштайн) / Монблан / Фрежюс по прямой; если два лучших ближе 5 % — решает Google (v3.26);
  - Норвегия/Швеция: из Италии — Росток–Гедсер + Хельсингёр–Хельсингборг; из ES/PT/Бенелюкс/FR — Путтгарден–Рёдбю + Хельсингёр–Хельсингборг; из Германии — Путтгарден, Росток только если точка восточнее 11.8° в.д. (v3.187, `ROSTOCK_EAST_LNG`; терминал Варнемюнде 12.09).
- **Австрия, 22:00–05:00:** у всех MAN нет L-наклейки, у DAF/Volvo она есть. Это только предупреждение 🚫, ETA не сдвигаем.
- **ADR не возим.** ADR-запреты скрыты.
- **FIN/EE как страна = База** (Baza Parking, Riga). Конкретная точка в Эстонии — напрямую.
- Прицепы в Mapon к тягачам не привязаны. Сцепку подтверждает человек.
- Фрахты: «2650+400» — берём только 2650; «6729/5500» — берём первую цену.
  Цены контрактников (SeaBorn, Kesko, GreenFood, Bama) в рыночную оценку не берём.

## Переменные окружения

`MAPON_API_KEY`, `GOOGLE_API_KEY`, `GOOGLE_MAPS_JS_KEY`, `HEAD_TRUCK_GROUP_ID` (62269),
`SHEET_ID`, `ADDRESS_SHEET`, `FREIGHT_SHEET`, `SETTINGS_SHEET`, `DISP_SHEET`,
`FLEET_STORE` (`memory` — для локального запуска без Firestore), `FLEET_ADMINS`, `GOOGLE_CLOUD_PROJECT`, `GDRIVE_CLIENT_ID`, `GDRIVE_CLIENT_SECRET` (v3.502).
Заданы в сервисе Cloud Run. Автодеплой их не трогает.

## Проверка перед `//кодим`

Тесты пишем на поведение (Python или node). Проверки «в файле есть такая строка» не добавляем: чистка 27.12.

- `python -m py_compile` по всем `.py`;
- `python -m pytest -q tests` — все зелёные (без pytest: `python -m unittest discover -s tests -t .` — без `-t .` падает; тесты-функции unittest пропускает);
- список маршрутов совпадает с эталоном;
- `tests/test_replay.py` совпадает с эталоном. Если поведение меняется намеренно (обычный билд с фичей) — пересобрать эталон: `python3 tests/replay_run.py "$PWD" "$PWD/tests/fixtures/replay_golden.json"` и проверить diff глазами;
- в отчёте Владимиру — что проверить руками после деплоя (чек-лист в `REFACTOR.md`).
