// A commit takes what the approved plan names, and nothing that happened to be in the folder. Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { project } from './project.mjs'; // first, because it sets the folder of the key
import { sealed } from '../scripts/lib.mjs';
import { listed, planned, shown, unplanned, wide } from '../scripts/scope.mjs';

const LOW = 'Risk: low, only text changes';
const state = (p) => JSON.parse(p.read(path.join(p.run, 'state.json')));
const committed = (p) => p.git('ls-tree', '-r', '--name-only', 'HEAD').split('\n');

test('a private file dropped in the folder stays out of the commits, and stays where it is', () => {
  const p = project();
  p.files = 'a.txt, src/';
  p.begin(1, LOW);
  p.write('a.txt', '1');
  p.write('payslip june.pdf', 'salary');
  p.write('src/contract.docx', 'terms'); // a planned folder does not cover it
  p.no(/new +payslip june\.pdf {2}\[often private\]\n +new +src\/contract\.docx {2}\[often private\]/, 'check');
  assert.equal(state(p).checkFails, 0);
  p.no(/often private, so a reason is not enough/, 'extra', 'payslip june.pdf', 'the work really needs this one');
  assert.match(p.ok('leave', 'payslip june.pdf', 'src/contract.docx'), /Left out of every commit.*payslip june\.pdf, src\/contract\.docx/);
  p.ok('check');
  assert.match(p.ok('commit', '--message', 'one', '--task', 'T1'), /1 file\(s\): a\.txt\n/);
  assert.deepEqual(committed(p).filter((f) => /pdf|docx/.test(f)), []);
  assert.equal(p.read('payslip june.pdf'), 'salary');
  assert.equal(p.bash('rm -rf src'), 'deny');
  p.ok('review', 'pass', 'fine');
  assert.match(p.ok('finish'), /left out of the commits, because they are not part of the work: payslip june\.pdf, src\/contract\.docx/);
});

test('a private file goes in when the plan itself names it', () => {
  const p = project();
  p.files = 'a.txt, legal/terms.pdf';
  p.begin();
  p.write('legal/terms.pdf', 'x');
  p.ok('check');
  p.ok('commit', '--message', 'one', '--task', 'T1');
  assert.ok(committed(p).includes('legal/terms.pdf'));
});

test('a change that the plan does not name needs a reason, a judgement and a place in the report', () => {
  const p = project();
  p.write('src/auth.js', 'export const a = 1;\n');
  p.write('src/pay.js', 'export const b = 1;\n');
  p.git('add', '-A'); p.git('commit', '-qm', 'x');
  p.files = 'src/pay.js';
  p.begin();
  p.write('src/pay.js', 'export const b = 2;\n');
  p.write('src/auth.js', 'export const a = 2;\n');
  p.no(/changed +src\/auth\.js/, 'check');
  p.no(/usage/, 'extra', 'src/auth.js');
  p.no(/usage/, 'extra', 'src/auth.js', 'needed');
  p.no(/did not change, or the plan covers it already/, 'extra', 'src/pay.js', 'because the fee depends on it');
  p.no(/did not change/, 'extra', '.', 'because the fee depends on it');
  p.no(/only a new file/, 'leave', 'src/auth.js');
  p.ok('extra', './src/auth.js', 'the fee depends on who is signed in');
  assert.match(p.ok('check'), /C1 +not in the plan: src\/auth\.js\. Reason given: the fee depends on who is signed in/);
  p.ok('commit', '--message', 'one', '--task', 'T1');
  p.no(/C1 +not in the plan/, 'review', 'pass', 'fine');
  p.byHand = true;
  p.write(path.join(p.run, 'review.md'), `# Round 1\n${p.shows('review')}\n## Tests and checks\nC1: right, the import moved there\n`);
  p.ok('review', 'pass', 'fine');
  p.byHand = false;
  p.ok('security', 'pass', 'held');
  const report = p.ok('finish');
  assert.match(report, /## Files that the plan did not name\n.*\n- C1 not in the plan: src\/auth\.js.*\n +right, the import moved there/);
  assert.doesNotMatch(report, /## Changes to tests and checks/);
});

test('undoing the change is enough, and a reason for a change that is gone is forgotten', () => {
  const p = project();
  p.write('src/auth.js', 'export const a = 1;\n');
  p.git('add', '-A'); p.git('commit', '-qm', 'x');
  p.files = 'a.txt';
  p.begin();
  p.write('a.txt', '1');
  p.write('src/auth.js', 'export const a = 2;\n');
  p.ok('extra', 'src', 'the fee depends on who is signed in');
  p.git('checkout', '--', 'src/auth.js');
  assert.doesNotMatch(p.ok('check'), /not in the plan/);
  fs.rmSync(path.join(p.dir, 'src/auth.js'));
  p.ok('check'); // the reason still holds for this file
  p.git('checkout', '--', 'src/auth.js');
});

test('leaving a file out cannot hide a failing test or a planned file', () => {
  const p = project();
  p.files = 'src/pay.js';
  p.begin();
  p.write('src/pay.js', 'export const b = 2;\n');
  p.write('src/pay.test.js', 'test("x", () => { expect(1).toBe(2); });\n');
  p.ok('check'); // a test comes along with its source
  p.no(/only a new file that the plan does not name/, 'leave', 'src/pay.test.js');
  p.no(/only a new file that the plan does not name/, 'leave', 'src/pay.js');
  p.write('debug.js', 'x');
  p.ok('extra', 'debug.js', 'it shows how the fee is made up');
  p.ok('leave', 'debug.js'); // changing one's mind is fine
  assert.deepEqual(state(p).extras, []);
});

test('a plan must say what it touches', () => {
  const p = project();
  p.write('src/a.js', '1'); p.write('src/b.js', '1');
  p.git('add', '-A'); p.git('commit', '-qm', 'x');
  p.ok('start', 'feature', 'x', '--session', 's1');
  for (const files of ['', 'various', 'TBD']) { p.files = files || ' '; p.plan(2); p.no(/T1, T2 must say which files it touches/, 'submit'); }
  for (const files of ['.', '**/*', 'everything']) { p.files = files; p.plan(); p.no(/T1 names the whole project/, 'submit'); }
  p.files = 'none'; p.plan();
  p.ok('submit');
  p.files = 'src/, a.txt'; p.plan();
  assert.match(p.ok('submit'), /the plan allows changes to any file in src \(2 now\)/);
});

test('in a new project only private files are stopped', () => {
  const p = project({ git: false, pkg: false });
  p.ok('start', 'new', 'x', '--session', 's1');
  p.settle('stack');
  p.ok('set-check', 'test', 'node t.cjs');
  p.files = 't.cjs';
  p.plan();
  p.ok('submit');
  p.ok('approve', '--session', 's1');
  for (const f of ['t.cjs', 'src/main.cjs', 'tsconfig.json', 'public/logo.png']) p.write(f, '');
  p.ok('check');
  p.write('cv.docx', 'me');
  p.no(/new +cv\.docx {2}\[often private\]/, 'check');
  p.ok('leave', 'cv.docx');
  p.ok('check');
});

test('a run approved before plans had to name their files goes on as it was', () => {
  const p = project();
  p.begin();
  const { planned: _, seal, ...old } = state(p);
  p.write(path.join(p.run, 'state.json'), sealed(old));
  p.write('elsewhere.txt', '1');
  p.ok('check');
});

test('paths are read from a plan in all the ways people write them', () => {
  const files = ['src/api/users.ts', 'src/index.ts', 'web/src/lib/money.ts', 'Makefile', 'docs/My File.md', 'app/(auth)/login/page.tsx', 'app/[id]/page.tsx'];
  for (const [text, want] of [
    ['src/a.ts, src/b.ts', ['src/a.ts', 'src/b.ts']], ['`src/a.ts` (new, with tests), src/b.ts', ['src/a.ts', 'src/b.ts']], ['src/a.ts (see x.ts, y.ts), src/b.ts', ['src/a.ts', 'src/b.ts']],
    ['src/a.ts and src/b.ts', ['src/a.ts', 'src/b.ts']], ['new src/a.ts; edit src/b.ts', ['src/a.ts', 'src/b.ts']], ['src/{a,b}.ts', ['src/a.ts', 'src/b.ts']], ['rename `src/a.ts` to `src/b.ts`', ['src/a.ts', 'src/b.ts']],
    ['src/**', ['src']], ['src/components/*.tsx', ['src/components/*.tsx']], ['app/(auth)/login/page.tsx, app/[id]/page.tsx', ['app/(auth)/login/page.tsx', 'app/[id]/page.tsx']],
    ['docs/My File.md', ['docs/My File.md']], ['- src/a.ts: add the route', ['src/a.ts']], ['- **src/a.ts** - the route', ['src/a.ts']], ['Makefile, justfile, LICENSE', ['Makefile', 'justfile', 'LICENSE']],
    ['money.ts', ['money.ts', 'web/src/lib/money.ts']], ['src\\api\\users.ts', ['src/api/users.ts']], ['C:\\dev\\shop\\src\\a.ts', ['src/a.ts']], ['./src/a.ts.', ['src/a.ts']], ['src/\\_\\_init\\_\\_.py', ['src/__init__.py']],
    ['../other/x.ts', []], ['various files as needed', []], ['src/a.ts, etc.', ['src/a.ts']], ['.', ['']], ['*', ['']], ['all files', ['']],
  ]) assert.deepEqual(listed(text, files, 'C:\\dev\\shop'), want, text);
  const plan = '### T1: One\nFiles: src/a.ts,\n  src/b.ts\nWork: change src/zzz.ts\nDone when: x\n\n### T2: Two\n**Files:**\n\n- `src/c.ts`\n- src/d.ts: the thing\n\n**Work:** y\n### T3: Three\nWork: a\n### T4: Four\nFiles: none\n### T5: Five\nNew files: src/e.ts\nTest files: test/e.test.ts\n## Verification\nCheck files: jest.config.js\n';
  assert.deepEqual(planned(plan, files, '/x'), { paths: ['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/d.ts', 'src/e.ts', 'test/e.test.ts'], silent: ['T3'], broad: [] });
  const start = Date.now();
  for (const odd of ['a '.repeat(20000), '{'.repeat(20000), '{a,'.repeat(5000), '`'.repeat(20000), ' ('.repeat(20000), '**'.repeat(20000)]) listed(odd, files, '/x');
  assert.ok(Date.now() - start < 8000);
});

test('what naturally comes along needs no reason, and the rest does', () => {
  const odd = (paths, ...changes) => unplanned(changes.map((c) => ({ status: c[1] === ' ' ? c[0] : 'M', file: c[1] === ' ' ? c.slice(2) : c })), { paths }).map((c) => c.file);
  assert.deepEqual(odd(['src/Button.tsx'], 'src/Button.tsx', 'A src/Button.module.css', 'A src/Button.stories.tsx', 'A src/Button.test.tsx', 'A tests/button.spec.ts', 'src/__snapshots__/Button.snap', 'README.md', 'CHANGELOG.md', '.gitignore'), []);
  assert.deepEqual(odd(['package.json'], 'package.json', 'package-lock.json'), []);
  assert.deepEqual(odd(['src/a.ts'], 'src/a.ts', 'package-lock.json'), ['package-lock.json']);
  assert.deepEqual(odd(['prisma/schema.prisma'], 'prisma/schema.prisma', 'A prisma/migrations/1_x/migration.sql'), []);
  assert.deepEqual(odd(['locales/en/web.json'], 'locales/en/web.json', 'locales/de/web.json', 'locales/fr/web.json'), []);
  assert.deepEqual(odd(['src/pay.py'], 'src/pay.py', 'A src/__init__.py'), []);
  assert.deepEqual(odd(['src/a.ts'], 'src/a.ts', 'package.json', 'src/b.ts', 'A SUMMARY.md', 'CLAUDE.md', '.github/workflows/ci.yml', 'D src/old.ts', 'A shot.png', 'A public/hero.jpg'), ['package.json', 'src/b.ts', 'SUMMARY.md', 'CLAUDE.md', '.github/workflows/ci.yml', 'src/old.ts', 'shot.png', 'public/hero.jpg']);
  assert.deepEqual(odd(['src/api/*.ts', 'packages/*/lib'], 'src/api/a.ts', 'src/api/deep/b.ts', 'packages/x/lib/c.ts'), ['src/api/deep/b.ts']);
  assert.deepEqual(odd(['SRC/App.tsx'], 'src/app.tsx'), []); // Windows does not tell them apart
  assert.deepEqual(odd(['src'], 'src2/a.ts'), ['src2/a.ts']);
  const secret = (paths, file) => unplanned([{ status: 'A', file }], { paths }).map((c) => c.secret);
  assert.deepEqual(secret(['docs'], 'docs/bank.xlsx'), [true]);
  assert.deepEqual(secret(['docs/*.xlsx'], 'docs/bank.xlsx'), []);
  assert.deepEqual(secret(['tests'], 'tests/fixtures/invoice.pdf'), []);
  assert.deepEqual(wide(['src', 'src/a.ts', 'lib/*.ts'], ['src/a.ts', 'src/b.ts', 'lib/c.ts']), [{ path: 'src', count: 2 }, { path: 'lib/*.ts', count: 1 }]);
  const many = Array.from({ length: 900 }, (_, i) => ({ status: 'A', file: `node_modules/x/${i}.js` }));
  const start = Date.now();
  const pile = Array.from({ length: 20000 }, (_, i) => ({ status: 'A', file: `dist/p${i % 900}/f${i}.js` }));
  assert.equal(unplanned([...pile, { status: 'M', file: 'src/a.ts' }], { paths: ['src/a.ts', '**/**/**/**/x.ts'] }).length, 20000);
  assert.ok(Date.now() - start < 8000);
  assert.deepEqual(shown([...many, { status: 'D', file: 'b.js' }]), ['new      node_modules/ (900 files)', 'deleted  b.js']);
});
