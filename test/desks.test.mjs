import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import * as M from '../src/model.mjs'; import * as O from '../src/openings.mjs'; import { Ledger } from '../src/ledger.mjs'; import { Machine } from '../src/machine.mjs';
globalThis.addEventListener ??= () => {}; globalThis.document ??= { querySelector: () => null, querySelectorAll: () => [], createElement: () => ({ style: {} }), addEventListener() {} }; const { says, came } = await import('../public/lib.js');
const machine = (f) => new Machine(new Ledger(f), () => {}), tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mari-')), 'r.jsonl');
const T = (timestamp, actor, side, q, price = 1) => ({ timestamp, actor, side, quoteAmount: String(q), price: String(price), txHash: actor + timestamp });
test('an opening counts only its first hour', () => {
  const o = O.opening([T(9000, 'c', 'buy', 50), T(3000, 'b', 'sell', 1, 2), T(1000, 'b', 'buy', 2), T(10, 'a', 'buy', 2)], 0);
  assert.equal(o.trades, 3); assert.equal(o.wallets, 2); assert.equal(o.late, 1); assert.equal(o.kept, .75); assert.equal(o.top, .6); assert.ok(Math.abs(o.move - Math.log(2)) < 1e-9);
});
test('an empty first hour gives plain zeros', () => assert.deepEqual(O.opening([], 0), { trades: 0, wallets: 0, late: 0, kept: 0, top: 0, move: 0 }));
test('a swap on Ink reads as a buy or a sale at its price', () => {
  const w = (x) => BigInt.asUintN(256, x).toString(16).padStart(64, '0'), root = BigInt(Math.floor(Math.sqrt(4) * 2 ** 48)) << 48n, log = { transactionHash: '0x1', data: '0x' + w(-(10n ** 18n)) + w(4n * 10n ** 18n) + w(root) + w(1n) + w(0n) + w(0n) };
  const a = O.readSwap(log, { tokenIsCurrency0: false }, 5, 'me'); assert.equal(a.side, 'buy'); assert.equal(a.quoteAmount, '1'); assert.ok(Math.abs(a.price - .25) < 1e-9); const b = O.readSwap(log, { tokenIsCurrency0: true }, 5, 'me'); assert.equal(b.side, 'sell'); assert.equal(b.quoteAmount, '4'); assert.ok(Math.abs(b.price - 4) < 1e-9);
});
test('a crowded launch gets a higher chance than an empty one, and little data gives none', () => {
  const o = (w) => ({ wallets: w, trades: w * 2, late: w / 2, kept: .5, top: .2 }), rows = Array.from({ length: 200 }, (_, i) => ({ a: String(i), o: o(i % 60), day2: i % 60 > 40 }));
  assert.ok(O.chance(o(58), rows) > .8); assert.ok(O.chance(o(1), rows) < .1); assert.equal(O.chance(o(1), rows.slice(0, 99)), null); assert.equal(O.crowds(rows).reduce((s, c) => s + c.n, 0), 200);
});
test('launches from a steady hour stay near that count', () => {
  const times = Array.from({ length: 4000 }, (_, i) => i * 180), r = M.countBand(times, 4000 * 180); assert.ok(Math.abs(r.last - 20) <= 1); assert.ok(r.band[0] >= 17 && r.band[1] <= 22 && r.band[0] <= r.last && r.band[1] >= r.last, String(r.band)); assert.equal(M.countBand(times.slice(-10), 4000 * 180), null);
});
test('the new fee method learns on its own and the old misses stay in the score', () => {
  const f = tmp(), m = machine(f), fee = (extra, result) => { const e = m.add({ type: 'forecast', round: 600, kind: 'fee', name: 'Ink base fee', horizon: 600, at: 0, due: 600, start: 100, low: 90, high: 110, plainLow: 90, plainHigh: 110, chance: .8, ...extra }); m.add({ type: 'mark', of: e.n, value: result === 'hit' ? 100 : 200, result }); };
  fee({}, 'miss'); assert.equal(m.k.fee600m2, undefined); fee({ m: 2 }, 'miss'); assert.ok(Math.abs(m.k.fee600m2 - Math.exp(.03 * .8)) < 1e-9); const s = m.score().fee; assert.equal(s.n, 2); assert.equal(s.hits, 0); assert.equal(s.correction, m.k.fee600m2); assert.deepEqual(s.recent, { n: 2, hits: 0 }); assert.deepEqual(machine(f).score(), m.score());
});
test('day-two chances and launch counts are scored and survive a restart', () => {
  const f = tmp(), m = machine(f), d = m.add({ type: 'forecast', kind: 'day2', coin: '0x1', name: 'X', horizon: 169000, at: 0, born: 0, due: 172800, wallets: 9, trades: 20, chance: .7, plain: .1 }), l = m.add({ type: 'forecast', kind: 'launches', name: 'Hookit launches', horizon: 3600, at: 0, due: 3600, start: 0, low: 0, high: 4, plainLow: 0, plainHigh: 3, chance: .8 });
  assert.equal(m.score().day2.open, 1); m.add({ type: 'mark', of: d.n, value: 1, result: 'hit' }); m.add({ type: 'mark', of: l.n, value: 5, result: 'miss' });
  const s = m.score(); assert.ok(Math.abs(s.day2.score - .09) < 1e-9); assert.ok(Math.abs(s.day2.plain - .81) < 1e-9); assert.equal(s.launches.n, 1); assert.equal(s.launches.hits, 0); assert.ok(Number.isFinite(s.launches.score) && Number.isFinite(s.launches.width)); assert.ok(m.k.launches3600 > 1); assert.deepEqual(machine(f).score(), s);
  assert.match(says(d, d), /70% chance that X/); assert.equal(came(d, { value: 1, result: 'hit' }), 'It traded'); assert.match(came(l, { value: 5, result: 'miss' }), /5 launched, outside/);
});
