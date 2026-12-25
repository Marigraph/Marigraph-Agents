// Replays the band method over past trades of today's busiest coins. Past data, not the live record.
import * as H from '../src/hookit.mjs'; import * as M from '../src/model.mjs';
const { pools } = await H.launches(); const top = pools.filter((p) => p.rail === 'master' && p.trades24h >= 150).sort((a, b) => b.trades24h - a.trades24h).slice(0, 14);
const data = (await Promise.all(top.map(async (p) => { const t = []; for (let o = 0; o < 1000; o += 200) { const x = await H.trades(p.contractAddress, 200, o); t.push(...x); if (x.length < 200) break; } return t; }))).filter((t) => t.length > 300);
for (const h of [600, 3600]) {
  const qs = [];
  for (const t of data) for (let now = t[0].timestamp - h; ; now -= 600) { const i = t.findIndex((x) => x.timestamp <= now); if (i < 0 || t.length - i < 120) break; const past = t.slice(i, i + 200), w = M.rawWidth(past, now, h); if (w) qs.push({ now, w, m: Math.abs(Math.log(M.tradeAt(t, now + h).price / past[0].price)) }); }
  qs.sort((a, b) => a.now - b.now); let k = 1, hit = 0, raw = 0; const wait = [];
  for (const q of qs) { while (wait.length && wait[0].now + h <= q.now) k = M.learn(k, wait.shift().hit); q.hit = q.m <= q.w * k; hit += q.hit; raw += q.m <= q.w; wait.push(q); }
  console.log(`${h / 60} min: ${qs.length} bands over ${data.length} coins, inside ${(100 * hit / qs.length).toFixed(1)}% with the correction, ${(100 * raw / qs.length).toFixed(1)}% without, correction ended at ${k.toFixed(2)}`);
}
let n = 0, err = 0, said = 0, came = 0; const end = Math.floor(Date.now() / 1000);
for (const t of data) for (let now = end - 600; now > end - 14 * 3600; now -= 900) { const i = t.findIndex((x) => x.timestamp <= now); if (i < 0 || t.length - i < 20 || now - t.at(-1).timestamp < 7200) break; const q = M.tradeChance(t.slice(i, i + 200), now, 600), y = +t.some((x) => x.timestamp > now && x.timestamp <= now + 600); n++; err += M.brier(q, y); said += q; came += y; }
console.log(`Trade within 10 min: ${n} questions, said ${(100 * said / n).toFixed(1)}% on average, happened ${(100 * came / n).toFixed(1)}%, error ${(err / n).toFixed(3)}`);
process.exit();
