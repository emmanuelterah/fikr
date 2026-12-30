// Points out added code whose cost grows faster than its data: a search, a query or a sort that runs again for every item.
// It cannot know how much data there will be, so it asks the reviewer instead of refusing.
import { isTestFile } from './integrity.mjs';
import { read } from './lexer.mjs';
import { closing, language } from './standards.mjs';

const NEVER = /(^|\/)(scripts?|seeds?|migrations?|migrate|benchmarks?|examples?|tools?|bin)\//i;
/** Names that sound like a collection. A text or a single record is searched quickly. */
const MANY = String.raw`[A-Za-z_$@][\w$]*?(?:(?<![s'uia]|[Cc]las|[Aa]cces|[Aa]ddres|[Pp]roces|[Pp]rogres|[Ss]ucces)s|List|Array|Items|Rows|Records|Queue)`;
const RECEIVER = String.raw`((?:[\w$@]+(?:\?|!)?\.)*(?:${MANY}))(?:\?|!)?`;
const NOT_MANY = /(^|[.@])(this|props|params|args|options|settings|headers|css|styles|classes|flags|keys|permissions|scopes|roles|fs|canvas|https|os|js|ts|s|contents)$/i;
const ANYWHERE = String.raw`(?<![\w$.@])`;
const COLLECT = 'a search through';
const QUERY = 'a query';
const SORT = 'a sort of';
const MOVE = 'moving every item of';
const COPY = 'a copy of everything so far';

const OPS = {
  js: [
    [new RegExp(String.raw`${ANYWHERE}${RECEIVER}\.(?:includes|indexOf|lastIndexOf|find|findIndex|findLast|filter|some)\(`, 'g'), COLLECT],
    [new RegExp(String.raw`\bawait\s+(?:prisma|db|tx|trx|knex|database|sequelize|[\w$.]*[Rr]epo(?:sitory)?|[\w$.]*\.db|[A-Z]\w*)\.(?:\w+\.)?(?:find\w*|query|select|count|aggregate|create|update|delete|insert|upsert|destroy|save|exec\w*)\(`, 'g'), QUERY],
    [new RegExp(String.raw`${ANYWHERE}${RECEIVER}\.(?:sort|toSorted)\(`, 'g'), SORT],
    [new RegExp(String.raw`${ANYWHERE}${RECEIVER}\.(?:shift\(\)|unshift\(|splice\(0\b)`, 'g'), MOVE],
    [/\.reduce\s*(?:<[^>\n]*>)?\(\s*\(\s*([\w$]+)[^)]*\)\s*(?::[^=\n]*)?=>\s*(?:\{\s*return\s*)?\(?\s*[[{]\s*\.\.\.\1\b/g, COPY],
  ],
  py: [
    [new RegExp(String.raw`${ANYWHERE}${RECEIVER}\.(?:index|count)\(`, 'g'), COLLECT],
    [new RegExp(String.raw`\bin\s+((?:[\w]+\.)*(?:\w+_list|\w+_rows))\b(?!\s*[.([])`, 'g'), COLLECT],
    [/\.objects\.(?:get|filter|create|exclude|get_or_create)\(|\b(?:session|db)\.(?:get|exec|execute|query|scalars?|commit)\(|\b(?:cursor|cur|conn|connection)\.execute\(/g, QUERY],
    [new RegExp(String.raw`\bsorted\((${MANY})\b|${ANYWHERE}${RECEIVER}\.sort\(`, 'g'), SORT],
    [new RegExp(String.raw`${ANYWHERE}${RECEIVER}\.(?:pop\(0\)|insert\(0\b)`, 'g'), MOVE],
  ],
  go: [
    [new RegExp(String.raw`\bslices\.(?:Contains|ContainsFunc|Index|IndexFunc)\((${MANY})\b`, 'g'), COLLECT],
    [/\.(?:Query|QueryRow|Exec)(?:Context)?\(|\b(?:\w+\.)*[sS]tore\.(?:Get|List|Create|Update|Delete)\w*\(/g, QUERY],
    [new RegExp(String.raw`\b(?:sort|slices)\.(?:Sort|Slice|SortFunc|Strings)\(${RECEIVER}`, 'g'), SORT],
  ],
  rb: [
    [new RegExp(String.raw`${ANYWHERE}${RECEIVER}\.(?:include\?|index|find_index|detect)\b`, 'g'), COLLECT],
    [/(?<![\w.:])[A-Z]\w*(?:::[A-Z]\w*)*\.(?:find|find_by!?|where|exists\?|create!?|count)\b/g, QUERY],
  ],
  php: [
    [new RegExp(String.raw`\b(?:in_array|array_search)\([^,()]+,\s*(\$(?:this->)?${MANY})\b`, 'g'), COLLECT],
    [/(?<![\w\\])[A-Z]\w*::(?:find|findOrFail|where|create|firstOrCreate|query)\(|->(?:query|prepare)\(/g, QUERY],
  ],
  java: [[new RegExp(String.raw`${ANYWHERE}${RECEIVER}\.(?:contains|indexOf)\(`, 'g'), COLLECT], [/\b\w*[rR]epository\.(?:find|save|delete|count|exists)\w*\(|\bentityManager\.\w+\(/g, QUERY]],
  rs: [[new RegExp(String.raw`${ANYWHERE}${RECEIVER}\.(?:contains|iter\(\)\.(?:any|find|position))\(`, 'g'), COLLECT], [/\bsqlx::query\w*!?\s*[(!]/g, QUERY]],
};
OPS.kt = OPS.java;
OPS.cs = [[new RegExp(String.raw`${ANYWHERE}${RECEIVER}\.(?:Contains|IndexOf|Any|First|FirstOrDefault|Single|SingleOrDefault|Where)\(`, 'g'), COLLECT], [/\bawait\s+_?\w*(?:[cC]ontext|[dD]b|[rR]epository)\.(?:\w+\.)?(?:Find|First|Single|ToList|SaveChanges|Get|Add|Any)\w*\(/g, QUERY]];
OPS.dart = [[new RegExp(String.raw`${ANYWHERE}${RECEIVER}\.(?:contains|indexOf|firstWhere|where|any)\(`, 'g'), COLLECT]];

/** No loop is longer than this, or more in number. A file made to waste time would otherwise succeed. */
const FAR = 60000;
const MOST = 1500;
/** The offset after the bracket that closes the one at `at`. */
function pair(code, at) {
  let depth = 0;
  for (let i = at; i < Math.min(code.length, at + FAR); i++) { if (code[i] === '(') depth++; else if (code[i] === ')' && --depth === 0) return i + 1; }
  return Math.min(code.length, at + FAR);
}
/** The places that run once for every item: [from, to, names of the item]. */
function loops(lang, code) {
  const found = [];
  if (lang === 'py' || lang === 'rb') {
    const lines = code.split('\n');
    const at = [];
    lines.reduce((sum, l, i) => { at[i] = sum; return sum + l.length + 1; }, 0);
    const starts = lang === 'py' ? /^(\s*)(?:async\s+)?for\s+(.+?)\s+in\s.*:\s*$/ : /^(\s*).*\.(?:each\w*|map|flat_map|select|reject|filter_map|times)\b[^|]*(?:do|\{)\s*\|([^|]*)\|\s*$/;
    lines.forEach((l, i) => {
      const m = l.length < 1000 && l.trim() && l.match(starts);
      if (!m) return;
      let j = i + 1;
      while (j < lines.length && (!lines[j].trim() || lines[j].match(/^\s*/)[0].length > m[1].length)) j++;
      found.push([at[i] + l.length, at[j] ?? code.length, m[2].match(/\w+/g) || []]);
    });
    return found;
  }
  for (const m of code.matchAll(/(?<![.\w$])(?:for|foreach)\b\s*(?:await\s*)?/g)) {
    if (found.length >= MOST) return found;
    const head = code[m.index + m[0].length] === '(' ? pair(code, m.index + m[0].length) : code.indexOf('{', m.index);
    const open = code.indexOf('{', head - (code[head] === '{' ? 0 : 1));
    if (head <= 0 || open < 0 || code.slice(head, open).trim()) continue;
    const said = code.slice(m.index, head);
    found.push([open, open + 1 + closing(code.slice(open + 1, open + 1 + FAR), 0), said.match(/(?:const|let|var|final|auto|in|for)?\s*\(?([^;]*?)\s+(?:of|in|:=\s*range|:)\s/)?.[1].match(/[\w$]+/g) || [said.match(/as\s+\$(\w+)/)?.[1]].filter(Boolean)]);
  }
  for (const m of code.matchAll(/\.(?:forEach|map|flatMap|filter|reduce|some|every|find|findIndex|Select|Where|ForEach|filterMap)\s*\(/g)) {
    if (found.length >= MOST) return found;
    const open = m.index + m[0].length - 1;
    const to = pair(code, open);
    const item = code.slice(open + 1, open + 160).match(/^\s*(?:async\s*)?(?:\(([^)]*)\)|([\w$]+))\s*=>/);
    if (item) found.push([open + 1 + item[0].length, to, (item[1] ?? item[2]).match(/[\w$]+/g) || []]);
  }
  return found;
}

/** Finds repeated work on the lines in `added`: [{line, text}]. Only code for the product counts, not tests or tools. */
export function repeated(file, text, added) {
  const lang = language(file);
  if (!OPS[lang] || isTestFile(file) || NEVER.test(file)) return [];
  const code = read(lang, text).code.replace(/[^\n]{1000,}/g, (long) => ' '.repeat(long.length));
  const around = loops(lang, code).slice(0, MOST);
  const found = new Map();
  for (const [re, what] of OPS[lang]) {
    for (const m of code.matchAll(re)) {
      const name = m.slice(1).find(Boolean) || '';
      const inside = around.filter(([from, to]) => m.index >= from && m.index < to);
      if ((!inside.length && what !== COPY) || NOT_MANY.test(name)) continue;
      const root = name.replace(/^this\./, '').split(/[.?!]/)[0];
      // What belongs to the item itself is small, and so is what the loop made a moment ago.
      const from = Math.max(0, ...inside.map((l) => l[0]));
      if (what !== QUERY && what !== COPY && (inside.some(([, , names]) => names.includes(root)) || new RegExp(String.raw`(?:const|let|var|final)?\s*\b${root.replace(/[$@]/g, '\\$&')}\s*(?::=|=[^=>]|:[^=\n]*=[^=>])`).test(code.slice(from, m.index)))) continue;
      const line = code.slice(0, m.index + m[0].search(/\S/)).split('\n').length;
      if (added.has(line) && !found.has(line)) found.set(line, { line, text: `${what}${name && what !== COPY ? ` "${name}"` : ''} for every item of a loop` });
    }
  }
  return [...found.values()].sort((a, b) => a.line - b.line);
}
