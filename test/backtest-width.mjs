// Replays the marked bands of a record and compares ways to learn their width. node test/backtest-width.mjs data/record.jsonl
import fs from 'node:fs';
import * as M from '../src/model.mjs';
const R = fs.readFileSync(process.argv[2] || 'data/record.jsonl', 'utf8').trim().split('\n').map((l) => JSON.parse(l)), mark = new Map(R.filter((r) => r.type === 'mark').map((m) => [m.of, m]));
const ways = {
  none: () => () => 1,
  'one for all': (s) => { let k = 1; return { get: () => k, put: (c, hit, t, st) => { k = M.learn(k, hit, t, st); } }; },
  'per coin': () => { const k = new Map(); return { get: (c) => k.get(c) ?? 1, put: (c, h, t, st) => k.set(c, M.learn(k.get(c) ?? 1, h, t, st)) }; },
  'both, half step each': () => { let g = 1; const k = new Map(); return { get: (c) => Math.min(6, Math.max(.3, g * (k.get(c) ?? 1))), put: (c, h, t, st) => { g = M.learn(g, h, t, st / 2); k.set(c, M.learn(k.get(c) ?? 1, h, t, st / 2)); } }; },
  'both, coin full': () => { let g = 1; const k = new Map(); return { get: (c) => Math.min(6, Math.max(.3, g * (k.get(c) ?? 1))), put: (c, h, t, st) => { g = M.learn(g, h, t, st / 3); k.set(c, M.learn(k.get(c) ?? 1, h, t, st)); } }; },
};
for (const [kind, h] of [['price', 600], ['price', 3600], ['floor', 3600]]) {
  const fs_ = R.filter((r) => r.type === 'forecast' && r.kind === kind && r.horizon === h && mark.get(r.n)?.value > 0), target = kind === 'floor' ? M.FLOOR : M.TARGET;
  console.log(`\n${kind} ${h}: ${fs_.length} marked`);
  for (const [name, make] of Object.entries(ways)) for (const step of name === 'none' ? [0] : kind === 'floor' ? [.02, .05, .1] : [.03, .06, .12]) {
    let w = make(); if (typeof w === 'function') w = { get: w, put() {} };
    const ev = []; for (const f of fs_) { ev.push([f.at, 1, f], [mark.get(f.n).at, 0, f]); } ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const used = new Map(), per = new Map(); let n = 0, hits = 0, score = 0;
    for (const [, write, f] of ev) {
      if (write) { const k = w.get(f.coin); used.set(f.n, [f.start * (f.plainLow / f.start) ** k, kind === 'floor' ? Infinity : f.start * (f.plainHigh / f.start) ** k]); continue; }
      const [lo, hi] = used.get(f.n), v = mark.get(f.n).value, hit = v >= lo && v <= hi; w.put(f.coin, hit, target, step);
      n++; hits += hit; score += kind === 'floor' ? M.floorScore(lo, v) : M.intervalScore(lo, hi, v); const p = per.get(f.coin) ?? [0, 0]; p[0]++; p[1] += hit; per.set(f.coin, p);
    }
    const big = [...per.values()].filter((p) => p[0] >= 20), off = big.reduce((s, p) => s + Math.abs(p[1] / p[0] - target) * p[0], 0) / big.reduce((s, p) => s + p[0], 0);
    console.log(`${name.padEnd(22)} step ${String(step).padEnd(5)} inside ${(100 * hits / n).toFixed(1)}%  loss ${(score / n).toFixed(4)}  coin miss from target ${(100 * off).toFixed(1)} points`);
  }
}
