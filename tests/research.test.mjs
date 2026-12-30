// Research: every quote is looked up on its page, a skeptic judges the claims, and a plan says what it rests on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { INSTALL, project, scripts, slash, temp } from './project.mjs';
import { sealed } from '../scripts/lib.mjs';
import { notPublic, siteOf } from '../scripts/research.mjs';

const at = temp('fikr web ');
process.env.FIKR_TEST_WEB = path.join(at, 'web.json');
process.env.FIKR_TEST_SEEN = path.join(at, 'seen.log');
process.env.NODE_OPTIONS = `--import ${pathToFileURL(path.join(scripts, '..', 'tests', 'web.mjs')).href}`;
delete process.env.NODE_USE_ENV_PROXY;

const filler = 'This paragraph is here so that the page is as long as a real one, and says nothing that matters. '.repeat(9);
const page = (body) => `<!doctype html><html><head><style>.x{color:red}</style></head><body><p>${filler}</p>${body}</body></html>`;
const WEB = {
  'https://docs.queue.dev/retries': page('<p>The queue <b>retries</b> a failed job&nbsp;up to <code>5</code> times[1].</p>'),
  'https://github.com/acme/queue/issues/7': page('<script type="application/json">{"body":"Retries stop \\u003ccode\\u003eafter\\u003c/code\\u003e a restart of the \\"worker\\" process."}</script>'),
  'https://registry.npmjs.org/queue': { type: 'application/json', body: '{"name":"queue","license":"MIT","version":"3.9.1"}' },
  'https://raw.githubusercontent.com/acme/queue/main/README.md': { type: 'text/plain', body: 'Works with [Postgres 14](https://postgres.example.org/14) or later, and with nothing else.' },
  'https://blog.shop.io/outage': page('<p>We lost 3.9% of all jobs in one night, because nobody watched the dead letters<sup>2</sup> pile up.</p>'),
  'https://forum.co.uk/t/1': page('<p>It worked for us with ten workers and never lost a job.</p>'),
};
const web = (more = {}) => fs.writeFileSync(process.env.FIKR_TEST_WEB, JSON.stringify({ ...WEB, ...more }));
const seen = () => (fs.existsSync(process.env.FIKR_TEST_SEEN) ? fs.readFileSync(process.env.FIKR_TEST_SEEN, 'utf8').trim().split('\n').filter(Boolean) : []);
const source = (where, quote, kind = 'docs', date = '2026-05-01') => `- Source: ${where} (${kind}, ${date})\n  Quote: "${quote}"`;
const DOCS = source('https://docs.queue.dev/retries', 'retries a failed job up to 5 times');
const FULL = [DOCS, source('https://github.com/acme/queue/issues/7', 'Retries stop after a restart of the "worker" process.', 'code'),
  source('https://www.npmjs.com/package/queue', '"license":"MIT"', 'packages', 'undated'), source('https://github.com/acme/queue/blob/main/README.md', 'Works with Postgres 14 or later', 'code'),
  source('https://blog.shop.io/outage', 'nobody watched the dead letters pile up', 'practice', '2025')];
const LOOKED = ['docs', 'code', 'packages', 'security', 'standards', 'papers', 'practice', 'forums', 'products', 'project'].map((k) => `- ${k}: searched, and here is what it gave`).join('\n');
/** A research file with one deciding claim for each group of evidence. */
const text = (groups, { depth = 'quick', answer = 'Use the queue, and watch its dead letters.', options = '- **queue** (chosen): simple\n- **cron**: already there', against = 'It stops when the worker restarts, see C1.', looked = LOOKED, extra = '' } = {}) =>
  `# Which queue fits us?\nDepth: ${depth}\n\n## Answer\n${answer}\n\n## Options\n${options}\n\n## Claims\n${groups.map((g, i) => `### C${i + 1}: The queue does what claim ${i + 1} says.\nDecides: yes\n${[g].flat().join('\n')}\n`).join('\n')}${extra}\n## Against\n${against}\n\n## Looked in\n${looked}\n\n## Not found\nNothing.\n`;
const file = '.fikr/research/queue.md';
/** A project with an open piece of research, whose file holds the given text. */
function open(body, options) {
  web();
  const p = project(options);
  p.ok('research', 'queue', 'Which queue fits us?', '--depth', 'quick');
  if (body) p.write(file, body);
  return p;
}
const skepticPath = (out) => out.match(/for what it finds: (.+)$/m)[1];
const verdict = (n, change = {}) => `# Verdict\n${Array.from({ length: n }, (_, i) => change[`C${i + 1}`] || `C${i + 1}: supported, the page says exactly this`).join('\n')}\n${change.Answer || 'Answer: holds, nothing better turned up in my own search'}\n`;

test('a quote counts only when its words are on the page', () => {
  const p = open(text([FULL]));
  assert.match(p.ok('check-research', 'queue'), /"queue" is ready[\s\S]*confirmed on 5 pages of 4 sites/);
  const wrong = (where, quote, re, kind) => { p.write(file, text([[DOCS, source(where, quote, kind)]])); p.no(re, 'check-research', 'queue'); };
  wrong('https://docs.queue.dev/retries', 'retries a failed job up to 6 times', /does not say "retries a failed job up to 6 times"\. The closest text there: "The queue retries a failed job up to 5 times/);
  wrong('https://docs.queue.dev/retries', 'guarantees that every job runs exactly once', /Nothing on the page comes close/);
  wrong('https://blog.shop.io/outage', 'We lost 39% of all jobs in one night', /does not say/, 'practice');
  wrong('https://docs.queue.dev/retries', 'The queue \u2026 5 times', /leaves words out/);
  wrong('https://docs.queue.dev/other', 'retries a failed job', /there is no such page \(it answered 404\)/);
  wrong('https://no-such-site.dev/x', 'retries a failed job', /there is no such site/);
  wrong('https://docs.queue.dev/retries', 'x', /needs a line "Quote:"/);
});

test('a page that cannot be read is not confirmed, and nothing decisive rests on it', () => {
  const p = open();
  web({
    'https://closed.dev/a': { status: 403 }, 'https://closed.dev/b.pdf': { type: 'application/pdf', body: '%PDF' }, 'https://closed.dev/c': '<html><body><div id="root"></div></body></html>',
    'https://closed.dev/d': { error: 'ECONNRESET' }, 'https://moved.dev/old': { status: 301, location: '/new' }, 'https://moved.dev/new': page('<p>The new page has the words we are after.</p>'),
    'https://old.dev/latin': { type: 'text/html; charset=iso-8859-1', base64: Buffer.from(page('<p>Die Prüfung läuft für jede Größe.</p>'), 'latin1').toString('base64') },
  });
  p.write(file, text([[DOCS, source('https://moved.dev/old', 'has the words we are after')]]));
  p.ok('check-research', 'queue');
  for (const [where, why] of [['https://closed.dev/a', /answered 403/], ['https://closed.dev/b.pdf', /a PDF/], ['https://closed.dev/c', /only in a browser/], ['https://closed.dev/d', /ECONNRESET/]]) {
    p.write(file, text([DOCS, source(where, 'words that nobody can check')]));
    const { out } = p.fikr('check-research', 'queue');
    assert.match(out, /C2: the answer rests on this, and none of its sources could be confirmed/);
    assert.match(out, why);
  }
  p.write(file, text([[DOCS, source('https://moved.dev/old', 'has the words we are after')], [source('https://old.dev/latin', 'Prüfung läuft für jede Größe')]]));
  assert.match(p.ok('check-research', 'queue'), /3 pages of 3 sites/);
  const weak = `### C2: Something less important.\n- Source: https://closed.dev/a (docs, undated)\n  Quote: none\n`;
  p.write(file, text([[DOCS, source('https://moved.dev/old', 'has the words we are after')]], { extra: weak }));
  assert.match(p.ok('check-research', 'queue'), /C2 not confirmed: the site answered 403/);
  assert.match(p.read('.fikr/research/queue.checked.md'), /NOT CONFIRMED \(the site answered 403\): https:\/\/closed\.dev\/a/);
  web(Object.fromEntries([...Object.keys(WEB)].map((k) => [k, { error: 'ECONNREFUSED' }])));
  fs.rmSync(path.join(p.dir, '.fikr/research/queue.json'));
  p.write(file, text([source('https://docs.queue.dev/retries', 'The queue retries')]));
  p.no(/not one page could be opened \(it could not be reached \(ECONNREFUSED\)\), so the web probably cannot be reached/, 'check-research', 'queue');
});

test('a deciding claim needs a first-hand source, two sites, or a trial', () => {
  const FORUM = source('https://forum.co.uk/t/1', 'never lost a job', 'forums');
  const p = open(text([FULL, FORUM]));
  p.no(/C2: the answer rests on this, and only forum\.co\.uk says so \(forums\)/, 'check-research', 'queue');
  p.write(file, text([FULL, [FORUM, FULL[4]]]));
  p.ok('check-research', 'queue');
  p.write(file, text([FULL, '- Tried: ran 10,000 jobs with two workers killed halfway, and all of them finished']));
  assert.match(p.ok('check-research', 'queue'), /C2 shown only by a trial here/);
  p.write('src/jobs.js', 'export const retry = () => queue.add(job, { attempts: 3 });\n');
  p.write('.env', 'KEY=1\n');
  p.write(file, text([FULL, source('src/jobs.js:1', 'queue.add(job, { attempts: 3 })', 'project')]));
  p.ok('check-research', 'queue');
  p.write(file, text([FULL, source('.env', 'KEY=1 and more words', 'project')]));
  p.no(/may hold secrets/, 'check-research', 'queue');
  p.write(file, text([FULL, source('../../etc/passwd', 'root and more words', 'project')]));
  p.no(/outside the project/, 'check-research', 'queue');
  p.write(file, text([DOCS]));
  p.no(/only 1 page\(s\) on 1 site\(s\) were confirmed, and depth quick asks for 2/, 'check-research', 'queue');
});

test('research says what it chose between, what speaks against it, and where it looked', () => {
  const p = open();
  p.no(/"## Answer" is empty[\s\S]*"## Options" needs at least two[\s\S]*"## Against"[\s\S]*has no claim/, 'check-research', 'queue');
  const no = (re, groups, options) => { p.write(file, text(groups, options)); p.no(re, 'check-research', 'queue'); };
  no(/needs at least two/, [FULL], { options: '- **queue**: the only one' });
  no(/what speaks against the answer/, [FULL], { against: '' });
  no(/Missing: papers, products/, [FULL], { depth: 'normal', looked: LOOKED.replace(/- papers.*\n/, '').replace(/- products:.*/, '- products: <how others do it>') });
  no(/7 claims, and 6 is the most/, Array(7).fill(DOCS));
  no(/needs its kind and date/, [`- Source: https://docs.queue.dev/retries\n  Quote: "retries a failed job up to 5 times"`]);
  no(/needs the date of the page/, [source('https://docs.queue.dev/retries', 'retries a failed job up to 5 times', 'docs', '2999-01-01')]);
  p.write(file, text([FULL]).replace('Decides: yes\n', ''));
  p.no(/nothing shows what the answer rests on/, 'check-research', 'queue');
  p.write(file, text([FULL], { options: 'None: the question is how it works, not what to choose' }));
  p.ok('check-research', 'queue');
  p.no(/short name of small letters/, 'research', '../x', 'a question');
  p.no(/--depth must be quick, normal, deep/, 'research', 'x', 'a question', '--depth', 'huge');
  assert.match(p.ok('research'), /queue: Which queue fits us\?\n {2}ready, checked today/);
  assert.match(p.ok('research', 'queue', 'another question'), /exists already/);
});

test('a skeptic judges each claim, and what is disputed reaches the user with both sides', () => {
  const p = open(text([FULL, DOCS], { depth: 'normal' }));
  const first = p.ok('check-research', 'queue');
  assert.match(first, /launch a new fikr:skeptic/);
  const opened = seen().length;
  fs.writeFileSync(skepticPath(first), verdict(1));
  assert.match(p.ok('check-research', 'queue'), /has not judged C2/);
  fs.writeFileSync(skepticPath(first), verdict(2, { C2: 'C2: wrong, the page speaks of version 2 only' }));
  p.no(/C2: the page speaks of version 2 only[\s\S]*"Disputed: <why you keep it>"/, 'check-research', 'queue');
  assert.equal(seen().length, opened, 'quotes confirmed today are not looked up again');
  p.write(file, p.read(file).replace(/(### C2.*\n)/, '$1Disputed: version 3 kept this, says its changelog\n'));
  const second = p.ok('check-research', 'queue');
  assert.notEqual(skepticPath(second), skepticPath(first), 'a changed text needs a new verdict');
  fs.writeFileSync(skepticPath(second), verdict(2, { C1: 'C1: partly, only with the default settings', C2: 'C2: wrong, the page speaks of version 2 only', Answer: 'Answer: doubtful, a managed queue may be cheaper' }));
  const out = p.ok('check-research', 'queue');
  assert.match(out, /The answer is doubtful, says the skeptic: a managed queue may be cheaper/);
  assert.match(out, /C1 is only partly supported/);
  assert.match(out, /C2 is disputed, says the skeptic: the page speaks of version 2 only The lead keeps it: version 3 kept this/);
  assert.match(p.read('.fikr/research/queue.checked.md'), /the skeptic: wrong, the page speaks of version 2 only\n {2}the lead disagrees: version 3 kept this/);
});

test('research works without git and without a run', () => {
  const p = open(text([FULL]), { git: false, commit: false, pkg: false });
  p.ok('check-research', 'queue');
  assert.equal(p.read('.fikr/.gitignore'), '*\n');
  assert.equal(p.bash('ls'), 'none');
});

test('a plan says what it rests on, and only checked research counts', () => {
  const p = open(text([FULL, DOCS], { depth: 'normal' }));
  p.ok('start', 'feature', 'jobs', '--session', 's1');
  const plan = (research) => { p.research = research; p.plan(); };
  plan('to do');
  p.no(/needs a line "Uses: <name>"/, 'submit');
  p.write(path.join(p.run, 'plan.md'), p.read(path.join(p.run, 'plan.md')).replace('## Research', '## Reading'));
  p.no(/missing these sections: "## Research"/, 'submit');
  plan('None needed: the project has a queue already');
  assert.match(p.ok('submit'), /Research:\n {2}None: the project has a queue already\n {2}The plan may change package\.json/);
  plan('Uses: nothing-here');
  p.no(/no research named "nothing-here"/, 'submit');
  plan('Uses: queue\nIt changed the approach.');
  p.no(/"queue" is not ready: not checked yet/, 'submit');
  fs.writeFileSync(skepticPath(p.ok('check-research', 'queue')), verdict(2));
  p.no(/it waits for the skeptic/, 'submit');
  p.ok('check-research', 'queue');
  assert.match(p.ok('submit'), /queue: Which queue fits us\? Checked \d{4}-\d\d-\d\d, depth normal: 2 claims, with quotes confirmed on 5 pages of 4 sites\. The skeptic says that the answer holds/);
  const before = p.read(file);
  p.write(file, before.replace('watch its dead letters', 'watch nothing'));
  p.no(/research "queue" changed after the plan was submitted/, 'approve', '--session', 's1');
  p.no(/changed since it was checked today/, 'submit');
  p.write(file, before);
  p.ok('submit');
  p.ok('approve', '--session', 's1');
  assert.equal(p.edit(file), 'deny');
  assert.equal(p.edit('.fikr/research/other.md'), 'none');
  p.write('a.txt', 'x');
  p.ok('check');
  p.ok('commit', '--message', 'feat: x', '--task', 'T1');
  p.ok('check');
  p.ok('review', 'pass', 'fine');
  p.ok('security', 'pass', 'fine');
  assert.match(p.ok('finish'), /## Research\n- queue: Which queue fits us\?/);
});

test('a new project needs research, and old or forged results do not count', () => {
  web();
  const p = project();
  p.ok('start', 'new', 'shop', '--session', 's1');
  p.plan();
  p.no(/a new project chooses its whole stack/, 'submit');
  p.ok('research', 'queue', 'Which queue fits us?', '--depth', 'quick');
  p.write(file, text([FULL]));
  p.ok('check-research', 'queue');
  p.research = 'Uses: `queue`';
  p.plan();
  p.ok('submit');
  const record = path.join(p.dir, '.fikr/research/queue.json');
  const { seal, ...real } = JSON.parse(fs.readFileSync(record, 'utf8'));
  const old = { ...real, checked: { ...real.checked, at: new Date(Date.now() - 100 * 86400000).toISOString() } };
  fs.writeFileSync(record, sealed(old));
  p.no(/was checked 100 days ago/, 'submit');
  p.no(/Look for what changed since then/, 'check-research', 'queue');
  p.write(file, `${text([FULL])}\nNothing changed since May.\n`);
  p.ok('check-research', 'queue');
  p.ok('submit');
  const invented = text([source('https://docs.queue.dev/retries', 'words that are nowhere')]);
  p.write(file, invented);
  const forged = JSON.parse(fs.readFileSync(record, 'utf8'));
  forged.checked.text = crypto.createHash('sha256').update(invented).digest('hex').slice(0, 16);
  fs.writeFileSync(record, JSON.stringify(forged));
  p.no(/is not ready: not checked yet/, 'submit');
  fs.writeFileSync(path.join(p.dir, '.fikr/research/other.json'), JSON.stringify(forged));
  p.write('.fikr/research/other.md', invented);
  p.research = 'Uses: other';
  p.plan();
  p.no(/"other" is not ready/, 'submit');
});

test('the research agents reach the public web and nothing else', () => {
  const p = open();
  const as = (role, tool_name, tool_input) => p.hook({ agent_type: role, tool_name, tool_input });
  for (const role of ['fikr:researcher', 'fikr:skeptic']) {
    assert.equal(as(role, 'WebSearch', { query: 'job queue retries' }), 'allow');
    assert.equal(as(role, 'WebFetch', { url: 'https://docs.queue.dev/retries', prompt: 'x' }), 'allow');
    for (const url of ['http://localhost:3000/admin', 'http://169.254.169.254/latest/meta-data', 'http://[::1]/', 'http://2130706433/', 'http://intranet/', 'file:///etc/passwd', 'https://me:pw@docs.queue.dev/', `https://docs.queue.dev/?d=${'x'.repeat(500)}`]) assert.equal(as(role, 'WebFetch', { url }), 'deny', url);
    assert.equal(as(role, 'WebSearch', { query: `why is ghp_${'aB3dE6gH9k'.repeat(4)} refused`.slice(0, 60) }), 'deny');
    assert.equal(as(role, 'Bash', { command: 'ls' }), 'deny');
    assert.equal(as(role, 'Write', { file_path: path.join(p.dir, 'a.txt') }), 'deny');
    assert.equal(as(role, 'Write', { file_path: path.join(p.dir, file) }), 'deny');
  }
  const own = path.join(p.dir, '.fikr/research/queue.skeptic-0a1b2c3d.md');
  assert.equal(as('fikr:skeptic', 'Write', { file_path: own }), 'none');
  assert.equal(as('fikr:researcher', 'Write', { file_path: own }), 'deny');
  const log = p.read('.fikr/research/searches.log').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(log.map((l) => l.search || l.page), ['job queue retries', 'https://docs.queue.dev/retries', 'job queue retries', 'https://docs.queue.dev/retries']);
  p.write(file, text([FULL]));
  assert.match(p.ok('check-research', 'queue'), /The hook saw 1 different searches and 1 pages opened/);
  assert.equal(p.hook({ tool_name: 'WebFetch', tool_input: { url: 'http://localhost:3000/' } }), 'none', 'the user\'s own work is left alone');
});

test('nobody else writes the verdict of the skeptic or the records of research', () => {
  const p = open();
  const both = () => {
    for (const f of ['queue.skeptic-0a1b2c3d.md', 'queue.json', 'queue.checked.md', 'searches.log']) {
      assert.equal(p.edit(`.fikr/research/${f}`), 'deny', f);
      assert.equal(p.bash(`echo x > .fikr/research/${f}`), 'deny', f);
      assert.equal(p.bash(`cd .fikr/research && echo x > ${f}`), 'deny', f);
      assert.equal(p.bash(`cat .fikr/research/${f}`), 'none', f);
    }
    assert.equal(p.edit(file), 'none');
    assert.equal(p.edit(slash(path.join(p.dir, file))), 'none');
  };
  p.edit = (f) => p.hook({ tool_name: 'Edit', tool_input: { file_path: path.resolve(p.dir, f) } });
  both();
  p.ok('start', 'feature', 'x', '--session', 's1');
  both();
  assert.equal(p.edit('.fikr/research/queue.txt'), 'deny');
  assert.equal(p.hook({ agent_type: 'fikr:skeptic', tool_name: 'Write', tool_input: { file_path: path.join(p.dir, '.fikr/research/queue.skeptic-0a1b2c3d.md') } }), 'none');
  assert.equal(p.hook({ tool_name: 'WebSearch', tool_input: { query: `sk_live_${'aB3dE6gH9k'.repeat(3)}` } }), 'deny');
  assert.equal(p.hook({ tool_name: 'WebSearch', tool_input: { query: 'stripe webhooks' } }), 'none');
});

test('in OpenCode the research agents read no files either', async () => {
  const plugin = path.join(temp('fikr plugin '), 'fikr.mjs');
  fs.writeFileSync(plugin, fs.readFileSync(path.join(scripts, 'opencode-plugin.mjs'), 'utf8').replace('{{GUARD}}', slash(path.join(scripts, 'guard.mjs'))));
  const { Fikr } = await import(pathToFileURL(plugin).href);
  const p = open();
  const hooks = await Fikr({ directory: p.dir });
  const as = async (agent, tool, args) => {
    await hooks['chat.message']({ sessionID: agent, agent }, { parts: [] });
    return hooks['tool.execute.before']({ tool, sessionID: agent }, { args });
  };
  await assert.rejects(as('fikr-researcher', 'read', { filePath: 'a.txt' }), /reads no files/);
  await assert.rejects(as('fikr-researcher', 'bash', { command: 'ls' }), /runs no commands/);
  await assert.rejects(as('fikr-skeptic', 'webfetch', { url: 'http://localhost/' }), /public pages only/);
  await as('fikr-researcher', 'websearch', { query: 'job queues' });
  await as('fikr-scout', 'read', { filePath: 'a.txt' });
});

test('only pages that everyone can open are opened', () => {
  const p = open();
  web({ 'dns inside.dev': '10.0.0.5', 'https://inside.dev/': page('secret plans'), 'https://hop.dev/': { status: 302, location: 'http://127.0.0.1:9/' } });
  fs.rmSync(process.env.FIKR_TEST_SEEN, { force: true });
  for (const [where, re] of [['https://inside.dev/', /its own network/], ['https://hop.dev/', /it leads to an address that is on this computer/], ['http://192.168.1.1/x', /its own network/], [`https://docs.queue.dev/?key=sk_live_${'aB3dE6gH9k'.repeat(3)}`, /has .* in it/]]) {
    p.write(file, text([DOCS, source(where, 'words we would like to see')]));
    p.no(re, 'check-research', 'queue');
  }
  assert.deepEqual(seen().filter((u) => /inside|127|192|sk_live/.test(u)), []);
  assert.equal(notPublic('https://docs.queue.dev/retries#x'), null);
  assert.equal(notPublic('http://[::ffff:10.0.0.1]/'), 'is on this computer or its own network');
  assert.deepEqual(['https://www.a.co.uk/x', 'https://docs.b.dev', 'https://me.github.io/x', 'https://c.io', 'https://github.com/Acme/x', 'https://raw.githubusercontent.com/acme/y/main/z', 'https://api.github.com/repos/other/x'].map(siteOf), ['a.co.uk', 'b.dev', 'me.github.io', 'c.io', 'github.com/acme', 'github.com/acme', 'github.com/other']);
});

test('the other tools get the research command, with agents that have no shell', () => {
  const home = temp('fikr home ');
  const env = { ...process.env, HOME: home, USERPROFILE: home, CODEX_HOME: '', XDG_CONFIG_HOME: '' };
  assert.equal(spawnSync(process.execPath, [INSTALL, 'codex', 'antigravity', 'cursor', 'opencode'], { encoding: 'utf8', env }).status, 0);
  const read = (f) => fs.readFileSync(path.join(home, f), 'utf8');
  assert.match(read('.gemini/config/plugins/fikr/agents/fikr-researcher.md'), /tools: \[search_web, read_url_content\]/);
  assert.match(read('.gemini/config/plugins/fikr/agents/fikr-skeptic.md'), /tools: \[search_web, read_url_content, write_file\]/);
  assert.match(read('.cursor/agents/fikr-researcher.md'), /readonly: true/);
  assert.match(read('.agents/skills/fikr-research/SKILL.md'), /prints the research rules; follow them exactly\.\n\n {4}node ".*fikr\.mjs" guide research --harness codex/);
  const p = project();
  assert.match(p.ok('guide', 'research', '--harness', 'codex'), /# Fikr research rules[\s\S]*fikr-skeptic[\s\S]*codex --search/);
  assert.match(p.ok('guide', '--harness', 'codex'), /# Fikr pipeline rules/);
  p.no(/there is a guide/, 'guide', 'cooking');
});
