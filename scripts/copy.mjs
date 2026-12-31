// A clean copy of exactly what will be committed, for the checks to run in. Files that git ignores, and files that were
// untracked before the run, are not in it, so a check cannot pass on something that never reaches the branch.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const WINDOWS = process.platform === 'win32';
/** Folders that a package manager fills, each with the files beside it that show so. The copy receives these. */
const INSTALLED = {
  node_modules: ['.'], bower_components: ['.'], '.bundle': ['.'], '.lake': ['.'],
  vendor: ['../composer.json', '../go.mod', '../Gemfile'], bundle: ['../../Gemfile'], Pods: ['../Podfile'], target: ['../Cargo.toml'],
};
/** Those that hold what a build made. A tool makes them again when they are wrong, so they may share their files with the project. */
const BUILT = new Set(['target', '.lake']);
/** More than this is not copied for a check, only linked and watched. */
const MOST_BYTES = 4 * 1024 ** 3;
/** Ignored files that are never the reason a check fails, so they are not worth naming. */
const NOISE = /^\.fikr\/|(^|\/)(__pycache__|\.(pytest|mypy|ruff|parcel)_cache|\.(next|nuxt|turbo|cache|gradle|idea|vscode|hypothesis|DS_Store)|coverage|Thumbs\.db)\/?$|\.(log|pyc|tsbuildinfo)$/;

const slash = (p) => p.replace(/\\/g, '/');
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const isFolder = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
/** The path of `p` relative to `dir`, or null when it lies outside. */
const within = (dir, p) => { const rel = path.relative(dir, p); return rel.startsWith('..') || path.isAbsolute(rel) ? null : rel; };
const list = (text) => text.split('\0').filter(Boolean);

const isVenv = (dir) => fs.existsSync(path.join(dir, 'pyvenv.cfg'));
const installed = (dir) => isVenv(dir) || Boolean(INSTALLED[path.basename(dir)]?.some((f) => fs.existsSync(path.join(dir, f))));

/** Deletes a folder without ever stepping through a link inside it. Returns false when something still holds it open. */
function remove(dir) {
  const clear = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory() && !e.isSymbolicLink()) clear(p);
      else fs.unlinkSync(p);
    }
    fs.rmdirSync(d);
  };
  for (let tries = 0; tries < 5; tries++) {
    if (tries) pause(200);
    try { clear(dir); return true; } catch (e) { if (e.code === 'ENOENT' && !fs.existsSync(dir)) return true; }
  }
  return false;
}

/** Where a link in the project must lead in the copy: a link to another part of the project leads to that part of the copy. */
function leadsTo(root, copy, from) {
  const target = fs.readlinkSync(from);
  const real = path.resolve(path.dirname(from), target);
  const inside = within(root, real);
  return inside === null ? real : path.isAbsolute(target) ? path.join(copy, inside) : target;
}
function link(root, copy, from, to) {
  try { fs.symlinkSync(leadsTo(root, copy, from), to, isFolder(from) ? 'junction' : 'file'); } catch { if (!isFolder(from) && fs.existsSync(from)) fs.copyFileSync(from, to); }
}
/** Repeats a folder in the copy. Files are hard links, which cost no space, or real copies when `own` is set. `each` hears of every linked file. */
function mirror(root, copy, rel, own = false, each = null) {
  const walk = (src, dst) => {
    fs.mkdirSync(dst, { recursive: true });
    for (const e of fs.readdirSync(src, { withFileTypes: true })) {
      const from = path.join(src, e.name);
      const to = path.join(dst, e.name);
      if (e.isSymbolicLink()) link(root, copy, from, to);
      else if (e.isDirectory()) walk(from, to);
      else if (e.isFile()) {
        try { if (own) throw new Error('copy'); fs.linkSync(from, to); each?.(from); } catch { fs.copyFileSync(from, to, fs.constants.COPYFILE_FICLONE); }
      }
    }
  };
  walk(path.join(root, rel), path.join(copy, rel));
}

/** The time ran out while packages were being copied. What is copied by then stays, so the next try goes on from there. */
export class TooSlow extends Error {}
const look = (p) => fs.lstatSync(p, { throwIfNoEntry: false });
/** Whether two files are the same as far as their size, date and rights tell. */
const alike = (a, b) => a.size === b.size && Math.abs(a.mtimeMs - b.mtimeMs) < 2 && (WINDOWS || a.mode === b.mode);
/**
 * Makes a folder of the copy equal to the one in the project, with files of its own. Only what differs is copied, so what a
 * check changed is put right, and the second time is quick.
 */
function sync(root, copy, rel, until) {
  const drop = (p, s) => (s.isDirectory() ? remove(p) : fs.unlinkSync(p));
  const walk = (src, dst) => {
    const there = look(dst);
    if (there && !there.isDirectory()) fs.unlinkSync(dst);
    fs.mkdirSync(dst, { recursive: true });
    const names = new Set();
    if (Date.now() > until) throw new TooSlow('the installed packages were not copied in time');
    for (const e of fs.readdirSync(src, { withFileTypes: true })) {
      const from = path.join(src, e.name);
      const to = path.join(dst, e.name);
      names.add(e.name);
      if (e.isDirectory()) { walk(from, to); continue; }
      const had = look(to);
      if (e.isSymbolicLink()) { if (had) drop(to, had); link(root, copy, from, to); continue; }
      if (!e.isFile()) continue;
      const now = look(from);
      if (had?.isFile() && alike(now, had)) continue;
      if (had) drop(to, had);
      fs.copyFileSync(from, to, fs.constants.COPYFILE_FICLONE);
      fs.utimesSync(to, now.atime, now.mtime);
    }
    for (const e of fs.readdirSync(dst, { withFileTypes: true })) if (!names.has(e.name)) drop(path.join(dst, e.name), look(path.join(dst, e.name)));
  };
  walk(path.join(root, rel), path.join(copy, rel));
}
/** Whether a folder is small enough to copy: it stops counting once it is not. */
function affordable(dir, most) {
  let bytes = 0;
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).every((e) => {
    if (e.isDirectory()) return walk(path.join(d, e.name));
    if (e.isFile()) bytes += look(path.join(d, e.name))?.size || 0;
    return bytes <= most;
  });
  return walk(dir);
}
/** Free bytes on the drive of a folder, or endless where the system does not say. */
const free = (dir) => { try { const s = fs.statfsSync(dir); return s.bavail * s.bsize; } catch { return Infinity; } };

/** Where the packages of the copy stay between two checks of a run. */
const KEPT = 'packages';
/** Which packages lie where in the copy. It is written before they are, so that a command that was killed leaves them findable. */
const PLACED = 'placed';
/** Puts the packages of a copy aside for the next check. What a check removed or something holds open is copied again. */
function putAside(base) {
  let rows = [];
  try { rows = fs.readFileSync(path.join(base, PLACED), 'utf8').split('\n').filter(Boolean); } catch { /* none were placed */ }
  // Only the last row can be cut short, and what it names is copied again.
  rows = rows.flatMap((row) => { try { return [JSON.parse(row)]; } catch { return []; } });
  for (const [name, at] of rows) {
    const kept = path.join(base, KEPT, name);
    if (fs.existsSync(kept)) continue;
    try { fs.mkdirSync(path.dirname(kept), { recursive: true }); fs.renameSync(path.join(base, at), kept); } catch { /* standards-ok: it is copied again */ }
  }
  fs.rmSync(path.join(base, PLACED), { force: true });
}
/** Empties a folder of the copy, except for the packages in it. */
const empty = (base) => fs.readdirSync(base).every((name) => {
  if (name === KEPT) return true;
  const p = path.join(base, name);
  if (look(p).isDirectory()) return remove(p);
  fs.unlinkSync(p);
  return true;
});
/** The folder for the copy: the same place every time keeps the caches of tools that go by path useful. */
export function place(root) {
  const cache = process.env.LOCALAPPDATA || process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache');
  const drive = fs.statSync(root).dev;
  const near = [os.tmpdir(), cache].find((d) => { try { fs.mkdirSync(d, { recursive: true }); return fs.statSync(d).dev === drive; } catch { return false; } }) || os.tmpdir();
  return path.join(fs.realpathSync.native(near), `fikr-${crypto.createHash('sha256').update(root).digest('hex').slice(0, 10)}`);
}
/** Whether another command works in a folder for copies right now. */
function busy(base) {
  const owner = path.join(base, 'pid');
  if (!fs.existsSync(owner)) return false;
  try { process.kill(Number(fs.readFileSync(owner, 'utf8')) || 0x7fffffff, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}
/** Packages of a run that nobody ended are of no use after this long. */
const OLD_MS = 14 * 24 * 60 * 60 * 1000;
/** Longer than the time between making such a folder and writing down whose it is. */
const ONCE_MS = 60 * 1000;
/** Deletes what runs left behind that were never finished or stopped. */
function dropOld(near) {
  for (const name of fs.readdirSync(near)) {
    const base = path.join(near, name);
    // One with a second number was for a single check, so nobody comes back for it.
    const [, once] = name.match(/^fikr-[0-9a-f]{10}(-\d+)?$/) || [null, null];
    if (once !== null && Date.now() - (look(base)?.mtimeMs ?? Infinity) > (once ? ONCE_MS : OLD_MS) && !busy(base)) remove(base);
  }
}
/** Claims an empty folder for the copy, on the same drive as the project when there is one, since hard links need that. */
function claim(root) {
  const usual = place(root);
  dropOld(path.dirname(usual));
  for (const base of [usual, `${usual}-${process.pid}`]) {
    if (busy(base)) continue;
    if (fs.existsSync(base)) { putAside(base); if (!empty(base)) continue; }
    fs.mkdirSync(base, { recursive: true });
    fs.writeFileSync(path.join(base, 'pid'), String(process.pid));
    return base;
  }
  throw new Error(`${usual} is in use and could not be cleared`);
}

const ASK = `import importlib.metadata as m, json, sys
from urllib.parse import urlparse
from urllib.request import url2pathname
found = [[p, False] for p in sys.path if p]
for d in m.distributions():
    text = d.read_text("direct_url.json")
    about = json.loads(text) if text else {}
    if about.get("dir_info", {}).get("editable"):
        found.append([url2pathname(urlparse(about["url"]).path), True])
print(json.dumps(found))`;

/** Makes Python import the project from the copy. An editable install names the real folder, wherever it is used from. */
function pythonEnv(root, copy, tracked, packages) {
  if (!tracked.some((f) => /(^|\/)(pyproject\.toml|setup\.(py|cfg))$/.test(f))) return {};
  const env = {};
  const venvs = packages.map((d) => path.join(root, d)).filter(isVenv);
  if (packages.includes('.venv')) env.UV_NO_SYNC = '1';
  if (!venvs.length && fs.existsSync(path.join(root, 'poetry.lock'))) {
    // Poetry finds its environment by the project's path, so in the copy it would make a new, empty one.
    const at = spawnSync('poetry env info --path', { cwd: root, shell: true, encoding: 'utf8' });
    if (at.status === 0 && at.stdout.trim()) venvs.push(env.VIRTUAL_ENV = at.stdout.trim());
  }
  if (process.env.VIRTUAL_ENV) venvs.push(process.env.VIRTUAL_ENV);
  const paths = new Set();
  for (const exe of venvs.length ? venvs.map((d) => path.join(d, WINDOWS ? 'Scripts/python.exe' : 'bin/python')) : ['python', 'python3', 'py']) {
    const r = spawnSync(exe, ['-c', ASK], { cwd: os.tmpdir(), encoding: 'utf8' });
    if (r.status !== 0) continue;
    for (const [at, isProject] of JSON.parse(r.stdout)) {
      const rel = within(root, fs.existsSync(at) ? fs.realpathSync.native(at) : at);
      if (rel === null || packages.some((d) => slash(rel) === d || slash(rel).startsWith(`${d}/`))) continue;
      const to = path.join(copy, rel);
      const use = isProject && isFolder(path.join(to, 'src')) ? path.join(to, 'src') : to;
      if (isFolder(use)) paths.add(use);
    }
  }
  if (paths.size) env.PYTHONPATH = [...paths, process.env.PYTHONPATH].filter(Boolean).join(path.delimiter);
  return env;
}

/** Settings that decide what the files in a checkout look like, and who the author is. Nothing else of the project's git settings belongs in the copy. */
const SETTINGS = /^(core\.(autocrlf|eol|safecrlf|symlinks|ignorecase|filemode|longpaths|precomposeunicode|quotepath|fscache)|user\.(name|email)|filter\..+|diff\..+\.(textconv|binary))$/i;
const written = (text) => `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\t/g, '\\t')}"`;
/** One git setting as a config file holds it. */
function setting(name, value) {
  const [, section, sub, key] = name.match(/^([^.]+)(?:\.(.+))?\.([^.]+)$/);
  return `[${section}${sub === undefined ? '' : ` ${written(sub)}`}]\n\t${key} = ${written(value)}\n`;
}
/**
 * Makes a git repository of its own for the copy. It borrows the objects of the project and has the same branches and tags, so
 * tools that ask git get the usual answers. What a check commits, tags or resets stays in the copy, and it has no address to push to.
 */
function repository(root, dir, git) {
  const shared = path.resolve(root, git(['rev-parse', '--git-common-dir']));
  const settings = list(git(['config', '--local', '--includes', '-z', '--list'])).map((row) => { const at = row.indexOf('\n'); return at < 0 ? [row, 'true'] : [row.slice(0, at), row.slice(at + 1)]; });
  const format = settings.find(([name]) => name === 'extensions.objectformat')?.[1];
  const head = git(['rev-parse', 'HEAD']);
  fs.mkdirSync(dir, { recursive: true });
  git(['init', '-q', '--template=', ...(format ? [`--object-format=${format}`] : []), '.'], dir);
  const own = path.join(dir, '.git');
  fs.mkdirSync(path.join(own, 'objects', 'info'), { recursive: true });
  fs.mkdirSync(path.join(own, 'info'), { recursive: true });
  fs.writeFileSync(path.join(own, 'objects', 'info', 'alternates'), `${slash(path.resolve(root, git(['rev-parse', '--git-path', 'objects'])))}\n`);
  for (const f of ['shallow', 'info/exclude', 'info/attributes']) if (fs.existsSync(path.join(shared, f))) fs.copyFileSync(path.join(shared, f), path.join(own, f));
  const text = settings.flatMap(([name, value]) => {
    if (SETTINGS.test(name)) return [setting(name, value)];
    const [, remote] = name.match(/^remote\.(.+)\.url$/) || [];
    return remote ? [setting(name, value.replace(/:\/\/[^/@]*@/, '://')), setting(`remote.${remote}.pushurl`, 'a-check-does-not-push')] : [];
  });
  if (fs.existsSync(path.join(shared, 'lfs'))) text.push(setting('lfs.storage', slash(path.join(shared, 'lfs'))));
  fs.appendFileSync(path.join(own, 'config'), `${text.join('')}[remote]\n\tpushDefault = "a-check-does-not-push"\n`);
  const refs = git(['for-each-ref', '--format=%(objectname) %(symref) %(refname)', 'refs/heads', 'refs/tags', 'refs/remotes']).split('\n').filter(Boolean).map((l) => l.split(' ')).filter(([, symbolic]) => !symbolic);
  if (refs.length) git(['update-ref', '--stdin'], dir, refs.map(([id, , name]) => `create ${name} ${id}\n`).join(''));
  git(['update-ref', '--no-deref', 'HEAD', head], dir);
}

/**
 * Makes the copy. `tree` is the git tree to hold, `since` the commit the run started from, and `uses` the ignored files
 * that the user lets the checks see. Throws TooSlow when it is not done at the moment `until`. Returns its folder, the variables
 * to run with, what was left out, how many folders of packages were `copied`, and `close`.
 */
export function cleanCopy(root, git, { tree, since, uses = [], until = Infinity }) {
  const base = claim(root);
  const dir = path.join(base, path.basename(root));
  const kept = path.join(base, KEPT);
  const watched = new Map();
  /** Puts the packages aside for the next check, and deletes the rest. */
  const close = () => {
    const stays = base === place(root);
    if (stays) putAside(base);
    if (stays && fs.existsSync(kept)) empty(base); else remove(base);
  };
  /** Files of the project that a check changed through a link. Only packages too large to copy are linked. */
  const harmed = () => [...watched].filter(([f, was]) => { const now = look(f); return !now || !alike(was, now); }).map(([f]) => slash(path.relative(root, f)));
  try {
    // The project's own git hooks are for the user's checkout. An empty folder of hooks switches them off here.
    const quiet = ['-c', `core.hooksPath=${base}`];
    repository(root, dir, git);
    git([...quiet, 'read-tree', '--reset', '-u', tree], dir);
    const tracked = list(git(['ls-files', '-z'], dir));
    // Git may write other line endings than the agent did. A formatter must see the file as it is in the project.
    for (const f of list(git(['diff', '--name-only', '--no-renames', '--diff-filter=AM', '-z', since, tree]))) {
      const from = path.join(root, f);
      if (fs.lstatSync(from, { throwIfNoEntry: false })?.isFile()) fs.copyFileSync(from, path.join(dir, f));
    }
    for (const row of list(git(['ls-files', '-s', '-z'], dir)).filter((r) => r.startsWith('160000 '))) {
      const sub = row.split('\t')[1];
      if (isFolder(path.join(root, sub))) { mirror(root, dir, sub, true); fs.rmSync(path.join(dir, sub, '.git'), { recursive: true, force: true }); }
    }
    const missing = [];
    const packages = [];
    let copied = 0;
    for (const entry of list(git(['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z']))) {
      const rel = entry.replace(/\/$/, '');
      if (entry.endsWith('/') && installed(path.join(root, rel))) {
        packages.push(rel);
        if (BUILT.has(path.basename(rel))) { mirror(root, dir, rel); continue; }
        const name = crypto.createHash('sha256').update(rel).digest('hex').slice(0, 12);
        const old = path.join(kept, name);
        const note = () => fs.appendFileSync(path.join(base, PLACED), `${JSON.stringify([name, path.join(path.basename(root), rel)])}\n`);
        if (fs.existsSync(old)) try { note(); fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.renameSync(old, path.join(dir, rel)); } catch { remove(old); }
        if (fs.existsSync(path.join(dir, rel)) || affordable(path.join(root, rel), Math.min(MOST_BYTES, free(base) / 2))) {
          note();
          sync(root, dir, rel, until);
          copied++;
        }
        else mirror(root, dir, rel, false, (f) => watched.set(f, look(f)));
      }
      else if (!NOISE.test(entry) && !uses.some((u) => u === rel || rel.startsWith(`${u}/`))) missing.push(entry);
    }
    // Hypothesis keeps the inputs that failed before, and the next check must try those again.
    const known = path.join(root, 'spec', '.lake', 'hypothesis');
    if (isFolder(path.join(dir, 'spec', '.lake'))) {
      fs.mkdirSync(known, { recursive: true });
      remove(path.join(dir, 'spec', '.lake', 'hypothesis'));
      fs.symlinkSync(known, path.join(dir, 'spec', '.lake', 'hypothesis'), 'junction');
    }
    for (const u of uses) {
      const from = path.join(root, u);
      const to = path.join(dir, u);
      if (!fs.existsSync(from) || tracked.includes(u)) continue;
      if (isFolder(from)) mirror(root, dir, u, true);
      else { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); }
    }
    return { dir, env: pythonEnv(root, dir, tracked, packages), empty: path.join(base, 'nowhere'), missing, copied, harmed, close };
  } catch (e) {
    close();
    throw e;
  }
}

/** Deletes what the copies of a project left for the next check. */
export function forgetCopy(root) {
  try { const base = place(root); if (fs.existsSync(base) && !busy(base)) remove(base); } catch { /* the drive is gone, and the folder with it */ }
}
