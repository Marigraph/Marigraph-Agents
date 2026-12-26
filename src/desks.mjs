// What each desk answers. Pure reading, no keys, nothing is sent from here.
import { formatUnits, parseUnits } from 'viem';
import * as ink from './ink.mjs';
import * as hookit from './hookit.mjs';
import * as M from './model.mjs';
import { firstHour, opening } from './openings.mjs';
const { UserError } = ink;
const now = () => Date.now() / 1000;

export const HOOKS = { antiSnipe: 'Anti-snipe tax at open', antiMev: 'Anti-MEV', maxTx: 'Maximum trade size', dynamicFees: 'Dynamic fees', backedFloor: 'Backed floor', autoBurn: 'Auto-burn', deepenLps: 'Deepens the pool', holderAirdrop: 'Airdrops to holders', hookToCreator: 'Tax to the creator', creatorShareToHook: 'Creator share to the pot', buybackVesting: 'Creator fees vest', customHook: 'Custom hook' };
export const card = (p) => ({
  address: p.contractAddress, name: p.name, symbol: p.ticker, image: hookit.picture(p.image), marketCap: p.marketCap, priceUsd: (Number(p.priceEth) || 0) * (p.quoteUsd || 0),
  change24h: p.change24h, volume24h: p.volume24h, trades24h: p.trades24h ?? 0, pair: p.quoteAsset, launchedAt: p.launchedAt, tax: 1 + (p.hookTaxBps || 0) / 100, agent: !!p.launchedByAgent,
  hooks: Object.keys(p.hooks || {}).filter((k) => p.hooks[k]).map((k) => HOOKS[k] || k), tradable: p.rail === 'master',
});
// Coins that carry the name and ticker of an older one. Being first proves nothing, but being later is worth knowing.
const plain = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''), cid = (s) => /[A-Za-z0-9]{40,}/.exec(s || '')?.[0] ?? null;
const twins = new WeakMap();
function sameName(pools) {
  let m = twins.get(pools); if (m) return m; m = new Map();
  for (const p of pools) { const n = plain(p.name), k = plain(p.ticker); if (!n || !k) continue; const g = m.get(n + ' ' + k); if (g) g.push(p); else m.set(n + ' ' + k, [p]); }
  for (const g of m.values()) g.sort((a, b) => a.launchedAt - b.launchedAt); twins.set(pools, m); return m;
}
export function family(p, pools) {
  const g = (sameName(pools).get(plain(p.name) + ' ' + plain(p.ticker)) ?? []).filter((x) => x.contractAddress.toLowerCase() !== p.contractAddress.toLowerCase());
  const row = (x) => ({ address: x.contractAddress, launchedAt: x.launchedAt, marketCap: x.marketCap, samePicture: !!cid(p.image) && cid(x.image) === cid(p.image) });
  return { older: g.filter((x) => x.launchedAt < p.launchedAt).map(row), newer: g.filter((x) => x.launchedAt >= p.launchedAt).map(row) };
}
export async function listCoins(q = '', sort = 'volume', limit = 40) {
  const { pools } = await hookit.launches(); const s = q.trim().toLowerCase().replace(/^\$/, '');
  const key = { volume: (p) => p.volume24h || 0, cap: (p) => p.marketCap || 0, new: (p) => p.launchedAt, gain: (p) => p.trades24h >= 25 ? p.change24h || 0 : -1e9 }[sort] || ((p) => p.volume24h || 0);
  let r = s ? pools.filter((p) => p.ticker?.toLowerCase().includes(s) || p.name?.toLowerCase().includes(s) || p.contractAddress?.toLowerCase() === s) : [...pools];
  r.sort((a, b) => (s ? (b.ticker?.toLowerCase() === s) - (a.ticker?.toLowerCase() === s) : 0) || key(b) - key(a));
  return { total: pools.length, coins: r.slice(0, limit).map((p) => ({ ...card(p), older: family(p, pools).older.length })) };
}

// What a trade was worth in the coin's pair. Hookit's list holds raw units; trades read from Ink are already converted.
export const paid = (x) => x.tokenAmount ? Number(x.tokenAmount) / 1e18 * Number(x.price) : Number(x.quoteAmount);
const maker = (p) => (p.creatorWallet || p.creator || '').toLowerCase();
// Everything one wallet launched, and what became of it.
export async function creator(address) {
  const w = ink.addr(address, 'wallet address'), { pools } = await hookit.launches(), t = now(), mine = pools.filter((p) => maker(p) === w.toLowerCase()).sort((a, b) => b.launchedAt - a.launchedAt), old = mine.filter((p) => t - p.launchedAt > 86400);
  return { wallet: w, launched: mine.length, old: old.length, oldTrading: old.filter((p) => p.trades24h > 0).length, best: mine.length ? Math.max(...mine.map((p) => p.marketCap || 0)) : null, coins: mine.slice(0, 100).map(card), readAt: Math.floor(t) };
}
// Dollars per coin right now, halfway between a tiny purchase and a tiny sale on Ink. The index can lag behind a fast price.
const wei = (x) => parseUnits(x.toFixed(18), 18);
export async function mid(p, ethUsd) {
  const unit = (Number(p.priceEth) || 0) * (p.quoteUsd || 0); if (!(unit > 0) || !(ethUsd > 0)) return unit;
  try { const [b, s] = await Promise.all([ink.quote(p, 'buy', wei(1 / ethUsd)), ink.quote(p, 'sell', wei(1 / unit))]); const m = Math.sqrt((1 / Number(formatUnits(b.out, 18))) * (Number(formatUnits(s.out, 18)) * ethUsd * unit)); return m > 0 && isFinite(m) ? m : unit; } catch { return unit; }
}
// The cost of a trade at different sizes, each one quoted on Ink now.
export async function sizes(address) {
  const p = await hookit.coin(ink.addr(address, 'coin address')), { ethUsd } = await hookit.launches(), unit = await mid(p, ethUsd);
  if (!(unit > 0) || !(ethUsd > 0)) throw new UserError('This coin has no price yet.', 422);
  const one = async (side, usd) => {
    try { const q = await ink.quote(p, side, wei(side === 'buy' ? usd / ethUsd : usd / unit)), got = Number(formatUnits(q.out, 18)) * (side === 'buy' ? unit : ethUsd); return { cost: 1 - got / usd, gets: got }; }
    catch (e) { return { cost: null, why: e instanceof UserError ? e.message : 'Ink did not answer in time.' }; }
  };
  return { coin: card(p), rows: await Promise.all([10, 100, 1000, 10000].map(async (usd) => { const [buy, sell] = await Promise.all([one('buy', usd), one('sell', usd)]); return { usd, buy, sell }; })), readAt: Math.floor(now()) };
}
// Several coins at once, with the machine's open forecasts on them.
export async function watch(list, machine) {
  const want = [...new Set(String(list || '').split(',').map((x) => x.trim()).filter(Boolean))]; if (!want.length || want.length > 20) throw new UserError('Give 1 to 20 coin addresses, separated by commas.');
  const a = want.map((x) => ink.addr(x, 'coin address').toLowerCase()), { pools } = await hookit.launches(), by = new Map(pools.map((p) => [p.contractAddress?.toLowerCase(), p])), open = [...machine.open.values()];
  return { coins: a.map((x) => { const p = by.get(x); if (!p) return { address: x, missing: true }; const f = open.filter((y) => y.coin?.toLowerCase() === x), last = (k, h) => { const y = f.filter((z) => z.kind === k && z.horizon === h).at(-1); return y ? { n: y.n, low: y.low, high: y.high, start: y.start, due: y.due } : null; }; return { ...card(p), price: Number(p.priceEth) || 0, band: last('price', 3600), floor: last('floor', 3600) }; }), now: Math.floor(now()) };
}
// Hookit by the hour and Ink by the block.
export async function activity(machine) {
  const { pools, ethUsd } = await hookit.launches(), t = Math.floor(now()), ts = pools.map((p) => p.launchedAt), day = Math.floor(t / 86400) * 86400, hour = Math.floor(t / 3600) * 3600, n = (a, b) => ts.filter((x) => x >= a && x < b).length;
  const is = (f) => f.kind === 'launches';
  return { now: t, days: Array.from({ length: 14 }, (_, i) => { const d = day - (13 - i) * 86400; return { at: d, n: n(d, d + 86400) }; }), hours: Array.from({ length: 48 }, (_, i) => { const h = hour - (47 - i) * 3600; return { at: h, n: n(h, h + 3600) }; }), total: pools.length, traded24h: pools.filter((p) => p.trades24h > 0).length, trades24h: pools.reduce((s, p) => s + (p.trades24h || 0), 0), volume24h: pools.reduce((s, p) => s + (p.volume24h || 0), 0), creators24h: new Set(pools.filter((p) => p.launchedAt > t - 86400).map(maker)).size, ethUsd, chain: machine.chain ?? machine.look(await ink.chainNow()), open: [...machine.open.values()].filter(is).at(-1) ?? null, marked: machine.done.filter((x) => is(x.forecast)).slice(-12).reverse() };
}
export async function readCoin(address) {
  const a = ink.addr(address, 'coin address'); const p = await hookit.coin(a);
  const [tr, holders, trip, st, first] = await Promise.all([
    hookit.trades(a).catch(() => null), hookit.holders(a).catch(() => null),
    ink.roundTrip(p, parseUnits('0.01', 18)).catch((e) => ({ ok: null, why: e instanceof UserError ? e.message : 'Ink did not answer in time.' })),
    hookit.stats(a).catch(() => null), firstHour(p).catch(() => null)]);
  const facts = []; const add = (level, title, text) => facts.push({ level, title, text });
  const pct = (x, d = 1) => (100 * x).toFixed(d) + '%';
  if (trip.ok) {
    const lost = 1 - trip.kept;
    add(lost > 0.25 ? 'bad' : lost > 0.12 ? 'warn' : 'good', `Buying and selling back costs ${pct(lost)}`, trip.pair ? `Tested with about $${trip.usd} of ${trip.pair}, the pair it trades in, because Hookit's router has no road from ETH. Every fee and the price impact is inside.` : `0.01 ETH in, ${Number(formatUnits(BigInt(trip.back), 18)).toFixed(5)} ETH out, both quoted just now with every fee and the price impact inside.`);
  } else if (trip.ok === false) add('bad', 'The sale is refused right now', trip.why);
  else add('unknown', 'Could not test a sale', trip.why);
  const fam = family(p, (await hookit.launches()).pools), many = (n) => n === 1 ? 'One newer coin uses' : `${n} newer coins use`;
  if (fam.older.length) add(fam.older.some((x) => x.samePicture) ? 'bad' : 'warn', 'An older coin has the same name and ticker', `${fam.older[0].samePicture ? 'It has the same picture too. ' : ''}The oldest one is ${fam.older[0].address}. Make sure you have the one you meant.`);
  else if (fam.newer.length) add('good', 'This is the oldest coin with its name and ticker', `${many(fam.newer.length)} the same ones. Compare the whole address before you buy. Being first does not prove who made it.`);
  else add('good', 'No other Hookit coin has this name and ticker', 'Compared with every coin on Hookit.');
  let top10 = null, dev = null;
  if (holders?.length) {
    // Pools and vaults are contracts that hold coins for everyone, so they are left out.
    const skip = new Set([p.hooksAddress, '0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32', '0x000000000000000000000000000000000000dEaD', '0x0000000000000000000000000000000000000000', p.factory, a].filter(Boolean).map((x) => x.toLowerCase()));
    const h = holders.filter((x) => !skip.has(x.address.toLowerCase()));
    top10 = h.slice(0, 10).reduce((s, x) => s + x.pct, 0);
    add(top10 > 50 ? 'bad' : top10 > 30 ? 'warn' : 'good', `The ten largest holders own ${top10.toFixed(1)}%`, `The largest one has ${h[0]?.pct ?? 0}%. Pool and factory contracts are not counted.`);
    const c = holders.find((x) => x.address.toLowerCase() === (p.creatorWallet || p.creator || '').toLowerCase()); dev = c?.pct ?? null;
    add(dev > 10 ? 'warn' : 'good', dev ? `The creator holds ${dev}%` : 'The creator is not among the 50 largest holders', dev ? 'Read from the current balances.' : 'They may hold less, hold from another wallet, or have sold.');
  } else add('unknown', 'Holders could not be read', 'Hookit\'s index did not answer.');
  const who = maker(p), others = (await hookit.launches()).pools.filter((x) => maker(x) === who && x.contractAddress !== p.contractAddress), aged = others.filter((x) => now() - x.launchedAt > 86400), alive = aged.filter((x) => x.trades24h > 0).length;
  add(others.length >= 5 && alive * 4 < aged.length ? 'warn' : 'good', others.length ? `The creator launched ${others.length} other ${others.length === 1 ? 'coin' : 'coins'}` : 'The creator has launched no other coin on Hookit', others.length ? aged.length ? `${alive} of the ${aged.length} older than a day still traded in the last 24 hours.` : 'All of them are younger than a day.' : 'Someone can use a new wallet for each coin, so this proves little.');
  if (first && tr) {
    const id = (x) => x.txHash + x.side, all = first.whole ? tr : [...new Map([...tr, ...first.tr].map((x) => [id(x), x])).values()], sold = all.filter((x) => x.side === 'sell' && x.actor?.toLowerCase() === who), seen = first.whole ? 'any trade' : `the first hour or the last ${tr.length} trades`;
    if (sold.length) add('warn', `The creator sold ${sold.length === 1 ? 'once' : sold.length + ' times'}`, `For about ${Number(sold.reduce((s, x) => s + paid(x), 0).toPrecision(3))} ${p.quoteAsset} in total, seen in ${seen}.`); else add('good', 'No sale by the creator\'s wallet', `Looked at ${seen}. Coins moved to another wallet and sold there would not show.`);
  }
  const born = first ? opening(first.tr, p.launchedAt) : null;
  if (tr?.length >= 10) {
    const w = new Map(); for (const t of tr) { const v = w.get(t.actor) || { buy: 0, sell: 0 }; v[t.side] += Number(t.quoteAmount); w.set(t.actor, v); }
    const total = [...w.values()].reduce((s, v) => s + v.buy + v.sell, 0);
    const churn = [...w.values()].reduce((s, v) => s + 2 * Math.min(v.buy, v.sell), 0) / total;
    const big = Math.max(...[...w.values()].map((v) => v.buy + v.sell)) / total;
    add(churn > 0.6 ? 'warn' : 'good', `${pct(churn, 0)} of the volume is wallets trading in and out`, `From the last ${tr.length} trades by ${w.size} wallets. Bots and day traders do this too, so a high number alone does not prove fake volume.`);
    if (big > 0.35) add('warn', `One wallet made ${pct(big, 0)} of the volume`, `Within the same ${tr.length} trades.`);
  }
  const tax = 1 + (p.hookTaxBps || 0) / 100;
  add(tax > 6 ? 'warn' : 'good', `Every trade pays about ${tax}%`, 'Hookit\'s 1% plus the tax the creator chose. An opening tax or a dynamic fee can add to it.');
  const t = tr?.length ? now() - tr[0].timestamp : null;
  if (t != null) add(t > 86400 ? 'warn' : 'good', t < 3600 ? t < 90 ? 'Last trade a minute ago' : `Last trade ${Math.round(t / 60)} minutes ago` : `Last trade ${t < 5400 ? '1 hour' : Math.round(t / 3600) + ' hours'} ago`, `${p.trades24h ?? st?.trades24h ?? 0} trades in the last 24 hours.`);
  return { coin: card(p), description: String(p.description || '').slice(0, 400), creator: p.creatorWallet || p.creator, facts, roundTrip: trip, top10, creatorPct: dev, copies: fam, opening: born, launchedByCreator: others.length + 1, holders: st?.holdersIndexed ?? null, readAt: Math.floor(now()),
    trades: (tr || []).slice(0, 150).map((x) => ({ t: x.timestamp, p: Number(x.price), side: x.side, tx: x.txHash })) };
}

// How past launches with the same settings ended. Counts, not promises.
export async function launchOdds({ pair, tax, hooks = [] } = {}) {
  const { pools } = await hookit.launches(); const t = now();
  const old = pools.filter((p) => p.rail === 'master' && t - p.launchedAt > 86400 && t - p.launchedAt < 30 * 86400);
  const sum = (set) => { const n = set.length, traded = set.filter((p) => p.trades24h > 0).length, above = set.filter((p) => p.marketCap > 10000).length;
    return { n, traded, tradedRate: n ? traded / n : null, tradedRange: M.wilson(traded, n), above, aboveRate: n ? above / n : null, aboveRange: M.wilson(above, n), medianCap: n ? M.quantile(set.map((p) => p.marketCap || 0), .5) : null }; };
  const steps = [['Every launch from the last 30 days that is older than a day', old]]; let cur = old;
  const narrow = (label, f) => { cur = cur.filter(f); steps.push([label, cur]); };
  if (pair) narrow(`Paired with ${pair}`, (p) => p.quoteAsset.toLowerCase() === pair.toLowerCase());
  if (tax != null && tax !== '') narrow(`Hook tax ${tax}%`, (p) => Math.round((p.hookTaxBps || 0) / 100) === Number(tax));
  for (const h of hooks) if (HOOKS[h]) narrow(HOOKS[h], (p) => p.hooks?.[h]);
  return { steps: steps.map(([label, s]) => ({ label, ...sum(s) })), smallest: 30, readAt: Math.floor(t) };
}

export async function readWallet(address) {
  const a = ink.addr(address, 'wallet address'); const { pools, ethUsd } = await hookit.launches();
  const list = pools.filter((p) => p.contractAddress), [bal, eth] = await Promise.all([ink.balances(a, list.map((p) => p.contractAddress)), ink.client.getBalance({ address: a })]);
  const all = list.map((p, i) => ({ p, bal: bal[i], shownUsd: Number(formatUnits(bal[i], 18)) * (Number(p.priceEth) || 0) * (p.quoteUsd || 0) })).filter((x) => x.bal > 0n && x.shownUsd >= 0.01).sort((x, y) => y.shownUsd - x.shownUsd), top = all.slice(0, 15);
  const rows = await Promise.all(top.map(async ({ p, bal, shownUsd }) => {
    const c = card(p), r = { address: c.address, symbol: c.symbol, name: c.name, image: c.image, balance: Number(formatUnits(bal, 18)), shownUsd, exitUsd: null };
    try { const q = await ink.quote(p, 'sell', bal, a); r.exitUsd = Number(formatUnits(q.out, 18)) * ethUsd; return r; }
    catch (e) { return { ...r, why: e instanceof UserError ? e.message : 'Ink did not answer in time.' }; }
  }));
  const priced = rows.filter((r) => r.exitUsd != null);
  return { wallet: a, eth: Number(formatUnits(eth, 18)), ethUsd, rows, left: all.length - top.length, shownUsd: priced.reduce((s, r) => s + r.shownUsd, 0), exitUsd: priced.reduce((s, r) => s + r.exitUsd, 0), priced: priced.length, checked: list.length, readAt: Math.floor(now()) };
}

export async function swap({ token, side, amount, wallet, slippage }) {
  if (!['buy', 'sell'].includes(side)) throw new UserError('Choose buy or sell.');
  if (!/^\d{1,30}(\.\d{1,18})?$/.test(String(amount)) || Number(amount) <= 0) throw new UserError('Enter an amount above zero, with a dot for decimals.');
  const p = await hookit.coin(ink.addr(token, 'coin address')), n = parseUnits(String(amount), 18), s = Number(slippage ?? 3);
  if (!(s >= 0.1 && s <= 20)) throw new UserError('Slippage has to be between 0.1% and 20%.');
  const { ethUsd } = await hookit.launches(), fair = mid(p, ethUsd);
  let r;
  if (wallet) r = await ink.buildSwap(p, side, n, ink.addr(wallet, 'wallet address'), Math.round(s * 100));
  else { const q = await ink.quote(p, side, n); r = { out: q.out.toString(), minOut: ((q.out * BigInt(10000 - Math.round(s * 100))) / 10000n).toString() }; }
  const unit = await fair, out = Number(formatUnits(BigInt(r.out), 18));
  const inUsd = side === 'buy' ? Number(amount) * ethUsd : Number(amount) * unit, outUsd = side === 'buy' ? out * unit : out * ethUsd;
  return { side, amount: String(amount), amountWei: n.toString(), coin: card(p), slippage: s, receives: formatUnits(BigInt(r.out), 18), atLeast: formatUnits(BigInt(r.minOut), 18), cost: inUsd ? 1 - outUsd / inUsd : null, inUsd, outUsd, ...r, router: ink.ROUTER, chainId: ink.CHAIN_ID };
}

const factories = async () => new Set((await hookit.catalog()).factories.map((x) => x.toLowerCase()));
export async function launch(b) {
  const name = String(b.name || '').trim(), symbol = String(b.symbol || '').trim().replace(/^\$/, ''), image = String(b.image || '').trim();
  if (!name || name.length > 40) throw new UserError('Give the coin a name of up to 40 characters.');
  if (!/^[A-Za-z0-9]{2,12}$/.test(symbol)) throw new UserError('The ticker needs 2 to 12 letters or numbers.');
  if (!/^(https:\/\/|ipfs:\/\/)/.test(image)) throw new UserError('The picture has to be a link that starts with https:// or ipfs://.');
  const cat = await hookit.catalog();
  if (!cat.presets.some((p) => p.id === b.preset)) throw new UserError('Choose one of the presets.');
  if (!cat.pairs.some((p) => p.id === b.pair)) throw new UserError('Choose one of the pairs.');
  const dev = Number(b.devBuyPct || 0); if (!(dev >= 0 && dev <= 2.5)) throw new UserError('Your first buy can be 0 to 2.5% of the supply.');
  const body = { name, symbol: symbol.toUpperCase(), image, pair: b.pair, preset: b.preset, devBuyPct: dev };
  for (const k of ['description', 'website', 'twitter', 'telegram']) if (b[k]) body[k] = String(b[k]).slice(0, 500);
  if (b.from) body.from = ink.addr(b.from, 'wallet address');
  const r = await hookit.prepareLaunch(body);
  if (!(await factories()).has(r.tx.to.toLowerCase())) throw new Error('Hookit answered with a contract that is not one of its factories. Nothing was prepared.');
  return r;
}

