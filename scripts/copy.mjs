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

/** Repeats a folder in the copy. Files are hard links, which cost no space, or real copies when `own` is set. */
function mirror(root, copy, rel, own = false) {
  const walk = (src, dst) => {
    fs.mkdirSync(dst, { recursive: true });
    for (const e of fs.readdirSync(src, { withFileTypes: true })) {
      const from = path.join(src, e.name);
      const to = path.join(dst, e.name);
      if (e.isSymbolicLink()) {
        const target = fs.readlinkSync(from);
        const real = path.resolve(src, target);
        const inside = within(root, real);
        // A link to another part of the project must lead to that part of the copy.
        const next = inside === null ? real : path.isAbsolute(target) ? path.join(copy, inside) : target;
        try { fs.symlinkSync(next, to, isFolder(from) ? 'junction' : 'file'); } catch { if (!isFolder(from) && fs.existsSync(from)) fs.copyFileSync(from, to); }
      } else if (e.isDirectory()) walk(from, to);
      else if (e.isFile()) {
        try { if (own) throw new Error('copy'); fs.linkSync(from, to); } catch { fs.copyFileSync(from, to, fs.constants.COPYFILE_FICLONE); }
      }
    }
  };
  walk(path.join(root, rel), path.join(copy, rel));
}

/** Claims an empty folder for the copy, on the same drive as the project when there is one, since hard links need that. */
function claim(root) {
  const cache = process.env.LOCALAPPDATA || process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache');
  const drive = fs.statSync(root).dev;
  const near = [os.tmpdir(), cache].find((d) => { try { fs.mkdirSync(d, { recursive: true }); return fs.statSync(d).dev === drive; } catch { return false; } }) || os.tmpdir();
  // The same place every time keeps the caches of tools that go by path useful.
  const usual = path.join(fs.realpathSync.native(near), `fikr-${crypto.createHash('sha256').update(root).digest('hex').slice(0, 10)}`);
  for (const base of [usual, `${usual}-${process.pid}`]) {
    const owner = path.join(base, 'pid');
    if (fs.existsSync(owner)) {
      try { process.kill(Number(fs.readFileSync(owner, 'utf8')) || 0x7fffffff, 0); continue; } catch (e) { if (e.code === 'EPERM') continue; }
    }
    if (fs.existsSync(base) && !remove(base)) continue;
    fs.mkdirSync(base, { recursive: true });
    fs.writeFileSync(owner, String(process.pid));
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

/**
 * Makes the copy. `tree` is the git tree to hold, `since` the commit the run started from, and `uses` the ignored files
 * that the user lets the checks see. Returns its folder, the variables to run with, what was left out, and `close`.
 */
export function cleanCopy(root, git, { tree, since, uses = [] }) {
  const base = claim(root);
  const dir = path.join(base, path.basename(root));
  const close = () => { remove(base); git(['worktree', 'prune']); };
  try {
    // The project's own git hooks are for the user's checkout. An empty folder of hooks switches them off here.
    const quiet = ['-c', `core.hooksPath=${base}`];
    git(['worktree', 'prune']);
    git([...quiet, 'worktree', 'add', '-q', '--detach', '--no-checkout', dir, 'HEAD']);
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
    for (const entry of list(git(['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z']))) {
      const rel = entry.replace(/\/$/, '');
      if (entry.endsWith('/') && installed(path.join(root, rel))) { mirror(root, dir, rel); packages.push(rel); }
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
    return { dir, env: pythonEnv(root, dir, tracked, packages), missing, close };
  } catch (e) {
    close();
    throw e;
  }
}
