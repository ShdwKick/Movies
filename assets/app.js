"use strict";
/**
 * Что смотрим — фронтенд.
 *
 * Одностраничное приложение без сборки. Фаза 6: комнаты, участники,
 * приглашения, поиск/добавление фильмов через poiskkino.dev, «отметить
 * просмотренным»/личные оценки (movie_marks, глобально по паре пользователь+
 * фильм), лента «Что мы смотрели», розыгрыш («Крутить»): сервер решает
 * результат и отдаёт candidates+resultKinopoiskId, фронт только раскладывает
 * анимацию на уже присланном результате (см. selection.js/server.js) — и
 * CSV-экспорт/импорт списка комнаты (csv.js на сервере, кнопки в #/room/:id
 * ниже). Деплой — следующая фаза.
 *
 * Маршрутизация — по хэшу: #/ (список комнат), #/room/<id>, #/room/<id>/draw,
 * #/join/<код>, #/my-list и #/watched (две вкладки ОДНОГО экрана «Мои
 * фильмы» — «Хочу посмотреть» и «Просмотрено», см. showMyMovies: вкладка это
 * адрес, своего состояния у неё нет), #/profile (остался ради старых ссылок,
 * уводит на #/my-list). Хэш выбран не случайно: redirect_uri в
 * auth сверяется побайтово, а хэш в него не входит — адрес возврата остаётся
 * одним и тем же для любой страницы.
 */

const $ = id => document.getElementById(id);
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// Единственное место, где собирается ссылка на kinopoisk.cx — сервис видео не
// хранит и не раздаёт, только переиспользует уже известный по /film/<id>/ путь
// kinopoisk.ru (см. план).
const kinopoiskCxUrl = (kinopoiskId) => `https://www.kinopoisk.cx/film/${kinopoiskId}/`;

// Настоящая страница фильма на kinopoisk.ru (карточка/рейтинг/отзывы) — НЕ то
// же самое, что kinopoiskCxUrl выше (тот открывает сторонний просмотр), две
// разные ссылки на два разных назначения, заведены отдельными функциями
// намеренно (см. план: «Страница на Кинопоиске»).
const kinopoiskRuUrl = (kinopoiskId) => `https://www.kinopoisk.ru/film/${kinopoiskId}/`;

let auth = null;
let state = {
  me: null,     // { id, username, name }
  rooms: [],    // список моих комнат
  room: null,   // открытая комната целиком ({ room, members })
};

// Розыгрыш — отдельное маленькое состояние экрана #/room/:id/draw. method —
// какая механика выбрана (не отправлена ещё), candidates/resultKinopoiskId
// заполняются ответом сервера уже ПОСЛЕ нажатия «Крутить».
let drawState = null;

// Витрина «Из базы» на главной — пагинация+сортировка (GET /api/movies?
// limit&offset&sort). total заполняется каждым ответом сервера, offset
// ОБЯЗАТЕЛЬНО сбрасывается на 0 при смене sort — иначе легко улететь на
// несуществующую страницу для новой сортировки (см. renderCachedMovies).
// genre — активный фильтр витрины с полки жанров ниже (см. renderGenreShelves/
// #cachedGenreChip); null — витрина без фильтра, как раньше.
let showcaseState = { offset: 0, limit: 48, sort: "recent", total: 0, genre: null };
// Вид витрины «Из базы»: общий список (по умолчанию) или разбивка по полкам
// жанров — переключатель #showcaseViewToggle (см. applyShowcaseView).
// Персональной настройкой/localStorage не делаем — та же логика, что и у
// showcaseState.sort: сброс на дефолт при обычной перезагрузке ожидаем.
let showcaseView = "all";

/** Как подписывать человека: имя показывается, только если он сам включил его
    показ в общем кабинете BurningHouse — иначе остаётся логин. */
const who = u => (u && (u.name || u.username)) || "участник";

let snackTimer = null;
/** action — необязательный {label, onClick}: рядом с текстом появляется
    кнопка, клик по ней зовёт onClick и сразу убирает снек. Пока нужна
    единственному месту, где снек не просто сообщает, а предлагает действие —
    «Отменить» у кнопки «Не смотрел» в виджете оценки.
    .has-action переключает pointer-events (см. styles.css): обычный снек
    обязан оставаться «сквозным» — он висит по центру поверх контента и иначе
    перехватывал бы клики по странице, — а снек с кнопкой наоборот, иначе на
    кнопку не нажать.
    Повторный вызов затирает предыдущий снек вместе с его действием, и это
    намеренно: два «Отменить» подряд относились бы к разным фильмам, а
    показывать старое предложение поверх нового события — врать. */
function snack(text, action) {
  const s = $("snack");
  s.textContent = "";
  s.append(el("span", null, text));
  if (action) {
    const btn = el("button", "snack-action", action.label);
    btn.type = "button";
    btn.onclick = () => { hideSnack(); action.onClick(); };
    s.append(btn);
  }
  s.classList.toggle("has-action", !!action);
  s.classList.add("show");
  startSnackTimer();
}
/** Отсчёт 3,2 с — только пока вкладка на виду. Иначе снек с «Отменить»
    бесполезен ровно там, где он и нужен: «Смотреть» открывает фильм через
    window.open, браузер ФОКУСИРУЕТ новую вкладку, и снек досиживает свои
    секунды в окне, которое человек уже покинул. Вернулся через час — а
    отметка проставилась молча и отменить её нечем, хотя дизайн прямо
    требует обратного. Слушатель вешаем разово на каждый показ и снимаем
    вместе со снеком, чтобы они не копились. */
function startSnackTimer() {
  clearTimeout(snackTimer);
  removeEventListener("visibilitychange", startSnackTimer);
  if (document.visibilityState === "hidden") {
    addEventListener("visibilitychange", startSnackTimer, { once: true });
    return;
  }
  snackTimer = setTimeout(hideSnack, 3200);
}
function hideSnack() {
  clearTimeout(snackTimer);
  removeEventListener("visibilitychange", startSnackTimer);
  $("snack").classList.remove("show");
}

// ───────────────────────── тема ─────────────────────────
// Ручной переключатель поверх системной настройки — тот же приём, что в Trip
// (assets/app.js там же): атрибут на <html>, а не класс, чтобы попадать в
// [data-theme="dark"]-правила в index.html без лишней специфичности.
const SUN = '<svg class="icon" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
const MOON = '<svg class="icon" viewBox="0 0 24 24"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem("movies.theme", theme);
  $("themeBtn").innerHTML = theme === "dark" ? SUN : MOON;
}
$("themeBtn").onclick = () => applyTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
applyTheme(localStorage.getItem("movies.theme") || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));

// ───────────────────────── запросы ─────────────────────────
class ApiError extends Error {
  constructor(status, body) { super(body?.message || body?.error || "ошибка запроса"); this.status = status; this.body = body; }
}

// optionalAuth — для маршрутов, которые сервер отдаёт и без токена (каталог
// фильмов/жанры — см. isPublicGetRoute в server.js): auth.fetch() бросает
// AuthRequiredError, ЕСЛИ ТОКЕНА ВООБЩЕ НЕТ, не только когда он протух и не
// обновился — анонимному посетителю иначе никогда не дойти даже до
// публичного GET. Для authenticated-пользователя ничего не меняется — идёт
// обычный auth.fetch(), чтобы my_score в ответе оставался персональным.
// silentAuth — для ЛИЧНЫХ запросов, которых человек не просил (фоновая
// подгрузка виджета оценки). Маршрут без токена не отдаётся, поэтому
// optionalAuth тут не подходит, но и уводить на SSO нельзя: запрос фоновый, а
// человек в этот момент просто листал витрину. Протух токен — гасим шапку и
// бросаем дальше, вызывающая сторона молча проглотит.
async function api(path, { method = "GET", body, optionalAuth = false, silentAuth = false } = {}) {
  let res;
  const plainFetch = () => fetch("/api" + path, { method });
  try {
    if (optionalAuth && !auth.isAuthenticated()) {
      res = await plainFetch();
    } else {
      res = await auth.fetch("/api" + path, {
        method,
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
    }
  } catch (e) {
    if (e && e.name === "AuthRequiredError") {
      // Токен протух и не обновился — локально мы уже не авторизованы.
      auth.clearTokens(); state.me = null;
      if (optionalAuth) {
        // Публичный маршрут — вместо жёсткого увода на SSO просто
        // переключаем шапку в анонимный вид и продолжаем смотреть каталог.
        updateHeaderForAuth();
        res = await plainFetch();
      } else if (silentAuth) {
        // Фоновый личный запрос, которого человек не просил (виджет оценки).
        // Шапку переключаем в гостевую, как и у optionalAuth, но НЕ уводим на
        // SSO: иначе вкладка, провисевшая ночь на публичной витрине, при
        // первом же клике улетала бы на страницу входа — ровно та мягкая
        // деградация, которую тут когда-то специально чинили.
        updateHeaderForAuth();
        throw e;
      } else {
        goLogin();
        throw e;
      }
    } else {
      throw e;
    }
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}

/** Обёртка для действий: сама показывает причину отказа, не роняя приложение. */
async function act(fn, okText) {
  try {
    const r = await fn();
    if (okText) snack(okText);
    return r;
  } catch (e) {
    if (e instanceof ApiError) snack(e.message);
    else if (e && e.name !== "AuthRequiredError") snack("Не получилось — проверьте связь");
    return null;
  }
}

// ───────────────────────── старт и маршрутизация ─────────────────────────
const ROUTE_KEY = "movies.route";   // куда вернуть человека после входа: хэш переживает редирект только так

async function init() {
  const cfg = await (await fetch("/api/config")).json();
  auth = createAuthClient({
    authBase: cfg.authBase,
    clientId: cfg.clientId,
    redirectUri: location.origin + location.pathname,   // ровно то, что зарегистрировано в auth
    storagePrefix: "movies",
  });

  // Обязательно ДО первого запроса к своему API: обменивает ?code=… на токены.
  const returned = await auth.handleRedirect();
  if (returned) {
    const saved = sessionStorage.getItem(ROUTE_KEY);
    sessionStorage.removeItem(ROUTE_KEY);
    if (saved && saved !== location.hash) location.hash = saved;
  }

  // Раньше отсутствие токена сразу уводило на auth (см. bh-no-service-login-page)
  // — теперь каталог фильмов и расшариваемая ссылка на фильм (#/movie/:id)
  // доступны и анониму (см. isPublicGetRoute в server.js), поэтому жёсткого
  // увода тут больше нет. Личные разделы по-прежнему требуют войти — это
  // решает сама route() при заходе на конкретный хэш (см. requireAuth/
  // isPersonalHash ниже), с сохранением хэша, чтобы после входа вернуться
  // туда же, куда шёл.
  updateHeaderForAuth();
  await route();
}

/** Шапка (поиск/аккаунт/«Мои фильмы»/кнопка «Войти») — единая точка, откуда
    решается, что показывать анониму, а что вошедшему. Дёргается при
    старте и из api() при протухшем токене на публичном маршруте (см. там —
    аноним, у которого разлогинило сессию на публичном GET, не должен
    получить жёсткий редирект на SSO, а просто увидеть анонимную шапку). */
function updateHeaderForAuth() {
  const authed = !!(auth && auth.isAuthenticated());
  if (authed) state.me = auth.getUser() || state.me;
  // Поиск в шапке общий — виден и анониму, сам ввод/сабмит гейтится
  // requireAuth() (см. runGlobalSearch/runHomeSearch), не видимость поля.
  $("globalSearchWrap").hidden = false;
  $("accountMenuWrap").hidden = !authed;
  $("serviceProfileBtn").hidden = !authed;
  $("headerLoginBtn").hidden = authed;
  if (authed) $("accountBtn").title = "Аккаунт — " + who(state.me);
}
$("headerLoginBtn").onclick = goLogin;

/** Экран «нужен вход» — только на случай сбоя: сам auth не поднялся (напр.
    /api/config недоступен). Обычный анонимный просмотр — штатная ветка,
    сюда не попадает; это тот самый редкий «совсем сломалось» случай. */
function showAuthScreen(title, note) {
  showOnly("authView");
  $("accountMenuWrap").hidden = true;
  $("globalSearchWrap").hidden = true;
  $("serviceProfileBtn").hidden = true;
  $("headerLoginBtn").hidden = true;
  closeAccountMenu();
  $("authTitle").textContent = title;
  $("authNote").textContent = note;
}

function goLogin() {
  if (!auth) return showAuthScreen("Сервер недоступен", "Не удалось узнать адрес входа. Обновите страницу — возможно, сервис ещё поднимается.");
  // Хэш не входит в redirect_uri (тот сверяется побайтово), поэтому открытая
  // страница переживает вход только так. Особенно важно для ссылки-приглашения.
  sessionStorage.setItem(ROUTE_KEY, location.hash || "#/");
  auth.login();
}
$("loginBtn").onclick = goLogin;

/** true — можно продолжать действие; false — гостя уже увели на вход (см.
    goLogin выше, хэш сохранится и вернёт сюда же после входа). Единая точка
    для любого действия, которому нужно знать, кто пользователь: оценка,
    «Отметить просмотренным», добавление в комнату/личный список, создание/
    вступление в комнату, поиск — см. использование по всему файлу. */
function requireAuth() {
  if (auth && auth.isAuthenticated()) return true;
  goLogin();
  return false;
}

function showOnly(id) {
  for (const v of ["authView", "roomsView", "roomView", "drawView", "joinView", "myMoviesView", "publicProfileView", "friendsView", "collectionView"]) $(v).hidden = v !== id;
  // Пламя как фон целой страницы допустимо только на экране «нужен вход»
  // (см. BurningHouse/Design/palette.md) — на всех остальных экранах фон
  // нейтральный (--md-sys-color-surface).
  document.body.classList.toggle("auth-bg", id === "authView");
  // Виджет оценки — плавающий слой поверх любого экрана, поэтому его
  // видимость пересчитывается тут, а не в каждом show*-обработчике.
  syncRateWidget();
}

// ───────────────────────── виджет «оцените просмотренное» ─────────────────────────
// Карточка в правом нижнем углу (#rateWidget, см. index.html). Спрашивает о
// двух разных вещах, см. pending в GET /api/unrated: у начатого («Смотреть»
// запомнило started_at, но просмотр не подтверждён) — «Посмотрели?», у
// отмеченного просмотренным без оценки (комнаты, импорт, старые записи) —
// «Оцените». Зачем: после правки buildRecommendations просмотр без оценки
// весит 0, то есть профиль жанров двигают ТОЛЬКО настоящие оценки, а их надо
// где-то собирать.
//
// Очередь держим порциями: GET /unrated отдаёт первые RATE_BATCH штук и
// ОБЩЕЕ число (для «ещё N»), после каждого действия подставляется следующий
// фильм из порции, кончилась порция — догружаем следующую.
const RATE_BATCH = 10;
// Момент загрузки страницы. Константа модуля, а не Date.now() на каждый
// запрос: «следующий заход» иначе наступал бы прямо в текущем, и человека
// спрашивали бы про фильм, который он открыл минуту назад и ещё смотрит.
const RATE_SESSION_START = Date.now();

let rateQueue = [];        // текущая порция неоценённых
let rateBusy = false;      // действие по текущему фильму уже в полёте
let rateFailed = false;    // фоновая загрузка упала — больше не долбим сервер
let rateShownId = null;    // какой фильм сейчас на карточке — чтобы не гонять анимацию зря
// Фильмы, на которые человек уже ответил В ЭТОМ заходе. Серверный фильтр
// started_at < startedBefore отсекает только начатое в текущем заходе, а
// «Ещё нет» дату не двигает — поэтому, когда порция кончается и виджет
// догружает следующую, те же десять возвращались бы по кругу: человек
// добросовестно отвечает «Ещё нет» на всю пачку и получает её заново, а все
// три откладывания выгорают за один присест. Множество живёт до перезагрузки
// страницы — ровно столько же, сколько и сам «заход».
const rateAnswered = new Set();
// null — «ещё не спрашивали сервер», 0 — «неоценённых не осталось». Разницу
// нельзя терять: иначе стартовый 0 выглядел бы как «нечего показывать», и
// очередь не загрузилась бы ни разу.
let rateTotal = null;      // сколько всего неоценённых (для «ещё N»)
let rateLoading = false;   // чтобы не слать второй GET поверх первого
let rateShownOnce = false; // первое появление — с задержкой, дальше без неё

// Крестик прячет виджет до перезагрузки страницы — обычная переменная модуля.
// Здесь стоял sessionStorage, и это была ошибка: он перезагрузку ПЕРЕЖИВАЕТ
// (а с «продолжить с того же места» переживает и перезапуск браузера, и
// копируется в дублированную вкладку). Один случайный клик выключал виджет
// почти насовсем, причём перезагрузка — первое, что человек пробует, — не
// помогала. Смысл был ровно обратный: закрыть на время, а не лишиться функции
// без возврата. Переменная делает обещание «до перезагрузки» буквальным и
// заодно убирает try/catch, который был нужен только ради приватного окна.
let rateDismissed = false;
function dismissRateWidget() {
  rateDismissed = true;
  $("rateWidget").hidden = true;
}

/** Единственная точка входа — зовётся из showOnly на каждой смене экрана.
    Сама решает, показывать ли виджет вообще, и при необходимости догружает
    очередь. Анониму не показываем и в сеть не ходим: /unrated личный, ответил
    бы 401, а гостю предлагать оценивать нечего. На экране розыгрыша прячем —
    там анимация во весь экран. */
async function syncRateWidget() {
  const box = $("rateWidget");
  const authed = !!(auth && auth.isAuthenticated());
  if (!authed || rateDismissed || !$("drawView").hidden) { box.hidden = true; return; }
  if (!rateQueue.length && !rateLoading && !rateFailed && rateTotal !== 0) await loadRateQueue();
  // Задержка только перед ПЕРВЫМ появлением за загрузку страницы: showOnly
  // зовётся на каждой смене экрана, и виджет, выезжающий заново после каждого
  // клика по навигации, мельтешил бы.
  if (!rateShownOnce) {
    rateShownOnce = true;
    setTimeout(renderRateWidget, 1500);
    return;
  }
  renderRateWidget();
}

/** Загрузка фоновая, поэтому БЕЗ act(): act показывает снек на любой ошибке,
    а снек намеренно затирает предыдущий вместе с его кнопкой (см. snack выше)
    — упавшая догрузка съедала бы «Отменить» у настоящего действия человека. И
    молчать тут правильно само по себе: он этого запроса не просил.
    rateFailed — чтобы после неудачи не повторять запрос на каждой навигации;
    снимается при следующей удачной загрузке или перезагрузке страницы. */
async function loadRateQueue() {
  if (rateLoading) return;   // флаг держит ровно текущую загрузку
  rateLoading = true;
  try {
    const data = await api(
      `/unrated?limit=${RATE_BATCH}&startedBefore=${RATE_SESSION_START}`, { silentAuth: true });
    rateQueue = data.movies.filter(m => !rateAnswered.has(m.kinopoiskId));
    rateTotal = data.total;
    rateFailed = false;
  } catch {
    rateFailed = true;
  } finally {
    rateLoading = false;
  }
}

/** Очередь устаревает, когда оценка ставится ГДЕ-ТО ЕЩЁ — в модалке «Фильм»,
    кружком на плитке, на вкладке «Просмотрено». Иначе виджет предложит уже
    оценённый фильм с пустой шкалой, а «ещё N» будет завышен. Зовётся из
    renderStarRating, то есть из единственного места, где оценка меняется. */
function invalidateRateQueue() {
  rateQueue = [];
  rateTotal = null;
  rateFailed = false;
}

/** Собирает слой под один фильм из шаблона #rateWidgetLayerTpl. Слой — это
    постер, вуаль и подписи целиком: при смене фильма их надо двигать вместе,
    поэтому на время анимации в виджете живут ДВА слоя, уходящий и приходящий.
    Отсюда же и шаблон вместо статической разметки с id: id пришлось бы
    дублировать между слоями. */
function buildRateLayer(mv) {
  const layer = $("rateWidgetLayerTpl").content.firstElementChild.cloneNode(true);
  // JSON.stringify, а не интерполяция в кавычки: posterUrl приходит от
  // poiskkino.dev, и кавычка или обратный слэш в нём иначе порвали бы CSS-
  // значение. stringify экранирует и то и другое, давая корректный строковый
  // литерал для url(...).
  layer.querySelector(".rw-poster").style.backgroundImage =
    mv.posterUrl ? `url(${JSON.stringify(mv.posterUrl)})` : "";
  // Две популяции, одна карточка: у начатого спрашиваем, посмотрел ли он
  // вообще, у просмотренного без оценки — только оценку (см. /api/unrated).
  layer.querySelector(".rw-kicker").textContent = mv.pending ? "Посмотрели?" : "Оцените";
  layer.querySelector(".title").textContent = mv.title;
  layer.querySelector(".sub").textContent =
    [mv.year, (mv.genres || []).join(", ")].filter(Boolean).join(" · ");

  // Тот же компонент, что в модалке «Фильм» — он сам шлёт PUT/DELETE
  // /movies/:id/rating, своей логики сохранения тут нет.
  renderStarRating(layer.querySelector(".rw-stars"), mv.kinopoiskId, null, score => {
    // score === null — это СНЯТИЕ оценки. В виджете такого сейчас не бывает:
    // крестика «Снять оценку» у его шкалы нет, а клик по звезде всегда
    // ставит оценку (см. renderStarRating). Проверка — сторож на случай,
    // если снятие тут когда-нибудь появится: фильм остаётся неоценённым,
    // и с очереди его снимать нельзя, иначе он молча уехал бы мимо.
    if (!score) return;
    // Сверяем id, а не просто сдвигаем очередь: двойной клик по звезде (сеть
    // задумалась, человек ткнул ещё раз) отправлял бы два PUT и два onRated,
    // и второй сдвиг унёс бы СЛЕДУЮЩИЙ фильм, которого человек не видел.
    advanceRateWidget(mv.kinopoiskId);
  });

  const rest = (rateTotal || 0) - 1;
  layer.querySelector(".rw-rest").textContent = rest > 0 ? `ещё ${rest}` : "";

  // Отрицательный ответ у двух популяций разный. У начатого это «Ещё нет» —
  // фильм никуда не девается, просто спросим в следующий заход; на третьем
  // откладывании бэк перестаёт его отдавать, чтобы брошенный сериал не
  // возвращался вечно. У просмотренного — «Не смотрел», снимающее отметку.
  const skipBtn = layer.querySelector(".rw-skip");
  skipBtn.textContent = mv.pending ? "Ещё нет" : "Не смотрел";
  skipBtn.onclick = () => {
    if (rateBusy) return;   // второй клик, пока первый в полёте
    rateBusy = true;
    const kinopoiskId = mv.kinopoiskId;
    const watchedAt = mv.watchedAt;   // исходная дата — для «Отменить», см. ниже
    if (mv.pending) {
      // Снека нет: человек не сделал ничего, что хотелось бы отменить.
      act(async () => {
        await api(`/movies/${kinopoiskId}/postpone`, { method: "POST" });
        advanceRateWidget(kinopoiskId);
      }).finally(() => { rateBusy = false; });
      return;
    }
    act(async () => {
      await api(`/movies/${kinopoiskId}/watched`, { method: "DELETE" });
      advanceRateWidget(kinopoiskId);
      // В личный список фильм не возвращаем: к моменту, когда его видит
      // виджет, запись из personal_list уже удалена отметкой просмотра, и
      // была ли она там — узнать нечем (см. дизайн). «Отменить» возвращает
      // ровно то, что мы забрали, — отметку просмотра.
      snack("Убрано из просмотренных", {
        label: "Отменить",
        // watchedAt обязателен: DELETE выше обнулил дату просмотра, и без неё
        // сервер проставил бы сегодняшнюю — фильм, отмеченный пару лет назад,
        // уехал бы в начало «Просмотрено», и вернуть его было бы нечем.
        onClick: () => act(async () => {
          await api(`/movies/${kinopoiskId}/watched`, { method: "POST", body: { watchedAt } });
          rateQueue.unshift(mv);
          rateTotal = (rateTotal || 0) + 1;
          renderRateWidget();
        }, "Отметка возвращена"),
      });
    }).finally(() => { rateBusy = false; });
  };

  return layer;
}

/** Показывает rateQueue[0]. Пустая очередь — виджета нет: оценивать больше
    нечего, и показывать пустую карточку незачем. */
function renderRateWidget() {
  const box = $("rateWidget");
  const mv = rateQueue[0];
  if (!mv || rateDismissed || !$("drawView").hidden) { box.hidden = true; return; }
  box.hidden = false;

  const current = box.querySelector(".rw-layer:not(.rw-out)");
  // Фильм не менялся — перерисовывать нечего. renderRateWidget зовётся из
  // syncRateWidget на каждой навигации, и без этой проверки карточка
  // пересобиралась бы (и дёргалась анимацией) при любой смене экрана.
  if (current && rateShownId === mv.kinopoiskId) return;
  rateShownId = mv.kinopoiskId;

  // Подчищаем слои ПРОШЛОЙ смены, если она не убралась сама. Уборка висит на
  // промисе анимации, а в фоновой вкладке браузер не выдаёт кадров: анимация
  // не доигрывает, finished не наступает, и уходящий слой остаётся в DOM.
  // Человек, свернувший вкладку посреди смены, вернулся бы к двум карточкам
  // друг на друге, а при следующих сменах их копилось бы сколько угодно.
  box.querySelectorAll(".rw-layer.rw-out").forEach(l => l.remove());

  const next = buildRateLayer(mv);
  next.classList.add("rw-in");
  box.append(next);
  if (!current) return;   // первое появление — уезжать нечему

  // Старый слой уезжает вверх и убирается, когда доиграет. Ждём именно
  // анимацию, а не таймер: таймер разъедется с CSS при любой правке темпа, а
  // в prefers-reduced-motion анимация длится .01мс и промис решится сразу.
  current.classList.remove("rw-in");
  current.classList.add("rw-out");
  const done = current.getAnimations({ subtree: true }).map(a => a.finished.catch(() => {}));
  Promise.all(done).then(() => current.remove());
}

/** forId — id фильма, по которому пришло действие. Сдвигаем очередь, только
    если он всё ещё её голова: иначе повторный ответ (двойной клик, гонка
    запросов) унёс бы соседний, не показанный человеку фильм. */
function advanceRateWidget(forId) {
  if (forId != null && (!rateQueue[0] || rateQueue[0].kinopoiskId !== forId)) return;
  if (rateQueue[0]) rateAnswered.add(rateQueue[0].kinopoiskId);
  rateQueue.shift();
  rateTotal = Math.max(0, (rateTotal || 0) - 1);
  // Порция кончилась, а неоценённые ещё есть — догружаем следующую. Виджет на
  // это время прячем И выбрасываем слои: иначе весь round-trip на экране
  // висел бы предыдущий фильм, а вернувшись, он ещё и проехал бы анимацией
  // выхода из устаревшего состояния.
  if (!rateQueue.length && rateTotal > 0) {
    const box = $("rateWidget");
    box.hidden = true;
    box.querySelectorAll(".rw-layer").forEach(l => l.remove());
    rateShownId = null;
    // Порция могла прийти целиком из уже отвеченного (см. rateAnswered) — тогда
    // очередь так и останется пустой, и renderRateWidget просто спрячет виджет
    // до следующей загрузки страницы. Повторно не догружаем: ответ сервера на
    // тот же запрос не изменится.
    loadRateQueue().then(renderRateWidget);
    return;
  }
  renderRateWidget();
}

$("rateWidgetCloseBtn").onclick = () => dismissRateWidget();


// Хэши личных разделов — без входа на них смотреть нечего (данные конкретно
// ЭТОГО пользователя): комната, история/личный список и их розыгрыш,
// профиль, приглашение (вступление — уже мутация). Общая витрина (#/) и
// карточка фильма по расшариваемой ссылке (#/movie/:id) сюда намеренно НЕ
// входят — это ровно то, что теперь доступно анониму. #/collection/:slug —
// не личные данные (подборки Кинопоиска одни для всех), но живой запрос к
// poiskkino.dev тратит общую суточную квоту, поэтому по той же причине, что
// и /search в шапке, доступ только вошедшим (см. isPublicGetRoute в server.js).
function isPersonalHash(hash) {
  return /^#\/join\//.test(hash) || /^#\/room\//.test(hash) || /^#\/collection\//.test(hash) ||
    hash === "#/watched" || hash === "#/my-list" || hash === "#/my-list/draw" || hash === "#/profile" ||
    hash === "#/friends";
}

async function route() {
  const hash = location.hash || "#/";
  if (isPersonalHash(hash) && !requireAuth()) return;
  const join = hash.match(/^#\/join\/([A-Za-z0-9]+)/);
  const draw = hash.match(/^#\/room\/([0-9a-f-]{36})\/draw/i);
  const room = hash.match(/^#\/room\/([0-9a-f-]{36})$/i);
  const movie = hash.match(/^#\/movie\/(\d+)/);
  // Тот же набор символов, что USERNAME_RE в Auth/lib/passwords.js —
  // логин там латиница/цифры/._- длиной 3–32.
  const pubUser = hash.match(/^#\/user\/([A-Za-z0-9_.-]+)/);
  // Slug коллекции у poiskkino.dev — латиница/цифры/дефис (пример из их же
  // документации: "top250"), тот же паттерн, что и в server.js.
  const collection = hash.match(/^#\/collection\/([\w-]+)/);

  if (join) return showJoin(join[1].toUpperCase());
  if (draw) return showDraw(draw[1]);
  if (room) return openRoom(room[1]);
  if (hash === "#/watched") return showMyMovies("watched");
  if (hash === "#/my-list/draw") return showMyListDraw();
  if (hash === "#/my-list") return showMyMovies("list");
  // #/profile остался только ради старых ссылок и закладок — вкладок теперь
  // две и у каждой свой адрес, своего экрана у #/profile больше нет. Адрес
  // подменяем через replaceState (а не присваиванием location.hash): иначе
  // «назад» вернул бы на #/profile, откуда нас тут же унесло бы сюда же, и
  // из вкладки «Хочу посмотреть» было бы не выйти назад.
  if (hash === "#/profile") {
    history.replaceState(null, "", "#/my-list");
    return showMyMovies("list");
  }
  if (hash === "#/friends") return showFriends();
  if (movie) return openSharedMovie(parseInt(movie[1], 10));
  if (pubUser) return showPublicProfile(pubUser[1]);
  if (collection) return showCollection(collection[1]);
  return showRooms();
}
addEventListener("hashchange", () => { closeGlobalSearch(); route().catch(console.error); });

// ───────────────────────── список комнат ─────────────────────────
async function showRooms() {
  showOnly("roomsView");
  state.room = null;
  roomsPage = 0;
  document.title = "Что смотрим? — мои комнаты";
  // Поиск на главной сбрасывается при каждом заходе на страницу — иначе
  // после ухода на другой экран и возврата сюда осталась бы висеть чужая
  // сессия поиска, а не свежая витрина.
  $("homeSearchInput").value = "";
  $("homeSearchClearBtn").hidden = true;
  $("homeSearchResults").hidden = true;
  $("homeSearchResults").textContent = "";

  // Список комнат — личный, анониму его не видать (GET /rooms требует
  // токен), но экран всё равно открывается: витрина ниже (refreshShowcase)
  // доступна без входа, а кнопки «Создать»/«Присоединиться» остаются на
  // месте — просто уводят на вход при нажатии (см. requireAuth в их
  // обработчиках), а не пропадают.
  const authed = auth.isAuthenticated();
  if (authed) {
    const data = await act(() => api("/rooms"));
    if (!data) return;
    state.me = data.me;
    state.rooms = data.rooms;
    $("roomsEmpty").textContent = "Комнат пока нет — создайте первую.";
  } else {
    state.me = null;
    state.rooms = [];
    $("roomsEmpty").textContent = "Войдите, чтобы видеть и создавать комнаты.";
  }
  renderRooms();
  refreshShowcase(state.rooms);
  // Автотур — только вошедшим: анонимному посетителю рано объяснять
  // комнаты/личные списки, которых у него ещё нет, а TOUR_DONE_KEY один на
  // браузер — если поставить его анонимному визиту, вошедший позже тем же
  // браузером человек тур уже не увидит вовсе (см. maybeStartTour).
  if (authed) maybeStartTour();
}

/** Общая точка входа для витрины «Из базы» — решает, есть ли вообще жанры,
    рекомендации и активность друзей (а значит, есть ли смысл показывать
    соответствующие кнопки в #showcaseViewToggle), и рендерит тот из четырёх
    видов (общий список / полки по жанрам / рекомендации / друзья), что
    выбран в showcaseView. Вызывается и при обычном заходе на главную
    (showRooms), и при возврате из поиска на главной (runHomeSearch — пустая
    строка снова показывает витрину). Всё — жанры/рекомендации/друзья — на
    каждый вызов запрашивается заново, а не кэшируется — на масштабе личного
    проекта это дешевле, чем городить инвалидацию кэша; recoData/friendsData
    тут же используются для первого рендера своих вкладок (если активны) —
    повторный запрос не нужен, свежая перетасовка рекомендаций — только по
    кнопке «Обновить» внутри самой вкладки (см. renderRecommendations). */
async function refreshShowcase(rooms) {
  // /recommendations и /friends/activity остаются личными на бэке (нужен
  // user.id/токен для Auth) — вызываем, только если вошли, а не полагаемся
  // на optionalAuth: без него это был бы гарантированный 401 на каждый
  // заход анонима.
  const authed = auth.isAuthenticated();
  const [genresData, recoData, friendsData] = await Promise.all([
    act(() => api("/genres", { optionalAuth: true })),
    authed ? act(() => api("/recommendations")) : Promise.resolve(null),
    authed ? act(() => api("/friends/activity")) : Promise.resolve(null),
  ]);
  const hasGenres = !!(genresData && genresData.genres.length);
  // Рекомендации — вкладка теперь видна ВСЕГДА (аноним и авторизованный без
  // достаточно отметок тоже её видят, просто с другим содержимым — см.
  // renderRecommendations). Раньше пряталась целиком при eligible:false —
  // посетитель тогда вообще не догадывался, что такая возможность есть.
  // Друзья — видны любому авторизованному, даже без активности друзей
  // (renderFriendsActivity тогда предлагает позвать), но не анониму — личная
  // вкладка, дальше там нечего показывать без входа. Подборки — теперь свой
  // кэш (см. /api/collections в server.js — раньше был живой запрос к
  // poiskkino.dev, тратил квоту), но список всё равно одинаков для всех,
  // рекламировать анониму нечего — вкладка скрыта, как и «Друзья», а не
  // гейтится изнутри, как рекомендации (там смысл показать анониму есть —
  // «вот что будет после входа»). Саму витрину подборок (какие есть) НЕ
  // грузим тут же вместе с genres/reco/friends — только по клику на вкладку
  // (renderCollectionsGallery ниже), тем же принципом, что и у остальных.
  const showRecommendations = true;
  const showFriends = authed;
  const showCollections = authed;
  // Два переключателя рядом (см. index.html) — «Все фильмы/По жанрам/
  // Подборки» слева и «Рекомендации/Друзья» справа от него, второй прячется
  // отдельно от первого: у каждого свой набор причин существовать.
  $("showcaseViewToggle").hidden = !hasGenres && !showCollections;
  $("showcaseViewToggleExtra").hidden = !showRecommendations && !showFriends;
  $("showcaseViewGenresBtn").hidden = !hasGenres;
  $("showcaseViewRecommendationsBtn").hidden = !showRecommendations;
  $("showcaseViewFriendsBtn").hidden = !showFriends;
  $("showcaseViewCollectionsBtn").hidden = !showCollections;
  // Вид, который сейчас выбран, мог перестать существовать (напр. включили
  // «По жанрам», потом кэш очистили, или разлогинились на вкладке «Друзья»/
  // «Подборки») — откатываемся на общий список.
  if (!hasGenres && showcaseView === "genres") showcaseView = "all";
  if (!showFriends && showcaseView === "friends") showcaseView = "all";
  if (!showCollections && showcaseView === "collections") showcaseView = "all";
  syncShowcaseViewButtons();
  hideAllShowcaseWraps();
  if (showcaseView === "genres") {
    renderGenreShelves(rooms, genresData);
  } else if (showcaseView === "recommendations") {
    renderRecommendations(rooms, recoData, authed);
  } else if (showcaseView === "friends") {
    renderFriendsActivity(rooms, friendsData);
  } else if (showcaseView === "collections") {
    renderCollectionsGallery(rooms);
  } else {
    renderCachedMovies(rooms);
  }
}

function syncShowcaseViewButtons() {
  $("showcaseViewAllBtn").classList.toggle("sel", showcaseView === "all");
  $("showcaseViewGenresBtn").classList.toggle("sel", showcaseView === "genres");
  $("showcaseViewRecommendationsBtn").classList.toggle("sel", showcaseView === "recommendations");
  $("showcaseViewFriendsBtn").classList.toggle("sel", showcaseView === "friends");
  $("showcaseViewCollectionsBtn").classList.toggle("sel", showcaseView === "collections");
}

/** Прячет все обёртки видов разом — общая подготовка перед тем, как
    render-функция конкретного вида покажет свою (см. refreshShowcase и
    обработчики кнопок ниже). Один список id вместо повторения его в каждом
    обработчике — не разъедется, если появится ещё один вид. */
function hideAllShowcaseWraps() {
  for (const id of ["cachedMoviesWrap", "genreShelvesWrap", "recommendationsWrap", "friendsActivityWrap", "collectionsWrap"]) $(id).hidden = true;
}

/** #showcaseToolbar (переключатель вида + сортировка/фильтр общего списка,
    см. index.html) — общий родитель для всех обёрток видов, поэтому его
    видимость и видимость #showcaseFlatControls внутри него (сортировка+чип,
    которые имеют смысл только для общего списка) не решает ни один из
    render* сам по себе — только эта функция, вызываемая в конце каждого.
    Панель скрыта целиком, только когда показывать вообще нечего (ни жанров,
    ни рекомендаций, ни друзей, ни подборок, И общий список пуст). */
function updateShowcaseToolbarVisibility() {
  const hasExtraViews = !$("showcaseViewGenresBtn").hidden || !$("showcaseViewRecommendationsBtn").hidden || !$("showcaseViewFriendsBtn").hidden || !$("showcaseViewCollectionsBtn").hidden;
  const hasFlatMovies = !$("cachedMoviesWrap").hidden;
  $("showcaseToolbar").hidden = !hasExtraViews && !hasFlatMovies;
  $("showcaseFlatControls").hidden = showcaseView !== "all";
}

$("showcaseViewAllBtn").onclick = () => {
  showcaseView = "all";
  syncShowcaseViewButtons();
  hideAllShowcaseWraps();
  renderCachedMovies(state.rooms);
};
$("showcaseViewGenresBtn").onclick = () => {
  showcaseView = "genres";
  syncShowcaseViewButtons();
  hideAllShowcaseWraps();
  renderGenreShelves(state.rooms);
};
$("showcaseViewRecommendationsBtn").onclick = () => {
  showcaseView = "recommendations";
  syncShowcaseViewButtons();
  hideAllShowcaseWraps();
  renderRecommendations(state.rooms);
};
$("showcaseViewFriendsBtn").onclick = () => {
  showcaseView = "friends";
  syncShowcaseViewButtons();
  hideAllShowcaseWraps();
  renderFriendsActivity(state.rooms);
};
$("showcaseViewCollectionsBtn").onclick = () => {
  showcaseView = "collections";
  syncShowcaseViewButtons();
  hideAllShowcaseWraps();
  renderCollectionsGallery(state.rooms);
};

/** Витрина закэшированных фильмов (GET /api/movies?limit&offset&sort,
    состояние — showcaseState), без текстового заголовка — только визуальный
    разделитель (#cachedMoviesWrap в styles.css). Раньше тут стояла
    полноразмерная карточка результата поиска — слишком тяжело для главной;
    теперь компактная плитка (renderMovieTile), клик по которой открывает
    #movieInfoModalBackdrop с теми же данными (moviePayload уже полный,
    повторный запрос к сети не нужен). Секция скрыта целиком, пока кэш пуст —
    план явно требует не показывать пустой блок. Пейджер (#cachedPager)
    прячется отдельно, если все фильмы помещаются на одну страницу —
    сортировка (#cachedSortSelect) при этом остаётся видимой. Видимость
    относительно жанровых полок решает refreshShowcase/toggle-обработчики
    выше — сама функция ничего про showcaseView не знает. */
async function renderCachedMovies(rooms) {
  const { limit, offset, sort, genre } = showcaseState;
  let url = `/movies?limit=${limit}&offset=${offset}&sort=${encodeURIComponent(sort)}`;
  if (genre) url += `&genre=${encodeURIComponent(genre)}`;
  const data = await act(() => api(url, { optionalAuth: true }));
  const wrap = $("cachedMoviesWrap");
  // Пустая витрина при активном фильтре — не прячем секцию целиком (иначе
  // непонятно, куда делся список и как вернуться), а показываем пустой грид
  // с чипом фильтра, который снимается тем же кликом, что и обычно.
  if (!data || (!data.movies.length && !genre)) { wrap.hidden = true; updateShowcaseToolbarVisibility(); return; }
  wrap.hidden = false;
  showcaseState.total = data.total;

  $("cachedSortSelect").value = sort;

  const chip = $("cachedGenreChip");
  if (genre) {
    chip.hidden = false;
    chip.textContent = `Жанр: ${genre} ×`;
    chip.onclick = () => { showcaseState.genre = null; showcaseState.offset = 0; renderCachedMovies(rooms); };
  } else {
    chip.hidden = true;
    chip.onclick = null;
  }

  const box = $("cachedMoviesList");
  box.textContent = "";
  openCardMenu = null; // старые плитки со своими меню-«…» уходят целиком
  if (!data.movies.length) box.append(el("p", "muted", "По этому жанру пока пусто."));
  for (const mv of data.movies) {
    box.append(renderMovieTile(mv, { menu: renderAddToMenu(mv, rooms) }));
  }

  // Пейджер прячется целиком, если всё помещается на одну страницу — но
  // #cachedSortSelect (уже видимый вместе со всем wrap) остаётся видимым
  // всегда, пока секция не пуста: сортировка полезна и на одной странице.
  const fitsOnOnePage = data.total <= limit;
  $("cachedPager").hidden = fitsOnOnePage;
  if (!fitsOnOnePage) {
    const pages = Math.max(1, Math.ceil(data.total / limit));
    const page = Math.floor(offset / limit) + 1;
    renderPagerLabel(page, pages);
    const atStart = offset <= 0;
    const atEnd = offset + limit >= data.total;
    $("cachedPrevBtn").disabled = atStart;
    $("cachedNextBtn").disabled = atEnd;
    // ±10 страниц — тот же признак начала/конца, что у обычных «Назад»/
    // «Вперёд»: реальный переход всё равно клампится (см. обработчики
    // ниже), кнопка просто не нужна, если и одну страницу дальше/раньше уже
    // некуда.
    $("cachedSkipBackBtn").disabled = atStart;
    $("cachedSkipFwdBtn").disabled = atEnd;
  }
  updateShowcaseToolbarVisibility();
}

/** Полки по жанрам — альтернативный вид витрины «Из базы» (переключатель
    #showcaseViewToggle, видимость которого решает refreshShowcase; сама эта
    функция вызывается, только когда showcaseView === "genres"). Список
    жанров — GET /api/genres (топ по кэшу), затем по 10 недавних фильмов на
    жанр через уже существующий GET /api/movies?genre=. Список жанров не
    нормализуем и не фильтруем от опечаток — пользователь решил, что данные с
    poiskkino.dev достаточно чистые (в конечном счёте это Кинопоиск), заводить
    справочник/маппинг синонимов не нужно. genresList — опционально уже
    полученный refreshShowcase список (не дёргаем /api/genres второй раз при
    обычном заходе на главную); при переключении кнопкой #showcaseViewGenresBtn
    его нет — тогда запрашиваем сами. Клик по заголовку/«Показать все» не
    остаётся в этом виде, а переключает на общий список ниже через
    openGenreFilter — тот же переиспользуемый список, просто отфильтрованный
    (showcaseState.genre/#cachedGenreChip), без отдельного экрана под жанр. */
async function renderGenreShelves(rooms, genresList) {
  const wrap = $("genreShelvesWrap");
  const list = genresList || await act(() => api("/genres", { optionalAuth: true }));
  if (!list || !list.genres.length) { wrap.hidden = true; updateShowcaseToolbarVisibility(); return; }
  wrap.hidden = false;

  const shelves = await Promise.all(list.genres.map(g =>
    act(() => api(`/movies?limit=10&sort=recent&genre=${encodeURIComponent(g.genre)}`, { optionalAuth: true }))
      .then(data => ({ genre: g.genre, movies: data ? data.movies : [] }))
  ));

  wrap.textContent = "";
  for (const shelf of shelves) {
    if (!shelf.movies.length) continue;
    wrap.append(renderGenreShelf(shelf.genre, shelf.movies, rooms));
  }
  wrap.hidden = !wrap.children.length;
  updateShowcaseToolbarVisibility();
}

async function openGenreFilter(genre) {
  showcaseView = "all";
  syncShowcaseViewButtons();
  $("genreShelvesWrap").hidden = true;
  showcaseState.genre = genre;
  showcaseState.offset = 0;
  await renderCachedMovies(state.rooms);
  $("cachedMoviesWrap").scrollIntoView({ behavior: "smooth", block: "start" });
}

function renderGenreShelf(genre, movies, rooms) {
  const section = el("div", "genre-shelf");
  const titleRow = el("div", "title-row");
  const heading = el("h2");
  const headingLink = el("button", "genre-shelf-link", genre);
  headingLink.type = "button";
  headingLink.onclick = () => openGenreFilter(genre);
  heading.append(headingLink);
  const moreBtn = el("button", "btn tonal sm", "Показать все");
  moreBtn.type = "button";
  moreBtn.onclick = () => openGenreFilter(genre);
  titleRow.append(heading, moreBtn);
  section.append(titleRow);

  const row = el("div", "genre-shelf-row");
  for (const mv of movies) {
    row.append(renderMovieTile(mv, { menu: renderAddToMenu(mv, rooms) }));
  }
  section.append(row);
  return section;
}

/** Вкладка «Рекомендации» — альтернативный вид витрины (переключатель
    #showcaseViewToggle, видна всегда — см. refreshShowcase; сама эта функция
    вызывается, только когда showcaseView === "recommendations"). Ровно один
    из четырёх блоков виден за раз (см. index.html):
      - аноним → #recommendationsLoginGate («войдите»), сеть вообще не трогаем;
      - авторизован, отметок < RECOMMENDATIONS_MIN_MARKS → #recommendationsNotEnough;
      - авторизован, отметок хватает, но подобрать нечего (все кандидаты с
        положительным affinity уже просмотрены/в списке) → #recommendationsEmpty;
      - иначе — обычная выдача (#recommendationsList).
    data — уже полученный refreshShowcase ответ GET /api/recommendations
    (первый рендер не дёргает сеть повторно); без него (кнопка «Обновить»,
    повторный заход на вкладку кнопкой) запрашивает сам — каждый такой запрос
    сервер перетасовывает заново (см. buildRecommendations в server.js),
    поэтому «Обновить» почти всегда покажет другой набор, даже если вкусы не
    изменились. authed по умолчанию — текущее состояние входа, но
    refreshShowcase передаёт его явно (уже знает, вызывать ли /recommendations
    вообще, см. там). */
async function renderRecommendations(rooms, data, authed = auth.isAuthenticated()) {
  const wrap = $("recommendationsWrap");
  wrap.hidden = false;

  $("recommendationsToolsRow").hidden = !authed;
  $("recommendationsLoginGate").hidden = authed;
  const box = $("recommendationsList");
  box.textContent = "";
  openCardMenu = null; // старые плитки со своими меню-«…» уходят целиком

  if (!authed) {
    $("recommendationsNotEnough").hidden = true;
    $("recommendationsEmpty").hidden = true;
    updateShowcaseToolbarVisibility();
    return;
  }

  const result = data || await act(() => api("/recommendations"));
  // result === null — сетевая ошибка, act() уже показал тост; не путать с
  // eligible:false (нормальный «пока рано», см. RECOMMENDATIONS_MIN_MARKS) —
  // оба случая просто ничего не рисуют, но notEnough честно показываем
  // только во втором.
  const eligible = !!(result && result.eligible);
  $("recommendationsNotEnough").hidden = !result || eligible;
  $("recommendationsEmpty").hidden = !eligible || result.movies.length > 0;
  if (eligible) {
    for (const mv of result.movies) box.append(renderMovieTile(mv, { menu: renderAddToMenu(mv, rooms) }));
  }
  updateShowcaseToolbarVisibility();
}
$("recommendationsRefreshBtn").onclick = () => renderRecommendations(state.rooms);
$("recommendationsLoginBtn").onclick = goLogin;

/** Вкладка «Друзья» — фильмы, которые оценили/посмотрели друзья
    (BurningHouse Auth, GET /api/friends), а сам пользователь ещё нет (см.
    buildFriendsActivity на бэке — то же исключение уже известного, что и у
    рекомендаций). Друзей и их оценки не скрываем — так и попросили, своего
    тумблера приватности тут нет. Вкладка видна любому авторизованному (см.
    refreshShowcase) — раньше пряталась целиком, если у друзей ещё нет
    активности; теперь в этом случае #friendsActivityEmptyState предлагает
    позвать друзей той же ссылкой-приглашением, что и на #/friends. data —
    уже полученный refreshShowcase ответ (первый рендер не дёргает сеть
    повторно); без него (повторный заход на вкладку кнопкой) запрашивает
    сам. Это лента активности, не ранжирование по вкусу — сортировка на
    бэке уже по свежести отметки друга, поэтому своей кнопки «Обновить», в
    отличие от рекомендаций, тут нет: каждый заход и так актуален. */
async function renderFriendsActivity(rooms, data) {
  const wrap = $("friendsActivityWrap");
  wrap.hidden = false;
  const result = data || await act(() => api("/friends/activity"));

  const box = $("friendsActivityList");
  box.textContent = "";
  openCardMenu = null;
  const hasActivity = !!(result && result.movies.length);
  $("friendsActivityEmptyState").hidden = hasActivity;
  if (hasActivity) {
    for (const mv of result.movies) {
      box.append(renderMovieTile(mv, {
        menu: renderAddToMenu(mv, rooms),
        extraLine: friendsActivitySummary(mv.friendMarks),
      }));
    }
  }
  updateShowcaseToolbarVisibility();
}
// Ссылка-приглашение — та же, что на #/friends (GET /api/friends), тут без
// видимого поля: единственное действие — скопировать. inviteLink нарочно не
// кэшируем на фронте — регенерировать его можно только с полной страницы
// «Друзья», так что свежее значение и так лежит на сервере постоянно.
$("friendsActivityCopyBtn").onclick = () => act(async () => {
  const data = await api("/friends");
  await navigator.clipboard.writeText(data.inviteLink || "");
}, "Ссылка скопирована");

function friendsActivitySummary(friendMarks) {
  return friendMarks.map(f => f.score != null ? `${f.name} — ${f.score}` : `${f.name} — смотрел(а)`).join(", ");
}

/** Вкладка «Подборки» — витрина карточек НАШИХ подборок (GET
    /api/collections — чтение своего кэша, не живой запрос к poiskkino.dev,
    поэтому дёшево, но всё равно запрашивается по клику на вкладку, а не
    заранее вместе с genres/reco/friends — тот же принцип, что и у них).
    Карточка — сама подборка (обложка+название+число фильмов), не фильм;
    клик уводит на #/collection/:slug (showCollection), где уже настоящие
    плитки фильмов. */
async function renderCollectionsGallery(rooms) {
  const wrap = $("collectionsWrap");
  wrap.hidden = false;
  const box = $("collectionsList");
  box.textContent = "";
  const result = await act(() => api("/collections"));
  const collections = (result && result.collections) || [];
  $("collectionsEmpty").hidden = collections.length > 0;
  for (const c of collections) box.append(renderCollectionCard(c));
  updateShowcaseToolbarVisibility();
}

function renderCollectionCard(c) {
  const btn = el("button", "collection-card");
  btn.type = "button";
  btn.innerHTML = `
    ${c.coverUrl ? `<img class="collection-cover" src="${esc(c.coverUrl)}" alt="">` : '<div class="collection-cover"></div>'}
    <div class="title">${esc(c.name)}</div>
    ${c.moviesCount ? `<div class="muted sub">${c.moviesCount} фильмов</div>` : ""}
  `;
  btn.onclick = () => { location.hash = "#/collection/" + encodeURIComponent(c.slug); };
  return btn;
}

/** Полная страница одной подборки (#/collection/:slug, GET
    /api/collections/:slug) — теперь наш собственный кэш, offset-пагинация
    (limit/offset), та же форма, что у витрины «Из базы» (moviesShowcasePage),
    просто «Показать ещё» дописывает порцию в тот же .movie-grid, а не
    заменяет её — так удобнее листать длинную подборку, чем постранично.
    Фильмы — ПОЛНЫЕ (moviePayload, включая genres/actors/description, когда
    докачка деталей уже случилась, и watched/myScore текущего пользователя),
    а не «тонкие», как раньше при живом проксировании к poiskkino.dev —
    поэтому renderAddToMenu тут уже без withWatched:false, тем же вызовом,
    что и у обычной витрины. */
async function showCollection(slug) {
  showOnly("collectionView");
  document.title = "Что смотрим? — подборка";
  $("collectionTitle").textContent = "—";
  $("collectionMeta").textContent = "";
  $("collectionMovies").textContent = "";
  $("collectionMoreRow").hidden = true;

  const COLLECTION_PAGE_SIZE = 24;
  const [data, roomsData] = await Promise.all([
    act(() => api(`/collections/${encodeURIComponent(slug)}?limit=${COLLECTION_PAGE_SIZE}&offset=0`)),
    act(() => api("/rooms")),
  ]);
  if (!data) { location.hash = "#/"; return; }
  const rooms = roomsData ? roomsData.rooms : [];
  document.title = `Что смотрим? — ${data.name}`;
  $("collectionTitle").textContent = data.name;
  $("collectionMeta").textContent = data.moviesCount ? `${data.moviesCount} фильмов` : "";

  const box = $("collectionMovies");
  for (const mv of data.movies) box.append(renderMovieTile(mv, { menu: renderAddToMenu(mv, rooms) }));

  let offset = data.movies.length;
  $("collectionMoreRow").hidden = offset >= data.moviesCount;
  $("collectionMoreBtn").onclick = () => act(async () => {
    const more = await api(`/collections/${encodeURIComponent(slug)}?limit=${COLLECTION_PAGE_SIZE}&offset=${offset}`);
    if (!more) return;
    for (const mv of more.movies) box.append(renderMovieTile(mv, { menu: renderAddToMenu(mv, rooms) }));
    offset += more.movies.length;
    $("collectionMoreRow").hidden = offset >= more.moviesCount;
  });
}

$("cachedSortSelect").onchange = e => {
  showcaseState.sort = e.target.value;
  showcaseState.offset = 0; // иначе можно улететь на несуществующую страницу новой сортировки
  renderCachedMovies(state.rooms);
};
$("cachedPrevBtn").onclick = () => {
  showcaseState.offset = Math.max(0, showcaseState.offset - showcaseState.limit);
  renderCachedMovies(state.rooms);
};
$("cachedNextBtn").onclick = () => {
  showcaseState.offset += showcaseState.limit;
  renderCachedMovies(state.rooms);
};
// Верхняя граница для ±10/перехода на страницу — по showcaseState.total с
// ПРЕДЫДУЩЕГО ответа сервера (текущий ещё не пришёл). На момент, когда эти
// кнопки вообще видны (см. renderCachedMovies — #cachedPager скрыт, пока всё
// не помещается на одну страницу), total уже гарантированно заполнен хотя
// бы одной успешной перерисовкой, так что 0 тут не бывает. Без клампа
// прыжок за реальный конец увёл бы на страницу с пустым data.movies —
// renderCachedMovies тогда прячет ВСЮ секцию целиком (тот же код, что и для
// пустого кэша), и вернуться можно было бы только перезагрузкой.
function maxShowcaseOffset() {
  const pages = Math.max(1, Math.ceil(showcaseState.total / showcaseState.limit));
  return (pages - 1) * showcaseState.limit;
}
$("cachedSkipBackBtn").onclick = () => {
  showcaseState.offset = Math.max(0, showcaseState.offset - showcaseState.limit * 10);
  renderCachedMovies(state.rooms);
};
$("cachedSkipFwdBtn").onclick = () => {
  showcaseState.offset = Math.min(maxShowcaseOffset(), showcaseState.offset + showcaseState.limit * 10);
  renderCachedMovies(state.rooms);
};

/** Подпись «Стр. N из M» (см. renderCachedMovies) — число N кликабельно и
    превращается в узкое числовое поле ПРЯМО НА МЕСТЕ. Раньше переход на
    страницу был отдельной строкой (поле + кнопка «Перейти») под навигацией
    — не понравилось, лишний разнородный элемент; так — без единого
    дополнительного элемента интерфейса, кроме самой подписи. Событие
    вешаем заново при каждом вызове — сама подпись целиком пересобирается
    через innerHTML при каждом renderCachedMovies. 1-индексация в поле
    (привычнее пользователю), внутри showcaseState по-прежнему offset. */
function renderPagerLabel(page, pages) {
  const label = $("cachedPagerLabel");
  label.innerHTML = `Стр. <button type="button" class="pager-page-num" id="cachedPageNumBtn">${page}</button> из ${pages}`;
  $("cachedPageNumBtn").onclick = () => {
    const input = el("input", "pager-page-num-input");
    input.type = "number";
    input.min = "1";
    input.max = String(pages);
    input.value = String(page);
    input.setAttribute("aria-label", "Перейти на страницу");
    $("cachedPageNumBtn").replaceWith(input);
    input.focus();
    input.select();
    // Страницу за пределами реального диапазона (или мусор) не отвергаем
    // ошибкой — просто клампим к последней; если число не поменялось или
    // это не число вовсе — просто закрываем поле, никуда не переходя (см.
    // renderPagerLabel(page, pages) ниже — тот же путь, что у Escape/blur).
    const commit = () => {
      const v = parseInt(input.value, 10);
      if (Number.isFinite(v) && v >= 1 && v !== page) {
        showcaseState.offset = Math.min(maxShowcaseOffset(), (v - 1) * showcaseState.limit);
        renderCachedMovies(state.rooms);
      } else {
        renderPagerLabel(page, pages);
      }
    };
    input.addEventListener("keydown", e => {
      if (e.key === "Enter") { e.preventDefault(); commit(); }
      else if (e.key === "Escape") { e.preventDefault(); renderPagerLabel(page, pages); }
    });
    // Потеря фокуса (клик мимо) — так же, как Escape: закрыть поле, не
    // переходя никуда — случайный клик не должен уводить со страницы.
    // isConnected — чтобы не сработать ВТОРОЙ раз, когда commit()/Escape
    // уже сами заменили input на кнопку (замена уводит фокус и синхронно
    // рождает свой blur, но к этому моменту input уже отключён от DOM).
    input.addEventListener("blur", () => {
      if (input.isConnected) renderPagerLabel(page, pages);
    });
  };
}

// Поиск фильмов прямо на главной, над витриной (#homeSearchWrap в index.html)
// — тот же /api/search и тот же renderSearchResultRow, что и у поиска в
// шапке (см. runGlobalSearch/renderGlobalSearchResults ниже по файлу, тот
// же принцип живого поиска), только тут результаты появляются под строкой
// поиска и уходят вниз страницы по мере ввода (принцип как в браузерных
// онлайн-кинотеатрах), а витрина «Из базы» на это время прячется — иначе на
// экране были бы одновременно два конкурирующих списка фильмов. Пустая
// строка возвращает как было — просто перерисовываем витрину заново
// (renderCachedMovies сама решает, показывать её или нет, ничего вручную не
// восстанавливаем).
let homeSearchDebounce = null;
$("homeSearchInput").addEventListener("input", () => {
  $("homeSearchClearBtn").hidden = !$("homeSearchInput").value;
  clearTimeout(homeSearchDebounce);
  homeSearchDebounce = setTimeout(runHomeSearch, 300);
});
$("homeSearchClearBtn").onclick = () => {
  $("homeSearchInput").value = "";
  $("homeSearchClearBtn").hidden = true;
  runHomeSearch();
};

async function runHomeSearch() {
  const q = $("homeSearchInput").value.trim();
  const results = $("homeSearchResults");
  clearTimeout(homeSearchDebounce);
  if (!q) {
    results.hidden = true;
    results.textContent = "";
    refreshShowcase(state.rooms);
    return;
  }
  // /search — живой запрос к poiskkino.dev (тратит общую квоту), поэтому
  // остаётся личным маршрутом (см. isPublicGetRoute в server.js) — анониму
  // тут не смотреть, а сразу предлагаем войти, не дожидаясь 401 с сервера.
  if (!requireAuth()) return;
  // Список комнат — параллельно с поиском, не последовательно: нужен
  // renderSearchResultRow (быстрое «Добавить в комнату» без похода в
  // подробности, см. там), а ждать его отдельным запросом ПОСЛЕ поиска
  // просто добавило бы задержку перед результатами.
  const [data, roomsData] = await Promise.all([
    act(() => api("/search?q=" + encodeURIComponent(q))),
    act(() => api("/rooms")),
  ]);
  if (!data) return;
  // Запрос мог устареть, пока летел (строку успели стереть/поменять) —
  // не подсовываем результат уже не тому вводу.
  if ($("homeSearchInput").value.trim() !== q) return;
  renderHomeSearchResults(data.movies, roomsData ? roomsData.rooms : []);
}

function renderHomeSearchResults(movies, rooms) {
  $("showcaseToolbar").hidden = true;
  $("genreShelvesWrap").hidden = true;
  $("cachedMoviesWrap").hidden = true;
  $("recommendationsWrap").hidden = true;
  const box = $("homeSearchResults");
  box.hidden = false;
  box.textContent = "";
  if (!movies.length) { box.append(el("p", "muted", "Ничего не нашлось.")); return; }
  for (const mv of movies) box.append(renderSearchResultRow(mv, rooms));
}

// Иконка «Смотреть» на плитке витрины — тот же плей-треугольник, что и
// текстовая кнопка «Смотреть» карточки очереди (renderMovieCard), просто в
// виде компактной icon-btn.xs: там место для текста есть, тут нет.
const PLAY_ICON = '<svg class="icon" viewBox="0 0 24 24"><path d="M7 4l13 8-13 8V4z"/></svg>';
// Кнопка быстрого добавления в комнату (renderMovieResultCard) — тот же плюс,
// что у #addMovieBtn в шапке комнаты.
const PLUS_ICON = '<svg class="icon" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>';
// Галка — «Принять» у входящей заявки в друзья (renderFriendRow): вместе с
// крестиком-«Отклонить» они заменили две текстовые кнопки, которые рядом с
// аватаром забирали место у имени и логина, то есть у единственного, по чему
// и решают, принимать заявку или нет (на узких экранах логин обрезался).
// Крестик с тех пор общий: он же «Снять оценку» в шкале звёзд
// (renderStarRating). Смысл кнопок в обоих местах держат title и aria-label.
const CHECK_ICON = '<svg class="icon" viewBox="0 0 24 24"><path d="M20 6L9 17l-5-5"/></svg>';
const CROSS_ICON = '<svg class="icon" viewBox="0 0 24 24"><path d="M18 6L6 18M6 6l12 12"/></svg>';
// Закладка «фильм в личном списке» — уголком в ЛЕВОМ верхнем углу обложки
// (renderMovieTile). Не из общего набора .icon: те рисуются обводкой в
// квадрате 24×24, а эта лента — сплошная заливка и вытянутая, своим
// viewBox, потому что висит на верхнем крае плитки и должна читаться
// закладкой даже в 12px ширины.
const LIST_MARK_ICON = '<svg viewBox="0 0 12 18"><path d="M0 0h12v18l-6-4.6L0 18V0z"/></svg>';
// Звезда шкалы оценки (renderStarRating) — рисунком, а не символом ★:
// звёзды тянутся во всю ширину ряда, и их размер задаёт доставшаяся ширина,
// а шрифтом размер от ширины не выразить. Залита fill'ом (не как .icon,
// те обводкой) — см. .star-rating .star-btn svg в styles.css.
const STAR_ICON = '<svg viewBox="0 0 24 24"><path d="M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z"/></svg>';

/** «Смотреть» открывает фильм и запоминает, что его НАЧАЛИ. Просмотр при
    этом не утверждается: открыть фильм — ещё не посмотреть его. Раньше тут
    сразу ставился watched, и клик «гляну, что это» на витрине отправлял фильм
    в историю; вместе с этим уходили и заплатки, которые чинили следствия, —
    снек «Отмечено просмотренным» с «Отменить», возврат в личный список и
    восстановление исходной даты просмотра. Теперь подтверждает человек:
    виджет оценки при следующем заходе спрашивает «Посмотрели?», и звезда
    отвечает на это вместе с оценкой (PUT /rating сам ставит watched).

    window.open — ПЕРВЫМ делом и синхронно: вынеси его за await, и блокировщик
    всплывающих окон зарежет вкладку, потому что открытие перестанет быть
    прямым следствием клика.

    Анонима не трогаем совсем — ни запроса, ни requireAuth(): плей есть и на
    публичной витрине, и уводить гостя на вход за «посмотреть» не то, о чём он
    просил.

    Запрос тихий, без act() и без снека: человек ничего не утверждал, отменять
    нечего, а падение фонового запроса не его забота. Повторные нажатия
    безвредны — started_at на бэке не сдвигается (COALESCE в markSetStarted). */
function openAndWatch(mv) {
  window.open(kinopoiskCxUrl(mv.kinopoiskId), "_blank", "noopener");
  if (!auth || !auth.isAuthenticated()) return;
  api(`/movies/${mv.kinopoiskId}/started`, { method: "POST", silentAuth: true })
    .catch(() => { /* фоновая отметка, человек её не просил — молчим */ });
}



/** Вторая строка плитки под названием: год и длительность через «·»
    («2024 · 1 ч 42 мин»). Одной строкой, а не двумя: плитка узкая, и каждая
    лишняя строка под названием отодвигает кнопку «Смотреть». Длительности
    нет — остаётся только год, как было до её появления; нет и года (бывает
    у совсем свежих записей кэша) — строки не будет вовсе. */
function tileSubLine(mv) {
  return [mv.year, durationText(mv.durationMin)].filter(Boolean).join(" · ");
}

/** Единая компактная карточка фильма — постер (с меню действий, бейджем в
    правом верхнем углу поверх обложки), кружок личной оценки слева от
    названия, название/год и кнопка «Смотреть» (kinopoiskCxUrl в новой
    вкладке) у правого края строки названия. Раньше это была только плитка
    витрины «Из базы» — теперь ЕДИНСТВЕННЫЙ вид карточки фильма по всему
    сервису (очередь комнаты, история, «Что мы смотрели», «Мой список» —
    см. renderMovieCard/renderHistoryCard/renderWatchedInto/renderMyListInto
    ниже, все четыре стали тонкими обёртками вокруг этой функции). Клик по
    САМОЙ карточке (не по вложенным кнопкам/меню/кружку оценки) открывает
    модалку «Фильм» (openMovieInfoModal — сама подгружает список комнат и
    недостающие подробности, повторного запроса тут заводить не нужно).
    tile — не <button> (внутри свои кнопки — <button> в <button> невалиден)
    — div[role=button][tabindex=0] со своим keydown на Enter/Space, тот же
    приём, что у .movie-card-pick (renderMovieResultCard).

    opts:
      menu      — готовый DOM-узел меню действий (renderAddToMenu ИЛИ
                  renderCardMenu со своим набором пунктов под конкретный
                  экран) — бейджем поверх постера.
      rating    — {kinopoiskId, score} — если передано, рисует кружок личной
                  оценки (renderRatingBadge) слева от названия.
      extraLine — доп. muted-строка под годом (например, дата просмотра у
                  истории) — просто текст, разметку сама не решает. */
function renderMovieTile(mv, opts = {}) {
  const tile = el("div", "movie-tile");
  tile.setAttribute("role", "button");
  tile.tabIndex = 0;
  const sub = tileSubLine(mv);
  tile.innerHTML = `
    <div class="movie-tile-poster-wrap">
      ${mv.posterUrl ? `<img class="movie-poster" src="${esc(mv.posterUrl)}" alt="">` : '<div class="movie-poster"></div>'}
    </div>
    <div class="movie-tile-title-row">
      <div class="movie-tile-title-col">
        <div class="title">${esc(mv.title)}</div>
        ${sub ? `<div class="muted sub">${esc(sub)}</div>` : ""}
        ${opts.extraLine ? `<div class="muted sub">${esc(opts.extraLine)}</div>` : ""}
      </div>
    </div>`;

  const posterWrap = tile.querySelector(".movie-tile-poster-wrap");
  // Меню действий — бейджем в ВЕРХНЕМ правом углу поверх обложки (см.
  // .movie-tile-poster-wrap .menu-wrap в styles.css), renderCardMenu уже
  // гасит клики stopPropagation на всей обёртке — своего обработчика тут не
  // нужно.
  if (opts.menu) posterWrap.append(opts.menu);

  // Кружок оценки — НИЖНИМ правым углом поверх обложки, только когда оценка
  // реально есть (её не поставить с компактной карточки, это делают через
  // звёзды в модалке «Фильм» — renderMovieInfoModal; кружок тут просто
  // показывает уже стоящее число и даёт быстро его поменять/снять через
  // openRateModal). mv.myScore — единственный источник правды (а не снимок в
  // opts на момент рендера): syncRatingBadge() пересобирает бейдж заново по
  // текущему значению, поэтому её же можно звать и после того, как оценку
  // поставили/сняли/поменяли в модалке «Фильм» — плитка обновится на месте,
  // не дожидаясь перезагрузки всего экрана (см. openInfo ниже).
  let badge = null;
  const syncRatingBadge = () => {
    if (badge) { badge.remove(); badge = null; }
    if (mv.myScore) {
      badge = renderRatingBadge(mv.kinopoiskId, mv.myScore, score => { mv.myScore = score; });
      posterWrap.append(badge);
    }
  };
  syncRatingBadge();

  // Закладка «уже в личном списке» — ВЕРХНИМ ЛЕВЫМ углом обложки, по
  // диагонали от кружка оценки и напротив меню «…». Не кнопка, а отметка:
  // убрать фильм из списка по-прежнему через меню, тут нечего нажимать —
  // отсюда span с role="img", а не icon-btn.
  // Читается по mv.inMyList, то есть по тому же полю, по которому меню
  // решает, предлагать «В личный список» или «Убрать из списка». Там, где
  // бэк этого поля не отдаёт (оно undefined), закладки просто нет: соврать
  // «не в списке» хуже, чем промолчать. Сейчас такое место одно — чужой
  // публичный профиль (GET /api/users/:username).
  // opts.listMark === false — для самой страницы «Мой список»
  // (renderMyListInto): там в списке ВСЕ, и закладка на каждой плитке
  // перестаёт что-либо различать.
  let listMark = null;
  const syncListMark = () => {
    if (listMark) { listMark.remove(); listMark = null; }
    if (opts.listMark === false || !mv.inMyList) return;
    listMark = el("span", "movie-tile-list-mark");
    listMark.innerHTML = LIST_MARK_ICON;
    listMark.title = "В личном списке";
    listMark.setAttribute("role", "img");
    listMark.setAttribute("aria-label", listMark.title);
    posterWrap.append(listMark);
  };
  syncListMark();
  // Пункт «В личный список»/«Убрать из списка» живёт в меню, а меню собирает
  // ВЫЗЫВАЮЩИЙ код и передаёт сюда готовым (opts.menu) — своего onChange у
  // плитки в этой цепочке нет. Поэтому renderAddToMenu шлёт всплывающее
  // событие, а плитка, внутри которой это меню и висит, его ловит: закладка
  // появляется/исчезает сразу, без перезагрузки экрана, и никаких
  // глобальных подписок, которые пришлось бы снимать.
  tile.addEventListener("mylist-change", syncListMark);

  // opts.onChange — для мест, где просмотр/оценка из модалки «Фильм» может
  // изменить состав ИМЕННО этого списка (напр. «Отметить просмотренным» в
  // комнате переносит фильм из очереди в историю — см. renderMovieCard) —
  // необязателен: витрине/жанровым полкам/«Что мы смотрели» состав менять
  // неоткуда (это не queue/watched-разделение), там достаточно
  // syncRatingBadge() без полной перезагрузки.
  const openInfo = () => openMovieInfoModal(mv, () => {
    syncRatingBadge();
    syncListMark();
    if (opts.onChange) opts.onChange();
  });
  tile.onclick = e => { if (!e.target.closest("button")) openInfo(); };
  tile.addEventListener("keydown", e => {
    if (e.target.closest("button")) return;
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openInfo(); }
  });

  const watchBtn = el("button", "icon-btn xs");
  watchBtn.type = "button";
  watchBtn.title = "Смотреть";
  watchBtn.setAttribute("aria-label", "Смотреть");
  watchBtn.innerHTML = PLAY_ICON;
  // «Смотреть» только открывает фильм и запоминает, что его начали (см.
  // openAndWatch) — состояние карточки от этого не меняется, пересобирать
  // меню больше незачем.
  watchBtn.onclick = e => { e.stopPropagation(); openAndWatch(mv); };
  tile.querySelector(".movie-tile-title-row").append(watchBtn);

  return tile;
}

/** Модалка «Фильм» — открывается по клику на плитку витрины. Один и тот же
    DOM-узел #movieInfoModalBackdrop переиспользуется под любой фильм: тело
    перерисовывается целиком (body.innerHTML = ...) при каждом клике, новых
    id не плодим. Раскладка по эскизу пользователя: крупный постер во всю
    ширину модалки (.movie-info-poster, aspect-ratio:2/3 — сохраняет
    пропорции, поэтому блок стал выше, а не просто шире), под ним в одну
    строку название+год слева и чипы-рейтинги справа (.movie-info-caption),
    затем строка личной оценки (.movie-info-rating — обычная шкала из 10
    звёзд, renderStarRating, тот же компонент, что и в кружке-бейдже
    компактной карточки, см. renderRatingBadge/openRateModal ниже), затем
    разделитель, режиссёр/актёры/описание (тот же формат, что «Подробнее» у
    карточки очереди — renderMovieDetail, но тут без сворачивания, это и
    есть весь контент модалки), и внизу рядом друг с другом «Смотреть»/
    «Страница на Кинопоиске» (.movie-info-actions).
    Меню «Добавить в…» — по-прежнему в шапке модалки рядом с крестиком
    закрытия (см. ниже #movieInfoModalMenuWrap), не над постером.
    onChange (необязателен) — зовётся сразу после того, как что-то в модалке
    реально поменялось (оценка звёздами, «Отметить просмотренным», «Добавить
    в комнату/список»): карточка, с которой модалку открыли, реагирует сразу
    же, не дожидаясь закрытия модалки и тем более следующей полной
    перезагрузки экрана — см. renderMovieTile/openMovieInfoModal выше. */
function renderMovieInfoModal(mv, rooms, onChange, friendsMarks) {
  const year = mv.year ? ` (${mv.year})` : "";
  $("movieInfoModalTitle").textContent = `${mv.title}${year}`;
  const body = $("movieInfoModalBody");
  body.innerHTML = `
    <div class="movie-info-poster">
      ${mv.posterUrl ? `<img src="${esc(mv.posterUrl)}" alt="">` : ""}
    </div>
    <div class="movie-info-caption">
      <div class="title">${esc(mv.title)}${esc(year)}</div>
      <div class="chip-row">${movieChipsHtml(mv)}</div>
    </div>
    <div class="movie-info-kpid muted">ID Кинопоиска: <button type="button" class="pager-page-num" id="movieInfoKpIdBtn">${esc(mv.kinopoiskId)}</button></div>
    ${seasonsBlockHtml(mv)}
    <div class="movie-info-rating">
      <div data-act="myRating"></div>
    </div>
    ${friendsMarksHtml(friendsMarks)}
    <div class="movie-info-sep"></div>
    <div class="movie-detail"></div>
    <div class="row movie-info-actions">
      <button class="btn filled" id="movieInfoWatchBtn">${PLAY_ICON}<span>Смотреть</span></button>
      <button class="btn outlined" id="movieInfoKpBtn">Страница на Кинопоиске</button>
    </div>`;

  // onRated не перерисовывает chip-row/avgScore здесь — сервер пересчитает
  // среднюю только при следующей полной загрузке данных (та же логика, что
  // раньше была у карточки истории, просто перенесённая в модалку). mv —
  // тот же объект, что держит вызвавшая карточка, поэтому mv.myScore = score
  // уже видно снаружи; onChange() досылает карточке сигнал перерисовать
  // СВОЙ бейдж оценки прямо сейчас, а не по следующей загрузке экрана.
  renderStarRating(body.querySelector('[data-act="myRating"]'), mv.kinopoiskId, mv.myScore, score => {
    mv.myScore = score;
    if (onChange) onChange();
  });

  const roles = [];
  if (mv.director) roles.push(`<p><b>Режиссёр:</b> ${esc(mv.director)}</p>`);
  if (mv.actors.length) roles.push(`<p><b>В ролях:</b> ${esc(mv.actors.join(", "))}</p>`);
  const desc = mv.description
    ? `<p class="movie-desc${roles.length ? " has-sep" : ""}">${esc(mv.description)}</p>`
    : "";
  body.querySelector(".movie-detail").innerHTML = roles.join("") + desc || '<p class="muted">Подробностей нет.</p>';

  // Кнопки добавления — тем же компактным меню «Добавить в…», что и на
  // плитке витрины (renderAddToMenu), но в шапке модалки рядом с крестиком
  // закрытия, а не бейджем поверх постера: постер тут узкий и лежит слева в
  // .movie-card-head (не на всю ширину, как у плитки), поэтому бейджу над
  // ним просто некуда раскрыть .menu, не вылезая за левый край окна.
  const menuWrapBox = $("movieInfoModalMenuWrap");
  menuWrapBox.textContent = "";
  menuWrapBox.append(renderAddToMenu(mv, rooms, onChange));
  body.querySelector("#movieInfoWatchBtn").onclick = () => openAndWatch(mv);
  body.querySelector("#movieInfoKpBtn").onclick = () => window.open(kinopoiskRuUrl(mv.kinopoiskId), "_blank", "noopener");
  $("movieInfoShareBtn").onclick = () => copyShareLink(mv.kinopoiskId);
  body.querySelector("#movieInfoKpIdBtn").onclick = () => copyKinopoiskId(mv.kinopoiskId);
  // Кнопки может не быть — friendsMarksHtml рисует её, только если друзей
  // больше FRIENDS_MARKS_INLINE_LIMIT (см. там).
  const moreFriendsBtn = body.querySelector('[data-act="friendsMarksMoreBtn"]');
  if (moreFriendsBtn) moreFriendsBtn.onclick = () => openFriendsMarksModal(friendsMarks);
  // Сезоны — тоже может не быть (фильм, см. seasonsBlockHtml). Состояние
  // держит сам aria-expanded, отдельного флага не заводим: он и так обязан
  // быть верным для скринридера, а hidden у списка выводится из него.
  const seasonsBtn = body.querySelector('[data-act="seasonsToggle"]');
  if (seasonsBtn) {
    const box = body.querySelector(".movie-info-seasons-list");
    renderSeasonsList(box, mv);
    seasonsBtn.onclick = async () => {
      const open = seasonsBtn.getAttribute("aria-expanded") === "true";
      seasonsBtn.setAttribute("aria-expanded", String(!open));
      box.hidden = open;
      // Серии тянем ровно один раз и только при ПЕРВОМ раскрытии: у
      // провайдера это отдельный запрос на каждый сериал, за ту же суточную
      // квоту, что поиск и импорт (см. GET /movies/:id/episodes на бэке).
      // Дальше они лежат и у него в кэше, и тут на mv — свернул, раскрыл
      // снова, открыл карточку второй раз за сессию: сети больше нет.
      if (open || mv.__episodes !== undefined) return;
      renderSeasonsList(box, mv, true);
      const data = await act(() => api(`/movies/${mv.kinopoiskId}/episodes`, { optionalAuth: true }));
      // Не получилось (кончилась квота, провайдер лежит) — __episodes
      // оставляем неизвестными: act() уже сказала снеком, в чём дело, а
      // следующее раскрытие попробует снова. Записать сюда [] значило бы
      // соврать «названий нет» и запретить повтор до перезагрузки.
      if (data) mv.__episodes = data.episodes;
      renderSeasonsList(box, mv);
    };
  }
}

/** Копирует ссылку вида .../#/movie/:id в буфер — тот же путь, что открывает
    route() (см. openSharedMovie). Не личное действие — работает и у анонима,
    requireAuth() тут не нужен. navigator.clipboard требует https или
    localhost; в остальных случаях (напр. голый http на неизвестном
    домене) — теоретическая дыра, но весь BurningHouse и так только на
    https, отдельный fallback ради этого не заводим. */
function copyShareLink(kinopoiskId) {
  const url = `${location.origin}${location.pathname}#/movie/${kinopoiskId}`;
  act(async () => { await navigator.clipboard.writeText(url); }, "Ссылка скопирована");
}

/** Копирует голый kinopoisk_id (не ссылку — тот же id, что виден в
    .movie-info-kpid, пригождается для admin-задач вроде импорта подборок).
    Тот же act()-паттерн, что и у copyShareLink выше. */
function copyKinopoiskId(kinopoiskId) {
  act(async () => { await navigator.clipboard.writeText(String(kinopoiskId)); }, "ID скопирован");
}

/** Открывает модалку «Фильм» для ЛЮБОЙ карточки по всему сервису — очередь/
    история/watched/мой список (moviePayload у них и так уже полный,
    director/actors/description закэшированы сервером) И результаты поиска
    (renderMovieResultCard/renderSearchResultRow) — у результатов /api/search
    этих полей ещё нет (undefined, не пустой массив — так отличаем «не
    грузили» от «пусто»), поэтому сначала лениво подгружаем полную карточку
    через GET /api/movies/:id (тот же ensureMovieCached, что и добавление —
    заодно кэшируется на сервере) и пишем результат прямо в mv, чтобы
    повторное открытие той же карточки в этой сессии фронта уже не ходило в
    сеть. Список комнат для «Добавить в…» в шапке модалки — свежий при
    каждом открытии (могли создать комнату в другой вкладке). */
async function openMovieInfoModal(mv, onChange) {
  const hasSomething = mv.director || (mv.actors && mv.actors.length) || mv.description;
  // seriesKnown === false — карточка лежит в кэше с тех пор, когда мы ещё не
  // читали у provider'а тип и сезоны (см. MOVIE_FIELDS_VERSION в server.js).
  // Такую дотягиваем тем же GET /movies/:id: он сам сходит за ней заново и
  // перезапишет строку, после чего флаг станет true и сюда мы больше не
  // попадём. Это стоит одного запроса к provider'у на фильм, который
  // пользователь ОТКРЫЛ, — массовую перезакачку библиотеки ради типа
  // устраивать не за что, суточная квота у неё одна на всех.
  const needSeries = mv.seriesKnown === false;
  if ((!hasSomething || needSeries) && !mv.__detailsLoaded) {
    const data = await act(() => api(`/movies/${mv.kinopoiskId}`, { optionalAuth: true }));
    if (!data) return;
    Object.assign(mv, data);
    mv.__detailsLoaded = true;
  }
  // Список комнат и оценки/просмотры друзей — только вошедшему (аноним всё
  // равно не сможет ничего добавить, а «друзья» — это друзья ЕГО аккаунта,
  // без входа неоткуда их взять). Незачем ходить за /rooms и тем более
  // получать на нём 401 просто ради того, чтобы открыть карточку фильма.
  const authed = auth.isAuthenticated();
  const [roomsData, friendsData] = await Promise.all([
    authed ? act(() => api("/rooms")) : Promise.resolve(null),
    authed ? act(() => api(`/movies/${mv.kinopoiskId}/friends-marks`)) : Promise.resolve(null),
  ]);
  renderMovieInfoModal(mv, roomsData ? roomsData.rooms : [], onChange, friendsData ? friendsData.friends : []);
  openModal("movieInfoModalBackdrop");
}

/** Открывает карточку фильма по расшариваемой ссылке (#/movie/:id, см.
    route() и кнопку «Поделиться» в модалке — movieInfoShareBtn ниже).
    Работает без входа: GET /movies/:id — публичный (см. isPublicGetRoute в
    server.js). Экран под модалкой — обычная главная (showRooms уже сама
    умеет анонимное состояние, см. там); отдельный «пустой» экран под ссылку
    не заводим — после закрытия модалки человек просто видит витрину. */
async function openSharedMovie(kpId) {
  if (!Number.isFinite(kpId) || kpId <= 0) { location.hash = "#/"; return; }
  await showRooms();
  const mv = await act(() => api(`/movies/${kpId}`, { optionalAuth: true }));
  if (!mv) return;
  mv.__detailsLoaded = true; // уже полная карточка — не дублировать запрос внутри openMovieInfoModal
  openMovieInfoModal(mv);
}

// Пагинация комнат — целиком на фронте (список и так уже загружен целиком
// через GET /api/rooms, свой лимит/оффсет на бэке заводить незачем: для
// личного проекта такого масштаба десятки комнат — уже много). page
// сбрасывается в showRooms() при каждом заходе на экран (см. там), чтобы
// после создания/выхода из комнаты не залипать на несуществующей странице.
const ROOMS_PAGE_SIZE = 5;
let roomsPage = 0;

function renderRooms() {
  const box = $("roomList");
  box.textContent = "";
  $("roomsEmpty").hidden = state.rooms.length > 0;

  const pages = Math.max(1, Math.ceil(state.rooms.length / ROOMS_PAGE_SIZE));
  roomsPage = Math.min(roomsPage, pages - 1);
  const start = roomsPage * ROOMS_PAGE_SIZE;
  const pageRooms = state.rooms.slice(start, start + ROOMS_PAGE_SIZE);

  for (const r of pageRooms) {
    const card = el("button", "card");
    card.innerHTML = `
      <div class="title">${esc(r.title)}</div>
      <div class="sub muted">${r.members} ${plural(r.members, "участник", "участника", "участников")}${r.myRole === "owner" ? " · вы владелец" : ""}</div>`;
    card.onclick = () => { location.hash = "#/room/" + r.id; };
    box.append(card);
  }

  const showPager = state.rooms.length > ROOMS_PAGE_SIZE;
  $("roomsPager").hidden = !showPager;
  if (showPager) {
    $("roomsPagerLabel").textContent = `Стр. ${roomsPage + 1} из ${pages}`;
    $("roomsPrevBtn").disabled = roomsPage <= 0;
    $("roomsNextBtn").disabled = roomsPage >= pages - 1;
  }
}
$("roomsPrevBtn").onclick = () => { roomsPage = Math.max(0, roomsPage - 1); renderRooms(); };
$("roomsNextBtn").onclick = () => { roomsPage += 1; renderRooms(); };

function plural(n, one, few, many) {
  const a = Math.abs(n) % 100, b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b > 1 && b < 5) return few;
  return b === 1 ? one : many;
}

// Обе формы (создание/присоединение) теперь живут в своих модалках
// (#createRoomModalBackdrop/#joinRoomModalBackdrop, открываются широкими
// кнопками под списком комнат — см. index.html), сами поля/обработчики не
// изменились, только закрывают свою модалку при успешном действии.
$("createRoomBtn").onclick = async () => {
  const input = $("newRoomTitle");
  const title = input.value.trim();
  const data = await act(() => api("/rooms", { method: "POST", body: { title: title || "Новая комната" } }));
  if (!data) return;
  input.value = "";
  closeModal("createRoomModalBackdrop");
  location.hash = "#/room/" + data.room.id;
};
$("newRoomTitle").addEventListener("keydown", e => { if (e.key === "Enter") $("createRoomBtn").click(); });

function goToCode(raw) {
  const code = raw.trim().toUpperCase();
  if (!code) return;
  closeModal("joinRoomModalBackdrop");
  location.hash = "#/join/" + code;
}
$("joinCodeBtn").onclick = () => goToCode($("joinCodeInput").value);
$("joinCodeInput").addEventListener("keydown", e => { if (e.key === "Enter") goToCode(e.target.value); });
// Гейт — на самой кнопке открытия, не внутри модалки: анониму незачем даже
// заполнять форму, чтобы упереться в требование войти в конце (см.
// requireAuth). bindModal() тут без openBtnId — открытие теперь своё.
$("createRoomOpenBtn").onclick = () => { if (requireAuth()) openModal("createRoomModalBackdrop"); };
$("joinRoomOpenBtn").onclick = () => { if (requireAuth()) openModal("joinRoomModalBackdrop"); };
bindModal("createRoomModalBackdrop", null, "createRoomModalClose");
bindModal("joinRoomModalBackdrop", null, "joinRoomModalClose");

// ───────────────────────── одна комната ─────────────────────────
async function openRoom(id) {
  showOnly("roomView");
  // Поиск сбрасываем только при переходе в ДРУГУЮ комнату: после добавления/
  // удаления фильма openRoom() дёргается снова за свежим списком, и терять
  // введённый запрос и уже найденное в этот момент было бы неприятно.
  if (!state.room || state.room.room.id !== id) {
    $("movieSearchInput").value = "";
    $("movieSearchResults").textContent = "";
  }
  const data = await act(() => api("/rooms/" + id));
  if (!data) { location.hash = "#/"; return; }
  state.room = data;
  renderRoom();
}

function renderRoom() {
  const { room, members } = state.room;
  document.title = `${room.title} — Что смотрим?`;
  $("roomTitle").textContent = room.title;
  closeRoomMenu();
  $("deleteRoomBtn").classList.toggle("hidden", room.myRole !== "owner");
  $("leaveRoomBtn").disabled = room.myRole === "owner" && members.filter(m => m.role === "owner").length <= 1;

  renderCodeArea(room);

  const list = $("memberList");
  list.textContent = "";
  for (const m of members) {
    const li = el("li");
    const left = el("span", null, who(m) + (m.userId === state.me.id ? " (вы)" : ""));
    const right = el("span", "chip" + (m.role === "owner" ? " owner" : ""), m.role === "owner" ? "владелец" : "участник");
    li.append(left, right);
    list.append(li);
  }

  renderMovies();
}

// ───────────────────────── фильмы ─────────────────────────
/** Длительность человеческим текстом: 45 → «45 мин», 102 → «1 ч 42 мин»,
    120 → «2 ч» (без «0 мин»). null/0/отсутствие → пустая строка: у многих
    записей в кэше длительности просто нет (и у сериалов её нет в принципе —
    у provider'а в movieLength лежит длина фильма, у серий поле другое, см.
    mapMovie в server.js), и тогда строка/чип не рисуется вовсе, а не «— мин». */
function durationText(min) {
  if (!Number.isFinite(min) || min <= 0) return "";
  const h = Math.floor(min / 60), m = min % 60;
  if (!h) return `${m} мин`;
  return m ? `${h} ч ${m} мин` : `${h} ч`;
}

/** Тип тайтла. В базе лежит слово provider'а как есть (movies.type, см.
    mapMovie на бэке) — подписи живут тут, рядом с остальным текстом
    интерфейса. Незнакомое слово (provider заведёт новый тип) превращается в
    пустую строку, и чип просто не рисуется: лучше без подписи, чем
    «animated-series» в лицо. Пусто и у карточек, закэшированных до того,
    как мы начали читать это поле (seriesKnown: false на бэке). */
const MOVIE_TYPE_LABELS = {
  "movie": "Фильм",
  "tv-series": "Сериал",
  "cartoon": "Мультфильм",
  "animated-series": "Мультсериал",
  "anime": "Аниме",
  "tv-show": "ТВ-шоу",
};
function movieTypeText(mv) {
  return MOVIE_TYPE_LABELS[mv.type] || "";
}

/** Сезоны — массив [{number, episodesCount}] как его отдал provider (см.
    seasons в moviePayload). Отдельного «всего серий» у него нет, поэтому
    сумму считаем сами; сезон без episodesCount в сумму не врёт нулём —
    просто не прибавляет, а в списке показывается без числа. 0 означает
    «считать нечего» (фильм, или сериал, у которого сезоны не заполнены), и
    вызывающий код по нему прячет и чип, и раскрывающийся список. */
function movieSeasons(mv) {
  return Array.isArray(mv.seasons) ? mv.seasons : [];
}
function episodesTotal(mv) {
  return movieSeasons(mv).reduce((n, s) => n + (Number.isFinite(s.episodesCount) ? s.episodesCount : 0), 0);
}
function episodesText(n) {
  return `${n} ${plural(n, "серия", "серии", "серий")}`;
}

/** Жанры и рейтинги — раньше одна строка текста через точку, теперь чипы
    (см. .chip в styles.css): жанры отдельным чипом, каждый рейтинг своим,
    подкрашенным как .chip.rating. BH — средняя оценка внутри НАШЕГО
    сервиса (mv.avgScore, агрегат movie_marks, см. markSummary на бэке), не
    путать с kpRating/imdbRating — это Кинопоиск/IMDb, они приходят с
    poiskkino.dev и тут же рядом просто для сравнения. avgScore есть не у
    каждого mv — только там, где сервер сам его подобрал (см. комментарий у
    moviePayload в server.js), поэтому чип условный, как и остальные. */
function movieChipsHtml(mv) {
  const chips = [];
  // Тип — первым: он отвечает на «что это вообще такое» раньше, чем жанр,
  // и в одной выдаче теперь лежат фильмы, сериалы и мультсериалы вперемешку
  // (фильтр «только фильмы» у импорта убрали, см. filterMovies в
  // poiskkino.js), так что отличать их друг от друга надо с первого взгляда.
  const type = movieTypeText(mv);
  if (type) chips.push(`<span class="chip">${esc(type)}</span>`);
  if (mv.genres.length) chips.push(`<span class="chip">${esc(mv.genres.join(", "))}</span>`);
  // Длительность — между жанрами и рейтингами: это такая же «что это за
  // фильм» справка, как жанр, но рейтинги — оценки, им правее.
  const duration = durationText(mv.durationMin);
  if (duration) chips.push(`<span class="chip">${esc(duration)}</span>`);
  // Серии — там же, где длительность, и по той же логике: это «сколько
  // этого смотреть». У фильма чипа нет вовсе (сезонов нет), у сериала он
  // заменяет длительность, которой у сериалов в movieLength не бывает.
  const episodes = episodesTotal(mv);
  if (episodes) chips.push(`<span class="chip">${esc(episodesText(episodes))}</span>`);
  if (mv.kpRating) chips.push(`<span class="chip rating">КП ${esc(mv.kpRating)}</span>`);
  if (mv.imdbRating) chips.push(`<span class="chip rating">IMDb ${esc(mv.imdbRating)}</span>`);
  if (mv.avgScore != null) chips.push(`<span class="chip rating">BH ${esc(mv.avgScore)}</span>`);
  return chips.join("");
}

// Инлайн в карточке фильма показываем только первых стольких друзей — при
// большом числе общих друзей строка «Друзья: …» иначе растягивалась бы на
// половину модалки. Остальные — по кнопке «ещё N», см. openFriendsMarksModal.
const FRIENDS_MARKS_INLINE_LIMIT = 2;

// Ссылка на публичный профиль друга (#/user/:username) — username есть
// почти всегда (см. friendsMarksForMovie в server.js), но на всякий случай
// отдаём просто текст, если его вдруг нет.
function friendsMarkHtml(f) {
  const name = f.username ? `<a href="#/user/${esc(f.username)}">${esc(f.name)}</a>` : esc(f.name);
  return f.score != null ? `${name} — ${f.score}` : `${name} — смотрел(а)`;
}

/** Оценки/просмотры друзей в модалке «Фильм» (GET .../friends-marks, см.
    openMovieInfoModal) — друзья приходят из BurningHouse Auth, скрывать их
    не просили: показываем всем сразу, без отдельного тумблера видимости.
    friendsMarks пуст и у анонима (в модалку туда даже не ходят), и когда
    друзей просто нет — тогда строка не рисуется вовсе, а не пустая. */
function friendsMarksHtml(friendsMarks) {
  if (!friendsMarks || !friendsMarks.length) return "";
  const shown = friendsMarks.slice(0, FRIENDS_MARKS_INLINE_LIMIT);
  const rest = friendsMarks.length - shown.length;
  const parts = shown.map(friendsMarkHtml);
  // data-act, не id — friendsMarksHtml зовётся при каждой перерисовке
  // модалки под ЛЮБОЙ фильм, второй такой же id в DOM был бы ошибкой.
  const moreBtn = rest > 0 ? ` <button type="button" data-act="friendsMarksMoreBtn">ещё ${rest}</button>` : "";
  return `<div class="movie-info-friends"><span class="muted">Друзья:</span> ${parts.join(", ")}${moreBtn}</div>`;
}

/** Сезоны сериала под строкой чипов в модалке «Фильм»: свёрнутая строка
    «N сезонов · по ~M серий», по клику — список, по сезону на строку, с
    числом серий в каждом. Свёрнуто по умолчанию: у длинного сериала это
    десяток строк, а карточку открывают не ради них.
    Сезоны и счётчики provider отдаёт прямо в карточке фильма (seasonsInfo,
    см. mapMovie на бэке) — они есть сразу и ничего не стоят. Названия и даты
    отдельных серий — отдельный запрос на каждый сериал, то есть квота;
    за ними ходит renderSeasonsList ниже, и только когда список раскрыли.
    Пусто — когда сезонов нет (фильм) или карточка закэширована до того, как
    мы начали читать это поле (seriesKnown: false, см. openMovieInfoModal).
    data-act, не id — модалка одна на все фильмы, см. friendsMarksHtml. */
function seasonsBlockHtml(mv) {
  const seasons = movieSeasons(mv);
  if (!seasons.length) return "";
  const parts = [`${seasons.length} ${plural(seasons.length, "сезон", "сезона", "сезонов")}`];
  // «По сколько серий в сезоне» — среднее по тем сезонам, у которых число
  // серий известно: сезон без него не занижает среднее нулём, его просто нет
  // в расчёте. У сериала с одним сезоном среднее не добавляет ничего — ровно
  // это же число уже стоит чипом «N серий» наверху карточки. Тильду ставим
  // только там, где сезоны и правда разной длины (или длина части сезонов
  // неизвестна): у ровного сериала «по ~10 серий» читалось бы как сомнение
  // на пустом месте.
  const counts = seasons.map(s => s.episodesCount).filter(Number.isFinite);
  if (counts.length && seasons.length > 1) {
    const avg = Math.round(counts.reduce((a, b) => a + b, 0) / counts.length);
    const even = counts.length === seasons.length && Math.min(...counts) === Math.max(...counts);
    parts.push(`по ${even ? "" : "~"}${episodesText(avg)}`);
  }
  const title = parts.join(" · ");
  // Внутренности рисует renderSeasonsList ниже (там живые обработчики), тут
  // только скелет: кнопка и пустая коробка под неё.
  return `
    <div class="movie-info-seasons">
      <button type="button" data-act="seasonsToggle" aria-expanded="false">${esc(title)}</button>
      <div class="movie-info-seasons-list" hidden></div>
    </div>`;
}

/** Дата выхода серии. Провайдер формат не обещает (в схеме это просто
    строка), поэтому: распозналось как дата — показываем по-русски, нет —
    отдаём как есть, лишь бы не «Invalid Date» в лицо. */
function airDateText(raw) {
  if (!raw) return "";
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? String(raw) : d.toLocaleDateString("ru");
}

/** Список сезонов внутри раскрытого блока. Сезоны известны всегда (они
    приходят в самой карточке фильма), серии — только после похода на
    /movies/:id/episodes, поэтому функция рисует оба состояния: без серий
    сезон просто строка с их числом, с сериями — ещё одна раскрывашка.
    mv.__episodes: undefined — ещё не ходили, [] — сходили, и названий нет
    (или их не знает провайдер, или смотрит аноним — ему за ними не ходят,
    см. обработчик на бэке). */
function renderSeasonsList(box, mv, loading) {
  box.textContent = "";
  const bySeason = new Map();
  for (const ep of (mv.__episodes || [])) {
    if (!bySeason.has(ep.season)) bySeason.set(ep.season, []);
    bySeason.get(ep.season).push(ep);
  }
  const seasons = movieSeasons(mv);
  for (const s of seasons) {
    const eps = bySeason.get(s.number) || [];
    const count = Number.isFinite(s.episodesCount) ? episodesText(s.episodesCount) : "";
    const row = el("div", "movie-season");
    // Кнопкой строка становится, только когда есть что раскрывать —
    // пустая кнопка-обманка хуже обычного текста.
    const head = el(eps.length ? "button" : "div", "movie-season-head");
    head.innerHTML = `<span>Сезон ${esc(s.number)}</span><span class="muted">${esc(count)}</span>`;
    row.append(head);
    if (eps.length) {
      head.type = "button";
      head.setAttribute("aria-expanded", "false");
      const list = el("ol", "movie-season-episodes");
      list.hidden = true;
      for (const ep of eps) {
        const li = el("li");
        const date = airDateText(ep.airDate);
        li.innerHTML = `
          <span class="num muted">${esc(ep.number)}</span>
          <span class="title">${esc(ep.title || "Без названия")}</span>
          ${date ? `<span class="muted date">${esc(date)}</span>` : ""}`;
        list.append(li);
      }
      head.onclick = () => {
        const open = head.getAttribute("aria-expanded") === "true";
        head.setAttribute("aria-expanded", String(!open));
        list.hidden = open;
      };
      // Один сезон — раскрываем сразу: прятать единственный список за вторым
      // кликом не за чем, ради него блок и раскрывали.
      if (seasons.length === 1) head.onclick();
      row.append(list);
    }
    box.append(row);
  }
  if (loading) box.append(el("div", "muted movie-season-note", "Загружаем серии…"));
  else if (mv.__episodes && !mv.__episodes.length) {
    box.append(el("div", "muted movie-season-note", auth.isAuthenticated()
      ? "Названий серий у провайдера нет."
      : "Войдите, чтобы загрузить названия серий."));
  }
}

/** Полный список — по кнопке «ещё N» (см. friendsMarksHtml выше). Отдельное
    маленькое окошко, а не разворачивание строки на месте — при большом
    числе друзей список стал бы длиннее самой модалки «Фильм». */
function openFriendsMarksModal(friendsMarks) {
  $("friendsMarksModalBody").innerHTML =
    `<ul class="friends-marks-list">${friendsMarks.map(f => `<li>${friendsMarkHtml(f)}</li>`).join("")}</ul>`;
  openModal("friendsMarksModalBackdrop");
}

async function runMovieSearch() {
  const q = $("movieSearchInput").value.trim();
  if (!q) return;
  $("movieSearchResults").textContent = "";
  const data = await act(() => api("/search?q=" + encodeURIComponent(q)));
  if (!data) return;
  renderMovieResults(data.movies);
}
$("movieSearchBtn").onclick = runMovieSearch;
$("movieSearchInput").addEventListener("keydown", e => { if (e.key === "Enter") runMovieSearch(); });

/** Общая часть карточки результата поиска — постер+название+чипы, без
    кнопок действий: те разные у вызывающих (renderMovieResultCard — своя
    «+», renderSearchResultRow — вообще без кнопок, вся строка ведёт к
    подробностям, см. ниже). */
function renderMovieResultRow(mv) {
  const row = el("div", "movie-card-head");
  const year = mv.year ? ` (${mv.year})` : "";
  row.innerHTML = `
    ${mv.posterUrl ? `<img class="movie-poster" src="${esc(mv.posterUrl)}" alt="">` : '<div class="movie-poster"></div>'}
    <div class="movie-info">
      <div class="title">${esc(mv.title)}${esc(year)}</div>
      <div class="chip-row">${movieChipsHtml(mv)}</div>
    </div>`;
  return row;
}

/** Карточка результата поиска в модалке «Добавить фильм» (комната уже
    известна из state.room) — как и везде по сервису, клик по самой карточке
    открывает подробности (openMovieInfoModal), а быстрое действие — своя
    кнопка сверху: тут это «+» (добавляет в текущую комнату сразу, без похода
    в подробности — именно ради этого и открыта эта модалка). Раньше клик по
    всей карточке добавлял фильм напрямую, а стрелка открывала подробности —
    поведение развернули ради единообразия с остальными списками (плитка
    витрины, строка глобального поиска — везде клик = подробности, действия
    своими кнопками). Настоящий <button> для всей карточки не подходит:
    внутри есть свой icon-btn «+», а <button> в <button> невалиден — поэтому
    div с role="button"/tabindex + свой keydown на Enter/Space. */
function renderMovieResultCard(mv) {
  const card = el("div", "movie-card movie-card-pick");
  card.setAttribute("role", "button");
  card.tabIndex = 0;

  const head = renderMovieResultRow(mv);
  const addBtn = el("button", "icon-btn xs");
  addBtn.type = "button";
  addBtn.title = "Добавить в комнату";
  addBtn.setAttribute("aria-label", "Добавить в комнату");
  addBtn.innerHTML = PLUS_ICON;
  // stopPropagation — клик по «+» не должен всплывать до card.onclick и
  // открывать подробности заодно с добавлением.
  addBtn.onclick = e => {
    e.stopPropagation();
    act(async () => {
      const roomId = state.room.room.id;
      const r = await api(`/rooms/${roomId}/movies`, { method: "POST", body: { kinopoiskId: mv.kinopoiskId } });
      closeModal("addMovieModalBackdrop");
      await openRoom(roomId);
      return r;
    }, "Фильм добавлен");
  };
  head.append(addBtn);
  card.append(head);

  const openInfo = () => openMovieInfoModal(mv);
  card.onclick = e => { if (!e.target.closest("button")) openInfo(); };
  card.addEventListener("keydown", e => {
    if (e.target.closest("button")) return;
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openInfo(); }
  });

  return card;
}

function renderMovieResults(movies) {
  const box = $("movieSearchResults");
  box.textContent = "";
  if (!movies.length) { box.append(el("p", "muted", "Ничего не нашлось.")); return; }
  for (const mv of movies) box.append(renderMovieResultCard(mv));
}

/** Переиспользуемый блок «добавить в комнату» — список комнат пользователя,
    клик по названию сразу добавляет (без отдельного select+кнопки
    «Добавить» — раньше выбор и подтверждение были двумя шагами, теперь один),
    либо подсказка «Сначала создайте комнату», если комнат нет вовсе. Список
    ограничен по высоте (.room-pick-list в styles.css — примерно 5 строк,
    остальное через прокрутку), чтобы не разъезжаться на пол-экрана при
    большом числе комнат. Один и тот же компонент используется в пункте
    «Добавить в комнату» меню карточки личного списка (renderMyListInto) и
    меню renderAddToMenu (плитка витрины, модалка «Фильм» — единственное
    место, где теперь есть выбор комнаты у результатов поиска, см. план
    задачи «обновим вёрстку на главной»). onAdded(roomId) зовётся ПОСЛЕ
    успешного добавления — вызывающий код решает, как известить пользователя. */
function renderRoomPicker(container, kinopoiskId, rooms, onAdded) {
  container.textContent = "";
  if (!rooms.length) {
    container.append(el("span", "muted", "Сначала создайте комнату"));
    return;
  }
  const list = el("div", "room-pick-list");
  for (const r of rooms) {
    const btn = el("button", "menu-item", r.title);
    btn.type = "button";
    btn.onclick = () => act(async () => {
      await api(`/rooms/${r.id}/movies`, { method: "POST", body: { kinopoiskId } });
      if (onAdded) onAdded(r.id);
    }, "Фильм добавлен в комнату");
    list.append(btn);
  }
  container.append(list);
}

/** Строка результата поиска — общая для шапки (глобальный поиск) и главной
    (поиск на главной): та же шапка постер+инфо, что и у карточки локального
    поиска в комнате (renderMovieResultRow), плюс меню действий
    (renderAddToMenu с withWatched:false — только «Добавить в комнату» со
    своим пикером комнаты и «В личный список», без «Отметить
    просмотренным»: тут это не самое частое действие, а место у выпадайки и
    так впритык в узкой панели поиска, особенно в шапке) — комната заранее
    не известна, но это уже не проблема: renderAddToMenu сама показывает
    список комнат на выбор. rooms — уже полученный список комнат
    пользователя (см. runHomeSearch/runGlobalSearch — оба дёргают /rooms
    параллельно с /search, чтобы не грузить его на каждую строку результата
    отдельно).
    Клик по самой строке (не по кнопкам) по-прежнему открывает подробности
    — тот же приём, что и у .movie-card-pick (renderMovieResultCard). */
function renderSearchResultRow(mv, rooms) {
  const wrap = el("div", "movie-card movie-card-pick");
  wrap.setAttribute("role", "button");
  wrap.tabIndex = 0;
  const head = renderMovieResultRow(mv);
  head.append(renderAddToMenu(mv, rooms, null, { withWatched: false }));
  wrap.append(head);

  const openInfo = () => openMovieInfoModal(mv);
  wrap.onclick = e => { if (!e.target.closest("button")) openInfo(); };
  wrap.addEventListener("keydown", e => {
    if (e.target.closest("button")) return;
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openInfo(); }
  });

  return wrap;
}

function renderMovies() {
  const { room, movies } = state.room;
  // Очередь и история — разные списки: очередь только queued, история —
  // только watched, самое недавнее сверху (см. план задачи «история
  // просмотров по комнатам»). watchedAt/watchedBy тут — состояние ИМЕННО
  // этой комнаты, а не глобальная личная пометка (та в rm.mark).
  const queued = movies.filter(rm => rm.status === "queued");
  const history = movies.filter(rm => rm.status === "watched")
    .slice().sort((a, b) => (b.watchedAt || 0) - (a.watchedAt || 0));

  $("moviesEmpty").hidden = queued.length > 0;
  const list = $("movieList");
  list.textContent = ""; // старые карточки со своими меню-«…» уходят целиком
  openCardMenu = null;   // не держать ссылку на меню отрисованной-и-удалённой карточки
  for (const rm of queued) list.append(renderMovieCard(rm, room));

  $("movieHistoryEmpty").hidden = history.length > 0;
  const historyList = $("movieHistoryList");
  historyList.textContent = "";
  for (const rm of history) historyList.append(renderHistoryCard(rm, room));

  // «Крутить» видна только когда есть из чего реально выбирать — розыгрыш
  // одного фильма ничего не решает, хоть сервер такое и не запрещает.
  $("drawLinkRow").hidden = queued.length < 2;
  $("drawLinkBtn").onclick = () => { location.hash = "#/room/" + room.id + "/draw"; };
}

/** Ряд из 10 звёзд — переиспользуемый компонент оценки, дёргает
    PUT/DELETE /api/movies/:kinopoiskId/rating сам. Наведение красит
    предпросмотр от начала до звезды под курсором, клик ставит оценку.
    Снять оценку — крестик справа от ряда.
    Если оценка уже стоит, ряд открывается ЗАПЕРТЫМ (.star-rating-locked):
    звёзды не ловят курсор, крестика нет, видно только саму оценку. Первый
    клик по ряду её не меняет — он отпирает ряд, и лишь потом звёзды и
    крестик работают. Причина: в модалке «Фильм» свою оценку чаще
    разглядывают, чем ставят, а промах по соседней звезде молча переписывал
    её — одним движением и без подтверждения. Раньше снятие вообще висело на
    повторном клике по закрашенной звезде: его было ниоткуда не видно, а
    задеть легко. Теперь клик по звезде в отпертом ряду ВСЕГДА ставит
    оценку, даже по той же самой.
    Запертым ряд бывает только на старте: раз пользователь его отпер, он в
    оценку и целится, перезапирать под руками нечего — замок вернётся сам
    при следующей отрисовке (модалку закрыли и открыли).
    opts.startEditing — открыть ряд сразу отпертым; так зовёт openRateModal.
    Туда приходят кликом по кружку-бейджу оценки, то есть с уже высказанным
    «хочу поменять», и замок там означал бы два клика на одно действие.
    В виджете «Посмотрели?» (.rw-stars) крестика нет: там спрашивают про
    неоценённое, снимать нечего. Замка там тоже не бывает — виджет всегда
    приходит с пустой шкалой.
    onRated(newScoreOrNull) зовётся ПОСЛЕ успешного сохранения — на нём
    вызывающий код обычно перезагружает комнату (обновить среднюю оценку). */
function renderStarRating(container, kinopoiskId, currentScore, onRated, opts) {
  container.textContent = "";
  container.classList.add("star-rating");
  let score = currentScore || 0;
  const stars = [];
  const paint = upTo => stars.forEach((b, i) => b.classList.toggle("filled", i < upTo));
  // Число справа от звёзд: постоянно видимая цифра текущей оценки — не
  // только тултип на звезде. При наведении/фокусе показывает наведённое
  // значение (живой предпросмотр в паре с paint), при уходе курсора и
  // после клика откатывается/обновляется на реально сохранённый score.
  const scoreLabel = el("span", "star-rating-score muted");
  const paintScore = n => { scoreLabel.textContent = n ? String(n) : ""; };

  // Крестик живёт отдельно от звёзд, поэтому и состояние ряда меняем одной
  // функцией: сама оценка, закраска, цифра и видимость крестика всегда
  // переезжают вместе.
  const inWidget = container.classList.contains("rw-stars");
  const clearBtn = el("button", "icon-btn xs star-rating-clear");
  clearBtn.type = "button";
  clearBtn.title = "Снять оценку";
  clearBtn.setAttribute("aria-label", "Снять оценку");
  clearBtn.innerHTML = CROSS_ICON;
  // Замок — второе состояние ряда, и переключаем его тоже одной функцией:
  // класс (он гасит pointer-events у звёзд, см. styles.css), фокус звёзд и
  // крестик всегда переезжают вместе. Заперто — фокус и подпись забирает
  // сам ряд: с точки зрения клавиатуры и скринридера это одна кнопка
  // «ваша оценка N — изменить», а не десять кнопок-звёзд.
  let editing = true;
  // Отпирание мышью — отдельная морока. Класс замка снимается по клику, и
  // браузер тут же, БЕЗ движения мыши, шлёт mouseenter звезде под курсором:
  // предпросмотр нарисовал бы чужое число (ткнули в тройку, а стоит
  // семёрка) ровно в тот момент, когда пользователь ждёт, что пока ничего
  // не поменялось. Сама оценка при этом цела — на сервер ушло бы только
  // нажатие по уже отпертой звезде, — но выглядит как потеря. Поэтому после
  // отпирания предпросмотр молчит до первого настоящего движения по ряду.
  let holdPreview = false;
  const unhold = () => { holdPreview = false; };
  const setEditing = on => {
    editing = on;
    container.classList.toggle("star-rating-locked", !on);
    stars.forEach(b => { b.tabIndex = on ? 0 : -1; });
    clearBtn.hidden = !on || !score;
    if (on) {
      // Отперто — ряд снова просто группа из десяти кнопок-звёзд. Подпись у
      // группы остаётся: визуальной надписи «Ваша оценка» рядом со шкалой
      // больше нет (она ломала строку, см. .movie-info-rating в styles.css),
      // и без неё голый ряд звёзд ничем не отличался бы от рейтинга КП.
      container.setAttribute("role", "group");
      container.setAttribute("aria-label", "Ваша оценка");
      container.removeAttribute("tabindex");
      container.removeAttribute("title");
      return;
    }
    container.setAttribute("role", "button");
    container.tabIndex = 0;
    container.title = `Ваша оценка: ${score} из 10 — изменить`;
    container.setAttribute("aria-label", container.title);
  };
  const setScore = n => {
    score = n;
    paint(n);
    paintScore(n);
    clearBtn.hidden = !editing || !n;
  };
  for (let i = 1; i <= 10; i++) {
    const btn = el("button", "star-btn");
    btn.innerHTML = STAR_ICON;
    btn.type = "button";
    btn.title = String(i);
    btn.setAttribute("aria-label", `Поставить оценку ${i} из 10`);
    btn.onmouseenter = () => { if (!holdPreview) { paint(i); paintScore(i); } };
    btn.onfocus = () => { paint(i); paintScore(i); };
    // requireAuth() — до act(), не внутри её колбэка (см. тот же приём и
    // объяснение в renderAddToMenu) — иначе act() показала бы «Оценка
    // сохранена», хотя гостя только что увели на вход, ничего не сохранив.
    btn.onclick = () => {
      if (!requireAuth()) return;
      act(async () => {
        await api(`/movies/${kinopoiskId}/rating`, { method: "PUT", body: { score: i } });
        setScore(i);
        if (onRated) onRated(i);
        // Оценка поменялась ВНЕ виджета (модалка «Фильм», кружок на плитке,
        // вкладка «Просмотрено») — его очередь устарела, иначе он предложит
        // уже оценённый фильм с пустой шкалой и завысит «ещё N». Свою
        // собственную шкалу исключаем по классу контейнера (.rw-stars): она
        // правит ровно тот фильм, который виджет сейчас и показывает, и
        // очередь он сдвинет сам. По классу, а не по id — слоёв бывает два,
        // и уникальный id им не раздать.
        if (!inWidget) invalidateRateQueue();
      }, "Оценка сохранена");
    };
    stars.push(btn);
    container.append(btn);
  }
  container.onmouseleave = () => { paint(score); paintScore(score); };
  container.append(scoreLabel);

  // requireAuth тут не нужен: крестик показан, только когда оценка уже
  // сохранена, а у анонима её быть не может — он и шкалу-то видит пустой.
  clearBtn.onclick = () => act(async () => {
    await api(`/movies/${kinopoiskId}/rating`, { method: "DELETE" });
    setScore(0);
    if (onRated) onRated(null);
    if (!inWidget) invalidateRateQueue();
  }, "Оценка снята");
  if (!inWidget) container.append(clearBtn);

  // Клик по запертому ряду долетает сюда как раз потому, что звёзды в этом
  // состоянии прозрачны для курсора; в отпертом ряду этот же обработчик
  // ловит всплывшие клики по звёздам, но уже ничего не делает.
  container.onclick = () => {
    if (editing) return;
    holdPreview = true;
    container.addEventListener("mousemove", unhold, { once: true });
    setEditing(true);
  };
  container.onkeydown = e => {
    if (editing || (e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault(); // пробел на роли button иначе прокрутит страницу
    setEditing(true);
    // Фокус уезжает с ряда (он только что перестал быть кнопкой) на ту
    // звезду, которая и стоит, — дальше оценка правится стрелками/табом.
    (stars[score - 1] || stars[0]).focus();
  };

  setScore(score);
  setEditing(!score || !!(opts && opts.startEditing));
}

/** Кружок личной оценки нижним правым углом поверх обложки на компактной
    карточке (renderMovieTile) — только число, без звезды: показывается,
    только когда оценка реально есть (renderMovieTile сам решает, звать эту
    функцию или нет — см. её вызов). Поставить ПЕРВУЮ оценку с компактной
    карточки нельзя — для этого есть шкала звёзд в модалке «Фильм»
    (renderMovieInfoModal); этот кружок — быстрый способ увидеть и
    поменять/снять уже стоящую. Клик открывает #rateModalBackdrop
    (openRateModal) с той же шкалой и кнопкой «Готово». Если оценку сняли —
    кружку больше нечего показывать, убираем его из DOM целиком, а не
    откатываем на пустую звезду (её больше нет, см. правку). stopPropagation
    — клик по кружку не должен открывать модалку «Фильм» саму по себе
    (кружок сидит внутри кликабельной целиком плитки). */
function renderRatingBadge(kinopoiskId, score, onRated) {
  const badge = el("button", "rating-badge", String(score));
  badge.type = "button";
  const label = s => `Ваша оценка: ${s} из 10 — изменить`;
  badge.title = label(score);
  badge.setAttribute("aria-label", badge.title);
  badge.onclick = e => {
    e.stopPropagation();
    openRateModal(kinopoiskId, score, newScore => {
      score = newScore;
      if (!score) { badge.remove(); }
      else {
        badge.textContent = String(score);
        badge.title = label(score);
        badge.setAttribute("aria-label", badge.title);
      }
      if (onRated) onRated(score);
    });
  };
  return badge;
}

/** Окошко «Оценка» (#rateModalBackdrop, разметка — index.html) — открывается
    из renderRatingBadge. Тело каждый раз перерисовывается заново тем же
    renderStarRating, что и везде — «Готово» просто закрывает модалку, сама
    оценка уже сохранена на сервере кликом по звезде (see renderStarRating),
    отдельного «сохранить» не нужно. Шкала тут открывается сразу отпертой
    (startEditing): окошко и открывают-то кликом по кружку оценки, ради того
    чтобы её поменять или снять — замок добавил бы лишний клик ни за чем. */
function openRateModal(kinopoiskId, currentScore, onRated) {
  const body = $("rateModalBody");
  body.textContent = "";
  renderStarRating(body, kinopoiskId, currentScore, score => { if (onRated) onRated(score); }, { startEditing: true });
  openModal("rateModalBackdrop");
}

// Меню действий карточки очереди/истории (три точки в правом верхнем углу) —
// «Отметить просмотренным»/«Убрать из комнаты» (очередь) и «Вернуть в
// очередь» (история) переехали сюда из отдельных кнопок (см. планы задач
// «сетка очереди» и «карточки истории»). В отличие от
// roomMenu/csvMenu — по одному фиксированному id на всю страницу — карточек
// в списках может быть много, и у каждой своё меню.
// Вместо N независимых обработчиков document-клика держим одно
// module-level «какое меню сейчас открыто» и подключаем его к тому же
// общему закрытию (Escape/клик снаружи/открытие другого меню), что и три
// меню выше — см. вызовы closeCardMenu() рядом с closeRoomMenu()/
// closeCsvMenu()/closeAccountMenu() ниже по файлу.
let openCardMenu = null; // { menu, btn } открытого меню карточки, либо null
function closeCardMenu() {
  if (!openCardMenu) return;
  const { menu, btn } = openCardMenu;
  menu.hidden = true;
  btn.setAttribute("aria-expanded", "false");
  openCardMenu = null;
}
function bindMovieCardMenu(card) {
  const btn = card.querySelector('[data-act="cardMenuBtn"]');
  const menu = card.querySelector('[data-act="cardMenu"]');
  btn.onclick = e => {
    e.stopPropagation();
    const reopening = openCardMenu && openCardMenu.menu === menu;
    closeRoomMenu();
    closeCsvMenu();
    closeAccountMenu();
    closeCardMenu();
    if (reopening) return;
    menu.hidden = false;
    btn.setAttribute("aria-expanded", "true");
    openCardMenu = { menu, btn };
  };
}
document.addEventListener("click", e => {
  if (!openCardMenu) return;
  const { menu, btn } = openCardMenu;
  if (!menu.contains(e.target) && e.target !== btn && !btn.contains(e.target)) closeCardMenu();
});

/** Универсальное меню-«…» карточки (бейджем поверх постера у компактной
    плитки — renderMovieTile — или где ещё понадобится) — единая точка,
    из которой все конкретные меню по сервису (добавить в…, действия
    очереди/истории, действия «моего списка») собирают СВОЙ набор пунктов.
    items — [{label, danger, onClick(menu)}] в порядке показа. onClick
    получает сам DOM-узел .menu — нужно тем пунктам, что подменяют его
    содержимое (напр. «Добавить в комнату» → renderRoomPicker); остальные
    просто делают действие (обычно через act(...)) и сами вызывают
    closeCardMenu(), если её нужно закрыть сразу.

    Баг, который тут чинится централизованно (раньше правился в трёх местах
    по отдельности — renderAddToMenu/renderWatchedInto/renderMyListInto):
    .menu — один и тот же DOM-узел на всё время жизни меню, а некоторые
    пункты ПОДМЕНЯЮТ его содержимое. closeCardMenu() только прячет узел
    (menu.hidden = true), содержимое не сбрасывает — без явного сброса
    следующее открытие показывало бы застрявшее чужое содержимое вместо
    исходного списка items. Чиним оборачиванием onclick, который уже повесил
    bindMovieCardMenu: при переходе «было закрыто → стало открыто»
    перерисовываем .menu заново тем же items. wrap.onclick(stopPropagation) —
    чтобы клики внутри меню не всплывали до кликабельных родителей (плитка
    витрины целиком открывает модалку по клику). */
function renderCardMenu(items, opts = {}) {
  const wrap = el("div", "menu-wrap");
  const title = opts.title || "Действия с фильмом";
  wrap.innerHTML = `
    <button class="icon-btn xs" data-act="cardMenuBtn" type="button" title="${esc(title)}" aria-label="${esc(title)}" aria-haspopup="true" aria-expanded="false">
      <svg class="icon" viewBox="0 0 24 24"><circle cx="12" cy="5" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="19" r="1.6" fill="currentColor" stroke="none"/></svg>
    </button>
    <div class="menu" data-act="cardMenu" hidden></div>`;
  wrap.onclick = e => e.stopPropagation();

  const menu = wrap.querySelector('[data-act="cardMenu"]');
  const renderItems = () => {
    menu.innerHTML = "";
    for (const item of items) {
      const btn = el("button", "menu-item" + (item.danger ? " danger" : ""), item.label);
      btn.type = "button";
      btn.onclick = () => item.onClick(menu);
      menu.append(btn);
    }
  };
  renderItems();

  bindMovieCardMenu(wrap);
  const btn = wrap.querySelector('[data-act="cardMenuBtn"]');
  const toggle = btn.onclick;
  btn.onclick = e => {
    const wasHidden = menu.hidden;
    toggle(e);
    if (wasHidden && !menu.hidden) renderItems();
  };
  return wrap;
}

/** Меню действий с фильмом — компактная замена ВСЕГДА-видимого
    renderRoomPicker для мест, где место ЖАЛКО (узкая плитка) и для модалки
    «Фильм»: плитка витрины (renderMovieTile) и модалка (renderMovieInfoModal,
    там же раньше стояла отдельная кнопка «Отметить просмотренным» рядом со
    шкалой оценки — перенесена сюда, в дропдаун). Строки поиска
    (renderSearchResultRow) это меню больше НЕ используют — весь смысл
    строки поиска в том, что комната заранее не известна, поэтому там нет
    вообще никаких кнопок, только клик по строке в модалку, где это меню и
    доступно (см. план задачи «обновим вёрстку на главной»). «В личный
    список»/«Убрать из списка» — тот же toggle, что и у watchedItem, сразу
    выполняет действие (POST/DELETE /my-list) по mv.inMyList, «Добавить в
    комнату» подменяет содержимое .menu на renderRoomPicker (select комнат +
    кнопка) — сам пикер, без второй кнопки личного списка, она отдельным
    пунктом уровнем выше. Заголовок по умолчанию («Действия с фильмом» —
    см. renderCardMenu) тут ничем не переопределяем: раньше был «Добавить
    в…», но с «Отметить просмотренным» внутри это уже не только добавление.
    Каждый пункт сам закрывает меню (closeCardMenu()) после действия — раньше
    «Отметить просмотренным»/«В личный список» этого не делали (баг: меню
    оставалось открытым после успешного действия), а «Добавить в комнату»
    даже не закрывалось после выбора комнаты в пикере. onChange (необязателен,
    зовёт вызывающая карточка — renderMovieTile/renderMovieInfoModal) —
    сигнал «что-то поменялось» для реактивности карточки на месте, без
    полной перезагрузки экрана. Пункты видны и анониму (карточка/плитка
    фильма — публичные), но каждый начинается с requireAuth() — все три
    действия личные, и без входа делать их некому.
    Принимает mv целиком (не голый kinopoiskId) — нужен mv.watched/mv.inMyList,
    чтобы не предлагать «Отметить просмотренным»/«В личный список» для уже
    просмотренного/уже добавленного (баг: повторное действие было не
    запрещено, просто бессмысленно, а «убрать» было и вовсе недоступно нигде,
    кроме страницы #/my-list). Оба поля есть не у всех источников списков
    (см. watched/inMyList в moviePayload на бэке) — там, где их нет
    (undefined), считаем «нет» по обоим, как и раньше у watched. После
    успешного переключения ПЕРЕСТРАИВАЕМ весь .menu-wrap
    заново (rerenderMenu, wrap.replaceWith(...)) — просто мутировать
    mv.watched недостаточно: renderCardMenu держит список пунктов меню
    статичным массивом, собранным один раз при первом открытии
    (renderItems() при каждом открытии просто перерисовывает те же самые
    объекты items заново, не переоценивая условие watchedItem?.label) —
    без пересборки той же карточке, открытой второй раз без перезагрузки
    списка, метка так и осталась бы старой (сам этот баг всплыл при
    проверке фикса).
    opts.withWatched (по умолчанию true) — можно выключить пункт «Отметить
    просмотренным»/«Убрать из просмотренных»: строке результата поиска он
    не нужен (см. renderSearchResultRow) — там и без него выпадайка еле
    помещается в узкую панель поиска, а факт просмотра посреди поиска не
    самое частое действие. */
function renderAddToMenu(mv, rooms, onChange, opts = {}) {
  const kinopoiskId = mv.kinopoiskId;
  const withWatched = opts.withWatched !== false;
  let wrap;
  // Пересобирает меню на месте: набор пунктов собирается статичным массивом
  // при первом открытии, поэтому после переключения watched/inMyList своими
  // же пунктами меню надо построить заново (см. комментарий выше).
  const rerenderMenu = () => { wrap.replaceWith(renderAddToMenu(mv, rooms, onChange, opts)); };
  const watchedItem = mv.watched
    ? {
        label: "Убрать из просмотренных", danger: true,
        onClick: () => {
          if (!requireAuth()) return;
          act(async () => {
            closeCardMenu();
            await api(`/movies/${kinopoiskId}/watched`, { method: "DELETE" });
            mv.watched = false;
            rerenderMenu();
            if (onChange) onChange();
          }, "Убрано из просмотренных");
        },
      }
    : {
        label: "Отметить просмотренным",
        // requireAuth() — ДО act(), не внутри её колбэка: иначе ранний return
        // изнутри колбэка выглядел бы для act() обычным успехом, и она всё
        // равно показала бы «Отмечено просмотренным», хотя ничего не произошло.
        onClick: () => {
          if (!requireAuth()) return;
          act(async () => {
            closeCardMenu();
            await api(`/movies/${kinopoiskId}/watched`, { method: "POST" });
            mv.watched = true;
            rerenderMenu();
            if (onChange) onChange();
          }, "Отмечено просмотренным");
        },
      };
  // Плитка, внутри которой висит это меню, рисует по mv.inMyList закладку в
  // углу обложки (.movie-tile-list-mark, см. renderMovieTile) — всплывающее
  // событие и есть весь способ ей об этом сказать: onChange ниже
  // необязателен и у плиток витрины не задан вовсе, а перерисовывать ради
  // уголка целый экран незачем. В модалке «Фильм» событию некуда всплыть —
  // там плитки нет, и это нормально: модалка зовёт onChange, а он уже
  // дёргает syncListMark у плитки, с которой её открыли.
  // Зовётся ДО rerenderMenu(): тот подменяет wrap новым меню
  // (wrap.replaceWith), после чего wrap болтается вне документа, а событие
  // из оторванного узла никуда не всплывает — закладка молча не обновлялась
  // бы до перезагрузки экрана.
  const notifyMyListChange = () => {
    if (wrap) wrap.dispatchEvent(new CustomEvent("mylist-change", { bubbles: true }));
  };
  // Тот же toggle-приём, что и у watchedItem выше — mv.inMyList (см.
  // moviePayload/markSummary на бэке) решает, какой из двух пунктов
  // показать. Раньше тут был только «В личный список» без обратного пути —
  // убрать фильм можно было только на самой странице #/my-list
  // (renderMyListInto), хотя на него чаще всего натыкаются повторно как раз
  // на витрине/подборке/в комнате, не там.
  const myListItem = mv.inMyList
    ? {
        label: "Убрать из списка", danger: true,
        onClick: () => {
          if (!requireAuth()) return;
          act(async () => {
            closeCardMenu();
            await api(`/my-list/${kinopoiskId}`, { method: "DELETE" });
            mv.inMyList = false;
            notifyMyListChange();
            rerenderMenu();
            if (onChange) onChange();
          }, "Убрано из списка");
        },
      }
    : {
        label: "В личный список",
        onClick: () => {
          if (!requireAuth()) return;
          act(async () => {
            closeCardMenu();
            await api("/my-list", { method: "POST", body: { kinopoiskId } });
            mv.inMyList = true;
            notifyMyListChange();
            rerenderMenu();
            if (onChange) onChange();
          }, "Добавлено в личный список");
        },
      };
  const items = withWatched ? [watchedItem] : [];
  items.push(
    {
      label: "Добавить в комнату",
      onClick: menu => {
        if (!requireAuth()) return;
        renderRoomPicker(menu, kinopoiskId, rooms, () => {
          closeCardMenu();
          if (onChange) onChange();
        });
      },
    },
    myListItem,
  );
  wrap = renderCardMenu(items);
  return wrap;
}

// Карточка очереди — только queued (watched теперь отдельным списком в
// renderHistoryCard ниже, см. renderMovies). Тонкая обёртка вокруг единой
// renderMovieTile (см. её шапку) — своё тут только меню действий
// («Отметить просмотренным»/«Убрать из комнаты»).
function renderMovieCard(rm, room) {
  // watched — из rm.mark (markSummary на бэке), во вложенный movie его не
  // домешивают (там только avgScore/ratingCount/myScore/inMyList, см.
  // server.js). Без этого меню плитки считало бы уже просмотренный фильм
  // непросмотренным и предлагало бы отметить его заново.
  const mv = Object.assign(rm.movie, { watched: !!(rm.mark && rm.mark.watched) });
  const menu = renderCardMenu([
    {
      label: "Отметить просмотренным",
      onClick: () => act(async () => {
        closeCardMenu();
        await api(`/rooms/${room.id}/movies/${mv.kinopoiskId}/watched`, { method: "POST" });
        await openRoom(room.id);
      }, "Отмечено просмотренным"),
    },
    {
      label: "Убрать из комнаты", danger: true,
      onClick: () => act(async () => {
        closeCardMenu();
        await api(`/rooms/${room.id}/movies/${mv.kinopoiskId}`, { method: "DELETE" });
        await openRoom(room.id);
      }, "Фильм убран из комнаты"),
    },
  ]);
  // onChange — если оценку/«В личный список»/«Добавить в комнату» сделали
  // из модалки «Фильм» (не из этого меню), комната перечитывается так же,
  // как после действий из самого меню выше — карточка не остаётся в
  // устаревшем состоянии до следующего захода в комнату.
  return renderMovieTile(mv, { menu, onChange: () => openRoom(room.id) });
}

// Карточка истории — watched в ЭТОЙ комнате. Тоже тонкая обёртка вокруг
// renderMovieTile: своё тут только «Вернуть в очередь» в меню и дата
// просмотра доп. строкой (без «кем» — так попросили, у карточки для этого
// нет места; кто именно отметил, по-прежнему видно в самой комнате через
// watchedBy, если понадобится).
function renderHistoryCard(rm, room) {
  // watched — см. тот же комментарий в renderMovieCard выше. В истории
  // комнаты это особенно важно: тут по определению лежат уже просмотренные
  // фильмы, и именно тут «Смотреть» чаще всего жмут, чтобы пересмотреть.
  const mv = Object.assign(rm.movie, { watched: !!(rm.mark && rm.mark.watched) });
  const whenText = rm.watchedAt ? new Date(rm.watchedAt).toLocaleDateString("ru") : "—";
  const menu = renderCardMenu([
    {
      label: "Вернуть в очередь",
      onClick: () => act(async () => {
        closeCardMenu();
        await api(`/rooms/${room.id}/movies/${mv.kinopoiskId}/watched`, { method: "DELETE" });
        await openRoom(room.id);
      }, "Возвращено в очередь"),
    },
  ]);
  return renderMovieTile(mv, {
    menu,
    onChange: () => openRoom(room.id),
    extraLine: `Просмотрено ${whenText}`,
  });
}

// ───────────────────────── CSV экспорт/импорт ─────────────────────────
// Скачивание требует Bearer-токена, поэтому обычная ссылка <a href> не
// подходит — тянем через auth.fetch()+blob() и открываем как временный
// файл через URL.createObjectURL (паттерн для авторизованного скачивания,
// своего готового примера в проекте раньше не было).
$("exportCsvBtn").onclick = () => act(async () => {
  closeCsvMenu();
  const roomId = state.room.room.id;
  const res = await auth.fetch(`/api/rooms/${roomId}/export.csv`);
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(res.status, data);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = el("a");
  a.href = url;
  a.download = "room-export.csv";
  document.body.append(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}, "CSV экспортирован");

$("importCsvBtn").onclick = () => { closeCsvMenu(); $("importCsvInput").click(); };
$("importCsvInput").onchange = async () => {
  const input = $("importCsvInput");
  const file = input.files && input.files[0];
  input.value = ""; // тот же файл можно выбрать повторно
  if (!file) return;
  const text = await file.text();
  const roomId = state.room.room.id;
  const report = await act(async () => {
    const res = await auth.fetch(`/api/rooms/${roomId}/import`, {
      method: "POST",
      headers: { "Content-Type": "text/csv" },
      body: text,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(res.status, data);
    return data;
  });
  if (!report) return;
  await openRoom(roomId);
  const parts = [`импортировано: ${report.imported}`, `пропущено: ${report.skipped}`];
  if (report.errors && report.errors.length) parts.push(`ошибок: ${report.errors.length}`);
  const needsConfirm = report.needsConfirm || [];
  if (needsConfirm.length) parts.push(`требует подтверждения: ${needsConfirm.length}`);
  snack("CSV: " + parts.join(", "));
  if (needsConfirm.length) openImportConfirm(roomId, needsConfirm);
};

/** Строки импорта, где год из файла не совпал ни с одним найденным
    вариантом (сервер уже нашёл кандидата по названию — см.
    importRoomCsv/needsConfirm), но молча брать его не стали — попросили
    явно спрашивать «это тот фильм?» на каждую такую строку. «Это он»
    переиспользует обычное добавление в комнату (POST .../movies) +
    watched/rating из исходной строки CSV; «Пропустить» просто убирает
    строку из списка, ничего не добавляя. Когда список опустевает — модалка
    закрывается и комната перечитывается, чтобы подтверждённые фильмы сразу
    появились в очереди/истории. */
function openImportConfirm(roomId, items) {
  $("importConfirmHint").textContent = items.length === 1
    ? "Год из файла не совпал — вот что нашлось по названию."
    : `Год из файла не совпал у ${items.length} фильмов — вот что нашлось по названию.`;
  const list = $("importConfirmList");
  list.textContent = "";
  for (const item of items) list.append(renderImportConfirmRow(roomId, item));
  openModal("importConfirmModalBackdrop");
}

function renderImportConfirmRow(roomId, item) {
  const card = el("div", "movie-card");
  const foundYear = item.year ? ` (${item.year})` : "";
  const reqYear = item.requestedYear != null ? ` (${item.requestedYear})` : "";
  card.innerHTML = `
    <div class="movie-card-head">
      ${item.posterUrl ? `<img class="movie-poster" src="${esc(item.posterUrl)}" alt="">` : '<div class="movie-poster"></div>'}
      <div class="movie-info">
        <div class="muted">В файле: ${esc(item.requestedTitle)}${esc(reqYear)}</div>
        <div class="title">${esc(item.title || "")}${esc(foundYear)}</div>
      </div>
    </div>
    <div class="row">
      <button class="btn filled sm" type="button" data-act="yes">Это он</button>
      <button class="btn outlined sm" type="button" data-act="skip">Пропустить</button>
    </div>`;
  card.querySelector('[data-act="yes"]').onclick = () => act(async () => {
    await api(`/rooms/${roomId}/movies`, { method: "POST", body: { kinopoiskId: item.kinopoiskId } });
    if (item.status === "watched") await api(`/rooms/${roomId}/movies/${item.kinopoiskId}/watched`, { method: "POST" });
    if (item.rating != null) await api(`/movies/${item.kinopoiskId}/rating`, { method: "PUT", body: { score: item.rating } });
    finishImportConfirmRow(card, roomId);
  });
  card.querySelector('[data-act="skip"]').onclick = () => finishImportConfirmRow(card, roomId);
  return card;
}

function finishImportConfirmRow(card, roomId) {
  card.remove();
  if (!$("importConfirmList").children.length) {
    closeModal("importConfirmModalBackdrop");
    openRoom(roomId);
  }
}

// «Перевыпустить код» — иконка рядом с самим кодом (в .code-box), не отдельная
// текстовая кнопка. Отключить приглашение из интерфейса теперь нельзя —
// когда оно уже отключено (для комнат, где это сделали раньше), включить
// его обратно можно текстовой кнопкой ниже.
const REFRESH_CODE_ICON = '<svg class="icon" viewBox="0 0 24 24"><path d="M21 12a9 9 0 1 1-2.6-6.3L21 8"/><path d="M21 3v5h-5"/></svg>';

function renderCodeArea(room) {
  const box = $("codeArea");
  box.textContent = "";
  const isOwner = room.myRole === "owner";

  if (room.joinCode) {
    const wrap = el("div", "code-box");
    const link = `${location.origin}/#/join/${room.joinCode}`;
    const codeEl = el("code", null, room.joinCode);
    codeEl.title = "Скопировать код";
    codeEl.onclick = async () => {
      try { await navigator.clipboard.writeText(room.joinCode); snack("Код скопирован"); }
      catch { snack(room.joinCode); }
    };
    wrap.append(codeEl);
    const copyBtn = el("button", "btn tonal sm", "Скопировать ссылку");
    copyBtn.onclick = async () => {
      try { await navigator.clipboard.writeText(link); snack("Ссылка скопирована"); }
      catch { snack(link); }
    };
    wrap.append(copyBtn);
    if (isOwner) {
      const reissue = el("button", "icon-btn xs");
      reissue.type = "button";
      reissue.title = "Перевыпустить код";
      reissue.setAttribute("aria-label", "Перевыпустить код");
      reissue.innerHTML = REFRESH_CODE_ICON;
      reissue.onclick = () => act(async () => {
        const r = await api(`/rooms/${room.id}/code`, { method: "POST" });
        state.room.room.joinCode = r.joinCode;
        renderCodeArea(state.room.room);
      }, "Новый код готов");
      wrap.append(reissue);
    }
    box.append(wrap);
  } else {
    box.append(el("p", "muted", "Приглашение отключено."));
    if (isOwner) {
      const enable = el("button", "btn tonal", "Включить приглашение");
      enable.onclick = () => act(async () => {
        const r = await api(`/rooms/${room.id}/code`, { method: "POST" });
        state.room.room.joinCode = r.joinCode;
        renderCodeArea(state.room.room);
      }, "Приглашение включено");
      box.append(enable);
    }
  }
}

// Действия с комнатой собраны под кнопкой с тремя точками рядом с названием —
// раньше три кнопки висели в ряд под заголовком и спорили за внимание с
// самой комнатой; теперь редкие/опасные действия убраны в выпадающее меню.
function closeRoomMenu() {
  const menu = $("roomMenu");
  if (!menu || menu.hidden) return;
  menu.hidden = true;
  $("roomMenuBtn").setAttribute("aria-expanded", "false");
}
$("roomMenuBtn").onclick = e => {
  e.stopPropagation();
  closeCsvMenu();
  closeCardMenu();
  const menu = $("roomMenu");
  const willShow = menu.hidden;
  menu.hidden = !willShow;
  $("roomMenuBtn").setAttribute("aria-expanded", String(willShow));
};
document.addEventListener("click", e => {
  const menu = $("roomMenu");
  if (!menu || menu.hidden) return;
  if (!menu.contains(e.target) && e.target !== $("roomMenuBtn")) closeRoomMenu();
});

// Меню экспорта/импорта CSV — тот же паттерн, что и меню комнаты: раньше
// это были две отдельные кнопки в ряд, теперь один триггер-«…» рядом с
// заголовком «Фильмы» и выпадающий список из двух пунктов.
function closeCsvMenu() {
  const menu = $("csvMenu");
  if (!menu || menu.hidden) return;
  menu.hidden = true;
  $("csvMenuBtn").setAttribute("aria-expanded", "false");
}
$("csvMenuBtn").onclick = e => {
  e.stopPropagation();
  closeRoomMenu();
  closeCardMenu();
  const menu = $("csvMenu");
  const willShow = menu.hidden;
  menu.hidden = !willShow;
  $("csvMenuBtn").setAttribute("aria-expanded", String(willShow));
};
document.addEventListener("click", e => {
  const menu = $("csvMenu");
  if (!menu || menu.hidden) return;
  if (!menu.contains(e.target) && e.target !== $("csvMenuBtn")) closeCsvMenu();
});

// Профиль аккаунта (шапка) — раньше был дропдаун-.menu у самой кнопки,
// теперь окно #accountModalBackdrop по образцу диалога «Профиль» в
// Финансах (см. index.html): по центру экрана, не якорем у человечка.
// closeAccountMenu() — по-прежнему так называется, чтобы не переписывать
// все места, которые её вызывают защитно («на всякий случай закрыть
// аккаунт», если открывают что-то другое) — теперь просто закрывает модалку.
function closeAccountMenu() {
  closeModal("accountModalBackdrop");
}
bindModal("accountModalBackdrop", null, "accountModalClose");
$("accountBtn").onclick = () => {
  closeRoomMenu();
  closeCsvMenu();
  closeCardMenu();
  $("accountModalName").textContent = who(state.me);
  $("accountModalMeta").textContent = (state.me && state.me.email) || "";
  openModal("accountModalBackdrop");
};
document.addEventListener("keydown", e => {
  if (e.key === "Escape") {
    closeRoomMenu(); closeAccountMenu(); closeCsvMenu(); closeCardMenu(); closeGlobalSearch();
    if (openModalId) closeModal(openModalId);
    if (tourActive()) endTour();
    return;
  }
  // ТВ-пульт: см. openModal выше — .modal сфокусирован программно, но сам
  // overflow:auto стрелками ТВ-браузер не крутит (нет ни колеса, ни тача,
  // которые бы это запускали нативно). Крутим сами, пока открыта модалка —
  // не мешает обычной клавиатуре: там есть мышь/тач, чтобы прокрутить, и
  // стрелки внутри модалки и так ни на что своё не завязаны.
  if (!openModalId) return;
  if (!["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"].includes(e.key)) return;
  const modal = $(openModalId).querySelector(".modal");
  if (!modal) return;
  const line = 80, page = modal.clientHeight * 0.9;
  const delta = { ArrowUp: -line, ArrowDown: line, PageUp: -page, PageDown: page }[e.key];
  e.preventDefault();
  if (e.key === "Home") modal.scrollTo({ top: 0 });
  else if (e.key === "End") modal.scrollTo({ top: modal.scrollHeight });
  else modal.scrollBy({ top: delta });
});

$("accountModalPublicProfile").onclick = () => {
  closeAccountMenu();
  if (state.me && state.me.username) location.hash = "#/user/" + state.me.username;
};
$("accountModalFriends").onclick = () => { closeAccountMenu(); location.hash = "#/friends"; };
$("accountModalManage").onclick = () => { closeAccountMenu(); window.open(auth.accountUrl(), "_blank", "noopener"); };
$("accountModalLogout").onclick = () => { closeAccountMenu(); auth.logout(); };
$("accountModalTour").onclick = () => {
  closeAccountMenu();
  // Шаги обучения показывают только элементы главной — если сейчас другой
  // экран (комната/watched/…), сперва уводим на «#/» и даём route() время
  // отрисоваться, иначе цели первых шагов просто не найдутся (см. tourStepVisible).
  if (location.hash !== "#/" && location.hash !== "") {
    location.hash = "#/";
    setTimeout(startTour, 300);
  } else {
    startTour();
  }
};

// ───────────────────────── модалки (участники, добавление фильма) ─────────────────────────
// Общий паттерн для двух модалок ниже: подложка на весь экран + карточка по
// центру, закрытие по крестику/клику по подложке/Escape (Escape — общий
// обработчик выше, вместе с закрытием меню). body.modal-open не даёт фону
// скроллиться, пока модалка открыта.
let openModalId = null; // id открытого .modal-backdrop — нужен для Escape
function openModal(backdropId) {
  closeRoomMenu(); closeAccountMenu(); closeCsvMenu(); closeCardMenu();
  const backdrop = $(backdropId);
  backdrop.classList.remove("hidden");
  document.body.classList.add("modal-open");
  openModalId = backdropId;
  // Пульт телевизора (без мыши/тача) не крутит колёсико и не тащит пальцем —
  // .modal{overflow:auto} сам по себе для него бесполезен, пока фокус нигде
  // не стоит: spatial navigation браузера уводит стрелки на первую попавшуюся
  // кнопку внутри, а не скроллит контейнер под ней (баг «на ТВ в подробностях
  // фильма страницу вообще никак не прокрутить» — модалка «Фильм», где
  // текста обычно больше высоты экрана). Фокусируем сам .modal сразу при
  // открытии — tabindex ставим тут же, а не в разметке, чтобы не плодить
  // лишний Tab-стоп при обычной клавиатуре; сами стрелки/PageUp/PageDown
  // ловит общий keydown ниже (см. там) и скроллит .modal вручную.
  const modal = backdrop.querySelector(".modal");
  if (modal) {
    // Открываем С НАЧАЛА. Узел модалки один и тот же на все открытия (тело
    // перерисовывается, см. openMovieInfoModal), а .modal скроллится
    // (max-height:85vh; overflow:auto) — без сброса прокрутка оставалась от
    // прошлого раза, и карточка следующего фильма открывалась где-то в
    // середине описания.
    modal.scrollTop = 0;
    modal.setAttribute("tabindex", "-1");
    modal.focus({ preventScroll: true });
  }
}
function closeModal(backdropId) {
  const b = $(backdropId);
  if (!b || b.classList.contains("hidden")) return;
  b.classList.add("hidden");
  document.body.classList.remove("modal-open");
  if (openModalId === backdropId) openModalId = null;
}
function bindModal(backdropId, openBtnId, closeBtnId) {
  if (openBtnId) $(openBtnId).onclick = () => openModal(backdropId);
  if (closeBtnId) $(closeBtnId).onclick = () => closeModal(backdropId);
  $(backdropId).addEventListener("click", e => { if (e.target === $(backdropId)) closeModal(backdropId); });
}

bindModal("membersModalBackdrop", "membersBtn", "membersModalClose");
bindModal("addMovieModalBackdrop", null, "addMovieModalClose");
bindModal("importConfirmModalBackdrop", null, "importConfirmModalClose");
// Свой обработчик открытия (не через bindModal) — сбрасывает старый
// запрос/результаты ПЕРЕД открытием, иначе повторное открытие в той же
// комнате показывало бы то, что искали в прошлый раз (тот же баг, что уже
// был у globalSearchBtn ниже, и там уже почищен точно так же).
$("addMovieBtn").onclick = () => {
  $("movieSearchInput").value = "";
  $("movieSearchResults").textContent = "";
  openModal("addMovieModalBackdrop");
};

// Модалка «Фильм» (плитка витрины «Из базы») — своей кнопки-открывашки нет,
// открывается из renderMovieTile() по клику на конкретную плитку.
bindModal("movieInfoModalBackdrop", null, "movieInfoModalClose");

// Модалка «Оценка» (кружок личной оценки на компактной карточке) — своей
// кнопки-открывашки нет, открывается из renderRatingBadge/openRateModal.
// «Готово» просто закрывает: сама оценка уже сохранена кликом по звезде.
bindModal("rateModalBackdrop", null, "rateModalClose");
$("rateModalDoneBtn").onclick = () => closeModal("rateModalBackdrop");

// Модалка «Оценки друзей» — открывается кнопкой «ещё N» в модалке «Фильм»
// (см. openFriendsMarksModal выше), своей кнопки-открывашки нет.
bindModal("friendsMarksModalBackdrop", null, "friendsMarksModalClose");

// ───────────────────────── импорт из IMDb (страница «Мои фильмы») ─────────────────────────
// Тело — сырой текст CSV-файла, тот же приём, что и у importCsvInput (импорт
// комнаты) выше: сервер ждёт text/csv, не JSON, поэтому мимо общего api().
async function postCsv(path, text) {
  const res = await auth.fetch("/api" + path, { method: "POST", headers: { "Content-Type": "text/csv" }, body: text });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}

// Выключено до публикации расширения «Что смотрим: импорт с Кинопоиска»
// (см. KinopoiskImport/ — сейчас доступно только через «load unpacked» в
// режиме разработчика, обычным пользователям не поставить). IMDb-часть сама
// по себе уже рабочая и от расширения не зависит, но раз просили спрятать
// «Импорт» целиком одной кнопкой — выключаем оба сразу, а не только
// Кинопоиск, чтобы не путать наполовину активной кнопкой. Реактивация —
// один флаг, разметку/остальной код трогать не нужно.
const IMPORT_ENABLED = false;
if (!IMPORT_ENABLED) {
  const btn = $("importBtn");
  btn.disabled = true;
  btn.title = "Скоро будет";
  btn.append(el("span", "chip", "Скоро будет"));
}

bindModal("importModalBackdrop", null, "importModalClose");
$("importBtn").onclick = () => {
  $("importImdbRatingsInput").value = "";
  $("importImdbWatchlistInput").value = "";
  $("importImdbResult").textContent = "";
  $("importKinopoiskUrlInput").value = "";
  $("importKinopoiskResult").textContent = "";
  refreshKinopoiskExtensionStatus();
  openModal("importModalBackdrop");
};

/** Оба файла необязательны — можно загрузить только оценки, только
    watchlist, или оба разом. queued в отчёте — фильмы, для которых не
    хватило сегодняшней доли квоты poiskkino.dev: они не потеряны, лежат в
    очереди и докатятся сами в следующие дни (см. drainImportQueue на
    сервере), но сразу в списках их ещё не будет — стоит сказать об этом
    явно, а не оставлять полное число «импортировано» подвешенным в воздухе. */
$("importImdbSubmitBtn").onclick = async () => {
  const ratingsFile = $("importImdbRatingsInput").files[0];
  const watchlistFile = $("importImdbWatchlistInput").files[0];
  if (!ratingsFile && !watchlistFile) { snack("Выберите хотя бы один файл"); return; }

  const btn = $("importImdbSubmitBtn");
  btn.disabled = true;
  $("importImdbResult").textContent = "";
  const describe = (label, r) => {
    const parts = [`импортировано: ${r.imported}`];
    if (r.queued) parts.push(`в очереди на докачку: ${r.queued}`);
    if (r.skipped) parts.push(`пропущено: ${r.skipped}`);
    return `${label} — ${parts.join(", ")}`;
  };
  const lines = [];
  if (ratingsFile) {
    const text = await ratingsFile.text();
    const r = await act(() => postCsv("/import/imdb/ratings", text));
    if (r) lines.push(describe("Оценки", r));
  }
  if (watchlistFile) {
    const text = await watchlistFile.text();
    const r = await act(() => postCsv("/import/imdb/watchlist", text));
    if (r) lines.push(describe("Буду смотреть", r));
  }
  btn.disabled = false;

  $("importImdbResult").innerHTML = lines.length
    ? lines.map(l => `<p>${esc(l)}</p>`).join("")
    : '<p class="muted">Не удалось импортировать ни один из файлов.</p>';
  await reloadMyMoviesTab();  // обновить список под модалкой сразу же
};

// ───────────────────────── импорт с Кинопоиска (расширение) ─────────────────────────
// Прямой запрос с сервера к kinopoisk.ru блокирует антибот Яндекса по IP
// (проверено на практике — редирект на showcaptcha уже на голой главной),
// из JS этой же страницы — CORS (тоже проверено: "blocked by CORS policy").
// Решение — браузерное расширение (BurningHouse/KinopoiskImport), код
// которого выполняется в браузере пользователя: обычный IP снимает блок
// антибота, привилегированный контекст расширения снимает CORS. Общаемся с
// ним через chrome.runtime.sendMessage(EXTENSION_ID, ...) — работает только
// со страниц, перечисленных в его manifest.json → externally_connectable.
//
// ID ниже — от dev-ключа расширения (см. KinopoiskImport/README.md), стабилен
// при локальной загрузке через "Загрузить распакованное расширение", но
// Chrome Web Store при публикации назначит СВОЙ ID — тогда эту константу
// нужно будет обновить.
const KINOPOISK_EXTENSION_ID = "igmlehhgfmmkhnlbjidmpagbkedbdknp";

/** null, если расширения нет вовсе (chrome.runtime недоступен на странице —
    так бывает, если НИ ОДНО установленное расширение не объявило эту
    страницу в своём externally_connectable) или оно не ответило вовремя
    (chrome.runtime.lastError — например, расширение отключено). */
function extensionSendMessage(message) {
  return new Promise(resolve => {
    if (typeof chrome === "undefined" || !chrome.runtime || !chrome.runtime.sendMessage) { resolve(null); return; }
    try {
      chrome.runtime.sendMessage(KINOPOISK_EXTENSION_ID, message, response => {
        if (chrome.runtime.lastError || !response) { resolve(null); return; }
        resolve(response);
      });
    } catch { resolve(null); }
  });
}

async function refreshKinopoiskExtensionStatus() {
  const pong = await extensionSendMessage({ type: "ping" });
  $("importKinopoiskNotInstalled").hidden = !!pong;
  $("importKinopoiskForm").hidden = !pong;
}

$("importKinopoiskSubmitBtn").onclick = async () => {
  const input = $("importKinopoiskUrlInput").value.trim();
  if (!input) { snack("Введите ссылку на профиль или username"); return; }

  const btn = $("importKinopoiskSubmitBtn");
  btn.disabled = true;
  $("importKinopoiskResult").textContent = "";

  const response = await extensionSendMessage({ type: "importKinopoisk", username: input });
  if (!response) {
    snack("Не удалось связаться с расширением — обновите страницу и проверьте, что оно включено");
    btn.disabled = false;
    return;
  }
  if (!response.ok) {
    const err = response.error || {};
    const message = err.privateOrEmpty ? "Профиль закрыт либо в нём ничего нет"
      : err.notFound ? "Профиль не найден"
      : err.message || "Не удалось получить данные с Кинопоиска";
    snack(message);
    btn.disabled = false;
    return;
  }

  const report = await act(() => api("/import/kinopoisk", {
    method: "POST",
    body: { rated: response.data.rated, watchlist: response.data.watchlist },
  }));
  btn.disabled = false;
  if (!report) return;

  $("importKinopoiskResult").innerHTML = [
    `<p>Оценки — импортировано: ${report.ratedImported}</p>`,
    `<p>Буду смотреть — добавлено: ${report.watchlistAdded}${report.watchlistSkipped ? `, пропущено (уже оценено/просмотрено/в списке): ${report.watchlistSkipped}` : ""}</p>`,
  ].join("");
  await reloadMyMoviesTab();
};

// ───────────────────────── глобальный поиск (шапка, любая комната) ─────────────────────────
// Больше не модалка — тот же принцип, что у поиска на главной
// (runHomeSearch/renderHomeSearchResults выше): живой поиск по мере ввода
// (debounce), результаты сами всплывают под полем. Разница только в том,
// что здесь некуда «раздвинуть» страницу под результаты — шапка одна на
// весь сервис, поверх любого экрана, поэтому результаты — не часть потока
// страницы, а выпадающая панель (.header-search-results, position:absolute
// от .header-search, ширина ровно как у поля — см. styles.css), которая
// закрывается кликом снаружи, Escape или переходом на другой экран
// (hashchange). Каждая строка результата целиком кликабельна и открывает
// #movieInfoModalBackdrop (renderSearchResultRow) — там и «Отметить
// просмотренным», и «Добавить в…» (комната заранее не известна, поэтому не
// на самой строке — см. план задачи «обновим вёрстку на главной»).
// На узком экране (см. @media(max-width:30rem) в styles.css) поле+иконки
// шапки в один ряд не помещаются даже ужатыми — там виден только сам
// значок-лупа, а разворот на всю ширину шапки идёт через явный класс
// (а не просто :focus-within, как на десктопе), потому что открыть нужно
// ПО ТАПУ на саму лупу (значок не интерактивен без этого — inline input,
// пока закрыт, display:none и фокус поймать не может), а не по фокусу поля,
// которого ещё не видно.
const isMobileSearch = () => matchMedia("(max-width:30rem)").matches;
function openMobileSearch() {
  $("globalSearchWrap").classList.add("header-search-open");
  $("globalSearchInput").focus();
}
function closeGlobalSearch() {
  $("globalSearchResults").hidden = true;
  $("globalSearchWrap").classList.remove("header-search-open");
}

let globalSearchDebounce = null;
$("globalSearchWrap").addEventListener("click", () => {
  if (isMobileSearch() && !$("globalSearchWrap").classList.contains("header-search-open")) openMobileSearch();
});
$("globalSearchInput").addEventListener("input", () => {
  $("globalSearchClearBtn").hidden = !$("globalSearchInput").value;
  clearTimeout(globalSearchDebounce);
  globalSearchDebounce = setTimeout(runGlobalSearch, 300);
});
$("globalSearchInput").addEventListener("focus", () => {
  if ($("globalSearchInput").value.trim()) $("globalSearchResults").hidden = false;
});
$("globalSearchInput").addEventListener("keydown", e => {
  if (e.key === "Enter") { clearTimeout(globalSearchDebounce); runGlobalSearch(); }
  else if (e.key === "Escape") { e.target.blur(); closeGlobalSearch(); }
});
$("globalSearchClearBtn").onclick = e => {
  // Клик всплывает до обработчика на #globalSearchWrap (открытие по тапу на
  // мобильном, см. выше) — без stopPropagation закрытие тут же сменялось бы
  // повторным открытием тем же кликом.
  e.stopPropagation();
  $("globalSearchInput").value = "";
  $("globalSearchClearBtn").hidden = true;
  clearTimeout(globalSearchDebounce);
  closeGlobalSearch();
  $("globalSearchResults").textContent = "";
};
document.addEventListener("click", e => {
  if (!$("globalSearchWrap").contains(e.target)) closeGlobalSearch();
});

async function runGlobalSearch() {
  const q = $("globalSearchInput").value.trim();
  clearTimeout(globalSearchDebounce);
  if (!q) { closeGlobalSearch(); return; }
  // /search остаётся личным маршрутом — см. тот же комментарий у runHomeSearch.
  if (!requireAuth()) return;
  // Параллельно с поиском — см. тот же комментарий у runHomeSearch (нужен
  // renderSearchResultRow для быстрого «Добавить в комнату»).
  const [data, roomsData] = await Promise.all([
    act(() => api("/search?q=" + encodeURIComponent(q))),
    act(() => api("/rooms")),
  ]);
  if (!data) return;
  // Запрос мог устареть, пока летел (строку успели стереть/поменять) — не
  // подсовываем результат уже не тому вводу (та же защита, что у
  // runHomeSearch).
  if ($("globalSearchInput").value.trim() !== q) return;
  renderGlobalSearchResults(data.movies, roomsData ? roomsData.rooms : []);
}

function renderGlobalSearchResults(movies, rooms) {
  const box = $("globalSearchResults");
  box.textContent = "";
  box.hidden = false;
  // Пока выдача на экране, поле держим раскрытым независимо от фокуса — иначе
  // любое действие из меню «…» схлопывало бы его: меню пересобирает себя, и
  // сфокусированная кнопка исчезает из DOM (см. .header-search в styles.css).
  // Снимает класс closeGlobalSearch — клик снаружи, Escape, очистка поля.
  $("globalSearchWrap").classList.add("header-search-open");
  if (!movies.length) { box.append(el("p", "muted", "Ничего не нашлось.")); return; }
  for (const mv of movies) box.append(renderSearchResultRow(mv, rooms));
}

$("renameRoomBtn").onclick = () => act(async () => {
  closeRoomMenu();
  const title = prompt("Название комнаты", state.room.room.title);
  if (title === null) return;
  const data = await api(`/rooms/${state.room.room.id}`, { method: "PATCH", body: { title } });
  state.room = data;
  renderRoom();
}, "Сохранено");

$("leaveRoomBtn").onclick = async () => {
  closeRoomMenu();
  if (!confirm("Выйти из комнаты?")) return;
  const r = await act(() => api(`/rooms/${state.room.room.id}/leave`, { method: "POST" }), "Вы вышли из комнаты");
  if (r) location.hash = "#/";
};

$("deleteRoomBtn").onclick = async () => {
  closeRoomMenu();
  if (!confirm("Удалить комнату целиком? Отменить нельзя.")) return;
  const r = await act(() => api(`/rooms/${state.room.room.id}`, { method: "DELETE" }), "Комната удалена");
  if (r) location.hash = "#/";
};

// ───────────────────────── розыгрыш: настройки скорости ─────────────────────────
// Три отдельных значения в localStorage — тот же паттерн, что и
// "movies.theme"/ROUTE_KEY выше. Раньше диапазон (мин/макс) тоже был
// настраиваемым, попросили убрать — усложняло панель ради того, что почти
// никто не трогал, границы теперь просто фиксированные константы
// (DRAW_DURATION_BOUNDS), персистится только сама длительность.
// currentDrawDuration() читается ЗАНОВО в момент запуска каждой анимации
// (renderReel/spinWheelTo), а не кэшируется один раз при загрузке страницы —
// иначе смена настройки между прогонами не подхватывалась бы следующим
// «Крутить ещё раз».
const DRAW_DURATION_KEY = "movies.drawDuration";
// DEFAULT поднят с 3.2 до 6 — на старой скорости кандидаты пролетали мимо
// центра быстрее, чем успевал доиграть transform-переход укрупнения
// (.reel-item-focused, см. REEL_FOCUS_SCALE) — эффект просто не успевал
// стать заметным глазу. См. также REEL_LAPS ниже (меньше кругов — меньше
// суммарная дистанция на ту же длительность, то же самое соображение).
const DRAW_DURATION_BOUNDS = { min: 1, max: 10 };
const DRAW_DURATION_DEFAULT = 6;

function clampDrawDuration(value) {
  const v = Number.isFinite(value) ? value : DRAW_DURATION_DEFAULT;
  return Math.min(DRAW_DURATION_BOUNDS.max, Math.max(DRAW_DURATION_BOUNDS.min, v));
}
function loadDrawDuration() {
  return clampDrawDuration(parseFloat(localStorage.getItem(DRAW_DURATION_KEY)));
}
function saveDrawDuration(value) {
  const v = Math.round(clampDrawDuration(value) * 10) / 10;
  localStorage.setItem(DRAW_DURATION_KEY, String(v));
  return v;
}

/** Текущая длительность прокрутки в секундах — то, что реально читают
    renderReel/spinWheelTo перед стартом КАЖДОЙ анимации. */
function currentDrawDuration() { return loadDrawDuration(); }

// Масштаб колеса/карусели — в отличие от длительности, читается не в
// момент запуска анимации, а применяется напрямую к DOM как CSS-переменная
// --draw-scale на #drawStage (см. applyDrawScale ниже): и renderWheelSvg,
// и renderReel рисуют СВОИХ детей внутрь этого контейнера, а stage.innerHTML
// каждый раз перетирается заново (см. drawStartBtn.onclick), но сам атрибут
// style у #drawStage при этом не трогается — значит достаточно выставить
// переменную один раз при открытии экрана розыгрыша.
const DRAW_SCALE_KEY = "movies.drawScale";
const DRAW_SCALE_BOUNDS = { min: 0.6, max: 1.6 };
const DRAW_SCALE_DEFAULT = 1;
function clampDrawScale(value) {
  const v = Number.isFinite(value) ? value : DRAW_SCALE_DEFAULT;
  return Math.min(DRAW_SCALE_BOUNDS.max, Math.max(DRAW_SCALE_BOUNDS.min, v));
}
function loadDrawScale() {
  return clampDrawScale(parseFloat(localStorage.getItem(DRAW_SCALE_KEY)));
}
function saveDrawScale(value) {
  const v = Math.round(clampDrawScale(value) * 100) / 100;
  localStorage.setItem(DRAW_SCALE_KEY, String(v));
  return v;
}
// Масштаб — фича только для ПК (см. .draw-scale-field в styles.css, тот же
// брейкпоинт, что и у isMobileSearch выше): на телефоне и без того всё
// упирается в ширину экрана, а поле в панели настроек только мешает. Здесь
// откатываем к 1 принудительно, а не полагаемся на то, что пользователь не
// успеет сохранить другое значение с ПК, — иначе телефон унаследовал бы
// «десктопный» --draw-scale через тот же localStorage.
function applyDrawScale() {
  const scale = matchMedia("(max-width:30rem)").matches ? DRAW_SCALE_DEFAULT : loadDrawScale();
  $("drawStage").style.setProperty("--draw-scale", String(scale));
}

function closeDrawSettingsPanel() {
  const panel = $("drawSettingsPanel");
  if (!panel || panel.hidden) return;
  panel.hidden = true;
  $("drawSettingsBtn").setAttribute("aria-expanded", "false");
}
function syncDrawSettingsInputs() {
  const value = loadDrawDuration();
  $("drawDurationRange").min = DRAW_DURATION_BOUNDS.min;
  $("drawDurationRange").max = DRAW_DURATION_BOUNDS.max;
  $("drawDurationRange").value = value;
  $("drawDurationInput").min = DRAW_DURATION_BOUNDS.min;
  $("drawDurationInput").max = DRAW_DURATION_BOUNDS.max;
  $("drawDurationInput").value = value;

  const scale = loadDrawScale();
  $("drawScaleRange").min = DRAW_SCALE_BOUNDS.min;
  $("drawScaleRange").max = DRAW_SCALE_BOUNDS.max;
  $("drawScaleRange").value = scale;
  $("drawScaleInput").min = DRAW_SCALE_BOUNDS.min;
  $("drawScaleInput").max = DRAW_SCALE_BOUNDS.max;
  $("drawScaleInput").value = scale;
}
$("drawSettingsBtn").onclick = e => {
  e.stopPropagation();
  const panel = $("drawSettingsPanel");
  const willShow = panel.hidden;
  if (willShow) syncDrawSettingsInputs();
  panel.hidden = !willShow;
  $("drawSettingsBtn").setAttribute("aria-expanded", String(willShow));
};
document.addEventListener("click", e => {
  const panel = $("drawSettingsPanel");
  if (!panel || panel.hidden) return;
  if (!panel.contains(e.target) && e.target !== $("drawSettingsBtn") && !$("drawSettingsBtn").contains(e.target)) closeDrawSettingsPanel();
});
$("drawDurationRange").oninput = () => { saveDrawDuration(parseFloat($("drawDurationRange").value)); syncDrawSettingsInputs(); };
$("drawDurationInput").oninput = () => { saveDrawDuration(parseFloat($("drawDurationInput").value)); syncDrawSettingsInputs(); };
// Случайная длительность — равномерно в тех же фиксированных границах,
// округлена до .1с (тот же шаг, что у слайдера/поля).
$("drawRandomDurationBtn").onclick = () => {
  const rand = DRAW_DURATION_BOUNDS.min + Math.random() * (DRAW_DURATION_BOUNDS.max - DRAW_DURATION_BOUNDS.min);
  saveDrawDuration(rand);
  syncDrawSettingsInputs();
};
$("drawScaleRange").oninput = () => { saveDrawScale(parseFloat($("drawScaleRange").value)); syncDrawSettingsInputs(); applyDrawScale(); };
$("drawScaleInput").oninput = () => { saveDrawScale(parseFloat($("drawScaleInput").value)); syncDrawSettingsInputs(); applyDrawScale(); };

// ───────────────────────── розыгрыш (#/room/:id/draw) ─────────────────────────
// Сервер решает результат ОДНИМ вызовом POST /draw и присылает и candidates,
// и resultKinopoiskId вместе — вся анимация здесь клиентская, но раскладывает
// уже готовый ответ и обязана остановиться ровно на нём: сам выбор фронт
// никогда не делает (см. план).
async function showDraw(roomId) {
  showOnly("drawView");
  // Комнату можно открыть по прямой ссылке на розыгрыш, минуя #/room/:id —
  // тогда данных о ней ещё нет.
  if (!state.room || state.room.room.id !== roomId) {
    const data = await act(() => api("/rooms/" + roomId));
    if (!data) { location.hash = "#/"; return; }
    state.room = data;
  }
  document.title = `Розыгрыш — ${state.room.room.title}`;
  $("drawBack").href = "#/room/" + roomId;
  $("drawBack").textContent = "← Комната";
  $("drawTitle").textContent = `Розыгрыш: ${state.room.room.title}`;
  drawState = { source: "room", roomId, method: "weighted_random" };
  renderDrawSetup();
}

/** Розыгрыш по личному списку — тот же экран #/room/:id/draw использует и
    комната, и это (drawState.source различает их, см. previewCandidates/
    drawStartBtn.onclick/showDrawResult ниже). Список перечитываем заново
    при каждом заходе (а не кэшируем в state) — тут нет своего экрана,
    который бы держал его свежим между заходами, как renderMovies у
    комнаты. */
async function showMyListDraw() {
  showOnly("drawView");
  const data = await act(() => api("/my-list"));
  if (!data) { location.hash = "#/my-list"; return; }
  state.myList = data.movies;
  document.title = "Розыгрыш — Мой список";
  $("drawBack").href = "#/my-list";
  $("drawBack").textContent = "← Мой список";
  $("drawTitle").textContent = "Розыгрыш: Мой список";
  drawState = { source: "myList", method: "weighted_random" };
  renderDrawSetup();
}

/** Кандидаты в том же виде, в каком их присылает POST .../draw ({kinopoiskId,
    weight, title, year, posterUrl}) — из уже загруженных данных источника
    (очередь комнаты ИЛИ личный список, см. drawState.source), без похода на
    сервер. Используются ТОЛЬКО для живого превью метода до запуска
    розыгрыша — реальный исход всегда решает сервер (см. план задачи 3 и
    шапку файла про правило сервера). */
function previewCandidates() {
  if (!drawState) return [];
  if (drawState.source === "myList") {
    return (state.myList || []).map(it => ({
      kinopoiskId: it.movie.kinopoiskId, weight: 1,
      title: it.movie.title, year: it.movie.year, posterUrl: it.movie.posterUrl,
    }));
  }
  if (!state.room) return [];
  return state.room.movies
    .filter(rm => rm.status === "queued")
    .map(rm => ({
      kinopoiskId: rm.movie.kinopoiskId, weight: rm.weight || 1,
      title: rm.movie.title, year: rm.movie.year, posterUrl: rm.movie.posterUrl,
    }));
}

/** Живое превью выбранного метода в области #drawStage: тот же самый
    компонент, что потом анимируется по «Крутить», просто в
    состоянии покоя (renderReel/renderWheelSvg умеют рисовать и без
    прокрутки) — рендерится сразу при переключении .mini-seg, без похода на
    сервер. Не трогает стадию, пока идёт сама прокрутка (drawState.spinning),
    чтобы не перебить анимацию. */
function renderMethodPreview() {
  if (!drawState || drawState.spinning) return;
  const stage = $("drawStage");
  stage.innerHTML = "";
  const candidates = previewCandidates();
  if (!candidates.length) return;
  if (drawState.method === "weighted_random") renderReel(stage, candidates, 0, false);
  else renderWheelSvg(stage, candidates);   // «Колесо» и «На выбывание» превьюшатся одним и тем же колесом в покое
}

function renderDrawSetup() {
  $("drawSetup").classList.remove("hidden");
  const stage = $("drawStage");
  stage.classList.remove("hidden");
  applyDrawScale();
  hideDrawResult();
  const btn = $("drawStartBtn");
  btn.disabled = false;
  btn.textContent = "Крутить";
  closeDrawSettingsPanel();
  updateMethodButtons();
}

/** Прячет и чистит панель с результатом (кнопки "Смотреть" и т.п.) —
    вызывается и при смене метода, и в начале новой прокрутки, чтобы
    под новым превью/новой прокруткой не оставались кнопки от ПРЕДЫДУЩЕГО
    результата (см. showDrawResult — сама панель, наоборот, никогда не
    скрывает #drawSetup, переключатель метода и «Крутить» теперь
    всегда на экране, план задачи «кнопки не должны пропадать»). */
function hideDrawResult() {
  const result = $("drawResult");
  result.classList.add("hidden");
  result.innerHTML = "";
}

function updateMethodButtons() {
  $("methodWeightedBtn").classList.toggle("sel", drawState.method === "weighted_random");
  $("methodWheelBtn").classList.toggle("sel", drawState.method === "wheel");
  $("methodEliminationBtn").classList.toggle("sel", drawState.method === "elimination");
  renderMethodPreview();
}
$("methodWeightedBtn").onclick = () => { if (!drawState || drawState.spinning) return; drawState.method = "weighted_random"; hideDrawResult(); updateMethodButtons(); };
$("methodWheelBtn").onclick = () => { if (!drawState || drawState.spinning) return; drawState.method = "wheel"; hideDrawResult(); updateMethodButtons(); };
$("methodEliminationBtn").onclick = () => { if (!drawState || drawState.spinning) return; drawState.method = "elimination"; hideDrawResult(); updateMethodButtons(); };

$("drawStartBtn").onclick = async () => {
  if (!drawState || drawState.spinning) return;
  const btn = $("drawStartBtn");
  drawState.spinning = true;
  btn.disabled = true;
  btn.textContent = "Крутим…";
  $("drawMethodRow").classList.add("disabled");
  closeDrawSettingsPanel();
  $("drawSettingsBtn").disabled = true;
  hideDrawResult();   // от ПРЕДЫДУЩЕГО прогона — иначе его кнопки видны поверх новой прокрутки
  const drawUrl = drawState.source === "myList" ? "/my-list/draw" : `/rooms/${drawState.roomId}/draw`;
  const data = await act(() => api(drawUrl, { method: "POST", body: { method: drawState.method } }));
  if (!data) { drawState.spinning = false; btn.disabled = false; btn.textContent = "Крутить"; $("drawMethodRow").classList.remove("disabled"); $("drawSettingsBtn").disabled = false; return; }

  // Переключатель метода и «Крутить» (#drawSetup) остаются на
  // экране ВСЕГДА — и во время прокрутки, и на финальном экране результата
  // (см. showDrawResult, который теперь #drawSetup не трогает вовсе — план
  // задачи «кнопки не должны пропадать»). #drawStage перерисовывается с нуля
  // на каждый прогон — старое превью/предыдущая прокрутка не может
  // «залипнуть» на экране.
  const stage = $("drawStage");
  stage.innerHTML = "";

  if (drawState.method === "wheel") await animateWheel(stage, data.candidates, data.resultKinopoiskId);
  else if (drawState.method === "elimination") await animateElimination(stage, data.candidates, data.rounds, data.resultKinopoiskId);
  else await animateWeightedRandom(stage, data.candidates, data.resultKinopoiskId);

  drawState.spinning = false;
  btn.disabled = false;
  btn.textContent = "Крутить";
  $("drawMethodRow").classList.remove("disabled");
  $("drawSettingsBtn").disabled = false;
  showDrawResult(data.candidates, data.resultKinopoiskId);
};

const prefersReducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// Сколько полных кругов лента прокручивает мимо кандидатов, прежде чем
// доехать до результата — только для того, чтобы движение читалось как
// «крутится», сам результат уже известен (см. renderReel). PREVIEW_LEAD_LAPS
// — то же самое, но для ленты в покое (превью метода/финальный кадр после
// прокрутки): кругов перед целью меньше, крутить нечему, просто нужен запас
// слева от указателя. TRAIL_LAPS — кругов ПОСЛЕ цели, одинаково и в покое, и
// после прокрутки: без этого лента обрывалась ровно на приехавшем элементе и
// справа от указателя было пусто — та же дырка, что раньше была слева в
// покое, просто с другой стороны. Кругов с запасом с обеих сторон достаточно
// с большим отрывом, чтобы заполнить даже широкий viewport на любом экране.
// REEL_LAPS снижен с 5 до 3 — та же длительность прокрутки теперь тратится
// на меньшую дистанцию, а значит каждый постер проводит в центральном слоте
// заметно больше времени (см. DRAW_DURATION_DEFAULT выше и «coverflow»-фокус
// ниже — цель та же: дать эффекту укрупнения реально доиграть, а не мелькнуть).
const REEL_LAPS = 3;
const PREVIEW_LEAD_LAPS = 2;
const TRAIL_LAPS = 2;

// «Coverflow»-эффект, версия 2 (см. фидбек: раньше был плавный градиент по
// нескольким соседним элементам + ОТДЕЛЬНЫЙ ещё более крупный акцент у
// победителя после приземления — пользователь явно попросил ровно ОДНО
// состояние: крупнее только тот элемент, что СЕЙЧАС на линии .reel-pointer,
// ничего сверх этого отдельно не увеличиваем). REEL_FOCUS_SCALE — масштаб
// этого единственного элемента, один и тот же и во время прокрутки (кто
// сейчас пересекает линию), и в покое (превью метода/финальный кадр — тот,
// кто на линии, автоматически и есть победитель, settle() как раз и ставит
// его туда, отдельно помечать не нужно).
const REEL_FOCUS_SCALE = 1.5;

/** Солвер кубического безье (алгоритм UnitBezier — тот же, которым сами
    браузеры считают cubic-bezier() timing-function): по доле прошедшего
    ВРЕМЕНИ x∈[0,1] возвращает долю пройденного ПУТИ y∈[0,1]. Нужен, чтобы
    JS мог САМ знать, где сейчас лента, не читая это обратно из DOM — две
    предыдущие попытки (читать geometry каждого .reel-item через
    getBoundingClientRect, потом читать getComputedStyle(track).transform)
    оказались ненадёжны в реальных браузерах (см. баг-репорт: «первые два
    кандидата отрабатывают, дальше ничего» — во время самого перехода
    браузер может отдавать transform не в том виде/не с той регулярностью,
    на который расчёт полагался). Контрольные точки ДОЛЖНЫ совпадать с
    cubic-bezier(...) у .reel-track в styles.css — если поменяете кривую
    там, поменяйте и REEL_EASE ниже, иначе расчёт разойдётся с тем, что
    реально рисует CSS. */
function cubicBezierEase(p1x, p1y, p2x, p2y) {
  const cx = 3 * p1x, bx = 3 * (p2x - p1x) - cx, ax = 1 - cx - bx;
  const cy = 3 * p1y, by = 3 * (p2y - p1y) - cy, ay = 1 - cy - by;
  const sampleX = t => ((ax * t + bx) * t + cx) * t;
  const sampleY = t => ((ay * t + by) * t + cy) * t;
  const sampleDerivX = t => (3 * ax * t + 2 * bx) * t + cx;
  function solveT(x) {
    let t = x;
    for (let i = 0; i < 8; i++) {
      const dx = sampleX(t) - x;
      if (Math.abs(dx) < 1e-5) return t;
      const d = sampleDerivX(t);
      if (Math.abs(d) < 1e-6) break;
      t -= dx / d;
    }
    let lo = 0, hi = 1;
    t = x;
    while (lo < hi) {
      const dx = sampleX(t) - x;
      if (Math.abs(dx) < 1e-5) return t;
      if (dx > 0) hi = t; else lo = t;
      t = (lo + hi) / 2;
    }
    return t;
  }
  return x => (x <= 0 ? 0 : x >= 1 ? 1 : sampleY(solveT(x)));
}
const REEL_EASE = cubicBezierEase(0.16, 1, 0.3, 1);   // см. .reel-track в styles.css

/** Достаёт tx из инлайн-стиля вида "translateX(Npx)" — формат, который мы
    сами же и пишем в settle() ниже, поэтому парсинг тривиален и надёжен (в
    отличие от чтения обратно нормализованного getComputedStyle, см.
    REEL_EASE выше). */
function parseTranslateX(value) {
  const m = /translateX\(([-\d.]+)px\)/.exec(value || "");
  return m ? parseFloat(m[1]) : 0;
}

/** Ставит .reel-item-focused ровно на тот .reel-item (по индексу), чей
    центр при заданном tx ближе всего к центру viewport (в пределах
    половины ширины элемента — иначе не считается «на линии», между двумя
    элементами на полпути прокрутки может не быть ни одного
    сфокусированного, это ожидаемо). */
function applyReelFocusAt(items, itemW, vw, tx) {
  if (!items.length) return;
  const rawIndex = (vw / 2 - tx) / itemW - 0.5;
  const idx = Math.max(0, Math.min(items.length - 1, Math.round(rawIndex)));
  const centerOfIdx = tx + idx * itemW + itemW / 2;
  const onLine = Math.abs(centerOfIdx - vw / 2) < itemW / 2;
  for (let i = 0; i < items.length; i++) items[i].classList.toggle("reel-item-focused", onLine && i === idx);
}

/** Разовый пересчёт фокуса для состояния покоя (превью метода/финальный
    кадр после settle(), см. ниже) — tx читается из собственного же
    инлайн-стиля ленты (parseTranslateX), никакой анимации тут нет. Во
    время самой прокрутки используется не эта функция, а startReelFocusLoop
    (см. ниже) — там положение ленты считается аналитически по времени, не
    читается из DOM вообще. */
function applyReelFocusScale(viewport) {
  const track = viewport.querySelector(".reel-track");
  if (!track) return;
  const items = [...track.children];
  if (!items.length) return;
  const itemW = items[0].getBoundingClientRect().width || 1;
  const vw = viewport.getBoundingClientRect().width;
  applyReelFocusAt(items, itemW, vw, parseTranslateX(track.style.transform));
}

/** Стартует rAF-цикл, непрерывно пересчитывающий фокус-масштаб, пока едет
    лента (без этого элемент «на линии» менялся бы скачком только в конце).
    Положение ленты в момент tick НЕ читается из DOM — вычисляется
    аналитически из прошедшего времени (performance.now() - startTime) и
    той же кривой замедления, что и у самого CSS-перехода (REEL_EASE), от
    startTx к finalTx за duration секунд — то есть JS всегда точно знает,
    где визуально находится лента, независимо от того, как конкретный
    браузер в моменте представляет анимируемый transform. itemW/vw меряются
    один раз при старте (не меняются за время прокрутки). Возвращает
    stop() — renderReel вызывает её в finish(), когда прокрутка
    (transitionend/таймаут-подстраховка) завершилась. */
function startReelFocusLoop(viewport, startTx, finalTx, duration, startTime) {
  const track = viewport.querySelector(".reel-track");
  const items = track ? [...track.children] : [];
  const itemW = items.length ? (items[0].getBoundingClientRect().width || 1) : 1;
  const vw = viewport.getBoundingClientRect().width;
  let raf = requestAnimationFrame(function tick() {
    const elapsed = (performance.now() - startTime) / 1000;
    const progress = duration > 0 ? Math.max(0, Math.min(1, elapsed / duration)) : 1;
    const tx = startTx + (finalTx - startTx) * REEL_EASE(progress);
    applyReelFocusAt(items, itemW, vw, tx);
    raf = requestAnimationFrame(tick);
  });
  return () => cancelAnimationFrame(raf);
}

/** Горизонтальная карусель постеров-кандидатов: строит .reel-track из
    .reel-item (переиспользует и для живого превью метода в состоянии покоя,
    и для самой прокрутки, см. renderMethodPreview/animateWeightedRandom) и
    переводит её translateX-ом так, чтобы .reel-item под индексом targetIndex
    (в исходном массиве candidates) оказался ровно по центру, под
    неподвижным .reel-pointer. Лента всегда строится с запасом кругов ДО и
    ПОСЛЕ цели (см. константы выше) — и в покое, и на финальном кадре после
    прокрутки по обе стороны от указателя есть постеры, а не пустота с одной
    из сторон.
    - animate=false (превью) — лента сразу рисуется в покое на targetIndex,
      без transition.
    - animate=true (сам розыгрыш) — сначала строится несколько кругов по
      кандидатам (REEL_LAPS), затем лента с CSS-замедлением доезжает до того
      же targetIndex; конечный кадр совпадает с тем, что рисует превью для
      того же индекса — один и тот же .reel-item, тот же settle().
    При prefers-reduced-motion (или n<=1) анимация не проигрывается — сразу
    показывается финальное состояние. Каждый вызов строит трек заново, так
    что «Крутить ещё раз» не залипает на кадре предыдущего прогона. */
function renderReel(container, candidates, targetIndex, animate) {
  container.textContent = "";
  const n = candidates.length;
  const doAnimate = !!animate && !prefersReducedMotion() && n > 1;
  // Читаем длительность заново на КАЖДЫЙ вызов (не кэшируем при загрузке
  // страницы) — так смена настройки в панели подхватывается уже следующим
  // прогоном (см. план задачи «настройки продолжительности»).
  const duration = currentDrawDuration();

  const viewport = el("div", "reel-viewport");
  const pointer = el("div", "reel-pointer");
  const track = el("div", "reel-track");

  // n<=1 — кольцевать нечего (один кандидат или пусто), landIndex/sequence
  // тривиальны без модульной арифметики (n=0 сломал бы i % n).
  const leadLaps = doAnimate ? REEL_LAPS : PREVIEW_LEAD_LAPS;
  const landIndex = n > 1 ? leadLaps * n + targetIndex : targetIndex;
  const totalItems = n > 1 ? landIndex + 1 + TRAIL_LAPS * n : n;
  const sequence = [];
  for (let i = 0; i < totalItems; i++) sequence.push(n > 1 ? candidates[i % n] : candidates[i]);

  for (const c of sequence) {
    const item = el("div", "reel-item");
    item.innerHTML = c.posterUrl
      ? `<img class="movie-poster" src="${esc(c.posterUrl)}" alt="">`
      : '<div class="movie-poster"></div>';
    const year = c.year ? ` (${c.year})` : "";
    item.append(el("div", "title", `${c.title || ""}${year}`));
    track.append(item);
  }

  viewport.append(pointer, track);
  container.append(viewport);

  const settle = () => {
    const first = track.firstElementChild;
    const itemW = first ? first.getBoundingClientRect().width : 0;
    const vw = viewport.getBoundingClientRect().width;
    const tx = vw / 2 - (landIndex * itemW + itemW / 2);
    track.style.transform = `translateX(${tx}px)`;
    return tx;
  };

  if (!doAnimate) {
    // Состояние покоя (превью метода или финальный кадр под
    // prefers-reduced-motion) — считаем фокус-масштаб один раз сразу после
    // расстановки, без перехода (сам факт «центр крупнее» — не анимация, но
    // ПЕРЕХОД к нему тут не нужен, см. план задачи 6). Глобальное правило
    // prefers-reduced-motion в конце styles.css и так гасит transition на
    // .reel-item, лишний branch не нужен.
    track.style.transition = "none";
    settle();
    applyReelFocusScale(viewport);
    return Promise.resolve();
  }

  return new Promise(resolve => {
    // Стартуем с 0px без анимации, затем на следующем кадре включаем переход
    // к финальному сдвигу — тот же приём, что и spinWheelTo ниже, иначе
    // браузер схлопнёт оба состояния в один кадр.
    track.style.transition = "none";
    track.style.transform = "translateX(0px)";
    let stopFocusLoop = () => {};
    requestAnimationFrame(() => requestAnimationFrame(() => {
      track.style.transition = "";              // вернуть transition-property/timing-function из styles.css
      track.style.transitionDuration = duration + "s";   // ...но саму длительность — из настроек, не из CSS
      const finalTx = settle();
      // startTime — ровно в момент реального старта перехода (тот же кадр,
      // что и settle()), не раньше — иначе первые тики фокус-цикла посчитают
      // время, когда лента фактически ещё стояла на 0px (см. двойной rAF
      // выше), и разъедутся с реальной картинкой.
      stopFocusLoop = startReelFocusLoop(viewport, 0, finalTx, duration, performance.now());
    }));
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      track.removeEventListener("transitionend", onTrackTransitionEnd);
      stopFocusLoop();
      applyReelFocusScale(viewport);   // точный финальный расчёт — тот, кто на линии, и есть победитель, settle() уже поставил его туда
      resolve();
    };
    // transitionend БАББЛИТСЯ — у каждого .reel-item СВОЙ transform-переход
    // (.15s, см. .reel-item-focused в styles.css), и первый же завершившийся
    // переход укрупнения долетал сюда и триггерил finish() спустя ~150мс
    // после старта прокрутки, а не после реальных нескольких секунд самого
    // движения ленты — отсюда и «первые две карточки работают, дальше
    // ничего»: цикл фокуса убивался почти сразу, а обычный {once:true} на
    // track съедал слушатель именно на этом чужом всплывшем событии. Реагируем
    // только на переход СВОЕГО transform, у которого e.target === track.
    const onTrackTransitionEnd = (e) => { if (e.target === track) finish(); };
    track.addEventListener("transitionend", onTrackTransitionEnd);
    setTimeout(finish, duration * 1000 + 1000);   // подстраховка, если transitionend не пришёл — с запасом под настраиваемую длительность
  });
}

/** Тонкая обёртка над renderReel: находит индекс результата в candidates и
    едет к нему по-настоящему (animate=true) — сам результат уже прислан
    сервером, здесь только анимация. */
function animateWeightedRandom(container, candidates, resultId) {
  const resultIndex = Math.max(0, candidates.findIndex(c => c.kinopoiskId === resultId));
  return renderReel(container, candidates, resultIndex, true);
}

// Свой рендер колеса (SVG-секторы по числу кандидатов), не завязан на
// pointauc.com — размер сектора пропорционален весу кандидата, честно
// отражая вероятность, не только визуал.
const WHEEL_COLORS = ["#ff3d5a", "#7f1d1d", "#ff7a8f", "#c81e3a", "#a13350", "#ffb3c0", "#e0526d", "#5c1420"];

/** Рисует SVG-колесо (секторы по весу кандидата, с названиями фильмов прямо
    в секторах — см. ниже) в container, полностью заменяя его содержимое, и
    оставляет его в покое (без вращения) — так его же используют и как живое
    превью метода (renderMethodPreview), и как стартовый кадр перед
    spinWheelTo. Общая часть между обычным розыгрышем (animateWheel) и каждым
    раундом «На выбывание» (animateElimination) — выбывание крутит то же
    колесо, просто с уменьшающимся набором кандидатов на каждой итерации.
    Каждый <path> сектора помечен data-kp — по этому атрибуту
    animateElimination гасит ровно выбывший сектор. Возвращает {svg, mids} —
    mids нужен spinWheelTo ниже, чтобы знать угол остановки. */
function renderWheelSvg(container, candidates) {
  container.textContent = "";
  const n = candidates.length;
  const totalWeight = candidates.reduce((s, c) => s + (c.weight || 1), 0) || 1;

  const size = 260, r = 122, cx = 130, cy = 130;
  const toXY = (deg, radius) => {
    const rad = (deg * Math.PI) / 180;
    return [cx + radius * Math.sin(rad), cy - radius * Math.cos(rad)];
  };

  let angle = 0;
  const sectorsSvg = [];
  const labelsSvg = [];
  const mids = [];
  candidates.forEach((c, i) => {
    const sweep = 360 * ((c.weight || 1) / totalWeight);
    const startA = angle, endA = angle + sweep;
    const mid = (startA + endA) / 2;
    mids.push(mid);
    const color = WHEEL_COLORS[i % WHEEL_COLORS.length];
    const [x1, y1] = toXY(startA, r);
    const [x2, y2] = toXY(endA, r);
    const largeArc = sweep > 180 ? 1 : 0;
    sectorsSvg.push(`<path data-kp="${c.kinopoiskId}" d="M${cx},${cy} L${x1.toFixed(2)},${y1.toFixed(2)} A${r},${r} 0 ${largeArc} 1 ${x2.toFixed(2)},${y2.toFixed(2)} Z" fill="${color}" stroke="var(--md-sys-color-surface)" stroke-width="1.5"/>`);
    if (n <= 24) {
      // Название читаем от центра наружу вдоль радиуса сектора: точка (lx,ly)
      // на радиусе 20 (около ступицы) и rotate вокруг ЭТОЙ ЖЕ точки на угол,
      // разворачивающий локальный «+x» текста вдоль направления mid (вывод:
      // rotate = mid-90, см. toXY). В левой половине колеса такой поворот
      // читался бы вверх ногами — там добавляем ещё 180° и меняем
      // text-anchor на end, тогда текст всё так же тянется от центра к краю,
      // но не перевёрнут (замена .wheel-legend, см. план задачи 4).
      const [lx, ly] = toXY(mid, 20);
      const rotBase = mid - 90;
      const norm = ((rotBase % 360) + 540) % 360 - 180; // нормализация к (-180,180]
      const flip = norm > 90 || norm < -90;
      const rot = flip ? norm + 180 : norm;
      const anchor = flip ? "end" : "start";
      // Лимит символов — грубо пропорционален углу сектора: у широких
      // секторов (мало кандидатов) название почти целиком, у узких —
      // короче, чтобы не наезжать на соседей. Текст идёт прямой линией от
      // ступицы к краю (не по дуге), поэтому реальный запас по длине почти
      // не зависит от ширины сектора — ограничивать его так жёстко, как
      // раньше, не было нужды; тесно может стать только у самой ступицы при
      // очень большом числе кандидатов, отсюда и остаётся мягкая привязка
      // к sweep, но с гораздо более щедрыми потолком/полом.
      const maxChars = Math.max(12, Math.min(30, Math.round(sweep / 2.2)));
      const title = c.title || "";
      const label = title.length > maxChars ? `${title.slice(0, maxChars - 1).trimEnd()}…` : title;
      const full = `${title}${c.year ? ` (${c.year})` : ""}`;
      labelsSvg.push(
        `<text class="sector-label" x="${lx.toFixed(2)}" y="${ly.toFixed(2)}" text-anchor="${anchor}" ` +
        `transform="rotate(${rot.toFixed(2)} ${lx.toFixed(2)} ${ly.toFixed(2)})"><title>${esc(full)}</title>${esc(label)}</text>`
      );
    }
    angle = endA;
  });

  const wrap = el("div", "wheel-wrap");
  wrap.innerHTML = `
    <div class="wheel-pointer"></div>
    <svg viewBox="0 0 ${size} ${size}"><g>${sectorsSvg.join("")}${labelsSvg.join("")}</g></svg>`;
  container.append(wrap);

  return { svg: wrap.querySelector("svg"), mids };
}

/** Крутит уже отрисованное renderWheelSvg колесо так, чтобы центр сектора
    targetIndex остановился под неподвижным указателем сверху (0°) — колесо
    крутится, указатель нет. При prefers-reduced-motion угол выставляется
    сразу, без перехода. Общая механика вращения для одиночного розыгрыша
    (animateWheel) и каждого раунда выбывания (animateElimination). */
function spinWheelTo(svg, mids, targetIndex) {
  return new Promise(resolve => {
    const reduced = prefersReducedMotion();
    const fullSpins = reduced ? 0 : 6;
    const rotation = fullSpins * 360 - mids[targetIndex];
    // Читаем длительность заново на КАЖДЫЙ прогон (включая каждый раунд
    // animateElimination) — не кэшируем при загрузке страницы, см. план
    // задачи «настройки продолжительности».
    const duration = currentDrawDuration();

    if (reduced) { svg.style.transition = "none"; svg.style.transform = `rotate(${rotation}deg)`; return resolve(); }

    // Стартуем с 0deg без анимации, затем на следующем кадре включаем
    // переход к финальному углу — иначе браузер схлопнёт оба состояния.
    svg.style.transform = "rotate(0deg)";
    requestAnimationFrame(() => requestAnimationFrame(() => {
      svg.style.transitionDuration = duration + "s";   // из настроек, не из CSS .wheel-wrap svg
      svg.style.transform = `rotate(${rotation}deg)`;
    }));
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      svg.removeEventListener("transitionend", onSvgTransitionEnd);
      resolve();
    };
    // transitionend бабблится — у секторов есть свой opacity-переход (см.
    // .wheel-wrap svg path в styles.css, гашение выбывшего в
    // animateElimination), поэтому реагируем только на переход СВОЕГО
    // transform у svg (та же защита, что и в renderReel/finish — см. план
    // задачи «карусель работает только для первых двух»).
    const onSvgTransitionEnd = (e) => { if (e.target === svg) finish(); };
    svg.addEventListener("transitionend", onSvgTransitionEnd);
    setTimeout(finish, duration * 1000 + 800);   // подстраховка, если transitionend не пришёл — с запасом под настраиваемую длительность
  });
}

function animateWheel(container, candidates, resultId) {
  const resultIndex = Math.max(0, candidates.findIndex(c => c.kinopoiskId === resultId));
  const { svg, mids } = renderWheelSvg(container, candidates);
  return spinWheelTo(svg, mids, resultIndex);
}

/** Колесо с выбыванием: один раунд из rounds (пришедших от сервера, см.
    POST /rooms/:id/draw и selection.pickElimination) — это одна прокрутка
    того же renderWheelSvg/spinWheelTo, что и обычное колесо, но целится не в
    результат, а в выбывающего кандидата ЭТОГО раунда; после остановки его
    сектор гасится (opacity), короткая пауза, чтобы можно было уследить, кто
    выбыл. Колесо рисуется ОДИН раз на весь розыгрыш из полного исходного
    candidates (геометрия секторов и mids не пересчитываются между раундами)
    — выбывшие варианты остаются на колесе затемнёнными, а не пропадают, см.
    фидбек пользователя. Порядок и состав раундов сервер уже зафиксировал,
    фронт их не выбирает, только визуализирует. При prefers-reduced-motion
    раунды не проигрываются — колесо сразу встаёт на итоговый результат
    (resultId), без покруток. */
async function animateElimination(container, candidates, rounds, resultId) {
  const resultIndex = Math.max(0, candidates.findIndex(c => c.kinopoiskId === resultId));
  if (prefersReducedMotion() || !rounds || !rounds.length) {
    const { svg, mids } = renderWheelSvg(container, candidates);
    await spinWheelTo(svg, mids, resultIndex);
    return;
  }

  // Раунд = докрутка до выбывающего кандидата НА ТЕКУЩЕМ (ещё не уменьшенном)
  // колесе, короткая пауза с погашенным сектором — чтобы было видно, КТО
  // именно выбыл, — и только ПОСЛЕ этого колесо перерисовывается уже без
  // него (remaining), сектора соседей пересчитываются на освободившееся
  // место. Явно попросили именно так: выбывший должен реально убираться из
  // колеса, а не просто гаснуть навсегда среди остальных.
  let remaining = candidates.slice();
  let { svg, mids } = renderWheelSvg(container, remaining);
  for (const round of rounds) {
    const targetIndex = remaining.findIndex(c => c.kinopoiskId === round.eliminated);
    if (targetIndex === -1) continue;   // рассинхрон с сервером — пропускаем раунд, не роняем анимацию
    await spinWheelTo(svg, mids, targetIndex);
    const sector = svg.querySelector(`path[data-kp="${round.eliminated}"]`);
    if (sector) sector.style.opacity = ".25";
    await new Promise(r => setTimeout(r, 500));
    remaining = remaining.filter(c => c.kinopoiskId !== round.eliminated);
    // Последний раунд (2 -> 1) колесо больше НЕ пересобираем — сектор на
    // единственного оставшегося кандидата был бы просто сплошным кругом без
    // какой-либо интриги. Финальным кадром намеренно остаются эти 2
    // сектора: победитель ярко, последний выбывший — погашенным рядом с ним.
    if (remaining.length > 1) ({ svg, mids } = renderWheelSvg(container, remaining));
  }
}

function showDrawResult(candidates, resultId) {
  const mv = candidates.find(c => c.kinopoiskId === resultId) || {};
  const roomId = drawState.roomId;
  const isMyList = drawState.source === "myList";
  // Переключатель метода и «Крутить» (#drawSetup) остаются на
  // экране и здесь, на финальном экране результата — их больше НЕ прячем
  // (см. план задачи «кнопки не должны пропадать»): чтобы крутить ещё раз,
  // достаточно снова нажать «Крутить», отдельная кнопка «Крутить
  // ещё раз» стала избыточной и убрана. #drawStage (колесо/карусель) уже
  // остановлено на результате анимацией выше (см. план задачи «кнопки под
  // колесом/каруселью»), кнопки результата ложатся под ним.
  const box = $("drawResult");
  box.classList.remove("hidden");
  const year = mv.year ? ` (${mv.year})` : "";
  // «Случайный выбор» уже показывает победителя крупно прямо в самой ленте
  // (см. .reel-item-focused в renderReel/applyReelFocusScale) — отдельная
  // карточка с постером в #drawResult тут избыточна, оставляем только
  // кнопки. У колеса и «На выбывание» увеличить сектор победителя нечем —
  // там карточка с обложкой остаётся, как и раньше (см. план задачи 5).
  const showCard = drawState.method !== "weighted_random";
  box.innerHTML = `
    ${showCard ? `
    <div class="result-card">
      ${mv.posterUrl ? `<img src="${esc(mv.posterUrl)}" alt="">` : ""}
      <h2>${esc(mv.title || "")}${esc(year)}</h2>
    </div>` : ""}
    <div class="row result-actions">
      <button class="btn outlined" id="drawKpBtn">Смотреть</button>
      <button class="btn filled" id="drawWatchedBtn">Отметить просмотренным</button>
    </div>`;
  // Кандидат розыгрыша — это {kinopoiskId,title,year,posterUrl} без
  // watched/inMyList (см. previewCandidates), поэтому inMyList проставляем
  // сами: при розыгрыше ПО ЛИЧНОМУ СПИСКУ фильм в нём заведомо есть, иначе
  // «Отменить» не вернул бы его туда. Копия, а не сам mv — больше её тут
  // никто не читает.
  // kinopoiskId берём из resultId, а не из mv: выше у mv есть защитная ветка
  // `|| {}` на случай рассинхрона с сервером, и в ней ссылка собралась бы на
  // film/undefined. Кнопка «Отметить просмотренным» рядом осталась — это
  // путь подтвердить просмотр, не открывая сторонний сайт.
  $("drawKpBtn").onclick = () => openAndWatch({ kinopoiskId: resultId });
  $("drawWatchedBtn").onclick = () => act(async () => {
    if (isMyList) {
      await api(`/movies/${resultId}/watched`, { method: "POST" });
      location.hash = "#/my-list";
    } else {
      await api(`/rooms/${roomId}/movies/${resultId}/watched`, { method: "POST" });
      location.hash = "#/room/" + roomId;
    }
  }, "Отмечено просмотренным");
}

// ───────────────────────── приглашение ─────────────────────────
async function showJoin(code) {
  showOnly("joinView");
  const data = await act(() => api("/invite/" + code));
  if (!data) { location.hash = "#/"; return; }
  $("joinTitle").textContent = data.title;
  $("joinMembers").textContent = data.members.length
    ? `Участники: ${data.members.join(", ")}`
    : "Участников пока нет.";
  $("joinAlready").classList.toggle("hidden", !data.alreadyMember);
  $("joinBtn").classList.toggle("hidden", data.alreadyMember);
  $("joinBtn").onclick = async () => {
    const r = await act(() => api("/invite/" + code, { method: "POST" }), "Вы в комнате");
    if (r) location.hash = "#/room/" + r.roomId;
  };
}

// ───────────────────────── мои фильмы ─────────────────────────
// Личные фильмовые данные ВНУТРИ этого сервиса (не аккаунт BurningHouse) —
// иконка #serviceProfileBtn в шапке ведёт сюда. Раньше это были ТРИ экрана:
// хаб #/profile с двумя превью по 8 плиток и полные #/watched и #/my-list со
// своей сортировкой и фильтром. Каждый список жил в двух местах, а первой в
// глаза бросалась история, а не то, что ещё предстоит посмотреть. Теперь одна
// секция #myMoviesView с переключателем.
//
// ВКЛАДКА — ЭТО АДРЕС: #/my-list и #/watched. Поэтому showMyMovies не держит
// «какая вкладка активна» ни в переменной, ни в localStorage — её всегда
// приносит роутер, а кнопки переключателя только меняют хэш. Отсюда бесплатно:
// «назад» ходит по вкладкам, старые ссылки и закладки работают, а повторный
// заход перечитывает список заново.
$("serviceProfileBtn").onclick = () => { location.hash = "#/my-list"; };

// Остался ТОЛЬКО для публичного профиля чужого пользователя (см.
// renderPublicPreviewSection ниже) — на своих «Моих фильмах» превью больше
// нет, там сразу полный список с сортировкой и фильтром.
const PROFILE_PREVIEW_LIMIT = 8;

/** tab — "list" (#/my-list, «Хочу посмотреть») либо "watched" (#/watched,
    «Просмотрено»). Грузит ТОЛЬКО список активной вкладки: показать оба разом
    всё равно нечем, а лишний GET на каждом переключении ни к чему.
    Контролы/подпись «пусто»/сетка неактивной вкладки прячутся целиком, а сам
    переключатель виден всегда — иначе с пустой вкладки было бы не уйти. */
async function showMyMovies(tab) {
  showOnly("myMoviesView");
  const isList = tab === "list";
  document.title = isList ? "Что смотрим? — хочу посмотреть" : "Что смотрим? — просмотрено";
  // Тот же приём, что у переключателей витрины (applyShowcaseView выше) —
  // активную кнопку .mini-seg помечает класс .sel.
  $("myMoviesTabListBtn").classList.toggle("sel", isList);
  $("myMoviesTabWatchedBtn").classList.toggle("sel", !isList);
  // [hidden], а не .hidden-класс — тот же идиом, что и везде в этом файле:
  // [hidden]{display:none !important} гарантированно выигрывает у
  // компонентных .row/.movie-grid с их собственным display.
  for (const id of ["myListControls", "myListEmpty", "myListItems"]) $(id).hidden = !isList;
  for (const id of ["watchedControls", "watchedEmpty", "watchedList"]) $(id).hidden = isList;
  // Порядок важен: загрузка ниже уточняет hidden у «пусто» и контролов по
  // фактической длине списка, поэтому идёт ПОСЛЕ грубого скрытия по вкладке.
  if (isList) await loadMyList();
  else await loadWatched();
}
$("myMoviesTabListBtn").onclick = () => { location.hash = "#/my-list"; };
$("myMoviesTabWatchedBtn").onclick = () => { location.hash = "#/watched"; };

/** Перечитать ТЕКУЩУЮ вкладку, какая бы ни была открыта. Нужно импорту: он
    наполняет оба списка разом, а какая вкладка на экране — решает адрес, не
    он. Раньше там стоял showMyMovies("list"), и после импорта с открытой
    «Просмотрено» вкладка с адресом разъезжались: в адресе #/watched, на
    экране список на просмотр — а кнопка «Просмотрено» после этого вообще
    переставала работать, потому что она только присваивает location.hash, а
    он уже такой, и hashchange не стреляет. */
function reloadMyMoviesTab() {
  return showMyMovies(location.hash === "#/watched" ? "watched" : "list");
}

/** Сортировка+фильтр списков «Что мы смотрели»/«Мой список» — целиком на
    клиенте: оба списка и так приходят одним GET разом (личная история, не
    тысячи записей, как у витрины «Из базы», где ради этого гоняют
    limit/offset на сервер), второй раз ходить в сеть ради смены сортировки
    незачем. getAvgScore/getMyScore читают показатель из СВОЕЙ формы ответа
    (watched — верхний уровень it.avgScore/it.myScore, мой список —
    it.movie.avgScore, своей оценки у ещё не просмотренного фильма нет,
    getMyScore тогда null — myscore_* сортировки такому списку и не
    предлагаются, см. HTML). "recent" — ключ по умолчанию, ни на что не
    матчится в cmp ниже, список просто остаётся в порядке, каком его отдал
    сервер (ORDER BY watched_at/added_at DESC — то же самое «недавние
    сверху»), пересортировывать незачем. */
function sortAndFilterMovies(items, sortKey, genre, getAvgScore, getMyScore) {
  const list = genre ? items.filter(it => (it.movie.genres || []).includes(genre)) : items.slice();
  const cmp = {
    title_asc: (a, b) => a.movie.title.localeCompare(b.movie.title, "ru"),
    title_desc: (a, b) => b.movie.title.localeCompare(a.movie.title, "ru"),
    year_desc: (a, b) => (b.movie.year || 0) - (a.movie.year || 0),
    year_asc: (a, b) => (a.movie.year || 0) - (b.movie.year || 0),
    rating_desc: (a, b) => (getAvgScore(b) ?? -1) - (getAvgScore(a) ?? -1),
    rating_asc: (a, b) => (getAvgScore(a) ?? -1) - (getAvgScore(b) ?? -1),
    myscore_desc: getMyScore ? (a, b) => (getMyScore(b) ?? -1) - (getMyScore(a) ?? -1) : null,
    myscore_asc: getMyScore ? (a, b) => (getMyScore(a) ?? -1) - (getMyScore(b) ?? -1) : null,
  }[sortKey];
  if (cmp) list.sort(cmp);
  return list;
}

/** <option> фильтра жанров — только те, что реально встречаются в items,
    по алфавиту, «Все жанры» первым. Пересобирается при каждой загрузке
    списка (loadWatched/loadMyList) — набор жанров меняется вместе со
    списком. Сохраняет текущий выбор, если он всё ещё встречается. */
function populateGenreOptions(selectEl, items) {
  const current = selectEl.value;
  const genres = [...new Set(items.flatMap(it => it.movie.genres || []))].sort((a, b) => a.localeCompare(b, "ru"));
  selectEl.innerHTML = `<option value="">Все жанры</option>` + genres.map(g => `<option value="${esc(g)}">${esc(g)}</option>`).join("");
  if (genres.includes(current)) selectEl.value = current;
}

// ───────────────────────── что мы смотрели ─────────────────────────
let watchedRaw = [];
async function loadWatched() {
  const data = await act(() => api("/watched"));
  if (!data) return;
  watchedRaw = data.movies;
  $("watchedEmpty").hidden = watchedRaw.length > 0;
  $("watchedControls").hidden = watchedRaw.length === 0;
  populateGenreOptions($("watchedGenreSelect"), watchedRaw);
  renderWatchedFiltered();
}
function renderWatchedFiltered() {
  const list = sortAndFilterMovies(
    watchedRaw, $("watchedSortSelect").value, $("watchedGenreSelect").value,
    it => it.avgScore, it => it.myScore
  );
  renderWatchedInto($("watchedList"), list, () => showMyMovies("watched"));
}
$("watchedSortSelect").onchange = renderWatchedFiltered;
$("watchedGenreSelect").onchange = renderWatchedFiltered;

// Тонкая обёртка вокруг renderMovieTile — своё тут только меню («Добавить в
// комнату», подгружает список комнат лениво при открытии; «Убрать из
// просмотренных» — на случай случайного клика по «Отметить просмотренным»,
// DELETE .../watched на бэке сбрасывает только watched, оценку не трогает)
// и merge personal myScore в mv: watchedList на бэке отдаёт его отдельным
// полем it.myScore (не внутри moviePayload — там уже занято
// avgScore/ratingCount из того же подзапроса), renderMovieTile/
// openMovieInfoModal читают его прямо с mv.
// onChange — перечитать список после «Убрать из просмотренных», тот же
// приём, что у renderMyListInto («Убрать из списка»): вызывающая сторона
// решает, что перечитывать (сейчас это showMyMovies("watched")), сама
// функция об этом не знает — поэтому её же переиспользует и чужой профиль.
function renderWatchedInto(container, items, onChange) {
  container.textContent = "";
  for (const it of items) {
    // watched: true — вручную. watchedList на бэке не тащит подзапрос
    // my_watched (все строки тут и так watched=1), поэтому moviePayload
    // оставляет поле undefined, а меню плитки сочло бы фильм непросмотренным
    // и предложило бы отметить его заново — хотя watchedList по определению
    // отдаёт только просмотренное.
    const mv = Object.assign(it.movie, { myScore: it.myScore, watched: true });
    const menu = renderCardMenu([
      {
        label: "Добавить в комнату",
        onClick: async menu => {
          menu.innerHTML = '<p class="muted" style="padding:.5em .8em">Загрузка…</p>';
          const data = await act(() => api("/rooms"));
          if (!data || menu.hidden) return;
          menu.innerHTML = "";
          renderRoomPicker(menu, mv.kinopoiskId, data.rooms, () => closeCardMenu());
        },
      },
      {
        label: "Убрать из просмотренных", danger: true,
        onClick: () => act(async () => {
          closeCardMenu();
          await api(`/movies/${mv.kinopoiskId}/watched`, { method: "DELETE" });
          if (onChange) await onChange();
        }, "Убрано из просмотренных"),
      },
    ]);
    container.append(renderMovieTile(mv, { menu }));
  }
}

// ───────────────────────── личный список на просмотр ─────────────────────────
// Глобально, без привязки к комнате (см. план задачи 1) — GET/POST/DELETE
// /api/my-list. Добавляют сюда через модалку «Фильм» (её меню
// renderAddToMenu, «В личный список» — открывается кликом по строке
// глобального поиска в шапке или на главной, см. renderSearchResultRow);
// открыть на Кинопоиске, убрать из списка или закинуть в конкретную комнату
// — всё через саму карточку (renderMyListInto).
let myListRaw = [];
async function loadMyList() {
  const data = await act(() => api("/my-list"));
  if (!data) return;
  myListRaw = data.movies;
  $("myListEmpty").hidden = myListRaw.length > 0;
  $("myListControls").hidden = myListRaw.length === 0;
  populateGenreOptions($("myListGenreSelect"), myListRaw);
  renderMyListFiltered();
  // Тот же порог, что и у «Крутить» в комнате (renderMovies) — розыгрыш
  // одного фильма ничего не решает, хоть сервер такое и не запрещает.
  // Считаем от ПОЛНОГО списка, не отфильтрованного — фильтр тут просто
  // способ посмотреть, крутить жребий по подмножеству никто не просил.
  $("myListDrawBtn").hidden = myListRaw.length < 2;
}
function renderMyListFiltered() {
  const list = sortAndFilterMovies(
    myListRaw, $("myListSortSelect").value, $("myListGenreSelect").value,
    it => it.movie.avgScore, null
  );
  renderMyListInto($("myListItems"), list, () => showMyMovies("list"));
}
$("myListSortSelect").onchange = renderMyListFiltered;
$("myListGenreSelect").onchange = renderMyListFiltered;
$("myListDrawBtn").onclick = () => { location.hash = "#/my-list/draw"; };

/** onChange зовётся после «Убрать из списка» — перечитать список
    (showMyMovies("list")): карточка должна исчезнуть, а «Крутить» —
    пересчитать свой порог по новой длине.
    Тонкая обёртка вокруг renderMovieTile — своё тут только меню («Добавить
    в комнату»/«Убрать из списка»). avgScore/ratingCount/myScore уже внутри
    it.movie — personalList на бэке сама их подбирает (см. server.js), в
    отличие от watchedList мёржить тут ничего не нужно. */
function renderMyListInto(container, items, onChange) {
  container.textContent = "";
  for (const it of items) {
    // inMyList: true — вручную, как и watched в renderWatchedInto. Запрос
    // personalList на бэке не тащит подзапрос in_my_list (все строки тут и так
    // ИЗ личного списка), поэтому moviePayload оставляет поле undefined, а
    // меню плитки по нему решает, предлагать «В личный список» или «Убрать из
    // списка».
    const mv = Object.assign(it.movie, { inMyList: true });
    // Обычно фильм в личном списке ещё не просмотрен (глобальная отметка
    // «просмотрено» сама убирает его отсюда — см. GET /movies/:id/watched на
    // бэке), НО: если его отметили просмотренным через комнату (POST
    // /rooms/:id/movies/:kpId/watched — тот путь personal_list не трогает,
    // это два разных факта, см. комментарий там), запись тут переживает
    // просмотр. mv.watched (см. personalList в server.js) — на этот случай:
    // тогда предлагаем снять отметку, а не поставить её повторно (баг,
    // с которого начался этот тред: «Отметить просмотренным» было видно и
    // для уже просмотренного).
    const buildMenu = () => {
      const watchedItem = mv.watched
        ? {
            label: "Убрать из просмотренных", danger: true,
            // Сначала вернуть в список, потом снять отметку: POST /my-list
            // идёт через ensureMovieCached и может упасть, а в обратном
            // порядке падение оставило бы фильм нигде.
            // Фильм попал в это состояние через комнату (тот путь
            // personal_list не трогает) либо импортом. POST ниже
            // идемпотентен: если запись в списке уцелела, он ничего не
            // меняет, а если её удалила оценка — возвращает.
            onClick: () => act(async () => {
              closeCardMenu();
              await api("/my-list", { method: "POST", body: { kinopoiskId: mv.kinopoiskId } });
              await api(`/movies/${mv.kinopoiskId}/watched`, { method: "DELETE" });
              mv.watched = false;
              mv.inMyList = true;
              await onChange();
            }, "Убрано из просмотренных"),
          }
        : {
            label: "Отметить просмотренным",
            // Тот же глобальный эндпоинт, что и у «Отметить просмотренным» на
            // экране розыгрыша (см. showDrawResult) — сам убирает фильм из
            // личного списка на сервере, onChange() тут просто перечитывает
            // список, чтобы карточка пропала и с экрана.
            onClick: () => act(async () => {
              closeCardMenu();
              await api(`/movies/${mv.kinopoiskId}/watched`, { method: "POST" });
              await onChange();
            }, "Отмечено просмотренным"),
          };
      return renderCardMenu([
        watchedItem,
        {
          label: "Добавить в комнату",
          onClick: async menu => {
            menu.innerHTML = '<p class="muted" style="padding:.5em .8em">Загрузка…</p>';
            const data = await act(() => api("/rooms"));
            if (!data || menu.hidden) return;   // закрыли меню, пока список комнат летел
            menu.innerHTML = "";
            renderRoomPicker(menu, mv.kinopoiskId, data.rooms, () => closeCardMenu());
          },
        },
        {
          label: "Убрать из списка", danger: true,
          onClick: () => act(async () => {
            closeCardMenu();
            await api(`/my-list/${mv.kinopoiskId}`, { method: "DELETE" });
            await onChange();
          }, "Убрано из списка"),
        },
      ]);
    };
    const menu = buildMenu();
    // listMark: false — закладку личного списка тут не рисуем: страница и
    // есть личный список, уголок на каждой плитке ничего бы не различал
    // (см. syncListMark в renderMovieTile).
    container.append(renderMovieTile(mv, { menu, onChange, listMark: false }));
  }
}

// ───────────────────────── публичный профиль пользователя ─────────────────────────
// #/user/:username — см. GET /api/users/:username в server.js. Полностью
// публичный маршрут, работает и для анонимного посетителя (optionalAuth) —
// пользователь явно решил не скрывать оценки/список ни от друзей, ни от
// посторонних (см. обсуждение фичи «Друзья»).
async function showPublicProfile(username) {
  // Ссылка на профиль может прийти прямо из открытой модалки «Фильм» или из
  // модалки «Оценки друзей» поверх неё (см. friendsMarksHtml/
  // openFriendsMarksModal) — закрываем обе, иначе публичный профиль
  // отрисуется ПОД всё ещё открытым бэкдропом.
  closeModal("friendsMarksModalBackdrop");
  closeModal("movieInfoModalBackdrop");
  showOnly("publicProfileView");
  const data = await act(() => api(`/users/${encodeURIComponent(username)}`, { optionalAuth: true }));
  if (!data) { location.hash = "#/"; return; }
  document.title = `Что смотрим? — ${data.name || data.username}`;
  $("publicProfileAvatar").textContent = avatarInitial(data.name, data.username);
  $("publicProfileName").textContent = data.name || data.username;
  $("publicProfileUsername").textContent = "@" + data.username;
  $("publicProfileWatchedEmpty").hidden = data.watched.length > 0;
  $("publicProfileWishlistEmpty").hidden = data.wishlist.length > 0;
  // watched включает и оценённые (в т.ч. оценённые без отдельной отметки
  // «просмотрено» — см. publicWatched на бэке), тогда бейдж на плитке
  // показывает оценку владельца профиля; отдельной секции «Оценки» больше
  // нет, она слита с «Просмотрено».
  // Превью+«Показать все» — тот же приём, что на «Мои фильмы»
  // (PROFILE_PREVIEW_LIMIT ниже по файлу): сервер и так отдаёт оба списка
  // целиком без лимита (GET /api/users/:username), поэтому «Показать все»
  // просто дорисовывает уже полученные данные — новый запрос не нужен.
  renderPublicProfileSection($("publicProfileWatchedList"), $("publicProfileWatchedMoreBtn"), data.watched, mv => mv.score);
  renderPublicProfileSection($("publicProfileWishlistList"), $("publicProfileWishlistMoreBtn"), data.wishlist, () => null);
}

/** Обёртка вокруг renderPublicMoviesInto с превью в PROFILE_PREVIEW_LIMIT
    штук и кнопкой «Показать все». ЕДИНСТВЕННОЕ место, где превью ещё
    осталось: на своих «Моих фильмах» оно уехало вместе с хабом (там теперь
    сразу полный список с сортировкой, см. showMyMovies), а у чужого профиля
    полного экрана нет — нет и страниц вида #/user/:username/watched, поэтому
    «Показать все» просто дорисовывает то, что уже есть в data целиком (см.
    showPublicProfile), и обратно к превью не сворачивается. */
function renderPublicProfileSection(container, moreBtn, items, scoreOf) {
  const fitsPreview = items.length <= PROFILE_PREVIEW_LIMIT;
  moreBtn.hidden = fitsPreview;
  renderPublicMoviesInto(container, fitsPreview ? items : items.slice(0, PROFILE_PREVIEW_LIMIT), scoreOf);
  moreBtn.onclick = () => {
    moreBtn.hidden = true;
    renderPublicMoviesInto(container, items, scoreOf);
  };
}

/** Плитки чужого профиля — тот же .movie-tile, что и везде, но БЕЗ меню
    действий (тут нечем управлять — не свой список) и со своим кружком
    оценки (.public-rating-badge — см. styles.css): mv.myScore на плитке
    means «ваша оценка», а тут кружок должен показывать оценку ВЛАДЕЛЬЦА
    профиля, поэтому renderMovieTile/renderRatingBadge (интерактивные, свои)
    тут не подходят — рисуем сами. Клик по плитке всё равно открывает
    обычную модалку «Фильм» (renderMovieInfoModal) — это нормально, там речь
    уже о ВАШЕМ отношении к фильму (расставить свою оценку и т.п.), не о
    хозяине профиля. */
function renderPublicMoviesInto(container, items, scoreOf) {
  container.textContent = "";
  for (const mv of items) {
    const tile = el("div", "movie-tile");
    tile.setAttribute("role", "button");
    tile.tabIndex = 0;
    tile.innerHTML = `
      <div class="movie-tile-poster-wrap">
        ${mv.posterUrl ? `<img class="movie-poster" src="${esc(mv.posterUrl)}" alt="">` : '<div class="movie-poster"></div>'}
      </div>
      <div class="movie-tile-title-row">
        <div class="movie-tile-title-col">
          <div class="title">${esc(mv.title)}</div>
          ${mv.year ? `<div class="muted sub">${esc(mv.year)}</div>` : ""}
        </div>
      </div>`;
    const score = scoreOf(mv);
    if (score != null) {
      const badge = el("div", "public-rating-badge", String(score));
      tile.querySelector(".movie-tile-poster-wrap").append(badge);
    }
    // Открываем модалку по МИНИМАЛЬНОМУ объекту (только kinopoiskId), не
    // готовым mv с этой плитки: у mv тут уже есть director/actors/description
    // (из публичного профиля), так что openMovieInfoModal решила бы, что
    // подробности уже загружены (см. hasSomething там), и пропустила бы
    // собственный GET /movies/:id — а это ЕДИНСТВЕННЫЙ источник ВАШЕЙ
    // (не владельца профиля) оценки этого фильма, myScore. Без такого
    // фетча звёзды в модалке показали бы «не оценено», даже если вы сами
    // этот фильм уже оценили.
    const openInfo = () => openMovieInfoModal({ kinopoiskId: mv.kinopoiskId });
    tile.onclick = () => openInfo();
    tile.addEventListener("keydown", e => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openInfo(); }
    });
    container.append(tile);
  }
}

// ───────────────────────── друзья: список и управление ─────────────────────────
// #/friends — тонкая обёртка над GET/POST/DELETE /api/friends/* в server.js
// (сам он просто проксирует в Auth тем же Bearer-токеном, см. там
// authFriendsRequest). Друзья — общий список на все сервисы BurningHouse, не
// свойство именно Movies, но раз Auth открыл управление другим сервисам —
// удобнее отправить/принять заявку прямо тут, чем уводить на auth-кабинет.
// Страница личная (isPersonalHash), доступна только вошедшим — поэтому, в
// отличие от renderAddToMenu на публичных плитках, кнопки здесь без
// requireAuth(): без входа сюда просто не попасть, route() уже проверила.

/** Буква в кружке аватара — одна на весь сервис: и строка друга, и
    #publicProfileAvatar берут её отсюда, иначе страницы разъехались бы по
    мелочам. Цепочка падений до "?" — не паранойя: name у Auth бывает пустым
    (там это либо display_name, либо username).
    Спред, а не [0]: у строки индексация идёт по кодовым единицам UTF-16, и
    имя, начинающееся с эмодзи («🎬 Кинофил»), давало половину суррогатной
    пары — в кружке рисовался «тофу». Спред режет по кодовым точкам. */
function avatarInitial(name, username) {
  return [...String(name || username || "?")][0].toUpperCase();
}

/** Строка человека — аватар, имя с логином и правая область действий.
    Ссылка одна на весь блок имени, а не только на само имя: по решению
    дизайна в профиль уводит клик по ЛЮБОМУ месту строки, и делает это
    .friend-row-link::after — псевдоэлемент, растянутый на всю .friend-row
    (внутрь <a> кнопки положить нельзя, разметка была бы невалидной, см.
    styles.css). Кнопки перекрывают этот псевдоэлемент просто потому, что
    позиционированы и идут позже в DOM, — z-index у .friend-actions НЕ ставить,
    почему именно, написано в styles.css.
    href ставим свойством, а не через innerHTML — поэтому тут
    encodeURIComponent (кодирование для URL), а не esc (экранирование для
    HTML); роутер всё равно принимает только [A-Za-z0-9_.-] (см. pubUser).
    actions — [{label, icon, danger, onClick}], видимые кнопки. С icon это
    круглая icon-btn, где label уходит в title/aria-label (так сделаны
    «Принять»/«Отклонить» у заявок), без icon — обычная текстовая .btn.
    opts.menu — готовый renderCardMenu(...), встаёт после кнопок; нужен там,
    где действие одно и опасное (удаление друга), см. showFriends. */
function renderFriendRow(container, person, actions, opts = {}) {
  const li = el("li", "friend-row");
  li.append(el("div", "avatar avatar-sm", avatarInitial(person.name, person.username)));

  const link = el("a", "friend-row-link");
  link.href = `#/user/${encodeURIComponent(person.username)}`;
  link.append(el("span", "friend-row-name", person.name));
  // Логин второй строкой — только если он отличается от отображаемого имени:
  // в Auth name — либо display_name, либо тот же username, и тогда «@login»
  // под именем был бы просто повтором.
  if (person.name !== person.username) link.append(el("span", "friend-row-login muted", `@${person.username}`));
  li.append(link);

  const right = el("span", "friend-actions");
  for (const a of actions) {
    const btn = a.icon
      ? el("button", "icon-btn xs" + (a.danger ? " danger" : " tonal"))
      : el("button", "btn outlined sm" + (a.danger ? " danger" : ""), a.label);
    btn.type = "button";
    if (a.icon) {
      // Безопасной подписи у круглой кнопки нет — поэтому и title (мышь), и
      // aria-label (скринридер): без них на экране остался бы голый значок.
      btn.innerHTML = a.icon;
      btn.title = a.label;
      btn.setAttribute("aria-label", a.label);
    }
    btn.onclick = a.onClick;
    right.append(btn);
  }
  if (opts.menu) right.append(opts.menu);
  li.append(right);
  container.append(li);
}

/** Счётчик в заголовке секции — «· N». Пустая строка, а не «· 0»: секции
    заявок при нуле скрыты целиком, а у друзей ноль и так виден по
    #friendsListEmpty, и «· 0» рядом с ним был бы просто шумом. */
function setFriendsCount(id, n) {
  // Пробел перед «·» даёт сама разметка (между текстом h2 и <span>).
  $(id).textContent = n ? `· ${n}` : "";
}

async function showFriends() {
  showOnly("friendsView");
  document.title = "Что смотрим? — друзья";
  const data = await act(() => api("/friends"));
  if (!data) return;

  $("friendInviteLinkInput").value = data.inviteLink || "";

  // Порядок блоков тут — ровно порядок секций на странице (см. index.html):
  // входящие, друзья, исходящие.
  const incoming = data.incoming || [];
  $("friendsIncomingWrap").hidden = incoming.length === 0;
  setFriendsCount("friendsIncomingCount", incoming.length);
  const incomingList = $("friendsIncomingList");
  incomingList.textContent = "";
  for (const p of incoming) {
    renderFriendRow(incomingList, p, [
      {
        label: "Принять заявку", icon: CHECK_ICON,
        onClick: () => act(async () => {
          await api(`/friends/${p.requestId}/accept`, { method: "POST" });
          await showFriends();
        }, "Заявка принята"),
      },
      {
        label: "Отклонить заявку", icon: CROSS_ICON, danger: true,
        onClick: () => act(async () => {
          await api(`/friends/${p.requestId}`, { method: "DELETE" });
          await showFriends();
        }, "Заявка отклонена"),
      },
    ]);
  }

  const friends = data.friends || [];
  $("friendsListEmpty").hidden = friends.length > 0;
  setFriendsCount("friendsCount", friends.length);
  const friendsList = $("friendsList");
  friendsList.textContent = "";
  for (const p of friends) {
    // Действие у друга одно и опасное — поэтому оно в меню «…», а не красной
    // кнопкой в каждой строке: промахнуться по списку из десяти человек
    // дороже, чем лишний раз кликнуть (решение дизайна). У заявок наоборот,
    // кнопки видимые: там действие и есть смысл строки, и их два.
    // Заголовок меню переопределяем — дефолтные «Действия с фильмом» из
    // renderCardMenu тут были бы просто неправдой.
    const menu = renderCardMenu([
      {
        label: "Удалить из друзей", danger: true,
        onClick: () => {
          closeCardMenu();
          // Имя двоеточием, а не «Удалить Аня из друзей?»: русский винительный
          // падеж для произвольного имени не построить, а так формулировка
          // верна для любого — хоть «Аня», хоть «pete».
          if (!confirm(`Удалить из друзей: ${p.name}?`)) return;
          act(async () => {
            await api(`/friends/${p.friendshipId}`, { method: "DELETE" });
            await showFriends();
          }, "Удалено из друзей");
        },
      },
    ], { title: "Действия" });
    renderFriendRow(friendsList, p, [], { menu });
  }

  const outgoing = data.outgoing || [];
  $("friendsOutgoingWrap").hidden = outgoing.length === 0;
  setFriendsCount("friendsOutgoingCount", outgoing.length);
  const outgoingList = $("friendsOutgoingList");
  outgoingList.textContent = "";
  for (const p of outgoing) {
    renderFriendRow(outgoingList, p, [
      {
        label: "Отменить", danger: true,
        onClick: () => act(async () => {
          await api(`/friends/${p.requestId}`, { method: "DELETE" });
          await showFriends();
        }, "Заявка отменена"),
      },
    ]);
  }
}

/** Панель «Добавить». Её состояние НАРОЧНО живёт отдельно от showFriends():
    та перерисовывает только <ul> со строками, а панель — статическая
    разметка. Иначе принятая заявка (showFriends() внутри act) схлопывала бы
    открытую панель и стирала недобранный в поле логин. */
function setFriendsAddPanelOpen(open) {
  $("friendsAddPanel").hidden = !open;
  $("friendsAddToggleBtn").setAttribute("aria-expanded", String(open));
  if (open) $("friendAddInput").focus();
}
$("friendsAddToggleBtn").onclick = () => setFriendsAddPanelOpen($("friendsAddPanel").hidden);

$("friendAddBtn").onclick = () => {
  // Проверка ДО act() — тот же приём, что и у requireAuth() в
  // renderAddToMenu: ранний return изнутри колбэка act() выглядел бы для
  // неё обычным успехом.
  const username = $("friendAddInput").value.trim();
  if (!username) return;
  act(async () => {
    // Auth сам решает self/already_friends/already_requested (см. FRIEND_ERR
    // в Auth/server.js) — а если этот логин уже прислал заявку ВАМ, ваша
    // отправка сразу превращается в принятие (result.accepted) — сообщение
    // об этом честно отличается от «заявка отправлена», иначе выглядело бы
    // так, будто до дружбы ещё ждать ответа, хотя вы уже друзья.
    const result = await api("/friends/request", { method: "POST", body: { username } });
    $("friendAddInput").value = "";
    await showFriends();
    snack(result.accepted ? "Уже были у вас в заявках — теперь друзья" : "Заявка отправлена");
  });
};
$("friendAddInput").addEventListener("keydown", e => { if (e.key === "Enter") $("friendAddBtn").click(); });

$("friendInviteCopyBtn").onclick = () => act(async () => {
  await navigator.clipboard.writeText($("friendInviteLinkInput").value);
}, "Ссылка скопирована");
$("friendInviteRegenBtn").onclick = () => act(async () => {
  const data = await api("/friends/invite/regenerate", { method: "POST" });
  $("friendInviteLinkInput").value = data.inviteLink || "";
}, "Ссылка обновлена");

// ───────────────────────── пошаговое обучение ─────────────────────────
// Автозапуск один раз для новых пользователей (localStorage-флаг —
// per-браузер, не per-аккаунт: сознательно, своего профиля настроек у
// сервиса нет, а заводить это ради одного флага избыточно). Флаг ставится
// СРАЗУ при автозапуске (maybeStartTour), а не по завершении — иначе уход
// с середины (клик по комнате, переход по ссылке) показывал бы тур заново
// при каждом следующем визите. Повторно посмотреть — «Показать обучение» в
// окне аккаунта (accountModalTour выше), тот всегда стартует независимо от
// флага. Все цели шагов — статичная разметка главной, которая есть у любого
// пользователя сразу после входа, даже без единой комнаты/фильма в кэше
// (жанровые полки/витрину «Из базы» намеренно не подсвечиваем — у нового
// пользователя там пока пусто, см. tourStepVisible).
const TOUR_DONE_KEY = "movies.tour.done";
const TOUR_STEPS = [
  {
    title: "Добро пожаловать в «Что смотрим»",
    text: "Покажем в нескольких шагах, что где лежит — это займёт меньше минуты. В любой момент можно закрыть крестиком или Esc.",
  },
  {
    target: () => $("roomActionsRow"),
    title: "Комнаты",
    text: "Комната — общий список фильмов с друзьями: очередь, история просмотров и совместный выбор, что смотреть. Создайте свою или присоединитесь по коду приглашения.",
  },
  {
    target: () => $("homeSearchWrap"),
    title: "Поиск фильмов",
    text: "Ищите фильм по названию и сразу добавляйте в комнату или в свой личный список — без похода на отдельный экран.",
  },
  {
    target: () => $("globalSearchWrap"),
    title: "Поиск в любом месте",
    text: "Тот же поиск есть в шапке — доступен с любого экрана сервиса, не только с главной.",
  },
  {
    target: () => $("serviceProfileBtn"),
    title: "Мои фильмы",
    text: "Здесь — что вы уже посмотрели и что хотите посмотреть, отдельно от комнат: оценки, история и личный список.",
  },
  {
    target: () => $("accountMenuWrap"),
    title: "Аккаунт и тема",
    text: "Тема оформления и аккаунт — здесь же. Это обучение можно открыть снова через это окно, если понадобится.",
  },
  {
    title: "Готово",
    text: "Теперь вы знаете, что где искать. Приятного просмотра.",
  },
];

let tourStepIndex = -1; // -1 — тур не запущен
let tourReposition = null; // текущий обработчик resize/scroll, снимается в endTour
let tourEls = null;        // {spotlight, tooltip, stepLabel, title, text, backBtn, nextBtn} — см. buildTourDom

function tourActive() { return tourStepIndex >= 0; }

/** Строит DOM тура заново при каждом запуске и полностью удаляет его в
    endTour(), а не переиспользует статический узел через hidden (как
    остальные модалки в этом файле). Так обошли живьём обнаруженный баг:
    у #tourSpotlight/#tourTooltip, существовавших в разметке со старта
    страницы под [hidden], после снятия hidden И явной установки
    width/height инлайн-стилями offsetWidth/getBoundingClientRect
    продолжали отдавать 0 — при том, что те же самые width/height у
    СВЕЖЕСОЗДАННОГО через document.createElement узла считались верно сразу
    же. Пересоздание при каждом запуске — самый надёжный обход, а тур и так
    не настолько частая операция, чтобы экономить на пересборке DOM. */
function buildTourDom() {
  const spotlight = el("div");
  spotlight.id = "tourSpotlight";

  const tooltip = el("div");
  tooltip.id = "tourTooltip";
  tooltip.setAttribute("role", "dialog");
  tooltip.setAttribute("aria-modal", "true");
  tooltip.innerHTML = `
    <button class="icon-btn xs" type="button" title="Пропустить" aria-label="Пропустить обучение">
      <svg class="icon" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>
    </button>
    <div class="muted tour-step-label"></div>
    <h3></h3>
    <p></p>
    <div class="tour-actions">
      <button class="btn" type="button">Назад</button>
      <button class="btn filled" type="button">Далее</button>
    </div>`;
  document.body.append(spotlight, tooltip);

  const closeBtn = tooltip.querySelector(".icon-btn");
  const [backBtn, nextBtn] = tooltip.querySelectorAll(".tour-actions .btn");
  closeBtn.onclick = endTour;
  backBtn.onclick = tourPrev;
  nextBtn.onclick = tourNext;

  return {
    spotlight, tooltip, backBtn, nextBtn,
    stepLabel: tooltip.querySelector(".tour-step-label"),
    title: tooltip.querySelector("h3"),
    text: tooltip.querySelector("p"),
  };
}

/** Шаг без target — всегда «видим» (приветствие/прощание, показываются по
    центру экрана). Шаг с target — виден, только если элемент существует и
    реально занимает место на экране (не hidden где-то выше по дереву, не
    свёрнут в 0×0) — тот же смысл, что у обычных .hidden-проверок в остальном
    коде, просто через getBoundingClientRect, а не сам DOM-атрибут: элемент
    технически присутствует всегда, скрывает его родительский <section>. */
function tourStepVisible(step) {
  if (!step.target) return true;
  const el = step.target();
  if (!el) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

function tourFindVisible(from, dir) {
  let i = from;
  while (i >= 0 && i < TOUR_STEPS.length && !tourStepVisible(TOUR_STEPS[i])) i += dir;
  return i;
}

/** Позиционирует и подсветку, и подсказку под текущий tourStepIndex — общая
    точка, на которую опираются старт/далее/назад/resize/scroll: она ничего
    не решает про смену шага, только рисует уже выбранный. */
function tourRender() {
  const step = TOUR_STEPS[tourStepIndex];
  const targetEl = step.target ? step.target() : null;
  const { spotlight, tooltip, stepLabel, title, text, backBtn, nextBtn } = tourEls;

  let targetRect = null;
  if (targetEl) {
    spotlight.classList.remove("tour-no-target");
    const pad = 8;
    const r = targetEl.getBoundingClientRect();
    spotlight.style.left = `${r.left - pad}px`;
    spotlight.style.top = `${r.top - pad}px`;
    spotlight.style.width = `${r.width + pad * 2}px`;
    spotlight.style.height = `${r.height + pad * 2}px`;
    targetRect = r;
  } else {
    spotlight.classList.add("tour-no-target");
    spotlight.style.left = "0px";
    spotlight.style.top = "0px";
    spotlight.style.width = "0px";
    spotlight.style.height = "0px";
  }

  stepLabel.textContent = `Шаг ${tourStepIndex + 1} из ${TOUR_STEPS.length}`;
  title.textContent = step.title;
  text.textContent = step.text;
  backBtn.hidden = tourFindVisible(tourStepIndex - 1, -1) < 0;
  nextBtn.textContent = tourFindVisible(tourStepIndex + 1, 1) >= TOUR_STEPS.length ? "Готово" : "Далее";

  // Подсказку меряем ПОСЛЕ того, как проставили контент (высота зависит от
  // текста) — margin от края подсвеченного элемента, с проверкой краёв
  // экрана; без цели — просто по центру.
  const margin = 16;
  const tw = tooltip.offsetWidth, th = tooltip.offsetHeight;
  let left, top;
  if (!targetRect) {
    left = (innerWidth - tw) / 2;
    top = (innerHeight - th) / 2;
  } else {
    top = targetRect.bottom + margin + 8; // +8 — с учётом внешнего отступа подсветки
    if (top + th > innerHeight - margin) top = targetRect.top - th - margin - 8;
    if (top < margin) top = Math.max(margin, (innerHeight - th) / 2);
    left = targetRect.left + targetRect.width / 2 - tw / 2;
    left = Math.min(Math.max(left, margin), innerWidth - tw - margin);
  }
  // Финальная защита от промаха мимо экрана — top/left в любом случае
  // зажаты в границы вьюпорта, независимо от ветки выше.
  left = Math.min(Math.max(left, margin), Math.max(margin, innerWidth - tw - margin));
  top = Math.min(Math.max(top, margin), Math.max(margin, innerHeight - th - margin));
  tooltip.style.left = `${Math.round(left)}px`;
  tooltip.style.top = `${Math.round(top)}px`;
}

function tourGo(index) {
  tourStepIndex = index;
  tourRender();
}

function tourNext() {
  const i = tourFindVisible(tourStepIndex + 1, 1);
  if (i >= TOUR_STEPS.length) { endTour(); return; }
  tourGo(i);
}
function tourPrev() {
  const i = tourFindVisible(tourStepIndex - 1, -1);
  if (i < 0) return;
  tourGo(i);
}

function startTour() {
  if (tourActive()) return;
  // Фоновая/невидимая вкладка отдаёт innerWidth/innerHeight нулями (сама
  // раскладка ещё не посчитана браузером, ему незачем это делать для того,
  // что не рисуется) — подсветка/подсказка тогда съехали бы в угол экрана.
  // Ждём реального возврата видимости вместо того, чтобы рисовать по
  // мусорным размерам.
  if (document.hidden) {
    document.addEventListener("visibilitychange", function onVisible() {
      if (document.hidden) return;
      document.removeEventListener("visibilitychange", onVisible);
      startTour();
    });
    return;
  }
  const first = tourFindVisible(0, 1);
  if (first >= TOUR_STEPS.length) return; // теоретически недостижимо — шаги 0 и последний без target
  tourEls = buildTourDom();
  tourGo(first);
  tourReposition = () => tourRender();
  addEventListener("resize", tourReposition);
  addEventListener("scroll", tourReposition, true);
}

function endTour() {
  if (!tourActive()) return;
  tourStepIndex = -1;
  if (tourEls) {
    tourEls.spotlight.remove();
    tourEls.tooltip.remove();
    tourEls = null;
  }
  if (tourReposition) {
    removeEventListener("resize", tourReposition);
    removeEventListener("scroll", tourReposition, true);
    tourReposition = null;
  }
}

function maybeStartTour() {
  if (localStorage.getItem(TOUR_DONE_KEY)) return;
  localStorage.setItem(TOUR_DONE_KEY, "1");
  setTimeout(startTour, 400);
}

init().catch(e => {
  console.error(e);
  showAuthScreen("Не удалось загрузить", "Обновите страницу — возможно, сервис ещё поднимается.");
});
