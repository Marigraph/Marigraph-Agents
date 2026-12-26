// Limits for an agent: a transaction is rehearsed on Ink, then every limit is held against what really happened.
import { checkTx } from './check.mjs';
import { trustBoard } from './trust.mjs';
import { UserError, addr } from './ink.mjs';
const KEYS = { maxEth: 'ETH that may leave', contracts: 'Contracts it may use', spend: 'Coins that may leave', receive: 'What has to arrive', approvals: 'Approvals left behind', minTrust: 'Price trust of what arrives' };
const low = (x) => x.toLowerCase(), num = (x) => Number(x).toLocaleString('en-US', { maximumFractionDigits: 8 }), list = (v, what) => { if (!Array.isArray(v) || !v.length || v.length > 20) throw new UserError(`${what} has to be a list of 1 to 20 addresses.`); return v; };
export function readRules(r) {
  if (!r || typeof r !== 'object' || Array.isArray(r) || !Object.keys(r).length) throw new UserError('Give at least one limit in "rules".');
  // A misspelled limit must never be passed over in silence.
  for (const k of Object.keys(r)) if (!Object.hasOwn(KEYS, k)) throw new UserError(`There is no limit called "${k.slice(0, 30)}". Use ${Object.keys(KEYS).join(', ')}.`);
  const o = {}, amount = (x, what) => { const n = Number(x); if (x === '' || x == null || typeof x === 'boolean' || !Number.isFinite(n) || n < 0) throw new UserError(`${what} has to be a number, zero or more.`); return n; };
  if ('maxEth' in r) o.maxEth = amount(r.maxEth, 'maxEth');
  if ('contracts' in r) o.contracts = list(r.contracts, 'contracts').map((a) => addr(a, 'contract address'));
  if ('spend' in r) o.spend = list(r.spend, 'spend').map((a) => /^eth$/i.test(a) ? 'ETH' : addr(a, 'coin address in spend'));
  if ('receive' in r) { const x = r.receive; if (!x || typeof x !== 'object') throw new UserError('receive needs a token and the least amount, such as {"token":"0x…","least":100}.'); o.receive = { token: /^eth$/i.test(x.token) ? 'ETH' : addr(x.token, 'coin address in receive'), least: amount(x.least, 'receive.least') }; }
  if ('approvals' in r) { if (!['none', 'exact', 'any'].includes(r.approvals)) throw new UserError('approvals has to be "none", "exact" or "any".'); o.approvals = r.approvals; }
  if ('minTrust' in r) { o.minTrust = amount(r.minTrust, 'minTrust'); if (o.minTrust > 10) throw new UserError('minTrust goes from 0 to 10.'); }
  return o;
}
// `fx` is what the rehearsal found, `calls` where each transaction goes, `trust` the marks of the coins that arrive. No network in here.
export function judge(rules, fx, calls, trust = new Map()) {
  const lines = [], line = (rule, pass, text) => lines.push({ rule, name: KEYS[rule] ?? 'It goes through', pass, text }), is = (x) => x.token ? low(x.token) : 'eth', name = (x) => x.symbol || x.token || 'something';
  line('works', fx.ok, fx.ok ? 'The rehearsal went through.' : fx.why || 'The rehearsal failed.');
  if ('maxEth' in rules) { const n = fx.out.filter((x) => !x.token && !x.nft).reduce((s, x) => s + Number(x.amount), 0); line('maxEth', n <= rules.maxEth, `${num(n)} ETH would leave, ${num(rules.maxEth)} is allowed. The network fee comes on top.`); }
  const spend = rules.spend && new Set(rules.spend.map(low));
  if (rules.contracts) { const ok = new Set(rules.contracts.map(low)), bad = calls.filter((c, i) => !ok.has(low(c.to)) && !(i < calls.length - 1 && spend?.has(low(c.to)) && /^0x095ea7b3/i.test(c.data || ''))); line('contracts', !bad.length, bad.length ? `It goes to ${bad[0].to}, which is not on the list.` : 'It goes only where you allow.'); }
  if (spend) { const bad = fx.out.filter((x) => x.nft || !spend.has(is(x))); line('spend', !bad.length, bad.length ? `${bad.map(name).join(', ')} would leave, which is not on the list.` : 'Nothing else would leave.'); }
  if (rules.receive) { const t = low(rules.receive.token), got = fx.in.filter((x) => !x.nft && is(x) === t).reduce((s, x) => s + Number(x.amount), 0); line('receive', got >= rules.receive.least && got > 0, `${num(got)} would arrive, at least ${num(rules.receive.least)} is wanted.`); }
  if (rules.approvals && rules.approvals !== 'any') { const live = fx.approvals.filter((a) => a.raw !== '0'), bad = rules.approvals === 'none' ? live : live.filter((a) => a.unlimited || a.all || !a.contract); line('approvals', !bad.length, bad.length ? `${bad[0].spenderName || bad[0].spender} would keep access to your ${name(bad[0])}${bad[0].unlimited || bad[0].all ? ', without a limit' : ''}.` : rules.approvals === 'none' ? 'No approval stays behind.' : 'No unlimited approval, and none to a plain wallet.'); }
  if ('minTrust' in rules) { const coins = fx.in.filter((x) => x.token), bad = coins.filter((x) => !((trust.get(low(x.token)) ?? -1) >= rules.minTrust)); line('minTrust', !bad.length, !coins.length ? 'No coin arrives.' : bad.length ? trust.has(low(bad[0].token)) ? `${name(bad[0])} has a price trust of ${trust.get(low(bad[0].token))}, ${rules.minTrust} is wanted.` : `${name(bad[0])} is not on Hookit, so it has no price trust.` : `Every coin that arrives has ${rules.minTrust} or more.`); }
  return { allow: lines.every((l) => l.pass), lines, unlimited: Object.keys(KEYS).filter((k) => !(k in rules)).map((k) => ({ rule: k, name: KEYS[k] })) };
}
export async function guard(x) {
  const rules = readRules(x.rules), fx = await checkTx(x), calls = [...(Array.isArray(x.before) ? x.before : []), x].map((c) => ({ to: addr(c.to), data: String(c.data || '0x') })), trust = new Map();
  if ('minTrust' in rules) await Promise.all(fx.in.filter((i) => i.token).map(async (i) => { try { trust.set(low(i.token), (await trustBoard({ coin: i.token })).level); } catch (e) { if (!(e instanceof UserError)) throw e; } }));
  return { ...judge(rules, fx, calls, trust), rules, out: fx.out, in: fx.in, approvals: fx.approvals, notes: fx.notes, block: fx.block ?? null, readAt: fx.readAt };
}
