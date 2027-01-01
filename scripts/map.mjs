// The map of a project: where things are, who uses what, and what usually changes together. Agents ask it questions
// instead of reading a long description. It is made from the files as they are at that moment, so it is never out of date.
//
// Everything is in one file of sorted tables. A command reads that file as bytes and finds a row by binary search, which
// is about ten times faster than parsing it all, since each command is a new process.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile, spawnSync } from 'node:child_process';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { isTestFile } from './integrity.mjs';
import { linker, namesakes } from './links.mjs';
import { isWritten } from './scope.mjs';
import { scanPath } from './secrets.mjs';
import { parts, readFile } from './symbols.mjs';

const VERSION = 1;
const MAX_CODE = 1 << 20;
const MAX_TEXT = 200 << 10;
/** How far back the history is read. */
const COMMITS = 3000;
/** Only the name of these says something: data, pictures, what tools write, and texts in many languages. */
const NAME_ONLY = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|go\.sum)$|\.(lock|svg|csv|tsv|snap|map|po|pot|ipynb|geojson|pem|crt|key)$|[.-]min\.\w+$|(^|\/)(locales?|i18n|translations?)\/(?!.*\ben\b)/i;
const SETTINGS = /(^|\/)(package\.json|[jt]sconfig[^/]*\.json|go\.mod|pubspec\.yaml)$/;
const hash = (text) => crypto.createHash('sha1').update(text).digest('hex').slice(0, 16);

// --- words ------------------------------------------------------------------
const STOP = new Set('the and for with from into not when that this are was use used using should can could would will add adds added fix fixes fixed update updates updated make makes made remove removed change changes changed feat chore bug issue error allow all new old also only after before more some does instead of on in to is be it an or if by at as no via how what where which who does do did we our you your has have had there here about than then them they so but'.split(' '));
/** The stem of a word, roughly: "retries", "retrying" and "retry" meet. */
const stem = (w) => (w.length > 4 ? w.replace(/ies$/, 'y').replace(/(ss|x|ch|sh)es$/, '$1').replace(/([^s])s$/, '$1').replace(/(ing|ed)$/, '') : w.replace(/([^s])s$/, '$1'));
const words = (text) => parts(text).filter((w) => !STOP.has(w)).map(stem);
const count = (list) => { const m = new Map(); for (const w of list) m.set(w, (m.get(w) || 0) + 1); return m; };

// --- what is in the folder --------------------------------------------------
function git(root, args, limit = 60000) {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 30, timeout: limit });
  return r.status === 0 ? r.stdout : null;
}
/** The same without waiting, so that several can run side by side. Starting git is what takes longest on Windows. */
const ask = (root, args) => new Promise((done) => { execFile('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 30 }, (e, out) => done(e ? '' : out)); });
/** The commit the project is at, and every file with something that changes when its content does. Git already knows that for all it tracks, so only what is new or changed is read. */
async function present(root) {
  const files = new Map();
  const [tracked, status, head] = await Promise.all([ask(root, ['ls-files', '-s', '-z']), ask(root, ['status', '--porcelain', '-z', '-uall', '--no-renames']), ask(root, ['rev-parse', '-q', '--verify', 'HEAD'])]);
  for (const row of tracked.split('\0')) {
    const [, mode, blob, stage, file] = row.match(/^(\d+) (\w+) (\d)\t([\s\S]*)$/) || [];
    if (file && /^100/.test(mode) && stage !== '3') files.set(file, blob);
  }
  const changed = status.split('\0').map((row) => row.slice(3)).filter((f) => f && !f.startsWith('.fikr/'));
  // With very many of them, such as packages that nobody told git to ignore, their size and time have to do.
  const sign = changed.length > 400 ? (at) => { const s = fs.statSync(at); if (!s.isFile()) throw new Error('no file'); return `t${s.size}-${s.mtimeMs}`; } : (at) => `w${hash(fs.readFileSync(at))}`;
  for (const file of changed) {
    try { files.set(file, sign(path.join(root, file))); } catch { files.delete(file); }
  }
  return { files, head: head.trim() };
}

/** What the map keeps of one file, as plain data. */
function describe(root, file) {
  const name = { w: '', t: '', x: '', s: [], i: [], l: 0 };
  if (NAME_ONLY.test(file) || scanPath(file)?.sure) return name;
  let body;
  try { body = fs.readFileSync(path.join(root, file)); } catch { return name; }
  if (body.length > MAX_CODE || body.subarray(0, 8000).includes(0)) return name;
  const text = body.toString('utf8');
  const r = readFile(file, text);
  if (!r.symbols.length && !r.lang && body.length > MAX_TEXT) return { ...name, l: r.lines };
  if (body.length / r.lines > 500 && body.length > 5000) return { ...name, l: r.lines };
  // A name that stands only in a text or a comment gets a mark, so that it does not count as use.
  const seen = new Set(text.match(/[A-Za-z_$][\w$]{2,39}/g) || []);
  return {
    lang: r.lang, l: r.lines, s: r.symbols, i: r.imports, g: isWritten(text) || undefined,
    w: [...count(words(text))].flat().join(' '), t: [...count(words(r.symbols.map((s) => s[0]).join(' ')))].flat().join(' '),
    x: [...seen].map((n) => (r.names.has(n) ? n : `~${n}`)).join(' '),
  };
}

/** Reads many files at once, with as many threads as are worth their start. Returns one row for each, in the same order. */
async function describeAll(root, files) {
  const threads = files.length < 300 ? 1 : Math.min(8, Math.max(1, os.availableParallelism() - 1), Math.ceil(files.length / 150));
  if (threads === 1) return files.map((f) => JSON.stringify(describe(root, f)));
  // Every thread takes each n-th file, so that a folder of large ones is shared out.
  const shares = await Promise.all(Array.from({ length: threads }, (_, n) => new Promise((done, fail) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { root, files: files.filter((__, i) => i % threads === n) } });
    w.once('message', done);
    w.once('error', fail);
  })));
  return files.map((_, i) => shares[i % threads][Math.floor(i / threads)]);
}
if (!isMainThread && workerData?.files) parentPort.postMessage(workerData.files.map((f) => JSON.stringify(describe(workerData.root, f))));

// --- making the tables ------------------------------------------------------
const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
/** Sorted by bytes, because that is how the search compares them. */
const byBytes = (rows) => (rows.every(([k]) => /^[\x20-\x7e]*$/.test(k)) ? rows.sort((a, b) => order(a[0], b[0])) : rows.map((r) => [Buffer.from(r[0]), r]).sort((a, b) => Buffer.compare(a[0], b[0])).map((r) => r[1]));
const push = (map, key, value) => { const list = map.get(key); if (list) list.push(value); else map.set(key, [value]); };

/** Past commits, newest first: {id, date, subject, files}. */
function history(root, args = []) {
  const out = git(root, ['-c', 'core.quotePath=false', 'log', '-n', String(COMMITS), '--no-merges', '--no-renames', '--name-only', '--format=%x01%h%x02%cs%x02%s%x03', ...args], 20000);
  return (out || '').split('\x01').slice(1).map((c) => {
    const [head, names] = c.split('\x03');
    const [id, date, subject] = head.split('\x02');
    return { id, date, subject, files: names.trim().split('\n').filter(Boolean) };
  });
}
/** Which files changed together with each file: Map(file, {times, with: Map(file, times)}). A commit over many files says little. */
function together(commits, isKnown) {
  const found = new Map();
  for (const c of commits) {
    const files = c.files.filter(isKnown);
    if (files.length > 30) continue;
    for (const a of files) {
      const one = found.get(a) || { times: 0, with: new Map() };
      found.set(a, one);
      one.times++;
      for (const b of files) if (a !== b) one.with.set(b, (one.with.get(b) || 0) + 1);
    }
  }
  return found;
}
/** The past commits, kept by the commit they lead to, since they change less often than the files. */
function pastOf(root, folder, head) {
  const file = path.join(folder, 'past');
  try { const kept = JSON.parse(fs.readFileSync(file, 'utf8')); if (kept.head === head) return kept.commits; } catch { /* standards-ok: not kept yet, so git is asked */ }
  const commits = head ? history(root) : [];
  put(file, JSON.stringify({ head, commits }));
  return commits;
}
const plainSubject = (s) => s.replace(/\(#\d+\)/g, '').replace(/^(\w+)(?:\(([^)]*)\))?!?:\s*/, '$2 ');
const isDocument = (file) => /\.(mdx?|rst|adoc|txt)$/i.test(file);
const isNoise = (file) => NAME_ONLY.test(file) || /(^|\/)(package\.json|CHANGELOG[^/]*|CHANGES[^/]*)$/i.test(file);

async function build(root, files, sign, folder, commit) {
  const cacheFile = path.join(folder, 'files');
  const cache = new Map();
  try {
    const [first, ...rows] = fs.readFileSync(cacheFile, 'utf8').split('\n');
    if (first === `v${VERSION}`) for (const row of rows) { const at = row.indexOf('\t', row.indexOf('\t') + 1); if (at > 0) cache.set(row.slice(0, at), row.slice(at + 1)); }
  } catch { /* standards-ok: without a cache every file is read again */ }
  const all = [...files.keys()].sort(order);
  const keys = all.map((f) => `${files.get(f)}\t${f}`);
  const unread = all.filter((_, i) => !cache.has(keys[i]));
  const fresh = await describeAll(root, unread);
  unread.forEach((f, i) => cache.set(`${files.get(f)}\t${f}`, fresh[i]));
  const rows = keys.map((k) => `${k}\t${cache.get(k)}`);
  const infos = keys.map((k) => JSON.parse(cache.get(k)));

  const known = new Map(all.map((f, i) => [f, { lang: infos[i].lang, symbols: infos[i].s, names: new Set(infos[i].x ? infos[i].x.split(' ').filter((n) => n[0] !== '~') : []) }]));
  const settings = all.filter((f) => SETTINGS.test(f)).flatMap((f) => { try { return [[f, fs.readFileSync(path.join(root, f), 'utf8')]]; } catch { return []; } });
  const link = linker(known, settings);
  const same = namesakes(known);
  const id = new Map(all.map((f, i) => [f, i]));
  const out = all.map((f, i) => new Set([...infos[i].i.flatMap((im) => link(f, infos[i].lang, im)), ...same(f)].map((t) => id.get(t))));
  const into = all.map(() => []);
  out.forEach((set, i) => { for (const t of set) into[t].push(i); });

  const terms = new Map();
  const names = new Map();
  const declared = new Map();
  const lengths = all.map(() => [0, 0, 0]);
  const field = (i, n, pairs) => { for (const [w, times] of pairs) { lengths[i][n] += times; let post = terms.get(w); if (!post) terms.set(w, post = new Map()); const at = post.get(i) || [0, 0, 0]; at[n] = times; post.set(i, at); } };
  const paired = (text) => { const list = text ? text.split(' ') : []; const o = []; for (let i = 0; i < list.length; i += 2) o.push([list[i], Number(list[i + 1])]); return o; };
  all.forEach((f, i) => {
    field(i, 0, count(words(f)));
    field(i, 1, paired(infos[i].t));
    field(i, 2, paired(infos[i].w));
    for (const n of infos[i].x ? infos[i].x.split(' ') : []) push(names, n[0] === '~' ? n.slice(1) : n, n[0] === '~' ? `~${i}` : i);
    for (const [n, kind, line, end] of infos[i].s) push(declared, n, [i, line, end, kind].join(':'));
  });

  const commits = pastOf(root, folder, commit);
  const told = new Map();
  commits.forEach((c, i) => { if (c.files.some((f) => id.has(f)) && c.files.length <= 40) for (const w of new Set(words(plainSubject(c.subject)))) push(told, w, i); });
  const pairs = together(commits, (f) => id.has(f) && !isNoise(f));

  const tables = {
    paths: all.join('\n'),
    files: byBytes(all.map((f, i) => [f, JSON.stringify({ i, l: infos[i].l, g: infos[i].g, s: infos[i].s, out: [...out[i]], in: into[i] })])),
    terms: byBytes([...terms].map(([w, post]) => [w, [...post].map(([i, [p, s, c]]) => `${i}:${c}${s || p ? `:${s}` : ''}${p ? `:${p}` : ''}`).join(' ')])),
    names: byBytes([...names].map(([n, at]) => [n, at.join(' ')])),
    declared: byBytes([...declared].map(([n, at]) => [n, at.join(' ')])),
    told: byBytes([...told].map(([w, at]) => [w, at.join(' ')])),
    commits: commits.map((c) => `${c.id}\t${c.date}\t${c.subject.replace(/\s+/g, ' ')}\t${c.files.length > 40 ? '' : c.files.flatMap((f) => id.get(f) ?? []).join(' ')}`).join('\n'),
    together: byBytes([...pairs].map(([f, { times, with: w }]) => [f, JSON.stringify([times, [...w].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([g, n]) => [id.get(g), n])])])),
  };
  const bodies = Object.entries(tables).map(([n, t]) => [n, Buffer.from(typeof t === 'string' ? `${t}\n` : t.map(([k, v]) => `${k}\t${v}\n`).join(''))]);
  const head = { sign, size: all.length, lengths: lengths.map((l) => l.join(',')).join(' '), at: {} };
  let from = 0;
  for (const [n, b] of bodies) { head.at[n] = [from, from += b.length]; }
  const whole = Buffer.concat([Buffer.from(`${JSON.stringify(head)}\n`), ...bodies.map(([, b]) => b)]);
  if (unread.length || rows.length !== cache.size) put(cacheFile, `v${VERSION}\n${rows.join('\n')}\n`);
  put(path.join(folder, 'index'), whole);
  return whole;
}
/** Writes a file in one step. When another command has it open, which Windows does not allow, this one just does without. */
function put(file, body) {
  const temp = `${file}.${process.pid}`;
  try { fs.writeFileSync(temp, body); fs.renameSync(temp, file); } catch { fs.rmSync(temp, { force: true }); }
}

// --- asking -----------------------------------------------------------------
/** Finds the row of a key in a sorted table by halving, and returns what stands behind the key, or null. */
function seek(buf, from, to, key) {
  const wanted = Buffer.from(`${key}\t`);
  let low = from;
  let high = to;
  while (low < high) {
    const start = buf.lastIndexOf(10, Math.max(low, ((low + high) >> 1)) - 1) + 1;
    const row = Math.max(start, low);
    const end = buf.indexOf(10, row);
    const c = Buffer.compare(buf.subarray(row, Math.min(end + 1, row + wanted.length)), wanted);
    if (c === 0) return buf.toString('utf8', row + wanted.length, end);
    if (c < 0) low = end + 1; else high = row;
  }
  return null;
}
/** The first keys in a sorted table that start with the given letters. */
function startingWith(buf, from, to, letters, most) {
  const wanted = Buffer.from(letters);
  let low = from;
  let high = to;
  while (low < high) {
    const row = Math.max(buf.lastIndexOf(10, Math.max(low, ((low + high) >> 1)) - 1) + 1, low);
    if (Buffer.compare(buf.subarray(row, row + wanted.length), wanted) < 0) low = buf.indexOf(10, row) + 1; else high = row;
  }
  const found = [];
  for (let row = low; row < to && found.length < most && buf.subarray(row, row + wanted.length).equals(wanted); row = buf.indexOf(10, row) + 1) found.push(buf.toString('utf8', row, buf.indexOf(9, row)));
  return found;
}

/** Opens the map of a project, and makes or refreshes it first when anything changed. */
export async function openMap(root) {
  const folder = path.join(root, '.fikr', 'map');
  fs.mkdirSync(folder, { recursive: true });
  if (!fs.existsSync(path.join(root, '.fikr', '.gitignore'))) fs.writeFileSync(path.join(root, '.fikr', '.gitignore'), '*\n');
  const { files, head: commit } = await present(root);
  const sign = hash(`${VERSION}\0${commit}\0${[...files].flat().join('\0')}`);
  let buf = null;
  try { buf = fs.readFileSync(path.join(folder, 'index')); } catch { /* standards-ok: there is no map yet, so it is made below */ }
  let head = buf && first(buf);
  if (head?.sign !== sign) { buf = await build(root, files, sign, folder, commit); head = first(buf); }
  const base = buf.indexOf(10) + 1;
  const table = (name) => head.at[name].map((n) => n + base);
  const get = (name, key) => seek(buf, ...table(name), key);
  const rows = (name) => { const [from, to] = table(name); return buf.toString('utf8', from, to - 1).split('\n'); };
  let paths;
  const map = {
    root, size: head.size, lengths: () => head.lengths.split(' ').map((l) => l.split(',').map(Number)),
    get, rows, starting: (name, letters, most) => startingWith(buf, ...table(name), letters, most),
    path: (i) => (paths ??= rows('paths'))[i], all: () => (paths ??= rows('paths')),
    file: (f) => { const row = get('files', f); return row && JSON.parse(row); },
  };
  return map;
}
function first(buf) { try { return JSON.parse(buf.toString('utf8', 0, buf.indexOf(10))); } catch { return null; } }

/** How much a word in the path, in a declared name and in the text counts, and how much a long file is held against it. */
const FIELDS = [[3, 0.3], [1.5, 0.5], [1, 0.75]];
/** How much similar work in the past counts beside the words in the files. */
const PAST = 0.5;

/**
 * Ranks the files for a question in plain words. It is BM25 over paths, declared names and text, plus the files that commits
 * with similar words changed. Tried on 1,035 commits of five projects, that found a right file among the first five
 * in 64 of 100 cases, and counting matching words like a plain search in 43. Ranking by how much a file is used did not help.
 */
export function find(map, question, most = 10) {
  const lengths = map.lengths();
  const mean = [0, 1, 2].map((n) => lengths.reduce((sum, l) => sum + l[n], 0) / (map.size || 1) || 1);
  const asked = [...new Set(words(question))];
  const score = new Map();
  const why = new Map();
  for (const w of asked) {
    const row = map.get('terms', w);
    if (!row) continue;
    const post = row.split(' ').map((p) => p.split(':').map(Number));
    const rare = Math.log(1 + (map.size - post.length + 0.5) / (post.length + 0.5));
    for (const [i, c, s = 0, p = 0] of post) {
      const v = [p, s, c].reduce((sum, times, n) => (times ? sum + (FIELDS[n][0] * times) / (1 - FIELDS[n][1] + (FIELDS[n][1] * lengths[i][n]) / mean[n]) : sum), 0);
      score.set(i, (score.get(i) || 0) + (rare * v * 2.2) / (v + 1.2));
      if (s) push(why, i, w);
    }
  }
  const best = Math.max(1e-9, ...score.values());
  for (const [i, v] of score) score.set(i, v / best);

  const commits = new Map();
  const count3 = Math.min(COMMITS, map.rows('commits').length);
  for (const w of asked) {
    const row = map.get('told', w)?.split(' ') || [];
    for (const c of row) commits.set(Number(c), (commits.get(Number(c)) || 0) + Math.log(1 + count3 / row.length));
  }
  const list = map.rows('commits');
  const alike = [...commits].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, 60).map(([c, v]) => { const [id, date, subject, files] = list[c].split('\t'); return { id, date, subject, v, files: files ? files.split(' ').map(Number) : [] }; });
  const past = new Map();
  for (const c of alike) for (const f of c.files) past.set(f, (past.get(f) || 0) + (c.v * c.v) / Math.sqrt(c.files.length));
  const top = Math.max(1e-9, ...past.values());
  for (const [f, v] of past) if (!isNoise(map.path(f))) score.set(f, (score.get(f) || 0) + (PAST * v) / top);

  // A name written exactly as in the code is meant.
  for (const [w] of question.matchAll(/[A-Za-z_$][\w$]*[A-Z_][\w$]*|[A-Z][\w$]{2,}/g)) for (const d of map.get('declared', w)?.split(' ') || []) { const i = parseInt(d, 10); score.set(i, (score.get(i) || 0) + 1); push(why, i, w); }
  // Documents repeat the words of a question more often than the code does, so they get a list of their own.
  const ranked = [...score].map(([i, v]) => [i, isTestFile(map.path(i)) ? v * 0.8 : v]).sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  const chosen = ranked.filter(([i]) => !isDocument(map.path(i)) && !isNoise(map.path(i))).slice(0, most);
  const documents = ranked.filter(([i, v]) => isDocument(map.path(i)) && v > 0.3).slice(0, 3).map(([i]) => map.path(i));
  const strong = asked.length ? alike.filter((c) => c.v >= 0.5 * asked.reduce((sum, w) => sum + Math.log(1 + count3 / (map.get('told', w)?.split(' ').length || count3)), 0)).slice(0, 3) : [];
  return {
    asked, documents, files: chosen.map(([i]) => {
      const file = map.path(i);
      const info = map.file(file);
      const hits = info.s.filter(([n]) => (why.get(i) || []).includes(n) || words(n).some((w) => asked.includes(w))).map((s) => [s, words(s[0]).filter((w) => asked.includes(w)).length]).sort((a, b) => b[1] - a[1] || a[0][2] - b[0][2]).slice(0, 4).map(([s]) => s);
      return { file, info, hits };
    }), alike: strong,
  };
}

/** The tests of a file: those that use it, and those that carry its name. */
export function testsOf(map, file, info = map.file(file)) {
  const bare = (f) => path.posix.basename(f).toLowerCase().replace(/\.\w+$/, '').replace(/^test_|[._-](test|spec)s?$/g, '');
  const own = info.in.map(map.path).filter(isTestFile);
  // The same name in another part of the project is another thing.
  const area = (f) => f.split('/').slice(0, /^(packages|apps|libs|services|modules|crates|plugins)\//.test(f) ? 2 : 1).join('/');
  const named = map.all().filter((f) => isTestFile(f) && bare(f) === bare(file) && bare(f).length > 3 && (area(f) === area(file) || /^(tests?|specs?|__tests__)\//i.test(f)));
  return [...new Set([...named, ...own])].filter((f) => f !== file);
}
/** Files that usually change with this one, best first: {file, times, of}. */
export function partners(map, file) {
  const [of, list] = JSON.parse(map.get('together', file) || '[0,[]]');
  return list.map(([i, times]) => ({ file: map.path(i), times, of, share: times / (of + 3) })).filter((p) => p.times >= 2).sort((a, b) => b.share - a.share);
}
/** Other files with the same name, which are easily taken for this one. Names that every folder has say nothing. */
export function lookalikes(map, file) {
  const base = path.posix.basename(file).toLowerCase();
  if (/^(index|main|mod|lib|types?|utils?|helpers?|constants?|styles?|route|page|layout|loading|error|__init__|config|setup|readme|schema|models?|views?|urls|admin|apps|tests?|doc|\.\w+)\./.test(base) || isTestFile(file) || NAME_ONLY.test(file) || !/\.\w+$/.test(base)) return [];
  const same = map.all().filter((f) => f !== file && f.toLowerCase().endsWith(`/${base}`) && !isTestFile(f));
  return same.length > 6 ? [] : same;
}

/** Everything that hangs on these files: {direct, further, tests, partners}. */
export function impact(map, files) {
  const mine = new Set(files);
  const infos = files.map((f) => [f, map.file(f)]).filter(([, i]) => i);
  const direct = new Map();
  for (const [f, info] of infos) for (const i of info.in) { const by = map.path(i); if (!mine.has(by) && !isTestFile(by)) push(direct, by, f); }
  const seen = new Set([...mine, ...direct.keys()]);
  let edge = [...direct.keys()];
  const further = [];
  for (let step = 0; step < 6 && edge.length; step++) {
    edge = edge.flatMap((f) => map.file(f).in.map(map.path)).filter((f) => !seen.has(f) && !isTestFile(f) && seen.add(f));
    further.push(edge.length);
  }
  return { direct, further, tests: [...new Set(infos.flatMap(([f, i]) => testsOf(map, f, i)))].filter((f) => !mine.has(f)), partners: infos.flatMap(([f]) => partners(map, f).filter((p) => !mine.has(p.file)).map((p) => ({ ...p, with: f }))) };
}

/** Files that nearly always changed with a file of this change before, and are left out of it now. `base` is the commit where the work began. */
export function forgotten(root, base, changed, exists) {
  const counts = (f) => !isNoise(f) && !isDocument(f) && !/^\.(github|gitlab|circleci)\/|\.(generated|gen|pb)\.|(^|\/)(__generated__|generated)\//.test(f);
  const mine = changed.filter((f) => counts(f) && !isTestFile(f));
  if (!mine.length || mine.length > 60) return [];
  const pairs = together(history(root, ['--full-diff', base, '--', ...mine.map((f) => `:(literal)${f}`)]), counts);
  const known = new Set(changed);
  const found = new Map();
  for (const f of mine) {
    const { times = 0, with: w = new Map() } = pairs.get(f) || {};
    for (const [other, n] of w) if (n >= 4 && n / (times + 3) >= 0.5 && !known.has(other) && exists(other) && (found.get(other)?.n || 0) < n) found.set(other, { file: other, with: f, n, times });
  }
  return [...found.values()].sort((a, b) => b.n - a.n).slice(0, 5);
}

/** Where a name is declared, as [{file, line, end, kind}]. */
export const declarations = (map, name) => (map.get('declared', name)?.split(' ') || []).map((d) => d.split(':')).map(([i, line, end, ...kind]) => ({ file: map.path(Number(i)), line: Number(line), end: Number(end), kind: kind.join(':') }));
/** Every place that uses a name: {declared: [[file, line, kind]], uses: [[file, line, text]], said}. `said` counts files that only mention it in a text or comment. */
export function uses(map, name) {
  const declared = declarations(map, name);
  const at = map.get('names', name)?.split(' ') || [];
  const files = at.filter((i) => i[0] !== '~').map((i) => map.path(Number(i)));
  const word = new RegExp(`(?<![\\w$])${name.replace(/\$/g, '\\$')}(?![\\w$])`, 'g');
  const found = [];
  for (const file of files) {
    let text;
    try { text = fs.readFileSync(path.join(map.root, file), 'utf8'); } catch { continue; }
    const { code } = readFile(file, text);
    const lines = text.split('\n');
    const seen = new Set();
    let line = 1;
    let last = 0;
    for (const m of code.matchAll(word)) {
      for (let i = code.indexOf('\n', last); i >= 0 && i < m.index; i = code.indexOf('\n', i + 1)) { line++; last = i + 1; }
      if (seen.has(line) || declared.some((d) => d.file === file && d.line === line)) continue;
      seen.add(line);
      found.push({ file, line, text: lines[line - 1].trim().slice(0, 140) });
    }
  }
  return { declared, uses: found, said: at.length - files.length };
}
/** Names that somebody may have meant who asked for one that does not exist. */
export function similar(map, name) {
  const wanted = words(name);
  const close = map.starting('declared', name, 5);
  if (close.length || !wanted.length) return close;
  return find(map, name, 5).files.flatMap((f) => f.hits.map(([n]) => n)).filter((n) => words(n).some((w) => wanted.includes(w))).slice(0, 5);
}

/** The folders that hold the most, opened one by one from the largest until there are enough lines: [[folder, files, used by others]]. */
export function overview(map, most = 24) {
  const all = map.all().filter((f) => !NAME_ONLY.test(f));
  const below = (dir, files) => { const m = new Map(); for (const f of files) { const rest = dir ? f.slice(dir.length + 1) : f; if (rest.includes('/')) push(m, `${dir ? `${dir}/` : ''}${rest.slice(0, rest.indexOf('/'))}`, f); } return m; };
  let shown = [...below('', all)];
  for (;;) {
    const open = shown.map(([dir, files]) => [dir, files, below(dir, files)]).filter(([, files, sub]) => sub.size && files.length > Math.min(12, map.size / 10)).sort((a, b) => b[1].length - a[1].length)[0];
    if (!open || shown.length >= most) break;
    const [dir, files, sub] = open;
    // The largest folders below it get a line, and one line stands for the rest.
    const large = [...sub].sort((a, b) => b[1].length - a[1].length).slice(0, Math.max(3, Math.min(8, most - shown.length)));
    const kept = new Set(large.flatMap(([, list]) => list));
    const rest = files.filter((f) => !kept.has(f));
    shown = shown.filter(([d]) => d !== dir).concat(large, rest.length ? [[`${dir}/ (the rest)`, rest]] : []);
  }
  return shown.sort((a, b) => order(a[0], b[0]));
}
