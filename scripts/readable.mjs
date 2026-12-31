// Points out added code that is hard to follow: a function that does not fit on a screen or two, and conditions deep inside
// conditions. Only a person can say whether code is easy to read, so this asks the reviewer and refuses nothing.
import { isTestFile } from './integrity.mjs';
import { read } from './lexer.mjs';
import { language } from './standards.mjs';

/** Longer than this, nobody sees the whole function at once. */
const MOST_LINES = 80;
/** A screen in JSX holds its layout as well, which is long but plain. */
const MOST_LINES_OF_A_SCREEN = 200;
const SCREEN = /\.(jsx|tsx|vue|svelte)$/i;
/** A condition or loop inside this many others. */
const MOST_DEEP = 4;
const STARTS = {
  py: /^\s*(?:async\s+)?def\s+(\w+)/, rb: /^\s*def\s+([\w.?!]+)/, go: /^func\s+(?:\([^)]*\)\s*)?(\w+)/, rs: /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+(\w+)/, php: /^\s*(?:(?:public|private|protected|static|final|abstract)\s+)*function\s+(\w+)/,
  js: /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([\w$]+)|^\s*(?:export\s+)?const\s+([\w$]+)\s*=\s*(?:async\s*)?\([^)]*\)\s*(?::[^=]+)?=>\s*\{|^\s+(?!if\b|for\b|while\b|switch\b|catch\b|return\b)(?:async\s+)?([\w$]+)\([^()]*\)\s*(?::\s*[\w<>[\]| ]+)?\s*\{\s*$/,
};
const CONTROL = /^\s*(?:\}\s*)?(?:if|elif|else if|for|foreach|while|switch|match|try|unless|until|loop)\b/;
const indent = (line) => line.match(/^\s*/)[0].replace(/\t/g, '    ').length;

/** The functions and places in the added lines of a file that are hard to follow, as [{line, text}]. */
export function tangled(file, text, added) {
  const lang = language(file);
  if (!lang || isTestFile(file)) return [];
  const lines = read(lang, text).code.split('\n');
  const found = [];
  const deep = (n) => {
    let level = indent(lines[n]);
    let above = 0;
    for (let i = n - 1; i >= 0 && level > 0; i--) {
      if (!lines[i].trim() || indent(lines[i]) >= level) continue;
      if (STARTS[lang]?.test(lines[i])) break;
      level = indent(lines[i]);
      if (CONTROL.test(lines[i])) above++;
    }
    return above;
  };
  for (const n of added) {
    const line = lines[n - 1] || '';
    if (CONTROL.test(line) && !/^\s*(?:\}\s*)?(?:elif|else if)\b/.test(line) && deep(n - 1) >= MOST_DEEP) found.push({ line: n, text: `a condition or loop inside ${deep(n - 1)} others` });
    const name = STARTS[lang] && line.match(STARTS[lang])?.slice(1).find(Boolean);
    if (!name) continue;
    let end = n;
    while (end < lines.length && (!lines[end].trim() || indent(lines[end]) > indent(line) || /^\s*[)\]}]+\s*(?::[^{]*)?\{\s*$/.test(lines[end]))) end++;
    if (/^\s*(?:[)\]}]|end\b)/.test(lines[end] || '')) end++;
    while (!lines[end - 1].trim()) end--;
    if (end - n + 1 > (SCREEN.test(file) ? MOST_LINES_OF_A_SCREEN : MOST_LINES)) found.push({ line: n, text: `${name} is ${end - n + 1} lines long` });
  }
  return found.sort((a, b) => a.line - b.line);
}
