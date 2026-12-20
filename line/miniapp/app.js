// LINE mini app: the book's monthly summary, a month's transactions, a form
// that adds a transaction, and receipt reading, through the Apps Script API (gas/src/Api.gs). Every
// request carries LINE's ID token, which the API verifies with LINE before it
// reads or writes anything. The wording is in i18n.js (MESSAGES), in the
// book's language (`lang` from `init`); before the first answer, the phone's.
//
// One page app: the path picks the section (PAGES), and the tabs switch
// sections without loading the page again. The Pages workflow puts a copy of
// index.html in each page's folder (with <base href="../">), so a page's own
// URL, e.g. https://miniapp.line.me/<LIFF ID>/add, opens it directly. line/
// itself is the top page: the app's name and the tabs, shown at once, without
// waiting for any answer.
//
// Apps Script takes a few seconds to start, so the page shows at once from the
// last `init` answer and this month's summary saved on the phone (see CACHE),
// and refreshes when the new answers arrive. On the summary and transactions
// pages, `init` and that month's answer are asked for at the same time. Adding and reading wait until
// LINE login and `init` are done.

/* global liff, CONFIG, MESSAGES, errorKey */

// Wake Apps Script while LIFF starts: the API turns an empty request away at
// once, without opening the book, and the real requests find it awake.
fetch(CONFIG.apiUrl, { method: 'POST', body: '{}' }).catch(() => {});

/**
 * The last `init` answer and this month's summary, kept in localStorage. Bump
 * `version` whenever the page reads something new from them (or an answer
 * changes shape), so old copies are ignored; copies older than `maxAge`, or
 * saved for another LIFF ID, are ignored too.
 */
const CACHE = { key: 'myExpenses.init', version: 5, maxAge: 30 * 24 * 60 * 60 * 1000 };

/** The pages by path under line/ ('' is the top page). The Pages workflow makes a folder for each other one. */
const PAGES = ['', 'summary', 'list', 'add', 'scan'];
/**
 * The pages that show a month (with ‹ month ›), by path: the API action that
 * answers for a month, where the answers are kept in `state` by 'yyyy-mm',
 * and what to keep of an answer.
 */
const MONTH_PAGES = {
  summary: { action: 'summary', store: 'months', read: (result) => result.month },
  list: { action: 'transactions', store: 'lists', read: (result) => result.transactions },
};
/** line/ itself: on a page's folder, its <base href="../"> points there. */
const ROOT = new URL('.', document.baseURI);
/**
 * Opened from a page's link, e.g. https://miniapp.line.me/<LIFF ID>/add, LINE
 * loads line/?liff.state=%2Fadd and liff.init() moves on to line/add/. Until
 * then only the spinner shows, so the top page does not flash first.
 */
const MOVING = /[^/]/.test((new URLSearchParams(location.search).get('liff.state') || '').split(/[?#]/)[0]);
/** Photos are shrunk to about this many pixels: small print stays readable, uploads stay small. */
const MAX_PIXELS = 4000000;

const $ = (id) => document.getElementById(id);
const state = {
  text: null, lang: '', currency: 'JPY', init: null, ready: false, error: '',
  page: pageOf(location), shown: false,
  months: {}, // summaries by 'yyyy-mm'
  lists: {}, // transactions by 'yyyy-mm'
  loading: { summary: {}, list: {} }, // requests not answered yet, by page (MONTH_PAGES) and 'yyyy-mm'
  open: new Set(), // categories opened to show their subcategories
  recurring: false, // the transactions page shows recurring rows instead of the others
  current: localToday().slice(0, 7), // this month, 'yyyy-mm'
  month: localToday().slice(0, 7), // the month the summary shows
  scanned: false, // the form holds a read receipt
};

/**
 * POSTs `body` to the API's `action` for the LINE client (<API URL>?client=line&action=…).
 * A string body is sent as text/plain, so no CORS preflight is needed.
 */
async function call(action, body) {
  const url = new URL(CONFIG.apiUrl);
  url.search = new URLSearchParams({ client: 'line', action });
  const response = await fetch(url, {
    method: 'POST',
    body: JSON.stringify(Object.assign({ idToken: liff.getIDToken() }, body)),
  });
  return response.json();
}

/** The saved { init, month }, or null. */
function loadCache() {
  try {
    const saved = JSON.parse(localStorage.getItem(CACHE.key));
    const fresh = saved && Date.now() - saved.savedAt < CACHE.maxAge;
    return fresh && saved.version === CACHE.version && saved.liffId === CONFIG.liffId ? saved : null;
  } catch (err) {
    return null; // storage off or the copy is unreadable: start without it
  }
}

/** Saves the `init` answer and this month's summary, once there is an answer to save. */
function saveCache() {
  if (!state.init) return;
  try {
    localStorage.setItem(CACHE.key, JSON.stringify({
      version: CACHE.version, savedAt: Date.now(), liffId: CONFIG.liffId,
      init: state.init, month: state.months[state.current] || null,
    }));
  } catch (err) {
    // storage off or full: the page still works, just without the head start
  }
}

function clearCache() {
  try { localStorage.removeItem(CACHE.key); } catch (err) { /* nothing to clear */ }
}

// ---------------------------------------------------------------- pages

function pageOf(url) {
  const path = url.pathname.slice(ROOT.pathname.length).replace(/\/+$/, '');
  return PAGES.includes(path) ? path : '';
}

function urlOf(page) {
  return new URL(page ? `${page}/` : '', ROOT).href;
}

/**
 * Shows `page`'s section and marks its tab; nothing but the spinner shows
 * until there is data for it (the top page needs none) or while LIFF moves on
 * to another page (MOVING).
 */
function show(page) {
  state.page = page;
  const visible = !MOVING && (state.shown || page === '');
  $('spinner').hidden = visible;
  document.querySelectorAll('[data-page]').forEach((el) => {
    el.hidden = !visible || el.dataset.page !== page;
  });
  $('monthView').hidden = !visible || !(page in MONTH_PAGES);
  showMonth();
  $('tabs').hidden = !visible;
  document.querySelectorAll('[data-nav]').forEach((a) => {
    if (a.dataset.nav === page) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
}

/** Opens `page` from within the app: a new history entry, without loading the page. */
function go(page) {
  if (page !== state.page) history.pushState(null, '', urlOf(page));
  show(page);
  if (state.ready) status('');
  if (page === 'add' && !$('amount').value) $('amount').focus();
}

// ---------------------------------------------------------------- helpers

/** Today on the phone, as 'yyyy-mm-dd'. */
function localToday() {
  const d = new Date();
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
}

/** 'yyyy-mm' moved by `delta` months. */
function shiftMonth(key, delta) {
  const [year, month] = key.split('-').map(Number);
  const d = new Date(year, month - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function locale() {
  return state.lang === 'ja' ? 'ja-JP' : 'en-US';
}

function money(amount) {
  return new Intl.NumberFormat(locale(), { style: 'currency', currency: state.currency }).format(amount);
}

/** Replaces a select's options, keeping the current choice if it is still there. */
function fill(select, options) {
  const current = select.value;
  select.replaceChildren(...options.map(([value, label]) => {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    return option;
  }));
  if (options.some(([value]) => value === current)) select.value = current;
}

/** Puts the wording for `lang` (English if there is none for it) into the page. */
function setLang(lang) {
  state.lang = MESSAGES[lang] ? lang : 'en';
  const text = state.text = MESSAGES[state.lang];
  document.documentElement.lang = state.lang;
  document.querySelectorAll('[data-text]').forEach((el) => { el.textContent = text[el.dataset.text]; });
  document.querySelectorAll('[data-label]').forEach((el) => { el.setAttribute('aria-label', text[el.dataset.label]); });
  document.title = text.app;
}

/** Shows `message` under the page; `busy` adds a spinner, for work still under way. */
function status(message, isError, busy) {
  $('status').textContent = message || '';
  $('status').classList.toggle('error', !!isError);
  $('status').classList.toggle('busy', !!busy);
}

/**
 * Shows an API error; a non-member also sees their own LINE ID to send to the
 * owner. Without an API answer (e.g. LIFF failed to start), `err` says why.
 */
function failed(result, err) {
  const errors = state.text.errors;
  const code = result && result.error;
  const known = code && errors[errorKey(code)];
  const detail = err ? [err.code, err.message].filter(Boolean).join(': ') : !known && code;
  state.error = (known || errors.server) + (detail ? ` (${detail})` : '');
  $('spinner').hidden = true;
  status(state.error, true);
  if (code === 'NOT_MEMBER') {
    $('userId').textContent = result.userId;
    $('userId').hidden = false;
  }
}

// ---------------------------------------------------------------- months

/** state.month on the page on screen, if it shows months; a spinner while a month not loaded before is on its way. */
function showMonth() {
  const page = MONTH_PAGES[state.page];
  if (!page) return;
  const key = state.month;
  const data = state[page.store][key];
  const [year, m] = key.split('-').map(Number);
  $('monthName').textContent =
    new Intl.DateTimeFormat(locale(), { year: 'numeric', month: 'long' }).format(new Date(year, m - 1, 1));
  $('next').disabled = key >= state.current;
  $('monthSpinner').hidden = !!data || !state.loading[state.page][key];
  $('monthBody').hidden = state.page !== 'summary' || !data;
  $('listBody').hidden = state.page !== 'list' || !data;
  if (!data) return;
  if (state.page === 'summary') showSummary(data);
  else showList(data);
}

/** Asks the API for month `key` of `page` (MONTH_PAGES), keeps it and shows it if it is on screen. */
async function loadMonth(page, key) {
  const { action, store, read } = MONTH_PAGES[page];
  state.loading[page][key] = (state.loading[page][key] || 0) + 1;
  try {
    const result = await call(action, { month: key });
    if (!result.ok) return failed(result);
    state[store][key] = read(result);
    if (page === 'summary' && key === state.current) saveCache();
  } catch (err) {
    failed(null, err);
  } finally {
    state.loading[page][key]--;
    if (state.page === page && state.month === key) showMonth();
  }
}

/** Shows month `key` on the page on screen: at once if it was loaded before, then up to date from the API. */
async function openMonth(key) {
  const page = state.page;
  state.month = key;
  state.loading[page][key] = (state.loading[page][key] || 0) + 1; // the spinner shows while LINE login finishes too
  showMonth();
  await started;
  state.loading[page][key]--;
  if (state.ready) await loadMonth(page, key);
  else showMonth();
}

// ---------------------------------------------------------------- summary

function showSummary(month) {
  $('income').textContent = money(month.income);
  $('spent').textContent = money(month.expense);
  $('savings').textContent = money(month.savings);
  const leftOver = month.income - month.expense - month.savings;
  $('leftOver').textContent = money(leftOver);
  $('leftOver').classList.toggle('negative', leftOver < 0);
  // Bars share one scale, so a subcategory's bar compares with the categories'.
  const top = Math.max(0, ...month.categories.map((c) => c.amount));
  $('categories').replaceChildren(...month.categories.map((c) => categoryItem(c, top)));
  $('noSpending').hidden = month.categories.length > 0;
}

/** A category's list item; it opens to its subcategories unless it has none. */
function categoryItem(c, top) {
  const li = document.createElement('li');
  const head = amountRow(c.category || state.text.noCategory, c.amount, top);
  const subs = c.subcategories || [];
  if (!subs.some((s) => s.subcategory)) {
    li.appendChild(head);
    return li;
  }
  const details = document.createElement('details');
  details.open = state.open.has(c.category);
  details.addEventListener('toggle', () => {
    if (details.open) state.open.add(c.category);
    else state.open.delete(c.category);
  });
  const summary = document.createElement('summary');
  summary.appendChild(head);
  const list = document.createElement('ul');
  list.replaceChildren(...subs.map((s) => {
    const item = document.createElement('li');
    item.appendChild(amountRow(s.subcategory || state.text.noSubcategory, s.amount, top));
    return item;
  }));
  details.append(summary, list);
  li.appendChild(details);
  return li;
}

/** A name with a bar for `amount` (out of `top`), and the amount. */
function amountRow(label, amount, top) {
  const row = document.createElement('div');
  row.className = 'row';
  const name = document.createElement('span');
  name.className = 'name';
  name.textContent = label;
  const bar = document.createElement('div');
  bar.className = 'bar';
  bar.style.width = `${top > 0 ? Math.max(0, amount) / top * 100 : 0}%`;
  name.appendChild(bar);
  const figure = document.createElement('span');
  figure.className = 'amount';
  figure.textContent = money(amount);
  row.append(name, figure);
  return row;
}

// ---------------------------------------------------------------- transactions

/**
 * A month's transactions (newest first, from the API) under a heading for
 * each day: the recurring ones or the others, as the switch above says.
 */
function showList(all) {
  document.querySelectorAll('[data-kind]').forEach((button) => {
    button.setAttribute('aria-pressed', String((button.dataset.kind === 'recurring') === state.recurring));
  });
  const transactions = all.filter((t) => !!t.recurring === state.recurring);
  const days = [];
  transactions.forEach((t) => {
    const day = days[days.length - 1];
    if (day && day.date === t.date) day.items.push(t);
    else days.push({ date: t.date, items: [t] });
  });
  const dayName = new Intl.DateTimeFormat(locale(), { month: 'short', day: 'numeric', weekday: 'short' });
  $('transactions').replaceChildren(...days.map(({ date, items }) => {
    const li = document.createElement('li');
    const heading = document.createElement('h3');
    const [year, month, day] = date.split('-').map(Number);
    heading.textContent = year && month && day ? dayName.format(new Date(year, month - 1, day)) : date;
    const list = document.createElement('ul');
    list.replaceChildren(...items.map(transactionItem));
    li.append(heading, list);
    return li;
  }));
  $('noTransactions').hidden = transactions.length > 0;
}

/** One transaction: its memo over its category (or the category alone), and the amount; an estimate is marked unconfirmed. */
function transactionItem(t) {
  const li = document.createElement('li');
  li.className = 'row';
  const category = [t.category, t.subcategory].filter(Boolean).join(' / ') || state.text.noCategory;
  const name = document.createElement('span');
  name.className = 'name';
  name.textContent = t.memo || category;
  if (t.unconfirmed) {
    const badge = document.createElement('span');
    badge.className = 'badge';
    badge.textContent = state.text.unconfirmed;
    name.appendChild(badge);
  }
  if (t.memo) {
    const detail = document.createElement('small');
    detail.textContent = category;
    name.appendChild(detail);
  }
  const figure = document.createElement('span');
  figure.className = `amount ${t.unconfirmed ? 'unconfirmed' : t.type}`;
  figure.textContent = money(t.amount);
  li.append(name, figure);
  return li;
}

// ---------------------------------------------------------------- start

/** Fills the app from an `init` answer, keeping what the person already entered. */
function showApp(init) {
  setLang(init.lang);
  state.currency = init.currency;
  fill($('category'), init.categories.map((c) => [c, c]));
  fill($('account'), [['', state.text.none]].concat(init.accounts.map((a) => [a, a])));
  if (!$('date').dataset.edited) $('date').value = init.today;
  const first = !state.shown;
  state.shown = true;
  show(state.page);
  if (first && state.page === 'add') $('amount').focus();
}

async function start() {
  const cached = loadCache();
  if (cached) {
    // The saved summary belongs to the month it was saved in.
    if (cached.month && cached.month.key === state.current) state.months[state.current] = cached.month;
    showApp(Object.assign({}, cached.init, { today: localToday() }));
  }

  // Opened as https://miniapp.line.me/<LIFF ID>/<page>, LIFF starts on line/
  // and moves on to the page here (loading it again).
  await liff.init({ liffId: CONFIG.liffId });
  if (MOVING) return; // the page is loading again as the one asked for
  if (!liff.isLoggedIn()) {
    liff.login(); // comes back to this page signed in
    return;
  }
  // Not awaited: it arrives about when `init` does. A failure (e.g. not a
  // member) shows the same error `init` gets.
  if (state.page in MONTH_PAGES) loadMonth(state.page, state.month);
  const result = await call('init');
  if (!result.ok) {
    clearCache();
    state.shown = false;
    show(state.page);
    return failed(result);
  }
  state.init = result;
  state.ready = true;
  saveCache();
  showApp(result);
}

setLang(navigator.language.slice(0, 2)); // until `init` (or the saved copy) says the book's
show(state.page); // the top page at once; the spinner elsewhere

const started = start().catch((err) => {
  console.error(err);
  failed(null, err);
});

// ---------------------------------------------------------------- receipts

/** A photo as { data (base64), mimeType }: shrunk to a JPEG, or as it is if the browser cannot draw it. */
async function encode(file) {
  try {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.src = url;
    await image.decode(); // drawn the right way up, as the photo says
    URL.revokeObjectURL(url);
    const width = image.naturalWidth;
    const height = image.naturalHeight;
    const scale = Math.min(1, Math.sqrt(MAX_PIXELS / (width * height)));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    return { data: canvas.toDataURL('image/jpeg', 0.85).split(',')[1], mimeType: 'image/jpeg' };
  } catch (err) {
    const data = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1]);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
    return { data, mimeType: file.type || 'image/heic' };
  }
}

/** Puts a read receipt into the form; a category it could not tell keeps the form's choice. */
function fillForm(receipt) {
  $('amount').value = receipt.amount;
  $('memo').value = receipt.memo;
  $('date').value = receipt.date;
  $('date').dataset.edited = '1';
  if (receipt.category) $('category').value = receipt.category;
  state.scanned = true;
}

$('photo').addEventListener('change', async () => {
  const file = $('photo').files[0];
  if (!file) return;
  $('photo').disabled = true;
  $('pick').classList.add('busy');
  $('userId').hidden = true;
  status(state.text.reading, false, true);
  try {
    await started;
    if (!state.ready) return status(state.error || state.text.errors.server, true);
    const { data, mimeType } = await encode(file);
    const result = await call('scan', { data, mimeType, account: $('account').value });
    if (!result.ok) return failed(result);
    fillForm(result.receipt);
    go('add');
    status(state.text.scanned + (result.receipt.duplicate ? ` ${state.text.duplicate}` : ''));
  } catch (err) {
    failed(null, err);
  } finally {
    $('photo').value = ''; // the same photo can be picked again
    $('photo').disabled = false;
    $('pick').classList.remove('busy');
  }
});

// ---------------------------------------------------------------- events

$('tabs').addEventListener('click', (event) => {
  const link = event.target.closest('[data-nav]');
  if (!link) return;
  event.preventDefault();
  go(link.dataset.nav);
  if (link.dataset.nav in MONTH_PAGES) openMonth(state.month); // brings the month up to date
});
window.addEventListener('popstate', () => {
  show(pageOf(location));
  if (state.page in MONTH_PAGES) openMonth(state.month);
});

$('kinds').addEventListener('click', (event) => {
  const button = event.target.closest('[data-kind]');
  if (!button) return;
  state.recurring = button.dataset.kind === 'recurring';
  showMonth();
});

$('prev').addEventListener('click', () => openMonth(shiftMonth(state.month, -1)));
$('next').addEventListener('click', () => openMonth(shiftMonth(state.month, 1)));

$('date').addEventListener('input', () => { $('date').dataset.edited = '1'; });

$('form').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('submit').disabled = true;
  status(state.text.saving, false, true);
  try {
    await started; // a form shown from the saved copy waits for LINE login and `init`
    if (!state.ready) return status(state.error || state.text.errors.server, true);
    const result = await call('add', {
      entry: {
        amount: $('amount').value,
        category: $('category').value,
        account: $('account').value,
        date: $('date').value,
        memo: $('memo').value,
      },
    });
    if (!result.ok) return failed(result);
    status(state.text.saved); // the summary is brought up to date when its tab opens
    $('amount').value = '';
    $('memo').value = '';
    if (state.scanned) { // the receipt's date was for that receipt only
      $('date').value = localToday();
      delete $('date').dataset.edited;
      state.scanned = false;
    }
    $('amount').focus();
  } catch (err) {
    failed(null, err);
  } finally {
    $('submit').disabled = false;
  }
});
