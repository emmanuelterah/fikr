// Run with: node --test
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const scripts = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts');
const FIKR = path.join(scripts, 'fikr.mjs');
const GUARD = path.join(scripts, 'guard.mjs');
const INSTALL = path.join(scripts, '..', 'install.mjs');
const made = [];
const temp = (name) => { made.push(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), name)))); return made.at(-1); };
after(() => { for (const dir of made) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); });
const slash = (p) => p.replace(/\\/g, '/');

function project({ git = true, commit = true, pkg = true } = {}) {
  const dir = temp('fikr test ');
  const env = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.com' };
  const p = {
    dir,
    write(f, text) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); },
    read: (f) => fs.readFileSync(path.join(dir, f), 'utf8'),
    git(...a) { const r = spawnSync('git', a, { cwd: dir, encoding: 'utf8', env }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); },
    fikr(...a) { const r = spawnSync(process.execPath, [FIKR, ...a], { cwd: dir, encoding: 'utf8', env }); assert.equal(r.stderr, ''); return { code: r.status, out: r.stdout }; },
    ok(...a) { const r = p.fikr(...a); assert.equal(r.code, 0, r.out); assert.doesNotMatch(r.out, /^REFUSED/m); return r.out; },
    no(re, ...a) { const r = p.fikr(...a); assert.match(r.out, /^REFUSED/m); assert.match(r.out, re); },
    hook(input) {
      const r = spawnSync(process.execPath, [GUARD], { cwd: dir, encoding: 'utf8', input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 's1', cwd: dir, ...input }) });
      assert.equal(r.status, 0, r.stderr);
      return r.stdout ? (r.stdout.startsWith('{') ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecision : r.stdout) : 'none';
    },
    bash(command, extra) { return p.hook({ tool_name: 'Bash', tool_input: { command }, ...extra }); },
    edit(f, extra) { return p.hook({ tool_name: 'Edit', tool_input: { file_path: path.join(dir, f) }, ...extra }); },
    get run() { return path.join('.fikr', 'runs', fs.readFileSync(path.join(dir, '.fikr', 'active'), 'utf8').trim()); },
    plan(n = 1, risk = 'Risk: high, for the test', lint = 'Lint: none, test project') {
      const tasks = Array.from({ length: n }, (_, i) => `### T${i + 1}: Task ${i + 1}\nFiles: a.txt\nDone when: it works\n`).join('\n');
      p.write(path.join(p.run, 'plan.md'), `# X\n## Goal\ng\n## Approach\na\n## Security\n${risk}\n## Tasks\n${tasks}\n## Verification\n${lint}\n`);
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

test('a full run: every gate holds, then finish writes the report', () => {
  const p = project();
  p.write('my notes.txt', 'mine');
  assert.match(p.ok('start', 'feature', 'Demo: thing!', '--session', 's1'), /test: npm run test/);
  p.no(/build stage/, 'check');
  p.no(/write the plan/, 'submit');
  p.no(/not been submitted/, 'approve', '--session', 's1');
  p.ok('baseline');
  p.plan(2);
  p.ok('submit');
  p.ok('approve', '--session', 's1');
  assert.equal(p.git('branch', '--show-current'), 'fikr/demo-thing');
  p.write('a.txt', '1');
  p.no(/Run check first/, 'commit', '--message', 'one', '--task', 'T1');
  p.ok('check');
  p.write('a.txt', '2');
  p.no(/Run check first/, 'commit', '--message', 'one', '--task', 'T1');
  p.ok('check');
  assert.match(p.ok('commit', '--message', 'feat: one (it works)', '--task', 'T1'), /Build T2/);
  p.no(/tasks not finished: T2/, 'finish');
  p.ok('skip', 'T2', 'not needed');
  p.no(/reviewer has not passed/, 'finish');
  p.ok('review', 'pass', 'looks right');
  p.no(/CISO has not passed/, 'finish');
  p.ok('security', 'fail', 'S1 open');
  p.no(/CISO has not passed/, 'finish');
  p.ok('security', 'pass', 'nothing broke');
  p.write('a.txt', '3');
  p.no(/uncommitted changes/, 'finish');
  p.write('a.txt', '2');
  assert.match(p.ok('finish'), /T2 skipped: Task 2 \(not needed\)/);
  assert.equal(p.git('log', '--format=%s', 'main..HEAD'), 'feat: one (it works)');
  assert.equal(p.git('status', '--porcelain'), '?? "my notes.txt"');
  assert.match(p.ok('status'), /No active/);
});

test('start refuses dirty, commitless and non-git projects, and a second run', () => {
  const a = project();
  a.write('package.json', '{}');
  a.no(/uncommitted changes/, 'start', 'fix', 'x', '--session', 's1');
  project({ commit: false }).no(/no commits yet/, 'start', 'fix', 'x', '--session', 's1');
  project({ git: false }).no(/not a git repository/, 'start', 'fix', 'x', '--session', 's1');
  const b = project();
  b.ok('start', 'fix', 'x', '--session', 's1');
  b.no(/still active/, 'start', 'fix', 'y', '--session', 's1');
});

test('a new project starts from an empty folder', () => {
  const p = project({ git: false, pkg: false });
  p.ok('start', 'new', 'app', '--session', 's1');
  p.ok('set-check', 'test', 'node t.cjs');
  p.plan();
  p.ok('submit');
  p.ok('approve', '--session', 's1');
  p.write('t.cjs', '');
  p.ok('check');
  p.ok('commit', '--message', 'feat: start', '--task', 'T1');
  assert.equal(p.git('log', '--format=%s').split('\n').length, 2);
});

test('planning cannot change the project, and a plan edited after submit needs a new submit', () => {
  const p = project();
  p.ok('start', 'fix', 'x', '--session', 's1');
  p.plan();
  p.write('stray.txt', 'x');
  p.no(/stray\.txt/, 'submit');
  fs.rmSync(path.join(p.dir, 'stray.txt'));
  p.ok('submit');
  fs.appendFileSync(path.join(p.dir, p.run, 'plan.md'), 'more');
  p.no(/changed after it was submitted/, 'approve', '--session', 's1');
});

test('repeated failures stop the run until the user resumes', () => {
  const p = project();
  p.begin();
  p.write('broken', '');
  for (let i = 0; i < 6; i++) assert.equal(p.fikr('check').code, 1);
  p.no(/6 times in a row/, 'check');
  p.ok('resume', '--session', 's2');
  assert.equal(p.fikr('check').code, 1);
  fs.rmSync(path.join(p.dir, 'broken'));
  for (let i = 0; i < 3; i++) { p.write('a.txt', String(i)); if (i) p.ok('check'); else p.ok('check'); p.ok('review', 'fail', 'bug'); }
  assert.match(p.ok('status'), /STUCK/);
});

test('secrets and dependency folders are never committed', () => {
  const p = project();
  p.begin();
  for (const [f, text] of [['.env', 'A=1'], ['node_modules/x/i.js', ''], ['k.txt', `AKIA${'A'.repeat(16)}`]]) {
    p.write(f, text);
    p.ok('check');
    p.no(/nothing was committed/, 'commit', '--message', 'm');
    assert.equal(p.git('diff', '--cached', '--name-only'), '');
    fs.rmSync(path.join(p.dir, f.split('/')[0]), { recursive: true });
  }
  p.write('.env.example', 'A=');
  p.ok('check');
  p.ok('commit', '--message', 'm');
});

test('reopen keeps finished tasks and needs approval again', () => {
  const p = project();
  p.begin(2);
  p.write('a.txt', '1');
  p.ok('check');
  p.ok('commit', '--message', 'm', '--task', 'T1');
  p.write('half.txt', 'partial');
  p.ok('reopen', 'wrong approach');
  p.no(/build stage/, 'check');
  p.plan(3);
  p.ok('submit');
  p.ok('approve', '--session', 's1');
  assert.match(p.ok('status'), /\[done\] T1[\s\S]*\[todo\] T3/);
});

test('hook: file edits follow the stage', () => {
  const p = project();
  assert.equal(p.edit('a.txt'), 'none');
  p.ok('start', 'fix', 'x', '--session', 's1');
  assert.equal(p.edit('a.txt'), 'deny');
  assert.equal(p.edit('a.txt', { session_id: 'other' }), 'none');
  assert.equal(p.edit(`${p.run}/plan.md`), 'none');
  assert.equal(p.edit(`${p.run}/scratch/r.js`), 'none');
  assert.equal(p.edit(`${p.run}/state.json`), 'deny');
  assert.equal(p.edit('.fikr/active'), 'deny');
  assert.equal(p.edit('../elsewhere.txt'), 'none');
  p.plan(); p.ok('submit'); p.ok('approve', '--session', 's1');
  assert.equal(p.edit('a.txt'), 'none');
  assert.equal(p.edit(`${p.run}/plan.md`), 'deny');
  assert.equal(p.edit(`${p.run}/notes.md`), 'none');
});

test('hook: shell commands', () => {
  const p = project();
  const me = `node "${slash(FIKR)}"`;
  assert.equal(p.bash('git push'), 'none');
  p.begin();
  for (const c of ['git push', 'cd x && git push origin main', 'git -C "/a b" push', 'git -c user.name=x commit -m y', 'git commit -am x',
    'git reset --hard HEAD~1', 'git clean -fd', 'git checkout .', 'git checkout -- .', 'git restore .', 'git switch main', 'git checkout -b z',
    'git stash', 'git stash pop', 'git rebase main', 'git branch -D x', 'cat .fikr/runs/x/state.json',
    `${me} approve --session s1`, `${me} stop`, `${me} resume --session s1`, `${me} review pass "ok"`, `${me} security pass "ok"`]) {
    assert.equal(p.bash(c), 'deny', c);
  }
  for (const c of ['git status', 'git diff main', 'git log --oneline', 'git add a.txt', 'git stash list', 'git merge-base HEAD main', 'git checkout -- a.txt',
    'git restore src/a.js', 'git clean -n', 'npm test', 'git show HEAD:push.txt', `${me} baseline`, `${me} check && rm -rf x`, `${me} commit --message "$(id)"`,
    `${me} check\nrm x`, `${me} commit --message (rm x)`, `${me} commit --message "a" (rm x)`, 'node "/evil/scripts/fikr.mjs" check']) {
    assert.equal(p.bash(c), 'none', c);
  }
  for (const c of [`${me} check`, `${me} commit --message "feat: stop git push (safely), it's 100%" --task T1`, `${me} status`, `${me} set-check test "cd a && npm test"`]) assert.equal(p.bash(c), 'allow', c);
  assert.equal(p.bash(`${me} review pass "ok"`, { agent_type: 'fikr:reviewer' }), 'allow');
});

test('hook: a new session hears about an unfinished run', () => {
  const p = project();
  assert.equal(p.hook({ hook_event_name: 'SessionStart' }), 'none');
  p.begin();
  assert.match(p.hook({ hook_event_name: 'SessionStart' }), /Build T1/);
  assert.match(p.hook({ hook_event_name: 'SessionStart', session_id: 'z' }), /\/fikr:resume/);
});

test('hook: the CISO attacks local copies only and never edits the project', () => {
  const p = project();
  const ciso = { agent_type: 'fikr:ciso' };
  p.begin();
  assert.equal(p.edit('a.txt', ciso), 'deny');
  assert.equal(p.edit(`${p.run}/security.md`, ciso), 'none');
  assert.equal(p.edit(`${p.run}/scratch/attack.mjs`, ciso), 'none');
  assert.equal(p.bash(`node "${slash(FIKR)}" security pass "held"`, ciso), 'allow');
  assert.equal(p.bash(`node "${slash(FIKR)}" security pass "held"`, { agent_type: 'fikr:reviewer' }), 'deny');
  for (const c of ['curl https://myshop.com/login', 'curl myshop.com', 'nmap 10.0.0.5', 'curl http://localhost.evil.com/', 'curl http://localhost:3000@myshop.com/',
    'psql postgres://u:p@db.prod.io/x', 'cd x && sqlmap -u "https://myshop.com?id=1"', 'curl http://localhost:3000 https://myshop.com']) assert.equal(p.bash(c, ciso), 'deny', c);
  for (const c of ['curl http://localhost:3000/api?id=1', 'curl -s 127.0.0.1:8080', 'curl "http://localhost:3000/go?next=https://evil.example/"', 'npm audit', 'npm test', 'node scratch/attack.mjs']) assert.equal(p.bash(c, ciso), 'none', c);
  assert.equal(p.bash('curl https://myshop.com'), 'none');
});

test('three failed security tests stop the run', () => {
  const p = project();
  p.begin();
  p.ok('check');
  for (let i = 0; i < 3; i++) p.ok('security', 'fail', 'S1 open');
  assert.match(p.ok('status'), /STUCK: The security test failed 3 times/);
  p.no(/security test failed/, 'check');
});

/** Each tool's own payload shape, for a shell command, a file edit and a user message, and how its denial reads. */
const shapes = {
  codex: {
    shell: (c, role) => ({ hook_event_name: 'PreToolUse', session_id: 'x', tool_name: 'Bash', tool_input: { command: c }, ...(role && { agent_type: `fikr-${role}` }) }),
    edit: (f, role) => ({ hook_event_name: 'PreToolUse', session_id: 'x', tool_name: 'apply_patch', tool_input: { command: `*** Begin Patch\n*** Update File: ${f}\n@@\n-a\n+b\n*** End Patch` }, ...(role && { agent_type: `fikr-${role}` }) }),
    prompt: (t) => ({ hook_event_name: 'UserPromptSubmit', session_id: 'x', prompt: t }),
    denied: (o) => o.hookSpecificOutput?.permissionDecision === 'deny', approve: '$fikr-approve',
  },
  grok: {
    shell: (c, role) => ({ hook_event_name: 'PreToolUse', session_id: 'x', tool_name: 'run_terminal_command', tool_input: { command: c }, ...(role && { agent_type: `fikr-${role}` }) }),
    edit: (f, role) => ({ hook_event_name: 'PreToolUse', session_id: 'x', tool_name: 'search_replace', tool_input: { file_path: f }, ...(role && { agent_type: `fikr-${role}` }) }),
    prompt: (t) => ({ hook_event_name: 'UserPromptSubmit', session_id: 'x', prompt: t }),
    denied: (o) => o.hookSpecificOutput?.permissionDecision === 'deny', approve: '/fikr-approve',
  },
  opencode: {
    shell: (c, role) => ({ hook_event_name: 'tool', session_id: 'x', tool_name: 'bash', tool_input: { command: c }, ...(role && { agent_type: `fikr-${role}` }) }),
    edit: (f, role) => ({ hook_event_name: 'tool', session_id: 'x', tool_name: 'write', tool_input: { filePath: f }, ...(role && { agent_type: `fikr-${role}` }) }),
    prompt: (t) => ({ hook_event_name: 'prompt', session_id: 'x', prompt: t }),
    denied: (o) => o.decision === 'deny', approve: '/fikr-approve',
  },
  cursor: {
    shell: (c) => ({ hook_event_name: 'preToolUse', conversation_id: 'x', tool_name: 'Shell', tool_input: { command: c } }),
    edit: (f) => ({ hook_event_name: 'preToolUse', conversation_id: 'x', tool_name: 'Write', tool_input: { file_path: f } }),
    prompt: (t) => ({ hook_event_name: 'beforeSubmitPrompt', conversation_id: 'x', prompt: t }),
    denied: (o) => o.permission === 'deny', approve: '/fikr-approve', noRoles: true,
  },
  antigravity: {
    shell: (c, role, said) => ({ hookEventName: 'PreToolUse', conversationId: role ? 'child' : 'x', rootConversationId: 'x', lastUserInput: said, toolCall: { name: 'run_command', args: { CommandLine: c } } }),
    edit: (f) => ({ hookEventName: 'PreToolUse', conversationId: 'x', rootConversationId: 'x', toolCall: { name: 'edit_file', args: { TargetFile: f } } }),
    denied: (o) => o.decision === 'deny', approve: '/fikr-approve', anySubagent: true,
  },
};

for (const [tool, shape] of Object.entries(shapes)) {
  test(`${tool}: its hook payloads meet the same gates`, () => {
    const p = project();
    const me = `node "${slash(FIKR)}"`;
    const hook = (payload) => {
      const cwd = tool === 'antigravity' ? { workspacePaths: [p.dir] } : tool === 'cursor' ? { workspace_roots: [p.dir] } : { cwd: p.dir };
      const r = spawnSync(process.execPath, [GUARD, '--harness', tool], { cwd: os.tmpdir(), encoding: 'utf8', input: JSON.stringify({ ...payload, ...cwd }) });
      assert.equal(r.status, 0, r.stderr);
      assert.doesNotMatch(r.stdout, /\/fikr:|fikr:reviewer/);
      return r.stdout ? shape.denied(JSON.parse(r.stdout)) : false;
    };
    let said = '';
    const says = (t) => { said = t; if (shape.prompt) hook(shape.prompt(t)); };
    const shell = (c, role) => hook(shape.shell(c, role, said));

    p.ok('start', 'fix', 'x', '--harness', tool);
    assert.equal(hook(shape.edit(path.join(p.dir, 'a.txt'))), true);
    assert.equal(hook(shape.edit(path.join(p.dir, p.run, 'plan.md'))), false);
    p.plan();
    assert.match(p.ok('submit'), /hook did not run/);
    assert.equal(shell(`${me} submit`), false);
    assert.doesNotMatch(p.ok('submit'), /hook did not run/);

    says('looks good, what does fikr-approve do?');
    assert.equal(shell(`${me} approve --harness ${tool}`), true);
    says(`${shape.approve} go ahead`);
    assert.equal(shell(`${me} approve --harness ${tool}`), false);
    p.ok('approve', '--harness', tool);
    if (shape.prompt) assert.equal(shell(`${me} approve --harness ${tool}`), true); // one message, one approval

    assert.equal(hook(shape.edit(path.join(p.dir, 'a.txt'))), false);
    assert.equal(shell('git push'), true);
    assert.equal(shell('npm test'), false);
    if (!shape.noRoles) {
      assert.equal(shell(`${me} review pass "ok"`), true);
      assert.equal(shell(`${me} review pass "ok"`, 'reviewer'), false);
      if (!shape.anySubagent) {
        assert.equal(shell(`${me} security pass "ok"`, 'reviewer'), true);
        assert.equal(hook(shape.edit(path.join(p.dir, 'a.txt'), 'ciso')), true);
        assert.equal(shell('curl https://myshop.com', 'ciso'), true);
      }
    }
  });
}

test('a run started in one tool can continue in another', () => {
  const p = project();
  p.ok('start', 'fix', 'x', '--session', 's1');
  p.plan();
  p.ok('submit');
  assert.match(p.ok('resume', '--harness', 'codex'), /\$fikr-approve/);
  p.ok('approve', '--harness', 'codex');
  assert.equal(p.edit('a.txt', { session_id: 'any' }), 'none');
  p.ok('resume', '--session', 's2');
  assert.equal(p.bash('git push', { session_id: 's2' }), 'deny');
});

test('install writes every tool, keeps the user\'s own hooks, and removes itself cleanly', () => {
  const home = temp('fikr home ');
  const env = { ...process.env, HOME: home, USERPROFILE: home, CODEX_HOME: '', XDG_CONFIG_HOME: '' };
  const run = (...a) => spawnSync(process.execPath, [INSTALL, ...a], { encoding: 'utf8', env });
  const files = () => fs.readdirSync(home, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => slash(path.join(e.parentPath ?? e.path, e.name)));
  const mine = { hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] }] } };
  const codexHooks = path.join(home, '.codex', 'hooks.json');
  fs.mkdirSync(path.dirname(codexHooks));
  fs.writeFileSync(codexHooks, JSON.stringify(mine));
  const all = ['codex', 'antigravity', 'cursor', 'grok', 'opencode'];
  assert.equal(run(...all).status, 0);
  assert.equal(run(...all).status, 0); // twice, without doubling anything
  const merged = JSON.parse(fs.readFileSync(codexHooks, 'utf8'));
  assert.equal(merged.hooks.PreToolUse.length, 2);
  assert.equal(merged.hooks.UserPromptSubmit.length, 1);
  assert.equal(files().filter((f) => f.endsWith('SKILL.md')).length, 10 * 4);
  for (const f of files()) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /CLAUDE_|\/fikr:|\bfikr:(reviewer|ciso|builder|scout)|\{\{|!`/, f);
  assert.equal(run('--remove', ...all).status, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(codexHooks, 'utf8')), mine);
  assert.deepEqual(files().filter((f) => !/hooks\.json(\.before-fikr)?$/.test(f)), []);
  fs.writeFileSync(codexHooks, '{ broken');
  assert.equal(run('codex').status, 1);
  assert.equal(fs.readFileSync(codexHooks, 'utf8'), '{ broken');
  assert.match(run('t3').stderr, /T3 Code runs other tools/);
});

const LOW = '- **Risk: low** \u2014 only wording changes';
function build(files, risk = LOW) {
  const p = project();
  p.write('src/util.js', '/** Adds two numbers. */\nexport const add = (a, b) => a + b;\n');
  p.write('src/guard.js', 'if (!user.permissions.edit) throw new Error();\nexport const x = 1;\n');
  p.git('add', '-A'); p.git('commit', '-q', '-m', 'more');
  p.begin(1, risk);
  for (const [f, text] of Object.entries(files)) p.write(f, text);
  p.ok('check');
  p.said = p.ok('commit', '--message', 'm', '--task', 'T1');
  p.ok('review', 'pass', 'fine');
  return p;
}

test('low risk: the reviewer alone is enough when the code has nothing to attack', () => {
  const p = build({ 'src/util.js': '/** Adds two numbers. */\nexport const sum = (a, b) => a + b;\n', 'src/login.css': '.password { color: red }\n', 'docs/api.md': 'Send your token\n', 'src/util.test.js': 'const password = 1;\n' });
  assert.match(p.said, /CISO is not needed/);
  assert.match(p.ok('finish'), /Security test: not run\. The approved plan rated this low risk \(only wording changes\)/);
});

test('low risk: sensitive code brings the CISO back, also when a check is removed', () => {
  for (const [files, why] of [
    [{ 'package.json': JSON.stringify({ scripts: { test: 'node check.cjs' }, dependencies: { x: '1' } }) }, /dependencies/],
    [{ 'src/a.js': 'el.innerHTML = name;\n' }, /raw HTML/],
    [{ 'src/a.js': 'const id = req.query.id;\n' }, /user input/],
    [{ 'src/guard.js': 'export const x = 1;\n' }, /identity, access/],
    [{ 'src/auth/helper.js': 'export const y = 1;\n' }, /login, access/],
    [{ 'src/\u00e9 a.js': 'eval(x)\n' }, /running code/],
  ]) {
    const p = build(files);
    assert.match(p.said, why);
    p.no(why, 'finish');
    p.ok('security', 'pass', 'held');
    assert.match(p.ok('finish'), /Security test: held/);
  }
});

test('the CISO can be called in, stays after a failure, and a high rating always needs him', () => {
  const p = build({ 'src/util.js': 'export const sum = 1;\n' });
  p.ok('raise', 'the user asked');
  p.no(/the user asked/, 'finish');
  const q = build({ 'src/util.js': 'export const sum = 1;\n' });
  q.ok('security', 'fail', 'S1');
  q.no(/last security test failed/, 'finish');
  build({ 'src/util.js': 'export const sum = 1;\n' }, 'Risk: high because of x').no(/rates this change high risk/, 'finish');
});

test('a plan must state its risk with a reason', () => {
  const p = project();
  p.ok('start', 'security', 'x', '--session', 's1');
  for (const r of ['nothing exposed', 'Risk: low', 'Risk: medium, hm', 'Risk: <low or high>, <the reason>']) { p.plan(1, r); p.no(/Risk: low/, 'submit'); }
  p.plan(1, LOW);
  p.no(/always "Risk: high"/, 'submit');
  p.plan(1, 'Risk: high, all of it');
  p.ok('submit');
});

test('an edit of the same length right after a git command is never missed', () => {
  const p = project();
  p.begin();
  for (let i = 0; i < 25; i++) {
    p.write('a.txt', `v${i % 10}a`);
    p.git('add', 'a.txt');
    p.write('a.txt', `v${i % 10}b`); // same size, usually the same timestamp as the index
    p.ok('check');
    const { tree } = JSON.parse(fs.readFileSync(path.join(p.dir, p.run, 'state.json'), 'utf8')).check;
    assert.equal(p.git('show', `${tree}:a.txt`), `v${i % 10}b`);
  }
});

test('a plan needs a linter, or a reason the user can see', () => {
  const p = project();
  p.ok('start', 'fix', 'x', '--session', 's1');
  for (const l of ['v', 'Lint: none', 'Lint: none, <reason>']) { p.plan(1, undefined, l); p.no(/no check runs a linter/, 'submit'); }
  p.plan(1, undefined, '- Lint: none, a throwaway script');
  assert.match(p.ok('submit'), /WARNING.*no linter will run \(a throwaway script\)/);
  p.ok('set-check', 'lint', 'node -e 0');
  p.plan(1, undefined, 'v');
  assert.doesNotMatch(p.ok('submit'), /no linter will run/);
});

test('standards: judged on added lines only, with exceptions in the report', () => {
  const p = project();
  p.write('src/old.js', 'export function old() {\n  throw new Error("failed");\n}\nconst last = 1;\n');
  p.git('add', '-A'); p.git('commit', '-q', '-m', 'old');
  p.begin();
  p.write('src/old.js', p.read('src/old.js').replace('last = 1', 'last = 2')); // old sins are left alone
  p.ok('check');
  p.write('src/new one.js', 'export function pay() {\n  try { go(); } catch (e) {}\n}\n');
  const r = p.fikr('check');
  assert.equal(r.code, 1);
  assert.match(r.out, /src\/new one\.js:1: pay has no docstring/);
  assert.match(r.out, /src\/new one\.js:2: swallows the error/);
  p.no(/checks have not passed/, 'commit', '--message', 'm', '--task', 'T1');
  p.write('src/new one.js', '/** Pays. */\nexport function pay() {\n  // standards-ok: cleanup that may fail without harm\n  try { go(); } catch (e) {}\n}\n');
  p.ok('check');
  p.ok('commit', '--message', 'm', '--task', 'T1');
  assert.match(p.ok('status'), /Exceptions[\s\S]*cleanup that may fail/);
  p.ok('review', 'pass', 'ok'); p.ok('security', 'pass', 'ok');
  assert.match(p.ok('finish'), /## Exceptions to the code standards\n- src\/new one\.js:4: cleanup that may fail without harm/);
});
