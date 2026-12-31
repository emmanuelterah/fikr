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
