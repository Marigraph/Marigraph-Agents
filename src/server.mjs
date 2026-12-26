import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { Ledger } from './ledger.mjs';
import { Machine } from './machine.mjs';
import { Openings } from './openings.mjs';
import { tools, options, stamp, mcp, STAMP } from './api.mjs';
import { launch } from './desks.mjs';
import { Days } from './days.mjs';
import { Burns } from './burns.mjs';
import { Push } from './push.mjs';
import { meta, fill, card, feed } from './pages.mjs';
import { UserError } from './ink.mjs';
import { catalog } from './hookit.mjs';
import { badge } from './badge.mjs';
import { trustBoard } from './trust.mjs';

const ROOT = path.resolve(import.meta.dirname, '..'), PUB = path.join(ROOT, 'public');
const PORT = +(process.env.PORT || 4321), DATA = process.env.DATA_DIR || path.join(ROOT, 'data');
const ledger = new Ledger(path.join(DATA, 'record.jsonl')), book = new Openings(DATA, console.log), machine = new Machine(ledger, console.log, book);
// Studies finished launches in small steps, slowly enough not to bother Hookit.
async function study() { let n = 0; try { n = await book.work(40, 2); } catch (e) { console.log('openings:', e.message.slice(0, 120)); } setTimeout(study, n && book.waiting ? 5e3 : 120e3).unref(); }
const days = machine.days = new Days(ledger), push = new Push(DATA, machine); machine.burns = new Burns(DATA);
const SITE = process.env.SITE || 'https://marigraph.dev', T = tools(machine);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.webmanifest': 'application/manifest+json' };
const POST = new Set(['check', 'guard']); // they take a whole transaction, so they are sent with POST
const SEC = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin', 'content-security-policy': "default-src 'self'; img-src 'self' data: https://www.hookit.fun; style-src 'self' 'unsafe-inline'; connect-src 'self' https://rpc-gel.inkonchain.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" };

// Token bucket per visitor. TRUST_PROXY=1 behind a host that sets x-forwarded-for.
const hits = new Map(); setInterval(() => hits.clear(), 600e3).unref();
function allow(req, name, max) {
  const ip = process.env.TRUST_PROXY ? String(req.headers['x-forwarded-for'] || '').split(',').at(-1).trim() || req.socket.remoteAddress : req.socket.remoteAddress;
  const k = name + ip, n = (hits.get(k) || 0) + 1; hits.set(k, n);
  if (n > max) throw new UserError('Too many requests. Wait a few minutes and try again.', 429);
}
function send(req, res, code, body, type = 'application/json; charset=utf-8', extra = {}) {
  let b = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)); const h = { ...SEC, 'content-type': type, ...extra };
  if (b.length > 1200 && /text|json|javascript|svg/.test(type) && /gzip/.test(req.headers['accept-encoding'] || '')) { b = zlib.gzipSync(b, { level: 5 }); h['content-encoding'] = 'gzip'; h.vary = 'accept-encoding'; }
  h['content-length'] = b.length; res.writeHead(code, h); res.end(req.method === 'HEAD' ? undefined : b);
}
async function body(req) {
  let s = ''; for await (const c of req) { s += c; if (s.length > 120000) throw new UserError('That request is too large.', 413); }
  try { return JSON.parse(s || '{}'); } catch { throw new UserError('The request is not valid JSON.'); }
}
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'), api = u.pathname.startsWith('/api/') || u.pathname === '/mcp';
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type, mcp-protocol-version, mcp-session-id', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'cache-control': 'no-store' };
  try {
    if (api && req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    if (u.pathname === '/healthz') { const s = machine.status(); return send(req, res, s.ok ? 200 : 503, s); }
    if (u.pathname === '/mcp') {
      if (req.method !== 'POST') return send(req, res, 405, { error: 'Send JSON-RPC with POST.' }, undefined, { ...cors, allow: 'POST' });
      allow(req, 'api', 900); const q = await body(req); if (q?.params?.name === 'call') allow(req, 'call', 60); const r = await mcp(machine, q); if (!r) { res.writeHead(202, cors); return res.end(); } return send(req, res, 200, r, undefined, cors);
    }
    if (api) {
      const name = u.pathname.slice(5); allow(req, 'api', 900);
      if (req.method === 'POST') {
        if (name === 'launch') { const b = await body(req); allow(req, 'launch', 6); return send(req, res, 200, await launch(b), undefined, cors); }
        if (name === 'call') { allow(req, 'call', 60); return send(req, res, 200, await T.call.run(await body(req)), undefined, cors); }
        if (name === 'check') return send(req, res, 200, await T.check.run(await body(req)), undefined, cors);
        if (name === 'guard') { allow(req, 'guard', 300); return send(req, res, 200, await T.guard.run(await body(req)), undefined, cors); }
        if (name === 'alarms') { allow(req, 'alarms', 120); return send(req, res, 200, push.set(await body(req)), undefined, cors); }
        if (name === 'alarms/take') { allow(req, 'alarms', 120); return send(req, res, 200, push.take(await body(req)), undefined, cors); }
        if (name === 'stamp') { allow(req, 'stamp', 20); return send(req, res, 200, await stamp(machine, (await body(req)).tx), undefined, cors); }
      } else {
        if (name === 'pushkey') return send(req, res, 200, { key: push.publicKey }, undefined, cors);
        if (name === 'tools') return send(req, res, 200, Object.entries(T).map(([n, t]) => ({ name: n, about: t.about, in: t.in, need: t.need ?? [], post: !!t.write || POST.has(n) })), undefined, cors);
        if (name === 'options') return send(req, res, 200, { ...(await options()), stamp: STAMP }, undefined, cors);
        if (name === 'room') allow(req, 'room', 120);
        if (Object.hasOwn(T, name) && !T[name].write && name !== 'guard') { const a = Object.fromEntries(u.searchParams); for (const n of T[name].need || []) if (!a[n]) throw new UserError(`Add ?${n}= to the address.`); return send(req, res, 200, await T[name].run(a), undefined, cors); }
      }
      return send(req, res, 404, { error: 'There is nothing at this address. See /docs.' }, undefined, cors);
    }
    if (!['GET', 'HEAD'].includes(req.method)) return send(req, res, 405, 'Method not allowed', 'text/plain');
    if (u.pathname === '/feed.xml') return send(req, res, 200, feed(days, SITE), 'application/rss+xml; charset=utf-8', { 'cache-control': 'public, max-age=600' });
    if (u.pathname.startsWith('/card/')) { allow(req, 'card', 120); const p = card(u.pathname.slice(6).replace(/\.png$/, ''), T, machine, days); if (!p) return send(req, res, 404, 'Not found', 'text/plain'); return send(req, res, 200, await p, 'image/png', { 'cache-control': 'public, max-age=300', 'access-control-allow-origin': '*' }); }
    const bd = /^\/badge\/(0x[0-9a-fA-F]{40})\.svg$/.exec(u.pathname); if (bd) { allow(req, 'badge', 600); return send(req, res, 200, badge(await trustBoard({ coin: bd[1] })), TYPES['.svg'], { 'cache-control': 'public, max-age=300', 'access-control-allow-origin': '*' }); }
    const f = path.join(PUB, path.normalize(decodeURIComponent(u.pathname)));
    if (f.startsWith(PUB + path.sep) && fs.existsSync(f) && fs.statSync(f).isFile()) { const e = path.extname(f); return send(req, res, 200, fs.readFileSync(f), TYPES[e] || 'application/octet-stream', { 'cache-control': /woff2|webp/.test(e) ? 'public, max-age=604800' : 'no-cache' }); }
    if (path.extname(u.pathname)) return send(req, res, 404, 'Not found', 'text/plain');
    send(req, res, 200, fill(fs.readFileSync(path.join(PUB, 'index.html'), 'utf8'), await meta(u.pathname, machine, days), u.pathname, SITE), TYPES['.html'], { 'cache-control': 'no-cache' });
  } catch (e) {
    const user = e instanceof UserError; if (!user) console.error(u.pathname, e.message?.split('\n')[0]);
    if (!res.headersSent) send(req, res, user ? e.status : e instanceof URIError ? 400 : 502, { error: user ? e.message : 'A source did not answer. Try again in a moment.' }, undefined, api ? cors : {});
  }
});
server.listen(PORT, () => { console.log(`Marigraph on http://localhost:${PORT}`); machine.start(); push.start(); setTimeout(study, 8e3).unref(); catalog().catch(() => {}); });
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { machine.stop(); server.close(); setTimeout(() => process.exit(0), 300); });
