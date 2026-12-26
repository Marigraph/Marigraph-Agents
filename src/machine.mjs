// The machine: writes forecasts before the outcome, marks them after, adjusts, repeats.
import * as ink from './ink.mjs';
import * as hookit from './hookit.mjs';
import * as M from './model.mjs';
import { Calls, judge } from './calls.mjs';
import { firstHour, opening, chance, lastIn, DAY } from './openings.mjs';

export const ROUND = 600; // a round every ten minutes
const COINS = 8;
const HORIZONS = [600, 3600];
const now = () => Math.floor(Date.now() / 1000);
const sig = (x) => Number(x.toPrecision(8));
async function pool(items, n, f) { const q = [...items]; await Promise.all(Array.from({ length: n }, async () => { while (q.length) await f(q.shift()); })); }

// Price bands, method 2: one part of the width is learned from every coin, a larger part from the coin itself.
// On the first 1,538 marked bands of the record this was closer than one shared correction at both distances.
const SLOW = 0.03;
export const widthOf = (k, key, coin) => M.clamp((k[key] ?? 1) * (k[key + coin] ?? 1), 0.3, 6);
const SLOT = 21600; // bands for a whole day are written every six hours
const KEEP = 2600; // marked forecasts kept in memory, a little over twelve hours of them

export class Machine {
  constructor(ledger, log = console.log, book = null) {
    this.book = book; this.chain = null;
    this.ledger = ledger; this.log = log; this.open = new Map(); this.k = {}; this.done = []; this.stamps = []; this.calls = new Calls();
    this.sums = {}; this.byCoin = new Map(); this.graded = 0; this.voids = 0; this.markOf = []; this.total = 0;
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
      if (f.kind === 'price' && f.m === 2) { const key = 'price' + f.horizon + 'm2', hit = e.result === 'hit'; this.k[key] = M.learn(this.k[key] ?? 1, hit, M.TARGET, SLOW / 3); this.k[key + f.coin] = M.learn(this.k[key + f.coin] ?? 1, hit, M.TARGET, SLOW); }
      else if (f.kind === 'price' && f.horizon === 86400) this.k.price86400 = M.learn(this.k.price86400 ?? 1, e.result === 'hit', M.TARGET, M.DAYSTEP);
      else if (f.chance != null && f.low != null) { const key = f.kind + f.horizon + (f.m ? 'm' + f.m : ''); this.k[key] = M.learn(this.k[key] ?? 1, e.result === 'hit', f.kind === 'floor' ? M.FLOOR : M.TARGET, f.m === 2 ? 0.03 : undefined); }
      this.count(f, e);
    }
  }
  // Running totals, so the score never needs the old entries again.
  count(f, m) {
    if (f.kind === 'trade' || f.kind === 'day2') {
      const s = this.sums[f.kind] ??= { n: 0, score: 0, plain: 0, steps: [0, .2, .4, .6, .8].map((a) => ({ from: a, to: a + .2, n: 0, said: 0, came: 0 })) };
      s.n++; s.score += M.brier(f.chance, m.value); s.plain += M.brier(f.plain, m.value);
      const b = s.steps.findLast((x) => f.chance >= x.from); b.n++; b.said += f.chance; b.came += m.value ? 1 : 0; return;
    }
    if (f.coin) { const c = this.byCoin.get(f.coin) ?? {}, k = f.kind + f.horizon; c.name = f.name; const b = c[k] ??= { n: 0, hits: 0 }; b.n++; if (m.result === 'hit') b.hits++; this.byCoin.set(f.coin, c); }
    this.sum(f.kind + f.horizon, f, m); if (f.m === 2) this.sum(f.kind + f.horizon + '@2', f, m); // the method in use is also counted alone
  }
  sum(key, f, m) {
    const s = this.sums[key] ??= { n: 0, hits: 0, score: 0, plain: 0, width: 0 };
    s.n++; if (m.result === 'hit') s.hits++;
    // Two early marks carry a price of zero that Hookit reported. They stay misses, but no distance can be measured to zero.
    if (f.kind !== 'launches' && !(m.value > 0)) { s.unread = (s.unread ?? 0) + 1; return; }
    if (f.kind === 'floor') { s.width += 1 - f.low / f.start; s.score += M.floorScore(f.low, m.value); s.plain += M.floorScore(f.plainLow, m.value); return; }
    s.width += (f.high - f.low) / Math.max(1e-30, f.start);
    if (f.kind === 'launches') { s.score += M.intervalScore(f.low + 1, f.high + 1, m.value + 1); s.plain += M.intervalScore(f.plainLow + 1, f.plainHigh + 1, m.value + 1); return; }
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
        const t = now(), p0 = Number(tr.find(M.priced)?.price); if (!(p0 > 0)) return;
        for (const h of HORIZONS) {
          const w = M.rawWidth(tr, t, h); if (!w) continue;
          const k = widthOf(this.k, 'price' + h + 'm2', p.contractAddress), [lo, hi] = M.band(p0, w, k);
          rows.push({ ...base, kind: 'price', m: 2, coin: p.contractAddress, name: p.ticker, unit: p.quoteAsset, horizon: h, at: t, due: t + h, start: sig(p0), low: sig(lo), high: sig(hi), plainLow: sig(p0 * Math.exp(-w)), plainHigh: sig(p0 * Math.exp(w)), chance: M.TARGET });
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
    // m 2: measured over the last 8,192 blocks. The first method saw only 1,024 and its bands were too narrow.
    const f = chain.fees.slice().reverse(), h = 600, ms = [];
    for (let i = 0; i + h < f.length; i += 60) ms.push(Math.abs(Math.log(f[i] / f[i + h])));
    const w = M.clamp(M.weightedQuantile(ms, M.TARGET, 60), 0.01, 3), [lo, hi] = M.band(chain.baseFee, w, this.k['fee' + h + 'm2'] ?? 1);
    rows.push({ ...base, kind: 'fee', m: 2, name: 'Ink base fee', unit: 'wei', horizon: h, at: chain.time, due: chain.time + h, dueBlock: chain.number + h, start: chain.baseFee, low: Math.round(lo), high: Math.round(hi), plainLow: Math.round(chain.baseFee * Math.exp(-w)), plainHigh: Math.round(chain.baseFee * Math.exp(w)), chance: M.TARGET });
    this.look(chain);
    // How many coins launch on Hookit in the next hour. Once an hour.
    const t = now(), open = [...this.open.values()];
    if (!open.some((x) => x.kind === 'launches' && x.at > t - 3300)) {
      const c = M.countBand(pools.map((p) => p.launchedAt).sort((a, b) => a - b), t, this.k.launches3600m2 ?? 1);
      if (c) rows.push({ ...base, kind: 'launches', m: 2, name: 'Hookit launches', unit: 'coins', horizon: 3600, at: t, due: t + 3600, start: c.last, low: c.band[0], high: c.band[1], plainLow: c.plain[0], plainHigh: c.plain[1], chance: M.TARGET });
    }
    rows.push(...await this.tomorrow(pools, base, open, round));
    rows.push(...await this.newborn(pools, base, open, round));
    rows.sort((a, b) => a.name.localeCompare(b.name) || a.horizon - b.horizon || a.kind.localeCompare(b.kind));
    for (const r of rows) this.add(r);
    this.lastRound = round;
    this.log(`round ${new Date(round * 1000).toISOString()}: ${rows.length} forecasts`);
  }

  // Where a coin may be one day later. Four times a day, for coins older than three days that still trade.
  async tomorrow(pools, base, open, round) {
    const t = now(), slot = Math.floor(round / SLOT) * SLOT, asked = new Set(open.filter((f) => f.horizon === 86400 && f.round >= slot).map((f) => f.coin)), rows = [];
    const picks = pools.filter((p) => p.rail === 'master' && p.trades24h >= 25 && t - p.launchedAt > 3 * 86400 && !asked.has(p.contractAddress)).sort((a, b) => b.trades24h - a.trades24h).slice(0, Math.max(0, 16 - asked.size));
    await pool(picks, 3, async (p) => {
      try {
        const [c, tr] = await Promise.all([hookit.candles(p.contractAddress, '1h'), hookit.trades(p.contractAddress, 200, 0, 5e3)]), w = M.dayWidth(c), at = now(), p0 = Number(tr.find(M.priced)?.price); if (!w || !(p0 > 0)) return;
        const [lo, hi] = M.band(p0, w, this.k.price86400 ?? 1); rows.push({ ...base, kind: 'price', coin: p.contractAddress, name: p.ticker, unit: p.quoteAsset, horizon: 86400, at, due: at + 86400, start: sig(p0), low: sig(lo), high: sig(hi), plainLow: sig(p0 * Math.exp(-w)), plainHigh: sig(p0 * Math.exp(w)), chance: M.TARGET });
      } catch (e) { this.log('skip day', p.ticker, e.message.slice(0, 80)); }
    });
    return rows;
  }

  look(c) { return this.chain = { number: c.number, time: c.time, baseFee: c.baseFee, full: c.full }; }
  // Coins that just finished their first hour: will anyone trade them on their second day?
  async newborn(pools, base, open, round) {
    const known = this.book?.rows ?? []; if (known.length < 100) return [];
    const t = now(), asked = new Set(open.filter((f) => f.kind === 'day2').map((f) => f.coin)), rows = [];
    const due = pools.filter((p) => p.rail === 'master' && t - p.launchedAt >= 3660 && t - p.launchedAt < 3660 + ROUND + 60 && !asked.has(p.contractAddress)).sort((a, b) => b.trades24h - a.trades24h);
    const rest = due.slice(3), picks = [...due.slice(0, 3), ...(rest.length ? [rest[(round / ROUND) % rest.length]] : [])], plain = known.filter((r) => r.day2).length / known.length;
    await pool(picks, 2, async (p) => {
      try { const o = opening((await firstHour(p)).tr, p.launchedAt); rows.push({ ...base, kind: 'day2', coin: p.contractAddress, name: p.ticker, horizon: p.launchedAt + 2 * DAY - t, at: t, born: p.launchedAt, due: p.launchedAt + 2 * DAY, wallets: o.wallets, trades: o.trades, chance: +chance(o, known).toFixed(3), plain: +plain.toFixed(3), studied: known.length }); }
      catch (e) { this.log('skip launch', p.ticker, e.message.slice(0, 80)); }
    });
    return rows;
  }

  async mark() {
    const t = now(), due = [...this.open.values(), ...this.calls.open.values()].filter((f) => f.due + 45 <= t); // leave the index 45 seconds to catch up
    const byCoin = Map.groupBy(due, (f) => f.coin ?? 'ink');
    await pool([...byCoin], 4, async ([coin, fs]) => {
      try {
        if (coin === 'ink') {
          const n = fs.filter((f) => f.kind === 'launches' && t >= f.due + 180);
          if (n.length) { const { pools } = await hookit.launchesNow(); for (const f of n) { const v = pools.filter((p) => p.launchedAt > f.at && p.launchedAt <= f.due).length; this.add({ type: 'mark', of: f.n, at: t, value: v, result: v >= f.low && v <= f.high ? 'hit' : 'miss' }); } }
          for (const f of fs.filter((f) => f.kind === 'fee')) { const b = await ink.blockAt(f.dueBlock); if (b) this.add({ type: 'mark', of: f.n, at: t, value: b.baseFee, blockHash: b.hash, result: b.baseFee >= f.low && b.baseFee <= f.high ? 'hit' : 'miss' }); }
          return;
        }
        for (const f of fs.filter((f) => f.kind === 'day2')) {
          const l = await lastIn({ contractAddress: coin }, f.born + DAY, f.due, 0), v = !!l;
          this.add({ type: 'mark', of: f.n, at: t, value: v ? 1 : 0, ...(v && { tx: l.txHash }), result: v === f.chance >= 0.5 ? 'hit' : 'miss' });
        }
        const long = fs.filter((f) => f.horizon === 86400); if (long.length) await this.markDay(coin, long, t);
        fs = fs.filter((f) => f.kind !== 'day2' && f.horizon !== 86400); if (!fs.length) return;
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

  // A band for a day needs only the last trade before it came due, not every trade of the day.
  async markDay(coin, fs, t) {
    const first = Math.min(...fs.map((f) => f.due)); let tr = [];
    for (let o = 0; o < 2000; o += 200) { const page = await hookit.trades(coin, 200, o, 0); tr.push(...page); if (page.length < 200 || page.at(-1).timestamp <= first) break; }
    for (const f of fs) {
      const last = M.tradeAt(tr, f.due); if (!last) { if (t > f.due + 1800) this.add({ type: 'mark', of: f.n, at: t, result: 'void', why: 'The trades needed to mark this were out of reach.' }); continue; }
      const v = Number(last.price); this.add({ type: 'mark', of: f.n, at: t, value: sig(v), tx: last.txHash, result: v >= f.low && v <= f.high ? 'hit' : 'miss' });
    }
  }

  // How the machine did on one coin, or on every coin it has marked at least 20 times.
  track(coin) {
    const names = { price600: ['10 minutes', M.TARGET], price3600: ['1 hour', M.TARGET], price86400: ['24 hours', M.TARGET], floor3600: ['Floor, 1 hour', M.FLOOR] }, row = ([address, c]) => { const kinds = Object.entries(names).filter(([k]) => c[k]).map(([k, [name, target]]) => ({ kind: k, name, target, n: c[k].n, hits: c[k].hits, rate: c[k].hits / c[k].n, range: M.wilson(c[k].hits, c[k].n) })); return { address, name: c.name, n: kinds.reduce((s, k) => s + k.n, 0), kinds }; };
    if (!coin) return [...this.byCoin].map(row).filter((c) => c.n >= 20).sort((a, b) => b.n - a.n);
    const c = [...this.byCoin].find(([a]) => a.toLowerCase() === coin.toLowerCase()); return c ? row(c) : { address: coin, name: null, n: 0, kinds: [] };
  }
  score() {
    const recent = (key) => { let n = 0, hits = 0; for (let i = this.done.length - 1; i >= 0 && n < 100; i--) { const { forecast: f, mark: m } = this.done[i]; if (f.kind + f.horizon === key && m.result !== 'void') { n++; if (m.result === 'hit') hits++; } } return { n, hits }; };
    // The loss of the method in use, once it has 50 marks of its own.
    const use = (key) => { const own = this.sums[key + '@2'], s = own?.n >= 50 ? own : this.sums[key], w = Math.max(1, s.n - (s.unread ?? 0)); return { n: s.n, rate: s.hits / s.n, score: s.score / w, plain: s.plain / w, own: s === own }; };
    const bands = (key) => {
      const target = key === 'floor3600' ? M.FLOOR : M.TARGET, s = this.sums[key], w = s && Math.max(1, s.n - (s.unread ?? 0)); if (!s) return { n: 0, target };
      return { n: s.n, hits: s.hits, rate: s.hits / s.n, range: M.wilson(s.hits, s.n), target, recent: recent(key), correction: this.k[key === 'floor3600' || key === 'price86400' ? key : key + 'm2'] ?? 1, score: s.score / w, plain: s.plain / w, now: use(key), width: s.width / w, ...(s.unread && { unread: s.unread }) };
    };
    const odds = (t) => t ? { n: t.n, score: t.score / t.n, plain: t.plain / t.n, steps: t.steps.map((x) => ({ from: x.from, to: x.to, n: x.n, said: x.n ? x.said / x.n : null, came: x.n ? x.came / x.n : null })) } : { n: 0 };
    return { written: this.total, marked: this.graded - this.voids, voids: this.voids, open: this.open.size, price10: bands('price600'), price60: bands('price3600'), day: bands('price86400'), fee: bands('fee600'), floor: bands('floor3600'), launches: bands('launches3600'), trade: odds(this.sums.trade), day2: { ...odds(this.sums.day2), open: [...this.open.values()].filter((f) => f.kind === 'day2').length } };
  }
  status() { return { ok: !this.error && now() - (this.lastOk ?? 0) < 120, error: this.error, started: this.started, lastRound: this.lastRound, nextRound: this.lastRound + ROUND, entries: this.ledger.count, head: this.ledger.head, now: now() }; }
}
