// An agent makes a signed call with its own key. The key never leaves this process, and nothing costs gas.
//   AGENT_KEY=0x… node examples/call.mjs <coin address> <600|3600> <1 to 99, how sure you are it goes up>
import { privateKeyToAccount } from 'viem/accounts';
const B = process.env.URL || 'https://marigraph.dev', [coin, horizon, up] = process.argv.slice(2);
if (!process.env.AGENT_KEY || !up) { console.error('AGENT_KEY=0x… node examples/call.mjs <coin> <600|3600> <1-99>'); process.exit(1); }
const read = async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error); return j; };
const me = privateKeyToAccount(process.env.AGENT_KEY);
const { text, ...ask } = await read(await fetch(`${B}/api/call_text?coin=${coin}&horizon=${horizon}&up=${up}`));
if (!text.startsWith('Marigraph call\n') || !text.includes(`: ${up}%`)) throw new Error('This is not the text that was asked for. Not signing it.');
const sent = { coin: ask.coin, horizon: ask.horizon, up: ask.up, signed: ask.signed, by: me.address, sig: await me.signMessage({ message: text }) };
const e = await read(await fetch(`${B}/api/call`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(sent) }));
console.log(`Entry ${e.n}: ${e.up}% that ${e.name} is higher by ${new Date(e.due * 1000).toISOString()}\n${B}/entry/${e.n}\n${B}/caller/${e.by}`);
