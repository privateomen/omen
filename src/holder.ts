// $OMEN holders: who counts as one, read from the chain.
//
// A holder proves their wallet once a day by signing a short message (no
// transaction, nothing spent). The page sends the proof with each request in
// the X-Omen-Holder header; here it is checked and the wallet's $OMEN balance
// read. The same signed message opens holder chat in Omen's enclave
// (agents/src/studio/chat.ts), so the text must not change.
import { getAddress, verifyMessage, type Address, type Hex } from 'viem';

/** Whole $OMEN a wallet needs to count as a holder. It may change over time; the token page says so. */
export const HOLDER_MIN = 5_000_000;
/** How long a signed proof lasts. */
export const PROOF_SEC = 86_400;
const SKEW_SEC = 300;

// The public RPC rate-limits Cloudflare's egress (429), so the worker sets a
// private one from its ROBINHOOD_RPC_URL secret when it has it.
export let RPC = 'https://rpc.mainnet.chain.robinhood.com';
export const useRpc = (url?: string) => {
  if (url) RPC = url;
};

export const holderMessage = (agent: string, wallet: string, issued: number) =>
  ['OffRouter Studio holder', `Agent: ${agent.toLowerCase()}`, `Wallet: ${wallet}`, `Issued: ${issued}`].join('\n');

export type Proof = { wallet: Address; issued: number };

/** The header's proof, checked: signed by its wallet, for this agent, and fresh. Null when absent, 'invalid' when it does not hold up. */
export async function readProof(header: string | null, agent: string, now: number): Promise<Proof | null | 'invalid'> {
  if (!header) return null;
  try {
    const p = JSON.parse(atob(header)) as { wallet?: string; issued?: number; signature?: string };
    const wallet = getAddress(String(p.wallet));
    const issued = Number(p.issued);
    if (!Number.isInteger(issued) || issued > now + SKEW_SEC || now - issued > PROOF_SEC) return 'invalid';
    if (typeof p.signature !== 'string' || !/^0x[0-9a-fA-F]+$/.test(p.signature)) return 'invalid';
    const ok = await verifyMessage({ address: wallet, message: holderMessage(agent, wallet, issued), signature: p.signature as Hex });
    return ok ? { wallet, issued } : 'invalid';
  } catch {
    return 'invalid';
  }
}

async function rpc(calls: { to: string; data: string }[]): Promise<(string | null)[]> {
  const body = JSON.stringify(calls.map((c, id) => ({ jsonrpc: '2.0', id, method: 'eth_call', params: [c, 'latest'] })));
  let res: Response | null = null;
  // A 429 is usually brief: try twice more, a little later each time.
  for (let i = 0; i < 3; i++) {
    if (i) await new Promise((r) => setTimeout(r, 400 * i));
    res = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    if (res.status !== 429) break;
  }
  if (!res || !res.ok) throw new Error(`rpc ${res?.status}`);
  const out = (await res.json()) as { id: number; result?: string }[];
  if (!Array.isArray(out)) throw new Error('rpc refused');
  const byId = new Map(out.map((r) => [r.id, r.result ?? null]));
  return calls.map((_, i) => byId.get(i) ?? null);
}

let decimals: { token: string; value: number } | null = null;

/** Whole-token balances of several wallets, in one round trip. */
export async function balances(token: string, wallets: string[]): Promise<number[]> {
  const calls = wallets.map((w) => ({ to: token, data: `0x70a08231${w.slice(2).toLowerCase().padStart(64, '0')}` }));
  const needDecimals = decimals?.token !== token;
  if (needDecimals) calls.push({ to: token, data: '0x313ce567' });
  const results = await rpc(calls);
  if (needDecimals) {
    const d = results.pop();
    if (!d) throw new Error('decimals unreadable');
    decimals = { token, value: Number(BigInt(d)) };
  }
  const scale = 10n ** BigInt(decimals!.value);
  return results.map((r) => {
    if (!r || r === '0x') throw new Error('balance unreadable');
    const raw = BigInt(r);
    // Whole tokens, then the fraction: exact enough for a vote and a threshold.
    return Number(raw / scale) + Number(raw % scale) / Number(scale);
  });
}
