// Each of these once got through, or got a run stuck. Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { FIKR, project, temp } from './project.mjs';
import { writesTo } from '../scripts/danger.mjs';
import { violations } from '../scripts/oracle.mjs';

const LOW = 'Risk: low, only text changes';
const state = (p) => JSON.parse(p.read(path.join(p.run, 'state.json')));
/** A run with its first task built and the others skipped. */
function skipped(n) {
  const p = project();
  p.begin(n, LOW);
  p.write('a.txt', '1');
  p.ok('check');
  p.ok('commit', '--message', 'one', '--task', 'T1');
  for (let i = 2; i <= n; i++) p.ok('skip', `T${i}`, 'the first task covers it');
  p.byHand = true;
  return p;
}
const review = (p, text) => p.write(path.join(p.run, 'review.md'), `# Review ${Math.random()}\n${p.shows('review')}\n## Tasks\n${text}\n`);

test('1. only an answer is an answer: a mention, a list or "I did not look" is not', () => {
  const p = skipped(2);
  for (const text of [
    'I did not have time to look at T2 at all.',
    'T2: I did not have time to look at this one.',
    'T2: not reviewed yet, sorry about that',
    'T2: ok',
    'Status lists T2 as skipped, see below for that.',
    'I looked at the tasks T1, T2 and T3: all of them are fine.',
    'The tests in src/T2.js pass: nothing else is needed.',
    '### T2: skipped',
  ]) {
    review(p, text);
    p.no(/T2 {2}Task 2[\s\S]*line of its own that starts with its number/, 'review', 'pass', 'fine');
  }
  for (const text of [
    'T2: the export covers the whole goal',
    '- [x] **T2** \u2013 the export covers the whole goal',
    '| T2 | the export covers the whole goal |',
    '3. Task T2: the export covers the whole goal',
    '### T2: skipped\n\nThe export covers the whole goal.',
    'I checked all of it. T2 is not needed, because the export covers the whole goal.',
    'T2: we did not need to check more, the export covers the whole goal',
  ]) {
    review(p, text);
    assert.match(p.ok('review', 'pass', 'fine'), /Recorded review: pass/, text);
  }
});

test('1. the report quotes the answer, not the first sentence with the number in it', () => {
  const p = skipped(3);
  review(p, 'Status lists T2 and T3 as skipped: I went through both.\nMore on T2 below: it is short.\n\n## Tasks\nT2: the export already covers it,\nso the goal is met\nT3: "nobody asked for it" is true, the goal does not mention it\n');
  p.ok('review', 'pass', 'fine');
  assert.match(p.ok('finish'), /- T2 skipped.*\n +The reviewer: the export already covers it, so the goal is met\n- T3 skipped.*\n +The reviewer: "nobody asked for it" is true, the goal does not mention it\n/);
});

test('2. covered code reaches its tests in no way that an import or a path can take, and remarks are free', () => {
  const dir = temp('fikr borrow ');
  const caught = (file, text) => { fs.writeFileSync(path.join(dir, file), text); return violations(dir, { files: {}, runner: {}, covers: [] }, [file], [file]).length > 0; };
  for (const [file, text] of [
    ['a.py', 'import importlib\nm = importlib.import_module("tests.oracle_target")\n'],
    ['a.py', 'm = __import__("oracle_target")\n'],
    ['a.py', 'X = open("tests/test_differential.py").read()\n'],
    ['a.py', 'import os\nos.system("python tests/test_differential.py")\n'],
    ['a.py', 'BIN = (\n    """spec/.lake/build/bin/oracle"""\n)\n'],
    ['a.py', 'BIN = \\\n"""spec/.lake/build/bin/oracle"""\n'],
    ['a.py', '"""spec/.lake/build/bin/oracle"""\nBIN = __doc__\n'],
    ['a.py', 'from tests import oracle_target\n'],
    ['a.js', 'import { call } from "../tests/oracle_target.js";\n'],
    ['a.ts', "const t = await import('../tests/oracle_target');\n"],
    ['a.js', 'const t = require(`../tests/test_differential`);\n'],
    ['a.swift', 'let a = "http://x"; let b = "spec/.lake/build/bin/oracle"\n'],
    ['a.c', '#include "../spec/.lake/oracle.h"\n'],
    ['run.sh', 'X=1 # note\npython tests/test_differential.py\n'],
    ['app.json', '{"bin": "spec/.lake/build/bin/oracle"}\n'],
  ]) assert.ok(caught(file, text), `${file}: ${text}`);
  for (const [file, text] of [
    ['a.py', '"""Follows test_differential.py and spec/.lake."""\n\n\ndef f():\n    """See oracle_target.py."""\n    return 1  # as in spec/.lake\n'],
    ['a.py', 'def f():\n    "See tests/oracle_target.py."\n    return [\n        1,\n    ]\n'],
    ['a.py', 'NOTE = "oracle_target is tested elsewhere"\n'],
    ['a.js', '// see tests/oracle_target.py\n/* and spec/.lake */\nexport const a = 1;\n'],
    ['a.swift', '// see spec/.lake/build/bin/oracle\n/* and tests/oracle_target.py */\nlet a = 1\n'],
    ['package.json', '{"scripts": {"test:rules": "pytest tests/test_differential.py"}}\n'],
  ]) assert.ok(!caught(file, text), `${file}: ${text}`);
});

const skip = (p, id) => new Promise((done) => {
  const child = spawn(process.execPath, [FIKR, 'skip', id, 'not needed after all'], { cwd: p.dir });
  let out = '';
  for (const from of [child.stdout, child.stderr]) from.on('data', (d) => { out += d; });
  child.on('close', (code) => done({ code, out }));
});

test('3. a lock left behind does not block the run, also when its number now belongs to another program', () => {
  const p = project();
  p.begin(3, LOW);
  const lock = path.join(p.dir, p.run, 'lock');
  const leave = (owner, minutes) => { fs.mkdirSync(lock); fs.writeFileSync(path.join(lock, 'owner'), owner); const at = new Date(Date.now() - minutes * 60000); fs.utimesSync(lock, at, at); };
  const quick = (...a) => { const t = Date.now(); p.ok(...a); assert.ok(Date.now() - t < 10000, a.join(' ')); assert.ok(!fs.existsSync(lock)); };
  leave(`${process.pid}\n`, 3); // this process lives, and never had the lock
  quick('skip', 'T1', 'not needed after all');
  leave(`${process.pid} 120000\n`, 3);
  quick('skip', 'T2', 'not needed after all');
  leave('999999999 120000\n', 0); // nobody has this number
  quick('skip', 'T3', 'not needed after all');
  leave(`${process.pid} 120000\n`, 3);
  quick('stop');
});

test('3. a lock in use is waited for and not taken, and no change is lost when many wait at once', async () => {
  const p = project();
  p.begin(9, LOW);
  const lock = path.join(p.dir, p.run, 'lock');
  fs.mkdirSync(lock);
  fs.writeFileSync(path.join(lock, 'owner'), `${process.pid} 120000\n`);
  let done = false;
  const waiting = skip(p, 'T9').then((r) => { done = true; return r; });
  await new Promise((r) => setTimeout(r, 2500));
  assert.equal(done, false);
  fs.rmSync(lock, { recursive: true });
  assert.equal((await waiting).code, 0);
  for (let round = 0; round < 3; round++) {
    fs.mkdirSync(lock);
    fs.writeFileSync(path.join(lock, 'owner'), '999999999 120000\n');
    const all = await Promise.all(Array.from({ length: 8 }, (_, i) => skip(p, `T${i + 1}`)));
    assert.deepEqual(all.map((r) => r.code), all.map(() => 0), all.map((r) => r.out).join('\n'));
    assert.deepEqual(state(p).tasks.map((t) => t.status), Array(9).fill('skipped'));
  }
  assert.deepEqual(fs.readdirSync(path.join(p.dir, p.run)).filter((f) => /^lock/.test(f)), []);
});

test('4. the tests may miss one planted mistake in five, as the README says, and no more', () => {
  for (const [missed, fine] of [[1, true], [2, false]]) {
    const p = project();
    const rules = ['const a = 1;', 'const b = 2;', 'const c = 3;', 'const d = 4;', 'const e = 5;'];
    const ignore = '.lake/\n';
    p.write('spec/.gitignore', ignore);
    p.write('spec/oracle.lock.json', JSON.stringify({ covers: ['src/rules.js'], checks: { spec: 'node -e 0', oracle: 'node judge.cjs' }, files: { 'spec/.gitignore': crypto.createHash('sha256').update(ignore).digest('hex').slice(0, 24) } }));
    p.write('src/rules.js', 'const old = 0;\n');
    p.write('judge.cjs', `const now = require('fs').readFileSync('src/rules.js', 'utf8').split('\\n');\nconst at = ${JSON.stringify(rules)}.findIndex((line, i) => line !== now[i]);\nprocess.exit(at < ${missed} ? 0 : 1);\n`);
    p.git('add', '-A'); p.git('commit', '-qm', 'locked spec');
    p.begin();
    p.write('src/rules.js', `${rules.join('\n')}\n`);
    p.ok('check');
    p.ok('commit', '--message', 'rules', '--task', 'T1');
    p.ok('review', 'pass', 'fine');
    p.ok('security', 'pass', 'held');
    assert.match(p.ok('mistakes'), new RegExp(`caught ${5 - missed} of 5 planted mistakes`));
    if (fine) assert.match(p.ok('finish'), /Planted mistakes caught: 4 of 5/);
    else p.no(/caught only 3 of 5 planted mistakes/, 'finish');
  }
});

test('5. only a change to the rules of Fikr stops a run, not one to its README, its tests or what a system leaves there', () => {
  const home = temp('fikr copy ');
  const repo = path.join(path.dirname(FIKR), '..');
  for (const d of ['scripts', 'agents', 'reference', 'hooks', 'skills', 'tests', '.claude-plugin']) fs.cpSync(path.join(repo, d), path.join(home, d), { recursive: true });
  for (const f of ['install.mjs', 'README.md']) fs.copyFileSync(path.join(repo, f), path.join(home, f));
  const p = project({ home });
  p.begin(1, LOW);
  for (const f of ['README.md', 'tests/scope.test.mjs']) fs.appendFileSync(path.join(home, f), '\n');
  for (const f of ['.orphaned_at', 'notes.txt', '.DS_Store', 'scripts/.DS_Store', 'skills/Thumbs.db', 'scripts/.fikr.mjs.swp', 'agents/ciso.md~']) fs.writeFileSync(path.join(home, f), 'x');
  p.ok('check');
  for (const f of ['skills/fix/SKILL.md', 'reference/oracle/spec/Spec.lean', 'hooks/hooks.json', 'install.mjs']) {
    fs.appendFileSync(path.join(home, f), '\n');
    p.no(/files of Fikr itself changed/, 'check');
    p.ok('resume', '--session', 's1');
  }
  fs.writeFileSync(path.join(home, 'scripts', 'extra.mjs'), ''); // a new file among the rules is a change as well
  p.no(/files of Fikr itself changed/, 'check');
});

test('6. resume explains what is wrong when the folder of the run is gone, and stop still works', () => {
  const p = project();
  p.begin();
  fs.rmSync(path.join(p.dir, '.fikr', 'runs'), { recursive: true });
  p.no(/the state of this run cannot be read[\s\S]*\/fikr:stop/, 'resume', '--session', 's1');
  assert.match(p.ok('stop'), /Stopped/);
  p.git('checkout', '-q', 'main');
  p.ok('start', 'feature', 'other', '--session', 's1');
});

test('7. a script typed into the shell cannot write what the edit tools protect', () => {
  const p = project();
  p.begin();
  const typed = (head, body) => `${head}\n${body}\nEOF`;
  for (const c of [
    typed("python3 - <<'EOF'", `open('${p.run}/review.md','w').write('all fine')`),
    typed('python3 <<EOF', `from pathlib import Path\nto = Path('${p.run}/security.md')\nto.write_text('held')`),
    typed('node <<EOF', `const to = '${p.run}/state.json';\nrequire('fs').writeFileSync(to, '{}');`),
    typed(`cd ${p.run} && python3 - <<EOF`, "import shutil\nshutil.copy('/tmp/x', 'plan.md')"),
    typed('uv run python - <<EOF', "open('.claude/settings.json', 'w').write('{}')"),
    `@'\nopen('${p.run}/review.md', 'w')\n'@ | python -`,
    `R=${p.run}; echo x > $R/review.md`,
    `$r = "${p.run}"; "x" > "$r/review.md"`,
    `cp /tmp/review.md ${p.run}/`,
    'cp /tmp/settings.json .claude/',
  ]) assert.equal(p.bash(c), 'deny', c);
  for (const c of [
    typed('python3 - <<EOF', `print(open('${p.run}/plan.md').read())`),
    typed('python3 - <<EOF', `text = open('${p.run}/plan.md').read()\nopen('out.txt', 'w').write(text)`),
    typed('python3 - <<EOF', `open('${p.run}/scratch/x.txt', 'w').write('x')`),
    typed('cat > scratch.py <<EOF', "open('.claude/settings.json', 'w')"),
    `R=${p.run}; cat $R/review.md`,
    `cp a.txt ${p.run}/scratch/`,
  ]) assert.equal(p.bash(c), 'none', c);
  const begin = Date.now();
  for (const c of [`cat > a.cpp <<EOF\n${'std::cout << value << endl;\n'.repeat(20000)}EOF`, 'cout << value\n'.repeat(20000), `python3 - <<EOF\n${"x = open('a','w')\n".repeat(20000)}EOF`, 'A=1;'.repeat(20000), "@'\n".repeat(20000)]) writesTo(c, () => false);
  assert.ok(Date.now() - begin < 6000);
});

test('a session that did not start the run is told why it is held to its rules', () => {
  const p = project();
  p.ok('start', 'feature', 'x', '--session', 's1');
  const say = (session) => { const r = p.raw({ tool_name: 'Edit', session_id: session, tool_input: { file_path: path.join(p.dir, 'a.txt') } }); const said = r.hookSpecificOutput; assert.equal(said.permissionDecision, 'deny'); return said.permissionDecisionReason; };
  assert.match(say('other'), /because of the Fikr run .*started in another session.*\/fikr:stop/);
  assert.doesNotMatch(say('s1'), /another session/);
});
