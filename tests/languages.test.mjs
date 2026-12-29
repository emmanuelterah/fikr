import test from 'node:test';
import assert from 'node:assert/strict';
import { judge } from '../scripts/standards.mjs';

const WORDS = { 'has no docstring. One': 'doc', 'catches everything': 'all', 'throws the general': 'general', swallows: 'swallow', 'plain text': 'text', 'stops the': 'stop', 'does not help': 'vague' };
const is = (file, lines, expected) => {
  const { problems } = judge(file, lines.join('\n') + '\n', new Set(lines.map((_, i) => i + 1)));
  assert.deepEqual(problems.map((p) => `${p.match(/:(\d+): /)[1]} ${WORDS[Object.keys(WORDS).find((w) => p.includes(w))]}`), expected, lines.join('\n'));
};

test('code spread over lines, and text that only mentions errors', () => {
  is('a.js', ['try {', '  a();', '} catch (e)', '{', '}', 'const t = "throw new Error(1) catch (e) {}";', 'throw new', '  Error("Wallet 4");'], ['3 swallow', '7 general']);
  is('a.js', ['throw (', '  "no " + 1', ');', 'p.catch(function () {});', 'reject(new Error("x"));'], ['1 text', '4 swallow', '5 general']);
  is('a.py', ['"""M."""', 'x = "except Exception:"', 'try:', '    a()', 'except (', '    KeyError,', '    Exception,', '):', '    b()', 'except foo.Exception:', '    b()'], ['5 all']);
  is('A.java', ['/** A. */', 'class A {', '  void b()', '      throws Exception {', '    try { c(); } catch (IOException | RuntimeException e) { d(); }', '  }', '}'], ['4 general', '5 all']);
});

test('names that only look like the general ones', () => {
  is('a.php', ['<?php', 'try { a(); } catch (MissingException $exception) { b(); }', '$batch->catch(function (?Throwable $e) { c(); });', 'throw new Foo\\Exception("Wallet 4");'], []);
  is('a.rb', ['a = begin b; rescue KeyError; c; end', 'd = e rescue nil', 'raise Foo::Exception, "Wallet 4"', 'raise <<~TEXT', '  no', 'TEXT'], ['2 all', '4 general']);
  is('a.go', ['package a', '', 'func (b *B) panic(p int) {', '\t_ = err != nil', '\tif err != nil {', '\t}', '}'], ['5 swallow']);
  is('a.dart', ['extension A on Object {', '}', 'void f() {', '  try { a(); } on Exception catch (e) { b(); }', '}'], ['4 all']);
  is('a.cs', ['try { A(); } catch (Exception e) when (e.X) { B(); }', 'try { A(); } catch { B(); }'], ['2 all']);
  is('a.rs', ['fn a() { b().unwrap(); }', '#[cfg(all(test, not(x)))]', 'pub(crate) mod test {', '    fn a() { b().unwrap(); panic!("x"); }', '}'], ['1 stop']);
});

test('public declarations in every shape', () => {
  is('a.tsx', ['const Page = () => null;', 'export default memo(Page);', 'function helper() {}', 'const Row = ({ a }: { a: string; b: number }) => null;', 'export { Row };'], ['1 doc', '4 doc']);
  is('a.ts', ['export const a = <T extends { b: C }, D>(', '  x: T,', ') => x;', 'export default <T,>(x: T) => x;', 'export const now = (() => 1)();', '/** F. */', 'export function f(a: string): void;', 'export function f(a: number): void;', 'export function f(a: any) {}'], ['1 doc', '4 doc']);
  is('a.go', ['package a', '', '// A is.', 'type (', '\t// B is.', '\tB int', '\tC int', ')', '', 'func (x *hidden) D() {}', 'func (x *Seen) E() {}'], ['7 doc', '11 doc']);
  is('A.java', ['/** A. */', '// note standards-ok: kept between for the test', '@Entity(name = "x")', 'public class A {', '  @Override public String b() { return ""; }', '  public static<T> Map<String, List<T>> c(T d) { return null; }', '  public int e = f();', '}'], ['6 doc']);
  is('A.cs', ['public class A { }', 'public class B : A', '{', '    public override string C() => "";', '    public static A operator +(A a, A b) => a;', '    public async Task<(int, int)> D<T>(T x) => default;', '    public Func<A<B>, Func<C<D<E<string>>>?>?> F(int x) => null;', '}'], ['1 doc', '2 doc', '6 doc', '7 doc']);
  is('a.py', ['"""M."""', 'def a(x): return x', 'def b():', '    """', '    """', 'class C(Protocol):', '    """C."""', '    def d(self) -> int:', '        ...'], ['2 doc', '3 doc']);
  is('a.rs', ['#[doc(hidden)]', 'pub fn a() {}', 'pub(crate) fn b() {}', 'pub async unsafe fn c() {}'], ['4 doc']);
});

test('odd input is read quickly', () => {
  const start = Date.now();
  for (const [file, text] of [['a.ts', 'export const a: ' + '<'.repeat(4000)], ['a.ts', 'export const a = <' + 'A<B,'.repeat(2000)], ['a.cs', 'public ' + 'T<(a, b'.repeat(2000)], ['A.java', 'public static '.repeat(3000)],
    ['a.ts', 'export const a = (' + '(a, '.repeat(3000)], ['a.php', "catch (".repeat(3000)], ['a.py', 'except ('.repeat(3000)], ['a.js', '`${'.repeat(3000)]]) judge(file, text, new Set([1]));
  assert.ok(Date.now() - start < 3000, `${Date.now() - start} ms`);
});
