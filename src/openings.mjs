// How every Hookit launch opened and whether anyone still traded it on its second day.
import fs from 'node:fs';
import path from 'node:path';
import * as hookit from './hookit.mjs';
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
// All trades of the first hour, whatever came after.
export async function firstHour(p) {
  const a = p.contractAddress, end = p.launchedAt + HOUR; let tr = await hookit.trades(a, 200, 0, 60e3); if (tr.length < 200) return { tr, total: tr.length, whole: true };
  const total = (await hookit.stats(a)).tradesIndexed; tr = [];
  for (let o = Math.max(0, total - 200); ; o = Math.max(0, o - 200)) { const x = await hookit.trades(a, 200, o, 60e3); const id = (y) => y.txHash + y.side + y.price + y.quoteAmount, seen = new Set(tr.map(id)); tr = x.filter((y) => !seen.has(id(y))).concat(tr); if (!o || !x.length || x[0].timestamp > end || tr.length > 3000) break; }
  return { tr, total, whole: false };
}
export async function study(p) {
  const { tr, total, whole } = await firstHour(p), a = p.launchedAt + DAY, b = a + DAY, o = opening(tr, p.launchedAt);
  const last = whole ? tr.find((x) => x.timestamp <= b) : await lastBefore(p.contractAddress, total, b);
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
  const now = Math.floor(Date.now() / 1000), age = now - p.launchedAt, { tr } = await firstHour(p), o = opening(tr, p.launchedAt), rows = book.rows.filter((r) => r.a !== p.contractAddress), near = rows.length >= 100 ? similar(o, rows) : [];
  const own = book.rows.find((r) => r.a === p.contractAddress);
  return { launchedAt: p.launchedAt, age, early: age < HOUR, opening: o, chance: chance(o, rows), near: near.length, nearDay2: near.filter((r) => r.day2).length, studied: rows.length, base: rows.length ? rows.filter((r) => r.day2).length / rows.length : null, day2: own ? own.day2 : null, like: near.slice(0, 8).map((r) => ({ address: r.a, symbol: r.s, wallets: r.o.wallets, trades: r.o.trades, day2: r.day2 })), waiting: book.waiting, readAt: now };
}
