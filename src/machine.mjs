// The machine: writes forecasts before the outcome, marks them after, adjusts, repeats.
import * as ink from './ink.mjs';
import * as hookit from './hookit.mjs';
import * as M from './model.mjs';
import { Calls, judge } from './calls.mjs';

export const ROUND = 600; // a round every ten minutes
const COINS = 8;
const HORIZONS = [600, 3600];
const now = () => Math.floor(Date.now() / 1000);
const sig = (x) => Number(x.toPrecision(8));
async function pool(items, n, f) { const q = [...items]; await Promise.all(Array.from({ length: n }, async () => { while (q.length) await f(q.shift()); })); }

const KEEP = 2600; // marked forecasts kept in memory, a little over twelve hours of them

export class Machine {
  constructor(ledger, log = console.log) {
    this.ledger = ledger; this.log = log; this.open = new Map(); this.k = {}; this.done = []; this.stamps = []; this.calls = new Calls();
    this.sums = {}; this.graded = 0; this.voids = 0; this.markOf = []; this.total = 0;
    this.lastRound = 0; this.error = null; this.busy = false; this.started = now();
    ledger.each((e) => this.apply(e));
  }
  // State is rebuilt from the record alone, so a restart changes nothing.
  apply(e) {
    if (e.type === 'forecast') { this.open.set(e.n, e); this.total++; this.lastRound = Math.max(this.lastRound, e.round); }
    else if (e.type === 'call') this.calls.open.set(e.n, e);
    else if (e.type === 'stamp') this.stamps.push(e);
    else if (e.type === 'mark') {
      this.markOf[e.of] = e.n;
      if (this.calls.open.has(e.of)) return this.calls.close(e);
      const f = this.open.get(e.of); this.open.delete(e.of); this.graded++;
      this.done.push({ forecast: f, mark: e }); if (this.done.length > KEEP * 1.2) this.done.splice(0, this.done.length - KEEP);
      if (e.result === 'void') { this.voids++; return; }
      if (f.kind !== 'trade') { const key = f.kind + f.horizon; this.k[key] = M.learn(this.k[key] ?? 1, e.result === 'hit', f.kind === 'floor' ? M.FLOOR : M.TARGET); }
      this.count(f, e);
    }
  }
  // Running totals, so the score never needs the old entries again.
  count(f, m) {
    if (f.kind === 'trade') {
      const s = this.sums.trade ??= { n: 0, score: 0, plain: 0, steps: [0, .2, .4, .6, .8].map((a) => ({ from: a, to: a + .2, n: 0, said: 0, came: 0 })) };
      s.n++; s.score += M.brier(f.chance, m.value); s.plain += M.brier(f.plain, m.value);
      const b = s.steps.findLast((x) => f.chance >= x.from); b.n++; b.said += f.chance; b.came += m.value ? 1 : 0; return;
    }
    const s = this.sums[f.kind + f.horizon] ??= { n: 0, hits: 0, score: 0, plain: 0, width: 0 };
    s.n++; if (m.result === 'hit') s.hits++;
    if (f.kind === 'floor') { s.width += 1 - f.low / f.start; s.score += M.floorScore(f.low, m.value); s.plain += M.floorScore(f.plainLow, m.value); return; }
    s.width += (f.high - f.low) / f.start;
    s.score += M.intervalScore(f.low, f.high, m.value); s.plain += M.intervalScore(f.plainLow, f.plainHigh, m.value);
  }
  add(o) { const e = this.ledger.add(o); this.apply(e); return e; }

  start() { const tick = async () => { await this.tick(); this.timer = setTimeout(tick, 15e3); }; tick(); }
  stop() { clearTimeout(this.timer); }
  async tick() {
    if (this.busy) return; this.busy = true;
    try {
      await this.mark();
      const round = Math.floor(now() / ROUND) * ROUND;
      if (round > this.lastRound) await this.write(round);
      this.error = null; this.lastOk = now();
    } catch (e) { this.error = e.message.split('\n')[0].slice(0, 160); this.log('machine:', this.error); }
    finally { this.busy = false; }
  }

  async write(round) {
    const [{ pools }, chain] = await Promise.all([hookit.launches(), ink.chainNow()]);
    // The busiest coins with a pool, plus two quieter ones so the easy questions do not flatter the score.
    const live = pools.filter((p) => p.rail === 'master' && p.trades24h >= 25).sort((a, b) => b.trades24h - a.trades24h);
    const quiet = live.slice(COINS).filter((_, i) => (i + round / ROUND) % 7 === 0).slice(0, 2);
    const picks = [...live.slice(0, COINS - quiet.length), ...quiet];
    const base = { type: 'forecast', round, block: chain.number, blockHash: chain.hash };
    const rows = [];
    await pool(picks, 4, async (p) => {
      try {
        const tr = await hookit.trades(p.contractAddress, 200, 0, 5e3);
        if (tr.length < 20) return;
        const t = now(), p0 = Number(tr[0].price);
        for (const h of HORIZONS) {
          const w = M.rawWidth(tr, t, h); if (!w) continue;
          const k = this.k['price' + h] ?? 1, [lo, hi] = M.band(p0, w, k);
          rows.push({ ...base, kind: 'price', coin: p.contractAddress, name: p.ticker, unit: p.quoteAsset, horizon: h, at: t, due: t + h, start: sig(p0), low: sig(lo), high: sig(hi), plainLow: sig(p0 * Math.exp(-w)), plainHigh: sig(p0 * Math.exp(w)), chance: M.TARGET });
        }
        // How deep it may dip within the hour. Busy coins need a second page of trades to see enough hours.
        const more = tr.length === 200 && tr.at(-1).timestamp > t - 4 * 3600 ? tr.concat(await hookit.trades(p.contractAddress, 200, 200, 5e3)) : tr, d = M.rawFloor(more, t, 3600);
        if (d) { const k = this.k.floor3600 ?? 1; rows.push({ ...base, kind: 'floor', coin: p.contractAddress, name: p.ticker, unit: p.quoteAsset, horizon: 3600, at: t, due: t + 3600, start: sig(p0), low: sig(p0 * Math.exp(-d * k)), plainLow: sig(p0 * Math.exp(-d)), chance: M.FLOOR }); }
        const h = 600, since = tr.filter((x) => x.timestamp > t - 86400).length;
        const plain = M.clamp(1 - Math.exp(-since * h / Math.min(86400, Math.max(h, t - tr.at(-1).timestamp))), 0.01, 0.99);
        rows.push({ ...base, kind: 'trade', coin: p.contractAddress, name: p.ticker, horizon: h, at: t, due: t + h, chance: +M.tradeChance(tr, t, h).toFixed(3), plain: +plain.toFixed(3) });
      } catch (e) { this.log('skip', p.ticker, e.message.slice(0, 80)); }
    });
    // Ink's own base fee at an exact future block: anyone can check this one with a single call.
    const f = chain.fees.slice(0, -1).reverse(), h = 600, ms = [];
    for (let i = 0; i + h < f.length; i += 12) ms.push(Math.abs(Math.log(f[i] / f[i + h])));
    const w = M.clamp(M.weightedQuantile(ms, M.TARGET), 0.01, 3), [lo, hi] = M.band(chain.baseFee, w, this.k['fee' + h] ?? 1);
    rows.push({ ...base, kind: 'fee', name: 'Ink base fee', unit: 'wei', horizon: h, at: chain.time, due: chain.time + h, dueBlock: chain.number + h, start: chain.baseFee, low: Math.round(lo), high: Math.round(hi), plainLow: Math.round(chain.baseFee * Math.exp(-w)), plainHigh: Math.round(chain.baseFee * Math.exp(w)), chance: M.TARGET });
    rows.sort((a, b) => a.name.localeCompare(b.name) || a.horizon - b.horizon || a.kind.localeCompare(b.kind));
    for (const r of rows) this.add(r);
    this.lastRound = round;
    this.log(`round ${new Date(round * 1000).toISOString()}: ${rows.length} forecasts`);
  }

  async mark() {
    const t = now(), due = [...this.open.values(), ...this.calls.open.values()].filter((f) => f.due + 45 <= t); // leave the index 45 seconds to catch up
    const byCoin = Map.groupBy(due, (f) => f.coin ?? 'ink');
    await pool([...byCoin], 4, async ([coin, fs]) => {
      try {
        if (coin === 'ink') {
          for (const f of fs) { const b = await ink.blockAt(f.dueBlock); if (b) this.add({ type: 'mark', of: f.n, at: t, value: b.baseFee, blockHash: b.hash, result: b.baseFee >= f.low && b.baseFee <= f.high ? 'hit' : 'miss' }); }
          return;
        }
        const first = Math.min(...fs.map((f) => f.at)); let tr = [];
        for (let o = 0; o < 1000; o += 200) { const page = await hookit.trades(coin, 200, o, 0); tr.push(...page); if (page.length < 200 || page.at(-1).timestamp <= first) break; }
        const whole = tr.length % 200 !== 0 || tr.at(-1)?.timestamp <= first; // every trade since the forecasts were written
        for (const f of fs) {
          if (f.kind === 'floor' && whole) { const l = M.lowBetween(tr, f.at, f.due), v = l ? Number(l.price) : f.start; this.add({ type: 'mark', of: f.n, at: t, value: sig(v), ...(l && { tx: l.txHash }), result: v >= f.low ? 'hit' : 'miss' }); continue; }
          if (f.kind === 'floor') { if (t > f.due + 1800) this.add({ type: 'mark', of: f.n, at: t, result: 'void', why: 'The trades needed to mark this were out of reach.' }); continue; }
          if (f.type === 'call') { const m = judge(f, tr, t); if (m) this.add(m); continue; }
          const last = M.tradeAt(tr, f.due);
          if (!last) { if (t > f.due + 1800) this.add({ type: 'mark', of: f.n, at: t, result: 'void', why: 'The trades needed to mark this were out of reach.' }); continue; }
          if (f.kind === 'price') { const v = Number(last.price); this.add({ type: 'mark', of: f.n, at: t, value: sig(v), tx: last.txHash, result: v >= f.low && v <= f.high ? 'hit' : 'miss' }); }
          else { const did = last.timestamp > f.at; this.add({ type: 'mark', of: f.n, at: t, value: did ? 1 : 0, ...(did && { tx: last.txHash }), result: did === f.chance >= 0.5 ? 'hit' : 'miss' }); }
        }
      } catch (e) { this.log('mark later', coin, e.message.slice(0, 80)); }
    });
  }

  score() {
    const bands = (key) => {
      const target = key === 'floor3600' ? M.FLOOR : M.TARGET, s = this.sums[key]; if (!s) return { n: 0, target };
      return { n: s.n, hits: s.hits, rate: s.hits / s.n, range: M.wilson(s.hits, s.n), target, correction: this.k[key] ?? 1, score: s.score / s.n, plain: s.plain / s.n, width: s.width / s.n };
    };
    const t = this.sums.trade, trade = t ? { n: t.n, score: t.score / t.n, plain: t.plain / t.n, steps: t.steps.map((x) => ({ from: x.from, to: x.to, n: x.n, said: x.n ? x.said / x.n : null, came: x.n ? x.came / x.n : null })) } : { n: 0 };
    return { written: this.total, marked: this.graded - this.voids, voids: this.voids, open: this.open.size, price10: bands('price600'), price60: bands('price3600'), fee: bands('fee600'), floor: bands('floor3600'), trade };
  }
  status() { return { ok: !this.error && now() - (this.lastOk ?? 0) < 120, error: this.error, started: this.started, lastRound: this.lastRound, nextRound: this.lastRound + ROUND, entries: this.ledger.count, head: this.ledger.head, now: now() }; }
}
