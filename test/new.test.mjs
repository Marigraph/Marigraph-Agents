import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { createPublicKey, verify } from 'node:crypto';
import * as M from '../src/model.mjs'; import { Ledger } from '../src/ledger.mjs'; import { Machine, widthOf } from '../src/machine.mjs'; import { trust } from '../src/trust.mjs'; import { together } from '../src/compare.mjs'; import { Days } from '../src/days.mjs'; import { Push, goodEndpoint } from '../src/push.mjs'; import { fill, words } from '../src/pages.mjs'; import { wrap, latin, pageCard, entryCard } from '../src/cards.mjs';
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mari-')), C1 = '0xcf010BA185Fd6ee6027b141e2C32614D673f8258', C2 = '0x38Ee62d3bF9A9e115AA8f2EC463b655d33459e48';
const F = (o) => ({ type: 'forecast', round: 600, kind: 'price', horizon: 3600, coin: C1, name: 'X', at: 0, due: 3600, start: 1, low: .9, high: 1.1, plainLow: .9, plainHigh: 1.1, chance: .8, ...o });
test('a price of zero is passed over everywhere, and an old mark with it stays a miss', () => {
  const t = [[40, 0], [30, 2], [20, 0], [10, 1]].map(([timestamp, price]) => ({ timestamp, price: String(price) }));
  assert.equal(M.tradeAt(t, 45).price, '2'); assert.equal(M.lowBetween(t, 0, 50).price, '1'); assert.equal(M.tradeAt([{ timestamp: 1, price: '0' }], 5), null);
  const m = new Machine(new Ledger(path.join(dir(), 'r')), () => {}); m.add(F()); m.add(F()); m.add({ type: 'mark', of: 0, value: 1, result: 'hit' }); m.add({ type: 'mark', of: 1, value: 0, result: 'miss' });
  const s = m.score().price60; assert.equal(s.n, 2); assert.equal(s.hits, 1); assert.equal(s.unread, 1); assert.ok(Number.isFinite(s.score) && Number.isFinite(s.plain));
});
test('method 2 learns from each coin, and a restart learns the same', () => {
  const m = new Machine(new Ledger(path.join(dir(), 'r')), () => {}); for (let i = 0; i < 20; i++) { const a = m.add(F({ m: 2 })), b = m.add(F({ m: 2, coin: C2 })); m.add({ type: 'mark', of: a.n, value: 2, result: 'miss' }); m.add({ type: 'mark', of: b.n, value: 1, result: 'hit' }); }
  const w = (c) => widthOf(m.k, 'price3600m2', c); assert.ok(w(C1) > 1.4 && w(C2) < 1.05 && w(C1) / w(C2) > 1.5, `${w(C1)} ${w(C2)}`); assert.deepEqual(new Machine(m.ledger, () => {}).k, m.k);
});
test('the launch forecast knows the hour of day', () => {
  const t = []; for (let h = 0; h < 24 * 8; h++) { const n = h % 24 >= 12 ? 40 : 4; for (let i = 0; i < n; i++) t.push(h * 3600 + (i + .5) * 3600 / n); }
  const quiet = M.countBand(t.filter((x) => x <= 7.5 * 86400), 7.5 * 86400); assert.ok(quiet.last === 4 && quiet.middle > 9, JSON.stringify(quiet)); assert.ok(quiet.band[0] <= quiet.middle && quiet.band[1] >= quiet.middle);
});
test('price trust starts at ten and explains every point', () => {
  const p = { rail: 'master', priceEth: 1, trades24h: 900, idleSec: 0, liquidity: 90000, hookTaxBps: 0, change1h: 1, launchedAt: 0 }; assert.deepEqual(trust(p, 1e6), { level: 10, word: 'Firm', why: [] });
  const bad = trust({ ...p, trades24h: 0, liquidity: 5000, hookTaxBps: 900 }, 1e6, 2); assert.equal(bad.level, 1); assert.equal(bad.word, 'Weak'); assert.equal(bad.why.length, 4); assert.equal(trust({ ...p, rail: 'classic' }, 1e6).level, 0); assert.equal(trust({ ...p, priceEth: 0 }, 1e6).level, 0);
  const x = trust({ ...p, trades24h: 60, idleSec: 3600 }, 1e6); assert.equal(x.level, 10 - x.why.reduce((s, w) => s + w.off, 0));
});
test('a pair needs shared trades, a match and a steady link', () => {
  let s = 5; const r = () => (s = s * 16807 % 2147483647) / 2147483647 - .5, a = [], b = [], c = [], d = []; let x = 0, y = 0, z = 0, w = 0;
  for (let i = 0; i < 200; i++) { const m = r() * .1; x += m; y += 2 * m + r() * .01; z += r() * .1; w += (i < 100 ? 3 : .6) * m; for (const [l, v] of [[a, x], [b, y], [c, z], [d, w]]) l.push({ t: i * 300, c: Math.exp(v) }); }
  const ok = together(a, b); assert.ok(ok.pass && Math.abs(ok.beta - 2) < .1); assert.equal(together(a, c).failed, 'corr'); assert.equal(together(a, b.slice(0, 40)).failed, 'bars'); assert.equal(together(a, d).failed, 'drift'); assert.equal(together(a, b.filter((_, i) => i % 2)).bars, 0);
});
test('a day counts what was marked that day, and ranks the misses', () => {
  const l = new Ledger(path.join(dir(), 'r')), D = Date.parse('2026-01-02T00:00:00Z') / 1000; const a = l.add(F({ at: D - 1800 })), b = l.add(F({ at: D + 10 })), c = l.add(F({ at: D + 20, coin: C2, name: 'Y' }));
  l.add({ type: 'mark', of: a.n, at: D + 60, value: 1, result: 'hit' }); l.add({ type: 'mark', of: b.n, at: D + 70, value: 1.2, result: 'miss' }); l.add({ type: 'mark', of: c.n, at: D + 80, value: 5, result: 'miss' }); l.add(F({ at: D + 90000 }));
  const d = new Days(l), r = d.read('2026-01-02'); assert.deepEqual(d.range(), ['2026-01-03', '2026-01-02', '2026-01-01']); assert.equal(r.written, 2); assert.equal(r.marked, 3); assert.equal(r.kinds[0].hits, 1); assert.deepEqual(r.misses.map((m) => m.name), ['Y', 'X']); assert.equal(r.before, '2026-01-01'); assert.throws(() => d.read('2026-02-30'), /no report/);
});
test('alarms go only to real push services, ring once, and are signed', async () => {
  for (const u of ['https://fcm.googleapis.com/fcm/send/x', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://web.push.apple.com/x']) assert.ok(goodEndpoint(u)); for (const u of ['http://fcm.googleapis.com/x', 'https://fcm.googleapis.com.evil.com/x', 'https://127.0.0.1/x', 'https://fcm.googleapis.com:99/x', 'nope']) assert.ok(!goodEndpoint(u));
  const sent = [], at = dir(), endpoint = 'https://fcm.googleapis.com/fcm/send/abc'; let status = 201; const p = new Push(at, { open: new Map() }, { log() {}, send: async (u, o) => { sent.push([u, o]); return { ok: status < 300, status }; } });
  assert.throws(() => p.set({ endpoint, alarms: [{ a: 'x', above: 1 }] })); assert.throws(() => p.set({ endpoint, alarms: [{ a: C1, above: -1 }] })); assert.equal(p.set({ endpoint, alarms: [{ a: C1, above: 100, below: 50, floor: true }] }).alarms, 1);
  const by = (marketCap, priceEth = 1) => new Map([[C1.toLowerCase(), { ticker: 'HKT', marketCap, priceEth }]]), none = new Map();
  assert.equal(p.check(by(80), none).length, 0); assert.equal(p.check(by(120), none).length, 1); assert.equal(p.check(by(130), none).length, 0); assert.equal(p.check(by(90), none).length, 0); assert.equal(p.check(by(101), none).length, 1);
  assert.equal(p.check(by(90, .5), new Map([[C1.toLowerCase(), { n: 7, low: .8, start: 1 }]])).length, 1); assert.match(p.take({ endpoint }).messages.at(-1).text, /fell through its floor/); assert.equal(p.take({ endpoint }).messages.length, 0);
  await p.ring(p.id(endpoint)); const [, o] = sent[0], [, t, k] = /^vapid t=([^,]+), k=(.+)$/.exec(o.headers.authorization), [h, b, sig] = t.split('.'), raw = Buffer.from(k, 'base64url'); assert.equal(raw.length, 65);
  const key = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') } }); assert.ok(verify('SHA256', Buffer.from(`${h}.${b}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url'))); assert.equal(JSON.parse(Buffer.from(b, 'base64url')).aud, 'https://fcm.googleapis.com');
  assert.equal(new Push(at, { open: new Map() }).publicKey, p.publicKey); status = 410; assert.equal(await p.ring(p.id(endpoint)), 'gone'); assert.equal(Object.keys(p.people).length, 0);
});
test('previews carry names safely', () => {
  const h = fill('<title>x</title><!--meta-->a<!--/meta-->', { title: '"><script>$&', line: "it's", card: null }, '/x', 'https://s'); assert.ok(!h.includes('<script>') && h.includes('$&amp;') && h.includes('https://s/art/share.png'));
  assert.deepEqual(wrap('one two three', 7), ['one two', 'three']); assert.ok(latin('HKT is +1.0%') && !latin('墨汁币')); assert.ok(!entryCard('<b>', 'inside', 1).includes('<b>')); assert.ok(pageCard('A', 'b').startsWith('<svg'));
  assert.equal(words(F(), null)[0], 'X is between −10.0% and +10.0% in 1 hour');
});
