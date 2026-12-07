# Редизайн страницы «Друзья» — план реализации

> **Для исполнителя:** задачи идут по порядку, шаги отмечаются чекбоксами
> (`- [ ]`). Каждая задача заканчивается проверяемым результатом и коммитом.

**Цель:** `#/friends` читается сверху вниз по важности (заявки → друзья →
исходящие), строка человека — с аватаром и кликабельна целиком, инструменты
добавления убраны под кнопку в заголовке.

**Как:** только клиент. `renderFriendRow` перестаёт быть «имя + кнопки» и
собирает строку из аватара, растянутой ссылки на профиль и правой области
действий. Разметка `#friendsView` пересобирается: `.title-row` с кнопкой
«+ Добавить», скрытая панель с двумя существующими формами, секции в новом
порядке со счётчиками в заголовках. Удаление друга переезжает в `renderCardMenu`.

**Стек:** ванильный JS/HTML/CSS без сборки и зависимостей.

**Дизайн:** [`2026-12-07-redizayn-druzey-design.md`](2026-12-07-redizayn-druzey-design.md)

## Глобальные ограничения

- Бэкенд не трогаем: ни `server.js`, ни роуты `/api/friends/*`.
- Новых CSS-токенов не заводить — только существующие `--md-sys-*`.
- `ul.plain` / `ul.plain li` не менять: их же использует `#memberList`
  (участники комнаты). Всё новое — на своих классах.
- Существующие id полей (`friendAddInput`, `friendAddBtn`,
  `friendInviteLinkInput`, `friendInviteCopyBtn`, `friendInviteRegenBtn`)
  сохранить: обработчики на них висят отдельно от `showFriends()` и
  переписывать их не нужно.
- Анимаций не добавлять. Если что-то появится — только `transform`/`opacity`
  и под `prefers-reduced-motion` (глобальный `*`-выключатель внизу
  `styles.css` накрывает автоматически).
- Комментарии в коде — по-русски, в стиле файла: объяснять *почему*, а не
  *что*.
- Вместо тестов — `node --check` плюс ручная проверка в браузере на
  `node dev.mjs` (тест-раннера в проекте нет).

## На что смотреть в ревью

1. **Клик по кнопке внутри строки-ссылки** («Принять», «⋯») не должен
   уводить в профиль: растянутая ссылка накрывает всю строку, и кнопки
   обязаны лежать выше неё по z-index.
2. **Длинное имя и длинный логин** в узкой строке — не должны выдавливать
   кнопки действий за край (та же ошибка, что ловили на `.showcase-toolbar`:
   flex без `min-width:0` расталкивает соседей, а не обрезает себя).
3. **Панель «Добавить» открыта, и в это время приняли заявку** —
   `showFriends()` перерисовывает списки целиком; панель не должна
   закрыться, а набранный в `friendAddInput` текст — пропасть.
4. **Пустое состояние**: ни друзей, ни заявок. Секции с нулём скрыты, и на
   странице не должно остаться одного заголовка «Друзья» — человек обязан
   видеть, куда нажать, чтобы друзья появились (анти-цель дизайна).
5. **Клавиатура**: Tab по строке достаёт и ссылку на профиль, и кнопку
   меню; Enter на ссылке уводит в профиль. Псевдоэлемент растянутой ссылки
   не должен быть единственным способом попасть в профиль.

---

### Задача 1: Строка человека — аватар и клик по всей строке

Старая структура секций пока на месте: меняется только то, из чего состоит
строка. Так правка проверяема сама по себе — страница после неё работает.

**Файлы:**
- Правка: `assets/app.js` — `friendDisplayHtml`, `renderFriendRow` (~стр. 4013–4030)
- Правка: `assets/styles.css` — рядом с `.friend-actions` (~стр. 870)

**Интерфейсы:**
- Производит: `friendInitial(person)` → одна заглавная буква для аватара.
  Берёт первый символ `person.name`, иначе `person.username`, иначе `"?"`.
- Производит: `renderFriendRow(container, person, actions, opts = {})`.
  `actions` — `[{label, danger, onClick}]`, как сейчас. `opts.menu` —
  готовый DOM-узел `renderCardMenu(...)`, добавляется в правую область после
  кнопок; необязателен. Строка — `<li class="friend-row">`.

- [ ] **Шаг 1: `friendInitial`**

Рядом с `friendDisplayHtml`. Тот же приём, что в `showPublicProfile`
(`(data.name || data.username || "?")[0].toUpperCase()`) — вынести его сюда
и использовать в обоих местах нельзя (там это одна строка внутри функции
экрана), поэтому просто повторяем логику с комментарием-ссылкой на
`#publicProfileAvatar`: аватар на странице друзей — тот же компонент и тот
же способ получить букву.

- [ ] **Шаг 2: `renderFriendRow` собирает новую строку**

Структура `<li class="friend-row">`:

```
li.friend-row
  div.avatar.avatar-sm          — friendInitial(person)
  a.friend-row-link             — href="#/user/<username>"
    span.friend-row-name        — person.name
    span.friend-row-login muted — "@username", только если name !== username
  span.friend-actions           — кнопки из actions, затем opts.menu
```

Кнопки — те же `btn outlined sm` (+ `danger`), что сейчас. `friendDisplayHtml`
удалить: её `innerHTML` больше не нужен, имя и логин ставятся через
`textContent` (и заодно уходит ручной `esc`). Комментарием — почему ссылка
одна на имя и логин вместе: клик по всей строке, а не только по имени
(решение дизайна).

- [ ] **Шаг 3: CSS строки**

Рядом с `.friend-actions`, вместо `.friend-row-name`:

- `.avatar-sm` — `width:40px;height:40px;font-size:17px`, модификатор к
  существующему `.avatar`. Комментарием: тот же кружок, что на публичном
  профиле, мельче — чтобы страницы читались как одна система.
- `.friend-row{position:relative;gap:.75rem;justify-content:flex-start}` —
  `position:relative` нужен растянутой ссылке ниже.
- `.friend-row-link` — `display:flex;flex-direction:column;min-width:0;
  flex:1 1 auto;color:inherit;text-decoration:none`. `min-width:0` — чтобы
  длинное имя обрезалось само, а не выдавливало кнопки (п. 2).
- `.friend-row-link::after{content:"";position:absolute;inset:0}` — приём
  «растянутая ссылка»: кликабельна вся строка, а разметка остаётся
  валидной (внутрь `<a>` кнопки положить нельзя). Комментарием — именно это
  и объяснить, иначе `::after` без содержимого выглядит мусором.
- `.friend-row-name,.friend-row-login` — `overflow:hidden;
  text-overflow:ellipsis;white-space:nowrap`.
- `.friend-actions{position:relative;z-index:1}` к существующему правилу —
  кнопки поверх растянутой ссылки, иначе клик по «Принять» уйдёт в профиль
  (п. 1).

- [ ] **Шаг 4: Проверить**

```bash
cd /Users/a1/Documents/BurningHouse/Movies && node --check assets/app.js
```

На `node dev.mjs` под логином `dev`, на `#/friends`: у строк появились
аватары с буквой; клик по пустому месту строки уводит в `#/user/<login>`;
клик по «Удалить» показывает `confirm()` и **не** уводит в профиль (п. 1);
Tab доходит до ссылки и до кнопки (п. 5). Длинное имя проверить, подставив
его в консоли:

```js
renderFriendRow(document.getElementById('friendsList'), { name: 'Длинное'.repeat(8), username: 'x'.repeat(40) }, [{ label: 'Удалить', danger: true, onClick(){} }])
```

Ожидаемо: кнопка видна целиком, имя обрезано многоточием (п. 2).

- [ ] **Шаг 5: Коммит**

```bash
git add assets/app.js assets/styles.css && git commit -m "Give friend rows an avatar and make the whole row link to the profile"
```

---

### Задача 2: Структура страницы — заявки наверх, счётчики, панель «Добавить»

**Файлы:**
- Правка: `index.html` — весь `#friendsView` (~стр. 466–503)
- Правка: `assets/app.js` — `showFriends` (~стр. 4032–4097), новый обработчик
  кнопки рядом с `$("friendAddBtn").onclick`
- Правка: `assets/styles.css` — после правил задачи 1

**Интерфейсы:**
- Производит: `setFriendsAddPanelOpen(open)` — переключает `hidden` у
  `#friendsAddPanel` и `aria-expanded` у `#friendsAddToggleBtn`; при
  открытии фокусирует `#friendAddInput`.
- Потребляет: `renderFriendRow` из задачи 1.

- [ ] **Шаг 1: Разметка**

`#friendsView` целиком:

```
a.backlink «← На главную»
div.title-row
  h1 «Друзья»
  div.title-actions
    button#friendsAddToggleBtn.btn.tonal.sm «+ Добавить»   aria-expanded="false"
div#friendsAddPanel.friends-add-panel hidden
  — существующий .search-row (friendAddInput + friendAddBtn) с подписью
  — существующий .bar (friendInviteLinkInput + copy + regen) с подписью
    и существующим .muted про «сразу становится другом»
div#friendsIncomingWrap hidden
  h2 «Входящие заявки <span#friendsIncomingCount.friends-count>»
  ul.plain#friendsIncomingList
div#friendsFriendsWrap
  h2 «Друзья <span#friendsCount.friends-count>»
  p.muted#friendsListEmpty
  ul.plain#friendsList
div#friendsOutgoingWrap.friends-outgoing hidden
  h2 «Исходящие заявки <span#friendsOutgoingCount.friends-count>»
  ul.plain#friendsOutgoingList
```

Пять прежних `<h2>` превращаются в три, и два из них появляются только
когда есть что показать. Подписи двух форм внутри панели — `.muted`-абзацы, не
заголовки: панель и так подписана кнопкой, а `<h2>` внутри неё вернули бы
ту же стену заголовков, из-за которой страницу и переделываем. Комментарием в HTML — почему
такой порядок секций и почему добавление под кнопкой (решения дизайна,
со ссылкой на документ).

Текст `#friendsListEmpty` поправить: «выше» там больше нет ничего —
«Друзей пока нет — добавьте по логину или поделитесь ссылкой-приглашением
(кнопка „+ Добавить“ наверху)». Это и есть ответ на п. 4.

- [ ] **Шаг 2: Счётчики и порядок в `showFriends`**

Порядок блоков в коде — как на странице: incoming, friends, outgoing.
После каждого списка заполнить счётчик: `· N` в соответствующий
`#friends*Count`, и `textContent = ""`, когда секция скрыта (ноль). Друзей
секция показывается всегда: при нуле видна только `#friendsListEmpty`,
счётчик пустой (при нуле «· 0» — шум).

- [ ] **Шаг 3: Панель «Добавить»**

`setFriendsAddPanelOpen` + `$("friendsAddToggleBtn").onclick` —
переключение. **`showFriends()` состояние панели не трогает** (п. 3):
панель — статическая разметка, перерисовываются только `ul`. Комментарием
это и зафиксировать, чтобы следующая правка не добавила «сброс» в
`showFriends`.

Закрывать панель после успешной отправки заявки — не надо: человек может
отправить вторую. Но `friendAddInput` обработчик и так очищает.

- [ ] **Шаг 4: CSS**

- `.friends-add-panel` — `padding:.9rem;border-radius:var(--md-sys-shape-corner-m);
  background:var(--md-sys-color-surface-container-low);
  border:1px solid var(--md-sys-color-outline-variant);margin-top:.8rem` и
  `display:flex;flex-direction:column;gap:.2rem`. Первый `.search-row`
  внутри — без `margin-top`.
- `.friends-count{font-weight:400;color:var(--md-sys-color-on-surface-variant)}`
- `.friends-outgoing h2{font-size:.95rem}` и
  `.friends-outgoing{opacity:.75}` — исходящие тише остальных (решение
  дизайна: это справка, а не работа). Комментарием — именно так и написать,
  иначе `opacity` на секции выглядит случайной.

- [ ] **Шаг 5: Проверить**

```bash
cd /Users/a1/Documents/BurningHouse/Movies && node --check assets/app.js
```

На `node dev.mjs`, `#/friends`:

- Порядок секций сверху вниз: заявки, друзья, исходящие.
- Счётчики совпадают с числом строк.
- «+ Добавить» раскрывает и сворачивает панель, фокус попадает в поле.
- Панель открыта, в поле набран текст → принять входящую заявку → панель
  открыта, текст на месте (п. 3).
- Пустое состояние: удалить всех друзей и заявки — остаётся заголовок,
  «+ Добавить» и внятный текст про то, куда нажать (п. 4).
- Ширина 390px: заголовок и кнопка не наезжают, строки не ломаются.

- [ ] **Шаг 6: Коммит**

```bash
git add index.html assets/app.js assets/styles.css && git commit -m "Reorder the friends page by urgency and move adding behind a button"
```

---

### Задача 3: Удаление друга — в меню «⋯»

**Файлы:**
- Правка: `assets/app.js` — блок друзей в `showFriends` (~стр. 4080)

**Интерфейсы:**
- Потребляет: `renderCardMenu(items, opts)` (~стр. 2010) — `opts.title`
  переопределить на `"Действия"`: дефолт «Действия с фильмом» тут неверен.
  `renderCardMenu` уже вешает `wrap.onclick = stopPropagation`, своего
  гашения не нужно.
- Потребляет: `renderFriendRow(..., actions, opts)` из задачи 1 —
  `opts.menu`.

- [ ] **Шаг 1: Меню вместо кнопки**

Для друзей `actions` становится пустым массивом, а в `opts.menu` идёт
`renderCardMenu([{ label: "Удалить из друзей", danger: true, onClick: ... }],
{ title: "Действия" })`. Внутри `onClick` — тот же `confirm()` и тот же
`act(...)`, что сейчас, плюс `closeCardMenu()` (соседние меню по сервису
закрывают себя сами — см. комментарий у `renderCardMenu`). Комментарием —
почему меню, а не красная кнопка в строке: случайное попадание по списку
дороже лишнего клика (решение дизайна).

Кнопки у заявок остаются видимыми — там действие и есть смысл строки.

- [ ] **Шаг 2: Проверить**

```bash
cd /Users/a1/Documents/BurningHouse/Movies && node --check assets/app.js
```

На `#/friends`: у друга справа «⋯», клик открывает меню и **не** уводит в
профиль (п. 1); «Удалить из друзей» спрашивает подтверждение, после
удаления меню закрыто и список перерисован; клик вне меню его закрывает;
у заявок меню нет, кнопки на месте.

- [ ] **Шаг 3: Коммит**

```bash
git add assets/app.js && git commit -m "Hide removing a friend behind the row menu"
```

---

### Задача 4: Проход по состояниям

Правок кода может не потребоваться — задача в том, чтобы пройти список и
починить найденное.

- [ ] **Шаг 1: Состояния страницы**

На `node dev.mjs`, через консоль подменяя ответ `/friends` или правя
`.dev/movies/store.db`, пройти: пусто; только заявки; только друзья; друзья
и заявки; `name === username` (вторая строка не рисуется, строка не
проседает); имя из эмодзи (аватар не ломается).

- [ ] **Шаг 2: Узкий экран**

390px и 320px: `.title-row`, панель «Добавить», строки с двумя кнопками у
заявок. Ничего не уезжает за край — проверить не на глаз, а
`document.documentElement.scrollWidth` против `clientWidth` и
`getBoundingClientRect().left` у самой правой кнопки (ровно так ловили
обратное переполнение `.showcase-toolbar`).

- [ ] **Шаг 3: Клавиатура и обратная тема**

Tab через строку: ссылка → кнопки/меню. Enter на строке уводит в профиль
(п. 5). Переключить тему — аватар, панель и приглушённые исходящие
читаются в обеих.

- [ ] **Шаг 4: Коммит правок, если были**

```bash
git add -A && git commit -m "Fix what the friends page state pass turned up"
```
