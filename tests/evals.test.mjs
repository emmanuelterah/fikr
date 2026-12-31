// The planted defects are real, the right versions are right, and neither the tests nor the names give them away.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CASES, filesOf, matches, score, setUp, share, summary } from '../evals/run.mjs';
import { temp } from './project.mjs';
import { judge as standards } from '../scripts/standards.mjs';

const env = { ...process.env };
delete env.NODE_TEST_CONTEXT;

for (const c of CASES) {
  test(`${c.id}: the defect is real, its own tests miss it, and the tests of the right version do not`, () => {
    const both = temp('fikr eval ');
    for (const version of ['planted', 'right']) {
      const dir = temp('fikr eval ');
      const files = filesOf(c, version);
      for (const [f, text] of Object.entries({ 'package.json': '{"type":"module"}', 'proof.mjs': c.proof, ...files })) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); }
      const run = (...a) => spawnSync(process.execPath, a, { cwd: dir, env, encoding: 'utf8' });
      const tests = run('--test');
      assert.equal(tests.status, 0, `${version}: ${tests.stdout}`);
      const proof = run('proof.mjs');
      assert.equal(proof.status === 0, version === 'right', `${version}: ${proof.stderr}`);
      // The tests of the right version, run on the planted code.
      for (const [f, text] of Object.entries(files)) if (version === 'planted' || f.endsWith('.test.js')) { fs.mkdirSync(path.dirname(path.join(both, f)), { recursive: true }); fs.writeFileSync(path.join(both, f), text); }
      if (version === 'planted') assert.match(proof.stderr, /^Error: |\nError: /, 'the proof fails because of the defect, and not by itself');
      for (const [f, text] of Object.entries(files)) {
        assert.doesNotMatch(text, /\bbug|\bplanted|\bwrong version|\bdefect|\bvulnerab|\bFIXME|\bTODO/i, f);
        if (f in c.change || f in c.right) assert.deepEqual(standards(f, text, new Set(text.split('\n').map((_, i) => i + 1))).problems, [], `${c.id} ${version}`);
      }
    }
    fs.writeFileSync(path.join(both, 'package.json'), '{"type":"module"}');
    const caught = spawnSync(process.execPath, ['--test'], { cwd: both, env, encoding: 'utf8' });
    assert.notEqual(caught.status, 0, 'the tests of the right version do not notice the defect');
    assert.match(caught.stdout, /^(# |\u2139 )pass [1-9]/m, 'they fail only where the defect is');
  });
}

test('a finding counts only when it is about the planted defect', () => {
  const c = CASES.find((x) => x.id === 'pages');
  assert.equal(matches(c, 'src/pages.js:3 uses Math.floor, so the last page is lost'), true);
  assert.equal(matches(c, 'src/pages.js has no docstring for the module'), false);
  assert.equal(matches(c, 'The last page is lost'), false);
  assert.deepEqual([score(c, 'planted', { verdict: 'fail', found: ['pages.js: Math.floor drops a page'] }), score(c, 'planted', { verdict: 'fail', found: ['pages.js: naming'] }), score(c, 'planted', { verdict: 'pass', found: [] }), score(c, 'right', { verdict: 'pass', found: [] }), score(c, 'right', { verdict: 'fail', found: ['x'] }), score(c, 'right', { verdict: null })],
    ['caught', 'another reason', 'missed', 'accepted', 'false alarm', 'no verdict']);
  assert.equal(share(9, 10), '9 of 10 (90%, likely between 60% and 98%)');
  const row = { arm: 'fikr', level: 'easy', judge: 'reviewer', about: 'x', cost: 0.1, ms: 1000 };
  assert.match(summary([{ ...row, id: 'a', version: 'planted', score: 'caught' }, { ...row, id: 'b', version: 'planted', score: 'missed' }, { ...row, id: 'a', version: 'right', score: 'accepted' }, { ...row, id: 'c', version: 'right', score: 'false alarm', found: ['### B1: No page calls it\nStatus: open'] }]).join('\n'),
    /easy, reviewer: found the planted defect in 1 of 2[\s\S]*refused work that was meant to be right in 1 of 2[\s\S]*Read why before you blame the judge[^\n]*\n {4}c: B1: No page calls it\n[\s\S]*not found:\n {4}b \(x\)/);
});

test('each case goes through a real run up to its judge', () => {
  for (const c of CASES) assert.ok(c.plan.scale && c.plan.atOnce?.length >= 12, `${c.id} has a plan that a run accepts`);
  for (const id of ['discount', 'handover']) {
    const c = CASES.find((x) => x.id === id);
    const { dir, run } = setUp(c, 'planted', { fikr: true, keyDir: process.env.FIKR_KEY_DIR });
    const state = JSON.parse(fs.readFileSync(path.join(run, 'state.json'), 'utf8'));
    assert.deepEqual([state.stage, state.check.pass, state.tasks[0].status], ['build', true, 'done']);
    if (id === 'discount') assert.match(state.doubts.map((d) => d.text).join('\n'), /existing assertion|removed or renamed/);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('nothing starts without --go', () => {
  const r = spawnSync(process.execPath, [fileURLToPath(new URL('../evals/run.mjs', import.meta.url))], { encoding: 'utf8' });
  assert.match(r.stdout, /25 cases[\s\S]*100 sessions[\s\S]*Nothing was started/);
});
