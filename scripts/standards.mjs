// The part of reference/standards.md that a script can judge, applied only to lines this run added.
// Generated code, configuration and migrations are left to the linter. Tests are judged on wording only.
import { judgeWording } from './comments.mjs';
import { read } from './lexer.mjs';

const TESTS = /(^|\/)(tests?|__tests__|spec|specs|e2e)\/|[._-](test|spec)\.[^/]+$|(^|\/)(test_[^/]+|conftest)\.py$/i;
const SKIP = /(^|\/)(fixtures|migrations|vendor|node_modules|generated|dist|build)\/|[._-](stories|min|gen|generated|g|pb)\.[^/]+$|\.d\.ts$|\.config\.[a-z]+$/i;
const LANG = { py: 'py', js: 'js', jsx: 'js', mjs: 'js', cjs: 'js', ts: 'js', tsx: 'js', mts: 'js', cts: 'js', vue: 'js', svelte: 'js', go: 'go', java: 'java', kt: 'kt', kts: 'kt', cs: 'cs', php: 'php', rb: 'rb', dart: 'dart', rs: 'rs' };
/** The language of any source file, tests and generated code included. */
export const langOf = (file) => LANG[file.match(/\.([a-z]+)$/i)?.[1].toLowerCase()] || null;
export const language = (file) => (SKIP.test(file) ? null : langOf(file));
/** Any source file, tests included. Used to decide whether a project should have a linter. */
export const isSource = (file) => Boolean(langOf(file));

const CATCH_ALL = 'catches everything. Name the errors you can handle here';
const GENERAL = 'throws the general error type. Give this failure its own type';
const SWALLOW = 'swallows the error. Handle it, or let it pass';
const SILENCE = 'silences the linter or type checker. Fix the cause';
const TEXT = 'throws plain text. Throw an error type of its own';
const STOPS = 'stops the whole program. Return an error';

/** Patterns over whole files whose comments and text contents are blanked. `\s` therefore also passes comments and line ends. */
const EMPTY = String.raw`\{\s*\}`;
const CODE = {
  py: [
    [/^[ \t]*except\s*\*?\s*:/gm, CATCH_ALL],
    [/^[ \t]*except\b[^:\n]*(?:\([^)]*)?(?<![.\w])(?:builtins\.)?(?:Base)?Exception\b[^:]*:/gm, CATCH_ALL],
    [/^[ \t]*except\b[^:]*:\s*(?:pass|\.\.\.)[ \t]*;?[ \t]*$/gm, SWALLOW],
    [/(?<![.\w])raise\s+(?:Base)?Exception\b(?!\.)/g, GENERAL],
    [/\bsuppress\([^)]*(?<![.\w])(?:Base)?Exception\b/g, SWALLOW],
  ],
  js: [
    [new RegExp(String.raw`(?<![.\w$])catch\s*(?:\([^)]*\))?\s*${EMPTY}`, 'g'), SWALLOW],
    [/\.catch\(\s*(?:async\s+)?(?:(?:\([^()]*\)|[\w$]+)\s*=>\s*(?:\{\s*\}|null|undefined|void 0)|function\s*[\w$]*\s*\([^()]*\)\s*\{\s*\})\s*,?\s*\)/g, SWALLOW],
    [/(?<![.\w$])throw\s+(?:new\s+)?Error\b(?![.$])/g, GENERAL],
    [/(?<![.\w$])throw\s+\(?\s*["'`]/g, TEXT],
    [/(?<![.\w$])reject\(\s*(?:new\s+)?Error\(/g, GENERAL],
    [/(?<![.\w$])reject\(\s*["'`]/g, TEXT],
  ],
  go: [[/^[ \t]*_\s*:?=\s*err[ \t]*(?:;|$)/gm, SWALLOW], [new RegExp(String.raw`\bif\s+(?:[^{};\n]*;\s*)?err\s*!=\s*nil\s*${EMPTY}`, 'g'), SWALLOW], [/(?<![.\w]|func\b[^\n{]*)panic\(/g, STOPS]],
  java: [
    [/\bcatch\s*\([^)]*?(?<![.\w])(?:java\.lang\.)?(?:Exception|Throwable|RuntimeException)\b[^)]*\)/g, CATCH_ALL],
    [new RegExp(String.raw`\bcatch\s*\([^)]*\)\s*${EMPTY}`, 'g'), SWALLOW],
    [/\bthrow\s+new\s+(?:java\.lang\.)?(?:Exception|RuntimeException|Throwable)\s*\(/g, GENERAL],
    [/(?<=\)\s*)throws\s+(?:[\w.\s]+,\s*)*(?:java\.lang\.)?(?:Exception|Throwable)\b/g, GENERAL],
  ],
  kt: [
    [/\bcatch\s*\([^):]*:\s*(?:Exception|Throwable|RuntimeException)\s*\)/g, CATCH_ALL],
    [new RegExp(String.raw`\bcatch\s*\([^)]*\)\s*${EMPTY}`, 'g'), SWALLOW],
    [/\bthrow\s+(?:Exception|RuntimeException|Throwable)\s*\(/g, GENERAL],
  ],
  cs: [
    [/\bcatch\s*(?:\(\s*(?:System\.)?Exception\b[^)]*\))?\s*\{/g, CATCH_ALL],
    [new RegExp(String.raw`\bcatch\s*\([^)]*\)\s*${EMPTY}`, 'g'), SWALLOW],
    [/\bthrow\s+new\s+(?:System\.)?Exception\s*\(/g, GENERAL],
  ],
  php: [
    [/(?<![>:$\w]|function\s+)catch\s*\([^)]*?(?<![\w\\$])\\?(?:Exception|Throwable|Error)\b(?!\\)[^)]*\)/gi, CATCH_ALL],
    [new RegExp(String.raw`\bcatch\s*\([^)]*\)\s*${EMPTY}`, 'gi'), SWALLOW],
    [/\bthrow\s+new\s+\\?(?:Exception|RuntimeException|Error)\b(?!\\)/gi, GENERAL],
  ],
  rb: [
    [/(?:^|;)[ \t]*rescue[ \t]*(?:=>[ \t]*[\w@.]+[ \t]*)?(?:then\b|;|$)/gm, CATCH_ALL],
    [/(?:^|;)[ \t]*rescue\b[^\n;]*?(?<![\w:])(?:::)?(?:StandardError|Exception)\b(?!::)/gm, CATCH_ALL],
    [/(?<=[^\s;])[ \t]+rescue[ \t]+(?=\S)/g, CATCH_ALL],
    [/(?<![.\w:@$])(?:raise|fail)[ \t(]+(?:["'`]|%|<<|(?:::)?(?:StandardError|RuntimeError|Exception)\b(?!::))/g, GENERAL],
  ],
  dart: [
    [/(?<=\}\s*)on\s+(?:Exception|Object)\s*(?:catch\s*\([^)]*\)\s*)?\{/g, CATCH_ALL],
    [/\}\s*catch\s*\([^)]*\)\s*\{/g, CATCH_ALL],
    [new RegExp(String.raw`(?<=\}\s*)on\s+[\w.<>]+\s*(?:catch\s*\([^)]*\)\s*)?${EMPTY}`, 'g'), SWALLOW],
    [/\bthrow\s+(?:new\s+)?Exception\s*\(/g, GENERAL],
    [/\bthrow\s+["']/g, TEXT],
  ],
  rs: [[/\.unwrap\(\)/g, 'stops the program without saying why. Return an error with context'], [/(?<![.\w])(?:panic|todo|unimplemented)!\s*[([{]/g, STOPS]],
};
const SILENCERS = {
  py: /#\s*(noqa|type:\s*ignore|pylint:\s*disable|pyright:\s*ignore|ruff:\s*noqa)/i, js: /eslint-disable|@ts-(ignore|nocheck|expect-error)|biome-ignore|oxlint-disable/, go: /\/\/\s*nolint/, java: /@SuppressWarnings/, kt: /@Suppress\b/,
  cs: /#pragma\s+warning\s+disable|SuppressMessage/, php: /phpcs:(ignore|disable)|@phpstan-ignore|@psalm-suppress/, rb: /rubocop:\s*disable/, dart: /\/\/\s*ignore(_for_file)?:/, rs: /#!?\[allow\(/,
};
const EMPTY_WORDS = /\b\w*(Error|Exception|Errorf|panic|fail)!?\(\s*f?["'`](an?\s+)?(unknown |unexpected |internal |general )?(error|exception|failed|failure|invalid|invalid (input|data|value|request)|bad (input|data|request)|not found|something went wrong|oops|an error (has )?occurr?ed|error occurr?ed)[.!]*["'`]\s*[,)]/gi;
const COMMENT = { py: /^\s*#/, rb: /^\s*#/, php: /^\s*(#|\/\/|\*|\/\*)/ };
const isComment = (lang, line) => (COMMENT[lang] || /^\s*(\/\/|\*|\/\*)/).test(line);
/** Ways to declare something public. The last group that matched is its name. */
/** Type arguments such as `<A, B<C>>`, nested up to six deep. */
const ANGLES = Array.from({ length: 6 }).reduce((inner) => String.raw`<(?:[^<>(){};]|\([^()]*\)|\{[^{}]*\}${inner && `|${inner}`})*>`, '');
const TYPE = String.raw`[\w.$:?]+(?:\s*${ANGLES})?(?:\s*(?:\[[\s,]*\]|\?))*`;
const PUBLIC = {
  js: [
    /^[ \t]*export\s+(?:default\s+)?(?:abstract\s+)?(?:async\s+)?(?:function\b\s*\*?|class\b)\s*(?!extends\b)([\w$]*)/gm,
    new RegExp(String.raw`^[ \t]*export\s+default\s+(?:async\s*)?()(?=(?:${ANGLES}\s*)?\([^()]*(?:\([^()]*\)[^()]*)*\)\s*(?::[^={]*)?=>|[\w$]+\s*=>)`, 'gm'),
  ],
  go: [/^func\s+(?:\(\s*(?:\w+\s+)?\*?\s*[A-Z]\w*(?:\[[^\]]*\])?\s*\)\s*)?([A-Z]\w*)/gm, /^type\s+([A-Z]\w*)/gm],
  rs: [/^[ \t]*pub\s+(?:(?:async|const|unsafe|default|extern(?:\s*"[^"]*")?)\s+)*(?:fn|struct|enum|trait|union)\s+(\w+)/gm],
  java: [
    /\bpublic\s+(?:(?:static|final|abstract|sealed|non-sealed|strictfp)\s+)*(?:class|@?interface|enum|record)\s+(\w+)/g,
    new RegExp(String.raw`\bpublic\s+(?:(?:static|final|abstract|synchronized|native|default|strictfp)\b\s*)*(?:${ANGLES}\s*)?(?:${TYPE}\s+)?(\w+)\s*\(`, 'g'),
  ],
  cs: [
    /\bpublic\s+(?:(?:static|sealed|abstract|partial|readonly|unsafe|new|ref)\s+)*(?:class|interface|enum|struct|record(?:\s+(?:class|struct))?)\s+(\w+)/g,
    new RegExp(String.raw`\bpublic\s+(?:(?:static|sealed|abstract|partial|readonly|unsafe|new|async|virtual|extern|delegate|ref|override|operator)\s+)*(?:(?:${TYPE}|\([^()]*\)\??)\s+)?(\w+)\s*(?:${ANGLES}\s*)?\(`, 'g'),
  ],
  php: [/^[ \t]*(?:(?:abstract|final|readonly)\s+)*(?:class|interface|trait|enum)\s+(\w+)/gm, /^[ \t]*(?:(?:abstract|final|static)\s+)*public\s+(?:(?:abstract|final|static)\s+)*function\s+&?\s*(\w+)/gm, /^function\s+&?\s*(\w+)/gm],
};
const DOC_OPEN = { js: /^\/\*\*(?!\/)/, java: /^\/\*\*(?!\/)/, php: /^\/\*\*(?!\/)/, cs: /^(\/\/\/|\/\*\*(?!\/))/, rs: /^(\/\/\/|\/\*\*(?!\/))/, go: /^(\/\/(?!go:)|\/\*)/ };
const INHERITED = { java: /@Override\b/, php: /#\[\\?Override\b/, rs: /#\[doc\(hidden\)\]/ };
const FUNCTION = String.raw`(?:\(\s*(?=<))?(?:async\s*)?(?:function\b|class\b|(?:${ANGLES}\s*)?\([^()]*(?:\([^()]*(?:\([^()]*\)[^()]*)*\)[^()]*)*\)\s*(?::[^=]*)?=>|[\w$]+\s*=>)`;
/** A TypeScript annotation. It may hold semicolons, but not run into the next statement. */
const ANNOTATION = String.raw`(?::(?:[^=;]|=>|;(?!\s*\n\S))*)?`;

/** Removes balanced brackets, so that `@Get("/x")` and `[Table("w")]` leave only their marks. */
function flat(text) {
  let out = text;
  for (let was = ''; was !== out;) { was = out; out = out.replace(/\([^()]*\)|\[[^[\]]*\]|\{[^{}]*\}/g, ' '); }
  return out;
}

/** Returns [offset, name] for each public declaration without a docstring, except in Python. */
function undocumented(lang, text, code, said) {
  if (!PUBLIC[lang]) return [];
  const docs = said.filter((c) => DOC_OPEN[lang].test(c.text));
  const documented = (at) => {
    const doc = docs.findLast((d) => d.to <= at);
    const between = doc && code.slice(doc.to, at);
    return Boolean(doc) && (lang === 'go' ? doc.own && /^\n?\t?$/.test(between) : /^(\s|@[\w.$:]+|#!?|,|;)*$/.test(flat(between)));
  };
  const found = new Map();
  const add = (at, name) => { if (!found.has(at)) found.set(at, name || 'the default export'); };
  for (const re of PUBLIC[lang]) {
    for (const m of code.matchAll(re)) if (lang !== 'cs' || !/\b(override|operator)\b/.test(m[0])) add(m.index + m[0].search(/\S/), m[1]);
  }
  if (lang === 'go') {
    for (const block of code.matchAll(/^type\s*\(([\s\S]*?)^\)/gm)) {
      for (const m of block[1].matchAll(/^\t([A-Z]\w*)/gm)) add(block.index + block[0].indexOf(block[1]) + m.index + 1, m[1]);
    }
  }
  if (lang === 'js') {
    for (const m of code.matchAll(new RegExp(String.raw`^[ \t]*export\s+const\s+([\w$]+)\s*${ANNOTATION}=\s*${FUNCTION}`, 'gm'))) add(m.index + m[0].search(/\S/), m[1]);
    const names = new Set([...code.matchAll(/^export\s*\{([^}]*)\}(?!\s*from\b)/gm)].flatMap((m) => m[1].split(',').map((n) => n.trim().split(/\s+as\s+/)[0])));
    for (const m of code.matchAll(/^export\s+default\s+(?:[\w$.]+\(\s*)*([A-Za-z_$][\w$]*)[\s)]*(?:;|$|\bas\b)/gm)) names.add(m[1]);
    for (const m of code.matchAll(new RegExp(String.raw`^[ \t]*(?:(?:abstract\s+)?(?:async\s+)?(?:function\b\s*\*?|class\b)\s*([\w$]+)|(?:const|let|var)\s+([\w$]+)\s*${ANNOTATION}=\s*${FUNCTION})`, 'gm'))) {
      if (names.has(m[1] || m[2]) && !/\s/.test(text[m.index])) add(m.index + m[0].search(/\S/), m[1] || m[2]);
    }
  }
  const named = new Set();
  return [...found].sort((a, b) => a[0] - b[0]).filter(([at, name]) => {
    // Overloads of one TypeScript function share the docstring of the first.
    const repeated = lang === 'js' && named.has(name);
    named.add(name);
    if (repeated) return false;
    const from = Math.max(0, code.lastIndexOf('}', at), code.lastIndexOf(';', at - 1), code.lastIndexOf('{', at));
    if (INHERITED[lang]?.test(code.slice(from, at))) return false;
    return !documented(at);
  });
}

/** The name of a Python declaration on line `i` that lacks a docstring, or null. `code` and `text` are the lines without and with text contents. */
function undocumentedPython(code, text, i) {
  const m = code[i].match(/^(\s*)(?:async\s+)?(def|class)\s+([A-Za-z]\w*)/);
  if (!m) return null;
  for (let j = i - 1; j >= 0 && /^\s*(@|$)/.test(code[j]); j--) if (/@.*(overload|override|\.setter|\.deleter)\b/.test(code[j])) return null;
  // Only members of public classes are public, and nothing inside a function is.
  for (let j = i - 1, indent = m[1].length; j >= 0 && indent > 0; j--) {
    const outer = code[j].match(/^\s*/)[0].length;
    if (!code[j].trim() || outer >= indent || /^\s*[)\]}]/.test(code[j])) continue;
    if (/^\s*(async\s+)?def\b|^\s*class\s+_/.test(code[j])) return null;
    indent = outer;
  }
  let depth = 0;
  let body = null;
  let j = i;
  for (; j < code.length && body === null; j++) {
    for (let k = 0; k < code[j].length && body === null; k++) {
      if ('([{'.includes(code[j][k])) depth++;
      else if (')]}'.includes(code[j][k])) depth--;
      else if (code[j][k] === ':' && depth === 0) body = code[j].slice(k + 1).trim();
    }
  }
  while (!body && j < code.length) body = code[j++].trim();
  if (body === '...') return null;
  const blank = /^\s*[rRuU]?(?:"{3}\s*"{3}|'{3}\s*'{3}|""(?!")|''(?!'))/.test(text.slice(j - 1, j + 3).join('\n'));
  return /^[rRuU]?["']/.test(body || '') && !blank ? null : `${m[2]} ${m[3]}`;
}

/** The offset after the bracket that closes the block opened just before `from`. */
export function closing(code, from) {
  let depth = 1;
  let at = from;
  for (; at < code.length && depth; at++) { if (code[at] === '{') depth++; else if (code[at] === '}') depth--; }
  return at;
}

/** The reason that lines `n` to `end` carry for an exception, on one of them or in the comment above, or undefined. */
export function excuse(lang, lines, n, end = n) {
  const around = lines.slice(n - 1, end);
  if (isComment(lang, lines[n - 2] || '')) around.unshift(lines[n - 2]);
  return around.map((l) => l?.match(/standards-ok:\s*(.*?)\s*(\*\/|\})?\s*$/)?.[1]).find(Boolean);
}

/**
 * Judges one file. `added` holds the 1-based numbers of the lines this run added.
 * Returns {problems, allowed}: what to fix, and the exceptions that carry a reason.
 */
export function judge(file, text, added) {
  const lang = language(file);
  const problems = [];
  const allowed = [];
  if (!lang) return { problems, allowed };
  const clean = text.replace(/\r\n/g, '\n');
  const lines = clean.split('\n');
  const { comments, code, spoken } = read(lang, clean);
  const starts = [0];
  for (let at = clean.indexOf('\n'); at >= 0; at = clean.indexOf('\n', at + 1)) starts.push(at + 1);
  const lineAt = (offset) => { let lo = 0; let hi = starts.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= offset) lo = mid; else hi = mid - 1; } return lo + 1; };
  const said = new Set();
  /** Reports lines `n` to `end` once, unless one of them, or the comment above, gives a reason. */
  const report = (n, what, end = n) => {
    const reason = excuse(lang, lines, n, end);
    if (reason && reason.length >= 10) { if (!said.has(`${n}`)) allowed.push(`${file}:${n}: ${reason}`); said.add(`${n}`); }
    else problems.push([n, `${file}:${n}: ${what}${reason ? ' (the reason given is too short to mean anything)' : ''}`]);
  };
  const done = () => ({ problems: problems.sort((a, b) => a[0] - b[0]).map((p) => p[1]), allowed });
  for (const n of added) if (SILENCERS[lang]?.test(lines[n - 1] || '')) report(n, SILENCE);
  for (const [n, why] of judgeWording(lang, clean, added, comments)) report(n, why);
  if (TESTS.test(file)) return done();

  const tests = lang === 'rs' ? [...code.matchAll(/#\[cfg\((?:all\()?test\b[^\]]*\]\s*(?:#\[[^\]]*\]\s*)*(?:pub(?:\([^)]*\))?\s+)?mod\s+\w+\s*\{/g)].map((m) => [m.index, closing(code, m.index + m[0].length)]) : [];
  const hits = new Set();
  const hit = (from, to, what) => {
    if (tests.some(([a, b]) => from >= a && from < b)) return;
    const first = lineAt(from);
    const end = lineAt(Math.max(from, to - 1));
    let touched = 0;
    for (let n = first; n <= end && !touched; n++) if (added.has(n)) touched = n;
    if (!touched || hits.has(from)) return;
    hits.add(from);
    report(touched, what, end);
  };
  for (const [re, what] of CODE[lang]) {
    for (const m of code.matchAll(re)) {
      const from = m.index + Math.max(0, m[0].search(/[^\s}]/));
      if (![...hits].some((h) => h >= from && h < m.index + m[0].length && lineAt(h) === lineAt(from))) hit(from, m.index + m[0].length, what);
    }
  }
  for (const m of spoken.matchAll(EMPTY_WORDS)) {
    const from = m.index;
    if (![...hits].some((h) => lineAt(h) === lineAt(from))) hit(from, from + m[0].length, 'has a message that does not help. Say what failed, for which record, and what was expected');
  }
  const missing = (n, name) => report(n, `${name} has no docstring. One line on what it does, then its arguments, result and errors if they are not obvious`);
  for (const [at, name] of undocumented(lang, clean, code, comments)) {
    if (added.has(lineAt(at)) && !tests.some(([a, b]) => at >= a && at < b)) missing(lineAt(at), name);
  }
  if (lang === 'py') {
    const blanked = code.split('\n');
    for (const n of added) {
      const name = blanked[n - 1]?.trim() && undocumentedPython(blanked, lines, n - 1);
      if (name) missing(n, name);
    }
  }
  if (lang === 'py' && added.has(1) && !file.endsWith('__init__.py')) {
    const first = lines.findIndex((l) => l.trim() && !/^\s*#/.test(l));
    if (first >= 0 && added.has(first + 1) && !/^[rRuU]?("""|'''|"|')/.test(lines[first])) report(first + 1, 'the module has no docstring. One line on what belongs in it');
  }
  return done();
}
