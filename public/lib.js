export const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export async function api(path, post) {
  let r; try { r = await fetch('/api/' + path, post ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(post) } : {}); } catch { throw new Error('Marigraph is not reachable. Check your connection and try again.'); }
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'That did not work. Try again in a moment.'); return j;
}
export const pct = (x, d = 1) => x == null || !isFinite(x) ? 'unknown' : (100 * x).toFixed(d) + '%';
export const signed = (x, d = 1) => (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(100 * x).toFixed(d) + '%';
export const int = (n) => Number(n).toLocaleString('en-US');
export function num(x) { // small prices with the zeros counted: 0.0₈783
  x = Number(x); if (!x) return '0'; const a = Math.abs(x);
  if (a >= 1000) return Math.round(x).toLocaleString('en-US'); if (a >= 0.0001) return String(+x.toPrecision(4));
  const e = Math.floor(-Math.log10(a)), d = (a * 10 ** (e + 1)).toPrecision(4).replace('.', '').replace(/0+$/, ''); return '0.0' + String(e).replace(/\d/g, (c) => '₀₁₂₃₄₅₆₇₈₉'[c]) + d;
}
export const usd = (x) => x == null ? 'unknown' : x >= 1e6 ? '$' + (x / 1e6).toFixed(2) + 'M' : x >= 1000 ? '$' + Math.round(x).toLocaleString('en-US') : '$' + (x >= 1 ? x.toFixed(2) : num(x));
export const clock = (t) => new Date(t * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
export const when = (t) => new Date(t * 1000).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
export const span = (s) => s < 60 ? `${Math.max(0, Math.round(s))} seconds` : s < 5400 ? `${Math.round(s / 60)} minutes` : s < 172800 ? `${Math.round(s / 3600)} hours` : `${Math.round(s / 86400)} days`;
export const hz = (h) => h === 86400 ? '24 hours' : h === 3600 ? '1 hour' : `${h / 60} minutes`;
export const EX = 'https://explorer.inkonchain.com/';
export const wait = (t) => `<p class="wait" role="status">${esc(t)}</p>`, oops = (e) => `<p class="note err" role="alert">${esc(e.message || e)}</p>`;
export const coinCell = (c) => `<a class="coin" href="/coin/${esc(c.address)}">${c.image ? `<img src="${esc(c.image)}" alt="" loading="lazy" width="34" height="34">` : '<span class="ph"></span>'}<span><b>${esc(c.symbol)}</b><small>${esc(c.name)}${c.older ? '. <i class="later">Newer copy of a name</i>' : ''}</small></span></a>`;
let tt; export function toast(m) { $('#toast').textContent = m; clearTimeout(tt); tt = setTimeout(() => { $('#toast').textContent = ''; }, 6000); }

const tip = () => $('#tip');
addEventListener('pointermove', (e) => { const t = e.target.closest?.('[data-tip]'); if (!t) { tip().hidden = true; return; } showTip(t.dataset.tip, e.clientX, e.clientY); });
export function showTip(text, x, y) { const n = tip(); n.textContent = text; n.hidden = false; const w = n.offsetWidth, h = n.offsetHeight; n.style.left = Math.max(8, Math.min(innerWidth - w - 8, x + 14)) + 'px'; n.style.top = (y + h + 24 > innerHeight ? y - h - 12 : y + 16) + 'px'; }

// One forecast, call or stamp in plain words, and how it came out.
export const move = (f, v) => signed(v / f.start - 1);
const day2 = (f) => f.kind === 'day2';
export const isOdds = (f) => f.kind === 'trade' || day2(f);
export const says = (e, f) => f && day2(f) ? `${pct(f.chance, 0)} chance that ${f.name} still trades on its second day` : f?.kind === 'launches' ? `${int(f.low)} to ${int(f.high)} coins launch on Hookit within 1 hour` : !f ? `The hash of entry ${int(e.of)} was stamped on Ink in block ${int(e.block)}` : f.type === 'call' ? `${f.up}% that ${f.name} is higher ${hz(f.horizon)} later` : f.kind === 'trade' ? `${pct(f.chance, 0)} chance that ${f.name} trades within ${hz(f.horizon)}` : f.kind === 'floor' ? `${f.name} does not fall more than ${pct(1 - f.low / f.start)} within ${hz(f.horizon)}` : f.kind === 'fee' ? `Ink's base fee stays between ${move(f, f.low)} and ${move(f, f.high)} at block ${int(f.dueBlock)}` : `${f.name} is between ${move(f, f.low)} and ${move(f, f.high)} in ${hz(f.horizon)}`;
export const came = (f, m) => !f ? '' : !m ? 'Still open' : m.result === 'void' ? 'Void' : f.type === 'call' ? `${signed(m.end / m.start - 1)}, ${m.value ? 'higher' : 'not higher'}` : isOdds(f) ? (m.value ? 'It traded' : 'No trade') : f.kind === 'launches' ? `${int(m.value)} launched, ${m.result === 'hit' ? 'inside' : 'outside'}` : f.kind === 'floor' ? `Lowest ${move(f, m.value)}, ${m.result === 'hit' ? 'held' : 'broken'}` : `${move(f, m.value)}, ${m.result === 'hit' ? 'inside' : 'outside'}`;

// The chart strip: a step line for the price, a band for each forecast, a mark for each outcome.
export function strip(el, d, h) {
  const W = Math.max(320, el.clientWidth), H = W < 600 ? 270 : 340, L = 8, R = 58, T = 14, B = 30, end = d.now + h + 120;
  const fs = d.forecasts.filter((f) => f.horizon === h && f.due > d.from), tr = d.trades.filter((t) => t[0] <= d.now);
  if (!tr.length) { el.innerHTML = '<p class="wait">No trades in these hours.</p>'; return; }
  const vals = [...tr.map((t) => t[1]), ...fs.flatMap((f) => [f.low, f.high])], a = Math.log(Math.min(...vals)), b = Math.log(Math.max(...vals)), pad = Math.max((b - a) * .07, .004), lo = a - pad, hi = b + pad;
  const x = (t) => L + (Math.max(t, d.from) - d.from) / (end - d.from) * (W - L - R), y = (p) => T + (hi - Math.log(p)) / (hi - lo) * (H - T - B), n = (v) => v.toFixed(1);
  let g = ''; const last = tr.at(-1)[1], step = [.002, .005, .01, .02, .05, .1, .2, .5, 1, 2, 5].find((s) => (Math.exp(hi) - Math.exp(lo)) / last / s <= 6) || 10;
  for (let k = Math.ceil((Math.exp(lo) / last - 1) / step); k * step + 1 <= Math.exp(hi) / last; k++) { const yy = n(y(last * (1 + k * step))); g += `<line x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}" stroke="#c9dbe1"/><text x="${W - R + 8}" y="${+yy + 4}">${k ? signed(k * step, step < .01 ? 1 : 0) : 'last'}</text>`; }
  const every = (end - d.from) / 3600 > 3 ? 3600 : W < 600 ? 3600 : 1800; for (let t = Math.ceil(d.from / every) * every; t < end - 200; t += every) g += `<line x1="${n(x(t))}" x2="${n(x(t))}" y1="${T}" y2="${H - B}" stroke="#c9dbe1"/><text x="${n(x(t))}" y="${H - 9}" text-anchor="middle">${clock(t)}</text>`;
  let bands = '', marks = '';
  for (const f of fs) {
    const text = `Written ${clock(f.at)} for ${clock(f.due)}\nBand ${signed(f.low / f.start - 1)} to ${signed(f.high / f.start - 1)}\n` + (f.mark ? f.mark.result === 'void' ? 'Could not be marked' : `Came in at ${signed(f.mark.value / f.start - 1)}, ${f.mark.result === 'hit' ? 'inside' : 'outside'}` : 'Still open');
    bands += `<path data-tip="${esc(text)}" d="M${n(x(f.at))} ${n(y(f.start))}L${n(x(f.due))} ${n(y(f.high))}V${n(y(f.low))}Z" fill="#24559f" fill-opacity="${f.mark ? .13 : .26}" stroke="#24559f" stroke-opacity=".45" ${f.mark ? '' : 'stroke-dasharray="4 3"'}/>`;
    if (f.mark && f.mark.result !== 'void') { const X = x(f.due), Y = y(Math.min(Math.exp(hi), Math.max(Math.exp(lo), f.mark.value))); marks += `<g data-tip="${esc(text)}"><circle cx="${n(X)}" cy="${n(Y)}" r="13" fill="transparent"/>` + (f.mark.result === 'hit' ? `<circle cx="${n(X)}" cy="${n(Y)}" r="4.5" fill="#fbfcfa" stroke="#24559f" stroke-width="2.4"/>` : `<rect x="${n(X - 5)}" y="${n(Y - 5)}" width="10" height="10" fill="#c2185b" stroke="#fbfcfa" stroke-width="2"/>`) + '</g>'; }
  }
  let line = `M${n(x(tr[0][0]))} ${n(y(tr[0][1]))}`; for (const [t, p] of tr.slice(1)) line += `H${n(x(t))}V${n(y(p))}`; line += `H${n(x(d.now))}`;
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(d.coin.symbol)} price with ${fs.length} forecasts">${g}${bands}<path d="${line}" fill="none" stroke="#14284b" stroke-width="2" stroke-linejoin="round" pointer-events="none"/><line x1="${n(x(d.now))}" x2="${n(x(d.now))}" y1="${T}" y2="${H - B}" stroke="#14284b"/><text x="${n(x(d.now) + 5)}" y="${T + 10}" style="fill:#14284b">now</text>${marks}</svg>`;
}
export const legend = `<div class="legend"><span><svg viewBox="0 0 22 14"><path d="M1 11h7V4h13" fill="none" stroke="#14284b" stroke-width="2"/></svg>Price</span><span><svg viewBox="0 0 22 14"><path d="M1 7L21 1v12z" fill="#24559f" fill-opacity=".25" stroke="#24559f"/></svg>Forecast band</span><span><svg viewBox="0 0 22 14"><circle cx="11" cy="7" r="4.5" fill="none" stroke="#24559f" stroke-width="2.4"/></svg>Came in inside</span><span><svg viewBox="0 0 22 14"><rect x="6" y="2" width="10" height="10" fill="#c2185b"/></svg>Came in outside</span></div>`;

// Check the whole record here, in this browser, without trusting the server's word for it.
const canon = (v) => Array.isArray(v) ? '[' + v.map(canon).join(',') + ']' : v && typeof v === 'object' ? '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}' : JSON.stringify(v);
export async function fingerprint(e) { const { hash, ...rest } = e; return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canon(rest))))].map((b) => b.toString(16).padStart(2, '0')).join(''); }
export async function verify(onStep, from = 0) {
  let prev = from ? null : '0'.repeat(64), n = from, total = from + 1;
  while (n < total) {
    const p = await api(`record?from=${n}&limit=2000`); total = p.total;
    for (const e of p.entries) { const h = await fingerprint(e); prev ??= e.prev; if (e.n !== n || e.prev !== prev || h !== e.hash) return { ok: false, at: n }; prev = h; n++; }
    onStep?.(n - from, total - from); if (!p.entries.length) break;
  } return { ok: true, n: n - from, head: prev };
}
