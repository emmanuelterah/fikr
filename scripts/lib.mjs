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

export function nextStep(s) {
  if (s.stage === 'plan') {
    return s.submitted
      ? 'Plan submitted. Waiting for the user to type /fikr:approve, or to ask for changes.'
      : 'Investigate, write plan.md, then run submit.';
  }
  if (s.stuck) return `STUCK: ${s.stuck} Stop and ask the user how to proceed.`;
  const open = s.tasks.find((t) => t.status === 'todo');
  if (open) return `Build ${open.id}: ${open.title}`;
  const first = s.oracle ? 'check, then mistakes (if the covered code or the spec changed)' : 'check';
  return s.ciso && !s.ciso.length
    ? `All tasks are committed. Run ${first}, then the reviewer agent, then finish. The CISO is not needed.`
    : `All tasks are committed. Run ${first}, then the reviewer and ciso agents, then finish.${s.ciso ? ` The CISO is needed because ${s.ciso.join('; ')}.` : ''}`;
}
