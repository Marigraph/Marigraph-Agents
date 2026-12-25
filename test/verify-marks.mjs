// Takes the evidence of every mark to an Ink node and checks it there.
import { client, blockAt } from '../src/ink.mjs';
const B = process.env.URL || 'http://localhost:4321';
const entries = []; for (let total = 1; entries.length < total;) { const p = await (await fetch(`${B}/api/record?from=${entries.length}&limit=2000`)).json(); total = p.total; entries.push(...p.entries); if (!p.entries.length) break; }
const again = async (f) => { for (let i = 0; ; i++) try { const r = await f(); if (r) return r; throw new Error('empty'); } catch (e) { if (i > 3) throw e; await new Promise((s) => setTimeout(s, 600 * (i + 1))); } };
const todo = entries.filter((e) => e.type === 'mark' && entries[e.of].type === 'forecast').slice(-200), n = { confirmed: 0, wrong: 0, 'nothing to look up': 0 }, kinds = {};
const one = async (m) => {
  const f = entries[m.of], k = `${f.kind} ${m.result}`; kinds[k] = (kinds[k] || 0) + 1; let good;
  if (f.kind === 'fee') { const b = await again(() => blockAt(f.dueBlock)); good = b.baseFee === m.value && b.hash === m.blockHash; }
  else if (m.tx) { const r = await again(() => client.getTransactionReceipt({ hash: m.tx })), b = await again(() => blockAt(Number(r.blockNumber))); good = r.status === 'success' && b.time <= f.due && r.logs.some((l) => l.topics[0] === '0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f'); }
  else { n['nothing to look up']++; return; }
  n[good ? 'confirmed' : 'wrong']++; if (!good) console.log('wrong:', f.n, f.name, f.kind);
};
await Promise.all(Array.from({ length: 5 }, async () => { while (todo.length) await one(todo.shift()); })); console.log(n, kinds); process.exit(n.wrong ? 1 : 0);
