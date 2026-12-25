// Calls: anyone signs which way a price will go and how sure they are. The machine marks it like its own forecasts.
import { verifyMessage } from 'viem';
import * as hookit from './hookit.mjs';
import { client, UserError, addr, CHAIN_ID } from './ink.mjs';
import { tradeAt, brier } from './model.mjs';
export const HORIZONS = [600, 3600], MINT = 25; // seconds ahead; trades a coin needs in 24 hours
const PER_WALLET = 20, IN_ALL = 3000, FRESH = 120, RANKED = 10;
const now = () => Math.floor(Date.now() / 1000);

// The exact words a wallet signs. Anyone can rebuild them from the record entry and check the signature.
export const callText = ({ coin, horizon, up, signed }) => `Marigraph call

In ${horizon / 60} minutes the price of this coin is higher than now: ${up}%

Coin: ${coin}
Chain: Ink, ${CHAIN_ID}
Signed at: ${signed}

This signs a statement. It moves no money and costs no gas.`;

export class Calls {
  constructor() { this.open = new Map(); this.done = []; this.people = new Map(); }
  close(m) {
    const c = this.open.get(m.of); this.open.delete(m.of);
    this.done.push({ call: c, mark: m }); if (this.done.length > 2400) this.done.splice(0, 400);
    const p = this.people.get(c.by) ?? { n: 0, voids: 0, error: 0, side: 0 }; this.people.set(c.by, p);
    if (m.result === 'void') { p.voids++; return; }
    p.n++; p.error += brier(c.up / 100, m.value); p.side += c.up === 50 ? .5 : (c.up > 50) === (m.value === 1) ? 1 : 0;
  }
  // Ten even guesses are mixed into everyone's average, so one lucky call does not lead the table.
  row(by, open = [...this.open.values()].filter((c) => c.by === by).length) {
    const p = this.people.get(by) ?? { n: 0, voids: 0, error: 0, side: 0 };
    return { by, calls: p.n, voids: p.voids, open, error: p.n ? p.error / p.n : null, side: p.n ? p.side / p.n : null, rank: (p.error + .25 * RANKED) / (p.n + RANKED), ranked: p.n >= RANKED };
  }
  table() {
    const open = new Map([...this.people.keys()].map((b) => [b, 0])); for (const c of this.open.values()) open.set(c.by, (open.get(c.by) ?? 0) + 1);
    return [...open].map(([b, n]) => this.row(b, n)).sort((a, b) => b.ranked - a.ranked || a.rank - b.rank || b.calls - a.calls);
  }
}
const tidy = (x) => {
  const horizon = Number(x.horizon), up = Number(x.up);
  if (!HORIZONS.includes(horizon)) throw new UserError('Choose 600 or 3600 seconds ahead.');
  if (!Number.isInteger(up) || up < 1 || up > 99) throw new UserError('How sure you are must be a whole number from 1 to 99.');
  return { coin: addr(x.coin, 'coin address'), horizon, up };
};
async function coinFor(a) {
  const p = await hookit.coin(a); if (!p) throw new UserError('Hookit does not know this coin.', 404);
  if (!(p.trades24h >= MINT)) throw new UserError(`This coin had fewer than ${MINT} trades in 24 hours. That is too few to mark a call fairly.`, 422);
  return p;
}
export async function prepare(x) { const c = tidy(x); await coinFor(c.coin); const signed = now(); return { ...c, signed, text: callText({ ...c, signed }), expires: signed + FRESH }; }
function room(calls, c, by) {
  const open = [...calls.open.values()], mine = open.filter((o) => o.by === by);
  if (mine.some((o) => o.coin === c.coin && o.horizon === c.horizon)) throw new UserError('You already have an open call on this coin at this distance. Wait until it is marked.', 409);
  if (mine.length >= PER_WALLET) throw new UserError(`One wallet can have ${PER_WALLET} open calls. Wait until some are marked.`, 429);
  if (open.length >= IN_ALL) throw new UserError('Too many calls are open right now. Try again in a few minutes.', 429);
}
export async function submit(machine, x) {
  const c = tidy(x), by = addr(x.by, 'wallet address'), signed = Number(x.signed), sig = String(x.sig || '');
  if (!/^0x([0-9a-f]{2}){64,2000}$/i.test(sig)) throw new UserError('The signature is missing or malformed.');
  const old = () => { const t = now(); return !Number.isInteger(signed) || signed > t + 5 || signed < t - FRESH; };
  if (old()) throw new UserError('This signature is older than two minutes. Prepare the call again and sign it.', 409);
  room(machine.calls, c, by);
  const p = await coinFor(c.coin), message = callText({ ...c, signed });
  let good = await verifyMessage({ address: by, message, signature: sig }).catch(() => false);
  if (!good) good = await client.verifyMessage({ address: by, message, signature: sig }).catch(() => false); // wallets that are contracts
  if (!good) throw new UserError('The signature does not belong to this wallet and this exact text.', 422);
  if (old()) throw new UserError('This signature is older than two minutes. Prepare the call again and sign it.', 409);
  room(machine.calls, c, by); // again: another request may have arrived while the signature was checked
  const at = now(); return machine.add({ type: 'call', ...c, name: String(p.ticker).slice(0, 24), by, signed, sig, at, due: at + c.horizon });
}
// Marks one call from trades sorted newest first. Null means: not yet.
export function judge(c, trades, t) {
  const m = { type: 'mark', of: c.n, at: t }, a = tradeAt(trades, c.at), b = tradeAt(trades, c.due);
  if (!a || !b) return t > c.due + 1800 ? { ...m, result: 'void', why: 'The trades needed to mark this were out of reach.' } : null;
  if (b.timestamp <= c.at) return { ...m, result: 'void', why: 'Nobody traded the coin after this call.' };
  const start = Number(a.price), end = Number(b.price), value = end > start ? 1 : 0;
  return { ...m, start, end, value, startTx: a.txHash, tx: b.txHash, result: value ? 'up' : 'not up' };
}
