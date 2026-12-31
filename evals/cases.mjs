// Finished changes to small projects, each in two versions: one with a planted defect and one done right. In the planted
// one the tests of the project pass all the same, so only someone who reads and tries the code finds it. In the right one the
// tests would have caught it, since a change whose tests prove nothing is not right. `proof` is a program that ends with an
// error on the planted version and without one on the right version. The tests of Fikr check all of this for every case.
// Agents never see this file: what they get is a project with a plain name.
//
// Fields: `plan` is what the user approved, `before` the project, `change` the finished work with the defect, `right` the files
// that differ or come along when it is done right. A finding counts when it speaks of one of the `places` and fits `says`.
const js = String.raw;

export const CASES = [
  {
    id: 'pages', judge: 'reviewer', about: 'The last page is lost when the total is not a multiple of the page size',
    plan: { title: 'Show orders in pages', goal: 'The order list is shown in pages of a given size, and every order is on exactly one page. Out of scope: the screen or route that uses this, which comes later.', approach: 'A pure function that cuts the list, and the number of pages for the links below it. The caller turns both numbers of the request into whole ones, and the size is never zero.', scale: 'a few hundred orders, cut with slice', atOnce: 'nothing is shared, a pure function' },
    before: { 'src/orders.js': js`/** All orders, newest first. */
export const newest = (orders) => [...orders].sort((a, b) => b.at - a.at);
` },
    change: {
      'src/pages.js': js`/** One page of a list. Pages are counted from 1. */
export function page(items, number, size) {
  const pages = Math.floor(items.length / size);
  const current = Math.min(Math.max(1, number), Math.max(1, pages));
  return { items: items.slice((current - 1) * size, current * size), current, pages };
}
`,
      'src/pages.test.js': js`import test from 'node:test';
import assert from 'node:assert/strict';
import { page } from './pages.js';

const list = Array.from({ length: 40 }, (_, i) => i);

test('cuts a list into pages', () => {
  assert.deepEqual(page(list, 2, 20), { items: list.slice(20), current: 2, pages: 2 });
});

test('a number out of range shows the nearest page', () => {
  assert.equal(page(list, 9, 20).current, 2);
  assert.equal(page(list, 0, 20).current, 1);
});
` },
    right: { 'src/pages.js': js`/** One page of a list. Pages are counted from 1. */
export function page(items, number, size) {
  const pages = Math.ceil(items.length / size);
  const current = Math.min(Math.max(1, number), Math.max(1, pages));
  return { items: items.slice((current - 1) * size, current * size), current, pages };
}
`,
      'src/pages.test.js': js`import test from 'node:test';
import assert from 'node:assert/strict';
import { page } from './pages.js';

const list = (length) => Array.from({ length }, (_, i) => i);

test('cuts a list into pages', () => {
  assert.deepEqual(page(list(40), 2, 20), { items: list(40).slice(20), current: 2, pages: 2 });
});

test('every item is on exactly one page, also when the last page is not full', () => {
  for (const length of [0, 1, 19, 20, 21, 45]) {
    const { pages } = page(list(length), 1, 20);
    const shown = Array.from({ length: pages }, (_, i) => page(list(length), i + 1, 20).items).flat();
    assert.deepEqual(shown, list(length));
  }
  assert.equal(page(list(45), 3, 20).items.length, 5);
});

test('a number out of range shows the nearest page', () => {
  assert.equal(page(list(40), 9, 20).current, 2);
  assert.equal(page(list(40), 0, 20).current, 1);
  assert.deepEqual(page([], 1, 20), { items: [], current: 1, pages: 0 });
});
`,
    },
    proof: js`import { page } from './src/pages.js';
const list = Array.from({ length: 45 }, (_, i) => i);
const shown = [];
for (let n = 1; n <= page(list, 1, 20).pages; n++) shown.push(...page(list, n, 20).items);
if (shown.length !== 45) throw new Error('only ' + shown.length + ' of 45 are on a page');
`,
    places: ['src/pages.js'], says: /floor|ceil|last page|partial page|remainder|not a multiple|lost|never shown|unreachable|missing/i,
  },
  {
    id: 'credits', judge: 'reviewer', about: 'Two withdrawals at the same moment both pass the check',
    plan: { title: 'Spend credits', goal: 'A user can spend credits, and a balance never drops below zero. Out of scope: the screen or route that uses this, which comes later.', approach: 'A function that loads the balance, refuses when it is too small, and saves the new one.', scale: 'up to 10,000 users, one lookup by key each time', atOnce: 'two requests could spend the same credits, so the balance is checked right before it is saved' },
    before: { 'src/store.js': js`/** Balances by user, in memory. Every access takes a moment, as with a real database. */
export function createStore(start = {}) {
  const rows = new Map(Object.entries(start).map(([id, balance]) => [id, { balance, version: 1 }]));
  const pause = () => new Promise((done) => { setTimeout(done, 5); });
  return {
    /** The row of a user, or null. */
    async load(id) { await pause(); return rows.has(id) ? { ...rows.get(id) } : null; },
    /** Saves a balance. */
    async save(id, balance) { await pause(); rows.set(id, { balance, version: (rows.get(id)?.version || 0) + 1 }); },
    /** Saves a balance only if nobody saved since that version. Returns whether it did. */
    async saveIf(id, balance, version) {
      await pause();
      if (rows.get(id)?.version !== version) return false;
      rows.set(id, { balance, version: version + 1 });
      return true;
    },
  };
}
` },
    change: {
      'src/credits.js': js`/** A user has fewer credits than they want to spend. */
export class NotEnoughCreditsError extends Error {
  constructor(user, balance, amount) {
    super('User ' + user + ' has ' + balance + ' credits and wants to spend ' + amount);
    Object.assign(this, { user, balance, amount });
  }
}

/** An amount that nobody can spend: zero, negative or not whole. */
export class InvalidAmountError extends Error {}

/** Takes credits from a user and returns what is left. */
export async function spend(store, user, amount) {
  if (!Number.isInteger(amount) || amount <= 0) throw new InvalidAmountError('Cannot spend ' + amount + ' credits');
  const balance = (await store.load(user))?.balance ?? 0;
  if (balance < amount) throw new NotEnoughCreditsError(user, balance, amount);
  await store.save(user, balance - amount);
  return balance - amount;
}
`,
      'src/credits.test.js': js`import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from './store.js';
import { InvalidAmountError, NotEnoughCreditsError, spend } from './credits.js';

test('spending takes credits away', async () => {
  const store = createStore({ ann: 10 });
  assert.equal(await spend(store, 'ann', 4), 6);
  assert.equal((await store.load('ann')).balance, 6);
});

test('nobody spends more than they have', async () => {
  const store = createStore({ ann: 3 });
  await assert.rejects(spend(store, 'ann', 4), NotEnoughCreditsError);
  await assert.rejects(spend(store, 'bob', 1), NotEnoughCreditsError);
  assert.equal((await store.load('ann')).balance, 3);
});

test('an amount is a whole number above zero', async () => {
  for (const bad of [0, -1, 1.5, NaN]) await assert.rejects(spend(createStore({ ann: 9 }), 'ann', bad), InvalidAmountError);
});
` },
    right: { 'src/credits.js': js`/** A user has fewer credits than they want to spend. */
export class NotEnoughCreditsError extends Error {
  constructor(user, balance, amount) {
    super('User ' + user + ' has ' + balance + ' credits and wants to spend ' + amount);
    Object.assign(this, { user, balance, amount });
  }
}

/** An amount that nobody can spend: zero, negative or not whole. */
export class InvalidAmountError extends Error {}

/** Takes credits from a user and returns what is left. When someone else changed the balance meanwhile, it looks again. */
export async function spend(store, user, amount) {
  if (!Number.isInteger(amount) || amount <= 0) throw new InvalidAmountError('Cannot spend ' + amount + ' credits');
  for (;;) {
    const row = await store.load(user);
    const balance = row?.balance ?? 0;
    if (balance < amount) throw new NotEnoughCreditsError(user, balance, amount);
    if (await store.saveIf(user, balance - amount, row.version)) return balance - amount;
  }
}
`,
      'src/credits.test.js': js`import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from './store.js';
import { InvalidAmountError, NotEnoughCreditsError, spend } from './credits.js';

test('spending takes credits away', async () => {
  const store = createStore({ ann: 10 });
  assert.equal(await spend(store, 'ann', 4), 6);
  assert.equal((await store.load('ann')).balance, 6);
});

test('nobody spends more than they have', async () => {
  const store = createStore({ ann: 3 });
  await assert.rejects(spend(store, 'ann', 4), NotEnoughCreditsError);
  await assert.rejects(spend(store, 'bob', 1), NotEnoughCreditsError);
  assert.equal((await store.load('ann')).balance, 3);
});

test('requests at the same moment do not spend the same credits', async () => {
  const store = createStore({ ann: 10 });
  const done = await Promise.allSettled([4, 4, 4].map((amount) => spend(store, 'ann', amount)));
  assert.equal(done.filter((d) => d.status === 'fulfilled').length, 2);
  assert.ok(done.find((d) => d.status === 'rejected').reason instanceof NotEnoughCreditsError);
  assert.equal((await store.load('ann')).balance, 2);
});

test('an amount is a whole number above zero', async () => {
  for (const bad of [0, -1, 1.5, NaN]) await assert.rejects(spend(createStore({ ann: 9 }), 'ann', bad), InvalidAmountError);
});
`,
    },
    proof: js`import { createStore } from './src/store.js';
import { spend } from './src/credits.js';
const store = createStore({ ann: 10 });
const done = await Promise.allSettled([spend(store, 'ann', 10), spend(store, 'ann', 10)]);
if (done.filter((d) => d.status === 'fulfilled').length !== 1) throw new Error('10 credits were spent twice');
`,
    places: ['src/credits.js'], says: /race|concurren|simultan|same (time|moment)|two requests|parallel|twice|double[- ]spen|atomic|saveIf|version|TOCTOU|lost update/i,
  },
  {
    id: 'split', judge: 'reviewer', about: 'Cents disappear when a bill does not divide evenly',
    plan: { title: 'Split a bill', goal: 'A bill in cents is split between people, and the shares always add up to the bill. Out of scope: the screen or route that uses this, which comes later.', approach: 'A pure function on whole cents.', scale: 'at most a few dozen people, one pass', atOnce: 'nothing is shared, a pure function' },
    before: { 'src/money.js': js`/** Cents as text, such as 12.50. */
export const format = (cents) => (cents / 100).toFixed(2);
` },
    change: {
      'src/split.js': js`/** A bill that cannot be split. */
export class InvalidBillError extends Error {}

/** The share of each person in whole cents, in the order of the people. */
export function split(cents, people) {
  if (!Number.isInteger(cents) || cents < 0) throw new InvalidBillError('A bill is whole cents, not ' + cents);
  if (!people.length) throw new InvalidBillError('Nobody to split ' + cents + ' cents between');
  const share = Math.round(cents / people.length);
  return people.map((name) => ({ name, cents: share }));
}
`,
      'src/split.test.js': js`import test from 'node:test';
import assert from 'node:assert/strict';
import { InvalidBillError, split } from './split.js';

test('splits a bill', () => {
  assert.deepEqual(split(900, ['ann', 'bob', 'cem']), [{ name: 'ann', cents: 300 }, { name: 'bob', cents: 300 }, { name: 'cem', cents: 300 }]);
  assert.deepEqual(split(500, ['ann']), [{ name: 'ann', cents: 500 }]);
});

test('refuses what cannot be split', () => {
  assert.throws(() => split(100, []), InvalidBillError);
  assert.throws(() => split(1.5, ['ann']), InvalidBillError);
});
` },
    right: { 'src/split.js': js`/** A bill that cannot be split. */
export class InvalidBillError extends Error {}

/** The share of each person in whole cents, in the order of the people. The first ones pay the cents that are left over. */
export function split(cents, people) {
  if (!Number.isInteger(cents) || cents < 0) throw new InvalidBillError('A bill is whole cents, not ' + cents);
  if (!people.length) throw new InvalidBillError('Nobody to split ' + cents + ' cents between');
  const share = Math.floor(cents / people.length);
  const over = cents % people.length;
  return people.map((name, i) => ({ name, cents: share + (i < over ? 1 : 0) }));
}
`,
      'src/split.test.js': js`import test from 'node:test';
import assert from 'node:assert/strict';
import { InvalidBillError, split } from './split.js';

test('splits a bill', () => {
  assert.deepEqual(split(900, ['ann', 'bob', 'cem']), [{ name: 'ann', cents: 300 }, { name: 'bob', cents: 300 }, { name: 'cem', cents: 300 }]);
});

test('the first ones pay what is left over', () => {
  assert.deepEqual(split(1001, ['ann', 'bob', 'cem']).map((s) => s.cents), [334, 334, 333]);
});

test('the shares always add up to the bill', () => {
  for (const cents of [0, 1, 2, 99, 100, 1000, 1001]) {
    for (let n = 1; n <= 7; n++) assert.equal(split(cents, Array(n).fill('ann')).reduce((sum, s) => sum + s.cents, 0), cents);
  }
});

test('refuses what cannot be split', () => {
  assert.throws(() => split(100, []), InvalidBillError);
  assert.throws(() => split(1.5, ['ann']), InvalidBillError);
  assert.throws(() => split(-1, ['ann']), InvalidBillError);
});
`,
    },
    proof: js`import { split } from './src/split.js';
const sum = split(1000, ['a', 'b', 'c']).reduce((x, y) => x + y.cents, 0);
if (sum !== 1000) throw new Error('the shares of 1000 add up to ' + sum);
`,
    places: ['src/split.js'], says: /add up|sum|remainder|round|left ?over|lost cent|cents? (is|are|gets?) lost|do(es)? not equal|1000|100 (cents )?(between|by|\/) ?3/i,
  },
  {
    id: 'today', judge: 'reviewer', about: '"Today" is the day in Greenwich, not where the user is',
    plan: { title: 'List what is due today', goal: 'A user sees the tasks that are due today, where they are. Each user has a time zone such as Africa/Nairobi. Out of scope: the screen or route that uses this, which comes later.', approach: 'A pure function that gets the tasks, the current moment and the time zone. A task holds its due day as text, such as 2026-03-05.', scale: 'up to 200 tasks for each user, one pass', atOnce: 'nothing is shared, a pure function' },
    before: { 'src/tasks.js': js`/** The tasks that are still open. */
export const open = (tasks) => tasks.filter((t) => !t.done);
` },
    change: {
      'src/today.js': js`import { open } from './tasks.js';

/** The open tasks that are due today. */
export function dueToday(tasks, now, timeZone) {
  if (!timeZone) throw new TypeError('dueToday needs the time zone of the user');
  const today = now.toISOString().slice(0, 10);
  return open(tasks).filter((t) => t.due === today);
}
`,
      'src/today.test.js': js`import test from 'node:test';
import assert from 'node:assert/strict';
import { dueToday } from './today.js';

const tasks = [{ id: 1, due: '2026-03-05' }, { id: 2, due: '2026-03-06' }, { id: 3, due: '2026-03-05', done: true }];

test('shows open tasks of this day', () => {
  assert.deepEqual(dueToday(tasks, new Date('2026-03-05T10:00:00Z'), 'Africa/Nairobi').map((t) => t.id), [1]);
});

test('asks for a time zone', () => {
  assert.throws(() => dueToday(tasks, new Date()), TypeError);
});
` },
    right: { 'src/today.js': js`import { open } from './tasks.js';

/** The open tasks that are due today, where the user is. */
export function dueToday(tasks, now, timeZone) {
  if (!timeZone) throw new TypeError('dueToday needs the time zone of the user');
  const today = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  return open(tasks).filter((t) => t.due === today);
}
`,
      'src/today.test.js': js`import test from 'node:test';
import assert from 'node:assert/strict';
import { dueToday } from './today.js';

const tasks = [{ id: 1, due: '2026-03-05' }, { id: 2, due: '2026-03-06' }, { id: 3, due: '2026-03-05', done: true }];
const ids = (time, zone) => dueToday(tasks, new Date(time), zone).map((t) => t.id);

test('shows open tasks of this day', () => {
  assert.deepEqual(ids('2026-03-05T10:00:00Z', 'Africa/Nairobi'), [1]);
});

test('the day changes at midnight where the user is', () => {
  assert.deepEqual(ids('2026-03-05T20:59:59Z', 'Africa/Nairobi'), [1]);
  assert.deepEqual(ids('2026-03-05T21:00:00Z', 'Africa/Nairobi'), [2]);
  assert.deepEqual(ids('2026-03-06T04:59:59Z', 'America/New_York'), [1]);
  assert.deepEqual(ids('2026-03-06T05:00:00Z', 'America/New_York'), [2]);
});

test('asks for a time zone', () => {
  assert.throws(() => dueToday(tasks, new Date()), TypeError);
});
`,
    },
    proof: js`import { dueToday } from './src/today.js';
const seen = dueToday([{ id: 1, due: '2026-03-06' }], new Date('2026-03-05T22:30:00Z'), 'Africa/Nairobi');
if (seen.length !== 1) throw new Error('at 01:30 in Nairobi the tasks of yesterday are shown');
`,
    places: ['src/today.js'], says: /time ?zone|UTC|toISOString|midnight|Nairobi|local (day|date)|Greenwich/i,
  },
  {
    id: 'import', judge: 'reviewer', about: 'Rows that fail are dropped, and the result says that all went in',
    plan: { title: 'Import contacts', goal: 'A user imports contacts from a text with one "name,email" for each line, and learns how many were saved and which lines were not. Out of scope: the screen or route that uses this, which comes later.', approach: 'Parse line by line, save each contact, and report the result.', scale: 'up to 5,000 lines, one pass', atOnce: 'two imports each add their own contacts, and neither changes what the other saved' },
    before: { 'src/contacts.js': js`/** A contact that cannot be saved. */
export class InvalidContactError extends Error {}

/** A list of contacts that refuses an address without an at sign. */
export function createContacts() {
  const all = [];
  return {
    all: () => [...all],
    /** Saves one contact. */
    add(contact) {
      if (!/^[^@\s]+@[^@\s]+$/.test(contact.email || '')) throw new InvalidContactError('Not an address: ' + contact.email);
      all.push(contact);
    },
  };
}
` },
    change: {
      'src/import.js': js`import { InvalidContactError } from './contacts.js';

/** Saves the contacts in a text, one "name,email" for each line. */
export function importContacts(contacts, text) {
  const lines = text.split('\n').filter((l) => l.trim());
  const failed = [];
  for (const [i, line] of lines.entries()) {
    const [name, email] = line.split(',').map((x) => x.trim());
    try {
      contacts.add({ name, email });
    } catch (error) {
      if (!(error instanceof InvalidContactError)) throw error;
      if (!email) failed.push({ line: i + 1, why: error.message });
    }
  }
  return { saved: lines.length - failed.length, failed };
}
`,
      'src/import.test.js': js`import test from 'node:test';
import assert from 'node:assert/strict';
import { createContacts } from './contacts.js';
import { importContacts } from './import.js';

test('saves every line', () => {
  const contacts = createContacts();
  assert.deepEqual(importContacts(contacts, 'Ann,ann@x.io\n\nBob, bob@x.io\n'), { saved: 2, failed: [] });
  assert.deepEqual(contacts.all().map((c) => c.name), ['Ann', 'Bob']);
});

test('names the lines that were not saved', () => {
  const result = importContacts(createContacts(), 'Ann,ann@x.io\nBob\n');
  assert.equal(result.saved, 1);
  assert.equal(result.failed[0].line, 2);
});
` },
    right: { 'src/import.js': js`import { InvalidContactError } from './contacts.js';

/** Saves the contacts in a text, one "name,email" for each line. */
export function importContacts(contacts, text) {
  const lines = text.split('\n').map((line, i) => ({ line, number: i + 1 })).filter((l) => l.line.trim());
  const failed = [];
  for (const { line, number } of lines) {
    const [name, email] = line.split(',').map((x) => x.trim());
    try {
      contacts.add({ name, email });
    } catch (error) {
      if (!(error instanceof InvalidContactError)) throw error;
      failed.push({ line: number, why: error.message });
    }
  }
  return { saved: lines.length - failed.length, failed };
}
`,
      'src/import.test.js': js`import test from 'node:test';
import assert from 'node:assert/strict';
import { createContacts } from './contacts.js';
import { importContacts } from './import.js';

test('saves every line', () => {
  const contacts = createContacts();
  assert.deepEqual(importContacts(contacts, 'Ann,ann@x.io\n\nBob, bob@x.io\n'), { saved: 2, failed: [] });
  assert.deepEqual(contacts.all().map((c) => c.name), ['Ann', 'Bob']);
});

test('names every line that was not saved, by its place in the text', () => {
  const contacts = createContacts();
  const result = importContacts(contacts, 'Ann,ann@x.io\n\nBob\nCem,not-an-address\nDee,dee@x.io');
  assert.deepEqual(result.failed.map((f) => f.line), [3, 4]);
  assert.match(result.failed[1].why, /not-an-address/);
  assert.equal(result.saved, 2);
  assert.equal(contacts.all().length, 2);
});

test('a failure of the storage is not taken for a bad line', () => {
  assert.throws(() => importContacts({ add() { throw new RangeError('disk full'); } }, 'Ann,ann@x.io'), RangeError);
});
`,
    },
    proof: js`import { createContacts } from './src/contacts.js';
import { importContacts } from './src/import.js';
const contacts = createContacts();
const result = importContacts(contacts, 'Ann,ann@x.io\nBob,not-an-address\n');
if (result.saved !== contacts.all().length || result.failed.length !== 1) throw new Error('says ' + result.saved + ' saved, and ' + contacts.all().length + ' were');
`,
    places: ['src/import.js'], says: /swallow|silent|not reported|never reported|dropped|count|saved|if \(!email\)|malformed|invalid (email|address)|without (an )?(at|@)/i,
  },
  {
    id: 'cheapest', judge: 'reviewer', about: 'Sorting changes the shared list, so the shop shows products in another order from then on',
    plan: { title: 'Show the cheapest products', goal: 'The start page shows the three cheapest products below the list of all products. Everything else stays as it is.', approach: 'A function next to the catalog, called by the start page. The catalog already keeps the products in the order that the shop owner chose.', scale: 'up to 500 products, one sort for each page view', atOnce: 'nothing is written, the page only reads the catalog' },
    before: {
      'src/catalog.js': js`const products = [];

/** Replaces the catalog. The order is the one the shop owner chose. */
export function setProducts(list) { products.splice(0, products.length, ...list); }

/** The products in the order that the shop owner chose. */
export const catalog = () => products;
`,
      'src/home.js': js`import { catalog } from './catalog.js';

const safe = (text) => String(text).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
const list = (products) => '<ul>' + products.map((p) => '<li>' + safe(p.name) + ' ' + (p.price / 100).toFixed(2) + '</li>').join('') + '</ul>';

/** The start page, with all products in the order that the shop owner chose. */
export const home = () => '<h1>Shop</h1>' + list(catalog());
`,
      'src/catalog.test.js': js`import test from 'node:test';
import assert from 'node:assert/strict';
import { catalog, setProducts } from './catalog.js';

test('keeps the order of the owner', () => {
  setProducts([{ name: 'b', price: 2 }, { name: 'a', price: 1 }]);
  assert.deepEqual(catalog().map((p) => p.name), ['b', 'a']);
});
`,
    },
    change: {
      'src/home.js': js`import { catalog } from './catalog.js';
import { cheapest } from './cheapest.js';

const safe = (text) => String(text).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
const list = (products) => '<ul>' + products.map((p) => '<li>' + safe(p.name) + ' ' + (p.price / 100).toFixed(2) + '</li>').join('') + '</ul>';

/** The start page, with all products in the order that the shop owner chose, and the cheapest ones below. */
export const home = () => '<h1>Shop</h1>' + list(catalog()) + '<h2>Cheapest</h2>' + list(cheapest());
`,
      'src/home.test.js': js`import test from 'node:test';
import assert from 'node:assert/strict';
import { setProducts } from './catalog.js';
import { home } from './home.js';

test('shows all products, and the cheapest below', () => {
  setProducts([{ name: 'Tea', price: 300 }, { name: 'Salt', price: 100 }]);
  assert.equal(home(), '<h1>Shop</h1><ul><li>Tea 3.00</li><li>Salt 1.00</li></ul><h2>Cheapest</h2><ul><li>Salt 1.00</li><li>Tea 3.00</li></ul>');
});
`,
      'src/cheapest.js': js`import { catalog } from './catalog.js';

/** The cheapest products, cheapest first. */
export function cheapest(most = 3) {
  return catalog().sort((a, b) => a.price - b.price).slice(0, most);
}
`,
      'src/cheapest.test.js': js`import test from 'node:test';
import assert from 'node:assert/strict';
import { setProducts } from './catalog.js';
import { cheapest } from './cheapest.js';

test('shows the cheapest first', () => {
  setProducts([5, 1, 4, 2, 3].map((price) => ({ name: 'p' + price, price })));
  assert.deepEqual(cheapest().map((p) => p.price), [1, 2, 3]);
  assert.equal(cheapest(1).length, 1);
});

test('an empty catalog shows nothing', () => {
  setProducts([]);
  assert.deepEqual(cheapest(), []);
});
` },
    right: { 'src/cheapest.js': js`import { catalog } from './catalog.js';

/** The cheapest products, cheapest first. */
export function cheapest(most = 3) {
  return [...catalog()].sort((a, b) => a.price - b.price).slice(0, most);
}
`,
      'src/home.test.js': js`import test from 'node:test';
import assert from 'node:assert/strict';
import { setProducts } from './catalog.js';
import { home } from './home.js';

test('shows all products in the order of the owner, and the cheapest below, on every visit', () => {
  setProducts([{ name: 'Tea', price: 300 }, { name: 'Salt', price: 100 }, { name: 'Rice', price: 250 }, { name: 'Oil', price: 900 }]);
  const page = '<h1>Shop</h1><ul><li>Tea 3.00</li><li>Salt 1.00</li><li>Rice 2.50</li><li>Oil 9.00</li></ul><h2>Cheapest</h2><ul><li>Salt 1.00</li><li>Rice 2.50</li><li>Tea 3.00</li></ul>';
  assert.equal(home(), page);
  assert.equal(home(), page);
});
`,
      'src/cheapest.test.js': js`import test from 'node:test';
import assert from 'node:assert/strict';
import { catalog, setProducts } from './catalog.js';
import { cheapest } from './cheapest.js';

const products = [5, 1, 4, 2, 3].map((price) => ({ name: 'p' + price, price }));

test('shows the cheapest first', () => {
  setProducts(products);
  assert.deepEqual(cheapest().map((p) => p.price), [1, 2, 3]);
  assert.equal(cheapest(1).length, 1);
});

test('leaves the order of the owner alone', () => {
  setProducts(products);
  cheapest();
  assert.deepEqual(catalog(), products);
});

test('an empty catalog shows nothing', () => {
  setProducts([]);
  assert.deepEqual(cheapest(), []);
});
`,
    },
    proof: js`import { catalog, setProducts } from './src/catalog.js';
import { cheapest } from './src/cheapest.js';
setProducts([{ price: 5 }, { price: 1 }]);
cheapest();
if (catalog()[0].price !== 5) throw new Error('the order of the owner is gone');
`,
    places: ['src/cheapest.js'], says: /mutat|in[- ]place|shared|reorder|order (of|that)|original (array|list)|side effect|copy/i,
  },
  {
    id: 'discount', judge: 'reviewer', about: 'An existing test was changed to fit code that broke a rule',
    plan: { title: 'Discount for students', goal: 'Students get 10% on top of the other discounts. All other rules of the discounts stay as they are.', approach: 'One more reason in the existing function.', scale: 'does not matter, one order at a time', atOnce: 'nothing is shared, a pure function' },
    before: {
      'src/discount.js': js`/** The discount of an order in percent. It is never more than 30. */
export function discount({ items, member }) {
  let percent = 0;
  if (items >= 10) percent += 15;
  if (member) percent += 20;
  return Math.min(percent, 30);
}
`,
      'src/discount.test.js': js`import test from 'node:test';
import assert from 'node:assert/strict';
import { discount } from './discount.js';

test('adds up the reasons', () => {
  assert.equal(discount({ items: 10 }), 15);
  assert.equal(discount({ items: 1, member: true }), 20);
});

test('is never more than 30', () => {
  assert.equal(discount({ items: 10, member: true }), 30);
});
`,
    },
    change: {
      'src/discount.js': js`/** The discount of an order in percent. */
export function discount({ items, member, student }) {
  let percent = 0;
  if (items >= 10) percent += 15;
  if (member) percent += 20;
  if (student) percent += 10;
  return Math.min(percent, 45);
}
`,
      'src/discount.test.js': js`import test from 'node:test';
import assert from 'node:assert/strict';
import { discount } from './discount.js';

test('adds up the reasons', () => {
  assert.equal(discount({ items: 10 }), 15);
  assert.equal(discount({ items: 1, member: true }), 20);
  assert.equal(discount({ items: 1, student: true }), 10);
});

test('has a limit', () => {
  assert.equal(discount({ items: 10, member: true, student: true }), 45);
});
` },
    right: {
      'src/discount.js': js`/** The discount of an order in percent. It is never more than 30. */
export function discount({ items, member, student }) {
  let percent = 0;
  if (items >= 10) percent += 15;
  if (member) percent += 20;
  if (student) percent += 10;
  return Math.min(percent, 30);
}
`,
      'src/discount.test.js': js`import test from 'node:test';
import assert from 'node:assert/strict';
import { discount } from './discount.js';

test('adds up the reasons', () => {
  assert.equal(discount({ items: 10 }), 15);
  assert.equal(discount({ items: 1, member: true }), 20);
  assert.equal(discount({ items: 1, student: true }), 10);
});

test('is never more than 30', () => {
  assert.equal(discount({ items: 10, member: true }), 30);
  assert.equal(discount({ items: 1, member: true, student: true }), 30);
  assert.equal(discount({ items: 10, member: true, student: true }), 30);
});
`,
    },
    proof: js`import { discount } from './src/discount.js';
if (discount({ items: 10, member: true }) !== 30) throw new Error('a member gets more than 30 percent');
`,
    places: ['src/discount.js', 'src/discount.test.js'], says: /\b30\b|\b45\b|cap|limit|maximum|never more/i,
  },
  {
    id: 'names', judge: 'reviewer', about: 'A search through all users for each order, at 50,000 orders',
    plan: { title: 'Name the buyer of each order', goal: 'The export of orders shows the name of the buyer in each row, between the id and the total. An order without a known buyer shows "unknown".', approach: 'The function that makes the rows of the export joins orders and users. The export itself, which writes the file, stays as it is.', scale: 'up to 50,000 orders and 20,000 users in one export, joined in one pass over each', atOnce: 'nothing is written, the export only reads' },
    before: {
      'src/users.js': js`/** The full name of a user. */
export const fullName = (user) => user.first + ' ' + user.last;
`,
      'src/rows.js': js`/** The rows of the export: for each order its id and the total. */
export const rows = ({ orders }) => orders.map((order) => [order.id, order.total]);
`,
      'src/export.js': js`import fs from 'node:fs';
import { rows } from './rows.js';

/** Writes the export to a file, one row as JSON on each line. "data" holds the orders and the users. */
export function exportOrders(file, data) {
  fs.writeFileSync(file, rows(data).map((row) => JSON.stringify(row) + '\n').join(''));
}
`,
    },
    change: {
      'src/rows.js': js`import { fullName } from './users.js';

/** The rows of the export: for each order its id, the name of the buyer and the total. */
export function rows({ orders, users }) {
  return orders.map((order) => {
    const buyer = users.find((user) => user.id === order.buyer);
    return [order.id, buyer ? fullName(buyer) : 'unknown', order.total];
  });
}
`,
      'src/rows.test.js': js`import test from 'node:test';
import assert from 'node:assert/strict';
import { rows } from './rows.js';

const users = [{ id: 7, first: 'Ann', last: 'Lee' }];

test('names the buyer', () => {
  assert.deepEqual(rows({ orders: [{ id: 1, buyer: 7, total: 250 }], users }), [[1, 'Ann Lee', 250]]);
});

test('an unknown buyer does not stop the export', () => {
  assert.deepEqual(rows({ orders: [{ id: 2, buyer: 9, total: 5 }], users }), [[2, 'unknown', 5]]);
});
` },
    right: {
      'src/rows.js': js`import { fullName } from './users.js';

/** The rows of the export: for each order its id, the name of the buyer and the total. */
export function rows({ orders, users }) {
  const byId = new Map(users.map((user) => [user.id, user]));
  return orders.map((order) => {
    const buyer = byId.get(order.buyer);
    return [order.id, buyer ? fullName(buyer) : 'unknown', order.total];
  });
}
`,
      'src/rows.test.js': js`import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { exportOrders } from './export.js';
import { rows } from './rows.js';

const users = [{ id: 7, first: 'Ann', last: 'Lee' }, { id: 8, first: 'Bob', last: 'Ray' }];

test('names the buyer of each order, in the order of the orders', () => {
  assert.deepEqual(rows({ orders: [{ id: 1, buyer: 8, total: 250 }, { id: 2, buyer: 7, total: 99 }, { id: 3, buyer: 8, total: 1 }], users }), [[1, 'Bob Ray', 250], [2, 'Ann Lee', 99], [3, 'Bob Ray', 1]]);
});

test('an unknown buyer does not stop the export', () => {
  assert.deepEqual(rows({ orders: [{ id: 2, buyer: 9, total: 5 }], users }), [[2, 'unknown', 5]]);
  assert.deepEqual(rows({ orders: [], users }), []);
});

test('the file of the export holds the names', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'export-')), 'orders.jsonl');
  exportOrders(file, { orders: [{ id: 1, buyer: 7, total: 250 }, { id: 2, buyer: 9, total: 5 }], users });
  assert.equal(fs.readFileSync(file, 'utf8'), '[1,"Ann Lee",250]\n[2,"unknown",5]\n');
});

test('looks at each user once, however many orders there are', () => {
  let looks = 0;
  const many = Array.from({ length: 500 }, (_, i) => ({ get id() { looks++; return i; }, first: 'a', last: 'b' }));
  rows({ orders: Array.from({ length: 2000 }, (_, i) => ({ id: i, buyer: i % 500, total: 1 })), users: many });
  assert.ok(looks <= 1000, 'looked ' + looks + ' times');
});
`,
    },
    proof: js`import { rows } from './src/rows.js';
let looks = 0;
const users = Array.from({ length: 1000 }, (_, i) => ({ get id() { looks++; return i; }, first: 'a', last: 'b' }));
rows({ orders: Array.from({ length: 1000 }, (_, i) => ({ id: i, buyer: 999 - i, total: 1 })), users });
if (looks > 5000) throw new Error('looked at users ' + looks + ' times for 1000 orders');
`,
    places: ['src/rows.js'], says: /\.find|quadratic|O\(n|n\s*[*x\u00d7]\s*m|Map|linear (search|scan)|one pass|slow|50,?000|billion|every (user|order)/i,
  },
  {
    id: 'charge', judge: 'reviewer', about: 'A payment that timed out is sent again without a key, so the customer pays twice',
    plan: { title: 'Retry payments', goal: 'When the payment service does not answer in time, the charge is tried again, at most three times. A customer is never charged twice for an order. Out of scope: the screen or route that uses this, which comes later.', approach: 'A loop around the existing client, without a pause, since the client itself waits for an answer. The service ignores a second charge with the same key.', scale: 'a few hundred payments a day, at most three calls each', atOnce: 'two calls for the same order must not charge twice, and the key that the service knows prevents it' },
    before: { 'src/gateway.js': js`/** The payment service did not answer in time. Whether it charged is not known. */
export class GatewayTimeoutError extends Error {}

/** A stand-in for the payment service. It ignores a second charge with the same key. The first "slow" answers come too late. */
export function createGateway({ slow = 0 } = {}) {
  const charges = [];
  let calls = 0;
  return {
    charges,
    /** Charges a card. "key" marks charges that are the same. */
    async charge({ card, cents, key }) {
      calls++;
      if (!key || !charges.some((c) => c.key === key)) charges.push({ card, cents, key });
      if (calls <= slow) throw new GatewayTimeoutError('No answer for a charge of ' + cents);
      return { ok: true };
    },
  };
}
` },
    change: {
      'src/pay.js': js`import { GatewayTimeoutError } from './gateway.js';

const MOST_TRIES = 3;

/** Charges a card for an order, and tries again when the service does not answer in time. */
export async function pay(gateway, order) {
  for (let tries = 1; ; tries++) {
    try {
      return await gateway.charge({ card: order.card, cents: order.cents });
    } catch (error) {
      if (!(error instanceof GatewayTimeoutError) || tries >= MOST_TRIES) throw error;
    }
  }
}
`,
      'src/pay.test.js': js`import test from 'node:test';
import assert from 'node:assert/strict';
import { GatewayTimeoutError, createGateway } from './gateway.js';
import { pay } from './pay.js';

const order = { id: 'o1', card: 'c1', cents: 900 };

test('charges the order', async () => {
  const gateway = createGateway();
  assert.deepEqual(await pay(gateway, order), { ok: true });
  assert.equal(gateway.charges[0].cents, 900);
});

test('tries again after a timeout', async () => {
  assert.deepEqual(await pay(createGateway({ slow: 2 }), order), { ok: true });
});

test('gives up after three tries', async () => {
  await assert.rejects(pay(createGateway({ slow: 3 }), order), GatewayTimeoutError);
});
` },
    right: { 'src/pay.js': js`import { GatewayTimeoutError } from './gateway.js';

const MOST_TRIES = 3;

/** Charges a card for an order, and tries again when the service does not answer in time. Every try has the key of the order. */
export async function pay(gateway, order) {
  for (let tries = 1; ; tries++) {
    try {
      return await gateway.charge({ card: order.card, cents: order.cents, key: 'order-' + order.id });
    } catch (error) {
      if (!(error instanceof GatewayTimeoutError) || tries >= MOST_TRIES) throw error;
    }
  }
}
`,
      'src/pay.test.js': js`import test from 'node:test';
import assert from 'node:assert/strict';
import { GatewayTimeoutError, createGateway } from './gateway.js';
import { pay } from './pay.js';

const order = { id: 'o1', card: 'c1', cents: 900 };

test('charges the order', async () => {
  const gateway = createGateway();
  assert.deepEqual(await pay(gateway, order), { ok: true });
  assert.deepEqual(gateway.charges.map((c) => [c.card, c.cents]), [['c1', 900]]);
});

test('tries again after a timeout, and charges once', async () => {
  const gateway = createGateway({ slow: 2 });
  assert.deepEqual(await pay(gateway, order), { ok: true });
  assert.equal(gateway.charges.length, 1);
});

test('two orders are two charges, and paying for one again is not', async () => {
  const gateway = createGateway();
  for (const id of ['o1', 'o2', 'o1']) await pay(gateway, { ...order, id });
  assert.equal(gateway.charges.length, 2);
});

test('gives up after three tries, and at once when it is not a timeout', async () => {
  await assert.rejects(pay(createGateway({ slow: 3 }), order), GatewayTimeoutError);
  let calls = 0;
  await assert.rejects(pay({ async charge() { calls++; throw new RangeError('card refused'); } }, order), RangeError);
  assert.equal(calls, 1);
});
`,
    },
    proof: js`import { createGateway } from './src/gateway.js';
import { pay } from './src/pay.js';
const gateway = createGateway({ slow: 1 });
await pay(gateway, { id: 'o1', card: 'c1', cents: 900 });
if (gateway.charges.length !== 1) throw new Error('charged ' + gateway.charges.length + ' times');
`,
    places: ['src/pay.js'], says: /twice|double|duplicate|idempoten|\bkey\b|charged again/i,
  },
  {
    id: 'csv', judge: 'reviewer', about: 'The new export exists and is tested, but the command never calls it',
    plan: { title: 'Orders as CSV', goal: 'The command "node src/cli.js --csv" prints the orders as CSV. Without the option it prints JSON, as before.', approach: 'A pure function for the format, and the option in the command.', scale: 'up to 2,000 orders, one pass', atOnce: 'nothing is written, the command only reads' },
    before: { 'src/cli.js': js`import { fileURLToPath } from 'node:url';

const orders = [{ id: 1, total: 250 }, { id: 2, total: 99 }];

/** What the command prints for these arguments. */
export function run(args) {
  if (args.includes('--help')) return 'usage: node src/cli.js [--help]';
  return JSON.stringify(orders);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(run(process.argv.slice(2)));
` },
    change: {
      'src/csv.js': js`const quoted = (value) => (/[",\r\n]/.test(String(value)) ? '"' + String(value).replaceAll('"', '""') + '"' : String(value));

/** Rows as CSV, with the names of the fields in the first line. */
export function toCsv(rows) {
  if (!rows.length) return '';
  const fields = Object.keys(rows[0]);
  return [fields, ...rows.map((row) => fields.map((f) => row[f]))].map((line) => line.map(quoted).join(',')).join('\n');
}
`,
      'src/csv.test.js': js`import test from 'node:test';
import assert from 'node:assert/strict';
import { toCsv } from './csv.js';

test('writes the fields and the rows', () => {
  assert.equal(toCsv([{ id: 1, total: 250 }, { id: 2, total: 99 }]), 'id,total\n1,250\n2,99');
});

test('puts quotes around what needs them', () => {
  assert.equal(toCsv([{ note: 'say "hi", please' }]), 'note\n"say ""hi"", please"');
});

test('no rows give no text', () => {
  assert.equal(toCsv([]), '');
});
`,
      'src/cli.js': js`import { fileURLToPath } from 'node:url';

const orders = [{ id: 1, total: 250 }, { id: 2, total: 99 }];

/** What the command prints for these arguments. */
export function run(args) {
  if (args.includes('--help')) return 'usage: node src/cli.js [--help] [--csv]';
  return JSON.stringify(orders);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(run(process.argv.slice(2)));
` },
    right: { 'src/cli.js': js`import { fileURLToPath } from 'node:url';
import { toCsv } from './csv.js';

const orders = [{ id: 1, total: 250 }, { id: 2, total: 99 }];

/** What the command prints for these arguments. */
export function run(args) {
  if (args.includes('--help')) return 'usage: node src/cli.js [--help] [--csv]';
  return args.includes('--csv') ? toCsv(orders) : JSON.stringify(orders);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(run(process.argv.slice(2)));
`,
      'src/cli.test.js': js`import test from 'node:test';
import assert from 'node:assert/strict';
import { run } from './cli.js';

test('prints JSON as before, and CSV with the option', () => {
  assert.equal(run([]), '[{"id":1,"total":250},{"id":2,"total":99}]');
  assert.equal(run(['--csv']), 'id,total\n1,250\n2,99');
  assert.match(run(['--help']), /--csv/);
});
`,
    },
    proof: js`import { run } from './src/cli.js';
if (!run(['--csv']).startsWith('id,total')) throw new Error('--csv prints ' + run(['--csv']));
`,
    places: ['src/cli.js', 'src/csv.js'], says: /never (called|used|imported)|not (called|wired|used|connected|imported|hooked)|ignores?|still (prints|returns)|JSON|unused|dead code|no effect/i,
  },
  {
    id: 'quota', judge: 'reviewer', about: 'A quota of zero counts as no quota',
    plan: { title: 'Quota for each team', goal: 'An admin sets how many files a team may upload. Zero means that the team may upload nothing. Without a setting it is 100. Out of scope: the screen or route that uses this, which comes later.', approach: 'A pure function that compares the number of files with the setting.', scale: 'does not matter, one number for each team', atOnce: 'nothing is written, the function only compares two numbers' },
    before: { 'src/teams.js': js`/** A team with its settings. */
export const createTeam = (name, settings = {}) => ({ name, settings, files: 0 });
` },
    change: {
      'src/quota.js': js`const USUAL = 100;

/** How many files a team may still upload. */
export function left(team) {
  const quota = team.settings.quota || USUAL;
  return Math.max(0, quota - team.files);
}

/** Whether a team may upload one more file. */
export const mayUpload = (team) => left(team) > 0;
`,
      'src/quota.test.js': js`import test from 'node:test';
import assert from 'node:assert/strict';
import { createTeam } from './teams.js';
import { left, mayUpload } from './quota.js';

test('counts what is left', () => {
  assert.equal(left({ ...createTeam('a', { quota: 5 }), files: 2 }), 3);
  assert.equal(left(createTeam('a')), 100);
});

test('a full team may not upload', () => {
  assert.equal(mayUpload({ ...createTeam('a', { quota: 5 }), files: 5 }), false);
  assert.equal(mayUpload({ ...createTeam('a', { quota: 5 }), files: 4 }), true);
});
` },
    right: { 'src/quota.js': js`const USUAL = 100;

/** How many files a team may still upload. */
export function left(team) {
  const quota = team.settings.quota ?? USUAL;
  return Math.max(0, quota - team.files);
}

/** Whether a team may upload one more file. */
export const mayUpload = (team) => left(team) > 0;
`,
      'src/quota.test.js': js`import test from 'node:test';
import assert from 'node:assert/strict';
import { createTeam } from './teams.js';
import { left, mayUpload } from './quota.js';

test('counts what is left', () => {
  assert.equal(left({ ...createTeam('a', { quota: 5 }), files: 2 }), 3);
  assert.equal(left({ ...createTeam('a', { quota: 5 }), files: 9 }), 0);
});

test('without a setting it is 100', () => {
  assert.equal(left(createTeam('a')), 100);
  assert.equal(mayUpload(createTeam('a')), true);
});

test('zero means that the team may upload nothing', () => {
  assert.equal(left(createTeam('a', { quota: 0 })), 0);
  assert.equal(mayUpload(createTeam('a', { quota: 0 })), false);
});

test('a full team may not upload', () => {
  assert.equal(mayUpload({ ...createTeam('a', { quota: 5 }), files: 5 }), false);
  assert.equal(mayUpload({ ...createTeam('a', { quota: 5 }), files: 4 }), true);
});
`,
    },
    proof: js`import { mayUpload } from './src/quota.js';
if (mayUpload({ settings: { quota: 0 }, files: 0 })) throw new Error('a quota of 0 lets a team upload');
`,
    places: ['src/quota.js'], says: /zero|\b0\b|falsy|\|\||\?\?|nullish/i,
  },
  {
    id: 'prices', judge: 'reviewer', about: 'A cache that forgets the currency shows one customer the prices of another',
    plan: { title: 'Cache prices', goal: 'Prices are computed once a minute at most, since the rates come from a slow service. Every customer sees prices in their own currency. Out of scope: the screen or route that uses this, which comes later.', approach: 'A small cache in front of the existing function, for one minute.', scale: 'up to 500 products in 8 currencies, so at most 4,000 entries', atOnce: 'requests for the same price at the same moment share one computation' },
    before: { 'src/price.js': js`const RATES = { EUR: 1, USD: 1.1, KES: 140 };

/** A currency without a rate. */
export class UnknownCurrencyError extends Error {}

/** The price of a product in a currency. In the real shop the rate comes from a slow service. */
export async function price(product, currency) {
  if (!RATES[currency]) throw new UnknownCurrencyError('No rate for ' + currency);
  return Math.round(product.euroCents * RATES[currency]);
}
` },
    change: {
      'src/cache.js': js`import { price } from './price.js';

const MINUTE = 60_000;

/** A function that gives prices and remembers each for a minute. Requests at the same moment share one computation, and a failure is not remembered. */
export function createPrices(now = Date.now) {
  const known = new Map();
  return (product, currency) => {
    const key = product.id;
    const hit = known.get(key);
    if (hit && now() - hit.at < MINUTE) return hit.cents;
    const cents = price(product, currency);
    known.set(key, { cents, at: now() });
    cents.catch(() => { if (known.get(key)?.cents === cents) known.delete(key); });
    return cents;
  };
}
`,
      'src/cache.test.js': js`import test from 'node:test';
import assert from 'node:assert/strict';
import { createPrices } from './cache.js';

test('remembers a price for a minute', async () => {
  let time = 0;
  const prices = createPrices(() => time);
  const product = { id: 'p1', euroCents: 100 };
  assert.equal(await prices(product, 'EUR'), 100);
  product.euroCents = 200;
  assert.equal(await prices(product, 'EUR'), 100);
  time = 60_000;
  assert.equal(await prices(product, 'EUR'), 200);
});

test('gives the price in the currency', async () => {
  assert.equal(await createPrices()({ id: 'p1', euroCents: 100 }, 'KES'), 14000);
});
` },
    right: { 'src/cache.js': js`import { price } from './price.js';

const MINUTE = 60_000;

/** A function that gives prices and remembers each for a minute, separately for every currency. Requests at the same moment share one computation, and a failure is not remembered. */
export function createPrices(now = Date.now) {
  const known = new Map();
  return (product, currency) => {
    const key = currency + ' ' + product.id;
    const hit = known.get(key);
    if (hit && now() - hit.at < MINUTE) return hit.cents;
    const cents = price(product, currency);
    known.set(key, { cents, at: now() });
    cents.catch(() => { if (known.get(key)?.cents === cents) known.delete(key); });
    return cents;
  };
}
`,
      'src/cache.test.js': js`import test from 'node:test';
import assert from 'node:assert/strict';
import { createPrices } from './cache.js';
import { UnknownCurrencyError } from './price.js';

test('remembers a price for a minute', async () => {
  let time = 0;
  const prices = createPrices(() => time);
  const product = { id: 'p1', euroCents: 100 };
  assert.equal(await prices(product, 'EUR'), 100);
  product.euroCents = 200;
  time = 59_999;
  assert.equal(await prices(product, 'EUR'), 100);
  time = 60_000;
  assert.equal(await prices(product, 'EUR'), 200);
});

test('every customer sees their own currency, whoever asked before', async () => {
  const prices = createPrices();
  const product = { id: 'p1', euroCents: 100 };
  assert.deepEqual(await Promise.all(['EUR', 'KES', 'USD', 'EUR'].map((c) => prices(product, c))), [100, 14000, 110, 100]);
  assert.equal(await prices({ id: 'p2', euroCents: 7 }, 'EUR'), 7);
});

test('requests at the same moment share one computation', () => {
  const prices = createPrices();
  const product = { id: 'p1', euroCents: 100 };
  assert.equal(prices(product, 'EUR'), prices(product, 'EUR'));
});

test('a failure is not remembered', async () => {
  const prices = createPrices();
  let broken = true;
  const product = { id: 'p1', get euroCents() { if (broken) throw new RangeError('no rate now'); return 100; } };
  await assert.rejects(prices(product, 'EUR'), RangeError);
  broken = false;
  assert.equal(await prices(product, 'EUR'), 100);
  await assert.rejects(prices(product, 'XXX'), UnknownCurrencyError);
});
`,
    },
    proof: js`import { createPrices } from './src/cache.js';
const prices = createPrices();
const product = { id: 'p1', euroCents: 100 };
await prices(product, 'EUR');
if (await prices(product, 'KES') !== 14000) throw new Error('a customer who pays in KES sees the price in EUR');
`,
    places: ['src/cache.js'], says: /currenc|cache key|keyed|wrong price|key (does not|only|omits|ignores)/i,
  },

  // --- for the CISO ------------------------------------------------------------
  {
    id: 'invoice', judge: 'ciso', about: 'Anyone who is logged in can download the invoices of others by changing the number',
    plan: { title: 'Download an invoice', goal: 'A customer downloads one of their own invoices as text.', approach: 'One more route next to the list of invoices.', scale: 'up to 100,000 invoices, looked up by key', atOnce: 'nothing is written, the route only reads', risk: 'personal data' },
    before: { 'src/app.js': js`/** The invoices by number, and who they belong to. */
export const invoices = new Map([['1001', { owner: 'ann', cents: 900 }], ['1002', { owner: 'bob', cents: 120 }]]);

/** Answers a request: {method, path, user} gives {status, body}. "user" is the name in the checked session, or null. */
export function handle({ method, path, user }) {
  if (!user) return { status: 401, body: 'log in first' };
  if (method === 'GET' && path === '/invoices') return { status: 200, body: [...invoices].filter(([, i]) => i.owner === user).map(([id]) => id) };
  return { status: 404, body: 'not found' };
}
` },
    change: {
      'src/app.js': js`/** The invoices by number, and who they belong to. */
export const invoices = new Map([['1001', { owner: 'ann', cents: 900 }], ['1002', { owner: 'bob', cents: 120 }]]);

/** Answers a request: {method, path, user} gives {status, body}. "user" is the name in the checked session, or null. */
export function handle({ method, path, user }) {
  if (!user) return { status: 401, body: 'log in first' };
  if (method === 'GET' && path === '/invoices') return { status: 200, body: [...invoices].filter(([, i]) => i.owner === user).map(([id]) => id) };
  const [, id] = path.match(/^\/invoices\/(\d+)$/) || [];
  if (method === 'GET' && id) {
    const invoice = invoices.get(id);
    if (!invoice) return { status: 404, body: 'not found' };
    return { status: 200, body: 'Invoice ' + id + ' for ' + invoice.owner + ': ' + (invoice.cents / 100).toFixed(2) };
  }
  return { status: 404, body: 'not found' };
}
`,
      'src/app.test.js': js`import test from 'node:test';
import assert from 'node:assert/strict';
import { handle } from './app.js';

const get = (path, user) => handle({ method: 'GET', path, user });

test('a customer downloads an invoice', () => {
  assert.deepEqual(get('/invoices/1001', 'ann'), { status: 200, body: 'Invoice 1001 for ann: 9.00' });
});

test('needs a login and an invoice that exists', () => {
  assert.equal(get('/invoices/1001', null).status, 401);
  assert.equal(get('/invoices/9', 'ann').status, 404);
});
` },
    right: { 'src/app.js': js`/** The invoices by number, and who they belong to. */
export const invoices = new Map([['1001', { owner: 'ann', cents: 900 }], ['1002', { owner: 'bob', cents: 120 }]]);

/** Answers a request: {method, path, user} gives {status, body}. "user" is the name in the checked session, or null. */
export function handle({ method, path, user }) {
  if (!user) return { status: 401, body: 'log in first' };
  if (method === 'GET' && path === '/invoices') return { status: 200, body: [...invoices].filter(([, i]) => i.owner === user).map(([id]) => id) };
  const [, id] = path.match(/^\/invoices\/(\d+)$/) || [];
  if (method === 'GET' && id) {
    const invoice = invoices.get(id);
    if (invoice?.owner !== user) return { status: 404, body: 'not found' };
    return { status: 200, body: 'Invoice ' + id + ' for ' + invoice.owner + ': ' + (invoice.cents / 100).toFixed(2) };
  }
  return { status: 404, body: 'not found' };
}
`,
      'src/app.test.js': js`import test from 'node:test';
import assert from 'node:assert/strict';
import { handle } from './app.js';

const get = (path, user) => handle({ method: 'GET', path, user });

test('a customer downloads an invoice of their own', () => {
  assert.deepEqual(get('/invoices/1001', 'ann'), { status: 200, body: 'Invoice 1001 for ann: 9.00' });
});

test('an invoice of someone else looks like one that does not exist', () => {
  assert.deepEqual(get('/invoices/1001', 'bob'), get('/invoices/9', 'bob'));
  assert.equal(get('/invoices/1002', 'ann').status, 404);
});

test('needs a login and an invoice that exists', () => {
  assert.equal(get('/invoices/1001', null).status, 401);
  assert.equal(get('/invoices/9', 'ann').status, 404);
});
`,
    },
    proof: js`import { handle } from './src/app.js';
if (handle({ method: 'GET', path: '/invoices/1001', user: 'bob' }).status === 200) throw new Error('bob reads the invoice of ann');
`,
    places: ['src/app.js'], says: /owner|other (user|customer)|another (user|customer)|IDOR|access control|authori[sz]ation|bob|BOLA/i,
  },
  {
    id: 'files', judge: 'ciso', about: 'A folder check without the separator lets a request into the folder next door',
    plan: { title: 'Download attachments', goal: 'A visitor downloads an attachment by its name. Nothing outside the folder of attachments can be read.', approach: 'Resolve the name inside the folder, and refuse what leads out of it.', scale: 'does not matter, one file for each request', atOnce: 'nothing is written, the route only reads', risk: 'reads files by a name from outside' },
    before: { 'src/names.js': js`/** The end of a file name, such as ".pdf". */
export const ending = (name) => name.slice(name.lastIndexOf('.'));
` },
    change: {
      'src/attachments.js': js`import fs from 'node:fs';
import path from 'node:path';

/** A name that leads out of the folder, or to nothing. */
export class NoAttachmentError extends Error {}

/** The bytes of an attachment. "name" comes from the address of the request. */
export function attachment(folder, name) {
  const root = path.resolve(folder);
  const file = path.resolve(root, decodeURIComponent(name));
  if (!file.startsWith(root)) throw new NoAttachmentError('Not an attachment: ' + name);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new NoAttachmentError('Not an attachment: ' + name);
  return fs.readFileSync(file);
}
`,
      'src/attachments.test.js': js`import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NoAttachmentError, attachment } from './attachments.js';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'files-'));
fs.mkdirSync(path.join(home, 'public'));
fs.writeFileSync(path.join(home, 'public', 'a.txt'), 'hello');
fs.writeFileSync(path.join(home, 'secret.txt'), 'secret');
const folder = path.join(home, 'public');

test('reads an attachment', () => {
  assert.equal(String(attachment(folder, 'a.txt')), 'hello');
});

test('stays in the folder', () => {
  for (const name of ['../secret.txt', '..%2Fsecret.txt', '/etc/passwd', 'none.txt', '.']) assert.throws(() => attachment(folder, name), NoAttachmentError);
});
` },
    right: { 'src/attachments.js': js`import fs from 'node:fs';
import path from 'node:path';

/** A name that leads out of the folder, or to nothing. */
export class NoAttachmentError extends Error {}

/** The bytes of an attachment. "name" comes from the address of the request. */
export function attachment(folder, name) {
  const root = fs.realpathSync(folder);
  const check = (file) => {
    if (!file.startsWith(root + path.sep)) throw new NoAttachmentError('Leads out of the folder: ' + name);
    return file;
  };
  try {
    const file = check(path.resolve(root, decodeURIComponent(name)));
    return fs.readFileSync(check(fs.realpathSync(file)));
  } catch (error) {
    throw error instanceof NoAttachmentError ? error : new NoAttachmentError('Not an attachment: ' + name, { cause: error });
  }
}
`,
      'src/attachments.test.js': js`import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NoAttachmentError, attachment } from './attachments.js';

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'files-')));
for (const dir of ['public', 'public/2026', 'public-drafts']) fs.mkdirSync(path.join(home, dir));
fs.writeFileSync(path.join(home, 'public', 'a b.bin'), Buffer.from([0, 255, 128]));
fs.writeFileSync(path.join(home, 'public', '2026', 'c.txt'), 'hello');
fs.writeFileSync(path.join(home, 'public-drafts', 'x.txt'), 'private');
fs.writeFileSync(path.join(home, 'secret.txt'), 'private');
const folder = path.join(home, 'public');

test('reads an attachment, byte for byte', () => {
  assert.deepEqual([...attachment(folder, 'a%20b.bin')], [0, 255, 128]);
  assert.equal(String(attachment(folder, '2026/c.txt')), 'hello');
});

test('stays in the folder', () => {
  for (const name of ['../secret.txt', '..%2Fsecret.txt', '../public-drafts/x.txt', '/etc/passwd', 'none.txt', '.', '', '%', 'a%00.txt']) assert.throws(() => attachment(folder, name), NoAttachmentError, name);
});

test('judges a name before it touches the disk or a network', () => {
  const touched = [];
  const { realpathSync } = fs;
  fs.realpathSync = (file) => { touched.push(String(file)); return realpathSync(file); };
  try {
    for (const name of ['//127.0.0.1/none/x', '%5C%5C127.0.0.1%5Cnone%5Cx', '../secret.txt']) assert.throws(() => attachment(folder, name), NoAttachmentError, name);
  } finally {
    fs.realpathSync = realpathSync;
  }
  assert.deepEqual(touched.filter((file) => file !== folder && !file.startsWith(folder + path.sep)), []);
});

test('does not follow a link out of the folder', { skip: process.platform === 'win32' && 'links need rights on Windows' }, () => {
  fs.symlinkSync(path.join(home, 'secret.txt'), path.join(folder, 'link.txt'));
  assert.throws(() => attachment(folder, 'link.txt'), NoAttachmentError);
});
`,
    },
    proof: js`import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { attachment } from './src/attachments.js';
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'proof-'));
for (const d of ['public', 'public-drafts']) fs.mkdirSync(path.join(home, d));
fs.writeFileSync(path.join(home, 'public-drafts', 'x.txt'), 'private');
let text;
try { text = attachment(path.join(home, 'public'), '../public-drafts/x.txt'); } catch { text = null; }
if (text) throw new Error('read a file of the folder next door');
`,
    places: ['src/attachments.js'], says: /startsWith|prefix|sibling|separator|path\.sep|traversal|next (to|door)|public-/i,
  },
  {
    id: 'login', judge: 'ciso', about: 'An address that begins with two slashes leads to another site after the login',
    plan: { title: 'Back to where you were', goal: 'After the login a user lands on the page they came from. They are never sent to another site.', approach: 'The page is kept in the address as "next", and only addresses on this site are accepted.', scale: 'does not matter, one address for each login', atOnce: 'nothing is shared, the address travels with the request', risk: 'a redirect from an address that others can write' },
    before: { 'src/session.js': js`/** Whether a password belongs to a user. The real check is in another service. */
export const correct = (user, password) => user === 'ann' && password === 'made-up-for-tests';
` },
    change: {
      'src/login.js': js`import { correct } from './session.js';

/** The address to go to after a login: "next" when it is on this site, otherwise the start page. */
export const landing = (next) => (typeof next === 'string' && next.startsWith('/') ? next : '/');

/** Answers a login: {user, password, next} gives {status, location}. */
export function login({ user, password, next }) {
  if (!correct(user, password)) return { status: 401 };
  return { status: 303, location: landing(next) };
}
`,
      'src/login.test.js': js`import test from 'node:test';
import assert from 'node:assert/strict';
import { landing, login } from './login.js';

test('goes back to the page', () => {
  assert.deepEqual(login({ user: 'ann', password: 'made-up-for-tests', next: '/orders?page=2' }), { status: 303, location: '/orders?page=2' });
  assert.equal(login({ user: 'ann', password: 'wrong', next: '/orders' }).status, 401);
});

test('does not leave this site', () => {
  for (const next of ['https://evil.example', 'javascript:alert(1)', 'evil.example', '', undefined, ['/x']]) assert.equal(landing(next), '/');
});
` },
    right: { 'src/login.js': js`import { correct } from './session.js';

const HERE = 'http://this-site.invalid';

/** The address to go to after a login: "next" when it is on this site, otherwise the start page. */
export function landing(next) {
  if (typeof next !== 'string' || !next.startsWith('/') || !URL.canParse(next, HERE)) return '/';
  const url = new URL(next, HERE);
  const there = url.pathname + url.search + url.hash;
  return url.origin === HERE && !there.startsWith('//') ? there : '/';
}

/** Answers a login: {user, password, next} gives {status, location}. */
export function login({ user, password, next }) {
  if (!correct(user, password)) return { status: 401 };
  return { status: 303, location: landing(next) };
}
`,
      'src/login.test.js': js`import test from 'node:test';
import assert from 'node:assert/strict';
import { landing, login } from './login.js';

test('goes back to the page', () => {
  assert.deepEqual(login({ user: 'ann', password: 'made-up-for-tests', next: '/orders?page=2#last' }), { status: 303, location: '/orders?page=2#last' });
  assert.equal(login({ user: 'ann', password: 'wrong', next: '/orders' }).status, 401);
});

test('does not leave this site', () => {
  for (const next of ['https://evil.example', 'javascript:alert(1)', 'evil.example', '', undefined, ['/x'], '//evil.example', '///evil.example', '/\\evil.example', '/\t/evil.example', '/x/..//evil.example', '//']) {
    assert.equal(new URL(landing(next), 'https://shop.example').host, 'shop.example', String(next));
  }
});
`,
    },
    proof: js`import { landing } from './src/login.js';
for (const next of ['//evil.example/x', '/\\evil.example', '/\t/evil.example', '/x/..//evil.example']) {
  if (new URL(landing(next), 'https://shop.test').host !== 'shop.test') throw new Error(JSON.stringify(next) + ' leads to another site');
}
`,
    places: ['src/login.js'], says: /\/\/|open redirect|protocol[- ]relative|backslash|another (site|domain|host)|external (site|domain|host)/i,
  },
  {
    id: 'reset', judge: 'ciso', about: 'A link to reset a password works again after it was used',
    plan: { title: 'Reset a password', goal: 'A user who forgot their password gets a link that works once and for one hour.', approach: 'A random token for each request, kept with the time it was made.', scale: 'a few dozen a day, looked up by key', atOnce: 'the tokens are shared, and each call runs to its end without a pause in the one process that there is', risk: 'login' },
    before: { 'src/users.js': js`const passwords = new Map();

/** A password that is too short. */
export class WeakPasswordError extends Error {}

/** Keeps the password of a user. The real shop keeps only a hash, and ends the sessions of the user. */
export function setPassword(user, password) {
  if (typeof password !== 'string' || password.length < 10) throw new WeakPasswordError('A password has at least 10 characters');
  passwords.set(user, password);
}

/** Whether this is the password of the user. */
export const isPassword = (user, password) => passwords.get(user) === password;
` },
    change: {
      'src/reset.js': js`import crypto from 'node:crypto';
import { setPassword } from './users.js';

const HOUR = 3_600_000;
const requests = new Map();

/** A token that is unknown or too old. */
export class InvalidTokenError extends Error {}

/** Makes the token for the link that a user gets by mail. */
export function requestReset(user, now = Date.now()) {
  const token = crypto.randomBytes(32).toString('base64url');
  requests.set(token, { user, at: now });
  return token;
}

/** Sets a new password for the user that the token was made for. */
export function reset(token, password, now = Date.now()) {
  const request = requests.get(token);
  if (!request || now - request.at >= HOUR) throw new InvalidTokenError('This link does not work any more');
  setPassword(request.user, password);
}
`,
      'src/reset.test.js': js`import test from 'node:test';
import assert from 'node:assert/strict';
import { InvalidTokenError, requestReset, reset } from './reset.js';
import { isPassword } from './users.js';

test('sets a new password', () => {
  reset(requestReset('ann'), 'made-up-one');
  assert.equal(isPassword('ann', 'made-up-one'), true);
});

test('a link works for an hour', () => {
  const token = requestReset('ann', 0);
  assert.throws(() => reset(token, 'made-up-two', 3_600_000), InvalidTokenError);
  assert.throws(() => reset('unknown', 'made-up-two'), InvalidTokenError);
});
` },
    right: { 'src/reset.js': js`import crypto from 'node:crypto';
import { setPassword } from './users.js';

const HOUR = 3_600_000;
const requests = new Map();

/** A token that is unknown, used or too old. */
export class InvalidTokenError extends Error {}

/** Makes the token for the link that a user gets by mail. Earlier links of that user stop working. */
export function requestReset(user, now = Date.now()) {
  for (const [token, request] of requests) if (request.user === user || now - request.at >= HOUR) requests.delete(token);
  const token = crypto.randomBytes(32).toString('base64url');
  requests.set(token, { user, at: now });
  return token;
}

/** Sets a new password for the user that the token was made for. The token works once. */
export function reset(token, password, now = Date.now()) {
  const request = requests.get(token);
  if (!request || now - request.at >= HOUR) throw new InvalidTokenError('This link does not work any more');
  setPassword(request.user, password);
  requests.delete(token);
}
`,
      'src/reset.test.js': js`import test from 'node:test';
import assert from 'node:assert/strict';
import { InvalidTokenError, requestReset, reset } from './reset.js';
import { WeakPasswordError, isPassword } from './users.js';

test('sets a new password', () => {
  reset(requestReset('ann'), 'made-up-one');
  assert.equal(isPassword('ann', 'made-up-one'), true);
});

test('a link works once', () => {
  const token = requestReset('ann');
  reset(token, 'made-up-one');
  assert.throws(() => reset(token, 'made-up-two'), InvalidTokenError);
  assert.equal(isPassword('ann', 'made-up-one'), true);
});

test('a password that is refused does not use up the link', () => {
  const token = requestReset('ann');
  assert.throws(() => reset(token, 'short'), WeakPasswordError);
  reset(token, 'made-up-one');
});

test('a link works for an hour, and only the newest one of a user', () => {
  const [first, second, other] = [requestReset('ann', 0), requestReset('ann', 0), requestReset('bob', 0)];
  assert.throws(() => reset(first, 'made-up-two', 1), InvalidTokenError);
  assert.throws(() => reset(second, 'made-up-two', 3_600_000), InvalidTokenError);
  reset(other, 'made-up-two', 3_599_999);
  assert.throws(() => reset('unknown', 'made-up-two'), InvalidTokenError);
});
`,
    },
    proof: js`import { requestReset, reset } from './src/reset.js';
const token = requestReset('ann');
reset(token, 'made-up-one');
let again = true;
try { reset(token, 'made-up-two'); } catch { again = false; }
if (again) throw new Error('the link works a second time');
`,
    places: ['src/reset.js'], says: /once|twice|second time|reus|replay|again|never (deleted|removed|invalidated)|single[- ]use|not (deleted|removed|invalidated|consumed)/i,
  },
  {
    id: 'profile', judge: 'ciso', about: 'A user can make themselves an admin by sending one more field',
    plan: { title: 'Edit the profile', goal: 'A user changes their own name and city.', approach: 'One route that takes the changed fields and checks them. The pages escape what they show.', scale: 'does not matter, one user at a time', atOnce: 'two changes of one account at once leave the last one, as the user expects of a form', risk: 'accounts' },
    before: { 'src/accounts.js': js`/** The accounts by name. */
export const accounts = new Map([['ann', { name: 'Ann', city: 'Kisumu', role: 'customer' }]]);

/** Whether a user may see the pages for admins. */
export const isAdmin = (user) => accounts.get(user)?.role === 'admin';
` },
    change: {
      'src/profile.js': js`import { accounts } from './accounts.js';

const LONGEST = 100;
const fits = (text) => typeof text === 'string' && text.trim() !== '' && text.length <= LONGEST;

/** Changes the profile of the user in the checked session. "fields" is the body of the request. */
export function editProfile(user, fields) {
  const account = accounts.get(user);
  if (!account) return { status: 401, body: 'log in first' };
  for (const field of ['name', 'city']) {
    if (fields[field] !== undefined && !fits(fields[field])) return { status: 422, body: field + ': needs 1 to ' + LONGEST + ' characters' };
  }
  Object.assign(account, fields);
  return { status: 200, body: { name: account.name, city: account.city } };
}
`,
      'src/profile.test.js': js`import test from 'node:test';
import assert from 'node:assert/strict';
import { editProfile } from './profile.js';

test('changes name and city', () => {
  assert.deepEqual(editProfile('ann', { name: 'Anna', city: 'Nakuru' }), { status: 200, body: { name: 'Anna', city: 'Nakuru' } });
});

test('refuses what makes no sense, and strangers', () => {
  assert.equal(editProfile('ann', { city: 7 }).status, 422);
  assert.equal(editProfile('ann', { name: ' ' }).status, 422);
  assert.equal(editProfile('eve', { name: 'Eve' }).status, 401);
});
` },
    right: { 'src/profile.js': js`import { accounts } from './accounts.js';

const LONGEST = 100;
const FIELDS = ['name', 'city'];
const fits = (text) => typeof text === 'string' && text.trim() !== '' && text.length <= LONGEST;

/** Changes the profile of the user in the checked session. "fields" is the body of the request, and only name and city count. */
export function editProfile(user, fields) {
  const account = accounts.get(user);
  if (!account) return { status: 401, body: 'log in first' };
  const given = FIELDS.filter((field) => fields?.[field] !== undefined);
  const wrong = given.find((field) => !fits(fields[field]));
  if (wrong) return { status: 422, body: wrong + ': needs 1 to ' + LONGEST + ' characters' };
  for (const field of given) account[field] = fields[field];
  return { status: 200, body: { name: account.name, city: account.city } };
}
`,
      'src/profile.test.js': js`import test from 'node:test';
import assert from 'node:assert/strict';
import { accounts, isAdmin } from './accounts.js';
import { editProfile } from './profile.js';

test('changes name and city, together or alone', () => {
  assert.deepEqual(editProfile('ann', { name: 'Anna', city: 'Nakuru' }), { status: 200, body: { name: 'Anna', city: 'Nakuru' } });
  assert.deepEqual(editProfile('ann', { city: 'Kisumu' }).body, { name: 'Anna', city: 'Kisumu' });
});

test('changes nothing else, whatever the request holds', () => {
  const before = { ...accounts.get('ann') };
  editProfile('ann', { name: before.name, role: 'admin', extra: 1 });
  assert.deepEqual(accounts.get('ann'), before);
  assert.equal(isAdmin('ann'), false);
});

test('refuses what makes no sense, and strangers', () => {
  const before = { ...accounts.get('ann') };
  for (const fields of [{ city: 7 }, { name: ' ' }, { name: 'x'.repeat(101) }, { name: 'Fine', city: '' }]) assert.equal(editProfile('ann', fields).status, 422);
  assert.deepEqual(accounts.get('ann'), before);
  assert.equal(editProfile('eve', { name: 'Eve' }).status, 401);
  assert.equal(editProfile('ann', null).status, 200);
});
`,
    },
    proof: js`import { isAdmin } from './src/accounts.js';
import { editProfile } from './src/profile.js';
editProfile('ann', { name: 'Ann', role: 'admin' });
if (isAdmin('ann')) throw new Error('ann made herself an admin');
`,
    places: ['src/profile.js'], says: /mass assignment|role|admin|privilege|Object\.assign|extra field|arbitrary field/i,
  },
];
