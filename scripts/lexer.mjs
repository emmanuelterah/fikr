/** Finds the comments in a source file, by reading strings, templates and patterns the way each language does. */

const C_STYLE = new Set(['js', 'go', 'rs', 'java', 'kt', 'cs', 'dart', 'php']);
const HASH = new Set(['py', 'rb', 'php']);
const NESTED_COMMENTS = new Set(['rs', 'kt', 'dart']);
const CLOSER = { '(': ')', '[': ']', '{': '}', '<': '>' };
const JS_WORD = /\b(return|case|from|import|typeof|instanceof|in|of|else|do|default|extends|await|yield|throw|new|void|delete|as)$/;
const RB_WORD = /\b(return|if|unless|while|until|and|or|not|when|in|then|do|else|elsif|puts|raise|yield)$/;

/** Returns every comment as {start, end, text, own}, where `own` means nothing else shares its first line. */
export const comments = (lang, text) => read(lang, text).comments;

/**
 * Reads a file once and returns its comments, and two copies of its text of the same length:
 * `code` without comments and text contents, `spoken` without comments only.
 */
export function read(lang, text) {
  const found = [];
  const quiet = [];
  const resume = [];
  const heredocs = [];
  const size = text.length;
  let line = 1;
  let lineStart = 0;
  let last = '';
  let i = 0;

  const skip = (to) => {
    for (const end = Math.min(to, size); i < end; i++) if (text[i] === '\n') { line++; lineStart = i + 1; }
  };
  const after = (mark, from) => { const at = text.indexOf(mark, from); return at < 0 ? size : at + mark.length; };
  const lineEnd = (from) => { const at = text.indexOf('\n', from); return at < 0 ? size : at; };
  const before = (n = 14) => text.slice(Math.max(lineStart, i - n), i);
  const comment = (to) => {
    const body = text.slice(i, to);
    const start = line;
    const own = !text.slice(lineStart, i).trim();
    skip(to);
    found.push({ from: to - body.length, to, start, end: start + body.replace(/\n$/, '').split('\n').length - 1, text: body.trimEnd(), own });
  };
  /** Reads on inside a string until its closing mark, or until embedded code starts. */
  const inside = (from, s) => {
    let j = from;
    let level = s.level || 0;
    while (j < size) {
      if (text.startsWith(s.close, j)) {
        if (level) { level--; j++; continue; }
        if (s.doubled && text.startsWith(s.close, j + s.close.length)) { j += 2 * s.close.length; continue; }
        break;
      }
      if (s.embed && text.startsWith(s.embed, j)) { resume.push({ ...s, level, depth: 0 }); quiet.push([from, j]); skip(j + 2); last = '{'; return; }
      if (!s.multi && text[j] === '\n') { quiet.push([from, j]); skip(j); last = '"'; return; }
      if (s.open && text[j] === s.open) level++;
      j += s.escape && text[j] === '\\' ? 2 : 1;
    }
    quiet.push([from, j]);
    skip(j + s.close.length);
    last = '"';
  };
  const pattern = () => {
    let j = i + 1;
    for (let set = false; j < size && (lang === 'rb' || text[j] !== '\n') && (set || text[j] !== '/'); j++) {
      if (text[j] === '\\') j++; else if (text[j] === '[') set = true; else if (text[j] === ']') set = false;
    }
    if (text[j] === '/') quiet.push([i + 1, j]);
    skip(text[j] === '/' ? j + 1 : i + 1);
    last = '"';
  };
  const blockEnd = () => {
    if (!NESTED_COMMENTS.has(lang)) return after('*/', i + 2);
    let depth = 1;
    let j = i + 2;
    for (; j < size && depth; j++) {
      if (text.startsWith('/*', j)) { depth++; j++; } else if (text.startsWith('*/', j)) { depth--; j++; }
    }
    return j;
  };
  const plain = () => {
    const c = text[i];
    const top = resume.at(-1);
    if (top && c === '{') top.depth++;
    if (top && c === '}') top.depth--;
    if (!/\s/.test(c)) last = c;
    skip(i + 1);
  };

  /** Strings that only one language has. Returns true when it read one. */
  const special = {
    js() {
      if (text[i] === '`') { inside(i + 1, { close: '`', multi: true, escape: true, embed: '${' }); return true; }
      if (text[i] === "'" && /\w/.test(text[i - 1] || '') && !JS_WORD.test(before())) { skip(i + 1); return true; }
      if (text[i] === '/' && text[i - 1] !== '<' && !(last === '}' && text[i + 1] === '>') && (!last || /[(,=:[!&|?{};+\-*%<>~^]/.test(last) || JS_WORD.test(before().trimEnd()))) { pattern(); return true; }
      return false;
    },
    go() {
      if (text[i] !== '`') return false;
      inside(i + 1, { close: '`', multi: true });
      return true;
    },
    rs() {
      const raw = text[i] === 'r' && !/\w/.test((text[i - 1] || '').replace(/[bc]/, '')) && text.slice(i, i + 12).match(/^r(#*)"/);
      if (raw) { inside(i + raw[0].length, { close: `"${raw[1]}`, multi: true }); return true; }
      if (text[i] === '"') { inside(i + 1, { close: '"', multi: true, escape: true }); return true; }
      if (text[i] !== "'") return false;
      const char = text.slice(i, i + 14).match(/^'(\\(u\{[^}]*\}|x..|.)|[^'\\])'/su);
      if (char) quiet.push([i + 1, i + char[0].length - 1]);
      skip(i + (char ? char[0].length : 1));
      last = '"';
      return true;
    },
    java() {
      if (!text.startsWith('"""', i)) return false;
      inside(i + 3, { close: '"""', multi: true, escape: true });
      return true;
    },
    kt() {
      const triple = text.startsWith('"""', i);
      if (text[i] !== '"') return false;
      inside(i + (triple ? 3 : 1), triple ? { close: '"""', multi: true, embed: '${' } : { close: '"', escape: true, embed: '${' });
      return true;
    },
    dart() {
      const q = text[i];
      if (q !== '"' && q !== "'") return false;
      const raw = text[i - 1] === 'r' && !/\w/.test(text[i - 2] || '');
      const triple = text.startsWith(q.repeat(3), i);
      inside(i + (triple ? 3 : 1), { close: triple ? q.repeat(3) : q, multi: triple, escape: !raw, embed: raw ? null : '${' });
      return true;
    },
    cs() {
      if (text[i] === '#' && !text.slice(lineStart, i).trim()) { const end = Math.min(lineEnd(i), after('//', i) - 2); quiet.push([i, end]); skip(end); return true; }
      if (text[i] !== '"') return false;
      const quotes = text.slice(i).match(/^"+/)[0].length;
      if (quotes >= 3 && !/@\$?$/.test(before(2))) inside(i + quotes, { close: '"'.repeat(quotes), multi: true });
      else if (/@\$?$/.test(before(2))) inside(i + 1, { close: '"', multi: true, doubled: true });
      else inside(i + 1, { close: '"', escape: true });
      return true;
    },
    php() {
      if (text.startsWith('?>', i)) { const end = after('<?', i + 2); quiet.push([i + 2, end]); skip(end); return true; }
      const doc = text[i] === '<' && text.slice(i, i + 80).match(/^<<<[ \t]*(["']?)(\w+)\1/);
      if (doc) {
        const rest = text.slice(i).match(new RegExp(`\\n[ \\t]*${doc[2]}\\b`));
        const end = rest ? i + rest.index + rest[0].length : size;
        quiet.push([i, end]);
        skip(end);
        last = '"';
        return true;
      }
      if (text[i] !== '"' && text[i] !== "'" && text[i] !== '`') return false;
      inside(i + 1, { close: text[i], multi: true, escape: true });
      return true;
    },
    py() {
      const q = text[i];
      if ((q !== '"' && q !== "'") || !text.startsWith(q.repeat(3), i)) return false;
      inside(i + 3, { close: q.repeat(3), multi: true, escape: true });
      return true;
    },
    rb() {
      const c = text[i];
      const atStart = i === lineStart;
      if (atStart && text.startsWith('=begin', i)) { const end = after('\n=end', i); comment(lineEnd(end)); return true; }
      if (atStart && /^__END__\r?(\n|$)/.test(text.slice(i, i + 9))) { quiet.push([i, size]); skip(size); return true; }
      const starts = !last || /[(,=:[!&|?{};+\-*%<>~^\n]/.test(last) || RB_WORD.test(before().trimEnd());
      const argument = /[\w?!)\]]\s$/.test(before(2)) && !/\s|=/.test(text[i + 1] || ' ');
      if (c === '?' && /^\?[^\s\w]($|[\s,)\].;])/.test(text.slice(i, i + 3)) && !/[\w)\]]$/.test(before(1))) { skip(i + 2); last = '"'; return true; }
      if (c === '$' && /^\$[`'"/~!@&+,;<>.:\\]/.test(text.slice(i, i + 2))) { skip(i + 2); last = 'x'; return true; }
      if (c === ':' && text[i + 1] === '"') { skip(i + 1); return true; }
      const doc = c === '<' && text.slice(i, i + 80).match(/^<<([~-]?)(["'`]?)([A-Za-z_]\w*)\2/);
      if (doc && (doc[1] || doc[2] || /^[A-Z]/.test(doc[3])) && (starts || argument || /[\s(,=]$/.test(before(1))) && !/\bclass\s*$/.test(before())) { heredocs.push(doc[3]); skip(i + doc[0].length); last = '"'; return true; }
      const percent = c === '%' && (starts || argument) && text.slice(i, i + 3).match(/^%([qQwWiIrsx]?)([^\w\s=]|=(?=\S))/);
      if (percent) {
        const open = percent[2];
        const close = CLOSER[open] || open;
        const code = !/[qwis]/.test(percent[1]);
        inside(i + percent[0].length, { close, open: CLOSER[open] ? open : null, multi: true, escape: true, embed: code ? '#{' : null });
        return true;
      }
      if (c === '/' && (starts || argument)) { inside(i + 1, { close: '/', multi: true, escape: true, embed: '#{' }); return true; }
      if (c === '"' || c === '`') { inside(i + 1, { close: c, multi: true, escape: true, embed: '#{' }); return true; }
      if (c === "'") { inside(i + 1, { close: c, multi: true, escape: true }); return true; }
      return false;
    },
  };

  if (lang === 'php') { quiet.push([0, after('<?', 0)]); skip(after('<?', 0)); }
  if (/^#!\s*\//.test(text) && lang !== 'py' && lang !== 'rb') skip(lineEnd(0));
  while (i < size) {
    const c = text[i];
    const top = resume.at(-1);
    if (c === '\n' && heredocs.length) {
      let at = i + 1;
      while (heredocs.length) {
        const name = heredocs.shift();
        while (at < size && text.slice(at, lineEnd(at)).trim() !== name) at = lineEnd(at) + 1;
        at = lineEnd(at) + (heredocs.length ? 1 : 0);
      }
      quiet.push([i + 1, at]);
      skip(at);
      last = '\n';
    } else if (top && c === '}' && top.depth === 0) { resume.pop(); inside(i + 1, top); }
    else if (HASH.has(lang) && c === '#' && !(lang === 'php' && text[i + 1] === '[')) comment(phpEnd(lineEnd(i)));
    else if (C_STYLE.has(lang) && c === '/' && text[i + 1] === '*') comment(blockEnd());
    else if (C_STYLE.has(lang) && c === '/' && text[i + 1] === '/' && !(lang === 'js' && /\b(https?|ftp|wss?|file):$/.test(before()))) comment(phpEnd(lineEnd(i)));
    else if (special[lang]()) continue;
    else if (c === '"' || c === "'") inside(i + 1, { close: c, escape: true });
    else if (lang === 'rb' && c === '\n') { last = '\n'; skip(i + 1); } else plain();
  }
  const blank = (spans) => {
    let out = '';
    let at = 0;
    for (const [from, to] of spans.sort((a, b) => a[0] - b[0])) {
      if (to <= at) continue;
      const start = Math.max(from, at);
      out += text.slice(at, start) + text.slice(start, to).replace(/[^\n]/g, ' ');
      at = Math.max(to, start);
    }
    return out + text.slice(at);
  };
  const said = found.map((c) => [c.from, c.to]);
  return { comments: found, code: blank([...said, ...quiet]), spoken: blank(said) };

  function phpEnd(end) {
    const close = lang === 'php' ? text.slice(i, end).indexOf('?>') : -1;
    return close < 0 ? end : i + close;
  }
}
