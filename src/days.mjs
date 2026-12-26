// One page per day (UTC), built from the record alone.
import * as M from './model.mjs';
import { UserError } from './ink.mjs';
const DAY = 86400, KINDS = { price600: 'Coin price, 10 minutes ahead', price3600: 'Coin price, 1 hour ahead', price86400: 'Coin price, 24 hours ahead', floor3600: 'Floor, 1 hour', fee600: 'Ink base fee, 600 blocks ahead', launches3600: 'Launches on Hookit, next hour' };
export const iso = (t) => new Date(t * 1000).toISOString().slice(0, 10);
export class Days {
  constructor(ledger) { this.ledger = ledger; this.kept = new Map(); }
  // Entries are written in time order, so the first one of a day is found by halving.
  #first(t) { let a = 0, b = this.ledger.count; while (a < b) { const m = (a + b) >> 1; if ((this.ledger.get(m).at ?? 0) < t) a = m + 1; else b = m; } return a; }
  range() { const n = this.ledger.count; if (!n) return []; const a = Math.floor(this.ledger.get(0).at / DAY), b = Math.floor(this.ledger.get(n - 1).at / DAY); return Array.from({ length: b - a + 1 }, (_, i) => iso((b - i) * DAY)); }
  read(date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || !this.range().includes(date)) throw new UserError('There is no report for that day. Write the day as 2026-12-25.', 404);
    const from = Date.parse(date + 'T00:00:00Z') / 1000, whole = Date.now() / 1000 > from + DAY + 600, old = this.kept.get(date);
    if (old && (whole ? old.whole : Date.now() - old.made < 60e3)) return old.r;
    const a = this.#first(from), z = this.#first(from + DAY), sums = {}, coins = new Map(), miss = []; let written = 0, marked = 0, calls = 0, trade = { n: 0, right: 0, score: 0 }, fees = null, seen = new Map();
    for (let i = a; i < z; i += 1000) for (const e of this.ledger.slice(i, Math.min(z, i + 1000))) {
      if (e.type === 'forecast') { written++; seen.set(e.n, e); if (e.coin) coins.set(e.coin, e.name); if (e.kind === 'fee') fees = fees ? [Math.min(fees[0], e.start), Math.max(fees[1], e.start)] : [e.start, e.start]; continue; }
      if (e.type === 'call') { calls++; continue; } if (e.type !== 'mark') continue;
      const f = seen.get(e.of) ?? this.ledger.get(e.of); seen.delete(e.of); if (e.result === 'void') continue; if (f.type === 'call') continue; marked++;
      if (f.kind === 'trade') { trade.n++; if (e.result === 'hit') trade.right++; trade.score += M.brier(f.chance, e.value); continue; }
      const k = f.kind + f.horizon, s = KINDS[k] && (sums[k] ??= { name: KINDS[k], n: 0, hits: 0, target: f.kind === 'floor' ? M.FLOOR : M.TARGET }); if (!s) continue; s.n++; if (e.result === 'hit') s.hits++;
      else if (f.coin && e.value > 0) { const lo = Math.log(f.low), hi = f.high ? Math.log(f.high) : Infinity, v = Math.log(e.value); miss.push({ n: f.n, name: f.name, coin: f.coin, kind: f.kind, horizon: f.horizon, start: f.start, low: f.low, high: f.high, value: e.value, by: v < lo ? lo - v : v - hi, tx: e.tx }); }
    }
    miss.sort((x, y) => y.by - x.by); const once = new Set(), top = miss.filter((m) => !once.has(m.coin) && once.add(m.coin)).slice(0, 8), list = this.range(), i = list.indexOf(date);
    const r = { date, whole, from: a, to: z - 1, written, marked, calls, coins: coins.size, kinds: Object.values(sums).map((s) => ({ ...s, rate: s.hits / s.n, range: M.wilson(s.hits, s.n) })), trade: trade.n ? { n: trade.n, right: trade.right, score: trade.score / trade.n } : null, misses: top, fees, before: list[i + 1] ?? null, after: list[i - 1] ?? null };
    this.kept.set(date, { r, whole, made: Date.now() }); if (this.kept.size > 90) this.kept.delete(this.kept.keys().next().value); return r;
  }
}
