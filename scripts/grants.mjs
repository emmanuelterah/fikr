// Proof that a step was allowed. The hook sees who asks: the user typing a command, or the reviewer agent. It writes that
// down, sealed, and the script uses it up. So a command that the hook did not recognize is refused, however it was spelled.
import fs from 'node:fs';
import path from 'node:path';
import { seal } from './lib.mjs';

const HOUR = 60 * 60 * 1000;
/** What only the user may do. */
export const USER_VERBS = ['approve', 'stop', 'resume', 'keep'];
const at = (root, kind) => path.join(root, '.fikr', kind === 'user' ? 'intent' : `grant-${kind}`);
const mark = (id, kind, what, when) => seal(['grant', id, kind, what, when].join('\0')) || 'no key';
const quietly = (work) => { try { return work(); } catch { return undefined; } };

/** Notes that something was allowed for this run. `kind` is 'user', 'review' or 'security', and `what` says what exactly. */
export function give(root, id, kind, what) {
  const when = Date.now();
  fs.writeFileSync(at(root, kind), [what, when, mark(id, kind, what, when)].join('\n'));
}
/** Takes back what was allowed and not used. */
export const revoke = (root, kind) => fs.rmSync(at(root, kind), { force: true });
/** What was allowed and is still unused. Null when there is nothing, or when it is not from the hook, or is old. */
export function allowed(root, id, kind) {
  const [what, when, given] = (quietly(() => fs.readFileSync(at(root, kind), 'utf8')) || '').split('\n');
  return given && given === mark(id, kind, what, when) && Date.now() - Number(when) < HOUR ? what : null;
}
/** Uses up what was allowed, and returns what it was. */
export function take(root, id, kind) {
  const what = allowed(root, id, kind);
  revoke(root, kind);
  return what;
}

// --- The judges ---------------------------------------------------------------
// A verdict counts only from an agent that was started once, by a message which the hook saw and found neutral, and that
// nobody spoke to afterwards. Claude Code tells the hook about every start, also when a message wakes an agent that had
// finished, and always with the same number. So it does not matter which tool started or woke it.
const JUDGES = 'judges';
const MINUTE = 60 * 1000;
const spot = (root, name) => path.join(root, '.fikr', JUDGES, name.replace(/[^\w.-]/g, '_').slice(0, 120));
const put = (root, id, name, what) => { const file = spot(root, name); fs.mkdirSync(path.dirname(file), { recursive: true }); const when = Date.now(); fs.writeFileSync(file, [what, when, mark(id, name, what, when)].join('\n')); };
/** What the hook noted under a name, as {what, when}, or null when there is nothing or it is not from the hook. */
function noted(root, id, name) {
  const [what, when, given] = (quietly(() => fs.readFileSync(spot(root, name), 'utf8')) || '').split('\n');
  return given && given === mark(id, name, what, when) ? { what, when: Number(when) } : null;
}
/** Notes that a judge may be started, after its message was found neutral. `call` tells two starts apart, and `name` is what it will be called. */
export function invite(root, id, role, call, name) {
  put(root, id, `invited-${call}`, role);
  if (name) put(root, id, `named-${name}`, role);
}
/** Notes that a judge started. Only the first start on an invitation makes a verdict of it count. */
export function started(root, id, role, agent) {
  if (fs.existsSync(spot(root, `agent-${agent}`))) { put(root, id, `agent-${agent}`, 'woken again'); return; }
  const open = (quietly(() => fs.readdirSync(path.join(root, '.fikr', JUDGES))) || []).filter((f) => f.startsWith('invited-') && noted(root, id, f)?.what === role && Date.now() - noted(root, id, f).when < 15 * MINUTE);
  // Taking the invitation away succeeds for one start only, also when two happen at the same moment.
  const mine = open.find((f) => quietly(() => { fs.unlinkSync(spot(root, f)); return true; }));
  put(root, id, `agent-${agent}`, mine ? 'fair' : 'not invited');
}
/** Why a verdict of this agent does not count, or null when it does. */
export function unfair(root, id, agent) {
  const what = agent ? noted(root, id, `agent-${agent}`)?.what : 'no agent';
  return what === 'fair' ? null : {
    'no agent': 'this session was started as a judge by itself, so nothing shows what it was told',
    'woken again': 'it had finished, and a message woke it again',
    'not invited': 'it was not started with the Agent tool and the run folder alone, so nothing shows what it was told',
  }[what] || 'the hook did not see how it was started';
}
/** Whether somebody means a judge, by its number or by the name it was started with. */
export const isJudge = (root, id, who) => Boolean(who && (noted(root, id, `agent-${who}`) || noted(root, id, `named-${who}`)));

const NOTE = 'hook';
/** Notes that the hook watches this run. Once that is known, a missing grant means that nobody allowed the step. */
export function noteHook(root, id, harness) {
  const file = path.join(root, '.fikr', NOTE);
  const age = quietly(() => Date.now() - fs.statSync(file).mtimeMs);
  if (age !== undefined && age < 60 * 1000 && watching(root, id) === harness) return;
  fs.writeFileSync(file, `${harness}\n${seal(['hook', id, harness].join('\0')) || 'no key'}`);
}
/** The tool whose hook watches this run, or null when none was seen. */
export function watching(root, id) {
  const [harness, given] = (quietly(() => fs.readFileSync(path.join(root, '.fikr', NOTE), 'utf8')) || '').split('\n');
  return given && given === (seal(['hook', id, harness].join('\0')) || 'no key') ? harness : null;
}
/** Whether the hook ran in the last five minutes. */
export const recently = (root) => (quietly(() => Date.now() - fs.statSync(path.join(root, '.fikr', NOTE)).mtimeMs) ?? Infinity) < 5 * 60 * 1000;
