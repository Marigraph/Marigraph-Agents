// The wallet in this browser signs. Nothing here ever sees a key.
import { $, toast, esc } from './lib.js';
export const INK = '0xdef1', ROUTER = '0x163e77a0ac77dc88c918527038feac6e8aeb80e8';
export const state = { account: null };
const eth = () => { if (!window.ethereum) throw new Error('No wallet found in this browser. Install one, such as Rabby or MetaMask, then reload the page.'); return window.ethereum; };
const paint = () => { const b = $('#connect'); b.textContent = state.account ? state.account.slice(0, 6) + '…' + state.account.slice(-4) : 'Connect wallet'; dispatchEvent(new Event('account')); };
export async function connect() { const a = await eth().request({ method: 'eth_requestAccounts' }); state.account = a[0] || null; paint(); return state.account; }
export async function onInk() {
  if (await eth().request({ method: 'eth_chainId' }) === INK) return;
  try { await eth().request({ method: 'wallet_switchEthereumChain', params: [{ chainId: INK }] }); }
  catch (e) { if (e.code !== 4902 && e.data?.originalError?.code !== 4902) throw e; await eth().request({ method: 'wallet_addEthereumChain', params: [{ chainId: INK, chainName: 'Ink', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: ['https://rpc-gel.inkonchain.com'], blockExplorerUrls: ['https://explorer.inkonchain.com'] }] }); }
  if (await eth().request({ method: 'eth_chainId' }) !== INK) throw new Error('Switch your wallet to Ink first.');
}
export async function sendTx({ to, data, value = '0' }) { if (!state.account) await connect(); await onInk(); return eth().request({ method: 'eth_sendTransaction', params: [{ from: state.account, to, data: data || '0x', value: '0x' + BigInt(value).toString(16) }] }); }
export async function sign(text) { if (!state.account) await connect(); const hex = '0x' + [...new TextEncoder().encode(text)].map((b) => b.toString(16).padStart(2, '0')).join(''); return eth().request({ method: 'personal_sign', params: [hex, state.account] }); }
export async function receipt(hash) { for (let i = 0; i < 60; i++) { const r = await eth().request({ method: 'eth_getTransactionReceipt', params: [hash] }); if (r) { if (r.status !== '0x1') throw new Error('Ink rejected the transaction. Only the network fee was spent.'); return r; } await new Promise((s) => setTimeout(s, 1500)); } throw new Error('Ink has not confirmed the transaction yet. Look it up in the explorer.'); }
export const why = (e) => e.code === 4001 ? 'You declined it in your wallet. Nothing was sent.' : e.message || 'The wallet did not answer.';
export function init() { $('#connect').onclick = () => connect().then(() => toast('Wallet connected.')).catch((e) => toast(why(e))); if (window.ethereum) { window.ethereum.request({ method: 'eth_accounts' }).then((a) => { state.account = a[0] || null; paint(); }).catch(() => {}); window.ethereum.on?.('accountsChanged', (a) => { state.account = a[0] || null; paint(); }); } }
