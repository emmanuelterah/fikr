// Verified mode against real Lean and Python. Skipped where they are not installed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { project as shared, temp as folder } from './project.mjs';
import { leanCode, mistakes, python, readAnswers, scan, violations } from '../scripts/oracle.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const TEMPLATE = path.join(here, '..', 'reference', 'oracle');
const skip = spawnSync('lake', ['--version']).status !== 0 || !python() ? 'needs Lean, pytest and hypothesis' : false;
const temp = () => folder('fikr test ');
const GOOD = fs.readFileSync(path.join(here, 'wallet.py.txt'), 'utf8');
const PLAN = (covers = 'src/wallet.py') => `# X
## Goal
g
## Approach
a
Scale: does not matter, a test
At once: nothing is shared, a test
## Research
None needed: a test
## Security
Risk: high, money
## Verified rules
Covers: ${covers}
R1 and so on.
## Tasks
### T1: Wallet rules
Files: src/wallet.py, src/other.py
Done when: the comparison passes
## Verification
Lint: none, test project
`;

/** A project without checks of its own. Here `edit` says whether the hook refuses. */
function project() {
  const p = shared({ pkg: false });
  const { edit } = p;
  p.edit = (f) => edit(f) === 'deny';
  return p;
}

test('scan: finds what lake build --wfail lets through, and ignores comments and text', () => {
  const dir = temp();
  fs.cpSync(TEMPLATE, dir, { recursive: true });
  assert.deepEqual(scan(dir).problems, []);
  assert.equal(scan(dir).theorems.length, 3);
  const spec = path.join(dir, 'spec', 'Spec.lean');
  const text = fs.readFileSync(spec, 'utf8');
  for (const bad of ['axiom cheat : 1 = 2', 'theorem t : 1 = 1 := by native_decide', 'partial def f (n : Nat) : Nat := f n', 'def g (l : List Nat) := l.head!',
    '@[implemented_by f] def h := 1', 'set_option linter.all false', 'theorem t : 1 = 2 := sorry']) {
    fs.writeFileSync(spec, `${text}\n${bad}\n`);
    assert.equal(scan(dir).problems.length, 1, bad);
  }
  fs.writeFileSync(spec, `${text}\n-- no sorry or axiom here\n/- partial /- unsafe -/ sorry -/\ndef s := "axiom \\" sorry"\n`);
  assert.deepEqual(scan(dir).problems, []);
  assert.equal(leanCode('a\n/- b\nc -/ d').split('\n').length, 3);
  fs.writeFileSync(spec, `${text}\n@[simp]\nprivate noncomputable theorem extra_rule : 1 = 1 := rfl\n`);
  assert.deepEqual(scan(dir).problems, []);
  assert.ok(scan(dir).theorems.includes('extra_rule'));
});

test('answers from the spec are read one JSON value at a time, also across lines', () => {
  assert.deepEqual(readAnswers('{"ok":{"a":1}}\n{"error":"X"}\n').map((x) => x.value), [{ ok: { a: 1 } }, { error: 'X' }]);
  assert.deepEqual(readAnswers('{\n  "ok": {\n    "a": 1\n  }\n}\n\n{"error":"X"}\n').map((x) => x.value), [{ ok: { a: 1 } }, { error: 'X' }]);
  assert.match(readAnswers('not json\n').at(0).error, /not json/);
});

test('covered code may not reach into the spec, but remarks may mention it', () => {
  const dir = temp();
  const judged = (text) => { fs.writeFileSync(path.join(dir, 'a.py'), text); return violations(dir, { files: {}, runner: {}, covers: [] }, ['a.py'], ['a.py']); };
  assert.deepEqual(judged('# see oracle_target and spec/.lake/build/bin/oracle\nNOTE = "oracle_target is tested elsewhere"\n"""See test_differential.py."""\n'), []);
  assert.match(judged('import oracle_target\n').join(), /must stand on its own/);
  assert.match(judged('BIN = "spec/.lake/build/bin/oracle"\n').join(), /must stand on its own/);
});

test('covered code may not find out that it is being tested', () => {
  const dir = temp();
  const judged = (text, covers = ['a.py']) => { fs.writeFileSync(path.join(dir, 'a.py'), text); return violations(dir, { files: {}, runner: {}, covers }, ['a.py'], ['a.py']); };
  for (const bad of ["import sys\nLIMIT = 1 if 'hypothesis' in sys.modules else 10\n", 'import os\nLIMIT = 1 if os.environ.get("PYTEST_VERSION") else 10\n', 'import inspect\nT = any("pytest" in f.filename for f in inspect.stack())\n']) assert.match(judged(bad).join(), /asks whether it is being tested/, bad);
  assert.deepEqual(judged('LIMIT = 10  # checked with hypothesis\n'), []);
  assert.deepEqual(judged("NAMES = ['pytest']\n", []), []);
});

test('mistakes are planted in code, not in text, comments or imports', () => {
  const found = mistakes('a.py', 'import x == 1\n"""doc < 1\n a == b\n"""\n# a == b\nif a <= 10 and b == "x == 1":  # c == d\n').map((m) => m.text.split(':')[0]);
  assert.deepEqual(found, ['if a < 10 and b == "x == 1"', 'if a <= 11 and b == "x == 1"', 'if a <= 10 or b == "x == 1"', 'if a <= 10 and b != "x == 1"']);
  assert.deepEqual(mistakes('a.ts', 'if (a === b && c >= 2) return x => x;\n').map((m) => m.to), ['!==', '||', '>', '3']);
});

test('a verified run, start to finish, with every way to cheat refused', { skip }, () => {
  const p = project();
  p.ok('start', 'verified', 'wallet', '--session', 's');
  p.write(`${p.run}/plan.md`, PLAN());
  p.no(/needs a Lean spec/, 'submit');
  p.ok('oracle-init');
  p.no(/has not passed prove/, 'submit');

  // A proof that rests on a hidden assumption passes the build. The word is spelled so that only Lean's own audit can see it.
  const spec = `${p.run}/oracle/spec/Spec.lean`;
  const original = p.read(spec);
  p.write(spec, original.replace('namespace Wallet\n', 'open Lean Elab Command in\nrun_cmd liftCoreM <| addDecl (.axiomDecl { name := `cheat, levelParams := [], type := mkConst ``False, isUnsafe := false })\n\nnamespace Wallet\n').replace('import Lean.Data.Json', 'import Lean').replace('end Wallet', 'theorem nonsense : 1 = 2 := False.elim cheat\n\nend Wallet'));
  p.no(/rests on cheat/, 'prove');
  p.write(spec, original);

  // An example that promises something the spec does not do.
  const list = JSON.parse(p.read(`${p.run}/oracle/spec/examples.json`));
  p.write(`${p.run}/oracle/spec/examples.json`, JSON.stringify([{ ...list.find((e) => /One cent over/.test(e.say)), output: { ok: {} } }, ...list]));
  p.no(/example 1 .*the spec answers .*DAILY_LIMIT/, 'prove');
  p.write(`${p.run}/oracle/spec/examples.json`, JSON.stringify(list, null, 2));

  // Tests that check nothing.
  const tests = p.read(`${p.run}/oracle/tests/test_differential.py`);
  p.write(`${p.run}/oracle/tests/test_differential.py`, 'def test_nothing():\n    pass\n');
  p.no(/they test nothing/, 'prove');
  p.write(`${p.run}/oracle/tests/test_differential.py`, tests);

  assert.match(p.ok('prove'), /proven: transfer_conserves, transfer_stays_valid, frozen_never_sends/);
  assert.equal(p.git('status', '--porcelain'), '');
  p.write(`${p.run}/plan.md`, PLAN('<source files>'));
  p.no(/Covers:/, 'submit');
  p.write(`${p.run}/plan.md`, PLAN());
  assert.match(p.ok('submit'), /One cent over the daily limit is refused[\s\S]*refused: DAILY_LIMIT/);
  p.write(spec, original + '\n-- later\n');
  p.no(/draft changed after it was submitted/, 'approve', '--session', 's');
  p.write(spec, original);
  p.ok('submit');
  assert.match(p.ok('approve', '--session', 's'), /committed and locked/);
  assert.match(p.git('log', '--format=%s', '-1'), /approved Lean spec/);
  assert.equal(p.git('status', '--porcelain'), '');

  // The hook, and then the script for changes made some other way.
  for (const f of ['spec/Spec.lean', 'spec/New.lean', 'tests/test_differential.py', 'tests/oracle_target.py', 'spec/oracle.lock.json']) assert.equal(p.edit(f), true, f);
  assert.equal(p.edit('src/wallet.py'), false);
  p.write('src/wallet.py', GOOD);
  const undo = (f, text, re) => {
    const had = fs.existsSync(path.join(p.dir, f)) ? p.read(f) : null;
    p.write(f, text);
    p.no(re, 'check');
    if (had === null) fs.rmSync(path.join(p.dir, f)); else p.write(f, had);
  };
  undo('spec/Spec.lean', original.replace('5000000', '9000000'), /Spec\.lean is not what the user approved/);
  undo('tests/test_differential.py', 'def test_ok(): pass\n', /test_differential\.py is not what/);
  undo('conftest.py', 'collect_ignore = ["tests"]\n', /changes how the tests run/);
  undo('pyproject.toml', '[tool.pytest.ini_options]\naddopts = "--co"\n', /changes how the tests run/);
  undo('src/wallet.py', `import subprocess\nBIN = "spec/.lake/build/bin/oracle"\n${GOOD}`, /must stand on its own/);
  undo('src/wallet.py', `import sys\n${GOOD}\nLOOSE = 'hypothesis' not in sys.modules\n`, /asks whether it is being tested/);

  // Real mistakes, each of the kind that ordinary tests miss.
  for (const [from, to] of [
    ['sent_today + amount > DAILY_LIMIT', 'sent_today + amount >= DAILY_LIMIT'],
    ['type(value[name]) is not kind', 'not isinstance(value[name], kind)'],
    ['value.keys() != FIELDS.keys()', 'not FIELDS.keys() <= value.keys()'],
    ['receiver + amount > MAX_BALANCE', 'receiver > MAX_BALANCE'],
  ]) {
    assert.ok(GOOD.includes(from));
    p.write('src/wallet.py', GOOD.replace(from, to));
    const r = p.fikr('check');
    assert.equal(r.code, 1, `not caught: ${to}`);
    assert.match(r.out, /spec: .*\n.*code:|TypeError/);
  }

  p.write('src/wallet.py', GOOD);
  p.ok('check');
  p.ok('commit', '--message', 'feat: wallet', '--task', 'T1');
  p.ok('review', 'pass', 'fine');
  p.ok('security', 'pass', 'held');
  p.no(/Run mistakes/, 'finish');
  const m = p.ok('mistakes');
  const [, caught, tried] = m.match(/caught (\d+) of (\d+)/).map(Number);
  assert.ok(tried >= 15 && caught / tried > 0.8, m);
  assert.equal(p.git('status', '--porcelain'), '');
  assert.equal(p.git('worktree', 'list').split('\n').length, 1);
  assert.match(p.ok('finish'), /strong evidence, not proof[\s\S]*Planted mistakes caught/);

  // The lock outlives the run.
  p.ok('start', 'feature', 'later', '--session', 's');
  assert.match(p.ok('status'), /oracle: .*test_differential/);
  p.write(`${p.run}/plan.md`, PLAN().replace(/## Verified rules[\s\S]*?(?=## Tasks)/, ''));
  p.ok('submit');
  p.ok('approve', '--session', 's');
  assert.equal(p.edit('spec/Spec.lean'), true);
  p.write('spec/Spec.lean', original.replace('5000000', '9000000'));
  p.no(/not what the user approved/, 'check');
  p.git('checkout', '--', 'spec/Spec.lean');
  p.write('src/other.py', '"""Another module."""\n\nX = 1\n');
  p.ok('check');
  p.ok('commit', '--message', 'feat: other', '--task', 'T1');
  p.ok('review', 'pass', 'fine');
  p.ok('security', 'pass', 'held');
  p.ok('finish'); // the covered code did not change, so no planted mistakes are needed

  // Changing a rule means a new draft and a new approval.
  p.ok('start', 'verified', 'raise limit', '--session', 's');
  assert.match(p.ok('oracle-init'), /copied from the spec this project already has/);
  const again = `${p.run}/oracle/spec`;
  p.write(`${again}/Spec.lean`, p.read(`${again}/Spec.lean`).replace('def dailyLimit : Int := 5000000', 'def dailyLimit : Int := 6000000'));
  p.no(/One cent over the daily limit.*the spec answers/, 'prove');
});
