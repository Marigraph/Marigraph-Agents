// Every transfer of GRAPH to the burn address, read from Ink and kept in a small file so old blocks are read once.
import fs from 'node:fs';
import path from 'node:path';
import * as ink from './ink.mjs';
import * as hookit from './hookit.mjs';
import { blockNear } from './openings.mjs';
export const GRAPH = '0x38Ee62d3bF9A9e115AA8f2EC463b655d33459e48';
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef', DEAD = '0x' + ink.NOBODY.slice(2).toLowerCase().padStart(64, '0'), STEP = 9000;
const RPC = process.env.INK_LOGS || 'https://rpc-qnd.inkonchain.com';
async function logs(from, to) {
  for (let i = 0; ; i++) try {
    const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(9000), body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getLogs', params: [{ address: GRAPH, fromBlock: '0x' + from.toString(16), toBlock: '0x' + to.toString(16), topics: [TRANSFER, null, DEAD] }] }) }), j = await r.json();
    if (!Array.isArray(j.result)) throw new Error(j.error?.message || 'no logs'); return j.result;
  } catch (e) { if (i > 3) throw e; await new Promise((r) => setTimeout(r, 600 * 2 ** i)); }
}
export class Burns {
  constructor(dir) { this.file = path.join(dir, 'burns.json'); this.at = 0; this.rows = []; try { Object.assign(this, JSON.parse(fs.readFileSync(this.file, 'utf8'))); } catch { /* the first run */ } }
  async #catchUp() {
    const head = await ink.client.request({ method: 'eth_blockNumber' }).then(Number), end = head - 20; // a few blocks back, where nothing changes any more
    if (!this.at) this.at = await blockNear((await hookit.coin(GRAPH)).launchedAt) - 5;
    for (; this.at < end;) { const to = Math.min(end, this.at + STEP); for (const l of await logs(this.at + 1, to)) this.rows.push({ tx: l.transactionHash, from: ink.addr('0x' + l.topics[1].slice(26)), amount: Number(BigInt(l.data)) / 1e18, block: Number(l.blockNumber) }); this.at = to; }
    for (const r of this.rows) r.time ??= (await ink.blockAt(r.block)).time;
    fs.writeFileSync(this.file, JSON.stringify({ at: this.at, rows: this.rows }));
  }
  async read() {
    if (!this.run || Date.now() - this.last > 120e3) { this.last = Date.now(); const r = this.#catchUp(); this.run = r; r.catch(() => { if (this.run === r) this.run = null; }); }
    const [supply, [dead]] = await Promise.all([ink.client.request({ method: 'eth_call', params: [{ to: GRAPH, data: '0x18160ddd' }, 'latest'] }).then((x) => Number(BigInt(x)) / 1e18), ink.balances(ink.NOBODY, [GRAPH]), this.run]);
    const burned = Number(dead) / 1e18;
    return { token: GRAPH, address: ink.NOBODY, supply, burned, share: burned / supply, left: supply - burned, burns: [...this.rows].reverse().slice(0, 100), count: this.rows.length, block: this.at };
  }
}
