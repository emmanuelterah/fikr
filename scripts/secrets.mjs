// Finds passwords, keys and private files before they are committed. "Sure" means the format can be nothing else, and the
// commit is refused. "Likely" ones, and all of them in tests, may be cleared with the not-secret command and a reason, which the user sees.
// Add the formats of services you use here.
import { TESTS } from './risk.mjs';

const word = (prefix, rest) => new RegExp(`(?<![A-Za-z0-9])${prefix}${rest}`);
const SURE = [
  ['a private key', /\bAGE-SECRET-KEY-1[0-9A-Z]{50,}|^PuTTY-User-Key-File-\d/],
  ['a GitHub token', word('gh[pousr]_', '[A-Za-z0-9]{36,}')], ['a GitHub token', word('github_pat_', '\\w{40,}')],
  ['a GitLab token', word('gl(pat|dt|rt|ptt|cbt|ft|agent|soat|imt|oas|ffct)-', '[\\w-]{20,}')],
  ['an OpenAI key', word('sk-(proj|svcacct|admin|None)-', '[\\w-]{20,}')], ['an OpenAI key', word('sk-', '[A-Za-z0-9]{20}T3BlbkFJ[A-Za-z0-9]{20}')],
  ['an Anthropic key', word('sk-ant-', '[\\w-]{20,}')], ['an OpenRouter key', word('sk-or-(v1-)?', '[0-9a-f]{32,}')], ['a Groq key', word('gsk_', '[A-Za-z0-9]{40,}')],
  ['a Hugging Face token', word('(hf|api_org)_', '[A-Za-z0-9]{34}(?![A-Za-z0-9_])')], ['a Replicate token', word('r8_', '[A-Za-z0-9]{37}(?![A-Za-z0-9_])')], ['an xAI key', word('xai-', '[A-Za-z0-9]{60,}')], ['a Perplexity key', word('pplx-', '[A-Za-z0-9]{40,}')],
  ['an AWS access key', word('(AKIA|ASIA|ABIA|ACCA)', '[0-9A-Z]{16}(?![0-9A-Z])')], ['an AWS secret key', /aws.{0,20}secret.{0,20}["'\s:=>]+[A-Za-z0-9/+]{40}(?![A-Za-z0-9/+=])/i],
  ['an Azure storage key', /AccountKey=[A-Za-z0-9+/]{80,}={0,2}/], ['an Azure client secret', /(?<![\w~.-])[\w~.-]{3}8Q~[\w~.-]{31,}/],
  ['a Google client secret', word('GOCSPX-', '[\\w-]{24,}')], ['a Google access token', word('ya29\\.', '[\\w-]{40,}')],
  ['a Stripe or Paystack live key', word('[sr]k_(live|prod)_', '[0-9A-Za-z]{16,}')], ['a webhook signing secret', word('whsec_', '[A-Za-z0-9+/=]{24,}')], ['a Square token', word('(sq0(atp|csp)-|EAAA)', '[\\w-]{22,}(?=["\'\\s]|$)')],
  ['a Flutterwave live key', word('FLWSECK-', '[0-9a-zA-Z]{12,}')], ["an Africa's Talking key", word('atsk_', '[0-9a-f]{40,}')],
  ['a Slack token', word('xox[abeoprs]-', '[\\w-]{20,}')], ['a Slack token', word('xapp-\\d-', '[\\w-]{30,}')], ['a Slack webhook address', /hooks\.slack\.com\/(services|workflows|triggers)\/[A-Z0-9]{6,}\/[A-Z0-9]{6,}\/\w{16,}/],
  ['a Discord webhook address', /discord(app)?\.com\/api\/webhooks\/\d{15,}\/[\w-]{50,}/], ['a Telegram bot token', /(?<![\w-])\d{8,10}:AA[\w-]{32,34}(?![\w-])/],
  ['a SendGrid key', word('SG\\.', '[\\w-]{16,}\\.[\\w-]{32,}')], ['a Brevo key', word('xkeysib-', '[0-9a-f]{64}-\\w{8,}')], ['a Mailgun key', word('key-', '[0-9a-f]{32}(?![0-9a-f])')], ['a Mailchimp key', /(?<![0-9a-f])[0-9a-f]{32}-us\d{1,2}(?!\w)/],
  ['a Resend key', word('re_', '[A-Za-z0-9]{8}_[A-Za-z0-9]{20,}')], ['an npm token', word('npm_', '[A-Za-z0-9]{36}(?![A-Za-z0-9_])')],
  ['a PyPI token', word('pypi-', 'AgE[\\w-]{50,}')], ['a RubyGems key', word('rubygems_', '[0-9a-f]{48}')], ['a Docker token', word('dckr_(pat|oat)_', '[\\w-]{20,}')], ['a NuGet key', word('oy2', '[a-z0-9]{43}(?![a-z0-9])')],
  ['a DigitalOcean token', word('do[opr]_v1_', '[0-9a-f]{64}')], ['a Supabase secret key', word('(sbp_|sb_secret_)', '\\w{20,}')], ['a PlanetScale token', word('pscale_(tkn|pw|oauth)_', '[\\w=.-]{30,}')], ['a Neon password', word('npg_', '[A-Za-z0-9]{10,}')],
  ['a Databricks token', word('dapi', '[0-9a-f]{32}(?![0-9a-f])')], ['a Vault token', word('hv[sbr]\\.', '[\\w-]{24,}')], ['a Terraform token', /(?<!\w)\w{14}\.atlasv1\.[\w-]{60,}/], ['a Fly token', /\bfm[12][ar]?_[A-Za-z0-9+/]{60,}/],
  ['a Netlify token', word('nf[pcoub]_', '[A-Za-z0-9]{36,}')], ['a Vercel token', word('vc[pkras]_', '[A-Za-z0-9]{24,}')], ['a Linear key', word('lin_(api|oauth)_', '[A-Za-z0-9]{40,}')], ['a Notion token', word('ntn_', '[A-Za-z0-9]{40,}')], ['a Shopify token', word('shp(at|ca|pa|ss)_', '[0-9a-fA-F]{32}')],
  ['a Figma token', word('fig[dou]_', '[\\w-]{36,}')], ['a Sentry token', word('sntry[su]_', '[\\w+/=]{40,}')], ['a Postman key', word('PMAK-', '[0-9a-f]{24}-[0-9a-f]{34}')], ['a Grafana token', word('gl(sa|c)_', '[A-Za-z0-9+/_=]{32,}')], ['a New Relic key', word('NRAK-', '[A-Z0-9]{27}')],
  ['a Doppler token', word('dp\\.(pt|st|ct|sa|scim|audit)\\.', '[\\w.-]{40,}')], ['a PostHog key', word('ph[xs]_', '[A-Za-z0-9]{40,}')],
];
/** Formats that are often harmless: keys for tests, and keys that end up in the browser anyway. */
const LIKELY = [['a test key', word('([sr]k_test_|FLWSECK_TEST-)', '[0-9A-Za-z]{16,}')], ['a Google API key', word('AIza', '[\\w-]{35}(?![\\w-])')]];

/** Text that only shows where a secret goes. */
const FILLER = /EXAMPLE|x{6,}|\*{3,}|\.{3}|0{7,}|123456|abc-?123|abcdefgh|(^|[^A-Za-z0-9])(your|fake|dummy|sample|placeholder|redacted|insert|replace|change)([^A-Za-z0-9]|$)/i;
const WEAK = /^(user(name)?|pass(word|wd)?|pw|pwd|postgres(ql)?|mysql|mongo|redis|root|admin|test(ing)?|secret|example|guest|default|change_?-?me|changeit|dev(elopment)?|local|docker|none|null|undefined|true|false|string|token|todo|tbd|hunter2|[x*.\-_]+|%.*|:.*)\d{0,4}!?$/i;
/** Keys that are made to be shared, and values that are encrypted already. */
const PUBLIC = /^(pk_|sb_publishable_|phc_|pub[-_]|encrypted:|eyJ)/;
const DOCS = /\.(md|mdx|markdown|rst|adoc)$/i;
const NAME = /(secret|passw(or)?d|passwd|pwd|passphrase|passkey|credentials?|tokens?|api_?-?key|access_?-?key|private_?-?key|(encryption|signing|master|auth|license|service|account|consumer|app)_?-?key|jwt|_key|-key|[a-z]Key|_pass|_salt)$/i;
const PASSWORD = /(passw(or)?d|passwd|pwd|passphrase|_pass)$/i;
const SETTINGS = /(^|\/)(\.env[^/]*|[^/]*\.(env|ya?ml|properties|ini|cfg|conf|toml|txt|sh|bash|zsh|tfvars|npmrc|envrc)|Dockerfile[^/]*|\.npmrc|\.envrc)$|\.env\.[^/]+$/i;
const NO_GUESSING = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|composer\.lock|Gemfile\.lock|Cargo\.lock|poetry\.lock|uv\.lock|go\.sum|bun\.lock)$|\.(map|svg|snap|lock)$|\.min\.[a-z]+$/i;

const entropy = (v) => { const n = {}; for (const c of v) n[c] = (n[c] || 0) + 1; return -Object.values(n).reduce((sum, k) => sum + (k / v.length) * Math.log2(k / v.length), 0); };
/** Letters only: random ones have single small letters and pairs of capitals all over, words in camelCase hardly any. */
const jumbled = (v, least) => (v.match(/(?<![a-z])[a-z](?![a-z])|[A-Z]{2,}/g) || []).length >= least;
/** Whether a value looks made up by a machine or chosen as a password, and not like a name, path, word or reference. */
function looksSecret(value, isPassword) {
  if (/[^!-~]/.test(value) || FILLER.test(value) || WEAK.test(value) || PUBLIC.test(value) || /[(){}<>[\]\s,]|\$[A-Za-z_({]|^\$|^@|:\/\//.test(value)) return false;
  if (/^[A-Za-z]{14,}$/.test(value)) return jumbled(value, isPassword ? 2 : 3);
  if (/^[A-Za-z]+([._:/-][A-Za-z]*\d{0,2})*$/.test(value) || /^0x[0-9a-fA-F]{40}$/.test(value)) return false;
  // Names of variables and settings: a.b2, SOME_NAME_2, some_name_64.
  if (/^[a-z]\w{0,24}(\.[a-z]\w{0,24})+$/i.test(value) || /^([A-Z0-9]{1,12}(_[A-Z0-9]{1,12})+|[a-z0-9]{1,12}(_[a-z0-9]{1,12})+)$/.test(value)) return false;
  if (!/\d/.test(value) || !/[A-Za-z]/.test(value)) return false;
  if (!isPassword) return value.length >= 16 && entropy(value) >= 3.1;
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((k) => k.test(value)).length;
  return (kinds >= 3 ? value.length >= 8 : value.length >= 12) && entropy(value) >= 2.5 && !/password|(^|[-_])test/i.test(value);
}

/** The claims of a signed token, or null when it is not one. */
function claims(token) {
  try { return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')); } catch { return null; }
}

/** Finds secrets in one added line. `next` is the line after it. Returns {what, sure, value} for each. */
export function scanLine(file, text, next = '') {
  const isTest = TESTS.test(file);
  const isDocs = DOCS.test(file);
  const found = [];
  const add = (what, sure, value) => { if (!found.some((f) => f.value.includes(value) || value.includes(f.value))) found.push({ what, sure: sure && !isTest, value }); };
  for (const [list, sure] of [[SURE, true], [LIKELY, false]]) {
    for (const [what, re] of list) { const m = text.match(re); if (m && !FILLER.test(m[0])) add(what, sure, m[0]); }
  }
  // The first line alone is only a mention. Tests often hold a key that was made for them.
  const key = text.match(/-----BEGIN (?!PUBLIC)[A-Z0-9 ]*PRIVATE KEY( BLOCK)?-----(.*)/);
  if (key && (/^(\\r|\\n|["'\s])*[A-Za-z0-9+/]{40,}/.test(key[2]) || /^[\s"'+]*([A-Za-z0-9+/=]{40,}|Proc-Type:|Version:)/.test(next))) add('a private key', true, key[0].slice(0, 40));
  const registry = text.match(/:_(?:authToken|password|auth)\s*=\s*["']?([^\s"'$]{12,})/)?.[1];
  if (registry && /\d/.test(registry) && !FILLER.test(registry)) add('a registry password', true, registry);
  for (const [token] of text.matchAll(/\beyJ[\w-]{10,}\.ey[\w-]{10,}\.[\w-]{20,}/g)) {
    const about = claims(token);
    if (about?.iss === 'supabase-demo') continue;
    if (about?.role === 'service_role') add('a Supabase service key, which skips every access rule', true, token);
    else if (about && about.role !== 'anon' && about.sub !== '1234567890' && !isTest && !isDocs) add('a signed token (JWT)', false, token);
  }
  if (isTest || NO_GUESSING.test(file) || text.length > 2000) return found;
  for (const [, user, password, host] of text.matchAll(/\b[a-z][a-z0-9+.-]*:\/\/([^\s:/@"'`<>{}$]*):([^\s/@"'`<>{}$]{3,})@([^\s/"'`:?]+)/gi)) {
    if (password !== user && !WEAK.test(password) && !FILLER.test(password) && !/password|^\[.*\]$/i.test(password) && (!isDocs || looksSecret(password, true)) && !/^(localhost|127\.|0\.0\.0\.0|host\.docker\.internal|(.*\.)?example\.)/i.test(host)) add('an address with a password in it', false, password);
  }
  for (const [, value] of text.matchAll(/\bBearer\s+([\w.~+/-]{20,}=*)/g)) if (looksSecret(value)) add('an access token', false, value);
  const pairs = [...text.matchAll(/([\w.-]+)["'`]?\s*(?::=|=>|[:=,])\s*(["'`])([^"'`\s]{8,})\2/g)].map(([, name, , value]) => [name, value]);
  const plain = SETTINGS.test(file) && text.match(/^\s*(?:export\s+|ENV\s+|-\s+)?([\w.-]+)\s*[:=]\s*([^\s"'`#;,]{8,})\s*$/);
  if (plain) pairs.push([plain[1], plain[2]]);
  for (const [name, value] of pairs) {
    if (isDocs && PASSWORD.test(name)) continue;
    if (NAME.test(name) && looksSecret(value, PASSWORD.test(name))) add(PASSWORD.test(name) ? 'a password' : 'a key or token', false, value);
  }
  return found;
}

const EXAMPLE = /(^|[._-])(example|sample|template|dist|tpl)([._-]|$)/i;
const FILES = [
  ['an environment file', true, /(^|\/)(\.env|\.env\.(?!(test|ci|defaults?|development|staging)$)[^/]+|[^/.]+\.env)$/i],
  ['an environment file', false, /(^|\/)(\.env\.[^/]+|\.envrc)$/i],
  ['a private key or key store', true, /\.(key|p8|p12|pfx|jks|ppk|kdbx?|ovpn)$|(^|\/)(?!debug\.)[^/]*\.keystore$|(^|\/)id_(rsa|dsa|ecdsa|ed25519)$/i],
  ['a certificate or key', false, /\.(pem|keystore|asc)$/i],
  ['a file with credentials', true, /(^|\/)(credentials(\.json|\.csv)?|client_secret[^/]*\.json|[^/]*service[-_]?account[^/]*\.json|[^/]*firebase-adminsdk[^/]*\.json|\.netrc|_netrc|\.pgpass|\.git-credentials|\.pypirc|\.htpasswd|\.dockercfg|kubeconfig|\.kube\/config|\.docker\/config\.json)$|\.tfstate(\.backup)?$/i],
  ['a file with secrets', false, /(^|\/)secrets?\.(json|ya?ml|toml|ini|txt)$|\.tfvars(\.json)?$/i],
  ['a database or a copy of one', false, /\.(sqlite3?|db|mdb|dump|bak|rdb)$|(^|\/)[^/]*(dump|backup)[^/]*\.sql(\.gz)?$/i],
];
const FOLDER = /(^|\/)(node_modules|\.venv|venv|__pycache__)\//;

/** Judges a new file by its name. Returns {what, sure} or null. */
export function scanPath(file) {
  if (FOLDER.test(file)) return { what: 'part of a dependency or cache folder (add it to .gitignore)', sure: true };
  if (EXAMPLE.test(file.split('/').pop())) return null;
  const hit = FILES.find(([, , re]) => re.test(file));
  return hit ? { what: hit[0], sure: hit[1] && !TESTS.test(file) } : null;
}

/** Describes a secret without giving it away: the format's own prefix, and how long it is. */
export const hint = ({ value, sure }) => `${sure ? `starts with ${value.slice(0, 4)}, ` : ''}${value.length} characters`;
