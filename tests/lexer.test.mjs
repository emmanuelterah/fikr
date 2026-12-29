import test from 'node:test';
import assert from 'node:assert/strict';
import { comments } from '../scripts/lexer.mjs';

const is = (lang, lines, expected) => assert.deepEqual(comments(lang, lines.join('\n') + '\n').map((c) => c.text), expected, lang);

test('javascript: nested templates, JSX text and case labels', () => {
  is('js', ['const a = `x ${b ? `y ${ {c: 1}.c } // no` : "`"} // no`; // yes', '/* yes 2 */'], ['// yes', '/* yes 2 */']);
  is('js', ['const a = `${/* yes */ b}`;'], ['/* yes */']);
  is('js', ["const t = <p>Don't</p>; // yes", "import a from'b'; // yes 2"], ['// yes', '// yes 2']);
  is('js', ['<b a={c} /> // yes', 'const d = e / f; // yes 2', 'g(/[/"]\\//); // yes 3'], ['// yes', '// yes 2', '// yes 3']);
  is('js', ['a.replace(/>/g, "//no").replace(/\\//g, b); // yes'], ['// yes']);
  is('js', ['switch (a) { case 1:// yes', '}', '<a>https://no.example</a>'], ['// yes']);
});

test('go, rust, java, kotlin and dart: raw text, embedded code and nested comments', () => {
  is('go', ['a := `\\`', '// yes'], ['// yes']);
  is('rs', ['#![allow(x)] // yes', 'let a = r#"// no " // no"#; let b = \'"\'; /* a /* b */ c */ // yes 2'], ['// yes', '/* a /* b */ c */', '// yes 2']);
  is('java', ['var a = """', '// no "', '"""; // yes'], ['// yes']);
  is('kt', ['val a = "${b["// no"]} // no" // yes', 'val c = """\\""" // yes 2'], ['// yes', '// yes 2']);
  is('dart', ["var a = r'\\'; // yes", "var b = '${c('// no')}'; // yes 2"], ['// yes', '// yes 2']);
});

test('c#, php and ruby: verbatim text, here-documents and percent text', () => {
  is('cs', ["#region it's", 'var a = @"c:\\"; // yes', 'var b = @"say ""// no"""; // yes 2'], ['// yes', '// yes 2']);
  is('php', ['<p># no</p><?php', '$a = <<<SQL', '# no', 'SQL;', '$b = 1; // yes ?><b># no</b>'], ['// yes']);
  is('rb', ['a = <<~SQL + "#{b("# no")}" # yes', '  # no', 'SQL', 'c = %(a (b) # no) + d[/# no/] # yes 2', '=begin', 'yes 3', '=end', 'e = f ? 1 : 2 # yes 4', '__END__', '# no'],
    ['# yes', '# yes 2', '=begin\nyes 3\n=end', '# yes 4']);
});
