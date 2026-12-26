// How far a shown price can be trusted, from 0 (no price) to 10 (firm). Every point taken off is listed with its reason.
import * as hookit from './hookit.mjs';
import { card, family } from './desks.mjs';
import { UserError, addr } from './ink.mjs';

const usd = (x) => '$' + Math.round(x).toLocaleString('en-US');
// `quiet` is the seconds since the last trade as far as Hookit's list tells: it stops counting at one hour.
export function trust(p, now, older = 0) {
  if (p.rail !== 'master') return { level: 0, word: 'No price', why: [{ off: 10, text: 'It is on Hookit\'s older Classic rail, which the router here cannot trade.' }] };
  if (!(Number(p.priceEth) > 0)) return { level: 0, word: 'No price', why: [{ off: 10, text: 'Hookit shows no price for it.' }] };
  const why = [], take = (off, text) => why.push({ off, text }), n = p.trades24h || 0, tax = 1 + (p.hookTaxBps || 0) / 100, deep = p.liquidity || 0, age = now - p.launchedAt;
  if (!n) take(age < 86400 ? 6 : 8, age < 86400 ? 'Nobody has traded it since it launched. The price is only its opening price.' : 'Nobody traded it in 24 hours. The price is left over from an older trade.');
  else if (n < 5) take(5, `Only ${n} ${n === 1 ? 'trade' : 'trades'} in 24 hours.`);
  else if (n < 25) take(3, `Only ${n} trades in 24 hours.`);
  else if (n < 100) take(1, `${n} trades in 24 hours, which is not many.`);
  if (n && (p.idleSec ?? 3600) >= 3600) take(2, 'No trade in the last hour.'); else if (n && p.idleSec >= 1200) take(1, 'No trade in the last 20 minutes.');
  if (deep < 3000) take(3, `Its pool is worth ${usd(deep)}, so a small sale moves the price.`); else if (deep < 10000) take(2, deep < 6000 ? `Its pool is worth ${usd(deep)}, about what a new launch starts with.` : `Its pool is worth ${usd(deep)}, which is shallow.`); else if (deep < 30000) take(1, `Its pool is worth ${usd(deep)}.`);
  if (tax >= 8) take(2, `Each trade pays about ${tax}%, so you never get the shown price.`); else if (tax >= 5) take(1, `Each trade pays about ${tax}%.`);
  if (Math.abs(p.change1h || 0) >= 30) take(2, `It moved ${Math.round(Math.abs(p.change1h))}% in the last hour.`); else if (Math.abs(p.change1h || 0) >= 10) take(1, `It moved ${Math.round(Math.abs(p.change1h))}% in the last hour.`);
  if (n && age < 3600) take(1, 'It is less than an hour old.');
  if (older) take(1, `${older === 1 ? 'An older coin has' : `${older} older coins have`} the same name and ticker.`);
  const level = Math.max(1, 10 - why.reduce((s, x) => s + x.off, 0));
  return { level, word: level >= 8 ? 'Firm' : level >= 5 ? 'Fair' : level >= 3 ? 'Thin' : 'Weak', why: why.sort((a, b) => b.off - a.off) };
}
let kept = null; // the whole board is worked out once per list
const board = (pools, now) => kept?.pools === pools ? kept.all : (kept = { pools, all: pools.map((p) => ({ ...card(p), liquidity: p.liquidity || 0, ...trust(p, now, family(p, pools).older.length) })) }).all;
export async function levels() { const { pools } = await hookit.launches(); return new Map(board(pools, Date.now() / 1000).map((x) => [x.address, x])); }
export async function trustBoard({ coin, q = '', least = 0, limit = 60 }) {
  const { pools } = await hookit.launches(), now = Date.now() / 1000, one = (p) => ({ ...card(p), liquidity: p.liquidity || 0, ...trust(p, now, family(p, pools).older.length) });
  if (coin) { const a = addr(coin, 'coin address').toLowerCase(), p = pools.find((x) => x.contractAddress?.toLowerCase() === a); if (!p) throw new UserError('Hookit does not know this coin.', 404); return { now: Math.floor(now), ...one(p) }; }
  const s = String(q).trim().toLowerCase().replace(/^\$/, ''), all = board(pools, now), count = { Firm: 0, Fair: 0, Thin: 0, Weak: 0, 'No price': 0 }; for (const x of all) count[x.word]++;
  const rows = all.filter((x) => x.level >= (+least || 0) && (!s || x.symbol?.toLowerCase().includes(s) || x.name?.toLowerCase().includes(s) || x.address.toLowerCase() === s)).sort((a, b) => b.level - a.level || (b.volume24h || 0) - (a.volume24h || 0));
  return { now: Math.floor(now), total: all.length, count, found: rows.length, coins: rows.slice(0, Math.min(200, Math.max(1, +limit || 60))) };
}
