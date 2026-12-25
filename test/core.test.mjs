import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import * as M from '../src/model.mjs'; import { Ledger, check, canon } from '../src/ledger.mjs'; import { Machine } from '../src/machine.mjs'; import { mcp } from '../src/api.mjs'; import { bridgeHops } from '../src/ink.mjs';
import { Calls, callText, judge, submit } from '../src/calls.mjs'; import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mari-')), 'r.jsonl');
test('the width settles where 8 in 10 land inside', () => {
  let k = 0.3, hit = 0, s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 6000; i++) { const z = Math.abs(Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd())), h = z <= k; k = M.learn(k, h); if (i >= 1000) hit += h; }
  assert.ok(Math.abs(hit / 5000 - 0.8) < 0.02, String(hit / 5000)); assert.ok(k > 1 && k < 1.6);
});
test('hits and misses balance at the target', () => { let k = 1; for (let i = 0; i < 100; i++) k = M.learn(k, i % 5 !== 0); assert.ok(Math.abs(k - 1) < 0.06); });
test('price at a time is the last trade before it', () => { const t = [{ timestamp: 30 }, { timestamp: 20 }, { timestamp: 10 }]; assert.equal(M.tradeAt(t, 25).timestamp, 20); assert.equal(M.tradeAt(t, 20).timestamp, 20); assert.equal(M.tradeAt(t, 5), null); });
test('interval score punishes a miss', () => { assert.ok(M.intervalScore(1, 2, 3) > M.intervalScore(1, 2, 1.5)); assert.ok(M.intervalScore(1, 2, 1.5) > M.intervalScore(1.4, 1.6, 1.5)); });
test('trade chance grows with pace and stays a probability', () => { const mk = (n) => Array.from({ length: n }, (_, i) => ({ timestamp: 1e6 - i * (86400 / n) })); const a = M.tradeChance(mk(20), 1e6, 600), b = M.tradeChance(mk(200), 1e6, 600); assert.ok(a > 0 && a < b && b < 1); });
test('a coin that fell silent gets a low trade chance', () => { const tr = Array.from({ length: 150 }, (_, i) => ({ timestamp: 1e6 - 7200 - i * 60 })); assert.ok(M.tradeChance(tr, 1e6, 600) < 0.25); assert.ok(M.tradeChance(tr, 1e6 - 7200, 600) > 0.85); });
test('wilson stays between 0 and 1', () => { assert.deepEqual(M.wilson(0, 0), [0, 1]); const [a, b] = M.wilson(0, 10); assert.equal(a, 0); assert.ok(b > 0.2 && b < 0.35); });
test('the record finds an edit, a gap and a swap', () => {
  const f = tmp(), l = new Ledger(f); for (let i = 0; i < 5; i++) l.add({ v: i }); assert.ok(check(l.slice(0)).ok); assert.equal(new Ledger(f).count, 5);
  const c = () => l.slice(0); let e = c(); e[2].v = 9; assert.equal(check(e).at, 2); e = c(); e.splice(1, 1); assert.equal(check(e).ok, false); e = c(); [e[1], e[2]] = [e[2], e[1]]; assert.equal(check(e).ok, false);
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('"v":3', '"v":4')); assert.throws(() => new Ledger(f), /broken at entry 3/);
});
test('a half-written last line is dropped, the rest kept', () => { const f = tmp(), l = new Ledger(f); l.add({ v: 1 }); fs.appendFileSync(f, '{"v":2,"n'); const m = new Ledger(f); assert.equal(m.count, 1); m.add({ v: 3 }); assert.equal(new Ledger(f).count, 2); });
test('canonical text ignores key order', () => assert.equal(canon({ b: 1, a: [1, { d: 2, c: 3 }] }), canon({ a: [1, { c: 3, d: 2 }], b: 1 })));
test('a restart rebuilds the same state from the record', () => {
  const f = tmp(), a = new Machine(new Ledger(f), () => {}); const base = { type: 'forecast', round: 600, kind: 'price', horizon: 600, at: 0, due: 600, start: 1, low: .9, high: 1.1, plainLow: .9, plainHigh: 1.1, name: 'X' };
  a.add(base); a.add(base); a.add(base); a.add({ type: 'mark', of: 0, value: 1, result: 'hit' }); a.add({ type: 'mark', of: 1, value: 2, result: 'miss' });
  const b = new Machine(new Ledger(f), () => {}); assert.deepEqual(b.k, a.k); assert.equal(b.open.size, 1); assert.equal(b.lastRound, 600); assert.deepEqual(b.score(), a.score()); assert.equal(b.score().price10.rate, .5);
});
test('mcp lists and calls tools', async () => {
  const m = new Machine(new Ledger(tmp()), () => {}); const c = (method, params) => mcp(m, { jsonrpc: '2.0', id: 1, method, params });
  assert.equal((await c('initialize', {})).result.serverInfo.name, 'marigraph'); assert.ok((await c('tools/list')).result.tools.length >= 9);
  assert.equal(JSON.parse((await c('tools/call', { name: 'score', arguments: {} })).result.content[0].text).written, 0); assert.ok((await c('tools/call', { name: 'constructor' })).error); assert.equal(await mcp(m, { jsonrpc: '2.0', method: 'notifications/initialized' }), null);
});
test('no bridge is needed between a currency and itself', async () => assert.deepEqual(await bridgeHops('0xAb', '0xaB'), []));
test('a record longer than one read is loaded whole, and a break in it is still found', () => {
  const f = tmp(), l = new Ledger(f), pad = 'é'.repeat(3000); for (let i = 0; i < 700; i++) l.add({ v: i, pad });
  const m = new Ledger(f); assert.equal(m.count, 700); assert.equal(m.head, l.head); assert.deepEqual(m.get(400), l.get(400));
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('"v":600', '"v":601')); assert.throws(() => new Ledger(f), /broken at entry 600/);
});
test('entries are read back from disk, by number, range and hash', () => {
  const f = tmp(), l = new Ledger(f); for (let i = 0; i < 9000; i++) l.add({ v: i, name: i % 2 ? 'é' : 'e' });
  for (const x of [l, new Ledger(f)]) { assert.equal(x.count, 9000); assert.equal(x.get(4321).v, 4321); assert.deepEqual(x.slice(8998).map((e) => e.v), [8998, 8999]); assert.deepEqual(x.slice(-5, 2).map((e) => e.v), [0, 1]); assert.equal(x.find(l.get(77).hash).n, 77); assert.equal(x.find('f'.repeat(64)), null); assert.equal(x.get(9000), null); assert.equal(x.get(1.5), null); assert.ok(check(x.slice(0)).ok); }
  const m = new Ledger(f); m.add({ v: 'last' }); assert.equal(m.get(9000).v, 'last'); assert.ok(check(new Ledger(f).slice(0)).ok);
});
const COIN = '0xcf010BA185Fd6ee6027b141e2C32614D673f8258', tr = (...x) => x.map(([timestamp, price]) => ({ timestamp, price: String(price), txHash: '0x' + timestamp })).reverse();
test('a call is marked from trades, and void when nobody traded', () => {
  const c = { n: 3, at: 1000, due: 1600, up: 70 };
  assert.equal(judge(c, tr([900, 1], [1500, 2], [1700, .1]), 1700).result, 'up'); assert.equal(judge(c, tr([900, 1], [1500, .5]), 1700).value, 0);
  assert.equal(judge(c, tr([900, 1], [1700, 5]), 1700).result, 'void'); assert.equal(judge(c, tr([1500, 5]), 1700), null); assert.equal(judge(c, tr([1500, 5]), 4000).result, 'void');
});
test('callers are ranked by how honest their numbers are', () => {
  const m = new Machine(new Ledger(tmp()), () => {}), go = (by, up, value) => { const c = m.add({ type: 'call', coin: COIN, by, up, at: 0, due: 1, horizon: 600 }); m.add({ type: 'mark', of: c.n, value, result: value ? 'up' : 'not up' }); };
  for (let i = 0; i < 20; i++) { go('A', 70, i % 10 < 7 ? 1 : 0); go('B', 99, i % 10 < 7 ? 1 : 0); } go('C', 99, 1);
  const t = m.calls.table(); assert.deepEqual(t.map((x) => x.by), ['A', 'B', 'C']); assert.ok(Math.abs(t[0].error - .21) < 1e-9); assert.equal(t[2].ranked, false); assert.equal(t[0].side, .7);
  assert.deepEqual(new Machine(m.ledger, () => {}).calls.table(), t); assert.equal(m.score().written, 0);
});
test('only the signer of the exact text can write a call', async () => {
  const real = fetch; globalThis.fetch = async (u) => String(u).includes('/api/launches') ? new Response(JSON.stringify({ pools: [{ contractAddress: COIN, ticker: 'HKT', trades24h: 99 }] })) : new Response('{}', { status: 500 });
  try {
    const me = privateKeyToAccount(generatePrivateKey()), m = new Machine(new Ledger(tmp()), () => {}), signed = Math.floor(Date.now() / 1000), c = { coin: COIN, horizon: 600, up: 65, signed }, sig = await me.signMessage({ message: callText(c) }), x = { ...c, by: me.address, sig };
    for (const bad of [{ ...x, up: 66 }, { ...x, by: COIN }, { ...x, horizon: 3600 }]) await assert.rejects(submit(m, bad), /does not belong/);
    await assert.rejects(submit(m, { ...x, signed: signed - 500 }), /older than two minutes/); await assert.rejects(submit(m, { ...x, up: 100 }), /1 to 99/); await assert.rejects(submit(m, { ...x, sig: '0x12' }), /malformed/);
    const [a, b] = await Promise.allSettled([submit(m, x), submit(m, x)]); assert.equal([a, b].filter((r) => r.status === 'fulfilled').length, 1); assert.equal(m.calls.open.size, 1); assert.equal(m.ledger.count, 1);
  } finally { globalThis.fetch = real; }
});
import { effects, PERMIT2 } from '../src/check.mjs'; import { family } from '../src/desks.mjs'; import * as Mo from '../src/model.mjs'; import { encodeAbiParameters } from 'viem';
test('a floor is learned, marked by the lowest trade and scored on its own', () => {
  const t = tr([100, 10], [200, 8], [300, 9], [5000, 4]); assert.equal(Mo.lowBetween(t, 100, 300).price, '8'); assert.equal(Mo.lowBetween(t, 300, 4000), null);
  assert.ok(Mo.floorScore(8, 7.9) > Mo.floorScore(8, 8.1)); let k = 1; for (let i = 0; i < 20; i++) k = Mo.learn(k, i !== 0, Mo.FLOOR); assert.ok(Math.abs(k - 1) < 1e-9);
  const m = new Machine(new Ledger(tmp()), () => {}), f = (low, value) => { const e = m.add({ type: 'forecast', round: 600, kind: 'floor', coin: COIN, name: 'X', horizon: 3600, at: 0, due: 3600, start: 10, low, plainLow: 9 }); m.add({ type: 'mark', of: e.n, at: 1, value, result: value >= low ? 'hit' : 'miss' }); };
  f(8, 9); f(8, 7); const s = m.score(); assert.equal(s.floor.n, 2); assert.equal(s.floor.hits, 1); assert.equal(s.floor.target, .95); assert.ok(Math.abs(s.floor.width - .2) < 1e-9); assert.equal(s.price60.n, 0); assert.deepEqual(new Machine(m.ledger, () => {}).score(), s);
});
test('the check adds up what leaves, arrives and stays approved for one wallet only', () => {
  const pad = (a) => '0x' + a.slice(2).toLowerCase().padStart(64, '0'), me = '0x' + 'a1'.repeat(20), you = '0x' + 'b2'.repeat(20), t = '0x' + 'c3'.repeat(20), T = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef', A = '0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925', n = (x) => '0x' + x.toString(16).padStart(64, '0');
  const r = effects([{ address: t, topics: [T, pad(me), pad(you)], data: n(100n) }, { address: t, topics: [T, pad(you), pad(me)], data: n(30n) }, { address: t, topics: [T, pad(you), pad(COIN)], data: n(999n) }, { address: COIN, topics: [T, pad(me), pad(me)], data: n(5n) }, { address: you, topics: [T, pad(you), pad(me), n(7n)], data: '0x' },
    { address: t, topics: [A, pad(me), pad(you)], data: n(9n) }, { address: t, topics: [A, pad(me), pad(you)], data: n(0n) }, { address: t, topics: [A, pad(you), pad(me)], data: n(9n) },
    { address: PERMIT2, topics: ['0xda9fa7c1b00402c17d0161b249b1ab8bbec047c5a52207b9c112deffd817036b', pad(me), pad(t), pad(you)], data: encodeAbiParameters([{ type: 'uint160' }, { type: 'uint48' }], [50n, 99]) }], me);
  assert.deepEqual(r.move, [[t, -70n]]); assert.deepEqual(r.nfts, [{ token: you, id: '7', way: 'in' }]); assert.equal(r.approvals.length, 2); assert.equal(r.approvals[0].amount, 0n); assert.equal(r.approvals[1].via, 'Permit2'); assert.equal(r.approvals[1].amount, 50n);
});
test('a newer coin with an old name is recognised', () => {
  const P = (contractAddress, name, ticker, launchedAt, image) => ({ contractAddress, name, ticker, launchedAt, image }), cid = 'ipfs://' + 'Q'.repeat(46);
  const all = [P('0x1', 'Marigraph', 'GRAPH', 5, cid), P('0x2', 'mari graph', '$graph', 9, cid), P('0x3', 'Other', 'GRAPH', 1, cid)];
  assert.equal(family(all[1], all).older[0].address, '0x1'); assert.equal(family(all[1], all).older[0].samePicture, true); assert.equal(family(all[0], all).older.length, 0); assert.equal(family(all[0], all).newer.length, 1); assert.equal(family(all[2], all).newer.length, 0);
});
