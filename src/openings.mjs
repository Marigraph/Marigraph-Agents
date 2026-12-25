// How every Hookit launch opened and whether anyone still traded it on its second day.
import fs from 'node:fs';
import path from 'node:path';
import * as hookit from './hookit.mjs';
import { client, blockAt } from './ink.mjs';
export const HOUR = 3600, DAY = 86400;

// What the first hour looked like. `trades` are newest first and reach back to the launch.
export function opening(trades, born, until = born + HOUR) {
  const t = trades.filter((x) => x.timestamp <= until), by = new Map(); let buys = 0, sells = 0;
  for (const x of t) { const q = Number(x.quoteAmount) || 0; if (x.side === 'buy') buys += q; else sells += q; const v = by.get(x.actor) || 0; by.set(x.actor, v + q); }
  const p = t.map((x) => Number(x.price)), all = buys + sells;
  return { trades: t.length, wallets: by.size, late: t.filter((x) => x.timestamp > until - HOUR / 2).length, kept: buys ? Math.max(0, 1 - sells / buys) : 0, top: all ? Math.max(...by.values()) / all : 0, move: p.length ? Math.log(p[0] / p.at(-1)) : 0 };
}
// A coin's place among the others: size of the crowd, whether it was still there after half an hour, whether money stayed.
export const place = (o) => [Math.log1p(o.wallets) * 1.2, Math.log1p(o.trades) * .6, Math.log1p(o.late) * 1.2, o.kept * .8, o.top * .5];
export function similar(o, rows, k = 30) {
  const a = place(o); return rows.map((r) => ({ r, d: place(r.o).reduce((s, x, i) => s + (x - a[i]) ** 2, 0) })).sort((x, y) => x.d - y.d).slice(0, k).map((x) => x.r);
}
// Chance of a trade on day two: the share among the nearest launches, pulled a little towards the share of all.
export function chance(o, rows, k = 30) { if (rows.length < 100) return null; const near = similar(o, rows, k), base = rows.filter((r) => r.day2).length / rows.length; return Math.min(.99, Math.max(.01, (near.filter((r) => r.day2).length + 2 * base) / (near.length + 2))); }

// The last trade at or before a moment, found by halving, for coins with a long history.
export async function lastBefore(a, total, ts, ttl = 300e3) {
  let lo = 0, hi = Math.max(0, total - 1);
  for (let i = 0; i < 24 && lo <= hi; i++) {
    const mid = Math.floor((lo + hi) / 2), x = await hookit.trades(a, 200, mid, ttl); if (!x.length) { hi = mid - 1; continue; }
    if (x.at(-1).timestamp > ts) lo = mid + x.length; else if (x[0].timestamp <= ts) { if (mid === 0) return x[0]; hi = mid - 1; if (lo > hi) return x[0]; } else return x.find((y) => y.timestamp <= ts);
  }
  return null;
}
// Hookit lists only the newest 2,000 trades of a coin. What came before is read from Ink's own swap events.
export const CAP = 2000;
const SWAP = '0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f', POOLS = '0x360e68faccca8ca495c1b759fd9eee466db9fb32';
const retry = async (f) => { for (let i = 0; ; i++) try { return await f(); } catch (e) { if (i > 4) throw e; await new Promise((r) => setTimeout(r, 700 * 2 ** i)); } };
const swaps = (st, from, to) => retry(() => client.request({ method: 'eth_getLogs', params: [{ address: POOLS, fromBlock: '0x' + from.toString(16), toBlock: '0x' + to.toString(16), topics: [SWAP, st.poolId] }] }));
// Ink makes one block a second; one look at the guess corrects it.
export async function blockNear(ts) { const now = await retry(() => client.getBlock()); let n = Number(now.number) - (Number(now.timestamp) - ts); n += ts - (await retry(() => blockAt(n))).time; return n; }
export function readSwap(log, st, time, actor) {
  const w = (i) => BigInt.asIntN(256, BigInt('0x' + log.data.slice(2 + i * 64, 66 + i * 64))), a = w(0), b = w(1), root = Number(w(2)) / 2 ** 96, [coin, quote] = st.tokenIsCurrency0 ? [a, b] : [b, a], p = root * root * 10 ** ((st.tokenIsCurrency0 ? 1 : -1) * ((st.decimals ?? 18) - (st.quoteDecimals ?? 18)));
  return { timestamp: time, actor, side: coin > 0n ? 'buy' : 'sell', quoteAmount: String(Math.abs(Number(quote)) / 10 ** (st.quoteDecimals ?? 18)), price: st.tokenIsCurrency0 ? p : 1 / p, txHash: log.transactionHash };
}
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
export async function chainHour(p, st) {
  const b0 = await blockNear(p.launchedAt), range = { fromBlock: '0x' + b0.toString(16), toBlock: '0x' + (b0 + HOUR).toString(16) };
  const [logs, moves] = await Promise.all([swaps(st, b0, b0 + HOUR), retry(() => client.request({ method: 'eth_getLogs', params: [{ address: p.contractAddress, ...range, topics: [TRANSFER] }] }))]), by = new Map();
  // The buyer is where the coins ended up in that transaction, the seller is where they came from.
  for (const m of moves) { const x = by.get(m.transactionHash), from = '0x' + m.topics[1].slice(26), to = '0x' + m.topics[2].slice(26); if (x) x.to = to; else by.set(m.transactionHash, { from, to }); }
  return logs.reverse().map((l) => { const t = readSwap(l, st, p.launchedAt + Number(l.blockNumber) - b0, null), m = by.get(l.transactionHash); return { ...t, actor: m ? t.side === 'buy' ? m.to : m.from : l.transactionHash }; });
}
// The last swap between two moments, looked up on Ink hour by hour from the end.
export async function lastOnChain(st, a, b) {
  const b0 = await blockNear(a), end = b0 + b - a;
  for (let hi = end; hi > b0; hi -= HOUR) { const l = (await swaps(st, Math.max(b0 + 1, hi - HOUR + 1), hi)).at(-1); if (l) return { timestamp: a + Number(l.blockNumber) - b0, txHash: l.transactionHash }; }
  return null;
}
// The last trade in (a, b], from Hookit where its list reaches back that far, else from Ink.
export async function lastIn(p, a, b, ttl = 300e3) {
  const st = await hookit.stats(p.contractAddress), total = st.tradesIndexed; if (!total) return null;
  const l = await lastBefore(p.contractAddress, total, b, ttl); if (l) return l.timestamp > a ? l : null;
  return total >= CAP ? lastOnChain(st, a, b) : null;
}
// All trades of the first hour, whatever came after.
const hours = new Map();
export async function firstHour(p) {
  const a = p.contractAddress, end = p.launchedAt + HOUR; let tr = await hookit.trades(a, 200, 0, 60e3); if (tr.length < 200) return { tr, total: tr.length, whole: true };
  const st = await hookit.stats(a), total = st.tradesIndexed;
  if (total >= CAP) { if (!hours.has(a)) { const x = chainHour(p, st); hours.set(a, x); if (hours.size > 200) hours.delete(hours.keys().next().value); x.then(() => Date.now() / 1000 < end + 60, () => true).then((drop) => drop && hours.delete(a)); } return { tr: await hours.get(a), total, whole: false }; }
  tr = [];
  for (let o = Math.max(0, total - 200); ; o = Math.max(0, o - 200)) { const x = await hookit.trades(a, 200, o, 60e3); const id = (y) => y.txHash + y.side + y.price + y.quoteAmount, seen = new Set(tr.map(id)); tr = x.filter((y) => !seen.has(id(y))).concat(tr); if (!o || !x.length || x[0].timestamp > end || tr.length > 3000) break; }
  return { tr, total, whole: false };
}
export async function study(p) {
  const { tr, whole } = await firstHour(p), a = p.launchedAt + DAY, b = a + DAY, o = opening(tr, p.launchedAt);
  const last = whole ? tr.find((x) => x.timestamp <= b) : await lastIn(p, a, b);
  return { a: p.contractAddress, s: p.ticker, t: p.launchedAt, o, day2: !!last && last.timestamp > a };
}
// Studied once per coin, kept on disk, so a restart does not ask Hookit again.
export class Openings {
  constructor(dir, log = () => {}) {
    this.file = path.join(dir, 'openings.jsonl'); this.log = log; this.rows = []; this.seen = new Set(); this.failed = new Map(); this.waiting = 0;
    if (fs.existsSync(this.file)) for (const l of fs.readFileSync(this.file, 'utf8').split('\n')) { try { const r = JSON.parse(l); if (!this.seen.has(r.a)) { this.rows.push(r); this.seen.add(r.a); } } catch { /* a line cut short by a restart is studied again */ } }
  }
  async work(limit = 30, lanes = 2) {
    const now = Date.now() / 1000, { pools } = await hookit.launches();
    const due = pools.filter((p) => p.rail === 'master' && p.contractAddress && !this.seen.has(p.contractAddress) && now - p.launchedAt > 2 * DAY + 300 && now - p.launchedAt < 30 * DAY && (this.failed.get(p.contractAddress) ?? 0) < 4).sort((x, y) => y.launchedAt - x.launchedAt);
    this.waiting = due.length; const q = due.slice(0, limit), got = [];
    await Promise.all(Array.from({ length: lanes }, async () => { while (q.length) { const p = q.shift(); try { got.push(await study(p)); } catch (e) { this.failed.set(p.contractAddress, (this.failed.get(p.contractAddress) ?? 0) + 1); this.log('opening later', p.ticker, e.message.slice(0, 80)); } } }));
    for (const r of got) if (!this.seen.has(r.a)) { this.rows.push(r); this.seen.add(r.a); }
    if (got.length) fs.appendFileSync(this.file, got.map((r) => JSON.stringify(r) + '\n').join(''));
    this.waiting = Math.max(0, this.waiting - got.length); return got.length;
  }
}

// How launches did by the size of their first-hour crowd.
export function crowds(rows) {
  return [[0, 1], [2, 4], [5, 9], [10, 19], [20, 39], [40, 1e9]].map(([a, b]) => { const s = rows.filter((r) => r.o.wallets >= a && r.o.wallets <= b); return { from: a, to: b > 1e6 ? null : b, n: s.length, day2: s.filter((r) => r.day2).length }; });
}
// One coin next to the launches that opened like it.
export async function readLaunch(p, book) {
  const now = Math.floor(Date.now() / 1000), age = now - p.launchedAt, own = book.rows.find((r) => r.a === p.contractAddress) ?? (age > 2 * DAY ? await study(p) : null), o = own?.o ?? opening((await firstHour(p)).tr, p.launchedAt), rows = book.rows.filter((r) => r.a !== p.contractAddress), near = rows.length >= 100 ? similar(o, rows) : [];
  return { launchedAt: p.launchedAt, age, early: age < HOUR, opening: o, chance: chance(o, rows), near: near.length, nearDay2: near.filter((r) => r.day2).length, studied: rows.length, base: rows.length ? rows.filter((r) => r.day2).length / rows.length : null, day2: own ? own.day2 : null, like: near.slice(0, 8).map((r) => ({ address: r.a, symbol: r.s, wallets: r.o.wallets, trades: r.o.trades, day2: r.day2 })), waiting: book.waiting, readAt: now };
}
