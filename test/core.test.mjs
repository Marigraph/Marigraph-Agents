import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import * as M from '../src/model.mjs'; import { Ledger, check, canon } from '../src/ledger.mjs'; import { Machine } from '../src/machine.mjs'; import { mcp } from '../src/api.mjs'; import { bridgeHops } from '../src/ink.mjs';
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
  const f = tmp(), l = new Ledger(f); for (let i = 0; i < 5; i++) l.add({ v: i }); assert.ok(check(l.entries).ok); assert.equal(new Ledger(f).entries.length, 5);
  const c = () => structuredClone(l.entries); let e = c(); e[2].v = 9; assert.equal(check(e).at, 2); e = c(); e.splice(1, 1); assert.equal(check(e).ok, false); e = c(); [e[1], e[2]] = [e[2], e[1]]; assert.equal(check(e).ok, false);
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('"v":3', '"v":4')); assert.throws(() => new Ledger(f), /broken at entry 3/);
});
test('a half-written last line is dropped, the rest kept', () => { const f = tmp(), l = new Ledger(f); l.add({ v: 1 }); fs.appendFileSync(f, '{"v":2,"n'); const m = new Ledger(f); assert.equal(m.entries.length, 1); m.add({ v: 3 }); assert.equal(new Ledger(f).entries.length, 2); });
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
  const m = new Ledger(f); assert.equal(m.entries.length, 700); assert.equal(m.head, l.head); assert.deepEqual(m.entries[400], l.entries[400]);
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('"v":600', '"v":601')); assert.throws(() => new Ledger(f), /broken at entry 600/);
});
