// Everything that touches Ink itself: reads, quotes through Hookit's router, unsigned transactions.
import { createPublicClient, http, fallback, parseAbi, encodeFunctionData, zeroAddress, maxUint256, isAddress, getAddress } from 'viem';

export const CHAIN_ID = 57073;
export const RPCS = (process.env.INK_RPC || 'https://rpc-gel.inkonchain.com,https://rpc-qnd.inkonchain.com,https://ink.drpc.org').split(',');
export const client = createPublicClient({
  transport: fallback(RPCS.map((u) => http(u, { batch: { batchSize: 40, wait: 10 }, timeout: 9000, retryCount: 1 }))),
});
export const ROUTER = '0x163e77A0Ac77dC88c918527038feac6E8AEB80E8';
const ROUTE_CONFIG = '0x91940d00a0da1DC5c4841C5884943f7a4251C728';
const WETH = '0x4200000000000000000000000000000000000006';
export const NOBODY = '0x000000000000000000000000000000000000dEaD';

const factoryAbi = parseAbi([
  'struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }',
  'function tokenLaunchId(address token) view returns (uint256)',
  'function poolKeyOfMarket(uint256 launchId, uint256 marketIndex) view returns (PoolKey)',
]);
const routerAbi = parseAbi([
  'struct Hop { address factory; uint256 id; uint8 market; uint160 sqrtPriceLimitX96; }',
  'function quoteExactIn(address currencyIn, address currencyOut, uint256 amountIn, Hop[] hops, address hint, uint256 deadline) returns (uint256 amountOut)',
  'function swapExactIn(address currencyIn, address currencyOut, uint256 amountIn, uint256 minOut, Hop[] hops, address recipient, address hint, uint256 deadline) payable returns (uint256 amountOut)',
]);
const bridgeAbi = parseAbi([
  'struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }',
  'struct Bridge { address manager; PoolKey key; bool passHint; bool enabled; }',
  'function allBridges() view returns (Bridge[])',
]);
export const erc20 = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address,address) view returns (uint256)',
  'function approve(address,uint256) returns (bool)',
  'function decimals() view returns (uint8)',
]);

export class UserError extends Error { constructor(m, status = 400) { super(m); this.status = status; } }
export function addr(a, what = 'address') {
  if (typeof a !== 'string' || !isAddress(a, { strict: false })) throw new UserError(`That is not a valid ${what}. It starts with 0x and has 42 characters.`);
  return getAddress(a.toLowerCase());
}
const deadline = () => BigInt(Math.floor(Date.now() / 1000) + 600);

const coins = new Map();
export async function findCoin(pool) {
  const token = getAddress(pool.contractAddress);
  if (coins.has(token)) return coins.get(token);
  if (pool.rail !== 'master' || !pool.factory) throw new UserError('This coin is from Hookit\'s older Classic rail. The router used here cannot trade it.');
  const factory = getAddress(pool.factory);
  const id = await client.readContract({ address: factory, abi: factoryAbi, functionName: 'tokenLaunchId', args: [token] });
  if (id === 0n) throw new UserError('Hookit\'s factory does not know this coin.');
  const key = await client.readContract({ address: factory, abi: factoryAbi, functionName: 'poolKeyOfMarket', args: [id, 0n] });
  const quote = key.currency0 === token ? key.currency1 : key.currency0;
  const v = { token, factory, id, quote, hooks: key.hooks };
  coins.set(token, v);
  return v;
}

let bridges, bridgesAt = 0;
export async function bridgeHops(from, to) {
  if (from.toLowerCase() === to.toLowerCase()) return [];
  if (!bridges || Date.now() - bridgesAt > 600e3) {
    const list = await client.readContract({ address: ROUTE_CONFIG, abi: bridgeAbi, functionName: 'allBridges' });
    bridges = list.map((b, i) => ({ id: BigInt(i), a: b.key.currency0.toLowerCase(), b: b.key.currency1.toLowerCase(), on: b.enabled })).filter((e) => e.on);
    bridges.push({ id: maxUint256, a: zeroAddress, b: WETH });
    bridgesAt = Date.now();
  }
  let paths = [{ at: from.toLowerCase(), ids: [] }];
  for (let d = 0; d <= 3; d++) {
    const done = paths.find((p) => p.at === to.toLowerCase());
    if (done) return done.ids.map((id) => ({ factory: zeroAddress, id, market: 0, sqrtPriceLimitX96: 0n }));
    paths = paths.flatMap((p) => bridges.filter((e) => !p.ids.includes(e.id)).flatMap((e) => {
      const next = e.a === p.at ? e.b : e.b === p.at ? e.a : null;
      return next ? [{ at: next, ids: [...p.ids, e.id] }] : [];
    }));
  }
  return null;
}

// Route between ETH and a coin, in either direction.
async function route(pool, side) {
  const c = await findCoin(pool);
  const hop = { factory: c.factory, id: c.id, market: 0, sqrtPriceLimitX96: 0n };
  const br = side === 'buy' ? await bridgeHops(zeroAddress, c.quote) : await bridgeHops(c.quote, zeroAddress);
  if (!br) throw new UserError(`Hookit's router has no route between ETH and ${pool.quoteAsset}, which this coin trades in.`);
  return side === 'buy' ? { from: zeroAddress, to: c.token, hops: [...br, hop] } : { from: c.token, to: zeroAddress, hops: [hop, ...br] };
}

export async function quote(pool, side, amount, wallet = NOBODY) {
  const r = await route(pool, side);
  try {
    const { result } = await client.simulateContract({
      address: ROUTER, abi: routerAbi, functionName: 'quoteExactIn', account: wallet,
      args: [r.from, r.to, amount, r.hops, wallet, deadline()],
    });
    return { out: result, ...r };
  } catch (e) {
    if (e.name === 'ContractFunctionExecutionError' && !/HTTP request failed|timed? ?out|fetch failed/i.test(e.message))
      throw new UserError(`The router refuses this ${side}. The coin may be gated, over its maximum transaction, or have no depth on that side.`, 422);
    throw e;
  }
}

// Buy with ETH, then sell everything back. Two quotes, nothing is sent.
export async function roundTrip(pool, amount) {
  const c = await findCoin(pool);
  if (!(await bridgeHops(zeroAddress, c.quote))) return pairTrip(pool, c); // no road from ETH: test in the coin's own pair
  const buy = await quote(pool, 'buy', amount);
  try {
    const sell = await quote(pool, 'sell', buy.out);
    return { ok: true, coins: buy.out.toString(), back: sell.out.toString(), kept: Number(sell.out) / Number(amount) };
  } catch (e) {
    if (!(e instanceof UserError)) throw e;
    return { ok: false, coins: buy.out.toString(), why: e.message };
  }
}

async function pairTrip(pool, c) {
  const dec = await client.readContract({ address: c.quote, abi: erc20, functionName: 'decimals' }), usd = 16;
  const amount = BigInt(Math.floor(usd / pool.quoteUsd * 1e9)) * 10n ** BigInt(dec) / 10n ** 9n, hops = [{ factory: c.factory, id: c.id, market: 0, sqrtPriceLimitX96: 0n }];
  const q = async (a, b, n) => (await client.simulateContract({ address: ROUTER, abi: routerAbi, functionName: 'quoteExactIn', account: NOBODY, args: [a, b, n, hops, NOBODY, deadline()] })).result;
  let got; try { got = await q(c.quote, c.token, amount); } catch (e) { if (/HTTP request failed|timed? ?out|fetch failed/i.test(e.message)) throw e; throw new UserError('The router refuses to buy this coin right now.', 422); }
  try { const back = await q(c.token, c.quote, got); return { ok: true, coins: got.toString(), back: back.toString(), kept: Number(back) / Number(amount), pair: pool.quoteAsset, usd }; }
  catch (e) { if (/HTTP request failed|timed? ?out|fetch failed/i.test(e.message)) throw e; return { ok: false, coins: got.toString(), why: 'The router quotes a purchase but refuses to quote the sale.' }; }
}

export async function buildSwap(pool, side, amount, wallet, slippageBps) {
  const q = await quote(pool, side, amount, wallet);
  const minOut = (q.out * BigInt(10000 - slippageBps)) / 10000n;
  let approve = null;
  let balance;
  if (side === 'sell') {
    const token = getAddress(pool.contractAddress);
    const [allow, bal] = await Promise.all([
      client.readContract({ address: token, abi: erc20, functionName: 'allowance', args: [wallet, ROUTER] }),
      client.readContract({ address: token, abi: erc20, functionName: 'balanceOf', args: [wallet] }),
    ]);
    balance = bal;
    // Approve the exact amount, never an unlimited one.
    if (allow < amount) approve = { to: token, value: '0', data: encodeFunctionData({ abi: erc20, functionName: 'approve', args: [ROUTER, amount] }) };
  } else balance = await client.getBalance({ address: wallet });
  return {
    out: q.out.toString(), minOut: minOut.toString(), balance: balance.toString(), enough: balance >= amount, approve,
    tx: {
      to: ROUTER, value: side === 'buy' ? amount.toString() : '0',
      data: encodeFunctionData({ abi: routerAbi, functionName: 'swapExactIn', args: [q.from, q.to, amount, minOut, q.hops, wallet, wallet, deadline()] }),
    },
  };
}

const MULTICALL = '0xcA11bde05977b3631167028862bE2a173976CA11';
// Many reads in one request. When a busy node refuses it, viem reports every single read as failed. Taken as zeros, a full
// wallet would look empty, so the request is asked again, and in the end it is an error, never an empty answer.
export async function manyReads(contracts, ask = (c) => client.multicall({ multicallAddress: MULTICALL, batchSize: 0, contracts: c }), pause = 1200) {
  for (let i = 0; ; i++) {
    const r = await ask(contracts).catch(() => null); if (r && (r.length < 2 || r.some((x) => x.status === 'success'))) return r;
    if (i === 2) throw new Error('Ink did not answer a large read'); await new Promise((s) => setTimeout(s, pause * (i + 1)));
  }
}
export async function balances(wallet, tokens) { // every coin's balance, straight from Ink
  const chunks = []; for (let i = 0; i < tokens.length; i += 400) chunks.push(tokens.slice(i, i + 400));
  const r = await Promise.all(chunks.map((c) => manyReads(c.map((address) => ({ address, abi: erc20, functionName: 'balanceOf', args: [wallet] })))));
  return r.flat().map((x) => x.status === 'success' ? x.result : 0n);
}

// The latest block and the base fee of the 8,192 blocks up to it, oldest first.
export async function chainNow() {
  const b = await client.request({ method: 'eth_getBlockByNumber', params: ['latest', false] }), n = Number(b.number);
  const h = await Promise.all(Array.from({ length: 8 }, (_, i) => client.request({ method: 'eth_feeHistory', params: ['0x400', '0x' + (n - 1024 * (7 - i)).toString(16), []] })));
  return { number: n, hash: b.hash, time: Number(b.timestamp), baseFee: Number(b.baseFeePerGas), fees: h.flatMap((x) => x.baseFeePerGas.slice(0, -1).map(Number)), full: h.at(-1).gasUsedRatio.reduce((s, x) => s + x, 0) / h.at(-1).gasUsedRatio.length };
}
export async function blockAt(n) {
  const b = await client.request({ method: 'eth_getBlockByNumber', params: ['0x' + n.toString(16), false] });
  return b && { number: Number(b.number), hash: b.hash, time: Number(b.timestamp), baseFee: Number(b.baseFeePerGas) };
}
