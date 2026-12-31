// Runs the checks of a project with no more than they need. A test is code that an agent may have written a minute ago, so
// it gets no passwords from the environment, finds no logins of command line tools, and cannot reach a git server.
// This is no sandbox: a check can still use the network and read files of the user. See the README for what adds one.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { scanLine } from './secrets.mjs';

const WINDOWS = process.platform === 'win32';

// --- which variables a check sees ------------------------------------------
/** What systems and tool chains need to run at all. Every other variable needs the user's approval. */
const NEEDED = new RegExp(`^(?:${[
  // the system
  'PATH', 'PATHEXT', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'TERM', 'COLORTERM', 'LANG', 'LANGUAGE', 'LC_\\w+', 'TZ', 'TMPDIR', 'TMP', 'TEMP', 'XDG_\\w+', 'DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY', 'CI', 'NO_COLOR', 'FORCE_COLOR', 'COLUMNS', 'LINES',
  'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'PROGRAMFILES(?:\\(X86\\))?', 'PROGRAMDATA', 'PROGRAMW6432', 'COMMONPROGRAM\\w+(?:\\(X86\\))?', 'PUBLIC', 'ALLUSERSPROFILE', 'COMPUTERNAME', 'USERNAME', 'USERDOMAIN', 'OS', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_\\w+', 'PSMODULEPATH', 'MSYSTEM', 'EXEPATH', 'DRIVERDATA', 'VS\\d+COMNTOOLS',
  // proxies and certificates
  '(?:HTTPS?|ALL|NO)_PROXY', 'SSL_CERT_(?:FILE|DIR)', 'REQUESTS_CA_BUNDLE', 'CURL_CA_BUNDLE',
  // languages and their tools
  'NODE_\\w+', 'NPM_CONFIG_\\w+', 'NVM_\\w+', 'FNM_\\w+', 'VOLTA_\\w+', 'COREPACK_\\w+', 'PNPM_\\w+', 'YARN_\\w+', 'BUN_\\w+', 'DENO_\\w+', 'ASDF_\\w+', 'MISE_\\w+', 'PLAYWRIGHT_\\w+', 'PUPPETEER_\\w+', 'CYPRESS_\\w+', 'CHROME_\\w+',
  'PYTHON\\w*', 'VIRTUAL_ENV', 'CONDA_\\w+', 'PYENV_\\w+', 'UV_\\w+', 'PIP_\\w+', 'POETRY_\\w+', 'HYPOTHESIS_\\w+', 'JAVA_\\w+', 'JDK_\\w+', 'GRADLE_\\w+', 'MAVEN_\\w+', 'M2_\\w+', 'ANDROID_\\w+', 'KOTLIN_\\w+',
  'GO(?:PATH|ROOT|BIN|FLAGS|PROXY|PRIVATE|NOSUMDB|NOSUMCHECK|SUMDB|MODCACHE|CACHE|TOOLCHAIN|ENV|OS|ARCH|WORK|TMPDIR|MAXPROCS)', 'CGO_\\w+', 'CARGO_\\w+', 'RUST\\w*', 'CC', 'CXX', 'CPP', 'AR', 'LD', 'C(?:XX|PP)?FLAGS', 'LDFLAGS', 'LD_LIBRARY_PATH', 'DYLD_\\w+', 'PKG_CONFIG_PATH', 'CMAKE_\\w+', 'MAKEFLAGS', 'INCLUDE', 'LIB', 'LIBPATH',
  'GEM_\\w+', 'BUNDLE_\\w+', 'RBENV_\\w+', 'RVM_\\w+', 'RUBY\\w*', 'DOTNET_\\w+', 'NUGET_\\w+', 'MSBUILD\\w*', 'COMPOSER_\\w+', 'PHP\\w*', 'FLUTTER_\\w+', 'DART_\\w+', 'PUB_CACHE', 'ELAN_\\w+', 'LEAN_\\w+', 'LAKE_\\w+', 'SOURCE_DATE_EPOCH',
].join('|')})$`, 'i');
/** Names that speak of something private, also where the tool chain is harmless: NODE_AUTH_TOKEN, npm_config__auth. */
const PRIVATE = /token|secret|passw|passphrase|(^|_)(pwd|pass|auth)($|_)|credential|api_?key|private_?key|access_?key|session_?key/i;
const holdsSecret = (name, value) => PRIVATE.test(name) || /:\/\/[^\s/:@]*:[^\s/@]+@/.test(value) || scanLine('settings', value).some((s) => s.sure);

/** Splits the environment into what a check sees and the names of what is held back. `approved` are the names the user allowed. */
export function visible(env, approved = []) {
  const ok = new Set(approved.map((n) => (WINDOWS ? n.toUpperCase() : n)));
  const seen = {};
  const withheld = [];
  for (const [name, value] of Object.entries(env)) {
    if (ok.has(WINDOWS ? name.toUpperCase() : name) || (NEEDED.test(name) && !holdsSecret(name, value))) seen[name] = value;
    else withheld.push(name);
  }
  return { seen, withheld };
}

/** Variables that lead command line tools to an empty folder instead of the user's logins, and keep git away from servers. */
export function noLogins(empty, env, approved = []) {
  fs.mkdirSync(empty, { recursive: true });
  const none = (name) => path.join(empty, name);
  const out = {
    AWS_SHARED_CREDENTIALS_FILE: none('aws'), AWS_CONFIG_FILE: none('aws-config'), AWS_EC2_METADATA_DISABLED: 'true', CLOUDSDK_CONFIG: none('gcloud'), AZURE_CONFIG_DIR: none('azure'),
    KUBECONFIG: none('kube'), GH_CONFIG_DIR: none('gh'), GLAB_CONFIG_DIR: none('glab'), PGPASSFILE: none('pgpass'), PGSERVICEFILE: none('pgservice'), MYSQL_TEST_LOGIN_FILE: none('mylogin'),
    GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: 'file', GCM_INTERACTIVE: 'never',
  };
  // npm keeps logins and ordinary settings in one file, so the settings stay and the logins go.
  const home = env.USERPROFILE && WINDOWS ? env.USERPROFILE : env.HOME;
  const npmrc = env.NPM_CONFIG_USERCONFIG || env.npm_config_userconfig || (home && path.join(home, '.npmrc'));
  let text = '';
  try { text = fs.readFileSync(npmrc, 'utf8'); } catch { /* the user has none */ }
  if (/_auth|_password|:(certfile|keyfile)|^\s*(key|cert)\s*=/im.test(text)) {
    out.NPM_CONFIG_USERCONFIG = none('npmrc');
    fs.writeFileSync(out.NPM_CONFIG_USERCONFIG, text.split(/\r?\n/).filter((l) => !/_auth|_password|:(certfile|keyfile)|^\s*(key|cert)\s*=/i.test(l)).join('\n'));
  }
  for (const name of approved) delete out[name];
  return out;
}

// --- running a command -------------------------------------------------------
let running = null;
/** Ends a command together with everything it started. */
function kill(child, signal = 'SIGKILL') {
  try {
    if (WINDOWS) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
    else process.kill(-child.pid, signal);
  } catch { /* it is gone already */ }
}
// The command runs in a group of its own, so it would outlive this script when the script is stopped.
for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) {
  try { process.on(signal, () => { if (running) kill(running); process.exit(code); }); } catch { /* not on this system */ }
}

const MOST = 1 << 26;
/** Runs a shell command: {status, text, late}. `late` says that it was stopped after `ms`. Nothing it started is left running. */
export function execute(command, { cwd, env, ms }) {
  return new Promise((resolve) => {
    const parts = [];
    let kept = 0;
    let dropped = false;
    let grace;
    let late = false;
    let done = false;
    let status = null;
    const child = spawn(command, { cwd, env, shell: true, detached: !WINDOWS, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    running = child;
    const finish = (why = '') => {
      if (done) return;
      done = true;
      clearTimeout(limit);
      clearTimeout(grace);
      // A server that a test started and forgot. On Windows nothing leads there from a process that has ended.
      if (!WINDOWS || status === null) kill(child);
      running = null;
      child.stdout?.destroy();
      child.stderr?.destroy();
      const text = Buffer.concat(parts).toString('utf8');
      resolve({ status, late, text: `${dropped ? '(the beginning of the output was dropped)\n' : ''}${text}${why}` });
    };
    const limit = setTimeout(() => { late = true; kill(child); grace = setTimeout(finish, 2000); }, Math.max(1, ms));
    for (const stream of [child.stdout, child.stderr]) {
      stream?.on('data', (d) => {
        parts.push(d);
        kept += d.length;
        while (kept > MOST && parts.length > 1) { kept -= parts.shift().length; dropped = true; }
      });
    }
    child.on('error', (e) => finish(`\n${e.message}`));
    child.on('exit', (code) => { status = code; clearTimeout(grace); grace = setTimeout(finish, 2000); });
    child.on('close', () => finish());
  });
}
