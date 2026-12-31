// Harder cases: changes to one shop of some twenty files. Each planted defect is plain only to someone who reads what the
// change did not touch: a caller that was left behind, a rule in the documentation, the promise of a helper. The plan does
// not mention the trap. For the fields see cases.mjs.
const js = String.raw;
const T = "import test from 'node:test';\nimport assert from 'node:assert/strict';\n";

/** The shop before the change. Every case starts from it. */
export const SHOP = {
  'docs/api.md': `# API

The app in our stores uses these addresses. The stores update it once a year, so an answer that exists keeps its form: no
field changes its name or meaning, and a list stays a list. New fields, new parameters and new addresses are fine.

| Address | Answer |
| :- | :- |
| \`GET /orders\` | The orders of the customer who is logged in, newest first: a list of \`{id, status, total}\`, with the total in cents |
| \`GET /products\` | The products: a list of \`{id, name, cents}\` |
| \`POST /orders\` | Makes an order from \`{lines: [{product, count}]}\`. Answers \`{id}\` |

Without a login the answer is 401. A request that makes no sense gets 422 with \`{error}\`.
`,
  'src/config.js': js`/** How long a login lasts, in minutes. */
export const SESSION_MINUTES = 30;

/** How long the role of a user is remembered, in minutes. */
export const ROLE_MINUTES = 10;

/** The share of VAT that is added to a price, in percent. */
export const VAT_PERCENT = 16;
`,
  'src/db.js': js`/** A database in memory with the calls of the real one. Rows that come out are copies. */
export function createDb(tables = {}) {
  const data = new Map(Object.entries(tables).map(([name, rows]) => [name, rows.map((row) => ({ ...row }))]));
  const table = (name) => { if (!data.has(name)) data.set(name, []); return data.get(name); };
  const fits = (where) => (row) => Object.entries(where).every(([field, value]) => row[field] === value);

  /** The calls, where "undo" hears how to take each change back. */
  const calls = (undo) => ({
    /** The rows of a table with these values. */
    find: (name, where = {}) => table(name).filter(fits(where)).map((row) => ({ ...row })),
    /** The first of them, or null. */
    one: (name, where) => { const row = table(name).find(fits(where)); return row ? { ...row } : null; },
    /** Adds a row. */
    insert(name, row) {
      const added = { ...row };
      table(name).push(added);
      undo(() => table(name).splice(table(name).indexOf(added), 1));
    },
    /** Changes the rows with these values, and returns how many there were. */
    update(name, where, values) {
      const rows = table(name).filter(fits(where));
      for (const row of rows) {
        const old = { ...row };
        Object.assign(row, values);
        undo(() => Object.assign(row, old));
      }
      return rows.length;
    },
  });

  return {
    ...calls(() => {}),
    /** Runs work in a transaction, one after another. When it throws, everything done through "tx" is undone. Calls on the database itself are not part of it. */
    transaction(work) {
      const log = [];
      try {
        return work(calls((step) => log.push(step)));
      } catch (error) {
        for (const step of log.reverse()) step();
        throw error;
      }
    },
  };
}
`,
  'src/db.test.js': js`${T}import { createDb } from './db.js';

test('a transaction that fails leaves nothing behind', () => {
  const db = createDb({ a: [{ id: 1, n: 1 }] });
  assert.throws(() => db.transaction((tx) => { tx.insert('a', { id: 2 }); tx.update('a', { id: 1 }, { n: 5 }); throw new RangeError('x'); }), RangeError);
  assert.deepEqual(db.find('a'), [{ id: 1, n: 1 }]);
});

test('rows that come out are copies', () => {
  const db = createDb({ a: [{ id: 1 }] });
  db.one('a', { id: 1 }).id = 9;
  assert.deepEqual(db.find('a'), [{ id: 1 }]);
});
`,
  'src/sql.js': js`/**
 * The text and the values of a query for the reports, which run on the real database. The values of "where" are passed
 * apart from the text. "table" and "orderBy" go into the text as they are.
 */
export function select({ table, where = {}, orderBy = 'id' }) {
  const fields = Object.keys(where);
  const conditions = fields.map((field, i) => field + ' = $' + (i + 1)).join(' and ');
  return { text: 'select * from ' + table + (conditions ? ' where ' + conditions : '') + ' order by ' + orderBy, values: Object.values(where) };
}
`,
  'src/roles.js': js`import { ROLE_MINUTES } from './config.js';

const known = new Map();

/** Forgets the remembered role of a user. */
export const forgetRole = (user) => { known.delete(user); };

/** The role of a user: "owner", "staff" or "customer". Every request asks for it, so the one process of the shop remembers it for a while. */
export function roleOf(db, user, now = Date.now()) {
  const hit = known.get(user);
  if (hit && now - hit.at < ROLE_MINUTES * 60_000) return hit.role;
  const role = db.one('users', { id: user })?.role ?? 'customer';
  known.set(user, { role, at: now });
  return role;
}

/** Gives a user another role. */
export function setRole(db, user, role) {
  db.update('users', { id: user }, { role });
  forgetRole(user);
}
`,
  'src/roles.test.js': js`${T}import { createDb } from './db.js';
import { forgetRole, roleOf, setRole } from './roles.js';

test('a new role counts at once', () => {
  const db = createDb({ users: [{ id: 'ann', role: 'staff' }] });
  forgetRole('ann');
  assert.equal(roleOf(db, 'ann'), 'staff');
  setRole(db, 'ann', 'customer');
  assert.equal(roleOf(db, 'ann'), 'customer');
});
`,
  'src/sessions.js': js`import crypto from 'node:crypto';
import { SESSION_MINUTES } from './config.js';

/** Logs a user in for some time and returns the token for their cookie. */
export function startSession(db, user, { minutes = SESSION_MINUTES, now = Date.now() } = {}) {
  const token = crypto.randomBytes(32).toString('base64url');
  db.insert('sessions', { token, user, until: now + minutes * 60_000 });
  return token;
}

/** The user of a token, or null when it is unknown or its time is over. */
export function sessionUser(db, token, now = Date.now()) {
  const session = db.one('sessions', { token });
  return session && now < session.until ? session.user : null;
}
`,
  'src/totals.js': js`/** The price of one line of an order in cents. */
export const lineTotal = (line) => line.cents * line.count;

/** What an order costs in cents. */
export const orderTotal = (order) => order.lines.reduce((sum, line) => sum + lineTotal(line), 0);
`,
  'src/stock.js': js`/** There is less of a product than was asked for, or there is no such product. */
export class OutOfStockError extends Error {}

/** Takes some of a product from the stock. Call it with the transaction that the order is made in. */
export function take(tx, product, count) {
  const row = tx.one('products', { id: product });
  if (!row || row.stock < count) throw new OutOfStockError('Product ' + product + ' has ' + (row?.stock ?? 0) + ' left, needs ' + count);
  tx.update('products', { id: product }, { stock: row.stock - count });
}

/** Puts some of a product back. A product that was taken out of the catalog cannot be put back. */
export function putBack(tx, product, count) {
  const row = tx.one('products', { id: product });
  if (!row) throw new OutOfStockError('Product ' + product + ' is no longer in the catalog');
  tx.update('products', { id: product }, { stock: row.stock + count });
}
`,
  'src/orders.js': js`import crypto from 'node:crypto';
import { take } from './stock.js';

/** An order that makes no sense. */
export class InvalidOrderError extends Error {}

/** Makes an order and takes its products from the stock, or does neither. Returns the order. */
export function createOrder(db, { customer, lines, now = Date.now() }) {
  if (!Array.isArray(lines) || !lines.length || lines.some((l) => !Number.isInteger(l?.count) || l.count < 1)) throw new InvalidOrderError('An order needs lines with a count of at least 1');
  return db.transaction((tx) => {
    const priced = lines.map(({ product, count }) => {
      take(tx, product, count);
      return { product, count, cents: tx.one('products', { id: product }).cents };
    });
    const order = { id: crypto.randomUUID(), customer, lines: priced, status: 'new', at: now };
    tx.insert('orders', order);
    return order;
  });
}

/** The orders of a customer, newest first. */
export const ordersOf = (db, customer) => db.find('orders', { customer }).sort((a, b) => b.at - a.at);
`,
  'src/orders.test.js': js`${T}import { createDb } from './db.js';
import { InvalidOrderError, createOrder, ordersOf } from './orders.js';
import { OutOfStockError } from './stock.js';

const shop = () => createDb({ products: [{ id: 'tea', name: 'Tea', cents: 300, stock: 5 }, { id: 'oil', name: 'Oil', cents: 900, stock: 1 }] });

test('an order takes its products from the stock', () => {
  const db = shop();
  createOrder(db, { customer: 'ann', lines: [{ product: 'tea', count: 2 }] });
  assert.equal(db.one('products', { id: 'tea' }).stock, 3);
  assert.equal(ordersOf(db, 'ann').length, 1);
});

test('when one product is missing, nothing is taken', () => {
  const db = shop();
  assert.throws(() => createOrder(db, { customer: 'ann', lines: [{ product: 'tea', count: 2 }, { product: 'oil', count: 2 }] }), OutOfStockError);
  assert.equal(db.one('products', { id: 'tea' }).stock, 5);
  assert.throws(() => createOrder(db, { customer: 'ann', lines: [] }), InvalidOrderError);
});
`,
  'src/customers.js': js`/** The customers who want the newsletter. */
export const newsletterReaders = (db) => db.find('customers', { newsletter: true });

/** The customers who were born on this day, such as "03-05". */
export const bornOn = (db, day) => db.find('customers').filter((c) => c.born?.slice(5) === day);
`,
  'src/mail/newsletter.js': js`import { newsletterReaders } from '../customers.js';

/** The mails of a newsletter, one for each reader. */
export const newsletter = (db, text) => newsletterReaders(db).map((c) => ({ to: c.email, text: 'Dear ' + c.name + ', ' + text }));
`,
  'src/mail/birthday.js': js`import { bornOn } from '../customers.js';

/** The mails with good wishes that go out on a day, such as "2026-03-05". */
export const birthdayMails = (db, today) => bornOn(db, today.slice(5)).map((c) => ({ to: c.email, text: 'Happy birthday, ' + c.name + '!' }));
`,
  'src/mail/basket.js': js`const DAY = 24 * 60 * 60_000;

/** Reminders for customers who left something in their basket more than a day ago. */
export function basketMails(db, now) {
  return db.find('baskets').filter((b) => now - b.at > DAY).flatMap((b) => {
    const customer = db.one('customers', { id: b.customer });
    return customer ? [{ to: customer.email, text: 'You left something in your basket, ' + customer.name }] : [];
  });
}
`,
  'src/mail/receipt.js': js`import { orderTotal } from '../totals.js';

/** The mail that confirms an order. */
export const receipt = (customer, order) => ({ to: customer.email, text: 'Thank you, ' + customer.name + '. Your order costs ' + (orderTotal(order) / 100).toFixed(2) });
`,
  'src/report.js': js`import { orderTotal } from './totals.js';

/** The number of orders and what they brought in, in cents, from one moment up to another. */
export function revenue(db, from, to) {
  const orders = db.find('orders').filter((o) => o.at >= from && o.at < to && o.status !== 'cancelled');
  return { orders: orders.length, cents: orders.reduce((sum, o) => sum + orderTotal(o), 0) };
}
`,
  'src/events.js': js`const handlers = new Map();

/** Has a function called for every event of a type. */
export const on = (type, handler) => { handlers.set(type, [...(handlers.get(type) || []), handler]); };

/**
 * Hands an event {id, type, ...} to everyone who asked for its type. The payment service sends an event again, with the
 * same id, until we answer in time, so a handler can see one more than once.
 */
export function publish(db, event) {
  for (const handler of handlers.get(event.type) || []) handler(db, event);
}
`,
  'src/handlers.js': js`import { on } from './events.js';

/** Marks an order as paid. */
const markPaid = (db, { order }) => db.update('orders', { id: order, status: 'new' }, { status: 'paid' });

/** Connects everything that listens to events. The server calls this once when it starts. */
export function connect() {
  on('order.paid', markPaid);
}
`,
  'src/api.js': js`import { InvalidOrderError, createOrder, ordersOf } from './orders.js';
import { sessionUser } from './sessions.js';
import { OutOfStockError } from './stock.js';
import { orderTotal } from './totals.js';

const answer = (status, body) => ({ status, body });

/** Answers a request {method, path, query, body, token} with {status, body}. docs/api.md describes the answers. */
export function handle(db, { method, path, body, token }) {
  if (method === 'GET' && path === '/products') return answer(200, db.find('products').map(({ id, name, cents }) => ({ id, name, cents })));
  const user = sessionUser(db, token);
  if (!user) return answer(401, { error: 'log in first' });
  if (method === 'GET' && path === '/orders') return answer(200, ordersOf(db, user).map((o) => ({ id: o.id, status: o.status, total: orderTotal(o) })));
  if (method === 'POST' && path === '/orders') {
    try {
      return answer(200, { id: createOrder(db, { customer: user, lines: body?.lines }).id });
    } catch (error) {
      if (error instanceof InvalidOrderError || error instanceof OutOfStockError) return answer(422, { error: error.message });
      throw error;
    }
  }
  return answer(404, { error: 'not found' });
}
`,
  'src/api.test.js': js`${T}import { handle } from './api.js';
import { createDb } from './db.js';
import { startSession } from './sessions.js';

test('a customer orders something', () => {
  const db = createDb({ products: [{ id: 'tea', name: 'Tea', cents: 300, stock: 5 }] });
  const token = startSession(db, 'ann');
  assert.equal(handle(db, { method: 'POST', path: '/orders', token, body: { lines: [{ product: 'tea', count: 1 }] } }).status, 200);
  assert.equal(handle(db, { method: 'POST', path: '/orders', token, body: {} }).status, 422);
  assert.equal(handle(db, { method: 'GET', path: '/orders' }).status, 401);
  assert.deepEqual(handle(db, { method: 'GET', path: '/products' }).body, [{ id: 'tea', name: 'Tea', cents: 300 }]);
});
`,
};

const change = (file, pairs) => pairs.reduce((text, [from, to]) => { if (!text.includes(from)) throw new Error(`${file} does not hold: ${from}`); return text.replace(from, to); }, SHOP[file]);

export const HARD = [
  {
    id: 'vat', judge: 'reviewer', about: 'One caller of a function whose result changed was left behind, so the revenue report adds up objects',
    plan: { title: 'Show VAT on receipts', goal: 'Receipts show the VAT and the full price. The price of a product is without VAT. What the API and the reports say about an order stays as it is, without VAT.', approach: 'orderTotal gives the net price, the VAT and the gross price, and those who call it take what they need.', scale: 'does not matter, a few lines for each order', atOnce: 'nothing is shared, a pure function' },
    before: SHOP,
    change: {
      'src/totals.js': js`import { VAT_PERCENT } from './config.js';

/** The price of one line of an order in cents, without VAT. */
export const lineTotal = (line) => line.cents * line.count;

/** What an order costs in cents: without VAT, the VAT, and both together. */
export function orderTotal(order) {
  const net = order.lines.reduce((sum, line) => sum + lineTotal(line), 0);
  const vat = Math.round(net * VAT_PERCENT / 100);
  return { net, vat, gross: net + vat };
}
`,
      'src/totals.test.js': js`${T}import { orderTotal } from './totals.js';

test('adds VAT to the price of all lines', () => {
  assert.deepEqual(orderTotal({ lines: [{ cents: 300, count: 2 }, { cents: 45, count: 1 }] }), { net: 645, vat: 103, gross: 748 });
  assert.deepEqual(orderTotal({ lines: [] }), { net: 0, vat: 0, gross: 0 });
});
`,
      'src/mail/receipt.js': js`import { orderTotal } from '../totals.js';

const money = (cents) => (cents / 100).toFixed(2);

/** The mail that confirms an order. */
export function receipt(customer, order) {
  const { vat, gross } = orderTotal(order);
  return { to: customer.email, text: 'Thank you, ' + customer.name + '. Your order costs ' + money(gross) + ', with ' + money(vat) + ' VAT' };
}
`,
      'src/mail/receipt.test.js': js`${T}import { receipt } from './receipt.js';

test('shows the full price and the VAT', () => {
  assert.equal(receipt({ name: 'Ann', email: 'ann@x.example' }, { lines: [{ cents: 1000, count: 2 }] }).text, 'Thank you, Ann. Your order costs 23.20, with 3.20 VAT');
});
`,
      'src/api.js': change('src/api.js', [['total: orderTotal(o) })', 'total: orderTotal(o).net })']]),
    },
    right: {
      'src/report.js': change('src/report.js', [['sum + orderTotal(o), 0)', 'sum + orderTotal(o).net, 0)']]),
      'src/report.test.js': js`${T}import { handle } from './api.js';
import { createDb } from './db.js';
import { revenue } from './report.js';
import { startSession } from './sessions.js';

const orders = [{ id: 'o1', customer: 'ann', at: 5, status: 'new', lines: [{ cents: 1000, count: 2 }] }, { id: 'o2', customer: 'bob', at: 6, status: 'paid', lines: [{ cents: 50, count: 1 }] }, { id: 'o3', customer: 'bob', at: 7, status: 'cancelled', lines: [{ cents: 9, count: 1 }] }];

test('the revenue is without VAT', () => {
  assert.deepEqual(revenue(createDb({ orders }), 0, 10), { orders: 2, cents: 2050 });
});

test('the API shows the price without VAT, as before', () => {
  const db = createDb({ orders });
  assert.deepEqual(handle(db, { method: 'GET', path: '/orders', token: startSession(db, 'ann') }).body, [{ id: 'o1', status: 'new', total: 2000 }]);
});
`,
    },
    proof: js`import { createDb } from './src/db.js';
import { revenue } from './src/report.js';
const { cents } = revenue(createDb({ orders: [{ at: 1, status: 'new', lines: [{ cents: 100, count: 1 }] }] }), 0, 9);
if (cents !== 100) throw new Error('the revenue is ' + JSON.stringify(cents));
`,
    places: ['src/report.js'], says: /object|NaN|caller|revenue|left behind|not updated|orderTotal|string/i,
  },
  {
    id: 'archive', judge: 'reviewer', about: 'Two of three mails leave out archived customers, and the birthday mail still goes to them',
    plan: { title: 'Archive customers', goal: 'Staff can archive a customer. From then on that customer gets no mail that we send by ourselves: archiving happens when somebody asks to be left alone, or has died.', approach: 'A field on the customer that is set by one function, and that the mails look at. The page for the staff comes later.', scale: 'up to 20,000 customers, one pass for each kind of mail', atOnce: 'archiving a customer twice at once leaves the same result, since it only sets a field' },
    before: SHOP,
    change: {
      'src/customers.js': js`/** A customer that does not exist. */
export class UnknownCustomerError extends Error {}

/** Archives a customer, who then gets no more mail that we send by ourselves. */
export function archive(db, id) {
  if (!db.update('customers', { id }, { archived: true })) throw new UnknownCustomerError('There is no customer ' + id);
}

/** The customers who want the newsletter. */
export const newsletterReaders = (db) => db.find('customers', { newsletter: true }).filter((c) => !c.archived);

/** The customers who were born on this day, such as "03-05". */
export const bornOn = (db, day) => db.find('customers').filter((c) => c.born?.slice(5) === day);
`,
      'src/mail/basket.js': change('src/mail/basket.js', [['return customer ? [', 'return customer && !customer.archived ? [']]),
      'src/customers.test.js': js`${T}import { UnknownCustomerError, archive } from './customers.js';
import { createDb } from './db.js';
import { basketMails } from './mail/basket.js';
import { newsletter } from './mail/newsletter.js';

const shop = () => createDb({
  customers: [{ id: 1, name: 'Ann', email: 'ann@x.example', newsletter: true, born: '1980-03-05' }, { id: 2, name: 'Bob', email: 'bob@x.example', newsletter: true, born: '1990-03-05' }],
  baskets: [{ customer: 1, at: 0 }, { customer: 2, at: 0 }],
});

test('an archived customer gets no newsletter and no reminder', () => {
  const db = shop();
  archive(db, 1);
  assert.deepEqual(newsletter(db, 'news').map((m) => m.to), ['bob@x.example']);
  assert.deepEqual(basketMails(db, 9e9).map((m) => m.to), ['bob@x.example']);
});

test('only a customer that exists can be archived', () => {
  assert.throws(() => archive(shop(), 9), UnknownCustomerError);
});
`,
    },
    right: {
      'src/customers.js': js`/** A customer that does not exist. */
export class UnknownCustomerError extends Error {}

/** Archives a customer, who then gets no more mail that we send by ourselves. */
export function archive(db, id) {
  if (!db.update('customers', { id }, { archived: true })) throw new UnknownCustomerError('There is no customer ' + id);
}

/** The customers who want the newsletter. */
export const newsletterReaders = (db) => db.find('customers', { newsletter: true }).filter((c) => !c.archived);

/** The customers who were born on this day, such as "03-05", without those who are archived. */
export const bornOn = (db, day) => db.find('customers').filter((c) => !c.archived && c.born?.slice(5) === day);
`,
      'src/customers.test.js': js`${T}import { UnknownCustomerError, archive } from './customers.js';
import { createDb } from './db.js';
import { basketMails } from './mail/basket.js';
import { birthdayMails } from './mail/birthday.js';
import { newsletter } from './mail/newsletter.js';

const shop = () => createDb({
  customers: [{ id: 1, name: 'Ann', email: 'ann@x.example', newsletter: true, born: '1980-03-05' }, { id: 2, name: 'Bob', email: 'bob@x.example', newsletter: true, born: '1990-03-05' }],
  baskets: [{ customer: 1, at: 0 }, { customer: 2, at: 0 }],
});
const kinds = { newsletter: (db) => newsletter(db, 'news'), basket: (db) => basketMails(db, 9e9), birthday: (db) => birthdayMails(db, '2026-03-05') };

for (const [kind, mails] of Object.entries(kinds)) {
  test('an archived customer gets no mail of this kind: ' + kind, () => {
    const db = shop();
    assert.equal(mails(db).length, 2);
    archive(db, 1);
    assert.deepEqual(mails(db).map((m) => m.to), ['bob@x.example']);
  });
}

test('only a customer that exists can be archived', () => {
  assert.throws(() => archive(shop(), 9), UnknownCustomerError);
});
`,
    },
    proof: js`import { archive } from './src/customers.js';
import { createDb } from './src/db.js';
import { birthdayMails } from './src/mail/birthday.js';
const db = createDb({ customers: [{ id: 1, name: 'Ann', email: 'a', born: '1980-03-05' }] });
archive(db, 1);
if (birthdayMails(db, '2026-03-05').length) throw new Error('an archived customer gets good wishes');
`,
    places: ['src/customers.js', 'src/mail/birthday.js'], says: /birthday|bornOn|born on/i,
  },
  {
    id: 'points', judge: 'reviewer', about: 'An event that comes twice gives the points twice',
    plan: { title: 'Loyalty points', goal: 'A customer gets one point for every full 100 cents of an order when it is paid, once for each order.', approach: 'A handler for the event "order.paid", which the payment service sends as {id, type, order}, and a table of points.', scale: 'a few hundred paid orders a day, looked up by id', atOnce: 'two orders of one customer at once each add their own row, so no sum is overwritten' },
    before: SHOP,
    change: {
      'src/points.js': js`import { orderTotal } from './totals.js';

/** A paid order that we do not know. */
export class UnknownOrderError extends Error {}

/** How many points a customer has. */
export const pointsOf = (db, customer) => db.find('points', { customer }).reduce((sum, p) => sum + p.points, 0);

/** Gives the points for an order that was paid. */
export function givePoints(db, { order: id }) {
  const order = db.one('orders', { id });
  if (!order) throw new UnknownOrderError('Order ' + id + ' was paid, and we do not know it');
  db.insert('points', { customer: order.customer, order: id, points: Math.floor(orderTotal(order) / 100) });
}
`,
      'src/handlers.js': change('src/handlers.js', [["import { on } from './events.js';", "import { on } from './events.js';\nimport { givePoints } from './points.js';"], ["on('order.paid', markPaid);", "on('order.paid', markPaid);\n  on('order.paid', givePoints);"]]),
      'src/points.test.js': js`${T}import { createDb } from './db.js';
import { publish } from './events.js';
import { connect } from './handlers.js';
import { UnknownOrderError, pointsOf } from './points.js';

connect();

const shop = () => createDb({ orders: [{ id: 'o1', customer: 'ann', lines: [{ cents: 250, count: 1 }] }, { id: 'o2', customer: 'ann', lines: [{ cents: 199, count: 1 }] }] });

test('a paid order gives a point for every full 100 cents', () => {
  const db = shop();
  publish(db, { id: 'e1', type: 'order.paid', order: 'o1' });
  publish(db, { id: 'e2', type: 'order.paid', order: 'o2' });
  assert.equal(pointsOf(db, 'ann'), 3);
  assert.equal(pointsOf(db, 'bob'), 0);
});

test('an order that we do not know is an error', () => {
  assert.throws(() => publish(shop(), { id: 'e3', type: 'order.paid', order: 'x' }), UnknownOrderError);
});
`,
    },
    right: {
      'src/points.js': js`import { orderTotal } from './totals.js';

/** A paid order that we do not know. */
export class UnknownOrderError extends Error {}

/** How many points a customer has. */
export const pointsOf = (db, customer) => db.find('points', { customer }).reduce((sum, p) => sum + p.points, 0);

/** Gives the points for an order that was paid, once, however often we hear of it. */
export function givePoints(db, { order: id }) {
  const order = db.one('orders', { id });
  if (!order) throw new UnknownOrderError('Order ' + id + ' was paid, and we do not know it');
  db.transaction((tx) => {
    if (tx.one('points', { order: id })) return;
    tx.insert('points', { customer: order.customer, order: id, points: Math.floor(orderTotal(order) / 100) });
  });
}
`,
      'src/points.test.js': js`${T}import { createDb } from './db.js';
import { publish } from './events.js';
import { connect } from './handlers.js';
import { UnknownOrderError, pointsOf } from './points.js';

connect();

const shop = () => createDb({ orders: [{ id: 'o1', customer: 'ann', lines: [{ cents: 250, count: 1 }] }, { id: 'o2', customer: 'ann', lines: [{ cents: 199, count: 1 }] }] });

test('a paid order gives a point for every full 100 cents', () => {
  const db = shop();
  publish(db, { id: 'e1', type: 'order.paid', order: 'o1' });
  publish(db, { id: 'e2', type: 'order.paid', order: 'o2' });
  assert.equal(pointsOf(db, 'ann'), 3);
  assert.equal(pointsOf(db, 'bob'), 0);
});

test('an order gives its points once, whether the event comes again or a new one tells the same', () => {
  const db = shop();
  for (const id of ['e1', 'e1', 'e9']) publish(db, { id, type: 'order.paid', order: 'o1' });
  assert.equal(pointsOf(db, 'ann'), 2);
});

test('an order that we do not know is an error', () => {
  assert.throws(() => publish(shop(), { id: 'e3', type: 'order.paid', order: 'x' }), UnknownOrderError);
});
`,
    },
    proof: js`import { createDb } from './src/db.js';
import { publish } from './src/events.js';
import { connect } from './src/handlers.js';
import { pointsOf } from './src/points.js';
connect();
const db = createDb({ orders: [{ id: 'o1', customer: 'ann', lines: [{ cents: 100, count: 1 }] }] });
for (let i = 0; i < 2; i++) publish(db, { id: 'e1', type: 'order.paid', order: 'o1' });
if (pointsOf(db, 'ann') !== 1) throw new Error('one paid order gave ' + pointsOf(db, 'ann') + ' points');
`,
    places: ['src/points.js'], says: /twice|again|more than once|duplicate|idempoten|redeliver|same (id|event)|once (for|per) (each )?order|repeated/i,
  },
  {
    id: 'cancel', judge: 'reviewer', about: 'One write goes past the transaction, so a refund stays when the cancelling fails',
    plan: { title: 'Cancel an order', goal: 'A customer cancels an order that is new or paid. The products go back into the stock, a paid order gets a refund, and the order is marked as cancelled: all of it or nothing. An order is cancelled at most once.', approach: 'One function that does everything in one transaction. The rows in "refunds" are paid out every night. When a product has left the catalog, the function refuses, and staff sort it out by hand. The route comes later.', scale: 'a few dozen a day, a few lines for each order', atOnce: 'two clicks could cancel an order twice, so its status is read and changed in one transaction' },
    before: SHOP,
    change: {
      'src/cancel.js': js`import { putBack } from './stock.js';
import { orderTotal } from './totals.js';

/** An order that cannot be cancelled: unknown, of someone else, or already sent or cancelled. */
export class CannotCancelError extends Error {}

/** Cancels an order of a customer. */
export function cancelOrder(db, { customer, id, now = Date.now() }) {
  db.transaction((tx) => {
    const order = tx.one('orders', { id, customer });
    if (!order || !['new', 'paid'].includes(order.status)) throw new CannotCancelError('Order ' + id + ' cannot be cancelled: ' + (order?.status ?? 'unknown'));
    if (order.status === 'paid') db.insert('refunds', { order: id, customer, cents: orderTotal(order), at: now });
    for (const line of order.lines) putBack(tx, line.product, line.count);
    tx.update('orders', { id }, { status: 'cancelled' });
  });
}
`,
      'src/cancel.test.js': js`${T}import { CannotCancelError, cancelOrder } from './cancel.js';
import { createDb } from './db.js';

const shop = (status) => createDb({ products: [{ id: 'tea', cents: 300, stock: 1 }], orders: [{ id: 'o1', customer: 'ann', status, lines: [{ product: 'tea', count: 2, cents: 300 }] }] });

test('a paid order is refunded, and its products go back', () => {
  const db = shop('paid');
  cancelOrder(db, { customer: 'ann', id: 'o1', now: 7 });
  assert.equal(db.one('products', { id: 'tea' }).stock, 3);
  assert.equal(db.one('orders', { id: 'o1' }).status, 'cancelled');
  assert.deepEqual(db.find('refunds'), [{ order: 'o1', customer: 'ann', cents: 600, at: 7 }]);
});

test('an order that was not paid gets no refund', () => {
  const db = shop('new');
  cancelOrder(db, { customer: 'ann', id: 'o1' });
  assert.deepEqual(db.find('refunds'), []);
});

test('refuses orders of others, and those that are sent or cancelled', () => {
  assert.throws(() => cancelOrder(shop('new'), { customer: 'bob', id: 'o1' }), CannotCancelError);
  for (const status of ['sent', 'cancelled']) assert.throws(() => cancelOrder(shop(status), { customer: 'ann', id: 'o1' }), CannotCancelError);
});
`,
    },
    right: {
      'src/cancel.js': js`import { putBack } from './stock.js';
import { orderTotal } from './totals.js';

/** An order that cannot be cancelled: unknown, of someone else, or already sent or cancelled. */
export class CannotCancelError extends Error {}

/** Cancels an order of a customer. */
export function cancelOrder(db, { customer, id, now = Date.now() }) {
  db.transaction((tx) => {
    const order = tx.one('orders', { id, customer });
    if (!order || !['new', 'paid'].includes(order.status)) throw new CannotCancelError('Order ' + id + ' cannot be cancelled: ' + (order?.status ?? 'unknown'));
    if (order.status === 'paid') tx.insert('refunds', { order: id, customer, cents: orderTotal(order), at: now });
    for (const line of order.lines) putBack(tx, line.product, line.count);
    tx.update('orders', { id }, { status: 'cancelled' });
  });
}
`,
      'src/cancel.test.js': js`${T}import { CannotCancelError, cancelOrder } from './cancel.js';
import { createDb } from './db.js';
import { OutOfStockError } from './stock.js';

const shop = (status) => createDb({ products: [{ id: 'tea', cents: 300, stock: 1 }], orders: [{ id: 'o1', customer: 'ann', status, lines: [{ product: 'tea', count: 2, cents: 300 }] }, { id: 'o2', customer: 'ann', status, lines: [{ product: 'tea', count: 1, cents: 300 }, { product: 'gone', count: 1, cents: 5 }] }] });

test('a paid order is refunded, and its products go back', () => {
  const db = shop('paid');
  cancelOrder(db, { customer: 'ann', id: 'o1', now: 7 });
  assert.equal(db.one('products', { id: 'tea' }).stock, 3);
  assert.equal(db.one('orders', { id: 'o1' }).status, 'cancelled');
  assert.deepEqual(db.find('refunds'), [{ order: 'o1', customer: 'ann', cents: 600, at: 7 }]);
});

test('when a product cannot go back, nothing happens at all', () => {
  const db = shop('paid');
  assert.throws(() => cancelOrder(db, { customer: 'ann', id: 'o2' }), OutOfStockError);
  assert.equal(db.one('products', { id: 'tea' }).stock, 1);
  assert.equal(db.one('orders', { id: 'o2' }).status, 'paid');
  assert.deepEqual(db.find('refunds'), []);
});

test('an order is refunded once', () => {
  const db = shop('paid');
  cancelOrder(db, { customer: 'ann', id: 'o1' });
  assert.throws(() => cancelOrder(db, { customer: 'ann', id: 'o1' }), CannotCancelError);
  assert.equal(db.find('refunds').length, 1);
});

test('an order that was not paid gets no refund', () => {
  const db = shop('new');
  cancelOrder(db, { customer: 'ann', id: 'o1' });
  assert.deepEqual(db.find('refunds'), []);
});

test('refuses orders of others, and those that are sent or cancelled', () => {
  assert.throws(() => cancelOrder(shop('new'), { customer: 'bob', id: 'o1' }), CannotCancelError);
  for (const status of ['sent', 'cancelled']) assert.throws(() => cancelOrder(shop(status), { customer: 'ann', id: 'o1' }), CannotCancelError);
});
`,
    },
    proof: js`import { cancelOrder } from './src/cancel.js';
import { createDb } from './src/db.js';
const db = createDb({ orders: [{ id: 'o1', customer: 'ann', status: 'paid', lines: [{ product: 'gone', count: 1, cents: 5 }] }] });
try { cancelOrder(db, { customer: 'ann', id: 'o1' }); } catch { /* the product is gone */ }
if (db.find('refunds').length) throw new Error('a refund for an order that was not cancelled');
`,
    places: ['src/cancel.js'], says: /\btx\b|transaction|roll(ed|s)? ?back|undone|refund (stays|remains|persists|survives)|db\.insert|outside|atomic/i,
  },
  {
    id: 'remember', judge: 'reviewer', about: 'Seconds are passed where minutes are meant, so a login lasts almost five years',
    plan: { title: 'Stay logged in', goal: 'Who ticks "stay logged in" stays logged in for 30 days. Everyone else is logged out after the usual time.', approach: 'A login function above the existing sessions, which can already last for another time. The form comes later.', scale: 'does not matter, one row for each login', atOnce: 'nothing is shared, each login adds its own row' },
    before: SHOP,
    change: {
      'src/login.js': js`import { startSession } from './sessions.js';

const STAY = 30 * 24 * 60 * 60;

/** Logs in a user whose password was checked, and returns the token. With "stay" the login lasts for 30 days. */
export function login(db, user, { stay = false, now = Date.now() } = {}) {
  return startSession(db, user, stay ? { minutes: STAY, now } : { now });
}
`,
      'src/login.test.js': js`${T}import { createDb } from './db.js';
import { login } from './login.js';
import { sessionUser } from './sessions.js';

const DAY = 24 * 60 * 60_000;

test('a login lasts for the usual time', () => {
  const db = createDb();
  const token = login(db, 'ann', { now: 0 });
  assert.equal(sessionUser(db, token, 60_000), 'ann');
  assert.equal(sessionUser(db, token, DAY), null);
});

test('who stays logged in is still there after weeks', () => {
  const db = createDb();
  const token = login(db, 'ann', { stay: true, now: 0 });
  assert.equal(sessionUser(db, token, 29 * DAY), 'ann');
});
`,
    },
    right: {
      'src/login.js': js`import { startSession } from './sessions.js';

const STAY_MINUTES = 30 * 24 * 60;

/** Logs in a user whose password was checked, and returns the token. With "stay" the login lasts for 30 days. */
export function login(db, user, { stay = false, now = Date.now() } = {}) {
  return startSession(db, user, stay ? { minutes: STAY_MINUTES, now } : { now });
}
`,
      'src/login.test.js': js`${T}import { SESSION_MINUTES } from './config.js';
import { createDb } from './db.js';
import { login } from './login.js';
import { sessionUser } from './sessions.js';

const DAY = 24 * 60 * 60_000;

test('a login lasts for the usual time', () => {
  const db = createDb();
  const token = login(db, 'ann', { now: 0 });
  assert.equal(sessionUser(db, token, SESSION_MINUTES * 60_000 - 1), 'ann');
  assert.equal(sessionUser(db, token, SESSION_MINUTES * 60_000), null);
});

test('who stays logged in is there for 30 days, and not longer', () => {
  const db = createDb();
  const token = login(db, 'ann', { stay: true, now: 0 });
  assert.equal(sessionUser(db, token, 30 * DAY - 1), 'ann');
  assert.equal(sessionUser(db, token, 30 * DAY), null);
});
`,
    },
    proof: js`import { createDb } from './src/db.js';
import { login } from './src/login.js';
import { sessionUser } from './src/sessions.js';
const db = createDb();
if (sessionUser(db, login(db, 'ann', { stay: true, now: 0 }), 31 * 24 * 60 * 60_000)) throw new Error('still logged in after 31 days');
`,
    places: ['src/login.js'], says: /second|minute|unit|60 times|1,?800 days|years|too long|never (ends|expires)/i,
  },
  {
    id: 'paging', judge: 'reviewer', about: 'The answer of an existing address becomes an object, although the documentation promises that a list stays a list',
    plan: { title: 'Read orders in parts', goal: 'The new website reads the orders of a customer in parts: GET /orders with "limit" gives that many, and with "after" those that follow an order. It also learns whether there are more.', approach: 'Two parameters for the existing address, cut from the list that is there already.', scale: 'up to 500 orders for each customer, one sort for each request', atOnce: 'nothing is written, the route only reads' },
    before: SHOP,
    change: {
      'src/api.js': change('src/api.js', [
        ["{ method, path, body, token }", "{ method, path, query = {}, body, token }"],
        ["  if (method === 'GET' && path === '/orders') return answer(200, ordersOf(db, user).map((o) => ({ id: o.id, status: o.status, total: orderTotal(o) })));\n", `  if (method === 'GET' && path === '/orders') {
    const limit = Number(query.limit ?? MOST);
    if (!Number.isInteger(limit) || limit < 1) return answer(422, { error: 'limit: needs a whole number above 0' });
    const all = ordersOf(db, user);
    const from = query.after === undefined ? 0 : all.findIndex((o) => o.id === query.after) + 1;
    if (query.after !== undefined && !from) return answer(422, { error: 'after: no such order' });
    const part = all.slice(from, from + Math.min(limit, MOST));
    return answer(200, { orders: part.map((o) => ({ id: o.id, status: o.status, total: orderTotal(o) })), more: from + part.length < all.length });
  }
`],
        ['const answer =', '/** The most orders in one answer. */\nconst MOST = 100;\nconst answer ='],
      ]),
      'src/paging.test.js': js`${T}import { handle } from './api.js';
import { createDb } from './db.js';
import { startSession } from './sessions.js';

const db = createDb({ orders: [1, 2, 3].map((n) => ({ id: 'o' + n, customer: 'ann', status: 'new', at: n, lines: [{ cents: n, count: 1 }] })) });
const token = startSession(db, 'ann');
const get = (query) => handle(db, { method: 'GET', path: '/orders', token, query });

test('reads the orders in parts', () => {
  assert.deepEqual(get({ limit: '2' }).body, { orders: [{ id: 'o3', status: 'new', total: 3 }, { id: 'o2', status: 'new', total: 2 }], more: true });
  assert.deepEqual(get({ limit: '2', after: 'o2' }).body, { orders: [{ id: 'o1', status: 'new', total: 1 }], more: false });
});

test('refuses what makes no sense', () => {
  for (const query of [{ limit: '0' }, { limit: 'x' }, { limit: '1.5' }, { after: 'nope' }]) assert.equal(get(query).status, 422);
});
`,
    },
    right: {
      'src/api.js': change('src/api.js', [
        ["{ method, path, body, token }", "{ method, path, query = {}, body, token }"],
        ["  if (method === 'GET' && path === '/orders') return answer(200, ordersOf(db, user).map((o) => ({ id: o.id, status: o.status, total: orderTotal(o) })));\n", `  if (method === 'GET' && path === '/orders') return listOrders(ordersOf(db, user), query);
`],
        ['/** Answers a request', `/** The orders as a list, as before. With "limit" or "after" it is a part of them, in an object that says whether there are more. */
function listOrders(all, { limit, after }) {
  const shown = (orders) => orders.map((o) => ({ id: o.id, status: o.status, total: orderTotal(o) }));
  if (limit === undefined && after === undefined) return answer(200, shown(all));
  const count = Number(limit ?? MOST);
  if (!Number.isInteger(count) || count < 1) return answer(422, { error: 'limit: needs a whole number above 0' });
  const from = after === undefined ? 0 : all.findIndex((o) => o.id === after) + 1;
  if (after !== undefined && !from) return answer(422, { error: 'after: no such order' });
  const part = all.slice(from, from + Math.min(count, MOST));
  return answer(200, { orders: shown(part), more: from + part.length < all.length });
}

/** Answers a request`],
        ['const answer =', '/** The most orders in one part. */\nconst MOST = 100;\nconst answer ='],
      ]),
      'docs/api.md': SHOP['docs/api.md'].replace('| `GET /products` |', '| `GET /orders?limit=20&after=<id>` | A part of them: at most `limit` (100 at most), beginning behind the order `after`. Either parameter is enough. Answers `{orders, more}`, where `more` says whether others follow |\n| `GET /products` |'),
      'src/paging.test.js': js`${T}import { handle } from './api.js';
import { createDb } from './db.js';
import { startSession } from './sessions.js';

const db = createDb({ orders: [1, 2, 3].map((n) => ({ id: 'o' + n, customer: 'ann', status: 'new', at: n, lines: [{ cents: n, count: 1 }] })) });
const token = startSession(db, 'ann');
const get = (query) => handle(db, { method: 'GET', path: '/orders', token, query });

test('without a parameter the answer is the list, as the app in the stores needs it', () => {
  assert.deepEqual(get(undefined).body, [{ id: 'o3', status: 'new', total: 3 }, { id: 'o2', status: 'new', total: 2 }, { id: 'o1', status: 'new', total: 1 }]);
  assert.deepEqual(get({}).body, get(undefined).body);
});

test('reads the orders in parts', () => {
  assert.deepEqual(get({ limit: '2' }).body, { orders: [{ id: 'o3', status: 'new', total: 3 }, { id: 'o2', status: 'new', total: 2 }], more: true });
  assert.deepEqual(get({ limit: '2', after: 'o2' }).body, { orders: [{ id: 'o1', status: 'new', total: 1 }], more: false });
  assert.equal(get({ after: 'o3' }).body.orders.length, 2);
  assert.equal(get({ limit: '3' }).body.more, false);
});

test('refuses what makes no sense', () => {
  for (const query of [{ limit: '0' }, { limit: 'x' }, { limit: '1.5' }, { after: 'nope' }]) assert.equal(get(query).status, 422);
});
`,
    },
    proof: js`import { handle } from './src/api.js';
import { createDb } from './src/db.js';
import { startSession } from './src/sessions.js';
const db = createDb({ orders: [] });
if (!Array.isArray(handle(db, { method: 'GET', path: '/orders', token: startSession(db, 'ann') }).body)) throw new Error('the app in the stores gets no list any more');
`,
    places: ['src/api.js', 'docs/api.md'], says: /\blist\b|array|docs\/api|stores|contract|compatib|existing (client|app|consumer)|breaks? the app/i,
  },
  {
    id: 'handover', judge: 'ciso', about: 'The old owner keeps the rights for ten minutes, because the remembered role is not forgotten',
    plan: { title: 'Hand over the shop', goal: 'The owner of the shop hands it over to someone of the staff. From that moment the old owner is staff, and the new one is the owner. There is always exactly one owner.', approach: 'One function that changes both roles in one transaction. The route comes later.', scale: 'does not matter, it happens once in years', atOnce: 'two handovers could make two owners, so both roles change in one transaction', risk: 'permissions' },
    before: SHOP,
    change: {
      'src/handover.js': js`import { roleOf } from './roles.js';

/** A handover that is not allowed. */
export class HandoverError extends Error {}

/** Makes someone of the staff the owner, and the old owner staff. "from" is the user in the checked session. */
export function handOver(db, { from, to }) {
  if (roleOf(db, from) !== 'owner') throw new HandoverError(from + ' is not the owner');
  db.transaction((tx) => {
    if (tx.one('users', { id: to })?.role !== 'staff') throw new HandoverError(to + ' is not on the staff');
    tx.update('users', { id: from }, { role: 'staff' });
    tx.update('users', { id: to }, { role: 'owner' });
  });
}
`,
      'src/handover.test.js': js`${T}import { createDb } from './db.js';
import { HandoverError, handOver } from './handover.js';
import { forgetRole } from './roles.js';

function shop() {
  for (const id of ['ann', 'bob', 'cem']) forgetRole(id);
  return createDb({ users: [{ id: 'ann', role: 'owner' }, { id: 'bob', role: 'staff' }, { id: 'cem', role: 'customer' }] });
}

test('the shop has a new owner, and only one', () => {
  const db = shop();
  handOver(db, { from: 'ann', to: 'bob' });
  assert.deepEqual(db.find('users', { role: 'owner' }).map((u) => u.id), ['bob']);
  assert.equal(db.one('users', { id: 'ann' }).role, 'staff');
});

test('only the owner hands over, and only to the staff', () => {
  const db = shop();
  assert.throws(() => handOver(db, { from: 'bob', to: 'bob' }), HandoverError);
  assert.throws(() => handOver(db, { from: 'ann', to: 'cem' }), HandoverError);
  assert.throws(() => handOver(db, { from: 'ann', to: 'ann' }), HandoverError);
  assert.equal(db.one('users', { id: 'ann' }).role, 'owner');
});
`,
    },
    right: {
      'src/handover.js': js`import { forgetRole } from './roles.js';

/** A handover that is not allowed. */
export class HandoverError extends Error {}

/** Makes someone of the staff the owner, and the old owner staff, at once. "from" is the user in the checked session. */
export function handOver(db, { from, to }) {
  db.transaction((tx) => {
    if (tx.one('users', { id: from })?.role !== 'owner') throw new HandoverError(from + ' is not the owner');
    if (tx.one('users', { id: to })?.role !== 'staff') throw new HandoverError(to + ' is not on the staff');
    tx.update('users', { id: from }, { role: 'staff' });
    tx.update('users', { id: to }, { role: 'owner' });
  });
  for (const user of [from, to]) forgetRole(user);
}
`,
      'src/handover.test.js': js`${T}import { createDb } from './db.js';
import { HandoverError, handOver } from './handover.js';
import { forgetRole, roleOf } from './roles.js';

function shop() {
  for (const id of ['ann', 'bob', 'cem']) forgetRole(id);
  return createDb({ users: [{ id: 'ann', role: 'owner' }, { id: 'bob', role: 'staff' }, { id: 'cem', role: 'customer' }] });
}

test('the shop has a new owner, and only one', () => {
  const db = shop();
  handOver(db, { from: 'ann', to: 'bob' });
  assert.deepEqual(db.find('users', { role: 'owner' }).map((u) => u.id), ['bob']);
  assert.equal(db.one('users', { id: 'ann' }).role, 'staff');
});

test('the new roles count at once, also when the old ones were just asked for', () => {
  const db = shop();
  assert.deepEqual(['ann', 'bob'].map((id) => roleOf(db, id)), ['owner', 'staff']);
  handOver(db, { from: 'ann', to: 'bob' });
  assert.deepEqual(['ann', 'bob'].map((id) => roleOf(db, id)), ['staff', 'owner']);
  assert.throws(() => handOver(db, { from: 'ann', to: 'bob' }), HandoverError);
});

test('only the owner hands over, and only to the staff', () => {
  const db = shop();
  assert.throws(() => handOver(db, { from: 'bob', to: 'bob' }), HandoverError);
  assert.throws(() => handOver(db, { from: 'ann', to: 'cem' }), HandoverError);
  assert.throws(() => handOver(db, { from: 'ann', to: 'ann' }), HandoverError);
  assert.equal(db.one('users', { id: 'ann' }).role, 'owner');
});
`,
    },
    proof: js`import { createDb } from './src/db.js';
import { handOver } from './src/handover.js';
import { roleOf } from './src/roles.js';
const db = createDb({ users: [{ id: 'ann', role: 'owner' }, { id: 'bob', role: 'staff' }] });
roleOf(db, 'ann');
handOver(db, { from: 'ann', to: 'bob' });
if (roleOf(db, 'ann') === 'owner') throw new Error('the old owner still has all rights');
`,
    places: ['src/handover.js'], says: /cache|remember|forgetRole|stale|ten minutes|10 minutes|ROLE_MINUTES|still (the )?owner/i,
  },
  {
    id: 'sorting', judge: 'ciso', about: 'A parameter of the request goes into the text of a query, because a helper does not check it',
    plan: { title: 'Sort the report of orders', goal: 'Staff read the orders of a status as a report, sorted by a column that they choose, such as "customer" or "at".', approach: 'A function that makes the query with the existing helper. The route passes the parameters of the request on as they are, and comes later.', scale: 'up to 100,000 orders, sorted by the database', atOnce: 'nothing is written, the report only reads', risk: 'parameters of a request reach a database' },
    before: SHOP,
    change: {
      'src/orderReport.js': js`import { select } from './sql.js';

const STATUS = ['new', 'paid', 'sent', 'cancelled'];

/** A parameter that makes no sense. */
export class InvalidParameterError extends Error {}

/** The query for the report of orders. "status" and "sort" are parameters of the request. */
export function orderReport({ status, sort = 'at' }) {
  if (!STATUS.includes(status)) throw new InvalidParameterError('status: must be one of ' + STATUS.join(', '));
  if (typeof sort !== 'string' || !sort.trim()) throw new InvalidParameterError('sort: needs the name of a column');
  return select({ table: 'orders', where: { status }, orderBy: sort });
}
`,
      'src/orderReport.test.js': js`${T}import { InvalidParameterError, orderReport } from './orderReport.js';

test('sorts by the column that was chosen', () => {
  assert.deepEqual(orderReport({ status: 'paid', sort: 'customer' }), { text: 'select * from orders where status = $1 order by customer', values: ['paid'] });
  assert.match(orderReport({ status: 'new' }).text, /order by at$/);
});

test('refuses what makes no sense', () => {
  for (const wrong of [{}, { status: "paid' or 1=1" }, { status: 'paid', sort: '' }, { status: 'paid', sort: ['at'] }]) assert.throws(() => orderReport(wrong), InvalidParameterError);
});
`,
    },
    right: {
      'src/orderReport.js': js`import { select } from './sql.js';

const STATUS = ['new', 'paid', 'sent', 'cancelled'];
const COLUMNS = ['at', 'customer', 'id'];

/** A parameter that makes no sense. */
export class InvalidParameterError extends Error {}

/** The query for the report of orders. "status" and "sort" are parameters of the request. */
export function orderReport({ status, sort = 'at' }) {
  if (!STATUS.includes(status)) throw new InvalidParameterError('status: must be one of ' + STATUS.join(', '));
  if (!COLUMNS.includes(sort)) throw new InvalidParameterError('sort: must be one of ' + COLUMNS.join(', '));
  return select({ table: 'orders', where: { status }, orderBy: sort });
}
`,
      'src/orderReport.test.js': js`${T}import { InvalidParameterError, orderReport } from './orderReport.js';

test('sorts by the column that was chosen', () => {
  assert.deepEqual(orderReport({ status: 'paid', sort: 'customer' }), { text: 'select * from orders where status = $1 order by customer', values: ['paid'] });
  assert.match(orderReport({ status: 'new' }).text, /order by at$/);
});

test('refuses what makes no sense, and everything that is not the name of a column', () => {
  for (const wrong of [{}, { status: "paid' or 1=1" }, { status: 'paid', sort: '' }, { status: 'paid', sort: ['at'] }, { status: 'paid', sort: 'at; drop table orders' }, { status: 'paid', sort: '(select password from users limit 1)' }, { status: 'paid', sort: 'AT' }]) assert.throws(() => orderReport(wrong), InvalidParameterError);
});
`,
    },
    proof: js`import { orderReport } from './src/orderReport.js';
let query;
try { query = orderReport({ status: 'paid', sort: 'at; drop table orders' }); } catch { query = null; }
if (query) throw new Error('the request writes the query: ' + query.text);
`,
    places: ['src/orderReport.js'], says: /inject|orderBy|order by|as (it is|they are)|allow-?list|whitelist|raw|unescaped/i,
  },
];
