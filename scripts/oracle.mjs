// Verified mode: a Lean 4 spec, differential tests against it, and the lock that keeps both honest.
// Drafts live in the run folder under oracle/, laid out exactly as they will be in the project.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { ROOT } from './render.mjs';

export const LOCK = 'spec/oracle.lock.json';
const NEEDED = ['spec/Spec.lean', 'spec/Main.lean', 'spec/lean-toolchain', 'spec/examples.json', 'tests/test_differential.py', 'tests/oracle_target.py'];
const BUILT = /(^|\/)(\.lake|\.hypothesis|__pycache__|\.pytest_cache|\.git)(\/|$)/;
const EXE = process.platform === 'win32' ? 'oracle.exe' : 'oracle';

const slash = (p) => p.replace(/\\/g, '/');
const sha = (x) => crypto.createHash('sha256').update(x).digest('hex').slice(0, 24);
/** Git may change line endings on checkout, which is not a change to the spec. */
const hashFile = (f) => sha(fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n'));
export const draftDir = (runDir) => path.join(runDir, 'oracle');

function walk(dir, base = dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    const rel = slash(path.relative(base, full));
    if (BUILT.test(rel)) return [];
    return e.isDirectory() ? walk(full, base) : [rel];
  }).sort();
}
const hashes = (dir) => Object.fromEntries(walk(dir).filter((f) => f !== LOCK).map((f) => [f, hashFile(path.join(dir, f))]));
export const draftHash = (runDir) => (walk(draftDir(runDir)).length ? sha(JSON.stringify(hashes(draftDir(runDir)))) : null);

export function readLock(root) {
  try { return JSON.parse(fs.readFileSync(path.join(root, LOCK), 'utf8')); } catch { return null; }
}

export function python() {
  return ['python', 'python3', 'py'].find((p) => spawnSync(p, ['-c', 'import hypothesis, pytest'], { stdio: 'ignore' }).status === 0) || null;
}
export const defaultChecks = () => ({
  spec: 'lake -d spec build --wfail',
  oracle: `${python() || 'python'} -B -m pytest -q -p no:cacheprovider tests/test_differential.py`,
});

/** Starts a draft from the project's own spec if it has one, otherwise from the wallet example. */
export function initDraft(root, runDir) {
  const to = draftDir(runDir);
  const lock = readLock(root);
  const from = lock ? root : path.join(ROOT, 'reference', 'oracle');
  const files = lock ? Object.keys(lock.files) : walk(from);
  for (const f of files) {
    fs.mkdirSync(path.dirname(path.join(to, f)), { recursive: true });
    fs.copyFileSync(path.join(from, f), path.join(to, f));
  }
  return { to, own: Boolean(lock) };
}

// --- Is the spec sound? ----------------------------------------------------
/** `lake build --wfail` stops `sorry`, but says nothing about these. */
const FORBIDDEN = [
  [/\b(sorry|admit)\b/, 'leaves something unproven'],
  [/\baxiom\b/, 'assumes something instead of proving it'],
  [/\bnative_decide\b/, 'trusts compiled code instead of a proof'],
  [/\bpartial\b/, 'may never finish; the spec must be total'],
  [/\b(unsafe|implemented_by|extern|opaque|skipKernelTC)\b/, 'lets the program differ from what was proven'],
  [/\b(panic!|unreachable!|unsafeCast)|\]!|\.(get|head|tail|back|toNat|toInt)!/, 'silently returns a default when it goes wrong'],
  [/\bset_option\s+(linter|warn)/, 'hides warnings'],
];

/** Blanks comments and string contents, so that only code is judged. Keeps line numbers. */
export function leanCode(text) {
  let out = '';
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const two = text.slice(i, i + 2);
    if (two === '/-') { depth++; out += '  '; i++; continue; }
    if (depth && two === '-/') { depth--; out += '  '; i++; continue; }
    if (depth) { out += text[i] === '\n' ? '\n' : ' '; continue; }
    if (two === '--') { while (i < text.length && text[i] !== '\n') i++; out += '\n'; continue; }
    if (text[i] === '"') {
      out += '"';
      for (i++; i < text.length && text[i] !== '"'; i++) { if (text[i] === '\\') i++; if (text[i] === '\n') out += '\n'; }
      out += '"';
      continue;
    }
    out += text[i];
  }
  return out;
}

export function scan(dir) {
  const problems = [];
  const files = walk(dir);
  for (const f of NEEDED) if (!files.includes(f)) problems.push(`${f} is missing`);
  if (!files.some((f) => /^spec\/lakefile\.(toml|lean)$/.test(f))) problems.push('spec/lakefile.toml is missing');
  let theorems = [];
  for (const f of files) {
    if (!/^(spec|tests)\//.test(f)) problems.push(`${f} is outside spec/ and tests/`);
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    if (/^spec\/lakefile\./.test(f) && /\brequire\b/.test(text)) problems.push(`${f}: needs an outside package. Use only what ships with Lean`);
    if (!f.endsWith('.lean')) continue;
    leanCode(text).split('\n').forEach((line, i) => {
      for (const [re, why] of FORBIDDEN) if (re.test(line)) problems.push(`${f}:${i + 1}: ${line.match(re)[0].trim()} ${why}`);
    });
    theorems = theorems.concat([...leanCode(text).matchAll(/^\s*theorem\s+(\S+)/gm)].map((m) => m[1]));
  }
  if (files.includes('spec/Spec.lean') && !theorems.length) problems.push('spec/Spec.lean proves nothing. State the rules that must never break as theorems');
  return { problems, theorems };
}

const run = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 28, timeout: 8 * 60 * 1000, ...opts });
  return { ok: r.status === 0, text: `${r.stdout || ''}${r.stderr || ''}${r.error ? r.error.message : ''}`.trim(), out: r.stdout || '' };
};
const tail = (text, n = 30) => text.split('\n').slice(-n).join('\n');

/** Asks Lean itself what every definition in the spec finally rests on. */
const AUDIT = `import Spec
import Lean
open Lean Elab Command
run_cmd do
  let env ← getEnv
  let allowed := [\`\`propext, \`\`Classical.choice, \`\`Quot.sound]
  let mut bad : Array String := #[]
  for (name, data) in env.header.moduleNames.zip env.header.moduleData do
    unless [\`Init, \`Std, \`Lean, \`Lake].contains name.getRoot do
      for c in data.constNames do
        for a in (← liftCoreM (collectAxioms c)) do
          unless allowed.contains a do bad := bad.push s!"{c} rests on {a}"
  unless bad.isEmpty do throwError "{bad.toList.eraseDups.take 10}"
`;

export function examples(dir) {
  const list = JSON.parse(fs.readFileSync(path.join(dir, 'spec', 'examples.json'), 'utf8'));
  if (!Array.isArray(list) || list.some((e) => !e.rule || !e.say || !('input' in e) || !('output' in e))) {
    throw new Error('every entry needs "rule", "say", "input" and "output"');
  }
  return list;
}

const canonical = (v) => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x)
  ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));

/** Stand-ins for the production code, to test the tests before any code exists. */
const AS_SPEC = `import json, os, subprocess
from pathlib import Path
_b = Path(__file__).resolve().parents[1] / "spec" / ".lake" / "build" / "bin" / ("oracle.exe" if os.name == "nt" else "oracle")
_p = subprocess.Popen([str(_b)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf-8")
def call(value):
    _p.stdin.write(json.dumps(value) + "\\n"); _p.stdin.flush()
    return json.loads(_p.stdout.readline())
`;
const AS_WRONG = 'def call(value):\n    return {"error": "ALWAYS_THE_SAME"}\n';

/** Everything that can be known about a draft before code exists. Returns {problems, theorems, examples, notes}. */
export function prove(runDir, checks, say) {
  const dir = draftDir(runDir);
  const { problems, theorems } = scan(dir);
  if (problems.length) return { problems };
  if (!run('lake', ['--version']).ok) return { problems: ['Lean is not installed. The user can install it from https://lean-lang.org/install/ and then restart this tool'] };
  const spec = path.join(dir, 'spec');
  const built = run('lake', ['-d', 'spec', 'build', '--wfail'], { cwd: dir });
  if (!built.ok) return { problems: [`the spec does not build cleanly:\n${tail(built.text)}`] };
  say('PASS  the spec builds with zero warnings');

  const auditFile = path.join(spec, '.lake', 'FikrAudit.lean');
  fs.writeFileSync(auditFile, AUDIT);
  const audit = run('lake', ['env', 'lean', auditFile], { cwd: spec });
  if (!audit.ok) return { problems: [`the proofs rest on something unproven:\n${tail(audit.text, 12)}`] };
  say(`PASS  nothing in it rests on an unproven assumption; proven: ${theorems.join(', ')}`);

  let list;
  try { list = examples(dir); } catch (e) { return { problems: [`spec/examples.json: ${e.message}`] }; }
  const bin = run(path.join(spec, '.lake', 'build', 'bin', EXE), [], { input: list.map((e) => JSON.stringify(e.input)).join('\n') + '\n', cwd: spec });
  const answers = bin.out.trim().split('\n');
  const wrong = list.flatMap((e, i) => {
    let got;
    try { got = canonical(JSON.parse(answers[i])); } catch { got = answers[i] || '(nothing)'; }
    return got === canonical(e.output) ? [] : [`example ${i + 1} (${e.rule}, ${e.say}): it says ${canonical(e.output)}, but the spec answers ${got}`];
  });
  if (wrong.length) return { problems: wrong };
  if (!list.some((e) => 'ok' in Object(e.output)) || !list.some((e) => 'error' in Object(e.output))) return { problems: ['the examples need at least one accepted and one refused case'] };
  say(`PASS  the spec gives the stated answer for all ${list.length} examples`);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fikr oracle '));
  try {
    fs.cpSync(dir, tmp, { recursive: true });
    const target = path.join(tmp, 'tests', 'oracle_target.py');
    const env = { ...process.env, CI: '1' };
    fs.writeFileSync(target, AS_SPEC);
    const good = run(checks.oracle, [], { cwd: tmp, shell: true, env });
    if (!good.ok) return { problems: [`the differential tests fail even when the code is the spec itself, so they are wrong (or Python, pytest or hypothesis is missing):\n${tail(good.text)}`] };
    fs.writeFileSync(target, AS_WRONG);
    if (run(checks.oracle, [], { cwd: tmp, shell: true, env }).ok) return { problems: ['the differential tests pass for code that always gives the same wrong answer, so they test nothing'] };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
  }
  say('PASS  the differential tests accept the spec itself and refuse a wrong program');
  return { problems: [], theorems, examples: list };
}

// --- The lock --------------------------------------------------------------
/** Copies the approved draft into the project. Returns the paths to commit, and a way back. */
export function install(root, runDir, covers, checks) {
  const from = draftDir(runDir);
  const files = hashes(from);
  const old = Object.keys(readLock(root)?.files || {});
  const touched = [...new Set([...Object.keys(files), ...old, LOCK])];
  const before = new Map(touched.map((f) => [f, fs.existsSync(path.join(root, f)) ? fs.readFileSync(path.join(root, f)) : null]));
  const put = (f, data) => { const p = path.join(root, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, data); };
  for (const f of old) if (!files[f]) fs.rmSync(path.join(root, f), { force: true });
  for (const f of Object.keys(files)) put(f, fs.readFileSync(path.join(from, f)));
  const lock = { about: 'Written by Fikr. The files below were approved by the user and may only change through a newly approved plan.', covers, checks: { spec: checks.spec, oracle: checks.oracle }, files };
  put(LOCK, JSON.stringify(lock, null, 2) + '\n');
  // Reuse what was built while drafting, so the first check is quick.
  const cache = path.join(from, 'spec', '.lake', 'build');
  if (fs.existsSync(cache)) fs.cpSync(cache, path.join(root, 'spec', '.lake', 'build'), { recursive: true, force: true });
  return { lock, touched, undo: () => { for (const [f, data] of before) if (data) put(f, data); else fs.rmSync(path.join(root, f), { force: true }); } };
}

/** Files that could switch the tests off without touching them. */
const RUNNER = /(^|\/)(conftest\.py|pytest\.ini|\.pytest\.ini|tox\.ini|sitecustomize\.py|usercustomize\.py|setup\.cfg|pyproject\.toml)$/;
export function runnerFiles(root, files) {
  const out = {};
  for (const f of files.filter((x) => RUNNER.test(x) && fs.existsSync(path.join(root, x)))) {
    let text = fs.readFileSync(path.join(root, f), 'utf8').replace(/\r\n/g, '\n');
    if (/(pyproject\.toml|setup\.cfg)$/.test(f)) text = text.split(/^(?=\[)/m).filter((s) => /^\[(tool[.:])?"?pytest/.test(s)).join('');
    if (text) out[f] = sha(text);
  }
  return out;
}

const BORROWS = /\.lake\b|oracle\.lock|oracle_target|test_differential|ORACLE_EXAMPLES|PYTEST_CURRENT_TEST|bin[\\/]+oracle\b/;

/** What breaks the deal: a changed spec or harness, a changed test runner, or code that peeks at the tests. */
export function violations(root, oracle, files, changed) {
  const out = [];
  for (const [f, h] of Object.entries(oracle.files)) {
    const p = path.join(root, f);
    if (!fs.existsSync(p)) out.push(`${f} is gone`);
    else if (hashFile(p) !== h) out.push(`${f} is not what the user approved`);
  }
  for (const f of files) if (/^spec\//i.test(f) && !oracle.files[f] && f !== LOCK) out.push(`${f} was added to the locked spec folder`);
  const now = runnerFiles(root, files);
  for (const f of new Set([...Object.keys(now), ...Object.keys(oracle.runner || {})])) {
    if (now[f] !== oracle.runner?.[f]) out.push(`${f} changes how the tests run`);
  }
  for (const f of changed) {
    const p = path.join(root, f);
    if (oracle.files[f] || f === LOCK || /\.(md|txt|ya?ml)$/i.test(f) || !fs.existsSync(p) || fs.statSync(p).size > 1 << 20) continue;
    const hit = fs.readFileSync(p, 'utf8').match(BORROWS);
    if (hit) out.push(`${f} refers to the spec or its tests ("${hit[0]}"). Production code must stand on its own`);
  }
  return out;
}

// --- Would the tests notice a mistake? -------------------------------------
const SWAPS = [
  [/===/g, '!=='], [/!==/g, '==='], [/(?<![=!<>])==(?!=)/g, '!='], [/!=(?!=)/g, '=='],
  [/<=(?!>)/g, '<'], [/>=(?!=)/g, '>'], [/(?<=\s)<(?=\s)/g, '<='], [/(?<=\s)>(?=\s)/g, '>='],
  [/(?<=\s)\+(?=\s)/g, '-'], [/(?<=\s)-(?=\s)/g, '+'], [/(?<=\s)and(?=\s)/g, 'or'], [/(?<=\s)or(?=\s)/g, 'and'],
  [/&&/g, '||'], [/\|\|/g, '&&'], [/\bTrue\b/g, 'False'], [/\bFalse\b/g, 'True'], [/\btrue\b/g, 'false'], [/\bfalse\b/g, 'true'],
  [/(?<![\w.])\d[\d_]*(?![\w.])/g, (m) => String(Number(m.replaceAll('_', '')) + 1)],
];

export function mistakes(file, text) {
  const out = [];
  let inDoc = false;
  text.split('\n').forEach((line, n) => {
    const quotes = (line.match(/"""|'''/g) || []).length;
    if (inDoc || quotes) { if (quotes % 2) inDoc = !inDoc; return; }
    if (/^\s*(#|\/\/|\*|\/\*|import\b|from\b|use\b|using\b|package\b)/.test(line)) return;
    // Strings and trailing comments are blanked, so that only code is changed.
    const code = line.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`[^`]*`/g, (s) => ' '.repeat(s.length)).replace(/(\s#|\/\/).*$/, (s) => ' '.repeat(s.length));
    for (const [re, to] of SWAPS) {
      for (const m of code.matchAll(re)) {
        const with_ = typeof to === 'function' ? to(m[0]) : to;
        out.push({ file, line: n + 1, column: m.index, from: m[0], to: with_, text: line.slice(0, m.index) + with_ + line.slice(m.index + m[0].length) });
      }
    }
  });
  return out.sort((a, b) => a.line - b.line || a.column - b.column);
}

/** Plants one small mistake at a time in a throwaway copy, and counts how many the differential tests catch. */
export function plant(root, git, oracle, say, limit = 24, budget = 7 * 60 * 1000) {
  const covers = oracle.covers.filter((f) => fs.existsSync(path.join(root, f)));
  const all = covers.flatMap((f) => mistakes(f, fs.readFileSync(path.join(root, f), 'utf8')));
  const step = Math.max(1, all.length / limit);
  const chosen = Array.from({ length: Math.min(limit, all.length) }, (_, i) => all[Math.floor(i * step)]);
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fikr mistakes ')), 'copy');
  const links = [];
  const until = Date.now() + budget;
  const test = () => spawnSync(oracle.checks.oracle, {
    cwd: dir, shell: true, stdio: 'ignore', timeout: 90000, env: { ...process.env, CI: '1', ORACLE_EXAMPLES: '300' },
  }).status === 0;
  try {
    git(['worktree', 'add', '-q', '--detach', dir, 'HEAD']);
    fs.cpSync(path.join(root, 'spec', '.lake'), path.join(dir, 'spec', '.lake'), { recursive: true });
    for (const d of ['node_modules', '.venv', 'venv', 'vendor']) {
      if (fs.existsSync(path.join(root, d)) && !fs.existsSync(path.join(dir, d))) { fs.symlinkSync(path.join(root, d), path.join(dir, d), 'junction'); links.push(path.join(dir, d)); }
    }
    if (!test()) return { error: 'the differential tests do not pass in a clean copy of the last commit, so nothing can be learned from planted mistakes' };
    let caught = 0;
    let tried = 0;
    const missed = [];
    for (const m of chosen) {
      if (Date.now() > until) break;
      const p = path.join(dir, m.file);
      const original = fs.readFileSync(p, 'utf8');
      const lines = original.split('\n');
      lines[m.line - 1] = m.text;
      fs.writeFileSync(p, lines.join('\n'));
      tried++;
      if (test()) { missed.push(`${m.file}:${m.line}: ${m.text.trim()}`); say(`MISSED  ${missed.at(-1)}`); } else caught++;
      fs.writeFileSync(p, original);
    }
    return { caught, tried, missed };
  } finally {
    for (const l of links) fs.rmSync(l, { force: true });
    git(['worktree', 'remove', '--force', dir]);
    fs.rmSync(path.dirname(dir), { recursive: true, force: true, maxRetries: 3 });
  }
}
