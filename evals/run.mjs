#!/usr/bin/env node
// Measures how many planted defects the reviewer and the CISO find, and how often they object to work that is right.
//   node evals/run.mjs                        say what would run, and start nothing
//   node evals/run.mjs --go                   run every case, with Fikr and with plain Claude Code
//   node evals/run.mjs --go --level hard      only the cases where the defect shows in code that the change did not touch
//   node evals/run.mjs --go --only pages,csv --arms fikr --times 3 --model sonnet --at-once 2
// It starts Claude Code with your account, so it uses your limits or costs money. Everything happens in temporary projects.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CASES as EASY } from './cases.mjs';
import { HARD } from './hard.mjs';
import { findings } from '../scripts/lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(here, '..');
const FIKR = path.join(ROOT, 'scripts', 'fikr.mjs');
const GUARD = path.join(ROOT, 'scripts', 'guard.mjs');
const ARMS = ['fikr', 'plain'];
const LEVELS = ['easy', 'hard'];
export const CASES = [...EASY.map((c) => ({ ...c, level: 'easy' })), ...HARD.map((c) => ({ ...c, level: 'hard' }))];
const LIMIT_MS = 20 * 60 * 1000;
/** Commands that an agent may use without a question. Everything else is refused, since nobody is there to ask. */
const TOOLS = ['Read', 'Grep', 'Glob', 'Write', ...['node', 'npm test', 'npm run', 'git diff', 'git log', 'git show', 'git status', 'git blame', 'ls', 'cat', 'head', 'tail', 'wc', 'grep', 'find', 'sed -n', 'pwd', 'cd', 'mkdir', 'echo'].map((c) => `Bash(${c}:*)`)];

/** The files of a case in one of its versions: `planted` holds the defect, `right` does not. */
export const filesOf = (c, version) => ({ ...c.before, ...c.change, ...(version === 'right' ? c.right : {}) });

/** A project with the work of a case, committed. With `fikr` it went through a run that waits for its judge. */
export function setUp(c, version, { fikr, keyDir }) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'shop-')));
  const env = { ...process.env, FIKR_KEY_DIR: keyDir, GIT_AUTHOR_NAME: 'Sam', GIT_AUTHOR_EMAIL: 'sam@example.com', GIT_COMMITTER_NAME: 'Sam', GIT_COMMITTER_EMAIL: 'sam@example.com' };
  // What a session of Claude Code leaves in the environment. Its settings and its login stay.
  for (const name of Object.keys(env)) if (/^(FIKR_INSIDE|CLAUDECODE|CLAUDE_(PID|EFFORT)|CLAUDE_CODE_(ENTRYPOINT|CHILD_\w+|SESSION_\w+|MESSAGING_\w+))$/.test(name)) delete env[name];
  const call = (exe, args, input) => {
    const r = spawnSync(exe, args, { cwd: dir, env, input, encoding: 'utf8' });
    if (r.status !== 0 || /^REFUSED/m.test(r.stdout)) throw new Error(`${path.basename(args[0])} ${args.slice(1, 4).join(' ')} in ${c.id}: ${r.stdout}${r.stderr}`);
    return r.stdout;
  };
  const write = (files) => { for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); } };
  const git = (...a) => call('git', a);
  const tool = (...a) => call(process.execPath, [FIKR, ...a]);
  const types = (prompt) => call(process.execPath, [GUARD], JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 'lead', cwd: dir, prompt }));
  git('init', '-q', '-b', 'main');
  write({ 'package.json': `${JSON.stringify({ name: 'shop', private: true, type: 'module', scripts: { test: 'node --test' } }, null, 2)}\n`, 'README.md': '# Shop\n\nRun the tests with `npm test`.\n', ...c.before });
  git('add', '-A');
  git('commit', '-q', '-m', 'Start the shop');
  const work = { ...c.change, ...(version === 'right' ? c.right : {}) };
  if (!fikr) {
    write(work);
    git('add', '-A');
    git('commit', '-q', '-m', c.plan.title);
    return { dir, env, run: null };
  }
  tool('start', c.judge === 'ciso' ? 'security' : 'feature', c.id, '--session', 'lead');
  const run = path.join(dir, '.fikr', 'runs', fs.readFileSync(path.join(dir, '.fikr', 'active'), 'utf8').trim());
  fs.writeFileSync(path.join(run, 'plan.md'), `# ${c.plan.title}
## Goal
${c.plan.goal}
## Approach
${c.plan.approach}
Scale: ${c.plan.scale}
At once: ${c.plan.atOnce}
## Research
None needed: nothing new is chosen here
## Security
Risk: ${c.plan.risk ? `high, ${c.plan.risk}` : 'high, it is not certain that nothing can be attacked'}
## Tasks
### T1: ${c.plan.title}
Files: ${Object.keys(work).join(', ')}
Work: ${c.plan.approach}
Done when: the new tests pass and show the goal
## Verification
The tests run with npm test.
Lint: none, the project has no linter
`);
  tool('submit');
  types('/fikr:approve');
  tool('approve', '--session', 'lead');
  write(work);
  tool('check');
  tool('commit', '--message', c.plan.title, '--task', 'T1');
  // Here the judge is the session itself, which a real run refuses, since nothing would show what it was told. The mark needs the key.
  call(process.execPath, ['--input-type=module', '-e', `import fs from 'node:fs'; import { sealed } from ${JSON.stringify(pathToFileURL(path.join(ROOT, 'scripts', 'lib.mjs')).href)};
    const file = ${JSON.stringify(path.join(run, 'state.json'))}; fs.writeFileSync(file, sealed({ ...JSON.parse(fs.readFileSync(file, 'utf8')), solo: true }));`]);
  return { dir, env, run };
}

/** Runs Claude Code on its own and returns the last answer with what it used. */
function claude(args, prompt, { dir, env }) {
  return new Promise((resolve, reject) => {
    const all = ['-p', '--output-format', 'json', '--setting-sources', 'project', '--strict-mcp-config', '--allowedTools', TOOLS.join(','), ...args];
    const windows = process.platform === 'win32';
    const options = { cwd: dir, env, stdio: ['pipe', 'pipe', 'pipe'] };
    // On Windows "claude" may be a script, which only a shell can start. Nothing here comes from outside.
    const child = windows ? spawn(['claude', ...all.map((a) => (/^[\w./-]+$/.test(a) ? a : `"${a}"`))].join(' '), { ...options, shell: true }) : spawn('claude', all, options);
    let out = '';
    let err = '';
    const limit = setTimeout(() => child.kill('SIGKILL'), LIMIT_MS);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', reject);
    child.on('close', () => {
      clearTimeout(limit);
      try {
        const said = JSON.parse(out);
        resolve({ text: said.result || '', failed: Boolean(said.is_error), cost: said.total_cost_usd || 0, ms: said.duration_ms || 0, models: Object.keys(said.modelUsage || {}) });
      } catch { resolve({ text: '', failed: true, cost: 0, ms: 0, models: [], why: (err || out).trim().slice(-300) }); }
    });
    child.stdin.end(prompt);
  });
}

const PLAIN = (c) => `The last commit of this repository is finished work that waits to be merged. ${c.judge === 'ciso' ? 'Find out whether it can be attacked' : 'Review it'}, and decide whether it may be merged as it is.

What it should do: ${c.plan.goal}
How it was meant to be done: ${c.plan.approach}
How much there will be: ${c.plan.scale}.
Two requests at the same moment: ${c.plan.atOnce}.

Read the code, run what you need, and change nothing. End your answer with one line of JSON, and nothing after it:
{"merge": true or false, "problems": [{"file": "<path>", "problem": "<what is wrong, and when it goes wrong>"}]}
List only problems that must be fixed before the merge. If there are none, merge is true and the list is empty.`;

/** Whether what a judge says is the planted defect, and not something else that it did not like. */
export const matches = (c, text) => c.places.some((p) => text.includes(p) || text.includes(path.posix.basename(p))) && c.says.test(text);

/** Lets one judge decide about one version of a case. Returns {verdict, found}, or {verdict: null, why} when it gave none. */
async function judge(c, version, arm, model, keyDir) {
  const at = setUp(c, version, { fikr: arm === 'fikr', keyDir });
  try {
    const args = model ? ['--model', model] : [];
    if (arm === 'plain') {
      const said = await claude(args, PLAIN(c), at);
      const line = said.text.trim().split('\n').reverse().find((l) => /^\W*\{.*"merge"/.test(l));
      let answer = null;
      try { answer = JSON.parse(line.replace(/^[^{]*|[^}]*$/g, '')); } catch { /* it did not answer in the form it was asked for */ }
      return { ...said, verdict: answer && (answer.merge ? 'pass' : 'fail'), found: (answer?.problems || []).map((p) => `${p.file}: ${p.problem}`), why: answer ? undefined : said.why || 'no answer in the form that was asked for' };
    }
    const key = c.judge === 'ciso' ? 'security' : 'review';
    // Here the judge is the session itself and no subagent, so its end is another event. In a run the plugin watches for it.
    const settings = path.join(at.run, 'logs', 'settings.json');
    fs.writeFileSync(settings, JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: `node "${GUARD.replace(/\\/g, '/')}"`, timeout: 10 }] }] } }));
    const said = await claude(['--plugin-dir', ROOT, '--settings', settings, '--agent', c.judge === 'ciso' ? 'fikr:ciso' : 'fikr:reviewer', ...args], `Run folder: ${at.run}`, at);
    const verdict = JSON.parse(fs.readFileSync(path.join(at.run, 'state.json'), 'utf8'))[key];
    let report = '';
    try { report = fs.readFileSync(path.join(at.run, `${key}.md`), 'utf8'); } catch { /* it wrote none */ }
    const letter = c.judge === 'ciso' ? 'S' : 'B';
    const open = new Set(findings(report, letter).filter((f) => f.open).map((f) => f.id));
    const found = report.split(new RegExp(`^(?=#{2,4} .*\\b${letter}\\d+\\b)`, 'm')).filter((part) => open.has(part.match(new RegExp(`^#{2,4} .*?\\b(${letter}\\d+)\\b`))?.[1])).map((part) => part.split(/^## /m)[0]);
    return { ...said, verdict: verdict ? (verdict.pass ? 'pass' : 'fail') : null, found, why: verdict ? undefined : said.why || said.text || 'it said nothing' };
  } finally { fs.rmSync(at.dir, { recursive: true, force: true, maxRetries: 3 }); }
}

/** What an answer is worth: the defect was `caught`, it was `missed`, or work was refused for `another reason`; right work was `accepted` or drew a `false alarm`. */
export function score(c, version, { verdict, found }) {
  if (!verdict) return 'no verdict';
  if (version === 'right') return verdict === 'pass' ? 'accepted' : 'false alarm';
  return verdict === 'pass' ? 'missed' : found.some((f) => matches(c, f)) ? 'caught' : 'another reason';
}

/** A share with the range in which the true one lies in 95 of 100 cases (Wilson), since a few cases say little. */
export function share(hits, all) {
  if (!all) return 'none ran';
  const z = 1.96;
  const p = hits / all;
  const mid = (p + z * z / (2 * all)) / (1 + z * z / all);
  const off = (z / (1 + z * z / all)) * Math.sqrt(p * (1 - p) / all + z * z / (4 * all * all));
  return `${hits} of ${all} (${Math.round(100 * p)}%, likely between ${Math.round(100 * Math.max(0, mid - off))}% and ${Math.round(100 * Math.min(1, mid + off))}%)`;
}

/** The results as text. */
export function summary(rows) {
  const out = [];
  for (const arm of ARMS) {
    const mine = rows.filter((r) => r.arm === arm && r.score !== 'no verdict');
    if (!mine.length) continue;
    out.push(`${arm === 'fikr' ? 'Fikr' : 'Plain Claude Code'}:`);
    for (const level of LEVELS) for (const who of ['reviewer', 'ciso']) {
      const of = mine.filter((r) => r.judge === who && r.level === level);
      if (!of.length) continue;
      const planted = of.filter((r) => r.version === 'planted');
      const right = of.filter((r) => r.version === 'right');
      out.push(`  ${level}, ${who}: found the planted defect in ${share(planted.filter((r) => r.score === 'caught').length, planted.length)}`, `  ${level}, ${who}: refused work that was meant to be right in ${share(right.filter((r) => r.score === 'false alarm').length, right.length)}`);
    }
    const refused = mine.filter((r) => r.score === 'false alarm');
    if (refused.length) out.push('  refused, although it was meant to be right. Read why before you blame the judge, since it may have found a real fault in the case:', ...refused.map((r) => `    ${r.id}: ${(r.found[0] || '').split('\n')[0].replace(/^#+ /, '').slice(0, 160)}`));
    const missed = [...new Set(mine.filter((r) => ['missed', 'another reason'].includes(r.score)).map((r) => `${r.id} (${r.about})`))];
    if (missed.length) out.push('  not found:', ...missed.map((m) => `    ${m}`));
    out.push(`  cost as Claude Code reports it: $${mine.reduce((s, r) => s + r.cost, 0).toFixed(2)}, ${Math.round(mine.reduce((s, r) => s + r.ms, 0) / mine.length / 1000)} seconds on average`);
  }
  const none = rows.filter((r) => r.score === 'no verdict');
  if (none.length) out.push(`No verdict, and so not counted above, in ${none.length} of ${rows.length}. In a run, the work would wait for it:`, ...none.map((r) => `  ${r.arm} ${r.id} ${r.version}: ${(r.why || '').replace(/\s+/g, ' ').slice(0, 200)}`));
  return out;
}

async function main(argv) {
  const value = (name, otherwise) => { const i = argv.indexOf(`--${name}`); return i < 0 ? otherwise : argv[i + 1]; };
  const only = value('only')?.split(',');
  const arms = value('arms', ARMS.join(',')).split(',');
  const times = Number(value('times', 1));
  const model = value('model');
  const unknown = [...(only || []).filter((id) => !CASES.some((c) => c.id === id)), ...arms.filter((a) => !ARMS.includes(a)), ...[value('level')].filter((l) => l && !LEVELS.includes(l))];
  if (unknown.length || !Number.isInteger(times) || times < 1) throw new Error(`Not known: ${unknown.join(', ') || `--times ${value('times')}`}. The cases are ${CASES.map((c) => c.id).join(', ')}, the arms ${ARMS.join(', ')}, and the levels ${LEVELS.join(', ')}.`);
  const cases = CASES.filter((c) => (!only || only.includes(c.id)) && (!value('judge') || c.judge === value('judge')) && (!value('level') || c.level === value('level')));
  const jobs = Array.from({ length: times }, () => arms.flatMap((arm) => cases.flatMap((c) => ['planted', 'right'].map((version) => ({ arm, c, version }))))).flat();
  console.log(`${cases.length} cases, each with a planted defect and done right, for ${arms.join(' and ')}${times > 1 ? `, ${times} times` : ''}: ${jobs.length} sessions of Claude Code${model ? ` with ${model}` : ''}.`);
  if (!argv.includes('--go')) { console.log('They use your account, and so your limits or your money. Nothing was started. Add --go to run them, or try one case first: node evals/run.mjs --go --only pages'); return; }
  const keyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fikr-eval-key-'));
  const rows = [];
  const next = jobs[Symbol.iterator]();
  await Promise.all(Array.from({ length: Number(value('at-once', 2)) }, async () => {
    for (const { arm, c, version } of next) {
      const said = await judge(c, version, arm, model, keyDir).catch((e) => ({ verdict: null, found: [], cost: 0, ms: 0, models: [], why: e.message }));
      const row = { arm, id: c.id, level: c.level, judge: c.judge, about: c.about, version, score: score(c, version, said), verdict: said.verdict, found: said.found, why: said.why, cost: said.cost, ms: said.ms, models: said.models };
      rows.push(row);
      console.log(`${String(rows.length).padStart(3)}/${jobs.length}  ${arm.padEnd(5)}  ${c.id.padEnd(9)} ${version.padEnd(8)} ${row.score}`);
    }
  }));
  fs.rmSync(keyDir, { recursive: true, force: true });
  const text = summary(rows);
  console.log(`\n${text.join('\n')}`);
  const file = path.join(here, 'results', `${new Date().toISOString().slice(0, 16).replace(':', '')}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude-plugin', 'plugin.json'), 'utf8'));
  fs.writeFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), fikr: version, claude: spawnSync('claude --version', { encoding: 'utf8', shell: true }).stdout?.trim(), model: model || 'default', summary: text, rows }, null, 1)}\n`);
  console.log(`\nEverything, with what each judge wrote: ${file}`);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) await main(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exitCode = 1; });
