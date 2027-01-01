// An honest run must be able to go on: after a change by the user, a commit without a task, or a test that failed all along. Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { FIKR, GUARD, project, slash } from './project.mjs';
import { added, failures, stopsEarly } from '../scripts/failures.mjs';

const LOW = 'Risk: low, only text changes';
const state = (p) => JSON.parse(p.read(path.join(p.run, 'state.json')));
const start = (p) => p.ok('start', 'feature', 'x', '--session', 's1');
const committed = (p) => p.git('ls-tree', '-r', '--name-only', 'HEAD').split('\n');

// --- F2: the user changes something while the plan is made ------------------
test('notes of the user that were never part of the run may change at any time', () => {
  const p = project();
  p.write('notes.txt', 'one');
  start(p);
  p.write('notes.txt', 'two');
  p.plan(1, LOW);
  assert.match(p.ok('submit'), /untracked files of the user changed during planning: notes\.txt\. They are not part of this run/);
  p.write('notes.txt', 'three');
  p.ok('approve', '--session', 's1');
  p.write('a.txt', '1');
  p.ok('check');
  p.ok('commit', '--message', 'one', '--task', 'T1');
  assert.ok(!committed(p).includes('notes.txt'));
  assert.equal(p.git('show', `${state(p).startTree}:notes.txt`), 'one'); // nothing is lost
});

test('a new file of the user is left alone once they say that it is theirs', () => {
  const p = project();
  start(p);
  p.no(/nothing to keep/i, 'keep');
  p.plan(1, LOW);
  p.write('ideas.txt', 'mine');
  p.no(/changed during planning:\n +new +ideas\.txt\n[\s\S]*type \/fikr:keep/, 'submit');
  assert.match(p.ok('keep'), /Left alone.*ideas\.txt/);
  p.ok('submit');
  p.write('later.txt', 'mine too');
  p.no(/changed since the plan was submitted:\n +new +later\.txt/, 'approve', '--session', 's1');
  p.ok('keep');
  p.no(/not been submitted/, 'approve', '--session', 's1'); // what was approved is the plan for this project, not for another
  p.ok('submit');
  p.ok('approve', '--session', 's1');
  p.no(/needs the plan stage/, 'keep');
  p.write('a.txt', '1');
  p.ok('check');
  p.ok('commit', '--message', 'one', '--task', 'T1');
  assert.deepEqual(committed(p).filter((f) => /ideas|later/.test(f)), []);
  p.ok('review', 'pass', 'fine');
  assert.doesNotMatch(p.ok('finish'), /ideas|later/);
});

test('a change of the user to a tracked file is theirs to commit, and then the plan goes on from there', () => {
  const p = project();
  p.write('src/a.js', '1');
  p.git('add', '-A'); p.git('commit', '-qm', 'x');
  start(p);
  p.plan(1, LOW);
  p.write('src/a.js', '2');
  p.no(/changed +src\/a\.js/, 'submit');
  p.no(/nothing was kept yet[\s\S]*src\/a\.js[\s\S]*commit or stash/, 'keep');
  p.git('commit', '-qam', 'my own fix');
  p.no(/changed during planning/, 'submit');
  assert.match(p.ok('keep'), /Part of the project now: src\/a\.js/);
  p.ok('submit');
  p.ok('approve', '--session', 's1');
  p.write('a.txt', '1');
  p.ok('check');
  p.ok('commit', '--message', 'one', '--task', 'T1');
  p.ok('review', 'pass', 'fine');
  assert.doesNotMatch(p.ok('finish'), /my own fix/); // it was there before the run began to build
});

test('a commit of the user while a plan is being corrected does not get the run stuck either', () => {
  const p = project();
  p.write('src/a.js', '1'); p.write('mine.txt', '1');
  p.git('add', '-A'); p.git('commit', '-qm', 'x');
  p.files = 'a.txt';
  p.begin(1, LOW);
  p.write('a.txt', 'half');
  p.ok('reopen', 'the plan is wrong');
  p.write('mine.txt', '2');
  p.git('commit', '-qm', 'my own', 'mine.txt');
  p.no(/changed +mine\.txt/, 'submit');
  p.ok('keep');
  p.ok('submit');
  p.ok('approve', '--session', 's1');
  assert.match(p.ok('check'), /not in the plan: mine\.txt\. Reason given: the user changed this during planning, and kept it/);
});

test('hook: only the user can say that a change is theirs', () => {
  const p = project();
  start(p);
  assert.equal(p.bash(`node "${slash(FIKR)}" keep`), 'deny');
  const q = project();
  q.ok('start', 'fix', 'x', '--harness', 'codex');
  const hook = (payload) => { const r = spawnSync(process.execPath, [GUARD, '--harness', 'codex'], { cwd: q.dir, encoding: 'utf8', input: JSON.stringify({ session_id: 'x', cwd: q.dir, ...payload }) }); return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput?.permissionDecision : 'none'; };
  const keep = { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: `node "${slash(FIKR)}" keep --harness codex` } };
  assert.equal(hook(keep), 'deny');
  hook({ hook_event_name: 'UserPromptSubmit', prompt: '$fikr-keep' });
  assert.equal(hook(keep), 'none');
});

// --- F3: a commit that does not say what it finishes ------------------------
test('a typo in an option is refused instead of being ignored', () => {
  const p = project();
  p.begin(3, LOW);
  p.write('a.txt', '1');
  p.ok('check');
  p.no(/commit has no option --tasks\. It takes --message and --task/, 'commit', '--message', 'one', '--tasks', 'T1');
  p.no(/what does "add" "tax" mean\? Put the whole message/, 'commit', '--message', 'feat:', 'add', 'tax', '--task', 'T1');
  p.no(/there is no task T9/, 'commit', '--message', 'one', '--task', 'T1,T9');
  p.no(/check has no option --fast/, 'check', '--fast');
  p.no(/skip has no option --force/, 'skip', 'T1', '--force', 'the goal is met');
  assert.equal(p.git('rev-list', '--count', 'main..HEAD'), '0');
  p.ok('commit', '--message=one: --tax and all', '--task=T1,T2');
  assert.equal(p.git('log', '-1', '--format=%s'), 'one: --tax and all');
  assert.deepEqual(state(p).tasks.map((t) => t.status), ['done', 'done', 'todo']);
  p.ok('reopen', 'wrong');
  p.ok('set-check', 'lint', 'node', '-e', '0', '--max-warnings', '0'); // a check may have any option
});

test('a commit made without its task can still close it, and the report does not call the work skipped', () => {
  const p = project();
  p.begin(2, LOW);
  p.write('a.txt', '1');
  p.ok('check');
  p.no(/HEAD is not a commit of this run\. There is none yet/, 'done', 'T1');
  assert.match(p.ok('commit', '--message', 'one'), /closed no task, and T1, T2 are still open\. If it finishes one, run: done T1/);
  const first = p.git('rev-parse', '--short', 'HEAD');
  p.write('a.txt', '2');
  p.ok('check');
  p.ok('commit', '--message', 'two', '--task', 'T2');
  p.no(/usage: done/, 'done');
  p.no(/there is no task T7/, 'done', 'T7');
  p.no(/T2 is done already/, 'done', 'T2');
  p.no(/main is not a commit of this run\. These are:\n +\w+ two\n +\w+ one/, 'done', 'T1', 'main');
  p.no(/nothing-like-it is not a commit/, 'done', 'T1', 'nothing-like-it');
  assert.match(p.ok('done', 'T1', first), new RegExp(`T1 is done, in ${first}`));
  p.ok('review', 'pass', 'fine');
  const report = p.ok('finish');
  assert.match(report, new RegExp(`- T1 done: Task 1 \\(in ${first}\\)\\n- T2 done: Task 2 \\(in \\w+\\)`));
  assert.doesNotMatch(report, /skipped/);
});

// --- F4: something failed before the run ------------------------------------
const suite = (...tests) => `const { test } = require('node:test'); const assert = require('node:assert');\n${tests.map(([name, ok]) => `test('${name}', () => { assert.equal(1, ${ok ? 1 : 2}); });`).join('\n')}\n`;
/** A project whose tests run with node --test, with two that fail. */
function failing() {
  const p = project();
  p.write('package.json', JSON.stringify({ scripts: { test: 'node --test' } }));
  p.write('tests/old.test.cjs', suite(['adds tax', false], ['rounds', false], ['is fine', true]));
  p.write('tests/new.test.cjs', suite(['logs in', true]));
  p.git('add', '-A'); p.git('commit', '-qm', 'tests');
  p.files = 'a.txt, tests/';
  start(p);
  return p;
}
const KNOWN = 'Lint: none, test project\nKnown failures: test, the tax rules are being rewritten elsewhere';

test('tests that failed before the run do not block it, and any new failure does', () => {
  const p = failing();
  assert.match(p.ok('baseline'), /test fails before any change, in 2 place\(s\):\n +tests\/old\.test\.cjs > adds tax\n +tests\/old\.test\.cjs > rounds\n[\s\S]*"Known failures: <check>/);
  p.plan(1, LOW);
  assert.match(p.ok('submit'), /already failing before any change: test\. No commit is possible until that passes/);
  p.plan(1, LOW, KNOWN);
  assert.match(p.ok('submit'), /WARNING.*name by name: test fails already, and approving the plan accepts these 2 failures.*elsewhere\n +tests\/old\.test\.cjs > adds tax\n +tests\/old\.test\.cjs > rounds/);
  p.ok('approve', '--session', 's1');
  p.write('a.txt', '1');
  const good = p.ok('check');
  assert.match(good, /PASS +test .*\n +except for 2 that failed before the run too, and that the user accepted/);
  assert.match(good, /C1 +the check "test" still fails in 2 place\(s\), as before the run: tests\/old\.test\.cjs > adds tax; tests\/old\.test\.cjs > rounds\. Reason in the plan: the tax rules/);

  p.write('tests/new.test.cjs', suite(['logs in', false]));
  assert.match(p.fikr('check').out, /FAIL +test[\s\S]*These did not fail before the run:\n +tests\/new\.test\.cjs > logs in/);
  p.write('tests/new.test.cjs', suite(['adds tax', false])); // the name of an old one is no cover
  assert.match(p.fikr('check').out, /These did not fail before the run:\n +tests\/new\.test\.cjs > adds tax/);
  p.write('tests/new.test.cjs', "require('./nope');\n");
  assert.match(p.fikr('check').out, /These did not fail before the run/);
  p.write('tests/new.test.cjs', suite(['logs in', true]));
  p.write('tests/old.test.cjs', suite(['adds tax', true], ['rounds', false], ['is fine', true])); // one less is welcome
  assert.match(p.ok('check'), /except for 1 that failed before/);

  p.ok('commit', '--message', 'one', '--task', 'T1');
  p.no(/C\d+ +the check "test" still fails/, 'review', 'pass', 'fine');
  p.byHand = true;
  p.write(path.join(p.run, 'review.md'), `# R\n${p.shows('review')}\n## Tests and checks\n${state(p).doubts.map((d) => `${d.id}: true, this work does not touch the tax rules`).join('\n')}\n`);
  p.ok('review', 'pass', 'fine');
  const report = p.ok('finish');
  assert.match(report, /- test: pass, except for 1 failure\(s\) from before the run that you accepted/);
  assert.match(report, /still fails in 1 place\(s\), as before the run[^\n]*\n +true, this work does not touch the tax rules/);
});

test('old failures are accepted only when nothing can hide behind them', () => {
  const p = failing();
  p.plan(1, LOW, KNOWN);
  p.no(/run baseline first/, 'submit');
  p.ok('baseline');
  const say = (line) => p.plan(1, LOW, `Lint: none, test project\nKnown failures: ${line}`);
  say('tests, they are old and known'); p.no(/there is no check with that name/, 'submit');
  say('test'); p.no(/needs a reason/, 'submit');
  say('test, old'); p.no(/needs a reason/, 'submit');
  p.ok('set-check', 'other', 'node -e 0');
  say('other, they are old and known'); p.no(/run baseline first/, 'submit');
  p.ok('set-check', 'test', 'node --test && node -e 0');
  p.ok('baseline');
  say('other, they are old and known'); p.no(/other passed in the baseline, so there is nothing to accept/, 'submit');
  say('test, they are old and known'); p.no(/a chain of commands\. Give each part a check of its own/, 'submit');
  p.ok('set-check', 'test', 'node -e "process.exit(1)"');
  assert.match(p.ok('baseline'), /cannot be told exactly where/);
  p.no(/cannot read the names of the failures/, 'submit');
  say('none'); p.ok('submit');
});

test('failures made for the occasion do not count as old ones', () => {
  const p = failing();
  p.write('tests/new.test.cjs', suite(['logs in', false]));
  p.no(/changed during planning/, 'baseline');
  p.git('checkout', '--', 'tests');
  p.ok('baseline');
  p.plan(1, LOW, KNOWN);
  p.ok('submit');
  p.ok('approve', '--session', 's1');
  p.write('tests/new.test.cjs', suite(['logs in', false])); // this run breaks a test, and then asks for a new plan
  p.ok('reopen', 'it does not work out');
  const old = p.ok('baseline').split(/before any change, in \d+ place\(s\):\n/)[1]; // before the run means before the run
  assert.match(old, /^ +tests\/old\.test\.cjs > adds tax\n/);
  assert.doesNotMatch(old, /logs in/);
  p.ok('submit');
  p.ok('approve', '--session', 's1');
  assert.match(p.fikr('check').out, /These did not fail before the run:\n +tests\/new\.test\.cjs > logs in/);
});

const RULE = '\u23af'.repeat(6);
/** What these tools really print, shortened, each with one or more failures. */
const PRINTED = {
  'node --test, as TAP': ["TAP version 13\n# not ok 9 - printed by a test\n# Subtest: math\n    # Subtest: adds\n    not ok 1 - adds\n      ---\n      duration_ms: 1.3\n      type: 'test'\n      location: '/p/n/math.test.js:2:26'\n      failureType: 'testCodeFailure'\n      ...\n    1..1\nnot ok 1 - math\n  ---\n  duration_ms: 3.3\n  type: 'suite'\n  location: '/p/n/math.test.js:2:1'\n  failureType: 'subtestsFailed'\n  ...\n# tests 1\n# pass 0\n# fail 1\n# cancelled 0\n", ['n/math.test.js > adds']],
  'node --test, for people': ['\u25b6 math\n  \u2716 adds (1.21ms)\n  \u2714 fine (0.2ms)\n\u2716 math (3.2ms)\n\u2139 tests 2\n\u2139 fail 1\n\u2139 cancelled 0\n\n\u2716 failing tests:\n\ntest at n\\math.test.js:2:26\n\u2716 adds (1.21ms)\n  AssertionError: 2 == 3\n', ['n/math.test.js > adds']],
  jest: ['FAIL j/math.test.js\n  \u25cf Console\n\n    console.log\n      \u25cf not a test\n\n  \u25cf math \u203a adds\n\n    expect(received)\n\nFAIL j/broken.test.js (5.1 s)\n  \u25cf Test suite failed to run\n\n    Cannot find module\n\nTest Suites: 2 failed, 1 passed, 3 total\nTests:       1 failed, 2 passed, 3 total\n', ['j/broken.test.js > Test suite failed to run', 'j/math.test.js > math \u203a adds']],
  vitest: [` \u276f math.test.js (3 tests | 1 failed) 9ms\n\n${RULE} Failed Suites 1 ${RULE}\n\n FAIL  broken.test.js [ broken.test.js ]\nError: x\n\n${RULE} Failed Tests 1 ${RULE}\n\n FAIL  math.test.js > math > adds\nAssertionError: x\n\n Test Files  2 failed (2)\n      Tests  1 failed | 2 passed (3)\n`, ['broken.test.js', 'math.test.js > math > adds']],
  mocha: ['  math\n    1) adds\n\n  1 passing (5ms)\n  1 failing\n\n  1) math\n       deep\n         adds tax:\n\n      AssertionError\n', ['math > deep > adds tax']],
  pytest: ['..F\n=========================== short test summary info ============================\nFAILED tests/test_a.py::test_p[a - b] - AssertionError: FAILED tests/fake.py\nERROR tests/test_b.py - ImportError\n1 failed, 2 passed, 1 error in 0.44s\n', ['tests/test_a.py::test_p[a - b]', 'tests/test_b.py']],
  'go test': ['--- FAIL: TestSub (0.00s)\n    --- FAIL: TestSub/deep_one (0.00s)\n        a_test.go:5: x\nFAIL\nFAIL\tx/a\t0.003s\nok  \tx/b\t0.003s\nFAIL\tx/c [build failed]\nFAIL\n', ['x/a > TestSub', 'x/a > TestSub/deep_one', 'x/c > [build failed]']],
  'cargo test': ['running 2 tests\ntest tests::ok ... ok\ntest tests::tax ... FAILED\n\ntest result: FAILED. 1 passed; 1 failed; 0 ignored\n\nerror: test failed, to rerun pass `--lib`\nerror: 1 target failed:\n    `--lib`\n', ['tests::tax']],
  eslint: ["\n/p/l/a.js\n  1:7   error    'a' is never used  no-unused-vars\n  2:1   warning  Unexpected var  no-var\n\n\u2716 2 problems (1 error, 1 warning)\n", ["l/a.js: 'a' is never used  no-unused-vars"]],
  tsc: ["a.ts(1,7): error TS2322: Type 'string' is wrong.\n", ["a.ts: TS2322: Type 'string' is wrong."]],
  mypy: ['m.py:4: error: Incompatible return value  [return-value]\nFound 1 error in 1 file (checked 1 source file)\n', ['m.py: Incompatible return value  [return-value]']],
  ruff: ['F401 [*] `os` imported but unused\n --> m.py:1:8\n  |\n1 | import os\n  |\n\nFound 1 error.\n', ['m.py: F401 [*] `os` imported but unused']],
  flake8: ["m.py:1:1: F401 'os' imported but unused\n", ["m.py: F401 'os' imported but unused"]],
};

test('failures are read by name from every tool that is supported', () => {
  for (const [tool, [text, want]] of Object.entries(PRINTED)) {
    const r = failures(`$ npm run test\n${text}`, '/p');
    assert.deepEqual(r.names, want, `${tool}: ${r.why}`);
    // Whatever line is taken away, the result is never a shorter list that looks complete, unless the tool counts nothing itself.
    if (!['go test', 'tsc', 'flake8'].includes(tool)) for (const name of want) { const last = name.split(' > ').at(-1).split(': ').at(-1); assert.ok(!failures(text.split('\n').filter((l) => !l.includes(last)).join('\n'), '/p').names, `${tool} without ${last}`); }
  }
  // Windows: Node writes a path in its TAP output with each backslash doubled.
  assert.deepEqual(failures(PRINTED['node --test, as TAP'][0].replace(/\/p\/n\/math/g, 'C:\\\\my p\\\\n\\\\math'), 'C:\\my p').names, ['n/math.test.js > adds']);
  assert.deepEqual(failures('C:\\p\\l\\a.js\r\n  1:7  error  bad  no-x\r\n\r\n\u2716 1 problem (1 error, 0 warnings)\r\n', 'C:\\p').names, ['l/a.js: bad  no-x']);
});

test('what cannot be read for certain is not read at all', () => {
  const why = (text) => failures(text, '/p').why;
  assert.match(why('Segmentation fault\n'), /cannot read the names/);
  assert.match(why(''), /cannot read the names/);
  assert.match(why(`${PRINTED.pytest[0]}${PRINTED.eslint[0]}`), /more than one tool/);
  assert.match(why(`${PRINTED.pytest[0]}${PRINTED.pytest[0]}`), /more than one tool/);
  assert.match(why(`${PRINTED.jest[0]}Jest: "global" coverage threshold for lines (90%) not met: 50%\n`), /coverage limit/);
  assert.match(why('ERROR tests/test_b.py\n!!!!!!! Interrupted: 1 error during collection !!!!!!!\n1 error in 0.08s\n'), /stopped before it ran all/);
  assert.match(why('--- FAIL: TestX (0.00s)\npanic: aa\nFAIL\tx/c\t0.005s\nFAIL\n'), /panicked/);
  assert.match(why(PRINTED['cargo test'][0].replace(/error: 1 target[\s\S]*/, '')), /--no-fail-fast/);
  assert.match(why(PRINTED['cargo test'][0].replace('1 target failed', '2 targets failed')), /do not match/); // one target died without a word
  assert.match(why(PRINTED.vitest[0].replace(' Test Files', '     Errors  1 error\n Test Files')), /do not match/);
  assert.match(why(PRINTED.jest[0].replace('1 failed, 2 passed, 3 total', '2 failed, 2 passed, 4 total')), /do not match/);
  assert.match(why(`a.py:1:1: F401 'os' imported but unused\nTraceback (most recent call last):\n`), /do not match/);
  const begin = Date.now();
  for (const odd of [' '.repeat(1000000), '\n'.repeat(1000000), 'coverage '.repeat(60000), '--- FAIL: TestX (0.00s)\nFAIL\nFAIL\tx/a\t0.1s\n'.repeat(9000), `=== short test summary info ===\nFAILED a.py::x${'['.repeat(40000)}\n1 failed in 0.1s\n`]) failures(odd, '/p');
  assert.ok(Date.now() - begin < 8000);
});

test('a name counts as often as it occurs', () => {
  assert.deepEqual(added(['a', 'b'], ['a', 'b', 'c']), []);
  assert.deepEqual(added(['a', 'a'], ['a']), ['a']);
  assert.deepEqual(added(['b'], ['a']), ['b']);
});

test('a check that may stop before it has run everything is known', () => {
  for (const c of ['jest && node e2e.js', 'npm test; npm run lint', 'make test', 'pnpm -r test', 'npm test --workspaces', 'turbo run test', 'pytest -x', 'jest --bail', 'pytest --maxfail=2', 'run-s test lint', 'tox', 'eslint . | tee log', 'go test -failfast ./...']) assert.ok(stopsEarly(c), c);
  for (const c of ['npm run test', 'cd web && jest', 'pytest -q -k "a and b"', 'node --test', 'cargo test --no-fail-fast', 'eslint . --max-warnings 0', 'mocha -r esm', 'vitest run --project web', 'uv run pytest -q', 'npm test --workspace=web']) assert.equal(stopsEarly(c), null, c);
  assert.ok(stopsEarly('npm run test', { 'package.json, script "test"': 'jest', 'package.json, script "pretest"': 'eslint .' }));
  assert.ok(stopsEarly('npm run test', { 'package.json, script "test"': 'jest && tsc' }));
  assert.equal(stopsEarly('npm run test', { 'package.json, script "test"': 'jest' }), null);
});
