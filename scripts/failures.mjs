// Reads from the output of a check what exactly failed, by name, so that a failure from before the run can be told from a new one.
// A wrong reading would let a new failure through. So every name must be accounted for by the tool's own count, or nothing is read.

const COLORS = /\u001b\[[0-9;]*m/g;
const all = (text, re) => [...text.matchAll(re)];
const sum = (text, re) => all(text, re).reduce((n, m) => n + Number(m[1] || 0), 0);
const times = /\s+\(?\d+(\.\d+)?\s?m?s\)?$/;

/**
 * One reader for each tool: `ends` finds the line with which it closes, and `read` returns {names, count}. `once` marks a tool
 * that writes such a line more than once in one go.
 * `count` is how many names there must be by the tool's own words. A tool that does not say has a way to check that no line was missed.
 */
const READERS = {
  'node --test': {
    ends: /^(?:#|\u2139) fail \d+$/gm,
    read(text) {
      const told = sum(text, /^(?:#|\u2139) fail (\d+)$/gm) + sum(text, /^(?:#|\u2139) cancelled (\d+)$/gm);
      if (/^TAP version/m.test(text)) {
        const found = all(text, /^ *not ok \d+ - (.*)\n *---\n((?: .*\n)*?) *\.\.\.$/gm)
          .map(([, name, about]) => ({ name, about })).filter((t) => !/^ *type: 'suite'$/m.test(t.about));
        if (found.length !== told) return null;
        const own = found.filter((t) => !/^ *failureType: 'subtestsFailed'$/m.test(t.about));
        return { names: own.map((t) => `${t.about.match(/^ *location: '(.*?)(?::\d+)*'$/m)?.[1] || '?'} > ${t.name}`), count: own.length };
      }
      const [tree, list = ''] = text.split(/^\u2716 failing tests:$/m);
      const parents = all(tree, /^( *)\u25b6 (.*)$/gm).map((m) => m[1] + m[2]);
      const own = all(tree, /^( *)\u2716 (.*)$/gm).map((m) => m[1] + m[2].replace(times, '')).filter((n) => !parents.includes(n));
      return { names: all(list, /^test at (.*?)(?::\d+)*\n\u2716 (.*)$/gm).map((m) => `${m[1]} > ${m[2].replace(times, '')}`), count: own.length };
    },
  },
  jest: {
    ends: /^Tests: .*\btotal$/gm,
    read(text) {
      const names = [];
      let file = '';
      let inConsole = false;
      for (const line of text.split('\n')) {
        const suite = line.match(/^FAIL (?:\S+ )??(\S+\.\w+)(?: \(.*\))?$/);
        if (suite || /^(PASS|Test Suites:|Summary of all failing)/.test(line)) { file = suite?.[1] || ''; inConsole = false; }
        const title = line.match(/^ {2}\u25cf (.*)$/)?.[1];
        if (title === undefined || !file) continue;
        if (title === 'Console') inConsole = true;
        else names.push(`${file} > ${title}`);
      }
      const once = [...new Set(names)];
      const broken = once.filter((n) => n.endsWith('> Test suite failed to run'));
      const failed = Number(text.match(/^Tests: .*?(\d+) failed/m)?.[1] || 0);
      const suites = Number(text.match(/^Test Suites: .*?(\d+) failed/m)?.[1] || 0);
      const files = new Set(once.map((n) => n.split(' > ')[0]));
      return !inConsole && files.size !== suites ? null : { names: once, count: failed + broken.length };
    },
  },
  vitest: {
    ends: /^ +Tests +.*\(\d+\)$|^ +Tests +no tests$/gm,
    read(text) {
      if (/^ +Errors +\d+ errors?$/m.test(text)) return null;
      const told = sum(text, /Failed Suites (\d+)/g) + sum(text, /Failed Tests (\d+)/g);
      return { names: all(text, /^ FAIL {2}(.*)$/gm).map((m) => m[1].replace(/ \[ .* \]$/, '')), count: told };
    },
  },
  mocha: {
    ends: /^ {2}\d+ failing$/gm,
    read(text) {
      const list = text.split(/^ {2}\d+ failing$/m)[1] || '';
      return { names: all(list, /^ {2}\d+\) (.*(?:\n {7,}\S.*)*):$/gm).map((m) => m[1].split('\n').map((x) => x.trim()).join(' > ')), count: sum(text, /^ {2}(\d+) failing$/gm) };
    },
  },
  pytest: {
    ends: /^(?:=+ )?(?=.*\b(?:failed|errors?)\b)\d+ \w+(?:, \d+ \w+)* in [\d.]+s.*$/gm,
    read(text) {
      if (/^!+ .*(Interrupted|stopping after)/m.test(text)) return { stopped: 'pytest stopped before it ran all tests' };
      const list = text.split(/^=+ short test summary info =+$/m).at(-1);
      const end = list.match(this.ends)?.[0] || '';
      return { names: all(list, /^(FAILED|ERROR) (\S+?::.{0,900}?(?:\[.{0,900}?\])?|\S+)(?: - .*)?$/gm).map((m) => m[2]), count: Number(end.match(/(\d+) failed/)?.[1] || 0) + Number(end.match(/(\d+) errors?/)?.[1] || 0) };
    },
  },
  'go test': {
    ends: /^FAIL$/gm, once: true,
    read(text) {
      if (/^panic: /m.test(text)) return { stopped: 'a test panicked, so the ones after it did not run' };
      const names = [];
      let open = [];
      for (const line of text.split('\n')) {
        const failed = line.match(/^ *--- FAIL: (.*?) \([\d.]+s\)$/);
        const done = line.match(/^(FAIL|ok {2})\t(\S+)(?:\s+(\[.*\]))?/);
        if (failed) open.push(failed[1]);
        if (!done) continue;
        if (done[1] === 'FAIL' && !open.length && !done[3]) return null;
        if (done[1] === 'FAIL') names.push(...(open.length ? open : [done[3]]).map((n) => `${done[2]} > ${n}`));
        open = [];
      }
      return { names, count: names.length };
    },
  },
  'cargo test': {
    ends: /^test result: FAILED\. /gm, once: true,
    read(text) {
      const targets = Number(text.match(/^error: (\d+) targets? failed:$/m)?.[1] || 0);
      if (!targets) return { stopped: 'cargo stops at the first failing target. Use cargo test --no-fail-fast' };
      // A target that exits on its own prints no result, and neither does one that does not build.
      if (all(text, /^test result: FAILED\. /gm).length !== targets) return null;
      return { names: all(text, /^test (.*) \.\.\. FAILED$/gm).map((m) => m[1].replace(/ \(line \d+\)/, '')), count: sum(text, /^test result: FAILED\. \d+ passed; (\d+) failed/gm) };
    },
  },
  eslint: {
    ends: /^\u2716 \d+ problems? \(\d+ errors?, \d+ warnings?\)$/gm,
    read(text) {
      const strict = /too many warnings/.test(text);
      const names = [];
      let file = '';
      for (const line of text.split('\n')) {
        const [, kind, about] = line.match(/^ +\d+:\d+ +(error|warning) +(.*)$/) || [];
        if (!kind) { if (/^\S.*\.\w+$/.test(line)) file = line; continue; }
        if (kind === 'error' || strict) names.push(`${file}: ${about.replace(/ {2,}/g, '  ')}`);
      }
      const [, , errors, warnings] = text.match(/^\u2716 (\d+) problems? \((\d+) errors?, (\d+) warnings?\)$/m);
      return { names, count: Number(errors) + (strict ? Number(warnings) : 0) };
    },
  },
  tsc: {
    ends: /\berror TS\d+: /g, once: true,
    read: (text) => ({ names: all(text, /^(\S.*?)(?:\(\d+,\d+\):|:\d+:\d+ -) error (TS\d+: .*)$/gm).map((m) => `${m[1]}: ${m[2]}`), count: all(text, /\berror TS\d+: /g).length }),
  },
  mypy: {
    ends: /^Found \d+ errors? in \d+ files? .*$/gm,
    read: (text) => (/prevented further checking/.test(text) ? { stopped: 'mypy stopped at an error that kept it from checking the rest' }
      : { names: all(text, /^(.+?):\d+(?::\d+)?: error: (.*)$/gm).map((m) => `${m[1]}: ${m[2]}`), count: sum(text, /^Found (\d+) errors? in/gm) }),
  },
  ruff: {
    ends: /^Found \d+ errors?\.$/gm,
    read(text) {
      const short = all(text, /^(\S.*?):\d+:\d+: (.*)$/gm).map((m) => `${m[1]}: ${m[2]}`);
      const long = all(text, /^(\S.*)\n +--> (.*?):\d+:\d+$/gm).map((m) => `${m[2]}: ${m[1]}`);
      return { names: short.length ? short : long, count: sum(text, /^Found (\d+) errors?\.$/gm) };
    },
  },
  'flake8 or pylint': {
    ends: /^\S.*?:\d+:\d+: [A-Z]+\d+:? /gm, once: true,
    read(text) {
      if (/^Found \d+ errors?/m.test(text)) return null;
      const lines = text.split('\n').filter((l) => l.trim() && !/^(\$ |> |npm |\*{5,} Module |-+$|Your code has been rated)/.test(l));
      const names = lines.flatMap((l) => { const m = l.match(/^(\S.*?):\d+:\d+: ([A-Z]+\d+:? .*)$/); return m ? [`${m[1]}: ${m[2]}`] : []; });
      return { names, count: lines.length };
    },
  },
};

/** Something else than the listed failures also made the check fail. */
const ALSO = /coverage\b.{0,200}?\b(threshold|not reached|not met|below)|\bthreshold\b.{0,200}?\bnot met/i;
const MOST = 1000;

/**
 * What failed in the output of a check, as {names}, or {why} when that cannot be said for certain.
 * `root` is cut from paths, since the clean copy has another place each time.
 */
export function failures(output, root = '') {
  const top = root.replace(/\\/g, '/').replace(/\/$/, '');
  const text = output.replace(COLORS, '').replace(/\r\n?/g, '\n').replace(/^\$ .*\n/, '');
  if (text.length > 20000000) return { why: 'its output is too long to read' };
  if (ALSO.test(text)) return { why: 'it also fails on a coverage limit' };
  const closing = Object.entries(READERS).map(([tool, r]) => ({ tool, ends: r.once ? Number(text.search(r.ends) >= 0) : (text.match(r.ends) || []).length })).filter((x) => x.ends);
  // tsc and the linters that only print lines have no closing line of their own, so another tool's goes first.
  const main = closing.filter((x) => !['tsc', 'flake8 or pylint'].includes(x.tool));
  const [one, other] = main.length ? main : closing;
  if (!one) return { why: 'Fikr cannot read the names of the failures from the output of this tool' };
  if (other || one.ends > 1) return { why: 'it runs more than one tool or package, and one that stops may hide the next' };
  const r = READERS[one.tool].read(text);
  if (r?.stopped) return { why: r.stopped };
  if (!r || !r.names.length || r.names.length !== r.count) return { why: `the failures that ${one.tool} lists do not match the number it gives` };
  if (r.names.length > MOST) return { why: `there are ${r.names.length}, too many to accept by name` };
  const local = (n) => { const s = n.replace(/\\+/g, '/'); return top && s.toLowerCase().startsWith(`${top.toLowerCase()}/`) ? s.slice(top.length + 1) : s; };
  return { tool: one.tool, names: r.names.map((n) => local(n.trim()).slice(0, 300)).sort() };
}

/** How a line begins that says what failed, in the common runners, compilers and linters. */
const FAILS = /^\s*(?:not ok\b|[\u2716\u2715\u00d7\u2717\u2718]\s|(?:--- )?FAIL(?:ED|URE)?\b|E\s{2,}\S|[\w.]*(?:Error|Exception)\b(?: \[\w+\])?:|thread '[^']*' panicked|\d+\)\s\S|error(?:\[\w+\])?:|\S+:\d+:\d+:?\s+(?:- )?error\b)/;
/** The part of a failed output that is worth reading: the first places that fail, and the end. A runner may print much that passes after them. */
export function worthReading(output) {
  const lines = output.replace(COLORS, '').trimEnd().split('\n');
  const most = 40;
  const early = lines.slice(0, -most);
  const parts = [];
  for (let i = 0; i < early.length && parts.length < 3; i++) if (FAILS.test(early[i])) { parts.push(lines.slice(i, i + 16)); i += 15; }
  return (parts.length ? [...parts.flatMap((p) => [...p, '  ...']), ...lines.slice(-10)] : lines.slice(-most)).join('\n');
}

/** Why a check may stop before it has run everything, or null. What then never ran would look as if it did not fail. */
export function stopsEarly(command, scripts = {}) {
  const names = Object.keys(scripts);
  if (names.some((n) => { const x = n.match(/"(?:pre|post)(.+)"$/); return x && names.some((o) => o.endsWith(`"${x[1]}"`)); })) return 'a script that runs before or after it is part of it';
  for (const given of [command, ...Object.values(scripts)]) {
    const text = String(given || '').replace(/"[^"]*"|'[^']*'/g, '""').replace(/^\s*(?:cd\s+\S+\s*&&\s*)+/, '');
    if (/&&|\|\||[;|&\n]/.test(text)) return 'it is a chain of commands. Give each part a check of its own';
    if (/(^|\s)(make|just|task|rake|tox|nox|npm-run-all2?|run-[sp]|concurrently|turbo|nx|lerna|wireit)(\s|$)/.test(text) || /\b(pnpm|yarn|npm|bun)\b.*\s(-r|--recursive|--filter|-F|--workspaces|-ws)\b|\bworkspaces\s+(foreach|run)\b/.test(text)) return 'it starts other commands, and may stop at the first that fails. Name the tool itself as the check';
    if (/\s(-x|--exitfirst|--maxfail(=\S+)?|--bail(=\S+)?|-b|--fail-?fast|-failfast)(\s|$)/.test(text)) return 'it is told to stop at the first failure';
  }
  return null;
}

/** The names in `now` that are not in `before`. A name that occurs more often than before is new as well. */
export function added(now, before) {
  const left = new Map();
  for (const n of before) left.set(n, (left.get(n) || 0) + 1);
  return now.filter((n) => { const k = left.get(n) || 0; left.set(n, k - 1); return k <= 0; });
}
