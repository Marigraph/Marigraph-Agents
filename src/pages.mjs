// What a shared link shows: title, one line and a picture for each page. Also the feed of daily reports.
import * as hookit from './hookit.mjs';
import * as C from './cards.mjs';
const PAGES = {
  '/': ['Marigraph', 'An agent on Ink that writes its forecasts for Hookit coins before the outcome, then marks every one of them against the chain.'],
  '/forecasts': ['Forecasts', 'Price bands, floors and trade chances for the busiest Hookit coins. A new round every ten minutes.'],
  '/coins': ['Coins', 'Every coin on Hookit, live, with how far its price can be trusted.'],
  '/trust': ['Can the price be trusted?', 'Every Hookit coin from 0 to 10, with the reason for each point taken off.'],
  '/compare': ['Compare two coins', 'Side by side, with three tests of whether they really move together.'],
  '/tape': ['Big trades', 'Who is buying and selling the busiest Hookit coins this hour, and the largest trades among them.'],
  '/room': ['How much fits', 'The largest trade a coin can take before it costs more than you accept, quoted on Ink.'],
  '/guard': ['Limits for an agent', 'Give your agent limits. Ink rehearses its transaction and every limit is held against the result.'],
  '/watch': ['Watch and alarms', 'Set a market cap and get told when it is crossed, also with the page closed.'],
  '/trade': ['Rehearse a trade', 'The whole trade runs on Ink without being sent, so every fee and the price impact are in it.'],
  '/check': ['Check before you sign', 'Ink runs the transaction and throws the result away. You see what leaves, what arrives and what stays approved.'],
  '/wallet': ['Price a wallet honestly', 'What the coins in a wallet show, next to what selling them now would bring.'],
  '/launch': ['Launch on Hookit', 'See how earlier launches with the same settings did, then prepare yours.'],
  '/read': ['Read a launch', 'Finds the past launches that opened most like it and counts how many still traded on day two.'],
  '/activity': ['Activity', 'Launches by the hour, trades, Ink\'s base fee and a forecast of the next hour.'],
  '/calls': ['Calls', 'Say which way a price goes and how sure you are. Sign it, and the machine marks it.'],
  '/record': ['The record', 'Every forecast and every mark, chained by hash. Your browser can recompute all of it.'],
  '/live': ['Live entries', 'What the machine writes, as it is written.'],
  '/day': ['Daily report', 'What was forecast, what held, and the worst misses of the day.'],
  '/token': ['The GRAPH token', 'Price, burns and the one real address of the Marigraph token on Ink.'],
  '/docs': ['Docs', 'How the forecasts are made, marked and proven, and how to use every part of Marigraph.'],
};
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const pc = (x) => (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(100 * x).toFixed(1) + '%', hz = (h) => h === 86400 ? '24 hours' : h === 3600 ? '1 hour' : `${h / 60} minutes`;
// One record entry in plain words, and how it came out.
export function words(e, ledger) {
  const f = e.type === 'mark' ? ledger.get(e.of) : e; if (e.type === 'stamp') return [`The record up to entry ${e.of.toLocaleString('en-US')} was stamped on Ink`, `Block ${e.block.toLocaleString('en-US')}`];
  const t = f.type === 'call' ? `${f.up}% that ${f.name} is higher ${hz(f.horizon)} later` : f.kind === 'price' ? `${f.name} is between ${pc(f.low / f.start - 1)} and ${pc(f.high / f.start - 1)} in ${hz(f.horizon)}` : f.kind === 'floor' ? `${f.name} does not fall more than ${(100 * (1 - f.low / f.start)).toFixed(1)}% within 1 hour` : f.kind === 'trade' ? `${Math.round(f.chance * 100)}% chance that ${f.name} trades within 10 minutes` : f.kind === 'day2' ? `${Math.round(f.chance * 100)}% chance that ${f.name} still trades on its second day` : f.kind === 'launches' ? `${f.low} to ${f.high} coins launch on Hookit within 1 hour` : `Ink's base fee is between ${pc(f.low / f.start - 1)} and ${pc(f.high / f.start - 1)} in 600 blocks`;
  return [t, f];
}
function outcome(f, m) {
  if (!m) return 'Still open'; if (m.result === 'void') return 'Could not be marked'; if (f.type === 'call') return m.value ? 'It was higher' : 'It was not higher';
  if (f.kind === 'trade' || f.kind === 'day2') return m.value ? 'It traded' : 'No trade'; if (f.kind === 'launches') return `${m.value} launched, ${m.result === 'hit' ? 'inside' : 'outside'}`;
  return `${pc(m.value / f.start - 1)}, ${f.kind === 'floor' ? (m.result === 'hit' ? 'held' : 'broken') : m.result === 'hit' ? 'inside' : 'outside'}`;
}
const soon = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms, null))]).catch(() => null); // a page never waits long for its preview
export async function meta(path, machine, days) {
  const at = (path.replace(/\/+$/, '') || '/'); let m;
  if ((m = /^\/coin\/(0x[0-9a-fA-F]{40})$/.exec(at))) { const c = await soon(hookit.coin(m[1]), 1500); if (c) return { title: `${c.ticker} on Marigraph`, line: `Can ${c.ticker} be sold, what does it cost, and how far may it move in the next hour? Read live from Ink.`, card: `coin/${m[1]}` }; }
  if ((m = /^\/entry\/(\d{1,9})$/.exec(at))) { const e = machine.ledger.get(+m[1]); if (e) { const [t, f] = words(e, machine.ledger), k = e.type === 'mark' ? e : machine.markOf[e.n] != null ? machine.ledger.get(machine.markOf[e.n]) : null; return { title: t, line: typeof f === 'string' ? f : `${outcome(f, k)}. Entry ${e.n.toLocaleString('en-US')} of the public record.`, card: `entry/${e.n}` }; } }
  if ((m = /^\/day\/(\d{4}-\d{2}-\d{2})$/.exec(at)) && days.range().includes(m[1])) { const r = days.read(m[1]); return { title: `Report for ${m[1]}`, line: `${r.written.toLocaleString('en-US')} forecasts written, ${r.marked.toLocaleString('en-US')} marked, misses included.`, card: `day/${m[1]}` }; }
  const key = at.startsWith('/docs/') ? '/docs' : at, p = PAGES[key]; if (!p) return { title: 'Marigraph', line: PAGES['/'][1], card: null };
  return { title: key === '/' ? p[0] : `${p[0].replace('?', '')} on Marigraph`, line: p[1], card: key === '/' ? null : 'page' + key };
}
export function fill(html, m, url, site) {
  const img = m.card ? `${site}/card/${m.card}.png` : `${site}/art/share.png`;
  return html.replace(/<title>.*?<\/title>/, () => `<title>${esc(m.title)}</title>`).replace(/<!--meta-->[\s\S]*?<!--\/meta-->/, () => `<meta name="description" content="${esc(m.line)}"><link rel="canonical" href="${esc(site + url)}"><meta property="og:type" content="website"><meta property="og:site_name" content="Marigraph"><meta property="og:title" content="${esc(m.title)}"><meta property="og:description" content="${esc(m.line)}"><meta property="og:url" content="${esc(site + url)}"><meta property="og:image" content="${esc(img)}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:site" content="@MariGraphdev">`);
}
// The picture behind a preview, or null when there is nothing to draw.
export function card(name, T, machine, days) {
  let m; if ((m = /^page(\/[a-z]+)$/.exec(name)) && PAGES[m[1]]) return C.picture(name, 6 * 3600e3, () => C.pageCard(...PAGES[m[1]]));
  if ((m = /^coin\/(0x[0-9a-fA-F]{40})$/.exec(name))) return C.picture(name.toLowerCase(), 300e3, async () => C.coinCard(await T.strip.run({ coin: m[1], hours: 4 })));
  if ((m = /^entry\/(\d{1,9})$/.exec(name))) { const e = machine.ledger.get(+m[1]); if (!e) return null; const k = e.type === 'mark' ? e : machine.markOf[e.n] != null ? machine.ledger.get(machine.markOf[e.n]) : null, [t, f] = words(e, machine.ledger); return C.picture(`${name}:${k ? 1 : 0}`, 3600e3, () => C.entryCard(C.latin(t) ? t : t.replace(f.name, 'A Hookit coin'), typeof f === 'string' ? f : outcome(f, k), e.n)); }
  if ((m = /^day\/(\d{4}-\d{2}-\d{2})$/.exec(name)) && days.range().includes(m[1])) return C.picture(name, 600e3, () => C.dayCard(days.read(m[1])));
  return null;
}
export function feed(days, site) {
  const item = (d) => { const r = days.read(d), k = r.kinds.map((x) => `${x.name}: ${x.hits} of ${x.n} (${Math.round(100 * x.hits / x.n)}%), target ${Math.round(100 * x.target)}%`).join('. '), w = r.misses[0]; return `<item><title>Report for ${d}</title><link>${site}/day/${d}</link><guid>${site}/day/${d}</guid><pubDate>${new Date((Date.parse(d) / 1000 + 86400) * 1000).toUTCString()}</pubDate><description>${esc(`${r.written} forecasts written, ${r.marked} marked. ${k}.${w ? ` The worst miss was ${w.name}.` : ''}`)}</description></item>`; };
  return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>Marigraph daily reports</title><link>${site}/day</link><atom:link href="${site}/feed.xml" rel="self" type="application/rss+xml"/><description>What was forecast, what held and what missed. One report a day.</description>${days.range().filter((d) => days.read(d).whole).slice(0, 30).map(item).join('')}</channel></rss>`;
}
