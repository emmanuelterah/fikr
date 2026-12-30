// Finds out which file each import of a project means, so that the map knows who depends on whom.
import path from 'node:path';
import { isTestFile } from './integrity.mjs';

const EXT = { js: ['.ts', '.tsx', '.d.ts', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.vue', '.svelte', '.json', '.css', '.scss'] };
const { posix } = path;
/** JSON as people write it in settings: with comments and commas too many. */
function loose(text) {
  try { return JSON.parse(text); } catch { /* standards-ok: read again below, without the comments */ }
  try { return JSON.parse(text.replace(/("(?:[^"\\]|\\.)*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_, s) => s || '').replace(/,(\s*[}\]])/g, '$1')); } catch { return null; }
}

/**
 * Prepares the look-up for one project. `files` maps each path to what readFile() found, `settings` each settings file to its text.
 * Returns a function that gives the files an import leads to, or an empty list for a package from outside.
 */
export function linker(files, settings) {
  const has = (p) => files.has(p);
  /** Files by their last name without its ending, to find a path when only its end is known. */
  const byName = new Map();
  const inFolder = new Map();
  for (const f of files.keys()) {
    const base = posix.basename(f).replace(/\.\w+$/, '').toLowerCase();
    if (!byName.has(base)) byName.set(base, []);
    byName.get(base).push(f);
    const dir = posix.dirname(f);
    if (!inFolder.has(dir)) inFolder.set(dir, []);
    inFolder.get(dir).push(f);
  }
  /** The files whose path ends with the given one, whatever their ending. */
  const endingWith = (tail, ok) => {
    const t = tail.toLowerCase();
    return (byName.get(posix.basename(t)) || []).filter((f) => { const p = f.replace(/\.\w+$/, '').toLowerCase(); return ok.test(f) && (p === t || p.endsWith(`/${t}`)); });
  };
  const nearestTo = (from, list) => {
    const shared = (f) => { const a = from.split('/'); const b = f.split('/'); let i = 0; while (i < a.length && a[i] === b[i]) i++; return i; };
    return list.length < 2 ? list : [list.reduce((best, f) => (shared(f) > shared(best) || (shared(f) === shared(best) && f.length < best.length) ? f : best))];
  };

  const packages = new Map();
  /** Packages from outside, so that `konva/x` is not taken for a folder of the project with that name. */
  const outside = new Set();
  const aliases = [];
  const goModules = [];
  const darts = new Map();
  for (const [file, text] of settings) {
    const dir = posix.dirname(file);
    if (/(^|\/)package\.json$/.test(file)) { const p = loose(text); for (const list of [p?.dependencies, p?.devDependencies, p?.peerDependencies]) for (const n of Object.keys(list || {})) outside.add(n); if (p?.name) packages.set(p.name, { dir, main: [p.source, p.module, p.main, p.types].filter((x) => typeof x === 'string') }); }
    if (/(^|\/)[jt]sconfig[^/]*\.json$/.test(file)) {
      const o = loose(text)?.compilerOptions;
      const base = posix.join(dir, o?.baseUrl || '.');
      if (o?.baseUrl && !/node_modules/.test(base)) aliases.push({ dir, from: '', wild: true, to: [`${base}/`] });
      for (const [key, to] of Object.entries(o?.paths || {})) if (Array.isArray(to)) aliases.push({ dir, from: key.replace(/\*$/, ''), wild: key.endsWith('*'), to: to.map((t) => posix.join(base, t.replace(/\*$/, '')) + (/\/\*$/.test(t) ? '/' : '')) });
    }
    if (/(^|\/)go\.mod$/.test(file)) { const m = text.match(/^module\s+(\S+)/m)?.[1]; if (m) goModules.push([m, dir === '.' ? '' : dir]); }
    if (/(^|\/)pubspec\.yaml$/.test(file)) { const n = text.match(/^name:\s*(\w+)/m)?.[1]; if (n) darts.set(n, dir); }
  }
  aliases.sort((a, b) => b.dir.length - a.dir.length || b.from.length - a.from.length);

  const jsFile = (p) => {
    const clean = posix.normalize(p).replace(/\?.*$/, '').replace(/^\.\//, '');
    if (has(clean)) return clean;
    for (const base of [clean, clean.replace(/\.[cm]?jsx?$/, ''), posix.join(clean, 'index')]) for (const e of EXT.js) if (has(base + e)) return base + e;
    return null;
  };
  const js = (from, spec) => {
    if (/^\.{1,2}(\/|$)/.test(spec)) return [jsFile(posix.join(posix.dirname(from), spec))];
    for (const a of aliases) {
      if (!(a.dir === '.' || from.startsWith(`${a.dir}/`)) || !(a.wild ? spec.startsWith(a.from) : spec === a.from)) continue;
      for (const t of a.to) { const hit = jsFile(t + (a.wild ? spec.slice(a.from.length) : '')); if (hit) return [hit]; }
    }
    const name = spec.split('/').slice(0, spec[0] === '@' ? 2 : 1).join('/');
    const own = packages.get(name);
    if (own) {
      const rest = spec.slice(name.length + 1);
      for (const t of rest ? [rest, `src/${rest}`] : [...own.main, 'src/index', 'index', 'src']) { const hit = jsFile(posix.join(own.dir, t)); if (hit) return [hit]; }
      return [];
    }
    // A bundler may know short names that no settings file here explains: "@/x", "~/x" or a folder of the project.
    const tail = spec.replace(/^[@~#]\//, '');
    if (tail === spec && !(!outside.has(name) && spec.includes('/') && inFolderNamed(spec.split('/')[0]))) return [];
    return nearestTo(from, [tail, `${tail}/index`].flatMap((t) => endingWith(t.replace(/\.\w+$/, ''), /\.([cm]?[jt]sx?|vue|svelte)$/)).filter((f) => !/\.d\.ts$/.test(f)));
  };
  const folderNames = new Set([...inFolder.keys()].map((d) => posix.basename(d)));
  function inFolderNamed(name) { return folderNames.has(name); }

  /** A Python package starts where the folder above it is no package itself. */
  const isRoot = (dir) => !has(posix.join(dir, '__init__.py'));
  const pyFile = (p) => (has(`${p}.py`) ? `${p}.py` : has(`${p}/__init__.py`) ? `${p}/__init__.py` : null);
  const py = (from, spec, names) => {
    const dots = spec.match(/^\.*/)[0].length;
    const rel = spec.slice(dots).replace(/\./g, '/');
    let bases;
    if (dots) bases = [posix.join(posix.dirname(from), '../'.repeat(dots - 1), rel).replace(/\/$/, '')];
    else {
      const top = rel.split('/')[0];
      const tails = [...endingWith(rel, /\.py$/), ...endingWith(`${rel}/__init__`, /\.py$/), ...(names.length ? names.flatMap((n) => endingWith(`${rel}/${n}`, /\.py$/)) : [])];
      const starts = tails.map((f) => { const i = `/${f}`.lastIndexOf(`/${rel}`); return i < 0 ? null : f.slice(0, Math.max(0, i - 1)); }).filter((d) => d !== null && isRoot(d || '.'));
      bases = nearestTo(from, [...new Set(starts)].map((d) => `${d ? `${d}/` : ''}${top}`)).map((b) => b.slice(0, b.length - top.length) + rel);
    }
    return bases.flatMap((b) => {
      const inside = names.map((n) => pyFile(`${b}/${n}`)).filter(Boolean);
      return inside.length === names.length && names.length ? inside : [pyFile(b), ...inside];
    });
  };

  /** Among the files of a package, those that declare a name which the file uses. */
  const declaring = (list, from) => { const used = files.get(from).names; return list.filter((f) => f !== from && files.get(f).symbols.some(([n, kind]) => kind !== 'method' && used.has(n))); };
  const ofPackage = (dir, ok) => (inFolder.get(dir || '.') || []).filter((f) => ok.test(f) && !isTestFile(f));
  const go = (from, spec) => {
    const m = goModules.filter(([name]) => spec === name || spec.startsWith(`${name}/`)).sort((a, b) => b[0].length - a[0].length)[0];
    return m ? declaring(ofPackage(posix.join(m[1], spec.slice(m[0].length + 1)).replace(/^\.$/, ''), /\.go$/), from) : [];
  };
  const java = (from, spec) => {
    if (spec.endsWith('.*')) { const tail = spec.slice(0, -2).replace(/\./g, '/'); const dir = [...inFolder.keys()].find((d) => d === tail || d.endsWith(`/${tail}`)); return dir ? declaring(ofPackage(dir, /\.(java|kts?)$/), from) : []; }
    const tail = spec.replace(/\./g, '/');
    const hit = [tail, tail.replace(/\/[^/]*$/, '')].map((t) => (t.includes('/') ? nearestTo(from, endingWith(t, /\.(java|kts?)$/)) : [])).find((x) => x.length);
    if (hit) return hit;
    const dir = [...inFolder.keys()].find((d) => d.endsWith(tail.replace(/\/[^/]*$/, '')) && /\//.test(tail));
    return dir ? ofPackage(dir, /\.(java|kts?)$/).filter((f) => files.get(f).symbols.some(([n]) => n === spec.split('.').at(-1))) : [];
  };
  const php = (from, spec) => {
    const all = spec.split('\\').filter(Boolean);
    for (let i = 0; i < Math.min(all.length - 1, 4); i++) { const hit = endingWith(all.slice(i).join('/'), /\.php$/); if (hit.length) return nearestTo(from, hit); }
    return all.length === 1 ? [] : nearestTo(from, endingWith(all.at(-1), /\.php$/)).filter(() => endingWith(all.at(-1), /\.php$/).length === 1);
  };
  const rb = (from, spec) => (spec.startsWith('./') ? [posix.join(posix.dirname(from), spec), `${posix.join(posix.dirname(from), spec)}.rb`].filter(has) : nearestTo(from, endingWith(spec.includes('/') ? spec : `lib/${spec}`, /\.rb$/)));
  const dart = (from, spec) => {
    const [, name, rest] = spec.match(/^package:(\w+)\/(.*)$/) || [];
    return [name ? darts.has(name) && posix.join(darts.get(name), 'lib', rest) : /^\w+:/.test(spec) ? null : posix.join(posix.dirname(from), spec)];
  };
  const rs = (from, spec) => {
    const here = /(^|\/)(mod|lib|main)\.rs$/.test(from) ? posix.dirname(from) : from.replace(/\.rs$/, '');
    if (spec.startsWith('mod ')) return [`${here}/${spec.slice(4)}.rs`, `${here}/${spec.slice(4)}/mod.rs`].filter(has).slice(0, 1);
    const root = from.match(/^(.*?(?:^|\/)src)\//)?.[1] ?? posix.dirname(from);
    const way = spec.split('::');
    let base = { crate: root, self: here, super: posix.dirname(here) }[way.shift()];
    while (way[0] === 'super') { base = posix.dirname(base); way.shift(); }
    for (let n = way.length; n > 0; n--) for (const f of [`${posix.join(base, ...way.slice(0, n))}.rs`, posix.join(base, ...way.slice(0, n), 'mod.rs')]) if (has(f)) return [f];
    return [];
  };
  const c = (from, spec) => { const near = posix.join(posix.dirname(from), spec); return has(near) ? [near] : nearestTo(from, endingWith(spec.replace(/\.\w+$/, ''), /\.(h|hh|hpp|hxx)$/)); };
  const by = { js, py, go, java, kt: java, php, rb, dart, rs, c };
  return (from, lang, [spec, names]) => [...new Set((by[lang]?.(from, spec, names) || []).filter((f) => f && has(f) && f !== from))];
}

/** Languages in which a file may use a type or function of another one without importing it. */
const BY_NAME = { rb: /^(class|module)$/, cs: /^(class|interface|enum|struct|record.*)$/, java: /^(class|@?interface|enum|record)$/, kt: /^(class|interface|object|typealias|fun)$/, php: /^(class|interface|trait|enum)$/, go: /^(?!method$)/, other: /^(class|struct|enum|protocol|interface|table|message|model|type)$/ };
const SAME_FOLDER = new Set(['go', 'java', 'kt', 'php']);

/** Old versions of the same classes, kept for upgrades. */
const OLD = /(^|\/)(migrations?|migrate|post_migrate)\//;
const flat = (text) => text.toLowerCase().replace(/[^a-z0-9]/g, '');
/**
 * Links that come from a name alone, in languages where no import is needed. When several files declare it, the one that is
 * called like it counts, as in user.rb for User. A name declared in more than two files otherwise says nothing.
 */
export function namesakes(files) {
  const declared = new Map();
  for (const [file, { lang, symbols }] of files) {
    const kinds = BY_NAME[lang || 'other'];
    if (kinds && !isTestFile(file) && !OLD.test(file)) for (const [n, kind] of symbols) if (n.length > 3 && kinds.test(kind)) { const key = `${lang} ${n}`; const at = declared.get(key); if (!at) declared.set(key, new Set([file])); else at.add(file); }
  }
  return (from) => {
    const { lang, names } = files.get(from);
    if (!BY_NAME[lang || 'other']) return [];
    const found = new Set();
    for (const n of names.keys()) {
      let at = declared.get(`${lang} ${n}`);
      if (!at) continue;
      if (SAME_FOLDER.has(lang)) at = new Set([...at].filter((f) => posix.dirname(f) === posix.dirname(from)));
      if (at.size > 1) { const called = [...at].filter((f) => flat(posix.basename(f).replace(/\.\w+$/, '')) === flat(n)); if (called.length === 1) at = called; }
      if ((at.size ?? at.length) <= 2) for (const f of at) if (f !== from) found.add(f);
    }
    return [...found];
  };
}
