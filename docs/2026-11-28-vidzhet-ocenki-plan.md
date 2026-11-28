# Виджет «оцените просмотренное» — план реализации

> **Для исполнителя:** задачи идут по порядку, шаги отмечаются чекбоксами
> (`- [ ]`). Каждая задача заканчивается проверяемым результатом и коммитом.

**Цель:** карточка в правом нижнем углу предлагает оценить недавно
просмотренный фильм без оценки или сказать «не смотрел», а просмотр без
оценки перестаёт считаться признаком симпатии в рекомендациях.

**Как:** новый лёгкий `GET /api/unrated` отдаёт порцию неоценённых
(`watched_at DESC`) и общее число; виджет держит порцию в памяти и после
каждого действия подставляет следующий фильм. Оценку шлёт существующий
`renderStarRating`, «не смотрел» — существующий `DELETE
/movies/:id/watched`. В `buildRecommendations` вес просмотра-без-оценки
становится нулевым.

**Стек:** ванильный JS/HTML/CSS без сборки и зависимостей; Node 24,
`node:sqlite`.

**Дизайн:** [`2026-11-28-vidzhet-ocenki-design.md`](2026-11-28-vidzhet-ocenki-design.md)

## Глобальные ограничения

- Зависимостей не добавлять: ни `package.json`, ни `node_modules`.
- Новых CSS-токенов не заводить — только существующие `--md-sys-*`,
  `--flame-tip`, `--e1`/`--e2`, `--md-sys-shape-corner-*`.
- Вид карточки — вариант 3 из макета
  (`scratchpad/mock/index.html`) **один в один**, включая звёзды поверх
  постера. Раскладку под читаемость не менять: решение принято осознанно.
- Ширина 17rem, пропорция 3:4, `z-index: 20` (выше контента, ниже модалок
  30 и снека 40).
- Комментарии в коде — по-русски, в стиле файла: объясняют решение, а не
  пересказывают код.
- Вместо тестов — `node --check` на изменённые JS-файлы плюс ручная
  проверка в браузере на `node dev.mjs` (своего тест-раннера в проекте нет).

## На что смотреть в ревью

1. **У фильма нет постера** (`posterUrl = null`) — вариант 3 построен на
   постере целиком; карточка не должна стать пустым прямоугольником с
   нечитаемым текстом.
2. **Аноним или разлогин посреди сессии** — ни виджета, ни запроса к
   `/api/unrated`.
3. **Очередь кончилась, пока виджет открыт** — после последнего фильма
   виджет исчезает, а не показывает пустую карточку.
4. **Повторный клик по той же звезде** — `renderStarRating` трактует его
   как снятие оценки (`DELETE`, `onRated(null)`), фильм снова неоценённый.
   Виджет не должен ни зациклиться на нём, ни проскочить его как
   оценённый.
5. **Открытая модалка и экран розыгрыша** — виджет скрыт, но очередь не
   теряется: после закрытия модалки он возвращается на том же фильме.

---

### Задача 1: Ветка

- [ ] **Шаг 1: Завести ветку от main**

```bash
cd /Users/a1/Documents/BurningHouse/Movies && git checkout main && git checkout -b rate-widget
```

- [ ] **Шаг 2: Закоммитить дизайн и план**

```bash
git add docs/ && git commit -m "docs: дизайн и план виджета оценки"
```

---

### Задача 2: Просмотр без оценки перестаёт влиять на профиль

**Файлы:**
- Правка: `server.js` — `buildRecommendations`, строки ~1113–1122

**Интерфейсы:**
- Отдаёт наружу: форма ответа `/api/recommendations` не меняется
  (`{ eligible, movies }`), меняются только условия.

- [ ] **Шаг 1: Вес и порог**

Два изменения внутри `buildRecommendations`:

- `const weight = row.score != null ? row.score - 5.5 : 1;` → `: 0;`
- После существующей проверки `markedRows.length <
  RECOMMENDATIONS_MIN_MARKS` добавить вторую: если ни у одной строки
  `score != null`, тоже вернуть `{ eligible: false, movies: [] }`.

Комментарием зафиксировать, почему вторая проверка нужна: с нулевым весом
у человека без единой оценки все жанры весят 0, `genreScore <= 0` отсеивает
каждый фильм, и `eligible: true` обернулся бы пустым списком. Копию менять
не нужно — `#recommendationsNotEnough` в `index.html` уже говорит «Пока
маловато оценок для рекомендаций».

- [ ] **Шаг 2: Проверить, что исключение просмотренных не сломалось**

```bash
cd /Users/a1/Documents/BurningHouse/Movies && node --check server.js && grep -n 'excluded' server.js | head -5
```

Ожидаемо: `node --check` молчит; `excluded` по-прежнему наполняется из
`markedRows` и `personal_list` отдельно от весов.

- [ ] **Шаг 3: Проверить на живых данных**

Запустить `node dev.mjs`, войти как `dev` / `dev-parol-2026`. На главной,
вкладка «Рекомендации»: у пользователя **без единой оценки**, но с ≥10
просмотренными — должно быть «Пока маловато оценок…», а не пустое место.
После проставления хотя бы одной оценки — выдача появляется.

- [ ] **Шаг 4: Коммит**

```bash
git add server.js && git commit -m "Stop counting unrated views as a positive genre signal"
```

---

### Задача 3: `GET /api/unrated`

**Файлы:**
- Правка: `server.js` — `stmt` (рядом с `watchedList`, ~стр. 570) и
  роут рядом с `/watched` (~стр. 2487)

**Интерфейсы:**
- Производит: `GET /api/unrated?limit=N` →
  `{ movies: [{ kinopoiskId, title, year, posterUrl, genres }], total }`.
  `total` — сколько всего неоценённых у пользователя (для счётчика «ещё
  N»), `movies` — первая порция, `watched_at DESC`. `limit` по умолчанию
  10, максимум 50.
- Требует входа: в `isPublicGetRoute` НЕ добавляется.

- [ ] **Шаг 1: Запросы**

Два подготовленных запроса рядом с `watchedList`:

```sql
-- unratedList (?=user_id, ?=limit)
SELECT mm.kinopoisk_id, mv.title, mv.year, mv.poster_url, mv.genres
  FROM movie_marks mm JOIN movies mv ON mv.kinopoisk_id = mm.kinopoisk_id
 WHERE mm.user_id = ? AND mm.watched = 1 AND mm.score IS NULL
 ORDER BY mm.watched_at DESC
 LIMIT ?
-- unratedCount (?=user_id)
SELECT COUNT(*) AS n FROM movie_marks
 WHERE user_id = ? AND watched = 1 AND score IS NULL
```

Комментарием — почему не переиспользуем `/watched`: `moviePayload` тащит
описание, актёров, страны и режиссёра на каждый фильм, а виджету нужны
пять полей.

- [ ] **Шаг 2: Роут**

`if (seg.length === 2 && seg[1] === "unrated")`, только `GET`, иначе 405 —
тот же вид, что у соседнего `/watched`. `limit` читать из `query`, зажать
в 1…50 с дефолтом 10. `genres` распарсить (`JSON.parse(row.genres ||
"[]")`), остальное переложить в camelCase вручную — `moviePayload` тут
намеренно не используется.

- [ ] **Шаг 3: Проверить**

```bash
cd /Users/a1/Documents/BurningHouse/Movies && node --check server.js
```

На запущенном `dev.mjs`, в консоли браузера под логином:

```js
await api('/unrated?limit=3')
```

Ожидаемо: объект с `total` и массивом не длиннее 3, поля —
`kinopoiskId/title/year/posterUrl/genres`, порядок от недавно
просмотренных. Без входа тот же запрос — 401 (п. 2 из «на что смотреть»).

- [ ] **Шаг 4: Коммит**

```bash
git add server.js && git commit -m "Add GET /api/unrated for the rating widget"
```

---

### Задача 4: Виджет

**Файлы:**
- Правка: `index.html` — новый `<div id="rateWidget" hidden>` рядом с
  `#snack` (вне `.wrap`, как и снек)
- Правка: `assets/styles.css` — секция после снекбара
- Правка: `assets/app.js` — новая секция; вызов из `showOnly`

**Интерфейсы:**
- Потребляет из задачи 3: `GET /unrated?limit=10`.
- Потребляет существующее: `renderStarRating(container, kinopoiskId,
  currentScore, onRated)` — сам шлёт `PUT/DELETE /movies/:id/rating` и
  зовёт `onRated(score || null)`; `snack(text, { label, onClick })`;
  `api`, `act`, `el`, `esc`, `$`.
- Производит: `syncRateWidget()` — пересчитать видимость и, если нужно,
  подгрузить очередь. Зовётся из `showOnly(id)` последней строкой.

- [ ] **Шаг 1: Разметка**

Рядом с `#snack` в `index.html`:

```html
<div id="rateWidget" hidden>
  <div class="rw-poster" id="rateWidgetPoster"></div>
  <div class="rw-veil"></div>
  <div class="rw-head">
    <span class="rw-kicker">Оцените</span>
    <button class="rw-close" id="rateWidgetCloseBtn" type="button" title="Закрыть" aria-label="Закрыть">✕</button>
  </div>
  <div class="rw-body">
    <div class="title" id="rateWidgetTitle"></div>
    <div class="sub" id="rateWidgetSub"></div>
    <div id="rateWidgetStars"></div>
    <div class="rw-foot">
      <button class="btn outlined sm" id="rateWidgetSkipBtn" type="button">Не смотрел</button>
      <span class="rest" id="rateWidgetRest"></span>
    </div>
  </div>
</div>
```

Комментарием — зачем виджет и почему он вне `.wrap` (как снек: это
плавающий слой, а не часть потока страницы).

- [ ] **Шаг 2: Стили**

Перенести правила варианта 3 из макета
(`/private/tmp/.../scratchpad/mock/index.html`, селекторы `.rw`, `.v3 *`)
под `#rateWidget`, подставив реальные токены вместо захардкоженных
значений макета. Обязательно:

- `position:fixed; right:1.2rem; bottom:1.2rem; z-index:20; width:17rem;
  aspect-ratio:3/4; border-radius:var(--md-sys-shape-corner-l);
  overflow:hidden; box-shadow:var(--e2)`
- `.rw-poster` — `background-size:cover; background-position:center`, а
  **без постера** — заливка `var(--md-sys-color-surface-container-high)`
  (п. 1 из «на что смотреть»: вуаль поверх неё всё равно даёт контраст
  тексту, пустого прямоугольника не получается)
- `.rw-veil` — градиент снизу вверх, как в макете
- `#rateWidget .star-rating .star-btn` — светлый неактивный цвет
  `rgba(255,255,255,.35)`, активный `var(--flame-tip)`; это переопределение
  поверх общих правил `.star-rating`, потому что звёзды лежат на картинке
- `body.modal-open #rateWidget{display:none}` — пока открыта модалка,
  виджет не мешает (п. 5); состояние очереди при этом не трогается

- [ ] **Шаг 3: Логика**

Новая секция в `assets/app.js`. Состояние модуля:

```js
let rateQueue = [];        // текущая порция неоценённых
let rateTotal = 0;         // сколько всего (для «ещё N»)
let rateLoading = false;   // чтобы не слать второй GET поверх первого
```

Функции:

- `rateWidgetDismissed()` / `dismissRateWidget()` — чтение и запись
  `sessionStorage` по ключу `movies.rateWidgetClosed`. Читать в
  `try/catch`: в приватном окне обращение к `sessionStorage` бросает.
- `async function syncRateWidget()` — единственная точка входа. Прячет
  виджет и выходит, если: не вошли, закрыт крестиком, текущий экран —
  `drawView`. Иначе: если очередь пуста и `rateLoading` не стоит —
  `loadRateQueue()`; потом `renderRateWidget()`.
- `async function loadRateQueue()` — `GET /unrated?limit=10` через `act`,
  кладёт `movies` в `rateQueue` и `total` в `rateTotal`.
- **Задержка ~1,5 с — только перед ПЕРВЫМ появлением** за загрузку
  страницы, не на каждом переходе: `showOnly` зовётся при любой смене
  экрана, и виджет, выезжающий заново после каждого клика по навигации,
  мельтешил бы. Отдельный флаг модуля (напр. `rateShownOnce`), который
  ставится при первом показе; дальше `syncRateWidget` работает без
  задержки.
- `function renderRateWidget()` — рисует `rateQueue[0]`; если очередь
  пуста, `$("rateWidget").hidden = true` (п. 3). Постер — через
  `style.backgroundImage`, подпись — год и жанры через `·`. Звёзды —
  `renderStarRating($("rateWidgetStars"), mv.kinopoiskId, null, onRated)`.
  Счётчик — `ещё N`, где `N = rateTotal - 1`, скрыт при `N <= 0`.
- `onRated(score)` — **снимать фильм с очереди только при непустом
  `score`** (п. 4): повторный клик по той же звезде означает снятие
  оценки, фильм остаётся неоценённым, и проскакивать его нельзя.
  При непустом — `advanceRateWidget()`.
- `function advanceRateWidget()` — `rateQueue.shift()`, `rateTotal--`,
  и если очередь опустела, а `rateTotal > 0` — снова `loadRateQueue()`;
  затем `renderRateWidget()`.

Обработчики:

- `$("rateWidgetCloseBtn").onclick` — `dismissRateWidget()` и спрятать.
- `$("rateWidgetSkipBtn").onclick` — `DELETE /movies/:id/watched` через
  `act`, затем `advanceRateWidget()`, и снек
  `«Убрано из просмотренных»` с кнопкой `«Отменить»`, которая шлёт
  `POST /movies/:id/watched` обратно. В личный список фильм не
  возвращаем — дизайн объясняет, почему это невозможно.
- В конце `showOnly(id)` — вызов `syncRateWidget()`.

- [ ] **Шаг 4: Проверить**

```bash
cd /Users/a1/Documents/BurningHouse/Movies && node --check assets/app.js
```

На запущенном `dev.mjs`, под логином, с несколькими просмотренными без
оценки: виджет появляется справа снизу; оценка звездой подставляет
следующий фильм и уменьшает «ещё N»; повторный клик по той же звезде
оценку снимает и фильм НЕ проскакивает (п. 4); «Не смотрел» убирает
просмотр и даёт «Отменить», которое его возвращает; крестик прячет до
перезагрузки; после последнего фильма виджет исчезает (п. 3); на
`#/my-list/draw` его нет; при открытой модалке «Фильм» он скрыт и
возвращается на том же фильме после закрытия (п. 5); у фильма без постера
карточка читаема (п. 1); под анонимом виджета нет и запроса к `/unrated`
во вкладке Network тоже (п. 2).

- [ ] **Шаг 5: Коммит**

```bash
git add index.html assets/app.js assets/styles.css && git commit -m "Add corner widget prompting to rate recently watched movies"
```
