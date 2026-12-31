// The map of a codebase: what it finds, that it is never out of date, and what the pipeline does with it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { FIKR, GUARD, project, slash, temp } from './project.mjs';
import { repeated } from '../scripts/cost.mjs';
import { linker, namesakes } from '../scripts/links.mjs';
import { openMap, uses } from '../scripts/map.mjs';
import { isWritten } from '../scripts/scope.mjs';
import { readFile } from '../scripts/symbols.mjs';

const git = (p, ...args) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: p.dir, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
const save = (p, message = 'chore: x') => { git(p, 'add', '-A'); git(p, 'commit', '-q', '-m', message); };
/** A small shop, with a few traps in it. */
function shop() {
  const p = project();
  const files = {
    'tsconfig.json': '{\n  // short names\n  "compilerOptions": { "paths": { "@app/*": ["./src/*"], }, }\n}\n',
    'src/orders/refund.ts': `import { save } from "../db.js";\nimport type { Order } from '@app/orders/types';\n\n/** Pays back part of an order. */\nexport async function refundOrder(order: Order, cents: number) {\n  return save({ ...order, refunded: cents });\n}\n\nexport class RefundTooLargeError extends Error {\n  constructor(readonly left: number) {\n    super('refundOrder: too much');\n  }\n}\n`,
    'src/orders/types.ts': 'export type Order = { id: string; total: number };\n',
    'src/orders/refund.test.ts': "import { refundOrder } from './refund';\nrefundOrder({ id: '1', total: 5 }, 2);\n",
    'src/db.ts': 'export const save = async (row: unknown) => row;\n',
    'src/routes/refunds.ts': "import { refundOrder } from '@app/orders/refund';\n// refundOrder is called once\nexport const post = (body: any) => refundOrder(body.order, body.cents);\n",
    'legacy/refund.ts': 'export function refundOrderOld() {}\n',
    'docs/refunds.md': 'How a refund of an order works: refund, refund, refund.\n',
  };
  for (const [f, text] of Object.entries(files)) p.write(f, text);
  save(p, 'feat(orders): pay back part of an order');
  return p;
}

test('declarations are read in every language, with their lines', () => {
  const names = (file, text) => readFile(file, text).symbols.map(([n, k, line, end]) => `${k} ${n} ${line}-${end}`);
  assert.deepEqual(names('a.ts', 'export interface A { x: number }\nexport class B<T> extends C {\n  private static async load<K>(id: K): Promise<K> {\n    if (id) { return id; }\n  }\n  on = (e: Event) => 1;\n}\nconst d = 1;\nexport default function () {}\n'),
    ['interface A 1-1', 'class B 2-7', 'method load 3-5', 'method on 6-7', 'const d 8-9']);
  assert.deepEqual(names('a.py', 'LIMIT = 5\nclass A:\n    async def go(self):\n        """def not_this(): pass"""\n\ndef b(): pass\n'), ['const LIMIT 1-1', 'class A 2-4', 'def go 3-4', 'def b 6-6']);
  assert.deepEqual(names('a.go', 'package a\nfunc New() *T { return nil }\nfunc (t *T) Run(x int) {}\ntype T struct{}\n').map((x) => x.replace(/ \d.*/, '')), ['func New', 'method Run', 'type T']);
  assert.deepEqual(names('a.rb', "module Shop\n  class Order < Base\n    MAX_ITEMS = 3\n    has_many :lines\n    def self.find!(id) = 1\n  end\nend\n").map((x) => x.replace(/ \d.*/, '')), ['module Shop', 'class Order', 'const MAX_ITEMS', 'has_many lines', 'def find!']);
  assert.deepEqual(names('A.java', 'public final class A<T> {\n  @Override public List<Map<String, T>> all(int a, String b) throws E {\n    return find(a);\n  }\n  private int x = 1;\n}\n').map((x) => x.replace(/ \d.*/, '')), ['class A', 'method all']);
  assert.deepEqual(names('a.rs', 'pub(crate) async fn go() {}\npub struct S;\nimpl S { fn inner(&self) {} }\npub trait T {}\n').map((x) => x.replace(/ \d.*/, '')), ['fn go', 'struct S', 'trait T']);
  assert.deepEqual(names('A.php', '<?php\nfinal class A {\n  public static function make(): self {}\n}\n').map((x) => x.replace(/ \d.*/, '')), ['class A', 'function make']);
  assert.deepEqual(names('A.cs', 'public sealed class A : B {\n  public async Task<List<int>> Load(int id) {\n  }\n  public int Twice(int x) => x * 2;\n}\n').map((x) => x.replace(/ \d.*/, '')), ['class A', 'method Load', 'method Twice']);
  assert.deepEqual(names('a.kt', 'data class A(val x: Int)\nsuspend fun <T> List<T>.second(): T = this[1]\n').map((x) => x.replace(/ \d.*/, '')), ['class A', 'fun second']);
  assert.deepEqual(names('a.dart', 'abstract class A {\n  Future<void> go(int x) async {\n  }\n}\n').map((x) => x.replace(/ \d.*/, '')), ['class A', 'method go']);
  assert.deepEqual(names('a.sql', 'CREATE TABLE IF NOT EXISTS public.orders (id int);\ncreate unique index by_day on orders (day);\n').map((x) => x.replace(/ \d.*/, '')), ['TABLE orders', 'index by_day']);
  assert.deepEqual(names('a.swift', 'public final class A {\n  func go() {}\n}\n').map((x) => x.replace(/ \d.*/, '')), ['class A', 'func go']);
});

test('an import leads to the file it means, or to none when it comes from outside', () => {
  const link = (texts, settings = {}) => {
    const files = new Map(Object.entries(texts).map(([f, t]) => { const { lang, symbols, imports, names } = readFile(f, t); return [f, { lang, symbols, imports, names }]; }));
    const to = linker(files, Object.entries(settings));
    const same = namesakes(files);
    return (from) => [...new Set([...files.get(from).imports.flatMap((i) => to(from, files.get(from).lang, i)), ...same(from)])].sort();
  };
  const js = link({
    'apps/web/a.ts': "import x from './b.js'; import y from '~/c'; import { z } from '@shop/ui/button'; import w from '@shop/ui'; import r from 'react'; import k from 'konva/skia'; export * from './folder'; const l = await import('./lazy');",
    'apps/web/b.ts': '', 'apps/web/src/c.tsx': '', 'packages/ui/src/button.tsx': '', 'packages/ui/src/index.ts': '', 'apps/web/folder/index.ts': '', 'apps/web/lazy.vue': '', 'packages/pdf/konva/skia.ts': '', 'other/c.tsx': '',
  }, { 'apps/web/tsconfig.json': '{"compilerOptions":{"paths":{"~/*":["./src/*"]}}}', 'apps/web/package.json': '{"name":"web","dependencies":{"react":"1","konva":"1"}}', 'packages/ui/package.json': '{"name":"@shop/ui"}' });
  assert.deepEqual(js('apps/web/a.ts'), ['apps/web/b.ts', 'apps/web/folder/index.ts', 'apps/web/lazy.vue', 'apps/web/src/c.tsx', 'packages/ui/src/button.tsx', 'packages/ui/src/index.ts']);
  const py = link({
    'src/shop/__init__.py': '', 'src/shop/json.py': '', 'src/shop/orders/__init__.py': '', 'src/shop/orders/refund.py': 'import json\nfrom . import types\nfrom ..json import dumps\nfrom shop.models import Order\nfrom shop.orders import (\n  totals,  # all\n)\nimport requests\n',
    'src/shop/orders/types.py': '', 'src/shop/orders/totals.py': '', 'src/shop/models.py': '',
  });
  assert.deepEqual(py('src/shop/orders/refund.py'), ['src/shop/json.py', 'src/shop/models.py', 'src/shop/orders/totals.py', 'src/shop/orders/types.py']);
  const go = link({ 'cmd/main.go': 'package main\nimport (\n  "fmt"\n  "shop.io/x/store"\n)\nfunc main() { store.Open(); fmt.Println() }\n', 'store/open.go': 'package store\nfunc Open() {}\n', 'store/other.go': 'package store\nfunc Close() { Open() }\nfunc (s S) Println() {}\n' }, { 'go.mod': 'module shop.io/x\n' });
  assert.deepEqual([go('cmd/main.go'), go('store/other.go')], [['store/open.go'], ['store/open.go']]);
  const rb = link({ 'app/models/user.rb': 'class User < ApplicationRecord\nend\n', 'db/migrate/1_a.rb': 'class User < X; end\n', 'lib/other.rb': 'module Admin\n  class User\n  end\nend\n', 'app/services/invite.rb': 'class Invite\n  def call = User.create!\nend\n' });
  assert.deepEqual(rb('app/services/invite.rb'), ['app/models/user.rb']);
  const jvm = link({ 'src/main/java/io/shop/A.java': 'package io.shop;\nimport io.shop.db.Store;\nimport java.util.List;\nclass A { B b; Store s; }\n', 'src/main/java/io/shop/B.java': 'class B {}\n', 'src/main/java/io/shop/db/Store.java': 'public class Store {}\n' });
  assert.deepEqual(jvm('src/main/java/io/shop/A.java'), ['src/main/java/io/shop/db/Store.java']);
  const php = link({ 'app/Http/C.php': '<?php\nuse App\\Models\\User;\nuse Illuminate\\Http\\Request;\n', 'app/Models/User.php': '<?php\nclass User {}\n' });
  assert.deepEqual(php('app/Http/C.php'), ['app/Models/User.php']);
  const dart = link({ 'lib/a.dart': "import 'package:shop/b.dart';\nimport 'dart:io';\nimport 'c/d.dart';\n", 'lib/b.dart': '', 'lib/c/d.dart': '' }, { 'pubspec.yaml': 'name: shop\n' });
  assert.deepEqual(dart('lib/a.dart'), ['lib/b.dart', 'lib/c/d.dart']);
  const rs = link({ 'src/main.rs': 'mod store;\nuse crate::store::sql::Pool;\nuse std::io;\n', 'src/store/mod.rs': 'pub mod sql;\nuse super::main;\n', 'src/store/sql.rs': '' });
  assert.deepEqual([rs('src/main.rs'), rs('src/store/mod.rs')], [['src/store/mod.rs', 'src/store/sql.rs'], ['src/main.rs', 'src/store/sql.rs']]);
});

test('the map answers where something is, who uses it, and what a change reaches', () => {
  const p = shop();
  const whole = p.ok('map');
  assert.match(whole, /JavaScript and TypeScript 7/);
  assert.match(whole, /src\/orders +3/);
  const found = p.ok('map', 'find', 'refund an order');
  assert.match(found, /^Likeliest first:\n1\. src\/orders\/refund\.ts {2}\(used by 2\)\n {5}5-7 refundOrder, 9-13 RefundTooLargeError\n {5}tests: src\/orders\/refund\.test\.ts/);
  assert.match(found, /Documents: docs\/refunds\.md/);
  assert.match(p.ok('map', 'find', 'xylophone'), /Nothing in this project has those words/);
  const uses_ = p.ok('map', 'uses', 'refundOrder');
  assert.match(uses_, /^Declared: src\/orders\/refund\.ts:5-7 \(function\)\nUsed in 3 file\(s\), 4 line\(s\)|^Declared: src\/orders\/refund\.ts:5-7 \(function\)\nUsed in 2 file\(s\)/);
  assert.match(uses_, / {2}src\/routes\/refunds\.ts:3 {2}export const post/);
  assert.doesNotMatch(uses_, /refunds\.ts:2 /, 'a comment is no use of it');
  assert.match(p.ok('map', 'uses', 'refundOrde'), /not in the code\. Did you mean refundOrder, refundOrderOld\?/);
  const one = p.ok('map', 'file', 'src/orders/refund.ts');
  assert.match(one, / {2}9-13 class RefundTooLargeError\n {4}10-13 method constructor/);
  assert.match(one, /Uses 2 file\(s\) here: src\/orders\/types\.ts, src\/db\.ts/);
  assert.match(one, /Used by 1 file\(s\): src\/routes\/refunds\.ts/);
  assert.match(one, /EASILY MISTAKEN FOR: legacy\/refund\.ts \(used by 0\)\. This one is used by 2/);
  assert.match(p.ok('map', 'file', 'legacy/refund.ts'), /Nothing in the project imports it\. It may be loaded by its name, or no longer be in use/);
  assert.match(p.ok('map', 'impact', 'src/db.ts'), /Used directly by 1 file\(s\), and through those by 1 more:\n {2}src\/orders\/refund\.ts/);
  assert.match(p.ok('map', 'file', 'refunds.ts'), /^src\/routes\/refunds\.ts/, 'the end of a path is enough when it is the only one');
  assert.match(p.ok('map', 'file', path.join(p.dir, 'src', 'db.ts')), /^src\/db\.ts/);
  p.no(/refund\.ts is not in this project\. Which one is meant\? legacy\/refund\.ts, src\/orders\/refund\.ts/, 'map', 'file', 'refund.ts');
  p.no(/is a folder with 3 files/, 'map', 'file', 'src/orders');
  p.no(/It knows find, file, uses and impact/, 'map', 'where', 'x');
  p.no(/usage: map/, 'map', 'find');
  const inside = spawnSync(process.execPath, [FIKR, 'map', 'file', 'src/db.ts'], { cwd: path.join(p.dir, 'src', 'orders'), encoding: 'utf8' });
  assert.match(inside.stdout, /^src\/db\.ts/);
  project({ git: false, commit: false }).no(/needs a project that git tracks/, 'map');
});

test('the map is never out of date, whatever changed', () => {
  const p = shop();
  p.ok('map');
  p.write('src/new.ts', "import { save } from './db';\nexport const brandNew = save;\n");
  assert.match(p.ok('map', 'uses', 'brandNew'), /Declared: src\/new\.ts:2/, 'a file that is not in git yet');
  assert.match(p.ok('map', 'file', 'src/db.ts'), /src\/new\.ts/);
  p.write('src/new.ts', 'export const brandOld = 1;\n');
  assert.match(p.ok('map', 'uses', 'brandNew'), /not in the code/);
  assert.doesNotMatch(p.ok('map', 'file', 'src/db.ts'), /src\/new\.ts/);
  fs.rmSync(path.join(p.dir, 'src/new.ts'));
  fs.rmSync(path.join(p.dir, 'src/routes/refunds.ts'));
  assert.match(p.ok('map', 'file', 'src/orders/refund.ts'), /Nothing in the project imports it/);
  git(p, 'checkout', '-q', '--', '.');
  git(p, 'mv', 'src/db.ts', 'src/store.ts');
  assert.match(p.ok('map', 'uses', 'save'), /Declared: src\/store\.ts:1/);
  git(p, 'reset', '-q', '--hard');
  git(p, 'checkout', '-q', '-b', 'other');
  p.write('src/db.ts', 'export const save = 1;\nexport const load = 2;\n');
  save(p);
  assert.match(p.ok('map', 'uses', 'load'), /src\/db\.ts:2/);
  git(p, 'checkout', '-q', '-');
  assert.match(p.ok('map', 'uses', 'load'), /not in the code/);
  const index = path.join(p.dir, '.fikr/map/index');
  for (const broken of ['', 'x', '{"sign":"1"}\n', fs.readFileSync(index).subarray(0, 40)]) {
    fs.writeFileSync(index, broken);
    assert.match(p.ok('map', 'uses', 'save'), /src\/db\.ts:1/);
  }
  assert.equal(git(p, 'status', '--porcelain'), '', 'git never sees the map');
});

test('very many files that git does not know keep the map right as well', () => {
  const p = shop();
  for (let i = 0; i < 450; i++) p.write(`bulk/lib/m${i}.py`, `def thing_${i}(): pass\n`);
  fs.mkdirSync(path.join(p.dir, 'nested/.git'), { recursive: true });
  assert.match(p.ok('map', 'uses', 'thing_449'), /bulk\/lib\/m449\.py:1/);
  p.write('bulk/lib/m449.py', 'def renamed_thing(): pass\n');
  p.write('src/db.ts', 'export const save = 1;\nexport const fresh = 2;\n');
  assert.match(p.ok('map', 'uses', 'renamed_thing'), /bulk\/lib\/m449\.py:1/);
  assert.match(p.ok('map', 'uses', 'fresh'), /src\/db\.ts:2/);
  fs.rmSync(path.join(p.dir, 'bulk'), { recursive: true });
  assert.match(p.ok('map', 'uses', 'renamed_thing'), /not in the code/);
});

test('every row of the sorted tables is found, and nothing that is not there', async () => {
  const p = project();
  const name = (i) => `n${(i * 7919).toString(36)}${'x'.repeat(i % 5)}`;
  for (let f = 0; f < 40; f++) p.write(`src/f${f}.ts`, Array.from({ length: 60 }, (_, i) => `export const ${name(f * 60 + i)} = ${f};`).join('\n'));
  p.write('src/größe/日本.ts', 'export const inFarFolder = 1;\n');
  p.write('src/zz~.ts', 'export const last = 1;\n');
  save(p);
  const map = await openMap(p.dir);
  let rows = 0;
  for (const table of ['files', 'terms', 'names', 'declared', 'told']) {
    const all = map.rows(table).map((r) => [r.slice(0, r.indexOf('\t')), r.slice(r.indexOf('\t') + 1)]);
    const slow = new Map(all);
    assert.equal(slow.size, all.length);
    for (const [k, v] of all) {
      assert.equal(map.get(table, k), v);
      for (const other of [`${k}\u0001`, k.slice(0, -1), `${k}a`, `!${k}`]) assert.equal(map.get(table, other), slow.get(other) ?? null);
      rows++;
    }
    assert.equal(map.get(table, '\uffff'), null);
  }
  assert.ok(rows > 2400);
  const wanted = map.rows('declared').map((r) => r.split('\t')[0]).filter((n) => n.startsWith('n1')).slice(0, 7);
  assert.deepEqual(map.starting('declared', 'n1', 7), wanted);
  assert.equal(uses(map, 'inFarFolder').declared[0].file, 'src/größe/日本.ts');
});

test('many files are read by several threads with the same result, and commands may run at once', async () => {
  const p = project();
  for (let i = 0; i < 700; i++) p.write(`src/d${i % 9}/f${i}.ts`, `import { v${i - 1} } from '../d${(i + 8) % 9}/f${i - 1}';\nexport const v${i} = v${i - 1};\n`);
  save(p);
  const cores = path.join(temp('fikr cores '), 'cores.mjs');
  fs.writeFileSync(cores, "import os from 'node:os';\nos.availableParallelism = () => Number(process.env.CORES);\n");
  const run = (n) => {
    fs.rmSync(path.join(p.dir, '.fikr/map'), { recursive: true, force: true });
    const r = spawnSync(process.execPath, ['--import', pathToFileURL(cores).href, FIKR, 'map', 'file', 'src/d3/f300.ts'], { cwd: p.dir, encoding: 'utf8', env: { ...process.env, CORES: String(n) } });
    assert.equal(r.status, 0, r.stderr);
    return [r.stdout, fs.readFileSync(path.join(p.dir, '.fikr/map/index'), 'latin1')];
  };
  const alone = run(1);
  assert.deepEqual(run(8), alone);
  assert.match(alone[0], /Uses 1 file\(s\) here: src\/d2\/f299\.ts\nUsed by 1 file\(s\): src\/d4\/f301\.ts/);
  fs.rmSync(path.join(p.dir, '.fikr/map'), { recursive: true, force: true });
  const outs = await Promise.all(Array.from({ length: 5 }, () => new Promise((done) => {
    const c = spawn(process.execPath, [FIKR, 'map', 'uses', 'v300'], { cwd: p.dir });
    let out = '';
    c.stdout.on('data', (d) => { out += d; });
    c.on('close', (code) => done([code, out]));
  })));
  for (const [code, out] of outs) { assert.equal(code, 0); assert.match(out, /Declared: src\/d3\/f300\.ts:2/); }
  assert.deepEqual(fs.readdirSync(path.join(p.dir, '.fikr/map')).sort(), ['files', 'index', 'past'], 'nothing half written stays behind');
});

test('secrets, data and foreign files are on the map by name at most', () => {
  const p = shop();
  p.write('.env', 'STRIPE_SECRET=abcdefSecretValue\n');
  p.write('ignored/a.ts', 'export const neverSeen = 1;\n');
  p.write('.gitignore', 'ignored/\n');
  p.write('data/people.csv', 'name\nPrivatePerson\n');
  p.write('big.min.js', `const minified=1;${'a();'.repeat(4000)}\n`);
  save(p);
  p.ok('map');
  const kept = ['files', 'index'].map((f) => p.read(`.fikr/map/${f}`)).join('\n');
  assert.doesNotMatch(kept, /abcdefSecretValue|STRIPE_SECRET|PrivatePerson|neverSeen|minified/i);
  assert.match(p.ok('map', 'file', 'data/people.csv'), /only its name is on the map/);
});

/** A shop in whose history two files nearly always changed together. */
function coupled() {
  const p = shop();
  for (let i = 0; i < 6; i++) {
    p.write('src/db.ts', `export const save = async (row: unknown) => row; export const version = ${i};\n`);
    p.write('src/schema.sql', `create table orders (id int, v${i} int);\n`);
    if (i % 2) p.write('README.md', `${i}\n`);
    save(p, `feat(db): version ${i}`);
  }
  p.write('src/gen/client.ts', '// Code generated by a tool. DO NOT EDIT.\nexport const client = 1;\n');
  save(p);
  return p;
}
const plan = (p, files) => { p.files = files; p.plan(); };

test('a plan is compared with the map before the user sees it', () => {
  const p = coupled();
  p.ok('start', 'feature', 'x', '--session', 's1');
  plan(p, 'src/db.ts, src/gen/client.ts, legacy/refund.ts, src/fresh.ts');
  const out = p.ok('submit');
  assert.match(out, /src\/schema\.sql changed in 6 of the 7 commits that changed src\/db\.ts, and the plan does not name it/);
  assert.match(out, /src\/gen\/client\.ts says that a tool writes it/);
  assert.match(out, /legacy\/refund\.ts \(used by 0\) has the same name as src\/orders\/refund\.ts \(used by 2\)\. Is it the right one\?/);
  const map = p.read(path.join(p.run, 'map.md'));
  assert.match(map, /## src\/db\.ts\nDeclares, by line:[\s\S]*Used by 1 file\(s\): src\/orders\/refund\.ts[\s\S]*Usually changes together with: src\/schema\.sql \(6 of 7 times\)/);
  assert.match(map, /## New\n- src\/fresh\.ts/);
  plan(p, 'src/');
  assert.doesNotMatch(p.ok('submit'), /schema\.sql changed in/);
  fs.rmSync(path.join(p.dir, '.fikr/map'), { recursive: true, force: true });
  fs.writeFileSync(path.join(p.dir, '.fikr/map'), 'a file where the folder should be');
  assert.match(p.ok('submit'), /The map could not be made \([^)]*\)[\s\S]*Now show the user the plan/, 'a plan does not fail over its map');
});

test('the reviewer answers for what usually changes along, and for work that grows faster than the data', () => {
  const p = coupled();
  p.ok('start', 'feature', 'x', '--session', 's1');
  p.scale = 'up to 50,000 orders, joined through a Map';
  plan(p, 'src/db.ts');
  assert.match(p.ok('submit'), /Scale: up to 50,000 orders, joined through a Map/);
  p.ok('approve', '--session', 's1');
  p.write('src/db.ts', '/** Saves a row. */\nexport const save = async (row: unknown) => row;\n\n/** Joins orders with their users. */\nexport const join = (orders: any[], users: any[]) => orders.map((order) => users.find((u) => u.id === order.user));\n');
  const out = p.ok('check');
  assert.match(out, /C1 {2}work that grows faster than the data: src\/db\.ts:5 a search through "users" for every item of a loop\. The plan says about the size: up to 50,000 orders/);
  assert.match(out, /C2 {2}not changed, although it usually changes along: src\/schema\.sql \(in 6 of the 7 commits that changed src\/db\.ts\)/);
  p.write('src/db.ts', p.read('src/db.ts').replace('/** Joins', '/** A line above. */\nexport const one = 1;\n\n/** Joins'));
  assert.match(p.ok('check'), /C1 {2}work that grows[\s\S]*src\/db\.ts:8/, 'the number stays when the code moves');
  p.ok('commit', '--message', 'feat: x', '--task', 'T1');
  p.byHand = true;
  p.write(path.join(p.run, 'review.md'), '# Review\nC1: fine\n');
  p.no(/C1|C2/, 'review', 'pass', 'good');
  p.write(path.join(p.run, 'review.md'), `# Review\n${p.shows('review')}\n## Tests and checks\nC1: a page never shows more than 20 orders, so the list is short\nC2: no column changed, so the table stays as it is\n`);
  p.ok('review', 'pass', 'good');
  p.byHand = false;
  p.ok('security', 'pass', 'good');
  const report = p.ok('finish');
  assert.match(report, /## Size\nup to 50,000 orders/);
  assert.match(report, /## Size, reach and reading[\s\S]*C2 not changed, although[^\n]*src\/schema\.sql[\s\S]*no column changed/);
  assert.doesNotMatch(report, /## Changes to tests and checks/);
});

test('a plan says how much there will be', () => {
  const p = project();
  p.ok('start', 'feature', 'x', '--session', 's1');
  p.plan();
  const file = path.join(p.run, 'plan.md');
  const text = p.read(file);
  for (const bad of ['', 'Scale: <how many>\n', 'Scale: big\n']) {
    p.write(file, text.replace(/^Scale:.*\n/m, bad));
    p.no(/needs a line "Scale:/, 'submit');
  }
  for (const good of ['**Scale:** 20 users, a plain loop\n', '- Scale: does not matter, only words change\n']) {
    p.write(file, text.replace(/^Scale:.*\n/m, good));
    p.ok('submit');
  }
});

test('work that is repeated for every item is noticed in every language, and ordinary work is not', () => {
  const at = (file, text) => repeated(file, text, new Set(text.split('\n').map((_, i) => i + 1))).map((h) => h.line);
  const hit = (file, text, line) => assert.deepEqual(at(file, text), [line], text);
  const none = (file, text) => assert.deepEqual(at(file, text), [], text);
  hit('a.ts', 'const x = orders.filter((o) => users.some((u) => u.id === o.user));\n', 1);
  hit('a.ts', 'for (const o of orders) {\n  const user = users.find((u) => u.id === o.user);\n}\n', 2);
  hit('a.ts', 'for (const id of ids) {\n  await prisma.order.update({ where: { id } });\n}\n', 2);
  hit('a.ts', 'orders.forEach(async (o) => {\n  await User.findByPk(o.user);\n});\n', 2);
  hit('a.ts', 'const all = rows.reduce((acc, r) => ({ ...acc, [r.id]: r }), {});\n', 1);
  hit('a.ts', 'while (true) {}\nfor (let i = 0; i < n; i++) {\n  queues.sort();\n}\n', 3);
  hit('a.py', 'for o in orders:\n    user = User.objects.get(id=o.user)\n', 2);
  hit('a.py', 'async def f():\n    for o in orders:\n        if o.id in seen_list:\n            pass\n', 3);
  hit('a.go', 'package a\nfunc f() {\n\tfor _, o := range orders {\n\t\trow := db.QueryRowContext(ctx, q, o.ID)\n\t}\n}\n', 4);
  hit('a.rb', 'orders.each do |o|\n  user = User.find(o.user_id)\nend\n', 2);
  hit('a.php', '<?php\nforeach ($orders as $o) {\n  if (in_array($o->id, $ids)) { }\n}\n', 3);
  hit('A.java', 'class A {\n  void f() {\n    for (Order o : orders) {\n      if (names.contains(o.name)) { }\n    }\n  }\n}\n', 4);
  hit('A.cs', 'class A {\n  void F() {\n    foreach (var o in orders) {\n      var u = users.First(x => x.Id == o.User);\n    }\n  }\n}\n', 4);
  none('a.ts', 'const byId = new Map(users.map((u) => [u.id, u]));\nfor (const o of orders) { byId.get(o.user); }\n');
  none('a.ts', 'for (const o of orders) { if (o.tags.includes("x")) { log(o); } }\n');
  none('a.ts', 'const first = users.find((u) => u.admin);\nconst sorted = users.sort();\nawait prisma.user.update({});\n');
  none('a.ts', 'for (const l of lines) {\n  const words = l.split(" ");\n  words.includes("x");\n}\n');
  none('a.ts', 'for (const l of names) { if (l.includes("users.find(")) { n++; } }\n');
  none('a.test.ts', 'for (const o of orders) { users.find((u) => u.id === o.user); }\n');
  none('scripts/seed.ts', 'for (const o of orders) { await prisma.order.create({ data: o }); }\n');
  none('a.py', 'for o in orders:\n    total += o.price\nuser = User.objects.get(id=1)\n');
  const text = 'for (const o of orders) {\n  users.find((u) => u.id === o.user);\n  users.find((u) => u.id === o.boss);\n}\n';
  assert.deepEqual(repeated('a.ts', text, new Set([3])).map((h) => h.line), [3], 'only lines that this run added');
  const started = performance.now();
  repeated('a.ts', 'for (const a of b) { c.map((d) => '.repeat(4000), new Set([1]));
  repeated('a.ts', '.reduce(((((((('.repeat(8000), new Set([1]));
  assert.ok(performance.now() - started < 15000);
});

test('hook: what a tool writes is not changed by hand, unless the plan names it', () => {
  const p = coupled();
  p.ok('start', 'feature', 'x', '--session', 's1');
  plan(p, 'src/');
  p.ok('submit');
  p.ok('approve', '--session', 's1');
  assert.equal(p.edit('src/gen/client.ts'), 'deny');
  assert.equal(p.edit('src/db.ts'), 'none');
  assert.equal(p.edit('src/gen/other.ts'), 'none');
  p.ok('reopen', 'the client changes by hand');
  plan(p, 'src/, src/gen/client.ts');
  p.ok('submit');
  p.ok('approve', '--session', 's1');
  assert.equal(p.edit('src/gen/client.ts'), 'none');
  assert.deepEqual([isWritten('# Generated by Django 4.2 on 2026-01-01\n', true), isWritten('# This file is auto-generated from the database\n', true), isWritten('# This file is auto-generated from the database\n'), isWritten('/* eslint-disable */\n// @generated by x\n', true), isWritten('const a = "DO NOT EDIT";\n', true)], [false, false, true, true, false]);
});

test('hook: agents hear of the map where there is one, and may ask it without a question to the user', () => {
  const p = shop();
  const start = () => spawnSync(process.execPath, [GUARD], { input: JSON.stringify({ hook_event_name: 'SessionStart', session_id: 's9', cwd: p.dir }), encoding: 'utf8' }).stdout;
  assert.equal(start(), '');
  p.ok('map');
  assert.match(start(), /This project has a map[\s\S]*fikr\.mjs" map find/);
  const ask = (args) => p.bash(`node "${slash(FIKR)}" map ${args}`);
  assert.equal(ask('find "refund order"'), 'allow');
  assert.equal(ask('impact src/db.ts src/orders/refund.ts'), 'allow');
  assert.equal(ask('find x && rm -rf src'), 'none');
  assert.equal(ask('find "$(cat .env)"'), 'none');
  p.ok('start', 'feature', 'x', '--session', 's1');
  assert.match(start(), /unfinished Fikr run/);
  assert.equal(ask('uses save'), 'allow');
  assert.equal(p.edit('.fikr/map/index'), 'deny');
  assert.equal(p.hook({ agent_type: 'fikr:researcher', tool_name: 'Bash', tool_input: { command: `node "${slash(FIKR)}" map` } }), 'deny');
});
