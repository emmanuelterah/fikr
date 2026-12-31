// What a refactor may not touch. The tests from before show that the code still does the same, so they stay as they are.
// Two things are allowed: importing from another place, since code moves, and new lines beside the old ones.
import { RECORDED, isTestFile } from './integrity.mjs';
import { read } from './lexer.mjs';
import { langOf } from './standards.mjs';

/** Statements that only say where something comes from. A use of `using` or `use` inside a function is none of them. */
const JS = [
  /^[ \t]*import\s*(?:type\s+)?[\w$*{},\s]*?(?:from\s*)?(?:"[^"\n]*"|'[^'\n]*')[ \t]*;?/gm,
  /^[ \t]*(?:const|let|var)\s+[\w$\s{},:]+=\s*(?:await\s+)?(?:require|import)\(\s*(?:"[^"\n]*"|'[^'\n]*')\s*\)(?:\.\w+)?[ \t]*;?/gm,
  /(?<=\b(?:require|import|(?:jest|vi)\.\w+)\(\s*)(?:"[^"\n]*"|'[^'\n]*')/g,
];
const PY = [/^[ \t]*(?:from\s+[\w.]+\s+)?import\s+(?:\([^)]*\)|[\w.,* \t]+)/gm, /(?<=\bpatch\(\s*)(?:"[\w.]*"|'[\w.]*')/g];
const GO = [/^package\s+\w+/gm, /^import\s+(?:\([^)]*\)|[\w.]*\s*"[^"\n]*")/gm];
const OTHERS = [/^(?:import|package|namespace|use|mod|using|require|require_relative|require_once)\b(?!\s*\()(?!\s+var\b)[^;\n]*;?/gm];
const importsOf = (file) => (/\.[cm]?[jt]sx?$/.test(file) ? JS : /\.py$/.test(file) ? PY : /\.go$/.test(file) ? GO : OTHERS);
/** The lines of a test without its imports and comments, its empty lines and its indentation. So a test that is put into a comment is gone. */
function linesOf(file, given) {
  const text = given.replace(/\r\n/g, '\n');
  const spoken = langOf(file) ? read(langOf(file), text).spoken : text;
  return importsOf(file).reduce((t, re) => t.replace(re, ''), spoken).split('\n').map((l) => l.trim()).filter(Boolean);
}

/** What tests lean on, such as orders/tests/factories.py or src/test-utils.tsx. */
const HELPERS = /(^|\/)(tests?|specs?|testing|test[-_]?(utils?|helpers?|support|setup|kit))(\/|\.[^/]+$)/i;
/** Whether a file showed before the change what the code does: a test, what helps it, or a recorded answer. */
export const showsBehaviour = (file) => isTestFile(file) || RECORDED.test(file) || HELPERS.test(file);

/** How a test differs from before: 'same', 'imports' when only imports or comments did, 'added' when the old lines are all still there in order, or 'changed'. `after` is null when it is gone. */
export function difference(file, before, after) {
  // git calls an empty file that moved a deleted one.
  if (before === after || !before.trim()) return 'same';
  if (after === null) return 'changed';
  if (RECORDED.test(file)) return 'changed';
  const old = linesOf(file, before);
  const now = linesOf(file, after);
  let found = 0;
  for (const line of now) if (line === old[found]) found++;
  if (found < old.length) return 'changed';
  return now.length > old.length ? 'added' : 'imports';
}

/** Reads `git diff --name-status -M -z` as [{was, file}]. `was` is null for a new file, and `file` for a deleted one. */
export function moved(fields) {
  const out = [];
  for (let i = 0; i < fields.length;) {
    const status = fields[i][0];
    const twice = status === 'R' || status === 'C';
    out.push({ was: status === 'A' || status === 'C' ? null : fields[i + 1], file: status === 'D' ? null : fields[i + (twice ? 2 : 1)] });
    i += twice ? 3 : 2;
  }
  return out;
}
