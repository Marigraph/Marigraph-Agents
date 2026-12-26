// The mathematics, with no network in it.
export const FLOOR = 0.95; // a floor should hold 95 times in 100
export const TARGET = 0.8; // a band should hold the outcome 8 times in 10
export const quantile = (a, q) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y), i = (s.length - 1) * q, l = Math.floor(i);
  return s[l] + (s[Math.min(l + 1, s.length - 1)] - s[l]) * (i - l);
};
export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

// Hookit has once reported a trade with a price of zero. A price like that is no price, so it is passed over.
export const priced = (x) => !(Number(x.price) <= 0);
// Price at time t from trades sorted newest first: the last trade at or before t.
export function tradeAt(trades, t) { return trades.find((x) => x.timestamp <= t && priced(x)) ?? null; }

// Sizes of past moves over `h` seconds, newest first, one start every `step`. Older moves count less.
export function moves(trades, now, h, step = 300, max = 72) {
  const oldest = trades.at(-1)?.timestamp ?? now;
  const out = [];
  for (let i = 0; i < max; i++) {
    const end = now - i * step, start = end - h;
    if (start < oldest) break;
    const a = tradeAt(trades, start), b = tradeAt(trades, end); if (!a || !b) break;
    out.push(Math.abs(Math.log(Number(b.price) / Number(a.price))));
  }
  return out;
}
export function weightedQuantile(xs, q, half = 18) {
  const r = xs.map((x, i) => [x, 0.5 ** (i / half)]).sort((a, b) => a[0] - b[0]);
  const tot = r.reduce((s, x) => s + x[1], 0); let c = 0;
  for (const [x, w] of r) { c += w; if (c >= q * tot) return x; }
  return r.at(-1)?.[0] ?? 0;
}
// Half-width of the band in log price, before the correction the machine learned.
export function rawWidth(trades, now, h) {
  const m = moves(trades, now, h);
  if (m.length < 6) return null;
  return clamp(weightedQuantile(m, TARGET), 0.004, 1.5);
}
// One day ahead: how far the price moved over 24 hours, ending at each past hour. Newest moves count most, the weight
// halves every day. `candles` are hourly, oldest first. A coin needs three days of them.
export const DAYSTEP = 0.03;
export function dayWidth(candles) {
  const x = candles.map((c) => Number(c.c)), m = [];
  for (let i = x.length - 1; i >= 24 && m.length < 240; i--) if (x[i] > 0 && x[i - 24] > 0) m.push(Math.abs(Math.log(x[i] / x[i - 24])));
  return m.length < 48 ? null : clamp(weightedQuantile(m, TARGET, 24), 0.02, 2.5);
}
// Adaptive conformal step: a miss widens the next bands, a hit narrows them a little.
// At 8 hits to 2 misses the two pushes cancel out, so the width settles where the target is met.
export const STEP = 0.06;
export const learn = (k, hit, target = TARGET, step = target === FLOOR ? 0.02 : STEP) => clamp(k * Math.exp(step * ((hit ? 0 : 1) - (1 - target))), 0.3, 6); // the floor learns slower: its misses are rare and arrive an hour late
export function band(p0, width, k) { const w = width * k; return [p0 * Math.exp(-w), p0 * Math.exp(w)]; }

// Chance of at least one trade within h seconds: how often the latest windows of that length had one.
// The newest window counts most and the weight halves every four, because coins go quiet in stretches.
export function tradeChance(tr, now, h) {
  const oldest = tr.at(-1)?.timestamp ?? now; let had = 0.5, all = 1; // start from an even guess
  for (let i = 0; i < 72; i++) {
    const end = now - i * h; if (end - h < oldest) break;
    const w = 0.5 ** (i / 4); all += w; if (tr.some((x) => x.timestamp > end - h && x.timestamp <= end)) had += w;
  }
  return clamp(had / all, 0.01, 0.99);
}
export const brier = (p, y) => (p - y) ** 2;
// Interval score: width plus a penalty for every miss. Lower is better. In log price.
export const intervalScore = (lo, hi, x) => { const a = 1 - TARGET, [l, h, v] = [lo, hi, x].map(Math.log); return h - l + (v < l ? (2 / a) * (l - v) : v > h ? (2 / a) * (v - h) : 0); };
export function wilson(k, n, z = 1.96) {
  if (!n) return [0, 1];
  const p = k / n, d = 1 + z * z / n, c = p + z * z / (2 * n), s = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n));
  return [clamp((c - s) / d, 0, 1), clamp((c + s) / d, 0, 1)];
}
// The floor: how deep the price dips inside an hour. It should hold 95 times in 100.
export function lowBetween(trades, a, b) { let m = null; for (const x of trades) if (x.timestamp > a && x.timestamp <= b && priced(x) && (!m || Number(x.price) < Number(m.price))) m = x; return m; }
export function rawFloor(trades, now, h, step = 300, max = 72) {
  const oldest = trades.at(-1)?.timestamp ?? now, d = [];
  for (let i = 0; i < max; i++) {
    const end = now - i * step, start = end - h; if (start < oldest) break;
    const a = tradeAt(trades, start); if (!a) break; const low = lowBetween(trades, start, end);
    d.push(low ? Math.max(0, Math.log(Number(a.price) / Number(low.price))) : 0);
  }
  return d.length < 6 ? null : clamp(weightedQuantile(d, FLOOR), 0.005, 2);
}
// Quantile loss in log price: being broken costs 19 times more than being too deep. Lower is better.
export const floorScore = (low, x) => { const u = Math.log(x) - Math.log(low); return u >= 0 ? (1 - FLOOR) * u : -FLOOR * u; };
// How many of something happen in the next hour. `times` are sorted, oldest first.
// The middle starts from the last hour, pulled halfway to what the hour of day usually brings, then moved by how the
// next hour usually differs from this one. The width comes from how far that same rule was off before.
export function countBand(times, now, k = 1, h = 3600) {
  const upTo = (t) => { let l = 0, r = times.length; while (l < r) { const m = (l + r) >> 1; if (times[m] <= t) l = m + 1; else r = m; } return l; }, c = (a, b) => upTo(b) - upTo(a), DAY = 86400;
  const usual = (t) => { let s = 0, w = 0; for (let d = 1; d <= 4; d++) { const e = t - d * DAY; if (e - 1.5 * h < times[0]) break; for (const [o, x] of [[-h / 2, 0.5], [0, 1], [h / 2, 0.5]]) { const g = 0.7 ** (d - 1) * x; s += g * c(e + o - h, e + o); w += g; } } return w ? s / w : null; };
  const middle = (t) => { const last = c(t - h, t), a = usual(t), b = usual(t + h); if (a == null) return last; return Math.exp(0.5 * Math.log(1 + last) + 0.5 * Math.log(1 + (a + last) / 2) + 0.7 * clamp(Math.log((b + 3) / (a + 3)), -1.5, 1.5)) - 1; };
  const off = []; for (let i = 0; i < 96; i++) { const e = now - i * h / 2; if (e - 2 * h < times[0]) break; off.push(Math.abs(Math.log((1 + c(e - h, e)) / (1 + middle(e - h))))); }
  if (off.length < 12) return null; const w = clamp(weightedQuantile(off, TARGET, 24), 0.05, 3), mid = middle(now), at = (x) => [Math.max(0, Math.floor((mid + 1) * Math.exp(-x) - 1)), Math.ceil((mid + 1) * Math.exp(x) - 1)];
  return { last: c(now - h, now), middle: mid, band: at(w * k), plain: at(w) };
}
