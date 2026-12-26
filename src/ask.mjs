// Plain questions, answered from live readings by fixed rules. No language model, so nothing is made up.
import * as D from './desks.mjs';
import { UserError } from './ink.mjs';
import { trustBoard } from './trust.mjs';
import { room } from './room.mjs';
const has = (q, ...w) => w.some((x) => new RegExp(`(^|[^a-z0-9])(${x})([^a-z0-9]|$)`, 'i').test(q));
const pct = (x) => (100 * x).toFixed(1) + '%', usd = (x) => x >= 1000 ? '$' + Math.round(x).toLocaleString('en-US') : '$' + Number(x).toPrecision(3);
const STOP = new Set('the a an is it of to in on for and or how what which who will would should can i my me you sell buy price read coin token safe risk rug forecast next hour hours minutes today now busiest top volume score right wrong record accurate launch wallet fee gas ink hookit cost if back get out worth about does do are be this that has have with tell show check harga koin aman jual beli berapa apa yang di ke dari jam akan naik turun bisa gak ga nggak kalau rame ramai dompet biaya catatan benar akurat mau cek dong nya itu ini saya aku gua gue'.split(' '));
export async function ask(text, machine) {
  const q = String(text || '').trim().slice(0, 300); if (!q) throw new UserError('Type a question first.');
  const address = q.match(/0x[0-9a-fA-F]{40}/)?.[0];
  const link = (label, href) => ({ label, href });
  let coin = null;
  if (address) { const r = await D.listCoins(address, 'volume', 1); coin = r.coins[0]; if (!coin) { const w = await D.readWallet(address); return walletAnswer(w, link); } }
  else {
    const words = [...q.matchAll(/\$?[A-Za-z0-9/]{2,14}/g)].map((m) => m[0]).filter((w) => w.startsWith('$') || !STOP.has(w.toLowerCase()));
    words.sort((a, b) => b.startsWith('$') - a.startsWith('$'));
    for (const w of words) { const r = await D.listCoins(w, 'volume', 1); if (r.coins[0]?.symbol?.toLowerCase() === w.replace('$', '').toLowerCase()) { coin = r.coins[0]; break; } }
  }
  // "buy 0.01 ETH of HKT", "jual 5000 GRAPH": a rehearsal with the numbers filled in. Nothing is signed or sent from here.
  const act = has(q, 'buy', 'beli') ? 'buy' : has(q, 'sell', 'jual') ? 'sell' : null, size = q.replace(/0x[0-9a-fA-F]{40}/g, '').match(/(?:^|\s)(\d{1,15}(?:[.,]\d{1,18})?)\s*(k|m|rb|jt)?\b(?!\s*%)/i);
  if (coin && act && size) {
    const n = String(Number(size[1].replace(',', '.')) * ({ k: 1e3, rb: 1e3, m: 1e6, jt: 1e6 }[size[2]?.toLowerCase()] ?? 1));
    if (Number(n) > 0 && !/e/.test(n)) {
      const go = link('Open this rehearsal', `/trade?coin=${coin.address}&side=${act}&amount=${n}`);
      try { const r = await D.swap({ token: coin.address, side: act, amount: n }); return { answer: act === 'buy' ? `${n} ETH buys about ${Number(r.receives).toLocaleString('en-US', { maximumSignificantDigits: 5 })} ${coin.symbol} right now.` : `Selling ${Number(n).toLocaleString('en-US')} ${coin.symbol} brings about ${Number(r.receives).toPrecision(4)} ETH right now.`, lines: [`Fees and price impact take ${pct(Math.max(0, r.cost))}.`, 'This is a rehearsal. Nothing was sent, and only your own wallet can sign it.'], links: [go, link(`Read ${coin.symbol}`, `/coin/${coin.address}`)] }; }
      catch (e) { if (!(e instanceof UserError)) throw e; return { answer: `That ${act} cannot be rehearsed.`, lines: [e.message], links: [go] }; }
    }
  }
  if (coin && has(q, 'how much can', 'how many can', 'largest', 'biggest', 'fits?', 'muat', 'berapa banyak', 'maksimal')) {
    const r = await room({ address: coin.address }), one = (x) => x.usd === null ? 'is refused right now' : !x.usd ? `costs ${pct(x.base)} even at $5` : `fits up to about ${usd(x.usd)}${x.atLeast ? ' or more' : ''}`;
    return { answer: `At a cost of 5% or less, buying ${coin.symbol} ${one(r.buy)}.`, lines: [`Selling ${one(r.sell)}.`, 'Every fee, tax and the price impact are inside. The pool changes with each trade.'], links: [link('Choose another limit', `/room?coin=${coin.address}`), link(`Read ${coin.symbol}`, `/coin/${coin.address}`)] };
  }
  if (coin && has(q, 'trust\\w*', 'firm', 'percaya', 'reliable')) {
    const t = await trustBoard({ coin: coin.address }); return { answer: `The shown price of ${coin.symbol} scores ${t.level} of 10. ${t.word}.`, lines: t.why.length ? t.why.map((w) => w.text) : ['No points were taken off.'], links: [link('See every coin', '/trust'), link(`Read ${coin.symbol}`, `/coin/${coin.address}`)] };
  }
  if (has(q, 'burn\\w*', 'bakar', 'dibakar') && machine.burns) {
    const b = await machine.burns.read(); return { answer: `${Math.round(b.burned).toLocaleString('en-US')} GRAPH are burned, ${pct(b.share)} of the supply.`, lines: [`Read from Ink: ${b.count} ${b.count === 1 ? 'transfer' : 'transfers'} to the burn address.`], links: [link('See every burn', '/token')] };
  }
  if (coin && has(q, 'forecast', 'next', 'will', 'hour', 'akan', 'jam', 'naik', 'turun', 'ramal\\w*', 'prediksi')) {
    const open = [...machine.open.values()].filter((f) => f.coin?.toLowerCase() === coin.address.toLowerCase());
    if (open.length) {
      const lines = open.map((f) => f.kind === 'day2' ? `Chance that anyone trades it on its second day: ${pct(f.chance)}.` : f.kind === 'floor' ? `It should not fall below ${f.low} ${f.unit} before ${new Date(f.due * 1000).toISOString().slice(11, 16)} UTC. I expect to be right 95 times in 100.` : f.kind === 'price' ? `Its price should be between ${f.low} and ${f.high} ${f.unit} at ${new Date(f.due * 1000).toISOString().slice(11, 16)} UTC${f.horizon === 86400 ? ' on ' + new Date(f.due * 1000).toISOString().slice(0, 10) : ''}. I expect to be right 8 times in 10.` : `Chance of a trade before ${new Date(f.due * 1000).toISOString().slice(11, 16)} UTC: ${pct(f.chance)}.`);
      return { answer: `${coin.symbol} has ${open.length} open forecasts.`, lines: [...lines, 'A band says how far the price may move, not which way.'], links: [link('See the forecasts', '/forecasts')] };
    }
    return { answer: `I have no open forecast for ${coin.symbol}.`, lines: ['Each round covers the eight busiest coins on Hookit, and this one is not among them now.'], links: [link('See the forecasts', '/forecasts'), link(`Read ${coin.symbol}`, `/coin/${coin.address}`)] };
  }
  if (coin) {
    const r = await D.readCoin(coin.address), bad = r.facts.filter((f) => f.level === 'bad'), warn = r.facts.filter((f) => f.level === 'warn');
    return { answer: `${coin.symbol} is worth ${usd(coin.marketCap)} in total. ${bad.length ? `${bad.length} serious ${bad.length > 1 ? 'warnings' : 'warning'}.` : warn.length ? `${warn.length} ${warn.length > 1 ? 'things' : 'thing'} to look at.` : 'The checks found no warning. That is not a promise that it is safe.'}`, lines: [...bad, ...warn, ...r.facts.filter((f) => f.level === 'good')].slice(0, 5).map((f) => f.title + '.'), links: [link(`Read ${coin.symbol}`, `/coin/${coin.address}`), link('Rehearse a trade', `/trade?coin=${coin.address}`)] };
  }
  if (has(q, 'right', 'wrong', 'score', 'record', 'accura\\w*', 'trust', 'benar', 'salah', 'akurat', 'catatan', 'percaya')) {
    const s = machine.score(); const l = (n, b) => b.n ? `${n}: ${b.hits} of ${b.n} inside the band (${pct(b.rate)}). The target is 80%.` : `${n}: nothing marked yet.`;
    return { answer: `I have written ${s.written.toLocaleString('en-US')} forecasts and marked ${s.marked.toLocaleString('en-US')} of them.`, lines: [l('Prices, 10 minutes', s.price10), l('Prices, 1 hour', s.price60), l('Ink base fee', s.fee)], links: [link('Open the record', '/record')] };
  }
  if (has(q, 'launch\\w*', 'odds', 'chance', 'luncur\\w*', 'peluang')) {
    const o = (await D.launchOdds()).steps[0];
    return { answer: `${pct(o.tradedRate)} of launches older than a day still had a trade in the last 24 hours.`, lines: [`Counted over ${o.n.toLocaleString('en-US')} launches from the last 30 days.`, `${pct(o.aboveRate)} are above a $10,000 market cap. A launch starts near $5,000.`], links: [link('Launch a coin', '/launch')] };
  }
  if (has(q, 'fee', 'fees', 'gas', 'biaya')) {
    const f = [...machine.open.values()].filter((x) => x.kind === 'fee').at(-1); if (f) return { answer: `Ink's base fee was ${(f.start / 1e9).toFixed(5)} gwei when I last wrote.`, lines: [`At block ${f.dueBlock.toLocaleString('en-US')} it should be between ${(f.low / 1e9).toFixed(5)} and ${(f.high / 1e9).toFixed(5)} gwei.`], links: [link('See the forecasts', '/forecasts')] };
  }
  if (has(q, 'busiest', 'top', 'volume', 'popular', 'trending', 'rame', 'ramai', 'coins')) {
    const r = await D.listCoins('', 'volume', 5); return { answer: 'The busiest coins on Hookit in the last 24 hours:', lines: r.coins.map((c) => `${c.symbol}: ${usd(c.volume24h)} traded, worth ${usd(c.marketCap)}`), links: [link('All coins', '/coins')] };
  }
  return { answer: 'I did not find a coin or a topic in that question.', lines: ['Name a coin by its ticker, like $HKT, or paste a coin or wallet address.', 'I can also answer about the busiest coins, launch odds, Ink fees and my own record.'], links: [link('All coins', '/coins')] };
}
function walletAnswer(w, link) {
  if (!w.priced) return { answer: 'This wallet holds no Hookit coin I can price.', lines: [], links: [link('Open the wallet', `/wallet?a=${w.wallet}`)] };
  return { answer: `This wallet's coins show ${usd(w.shownUsd)}. Selling them now would bring about ${usd(w.exitUsd)}.`, lines: ['Each coin is quoted on its own. Coins that cannot be quoted are left out of both numbers.'], links: [link('Open the wallet', `/wallet?a=${w.wallet}`)] };
}
