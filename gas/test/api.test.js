// The web API in Api.gs. Run with `npm test`.

const test = require('node:test');
const assert = require('node:assert/strict');
const { gas } = require('./load-gas');

const plain = (value) => JSON.parse(JSON.stringify(value));
const today = { year: 2026, month: 12, day: 14 };
const choices = gas.categoryChoices_([['食費', '食料品'], ['食費', '外食'], ['給与', '']]);
const vocab = { choices, accounts: ['現金', 'クレジットカード'] };
const entry = (input) => plain(gas.apiEntry_(input, vocab, today));

test('handleApi_ turns away an unknown client or action, before reading the book', () => {
  const invalid = { ok: false, error: 'INVALID' };
  assert.deepEqual(plain(gas.handleApi_('', '', {})), invalid); // the wake-up request
  assert.deepEqual(plain(gas.handleApi_('other', 'init', {})), invalid);
  assert.deepEqual(plain(gas.handleApi_('line', 'other', {})), invalid);
  assert.deepEqual(plain(gas.handleApi_('line', undefined, {})), invalid);
  assert.deepEqual(plain(gas.handleApi_('constructor', 'toString', {})), invalid);
});

test('every API client has a source and a way to name the caller', () => {
  Object.entries(gas.apiClients_()).forEach(([name, client]) => {
    assert.ok(client.source in gas.MESSAGES.en.source, name);
    assert.equal(typeof client.caller, 'function', name);
  });
});

test('apiEntry_ splits the category label and keeps the date', () => {
  assert.deepEqual(entry({ amount: '1,200', category: '食費 / 外食', account: '現金', date: '2026-12-03', memo: ' ランチ ' }), {
    amount: 1200, category: '食費', subcategory: '外食', account: '現金',
    date: { year: 2026, month: 12, day: 3 }, memo: 'ランチ',
  });
});

test('apiEntry_ defaults the date and drops an unknown account', () => {
  const e = entry({ amount: '300000', category: '給与', account: '金庫' });
  assert.deepEqual(e.date, today);
  assert.equal(e.account, '');
  assert.equal(e.subcategory, '');
  assert.equal(e.memo, '');
});

test('apiEntry_ rejects a missing amount or an unknown category', () => {
  assert.equal(gas.apiEntry_({ amount: '', category: '給与' }, vocab, today), null);
  assert.equal(gas.apiEntry_({ amount: '0', category: '給与' }, vocab, today), null);
  assert.equal(gas.apiEntry_({ amount: '500', category: '旅行' }, vocab, today), null);
  assert.equal(gas.apiEntry_({ amount: '500' }, vocab, today), null);
});

test('apiEntry_ caps the memo length', () => {
  assert.equal(entry({ amount: '1', category: '給与', memo: 'x'.repeat(500) }).memo.length, 200);
});

test('summarizeMonth_ adds up one month per category type and per expense category and subcategory', () => {
  const labels = gas.MESSAGES.en.categoryType;
  const row = (amount, month, kind, category, subcategory) => {
    const r = new Array(gas.TX.KIND).fill('');
    r[gas.TX.AMOUNT - 1] = amount;
    r[gas.TX.MONTH - 1] = month;
    r[gas.TX.KIND - 1] = kind;
    r[gas.TX.CATEGORY - 1] = category || '';
    r[gas.TX.SUBCATEGORY - 1] = subcategory || '';
    return r;
  };
  const summary = gas.summarizeMonth_([
    row(5000, '2026-12', 'Income', 'Salary'), row(12.5, '2026-12', 'Expense', 'Food', 'Dining out'),
    row(30, '2026-12', 'Expense', 'Fun'), row(20, '2026-12', 'Expense', 'Food', 'Groceries'),
    row(4, '2026-12', 'Expense', 'Food', 'Dining out'),
    row(8, '2026-12', 'Expense'), row(300, '2026-12', 'Savings', 'Deposits'), row(99, '2026-11', 'Expense', 'Fun'),
  ], '2026-12', labels);
  assert.deepEqual(plain(summary), {
    income: 5000, expense: 74.5, savings: 300,
    categories: [
      { category: 'Food', amount: 36.5, subcategories: [
        { subcategory: 'Groceries', amount: 20 }, { subcategory: 'Dining out', amount: 16.5 }] },
      { category: 'Fun', amount: 30, subcategories: [{ subcategory: '', amount: 30 }] },
      { category: '', amount: 8, subcategories: [{ subcategory: '', amount: 8 }] },
    ],
  });
});

test('isMonthKey_ takes yyyy-mm only', () => {
  assert.ok(gas.isMonthKey_('2026-12'));
  ['2026-13', '2026-1', '2026-12-01', '', undefined, null].forEach((key) => assert.ok(!gas.isMonthKey_(key), String(key)));
});

test('monthTransactions_ lists one month newest first, later rows first on the same day', () => {
  const labels = gas.MESSAGES.en.categoryType;
  const row = (date, amount, kind, category, memo) => {
    const r = new Array(gas.TX.KIND).fill('');
    r[gas.TX.DATE - 1] = date;
    r[gas.TX.AMOUNT - 1] = amount;
    r[gas.TX.MONTH - 1] = date.slice(0, 7);
    r[gas.TX.KIND - 1] = kind;
    r[gas.TX.CATEGORY - 1] = category;
    r[gas.TX.SUBCATEGORY - 1] = category === 'Food' ? 'Groceries' : '';
    r[gas.TX.ACCOUNT - 1] = 'Cash';
    r[gas.TX.PAID_BY - 1] = 'Alex';
    r[gas.TX.MEMO - 1] = memo || '';
    r[gas.TX.CONFIRMED - 1] = memo === 'estimate' ? false : memo === 'bill' ? true : '';
    r[gas.TX.RECURRING_ID - 1] = memo === 'estimate' ? 7 : memo === 'bill' ? 8 : '';
    return r;
  };
  const rows = [
    row('2026-12-03', 12.5, 'Expense', 'Food', 'first'), row('2026-11-30', 99, 'Expense', 'Fun'),
    row('2026-12-25', 5000, 'Income', 'Salary'), row('2026-12-03', 4, 'Expense', 'Food', 'second'),
    row('2026-12-10', 8, '', 'Typo'), row('2026-12-01', 80, 'Expense', 'Utilities', 'estimate'),
    row('2026-12-01', 50, 'Expense', 'Utilities', 'bill'),
  ];
  const list = plain(gas.monthTransactions_(rows, '2026-12', labels, (date) => date));
  assert.deepEqual(list.map((t) => [t.date, t.amount, t.type]), [
    ['2026-12-25', 5000, 'income'], ['2026-12-10', 8, ''], ['2026-12-03', 4, 'expense'], ['2026-12-03', 12.5, 'expense'],
    ['2026-12-01', 50, 'expense'], ['2026-12-01', 80, 'expense'],
  ]);
  // Only an unticked Confirmed box is unconfirmed: a ticked one, or a row that is not recurring, is not.
  assert.deepEqual(list.map((t) => t.unconfirmed), [false, false, false, false, false, true]);
  assert.deepEqual(list.map((t) => t.recurring), [false, false, false, false, true, true]);
  assert.deepEqual(list[2], {
    date: '2026-12-03', amount: 4, type: 'expense', category: 'Food', subcategory: 'Groceries',
    account: 'Cash', paidBy: 'Alex', memo: 'second', recurring: false, unconfirmed: false,
  });
  assert.deepEqual(gas.monthTransactions_(rows, '2027-01', labels, (date) => date).length, 0);
});
