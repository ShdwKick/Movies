# «Начал смотреть» — план реализации

> **Для исполнителя:** задачи идут по порядку, шаги отмечаются чекбоксами
> (`- [ ]`). Каждая задача заканчивается проверяемым результатом и коммитом.

**Цель:** «Смотреть» перестаёт отмечать фильм просмотренным и только
запоминает, что его начали; виджет при следующей загрузке страницы
спрашивает «Посмотрели?», и звезда подтверждает просмотр вместе с оценкой.

**Как:** два новых столбца в `movie_marks` (`started_at`, `postponed`), два
новых роута (`POST /movies/:id/started`, `POST /movies/:id/postpone`),
`GET /api/unrated` начинает отдавать две популяции с признаком `pending`, а
виджет получает второй режим карточки. Из клиента уходит снек «Отмечено
просмотренным» с «Отменить» и передача `watchedAt` в теле `POST .../watched`.

**Стек:** ванильный JS/HTML/CSS без сборки и зависимостей; Node 24,
`node:sqlite`.

**Дизайн:** [`2026-11-30-nachatoe-k-prosmotru-design.md`](2026-11-30-nachatoe-k-prosmotru-design.md)

## Глобальные ограничения

- Зависимостей не добавлять: ни `package.json`, ни `node_modules`.
- Новых CSS-токенов не заводить.
- Отметку просмотра внутри комнаты (`POST /rooms/:id/movies/:kpId/watched`)
  не трогать.
- Старые данные не мигрировать: уже отмеченные просмотренными записи
  остаются такими и попадают в виджет как «Оцените».
- Столбцы добавлять тем же приёмом, что уже есть в `server.js`: массив
  `ALTER TABLE ... ADD COLUMN` в `try/catch`.
- Комментарии в коде — по-русски, в стиле файла.
- Вместо тестов — `node --check` плюс ручная проверка в браузере на
  `node dev.mjs` (тест-раннера в проекте нет).

## На что смотреть в ревью

1. **Фильм начат и в тот же заход подтверждён через меню плитки**
   («Отметить просмотренным») — виджет не должен потом спрашивать про него
   «Посмотрели?».
2. **Повторные нажатия «Смотреть»** по одному фильму — `started_at` не
   должен сдвигаться, иначе фильм вечно «начат только что» и не доживает
   до следующего захода.
3. **Третье «Ещё нет»** — фильм перестаёт показываться, но остаётся в
   «Хочу посмотреть» и в базе; счётчик «ещё N» не должен его считать.
4. **Аноним жмёт «Смотреть»** — ни запроса `/started`, ни увода на вход.
5. **Запись, пришедшая из комнаты или импорта** (watched=1, оценки нет) —
   карточка показывает «Оцените» и «Не смотрел», а не «Посмотрели?».

---

### Задача 1: Ветка

- [ ] **Шаг 1: Ветка от main**

```bash
cd /Users/a1/Documents/BurningHouse/Movies && git checkout main && git checkout -b started-list
```

- [ ] **Шаг 2: Коммит дизайна и плана**

```bash
git add docs/ && git commit -m "docs: дизайн и план «начал смотреть»"
```

---

### Задача 2: Схема и роуты

**Файлы:**
- Правка: `server.js` — массив `ALTER TABLE` (~стр. 340), `stmt` (~стр. 540
  рядом с `markSetWatched`), роут `/movies/:id/watched` (~стр. 2600)

**Интерфейсы:**
- Производит: `POST /api/movies/:kinopoiskId/started` → `{ mark }`.
  Проставляет `started_at = now`, **только если его ещё нет**; `watched`,
  `score` и `personal_list` не трогает. 404, если фильма нет в кэше.
- Производит: `POST /api/movies/:kinopoiskId/postpone` → `{ mark }`.
  `postponed = postponed + 1`.
- Оба требуют входа: в `isPublicGetRoute` не добавляются (это POST).

- [ ] **Шаг 1: Столбцы**

В существующий массив `ALTER TABLE` добавить
`"ALTER TABLE movie_marks ADD COLUMN started_at INTEGER"` и
`"ALTER TABLE movie_marks ADD COLUMN postponed INTEGER NOT NULL DEFAULT 0"`,
и те же два столбца — в `CREATE TABLE movie_marks` для чистых баз.
Комментарием: `started_at` — «нажал Смотреть», это НЕ `watched_at`;
`postponed` — сколько раз человек ответил «Ещё нет».

- [ ] **Шаг 2: Запросы**

Рядом с `markSetWatched`:

- `markSetStarted` — апсерт, выставляющий `started_at`; при конфликте
  `started_at = COALESCE(movie_marks.started_at, excluded.started_at)`, тот
  же приём, что у `watched_at` в `markSetWatched`. Комментарием — зачем
  COALESCE: иначе повторный клик сдвигал бы дату и фильм никогда не
  доживал бы до «следующего захода» (п. 2 из «на что смотреть»).
- `markPostpone` — `UPDATE movie_marks SET postponed = postponed + 1,
  updated_at = ? WHERE user_id = ? AND kinopoisk_id = ?`.

- [ ] **Шаг 3: Подтверждение убирает фильм из «Хочу посмотреть»**

В `applyRatedMark` добавить `stmt.personalListDelete.run(userId,
kinopoiskId)`. Комментарием — почему именно сюда: раньше запись из
`personal_list` удалял `POST /movies/:id/watched`, который дёргало
«Смотреть»; после задачи 4 play его не зовёт, и без этой строки
подтверждённый оценкой фильм остался бы в списке навсегда. Импорт оценок
идёт через ту же функцию — там удаление тоже верное.

- [ ] **Шаг 4: Роуты**

Рядом с существующим `seg[3] === "watched"`: ветки `"started"` и
`"postpone"`, только `POST`, иначе 405; `movieByKpId` для 404 — всё как у
соседа.

- [ ] **Шаг 5: Проверить**

```bash
cd /Users/a1/Documents/BurningHouse/Movies && node --check server.js
```

На запущенном `dev.mjs`, в консоли под логином:

```js
await api('/movies/301/started', { method: 'POST' })
```

Ожидаемо: 200. Повторный вызов — `started_at` в базе **не изменился**
(п. 2). `postpone` увеличивает счётчик. Без входа оба — 401 (п. 4). Оценка фильма,
лежащего в «Хочу посмотреть», убирает его оттуда (`GET /my-list` больше его
не отдаёт).

- [ ] **Шаг 6: Коммит**

```bash
git add server.js && git commit -m "Record when a movie was started instead of assuming it was watched"
```

---

### Задача 3: `/api/unrated` отдаёт две популяции

**Файлы:**
- Правка: `server.js` — `unratedList`/`unratedCount` (~стр. 590), роут
  `/unrated` (~стр. 2560)

**Интерфейсы:**
- Производит: `GET /api/unrated?limit=N&startedBefore=<ms>` →
  `{ movies: [{ kinopoiskId, title, year, posterUrl, genres, watchedAt,
  pending }], total }`.
  - `pending: true` — начато и не подтверждено: `started_at IS NOT NULL AND
    watched = 0 AND postponed < 3 AND started_at < startedBefore`.
  - `pending: false` — просмотрено без оценки: `watched = 1 AND score IS
    NULL` (комнаты, импорт, старые записи).
  - Порядок — `COALESCE(started_at, watched_at) DESC`.
  - `startedBefore` — момент загрузки страницы у клиента, мс. Отсутствует
    или больше `now` → берём `now` (чужим часам не доверяем, но и ломаться
    из-за них не должны).
- Потребляет из задачи 2: столбцы `started_at`, `postponed`.

- [ ] **Шаг 1: Запросы**

`unratedList` и `unratedCount` переписать под `WHERE` с двумя ветками,
объединёнными `OR`, и признаком `pending` в выборке (например
`mm.watched = 0 AS pending`). `unratedCount` — тот же `WHERE` и тот же
`JOIN movies`, что у списка (JOIN уже есть, не терять: иначе `total`
разойдётся с выдачей).

- [ ] **Шаг 2: Роут**

Читать `startedBefore` из `query`, зажать как описано выше, передать в оба
запроса. В payload добавить `pending: !!r.pending`.

- [ ] **Шаг 3: Проверить**

```bash
cd /Users/a1/Documents/BurningHouse/Movies && node --check server.js
```

В браузере под логином: начать один фильм (`/started`), один отметить
просмотренным без оценки. `await api('/unrated?limit=10&startedBefore=' +
(Date.now() + 1000))` — в выдаче оба, у первого `pending: true`, у второго
`false` (п. 5). С `startedBefore` на час раньше начатого — начатого в
выдаче нет. После трёх `postpone` фильм пропадает и из `movies`, и из
`total` (п. 3).

- [ ] **Шаг 4: Коммит**

```bash
git add server.js && git commit -m "Serve started-but-unconfirmed movies alongside unrated watched ones"
```

---

### Задача 4: Клиент

**Файлы:**
- Правка: `assets/app.js` — `openAndMarkWatched` (~стр. 965),
  `buildRateLayer` (~стр. 394), `loadRateQueue` (~стр. 364)
- Правка: `index.html` — `#rateWidgetLayerTpl` (кикер переезжает в слой)

**Интерфейсы:**
- Потребляет из задач 2–3: `POST /movies/:id/started`,
  `POST /movies/:id/postpone`, поле `pending` в `/unrated`.
- Отдаёт наружу: `openAndWatch(mv)` — переименованная
  `openAndMarkWatched`: открывает `kinopoiskCxUrl` и шлёт `/started`.
  Колбэка `onMarked` больше нет — меню плитки от этого не меняется.

- [ ] **Шаг 1: «Смотреть» больше ничего не утверждает**

`openAndMarkWatched` → `openAndWatch(mv)`: `window.open` синхронно первым
действием (как было, иначе блокировщик зарежет вкладку), затем, если вошли,
`POST /movies/:id/started` тихо, без `act()` и без снека. Проверка
`mv.watched` больше не нужна — повторный вызов безвреден (COALESCE на
бэке), но анонима по-прежнему не трогаем (п. 4).

Удалить: снек «Отмечено просмотренным» с «Отменить», `wasInMyList`,
возврат в личный список, передачу `watchedAt` в теле `POST .../watched` и
соответствующий разбор тела на сервере — он остался только ради этой
отмены. Обновить три точки вызова (плитка, модалка «Фильм», `#drawKpBtn`):
колбэка пересборки меню у них больше нет.

- [ ] **Шаг 2: Два режима карточки**

Кикер переносится из `.rw-head` в шаблон слоя (`.rw-kicker` внутри
`.rw-layer`), потому что теперь он зависит от фильма. Крестик остаётся в
шапке.

В `buildRateLayer(mv)`: если `mv.pending` — кикер «Посмотрели?», кнопка
«Ещё нет» (`POST /movies/:id/postpone`, затем `advanceRateWidget(id)`, без
снека); иначе кикер «Оцените», кнопка «Не смотрел» (существующее
поведение: `DELETE .../watched`, снек «Убрано из просмотренных» с
«Отменить», который шлёт `POST .../watched` обратно — но уже БЕЗ
`watchedAt`, см. шаг 1).

Звёзды в обоих режимах прежние: `PUT /rating` сам ставит `watched = 1`.

- [ ] **Шаг 3: Передать момент загрузки страницы**

Константа модуля `const RATE_SESSION_START = Date.now();` рядом с
`RATE_BATCH`, и `loadRateQueue` добавляет
`&startedBefore=${RATE_SESSION_START}`. Комментарием — почему константа
модуля, а не `Date.now()` на каждый запрос: иначе «следующий заход»
наступал бы прямо в текущем.

- [ ] **Шаг 4: Проверить**

```bash
cd /Users/a1/Documents/BurningHouse/Movies && node --check assets/app.js && node --check server.js
```

На запущенном `dev.mjs`: плей на витрине под логином — вкладка
открывается, снека нет, фильм НЕ появился в «Просмотрено» и остался в
«Хочу посмотреть», если был там; в том же заходе виджет про него не
спрашивает; после перезагрузки страницы спрашивает «Посмотрели?»; звезда
подтверждает и оценивает разом (в базе `watched=1` и `score`); «Ещё нет»
трижды — больше не спрашивает (п. 3); фильм, отмеченный через меню плитки
в том же заходе, не показывается как «Посмотрели?» (п. 1); запись из
комнаты приходит как «Оцените» с «Не смотрел» (п. 5); под анонимом плей не
шлёт `/started` и не уводит на вход (п. 4).

- [ ] **Шаг 5: Коммит**

```bash
git add index.html assets/app.js && git commit -m "Ask whether a started movie was actually watched"
```
