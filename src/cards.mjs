// The picture that shows when a link to this site is shared. Drawn here, from the same readings as the page.
import { Worker } from 'node:worker_threads';
const INK = '#14284b', MAG = '#b3175a', BLUE = '#24559f', SOFT = '#4c5d73', GRID = '#c9dbe1', PAPER = '#eef3f2', W = 1200, H = 630;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const latin = (s) => /^[\x20-\x7e\u00a1-\u00ff\u2013-\u2026\u2212]+$/.test(s || ''); // the fonts here know these signs and no others
const S = 'font-family="Ibarra Real Nova"', P = 'font-family="Public Sans Thin"', B = 'font-family="Public Sans Thin SemiBold" font-weight="600"';
export function wrap(text, max) { const out = ['']; for (const w of String(text).split(/\s+/)) { if (out.at(-1) && (out.at(-1) + ' ' + w).length > max) out.push(w); else out[out.length - 1] += (out.at(-1) ? ' ' : '') + w; } return out; }
const signed = (x) => (x > 0 ? '+' : x < 0 ? '\u2212' : '') + Math.abs(100 * x).toFixed(1) + '%';
const frame = (inner, foot) => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="${PAPER}"/><rect width="${W}" height="84" fill="#afc6ce"/><rect x="60" y="20" width="44" height="44" rx="10" fill="${INK}"/><path d="M67 48c5-20 10-20 15 0s9 8 15-7" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round"/><circle cx="84" cy="51" r="4.5" fill="${INK}" stroke="#ff8fb8" stroke-width="3"/><text x="120" y="54" ${S} font-size="36" fill="${INK}">Marigraph</text><text x="1140" y="52" text-anchor="end" ${B} font-size="24" fill="${INK}">marigraph.dev</text>${inner}<text x="60" y="596" ${P} font-size="23" fill="${SOFT}">${esc(foot)}</text></svg>`;
export function pageCard(title, lead) { const t = wrap(title, 25).slice(0, 3); return frame(`${t.map((l, i) => `<text x="60" y="${220 + i * 98}" ${S} font-size="96" letter-spacing="-2" fill="${INK}">${esc(l)}</text>`).join('')}${wrap(lead, 66).slice(0, 3).map((l, i) => `<text x="60" y="${214 + t.length * 98 + i * 44}" ${P} font-size="31" fill="${SOFT}">${esc(l)}</text>`).join('')}`, 'Forecasts for Hookit coins on Ink. Written first, marked after.'); }
export function coinCard(d) { // d is what the strip tool returns
  const name = latin(d.coin.symbol) ? d.coin.symbol : 'A Hookit coin', fs_ = d.forecasts.filter((f) => f.horizon === 3600 && f.due > d.from), tr = d.trades.filter((t) => t[0] <= d.now && t[1] > 0), open = fs_.filter((f) => !f.mark).at(-1), X0 = 60, X1 = 1080, Y0 = 232, Y1 = 540, end = d.now + 3700; let g = '';
  if (tr.length) {
    const v = [...tr.map((t) => t[1]), ...fs_.flatMap((f) => [f.low, f.high])], lo = Math.log(Math.min(...v)) - .01, hi = Math.log(Math.max(...v)) + .01, x = (t) => (X0 + (Math.max(t, d.from) - d.from) / (end - d.from) * (X1 - X0)).toFixed(1), y = (p) => (Y0 + (hi - Math.log(p)) / (hi - lo) * (Y1 - Y0)).toFixed(1);
    g += `<rect x="${X0}" y="${Y0 - 14}" width="${X1 - X0}" height="${Y1 - Y0 + 28}" fill="#fbfcfa" stroke="${GRID}"/>`; for (let i = 1; i < 8; i++) g += `<path d="M${X0 + i * (X1 - X0) / 8} ${Y0 - 14}V${Y1 + 14}" stroke="${GRID}"/>`;
    for (const f of fs_) g += `<path d="M${x(f.at)} ${y(f.start)}L${x(f.due)} ${y(f.high)}V${y(f.low)}Z" fill="${BLUE}" fill-opacity="${f.mark ? .1 : .24}" stroke="${BLUE}" stroke-opacity=".4"/>`;
    let l = `M${x(tr[0][0])} ${y(tr[0][1])}`; for (const [t, p] of tr.slice(1)) l += `H${x(t)}V${y(p)}`; g += `<path d="${l}H${x(d.now)}" fill="none" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>`;
    for (const f of fs_) if (f.mark && f.mark.result !== 'void' && f.mark.value > 0) g += f.mark.result === 'hit' ? `<circle cx="${x(f.due)}" cy="${y(f.mark.value)}" r="7" fill="#fbfcfa" stroke="${BLUE}" stroke-width="4"/>` : `<rect x="${x(f.due) - 7}" y="${y(f.mark.value) - 7}" width="14" height="14" fill="${MAG}"/>`;
    if (open) g += `<text x="${X1 + 12}" y="${+y(open.high) + 9}" ${B} font-size="26" fill="${INK}">${signed(open.high / open.start - 1)}</text><text x="${X1 + 12}" y="${+y(open.low) + 9}" ${B} font-size="26" fill="${INK}">${signed(open.low / open.start - 1)}</text>`;
  } else g = `<text x="60" y="380" ${P} font-size="34" fill="${SOFT}">No trades in the last hours.</text>`;
  const time = (t) => new Date(t * 1000).toISOString().slice(11, 16); return frame(`<text x="60" y="186" ${S} font-size="84" letter-spacing="-2" fill="${INK}">${esc(name.slice(0, 24))}</text>${g}`, open ? `Band for one hour, written at ${time(open.at)} UTC. It aims to hold 8 times in 10.` : 'Read from Ink and Hookit. No forecast is open for this coin.');
}
export function entryCard(text, result, n) { const t = wrap(text, 34).slice(0, 4), good = /inside|held/.test(result), bad = /outside|broken/.test(result); return frame(`${t.map((l, i) => `<text x="60" y="${190 + i * 78}" ${S} font-size="72" letter-spacing="-1" fill="${INK}">${esc(l)}</text>`).join('')}<text x="60" y="${200 + t.length * 78}" ${S} font-style="italic" font-size="66" fill="${bad ? MAG : good ? BLUE : SOFT}">${esc(result)}</text>`, `Entry ${Number(n).toLocaleString('en-US')} in the public record. Written before the outcome, marked after.`); }
export function dayCard(r) {
  const d = new Date(r.date + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
  return frame(`<text x="60" y="186" ${S} font-size="80" letter-spacing="-2" fill="${INK}">${d}${r.whole ? '' : ', so far'}</text>${r.kinds.slice(0, 5).map((k, i) => { const y = 256 + i * 66, x = 540, w = 400, q = k.hits / k.n; return `<text x="60" y="${y + 10}" ${P} font-size="29" fill="${INK}">${esc(k.name)}</text><path d="M${x} ${y}h${w}" stroke="${GRID}" stroke-width="6"/><path d="M${x + w * k.target} ${y - 20}v40" stroke="${INK}" stroke-width="3"/><circle cx="${x + w * q}" cy="${y}" r="12" fill="${Math.abs(q - k.target) < .05 ? BLUE : MAG}"/><text x="1140" y="${y + 10}" text-anchor="end" ${B} font-size="29" fill="${INK}">${(100 * q).toFixed(0)}% of ${k.n}</text>`; }).join('')}`, `${r.written.toLocaleString('en-US')} forecasts written, ${r.marked.toLocaleString('en-US')} marked. The line is the target.`);
}
// Drawing needs a lot of memory for a moment, so it happens in a helper that is closed again after half a minute without work.
let helper, idle, id = 0; const waiting = new Map();
function draw(svg) {
  if (!helper) {
    helper = new Worker(new URL('./draw.mjs', import.meta.url)); const w = helper, fail = (e) => { if (helper === w) helper = null; for (const x of waiting.values()) if (x.w === w) x.no(e); };
    w.on('message', ({ id, png, error }) => { const x = waiting.get(id); waiting.delete(id); if (error) x?.no(new Error(error)); else x?.yes(Buffer.from(png)); if (!waiting.size) { clearTimeout(idle); idle = setTimeout(() => { if (!waiting.size && helper === w) { helper = null; w.terminate(); } }, 30e3); idle.unref(); } });
    w.on('error', fail); w.on('exit', () => fail(new Error('the drawing helper stopped'))); w.unref();
  }
  clearTimeout(idle); return new Promise((yes, no) => { const n = ++id; waiting.set(n, { yes, no, w: helper }); helper.postMessage({ id: n, svg }); });
}
const kept = new Map();
export function picture(key, ttl, make) {
  const old = kept.get(key); if (old && Date.now() - old.at < ttl) return old.p;
  const p = Promise.resolve().then(make).then(draw); kept.delete(key); kept.set(key, { at: Date.now(), p }); p.catch(() => kept.delete(key)); if (kept.size > 60) kept.delete(kept.keys().next().value); return p;
}
