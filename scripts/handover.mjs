// What a person needs who has to judge finished work: which files to read first and why, and a description for a pull
// request that people can follow who never saw the run.
import { isTestFile } from './integrity.mjs';
import { exposure } from './risk.mjs';
import { langOf } from './standards.mjs';

const MOST = 7;
const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

/**
 * The files of a finished change in the order in which a person should read them, as lines with the reasons. `change` is what
 * readChange returns, and `map` the map of the project or null.
 */
export function readFirst({ files, lines, dark = [] }, state, map) {
  const lock = (f) => state.oracle?.files[f];
  const of = new Map(files.map((f) => [f, []]));
  for (const l of lines) of.get(l.file)?.push(l);
  const doubts = state.doubts || [];
  const ranked = files.filter((f) => !lock(f)).map((file) => {
    const why = [];
    let weight = 0;
    const add = (points, text) => { weight += points; why.push(text); };
    const mine = of.get(file) || [];
    const touches = isTestFile(file) ? [] : exposure([file], mine, dark).map((r) => r.replace(/ \([^()]*\)$/, '')).filter((r) => !/^(work that waits|settings, data or code)/.test(r));
    if (touches.length) add(3 + touches.length, `touches ${touches.slice(0, 3).join(', ')}`);
    const asked = doubts.filter((d) => d.text.split(/[\s,:;]+/).includes(file)).map((d) => d.id);
    if (asked.length) add(4, `the script had a question about it (${asked.join(', ')})`);
    const users = langOf(file) && !isTestFile(file) ? new Set(map?.file(file)?.in || []).size : 0;
    if (users > 2) add(Math.min(4, users / 5), `${count(users, 'file')} use it`);
    if (mine.length > 60) add(Math.min(3, mine.length / 100), `${count(mine.length, 'changed line')}`);
    return { file, weight, why };
  }).filter((f) => f.weight > 0).sort((a, b) => b.weight - a.weight);
  if (!ranked.length) return ['Nothing stands out: no file touches something sensitive, is large, or is used by many others.'];
  return [...ranked.slice(0, MOST).map((f, i) => `${i + 1}. ${f.file}: ${f.why.join('; ')}`), ...(ranked.length > MOST ? [`   and ${ranked.length - MOST} more that matter less`] : [])];
}

const section = (plan, name) => plan.replace(/\r\n/g, '\n').split(new RegExp(`^## ${name}\\b.*$`, 'm'))[1]?.split(/^## /m)[0].trim() || '';
/** Text without the parts that only make sense on the computer it was made on. */
const portable = (text) => text.replace(/(?:[A-Za-z]:)?[\\/][^\s`'")]*[\\/]\.fikr[\\/][^\s`'")]*/g, 'the run folder');

/** The description of a pull request. It leaves out how an attack works, since many people can read it. */
export function handover({ state, plan, commits, stat, reads, limits }) {
  const passed = state.check.results.filter((r) => r.name !== 'standards');
  const judged = (state.doubts || []).filter((d) => state.judged?.[d.id]);
  const failed = (state.verdicts || []).filter((v) => !v.pass);
  const title = plan.match(/^# (.+)$/m)?.[1] || state.slug;
  return portable([
    `# ${title}`, '', section(plan, 'Goal'), '',
    '## How', section(plan, 'Approach'), '',
    '## Commits', commits, '', stat, '',
    '## Read these first', ...reads, '',
    '## What shows that it works',
    ...(passed.length ? passed.map((r) => `- ${r.name}: passed${r.known ? `, except for ${count(r.known, 'failure')} from before this work` : ''}`) : ['- This project has no automated checks.']),
    ...state.tasks.map((t) => `- ${t.id} ${t.title}: ${t.status === 'skipped' ? `skipped. ${t.reason}. ` : ''}${state.judged?.[t.id] || 'not judged'}`),
    ...(state.shown?.same ? [`- Same behaviour: ${state.shown.same}`] : []), ...(state.shown?.queries ? [`- Queries: ${state.shown.queries}`] : []), ...(state.shown?.together ? [`- At the same moment: ${state.shown.together}`] : []),
    `- Review by a separate agent: ${state.review.summary}${failed.length ? `. ${count(failed.length, 'earlier round')} failed, and the findings were fixed` : ''}`,
    ...(state.security ? [`- Security test by a separate agent, on a local copy: ${state.security.summary}`] : []), '',
    '## What was not shown',
    ...[limits.review, limits.security].filter(Boolean).flatMap((t) => t.split('\n').filter((l) => l.trim()).map((l) => (/^\s*[-*]/.test(l) ? l : `- ${l}`))),
    ...(state.witnessed ? [] : ['- No hook ran, so nothing proves that a person approved the plan.']),
    ...(judged.length ? ['', '## Looked odd, and what the reviewer said', ...judged.map((d) => `- ${d.text}\n  ${state.judged[d.id]}`)] : []),
    ...(state.allowed?.length ? ['', '## Exceptions to the code standards', ...state.allowed.map((a) => `- ${a}`)] : []), '',
    `Planned, built and reviewed by agents with Fikr (run ${state.id}).${state.witnessed ? ` A person approved the plan${state.step ? ' and looked at each task' : ''}.` : ''}`, '',
  ].join('\n'));
}
