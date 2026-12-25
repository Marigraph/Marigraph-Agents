// Calls every live endpoint of a running server at the same time. Nothing is signed or sent.
import { check } from '../src/ledger.mjs';
const B = process.env.URL || 'http://localhost:4321', HKT = '0xcf010BA185Fd6ee6027b141e2C32614D673f8258', INKGENT = '0x18DC375b4B28391A8edca133Ae973447637462F8', W = '0x30d9b09f5d685cddbf0efda49bd9e59f6b438224';
const get = async (p, o) => { const r = await fetch(B + p, { signal: AbortSignal.timeout(45000), ...o }); return { s: r.status, j: await r.json() }; };
const post = (p, b) => get(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const T = {
  health: async () => { const r = await get('/healthz'); return [r.s === 200 && r.j.ok, `${r.j.entries} entries`]; },
  forecasts: async () => { const r = await get('/api/forecasts'); return [r.j.open.length > 0, `${r.j.open.length} open`]; },
  record: async () => { const { j } = await get('/api/record?limit=2000'); const c = check(j.entries); return [c.ok, `${c.count} checked`]; },
  'record before outcome': async () => { const { j } = await get('/api/record?limit=2000'); const m = j.entries.filter((e) => e.type === 'mark'); return [m.every((e) => { const f = j.entries[e.of]; return f.n < e.n && f.at < f.due && f.due < e.at; }), `${m.length} marks`]; },
  strip: async () => { const r = await get(`/api/strip?coin=${INKGENT}&hours=5`); return [r.j.trades.length > 0, `${r.j.trades.length} trades`]; },
  coins: async () => { const r = await get('/api/coins?q=HKT'); return [r.j.coins[0].address === HKT, `${r.j.total} coins`]; },
  coin: async () => { const r = await get('/api/coin?address=' + INKGENT); return [r.j.roundTrip.ok && r.j.facts.length >= 5, `keeps ${(100 * r.j.roundTrip.kept).toFixed(1)}% on a round trip`]; },
  'coin on a stock pair': async () => { const r = await get('/api/coin?address=0x2478725Cd920133Ab3D52c81C3143a4353877c68'); return [r.j.facts.length >= 4 && r.j.roundTrip.ok !== null, r.j.facts[0].title]; },
  'quote buy': async () => { const r = await get(`/api/quote?token=${HKT}&side=buy&amount=0.01`); return [Number(r.j.receives) > 0 && !r.j.tx, `cost ${(100 * r.j.cost).toFixed(1)}%`]; },
  'quote sell with a wallet': async () => { const r = await get(`/api/quote?token=${INKGENT}&side=sell&amount=1000&wallet=${W}`); return [r.j.tx?.to === '0x163e77A0Ac77dC88c918527038feac6E8AEB80E8' && r.j.tx.value === '0' && r.j.amountWei === '1000000000000000000000', r.j.approve ? 'approval prepared' : 'no approval needed']; },
  wallet: async () => { const r = await get('/api/wallet?address=' + W); return [r.j.priced > 0 && r.j.exitUsd > 0, `shown $${r.j.shownUsd.toFixed(2)}, sold $${r.j.exitUsd.toFixed(2)}`]; },
  odds: async () => { const r = await get('/api/odds?pair=ETH&tax=3&hooks=holderAirdrop'); return [r.j.steps.length === 4 && r.j.steps[3].n <= r.j.steps[0].n, r.j.steps.map((s) => s.n).join(' > ')]; },
  options: async () => { const r = await get('/api/options'); return [r.j.presets.length > 3 && r.j.pairs.length > 5, `${r.j.presets.length} presets, ${r.j.pairs.length} pairs`]; },
  ask: async () => { const q = ['is $HKT safe', 'how often are you right', 'busiest coins', 'do launches survive', 'gas fee', 'harga HKT naik jam depan?', 'asdf qwer', W]; const a = await Promise.all(q.map((x) => get('/api/ask?q=' + encodeURIComponent(x)))); return [a.every((x) => x.s === 200 && x.j.answer), '\n' + a.map((x, i) => `      ${q[i]} -> ${x.j.answer}`).join('\n')]; },
  mcp: async () => { const r = await post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'quote', arguments: { token: HKT, side: 'buy', amount: '0.01' } } }); return [JSON.parse(r.j.result.content[0].text).side === 'buy', '']; },
  'launch, prepared only': async () => { if (!process.env.LAUNCH) return [true, 'skipped, set LAUNCH=1 to run (Hookit allows 50 an hour)']; const r = await post('/api/launch', { name: 'Smoke test', symbol: 'SMOKE', image: 'https://www.hookit.fun/brand/hookit-owl-favicon.png', pair: 'eth', preset: 'clean' }); return [r.j.tx?.value === '500000000000000', r.j.error || 'unsigned transaction']; },
  'bad input is refused in plain words': async () => { const a = await Promise.all([get('/api/coin?address=0x12'), get(`/api/quote?token=${HKT}&side=buy&amount=-1`), get(`/api/quote?token=${HKT}&side=steal&amount=1`), post('/api/launch', { name: '' }), post('/api/stamp', { tx: '0x1' }), get('/api/coin'), post('/api/stamp', { tx: '0x' + 'ab'.repeat(32) })]); return [a.every((x) => x.s >= 400 && x.s < 500 && x.j.error), a.map((x) => x.s).join(' ')]; },
  'files outside public are not served': async () => { const r = await fetch(B + '/..%2f..%2fpackage.json'), t = await r.text(); return [!t.includes('"viem"'), r.status]; },
};
const t0 = Date.now(); let bad = 0;
await Promise.all(Object.entries(T).map(async ([n, f]) => { let ok, note; try { [ok, note] = await f(); } catch (e) { ok = false; note = e.message; } if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${n}  ${note}`); }));
console.log(`${Object.keys(T).length - bad} of ${Object.keys(T).length} passed in ${((Date.now() - t0) / 1000).toFixed(1)}s`); process.exit(bad ? 1 : 0);
