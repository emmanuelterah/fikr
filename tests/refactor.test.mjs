// A refactor keeps the tests from before as they are, since they show that the code still does the same.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { project } from './project.mjs';
import { isTestFile } from '../scripts/integrity.mjs';
import { difference, moved, showsBehaviour } from '../scripts/refactor.mjs';

test('imports, new lines and layout may differ in an old test, and nothing else', () => {
  const js = "import { total } from './orders.js';\nimport {\n  a,\n  b,\n} from './x';\nconst { c } = require('./c');\n\njest.mock('./db', () => ({ one: 1 }));\ntest('adds', () => {\n  assert.equal(total([1, 2]), 3);\n});\n";
  const of = (now, file = 'a.test.js', before = js) => difference(file, before, now);
  assert.equal(of(js), 'same');
  assert.equal(of(js.replace(/\n/g, '\r\n')), 'imports');
  assert.equal(of(js.replace('./orders.js', './orders/total.js').replace("'./db'", "'../db'").replace(/import \{\n[^}]*\} from '.\/x';/, "import { a } from './a';\nimport { b } from './b';").replace("'./c'", "'../c'")), 'imports');
  assert.equal(of(`${js}test('none', () => {\n  assert.equal(total([]), 0);\n});\n`), 'added');
  assert.equal(of(js.replace(', 3)', ', 4)')), 'changed');
  assert.equal(of(js.replace('[1, 2]', '[1]')), 'changed', 'other input, same assertion');
  assert.equal(of(js.replace('one: 1', 'one: 2')), 'changed', 'another stand-in');
  assert.equal(of(js.replace("test('adds'", "test.skip('adds'")), 'changed');
  assert.equal(of(js.replace("test('adds'", "/*\ntest('adds'").replace(/\}\);\n$/, '});\n*/\n')), 'changed', 'a test in a comment is gone');
  assert.equal(of(js.replace("from './orders.js';", "from './orders.js'; assert.equal = () => {};")), 'added');
  assert.equal(of(null), 'changed');
  assert.equal(of(null, 'orders/tests/__init__.py', ''), 'same', 'an empty file that moved');
  assert.equal(of('exports[`a`] = `2`;\n', 'src/__snapshots__/a.test.js.snap', 'exports[`a`] = `1`;\n'), 'changed');
  const cases = {
    'test_a.py': ['from app.orders import total\nimport os\n\ndef test_a(mocker):\n    mocker.patch("app.orders.now")\n    assert total([1]) == 1\n', [/app\.orders/g, 'app.sales.orders'], ['== 1', '== 2']],
    'a_test.go': ['package orders\n\nimport (\n\t"testing"\n\t"shop/orders"\n)\n\nfunc TestA(t *testing.T) {\n\tif Total(1) != 1 {\n\t\tt.Fatal("x")\n\t}\n}\n', ['"shop/orders"', '"shop/sales"'], ['!= 1', '!= 2']],
    'ATest.java': ['package shop;\n\nimport shop.orders.Total;\n\nclass ATest {\n  @Test\n  void adds() { assertEquals(1, Total.of(1)); }\n}\n', ['shop.orders.Total', 'shop.sales.Total'], ['(1, ', '(2, ']],
    'ATests.cs': ['using Shop.Orders;\n\npublic class ATests {\n  [Fact]\n  public void Adds() {\n    using var db = Open();\n    Assert.Equal(1, Total.Of(1));\n  }\n}\n', ['Shop.Orders', 'Shop.Sales'], ['Open()', 'Fake()']],
    'tests/ATest.php': ['<?php\nuse App\\Orders\\Total;\n\nclass ATest extends TestCase {\n  use RefreshDatabase;\n  public function testAdds() { $this->assertSame(1, Total::of(1)); }\n}\n', ['App\\Orders\\Total', 'App\\Sales\\Total'], ['  use RefreshDatabase;\n', '']],
    'a_spec.rb': ["require_relative '../orders'\n\nit 'adds' do\n  expect(total(1)).to eq(1)\nend\n", ["'../orders'", "'../sales/orders'"], ['eq(1)', 'eq(2)']],
  };
  for (const [file, [before, move, change]] of Object.entries(cases)) {
    assert.equal(of(before.replace(...move), file, before), 'imports', file);
    assert.equal(of(before.replace(...change), file, before), 'changed', file);
  }
  for (const file of ['orders/tests.py', 'orders/tests/factories.py', 'src/test-utils.tsx', 'internal/testutil/db.go', 'a.test.js.snap', 'src/orders.test.ts']) assert.equal(showsBehaviour(file), true, file);
  for (const file of ['src/latest.js', 'src/contest/a.js', 'src/spectrum.js', 'src/test-results-page.tsx', 'src/orders.ts']) assert.equal(showsBehaviour(file), false, file);
  assert.equal(isTestFile('orders/tests.py'), true, 'where Django keeps its tests');
  assert.deepEqual(moved(['M', 'a', 'R090', 'b', 'c', 'D', 'd', 'A', 'e']), [{ was: 'a', file: 'a' }, { was: 'b', file: 'c' }, { was: 'd', file: null }, { was: null, file: 'e' }]);
});

const TOTAL = '/** The sum of the prices in an order. */\nexport const total = (prices) => prices.reduce((a, b) => a + b, 0);\n';
const proof = (from, more = '') => `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { total } from '${from}';\n\ntest('adds the prices', () => {\n  assert.equal(total([1, 2]), 3);\n});\n${more}`;
const NONE = "test('nothing costs nothing', () => {\n  assert.equal(total([]), 0);\n});\n";
/** A refactor of a small shop, planned with the lines that a test hands over. */
function refactor(lines, { tests = true, n = 2 } = {}) {
  const p = project();
  p.write('src/orders.js', TOTAL);
  if (tests) p.write('src/orders.test.js', proof('./orders.js'));
  p.write('package.json', JSON.stringify({ type: 'module', scripts: { test: 'node --test' } }));
  p.git('add', '-A'); p.git('commit', '-q', '-m', 'shop');
  p.ok('start', 'refactor', 'split orders', '--session', 's1');
  p.plan(n);
  const plan = path.join(p.run, 'plan.md');
  p.write(plan, p.read(plan).replace(/^(At once:.*)$/m, `$1\n${lines.proven || ''}`).replace(/^(## Verification)$/m, `$1\n${lines.changed || ''}`));
  return p;
}
const approved = (...a) => { const p = refactor(...a); p.said = p.ok('submit'); p.ok('approve', '--session', 's1'); return p; };

test('the plan of a refactor names the tests that show what the code does today', () => {
  for (const [lines, why] of [[{}, /the Approach section of a refactor needs a line "Proven by:/], [{ proven: 'Proven by: src/orders.js' }, /names src\/orders\.js, which is no test file/],
    [{ proven: 'Proven by: src/orders.test.js', changed: 'Changed tests: src/orders.test.js' }, /needs a reason after the paths/], [{ proven: 'Proven by: src/orders.test.js', changed: 'Changed tests: src/nowhere.test.js, it looks inside' }, /src\/nowhere\.test\.js, which is not there now/]]) refactor(lines).no(why, 'submit');
  const out = approved({ proven: 'Proven by: src/orders.test.js, and src/empty.test.js, which T1 writes', changed: 'Changed tests: src/orders.test.js, it reads a private field that goes away' }).said;
  assert.match(out, /show that nothing changes for those who use the code: src\/orders\.test\.js, src\/empty\.test\.js\. Not there yet, so they are written and committed first, on the old code: src\/empty\.test\.js\./);
  assert.match(out, /WARNING[^\n]*changes tests that are there now[^\n]*src\/orders\.test\.js\. Reason: it reads a private field that goes away/);
});

test('an old test cannot change with the code, wherever it moves, and its imports can', () => {
  const p = approved({ proven: 'Proven by: src/orders.test.js' }, { n: 1 });
  p.git('mv', 'src/orders.js', 'src/total.js');
  p.write('src/orders.test.js', proof('./total.js').replace(', 3)', ', 4)'));
  p.no(/a refactor keeps the tests that were there[\s\S]*src\/orders\.test\.js: changed/, 'check');
  p.git('rm', '-q', '-f', 'src/orders.test.js');
  p.no(/src\/orders\.test\.js: deleted/, 'check');
  p.write('src/total.test.js', proof('./total.js').replace('[1, 2]), 3', '[1]), 1'));
  p.no(/src\/orders\.test\.js: changed/, 'check');
  p.write('src/total.test.js', proof('./total.js'));
  assert.match(p.ok('check'), /C1 {2}tests from before this refactor that are not the same any more, and must still test the real code: src\/total\.test\.js \(imports or comments only\)/);
  p.ok('commit', '--message', 'move', '--task', 'T1');
  p.byHand = true;
  const review = (same) => p.write(path.join(p.run, 'review.md'), `# Review ${Math.random()}\nT1: the test of the total passes, before and after\nC1: it imports the real function from its new place\n${same}\n## Not verified\nHow it looks on a phone.\n`);
  review('');
  p.no(/"## Same behaviour": the test file that shows what the code did before/, 'review', 'pass', 'x');
  review('## Same behaviour\nsrc/total.test.js: it failed when I made the sum start at one\n');
  p.ok('review', 'pass', 'x');
  p.byHand = false; p.ok('security', 'pass', 'x');
  assert.match(p.ok('finish'), /- Same behaviour: src\/total\.test\.js: it failed when I made the sum start at one/);
});

test('new tests run on the old code before it changes, in a new file or beside the old ones', () => {
  const p = approved({ proven: 'Proven by: src/orders.test.js, src/empty.test.js' }, { tests: false });
  const faster = '/** The sum of the prices in an order. */\nexport function total(prices) {\n  let sum = 0;\n  for (const price of prices) sum += price;\n  return sum;\n}\n';
  p.write('src/orders.test.js', proof('./orders.js')); p.write('src/empty.test.js', proof('./orders.js', NONE)); p.write('src/orders.js', faster);
  p.no(/must be committed before the code changes[^\n]*src\/orders\.test\.js, src\/empty\.test\.js/, 'check');
  p.write('src/orders.js', TOTAL);
  p.ok('check'); p.ok('commit', '--message', 'test: pin down the total', '--task', 'T1');
  p.write('src/orders.js', faster);
  p.write('src/orders.test.js', proof('./orders.js', NONE));
  p.no(/must be committed before the code changes[^\n]*: src\/orders\.test\.js\. Put the code back/, 'check');
  p.write('src/orders.test.js', proof('./orders.js').replace(', 3)', ', 4)'));
  p.no(/src\/orders\.test\.js: changed/, 'check'); // a test of this very run is fixed as well, once it is committed
  p.write('src/orders.test.js', proof('./orders.js'));
  p.write('src/sum.test.js', proof('./orders.js', NONE)); // a file of its own may come along
  p.ok('check'); p.ok('commit', '--message', 'simplify', '--task', 'T2');
});

test('a test of inner details changes when the user approved it, and other kinds of run are as before', () => {
  const p = approved({ proven: 'Proven by: src/orders.test.js', changed: 'Changed tests: src/orders.test.js, it looks at a list that goes away' }, { n: 1 });
  p.write('src/orders.js', TOTAL.replace('total =', 'sum ='));
  p.write('src/orders.test.js', proof('./orders.js').replaceAll('total', 'sum'));
  assert.match(p.ok('check'), /src\/orders\.test\.js \(changed, as the approved plan allows\)/);
  const q = project();
  q.write('a.test.js', "test('a', () => assert.equal(1, one()));\n"); q.git('add', '-A'); q.git('commit', '-q', '-m', 'a');
  q.begin(1); q.write('a.test.js', "test('a', () => assert.equal(2, one()));\n");
  assert.match(q.fikr('extra', 'a.test.js', 'the number is another one now').out + q.ok('check'), /existing assertion/);
});
