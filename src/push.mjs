// Alarms that reach a phone or browser while the page is closed. The push itself is empty; the browser then asks for the text.
import fs from 'node:fs';
import path from 'node:path';
import { createHash, createPrivateKey, createSign, generateKeyPairSync } from 'node:crypto';
import * as hookit from './hookit.mjs';
import { UserError, addr } from './ink.mjs';

const b64 = (x) => Buffer.from(x).toString('base64url'), HOSTS = /^(fcm\.googleapis\.com|[a-z0-9.-]+\.push\.services\.mozilla\.com|[a-z0-9.-]+\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)$/;
export const goodEndpoint = (s) => { try { const u = new URL(s); return u.protocol === 'https:' && !u.port && HOSTS.test(u.hostname) && s.length < 1000; } catch { return false; } };
const usd = (x) => x >= 1e6 ? `$${(x / 1e6).toFixed(2)}M` : '$' + Math.round(x).toLocaleString('en-US');
const MAX = 3000;

export class Push {
  constructor(dir, machine, { site = 'https://marigraph.dev', log = console.log, send = fetch } = {}) {
    this.file = path.join(dir, 'push.json'); this.machine = machine; this.site = site; this.log = log; this.send = send; this.people = {};
    try { const d = JSON.parse(fs.readFileSync(this.file, 'utf8')); this.key = d.key; this.people = d.people; }
    catch { const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' }); this.key = privateKey.export({ format: 'jwk' }); this.save(); }
    this.pem = createPrivateKey({ key: this.key, format: 'jwk' }); this.publicKey = b64(Buffer.concat([Buffer.from([4]), Buffer.from(this.key.x, 'base64url'), Buffer.from(this.key.y, 'base64url')]));
  }
  save() { const t = this.file + '.new'; fs.writeFileSync(t, JSON.stringify({ key: this.key, people: this.people }), { mode: 0o600 }); fs.renameSync(t, this.file); }
  id(endpoint) { return createHash('sha256').update(endpoint).digest('hex').slice(0, 32); }
  set({ endpoint, alarms }) {
    if (!goodEndpoint(endpoint)) throw new UserError('This browser\'s push service is not one we can reach.');
    if (!Array.isArray(alarms) || alarms.length > 20) throw new UserError('Send up to 20 alarms.');
    const id = this.id(endpoint), num = (x) => x == null || x === 0 ? null : Number.isFinite(+x) && +x > 0 ? +x : (() => { throw new UserError('A market cap must be a number above zero.'); })();
    const list = alarms.map((x) => ({ a: addr(x?.a, 'coin address'), above: num(x.above), below: num(x.below), floor: !!x.floor })).filter((x) => x.above || x.below || x.floor);
    if (!list.length) { delete this.people[id]; this.save(); return { alarms: 0 }; }
    if (!this.people[id] && Object.keys(this.people).length >= MAX) throw new UserError('The alarm list is full right now. Alarms still work while the page is open.', 503);
    const old = this.people[id]; this.people[id] = { endpoint, alarms: list, rang: (old?.rang ?? []).filter((r) => list.some((l) => r.startsWith(l.a) && (r.endsWith('above' + l.above) || r.endsWith('below' + l.below) || r.includes('floor')))), wait: old?.wait ?? [] }; this.save(); return { alarms: list.length };
  }
  // What the browser shows after an empty push arrives.
  take({ endpoint }) { const p = this.people[this.id(String(endpoint || ''))], m = p?.wait ?? []; if (m.length) { p.wait = []; this.save(); } return { messages: m }; }
  token(origin) {
    const body = `${b64(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))}.${b64(JSON.stringify({ aud: origin, exp: Math.floor(Date.now() / 1000) + 6 * 3600, sub: this.site }))}`;
    return `${body}.${createSign('SHA256').update(body).sign({ key: this.pem, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
  }
  async ring(id) {
    const p = this.people[id], u = new URL(p.endpoint);
    try {
      const r = await this.send(p.endpoint, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(9000), headers: { authorization: `vapid t=${this.token(u.origin)}, k=${this.publicKey}`, ttl: '3600', urgency: 'high', 'content-length': '0' } });
      if (r.status === 404 || r.status === 410) { delete this.people[id]; return 'gone'; } if (!r.ok) this.log('push', u.hostname, r.status); return r.ok;
    } catch (e) { this.log('push', u.hostname, e.message.slice(0, 80)); return false; }
  }
  check(by, floors) { // which people have something new to hear
    const out = [];
    for (const [id, p] of Object.entries(this.people)) {
      const news = []; for (const l of p.alarms) {
        const c = by.get(l.a.toLowerCase()); if (!c) continue;
        const f = l.floor && floors.get(l.a.toLowerCase()), price = Number(c.priceEth);
        for (const [key, on, text] of [[`${l.a}above${l.above}`, l.above && c.marketCap >= l.above, `${c.ticker} is above ${usd(l.above)}. It is at ${usd(c.marketCap)} now.`], [`${l.a}below${l.below}`, l.below && c.marketCap <= l.below, `${c.ticker} is below ${usd(l.below)}. It is at ${usd(c.marketCap)} now.`]]) {
          const had = p.rang.includes(key); if (on && !had) { p.rang.push(key); news.push({ text, coin: l.a }); } else if (!on && had) p.rang = p.rang.filter((x) => x !== key); }
        if (f && price > 0 && price < f.low && !p.rang.includes(`${l.a}floor${f.n}`)) { p.rang = p.rang.filter((x) => !x.startsWith(l.a + 'floor')); p.rang.push(`${l.a}floor${f.n}`); news.push({ text: `${c.ticker} fell through its floor of −${(100 * (1 - f.low / f.start)).toFixed(1)}%.`, coin: l.a }); }
      }
      if (news.length) { p.wait = [...p.wait, ...news].slice(-10); out.push(id); }
    }
    return out;
  }
  async tick() {
    if (!Object.keys(this.people).length) return 0;
    const { pools } = await hookit.launches(), t = Date.now() / 1000, floors = new Map(); for (const f of this.machine.open.values()) if (f.kind === 'floor' && f.due > t) floors.set(f.coin.toLowerCase(), f);
    const ids = this.check(new Map(pools.map((p) => [p.contractAddress?.toLowerCase(), p])), floors); if (!ids.length) return 0; this.save();
    for (let i = 0; i < ids.length; i += 10) await Promise.all(ids.slice(i, i + 10).map((x) => this.ring(x))); this.save(); return ids.length;
  }
  start() { const go = async () => { try { await this.tick(); } catch (e) { this.log('alarms:', e.message.slice(0, 100)); } setTimeout(go, 60e3).unref(); }; setTimeout(go, 20e3).unref(); }
}
