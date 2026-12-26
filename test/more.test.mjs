import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import * as M from '../src/model.mjs'; import { Ledger } from '../src/ledger.mjs'; import { Machine } from '../src/machine.mjs'; import { flow, worth } from '../src/tape.mjs'; import { largest } from '../src/room.mjs'; import { readRules, judge } from '../src/guard.mjs'; import { badge } from '../src/badge.mjs'; import { paid } from '../src/desks.mjs'; import { together } from '../src/compare.mjs'; import { manyReads } from '../src/ink.mjs';
const C1 = '0xcf010BA185Fd6ee6027b141e2C32614D673f8258', R = '0x163e77A0Ac77dC88c918527038feac6E8AEB80E8', BAD = '0x30D9b09F5D685cddBf0eFdA49BD9e59F6B438224', machine = () => new Machine(new Ledger(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mari-')), 'r')), () => {});
const F = (o) => ({ type: 'forecast', round: 600, kind: 'price', horizon: 86400, coin: C1, name: 'X', at: 0, due: 86400, start: 1, low: .5, high: 2, plainLow: .5, plainHigh: 2, chance: .8, ...o });
test('a day band needs three days of hours and grows with the moves', () => {
  const c = (n, a) => Array.from({ length: n }, (_, i) => ({ t: i * 3600, c: String(Math.exp(a * Math.sin(i / 7))) })); assert.equal(M.dayWidth(c(60, .1)), null); assert.ok(M.dayWidth(c(200, .5)) > 3 * M.dayWidth(c(200, .1)));
  const z = c(200, .1); z[150].c = '0'; assert.ok(Number.isFinite(M.dayWidth(z)));
});
test('day bands learn alone, count by coin and survive a restart', () => {
  const m = machine(); for (let i = 0; i < 25; i++) { const f = m.add(F()); m.add({ type: 'mark', of: f.n, value: i < 5 ? 3 : 1, result: i < 5 ? 'miss' : 'hit' }); }
  assert.ok(Math.abs(m.k.price86400 - 1) < 1e-9); assert.equal(m.score().day.hits, 20); assert.deepEqual(Object.keys(m.k), ['price86400']); const t = m.track(C1.toLowerCase()); assert.equal(t.n, 25); assert.equal(t.kinds[0].name, '24 hours'); assert.equal(m.track().length, 1); assert.equal(m.track('0x' + '1'.repeat(40)).n, 0); assert.deepEqual(new Machine(m.ledger, () => {}).track(), m.track());
});
test('a day band is marked by the last trade before it came due', async () => {
  const m = machine(), f = m.add(F({ due: 1000 })), old = globalThis.fetch, tr = [{ timestamp: 1010, price: '9' }, { timestamp: 990, price: '1.5', txHash: '0xaa' }, { timestamp: 5, price: '1' }]; globalThis.fetch = async () => new Response(JSON.stringify({ trades: tr }));
  try { await m.markDay(C1, [f], 1100); } finally { globalThis.fetch = old; } const e = m.ledger.get(1); assert.equal(e.value, 1.5); assert.equal(e.tx, '0xaa'); assert.equal(e.result, 'hit');
});
test('the score sets the method in use apart from the old one', () => {
  const m = machine(), add = (o, value, result) => { const f = m.add(F({ horizon: 3600, ...o })); m.add({ type: 'mark', of: f.n, value, result }); }; for (let i = 0; i < 10; i++) add({}, 5, 'miss'); assert.equal(m.score().price60.now.own, false); for (let i = 0; i < 50; i++) add({ m: 2 }, 1, 'hit');
  const s = m.score().price60; assert.equal(s.n, 60); assert.equal(s.now.n, 50); assert.ok(s.now.own && s.now.rate === 1 && s.now.score < s.score);
});
test('trades are valued without guessing decimals', () => {
  const x = { tokenAmount: '9652487696888099712012', price: '0.000003415303425866218', quoteAmount: '32966174299313441' }; assert.ok(Math.abs(paid(x) - .0329661743) < 1e-9); assert.equal(paid({ quoteAmount: '0.5' }), .5); assert.ok(Math.abs(worth(x, 3000) - 98.9) < .1);
  const t = (timestamp, side, actor) => ({ timestamp, side, actor, tokenAmount: '1000000000000000000', price: '2' }), f = flow([t(9999, 'buy', 'a'), t(9000, 'sell', 'b'), t(8000, 'buy', 'a'), t(100, 'buy', 'c')], 10, 10000, 4); assert.deepEqual(f, { trades: 3, bought: 40, sold: 20, buyers: 1, sellers: 1, whole: true }); assert.equal(flow([t(9999, 'buy', 'a')], 1, 10000, 1).whole, false);
});
test('the largest trade is found near the true edge', async () => {
  const c = (u) => 1 - .97 / (1 + u / 10000), edge = 10000 * (.97 / .9 - 1); let n = 0; const r = await largest(async (u) => { n++; return c(u); }, .1, 1e5); assert.ok(r.usd <= edge && r.usd > edge * .93, `${r.usd} of ${edge}`); assert.ok(r.cost <= .1 && n <= 19);
  assert.equal((await largest(async (u) => c(u), .02, 1e5)).usd, 0); assert.equal((await largest(async () => null, .1, 1e5)).usd, null); assert.ok((await largest(async () => .03, .1, 1e5)).atLeast); const cap = await largest(async (u) => u > 500 ? null : .03, .1, 1e5); assert.ok(cap.refused && cap.usd <= 500 && cap.usd > 450);
});
test('limits are strict and a misspelled one is refused', () => {
  for (const r of [null, {}, [], { maxeth: 1 }, { maxEth: '' }, { maxEth: -1 }, { maxEth: true }, { contracts: [] }, { contracts: ['x'] }, { approvals: 'some' }, { minTrust: 11 }, { receive: { token: C1 } }]) assert.throws(() => readRules(r), undefined, JSON.stringify(r)); assert.deepEqual(readRules({ maxEth: '0.1', spend: ['eth'] }), { maxEth: .1, spend: ['ETH'] });
  const fx = { ok: true, out: [{ token: null, symbol: 'ETH', amount: '0.01' }], in: [{ token: C1, symbol: 'HKT', amount: '100' }], approvals: [] }, to = [{ to: R }], all = { maxEth: .01, contracts: [R], spend: ['ETH'], receive: { token: C1, least: 100 }, approvals: 'exact', minTrust: 5 }, T = new Map([[C1.toLowerCase(), 7]]), ask = (r, f = fx, c = to, t = T) => judge(readRules(r), f, c, t), broke = (x) => x.lines.filter((l) => !l.pass).map((l) => l.rule).join();
  assert.ok(ask(all).allow); assert.equal(ask(all).unlimited.length, 0); assert.equal(broke(ask({ maxEth: .009 })), 'maxEth'); assert.equal(broke(ask({ contracts: [BAD] })), 'contracts'); assert.equal(broke(ask({ spend: [C1] })), 'spend'); assert.equal(broke(ask({ receive: { token: C1, least: 101 } })), 'receive'); assert.equal(broke(ask({ minTrust: 8 })), 'minTrust'); assert.equal(broke(ask({ minTrust: 0 }, fx, to, new Map())), 'minTrust');
  assert.equal(broke(ask({ maxEth: 1 }, { ...fx, ok: false, why: 'no' })), 'works'); assert.equal(broke(ask({ spend: ['ETH'] }, { ...fx, out: [{ token: C1, nft: '1' }] })), 'spend');
  const ap = (o) => ({ ...fx, approvals: [{ token: C1, symbol: 'HKT', raw: '5', spender: BAD, contract: true, unlimited: false, ...o }] }); assert.ok(ask({ approvals: 'exact' }, ap({})).allow); assert.ok(!ask({ approvals: 'none' }, ap({})).allow); assert.ok(!ask({ approvals: 'exact' }, ap({ unlimited: true })).allow); assert.ok(!ask({ approvals: 'exact' }, ap({ contract: false })).allow); assert.ok(ask({ approvals: 'none' }, ap({ raw: '0' })).allow);
  const two = [{ to: C1, data: '0x095ea7b3' }, { to: R }]; assert.ok(ask({ contracts: [R], spend: [C1, 'ETH'] }, fx, two).allow); assert.ok(!ask({ contracts: [R] }, fx, two).allow); assert.ok(!ask({ contracts: [R], spend: [C1, 'ETH'] }, fx, [{ to: C1, data: '0xa9059cbb' }, { to: R }]).allow); assert.ok(!ask({ contracts: [R], spend: [C1, 'ETH'] }, fx, [{ to: C1, data: '0x095ea7b3' }]).allow);
});
test('a badge carries strange names safely', () => { const b = badge({ symbol: '<script>&"\u202e', level: 7, word: 'Fair' }); assert.ok(!b.includes('<script>') && !b.includes('\u202e') && b.includes('7 of 10, fair')); assert.ok(badge({ symbol: 'A', level: 0, word: 'No price' }).includes('no price')); });
test('compare names one match in one way', () => { let s = 3; const r = () => (s = s * 16807 % 2147483647) / 2147483647 - .5, a = [], b = []; for (let i = 0; i < 300; i++) { a.push({ t: i * 300, c: Math.exp(r() * .1) }); b.push({ t: i * 300, c: Math.exp(r() * .1) }); } const l = together(a, b); assert.ok(l.why.includes(l.corr.toFixed(2) + ' on a scale')); });
test('a refused large read is asked again and never becomes an empty wallet', async () => {
  const no = { status: 'failure', error: new Error('HTTP request failed.') }, yes = { status: 'success', result: 5n }; let n = 0;
  assert.deepEqual(await manyReads([1, 2], async () => ++n < 3 ? [no, no] : [yes, no], 1), [yes, no]); assert.equal(n, 3); await assert.rejects(manyReads([1, 2], async () => [no, no], 1), /did not answer/); await assert.rejects(manyReads([1, 2], async () => { throw new Error('x'); }, 1)); assert.deepEqual(await manyReads([1], async () => [no], 1), [no]);
});
