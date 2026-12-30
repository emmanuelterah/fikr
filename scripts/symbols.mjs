// Reads one source file for the map: what it declares, what it imports, and which names and words it uses.
import { read } from './lexer.mjs';
import { langOf } from './standards.mjs';

const MODS = String.raw`(?:(?:public|private|protected|internal|static|final|abstract|override|virtual|async|suspend|open|sealed|synchronized|readonly|partial|inline|data|native|default|unsafe|extern|const|new|get|set|declare|export|accessor|external|late)\s+)*`;
const ARGS = String.raw`\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)`;
/** A word that starts a statement, and so is no type in front of a name. */
const NO_TYPE = String.raw`(?!(?:return|throw|new|else|case|await|yield|goto|in|is|as|using|import|package)\b)`;
const MARKS = String.raw`(?:@\w[\w.]*(?:\([^()]*\))?\s+)*`;
const TYPED = String.raw`<(?:[^<>()\n]|<[^<>\n]*>)*>`;
/** Ways to declare something. The group `k` is its kind, where the text says it, and `n` its name. */
const DECLARED = {
  js: [
    /^[ \t]*(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(?<k>function|class|interface|type|enum|namespace)\b\s*\*?\s*(?<n>[A-Za-z_$][\w$]*)(?![\w$]|\s*[,}])/gm,
    /^(?:export\s+)?(?:declare\s+)?(?:const|let|var)\s+(?<n>[A-Za-z_$][\w$]*)/gm,
    new RegExp(String.raw`^[ \t]+${MODS}\*?(?<n>[A-Za-z_$#][\w$]*)\s*(?:${TYPED}\s*)?${ARGS}\s*(?::[^={;]+?)?\{[ \t]*$`, 'gm'),
    new RegExp(String.raw`^[ \t]+${MODS}(?<n>[A-Za-z_$#][\w$]*)\s*(?::[^=;{}\n]+)?=\s*(?:async\s*)?(?:${ARGS}|[\w$]+)\s*(?::[^=;{}\n]+)?=>`, 'gm'),
  ],
  py: [/^[ \t]*(?:async\s+)?(?<k>def|class)\s+(?<n>\w+)/gm, /^(?<n>[A-Z][A-Z0-9_]{2,})\s*(?::[^=\n]+)?=(?!=)/gm],
  go: [/^(?<k>func)\s+(?<n>\w+)/gm, /^func\s+\([^)\n]*\)\s*(?<n>\w+)/gm, /^(?<k>type)\s+(?<n>\w+)/gm, /^\t(?<n>[A-Z]\w*)\s+(?<k>struct|interface)\s*\{/gm, /^(?:var|const)\s+(?<n>\w+)/gm],
  rs: [/^[ \t]*(?:pub(?:\([^)\n]*\))?\s+)?(?:(?:default|async|const|unsafe|extern(?:\s*"[^"\n]*")?)\s+)*(?<k>fn|struct|enum|trait|union|type|mod)\s+(?<n>\w+)/gm, /^[ \t]*(?<k>macro_rules!)\s*(?<n>\w+)/gm, /^[ \t]*(?:pub(?:\([^)\n]*\))?\s+)?(?<k>const|static)\s+(?<n>[A-Z]\w*)\s*:/gm],
  java: [new RegExp(String.raw`^[ \t]*${MODS}(?<k>class|@?interface|enum|record)\s+(?<n>\w+)`, 'gm'), new RegExp(String.raw`^[ \t]+${MARKS}${MODS}(?:${TYPED}\s*)?${NO_TYPE}[\w.]+(?:\s*${TYPED})?(?:\[\])*\s+(?<n>\w+)\s*${ARGS}\s*(?:throws\s[\w.,\s]+)?[{;]`, 'gm')],
  kt: [new RegExp(String.raw`^[ \t]*${MODS}(?<k>class|interface|object|typealias)\s+(?<n>\w+)`, 'gm'), new RegExp(String.raw`^[ \t]*${MODS}(?:(?:operator|infix|tailrec)\s+)*(?<k>fun)\s+(?:${TYPED}\s*)?(?:[\w.?]+(?:${TYPED})?\.)?(?<n>\w+)`, 'gm')],
  cs: [new RegExp(String.raw`^[ \t]*${MODS}(?<k>class|interface|enum|struct|record(?:\s+(?:class|struct))?)\s+(?<n>\w+)`, 'gm'), new RegExp(String.raw`^[ \t]+${MODS}${NO_TYPE}[\w.]+(?:\s*${TYPED})?(?:\[,*\]|\?)*\s+(?<n>\w+)\s*(?:${TYPED}\s*)?${ARGS}\s*(?:where\s[^{;]+)?(?:[{;]|=>)`, 'gm')],
  php: [/^[ \t]*(?:(?:abstract|final|readonly)\s+)*(?<k>class|interface|trait|enum)\s+(?<n>\w+)/gm, /^[ \t]*(?:(?:abstract|final|static|public|private|protected)\s+)*(?<k>function)\s+&?\s*(?<n>\w+)/gm],
  rb: [/^[ \t]*(?<k>class|module)\s+(?:[\w:]+::)?(?<n>[A-Z]\w*)/gm, /^[ \t]*(?<k>def)\s+(?:self\.)?(?<n>\w+[?!=]?)/gm, /^[ \t]*(?<k>scope|has_many|belongs_to|has_one)\s+:(?<n>\w+)/gm, /^[ \t]*(?<n>[A-Z][A-Z0-9_]{2,})\s*=(?!=)/gm],
  dart: [/^[ \t]*(?:(?:abstract|base|final|sealed|interface)\s+)*(?<k>class|mixin|enum|extension|typedef)\s+(?<n>\w+)/gm, new RegExp(String.raw`^[ \t]*${MODS}${NO_TYPE}(?:[\w.]+(?:\s*${TYPED})?\??\s+)(?<n>\w+)\s*${ARGS}\s*(?:async\*?|sync\*)?\s*(?:\{|=>)`, 'gm')],
};
/** For languages that the lexer does not know: the words that nearly all of them use to declare something. */
const ANY = [/^[ \t]*(?:[a-z]+\s+){0,3}(?<k>func|function|fn|fun|def|defp|defmodule|class|struct|enum|interface|protocol|extension|trait|module|message|service|rpc|sub|proc|contract|model|input|union|scalar|type)\s+(?<n>[A-Za-z_][\w.]*)/gm, /^[ \t]*create\s+(?:or\s+replace\s+)?(?:unique\s+)?(?<k>table|view|function|index|trigger|procedure|type)\s+(?:if\s+not\s+exists\s+)?["`[]?(?:\w+["`\]]?\.["`[]?)?(?<n>\w+)/gim];
const CODE = /\.(swift|c|h|cc|cpp|cxx|hpp|m|mm|lua|exs?|erl|scala|sh|bash|zsh|ps1|sql|proto|graphql|gql|prisma|sol|zig|jl|r|pl|pm|groovy|gradle|fs|clj|hs|ml|nim|v|vb|tf|hcl)$/i;
const NOT_NAMES = new Set('if for while switch catch function return else do try with await new throw case in of typeof elif except when lock using foreach fixed sizeof super this'.split(' '));

/** What a file imports, as written: [specifier, [names]]. */
const IMPORTS = {
  js: (t) => [...t.matchAll(/(?<![.\w$])(?:import|export)\b([^'"`;()]{0,3000}?)\bfrom\s*['"]([^'"\n]+)['"]/g)].map((m) => [m[2], m[1].match(/[A-Za-z_$][\w$]*/g)?.filter((w) => !/^(type|as|default)$/.test(w)) || []])
    .concat([...t.matchAll(/(?<![.\w$])(?:import|require)\s*\(?\s*['"]([^'"\n]+)['"]/g)].map((m) => [m[1], []])),
  py: (t) => [...t.matchAll(/^[ \t]*from[ \t]+([.\w]+)[ \t]+import[ \t]+(\([^)]*\)|[^\n#]+)/gm)].map((m) => [m[1], m[2].replace(/\bas\s+\w+/g, '').match(/\w+/g) || []])
    .concat([...t.matchAll(/^[ \t]*import[ \t]+([\w., \t]+)/gm)].flatMap((m) => m[1].split(',').map((x) => [x.trim().split(/\s/)[0], []]))),
  go: (t) => [...t.matchAll(/^import\s*(?:\(([^)]*)\)|[\w.]*\s*("[^"\n]+"))/gm)].flatMap((m) => [...(m[1] || m[2]).matchAll(/"([^"\n]+)"/g)].map((x) => [x[1], []])),
  java: (t) => [...t.matchAll(/^import\s+(?:static\s+)?([\w.]+(?:\.\*)?)/gm)].map((m) => [m[1], []]),
  php: (t) => [...t.matchAll(/^use\s+(?:function\s+|const\s+)?\\?([\w\\]+)(?:\{([^}]*)\})?/gm)].flatMap((m) => (m[2] ? m[2].split(',').map((x) => [m[1] + x.trim().split(/\s/)[0], []]) : [[m[1], []]])),
  rb: (t) => [...t.matchAll(/^[ \t]*(require_relative|require)[ \t(]+['"]([^'"\n]+)['"]/gm)].map((m) => [m[1] === 'require' ? m[2] : `./${m[2]}`, []]),
  dart: (t) => [...t.matchAll(/^(?:import|export|part)\s+['"]([^'"\n]+)['"]/gm)].map((m) => [m[1], []]),
  rs: (t) => [...t.matchAll(/^[ \t]*(?:pub(?:\([^)\n]*\))?\s+)?mod\s+(\w+)\s*;/gm)].map((m) => [`mod ${m[1]}`, []])
    .concat([...t.matchAll(/^[ \t]*(?:pub(?:\([^)\n]*\))?\s+)?use\s+((?:crate|super|self)(?:::\w+)+)/gm)].map((m) => [m[1], []])),
};
IMPORTS.kt = IMPORTS.java;

const WORD = /[A-Za-z_$][\w$]{2,}/g;
/** The parts of a name, in small letters: "parseHTTPDate" is parse, http, date. */
export const parts = (name) => name.replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').toLowerCase().match(/[a-z]{2,}|\d{2,}/g) || [];

/** Reads a file. Returns {lang, lines, symbols: [[name, kind, line, end]], imports, names: Map(name, times)}. `names` leaves out text and comments, `words` counts them too. */
export function readFile(file, text) {
  const lang = langOf(file);
  const { code, spoken } = lang ? read(lang, text) : { code: text, spoken: text };
  const starts = [0];
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  /** Binary search: the number of the line that holds a place in the text. */
  const lineAt = (at) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) { const mid = (low + high + 1) >> 1; if (starts[mid] <= at) low = mid; else high = mid - 1; }
    return low + 1;
  };
  const found = new Map();
  for (const re of lang ? DECLARED[lang] : CODE.test(file) ? ANY : []) {
    for (const m of code.matchAll(re)) {
      const { k, n } = m.groups;
      const at = m.index + m[0].search(/\S/);
      if ((!k && NOT_NAMES.has(n)) || found.has(at)) continue;
      found.set(at, [n, k?.trim() || (/^[A-Z][A-Z0-9_]+$/.test(n) ? 'const' : m[0].includes('(') ? 'method' : 'const'), lineAt(at), at - starts[lineAt(at) - 1]]);
    }
  }
  const symbols = [...found.values()].sort((a, b) => a[2] - b[2]);
  const open = [];
  for (const s of symbols) { while (open.length && open.at(-1)[3] >= s[3]) open.pop()[4] = s[2] - 1; open.push(s); }
  for (const s of open) s[4] = starts.length;
  // Empty lines, and the remarks above the next one, belong to nobody.
  const empty = (line) => !code.slice(starts[line - 1], starts[line] ?? code.length).trim();
  for (const s of symbols) while (s[4] > s[2] && empty(s[4])) s[4]--;
  const names = new Map();
  for (const [w] of code.matchAll(WORD)) names.set(w, (names.get(w) || 0) + 1);
  return { lang, lines: starts.length, symbols: symbols.map(([n, k, line, , end]) => [n, k, line, end]), imports: lang && IMPORTS[lang] ? IMPORTS[lang](spoken) : [], names, code, spoken };
}
