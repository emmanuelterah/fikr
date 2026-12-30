// Puts what the map knows into words: short, with paths and line numbers that an agent can open at once.
import path from 'node:path';
import { isTestFile } from './integrity.mjs';
import { find, impact, lookalikes, overview, partners, similar, testsOf, uses } from './map.mjs';
import { langOf } from './standards.mjs';

const LANGUAGES = { js: 'JavaScript and TypeScript', py: 'Python', go: 'Go', java: 'Java', kt: 'Kotlin', cs: 'C#', php: 'PHP', rb: 'Ruby', dart: 'Dart', rs: 'Rust' };
const many = (n) => n.toLocaleString('en-US');
/** The first few of a list, and how many more there are. */
const some = (list, most, by = (x) => x) => [...list.slice(0, most).map(by), ...(list.length > most ? [`and ${many(list.length - most)} more`] : [])];
/** Files near the given one first, since those are the likeliest to matter for it. */
function near(file, list) {
  const own = file.split('/');
  const shared = (f) => { const p = f.split('/'); let i = 0; while (i < p.length && p[i] === own[i]) i++; return i; };
  return list.map((f) => [f, shared(f)]).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([f]) => f);
}
const isLoaded = (file) => /(^|\/)(index|main|app|server|cli|manage|wsgi|asgi|route|page|layout|middleware|conftest|setup|__main__|program|application)\.\w+$|(^|\/)(pages|routes|migrations?|migrate|views|commands|plugins|bin|scripts|config|initializers|e2e|stories)\/|\.config\.|\.stories\.|\.d\.ts$/i.test(file);

/** The whole project in about 40 lines. */
export function whole(map) {
  const code = map.all().filter((f) => langOf(f));
  const by = new Map();
  for (const f of code) by.set(langOf(f), (by.get(langOf(f)) || 0) + 1);
  const infos = code.filter((f) => !isTestFile(f)).map((f) => [f, map.file(f)]);
  const used = infos.filter(([, i]) => i.in.length > 4).sort((a, b) => b[1].in.length - a[1].in.length);
  const starts = infos.filter(([f, i]) => !i.in.length && i.out.length && /(^|\/)(index|main|app|server|cli|manage|wsgi|asgi|program|application|worker)\.\w+$/i.test(f)).sort((a, b) => a[0].split('/').length - b[0].split('/').length || b[1].out.length - a[1].out.length);
  const tests = code.filter(isTestFile);
  const typical = tests.filter((f) => /test|spec/i.test(path.posix.basename(f)));
  const tools = infos.filter(([, i]) => i.g).map(([f]) => f);
  const folders = overview(map);
  const width = Math.max(...folders.map(([d]) => d.length), 10) + 2;
  return [
    `${many(map.size)} files. ${[...by].sort((a, b) => b[1] - a[1]).map(([l, n]) => `${LANGUAGES[l]} ${many(n)}`).join(', ')}.`,
    'Where they are:', ...folders.map(([d, files]) => `  ${d.padEnd(width)}${many(files.length)}`),
    ...(starts.length ? ['Where it starts:', ...some(starts.map(([f]) => f), 6).map((l) => `  ${l}`)] : []),
    ...(used.length ? ['Used by the most files, so a change here reaches far:', ...used.slice(0, 10).map(([f, i]) => `  ${f} (${many(i.in.length)})`)] : []),
    `Tests: ${many(tests.length)} files${typical.length ? `, such as ${typical[Math.floor(typical.length / 2)]}` : ''}.`,
    ...(tools.length ? [`Written by tools, so change their source and not them: ${some(tools, 5).join(', ')}.`] : []),
  ];
}

/** The likeliest places for a question in plain words. */
export function places(map, question) {
  const { asked, files, documents, alike } = find(map, question);
  if (!files.length) return [asked.length ? 'Nothing in this project has those words. Try others: what it is called on the screen, in the database or in an error message.' : 'Ask with the words of the subject, such as: map find "invoice due date".'];
  return [
    'Likeliest first:',
    ...files.flatMap(({ file, info, hits }, n) => {
      const tests = isTestFile(file) ? [] : testsOf(map, file, info);
      return [`${n + 1}. ${file}${info.in.length ? `  (used by ${many(info.in.length)})` : ''}${info.g ? '  (a tool writes it)' : ''}`, ...(hits.length ? [`     ${hits.map(([name, , line, end]) => `${line}-${end} ${name}`).join(', ')}`] : []), ...(tests.length ? [`     tests: ${some(tests, 2).join(', ')}`] : [])];
    }),
    ...(documents.length ? [`Documents: ${documents.join(', ')}`] : []),
    ...(alike.length ? ['Similar work before, to see how it is done here (git show <id>):', ...alike.map((c) => `  ${c.id} ${c.date} ${c.subject.slice(0, 100)}${c.files.length ? `  -> ${some(c.files.map(map.path), 4).join(', ')}` : ''}`)] : []),
    'These are guesses from words. Open them before you rely on them, and use your own search for exact text.',
  ];
}

/** One file: what is in it, who uses it, and what goes with it. `short` leaves out what a builder can see by opening it. */
export function one(map, file, { short = false } = {}) {
  const info = map.file(file);
  const by = near(file, info.in.map(map.path));
  const users = by.filter((f) => !isTestFile(f));
  const tests = testsOf(map, file, info);
  const with_ = partners(map, file).filter((p) => p.share >= 0.2 && p.times >= 3).slice(0, 6);
  const twins = lookalikes(map, file);
  const inner = [];
  const rows = info.s.map(([name, kind, line, end]) => {
    while (inner.length && inner.at(-1) < line) inner.pop();
    const row = `  ${'  '.repeat(inner.length)}${line}-${end} ${kind} ${name}`;
    inner.push(end);
    return row;
  });
  const top = short ? rows.filter((r) => /^ {2}\d/.test(r)) : rows;
  return [
    `${file}  ${info.l ? `${many(info.l)} lines` : 'not read, only its name is on the map'}`,
    ...(info.g ? ['  A TOOL WRITES THIS FILE. Change what it is made from, and run the tool.'] : []),
    ...(top.length ? ['Declares, by line:', ...some(top, short ? 14 : 80, (r) => r)] : []),
    ...(info.out.length ? [`Uses ${info.out.length} file(s) here: ${some(near(file, info.out.map(map.path)), short ? 6 : 15).join(', ')}`] : []),
    users.length ? `Used by ${many(users.length)} file(s): ${some(users, short ? 8 : 20).join(', ')}` : isTestFile(file) || !langOf(file) ? '' : `Nothing in the project imports it.${isLoaded(file) ? ' A framework or a command loads files like this by their place.' : ' It may be loaded by its name, or no longer be in use. Find out before you build on it.'}`,
    ...(tests.length ? [`Tests: ${some(tests, short ? 4 : 10).join(', ')}`] : isTestFile(file) || !langOf(file) ? [] : ['Tests: none found by name or import.']),
    ...(with_.length ? [`Usually changes together with: ${with_.map((p) => `${p.file} (${p.times} of ${p.of} times)`).join(', ')}`] : []),
    ...(twins.length ? [`EASILY MISTAKEN FOR: ${twins.map((f) => `${f} (used by ${many(map.file(f).in.length)})`).join(', ')}. This one is used by ${many(info.in.length)}.`] : []),
  ].filter(Boolean);
}

/** Every place that uses a name. */
export function mentions(map, name) {
  const { declared, uses: found, said } = uses(map, name);
  if (!declared.length && !found.length) {
    const close = similar(map, name);
    return [`"${name}" is not in the code${said ? `, only in the text or comments of ${said} file(s)` : ''}.${close.length ? ` Did you mean ${close.join(', ')}?` : ''}`];
  }
  const files = new Set(found.map((u) => u.file));
  return [
    declared.length ? `Declared: ${some(declared, 8, (d) => `${d.file}:${d.line}-${d.end} (${d.kind})`).join(', ')}${declared.length > 1 ? '. More than one thing has this name, so look at which is meant.' : ''}` : 'Not declared here, so it comes from outside or is made at run time.',
    found.length ? `Used in ${many(files.size)} file(s), ${many(found.length)} line(s):` : 'Used nowhere else in code.',
    ...some(found, 60, (u) => `  ${u.file}:${u.line}  ${u.text}`),
    ...(said ? [`Also named in the text or comments of ${many(said)} other file(s), where it may be called by its name.`] : []),
  ];
}

/** What a change to these files reaches. */
export function reach(map, files) {
  const r = impact(map, files);
  const direct = [...r.direct.keys()];
  const further = r.further.reduce((a, b) => a + b, 0);
  const strong = r.partners.filter((p) => p.times >= 3).sort((a, b) => b.share - a.share).filter((p, i, all) => all.findIndex((q) => q.file === p.file) === i);
  return [
    direct.length ? `Used directly by ${many(direct.length)} file(s)${further ? `, and through those by ${many(further)} more` : ''}:` : 'No other file imports these.',
    ...some(near(files[0], direct), 25, (f) => `  ${f}  (uses ${some(r.direct.get(f).map((x) => path.posix.basename(x)), 3).join(', ')})`),
    r.tests.length ? `Tests that reach them: ${some(near(files[0], r.tests), 15).join(', ')}` : 'No test imports them or carries their name.',
    ...(strong.length ? ['Usually changed together with them, and not in your list:', ...strong.slice(0, 8).map((p) => `  ${p.file}  (${p.times} of the ${p.of} times that ${p.with} changed)`)] : []),
    'Links that are made at run time, by a name in a text or by a framework, are not on the map.',
  ];
}

const isStrong = (p) => p.times >= 4 && p.share >= 0.5;
/** What the lead should look at again in a plan, given the paths it names: [line]. */
export function advice(map, planned, covers) {
  const files = planned.filter((f) => map.file(f) && langOf(f));
  const infos = files.map((f) => [f, map.file(f)]);
  const left = new Map();
  for (const f of files) for (const p of partners(map, f)) if (isStrong(p) && !covers(p.file) && !isTestFile(p.file) && !left.has(p.file)) left.set(p.file, { ...p, with: f });
  return [
    ...infos.filter(([, i]) => i.g).map(([f]) => `${f} says that a tool writes it. Change what it is made from instead, unless you are sure.`),
    ...infos.flatMap(([f, i]) => lookalikes(map, f).map((t) => [f, i, t, map.file(t)])).filter(([, i, , t]) => !i.in.length || t.in.length > i.in.length).slice(0, 4).map(([f, i, t, other]) => `${f} (used by ${i.in.length}) has the same name as ${t} (used by ${other.in.length}). Is it the right one?`),
    ...[...left.values()].slice(0, 6).map((p) => `${p.file} changed in ${p.times} of the ${p.of} commits that changed ${p.with}, and the plan does not name it. Does it have to change as well?`),
    ...infos.map(([f, i]) => [f, i.in.map(map.path).filter((x) => !isTestFile(x) && !covers(x)).length]).filter(([, n]) => n >= 10).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([f, n]) => `${f} is used by ${many(n)} files outside the plan. Whatever they rely on has to stay as it is.`),
  ];
}
/** The part of the map that a plan is about, for whoever builds and reviews it. */
export function forPlan(map, planned) {
  const files = planned.filter((f) => map.file(f));
  const folders = planned.filter((f) => !map.file(f) && map.all().some((x) => x.startsWith(`${f}/`)));
  const fresh = planned.filter((f) => !files.includes(f) && !folders.includes(f));
  const inside = (d) => map.all().filter((x) => x.startsWith(`${d}/`)).map((f) => [f, map.file(f).in.length]).sort((a, b) => b[1] - a[1]);
  return [
    '# The map of this plan', '', 'Made by a script from the files as they were when the plan was submitted. For later changes, ask again with `map file <path>`, `map uses <name>` or `map impact <path>`.', '',
    ...files.slice(0, 15).flatMap((f) => [`## ${f}`, ...one(map, f, { short: true }).slice(1), '']),
    ...(files.length > 15 ? [`${files.length - 15} more files are in the plan. Ask for them one by one.`, ''] : []),
    ...folders.flatMap((d) => [`## ${d}/`, ...some(inside(d), 12, ([f, n]) => `- ${f}${n ? ` (used by ${n})` : ''}`), '']),
    ...(fresh.length ? ['## New', ...fresh.map((f) => `- ${f}`), ''] : []),
  ].join('\n');
}
