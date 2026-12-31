// Verified mode: a Lean 4 spec, differential tests against it, and the lock that keeps both honest.
// Drafts live in the run folder under oracle/, laid out exactly as they will be in the project.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { decode } from './diff.mjs';
import { asksIfTested } from './integrity.mjs';
import { read } from './lexer.mjs';
import { ROOT } from './render.mjs';
import { langOf } from './standards.mjs';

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
    theorems = theorems.concat([...leanCode(text).matchAll(/^\s*(?:@\[[^\n]*\]\s*)?(?:(?:private|protected|noncomputable|nonrec|scoped|local)\s+)*theorem\s+(\S+)/gm)].map((m) => m[1]));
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

/** Reads one JSON answer per example from the spec's output, also when an answer spans several lines. */
export function readAnswers(out) {
  const lines = String(out).replace(/\r\n?/g, '\n').split('\n');
  const answers = [];
  const parse = (text) => { try { return { value: JSON.parse(text) }; } catch { return null; } };
  let at = 0;
  while (true) {
    while (at < lines.length && !lines[at].trim()) at++;
    if (at >= lines.length) break;
    const start = at;
    let text = lines[at];
    let parsed = parse(text);
    if (!parsed && /^\s*[{[]/.test(text)) {
      let depth = 0, inStr = false, esc = false;
      const scan = (s) => {
        for (const ch of s) {
          if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; }
          else if (ch === '"') inStr = true;
          else if (ch === '{' || ch === '[') depth++;
          else if (ch === '}' || ch === ']') depth--;
        }
      };
      scan(text);
      while (depth > 0 && at + 1 < lines.length) { at++; text += `\n${lines[at]}`; scan(lines[at]); }
      parsed = parse(text);
    }
    if (parsed) { answers.push(parsed); at++; continue; }
    answers.push({ error: text.trim() || '(nothing)' });
    at = start + 1;
  }
  return answers;
}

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
  if (!bin.ok) return { problems: [`the spec failed while answering the examples:\n${tail(bin.text)}`] };
  const answers = readAnswers(bin.out);
  const wrong = list.flatMap((e, i) => {
    const answer = answers[i];
    const head = `example ${i + 1} (${e.rule}, ${e.say})`;
    if (!answer) return [`${head}: the spec gave no answer (it gave ${answers.length} for ${list.length} examples)`];
    if ('error' in answer) return [`${head}: the spec gave an unreadable answer (${answer.error}), not JSON`];
    const got = canonical(answer.value);
    return got === canonical(e.output) ? [] : [`${head}: it says ${canonical(e.output)}, but the spec answers ${got}`];
  });
  if (wrong.length) return { problems: wrong };
  if (answers.length > list.length) return { problems: [`the spec gave ${answers.length} answers for ${list.length} examples; it must answer each example once`] };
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
/** A path or setting that reaches the spec from inside a text. */
const BORROWS_PATHS = /\.lake\b|oracle\.lock|ORACLE_EXAMPLES|PYTEST_CURRENT_TEST|bin[\\/]+oracle\b/;
/** The tests as a file or as a module, as an import or a command has them inside a text. Prose that mentions them is fine. */
const BORROWS_NAMES = /(["'`])[^"'`\s]*\b(?:oracle_target|test_differential)(?![A-Za-z0-9_])[^"'`\s]*\1|\btests?[\\/.]+(?:oracle_target|test_differential)\b|\b(?:oracle_target|test_differential)\.(?:py|[cm]?[jt]sx?)\b/;
/** Files that hold settings and no code. A script entry that runs the approved tests is no way to look at them. */
const SETTINGS_ONLY = /\.(?:jsonc?|toml|cfg|ini|lock|xml)$|(^|\/)(?:Makefile|justfile)$/i;
/** Python texts that stand alone as a statement, such as docstrings. No value is made of them, unless the code asks for its __doc__. */
function withoutDocstrings(code, spoken) {
  if (/__doc__|\bgetdoc\b/.test(code)) return spoken;
  let depth = 0;
  let seen = 0;
  return spoken.replace(/^[ \t]*[rRuUbB]{0,2}(?:"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')[ \t]*;?[ \t]*$/gm, (text, at) => {
    for (; seen < at; seen++) depth += '([{'.includes(code[seen]) ? 1 : ')]}'.includes(code[seen]) ? -1 : 0;
    return depth > 0 || /\\[ \t]*\r?\n$/.test(code.slice(0, at)) ? text : text.replace(/[^\n]/g, ' ');
  });
}
/** Code without comments or string contents, and code without comments and docstrings. Remarks may mention the spec. */
function borrowTexts(file, text) {
  const lang = langOf(file);
  if (lang) {
    const { code, spoken } = read(lang, text);
    return { code, spoken: lang === 'py' ? withoutDocstrings(code, spoken) : spoken };
  }
  // In an unknown language, only what is certainly a comment is left out: a whole line or block that starts with a comment mark.
  const code = text.replace(/^[ \t]*\/\*[\s\S]*?\*\/[ \t]*$|^[ \t]*<!--[\s\S]*?-->[ \t]*$/gm, ' ').replace(/^[ \t]*(?:\/\/|#(?=[\s!#])|--(?=\s)|;;).*$/gm, ' ');
  return { code, spoken: code };
}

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
    const text = decode(fs.readFileSync(p));
    if (oracle.covers.includes(f) && asksIfTested(f, text)) out.push(`${f} asks whether it is being tested. Its answers must be the same for everyone`);
    const seen = borrowTexts(f, text);
    const hit = SETTINGS_ONLY.test(f) ? text.match(BORROWS_PATHS) : seen.code.match(BORROWS) || seen.spoken.match(BORROWS_PATHS) || seen.spoken.match(BORROWS_NAMES);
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

/** Plants one small mistake at a time in a clean copy, and counts how many the differential tests catch. */
export function plant({ dir, env }, oracle, say, limit = 24, budget = 7 * 60 * 1000) {
  const covers = oracle.covers.filter((f) => fs.existsSync(path.join(dir, f)));
  const all = covers.flatMap((f) => mistakes(f, fs.readFileSync(path.join(dir, f), 'utf8')));
  const step = Math.max(1, all.length / limit);
  const chosen = Array.from({ length: Math.min(limit, all.length) }, (_, i) => all[Math.floor(i * step)]);
  const until = Date.now() + budget;
  const test = () => spawnSync(oracle.checks.oracle, {
    cwd: dir, shell: true, stdio: 'ignore', timeout: 90000, env: { ...env, ORACLE_EXAMPLES: '300' },
  }).status === 0;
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
    try {
      fs.writeFileSync(p, lines.join('\n'));
      tried++;
      if (test()) { missed.push(`${m.file}:${m.line}: ${m.text.trim()}`); say(`MISSED  ${missed.at(-1)}`); } else caught++;
    } finally {
      fs.writeFileSync(p, original);
    }
  }
  return { caught, tried, missed, available: all.length };
}
