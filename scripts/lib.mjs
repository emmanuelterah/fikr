import fs from 'node:fs';
import path from 'node:path';

/** Walk up from `from` to the folder that holds an active Fikr run. No git calls: this runs on every tool use. */
export function findActive(from) {
  let dir = path.resolve(from || '.');
  for (;;) {
    const marker = path.join(dir, '.fikr', 'active');
    if (fs.existsSync(marker)) {
      try {
        const id = fs.readFileSync(marker, 'utf8').trim();
        const runDir = path.join(dir, '.fikr', 'runs', id);
        const state = JSON.parse(fs.readFileSync(path.join(runDir, 'state.json'), 'utf8'));
        return { root: dir, id, runDir, state };
      } catch {
        return null;
      }
    }
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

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
  const open = s.tasks.find((t) => t.status === 'todo');
  if (open) return `Build ${open.id}: ${open.title}`;
  const fixes = repair(s);
  if (fixes) return fixes;
  const first = s.oracle ? 'check, then mistakes (if the covered code or the spec changed)' : 'check';
  return s.ciso && !s.ciso.length
    ? `All tasks are committed. Run ${first}, then the reviewer agent, then finish. The CISO is not needed.`
    : `All tasks are committed. Run ${first}, then the reviewer and ciso agents, then finish.${s.ciso ? ` The CISO is needed because ${s.ciso.join('; ')}.` : ''}`;
}
