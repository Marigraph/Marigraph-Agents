// What a transaction would do, before anyone signs it. Ink runs it and throws the result away.
import { decodeAbiParameters, decodeErrorResult, formatUnits, parseAbi, getAddress } from 'viem';
import { client, erc20, addr, UserError, ROUTER } from './ink.mjs';
import * as hookit from './hookit.mjs';
export const PERMIT2 = '0x000000000022D473030F116dDEE9F6B43aC78BA3';
const KNOWN = { [ROUTER.toLowerCase()]: "Hookit's router", [PERMIT2.toLowerCase()]: 'Permit2', '0x4200000000000000000000000000000000000006': 'Wrapped ETH' };
const MULTICALL = '0xcA11bde05977b3631167028862bE2a173976CA11', ETH = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee', HUGE = 2n ** 159n;
const TOPIC = {
  transfer: '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef', approval: '0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925',
  all: '0x17307eab39ab6107e8899845ad3d59bd9653f200f220920489ca2b5937696c31', one: '0xc3d58168c5ae7397731d063d5bbf3d657854427343f4c083240f7aacaa2d0f62',
  many: '0x4a39dc06d4c0dbc64b70af90fd698a233a518aa5d07e595d983b8c0526c8f7fb', permit2: '0xda9fa7c1b00402c17d0161b249b1ab8bbec047c5a52207b9c112deffd817036b',
};
const at = (t) => getAddress('0x' + t.slice(26));
const meta = parseAbi(['function symbol() view returns (string)', 'function decimals() view returns (uint8)']);
async function names(tokens) {
  if (!tokens.length) return new Map();
  const r = await client.multicall({ multicallAddress: MULTICALL, contracts: tokens.flatMap((address) => ['symbol', 'decimals'].map((functionName) => ({ address, abi: meta, functionName }))) });
  return new Map(tokens.map((t, i) => [t, { symbol: r[2 * i].status === 'success' ? String(r[2 * i].result).slice(0, 24) : null, decimals: r[2 * i + 1].status === 'success' ? Number(r[2 * i + 1].result) : null }]));
}
// Reads the logs of a simulated call from one wallet's side.
export function effects(logs, me) {
  const w = me.toLowerCase(), move = new Map(), nfts = [], ok = new Map();
  const add = (t, n) => move.set(t, (move.get(t) ?? 0n) + n);
  for (const l of logs) {
    const [t0, t1, t2, t3] = l.topics, token = l.address.toLowerCase(); if (!t0) continue;
    if (t0 === TOPIC.transfer && t2) {
      const a = at(t1).toLowerCase() === w, b = at(t2).toLowerCase() === w; if (!a && !b) continue;
      if (t3) { nfts.push({ token, id: BigInt(t3).toString(), way: a ? 'out' : 'in' }); continue; }
      if (l.data === '0x') continue; const n = BigInt(l.data); if (a) add(token, -n); if (b) add(token, n);
    } else if ((t0 === TOPIC.one || t0 === TOPIC.many) && t3) {
      const a = at(t2).toLowerCase() === w, b = at(t3).toLowerCase() === w; if (a === b) continue;
      const ids = t0 === TOPIC.one ? [decodeAbiParameters([{ type: 'uint256' }, { type: 'uint256' }], l.data)[0]] : decodeAbiParameters([{ type: 'uint256[]' }, { type: 'uint256[]' }], l.data)[0];
      for (const id of ids) nfts.push({ token, id: id.toString(), way: a ? 'out' : 'in' });
    } else if (t0 === TOPIC.approval && t2 && at(t1).toLowerCase() === w) ok.set(token + t2, { token, spender: at(t2), amount: t3 ? 1n : BigInt(l.data), ...(t3 && { nft: BigInt(t3).toString() }) });
    else if (t0 === TOPIC.all && t2 && at(t1).toLowerCase() === w) ok.set(token + t2 + 'all', { token, spender: at(t2), amount: BigInt(l.data) ? HUGE * 2n : 0n, all: true });
    else if (t0 === TOPIC.permit2 && t3 && at(t1).toLowerCase() === w) { const [n, until] = decodeAbiParameters([{ type: 'uint160' }, { type: 'uint48' }], l.data); ok.set('p2' + t2 + t3, { token: at(t2).toLowerCase(), spender: at(t3), amount: n, until: Number(until), via: 'Permit2' }); }
  }
  return { move: [...move].filter(([, n]) => n !== 0n), nfts, approvals: [...ok.values()] };
}
const wei = (v) => { try { const n = BigInt(v || 0); if (n >= 0n && n < 2n ** 128n) return n; } catch { /* falls through */ } throw new UserError('The value has to be a whole number of wei, or a hex number.'); };
const call = (x, from) => {
  const data = String(x.data || '0x').trim(); if (!/^0x([0-9a-fA-F]{2})*$/.test(data)) throw new UserError('The data has to be hex that starts with 0x.');
  return { from, to: addr(x.to, 'receiving address'), value: '0x' + wei(x.value).toString(16), data };
};
export async function checkTx(x) {
  const from = addr(x.from, 'wallet address'), before = Array.isArray(x.before) ? x.before : []; if (before.length > 4) throw new UserError('Up to four earlier transactions can be checked together.');
  const calls = [...before, x].map((c) => call(c, from)), last = calls.at(-1); let r;
  try { r = await client.request({ method: 'eth_simulateV1', params: [{ blockStateCalls: [{ calls }], traceTransfers: true, validation: false }, 'latest'] }); }
  catch (e) { if (/insufficient (funds|balance)/i.test(e.message + (e.details || ''))) return { ok: false, from, to: last.to, why: 'This wallet does not have enough ETH for it.', out: [], in: [], approvals: [], notes: [{ level: 'bad', title: 'It would fail', text: 'This wallet does not have enough ETH for it.' }], readAt: Math.floor(Date.now() / 1000) }; throw e; }
  const done = r[0].calls, bad = done.find((c) => c.status !== '0x1'), notes = []; const note = (level, title, text) => notes.push({ level, title, text });
  const [code] = await Promise.all([client.getCode({ address: last.to })]);
  let why = null;
  if (bad) { why = 'The contract refused it and gave no reason.'; try { const d = decodeErrorResult({ abi: parseAbi(['error Error(string)']), data: bad.returnData }); why = `The contract refused it: ${String(d.args[0]).slice(0, 160)}`; } catch { if (/insufficient/i.test(bad.error?.message || '')) why = 'This wallet does not have enough ETH for it.'; } note('bad', 'It would fail', why + ' You would still pay the network fee.'); }
  const fx = effects(bad ? [] : done.flatMap((c) => c.logs || []), from), tokens = [...new Set([...fx.move.map((m) => m[0]), ...fx.approvals.map((a) => a.token), ...fx.nfts.map((n) => n.token)])].filter((t) => t !== ETH).slice(0, 40);
  const spenders = [...new Set(fx.approvals.map((a) => a.spender))].slice(0, 10), [m, codes] = await Promise.all([names(tokens), Promise.all(spenders.map((s) => client.getCode({ address: s })))]);
  const name = (t) => t === ETH ? { symbol: 'ETH', decimals: 18 } : m.get(t) ?? { symbol: null, decimals: null };
  const row = (t, n) => { const k = name(t); return { token: t === ETH ? null : getAddress(t), symbol: k.symbol, amount: k.decimals == null ? n.toString() : formatUnits(n, k.decimals), raw: n.toString() }; };
  const out = [...fx.move.filter(([, n]) => n < 0n).map(([t, n]) => row(t, -n)), ...fx.nfts.filter((n) => n.way === 'out').map((n) => ({ token: getAddress(n.token), symbol: name(n.token).symbol, nft: n.id }))];
  const into = [...fx.move.filter(([, n]) => n > 0n).map(([t, n]) => row(t, n)), ...fx.nfts.filter((n) => n.way === 'in').map((n) => ({ token: getAddress(n.token), symbol: name(n.token).symbol, nft: n.id }))];
  const approvals = fx.approvals.map((a) => ({ ...row(a.token, a.amount), spender: a.spender, spenderName: KNOWN[a.spender.toLowerCase()] ?? null, unlimited: a.amount >= HUGE, contract: !!codes[spenders.indexOf(a.spender)], ...(a.all && { all: true }), ...(a.nft && { nft: a.nft }), ...(a.until && { until: a.until }), ...(a.via && { via: a.via }) }));
  for (const a of approvals) {
    const who = a.spenderName || a.spender, what = a.symbol || 'this token'; if (a.raw === '0') { note('good', `${who} loses its access to your ${what}`, 'This takes back an approval.'); continue; }
    if (!a.contract) note('bad', `A plain wallet gets access to your ${what}`, `${a.spender} is not a contract. Real apps almost never ask for this, and thieves often do.`);
    if (a.unlimited || a.all) note(a.spenderName ? 'warn' : 'bad', `${who} may take all of your ${what}, at any time`, 'The approval has no limit and stays until you take it back.'); else note('warn', `${who} may take up to ${a.nft ? 'one piece' : Number(a.amount).toLocaleString('en-US', { maximumFractionDigits: 6 })} ${what}`, 'The approval stays until it is used up or taken back.');
  }
  if (!bad) {
    if (last.data !== '0x' && !code) note('warn', 'The receiver is not a contract', 'It carries instructions, but there is nothing at that address to follow them.');
    if (out.length && !into.length) note('warn', 'Something leaves and nothing arrives', 'That is normal when you send a gift or a payment, and wrong when you expect a trade.');
    if (!out.length && !into.length && !approvals.length) note('unknown', 'Nothing of yours moves', 'No coin, ETH or approval of this wallet changes.');
    if (!notes.length) note('good', 'It goes through', 'What leaves and what arrives is listed here, and no approval stays behind.');
  }
  return { ok: !bad, from, to: last.to, toName: KNOWN[last.to.toLowerCase()] ?? null, why, gas: done.reduce((s, c) => s + Number(c.gasUsed), 0), out, in: into, approvals, notes, block: Number(r[0].number), readAt: Math.floor(Date.now() / 1000) };
}
// Approvals a wallet still has open on Hookit coins, to the two contracts that trade them.
export async function allowances(address) {
  const w = addr(address, 'wallet address'), { pools } = await hookit.launches(), by = new Map();
  for (const p of pools) { if (p.contractAddress) by.set(p.contractAddress.toLowerCase(), { symbol: p.ticker, coin: true }); if (p.quoteAddress && BigInt(p.quoteAddress)) { const q = p.quoteAddress.toLowerCase(); if (!by.has(q)) by.set(q, { symbol: p.quoteAsset }); } }
  const list = [...by.keys()], asks = list.flatMap((t) => [ROUTER, PERMIT2].map((s) => [t, s])), chunks = []; for (let i = 0; i < asks.length; i += 500) chunks.push(asks.slice(i, i + 500));
  const got = []; for (let i = 0; i < chunks.length; i += 4) got.push(...await Promise.all(chunks.slice(i, i + 4).map((c) => client.multicall({ multicallAddress: MULTICALL, batchSize: 0, contracts: c.map(([address, s]) => ({ address, abi: erc20, functionName: 'allowance', args: [w, s] })) }))));
  const open = got.flat().map((r, i) => [asks[i], r.status === 'success' ? r.result : 0n]).filter(([, n]) => n > 0n), tokens = [...new Set(open.map(([[t]]) => t))];
  const [m, bal] = await Promise.all([names(tokens), tokens.length ? client.multicall({ multicallAddress: MULTICALL, contracts: tokens.map((address) => ({ address, abi: erc20, functionName: 'balanceOf', args: [w] })) }) : []]);
  const rows = open.map(([[t, s], n]) => { const d = m.get(t)?.decimals ?? 18, b = bal[tokens.indexOf(t)]; return { token: getAddress(t), symbol: by.get(t).symbol, coin: !!by.get(t).coin, spender: s, spenderName: KNOWN[s.toLowerCase()], unlimited: n >= HUGE, amount: formatUnits(n, d), balance: b?.status === 'success' ? formatUnits(b.result, d) : null }; });
  return { wallet: w, checked: list.length, rows, readAt: Math.floor(Date.now() / 1000) };
}
