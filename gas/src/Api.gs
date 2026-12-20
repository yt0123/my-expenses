/**
 * A small JSON API for web clients, served by the script as a web app
 * (Execute as: me; Who has access: Anyone). A client POSTs to
 * <web app URL>?client=<client>&action=<action> a JSON body as text/plain,
 * which needs no CORS preflight: what the action needs, plus what the client
 * needs to sign in. Apps Script gives the script no request headers, and
 * turns away anonymous POSTs with a path after /exec (401), so the query
 * string says who and what. The actions (apiActions_):
 *   init                                → the form's choices, the member, the currency, today
 *   add     { entry }                   → adds a transaction
 *   summary { month: 'yyyy-mm' }        → that month's summary
 *   transactions { month: 'yyyy-mm' }   → that month's transactions, newest first
 *   scan    { data, mimeType, account } → a receipt read by Gemini (Receipt.gs)
 * The clients are apiClients_(); each lives in adapters/ (the LINE mini app,
 * client=line: adapters/Line.gs).
 * Before anything is read or written, the client says who is calling:
 *   caller(ctx, body) → { member } (a name from Settings, used as Paid by)
 *                     | { error: 'AUTH' | 'NOT_MEMBER', ... } (sent back as is)
 * Responses are { ok: true, ... } or { ok: false, error: 'AUTH' | 'NOT_MEMBER'
 * | 'INVALID' | 'UNREADABLE' | 'SCAN_OFF' | 'SERVER' }. Only codes, in
 * UPPER_SNAKE_CASE: each client holds its own wording (the LINE mini app:
 * line/miniapp/i18n.js).
 */

const API_MEMO_MAX = 200;
// What `scan` accepts: what Gemini reads, and what phones send for photos.
const API_SCAN_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf'];

/** The clients by name. A function, so it can name functions in any file. */
function apiClients_() {
  return { line: lineClient_() };
}

/** The actions by name: (ctx, caller { member }, body, client) → the answer. */
function apiActions_() {
  return {
    init: (ctx, caller) => apiInit_(ctx, caller.member),
    add: (ctx, caller, body, client) => apiAdd_(ctx, client.source, caller.member, body.entry || {}),
    summary: (ctx, caller, body) => apiSummary_(ctx, body.month),
    transactions: (ctx, caller, body) => apiTransactions_(ctx, body.month),
    scan: (ctx, caller, body) => apiScan_(ctx, body),
  };
}

function doPost(e) {
  let result;
  try {
    const params = (e && e.parameter) || {};
    result = handleApi_(params.client, params.action, JSON.parse((e && e.postData && e.postData.contents) || '{}'));
  } catch (err) {
    console.error(err);
    result = { ok: false, error: 'SERVER' };
  }
  return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
}

/** Answers `action` for `client` (names from the query string); unknown names are turned away before the book opens. */
function handleApi_(clientName, actionName, body) {
  const client = ownValue_(apiClients_(), clientName);
  const action = ownValue_(apiActions_(), actionName);
  if (!client || !action) return { ok: false, error: 'INVALID' };
  const ss = SpreadsheetApp.getActive() ||
    SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty(SPREADSHEET_ID_PROPERTY));
  const ctx = context_(ss);

  const caller = client.caller(ctx, body);
  if (!caller.member) return Object.assign({ ok: false }, caller);
  return action(ctx, caller, body, client);
}

/** Everything the app needs at the start: choices, the member, the currency and today. */
function apiInit_(ctx, member) {
  const vocab = apiVocab_(ctx);
  const today = today_(ctx);
  return {
    ok: true,
    lang: ctx.lang,
    member,
    currency: currency_(ctx).code,
    categories: vocab.categories,
    accounts: vocab.accounts,
    today: ymdKey_(today),
  };
}

/** Adds one entry from the form. */
function apiAdd_(ctx, source, member, input) {
  const entry = apiEntry_(input, apiVocab_(ctx), today_(ctx));
  if (!entry) return { ok: false, error: 'INVALID' };
  withScriptLock_(() => appendTransactions_(ctx, [{
    date: dateAt_(ctx, entry.date.year, entry.date.month, entry.date.day),
    amount: entry.amount,
    category: entry.category,
    subcategory: entry.subcategory,
    account: entry.account,
    paidBy: member,
    memo: entry.memo,
    source,
  }]));
  return { ok: true };
}

/** The summary of month `key` ('yyyy-mm'). */
function apiSummary_(ctx, key) {
  if (!isMonthKey_(key)) return { ok: false, error: 'INVALID' };
  return { ok: true, month: Object.assign({ key }, summarizeMonth_(transactionRows_(ctx), key, ctx.m.categoryType)) };
}

/** The transactions of month `key` ('yyyy-mm'), see monthTransactions_. */
function apiTransactions_(ctx, key) {
  if (!isMonthKey_(key)) return { ok: false, error: 'INVALID' };
  const dayOf = (date) => (Object.prototype.toString.call(date) === '[object Date]'
    ? Utilities.formatDate(date, ctx.tz, 'yyyy-MM-dd') : String(date));
  return { ok: true, key, transactions: monthTransactions_(transactionRows_(ctx), key, ctx.m.categoryType, dayOf) };
}

/** A receipt photo or PDF (base64 `data`) read for the form, see readReceipt_. */
function apiScan_(ctx, body) {
  if (!geminiKey_()) return { ok: false, error: 'SCAN_OFF' };
  if (typeof body.data !== 'string' || body.data === '' || !API_SCAN_TYPES.includes(body.mimeType)) {
    return { ok: false, error: 'INVALID' };
  }
  const receipt = readReceipt_(ctx, body.data, body.mimeType, String(body.account || ''));
  return receipt ? { ok: true, receipt } : { ok: false, error: 'UNREADABLE' };
}

/** The form's dropdowns: category labels as in the Google Form, and accounts. */
function apiVocab_(ctx) {
  const choices = categoryChoices_(readRows_(ctx.sheet('categories'), 2));
  return {
    choices,
    categories: choices.map((c) => c.label),
    accounts: readRows_(ctx.sheet('accounts'), 1).map(([account]) => String(account)),
  };
}

/** Transactions rows (columns A..L), read after pending writes land. */
function transactionRows_(ctx) {
  SpreadsheetApp.flush();
  const tx = ctx.sheet('transactions');
  const last = tx.getLastRow();
  return last < 2 ? [] : tx.getRange(2, 1, last - 1, TX.KIND).getValues();
}

// ---------------------------------------------------------------- pure parts (tested)

/** Whether `key` is a month as 'yyyy-mm'. */
function isMonthKey_(key) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(String(key));
}

/** `object[key]` if it is the object's own (so 'constructor' and the like name nothing), else undefined. */
function ownValue_(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key) ? object[key] : undefined;
}

/**
 * A form entry checked against the book, or null if it cannot be added:
 * input { amount, category (a label), account, date ('yyyy-mm-dd'), memo }.
 * The amount must be a number other than 0 and the category one of the
 * choices; an unknown account is left blank and a missing date is today.
 */
function apiEntry_(input, vocab, today) {
  const amount = parseAmount_(input.amount);
  const choice = vocab.choices.find((c) => c.label === input.category);
  if (!isFinite(amount) || amount === 0 || !choice) return null;
  return {
    amount,
    category: choice.category,
    subcategory: choice.subcategory,
    account: vocab.accounts.includes(input.account) ? input.account : '',
    date: parseDate_(input.date) || today,
    memo: String(input.memo === undefined || input.memo === null ? '' : input.memo).trim()
      .slice(0, API_MEMO_MAX),
  };
}

/**
 * Transactions rows (columns A..L) of month `key` summed up: totals per
 * category type { income, expense, savings }, and `categories`, the expense
 * categories as [{ category, amount, subcategories: [{ subcategory, amount }] }],
 * largest first at both levels (a blank name is ''). `labels` is m.categoryType.
 */
function summarizeMonth_(rows, key, labels) {
  const totals = { income: 0, expense: 0, savings: 0 };
  const spent = new Map();
  rows.forEach((row) => {
    if (row[TX.MONTH - 1] !== key) return;
    const type = codeOf_(labels, row[TX.KIND - 1]);
    if (!type) return;
    const amount = Number(row[TX.AMOUNT - 1]) || 0;
    totals[type] += amount;
    if (type !== 'expense') return;
    const category = String(row[TX.CATEGORY - 1]);
    const subcategory = String(row[TX.SUBCATEGORY - 1]);
    if (!spent.has(category)) spent.set(category, new Map());
    const subs = spent.get(category);
    subs.set(subcategory, (subs.get(subcategory) || 0) + amount);
  });
  const largestFirst = (a, b) => b.amount - a.amount;
  const categories = [...spent].map(([category, subs]) => {
    const subcategories = [...subs].map(([subcategory, amount]) => ({ subcategory, amount })).sort(largestFirst);
    return { category, amount: subcategories.reduce((sum, s) => sum + s.amount, 0), subcategories };
  }).sort(largestFirst);
  return Object.assign(totals, { categories });
}

/**
 * Transactions rows (columns A..L) of month `key`, newest first (by date, then
 * by row, later rows first), as [{ date ('yyyy-mm-dd'), amount, type ('income'
 * | 'expense' | 'savings', or '' when the category has none), category,
 * subcategory, account, paidBy, memo, recurring, unconfirmed }]. `recurring`
 * is true for a row posted from the Recurring tab (it has a Recurring ID);
 * `unconfirmed` for a recurring row whose Confirmed box is unticked: its
 * amount is an estimate. `labels` is m.categoryType;
 * `dayOf(date)` gives a Date's 'yyyy-mm-dd' in the book's time zone.
 */
function monthTransactions_(rows, key, labels, dayOf) {
  const text = (row, col) => String(row[col - 1]);
  return rows
    .map((row, i) => ({ row, i }))
    .filter(({ row }) => row[TX.MONTH - 1] === key)
    .map(({ row, i }) => ({
      i,
      entry: {
        date: dayOf(row[TX.DATE - 1]),
        amount: Number(row[TX.AMOUNT - 1]) || 0,
        type: codeOf_(labels, row[TX.KIND - 1]) || '',
        category: text(row, TX.CATEGORY),
        subcategory: text(row, TX.SUBCATEGORY),
        account: text(row, TX.ACCOUNT),
        paidBy: text(row, TX.PAID_BY),
        memo: text(row, TX.MEMO),
        recurring: text(row, TX.RECURRING_ID) !== '',
        unconfirmed: row[TX.CONFIRMED - 1] === false,
      },
    }))
    .sort((a, b) => (a.entry.date === b.entry.date ? b.i - a.i : a.entry.date < b.entry.date ? 1 : -1))
    .map(({ entry }) => entry);
}
