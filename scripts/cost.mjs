// Finds added code whose cost grows faster than its data. A query for every item (N+1) is refused, since it is slow at any
// size worth storing. A search or a sort for every item is only pointed out, because with few items it does not matter.
import fs from 'node:fs';
import path from 'node:path';
import { isTestFile } from './integrity.mjs';
import { read } from './lexer.mjs';
import { declarations } from './map.mjs';
import { closing, language } from './standards.mjs';
import { parts } from './symbols.mjs';

const NEVER = /(^|\/)(scripts?|seeds?|seeders?|factories|migrations?|migrate|benchmarks?|examples?|demo|development|tools?|bin|\.[^/]+)\//i;
/** Names that sound like a collection. A text or a single record is searched quickly. */
const MANY = String.raw`[A-Za-z_$@][\w$]*?(?:(?<![s'uia]|[Cc]las|[Aa]cces|[Aa]ddres|[Pp]roces|[Pp]rogres|[Ss]ucces)s|List|Array|Items|Rows|Records|Queue)`;
const RECEIVER = String.raw`((?:[\w$@]+(?:\?|!)?\.)*(?:${MANY}))(?:\?|!)?`;
const NOT_MANY = /(^|[.@])(this|props|params|args|options|settings|headers|css|styles|classes|flags|keys|permissions|scopes|roles|fs|canvas|https|os|js|ts|s|contents)$/i;
const ANYWHERE = String.raw`(?<![\w$.@])`;
const COLLECT = 'a search through';
const QUERY = 'a query';
const WAIT = 'something waited for';
const SORT = 'a sort of';
const MOVE = 'moving every item of';
const COPY = 'a copy of everything so far';
/** How many functions a query may hide behind. */
const DEEP = 2;

const OPS = {
  js: [
    [new RegExp(String.raw`${ANYWHERE}${RECEIVER}\.(?:includes|indexOf|lastIndexOf|find|findIndex|findLast|filter|some)\(`, 'g'), COLLECT],
    [new RegExp(String.raw`(?:(?<![\w$.])(?:[\w$]+\.)*(?:prisma|db|tx|trx|knex|database|sequelize|supabase|[\w$]*[Rr]epo(?:sitory)?)|\bawait\s+[A-Z]\w*)\.(?:\w+\.)?(?:find\w*|query\w*|select|count|aggregate|create\w*|update\w*|delete\w*|insert\w*|upsert\w*|destroy|save|exec\w*|\$(?:query|execute)Raw\w*)(?:<[^>\n]*>)?[(${'`'}]`, 'g'), QUERY],
    [/\bawait\s+[\w$.]+\(/g, WAIT],
    [new RegExp(String.raw`${ANYWHERE}${RECEIVER}\.(?:sort|toSorted)\(`, 'g'), SORT],
    [new RegExp(String.raw`${ANYWHERE}${RECEIVER}\.(?:shift\(\)|unshift\(|splice\(0\b)`, 'g'), MOVE],
    [/\.reduce\s*(?:<[^>\n]*>)?\(\s*\(\s*([\w$]+)[^)]*\)\s*(?::[^=\n]*)?=>\s*(?:\{\s*return\s*)?\(?\s*[[{]\s*\.\.\.\1\b/g, COPY],
  ],
  py: [
    [new RegExp(String.raw`${ANYWHERE}${RECEIVER}\.(?:index|count)\(`, 'g'), COLLECT],
    [new RegExp(String.raw`\bin\s+((?:[\w]+\.)*(?:\w+_list|\w+_rows))\b(?!\s*[.([])`, 'g'), COLLECT],
    [/\.objects\.(?:get|filter|create|exclude|get_or_create)\(|\b(?:session|db)\.(?:get|exec|execute|query|scalars?|commit)\(|\b(?:cursor|cur|conn|connection)\.execute\(|\.save\(\)/g, QUERY],
    [/\bawait\s+[\w.]+\(/g, WAIT],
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
    [/(?<![\w.:])[A-Z]\w*(?:::[A-Z]\w*)*\.(?:find|find_by!?|where|exists\?|create!?|count)\b|\.(?:save!?|update!|destroy!)(?![\w?])/g, QUERY],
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

/** Items that are many rows at once, so a query for each of them is what one should do. The second is for the call that makes them, and for a short list that is written out in the code. */
const BATCH = /^_?(chunk|batch|page|slice|group)(s|ed)?\d*$|(Chunk|Batch|Page|_chunk|_batch|_page)$/;
const FEW = /\b(array_)?(chunk|batch|batched|slices|paginat\w*|each_slice|find_in_batches)\w*\s*\(|(?:\bof|\bin|\bforeach\s*\()\s*[[(][^[\]()]{0,300}[\])]\s*(?:as\b|\)|:|$)/i;
/** SQL as text, for the drivers that no pattern above knows. */
const SQL_READS = /\bselect\b[^;]{1,2000}?\bfrom\s+[\w"`[]/i;
const SQL_WRITES = /\binsert\s+into\s+[\w"`[]|\bupdate\s+[\w"`.[\]]+\s+set\b|\bdelete\s+from\s+[\w"`[]/i;
const WRITING = /(?:create|update|delete|insert|upsert|destroy|save|executeRaw|commit|add|remove)\w*!?\W*$/i;

/** No loop is longer than this, or more in number. A file made to waste time would otherwise succeed. */
const FAR = 60000;
const MOST = 1500;
/** The offset after the bracket that closes the one at `at`. */
function pair(code, at) {
  let depth = 0;
  for (let i = at; i < Math.min(code.length, at + FAR); i++) { if (code[i] === '(') depth++; else if (code[i] === ')' && --depth === 0) return i + 1; }
  return Math.min(code.length, at + FAR);
}
/** The offset of the bracket that is open at `at`, or -1. */
function opened(code, at) {
  let depth = 0;
  for (let i = at; i > Math.max(-1, at - 2000); i--) { if (')]}'.includes(code[i])) depth++; else if ('([{'.includes(code[i]) && depth-- === 0) return i; }
  return -1;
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
    // [load(o) for o in orders]: what stands before "for" runs for every item.
    for (const m of lang === 'py' ? code.matchAll(/\sfor\s+([\w,() ]{1,100}?)\s+in\s/g) : []) {
      const open = opened(code, m.index);
      if (open >= 0) found.push([open + 1, m.index, m[1].match(/\w+/g) || []]);
    }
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
  for (const m of code.matchAll(/(?:\.|->)(?:forEach|each|map|flatMap|filter|reduce|some|every|find|findIndex|Select|Where|ForEach|filterMap)\s*\(/g)) {
    if (found.length >= MOST) return found;
    const open = m.index + m[0].length - 1;
    const to = pair(code, open);
    const item = code.slice(open + 1, open + 160).match(/^\s*(?:(?:async\s*|fn\s*)?(?:\(([^)]*)\)|([\w$]+))\s*=>|(?:async\s+)?function\s*\w*\s*\(([^)]*)\)[^{(]*(?:\([^)]*\)\s*)?\{)/);
    if (item) found.push([open + 1 + item[0].length, to, (item[1] ?? item[2] ?? item[3]).match(/[\w$]+/g) || []]);
  }
  return found;
}

/** Whether the added lines of a file read from a database or write to one, as {reads, writes}. */
export function usesData(file, text, added) {
  const lang = language(file);
  const none = { reads: false, writes: false };
  if (!lang || isTestFile(file) || NEVER.test(file)) return none;
  const { code, spoken } = read(lang, text);
  const lineOf = (at) => code.slice(0, at).split('\n').length;
  const asks = (OPS[lang] || []).filter(([, what]) => what === QUERY).flatMap(([re]) => [...code.matchAll(re)]).filter((m) => added.has(lineOf(m.index + m[0].search(/\S/)))).map((m) => m[0]);
  const said = spoken.split('\n').filter((_, i) => added.has(i + 1)).join('\n');
  const writes = asks.some((a) => WRITING.test(a)) || SQL_WRITES.test(said);
  return { reads: asks.length > 0 || writes || SQL_READS.test(said), writes };
}

/** The code without its text and very long lines, and the loops in it. */
function inLoops(lang, text) {
  const code = read(lang, text).code.replace(/[^\n]{1000,}/g, (long) => ' '.repeat(long.length));
  return { code, around: loops(lang, code).slice(0, MOST) };
}
/** The statement that a loop begins with, also when it is a chain over several lines. */
function headOf(code, from) {
  let start = code.lastIndexOf('\n', from - 2) + 1;
  for (let n = 0; n < 8 && start > 0 && /^\s*(?:\.|->|\?\.)/.test(code.slice(start, start + 200)); n++) start = code.lastIndexOf('\n', start - 2) + 1;
  return code.slice(start, from);
}
/** Whether all of these loops go over whole batches, or over a few items that the code itself lists. */
const isShort = (code, inside) => inside.every(([from, , names]) => names.some((n) => BATCH.test(n)) || FEW.test(headOf(code, from)));
/** The functions that the lines in `added` call for every item of a loop, as [{line, name}]. After a dot, a name of one word such as "get" says too little. */
export function calledInLoops(file, text, added) {
  const lang = language(file);
  if (!OPS[lang] || isTestFile(file) || NEVER.test(file)) return [];
  const { code, around } = inLoops(lang, text);
  const calls = [...code.matchAll(/(\.|->|::)?\b([A-Za-z_]\w*)\s*\(/g)].filter((m) => !m[1] || parts(m[2]).length > 1)
    .map((m) => ({ at: m.index, name: m[2], inside: around.filter(([from, to]) => m.index >= from && m.index < to) })).filter((c) => c.inside.length && !isShort(code, c.inside));
  const handed = [...code.matchAll(/(?:\.|->)(?:forEach|map|flatMap)\s*\(\s*(?:[\w$]+\.)*([A-Za-z_]\w*)\s*\)/g)].map((m) => ({ at: m.index + m[0].length - 1, name: m[1] }));
  return [...calls, ...handed].map((c) => ({ line: code.slice(0, c.at).split('\n').length, name: c.name })).filter((c) => added.has(c.line));
}
/** Tells for the name of a function where it asks a database, itself or through others, as "path:line", or null. When several share the name, all of them have to. */
export function asking(map) {
  const known = new Map();
  const textOf = (d) => { try { return fs.readFileSync(path.join(map.root, d.file), 'utf8'); } catch { return ''; } };
  const where = (name, lang, left) => {
    // What is out of reach from deep inside may be within reach from a loop, so the depth belongs to the answer.
    const key = `${lang} ${name} ${left}`;
    if (known.has(key)) return known.get(key);
    const all = declarations(map, name).filter((d) => language(d.file) === lang && !isTestFile(d.file));
    if (!all.length || all.length > 5 || all.some((d) => /class|interface|type|struct|enum|trait|module/.test(d.kind))) return null;
    const asks = all.every((d) => {
      const text = textOf(d);
      const all = text.split('\n');
      // An arrow function without braces ends at the first empty line.
      const gap = /=>[^{]*$/.test(all[d.line - 1] || '') ? all.findIndex((l, i) => i >= d.line && !l.trim()) : -1;
      const last = gap > 0 ? Math.min(gap, d.end) : d.end;
      const lines = new Set(Array.from({ length: last - d.line + 1 }, (_, i) => d.line + i));
      if (usesData(d.file, text, lines).reads) return true;
      return left > 0 && called(d.file, text, lines).some((n) => n !== name && where(n, lang, left - 1));
    });
    known.set(key, asks ? `${all[0].file}:${all[0].line}` : null);
    return known.get(key);
  };
  return (name, file) => where(name, language(file), DEEP);
}
/** The functions that some lines call. */
const called = (file, text, lines) => [...new Set(read(language(file), text).code.split('\n').filter((_, i) => lines.has(i + 1)).flatMap((l) => (l.length > 1000 ? [] : [...l.matchAll(/(\.|->|::)?\b([A-Za-z_]\w*)\s*\(/g)])).filter((m) => !m[1] || parts(m[2]).length > 1).map((m) => m[2]))];

/** Finds repeated work on the lines in `added`: [{line, text, query}], where `query` marks one that goes to a database. Only code for the product counts, not tests or tools. */
export function repeated(file, text, added) {
  const lang = language(file);
  if (!OPS[lang] || isTestFile(file) || NEVER.test(file)) return [];
  const { code, around } = inLoops(lang, text);
  const found = new Map();
  for (const [re, what] of OPS[lang]) {
    for (const m of code.matchAll(re)) {
      const name = m.slice(1).find(Boolean) || '';
      const inside = around.filter(([from, to]) => m.index >= from && m.index < to);
      if ((!inside.length && what !== COPY) || NOT_MANY.test(name)) continue;
      if ((what === QUERY || what === WAIT) && isShort(code, inside)) continue;
      const root = name.replace(/^this\./, '').split(/[.?!]/)[0];
      // What belongs to the item itself is small, and so is what the loop made a moment ago.
      const from = Math.max(0, ...inside.map((l) => l[0]));
      if (![QUERY, COPY, WAIT].includes(what) && (inside.some(([, , names]) => names.includes(root)) || new RegExp(String.raw`(?:const|let|var|final)?\s*\b${root.replace(/[$@]/g, '\\$&')}\s*(?::=|=[^=>]|:[^=\n]*=[^=>])`).test(code.slice(from, m.index)))) continue;
      const line = code.slice(0, m.index + m[0].search(/\S/)).split('\n').length;
      if (added.has(line) && !found.has(line)) found.set(line, { line, query: what === QUERY, text: `${what}${name && what !== COPY ? ` "${name}"` : ''} for every item of a loop` });
    }
  }
  return [...found.values()].sort((a, b) => a.line - b.line);
}
