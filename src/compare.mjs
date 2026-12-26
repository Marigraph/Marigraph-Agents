// Two coins side by side, and whether they really move together. A pair has to pass three tests before it gets a number.
import * as hookit from './hookit.mjs';
import { card, family } from './desks.mjs';
import { trust } from './trust.mjs';
import { UserError, addr } from './ink.mjs';

export const NEED = { bars: 60, corr: 0.5, drift: 0.5 };
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const fit = (x, y) => { const mx = mean(x), my = mean(y); let xy = 0, xx = 0, yy = 0; for (let i = 0; i < x.length; i++) { xy += (x[i] - mx) * (y[i] - my); xx += (x[i] - mx) ** 2; yy += (y[i] - my) ** 2; } return { beta: xx ? xy / xx : 0, corr: xx && yy ? xy / Math.sqrt(xx * yy) : 0 }; };
// Only five-minute steps in which both coins traded are counted. Filling a gap would invent a price.
// `beta` is how far the second coin moved for each 1% of the first.
export function together(a, b, step = 300) {
  const A = new Map(a.map((c) => [c.t, Math.log(Number(c.c))])), B = new Map(b.map((c) => [c.t, Math.log(Number(c.c))])), x = [], y = [];
  for (const [t, v] of A) { const p = A.get(t - step), q = B.get(t - step), w = B.get(t); if ([v, p, q, w].every(Number.isFinite)) { x.push(v - p); y.push(w - q); } }
  const out = { bars: x.length, need: NEED };
  if (x.length < NEED.bars) return { ...out, pass: false, failed: 'bars', why: `They traded in the same five-minute steps ${x.length} times. At least ${NEED.bars} are needed.` };
  const f = fit(x, y), h = x.length >> 1, one = fit(x.slice(0, h), y.slice(0, h)), two = fit(x.slice(h), y.slice(h)); out.corr = +f.corr.toFixed(3);
  if (f.corr < NEED.corr) return { ...out, pass: false, failed: 'corr', why: `Their moves match only ${out.corr.toFixed(2)} on a scale from -1 to 1. At least ${NEED.corr} is needed.` };
  const drift = Math.abs(one.beta - two.beta) / Math.max(1e-9, Math.abs(f.beta)); out.drift = +drift.toFixed(3);
  if (drift > NEED.drift) return { ...out, pass: false, failed: 'drift', why: 'The link changed too much between the first half and the second half of the day.' };
  return { ...out, pass: true, beta: +f.beta.toFixed(3) };
}
export async function compare(a, b, machine) {
  a = addr(a, 'coin address'); b = addr(b, 'coin address'); if (a === b) throw new UserError('Choose two different coins.');
  const [{ pools }, p, q, ca, cb] = await Promise.all([hookit.launches(), hookit.coin(a), hookit.coin(b), hookit.candles(a).catch(() => []), hookit.candles(b).catch(() => [])]), now = Math.floor(Date.now() / 1000), open = [...machine.open.values()];
  const side = (x) => { const f = (k, h) => { const y = open.filter((z) => z.kind === k && z.horizon === h && z.coin === x.contractAddress).at(-1); return y ? { n: y.n, low: y.low / y.start - 1, high: y.high ? y.high / y.start - 1 : null } : null; }; return { ...card(x), liquidity: x.liquidity || 0, trust: trust(x, now, family(x, pools).older.length), band10: f('price', 600), band60: f('price', 3600), floor: f('floor', 3600) }; };
  return { now, a: side(p), b: side(q), link: p.quoteAsset === q.quoteAsset ? together(ca, cb) : { pass: false, failed: 'pair', why: `One trades against ${p.quoteAsset} and the other against ${q.quoteAsset}, so their prices are in different units.` } };
}
