// Decides from the finished diff whether a change needs the CISO, whatever the plan said. When in doubt, it says yes:
// a file counts as safe only when its kind is known to be, and source code only when no changed line touches anything below.
// Add patterns that matter in your projects here.
import { PLAIN, hidden, isReadable, uncovered, unpadded } from './diff.mjs';
import { read } from './lexer.mjs';
import { langOf } from './standards.mjs';

/** Files that cannot do harm by themselves. Every other file that is not source code calls the CISO. */
const HARMLESS = [
  /\.(md|markdown|txt|rst|adoc|css|scss|sass|less|styl|png|jpe?g|gif|webp|avif|ico|bmp|mp4|webm|mp3|webmanifest|woff2?|ttf|otf|eot|snap|po|pot|arb|strings|ftl|xliff)$/i,
  /(^|\/)(LICENSE|LICENCE|CHANGELOG|NOTICE|AUTHORS|CONTRIBUTORS)[^/]*$/i,
  /(^|\/)(locales?|i18n|l10n|lang|languages|translations|messages)\/.*\.(json|ya?ml|properties)$/i,
  /(^|\/)(\.gitignore|\.gitattributes|\.editorconfig|\.prettierignore|\.prettierrc[^/]*|\.nvmrc)$/i,
  /(^|\/)\.github\/(ISSUE_TEMPLATE|PULL_REQUEST_TEMPLATE|FUNDING)/i,
  /(^|\/)(docs?|documentation)\/.*(\.(json|csv)|(openapi|swagger)[^/]*\.ya?ml)$/i,
  /\.stories\.[a-z]+$/i,
];
/** Tests, whose text is full of words like "password". A folder deep inside the source that is only named so does not count. */
export const TESTS = /[._-](test|spec)\.[^/]+$|(^|\/)(test_[^/]+|tests|conftest)\.py$|(^|\/)(__tests__|__mocks__|e2e|fixtures)\/|(^|\/)src\/test\/|^(tests?|specs?)\/|^(packages|apps|services|libs|crates|modules|plugins)\/[^/]+\/(tests?|specs?)\//i;
/** Pages and templates: their text is harmless, their tags and expressions are judged. */
const MARKUP = /\.(html?|xhtml|svg|mdx|astro|erb|ejs|hbs|handlebars|mustache|njk|twig|jinja2?|j2|liquid|haml|slim|pug|cshtml|razor|jsp|tmpl|gohtml|blade\.php)$/i;

const PATHS = [
  ['dependencies', /(^|\/)(package(-lock)?\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|requirements[^/]*\.txt|pyproject\.toml|poetry\.lock|uv\.lock|Pipfile(\.lock)?|go\.(mod|sum)|Cargo\.(toml|lock)|composer\.(json|lock)|Gemfile(\.lock)?|pom\.xml|build\.gradle(\.kts)?|pubspec\.(yaml|lock)|[^/]+\.csproj)$/i],
  ['instructions for an AI model', /(^|\/)([\w-]*[-_])?prompts?(\/|\.[a-z]+$)/i],
  ['configuration or deployment', /(^|\/)(Dockerfile[^/]*|docker-compose[^/]*|CMakeLists\.txt|\.github\/|\.gitlab-ci|\.env|nginx|[^/]*\.config\.[a-z]+$|settings\.py$)/i],
  ['login, access or payment code', /auth(?!or(?!i))|log-?in|sign-?(in|up)|session|password|permission|polic(y|ies)|rbac|\bacl\b|middleware|admin|payment|checkout|billing|webhook|upload|crypto|secret|token/i],
  ['a safeguard', /saniti[sz]|escap(e|ing)|ssrf|xss|csrf|guards?(\/|\.)|protect|validat|rate-?_?limit|throttl|captcha|firewall|(allow|block|deny|black|white)-?_?list/i],
  ['database structure', /(^|\/)(migrations?|prisma|schema)(\/|\.)|\.sql$/i],
  ['an entry point', /(^|\/)(api|routes?|controllers?|endpoints?|handlers?)(\/|\.)|(^|\/)views(\.py|\/[^/]+\.py)$/i],
];

/** Each reason with patterns for code without text contents, and for lines that still have them. */
const LINES = [
  ['identity, access or secrets', /passw(or)?d|passwd|secret|api[_-]?key|credential|\btokens?\b|[a-z]Token\b|\bjwt\b|cookie|\bsession|csrf|\bcors\b|authori[sz]|authentic|permission|is_?admin|\broles?\b(?!=["{])|bcrypt|argon2|crypto|cipher|encrypt|decrypt/i,
    /["'](authorization|x-api-key|(set-)?cookie|access-control-[\w-]+|content-security-policy)["']/i],
  ['a safeguard', /saniti[sz]|purify|\b(un)?escape\w*\(|ssrf|\bxss|(allow|block|deny|black|white)_?list|\b(is_?)?(un)?trusted|(blocked|allowed|forbidden|trusted|denied|private|internal)_?\w{0,20}(host|origin|src|url|domain|ip|tag|attr|type|ext|path|user)(names?|s|es|ension|ensions|ibutes?|_?\w{0,20}patterns?)?\b|rate_?limit|throttl(e|ing)|captcha|\bvalidat(e|or|ion)\w*\(|\b(is_?)?safe_?(url|html|path|redirect|host)|\bsandbox\b/i,
    /["']iframe["']/i],
  ['settings from the environment', /\bprocess\.env\b|import\.meta\.env|\bos\.environ|\bgetenv\b|\bos\.Getenv|\benv::var|\bENV\[|\bGetEnvironmentVariable/i],
  ['user input', /\breq(uest)?\.(body|query|params|headers|cookies|form|args|json|files|data|GET|POST|url|nextUrl)\b|\bparams\s*[[.]|\bctx\.(req|request|query|params|body)\b|\bc\.(Param|Query|PostForm|FormFile|Bind\w*|ShouldBind\w*)\(|\$request\b|formData\b|searchParams|\buse(Params|SearchParams|RouteLoaderData|ActionData|LoaderData)\(|\$_(GET|POST|REQUEST|FILES|COOKIE|SERVER)|\b(window\.|document\.)?location\.(hash|search|href|pathname)\b|\bdocument\.(referrer|URL)\b|process\.argv|\bsys\.argv|\bos\.Args|\benv::args|\binput\(|\bstdin\b|localStorage|sessionStorage|postMessage|FileReader|\b(getParameter|getHeader|getQueryString|FormValue|PostFormValue|PathValue)\(|\.URL\.Query\(|@(PathVariable|RequestParam|RequestBody|RequestHeader|RequestPart|ModelAttribute|CookieValue|QueryParam|PathParam|FormParam|Body|Param|Query)\b|\[From(Body|Query|Route|Form|Header)\b|<(input|form|textarea|select)\b/i,
    /addEventListener\(\s*["']message["']/i],
  ['an entry point', /\b(app|router|routes?|server|fastify|api|bp|blueprint|mux|group|r|e)\.(get|post|put|patch|delete|all|route|handle|handlefunc|websocket)\(|@(\w+\.)?(route|get|post|put|patch|delete|websocket|api_view|action|(Get|Post|Put|Patch|Delete|Request)Mapping|Controller|RestController|WebServlet|Path)\b\s*\(|\bHandleFunc\(|\bRoute::|\.Map(Get|Post|Put|Patch|Delete|Hub|Controllers)\(|\[Http(Get|Post|Put|Patch|Delete)\b|\[Route\b|\bRouter::|\bexport\s+(async\s+)?(function|const)\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|loader|action|getServerSideProps|middleware)\b|^\s*(resources?|namespace|get|post|put|patch|delete)\s+[:]|\b(re_)?path\(|\bcreateServerFn\b|\bpublicProcedure\b|\bprotectedProcedure\b/i,
    /^\s*["']use server["']|^\s*(get|post|put|patch|delete|match)\s+["']\//i],
  ['a database', /\b(prisma|supabase|mongoose|mongo\w*|knex|sequelize|drizzle|firestore|redis|dynamo\w*|sqlalchemy|sqlx|entityManager|\w*[Rr]epository|_?dbContext|_context|cursor|cur|\w*[Dd]b|DB)(\.|::|->|!?\()|\.objects\b|\.(findMany|findUnique\w*|findFirst\w*|findOne\w*|findBy\w*|findAll|insertOne|insertMany|updateOne|updateMany|deleteOne|deleteMany|deleteBy\w*|createMany|bulkCreate|bulk_create|upsert|aggregate|query\w*|raw|execute\w*|exec|prepare|createQueryBuilder|getRepository|where|whereRaw|find_by\w*|(update|delete|insert|upsert)_all|destroy(_all)?|save!|filter_by|order_by|SaveChanges\w*|FromSql\w*|FindAsync)!?\(|\.(destroy|save!)|\b(setDoc|addDoc|getDocs?|updateDoc|deleteDoc|runTransaction)\(|\$(query|execute)Raw|\b[A-Z]\w*(::|\.)(find|find_by|where|create|destroy|all|first)\b[!(]?/,
    /\b(SELECT\b.{1,300}\bFROM|INSERT\s+INTO|UPDATE\b.{1,300}\bSET|DELETE\s+FROM|(DROP|ALTER|CREATE)\s+TABLE)\b|\bselect\s+(\*|[\w.,\s]{1,300})\s+from\s+\w+\s*(where|join|limit|order|["'`;]|$)|\b(insert\s+into|delete\s+from)\s+\w+/],
  ['running code or commands', /\beval\(|new Function\(|\bFunction\(|child_process|\bexec\w*\(|\bexec\.Command|\bspawn\w*\(|\bexeca\b|subprocess|\bos\.(system|popen)|(?<![.\w])(system|passthru|shell_exec|popen|proc_open|pcntl_exec)\s*\(|shell\s*=\s*True|\bCommand::new|\bProcess(Builder)?(\.|\()|ProcessStartInfo|getRuntime\(|Runtime\.exec|\bvm\.|\bimport_module\(|__import__|\b(public_)?send\(|\b(instance|class|module)_eval|constantize|\b(include|require)(_once)?\b\s*\(?\s*\$|Deno\.(run|Command)|Bun\.spawn|setTimeout\(\s*["'`]/i,
    /["'](node:)?(child_process|vm|worker_threads)["']/],
  ['reading data that can carry code', /pickle|yaml\.(load|unsafe_load)|\bunserialize|deseriali[sz]e|ObjectInputStream|readObject\(|BinaryFormatter|\bMarshal\.load|\betree\b|DOMParser|DocumentBuilder|SAXParser|XmlReader|XmlDocument|\bnew RegExp\(\s*[A-Za-z_$]|\bre\.(compile|match|search|sub)\(\s*[a-z_]\w*\s*[,)+]/i],
  ['raw HTML', /innerHTML|outerHTML|dangerouslySetInnerHTML|v-html|insertAdjacentHTML|document\.write|\|\s*safe\b|mark_safe|\bMarkup\(|\{!!|\{\{\{|<%-|\{@html|html_safe|(?<![.\w])raw\(|Html\.Raw|bypassSecurityTrust|srcdoc|autoescape|template\.(HTML|JS|URL)\(|th:utext|<(script|iframe|object|embed|base|foreignObject)\b|\son[a-z]+=["']/i,
    /javascript:/i],
  ['where a link or redirect leads', /\bredirect\w*\(|\bsendRedirect|RedirectResponse|\bwindow\.open\(|\blocation\s*=(?!=)|\blocation\.(assign|replace)\(|\b(router|navigate|history)\.?(push|replace)?\(\s*[a-z_$][\w$]*\s*[,)]|\b(href|src|action|formAction)=\{(?!\s*["'`])/i],
  ['files on disk', /\b(readFile|writeFile|appendFile|unlink|rmSync|createReadStream|createWriteStream|send_?File)|\bfs\.|\bopen\(|shutil\.|\bos\.(remove|Open|Create|ReadFile|WriteFile|Remove|rename|path)|\bioutil\.|\bFile\.(open|read|write|delete|join|new|ReadAll\w*|WriteAll\w*|Open\w*)|\bnew File\(|\bFiles\.|FileInputStream|FileOutputStream|\bfile_(get|put)_contents|\bfopen\(|move_uploaded_file|\bfs::|\bFile::|\bPath\(|\.(read|write)_(text|bytes)\(|zipfile|tarfile|extractall|\bmulter\b|formidable|FileResponse/i],
  ['an outside service', /\bfetch\(|axios|XMLHttpRequest|WebSocket|EventSource|\bhttps?\.(get|post|request|NewRequest\w*|Client|Post\w*)\b|\brequests\.\w+\(|urllib|urlopen|httpx|aiohttp|\bHttpClient|RestTemplate|WebClient|OkHttp|\bnet\.(Dial|connect)|\breqwest\b|\bureq\b|\bcurl_|Guzzle|Faraday|Net::HTTP|\bgot\(|\bky\.|\$fetch|\buse(SWR|Mutation|Query|InfiniteQuery)\(|\btrpc\b|\bgrpc\b|\bboto3\b|(Put|Get|Delete)ObjectCommand|S3Client|URLSession|sendMail|\bsmtp|nodemailer|twilio|\bpublish\(|\bInsecureSkipVerify|rejectUnauthorized|verify\s*=\s*False|CURLOPT_SSL/i],
  ['an AI model', /openai|anthropic|chat\.completions|messages\.create|generate(Text|Object|Content)\(|stream(Text|Object)\(|langchain|LLMChain|\bllm\b|system_?prompt|\bprompt\s*[:=]/i],
  ['codes that must not be guessed', /(Math\.random|\brandom\.(random|randint|choices?|randrange)|\bmt_rand|\brand(\.Int\w*)?\().{0,200}(code|otp|pin|id|key|slug|nonce|salt|toString|chars|digits|slice|substr)|(code|otp|pin|key|nonce|salt)\w{0,40}\s*:?=.{0,200}(Math\.random|\brandom\.|\brand\()|\bmd5\b|\bsha1\b|hashlib|createHash/i],
  ['payments', /payment|stripe|paypal|m-?pesa|daraja|flutterwave|paystack|checkout|refund|\bcard_?number/i],
  ['personal data', /\bemails?\b|phone_?number|date_?of_?birth|national_?id|\bssn\b|passport/i],
  ['work that waits on something outside the code', /\bawait\b|\.await\b/],
];

/** Reasons that go by words. A page of documentation may talk about these without doing anything. */
const WORDS = ['identity, access or secrets', 'a safeguard', 'payments', 'personal data'];

/** Text between tags, which a page only shows. */
const shown = (line) => line.replace(/>[^<>{}();=&|]*(?=<|$)/g, '>').replace(/^[^<>{}();=]*(?=<\/)/, '');
/** The tags and expressions of a line in a page or template, with the quoted parts still in them. */
const tags = (line) => (line.match(/<[^>]*>?|\{\{.{0,300}?\}\}|\{%.{0,300}?%\}|\{!!.{0,300}?!!\}|\{@?[^{}]*\}|@\w[\w.]*\(.*|^\s*[-=]\s*\w.*/g) || []).join(' ');
const PRINTS = /<%|\{\{|\{%|\{!!|\$\{|^\s*[-=]\s*\w|@(Model|Html)\b/;

/** Longer than anyone writes by hand. Such a line is generated, and is not read but reported. */
const TOO_LONG = 50000;
/** Cuts a long line into pieces that can be searched quickly. */
const pieces = (line) => {
  const longest = Math.max(line.text.length, line.code?.length || 0);
  return longest <= 4000 ? [line] : Array.from({ length: Math.ceil(longest / 4000) }, (_, i) => ({ ...line, text: line.text.slice(i * 4000, (i + 1) * 4000), code: line.code?.slice(i * 4000, (i + 1) * 4000) }));
};

/**
 * `files` are paths in the diff; `lines` are {file, text, code} for every added or removed line, and `dark` the files that
 * cannot be read. Returns reasons, empty if none.
 */
export function exposure(files, lines, dark = []) {
  const found = new Map();
  const add = (what, file) => { if (!found.has(what)) found.set(what, file); };
  const [dependencies, prompts] = PATHS;
  const safe = new Set();
  const changed = new Set(lines.filter((l) => l.text.trim()).map((l) => l.file));
  for (const file of files) {
    // requirements.txt is a dependency list and prompts/reply.md is a program, not prose.
    if (dependencies[1].test(file)) { add(dependencies[0], file); continue; }
    if (TESTS.test(file)) { safe.add(file); continue; }
    if (prompts[1].test(file)) { add(prompts[0], file); continue; }
    if (HARMLESS.some((re) => re.test(file)) && !/(^|\/)CMakeLists\.txt$/.test(file)) { safe.add(file); continue; }
    const markup = MARKUP.test(file);
    // No line of it is known, which must not look like a change of no importance.
    if (dark.includes(file) && isReadable(file)) { add('code or settings that cannot be read as text', file); continue; }
    // Only comments, blank lines or indentation changed.
    if ((langOf(file) || markup) && !changed.has(file)) { safe.add(file); continue; }
    let known = Boolean(langOf(file)) || markup;
    for (const [what, re] of markup ? [] : PATHS) if (re.test(file)) { add(what, file); known = true; }
    if (!known) add('settings, data or code that the script cannot judge', file);
  }
  for (const { file, text, code = text } of lines.flatMap((l) => (l.text.length > TOO_LONG ? [l] : pieces(l)))) {
    if (safe.has(file)) continue;
    if (text.length > TOO_LONG) { add('a line too long to judge, as in generated code', file); continue; }
    const markup = MARKUP.test(file);
    const full = markup ? tags(text) : text;
    const bare = markup ? full.replace(/"[^"]*"|'[^']*'/g, '""') : code;
    const talk = /\.mdx$/i.test(file) ? WORDS : [];
    for (const [what, inCode, inText] of LINES) if (!found.has(what) && !talk.includes(what) && (inCode.test(bare) || inText?.test(full))) add(what, file);
    if (markup && !/\.(mdx|astro|svg)$/i.test(file) && PRINTS.test(text)) add('values printed into a page', file);
  }
  return [...found].map(([what, file]) => `${what} (${file})`);
}

/** Languages in which indentation is part of the meaning. In the others, a line that only moved sideways did not change. */
const INDENTED = ['*.py', '*.pyi', '*.haml', '*.slim', '*.pug', '*.coffee', '*.yml', '*.yaml'];

/** Blanks the code samples of an MDX page, which it only shows. */
function samples(rows) {
  let fence = false;
  return rows.map((l) => { if (/^\s*(```|~~~)/.test(l)) { fence = !fence; return ''; } return fence ? '' : l.replace(/`[^`]*`/g, ''); });
}

/** Reads what changed between two commits: the files, those that cannot be read, and each added or removed line with and without its text contents. */
export function readChange(git, from, to) {
  const diff = ['-c', 'core.quotePath=false', 'diff', ...PLAIN, '--src-prefix=a/', '--dst-prefix=b/'];
  const files = git([...diff, '--name-only', '-z', from, to]).split('\0').filter(Boolean);
  const { text: covered, dark } = hidden(git, [from, to]);
  const lines = [];
  // The whole file comes along, because only then is it clear what is a comment or a text.
  const parts = [['-w', from, to, '--', '.', ...INDENTED.map((p) => `:(exclude)${p}`)], [from, to, '--', ...INDENTED]]
    .map((rest) => unpadded(git([...diff, '-U1000000', ...rest]))).concat(uncovered(git, covered, ['-U1000000', from, to])).flatMap((text) => text.split(/^(?=diff --git )/m));
  for (const part of parts) {
    const start = part.search(/^@@/m);
    const file = part.slice(0, Math.max(start, 0)).match(/^(?:\+\+\+ "?b|--- "?a)\/(?!dev\/null)(.*?)"?\t?$/m)?.[1];
    if (!file) continue;
    const rows = part.slice(start).split('\n').filter((l) => /^[ +-]/.test(l));
    const lang = part.length < 1 << 20 ? langOf(file) : null;
    for (const side of ['+', '-']) {
      const mine = rows.filter((l) => l[0] === side || l[0] === ' ');
      if (mine.length === 0 || !mine.some((l) => l[0] === side)) continue;
      const whole = mine.map((l) => l.slice(1).replace(/\r$/, ''));
      const clean = lang && read(lang, whole.join('\n'));
      const raw = /\.mdx$/i.test(file) ? samples(whole) : whole;
      const [code, spoken] = clean ? [clean.code.split('\n'), clean.spoken.split('\n')] : [raw, raw];
      const page = lang === 'js' ? shown : (l) => l;
      mine.forEach((l, i) => { if (l[0] === side && whole[i].trim()) lines.push({ file, text: page(spoken[i] ?? ''), code: page(code[i] ?? '') }); });
    }
  }
  return { files, lines, dark };
}
