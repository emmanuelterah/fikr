// What a check may see, reach and leave behind. A test is code that an agent wrote, and it runs without a question to the user.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { project, scripts, slash, temp } from './project.mjs';
import { execute, noLogins, visible } from '../scripts/contain.mjs';

const POSIX = process.platform !== 'win32';
/** Whether a process still runs. One that ended and that nobody asked about yet does not. */
const alive = (pid) => {
  try { process.kill(pid, 0); } catch { return false; }
  try { return !/^\d+ \(.*\) Z/.test(fs.readFileSync(`/proc/${pid}/stat`, 'utf8')); } catch { return true; }
};
/** A project in which the check runs this code. */
function checked(code, more = () => {}) {
  const p = project();
  p.write('check.cjs', code);
  more(p);
  p.git('add', '-A'); p.git('commit', '-q', '--allow-empty', '-m', 'check');
  p.ok('start', 'fix', 'x', '--session', 's1');
  return p;
}

test('a check sees what tools need, and no password or key', () => {
  const env = {
    PATH: '/bin', HOME: '/h', Path: 'C:\\x', SystemRoot: 'C:\\w', LC_ALL: 'C', NODE_OPTIONS: '--max-old-space-size=4096', NODE_ENV: 'x', GOPATH: '/go', JAVA_HOME: '/j', npm_config_cache: '/c', HTTPS_PROXY: 'http://proxy:8080', CI: '1',
    DATABASE_URL: 'postgres://u:p@prod/x', AWS_SECRET_ACCESS_KEY: 'k', NODE_AUTH_TOKEN: 't', npm_config__authToken: 't', GOOGLE_APPLICATION_CREDENTIALS: '/k.json', STRIPE_KEY: 'k', MY_APP_MODE: 'x', SSH_AUTH_SOCK: '/s', HTTP_PROXY: 'http://me:pw@proxy:8080', NODE_THING: `sk_live_${'a1B2'.repeat(6)}`,
  };
  const { seen, withheld } = visible(env, ['MY_APP_MODE']);
  assert.deepEqual(Object.keys(seen), ['PATH', 'HOME', 'Path', 'SystemRoot', 'LC_ALL', 'NODE_OPTIONS', 'NODE_ENV', 'GOPATH', 'JAVA_HOME', 'npm_config_cache', 'HTTPS_PROXY', 'CI', 'MY_APP_MODE']);
  assert.equal(withheld.length, 9);
});

test('the logins of command line tools are out of reach, and the other settings of npm stay', () => {
  const home = temp('fikr home ');
  fs.writeFileSync(path.join(home, '.npmrc'), 'script-shell=bash\n//registry.npmjs.org/:_authToken=abc\n@me:registry=https://npm.example.com/\n//npm.example.com/:_password=x\n');
  const env = noLogins(path.join(home, 'none'), { HOME: home, USERPROFILE: home }, ['KUBECONFIG']);
  assert.equal(fs.readFileSync(env.NPM_CONFIG_USERCONFIG, 'utf8').trim(), 'script-shell=bash\n@me:registry=https://npm.example.com/');
  assert.equal(env.GIT_ALLOW_PROTOCOL, 'file');
  assert.equal(fs.existsSync(env.AWS_SHARED_CREDENTIALS_FILE), false);
  assert.equal('KUBECONFIG' in env, false); // the user allowed this one
});

test('a variable reaches the checks only when the user approves it, and the report names it', () => {
  process.env.SHOP_API_KEY = 'k';
  try {
    const p = checked("if (process.env.SHOP_API_KEY !== 'k') { console.log('SHOP_API_KEY is not set'); process.exit(1); }");
    assert.match(p.ok('baseline'), /FAIL[\s\S]*mentions SHOP_API_KEY, which it may not see[\s\S]*pass-env/);
    p.no(/names only and never a value/, 'pass-env', 'SHOP_API_KEY=k');
    assert.match(p.ok('pass-env', 'SHOP_API_KEY'), /may see: SHOP_API_KEY\.$/m);
    assert.doesNotMatch(p.ok('baseline'), /FAIL/);
    p.plan(1, 'Risk: low, only text');
    assert.match(p.ok('submit'), /may see these variables from their computer: SHOP_API_KEY/);
    p.ok('approve', '--session', 's1');
    p.write('a.txt', '1'); p.ok('check'); p.ok('commit', '--message', 'm', '--task', 'T1'); p.ok('review', 'pass', 'ok');
    assert.match(p.ok('finish'), /could see these variables of your computer: SHOP_API_KEY/);
  } finally { delete process.env.SHOP_API_KEY; }
});

test('a check has git, but cannot push, and cannot touch the branches and tags of the project', () => {
  const remote = temp('fikr remote ');
  spawnSync('git', ['init', '-q', '--bare', remote]);
  const p = checked(`const { execSync, spawnSync } = require('child_process'); const git = (...a) => spawnSync('git', a, { encoding: 'utf8' });
const say = (...a) => { const r = git(...a); if (r.status !== 0) throw new Error(a + ': ' + r.stderr); return r.stdout.trim(); };
if (say('log', '--format=%s', '-1') !== 'check') throw new Error('no history');
if (!say('branch', '--list', 'topic') || say('describe', '--tags') !== 'v1' || !say('rev-parse', 'refs/remotes/origin/main')) throw new Error('no refs');
if (say('status', '--porcelain')) throw new Error('not clean');
for (const to of [['origin', 'HEAD:refs/heads/leaked'], [], ['origin', '--all']]) if (git('push', '-q', ...to).status === 0) throw new Error('pushed ' + to);
if (git('ls-remote', 'https://example.com/x.git').stderr.includes('not allowed') === false) throw new Error('reaches servers');
git('-c', 'user.name=x', '-c', 'user.email=x@x', 'commit', '-q', '--allow-empty', '-m', 'from a test'); git('tag', 'made-by-a-test'); git('branch', '-D', 'topic'); git('stash');`, (p) => {
    p.git('remote', 'add', 'origin', remote); p.git('branch', 'topic');
  });
  p.git('tag', 'v1'); p.git('push', '-q', 'origin', 'main');
  p.git('config', 'credential.helper', 'store');
  const before = [p.git('for-each-ref'), p.git('log', '--all', '--oneline'), p.git('config', '--list', '--local')];
  assert.doesNotMatch(p.ok('baseline'), /FAIL/);
  assert.deepEqual([p.git('for-each-ref'), p.git('log', '--all', '--oneline'), p.git('config', '--list', '--local')], before);
  assert.equal(spawnSync('git', ['branch', '--list'], { cwd: remote, encoding: 'utf8' }).stdout.replace(/\W/g, ''), 'main');
});

test('a check that changes an installed package changes its own copy, and the next check starts from the real one', () => {
  const p = checked(`const fs = require('fs'); const f = 'node_modules/dep/index.js';
if (fs.readFileSync(f, 'utf8') !== 'real') throw new Error('not the real package');
if (fs.existsSync('node_modules/dep/extra')) throw new Error('left behind');
fs.appendFileSync(f, ' touched'); fs.writeFileSync('node_modules/dep/extra', ''); fs.chmodSync('node_modules/dep/run.sh', 0o600);`, (p) => {
    p.write('.gitignore', 'node_modules/\n');
  });
  p.write('node_modules/dep/index.js', 'real'); p.write('node_modules/dep/run.sh', '');
  for (let i = 0; i < 2; i++) assert.doesNotMatch(p.ok('baseline'), /FAIL/);
  assert.equal(p.read('node_modules/dep/index.js'), 'real');
  p.write('node_modules/dep/index.js', 'new'); // the project installs another version
  assert.match(p.ok('baseline'), /not the real package/);
  p.write('node_modules/dep/index.js', 'real');
  assert.doesNotMatch(p.ok('baseline'), /FAIL/);
  p.ok('stop');
});

test('nothing of the copies is left when a run ends', () => {
  const at = path.join(temp('fikr at '), 'at');
  const p = checked(`require('fs').writeFileSync(${JSON.stringify(at)}, process.cwd());`, (p) => p.write('.gitignore', 'node_modules/\n'));
  p.write('node_modules/dep/index.js', '');
  p.ok('baseline');
  const kept = path.dirname(fs.readFileSync(at, 'utf8'));
  assert.deepEqual(fs.readdirSync(kept), ['packages']);
  p.ok('stop');
  assert.equal(fs.existsSync(kept), false);

  const near = path.dirname(kept);
  const [old, recent] = ['fikr-0123456789', 'fikr-9876543210'].map((name) => path.join(near, name));
  for (const dir of [old, recent]) fs.mkdirSync(path.join(dir, 'packages', 'x'), { recursive: true });
  const long = new Date(Date.now() - 15 * 24 * 3600 * 1000);
  fs.utimesSync(old, long, long); // a run that nobody ended
  p.ok('start', 'fix', 'y', '--session', 's1');
  p.ok('baseline');
  assert.deepEqual([old, recent].map((dir) => fs.existsSync(dir)), [false, true]);
  fs.rmSync(recent, { recursive: true });
});

test('a command that takes too long is stopped together with what it started', async () => {
  const dir = temp('fikr late ');
  fs.writeFileSync(path.join(dir, 'child.cjs'), "require('fs').writeFileSync('pid', String(process.pid)); setInterval(() => {}, 1000);");
  fs.writeFileSync(path.join(dir, 'parent.cjs'), "require('child_process').spawn('node', ['child.cjs'], { stdio: 'inherit' }); console.log('begun'); setInterval(() => {}, 1000);");
  const env = { ...process.env };
  const t = Date.now();
  const r = await execute('node parent.cjs', { cwd: dir, env, ms: 1500 });
  assert.ok(Date.now() - t < 9000);
  assert.deepEqual([r.late, /begun/.test(r.text)], [true, true]);
  await new Promise((done) => { setTimeout(done, 300); });
  assert.equal(alive(Number(fs.readFileSync(path.join(dir, 'pid'), 'utf8'))), false);
});

test('a server that a test forgot neither holds up the check nor stays', { skip: !POSIX && 'Windows does not say what a finished process has started' }, async () => {
  const dir = temp('fikr forgot ');
  fs.writeFileSync(path.join(dir, 'server.cjs'), "require('fs').writeFileSync('pid', String(process.pid)); setInterval(() => {}, 1000);");
  fs.writeFileSync(path.join(dir, 'test.cjs'), "require('child_process').spawn('node', ['server.cjs'], { stdio: 'inherit' }).unref(); setTimeout(() => process.exit(0), 500);");
  const r = await execute('node test.cjs', { cwd: dir, env: { ...process.env }, ms: 30000 });
  assert.deepEqual([r.status, r.late], [0, false]);
  await new Promise((done) => { setTimeout(done, 300); });
  assert.equal(alive(Number(fs.readFileSync(path.join(dir, 'pid'), 'utf8'))), false);
});

test('the time limit is for all checks together, and slow projects are told what to do', () => {
  const home = temp('fikr copy ');
  for (const d of ['scripts', 'agents', 'reference', 'skills', 'hooks', '.claude-plugin']) fs.cpSync(path.join(scripts, '..', d), path.join(home, d), { recursive: true });
  const own = path.join(home, 'scripts', 'fikr.mjs');
  fs.writeFileSync(own, fs.readFileSync(own, 'utf8').replace(/const CHECKS_MS = [^;]+;/, 'const CHECKS_MS = 12000;'));
  const p = project({ home });
  // The first has seconds to spare, also on a slow computer, and the second cannot finish on any.
  p.write('check.cjs', "setTimeout(() => {}, Number(process.argv[2] || 1) * 1000)"); p.git('add', '-A'); p.git('commit', '-qm', 'slow');
  p.ok('start', 'fix', 'x', '--session', 's1');
  p.ok('set-check', 'second', 'node check.cjs 13'); p.ok('set-check', 'third', 'node check.cjs');
  const out = p.ok('baseline');
  assert.match(out, /PASS {2}test[\s\S]*FAIL {2}second[\s\S]*Stopped: the checks took longer than 12 seconds together[\s\S]*baseline --long[\s\S]*FAIL {2}third[\s\S]*Not started/);
  assert.doesNotMatch(out, /installed packages/); // there are none here
  assert.doesNotMatch(p.ok('baseline', '--long'), /FAIL/);
  p.plan();
  assert.match(p.ok('submit'), /about \d+ seconds together\. Run each as "check --long" in the background/);
});

test('output beyond what fits is cut at the beginning, and the end stays', async () => {
  const { execute: run } = await import(pathToFileURL(path.join(scripts, 'contain.mjs')));
  const r = await run(`node -e "const s='x'.repeat(1<<20); for (let i=0;i<70;i++) require('fs').writeSync(1, s); console.log('THE END')"`, { cwd: temp('fikr big '), env: { ...process.env }, ms: 60000 });
  assert.equal(r.status, 0);
  assert.match(r.text.slice(0, 60), /beginning of the output was dropped/);
  assert.match(r.text.slice(-20), /THE END/);
  assert.ok(slash(r.text).length < 70 * (1 << 20));
});
