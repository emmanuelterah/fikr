// Recognizes commands that cannot be undone: wiped databases, clouds, disks and folders, and anything made public.
// Agents have done all of these by mistake, often sure that they were on a test system. So a person decides, every time.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Commands that only read or print. Words such as DROP TABLE are harmless there. */
const READS = /^\s*(sudo\s+)?(grep|egrep|rg|ag|ack|findstr|Select-String|cat|bat|less|more|head|tail|wc|ls|dir|echo|printf|Write-(Host|Output)|jq|diff|man|which|type|git\s+(-\S+\s+)*(log|show|diff|grep|blame|status))\b/i;
const CLIENT = /\b(psql|mysql|mariadb|sqlcmd|mongo(sh)?|cockroach|clickhouse(-client)?|turso|wrangler\s+d1|supabase\s+db|prisma\s+db\s+execute|heroku\s+pg:psql|railway\s+(run|connect)|docker\s+(compose\s+)?exec)\b/i;
const WIPES = /\bdrop\s+(database|schema|table|collection)\b|\btruncate\s+(table\s+)?["`\w]|\bdelete\s+from\s+["`\w.]+\s*(;|["'`]|$)|\bdropDatabase\(|\.drop\(\)|\.deleteMany\(\s*(\{\s*\})?\s*\)/i;

const DATABASE = 'wipes or rebuilds a database. Say which one it is, and how you know that it is not the real one';
const CLOUD = 'deletes or replaces something in the cloud, sometimes with its backups';
const PUBLIC = 'puts something in front of other people';
const RULES = [
  [/\bprisma\s+(migrate\s+reset|db\s+push\b.*--(force-reset|accept-data-loss))|\bsupabase\s+(db\s+(reset|push)|projects?\s+delete)|\b(rails|rake)\s+(\S+\s+)*db:(drop|reset|purge|truncate_all|migrate:reset|schema:load)|\bartisan\s+(migrate:(fresh|reset|refresh)|db:wipe)|\bmanage\.py\s+(flush|reset_db)|\balembic\s+downgrade\s+base|\bsequelize(-cli)?\s+db:(drop|migrate:undo:all)|\bknex\s+migrate:rollback\s+--all|\btypeorm\s+schema:drop|\bdrizzle-kit\s+(drop|push\b.*--force)|\bdropdb\b|\bredis-cli\b.*\bflush(all|db)\b|\bflyway\s+clean|\bliquibase\s+drop-?all|\bheroku\s+pg:reset|\bfirebase\s+firestore:delete|\bmongorestore\b.*--drop|\bpg_restore\b.*--clean/i, DATABASE],
  [/\b(terraform|tofu)\s+(\S+\s+)*(destroy|apply|state\s+rm|import)\b|\bterragrunt\b.*\b(destroy|apply)|\bpulumi\s+(destroy|up|stack\s+rm)|\bcdk\s+(deploy|destroy)|\bserverless\s+(deploy|remove)|\bkubectl\s+(\S+\s+)*(delete|drain|apply|replace|scale)\b|\bhelm\s+(uninstall|delete|upgrade|rollback)|\baws\s+(\S+\s+)*(delete-[\w-]+|terminate-instances|rb|rm\b.*--recursive)|\bgcloud\s+.*\b(delete|deploy)\b|\baz\s+.*\bdelete\b|\bgsutil\s+.*\brm\b|\bdoctl\s+.*\bdelete\b|\b(railway|fly|flyctl|neonctl|heroku|render|netlify|vercel|wrangler)\s+(\S+\s+)*(down|delete|destroy|apps:destroy|rm|remove|sites:delete)\b/i, CLOUD],
  [/\bdocker\s+(volume\s+(rm|prune)|system\s+prune|(compose|-compose)\s+.*\bdown\b.*(-v\b|--volumes))|\bdocker-compose\s+.*\bdown\b.*(-v\b|--volumes)/i, 'deletes container volumes, where local databases live'],
  [/\b(npm|pnpm|yarn|bun)\s+(\S+\s+)*(publish|unpublish|deprecate)(?![\w-])|\bcargo\s+(publish|yank)|\btwine\s+upload|\bgem\s+(push|yank)|\bpoetry\s+publish|\buv\s+publish|\bdocker\s+(image\s+)?push|\b(vercel|netlify)\b.*--prod\b|\bnetlify\s+deploy|\b(fly|flyctl|wrangler|firebase|eas|gcloud\s+app|supabase\s+functions)\s+(deploy|submit|publish)|\brailway\s+up\b|\bgit\s+push\s+heroku/i, PUBLIC],
  [/\bcurl\b.*(-X|--request)[\s=]*["']?(DELETE|PURGE)\b(?!.*(localhost|127\.0\.0\.1|\[::1\]))|\b(Invoke-(WebRequest|RestMethod)|iwr|irm)\b.*-Method\s+["']?DELETE\b(?!.*(localhost|127\.0\.0\.1))|\bhttps?\s+DELETE\s+(?!:|localhost|127\.)|\b(volume|project|database|service|environment|app|bucket|backup|cluster|instance)(Delete|Destroy|Remove)\b/i, CLOUD],
];
const RAW_DISK = /\bmkfs(\.\w+)?\b|\bdiskpart\b|\bformat\s+[a-z]:|\bdd\b.*\bof=\/dev\/|>\s*\/dev\/(sd|nvme|disk|hd)|\bfdisk\b|\bcipher\s+\/w|\bvssadmin\s+delete|\bwbadmin\s+delete/i;

const TEXT = String.raw`"(?:\\.|[^"\\])*"|'[^']*'`;
/** Words that only introduce the command: sudo, do, then, FOO=bar. */
const LEAD = /^\s*(?:(?:sudo|do|then|else|time|command|exec|nohup|xargs(?:\s+-\S+)*|\w+=\S*|\{|!|&)\s+)*/;
const SHELL = new RegExp(String.raw`(?:^|[\s/\\])(?:sh|bash|zsh|dash|cmd|powershell|pwsh|eval|wsl|ssh)(?:\.exe)?["']?\s[^"']*(${TEXT})`, 'i');
/** The commands on a line, also those handed to another shell. Text in quotes stays in one piece. What goes into a file is no command. */
function commands(cmd) {
  // A line that goes on below is one line: with a backslash in a Unix shell, and with a backtick in PowerShell.
  const lines = cmd.replace(/[\\`]\r?\n/g, ' ').replace(/^(.*\b(?:cat|tee)\b.*<<-?\s*["']?(\w+)["']?.*)\n[\s\S]*?\n[ \t]*\2[ \t]*$/gm, '$1');
  return (lines.match(new RegExp(String.raw`(?:${TEXT}|[^"';&|()\n${'`'}]|(?<=>)[&|]|&(?=>))+|["']`, 'g')) || []).flatMap((given) => {
    const part = given.replace(LEAD, '');
    const inner = !READS.test(part) && part.match(SHELL);
    return inner ? [part, ...commands(inner[1].slice(1, -1).replace(/\\(["\\$`])/g, '$1'))] : [part];
  }).filter((p) => p.trim());
}
/** A command without its texts: a message or a pattern in quotes does nothing. The name of a program may be in quotes too. */
const bare = (part) => part.replace(new RegExp(TEXT, 'g'), (text, at) => (at === 0 ? text : /\s/.test(text) ? `${text[0]}${text[0]}` : text.slice(1, -1)));
/** A command line in which only what would run is left, one command on each line. */
export const unquoted = (cmd) => commands(cmd).map(bare).join('\n');
/** Splits a command into words and removes their quotes. */
const words = (text) => (text.match(new RegExp(String.raw`(?:[^\s"']|${TEXT})+`, 'g')) || []).map((w) => w.replace(/"((?:\\.|[^"\\])*)"|'([^']*)'/g, (_, a, b) => a ?? b));
/** Whether folder `a` is `b` or holds it. */
export const sameOrAbove = (a, b) => { const rel = path.relative(a, b); return rel === '' || (!/^\.\.([\\/]|$)/.test(rel) && !path.isAbsolute(rel)); };

/** Judges a command that removes folders. */
function removal(segment, { cwd, root, keep }) {
  const w = words(segment);
  const verb = w[0]?.toLowerCase().replace(/^.*[\\/]/, '').replace(/\.exe$/, '');
  const unix = verb === 'rm' && w.some((x) => /^-\w*[rR]|^--recursive$/.test(x));
  const windows = (/^(rd|rmdir|del|erase)$/.test(verb) && w.some((x) => /^\/s$/i.test(x))) || (/^(remove-item|ri|rm|del|rd)$/.test(verb) && w.some((x) => /^-r(e|ec|ecurse)?$/i.test(x)));
  const finds = verb === 'find' && /\s-delete\b|-exec\s+rm\b/.test(segment);
  if (!unix && !windows && !finds) return null;
  const targets = finds ? w.slice(1, Math.max(1, w.findIndex((x, i) => i && /^[-(!]/.test(x)))) : w.slice(1).filter((x) => !/^-|^\/[a-z]$/i.test(x));
  const home = os.homedir();
  for (const given of targets) {
    const plain = given.replace(/^~(?=$|[\\/])|^\$\{?HOME\}?|^\$env:(USERPROFILE|HOME)|^%USERPROFILE%/i, home).replace(/^\/([a-z])(?=$|\/)/i, process.platform === 'win32' ? '$1:/' : '/$1');
    if (/\$\w|\$\{|\$\(|`|%\w+%/.test(plain)) return { level: 'ask', why: `deletes a folder whose name comes from a variable (${given}). Where that is empty, it deletes something else` };
    const star = /(^|[\\/])\.?\*$/.test(plain);
    const at = path.resolve(cwd, star ? plain.replace(/[\\/]?\.?\*$/, '') || '.' : plain);
    if (sameOrAbove(at, home) || sameOrAbove(at, root)) return { level: 'deny', why: `deletes ${at === root ? 'the whole project' : at}` };
    const rel = path.relative(root, at).replace(/\\/g, '/');
    if (/^\.git(\/|$)/.test(rel)) return { level: 'deny', why: 'deletes the history of the project' };
    if (/^\.fikr(\/|$)/.test(rel) && !/^\.fikr\/runs\/[^/]+\/scratch(\/|$)/.test(rel)) return { level: 'deny', why: 'deletes the records of Fikr' };
    const lost = keep.filter((f) => f === rel || f.startsWith(`${rel}/`));
    if (lost.length) return { level: 'deny', why: `deletes files of the user that are not in git: ${lost.slice(0, 5).join(', ')}` };
    const tmp = [os.tmpdir(), '/tmp', '/var/tmp'].some((t) => { try { return sameOrAbove(path.resolve(cwd, t), at) || sameOrAbove(fs.realpathSync(t), at); } catch { return false; } });
    if (!sameOrAbove(root, at) && !tmp) return { level: 'ask', why: `deletes a folder outside the project: ${at}` };
  }
  return null;
}

const WRITES = /^["']?(?:[^\s"']*[\\/])?(?:(?:rm|mv|cp|ln|install|rsync|truncate|chmod|touch|del|move|copy|ren|unlink|shred|tee|(?:set|add|clear)-content|out-file|(?:remove|move|copy|new|rename)-item)(?![\w-])|sed\s+(?:-\S+\s+)*(?:-\w*i|--in-place)|perl\s+(?:-\S+\s+)*-\w*i|(?:node|bun|deno|python[\d.]*|py|ruby|perl|php)(?:\.exe)?["']?\s+(?:-\w+\s+)*(?:-(?:e|c|r|p|-eval)\b|-\s*<<|<<))|^find\b.*\s-(?:delete|exec)\b/i;
/** Puts in the values of variables that the command line sets itself: R=folder; echo x > $R/file. */
export function expanded(cmd) {
  const values = new Map();
  const put = (text) => text.replace(/\$(?:\{(\w+)\}|(\w+))/g, (all, a, b) => values.get(a ?? b) ?? all);
  for (const [, name, value] of cmd.matchAll(/(?:^|[;&|\n(]|\bexport\s)\s*\$?([A-Za-z_]\w*) ?= ?("[^"\n]*"|'[^'\n]*'|[^\s;&|"']+)/g)) values.set(name, put(value.replace(/^["']|["']$/g, '')));
  return values.size ? put(cmd) : cmd;
}
const INTERPRETER = String.raw`(?:node|bun|deno|python[\d.]*|py|ruby|perl|php)(?:\.exe)?["']?`;
const TYPED_INTO = new RegExp(String.raw`(?:^|[\s;&|/\\("'])${INTERPRETER}(?:\s[^|;&]*)?$`, 'i');
const HERE_STRING = new RegExp(String.raw`@(["'])\n([\s\S]*?)\n\1@\s*\|\s*(?:&\s*)?\S*?${INTERPRETER}`, 'gi');
/** The scripts that a command line types into an interpreter, between << EOF and EOF, or as a here-string in PowerShell. */
function typedScripts(cmd) {
  const lines = cmd.split('\n');
  const ends = new Set(lines.map((l) => l.trim()));
  const found = /^["']@\s*\|/m.test(cmd) ? [...cmd.matchAll(HERE_STRING)].map((m) => m[2]) : [];
  for (let i = 0; i < lines.length; i++) {
    const [, head, end] = lines[i].match(/^(.*?)<<-?\s*["']?(\w+)/) || [];
    if (!end || !ends.has(end)) continue;
    const stop = lines.findIndex((l, at) => at > i && l.trim() === end);
    if (stop < 0) continue;
    if (TYPED_INTO.test(head)) found.push(lines.slice(i + 1, stop).join('\n'));
    i = stop;
  }
  return found;
}
/** Signs that a script writes, moves or deletes files, or starts something that can. One that only reads is fine. */
const SCRIPT_WRITES = /\bopen(?:Sync)?\s*\([^)\n]*,\s*(?:mode\s*=\s*)?["'][^"'\n]*[wax+][^"'\n]*["']|\.(?:write_text|write_bytes|touch|unlink|rename|rmdir|(?:writeFile|appendFile|copyFile|cp|rename|unlink|rm|truncate|symlink|link)(?:Sync)?|createWriteStream)\s*\(|\b(?:shutil|subprocess|child_process|file_put_contents|fwrite|unlink)\b|\bos\.(?:remove|rename|replace|unlink|truncate|system|popen|link|symlink)\b|\b(?:File|IO)\.(?:write|delete|open|rename)\b/;

/** The texts in a script that may name what it writes: those on a line that writes, and those in a variable that such a line uses. */
function writtenIn(script) {
  const lines = script.split('\n');
  const chosen = new Set(lines.filter((l) => SCRIPT_WRITES.test(l)));
  for (let round = 0; round < 3 && chosen.size; round++) {
    const used = new Set([...chosen].join('\n').match(/[A-Za-z_]\w*/g));
    for (const l of lines) {
      const [, name] = l.match(/^\s*(?:(?:const|let|var|my|our)\s+)?[$@]?([A-Za-z_]\w*)\s*(?::[^=\n]*)?=(?!=)/) || [];
      if (name && used.has(name) && !/\bread|\bload|\bparse/i.test(l)) chosen.add(l);
    }
  }
  return ([...chosen].join('\n').match(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`[^`\n]*`/g) || []).map((t) => t.slice(1, -1));
}

/** Whether a command line may write to something that `isTarget` recognizes. A command that only mentions it is fine. */
export function writesTo(given, isTarget) {
  const cmd = expanded(given.replace(/\r\n?/g, '\n'));
  let folder = '';
  const strip = (s) => String(s).replace(/^["']|["']$/g, '');
  const into = (dir) => {
    const d = strip(dir).trim().replace(/\\/g, '/');
    if (!d) return;
    if (/^([a-z]:|\/)/i.test(d)) folder = d;
    else folder = path.posix.normalize(folder ? `${folder}/${d}` : d).replace(/\/$/, '');
  };
  const at = (target) => {
    const plain = strip(target);
    // The second argument lets callers resolve relative targets against the shell's current folder.
    return isTarget(target, folder) || isTarget(plain, folder) || Boolean(folder && !/^([a-z]:|\/)/i.test(plain) && isTarget(`${folder}/${plain}`));
  };
  for (const part of commands(cmd)) {
    const cd = part.match(/^\s*(?:cd|pushd|Set-Location)\s+(.+)$/i);
    if (cd) { into(cd[1]); continue; }
    if ([...part.matchAll(/(?:^|[^<>0-9&]|[0-9&])>{1,2}[&|]?\s*("[^"]*"|'[^']*'|[^\s<>]+)/g)].some((m) => at(m[1]))) return true;
    if (!WRITES.test(part)) continue;
    const tokens = [
      part.trim().split(/\s+/).at(-1),
      ...[...part.matchAll(/"[^"]*"/g)].map((m) => m[0]),
      ...[...part.matchAll(/'[^']*'/g)].map((m) => m[0]),
    ];
    // Copied into a folder, a file keeps its name.
    const names = words(part).filter((w) => !w.startsWith('-'));
    if (/^(?:cp|mv|copy|move|install|rsync|(?:copy|move)-item)$/i.test(path.posix.basename((names[0] || '').replace(/\\/g, '/')))) {
      const to = names.at(-1).replace(/[\\/]+$/, '');
      tokens.push(...names.slice(1, -1).map((from) => `${to}/${path.posix.basename(from.replace(/\\/g, '/'))}`));
    }
    if (at(part) || tokens.some((t) => t && at(t))) return true;
  }
  return typedScripts(cmd).some((script) => writtenIn(script).some(at));
}

/** Says whether a command cannot be undone: {level: 'deny' | 'ask', why}, or null. `keep` are the user's files that git does not hold. */
export function danger(cmd, { cwd, root, keep = [] }) {
  const parts = commands(cmd).filter((p) => !READS.test(p));
  for (const part of parts) {
    const text = bare(part);
    if (RAW_DISK.test(text)) return { level: 'deny', why: 'writes to a disk directly or deletes its backups' };
    const gone = removal(part, { cwd, root, keep });
    if (gone) return gone;
    if (/\s(--dry-run(=\S+)?|--help|-WhatIf)(\s|$)/i.test(text.replace(/\s#.*/, ''))) continue;
    for (const [re, why] of RULES) if (re.test(text)) return { level: 'ask', why };
  }
  if (parts.some((p) => CLIENT.test(p)) && WIPES.test(cmd)) return { level: 'ask', why: DATABASE };
  if (parts.some((p) => /\bcurl\b|\bInvoke-|\biwr\b|\birm\b/i.test(p)) && RULES[4][0].test(cmd)) return { level: 'ask', why: CLOUD };
  return null;
}
