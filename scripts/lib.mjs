import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const KEY = path.join(process.env.FIKR_KEY_DIR || os.homedir(), '.fikr-key');
/** The key that marks what Fikr wrote itself. It is made once, outside every project. Null where the home folder cannot be written. */
function key() {
  const load = () => { try { return fs.readFileSync(KEY, 'utf8').trim(); } catch { return null; } };
  if (!load()) try { fs.writeFileSync(KEY, `${crypto.randomBytes(32).toString('hex')}\n`, { flag: 'wx', mode: 0o600 }); } catch { /* read-only home, or another command was first */ }
  return load();
}
/** A mark that only someone with the key can make. */
export const seal = (text) => { const k = key(); return k && crypto.createHmac('sha256', k).update(text).digest('hex').slice(0, 32); };
/** The text of a run's state, sealed. */
export function sealed(state) {
  const body = JSON.parse(JSON.stringify({ ...state, seal: undefined }));
  return `${JSON.stringify({ ...body, seal: seal(JSON.stringify(body)) }, null, 2)}\n`;
}
/**
 * What is wrong with a state's seal: 'changed', 'unsealed', 'keyless', or null. Where no key can be made there is no seal to compare.
 * A sealed state had a key once, so when none is found now, somebody looks in the wrong place, and nothing is trusted.
 */
export function doubt({ seal: mark, ...body }) {
  const right = seal(JSON.stringify(body));
  if (!right) return mark ? 'keyless' : null;
  return mark === right ? null : mark ? 'changed' : 'unsealed';
}

/**
 * Walk up from `from` to the folder that holds an active Fikr run. No git calls: this runs on every tool use.
 * `broken` says that the state is unreadable or was changed by something else. Nothing may go on then.
 */
export function findActive(from) {
  let dir = path.resolve(from || '.');
  for (;;) {
    const marker = path.join(dir, '.fikr', 'active');
    if (fs.existsSync(marker)) {
      let id = '';
      try { id = fs.readFileSync(marker, 'utf8').trim(); } catch { /* told apart below */ }
      const runDir = path.join(dir, '.fikr', 'runs', id || 'unknown');
      try {
        const state = JSON.parse(fs.readFileSync(path.join(runDir, 'state.json'), 'utf8'));
        return { root: dir, id, runDir, state, broken: doubt(state) };
      } catch {
        return { root: dir, id, runDir, state: { id, stage: 'plan', session: null, tasks: [], checks: {}, preexisting: [] }, broken: 'unreadable' };
      }
    }
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

/** What to say about a run whose state cannot be trusted. */
export const BROKEN = {
  changed: 'state.json was changed by something other than Fikr, so nothing in it can be trusted: not the approval, not the checks, not the verdicts. Stop, and tell the user exactly that. They can type /fikr:resume, which has the plan approved and everything proven again, or /fikr:stop.',
  unsealed: `state.json does not carry the mark of Fikr. Either the run is from before Fikr marked its records, or something removed the mark. Stop, and tell the user exactly that. They can type /fikr:resume, which has the plan approved and everything proven again, or /fikr:stop. If it happens again and again, this tool keeps Fikr from reading ${KEY}, and FIKR_KEY_DIR can name another folder outside the project.`,
  keyless: `the key that marks the records of Fikr is not at ${KEY}, so nothing in state.json can be trusted: not the approval, not the checks, not the verdicts. Stop, and tell the user exactly that. If FIKR_KEY_DIR was set for one command only, run it without. If a tool keeps Fikr from reading the home folder, they set FIKR_KEY_DIR for good to a folder outside the project.`,
  unreadable: 'the state of this run cannot be read, so Fikr does not know what was approved or checked. Stop, and tell the user. They can restore state.json, or type /fikr:stop and start again.',
};

/** Where each verdict's findings are kept, in the run folder. */
export const REPORTS = { review: 'review.md', security: 'security.md' };

/** Reads the findings from a report: each a heading such as "### B1: title" with a "Status:" line below it, open if there is none. */
export function findings(text, letter) {
  const heading = `#{2,4} [\\s*_\\[(]*(${letter}\\d+)\\b`;
  return text.replace(/\r\n/g, '\n').split(new RegExp(`^(?=${heading.replace('(' + letter, '(?:' + letter)})`, 'm')).flatMap((part) => {
    const [, id, title] = part.match(new RegExp(`^${heading}[\\s:.*_)\\]\u2013\u2014-]*(.*)`)) || [];
    const [, status = 'open'] = part.match(/^[\s*_-]*Status[\s*_]*:[\s*_`]*(\w+)/im) || [];
    return id ? [{ id, title: title.replace(/\*\*|__/g, '').trim().slice(0, 120), open: !/^(fixed|rejected|accepted)$/i.test(status) }] : [];
  });
}

/** What a failed verdict asks for, or null when none is failed. */
function repair(s) {
  const failed = Object.keys(REPORTS).filter((k) => s[k] && !s[k].pass);
  if (!failed.length) return null;
  const what = failed.map((k) => `${REPORTS[k]} (${s[k].open?.join('; ') || s[k].summary})`).join(' and ');
  const again = 'Then check, commit, and launch a new reviewer, and a new ciso if he is needed.';
  return failed.every((k) => s.check && s.check.tree !== s[k].tree)
    ? `The code changed since the last verdict failed. Make sure that every open finding in ${what} is fixed, or that notes.md says why it is wrong. ${again}`
    : `Fix the open findings in ${what}, one at a time, or write in notes.md why one is wrong. ${again}`;
}

export function nextStep(s) {
  if (s.stage === 'plan') {
    return s.submitted
      ? 'Plan submitted. Waiting for the user to type /fikr:approve, or to ask for changes.'
      : 'Investigate, write plan.md, then run submit.';
  }
  if (s.stuck) return `STUCK: ${s.stuck} Stop and ask the user how to proceed.`;
  if (s.pause) return `${s.pause} The user goes step by step: show them what this task changed, how to try it, and what to look at. Then end your turn. They type /fikr:resume to go on.`;
  const open = s.tasks.find((t) => t.status === 'todo');
  if (open) return `Build ${open.id}: ${open.title}`;
  const fixes = repair(s);
  if (fixes) return fixes;
  const first = s.oracle ? 'check, then mistakes (if the covered code or the spec changed)' : 'check';
  return s.ciso && !s.ciso.length
    ? `All tasks are committed. Run ${first}, then the reviewer agent, then finish. The CISO is not needed.`
    : `All tasks are committed. Run ${first}, then the reviewer and ciso agents, then finish.${s.ciso ? ` The CISO is needed because ${s.ciso.join('; ')}.` : ''}`;
}
