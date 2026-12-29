import test from 'node:test';
import assert from 'node:assert/strict';
import { judge } from '../scripts/standards.mjs';

/** Judges a whole file as new, and returns "line: start of the complaint". */
const all = (file, text) => {
  const r = judge(file, text, new Set(text.split('\n').map((_, i) => i + 1)));
  return r.problems.map((p) => p.slice(file.length + 1));
};
const bad = (file, text, ...res) => {
  const got = all(file, text);
  assert.equal(got.length, res.length, `${file}\n${text}\n${got.join('\n')}`);
  res.forEach((re, i) => assert.match(got[i], re));
};
const good = (file, text) => assert.deepEqual(all(file, text), [], text);

test('python', () => {
  good('src/a.py', `"""Transfers between wallets."""
import logging
from typing import overload

LIMIT = 5


class InsufficientFundsError(ValueError):
    """The wallet holds less than the transfer needs."""

    def __init__(self, wallet_id: int, held: int, needed: int) -> None:
        """Keeps the numbers as fields, for callers and logs."""
        super().__init__(f"Wallet {wallet_id} holds {held}, needs {needed}")

    def _private(self):
        return 1

    @property
    def missing(self) -> int:
        """How much is missing, in cents."""
        return 1

    @missing.setter
    def missing(self, value):
        self.x = value


@overload
def pay(a: int) -> int: ...


def pay(
    a: int = len("a:b"),
    b: dict[str, int] | None = None,
) -> dict[str, int]:
    """Pays."""
    def inner(x):
        return x
    try:
        return go(a)
    except (KeyError, TimeoutError) as error:
        raise InsufficientFundsError(1, 2, 3) from error


def noted():
    """Notes.

    Example:
        try:
            a()
        except Exception:
            raise Exception("in an example")
    """
    class Visitor(Base):
        def visit(self):
            return 1
    return Visitor


def _hidden():
    return "except Exception"
`);
  bad('src/a.py', 'import x\n', /1: the module has no docstring/);
  bad('src/a.py', '"""M."""\ntry:\n    a()\nexcept:\n    b()\n', /4: catches everything/);
  bad('src/a.py', '"""M."""\ntry:\n    a()\nexcept (ValueError, Exception) as e:\n    b()\n', /4: catches everything/);
  bad('src/a.py', '"""M."""\ntry:\n    a()\nexcept ValueError:\n    pass\n', /4: swallows/);
  bad('src/a.py', '"""M."""\nraise Exception("Wallet 4 is closed")\n', /2: throws the general/);
  bad('src/a.py', '"""M."""\nraise ValueError("Invalid input")\n', /2: has a message that does not help/);
  bad('src/a.py', '"""M."""\nx = 1  # type: ignore\ny = 2  # noqa: E501\n', /2: silences/, /3: silences/);
  bad('src/a.py', '"""M."""\nclass A:\n    def b(self, x: int) -> int:\n        return x\n', /2: class A has no docstring/, /3: def b has no docstring/);
  bad('src/a.py', '"""M."""\nasync def f(\n    a,\n):\n    return a\n', /2: def f has no docstring/);
});

test('javascript and typescript', () => {
  good('src/a.ts', `/** The wallet holds less than the transfer needs. */
export class InsufficientFundsError extends Error {
  constructor(readonly walletId: number, held: number, options?: ErrorOptions) {
    super(\`Wallet \${walletId} holds \${held}\`, options);
  }
}

/** Limit in cents. */
export const LIMIT = 5;
export const NAMES = ['a'];
export type A = { b: number };

/**
 * Pays.
 * @throws {InsufficientFundsError} when the wallet is short
 */
export async function pay(id: number) {
  try {
    return await go(id);
  } catch (error) {
    throw new InsufficientFundsError(id, 0, { cause: error });
  }
}

/** Shows it. */
@Component()
export default class View {}

function hidden() { return 1; }
`);
  bad('src/a.tsx', 'export default function Page() {\n  return null;\n}\n', /1: Page has no docstring/);
  bad('src/a.js', 'export const f = async (a, b) => a;\nexport const g = (\n  a,\n) => a;\n', /1: f has/, /2: g has/);
  bad('src/a.js', 'try { a(); } catch {}\ntry {\n} catch (e) {\n}\np.catch(() => {});\n', /1: swallows/, /3: swallows/, /5: swallows/);
  bad('src/a.js', "throw new Error('Wallet 4 is closed');\nthrow 'no';\n// eslint-disable-next-line\n", /1: throws the general/, /2: throws plain text/, /3: silences/);
  bad('src/a.js', "throw new PayError('Something went wrong');\n", /1: has a message that does not help/);
});

test('go, java, c#, php, ruby, dart, kotlin and rust', () => {
  good('a.go', 'package a\n\n// ErrShort means the wallet is short.\nvar ErrShort = errors.New("wallet holds less than the transfer needs")\n\n// Pay pays.\nfunc (w *Wallet) Pay(id int) error {\n\treturn fmt.Errorf("pay %d: %w", id, err)\n}\n\nfunc hidden() {}\n');
  bad('a.go', 'func Pay() {\n\t_ = err\n\tpanic("x")\n}\n', /1: Pay has no docstring/, /2: swallows/, /3: stops the whole program/);
  good('A.java', '/** A wallet. */\n@Entity\npublic final class Wallet {\n  /** Pays. */\n  @Transactional\n  public Map<String, Integer> pay(int id) throws ShortException {\n    try { go(); } catch (SQLException e) { throw new StorageException("Saving wallet " + id, e); }\n  }\n  @Override\n  public String toString() { return ""; }\n}\n');
  bad('A.java', 'public class A {\n  public void b() throws Exception {\n    try { c(); } catch (Exception e) { log(e); }\n    throw new RuntimeException("Wallet closed");\n  }\n}\n', /1: A has/, /2: throws the general/, /2: b has/, /3: catches everything/, /4: throws the general/);
  good('A.cs', '/// <summary>A wallet.</summary>\n[Table("w")]\npublic class Wallet {\n    /// <summary>Pays.</summary>\n    public async Task<int> Pay(int id) {\n        try { return await Go(id); } catch (DbException e) { throw new StorageException($"Wallet {id}", e); }\n    }\n    public override string ToString() => "";\n}\n');
  bad('A.cs', 'try { A(); }\ncatch (Exception e) { Log(e); }\n', /2: catches everything/);
  bad('a.php', '<?php\nclass A {\n  public function b() {\n    try { c(); } catch (\\Exception $e) { d(); }\n  }\n}\n', /2: A has/, /3: b has/, /4: catches everything/);
  bad('a.rb', 'begin\n  a\nrescue => e\n  b\nend\nraise "wallet 4 closed"\n', /3: catches everything/, /6: throws the general/);
  good('a.rb', 'begin\n  a\nrescue KeyError => e\n  raise MissingWalletError.new(id)\nend\n');
  bad('a.dart', 'try { a(); } catch (e) { b(); }\n', /1: catches everything/);
  good('a.dart', 'try { a(); } on TimeoutException catch (e) { b(e); }\n');
  bad('a.kt', 'try { a() } catch (e: Exception) { b() }\n', /1: catches everything/);
  bad('a.rs', 'pub fn pay() -> u32 {\n    go().unwrap()\n}\n', /1: pay has/, /2: stops the program/);
  good('a.rs', '/// Pays.\n#[inline]\npub fn pay() -> Result<u32, PayError> {\n    go().map_err(PayError::Storage)\n}\n');
});

test('tests, configuration, types and other files are left alone, and exceptions need a real reason', () => {
  for (const f of ['tests/a.py', 'src/a.test.js', 'src/test_a.py', 'vite.config.ts', 'src/a.d.ts', 'app/migrations/0001.py', 'a.md', 'a.css']) good(f, 'throw new Error("failed")\nexcept:\n');
  const text = '"""M."""\ntry:\n    a()\nexcept Exception as e:  # standards-ok: last boundary of the job runner\n    log(e)\n';
  good('src/a.py', text);
  assert.deepEqual(judge('src/a.py', text, new Set([4])).allowed, ['src/a.py:4: last boundary of the job runner']);
  bad('src/a.py', text.replace('last boundary of the job runner', 'ok'), /4: catches everything.*too short/);
  assert.deepEqual(judge('src/a.py', 'import x\ntry:\n    a()\nexcept:\n    b()\n', new Set([5])).problems, []);
});
