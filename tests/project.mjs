// A throwaway project for the tests, with Fikr's script and hook at hand.
import { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const scripts = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts');
export const FIKR = path.join(scripts, 'fikr.mjs');
export const GUARD = path.join(scripts, 'guard.mjs');
export const INSTALL = path.join(scripts, '..', 'install.mjs');
const made = [];
export const temp = (name) => { made.push(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), name)))); return made.at(-1); };
after(() => { for (const dir of made) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); });
process.env.FIKR_KEY_DIR = temp('fikr key '); // the tests never touch the key of the person who runs them
const { sealed } = await import('../scripts/lib.mjs'); // after that line, since it looks for the key when it loads
export const slash = (p) => p.replace(/\\/g, '/');

/** What the tests of other features touch, so that their plan names it. */
const TOUCHED = 'a.txt, b.txt, broken, late, .env, .gitignore, notes.md, package.json, check.cjs, e2e.cjs, count.txt, src/, docs/, app/';
/** A small project in a new folder, with everything a test needs to act on it. `home` is the copy of Fikr that it uses. */
export function project({ git = true, commit = true, pkg = true, home } = {}) {
  const at = (file) => (home ? path.join(home, 'scripts', path.basename(file)) : file);
  const dir = temp('fikr test ');
  const env = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.com' };
  delete env.NODE_TEST_CONTEXT; // or a project that uses node --test would run nothing inside these tests
  const p = {
    dir,
    write(f, text) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); },
    read: (f) => fs.readFileSync(path.join(dir, f), 'utf8'),
    git(...a) { const r = spawnSync('git', a, { cwd: dir, encoding: 'utf8', env }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); },
    /** What the reviewer or the CISO writes before a verdict. No two are alike, as with real ones. */
    report(key, word, _, text = word === 'fail' ? `### ${key === 'review' ? 'B' : 'S'}1: Something breaks\nStatus: open\n` : 'Nothing found.\n') {
      p.rounds = (p.rounds || 0) + 1;
      p.write(path.join(p.run, `${key}.md`), `# Round ${p.rounds}\n${text}`);
    },
    fikr(...a) { if (['review', 'security'].includes(a[0]) && !p.byHand) p.report(...a); const r = spawnSync(process.execPath, [at(FIKR), ...a], { cwd: dir, encoding: 'utf8', env }); assert.equal(r.stderr, ''); return { code: r.status, out: r.stdout }; },
    ok(...a) { const r = p.fikr(...a); assert.equal(r.code, 0, r.out); assert.doesNotMatch(r.out, /^REFUSED/m); return r.out; },
    no(re, ...a) { const r = p.fikr(...a); assert.match(r.out, /^REFUSED/m); assert.match(r.out, re); },
    /** The whole answer of the hook. */
    raw(input) { return JSON.parse(spawnSync(process.execPath, [at(GUARD)], { cwd: dir, encoding: 'utf8', input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 's1', cwd: dir, ...input }) }).stdout); },
    hook(input) {
      const r = spawnSync(process.execPath, [at(GUARD)], { cwd: dir, encoding: 'utf8', input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 's1', cwd: dir, ...input }) });
      assert.equal(r.status, 0, r.stderr);
      return r.stdout ? (r.stdout.startsWith('{') ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecision : r.stdout) : 'none';
    },
    bash(command, extra) { return p.hook({ tool_name: 'Bash', tool_input: { command }, ...extra }); },
    edit(f, extra) { return p.hook({ tool_name: 'Edit', tool_input: { file_path: path.join(dir, f) }, ...extra }); },
    get run() { return path.join('.fikr', 'runs', fs.readFileSync(path.join(dir, '.fikr', 'active'), 'utf8').trim()); },
    /** Research as the script leaves it when everything held. */
    settle(name) {
      const text = '# Which stack?\n';
      const checked = { at: new Date().toISOString(), text: crypto.createHash('sha256').update(text).digest('hex').slice(0, 16), question: 'Which stack?', depth: 'quick', claims: 1, pages: 2, sites: 1, ready: true, notes: [] };
      p.write(`.fikr/research/${name}.md`, text);
      p.write(`.fikr/research/${name}.json`, sealed({ name, opened: checked.at, checked, known: {} }));
      p.research = `Uses: ${name}`;
    },
    plan(n = 1, risk = 'Risk: high, for the test', lint = 'Lint: none, test project') {
      const tasks = Array.from({ length: n }, (_, i) => `### T${i + 1}: Task ${i + 1}\nFiles: ${p.files || TOUCHED}\nDone when: it works\n`).join('\n');
      p.write(path.join(p.run, 'plan.md'), `# X\n## Goal\ng\n## Approach\na\nScale: ${p.scale || 'does not matter, a test'}\n## Research\n${p.research || 'None needed: a test'}\n## Security\n${risk}\n## Tasks\n${tasks}\n## Verification\n${lint}\n`);
    },
    begin(n, risk) { p.ok('start', 'feature', 'demo thing', '--session', 's1'); p.plan(n, risk); p.ok('submit'); p.ok('approve', '--session', 's1'); },
  };
  if (git) p.git('init', '-q', '-b', 'main');
  if (pkg) {
    p.write('package.json', JSON.stringify({ scripts: { test: 'node check.cjs' } }));
    p.write('check.cjs', "process.exit(require('fs').existsSync('broken') ? 1 : 0)");
  }
  if (git && commit) { p.git('add', '-A'); p.git('commit', '-q', '--allow-empty', '-m', 'init'); }
  return p;
}
