// Decides which files a commit may hold: those the approved plan names, and those that naturally come along with them.
// Anything else is a file that somebody dropped in the folder, something an agent left behind, or a change nobody asked for.
import path from 'node:path';
import { isTestFile } from './integrity.mjs';
import { langOf } from './standards.mjs';

// --- reading the plan -------------------------------------------------------
/** Before a colon: "Files", "New files", "Files to change". */
const FILES = /^[\s*_-]*(?:\w+ )?files?(?: \w+){0,2}[*_]*:[*_]*(.*)$/i;
/** The next field of a task, such as "Work:" or "Done when:". */
const FIELD = /^[\s*_-]*(?!\w*file\b)[A-Z][a-z]+(?: [a-z]+){0,3}[*_]*:/;
const NONE = /^\W*(none|no files?|nothing|n\/a)\b/i;
const VERBS = /^(?:(?:new|creates?|adds?|edits?|updates?|modify|modifies|changes?|deletes?|removes?|renames?|moves?|extends?|the|files?|folder|also|and|in|under)\b:?\s+)+/i;
const PLAIN = /^(?:\w*[Ff]ile|LICEN[CS]E|[A-Z]{4,})$/;
/** Single words that stand for files without naming one. */
const VAGUE = /^(?:various|multiple|several|many|some|others?|tb[ad]|todo|unknown|unclear|same|see|above|below|etc|and|or|[^\w*.]+)\.?$/i;

/** All forms of a path with {a,b} in it. */
function expand(text) {
  const [, before, inside, after] = text.match(/^(.*?)\{([^{}]*,[^{}]*)\}(.*)$/) || [];
  return inside === undefined ? [text] : inside.split(',').flatMap((x) => expand(before + x.trim() + after));
}
/** The entries of a list. A note in brackets belongs to the entry before it, while brackets inside a path stay. */
const split = (text) => text.replace(/`[^`]*`|\s\([^()]*\)(?!\/)/g, (x) => (x[0] === '`' ? x : '')).match(/(?:`[^`]*`|\{[^{}]*\}|[^,;`])+/g) || [];

/** The paths in one entry of a list, without the words around them: "new `src/a.ts` (the route)" is src/a.ts. */
function pathsIn(entry, known) {
  const quoted = [...entry.matchAll(/`([^`]+)`/g)].flatMap((m) => split(m[1]));
  if (quoted.length) return quoted.map((q) => q.trim());
  const text = entry.replace(/^\s*(?:[-+*]|\d+[.)])\s+/, '').replace(/^\*\*([^*]+)\*\*/, '$1').replace(/\s+(?:\((?![^()]*\)\/)|[-\u2013\u2014]\s).*$/, '').replace(/:(?:\s.*)?$/, '').trim().replace(VERBS, '');
  if (/^(?:all|everything|any(?:thing)?)\b[^/.]*$/i.test(text)) return ['.'];
  if (/^\S+$/.test(text)) return VAGUE.test(text) ? [] : [text];
  const looks = (w) => (/[\\/*]|\.\w|^\.$/.test(w) || PLAIN.test(w) || known(w)) && !/^(?:e\.g|i\.e|etc)\.?$|^\w+:\/\//i.test(w);
  return text.split(/\s+(?:and|&|\+|plus|->|\u2192|to|into)\s+/).flatMap((part) => (/\s/.test(part) && /^\S*\/.*\.\w+$/.test(part) ? [part] : part.split(/\s+/).filter(looks)));
}

/** A path as git writes it. Empty when it names the whole project, and null when it lies outside. */
function tidy(given, root) {
  let p = given.replace(/\\([_*[\]()~#])/g, '$1').replace(/\\/g, '/').replace(/^["']|["'.]$/g, '');
  const top = `${root.replace(/\\/g, '/')}/`;
  if (p.toLowerCase().startsWith(top.toLowerCase())) p = p.slice(top.length);
  p = path.posix.normalize(p).replace(/^\/+/, '').replace(/(?:\/\*\*)?\/?$/, '');
  if (/^\.\.(\/|$)|^[a-z]:/i.test(p)) return null;
  return /^[*./]*$/.test(p) ? '' : p;
}

/** The paths that a list in the plan names. `files` are those in the project, to complete a path that was cut short. */
export function listed(text, files, root) {
  const lower = new Map(files.map((f) => [f.toLowerCase(), f]));
  const known = (w) => lower.has(w.toLowerCase()) || files.some((f) => f.toLowerCase().startsWith(`${w.toLowerCase().replace(/\/$/, '')}/`));
  const found = split(text).flatMap(expand).flatMap((e) => pathsIn(e, known)).flatMap(expand).map((p) => tidy(p, root)).filter((p) => p !== null);
  return [...new Set(found.flatMap((p) => {
    if (!p || p.includes('*') || known(p)) return [p];
    const longer = files.filter((f) => f.toLowerCase().endsWith(`/${p.toLowerCase()}`));
    return longer.length === 1 ? [p, longer[0]] : [p];
  }))];
}

/** What the tasks of a plan may touch: {paths, silent, broad}. `silent` are tasks that name no file, `broad` those that name everything. */
export function planned(plan, files, root) {
  const paths = [];
  const silent = [];
  const broad = [];
  for (const task of plan.split(/^### /m).slice(1)) {
    const id = task.match(/^[\w-]+/)?.[0];
    let inside = false;
    let named = false;
    for (const line of task.split(/^## /m)[0].split('\n').slice(1)) {
      const start = line.match(FILES);
      if (start) inside = true;
      else if (!line.trim() || FIELD.test(line)) inside = inside && !line.trim() && !named;
      if (!inside) continue;
      const text = start ? start[1] : line;
      const found = NONE.test(text) ? [] : listed(text, files, root);
      if (found.length || NONE.test(text)) named = true;
      if (found.includes('')) broad.push(id);
      paths.push(...found.filter(Boolean));
    }
    if (!named) silent.push(id);
  }
  return { paths: [...new Set(paths)], silent, broad: [...new Set(broad)] };
}

// --- comparing it with a change ---------------------------------------------
const escape = (t) => t.replace(/[.+^${}()|[\]\\?]/g, '\\$&');
/** For a path in the plan, says how it names a file: 'exactly', 'folder' when it names a folder above it, or null. */
function matcher(entry) {
  const e = entry.toLowerCase().replace(/(\*\*\/)+/g, '**/').replace(/\*{3,}/g, '**');
  if (!e.includes('*')) return (file) => (file === e ? 'exactly' : file.startsWith(`${e}/`) ? 'folder' : null);
  const pattern = new RegExp(`^${e.split(/(\*\*\/|\*\*|\*)/).map((x) => ({ '**/': '(?:.*/)?', '**': '.*', '*': '[^/]*' }[x] ?? escape(x))).join('')}(/.*)?$`);
  const file = /\.\w+$/.test(e);
  return (f) => { const m = f.match(pattern); return m && (m[1] || !file ? 'folder' : 'exactly'); };
}

/** Documents, mail, archives, databases, photos and recordings: what people keep private and rarely mean to publish. */
const PRIVATE = /\.(pdf|docx?|odt|rtf|pages|xls[xmb]?|ods|numbers|pptx?|odp|csv|tsv|eml|msg|mbox|pst|vcf|ics|zip|rar|7z|tar|t?gz|bz2|xz|sqlite3?|db|mdb|accdb|dump|bak|heic|heif|jpe?g|dng|mp4|mov|avi|mkv|m4a|mp3|wav|aac|ogg|kdbx|psd)$/i;
/** Where such files belong to the program: test data, and what a website shows. */
const HOME = /(^|\/)(tests?|specs?|__tests__|e2e|fixtures?|testdata|test-data|samples?|public|assets?|static|images?|img|media|resources)\//i;
const isPrivate = (file) => PRIVATE.test(file) && !HOME.test(file);

/** Lock files, and the manifest whose change explains them. */
const LOCKS = [
  [/(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?)$/, /(^|\/)(package\.json|pnpm-workspace\.yaml)$/],
  [/(^|\/)(poetry|uv|pdm|Pipfile)\.lock$|(^|\/)requirements[^/]*\.txt$/, /(^|\/)(pyproject\.toml|Pipfile|setup\.(py|cfg)|requirements[^/]*\.(in|txt))$/],
  [/(^|\/)go\.(sum|work\.sum)$/, /(^|\/)go\.mod$/], [/(^|\/)Cargo\.lock$/, /(^|\/)Cargo\.toml$/], [/(^|\/)Gemfile\.lock$/, /(^|\/)(Gemfile|[^/]+\.gemspec)$/],
  [/(^|\/)composer\.lock$/, /(^|\/)composer\.json$/], [/(^|\/)pubspec\.lock$/, /(^|\/)pubspec\.yaml$/], [/(^|\/)mix\.lock$/, /(^|\/)mix\.exs$/],
  [/(^|\/)(packages\.lock\.json|gradle\.lockfile)$/, /\.(csproj|fsproj|gradle|gradle\.kts)$|(^|\/)Directory\.Packages\.props$/], [/(^|\/)(Podfile|flake)\.lock$/, /(^|\/)(Podfile|flake\.nix)$/],
  // What a tool writes from the source next to it.
  [/(^|\/)(schema\.rb|structure\.sql)$/, /(^|\/)db\/migrate\//], [/(^|\/)prisma\/migrations\//, /(^|\/)schema\.prisma$/], [/(^|\/)(migrations|drizzle)\/meta\//, /(^|\/)(migrations|drizzle)\/[^/]+\.sql$/],
];
/** What a test run writes down to compare with later. */
const RECORDED = /\.(snap|ambr)$|(^|\/)(__snapshots__|__screenshots__|__image_snapshots__|visual-regression|[^/]+-snapshots)\//i;
const GENERATED = /(^|\/)(__generated__|generated|gen)\/|\.(generated|gen|pb)\.\w+$|_pb2(_grpc)?\.pyi?$|(^|\/)next-env\.d\.ts$|(^|\/)(openapi|swagger)[^/]*\.(json|ya?ml)$/i;
/** What stands at the top of a file that a tool writes: a plain warning not to edit it, or only that it was made that way. */
const HANDS_OFF = /@generated\b|\bdo not (edit|modify|change)\b|\bchanges\b.{0,60}\bwill be (lost|overwritten)\b/i;
const MADE = /\bauto-?generated\b/i;
/** Whether a file says of itself that a tool writes it. With `strict`, only when it also says to keep one's hands off. */
export function isWritten(text, strict = false) {
  const top = text.slice(0, 800).split('\n').slice(0, 12).filter((l) => /^\s*(\/\/|\/?\*|#|--|<!--|;|"""|'''|@)/.test(l)).join('\n');
  return HANDS_OFF.test(top) || (!strict && MADE.test(top));
}
const TEXTS = /(^|\/)(locales?|i18n|lang(uages)?|translations?|messages)\//i;
const DOCS = /\.(mdx?|rst|adoc)$/i;
const ORDERS = /(^|\/)(CLAUDE|AGENTS|GEMINI|copilot-instructions)(\.local)?\.md$|(^|\/)\.(claude|codex|cursor|gemini|github)\//i;
const stem = (file) => file.replace(/^(.*\/)?([^/.]+)[^/]*$/, '$1$2').toLowerCase();
const folder = (file) => path.posix.dirname(file).toLowerCase();

/** Returns whether a file that the plan does not name comes along with what it does name. */
function companions(all, isPlanned) {
  const near = all.filter((c) => isPlanned(c.file)).map((c) => c.file);
  const stems = new Set(near.map(stem));
  const folders = new Set(near.map(folder));
  const texts = new Set(near.filter((f) => TEXTS.test(f)).map((f) => folder(folder(f))));
  const made = LOCKS.map(([result, from]) => [result, all.filter((c) => from.test(c.file)).map((c) => c.file)]);
  return ({ file, status }) => {
    if ((isTestFile(file) && langOf(file)) || RECORDED.test(file)) return true;
    if (made.some(([result, from]) => from.length && result.test(file) && from.some((f) => f !== file))) return true;
    if (/(^|\/)\.gitignore$/.test(file)) return true;
    if (ORDERS.test(file)) return false;
    if (DOCS.test(file)) return status === 'M' || /(^|\/)\.changeset\//.test(file);
    return GENERATED.test(file) || stems.has(stem(file)) || (TEXTS.test(file) && texts.has(folder(folder(file)))) || (/(^|\/)__init__\.py$/.test(file) && folders.has(folder(file)));
  };
}

/**
 * The files of a change that neither the plan nor an earlier reason accounts for, as {file, status, secret}.
 * `secret` marks a new file of a kind that is often private. Only its own name in the plan covers it, not its folder.
 * In a new project nobody can name every file beforehand, so there only the private ones are left.
 */
export function unplanned(changes, { paths, extras = [], fresh = false }) {
  const named = paths.map(matcher);
  const known = new Set(extras);
  const isNew = (c) => c.status === 'A' && isPrivate(c.file);
  const how = (file, word) => { const f = file.toLowerCase(); return named.some((m) => (word ? m(f) === word : m(f))); };
  const comesAlong = companions(changes, (file) => how(file));
  return changes.filter((c) => !known.has(c.file) && (isNew(c) ? !how(c.file, 'exactly') : !fresh && !how(c.file) && !comesAlong(c)))
    .map((c) => ({ ...c, secret: isNew(c) }));
}
/** The files as lines for a person: more than `most` new ones in one folder become one line, such as "node_modules/ (5210 files)". */
export function shown(odd, most = 4) {
  const above = (c) => c.file.split('/').slice(0, -1).map((_, i, parts) => `${parts.slice(0, i + 1).join('/')}/`);
  const count = new Map();
  for (const c of odd) if (c.status === 'A' && !c.secret) for (const f of above(c)) count.set(f, (count.get(f) || 0) + 1);
  const lines = odd.map((c) => {
    const top = c.status === 'A' && !c.secret ? above(c).find((f) => count.get(f) > most) : null;
    return `${({ A: 'new', D: 'deleted' }[c.status] || 'changed').padEnd(8)} ${top ? `${top} (${count.get(top)} files)` : c.file}${c.secret ? '  [often private]' : ''}`;
  });
  return [...new Set(lines)];
}
/** Says whether the plan names a file, by itself or through its folder. */
export function covering(paths) {
  const named = paths.map(matcher);
  return (file, word) => named.some((m) => { const how = m(file.toLowerCase()); return word ? how === word : Boolean(how); });
}
/** The folders and patterns among the paths, since the user approves everything in them. */
export function wide(paths, files) {
  const lower = files.map((f) => f.toLowerCase());
  return paths.map((p) => { const m = matcher(p); return { path: p, count: lower.filter((f) => (p.includes('*') ? m(f) : m(f) === 'folder')).length }; }).filter((x) => x.count);
}
