# «Мои фильмы»: вкладки + авто-отметка просмотра — план реализации

> **Для исполнителя:** задачи идут по порядку, шаги отмечаются чекбоксами
> (`- [ ]`). Каждая задача заканчивается проверяемым результатом и коммитом.

**Цель:** на `#/profile` вместо хаба с двумя превью — одна секция с
переключателем «Хочу посмотреть» / «Просмотрено», и кнопка «Смотреть»
отмечает фильм просмотренным с возможностью отменить.

**Как:** три существующие секции (`#profileView`, `#watchedView`,
`#myListView`) сливаются в одну `#myMoviesView` с `.mini-seg`-переключателем;
вкладка = хэш (`#/my-list` / `#/watched`), поэтому состояние живёт в адресе,
а не в JS. Функции рендера списков (`renderWatchedInto`, `renderMyListInto`,
`sortAndFilterMovies`, `populateGenreOptions`) и все id контейнеров
переиспользуются как есть. `server.js` не меняется.

**Стек:** ванильный JS/HTML/CSS без сборки и зависимостей; Node 24 для
`dev.mjs`.

**Дизайн:** [`2026-11-28-moi-filmy-vkladki-design.md`](2026-11-28-moi-filmy-vkladki-design.md)

## Глобальные ограничения

- Зависимостей не добавлять: ни `package.json`, ни `node_modules`.
- `server.js` в этой задаче не правится, API не меняется.
- Публичный профиль (`#/user/:username`) и `PROFILE_PREVIEW_LIMIT` не трогать.
- Новых CSS-токенов не заводить — только существующие `--md-sys-*` и
  компоненты `.mini-seg`, `.btn`, `.row`, `.watched-controls`, `.movie-grid`.
- Комментарии в коде — в стиле файла: по-русски, объясняют решение, а не
  пересказывают код.
- Вместо тестов — `node --check` на изменённые JS-файлы плюс ручная проверка
  в браузере на `node dev.mjs` (своего тест-раннера в проекте нет).

## На что смотреть в ревью

Случаи, которые дизайн подразумевает, но которые легко сломать:

1. **Аноним жмёт плей на витрине** — ни запроса, ни редиректа на вход; просто
   открывается ссылка.
2. **Фильм без поля `inMyList`** (витрина, комната, чужой профиль — там
   `moviePayload` его не отдаёт) — «Отменить» не должно падать и не должно
   добавлять фильм в список, которого там не было.
3. **Фильм уже был отмечен просмотренным до клика** — повторный POST не
   отправляется и снек «Отменить» не показывается: иначе отмена снимет
   отметку, которую человек поставил сам раньше.
4. **Пустой список на активной вкладке** — переключатель остаётся видимым
   (иначе с пустой вкладки не уйти), прячутся только сортировка/фильтр.
5. **Второй плей до истечения снека** — снек перенацеливается на новый фильм,
   предыдущий остаётся отмеченным; отмена не должна снять «не тот» фильм.

---

### Задача 1: Ветка

- [ ] **Шаг 1: Завести ветку**

```bash
cd /Users/a1/Documents/BurningHouse/Movies
git checkout -b my-movies-tabs
```

- [ ] **Шаг 2: Закоммитить дизайн-док и этот план**

```bash
git add docs/
git commit -m "docs: дизайн и план вкладок «Мои фильмы»"
```

---

### Задача 2: Одна секция с переключателем вкладок

**Файлы:**
- Правка: `index.html` — `#profileView` (строки 321–368), `#watchedView`
  (754–782), `#myListView` (803–828) → одна секция `#myMoviesView`
- Правка: `assets/app.js` — `showOnly` (стр. 237), роутер (275–278),
  `$("serviceProfileBtn").onclick` (3251), `showProfile`/`showWatched`/
  `showMyList` (3253–3420), вызовы `showProfile()` в импорте (2286, 2362)

**Интерфейсы:**
- Отдаёт наружу: `showMyMovies(tab)` — `tab` это `"list"` либо `"watched"`;
  рисует секцию, грузит нужный список, ставит `document.title`. Её зовут
  роутер и обработчики импорта вместо `showProfile()`.
- Сохраняются без изменений: `renderWatchedInto(container, items, onChange)`,
  `renderMyListInto(container, items, onChange)`,
  `sortAndFilterMovies(items, sortKey, genre, getAvgScore, getMyScore)`,
  `populateGenreOptions(selectEl, items)`, `renderWatchedFiltered()`,
  `renderMyListFiltered()`, глобали `watchedRaw` / `myListRaw`.
- Исчезают: `showProfile`, `showWatched`, `showMyList`, `#profileView`,
  `#watchedView`, `#myListView`, `#profileWatchedList`,
  `#profileWatchedEmpty`, `#profileWatchedMoreBtn`, `#profileMyListItems`,
  `#profileMyListEmpty`, `#profileMyListMoreBtn`, `#profileMyListDrawBtn`,
  `#myListDrawRow`.

- [ ] **Шаг 1: Собрать секцию `#myMoviesView` в `index.html`**

Удалить три старые секции, на месте `#profileView` поставить одну. Id
контейнеров и `select`-ов сохранить прежними — на них держится код рендера.
Разметка:

```html
<section id="myMoviesView" hidden>
  <a class="backlink" href="#/">← Все комнаты</a>
  <div class="title-row">
    <h1>Мои фильмы</h1>
    <div class="title-actions">
      <button class="btn tonal sm" id="importBtn" type="button">Импорт</button>
    </div>
  </div>

  <div class="mini-seg" id="myMoviesTabs">
    <button type="button" id="myMoviesTabListBtn">Хочу посмотреть</button>
    <button type="button" id="myMoviesTabWatchedBtn">Просмотрено</button>
  </div>

  <div class="row watched-controls" id="myListControls" hidden>
    <select id="myListSortSelect"><!-- те же option, что были --></select>
    <select id="myListGenreSelect"><option value="">Все жанры</option></select>
    <button class="btn tonal sm" id="myListDrawBtn" type="button" hidden>Крутить</button>
  </div>
  <div class="row watched-controls" id="watchedControls" hidden>
    <select id="watchedSortSelect"><!-- те же option, что были --></select>
    <select id="watchedGenreSelect"><option value="">Все жанры</option></select>
  </div>

  <p class="muted" id="myListEmpty" hidden>Список пуст — добавляйте фильмы через поиск в шапке.</p>
  <p class="muted" id="watchedEmpty" hidden>Пока ничего не отмечено просмотренным.</p>
  <div class="movie-grid" id="myListItems"></div>
  <div class="movie-grid" id="watchedList"></div>
</section>
```

Наборы `<option>` в обоих `select` — дословно те же, что в удаляемых
секциях (у «Просмотрено» есть `myscore_*`, у списка нет). `#myListDrawBtn`
переезжает в строку контролов и становится `.btn.tonal.sm` с текстом
«Крутить» вместо отдельного `#myListDrawRow` с `.draw-start-btn`:
`.watched-controls` уже прижата к правому краю (`justify-content:flex-end`),
своего CSS не нужно.

- [ ] **Шаг 2: Переписать рендер в `assets/app.js`**

Заменить `showProfile`/`showWatched`/`showMyList` одной функцией
`showMyMovies(tab)`. Что она делает:

- `showOnly("myMoviesView")`;
- `document.title` — `"Что смотрим? — хочу посмотреть"` либо
  `"Что смотрим? — просмотрено"`;
- `.sel` на активной кнопке переключателя через
  `classList.toggle("sel", ...)` — тот же приём, что у `#showcaseViewToggle`
  (app.js:399);
- прячет контролы, подпись «пусто» и сетку неактивной вкладки, показывает
  активные;
- грузит только список активной вкладки (`GET /watched` либо `GET /my-list`),
  кладёт в `watchedRaw`/`myListRaw`, зовёт `populateGenreOptions` и
  `renderWatchedFiltered()`/`renderMyListFiltered()` — как это делали
  `showWatched`/`showMyList`;
- `$("myListDrawBtn").hidden = myListRaw.length < 2` — порог тот же.

Кнопки переключателя только меняют адрес:
`$("myMoviesTabListBtn").onclick = () => { location.hash = "#/my-list"; }`,
`$("myMoviesTabWatchedBtn").onclick = () => { location.hash = "#/watched"; }`.

`onChange`, который `renderWatchedInto`/`renderMyListInto` получают третьим
аргументом, становится `() => showMyMovies("watched")` /
`() => showMyMovies("list")`.

- [ ] **Шаг 3: Починить роутер и остальные ссылки**

- `showOnly` (стр. 237): в списке секций `"profileView"`, `"watchedView"`,
  `"myListView"` → одна `"myMoviesView"`.
- Роутер: `#/watched` → `showMyMovies("watched")`; `#/my-list` →
  `showMyMovies("list")`; `#/profile` → `location.hash = "#/my-list"` (замена
  адреса, не рендер — чтобы «назад» не возвращал на мёртвый хэш).
- `$("serviceProfileBtn").onclick` → `location.hash = "#/my-list"`.
- Два `await showProfile()` в импорте (2286, 2362) →
  `await showMyMovies("list")`.
- `isPersonalHash` уже покрывает `#/watched`, `#/my-list`, `#/profile` —
  не трогать.
- `showMyListDraw` ссылается на `#/my-list` в `drawBack` — остаётся как есть.

- [ ] **Шаг 4: Проверить, что ничего не осталось от старых секций**

```bash
cd /Users/a1/Documents/BurningHouse/Movies && node --check assets/app.js && grep -n 'profileView\|watchedView\|myListView\|showProfile\|profileWatched\|profileMyList\|myListDrawRow\|PROFILE_PREVIEW_LIMIT' index.html assets/app.js
```

Ожидаемо: `node --check` молчит; из grep остаются только упоминания
`PROFILE_PREVIEW_LIMIT` в публичном профиле (`showPublicProfile` /
`renderPublicPreviewSection`) и `publicProfileView` — всё остальное пусто.

- [ ] **Шаг 5: Проверить в браузере**

```bash
cd /Users/a1/Documents/BurningHouse/Movies && node dev.mjs
```

Войти как `dev` / `dev-parol-2026` на `http://localhost:8791` и проверить:
иконка в шапке открывает «Хочу посмотреть»; переключение вкладок меняет адрес
и список; «назад» возвращает на предыдущую вкладку; прямые ссылки
`#/watched`, `#/my-list`, `#/profile` открывают то, что должны; сортировка и
фильтр работают на обеих вкладках; на пустой вкладке переключатель виден, а
контролы спрятаны (п. 4 из «на что смотреть»); «Крутить» появляется от двух
фильмов и уводит на `#/my-list/draw`, откуда «← Мой список» возвращает.

- [ ] **Шаг 6: Коммит**

```bash
git add index.html assets/app.js && git commit -m "Merge my-movies hub, watched and my-list into one tabbed view"
```

---

### Задача 3: Снек с кнопкой действия

**Файлы:**
- Правка: `assets/app.js` — `snack` (стр. 72–78)
- Правка: `assets/styles.css` — `#snack` (862–875)

**Интерфейсы:**
- Отдаёт наружу: `snack(text, action)` — `action` необязателен,
  `{ label, onClick }`. Без него поведение прежнее: текст, 3,2 с, не
  перехватывает клики. С ним — рядом с текстом кнопка `label`; клик зовёт
  `onClick()` и сразу убирает снек.
- Все существующие вызовы `snack(text)` остаются рабочими без правок.

- [ ] **Шаг 1: Разметка снека внутри `snack()`**

Сейчас функция пишет `s.textContent = text` — заменить на сборку двух
узлов (`<span>` с текстом и, если передан `action`, `<button class="snack-action">`).
`pointer-events` на `#snack` переключать по наличию кнопки: без действия —
`none`, как сейчас (снек не должен перехватывать клики по странице), с
действием — `auto`, иначе кнопка не нажмётся. Таймер `snackTimer`
переиспользовать; при повторном вызове старый снек со своим действием
затирается новым (п. 5 из «на что смотреть»).

- [ ] **Шаг 2: Стиль `.snack-action`**

В секции `/* ===== SNACKBAR ===== */`: инлайновая кнопка на
`--md-sys-color-inverse-primary` без фона и рамки, с левым отступом от
текста; `#snack` получает `display:flex; align-items:center; gap`.
Комментарием зафиксировать, почему `pointer-events` стал переменным.

- [ ] **Шаг 3: Проверить**

```bash
cd /Users/a1/Documents/BurningHouse/Movies && node --check assets/app.js
```

В браузере на запущенном `dev.mjs`: любое старое действие (например
«Отметить просмотренным» в меню плитки) показывает снек как раньше и не
мешает кликать под ним.

- [ ] **Шаг 4: Коммит**

```bash
git add assets/app.js assets/styles.css && git commit -m "Add optional action button to snackbar"
```

---

### Задача 4: «Смотреть» отмечает просмотренным

**Файлы:**
- Правка: `assets/app.js` — `renderMovieTile` (стр. 998–1004),
  `openMovieInfoModal` (1082), `showDrawResult` (3209)

**Интерфейсы:**
- Потребляет из задачи 3: `snack(text, { label, onClick })`.
- Отдаёт наружу: `openAndMarkWatched(mv, onMarked)` — открывает
  `kinopoiskCxUrl(mv.kinopoiskId)` в новой вкладке и, если пользователь
  вошёл и `mv.watched` не истинно, отправляет
  `POST /movies/:kinopoiskId/watched`, ставит `mv.watched = true` и
  показывает снек «Отмечено просмотренным» с кнопкой «Отменить».
  `onMarked` необязателен — зовётся после успешной отметки и после отмены
  (перерисовать меню плитки на месте).

- [ ] **Шаг 1: Написать `openAndMarkWatched(mv, onMarked)`**

Рядом с `kinopoiskCxUrl` / `PLAY_ICON`. Порядок и правила:

1. `window.open(...)` — первым делом, синхронно в обработчике клика, иначе
   блокировщик попапов зарубит вкладку.
2. `if (!auth || !auth.isAuthenticated()) return;` — анониму ни запроса, ни
   `requireAuth()` (п. 1 из «на что смотреть»).
3. `if (mv.watched) return;` — повторно не отмечаем и снек не показываем
   (п. 3).
4. Запомнить `const wasInMyList = mv.inMyList === true;` ДО запроса —
   сервер при отметке удаляет запись из `personal_list`, а `DELETE`
   её не возвращает; строгое сравнение потому, что поле бывает `undefined`
   (п. 2).
5. `await api(...POST)`, затем `mv.watched = true;`,
   `mv.inMyList = false;`, `onMarked?.()`.
6. Снек: `snack("Отмечено просмотренным", { label: "Отменить", onClick })`,
   где `onClick` делает `DELETE /movies/:id/watched`, затем
   `if (wasInMyList) POST /my-list {kinopoiskId}`, затем
   `mv.watched = false; mv.inMyList = wasInMyList; onMarked?.()`.
7. Всё сетевое — внутри `act()`, чтобы отказ показывался человеку и не ронял
   приложение; при отказе `mv.watched` не трогать.

- [ ] **Шаг 2: Подключить к трём кнопкам**

- `renderMovieTile` (1003): `watchBtn.onclick` → `e.stopPropagation();`
  `openAndMarkWatched(mv, rerenderTileMenu)`. Меню плитки собирается
  вызывающей стороной и приходит готовым узлом в `opts.menu`, поэтому
  перерисовать его изнутри плитки нечем — передать в
  `renderMovieTile` необязательный `opts.onWatched`, а сам колбэк навесить
  там, где меню создаётся через `renderAddToMenu` (у него уже есть внутренний
  `rerenderMenu`). Где меню своё (`renderWatchedInto` — там фильм и так
  просмотрен, `renderMyListInto`) — колбэк не обязателен.
- `openMovieInfoModal` (1082): `#movieInfoWatchBtn` → тот же вызов, вторым
  аргументом существующий `onChange` модалки, чтобы плитка под ней обновилась.
- `showDrawResult` (3209): `#drawKpBtn` → `openAndMarkWatched(mv)`. Кнопку
  «Отметить просмотренным» рядом оставить.

- [ ] **Шаг 3: Проверить**

```bash
cd /Users/a1/Documents/BurningHouse/Movies && node --check assets/app.js
```

В браузере на запущенном `dev.mjs`, под логином: плей на плитке в «Хочу
посмотреть» → открылась вкладка, снек с «Отменить», плитка на месте, меню
стало «Убрать из просмотренных»; «Отменить» → фильм снова в списке (перейти
на другую вкладку и обратно); плей на витрине «Из базы» → отметился, «Отменить»
не добавляет фильм в «Хочу посмотреть»; «Смотреть» в модалке «Фильм» и в
результате розыгрыша; плей по уже просмотренному — без снека (п. 3 и 5:
нажать плей дважды по разным фильмам подряд — «Отменить» снимает только
второй). Выйти из
аккаунта и нажать плей на витрине: вкладка открывается, на вход не уводит,
в сеть ничего не уходит (вкладка Network).

- [ ] **Шаг 4: Коммит**

```bash
git add assets/app.js && git commit -m "Mark a movie watched when «Смотреть» is pressed, with undo"
```
