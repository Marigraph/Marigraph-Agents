// Hookit's public API, cached so a busy page never turns into a busy upstream.
import { UserError } from './ink.mjs';
export const HOOKIT = 'https://www.hookit.fun';
const cache = new Map();
// Answers nobody can use any more are let go, so memory does not fill with old trade lists.
setInterval(() => { const t = Date.now(); for (const [k, e] of cache) if (t - e.at > Math.max(60e3, e.ttl)) cache.delete(k); }, 30e3).unref();
async function get(path, ttl) {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < ttl) return hit.p;
  // Hookit sometimes hangs. A second, fresh request usually answers at once.
  const once = (ms) => fetch(HOOKIT + path, { signal: AbortSignal.timeout(ms), headers: { 'user-agent': 'marigraph' } }).then(async (r) => {
    if (r.status === 404) throw new UserError('Hookit does not know this coin.', 404);
    if (!r.ok) throw new Error(`Hookit answered ${r.status} for ${path.split('?')[0]}`);
    return r.json();
  });
  const p = once(5000).catch((e) => { if (e instanceof UserError) throw e; return new Promise((r) => setTimeout(r, 700)).then(() => once(9000)); });
  const e = { at: Date.now(), ttl, p };
  cache.set(path, e);
  if (cache.size > 400) for (const k of cache.keys()) { cache.delete(k); if (cache.size <= 300) break; }
  p.catch(() => { if (cache.get(path) === e) cache.delete(path); });
  return p;
}
// Lists may be a little old during a hiccup. Trades never are: a forecast must not be marked with old data.
const last = {};
async function orLast(path, ttl) {
  const fresh = get(path, ttl).then((v) => { last[path] = { v, at: Date.now() }; return v; });
  // A list younger than ten minutes answers at once while the new one loads.
  if (last[path] && Date.now() - last[path].at < 600e3) { fresh.catch(() => {}); return last[path].v; }
  try { return await fresh; } catch (e) { if (last[path]) return last[path].v; throw e; }
}
export const launches = () => orLast('/api/launches', 60e3);
export const launchesNow = () => get('/api/launches', 0); // for marking a count: never an old copy
export async function coin(address) {
  const a = address.toLowerCase();
  const p = (await launches()).pools.find((x) => x.contractAddress?.toLowerCase() === a);
  if (p) return p;
  return (await get(`/api/launches/${address}`, 30e3)).pool; // brand new coins
}
const T = '/api/indexer/v1/tokens/';
export const stats = (a) => get(T + a, 20e3);
export const trades = async (a, limit = 200, offset = 0, ttl = 15e3) => (await get(`${T}${a}/trades?limit=${limit}&offset=${offset}`, ttl)).trades;
export const holders = async (a) => (await get(`${T}${a}/holders`, 60e3)).holders;
export const candles = async (a, interval = '5m') => (await get(`${T}${a}/candles?interval=${interval}&limit=300`, 30e3)).candles;
export const catalog = () => orLast('/api/agents/catalog', 600e3);
export async function prepareLaunch(body) {
  // Preparing only builds an unsigned transaction, so asking again is safe. When Hookit is busy it
  // answers with a waiting page that asks to come back in 4 seconds instead of JSON.
  let j = null, status = 0;
  for (const ms of [12000, 15000, 15000]) {
    try {
      const r = await fetch(`${HOOKIT}/api/agents/prepare-launch`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) });
      status = r.status; j = await r.json(); break;
    } catch { j = null; await new Promise((r) => setTimeout(r, 4000)); }
  }
  if (!j) throw new UserError('Hookit is busy and did not answer. Nothing was prepared. Try again in a minute.', 504);
  if (!j.tx) throw new UserError(String((typeof j.error === 'string' && j.error) || j.error?.message || j.message || 'Hookit did not accept this launch and gave no reason.').slice(0, 300), status === 429 ? 429 : 422);
  return j;
}
export function picture(u) {
  const m = /(?:ipfs:\/\/|\/ipfs\/)(?:ipfs\/)?([A-Za-z0-9]{40,})/.exec(u || '');
  return m ? `${HOOKIT}/api/ipfs/thumb/512/${m[1]}.webp` : null;
}
