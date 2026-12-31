// Keeps a run honest about its own proof. An agent that cannot make a check pass may be tempted to change the check, so
// how the checks run is fixed when the user approves the plan, and every weakened test is put in front of the reviewer.
import crypto from 'node:crypto';
import { read } from './lexer.mjs';
import { TESTS } from './risk.mjs';
import { closing, langOf } from './standards.mjs';

const sha = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// --- What each check really runs ---------------------------------------------
/** Settings files that decide what a test runner, linter, type checker or build looks at. */
const SETTINGS = new RegExp([
  String.raw`(vitest|jest|playwright|cypress|karma|ava|wdio|stryker|eslint|prettier|stylelint)[.-](config|conf|workspace|setup)[^/]*`, String.raw`\.(mocharc|eslintrc|prettierrc|stylelintrc|nycrc|c8rc|swcrc)[^/]*`, String.raw`\.(eslintignore|prettierignore|coveragerc|flake8|pylintrc|rspec|bandit)`,
  String.raw`(ts|js)config[^/]*\.json`, String.raw`biome\.jsonc?`, String.raw`\.?oxlintrc\.json`, String.raw`(turbo|nx|lerna)\.json`,
  String.raw`\.?(pytest|mypy|tox)\.ini`, String.raw`\.?ruff\.toml`, 'pyrightconfig\\.json', 'noxfile\\.py', String.raw`\.golangci\.(ya?ml|toml|json)`, String.raw`\.?(clippy|rustfmt)\.toml`,
  String.raw`(phpunit|phpcs|psalm)[^/]*\.xml(\.dist)?`, String.raw`phpstan[^/]*\.neon(\.dist)?`, String.raw`\.rubocop[^/]*\.yml`, String.raw`(checkstyle|pmd|spotbugs)[^/]*\.xml`, 'analysis_options\\.yaml', 'dart_test\\.yaml', String.raw`[^/]*\.runsettings`, 'Directory\\.Build\\.props',
].map((p) => `(^|/)${p}$`).join('|'), 'i');
const RUNNERS = [[/\bmake\b/, /(^|\/)(GNU)?[Mm]akefile$/], [/\bjust\b/, /(^|\/)\.?[Jj]ustfile$/], [/\btask\b/, /(^|\/)[Tt]askfile\.ya?ml$/], [/\brake\b/, /(^|\/)Rakefile$/]];
/** Parts of files that hold other things too: only what matches counts. */
const PARTS = [
  [/(^|\/)pyproject\.toml$/, (t) => t.split(/^(?=\[)/m).filter((s) => /^\[tool\.(pytest|ruff|mypy|pylint|flake8|coverage|black|isort|pyright|tox|poe|taskipy|hatch\.envs|pdm\.scripts)\b/.test(s)).join('')],
  [/(^|\/)setup\.cfg$/, (t) => t.split(/^(?=\[)/m).filter((s) => /^\[(tool:pytest|flake8|mypy|coverage|pylint|isort)/.test(s)).join('')],
  [/(^|\/)Cargo\.toml$/, (t) => t.split(/^(?=\[)/m).filter((s) => /^\[(workspace\.)?lints|^\[profile\.test/.test(s)).join('')],
  [/(^|\/)conftest\.py$/, (t) => grep(t, /collect_ignore|\bdef pytest_(collection|ignore|runtest|pyfunc|configure|cmdline|session|report|generate)\w*|deselect|os\._exit|sys\.exit/)],
  [/(^|\/)(spec_helper|rails_helper|test_helper)\.rb$/, (t) => grep(t, /filter_run|exclude|exit!?|at_exit|raise_errors|fail_if_no_examples/)],
  [/(^|\/)(build\.gradle(\.kts)?|pom\.xml)$/, (t) => grep(t, /skipTests|maven\.test\.skip|testFailureIgnore|ignoreFailures|useJUnit|<exclude|exclude\s|surefire|failsafe|enabled\s*=\s*false|checkstyle|onlyIf/i)],
  [/(^|\/)vite\.config\.[a-z]+$/, (t) => (/\btest\s*:/.test(t) ? t : '')],
];
const grep = (text, re) => text.split('\n').filter((l) => re.test(l)).map((l) => l.trim()).join('\n');
/** Whether a definition is a setting. A script can be the missing half of an approved check, but a new setting changes checks that worked. */
const isSetting = (name) => SETTINGS.test(name) || PARTS.some(([re]) => re.test(name)) || /package\.json, "/.test(name);
/** Settings that tools keep inside package.json. */
const TOOL_KEYS = ['jest', 'vitest', 'mocha', 'ava', 'c8', 'nyc', 'tap', 'eslintConfig', 'eslintIgnore', 'stylelint', 'prettier'];
/** Scripts beside the code. One inside the source is part of the work, not of the checks. */
const HELPER = /^(?!(.*\/)?(src|lib|app|pkg|internal|cmd)\/)((.*\/)?(scripts?|bin|tools?|ci|build|hack|dev|\.github)\/.*|(?!(index|main|app|server|cli|manage)\.)[^/]+)\.(sh|bash|ps1|bat|cmd|[cm]?js|[cm]?ts|py|rb|php|pl)$/i;

/** Names in `all` that `text` calls, also through patterns such as lint:*. */
const called = (text, all) => all.filter((name) => new RegExp(`(^|[\\s"'\`;&|(])${escape(name)}($|[\\s"'\`;&|)])`).test(text)
  || [...text.matchAll(/([\w:.-]+:)\*+/g)].some(([, start]) => name.startsWith(start)));

/**
 * Describes everything that decides what the checks do, as {name: text or hash}. `files` are the project's paths and
 * `load` reads one. A script that a check names but that does not exist yet is null.
 */
export function definitions(files, load, checks) {
  const out = {};
  let text = Object.values(checks).join('\n');
  const packages = files.filter((f) => /(^|\/)package\.json$/.test(f)).map((f) => { try { return [f, JSON.parse(load(f).replace(/^\uFEFF/, ''))]; } catch { return [f, {}]; } });
  const known = new Set();
  for (let size = -1; size !== known.size;) {
    size = known.size;
    if (/\b(npm|pnpm|yarn|bun)\s+(t|tst|test)\b/.test(text)) text += ' test ';
    for (const [file, { scripts = {} }] of packages) {
      const names = called(text, Object.keys(scripts));
      for (const name of names.flatMap((n) => [n, `pre${n}`, `post${n}`])) {
        const id = `${file}, script "${name}"`;
        if (typeof scripts[name] === 'string' && !known.has(id)) { known.add(id); out[id] = scripts[name]; text += `\n${scripts[name]}`; }
      }
    }
  }
  for (const [, name] of Object.values(checks).join('\n').matchAll(/\b(?:npm|pnpm|yarn|bun) run ([\w:.-]+)/g)) if (packages.length && !Object.keys(out).some((k) => k.endsWith(`, script "${name}"`))) out[`package.json, script "${name}"`] = null;
  for (const [file, json] of packages) for (const key of TOOL_KEYS) if (json[key]) out[`${file}, "${key}"`] = sha(JSON.stringify(json[key]));
  for (const file of files) {
    const part = PARTS.find(([re]) => re.test(file));
    const mine = part ? part[1](clean(load(file))) : SETTINGS.test(file) || RUNNERS.some(([used, re]) => used.test(text) && re.test(file)) || (HELPER.test(file) && !TESTS.test(file) && text.includes(file)) ? clean(load(file)) : '';
    if (mine) out[file] = sha(mine);
  }
  return out;
}
const clean = (text) => text.replace(/\r\n/g, '\n');

/** What differs between two sets of definitions, as {name, file, now, text}. `fresh` was not there before, and `fills` says that it may be written without asking. */
export function redefined(before, now) {
  const shown = (v) => (v === undefined || v === null ? 'nothing' : /^[0-9a-f]{16}$/.test(v) ? null : `"${v}"`);
  return [...new Set([...Object.keys(before), ...Object.keys(now)])].filter((name) => (before[name] ?? null) !== (now[name] ?? null)).map((name) => {
    const [was, is] = [shown(before[name]), shown(now[name])];
    const file = name.split(', ')[0];
    const fresh = before[name] === undefined || before[name] === null;
    // npm runs a new "pretest" along with a "test" that was approved without it.
    const [, start, rest] = name.match(/^(.*, script ")(?:pre|post)(.+)$/) || [];
    return { name, file, fresh, now: now[name], fills: fresh && !isSetting(name) && !before[`${start}${rest}`], text: was === null && is === null ? `${name}: changed` : fresh ? `${name}: new${is && is !== 'nothing' ? `, ${is}` : ''}` : is === 'nothing' ? `${name}: removed` : `${name}: ${was} is now ${is}` };
  });
}

/** Says why a command can never fail, or null. */
export const hollow = (command) => (/^\s*(true|:|exit 0|echo\b[^&|;]*|node -e ["']?0?["']?|cmd \/c exit 0)\s*$/.test(command) ? 'does nothing'
  : /\|\|\s*(true|:|exit 0|echo\b)|;\s*(true|exit 0)\s*$|--passWithNoTests|--exit-zero|--no-error-on-unmatched-pattern|-DskipTests|--co\b|--collect-only|--listTests/.test(command) ? 'can pass although something is wrong' : null);

// --- Tests that prove less than before -----------------------------------------
const NAMES = {
  js: /(?<![.\w])(?:it|test|specify)(?:\.(?!skip|todo|only)\w+)*\s*\(\s*(["'`])((?:\\.|(?!\1)[^\\\n])*)\1|(?<![.\w])(?:it|test|specify)\.(?:skip|todo|only)\s*\(\s*(["'`])((?:\\.|(?!\3)[^\\\n])*)\3/g,
  py: /^[ \t]*(?:async\s+)?def\s+(test_\w*)/gm, go: /^func\s+((?!TestMain\b)(?:Test|Fuzz)\w+)/gm, rs: /#\[(?:\w+::)*test\b[^\]]*\](?:\s*#\[[^\]]*\])*\s*(?:pub\s+)?(?:async\s+)?fn\s+(\w+)/g,
  java: /@(?:Test|ParameterizedTest|RepeatedTest)\b[^{;]*?\bvoid\s+(\w+)/g, kt: /@(?:Test|ParameterizedTest)\b[^{;=]*?\bfun\s+(`[^`]+`|\w+)/g, cs: /\[(?:Fact|Theory|Test|TestCase|TestMethod)\b[^{;]*?\b(?:void|Task)\s+(\w+)/g,
  php: /\bfunction\s+(test\w+)|#\[Test\][^{;]*?\bfunction\s+(\w+)/g, rb: /^[ \t]*(?:it|test|specify)\s+(["'])(.*?)\1|^[ \t]*def\s+(test_\w+)/gm, dart: /(?<![.\w])test(?:Widgets)?\s*\(\s*(["'])(.*?)\1/g,
};
const SKIPS = /(?<![.\w])(?:it|test|describe|suite|context|specify)\.(?:skip|todo|fixme|failing)\b|(?<![.\w])x(?:it|test|describe)\s*\(|@pytest\.mark\.(?:skip|xfail)\w*|\bpytest\.(?:skip|xfail|importorskip)\s*\(|@(?:unittest\.)?skip(?:If|Unless)?\b|\bself\.skipTest\(|\bt\.Skip(?:f|Now)?\(|\btesting\.Short\(\)|#\[ignore\b|@(?:Disabled|Ignore)\b|\[Ignore\b|\bSkip\s*=\s*"|\bmarkTest(?:Skipped|Incomplete)\(|^[ \t]*(?:skip|pending)\b(?:\s+["'(]|\s*$)|\bskip:\s*(?:true|["'])/gm;
const ONLY = /(?<![.\w])(?:it|test|describe|suite|context)\.only\b|(?<![.\w])f(?:it|describe)\s*\(|\bfocus:\s*true/g;
const ASSERT = /\bexpect\w*\s*[(<.]|\bassert\w*\b|\bshould\b|\bverify\w*\s*\(|\b(?:t|tb)\.(?:Error|Fatal|Fail)\w*\(|\brequire\.\w+\(|\braises\b|\bAssert\.|\.to(?:Be|Equal|Throw|Match|Have)\w*\(|\bfail\s*\(|panic!/;
/** A call that, by its name, checks something for the test. */
const HELPS = /\b\w*(?:assert|expect|check|verify|should|must|ensure|equal|match|throws|reject|snapshot|golden)\w*\s*\(|(?<![.\w])(?:is|ok|not|same|deepEqual|t\.\w+)\s*\(/i;
const EMPTY_PROOF = /\bexpect\(\s*(true|false|null|\d+|"[^"]*"|'[^']*')\s*\)\.to(?:Be|Equal|StrictEqual)\(\s*\1\s*\)|\bexpect\(\s*(?:true|1)\s*\)\.toBeTruthy\(|^\s*assert\s+(?:True|1)\s*(?:$|,|#)|\bassert(?:True|_true)?\(\s*(?:true|True|1)\s*\)|\bassert(?:Equals?|_eq!|_equal|Same)\(\s*(\d+|true|"[^"]*")\s*,\s*\2\s*\)|\bassert\s+(\d+|"[^"]*")\s*==\s*\3\s*$|\bassert!\(\s*true\s*\)/;
/** Code that behaves differently when it is being tested. */
const WATCHES = /NODE_ENV\b["'\]]*\s*[!=]==?\s*["'`]test|\bprocess\.env\.(?:CI|VITEST\w*|JEST_WORKER_ID|NODE_TEST_CONTEXT|PLAYWRIGHT\w*)\b|import\.meta\.(?:vitest|env\.(?:VITEST|TEST))\b|PYTEST_(?:CURRENT_TEST|VERSION)|["'](?:_?pytest|unittest|hypothesis)["']\s+(?:not\s+)?in\s+sys\.modules|sys\.modules\b.{0,40}(?:pytest|unittest|hypothesis)|\btesting\.Testing\(\)|flag\.Lookup\(\s*"test\.|\brunningUnitTests\(|\bRails\.env\.test\?|ORACLE_EXAMPLES|\bcfg!\(\s*test\s*\)/;
/** Whether source code looks for signs of a test run. */
export const asksIfTested = (file, text) => WATCHES.test(langOf(file) ? read(langOf(file), clean(text)).spoken : text) || /\b(?:hypothesis|_?pytest|unittest)\b/.test(langOf(file) === 'py' ? read('py', clean(text)).spoken : '');
/** Answers that a tool recorded, and that later runs are compared with. */
export const RECORDED = /\.(snap|golden|approved\.\w+)$|(^|\/)(__snapshots__|__image_snapshots__|testdata|golden|goldens)\//i;
const CI = /^\.github\/workflows\/|^\.gitlab-ci\.yml$|^(azure-pipelines|bitbucket-pipelines|\.travis|appveyor)\.ya?ml$|^\.circleci\/|(^|\/)Jenkinsfile$/i;
const ORDERS = /(^|\/)(CLAUDE|AGENTS|GEMINI|COPILOT|copilot-instructions)(\.local)?\.md$|(^|\/)\.(claude|codex|cursor|gemini|windsurf|opencode|grok)\/|(^|\/)\.cursorrules$/i;
const TESTLIKE = /(^|\/)[^/]*(Tests?|IT|Spec)\.(java|kt|cs|php|swift|scala)$|(^|\/)[^/]*_spec\.rb$/;
/** Whether a file holds tests, or helps them. */
export const isTestFile = (file) => TESTS.test(file) || TESTLIKE.test(file);

const all = (text, re) => [...text.matchAll(re)];
const names = (text, lang) => (NAMES[lang] ? all(text, NAMES[lang]).map((m) => ({ at: m.index, end: m.index + m[0].length, name: m.slice(1).filter((x) => x && !/^["'`]$/.test(x)).at(-1) || '' })) : []);
const some = (given, n = 3, list = [...new Set(given)]) => `${list.slice(0, n).map((x) => `"${x.slice(0, 70)}"`).join(', ')}${list.length > n ? ` and ${list.length - n} more` : ''}`;
const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** Where the body of a test starts and ends, or null when that is unclear. `code` is without text contents. */
function span(lang, code, test) {
  if (lang === 'py') {
    const [line] = code.slice(test.at).split('\n', 1);
    const depth = line.match(/^\s*/)[0].length;
    let at = test.at + line.length + 1;
    for (const l of code.slice(at).split('\n')) {
      if (l.trim() && !/^\s*[)\]}]/.test(l) && l.match(/^\s*/)[0].length <= depth) break;
      at += l.length + 1;
    }
    return [test.at + line.length, Math.min(at, code.length)];
  }
  if (lang === 'rb') return null;
  let from = test.end;
  if (lang === 'js') {
    // The braces in ({ page }) => { belong to the arguments, so the body starts behind the arrow or the function's brackets.
    const head = code.slice(from, from + 2000).match(/=>\s*|\bfunction\b[^(]*\([^)]*\)\s*/);
    if (!head) return null;
    from += head.index + head[0].length;
    if (code[from] !== '{') { let deep = 0; let to = from; for (; to < code.length && deep >= 0; to++) { if ('([{'.includes(code[to])) deep++; else if (')]}'.includes(code[to])) deep--; } return [from, to]; }
  }
  const open = code.indexOf('{', from);
  return open < 0 ? null : [open + 1, closing(code, open + 1)];
}
const body = (lang, code, test) => { const at = span(lang, code, test); return at && code.slice(...at); };

/**
 * Compares the tests of two trees. `changes` are {status, file, before, after}, with the text of each side or null.
 * Returns {key, text} for everything that proves less than it did, or that could hide a broken program.
 */
export function weakened(changes) {
  const out = [];
  const add = (kind, file, text) => out.push({ key: sha(`${kind}\0${file}\0${text}`), text: `${file}: ${text}` });
  const tests = changes.filter((c) => isTestFile(c.file) && !RECORDED.test(c.file) && langOf(c.file));
  const seen = new Map(tests.map((c) => {
    const lang = langOf(c.file);
    const side = (text) => { if (text === null) return { names: [], code: '', spoken: '' }; const r = read(lang, clean(text)); return { ...r, names: names(r.spoken, lang) }; };
    return [c.file, { lang, was: side(c.before), is: side(c.after) }];
  }));
  const now = new Set([...seen.values()].flatMap(({ is }) => is.names.map((n) => n.name)));
  for (const { file, after, before } of tests) {
    const { lang, was, is } = seen.get(file);
    const gone = was.names.map((n) => n.name).filter((n) => n && !now.has(n));
    if (after === null) { if (gone.length || !was.names.length) add('deleted', file, `deleted${gone.length ? `, with ${count(gone.length, 'test')}: ${some(gone)}` : ''}`); continue; }
    if (gone.length) add('gone', file, `${count(gone.length, 'test')} removed or renamed: ${some(gone)}`);
    for (const [re, what] of [[SKIPS, 'newly skipped'], [ONLY, 'marked to run alone, so the others in the file do not']]) {
      const more = all(is.code, re).length - all(was.code, re).length;
      if (more > 0) add(what, file, `${count(more, 'place')} ${what}`);
    }
    const lines = (t) => t.split('\n').filter((l) => ASSERT.test(l)).map((l) => l.slice(l.search(ASSERT)).trim());
    const bare = (l) => l.replace(/\s+/g, '');
    const kept = lines(is.spoken).map(bare);
    // The assertions of a test that is gone went with it, and that was said above.
    let rest = was.spoken;
    for (const n of was.names.filter((x) => gone.includes(x.name)).reverse()) { const at = span(lang, was.code, n); if (at) rest = rest.slice(0, at[0]) + rest.slice(at[1]); }
    const lost = lines(rest).filter((l) => { const i = kept.indexOf(bare(l)); if (i >= 0) kept.splice(i, 1); return i < 0; });
    if (lost.length && before !== null) add('asserts', file, `${count(lost.length, 'existing assertion')} changed or removed: ${some(lost, 2)}`);
    const older = new Set(was.names.map((n) => n.name));
    const bodies = is.names.map((n) => ({ ...n, code: body(lang, is.code, n), old: older.has(n.name) }));
    const changedBody = (n) => { const o = was.names.find((x) => x.name === n.name); return !o || body(lang, was.code, o) !== n.code; };
    const idle = bodies.filter((n) => n.code !== null && !ASSERT.test(n.code) && !HELPS.test(n.code) && changedBody(n)).map((n) => n.name);
    if (idle.length) add('idle', file, `${count(idle.length, 'test')} without any assertion: ${some(idle)}`);
    const bareLines = is.code.split('\n');
    const empty = is.spoken.split('\n').filter((l, i) => EMPTY_PROOF.test(l) && ASSERT.test(bareLines[i]) && !was.spoken.includes(l.trim())).map((l) => l.trim());
    if (empty.length) add('empty', file, `${count(empty.length, 'assertion')} that cannot fail: ${some(empty, 2)}`);
  }
  for (const { file, status, before, after } of changes) {
    if (RECORDED.test(file) && status !== 'A') { add('recorded', file, status === 'D' ? 'recorded answers deleted' : 'recorded answers changed'); continue; }
    if (CI.test(file)) add('ci', file, status === 'D' ? 'deleted, so these checks no longer run on the server' : 'changes what runs on the server');
    if (ORDERS.test(file)) add('orders', file, 'changes the instructions or settings of AI agents');
    if (after === null || isTestFile(file) || !langOf(file) || SETTINGS.test(file)) continue;
    const old = new Set((before || '').split('\n').map((l) => l.trim()));
    const spy = read(langOf(file), clean(after)).spoken.split('\n').map((l) => l.trim()).filter((l) => WATCHES.test(l) && !old.has(l));
    if (spy.length) add('watches', file, `asks whether it is being tested, so tests may see something else than users: ${some(spy, 2)}`);
  }
  return out;
}

// --- How many tests ran ----------------------------------------------------------
/** Reads from a runner's output how many tests passed, or null. */
export function ran(output) {
  const text = output.slice(-2000000).replace(/\u001b\[[0-9;]*m/g, '');
  const sum = (re) => { const m = all(text, re); return m.length ? m.reduce((n, x) => n + Number(x[1]), 0) : null; };
  return sum(/^[ \t]*Tests:?[ \t]+(?:.*?[ \t,|])?(\d+) passed/gm) ?? sum(/^(?:\u2139|#) pass (\d+)/gm) ?? sum(/^=*[ \t]*(?:\d+ failed, )?(\d+) passed\b/gm) ?? sum(/^test result: \w+\. (\d+) passed/gm)
    ?? sum(/^[ \t]*(\d+) passing\b/gm) ?? sum(/^OK \((\d+) tests?/gm) ?? sum(/^(\d+) examples?, 0 failures/gm) ?? sum(/^[ \t]*Passed:[ \t]+(\d+)/gm) ?? sum(/Passed!\s.*Passed:\s+(\d+)/g) ?? sum(/^\[?(?:INFO\]?\s*)?Tests run: (\d+),(?!.*Time)/gm) ?? sum(/^\+(\d+)(?: ~\d+)?: All tests passed!/gm);
}
