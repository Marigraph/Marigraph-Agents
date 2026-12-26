// The largest trade that stays under a cost you accept. Every step of the search is a real quote on Ink.
import { formatUnits, parseUnits } from 'viem';
import * as ink from './ink.mjs';
import * as hookit from './hookit.mjs';
import { card, mid } from './desks.mjs';
const { UserError } = ink, STEPS = 6, LOW = 5;
// Finds the largest size whose cost is at most `limit`. `cost` answers a share, or null when the trade is refused.
// Each round asks a few sizes at once and keeps the gap in which the answer lies.
export async function largest(cost, limit, high, rounds = 3) {
  const first = await cost(LOW); if (first === null) return { base: null, usd: null }; if (first > limit) return { base: first, usd: 0 };
  let lo = LOW, at = first, hi = Math.max(high, LOW * 2), refused = false, open = true;
  for (let r = 0; r < rounds; r++) {
    const sizes = Array.from({ length: STEPS }, (_, i) => lo * (hi / lo) ** ((i + 1) / (r ? STEPS + 1 : STEPS))), got = await Promise.all(sizes.map(cost)), i = got.findIndex((c) => c === null || c > limit);
    if (i < 0) { lo = sizes.at(-1); at = got.at(-1); if (!r) break; continue; }
    open = false; refused = got[i] === null; hi = sizes[i]; if (i) { lo = sizes[i - 1]; at = got[i - 1]; }
  }
  return { base: first, usd: lo, cost: at, refused, ...(open && { atLeast: true }) };
}
export async function room({ address, limit = 5 }) {
  const l = Number(limit); if (!(l >= 1 && l <= 50)) throw new UserError('The cost limit has to be between 1 and 50 percent.');
  const p = await hookit.coin(ink.addr(address, 'coin address')), { ethUsd } = await hookit.launches(), unit = await mid(p, ethUsd); if (!(unit > 0) || !(ethUsd > 0)) throw new UserError('This coin has no price yet.', 422);
  const wei = (x) => parseUnits(x.toFixed(18), 18), cost = (side) => async (usd) => { try { const q = await ink.quote(p, side, wei(side === 'buy' ? usd / ethUsd : usd / unit)); return 1 - Number(formatUnits(q.out, 18)) * (side === 'buy' ? unit : ethUsd) / usd; } catch (e) { if (e instanceof UserError && e.status === 422) return null; throw e; } };
  const high = Math.max(5000, (p.liquidity || 0) * 10), [buy, sell] = await Promise.all([largest(cost('buy'), l / 100, high), largest(cost('sell'), l / 100, Math.max(100, Math.min(high, p.marketCap || high)))]), full = (x, side) => ({ ...x, amount: x.usd ? x.usd / (side === 'buy' ? ethUsd : unit) : null });
  return { coin: card(p), limit: l, liquidity: p.liquidity || 0, buy: full(buy, 'buy'), sell: full(sell, 'sell'), readAt: Math.floor(Date.now() / 1000) };
}
