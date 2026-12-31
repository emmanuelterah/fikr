/** Judges whether comments and docstrings are short, in the right place, and about the code as it is now. */
import { comments } from './lexer.mjs';

export { comments };

const DOC = { js: /^\/\*\*(?!\/)/, java: /^\/\*\*(?!\/)/, kt: /^\/\*\*(?!\/)/, php: /^\/\*\*(?!\/)/, cs: /^(\/\/\/|\/\*\*(?!\/))/, rs: /^(\/\/\/|\/\/!|\/\*\*(?!\/))/, dart: /^(\/\/\/|\/\*\*(?!\/))/ };
const DIRECTIVE = /standards-ok:|copyright|SPDX-|licen[sc]e|^#!|^#.*coding[:=]|^#\s*(type|fmt|isort|pragma|mypy|cython|frozen_string_literal|typed|encoding|warn_indent)\b\s*:|^#\s*(noqa|ruff|pylint|pyright|rubocop)\b|^\/\/go:|^\/\/\s*SAFETY:|^\/\/\s*(\+build|nolint|ignore(_for_file)?:|Code generated)|^\/\/\/?\s*<reference|@ts-|eslint|prettier-ignore|biome-ignore|oxlint|istanbul ignore|c8 ignore|v8 ignore|webpack\w+:|@vite-ignore|[@#]__PURE__|@jsx|phpcs:|@phpstan|@psalm|@var\b/i;

/** Joins neighbouring line comments, so that a block written as several lines is judged as one. */
function group(list) {
  const out = [];
  for (const c of list) {
    const prev = out.at(-1);
    const line = /^(#|\/\/)/.test(c.text);
    if (line && prev?.own && c.own && prev.line && prev.end === c.start - 1 && prev.mark === c.text.match(/^(#|\/\/[/!]?)/)[0]) { prev.end = c.end; prev.text += `\n${c.text}`; }
    else out.push({ ...c, line, mark: c.text.match(/^(#|\/\/[/!]?)/)?.[0] });
  }
  return out;
}

/** Go and Ruby write docstrings as plain comments, so the place decides: directly above a declaration, outside functions. */
function documents(lang, lines, c) {
  if (!c.own || !c.line) return false;
  const next = lines[c.end] || '';
  if (lang === 'rb') return /^\s*((private|public|protected|private_class_method)\s+)?(def|class|module)\b|^\s*(attr_\w+|[A-Z][A-Z_0-9]*\s*=)/.test(next);
  if (/^(package|func|type|var|const|import)\b/.test(next)) return true;
  if (!/^\s+\S/.test(next)) return false;
  for (let j = c.start - 2; j >= 0; j--) if (/^\S/.test(lines[j]) && !/^(\/\/|[)}])/.test(lines[j])) return /^(type|var|const)\b/.test(lines[j]);
  return false;
}

/** The docstrings of a Python file as {start, end, text}. */
function pythonDocs(lines) {
  const out = [];
  const read = (j) => {
    while (j < lines.length && /^\s*(#.*)?$/.test(lines[j])) j++;
    const open = lines[j]?.match(/^\s*[rRuU]?("{3}|'{3}|"|')/);
    if (!open) return j;
    let end = j;
    const rest = lines[j].slice(open[0].length);
    if (!rest.includes(open[1])) { end++; while (end < lines.length && !lines[end].includes(open[1])) end++; }
    const body = [rest, ...lines.slice(j + 1, end + 1)];
    body[body.length - 1] = body.at(-1).slice(0, body.at(-1).indexOf(open[1]));
    out.push({ start: j + 1, end: end + 1, text: body.join('\n') });
    return end + 1;
  };
  let i = read(0);
  for (; i < lines.length; i++) {
    if (!/^\s*(async\s+def|def|class)\s+\w/.test(lines[i])) continue;
    let depth = 0;
    let j = i;
    for (; j < lines.length; j++) {
      const code = lines[j].replace(/"[^"]*"|'[^']*'/g, '').replace(/#.*/, '');
      for (const c of code) { if ('([{'.includes(c)) depth++; else if (')]}'.includes(c)) depth--; }
      if (depth <= 0 && /:\s*$/.test(code)) break;
      if (depth <= 0 && j > i + 200) break;
      if (depth <= 0 && /:/.test(code)) { j = -1; break; }
    }
    if (j >= 0) i = Math.max(i, read(j + 1) - 1);
  }
  return out;
}

const SECTION = /^(args|arguments|parameters|params|keyword args|returns?|raises|throws|yields|attributes|examples?|usage|errors|panics|safety|note)\b\s*:?\s*$|^#+\s|^[:@\\]\w+|^<(param|returns|exception|typeparam|example|remarks)\b|^(args|arguments|returns?|raises|throws|yields|example):\s/i;
const CODE_WORD = '(this|we|(the|this) (function|method|class|module|file|component|hook|endpoint|parameter|argument|helper|code|api))';
const HISTORY = [
  [/\b(phase|milestone|sprint|iteration|epic|ticket) #?\d+\b|\b(built|added|written|done|made) (in|during|for|as part of) (stage|step|task) #?T?\d+\b|\btask T?\d+\b|\bT\d+:/i, 'names a step of the build'],
  [/\b(TODO|FIXME|XXX|HACK|WIP)\b|^todo:/, 'talks about the future'],
  [/\bwill be (added|implemented|supported|improved|extended|refactored|replaced|removed) (later|soon|in (a|the|v?\d|version|phase|next|future))|\bnot (yet )?implemented yet\b|\bin (a )?(later|future) (version|release|phase|iteration|task)s?\b|\bfor now\b/i, 'talks about the future'],
  [/(^|[.;:] )(Previously|Formerly|Originally)\b|\b([Ww]as|were) (previously|formerly|originally) (part|in|a|called|named|done|handled|located|inside|implemented)\b/, 'tells history'],
  [new RegExp(`(^|\\b)${CODE_WORD} no longer\\b|\\b${CODE_WORD} (was|has been) (refactored|rewritten|renamed|migrated|extracted|split|introduced)\\b|(^|[.;:] )this (was|has been) (added|changed|moved|created|updated)\\b`, 'i'), 'tells history'],
  [/^No longer\b/, 'tells history'],
  [/^(Refactored|Rewritten|Migrated|Reworked) (to|from|for|in|as|so|with|into)\b|^(Added|Introduced|Extracted|Moved|Renamed|Split) (from|to support|for the|here|out of|in v?\d|in (the|this) (refactor|rewrite|release|version)|as part of)\b/, 'tells history'],
  [/\b(the|our) (old|legacy|former|previous) (implementation|version|approach|code|module|function|class|mailer|service|system)\b|\breplaces the (old|previous|former|legacy|original)\b|\bbug ?fix\b|\bfix(es)? (for )?(the )?(bug|issue|#\d+)\b/i, 'tells history'],
  [/\bas (requested|discussed|agreed)( (by|with)\b|,|\.|$)/i, 'talks about how the code came to be'],
  [/\b(approved plan|as planned|(per|follows|from) the (approved )?plan\b|per (the )?(review|reviewer)|spec-writer|fikr)\b/i, 'talks about how the code came to be'],
];
const strip = (text) => text.split('\n').map((l) => l.replace(/^\s*(\/\*\*?|\/\/[/!]?|\*(?!\/)|#(?!#))?\s?/, '').replace(/\s*\*\/\s*$/, '').replace(/<\/?(summary|para|see\w*)\b[^>]*>/g, '').trim());
const MAX = 2;
/** The one kind of comment inside code: a single line that says why something is there that a reader would wonder about. */
const WHY = /^(?:\/\/|#|\/\*)\s*Why:\s+\S.{8,130}$/;
const MAX_WITH_SECTIONS = 4;

/** Says what is wrong with a docstring's wording, or null. */
export function wordy(text, lang) {
  const lines = strip(text);
  const at = lines.findIndex((l) => SECTION.test(l));
  const prose = (at < 0 ? lines : lines.slice(0, at)).filter(Boolean);
  for (const l of lines) for (const [re, why] of HISTORY) if (re.test(l)) return `${why} ("${l.match(re)[0].trim()}"). Say only what the code does now`;
  const max = at >= 0 || lang === 'go' || lang === 'rb' ? MAX_WITH_SECTIONS : MAX;
  if (prose.length > max || prose.join(' ').length > max * 125) return `explains itself in ${prose.length} long lines. One is enough and two is the most; put arguments, results and errors in their own section`;
  return null;
}

/** Judges the wording in one file. Returns [line, complaint] pairs for text that touches an added line. */
export function judgeWording(lang, text, added, said = comments(lang, text)) {
  const lines = text.split('\n');
  const out = [];
  const touched = (c) => { for (let n = c.start; n <= c.end; n++) if (added.has(n)) return n; return 0; };
  for (const c of group(said)) {
    const n = touched(c);
    if (!n || DIRECTIVE.test(c.text)) continue;
    const doc = lang === 'go' || lang === 'rb' ? documents(lang, lines, c) : c.own && DOC[lang]?.test(c.text);
    const reason = !doc && WHY.test(c.text);
    const why = doc || reason ? wordy(c.text.replace(/Why:\s*/, ''), lang) : null;
    if (!doc && !reason) out.push([n, 'is a comment. Use a clearer name, or say it in the docstring if a caller needs it. Only a reason that nobody could guess may stand in the code, on one line: "Why: <the reason>"']);
    else if (reason && why) out.push([n, `the comment ${why}`]);
    else if (why) out.push([c.start, `the docstring ${why}`]);
  }
  if (lang === 'py') for (const d of pythonDocs(lines)) { const why = touched(d) && wordy(d.text, lang); if (why) out.push([d.start, `the docstring ${why}`]); }
  return out.sort((a, b) => a[0] - b[0]);
}
