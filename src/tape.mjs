// Who is buying and selling the busy coins right now, and the largest trades among them.
import * as hookit from './hookit.mjs';
import { card } from './desks.mjs';
const COINS = 14, HOUR = 3600;
// Dollars in one trade. Hookit gives the amounts as raw units, so coins times price avoids guessing the pair's decimals.
export const worth = (x, quoteUsd) => Number(x.tokenAmount) / 1e18 * Number(x.price) * (quoteUsd || 0);
// `trades` are newest first. `whole` says whether they reach back to the start of the hour.
export function flow(trades, quoteUsd, now, full = 200) {
  const t = trades.filter((x) => x.timestamp > now - HOUR && Number(x.price) > 0), side = (s) => t.filter((x) => x.side === s), sum = (a) => a.reduce((s, x) => s + worth(x, quoteUsd), 0), who = (a) => new Set(a.map((x) => x.actor)).size, b = side('buy'), s = side('sell');
  return { trades: t.length, bought: sum(b), sold: sum(s), buyers: who(b), sellers: who(s), whole: trades.length < full || trades.at(-1).timestamp <= now - HOUR };
}
export async function tape({ least = 100, hours = 3 } = {}) {
  const { pools } = await hookit.launches(), now = Math.floor(Date.now() / 1000), min = Math.max(1, +least || 100), from = now - Math.min(6, Math.max(1, +hours || 3)) * HOUR;
  const picks = pools.filter((p) => p.rail === 'master' && p.trades24h >= 25 && p.quoteUsd > 0).sort((a, b) => b.trades24h - a.trades24h).slice(0, COINS), coins = [], big = []; let failed = 0;
  const q = [...picks]; await Promise.all(Array.from({ length: 4 }, async () => { while (q.length) { const p = q.shift(); let tr; try { tr = await hookit.trades(p.contractAddress, 200, 0, 45e3); } catch { failed++; continue; } if (!tr.length) continue;
    const c = card(p); coins.push({ address: c.address, symbol: c.symbol, name: c.name, image: c.image, liquidity: p.liquidity || 0, ...flow(tr, p.quoteUsd, now), since: tr.at(-1).timestamp });
    for (const x of tr) { if (x.timestamp <= from) break; const usd = worth(x, p.quoteUsd); if (usd >= min) big.push({ at: x.timestamp, coin: c.address, symbol: c.symbol, side: x.side, usd, by: x.actor, tx: x.txHash, ofPool: p.liquidity ? usd / p.liquidity : null }); }
  } }));
  if (!coins.length && failed) throw new Error('no trades could be read');
  return { now, from, least: min, read: coins.length, failed, coins: coins.sort((a, b) => b.bought + b.sold - a.bought - a.sold), found: big.length, big: big.sort((a, b) => b.at - a.at).slice(0, 80) };
}
