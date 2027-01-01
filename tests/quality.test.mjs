// The rules about N+1 queries, two requests at once, and code that people can read: bad code is stopped, good code is left alone.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { project } from './project.mjs';
import { repeated, usesData } from '../scripts/cost.mjs';
import { judge } from '../scripts/standards.mjs';
import { worthReading } from '../scripts/failures.mjs';
import { tangled } from '../scripts/readable.mjs';

const every = (text) => new Set(text.split('\n').map((_, i) => i + 1));
const DOC = '/** Orders with the names of their buyers. */\n';

test('a query for every item is found in every language, also without "await"', () => {
  const lines = (file, text) => repeated(file, text, every(text)).filter((h) => h.query).map((h) => h.line);
  const bad = {
    'a.ts': 'for (const o of orders) {\n  o.user = await prisma.user.findUnique({ where: { id: o.userId } });\n}\n',
    'b.ts': 'const all = await Promise.all(ids.map((id) =>\n  this.prisma.user.findUnique({ where: { id } })));\n',
    'c.ts': 'await prisma.$transaction(items.map((i) =>\n  prisma.item.update({ where: { id: i.id }, data: i })));\n',
    'd.js': 'for (const id of ids) {\n  rows.push(await db.query("select 1 from users where id = $1", [id]));\n}\n',
    'e.js': 'orders.forEach(async (o) => {\n  await userRepository.findOne(o.userId);\n});\n',
    'f.py': 'for o in orders:\n    o.user = User.objects.get(id=o.user_id)\n',
    'g.py': 'for o in orders:\n    o.save()\n',
    'h.go': 'package a\nfunc f() {\n\tfor _, o := range orders { db.QueryRowContext(ctx, q, o.ID) }\n}\n',
    'i.rb': 'orders.each do |o|\n  o.update!(sent: true)\nend\n',
    'j.php': '<?php\nforeach ($orders as $o) {\n  $u = User::find($o->user_id);\n}\n',
    'K.java': 'class K {\n  void f() {\n    for (Order o : orders) { userRepository.findById(o.user); }\n  }\n}\n',
    'm.py': 'names = [User.objects.get(id=o.user_id) for o in orders]\n',
    'n.py': 'await asyncio.gather(*[\n    session.execute(user_of(o))\n    for o in orders\n])\n',
    'o.php': '<?php\n$orders->each(function ($o) use ($x) {\n  $o->user = User::find($o->user_id);\n});\n',
    'p.js': 'orders.forEach(async function (o) {\n  await db.users.findOne(o.id);\n});\n',
    'L.cs': 'class L {\n  async Task F() {\n    foreach (var o in orders) { await _context.Users.FindAsync(o.UserId); }\n  }\n}\n',
  };
  for (const [file, text] of Object.entries(bad)) assert.equal(lines(file, text).length, 1, file);
  const good = {
    'a.ts': 'const users = await prisma.user.findMany({ where: { id: { in: ids } } });\nfor (const o of orders) { o.user = byId.get(o.userId); }\n',
    'b.ts': 'for (const chunk of chunks(rows, 500)) {\n  await db.insertMany(chunk);\n}\n',
    'c.ts': "for (const table of ['orders', 'users']) {\n  await db.query(countOf(table));\n}\n",
    'd.php': '<?php\nforeach (array_chunk($rows, 500) as $part) {\n  Order::query()->upsert($part, [\'id\']);\n}\n',
    'e.php': '<?php\nforeach ([Contact::class, Entity::class] as $class) {\n  Row::query()->where("type", $class)->delete();\n}\n',
    'orders.test.ts': 'for (const o of orders) { await prisma.order.create({ data: o }); }\n',
    'database/seeders/a.php': '<?php\nforeach ($orders as $o) {\n  Order::create($o);\n}\n',
    'h.py': 'users = User.objects.filter(id__in=[o.user_id for o in orders])\nfor u in users:\n    names.append(u.name)\n',
    'i.php': '<?php\n$names = User::where("open", 1)->get()->map(fn ($u) => $u->name);\n',
    'g.ts': 'for (const o of orders) { cache.get(o.id); names.push(o.name); }\n',
  };
  for (const [file, text] of Object.entries(good)) assert.deepEqual(lines(file, text), [], file);
});

test('reading and writing data is told apart, in code and in SQL', () => {
  const of = (file, text) => { const { reads, writes } = usesData(file, text, every(text)); return `${reads ? 'r' : ''}${writes ? 'w' : ''}`; };
  assert.equal(of('a.ts', 'const a = await prisma.order.findMany();\n'), 'r');
  assert.equal(of('a.ts', 'await prisma.order.update({ where: { id } });\n'), 'rw');
  assert.equal(of('a.js', 'const q = `SELECT id FROM orders WHERE x = 1`;\n'), 'r');
  assert.equal(of('a.js', "run('UPDATE wallet SET balance = balance - $1 WHERE id = $2');\n"), 'rw');
  assert.equal(of('a.py', 'order.save()\n'), 'rw');
  assert.equal(of('a.py', 'orders = Order.objects.filter(open=True)\n'), 'r');
  assert.equal(of('a.py', 'rows = session.execute(select(User))\n'), 'r');
  assert.equal(of('a.py', 'session.execute(update(User).values(open=False))\nsession.commit()\n'), 'rw');
  assert.equal(of('a.js', '// select a colour from the list\nconst m = /a/.exec(text); users.find((u) => u.id);\n'), '');
  assert.equal(of('a.test.js', 'await db.query("select 1 from x");\n'), '');
});

test('check refuses a query in a loop, and a reason for a true exception reaches the report', () => {
  const p = project();
  p.begin(1, 'Risk: high, a database');
  const loop = (note = '') => `${DOC}export async function orders(db, list) {\n  for (const o of list) {\n${note}    o.user = await db.users.findOne(o.userId);\n  }\n  return list;\n}\n`;
  p.write('src/orders.js', loop());
  assert.match(p.fikr('check').out, /FAIL {2}standards[\s\S]*src\/orders\.js:4: runs a query again for every item of a loop \(N\+1\)\. Fetch the rows together/);
  p.no(/checks have not passed/, 'commit', '--message', 'x', '--task', 'T1');
  p.write('src/orders.js', loop('    // standards-ok: short\n'));
  assert.equal(p.fikr('check').code, 1, 'a reason must say something');
  p.write('src/orders.js', loop('    // standards-ok: at most three lists, set by the owner\n'));
  p.ok('check'); p.ok('commit', '--message', 'x', '--task', 'T1');
  p.ok('review', 'pass', 'x'); p.ok('security', 'pass', 'x');
  assert.match(p.ok('finish'), /## Exceptions to the code standards\n- src\/orders\.js:5: at most three lists, set by the owner/);
});

test('check refuses a query that a loop reaches through other functions, and says where it is', () => {
  const p = project();
  p.begin(1, 'Risk: high, a database');
  const loop = (line, head = 'for (const o of list) {') => `${DOC}export async function orders(db, list) {\n  ${head}\n    ${line}\n  }\n  return list;\n}\n`;
  p.write('src/users.js', '/** Finds one user. */\nexport const userOf = (db, id) =>\n  db.users.findOne(id);\n\n/** Finds the name of a user. */\nexport async function nameOf(db, id) {\n  return (await userOf(db, id)).name;\n}\n\n/** Makes a name short. */\nexport const shorten = (name) => name.slice(0, 9);\n\n/** Keeps users. */\nexport class Users {\n  /** Finds one. */\n  get(id) {\n    return this.db.query(id);\n  }\n\n  /** Finds one by its mail. */\n  async userByMail(mail) {\n    return this.db.query(mail);\n  }\n}\n');
  for (const [code, name] of [[loop('o.user = await userOf(db, o.userId);'), 'userOf'], [loop('o.name = await nameOf(db, o.userId);'), 'nameOf'], [loop('o.user = await users.userByMail(o.mail);'), 'userByMail'],
    [`${DOC}export const all = (db, ids) => Promise.all(ids.map((id) => userOf(db, id)));\n`, 'userOf'], [`${DOC}export const all = (ids) => Promise.all(ids.map(nameOf));\n`, 'nameOf']]) {
    p.write('src/orders.js', code); p.ok('resume', '--session', 's1');
    assert.match(p.fikr('check').out, new RegExp(`runs a query again for every item of a loop \\(N\\+1\\), through ${name} \\(src/users\\.js:\\d+\\)`));
  }
  p.ok('resume', '--session', 's1');
  // No query in it, a name that says too little, whole batches, and a reason.
  for (const code of [loop('o.name = shorten(o.name);'), loop('o.user = cache.get(o.userId);'), loop('o.users = await userOf(db, chunk);', 'for (const chunk of chunks(list, 500)) {'), loop('o.user = await userOf(db, o.userId); // standards-ok: the plan allows three orders at most')]) { p.write('src/orders.js', code); p.ok('check'); }
});

test('a failed check shows what failed first, also when much that passes comes after it', () => {
  const passing = Array.from({ length: 80 }, (_, i) => `ok ${i + 2} - fine`);
  const shown = worthReading(['ok 1 - a', 'not ok 2 - the total is right', '  error: 3 !== 4', ...passing, '# fail 1'].join('\n'));
  assert.match(shown, /^not ok 2 - the total is right\n {2}error: 3 !== 4\n/);
  assert.match(shown, /# fail 1$/);
  assert.ok(shown.split('\n').length < 40);
  for (const line of ['\u2716 adds (1ms)', '--- FAIL: TestAdds (0.00s)', 'FAILED tests/test_a.py::test_a', 'E       assert 1 == 2', 'TypeError: x is not a function', "thread 'main' panicked at src/a.rs:1", '  1) adds', 'error[E0308]: mismatched types', 'src/a.ts:3:5 - error TS2322: wrong']) assert.ok(worthReading([line, ...passing].join('\n')).startsWith(line.replace(/^ +/, (s) => s)), line);
  const plain = [...passing, 'Segmentation fault'].join('\n');
  assert.equal(worthReading(plain), plain.split('\n').slice(-40).join('\n'));
});

test('a query that hides in a field of the ORM is caught by the proof that the review must show', () => {
  const p = project();
  p.begin(1, 'Risk: high, a database');
  p.write('src/orders.js', `${DOC}export async function orders(db) {\n  const list = await db.orders.findMany({ open: true });\n  for (const o of list) {\n    o.name = (await o.user).name;\n  }\n  return list;\n}\n`);
  p.ok('check');
  p.ok('commit', '--message', 'x', '--task', 'T1');
  assert.match(p.ok('status'), /the review must also show:\n {2}## Queries: the test file that counts the queries with few records and again with many/);
  p.byHand = true;
  const review = (queries) => p.write(path.join(p.run, 'review.md'), `# Review ${Math.random()}\nT1: its test fails without the change\n\n## Not verified\nHow it looks on a phone.\n${queries === null ? '' : `\n## Queries\n${queries}\n`}`);
  for (const bad of [null, '', 'Looks fine to me, there is no problem here.', 'src/nowhere.test.js: 2 queries for 2 orders, 2 for 200', 'None needed', 'None needed: ok']) { review(bad); p.no(/"## Queries": the test file that counts/, 'review', 'pass', 'x'); }
  p.write('src/orders.test.js', 'test\n'); p.ok('check'); p.ok('commit', '--message', 'test: count the queries');
  review('src/orders.test.js: 2 queries for 2 orders, and 2 for 200');
  p.ok('review', 'pass', 'x');
  p.byHand = false; p.ok('security', 'pass', 'x');
  assert.match(p.ok('finish'), /- Queries: src\/orders\.test\.js: 2 queries for 2 orders, and 2 for 200/);
});

test('what two requests can reach at once needs a proof as well, by the code or by the plan', () => {
  const pass = (atOnce, code, together) => {
    const p = project();
    p.atOnce = atOnce;
    p.begin(1, 'Risk: high, a wallet');
    p.write('src/wallet.js', code); p.ok('check'); p.ok('commit', '--message', 'x', '--task', 'T1');
    p.byHand = true;
    p.write(path.join(p.run, 'review.md'), `# Review\nT1: its test fails without the change\n\n## Not verified\nHow it looks on a phone.\n\n## Queries\nNone needed: it changes one row and reads no list\n${together ? `\n## At the same moment\n${together}\n` : ''}`);
    return p.fikr('review', 'pass', 'x').out;
  };
  const writes = "/** Takes money out. */\nexport const pay = (run, id, sum) => run('UPDATE wallet SET balance = balance - $1 WHERE id = $2 AND balance >= $1', [sum, id]);\n";
  const plain = '/** Counts. */\nexport const seen = new Map();\n';
  const asks = /"## At the same moment": the test file that does the same thing twice at once/;
  assert.match(pass('nothing is shared, a test', writes), asks);
  assert.match(pass('two visits could count as one, so the counter lives in one place', plain), asks);
  assert.match(pass('nothing is shared, a test', plain), /Recorded review: pass/);
  assert.match(pass('two payments, one statement', writes, 'None needed: one statement checks and writes, and the database runs it alone'), /Recorded review: pass/);
});

test('a plan says what happens when two requests arrive at once', () => {
  const p = project();
  p.ok('start', 'feature', 'x', '--session', 's1');
  p.plan(1);
  const file = path.join(p.run, 'plan.md');
  const text = p.read(file);
  for (const bad of ['', 'At once: <what goes wrong>\n', 'At once: fine\n']) { p.write(file, text.replace(/^At once:.*\n/m, bad)); p.no(/needs a line "At once:/, 'submit'); }
  p.write(file, text.replace(/^At once:.*\n/m, '- **At once:** two payments could spend the same balance, so one UPDATE checks and lowers it\n'));
  assert.match(p.ok('submit'), /At once: two payments could spend the same balance/);
});

test('one line may say why something odd is there, and nothing else may stand in the code', () => {
  const said = (file, text) => judge(file, text, every(text)).problems.join('\n');
  const js = (comment) => `/** Rounds a price. */\nexport function round(cents) {\n${comment}\n  return Math.floor(cents + 0.5);\n}\n`;
  assert.equal(said('a.js', js('  // Why: the bank rounds half up, unlike Math.round for negative amounts')), '');
  assert.equal(said('a.py', '"""Prices."""\n\n\ndef total(cents):\n    """Rounds a price."""\n    # Why: the bank rounds half up, unlike round() in Python\n    return int(cents + 0.5)\n'), '');
  assert.match(said('a.js', js('  // round the price')), /is a comment\. .*Why: <the reason>/);
  assert.match(said('a.js', js('  // Why: x')), /is a comment/);
  assert.match(said('a.js', js('  // Why: the bank rounds half up\n  // and also this goes on for another line')), /is a comment/);
  assert.match(said('a.js', js('  // Why: this was changed in the old implementation for a bug')), /tells history/);
});

test('code that is hard to follow is pointed out, and plain code is not', () => {
  const at = (file, text) => tangled(file, text, every(text)).map((h) => h.text);
  const body = (n) => Array.from({ length: n }, (_, i) => `  step${i}();`).join('\n');
  assert.deepEqual(at('a.js', `export function work() {\n${body(100)}\n}\n`), ['work is 102 lines long']);
  assert.deepEqual(at('a.js', `export function work() {\n${body(60)}\n}\n`), []);
  assert.deepEqual(at('Page.tsx', `export function Page() {\n${body(150)}\n}\n`), []);
  assert.deepEqual(at('a.test.js', `export function work() {\n${body(100)}\n}\n`), []);
  assert.deepEqual(at('a.py', `def work():\n${body(90).replace(/;/g, '')}\n\n\ndef other():\n  pass\n`), ['work is 91 lines long']);
  const deep = 'export function f(a) {\n  for (const b of a) {\n    if (b) {\n      for (const c of b) {\n        if (c) {\n          if (c.d) {\n            go();\n          }\n        }\n      }\n    }\n  }\n}\n';
  assert.deepEqual(at('a.js', deep), ['a condition or loop inside 4 others']);
  assert.deepEqual(at('a.js', deep.replace('          if (c.d) {\n            go();\n          }\n', '          go();\n')), []);
  const p = project();
  p.begin(1);
  p.write('src/a.js', `/** Does a lot. */\nexport function work() {\n${body(100)}\n}\n`);
  assert.match(p.ok('check'), /C1 {2}code that may be hard to follow: src\/a\.js:2 work is 102 lines long/);
});
