// Decides from the finished diff whether a change needs the CISO, whatever the plan said. When in doubt, it says yes.
// Add patterns that matter in your projects here.

// Files that cannot do harm by themselves, and tests, whose text is full of words like "password".
const HARMLESS = /\.(md|mdx|txt|rst|css|scss|sass|less|png|jpe?g|gif|webp|ico|woff2?|ttf|otf|snap)$|(^|\/)(LICENSE|CHANGELOG)[^/]*$|(^|\/)(tests?|__tests__|spec|specs|e2e|fixtures)\/|[._-](test|spec)\.[^/]+$|(^|\/)test_[^/]+\.py$/i;

const PATHS = [
  ['dependencies', /(^|\/)(package(-lock)?\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|requirements[^/]*\.txt|pyproject\.toml|poetry\.lock|uv\.lock|Pipfile(\.lock)?|go\.(mod|sum)|Cargo\.(toml|lock)|composer\.(json|lock)|Gemfile(\.lock)?|pom\.xml|build\.gradle(\.kts)?|pubspec\.(yaml|lock)|[^/]+\.csproj)$/i],
  ['configuration or deployment', /(^|\/)(Dockerfile[^/]*|docker-compose[^/]*|\.github\/|\.gitlab-ci|\.env|nginx|[^/]*\.config\.[a-z]+$|[^/]*\.(tf|ya?ml|toml|ini|conf|htaccess|sh|ps1|bat)$|settings\.py$)/i],
  ['login, access or payment code', /auth|log-?in|sign-?(in|up)|session|password|permission|polic(y|ies)|rbac|\bacl\b|middleware|admin|payment|checkout|billing|webhook|upload|crypto|secret|token/i],
  ['database structure', /(^|\/)(migrations?|prisma|schema)(\/|\.)|\.sql$/i],
  ['an entry point', /(^|\/)(api|routes?|controllers?|endpoints?|handlers?|views)(\/|\.)/i],
];

const LINES = [
  ['identity, access or secrets', /passw(or)?d|passwd|secret|api[_-]?key|credential|\btokens?\b|[a-z]Token\b|\bjwt\b|cookie|\bsession|csrf|\bcors\b|authori[sz]|authentic|permission|is_?admin|\broles?\b|bcrypt|argon2|crypto|cipher|encrypt|decrypt/i],
  ['user input', /\breq(uest)?\.(body|query|params|headers|cookies|form|args|json|files|data|GET|POST)\b|formData|searchParams|\$_(GET|POST|REQUEST|FILES|COOKIE)|process\.argv|sys\.argv|\binput\(|<(input|form|textarea)\b|localStorage|postMessage/i],
  ['running code or commands', /\beval\(|new Function\(|child_process|\bexec\w*\(|\bspawn\w*\(|subprocess|os\.system|shell\s*=\s*True|pickle|yaml\.load|unserialize|deseriali[sz]e/i],
  ['raw HTML', /innerHTML|outerHTML|dangerouslySetInnerHTML|v-html|insertAdjacentHTML|document\.write|\|\s*safe\b|mark_safe|\{!!/i],
  ['a database', /\b(SELECT\b.+\bFROM|INSERT\s+INTO|UPDATE\b.+\bSET|DELETE\s+FROM|DROP\s+TABLE)\b|\.(query|raw|execute)\(|\$(query|execute)Raw/i],
  ['files on disk', /\b(readFile|writeFile|appendFile|unlink|rmSync|createReadStream|createWriteStream|sendFile)|\bfs\.|\bopen\(|shutil\.|os\.remove/i],
  ['an outside service', /\bfetch\(|axios|XMLHttpRequest|WebSocket|\bhttps?\.(get|request)\(|requests\.(get|post|put|patch|delete)\(|urllib|httpx/i],
  ['payments', /payment|stripe|paypal|m-?pesa|daraja|flutterwave|paystack|checkout|refund|\bcard_?number/i],
  ['personal data', /\bemails?\b|phone_?number|date_?of_?birth|national_?id|\bssn\b|passport/i],
];

/** `files` are paths in the diff; `lines` are {file, text} for every added or removed line. Returns reasons, empty if none. */
export function exposure(files, lines) {
  const found = new Map();
  const add = (what, file) => { if (!found.has(what)) found.set(what, file); };
  for (const file of files) {
    // requirements.txt is a dependency list, not prose.
    const [dependencies] = PATHS;
    if (dependencies[1].test(file)) { add(dependencies[0], file); continue; }
    if (HARMLESS.test(file)) continue;
    for (const [what, re] of PATHS) if (re.test(file)) add(what, file);
  }
  for (const { file, text } of lines) {
    if (HARMLESS.test(file)) continue;
    for (const [what, re] of LINES) if (!found.has(what) && re.test(text)) add(what, file);
  }
  return [...found].map(([what, file]) => `${what} (${file})`);
}
