// Wafermap check before a BUY or SELL goes out (10 Dec 2026).
//
// Before Omen saves a BUY or SELL call, it pays Wafermap (wafermap.xyz) for one
// check of that token, over x402, in USDG on Robinhood Chain:
//   - a stock token on its issuer's list (Proof of Stock said "listed"):
//     stock-signal, the DEX price against the Chainlink price of the real share;
//   - anything else: token-due-diligence, whose level comes from Wafermap's
//     published rule dd-1.
// The check is shown on the call's page with the payment's transaction. WAIT
// calls are not checked. Omen pays from its own wallet (secret
// WAFERMAP_PAYER_KEY); Wafermap lists that wallet as a team wallet, so these
// payments never count as outside traction on wafermap.xyz/proof.
//
// Limits, all checked before anything is signed: Robinhood Chain and USDG only,
// at most $0.02 a check, paid only to Wafermap's own treasury (pinned below),
// and at most WAFERMAP_DAILY_CHECKS checks a UTC day. A check that fails never
// holds up the call: the call goes out marked "not checked", with the reason.

import { privateKeyToAccount } from 'viem/accounts';
import type { Hex } from 'viem';

const BASE = 'https://wafermap.xyz/v1/';
const NETWORK = 'eip155:4663';
const USDG = '0x5fc5360d0400a0fd4f2af552add042d716f1d168';
const WAFERMAP_TREASURY = '0xefa0fdf4ca8fd79227fb9a19e5cfd24a2a864b81';
const MAX_ATOMIC = 20_000n; // $0.02, 6 decimals
export const WAFERMAP_DAILY_CHECKS = 12;

export type WaferKind = 'stock-signal' | 'token-due-diligence';
export type WaferCheck = {
  symbol: string;
  kind: WaferKind;
  ok: boolean;
  /** stock-signal: DEX vs Chainlink, in percent. */
  premium_pct: number | null;
  /** stock-signal: the stance; token-due-diligence: the dd-1 level. */
  level: string | null;
  summary: string | null;
  tx: string | null;
  usd: number | null;
  error: string | null;
};

const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
const unb64 = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.trim()), (c) => c.charCodeAt(0)));

const TYPES = {
  TransferWithAuthorization: [
    { name: 'from', type: 'address' },
    { name: 'to', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'validAfter', type: 'uint256' },
    { name: 'validBefore', type: 'uint256' },
    { name: 'nonce', type: 'bytes32' },
  ],
} as const;

/** One paid check. Never throws: every failure comes back as ok: false with a short reason. */
export async function buyCheck(payerKey: string, symbol: string, token: string, listedStock: boolean): Promise<WaferCheck> {
  const kind: WaferKind = listedStock ? 'stock-signal' : 'token-due-diligence';
  const out = (x: Partial<WaferCheck>): WaferCheck => ({ symbol, kind, ok: false, premium_pct: null, level: null, summary: null, tx: null, usd: null, error: null, ...x });
  const body = JSON.stringify(listedStock ? { symbol } : { address: token, network: 'robinhood' });
  const url = BASE + kind;
  try {
    const first = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': 'omenagent.com' }, body, signal: AbortSignal.timeout(20_000) });
    if (first.status !== 402) return out({ error: `quote answered ${first.status}` });
    const header = first.headers.get('payment-required');
    if (!header) return out({ error: 'no payment-required header' });
    const quote = JSON.parse(unb64(header));
    const req = (quote.accepts ?? []).find((a: any) => a.scheme === 'exact' && a.network === NETWORK && String(a.asset).toLowerCase() === USDG);
    if (!req) return out({ error: 'no USDG offer on Robinhood Chain' });
    if (String(req.payTo).toLowerCase() !== WAFERMAP_TREASURY) return out({ error: 'payTo is not the Wafermap treasury' });
    const value = BigInt(req.amount);
    if (value <= 0n || value > MAX_ATOMIC) return out({ error: `price ${req.amount} is over the $0.02 cap` });

    const account = privateKeyToAccount(payerKey as Hex);
    const nonce = ('0x' + [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('')) as Hex;
    const validBefore = BigInt(Math.floor(Date.now() / 1000) + Math.min(Number(req.maxTimeoutSeconds) || 120, 300));
    const message = { from: account.address, to: req.payTo as Hex, value, validAfter: 0n, validBefore, nonce };
    const signature = await account.signTypedData({
      domain: { name: req.extra?.name ?? 'Global Dollar', version: req.extra?.version ?? '1', chainId: 4663, verifyingContract: req.asset as Hex },
      types: TYPES,
      primaryType: 'TransferWithAuthorization',
      message,
    });
    const authorization = { from: account.address, to: req.payTo, value: value.toString(), validAfter: '0', validBefore: validBefore.toString(), nonce };
    const payment = b64(JSON.stringify({ x402Version: 2, resource: quote.resource, accepted: req, payload: { signature, authorization } }));

    const paid = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': 'omenagent.com', 'PAYMENT-SIGNATURE': payment }, body, signal: AbortSignal.timeout(90_000) });
    const j: any = await paid.json().catch(() => null);
    if (!paid.ok || !j?.result) return out({ error: `paid call answered ${paid.status}${j?.error ? ` (${String(j.error).slice(0, 60)})` : ''}` });
    const tx = typeof j.receipt?.tx === 'string' ? j.receipt.tx : null;
    const usd = typeof j.receipt?.amountUsd === 'number' ? j.receipt.amountUsd : Number(value) / 1e6;
    const r = j.result;
    if (kind === 'stock-signal') {
      return out({ ok: true, premium_pct: typeof r.premiumPct === 'number' ? r.premiumPct : null, level: r.signal?.stance ?? null, summary: r.signal?.summary ? String(r.signal.summary).slice(0, 400) : null, tx, usd });
    }
    return out({ ok: true, level: r.rule?.level ?? r.verdict?.level ?? null, summary: r.verdict?.summary ? String(r.verdict.summary).slice(0, 400) : (r.rule?.why ?? null), tx, usd });
  } catch (e) {
    return out({ error: e instanceof Error ? `${e.name}: ${e.message}`.slice(0, 120) : 'error' });
  }
}

/** Store the checks against the calls they were made for. Never fails the scan. */
export async function saveWaferChecks(db: D1Database, at: number, rows: { callId: number; check: WaferCheck }[]): Promise<void> {
  if (!rows.length) return;
  await db
    .batch(rows.map(({ callId, check: c }) => db.prepare('INSERT INTO wafer_checks (at, call_id, symbol, kind, ok, premium_pct, level, summary, tx, usd, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(at, callId, c.symbol, c.kind, c.ok ? 1 : 0, c.premium_pct, c.level, c.summary, c.tx, c.usd, c.error)))
    .catch((e) => console.error('[wafermap] save', e));
}

export async function waferCheckFor(db: D1Database, callId: number): Promise<(WaferCheck & { at: number }) | null> {
  const r = await db.prepare('SELECT * FROM wafer_checks WHERE call_id = ? ORDER BY id DESC LIMIT 1').bind(callId).first<any>().catch(() => null);
  return r ? { ...r, ok: r.ok === 1 } : null;
}
