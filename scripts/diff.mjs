// Reads what a change holds, also where git shows no lines of it. Git calls a file binary when it holds a zero byte, as
// UTF-16 does, or when .gitattributes says so. The scans for secrets and for risk read lines, so to them such a file was empty.
import { langOf } from './standards.mjs';

/** Files that are meant to be read, so one that cannot be read is worth a question. */
const READABLE = /\.(json[c5]?|ya?ml|toml|ini|cfg|conf|properties|env|xml|html?|xhtml|svg|css|scss|less|mdx?|txt|csv|sql|sh|bash|zsh|ps1|psm1|bat|cmd|tf|tfvars|graphql|proto|rules|gradle|lua|swift|scala|c|h|cc|cpp|hpp|m|pl|r|ex|exs|erl|clj|hs|sol|lean)$|(^|\/)(Dockerfile|Makefile|Jenkinsfile|\.env[^/]*|\.npmrc)$/i;
/** Files that are never text. They are not opened, since a commit may bring hundreds of them. */
const MEDIA = /\.(png|jpe?g|gif|webp|avif|ico|icns|bmp|tiff?|heic|psd|mp[34]|m4[av]|mov|avi|mkv|webm|wav|ogg|flac|woff2?|ttf|otf|eot|pdf|docx?|xlsx?|pptx?|zip|gz|tgz|bz2|xz|7z|rar|jar|war|class|pyc|wasm|exe|dll|so|dylib|a|o|lib|node|glb|onnx|parquet)$/i;
export const isReadable = (file) => Boolean(langOf(file)) || READABLE.test(file);

/** More than this is not read, only reported. */
const MOST_BYTES = 20 * 1024 * 1024;
/** What every reading of a diff asks for, whatever the settings of the project or the user say. */
export const PLAIN = ['--no-renames', '--no-ext-diff', '--no-textconv', '--no-color'];
/** Takes out the zero bytes, so that UTF-16 reads like any other text. */
export const unpadded = (text) => text.replaceAll('\0', '');

/** The text of a file, in UTF-8 or UTF-16. */
export function decode(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return bytes.toString('utf16le', 2);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return Buffer.from(bytes.subarray(2, bytes.length - (bytes.length % 2))).swap16().toString('utf16le');
  return unpadded(bytes.toString('utf8'));
}

/** Whether content is text once its zero bytes are gone. In a picture or a program, far more characters are none. */
function holdsText(content) {
  const some = unpadded(content.slice(0, 1 << 17));
  return (some.match(/[\u0000-\u0008\u000e-\u001a\u001c-\u001f\ufffd]/g) || []).length <= some.length / 10;
}

/**
 * The files of a change of which git shows no lines, as {text, dark}. `text` hold text all the same, and `dark` are pictures,
 * programs and whatever else cannot be read. `git` runs git and returns its output, and `range` says which change is meant.
 */
export function hidden(git, range) {
  const names = git(['diff', '--numstat', '-z', ...PLAIN, ...range]).split('\0').filter((row) => row.startsWith('-\t-\t')).map((row) => row.slice(4));
  const out = { text: [], dark: [] };
  if (!names.length) return out;
  const fields = git(['diff', '--raw', '-z', '--no-abbrev', ...PLAIN, ...range]).split('\0');
  const sides = new Map();
  for (let i = 0; i + 1 < fields.length; i += 2) sides.set(fields[i + 1], (fields[i].match(/\b[0-9a-f]{40,64}\b/g) || []).filter((id) => !/^0+$/.test(id)));
  for (const file of names) {
    if (MEDIA.test(file)) { out.dark.push(file); continue; }
    const ids = sides.get(file) || [];
    const read = ids.length && ids.every((id) => Number(git(['cat-file', '-s', id])) <= MOST_BYTES && holdsText(git(['cat-file', 'blob', id])));
    out[read ? 'text' : 'dark'].push(file);
  }
  return out;
}

/** The diff of the files that git hides although they hold text, in as many calls as the length of a command line needs. */
export function uncovered(git, files, args) {
  let out = '';
  for (let i = 0; i < files.length; i += 50) out += `${git(['-c', 'core.quotePath=false', 'diff', '--text', ...PLAIN, '--src-prefix=a/', '--dst-prefix=b/', ...args, '--', ...files.slice(i, i + 50).map((f) => `:(literal)${f}`)])}\n`;
  return unpadded(out);
}
