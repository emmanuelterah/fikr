// Loaded with --import by the research tests: a web made of the pages in the file that FIKR_TEST_WEB names.
import dns from 'node:dns';
import fs from 'node:fs';

const web = () => JSON.parse(fs.readFileSync(process.env.FIKR_TEST_WEB, 'utf8'));
const fail = (code) => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error(code), { code }) });

dns.promises.lookup = async (host) => {
  const known = Object.keys(web()).some((url) => url.startsWith('http') && new URL(url).hostname === host);
  if (!known) throw Object.assign(new Error('no such host'), { code: 'ENOTFOUND' });
  return [{ address: web()[`dns ${host}`] || '93.184.216.34', family: 4 }];
};
globalThis.fetch = async (url) => {
  const page = web()[url];
  if (process.env.FIKR_TEST_SEEN) fs.appendFileSync(process.env.FIKR_TEST_SEEN, `${url}\n`);
  if (page === undefined) return new Response('nothing', { status: 404 });
  if (page.error) throw fail(page.error);
  const { status = 200, type = 'text/html; charset=utf-8', body = '', location, base64 } = typeof page === 'string' ? { body: page } : page;
  return new Response(base64 ? Buffer.from(base64, 'base64') : body, { status, headers: { 'content-type': type, ...(location ? { location } : {}) } });
};
