// Research that can be checked: reads a research file, and looks up on the real page whether each quote is there.
import dns from 'node:dns';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { hint, scanLine, scanPath } from './secrets.mjs';

/** The kinds of source there are to look in. */
export const SOURCES = {
  docs: 'official documentation, changelogs and migration guides',
  code: 'source code, issues and discussions of the projects involved',
  packages: 'package registries: versions, upkeep, size, licence',
  security: 'advisories and known weaknesses',
  standards: 'standards, specifications and laws',
  papers: 'research papers',
  practice: 'teams that run it: engineering blogs, post-mortems, benchmarks, talks',
  forums: 'forums, and question and answer sites',
  products: 'how comparable products solve it',
  project: 'this project: its code, its history, its own documents',
};
const FIRST_HAND = ['docs', 'code', 'packages', 'security', 'standards', 'papers', 'project'];
/** Pages of these kinds show how things are now, so they often have no date. */
const LIVE = ['docs', 'code', 'packages'];
/** What each depth asks for: pages and sites where the quote was found, and how many claims it may make at most. */
export const DEPTHS = {
  quick: { pages: 2, sites: 1, claims: 6, skeptic: false },
  normal: { pages: 5, sites: 3, claims: 12, skeptic: true },
  deep: { pages: 10, sites: 5, claims: 20, skeptic: true },
};
/** After this many days the world has probably moved on. */
export const STALE_DAYS = 90;
const QUOTE_MAX = 300;
const URL_MAX = 400;
const PAGE_MAX = 8 << 20;
const PAGE_TIMEOUT_MS = 12000;
const AT_ONCE = 8;

// --- Reading the file ------------------------------------------------------
const said = (text, min = 12) => (text || '').replace(/<[^>\n]*>/g, '').replace(/[^\p{L}\p{N}]/gu, '').length >= min;
const section = (text, name) => text.split(new RegExp(`^## ${name}\\b.*$`, 'm'))[1]?.split(/^## /m)[0].trim() || '';
const unquote = (text) => text.trim().replace(/^(["'`])([\s\S]*)\1$|^[\u201c\u201e]([\s\S]*)[\u201d\u201c]$|^\u00ab([\s\S]*)\u00bb$/, (_, mark, a, b, c) => a ?? b ?? c).trim();

/** One claim: what it says, whether the answer rests on it, and what shows it. */
function claim(part) {
  const [, id, text] = part.match(/^### (C\d+)\s*[:.\u2013\u2014-]\s*(.*)/) || [];
  const evidence = [];
  for (const block of part.split(/^\s*[-*]\s+(?=\**(?:Source|Tried)\b)/mi).slice(1)) {
    const [first, ...rest] = block.split('\n');
    const [, tried] = block.match(/^\**Tried\**\s*:\**\s*([\s\S]*)/i) || [];
    if (tried !== undefined) { evidence.push({ tried: tried.trim() }); continue; }
    const line = first.replace(/^\**Source\**\s*:\**\s*/i, '').trim();
    const [, where, kind, date = ''] = line.match(/^(.*?)\s*\(\s*([a-z]+)\s*(?:,\s*([^()]*))?\)\s*$/i) || [null, line];
    const quote = rest.join('\n').match(/^\s*(?:[-*]\s+)?\**Quote\**\s*:\**\s*([\s\S]*?)(?=\n\s*\n|\n\s*\**[A-Z][a-z]+\**\s*:|$(?![\s\S]))/m)?.[1] || '';
    evidence.push({
      where: where.replace(/^\[[^\]]*\]\((.*)\)$/, '$1').replace(/^[<`]|[>`]$/g, '').trim(),
      kind: kind?.toLowerCase(), date: date.trim().toLowerCase(), quote: unquote(quote.replace(/^\s*>\s?/gm, '').replace(/\s+/g, ' ')),
    });
  }
  return { id, text: (text || '').trim(), decides: /^\s*\**Decides\**\s*:\**\s*yes\b/im.test(part), disputed: part.match(/^\s*\**Disputed\**\s*:\**\s*(.+)$/im)?.[1].trim(), evidence };
}

/** Takes a research file apart. */
export function parse(text) {
  const answer = section(text, 'Answer');
  return {
    question: text.match(/^# (.+)$/m)?.[1].trim() || '',
    depth: text.match(/^\s*\**Depth\**\s*:\**\s*(\w+)/im)?.[1].toLowerCase(),
    answer, disputed: answer.match(/^\s*\**Disputed\**\s*:\**\s*(.+)$/im)?.[1].trim(),
    options: section(text, 'Options'), against: section(text, 'Against'), missing: section(text, 'Not found'),
    claims: section(text, 'Claims').split(/^(?=### )/m).filter((p) => p.startsWith('### ')).map(claim),
    looked: Object.fromEntries([...section(text, 'Looked in').matchAll(/^\s*[-*]\s+\**([a-z]+)\**\s*:\**\s*(.*)$/gim)].map(([, kind, what]) => [kind.toLowerCase(), what.trim()])),
  };
}

const isWeb = (where) => /^[a-z][a-z0-9+.-]*:\/\//i.test(where);
/** When a source is from, as a time. NaN when it does not say. */
const when = (date) => (/^\d{4}(-\d\d){0,2}$/.test(date) ? Date.parse(date.length === 4 ? `${date}-01-01` : date.length === 7 ? `${date}-01` : date) : NaN);

/** What is missing or wrong in the file itself, before any page is opened. */
export function gaps(r) {
  const wrong = [];
  const need = DEPTHS[r.depth];
  if (!need) wrong.push(`it needs a line "Depth: ${Object.keys(DEPTHS).join('", "Depth: ')}".`);
  if (!said(r.answer)) wrong.push('"## Answer" is empty.');
  const options = r.options.match(/^\s*([-*]|\d+[.)])\s+\S/gm) || [];
  if (options.length < 2 && !said(r.options.match(/^\s*None\s*:(.*)$/im)?.[1])) wrong.push('"## Options" needs at least two, one line each, so that the answer is a choice. If the question is not about a choice, write "None: <why>".');
  if (!said(r.against, 20)) wrong.push('"## Against" must say what speaks against the answer, and what would change it.');
  if (!r.claims.length) wrong.push('"## Claims" has no claim. Write each as "### C1: <one sentence that can be checked>".');
  if (need && r.claims.length > need.claims) wrong.push(`it makes ${r.claims.length} claims, and ${need.claims} is the most at this depth. Keep those that the answer rests on: the more there are, the less each is checked.`);
  if (new Set(r.claims.map((c) => c.id)).size !== r.claims.length) wrong.push('two claims have the same number.');
  if (r.claims.length && !r.claims.some((c) => c.decides)) wrong.push('no claim has the line "Decides: yes", so nothing shows what the answer rests on.');
  const kinds = Object.keys(SOURCES);
  const unread = r.depth === 'quick' ? [] : kinds.filter((k) => !said(r.looked[k], 3));
  if (unread.length) wrong.push(`"## Looked in" must have a line for each kind of source, also when there was nothing, or when it does not matter here and why. Missing: ${unread.join(', ')}.`);
  for (const c of r.claims) {
    const of = c.id || 'a claim';
    if (!c.id || !said(c.text)) wrong.push(`${of} says nothing. Write "### C1: <one sentence that can be checked>".`);
    if (!c.evidence.length) wrong.push(`${of} has no "- Source:" or "- Tried:" line.`);
    for (const e of c.evidence) {
      if (e.tried !== undefined) { if (!said(e.tried, 20)) wrong.push(`${of}: "Tried:" needs what was run and what it showed.`); continue; }
      if (!kinds.includes(e.kind)) { wrong.push(`${of}: "${e.where.slice(0, 100)}" needs its kind and date behind it, such as (docs, 2026-05-01) or (forums, undated). The kinds are ${kinds.join(', ')}.`); continue; }
      if ((e.kind === 'project') === isWeb(e.where)) wrong.push(`${of}: ${e.where.slice(0, 100)} is ${isWeb(e.where) ? 'on the web, so "project" is not its kind' : 'not a full web address. Only the kind "project" takes a path'}.`);
      if (e.kind !== 'project' && e.date !== 'undated' && !(when(e.date) <= Date.now() + 86400000)) wrong.push(`${of}: ${e.where.slice(0, 100)} needs the date of the page as 2026, 2026-05 or 2026-05-01, or "undated".`);
      if (/^none\b/i.test(e.quote)) { e.quote = null; continue; }
      if (!said(e.quote, 10)) wrong.push(`${of}: ${e.where.slice(0, 100)} needs a line "Quote:" with the exact words on the page that show it.`);
      else if (e.quote.length > QUOTE_MAX) wrong.push(`${of}: the quote from ${e.where.slice(0, 100)} is ${e.quote.length} characters long. Take the ${QUOTE_MAX} that matter.`);
      else if (/\u2026|\[\s*\.\.\.\s*\]|\s\.\.\.\s/.test(e.quote)) wrong.push(`${of}: the quote from ${e.where.slice(0, 100)} leaves words out. Quote one unbroken piece.`);
    }
  }
  return wrong;
}

// --- Comparing words -------------------------------------------------------
/** Letters and digits only, so that spacing, markup, quotation marks and dashes make no difference. 3.9 stays apart from 39. */
export const plain = (text) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/(\d)\.(?=\d)/g, '$1point').replace(/[^\p{L}\p{N}%]/gu, '');
const char = (n) => { try { return String.fromCodePoint(n); } catch { return ''; } };
const entities = (text) => text.replace(/&#(\d+);/g, (_, n) => char(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => char(parseInt(n, 16)))
  .replace(/&([a-z])(?:acute|grave|circ|uml|tilde|cedil|ring|caron|slash);/gi, '$1').replace(/&(lt|gt|amp|quot|apos);/g, (_, n) => ({ lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" })[n]).replace(/&[a-z]+\d*;/gi, ' ');
const BREAKS = /^(p|div|li|ul|ol|h[1-6]|tr|td|th|table|br|pre|section|article|header|footer|blockquote|dt|dd|title)$/;
/** A page without its markup and without the content of the elements in `skip`. It goes through the page once, however it is built. */
function strip(html, skip = []) {
  const lower = html.toLowerCase();
  const out = [];
  let at = 0;
  for (;;) {
    const open = html.indexOf('<', at);
    if (open < 0) break;
    out.push(html.slice(at, open));
    if (html.startsWith('<!--', open)) {
      const end = html.indexOf('-->', open + 4);
      if (end < 0) return entities(out.join(''));
      at = end + 3;
      continue;
    }
    const [, name] = html.slice(open, open + 24).match(/^<\/?([a-z][a-z0-9-]*)/i) || [];
    if (!name) { out.push('<'); at = open + 1; continue; }
    const tag = name.toLowerCase();
    const close = skip.includes(tag) && html[open + 1] !== '/' ? lower.indexOf(`</${tag}`, open) : open;
    const end = close < 0 ? -1 : html.indexOf('>', close);
    if (end < 0) return entities(out.join(''));
    if (BREAKS.test(tag)) out.push('\n');
    at = end + 1;
  }
  return entities(out.join('') + html.slice(at));
}
/** The text of a page, in every form in which its words may be there. */
function forms(body, isHtml) {
  // Many sites carry their text as data inside a script, with its own way of writing special characters.
  const data = strip(body.replace(/\\u([0-9a-f]{4})/gi, (_, n) => char(parseInt(n, 16))).replace(/\\[nrt]/g, ' ').replace(/\\(.)/g, '$1'));
  const unlinked = (text) => text.replace(/\]\([^()\s]{0,500}\)/g, '');
  const hidden = ['script', 'style', 'template'];
  return isHtml ? [strip(body, hidden), strip(body, [...hidden, 'sup']), data] : [body, unlinked(body), data, unlinked(data)];
}
/** The piece of a page that has most words in common with the quote, or null when none comes close. */
function nearest(text, quote) {
  const words = (t) => new Set(t.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []);
  const wanted = words(quote);
  let best = null;
  for (const piece of text.split(/\n+|(?<=[.!?])\s+/)) {
    if (piece.length < 15 || piece.length > 2000) continue;
    const has = words(piece);
    const score = [...wanted].filter((w) => has.has(w)).length / (wanted.size || 1);
    if (score >= 0.5 && score > (best?.score || 0)) best = { score, piece };
  }
  return best && best.piece.replace(/\s+/g, ' ').trim().slice(0, 240);
}

// --- Opening pages ---------------------------------------------------------
const INSIDE = new net.BlockList();
for (const [from, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]]) INSIDE.addSubnet(from, bits, 'ipv4');
for (const [from, bits] of [['::', 127], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['64:ff9b::', 96]]) INSIDE.addSubnet(from, bits, 'ipv6');
const isInside = (ip) => INSIDE.check(ip, net.isIPv6(ip) ? 'ipv6' : 'ipv4');

/** Why an address is not one to open for research, or null. Pages on this computer or its network are none of its business. */
export function notPublic(address) {
  let url;
  try { url = new URL(address); } catch { return 'is not a web address'; }
  if (!/^https?:$/.test(url.protocol)) return 'is not a web address';
  if (url.username || url.password) return 'has a login in it';
  if (url.href.length > URL_MAX) return `is longer than ${URL_MAX} characters`;
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (net.isIP(host) ? isInside(host) : !host.includes('.') || /\.(local|localhost|internal|intranet|lan|home|corp|test|invalid|example)$/i.test(host)) return 'is on this computer or its own network';
  const [secret] = scanLine('address', url.href);
  return secret ? `has ${secret.what} in it (${hint(secret)})` : null;
}

/** The same content at an address that a script can read. */
function readable(address) {
  const url = new URL(address);
  const host = url.hostname.replace(/^www\./, '');
  const parts = url.pathname.split('/').filter(Boolean);
  if (host === 'github.com' && parts[2] === 'blob' && parts.length > 4) return `https://raw.githubusercontent.com/${[...parts.slice(0, 2), ...parts.slice(3)].join('/')}`;
  if (host === 'npmjs.com' && parts[0] === 'package' && parts[1]) return `https://registry.npmjs.org/${parts[1].startsWith('@') ? `${parts[1]}%2f${parts[2]}` : parts[1]}`;
  if (host === 'crates.io' && parts[0] === 'crates' && parts[1]) return `https://crates.io/api/v1/crates/${parts[1]}`;
  return address;
}

/** Whether the machine reaches the web through a proxy, which then looks up the names. */
const proxied = () => Boolean(process.env.NODE_USE_ENV_PROXY && (process.env.HTTPS_PROXY || process.env.https_proxy));

/** Opens a page. Returns {body, isHtml}, {gone} when there is no such page, {closed} when it cannot be read from here, or {refused}. */
async function open(address) {
  let at = readable(address);
  const signal = AbortSignal.timeout(PAGE_TIMEOUT_MS);
  try {
    for (let hops = 0; hops < 6; hops++) {
      const bad = notPublic(at);
      if (bad) return hops ? { closed: `it leads to an address that ${bad}` } : { refused: bad };
      if (!proxied()) {
        const ips = await dns.promises.lookup(new URL(at).hostname.replace(/^\[|\]$/g, ''), { all: true });
        if (ips.some(({ address: ip }) => isInside(ip))) return { refused: 'is on this computer or its own network' };
      }
      const r = await fetch(at, { redirect: 'manual', signal, headers: { 'user-agent': 'Fikr research check (reads one page to confirm a quote)', accept: 'text/html,application/json,text/plain,*/*;q=0.5' } });
      if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { at = new URL(r.headers.get('location'), at).href; continue; }
      if (r.status === 404 || r.status === 410) return { gone: `there is no such page (it answered ${r.status})` };
      if (!r.ok) return { closed: `the site answered ${r.status}` };
      const type = r.headers.get('content-type') || '';
      if (/pdf/i.test(type)) return { closed: 'it is a PDF, which this script cannot read. Cite its web page if there is one: arxiv.org/html/<number> or arxiv.org/abs/<number> for a paper on arXiv' };
      if (/^(image|audio|video|font)\/|octet-stream|zip/i.test(type)) return { closed: `it is not text (${type})` };
      const chunks = [];
      let size = 0;
      for await (const chunk of r.body || []) { chunks.push(chunk); size += chunk.length; if (size > PAGE_MAX) break; }
      const bytes = Buffer.concat(chunks);
      const isHtml = /html/i.test(type) || (!/json|plain|markdown/i.test(type) && /<html|<!doctype/i.test(bytes.toString('latin1', 0, 2000)));
      const named = (type.match(/charset=["']?([\w-]+)/i) || (isHtml && bytes.toString('latin1', 0, 2000).match(/<meta[^>]+charset=["']?([\w-]+)/i)) || [])[1] || 'utf-8';
      let decoder;
      try { decoder = new TextDecoder(named); } catch { decoder = new TextDecoder(); }
      return { body: decoder.decode(bytes), isHtml };
    }
    return { closed: 'it only leads from one address to the next' };
  } catch (e) {
    const code = e.cause?.code || e.code || '';
    if (code === 'ENOTFOUND') return { gone: 'there is no such site', offline: true };
    return { closed: e.name === 'TimeoutError' ? 'it did not answer in time' : `it could not be reached (${code || e.message})`, offline: true };
  }
}

/** Judges one quote against a page or a file of the project. */
function compare(page, quote) {
  if (page.refused) return { state: 'refused', why: page.refused };
  if (page.gone) return { state: 'gone', why: page.gone, offline: page.offline };
  if (page.closed) return { state: 'closed', why: page.closed, offline: page.offline };
  if (quote === null) return { state: 'closed', why: 'no quote was given' };
  page.texts ??= forms(page.body, page.isHtml);
  page.words ??= page.texts.map(plain);
  if (page.words.some((t) => t.includes(plain(quote)))) return { state: 'confirmed' };
  if (page.isHtml && page.words[0].length < 600) return { state: 'closed', why: 'its text shows only in a browser' };
  return { state: 'missing', near: nearest(page.texts[0], quote) };
}

/** Reads a file of the project that a claim points at. */
function local(root, where) {
  const rel = where.replace(/:\d+(-\d+)?$/, '');
  const full = path.resolve(root, rel);
  const inside = path.relative(root, full).replace(/\\/g, '/');
  if (!inside || inside.startsWith('..') || path.isAbsolute(inside)) return { refused: 'is outside the project' };
  if (scanPath(inside)?.sure) return { refused: 'is a file that may hold secrets' };
  try { return { body: fs.readFileSync(full, 'utf8'), isHtml: false }; } catch { return { gone: 'there is no such file in the project' }; }
}

/** Looks every quote up. `known` holds the results of the last day, by keyOf(). Adds {state, why, near} to each piece of evidence, and returns why when the web cannot be reached at all. */
export async function lookUp(r, root, known = {}) {
  const pages = new Map();
  const jobs = [];
  for (const e of r.claims.flatMap((c) => c.evidence)) {
    if (e.tried !== undefined) { e.state = 'tried'; continue; }
    if (e.kind === 'project') { Object.assign(e, compare(local(root, e.where), e.quote)); continue; }
    if (known[keyOf(e)]) { e.state = 'confirmed'; continue; }
    if (!pages.has(e.where)) pages.set(e.where, []);
    pages.get(e.where).push(e);
  }
  for (const [where, all] of pages) jobs.push(async () => { const page = await open(where); for (const e of all) Object.assign(e, compare(page, e.quote)); });
  await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (jobs.length) await jobs.shift()(); }));
  const tried = [...pages.values()].flat();
  return tried.length && !Object.keys(known).length && tried.every((e) => e.offline) ? tried[0].why : null;
}
/** Identifies a quote on a page. */
export const keyOf = (e) => `${e.where} ${plain(e.quote || '')}`;

/** Who is behind an address: the owner on GitHub and GitLab, otherwise the last two parts of the name, or three where the country has its own second level. */
export function siteOf(where) {
  const url = new URL(where);
  const git = url.hostname.match(/^(?:www\.|raw\.|api\.)?(github|gitlab)(?:usercontent)?\.com$/);
  const owner = url.pathname.replace(/^\/repos(?=\/)/, '').split('/')[1];
  if (git && owner) return `${git[1]}.com/${owner.toLowerCase()}`;
  const parts = url.hostname.replace(/^www\./, '').split('.');
  if (/^(github|gitlab)\.io$|^(vercel|netlify|pages|workers)\.(app|dev)$|^(substack|medium|blogspot|wordpress)\.com$/.test(parts.slice(-2).join('.'))) return parts.slice(-3).join('.');
  return parts.slice(parts.length > 2 && parts.at(-1).length === 2 && parts.at(-2).length <= 3 ? -3 : -2).join('.');
}

/** What the look-up found, counted, and what stands in the way of relying on it. */
export function weigh(r) {
  const need = DEPTHS[r.depth];
  const web = r.claims.flatMap((c) => c.evidence).filter((e) => e.state === 'confirmed' && e.kind !== 'project');
  const pages = new Set(web.map((e) => e.where.replace(/#.*$/, '')));
  const sites = new Set(web.map((e) => siteOf(e.where)));
  const wrong = [];
  for (const c of r.claims) {
    for (const e of c.evidence) {
      const what = `${c.id}: ${e.where?.slice(0, 160)}`;
      if (e.state === 'missing') wrong.push(`${what} does not say "${e.quote.slice(0, 120)}".${e.near ? ` The closest text there: "${e.near}"` : ' Nothing on the page comes close.'}`);
      if (e.state === 'gone') wrong.push(`${what}: ${e.why}.`);
      if (e.state === 'refused') wrong.push(`${what} ${e.why}.`);
    }
    const good = c.evidence.filter((e) => ['confirmed', 'tried'].includes(e.state));
    c.confirmed = good.length > 0;
    if (!c.decides || wrong.some((w) => w.startsWith(`${c.id}:`))) continue;
    if (!good.length) wrong.push(`${c.id}: the answer rests on this, and none of its sources could be confirmed (${c.evidence.map((e) => e.why).filter(Boolean).join('; ')}). Find one that can be read, try it out, or let the answer not rest on it.`);
    else if (!good.some((e) => e.state === 'tried' || FIRST_HAND.includes(e.kind)) && new Set(good.map((e) => siteOf(e.where))).size < 2) wrong.push(`${c.id}: the answer rests on this, and only ${siteOf(good[0].where)} says so (${good[0].kind}). Find a first-hand source, a second site, or try it out.`);
  }
  if (!wrong.length && (pages.size < need.pages || sites.size < need.sites)) {
    wrong.push(`only ${pages.size} page(s) on ${sites.size} site(s) were confirmed, and depth ${r.depth} asks for ${need.pages} on ${need.sites}. Look further${r.depth === 'quick' ? '' : ', or lower the depth, which the user will see'}.`);
  }
  return { wrong, pages: pages.size, sites: sites.size };
}

/** What makes a claim weaker than it looks, in a few words, or an empty list. */
export function weak(c) {
  const web = c.evidence.filter((e) => e.state === 'confirmed' && e.kind !== 'project');
  const dates = web.map((e) => when(e.date)).filter((t) => !Number.isNaN(t));
  return [
    ...(c.confirmed ? [] : [`not confirmed: ${c.evidence.map((e) => e.why).filter(Boolean).join('; ')}`]),
    ...(web.length && web.every((e) => e.date === 'undated' && !LIVE.includes(e.kind)) ? ['no source has a date'] : []),
    ...(dates.length === web.length && dates.length && !web.some((e) => e.kind === 'standards') && Date.now() - Math.max(...dates) > 2 * 365 * 86400000 ? [`the newest source is from ${new Date(Math.max(...dates)).getUTCFullYear()}`] : []),
    ...(c.evidence.every((e) => e.tried !== undefined) ? ['shown only by a trial here, which no script checked'] : []),
  ];
}

// --- The skeptic -----------------------------------------------------------
/** Reads the skeptic's file: a verdict for each claim and for the answer, and which of them are missing. */
export function verdicts(text, claims) {
  const of = (id, words) => {
    const [, word, why = ''] = text.match(new RegExp(`^[\\s>*_#-]*${id}[\\s*_]*[:.][\\s*_]*(${words})\\b[\\s*_:.,;\u2013\u2014-]*(.*)$`, 'im')) || [];
    return word && said(why, 8) ? { word: word.toLowerCase(), why: why.trim() } : null;
  };
  const found = Object.fromEntries(claims.map((c) => [c.id, of(c.id, 'supported|partly|wrong')]));
  found.Answer = of('Answer', 'holds|doubtful|fails');
  return { found, silent: Object.keys(found).filter((k) => !found[k]) };
}
