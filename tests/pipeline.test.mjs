// Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { exposure, readChange } from '../scripts/risk.mjs';
import { hint, scanLine, scanPath } from '../scripts/secrets.mjs';
import { FIKR, GUARD, INSTALL, project, slash, temp } from './project.mjs';
import { findings } from '../scripts/lib.mjs';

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
  p.report('review', 'pass', null, 'Nothing found.\nT2: the first task covers it already\n');
  p.byHand = true;
  p.ok('review', 'pass', 'looks right');
  p.byHand = false;
  p.no(/CISO has not passed/, 'finish');
  p.ok('security', 'fail', 'S1 open');
  p.no(/CISO has not passed/, 'finish');
  p.ok('security', 'pass', 'nothing broke');
  p.write('a.txt', '3');
  p.no(/uncommitted changes/, 'finish');
  p.write('a.txt', '2');
  assert.match(p.ok('finish'), /T2 skipped: Task 2\. Reason given: not needed\n +The reviewer: the first task covers it already/);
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
  p.settle('stack');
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
  p.files = '.env, .env.example, node_modules/, k.txt';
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
  assert.equal(p.edit('a.txt', { session_id: 'other' }), 'deny');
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
  for (const c of [`${me} check`, `${me} commit --message "feat: stop git push (safely), it's 100%" --task T1`, `${me} status`, `${me} set-check test "cd a && npm test"`, `${me} set-check build "npm run build" --in-folder`, `${me} use .env`, `${me} leave .env`]) assert.equal(p.bash(c), 'allow', c);
  assert.equal(p.bash(`${me} review pass "ok"`, p.judge('reviewer')), 'allow');
  assert.equal(p.bash('git push', { session_id: 'other' }), 'deny');
});

test('hook: shell commands cannot write the run files that edit tools protect', () => {
  const p = project();
  p.begin();
  const run = p.run;
  const reviewer = { agent_type: 'fikr:reviewer' };
  const ciso = { agent_type: 'fikr:ciso' };
  for (const c of [
    `echo x > ${run}/state.json`,
    `echo x >> ${run}/plan.md`,
    `sed -i s/a/b/ ${run}/review.md`,
    `node -e "require('fs').writeFileSync('${run}/security.md','x')"`,
    `echo x > ${run}/report.md`,
    `echo x > ${run}/logs/check.log`,
    `cd ${run} && echo x > review.md`,
    `cd ${run} && node -e "require('fs').writeFileSync('security.md','x')"`,
    `echo x > .fikr/runs/someone-else/scratch/x.js`,
    `cp a.txt ${run}/plan.md`,
  ]) assert.equal(p.bash(c), 'deny', c);
  assert.equal(p.bash(`echo x > ${run}/review.md`, ciso), 'deny');
  assert.equal(p.bash(`echo x > ${run}/security.md`, reviewer), 'deny');
  assert.equal(p.bash(`echo x > ${run}/review.md`, reviewer), 'none');
  assert.equal(p.bash(`echo x > ${run}/security.md`, ciso), 'none');
  for (const c of [`echo x > ${run}/scratch/r.js`, `echo x >> ${run}/notes.md`, `cat ${run}/review.md`, `echo x > ${run}/oracle/draft.md`]) assert.equal(p.bash(c), 'none', c);
  assert.equal(p.bash(`cat ${run}/state.json`), 'deny');
});

test('two commands at once keep each other\'s changes to the run state', async () => {
  const p = project();
  p.byHand = true;
  p.begin();
  p.write('a.txt', '1');
  p.ok('check');
  p.ok('commit', '--message', 'one', '--task', 'T1');
  p.write(path.join(p.run, 'review.md'), `# Round 1\n${p.shows('review')}`);
  p.write(path.join(p.run, 'security.md'), `${p.shows('security')}Held.\n`);
  const go = ([cmd, word, why]) => new Promise((resolve, reject) => {
    p.ask(cmd, word);
    const child = spawn(process.execPath, [FIKR, cmd, word, why], { cwd: p.dir, env: process.env });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`${cmd}: ${out}`))));
  });
  await Promise.all([['review', 'pass', 'looked at it'], ['security', 'pass', 'attacked it']].map(go));
  const state = JSON.parse(fs.readFileSync(path.join(p.dir, p.run, 'state.json'), 'utf8'));
  assert.equal(state.review.pass, true);
  assert.equal(state.security.pass, true);
  assert.equal(state.verdicts.length, 2);
  assert.ok(!fs.existsSync(path.join(p.dir, p.run, 'lock')));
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
  p.begin();
  const ciso = p.judge('ciso');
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

    p.unasked = true;
    p.ok('start', 'fix', 'x', '--harness', tool);
    p.plan();
    assert.match(p.ok('submit'), /hook did not run/);
    assert.equal(hook(shape.edit(path.join(p.dir, 'a.txt'))), true);
    assert.equal(hook(shape.edit(path.join(p.dir, p.run, 'plan.md'))), false);
    assert.equal(shell(`${me} submit`), false);
    assert.doesNotMatch(p.ok('submit'), /hook did not run/);

    says('looks good, what does fikr-approve do?');
    assert.equal(shell(`${me} approve --harness ${tool}`), true);
    p.no(/did not see them do it/, 'approve', '--harness', tool); // and the script agrees, in whatever words the command came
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
  const commands = fs.readdirSync(path.join(path.dirname(INSTALL), 'skills')).length;
  assert.equal(files().filter((f) => f.endsWith('SKILL.md')).length, commands * 4, 'every command, in the four tools that read skills');
  assert.match(fs.readFileSync(path.join(home, '.gemini/config/plugins/fikr/agents/fikr-reviewer.md'), 'utf8'), /tools: .*write_file/);
  for (const f of files()) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /CLAUDE_|\/fikr:|\bfikr:(reviewer|ciso|builder|scout|researcher|skeptic)|\{\{|!`/, f);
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

const me = `node "${slash(FIKR)}"`;

test('a stuck run takes no verdict and cannot finish until the user resumes', () => {
  const p = project();
  p.begin();
  p.write('a.txt', '1');
  p.ok('check');
  p.ok('commit', '--message', 'm', '--task', 'T1');
  p.ok('security', 'pass', 'held');
  for (let i = 0; i < 3; i++) p.ok('review', 'fail', 'B1 data loss');
  p.no(/review failed 3 times/, 'review', 'pass', 'fine');
  p.no(/review failed 3 times/, 'finish');
  p.ok('resume', '--session', 's1');
  p.ok('review', 'pass', 'fine');
  p.ok('finish');
});

test('a check result does not count when files changed while the checks ran', () => {
  const p = project();
  p.write('check.cjs', `const fs = require('fs'); process.chdir(${JSON.stringify(p.dir)}); if (fs.existsSync('late')) fs.renameSync('late', 'a.txt');`);
  p.git('add', '-A'); p.git('commit', '-q', '-m', 'check');
  p.begin();
  p.write('a.txt', 'tested');
  p.write('late', 'never tested');
  p.no(/changed while the checks ran[\s\S]*a\.txt/, 'check');
  p.no(/Run check first/, 'commit', '--message', 'm', '--task', 'T1');
  p.ok('check');
  p.ok('commit', '--message', 'm', '--task', 'T1');
});

test('a plan changed after approval stops the build, whatever changed it', () => {
  const p = project();
  p.begin();
  const plan = path.join(p.run, 'plan.md');
  const approved = p.read(plan);
  p.write('a.txt', '1');
  p.ok('check');
  p.write(plan, approved.replace('it works', 'anything'));
  for (const a of [['check'], ['commit', '--message', 'm', '--task', 'T1'], ['review', 'pass', 'ok'], ['security', 'pass', 'ok'], ['finish']]) p.no(/not the plan the user approved/, ...a);
  p.write(plan, approved.replace(/\n/g, '\r\n')); // line endings are not a change
  p.ok('commit', '--message', 'm', '--task', 'T1');
  p.write(plan, 'another plan');
  p.ok('reopen', 'the plan was wrong');
});

test('calling the CISO in while a slow command runs is not forgotten', () => {
  const p = project();
  p.write('check.cjs', `require('child_process').execFileSync('node', [${JSON.stringify(slash(FIKR))}, 'raise', 'seen during the checks'], { cwd: ${JSON.stringify(p.dir)} });`);
  p.git('add', '-A'); p.git('commit', '-q', '-m', 'check');
  p.ok('start', 'fix', 'x', '--session', 's1');
  p.ok('pass-env', 'FIKR_KEY_DIR'); // a check does not get this by itself
  p.plan(1, LOW); p.ok('submit'); p.ok('approve', '--session', 's1');
  p.write('notes.md', 'x');
  p.ok('check');
  assert.match(p.ok('status'), /CISO: raised during the run: seen during the checks/);
  p.ok('commit', '--message', 'm', '--task', 'T1');
  p.ok('review', 'pass', 'fine');
  p.no(/seen during the checks/, 'finish');
});

test('two verdicts recorded at the same moment are both kept', async () => {
  const p = project();
  p.begin();
  p.write('a.txt', '1');
  p.ok('check');
  p.ok('commit', '--message', 'one', '--task', 'T1');
  const later = (...a) => new Promise((done) => {
    const child = spawn(process.execPath, [FIKR, ...a], { cwd: p.dir });
    let out = '';
    for (const from of [child.stdout, child.stderr]) from.on('data', (d) => { out += d; });
    child.on('close', () => done(out));
  });
  for (let i = 0; i < 20; i++) {
    for (const key of ['review', 'security']) { p.report(key, 'pass'); p.ask(key, 'pass'); }
    const said = await Promise.all([later('review', 'pass', `r${i}`), later('security', 'pass', `s${i}`)]);
    const { review, security } = JSON.parse(p.read(path.join(p.run, 'state.json')));
    assert.deepEqual([review?.summary, security?.summary], [`r${i}`, `s${i}`], said.join('\n'));
  }
  assert.deepEqual(fs.readdirSync(path.join(p.dir, p.run)).filter((f) => /lock|tmp/.test(f)), []);
});

test('a lock left behind by a killed command does not block the run', () => {
  const p = project();
  p.begin();
  fs.mkdirSync(path.join(p.dir, p.run, 'lock'));
  p.ok('skip', 'T1', 'not needed');
  assert.match(p.ok('status'), /\[skipped\] T1/);
});

test('verified code that is missing, or that no mistake fits in, cannot finish', () => {
  const p = project();
  const ignore = '.lake/\n';
  p.write('spec/.gitignore', ignore);
  p.write('spec/oracle.lock.json', JSON.stringify({
    covers: ['src/rules.js'], checks: { spec: 'node -e 0', oracle: 'node -e 0' },
    files: { 'spec/.gitignore': crypto.createHash('sha256').update(ignore).digest('hex').slice(0, 24) },
  }));
  p.write('src/rules.js', 'const limit = 5;\n');
  p.git('add', '-A'); p.git('commit', '-q', '-m', 'locked spec');
  p.write('spec/.lake/built', '');
  p.begin();
  const pass = (message, ...task) => { p.ok('check'); p.ok('commit', '--message', message, ...task); p.ok('review', 'pass', 'ok'); p.ok('security', 'pass', 'ok'); return p.ok('mistakes'); };
  p.write('src/rules.js', 'run();\n');
  assert.match(pass('m', '--task', 'T1'), /cannot finish yet/);
  p.no(/no mistake could be planted.*oracle-init/, 'finish');
  fs.rmSync(path.join(p.dir, 'src/rules.js'));
  pass('n');
  p.no(/meant to cover src\/rules\.js, which does not exist.*oracle-init/, 'finish');
});

test('hook: quotes around a command name do not hide it', () => {
  const p = project();
  p.begin();
  for (const q of ['"', "'"]) {
    for (const [verb, rest] of [['approve', '--session s1'], ['resume', '--session s1'], ['stop', ''], ['review', 'pass "ok"'], ['security', 'pass "ok"']]) {
      assert.equal(p.bash(`${me} ${q}${verb}${q} ${rest}`), 'deny', `${q}${verb}`);
    }
  }
  assert.equal(p.bash(`${me} "review" pass "ok"`, p.judge('reviewer')), 'none');
});

const clones = (p) => { const to = path.join(temp('fikr clone '), 'c'); p.git('clone', '-q', '-b', p.git('branch', '--show-current'), p.dir, to); return (f) => spawnSync(process.execPath, [f], { cwd: to }).status; };
/** A project whose test loads src/app.cjs once it is there. */
function app(ignore = '') {
  const p = project();
  p.write('.gitignore', ignore);
  p.write('check.cjs', "if (require('fs').existsSync('src/app.cjs')) require('./src/app.cjs');");
  p.git('add', '-A'); p.git('commit', '-q', '-m', 'app');
  return p;
}

test('a source file that git ignores fails the check instead of breaking the branch later', () => {
  const p = app('lib/\n');
  p.begin();
  p.write('src/lib/money.cjs', '');
  p.write('src/app.cjs', "require('./lib/money.cjs');\n");
  const r = p.fikr('check');
  assert.equal(r.code, 1);
  assert.match(r.out, /because git ignores them: src\/lib\//);
  assert.ok(r.out.includes(path.join(p.dir, 'src', 'app.cjs')), r.out); // paths in the output lead to the project
  p.no(/Run check first/, 'commit', '--message', 'm', '--task', 'T1');
  p.write('.gitignore', '');
  p.ok('check');
  p.ok('commit', '--message', 'm', '--task', 'T1');
  assert.equal(clones(p)('check.cjs'), 0);
});

test('a file that was untracked before the run counts only when the user approves it', () => {
  const p = app();
  p.write('src/fee.cjs', '// my own note\nmodule.exports = 1;\n');
  p.write('todo.txt', 'mine');
  assert.match(p.ok('start', 'feature', 'demo', '--session', 's1'), /the checks will not see: src\/fee\.cjs, todo\.txt/);
  p.plan(); p.ok('submit'); p.ok('approve', '--session', 's1');
  p.write('src/app.cjs', "require('./fee.cjs');\n");
  assert.match(p.fikr('check').out, /untracked before the run: src\/fee\.cjs, todo\.txt/);
  p.ok('reopen', 'the fee table belongs to this');
  p.ok('use', 'src/fee.cjs');
  assert.match(p.ok('submit'), /will be committed with this work: src\/fee\.cjs/);
  p.ok('approve', '--session', 's1');
  p.ok('check'); // the comment that was already in it is not this run's
  p.ok('commit', '--message', 'm', '--task', 'T1');
  assert.equal(p.git('ls-files', 'src', 'todo.txt'), 'src/app.cjs\nsrc/fee.cjs');
  assert.equal(clones(p)('check.cjs'), 0);
});

test('an ignored file reaches the checks only when the user approves it, and is never committed', () => {
  const p = project();
  p.write('.gitignore', '.env\n');
  p.write('check.cjs', "require('fs').writeFileSync('.env', require('fs').readFileSync('.env', 'utf8') + 'more');");
  p.git('add', '-A'); p.git('commit', '-q', '-m', 'env');
  p.write('.env', 'A=1');
  p.ok('start', 'fix', 'x', '--session', 's1');
  assert.match(p.ok('baseline'), /test passes in the project folder but not on a clean copy[\s\S]*git ignores them: \.env/);
  p.write('.env', 'A=1');
  p.ok('use', '.env');
  assert.doesNotMatch(p.ok('baseline'), /FAIL/);
  assert.equal(p.read('.env'), 'A=1'); // a check writes to its own copy
  p.plan();
  assert.match(p.ok('submit'), /which git ignores, so a fresh clone needs its own: \.env/);
  p.ok('leave', '.env');
  p.no(/not in use/, 'leave', '.env');
  p.no(/not been submitted/, 'approve', '--session', 's1');
  p.no(/does not ignore/, 'use', 'check.cjs');
  for (const f of ['../x', '.git/config', '.fikr/active', '.', '']) p.no(/usage: use/, 'use', f);
});

test('the checks see neither the notes of Fikr nor files of the user, and leave nothing behind', () => {
  const p = project();
  p.write('check.cjs', "const fs = require('fs'); const seen = fs.readdirSync('.'); fs.writeFileSync('made.db', ''); process.exit(seen.includes('.fikr') || seen.includes('mine.txt') ? 1 : 0);");
  p.git('add', '-A'); p.git('commit', '-q', '-m', 'check');
  p.write('mine.txt', '1');
  p.begin();
  p.write('a.txt', '1');
  p.ok('check');
  assert.equal(fs.existsSync(path.join(p.dir, 'made.db')), false);
  assert.equal(p.git('worktree', 'list').split('\n').length, 1);
  p.ok('commit', '--message', 'm', '--task', 'T1');
  p.ok('review', 'pass', 'ok'); p.ok('security', 'pass', 'ok');
  p.write('mine.txt', '2'); // the user's own file is not the code under review
  assert.match(p.ok('finish'), /ran on a clean copy of what is committed[\s\S]*not committed, because they were untracked before the run: mine\.txt/);
});

test('a check that rewrites files does not pass on its own corrections', () => {
  const p = project();
  p.write('check.cjs', "require('fs').writeFileSync('a.txt', 'tidy');");
  p.write('a.txt', 'tidy');
  p.git('add', '-A'); p.git('commit', '-q', '-m', 'formatter');
  p.begin();
  p.write('a.txt', 'untidy');
  assert.match(p.fikr('check').out, /FAIL {2}test[\s\S]*rewrote files[^\n]*a\.txt/);
  assert.equal(p.read('a.txt'), 'untidy');
  p.write('a.txt', 'tidy');
  p.write('b.txt', '');
  p.ok('check');
});

test('installed packages are in the copy, and a check cannot harm the real ones', () => {
  const elsewhere = temp('fikr linked ');
  fs.writeFileSync(path.join(elsewhere, 'index.js'), '');
  const p = project();
  p.write('.gitignore', 'node_modules/\nvendor/\n');
  p.write('packages/own/index.js', 'module.exports = __filename;');
  p.write('check.cjs', `const fs = require('fs'); const path = require('path');
require('dep'); require('linked');
if (!require('own').startsWith(process.cwd())) throw new Error('own is not from the copy: ' + require('own'));
if (fs.existsSync('src/vendor')) throw new Error('a source folder passed for packages');
fs.rmSync('node_modules', { recursive: true });`);
  p.git('add', '-A'); p.git('commit', '-q', '-m', 'packages');
  p.write('node_modules/dep/index.js', '');
  p.write('src/vendor/index.js', '');
  fs.symlinkSync(elsewhere, path.join(p.dir, 'node_modules/linked'), 'junction');
  fs.symlinkSync(path.join(p.dir, 'packages/own'), path.join(p.dir, 'node_modules/own'), 'junction');
  p.ok('start', 'fix', 'x', '--session', 's1');
  assert.doesNotMatch(p.ok('baseline'), /FAIL/);
  for (const f of ['node_modules/dep/index.js', 'node_modules/linked/index.js', 'packages/own/index.js']) assert.ok(fs.existsSync(path.join(p.dir, f)), f);
});

test('a check that cannot work in a copy runs in the project, and everyone is told', () => {
  const p = project();
  p.write('check.cjs', `process.exit(require('fs').realpathSync('.') === ${JSON.stringify(p.dir)} ? 0 : 1);`);
  p.git('add', '-A'); p.git('commit', '-q', '-m', 'here');
  p.ok('start', 'fix', 'x', '--session', 's1');
  assert.match(p.ok('baseline'), /--in-folder/);
  assert.match(p.ok('set-check', 'test', 'npm run test', '--in-folder'), /in the project folder, not on the clean copy/);
  p.plan();
  assert.match(p.ok('submit'), /WARNING.*test will run in the project folder/);
  p.ok('approve', '--session', 's1');
  p.write('a.txt', '1');
  p.ok('check');
  p.ok('commit', '--message', 'm', '--task', 'T1');
  p.ok('review', 'pass', 'ok'); p.ok('security', 'pass', 'ok');
  const report = p.ok('finish');
  assert.match(report, /- test: pass, in the project folder\. Nothing shows/);
  assert.doesNotMatch(report, /ran on a clean copy/);
});

test('git hooks of the project stay out of the copy, and a commit they change must be checked again', () => {
  const p = project();
  const hook = (name, text) => { p.write(`.git/hooks/${name}`, `#!/bin/sh\n${text}\n`); fs.chmodSync(path.join(p.dir, '.git/hooks', name), 0o755); };
  hook('post-checkout', 'echo ran >> "$(git rev-parse --git-common-dir)/ran"');
  p.begin();
  const before = p.read('.git/ran');
  p.write('a.txt', '1');
  p.ok('check');
  assert.equal(p.read('.git/ran'), before);
  hook('pre-commit', 'echo tidied > a.txt; git add a.txt');
  p.ok('commit', '--message', 'm', '--task', 'T1');
  p.no(/checks have not passed on the current code/, 'review', 'pass', 'ok');
  p.no(/checks have not passed on the final code/, 'finish');
});

const venv = temp('fikr venv ');
const python = ['python3', 'python'].find((x) => spawnSync(x, ['-m', 'venv', '--without-pip', path.join(venv, 'v')]).status === 0);
test('an editable Python install is tested from the copy', { skip: !python && 'needs Python with venv' }, () => {
  const p = project({ pkg: false });
  const exe = process.platform === 'win32' ? '.venv\\Scripts\\python.exe' : '.venv/bin/python';
  p.write('pyproject.toml', '[project]\nname = "own"\n');
  p.write('.gitignore', '.venv/\n__pycache__/\n');
  p.write('src/own.py', '"""Own."""\n');
  p.write('t.py', '"""Check."""\nimport os\nimport own\nassert own.__file__.startswith(os.getcwd()), own.__file__\n');
  p.git('add', '-A'); p.git('commit', '-q', '-m', 'python');
  assert.equal(spawnSync(python, ['-m', 'venv', '--without-pip', path.join(p.dir, '.venv')]).status, 0);
  const site = spawnSync(path.join(p.dir, exe), ['-c', 'import sysconfig; print(sysconfig.get_path("purelib"))'], { encoding: 'utf8' }).stdout.trim();
  fs.writeFileSync(path.join(site, 'own.pth'), path.join(p.dir, 'src') + '\n');
  p.ok('start', 'fix', 'x', '--session', 's1');
  p.ok('set-check', 'test', `${exe} t.py`);
  assert.doesNotMatch(p.ok('baseline'), /FAIL/);
});

test('findings: read from the ways an agent may write them', () => {
  const text = '# Review\r\n### B1: Refund is paid twice\r\nStatus: open\r\n\r\n#### Proof\r\nB9: not a finding\r\n## **B2 \u2014 Wrong total**\n- **Status:** fixed, retested\n### [B3] No status\n### B4: Not a bug\nStatus: `rejected`\n### S1: Another list\nStatus: open\n## Worth knowing\nB5: neither\n';
  assert.deepEqual(findings(text, 'B').map((f) => [f.id, f.title, f.open]), [['B1', 'Refund is paid twice', true], ['B2', 'Wrong total', false], ['B3', 'No status', true], ['B4', 'Not a bug', false]]);
  assert.deepEqual(findings('Nothing found.', 'B'), []);
});

test('a verdict needs its findings on file, written in this round', () => {
  const p = project();
  p.byHand = true;
  p.begin();
  p.write('a.txt', '1');
  p.ok('check');
  p.ok('commit', '--message', 'one', '--task', 'T1');
  const write = (key, text) => p.write(path.join(p.run, `${key}.md`), text);
  p.no(/write the findings to .*review\.md first/, 'review', 'pass', 'fine');
  p.no(/write the findings to .*security\.md first/, 'security', 'pass', 'held');
  write('review', 'It is bad.\n');
  p.no(/lists nothing to fix.*### B1/, 'review', 'fail', 'bad');
  write('review', '### B1: Paid twice\nStatus: open\n');
  p.no(/still lists open findings: B1: Paid twice/, 'review', 'pass', 'fine');
  p.ok('review', 'fail', 'one bug');
  p.no(/still the one from the last review/, 'review', 'fail', 'one bug');
  write('review', '### B1: Paid twice\nStatus: rejected\nThe caller holds a lock.\n');
  p.no(/for each task what proves that it is done[\s\S]*T1 {2}Task 1/, 'review', 'pass', 'the finding was wrong');
  write('review', 'T1: its test fails without the change\n### B1: Paid twice\nStatus: rejected\nThe caller holds a lock.\n');
  p.no(/"## Not verified"/, 'review', 'pass', 'the finding was wrong');
  write('review', `${p.shows('review')}### B1: Paid twice\nStatus: rejected\nThe caller holds a lock.\n`);
  p.ok('review', 'pass', 'the finding was wrong');
  write('security', 'Nothing found.\n');
  p.no(/"## Attacks"[\s\S]*"## Not tested"/, 'security', 'pass', 'held');
  write('security', `${p.shows('security')}### S1: Old weakness outside this change\nStatus: open\n`);
  p.ok('security', 'pass', 'held'); // reported, but it does not fail this change
});

test('a failed review survives the session: its findings come next, not another review', () => {
  const p = project();
  p.byHand = true;
  p.begin();
  p.write('a.txt', '1');
  p.ok('check');
  p.ok('commit', '--message', 'feat: pay', '--task', 'T1');
  p.write(path.join(p.run, 'review.md'), '### B1: Refund is paid twice\nStatus: open\n### B2: Total ignores tax\nStatus: open\n');
  p.write(path.join(p.run, 'security.md'), `${p.shows('security')}Held.\n`);
  p.ok('review', 'fail', 'two bugs');
  p.ok('security', 'pass', 'held');

  const first = p.ok('resume', '--session', 's2');
  assert.match(first, /Review of current code: fail \(two bugs\)/);
  assert.match(first, /details in .*review\.md:\n {2}B1: Refund is paid twice\n {2}B2: Total ignores tax\nNothing was committed since then/);
  assert.match(first, /Next: Fix the open findings in review\.md \(B1: Refund is paid twice; B2: Total ignores tax\)/);
  assert.match(p.hook({ hook_event_name: 'SessionStart', session_id: 's2' }), /Fix the open findings in review\.md/);

  p.write('a.txt', '2');
  p.ok('check');
  assert.match(p.ok('commit', '--message', 'fix: pay a refund once'), /Next: The code changed since the last verdict failed[\s\S]*B2: Total ignores tax/);
  assert.match(p.ok('resume', '--session', 's3'), /out of date, the last one was a fail \(two bugs\)[\s\S]*Commits since then:\n {2}\w+ fix: pay a refund once\nNext: The code changed/);

  p.write(path.join(p.run, 'review.md'), `${p.shows('review')}### B1: Refund is paid twice\nStatus: fixed\n### B2: Total ignores tax\nStatus: fixed\n## Worth knowing\nNone.\n`);
  p.write(path.join(p.run, 'security.md'), `${p.shows('security')}Held again.\n`);
  p.ok('review', 'pass', 'both fixed');
  p.ok('security', 'pass', 'held');
  assert.doesNotMatch(p.ok('status'), /Open findings|Fix the open/);
  assert.match(p.ok('finish'), /Details, with the notes that did not block: review\.md, security\.md/);
});

test('hook: only the reviewer and the CISO write their reports, and both can', () => {
  const p = project();
  p.ok('start', 'security', 'x', '--session', 's1');
  assert.equal(p.edit(`${p.run}/security.md`), 'none'); // the lead merges reports while planning
  p.plan(); p.ok('submit'); p.ok('approve', '--session', 's1');
  for (const [file, role, other] of [['review.md', 'reviewer', 'ciso'], ['security.md', 'ciso', 'builder']]) {
    assert.equal(p.edit(`${p.run}/${file}`, { agent_type: `fikr:${role}` }), 'none', file);
    assert.equal(p.edit(`${p.run}/${file}`, { agent_type: `fikr:${other}` }), 'deny', file);
    assert.equal(p.edit(`${p.run}/${file}`), 'deny', file);
  }
  assert.equal(p.edit('a.txt', { agent_type: 'fikr:reviewer' }), 'deny');
  assert.equal(p.edit(`${p.run}/notes.md`), 'none');
});

/** The reasons for one new file, judged the way a commit is. */
function reasons(file, text) {
  const head = `diff --git a/${file} b/${file}\n--- /dev/null\n+++ b/${file}\n@@ -0,0 +1,9 @@\n`;
  const { files, lines } = readChange((a) => (a.includes('--name-only') ? `${file}\0` : a.includes('-w') ? '' : head + text.split('\n').map((l) => `+${l}`).join('\n')), 'a', 'b');
  return exposure(files, lines).join('; ');
}

test('the CISO is called for risky code in every common stack', () => {
  for (const [what, file, text] of [
    ['a database', 'src/a.ts', 'await prisma.order.delete({ where: { id } })'], ['a database', 'src/a.ts', 'const { data } = supabase.from("orders").select()'], ['a database', 'shop/a.py', 'Order.objects.get(pk=pk)'],
    ['a database', 'app/a.rb', 'order = Order.find_by(id: id)'], ['a database', 'a.go', 'row := db.QueryRow(q, id)'], ['a database', 'src/main/java/A.java', 'orderRepository.deleteById(id);'], ['a database', 'A.cs', 'await _context.Orders.FindAsync(id);'], ['a database', 'a.php', "<?php\nDB::table('orders')->delete();"],
    ['user input', 'src/A.tsx', 'const { id } = useParams()'], ['user input', 'h.go', 'id := r.FormValue("id")'], ['user input', 'app/a.rb', 'name = params[:name]'], ['user input', 'src/main/java/A.java', 'Order get(@PathVariable Long id) {'],
    ['an entry point', 'app/main.py', '@app.get("/orders/{id}")'], ['an entry point', 'src/server.js', 'app.delete("/orders/:id", remove)'], ['an entry point', 'src/a.ts', "'use server'"], ['an entry point', 'main.go', 'mux.HandleFunc("/admin", h)'],
    ['running code or commands', 'run.go', 'exec.Command("sh", "-c", s)'], ['running code or commands', 'a.php', '<?php\nshell_exec($c);'], ['running code or commands', 'lib/a.rb', 'system("convert #{name}")'], ['running code or commands', 'src/a.rs', 'Command::new("sh")'],
    ['raw HTML', 'src/A.svelte', '{@html body}'], ['raw HTML', 'views/a.ejs', '<p><%- bio %></p>'], ['raw HTML', 'public/logo.svg', '<script>x</script>'], ['where a link', 'src/a.ts', 'redirect(next)'], ['where a link', 'src/A.tsx', '<a href={user.site}>x</a>'],
    ['an AI model', 'src/a.ts', 'client.messages.create({ system })'], ['must not be guessed', 'src/a.ts', 'const code = Math.floor(Math.random() * 1e6)'], ['a safeguard', 'src/a.ts', 'const BLOCKED_HOSTS = ["localhost"]'], ['a safeguard', 'src/a.ts', 'const BLOCKED_HOSTNAMES = []'], ['a safeguard', 'src/a.ts', 'return sanitizeHtml(bio)'],
    ['cannot judge', 'firestore.rules', 'allow read;'], ['cannot judge', 'vercel.json', '{}'], ['cannot judge', 'Makefile', 'x:'], ['cannot judge', 'ios/A.swift', 'let a = 1'], ['AI model', 'prompts/support.md', 'Be kind.'],
    ['running code', 'src/spec/loader.ts', 'eval(code)'], ['running code', 'packages/test/index.js', 'eval(code)'],
  ]) assert.ok(reasons(file, text).includes(what), `${file}: ${text} -> ${reasons(file, text)}`);
});

test('the CISO is not called for wording, styling, tests and plain logic', () => {
  for (const [file, text] of [
    ['src/A.tsx', '<h1>Your session has ended. Sign in to pay.</h1>'], ['src/A.tsx', '<div role="tablist" className="mt-4">'], ['src/a.ts', 'export const title = "Password and email settings";'], ['src/a.ts', '// the password is never stored in the database'],
    ['src/a.ts', 'return items.filter((i) => i.active).map((i) => i.name)'], ['src/A.tsx', 'const [open, setOpen] = useState(false)'], ['app/a.py', 'def a():\n    """Select the best price from the list."""\n    return price * count'], ['calc.go', 'return a*b + c'],
    ['src/AuthorCard.tsx', '<h2>{name}</h2>'], ['src/locales/en.json', '"login": "Sign in"'], ['docs/openapi.json', '{}'], ['docs/oauth.mdx', 'Send your token.\n```js\nfetch("/login", { password })\n```'], ['public/about.html', '<p>We answer every email.</p>'],
    ['src/icons/lock.svg', '<path d="M0 0h24v24H0z"/>'], ['app/views/a.html.erb', '<p>Welcome back</p>'], ['tests/test_pay.py', 'client.post("/pay")'], ['store_test.go', 'db.Exec(q)'], ['src/a.css', '.password { color: red }'],
  ]) assert.equal(reasons(file, text), '', `${file}: ${text}`);
});

test('low risk: comments and indentation do not count, but removing a check does', () => {
  const files = { 'src/api/pay.js': '/** Pays. */\nexport const pay = (a) => a;\n', 'app/job.py': '"""Job."""\nif is_admin:\n    a = 1\n    wipe = 2\n' };
  const p = project();
  for (const [f, t] of Object.entries(files)) p.write(f, t);
  p.git('add', '-A'); p.git('commit', '-q', '-m', 'more');
  p.git('config', 'diff.noprefix', 'true');
  p.begin(1, LOW);
  const commit = (task) => { p.ok('check'); return p.ok('commit', '--message', 'm', ...task); };
  p.write('src/api/pay.js', '/** Pays an order. */\n  export const pay = (a) => a;\n');
  assert.match(commit(['--task', 'T1']), /CISO is not needed/);
  p.write('app/job.py', '"""Job."""\na = 1\nwipe = 2\n');
  assert.match(commit([]), /CISO is needed because the finished code touches identity, access or secrets \(app\/job\.py\)/);
});

test('a very long line is read quickly', () => {
  const start = Date.now();
  for (const text of ['{', '{{', '{%', 'select a.b, ', 'SELECT ', 'Math.random( ', 'key = ', '<a ', 'privateHost', 'a', 'eyJ.', '-----BEGIN ']) {
    for (const length of [49000, 1e6]) {
      const line = text.repeat(Math.ceil(length / text.length)).slice(0, length);
      exposure(['a.ts', 'b.html'], ['a.ts', 'b.html'].map((file) => ({ file, text: line })));
      scanLine('a.env', line);
    }
  }
  assert.ok(Date.now() - start < 10000, `${Date.now() - start} ms`);
  assert.match(exposure(['a.js'], [{ file: 'a.js', text: 'a'.repeat(60000) }]).join(), /too long to judge/);
  assert.match(exposure(['a.ts'], [{ file: 'a.ts', text: `${'x'.repeat(9000)} eval(` }]).join(), /running code/);
});

/** Made-up characters, the same ones every time. Fake keys are put together here, so that this file holds none. */
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
let seed = 7;
const junk = (n, from = LETTERS) => Array.from({ length: n }, () => { seed = (seed * 48271) % 2147483647; return from[seed % from.length]; }).join('');
const HEX = '0123456789abcdef';
const token = (claims) => ['{"alg":"HS256"}', JSON.stringify(claims)].map((x) => Buffer.from(x).toString('base64url')).join('.') + `.${junk(43)}`;

test('secrets: formats that can only be a key are found anywhere', () => {
  for (const [what, value] of [
    ['GitHub', `ghp_${junk(36)}`], ['GitHub', `github_pat_${junk(22)}_${junk(59)}`], ['GitLab', `glpat-${junk(20)}`], ['OpenAI', `sk-proj-${junk(80)}`], ['OpenAI', `sk-${junk(20)}T3BlbkFJ${junk(20)}`], ['Anthropic', `sk-ant-api03-${junk(90)}`], ['Groq', `gsk_${junk(52)}`],
    ['AWS access', `AKIA${junk(16, 'ABCDEFGHIJ234567')}`], ['AWS secret', `aws_secret_access_key=${junk(40)}`], ['Azure storage', `AccountKey=${junk(86)}==`], ['Google client', `GOCSPX-${junk(28)}`], ['Stripe', `sk_live_${junk(24)}`], ['Stripe', `rk_live_${junk(24)}`], ['webhook', `whsec_${junk(32)}`],
    ['Slack token', `xoxb-${junk(12, '123456789')}-${junk(24)}`], ['Slack webhook', `https://hooks.slack.com/services/T${junk(8, 'ABCDEF123')}/B${junk(8, 'ABCDEF123')}/${junk(24)}`], ['Telegram', `${junk(10, '123456789')}:AA${junk(33)}`], ['SendGrid', `SG.${junk(22)}.${junk(43)}`],
    ['npm', `npm_${junk(36)}`], ['registry', `//registry.npmjs.org/:_authToken=${junk(36, HEX)}`], ['Docker', `dckr_pat_${junk(27)}`], ['Supabase secret', `sb_secret_${junk(31)}`], ['Supabase service', token({ role: 'service_role' })], ['Neon', `npg_${junk(12)}`], ['Flutterwave', `FLWSECK-${junk(32, HEX)}-X`], ['Shopify', `shpat_${junk(32, HEX)}`],
  ]) {
    const [hit] = scanLine('README.md', `Use ${value} here`);
    assert.ok(hit?.sure && hit.what.includes(what), `${what}: ${JSON.stringify(hit)}`);
    assert.ok(!hint(hit).includes(hit.value) && hint(hit).length < 50);
    assert.equal(scanLine('tests/a.test.js', value)[0]?.sure, false, `${what} in a test`);
  }
  const key = ['-----BEGIN', 'PRIVATE KEY-----'].join(' ');
  assert.equal(scanLine('k.txt', key, junk(64))[0].what, 'a private key');
  assert.equal(scanLine('k.txt', `K="${key}\\n${junk(64)}"`)[0].what, 'a private key');
  assert.deepEqual(scanLine('docs/a.md', `Paste it from ${key} on`), []);
});

test('secrets: values that need judgement are only likely, and names, references and examples are left alone', () => {
  for (const [file, text] of [
    ['src/a.ts', `const password = "${junk(3)}!${junk(9)}4"`], ['app/a.py', `API_KEY = "${junk(31)}7"`], ['config/a.yml', `  jwt_secret: ${junk(32, HEX)}`], ['.env.example', `MPESA_CONSUMER_SECRET=${junk(31)}5`], ['wp.php', `define('DB_PASSWORD', '${junk(15)}8');`],
    ['src/a.ts', `const u = "postgres://app:${junk(14)}@db.acme.io/x"`], ['a.json', `  "clientSecret": "${junk(39)}2",`], ['src/a.ts', `const a = "Bearer ${junk(39)}3"`], ['src/a.ts', `const k = "sk_test_${junk(30)}"`], ['src/a.ts', `const k = "AIza${junk(35)}"`],
  ]) { const [hit] = scanLine(file, text); assert.ok(hit && !hit.sure, `${file}: ${text} -> ${JSON.stringify(hit)}`); }
  for (const [file, text] of [
    ['src/a.ts', 'const password = req.body.password;'], ['src/a.ts', 'const key = process.env.OPENAI_API_KEY;'], ['.env.example', 'API_KEY=your-api-key-here'], ['.env.example', 'DATABASE_URL=postgres://user:password@localhost:5432/app'], ['a.yml', '  POSTGRES_PASSWORD: ${DB_PASSWORD}'], ['a.yml', '  token: ${{ secrets.GITHUB_TOKEN }}'],
    ['README.md', `GITHUB_TOKEN=ghp_${'x'.repeat(36)}`], ['README.md', 'AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE'], ['src/a.ts', 'const STORAGE_KEY = "app.auth.session.v2";'], ['src/a.ts', 'const showKey = "showNewOrganizationModal";'], ['src/en.json', '"password": "Use at least 8 characters",'],
    ['package-lock.json', `"integrity": "sha512-${junk(80)}"`], ['src/a.ts', `const anon = "${token({ role: 'anon' })}"`], ['src/a.ts', `const pub = "pk_live_${junk(30)}"`], ['tests/a.test.js', 'const password = "Tr0ub4dor&3x!"'], ['src/ja.json', '"key": "\u6709\u52b9\u306aEd25519\u307e\u305f\u306fCurve25519\u30ad\u30fc"'],
  ]) assert.deepEqual(scanLine(file, text), [], `${file}: ${text}`);
  for (const f of ['prod.env', '.env.local', 'id_ecdsa', 'terraform.tfstate', 'my-service_account.json', 'app.p8', '.netrc']) assert.equal(scanPath(f)?.sure, true, f);
  for (const f of ['.env.test', 'dev.sqlite', 'dump.sql', 'secrets.json', 'ca.pem', 'prod.tfvars']) assert.equal(scanPath(f)?.sure, false, f);
  for (const f of ['.env.example', 'secrets.example.json', 'db/schema.sql', 'src/env.ts', 'src/secrets.ts', 'id_rsa.pub', 'src/keyboard.ts']) assert.equal(scanPath(f), null, f);
});

test('a commit with a secret is refused without repeating it, and only a likely one can be cleared', () => {
  const p = project();
  p.write('.env', 'A=1\n');
  p.git('add', '-A'); p.git('commit', '-q', '-m', 'an env file from before');
  p.begin();
  const live = `sk_live_${junk(24)}`;
  const maybe = `${junk(20)}9${junk(11)}`;
  const try_ = () => { p.ok('check'); return p.fikr('commit', '--message', 'm', '--task', 'T1').out; };
  p.write('src/pay.js', `const a = 1;\nconst b = 2;\nconst apiKey = "${maybe}";\nconst c = "${live}";\n`);
  const said = try_();
  assert.match(said, /src\/pay\.js:3: a key or token \(32 characters\) {2}\[likely\]\n {2}src\/pay\.js:4: a Stripe or Paystack live key \(starts with sk_l, 32 characters\)\n/);
  assert.ok(!said.includes(maybe) && !said.includes(live));
  assert.equal(p.git('diff', '--cached', '--name-only'), '');
  p.no(/can be nothing else/, 'not-secret', 'src/pay.js:4', 'only an example value');
  p.no(/usage: not-secret/, 'not-secret', 'src/pay.js:3', 'fine');
  p.no(/was not refused for/, 'not-secret', 'src/pay.js:9', 'only an example value');
  p.ok('not-secret', 'src/pay.js:3', 'the public id of the demo shop');
  assert.ok(!p.read(path.join(p.run, 'state.json')).includes(maybe));

  // Cleared is the value, not the line: it may move, another value may not take its place.
  p.write('src/pay.js', `const apiKey = "${junk(20)}9${junk(11)}";\n`);
  assert.match(try_(), /src\/pay\.js:1: a key or token/);
  p.write('src/pay.js', `const apiKey = "${maybe}";\n`);
  p.write('.env', 'A=1\nB=2\n'); // it was in the history already, and nothing secret was added
  assert.match(try_(), /^Committed/);
  assert.match(p.ok('status'), /were cleared, for the reviewer to judge:\n {2}src\/pay\.js:3: a key or token\. Reason: the public id of the demo shop/);
  p.ok('review', 'pass', 'ok'); p.ok('security', 'pass', 'ok');
  assert.match(p.ok('finish'), /## Looked like secrets, and were cleared\nCheck these yourself before you push\.\n- src\/pay\.js:3/);
  assert.equal(p.bash(`${me} not-secret src/a.js:3 "the public id of the demo shop"`), 'none'); // the user is asked
});

const hasGitleaks = spawnSync('gitleaks', ['git', '--help']).status === 0;
test('gitleaks adds what it finds when it is installed', { skip: !hasGitleaks && 'needs gitleaks 8.19 or later' }, () => {
  const p = project();
  p.write('.gitleaks.toml', '[[rules]]\nid = "house-key"\nregex = \'\'\'acme-[0-9]{12}\'\'\'\n');
  p.git('add', '-A'); p.git('commit', '-q', '-m', 'rules');
  p.begin();
  p.write('a.txt', 'one\nacme-483920174652\n');
  p.ok('check');
  p.no(/a\.txt:2: house-key, says gitleaks \(17 characters\) {2}\[likely\]/, 'commit', '--message', 'm', '--task', 'T1');
  p.ok('not-secret', 'a.txt:2', 'an order number, not a key');
  p.ok('commit', '--message', 'm', '--task', 'T1');
});
