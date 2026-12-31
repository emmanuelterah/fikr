// What a person gets at the end: what to read first, a description for others, and what it took.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { project, temp } from './project.mjs';
import { effort, noteSession, spentLines } from '../scripts/spent.mjs';

test('the report says what to read first, and a description for others leaves this computer out', () => {
  const p = project();
  p.write('src/db.js', '/** Rows. */\nexport const rows = [];\n');
  for (const n of [1, 2, 3, 4, 5]) p.write(`src/use${n}.js`, `import { rows } from './db.js';\n\n/** Use. */\nexport const use${n} = rows;\n`);
  p.git('add', '-A'); p.git('commit', '-qm', 'rows');
  p.files = 'src/, docs/, tests/';
  p.begin(2);
  p.write('src/db.js', '/** Rows. */\nexport const rows = [1];\n');
  p.write('src/login.js', "import { verify } from './verify.js';\n\n/** Whether a password fits. */\nexport const login = (user, password) => verify(password, user.hash);\n");
  p.write('docs/a.md', 'Words\n');
  p.ok('check');
  p.ok('commit', '--message', 'feat: log in\n\nBefore\n---\nafter the line.\n\nCo-authored-by: Ann <ann@example.com>', '--task', 'T1');
  p.write('tests/login.test.js', "import test from 'node:test';\nimport assert from 'node:assert/strict';\n\ntest('x', () => { assert.ok(1 < 2); });\n");
  p.ok('check'); p.ok('commit', '--message', 'test: log in', '--task', 'T2');
  p.ok('review', 'pass', 'held up'); p.ok('security', 'pass', 'nothing got through');
  const report = p.ok('finish');
  const first = report.split('## Read these first')[1].split('## ')[0].trim().split('\n');
  assert.match(first[0], /^1\. src\/login\.js: touches .*(identity|login)/);
  assert.match(first[1], /^2\. src\/db\.js: 5 files use it/);
  assert.equal(first.length, 2, first.join('\n'));
  assert.match(report, /## Time and tokens\n- From the start to the end: \d+ seconds[\s\S]*- Running the checks: \d+ seconds, over 2 time\(s\)\n- Tokens: not known/);
  assert.equal(p.git('log', '-1', '--skip=1', '--format=%(trailers:unfold)').replace(/Fikr-Run: \S+/, 'Fikr-Run: x'), 'Co-authored-by: Ann <ann@example.com>\nFikr-Run: x\nFikr-Task: T1\nFikr-Checks: test');
  assert.match(p.git('log', '-1', '--skip=1', '--format=%b'), /^Before\n---\nafter the line\.\n\nCo-authored-by/);
  const [run] = fs.readdirSync(path.join(p.dir, '.fikr', 'runs'));
  const text = p.read(`.fikr/runs/${run}/pull-request.md`);
  for (const part of [/^# X\n\ng\n\n## How/, /## Commits\n- \w+ feat: log in\n- \w+ test: log in/, /## Read these first\n1\. src\/login\.js/, /- test: passed/, /- T1 Task 1: its test fails without the change/, /## What was not shown\n- How it looks on a phone\.\n- The mail server/, /A person approved the plan\./]) assert.match(text, part);
  assert.ok(!text.includes(p.dir) && !text.includes('Sent another user')); // no paths of this computer, and no attacks
});

test('tokens are counted once for each answer, within the run, and with those of the agents', () => {
  const dir = temp('fikr spent ');
  const main = path.join(dir, 'abc.jsonl');
  const row = (id, minute, model = 'm-1') => `${JSON.stringify({ type: 'assistant', timestamp: `2026-01-01T10:${minute}:00Z`, message: { id, model, usage: { input_tokens: 10, output_tokens: 100000, cache_read_input_tokens: 2000000, cache_creation_input_tokens: 5 } } })}\n`;
  fs.writeFileSync(main, `${row('before', '01')}${row('a', '11')}${row('a', '11')}{"type":"user"}\nbroken "usage"\n${row('after', '59')}`);
  fs.mkdirSync(path.join(dir, 'abc', 'subagents'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'abc', 'subagents', 'agent-1.jsonl'), row('b', '12') + row('c', '13', 'm-2'));
  const state = { started: '2026-01-01T10:10:00Z', approved: '2026-01-01T10:20:00Z', ended: '2026-01-01T10:40:00Z', tries: { passed: 2, failed: 1, ms: 90000 } };
  assert.equal(effort(dir, state), null);
  noteSession(dir, main); noteSession(dir, main); noteSession(dir, undefined); noteSession(dir, '/etc/passwd');
  assert.equal(fs.readFileSync(path.join(dir, 'logs', 'sessions.log'), 'utf8'), `${main}\n`);
  const models = effort(dir, state);
  assert.deepEqual(Object.entries(models).map(([m, x]) => [m, x.answers, x.byAgents, x.output]), [['m-1', 2, 1, 200000], ['m-2', 1, 1, 100000]]);
  assert.deepEqual(spentLines(state, models).slice(0, 3), ['- From the start to the end: 30 minutes, 20 minutes of it since the plan was last approved. This includes the time spent waiting for you.', '- Running the checks: 2 minutes, over 3 time(s)', '- m-1: 200k tokens written, 30 read for the first time, 4.0M read again from the cache, in 2 answers, 1 of them by the agents']);
});
