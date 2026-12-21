// Paying Omen per call, over x402 (v2, scheme "exact"): USDG on Robinhood Chain,
// paid to the builder's wallet registered with Priors (PAY_TO), which tops up
// Omen's credits. Free asks stay free; a paid one skips the free limits.
//
// The payment is checked with the facilitator before Omen starts, and settled
// only once Omen has delivered a call, a new one or one under 30 minutes old
// (since 9 Dec 2026, so marketplaces that charge their buyer per answer are
// paid for every answer they pass on). No call delivered costs nothing. The facilitator is Priors
// (FACILITATOR_URL, with Omen's own merchant key as FACILITATOR_KEY, both
// secrets): it verifies the signed EIP-3009 transfer and broadcasts it; Omen
// holds no wallet key and pays no gas.
//
// Failover (11 Dec 2026): when Priors is down (no answer, timeout, 5xx, 401,
// 404, 429, unreadable), the payment goes to Wafermap's facilitator
// (wafermap.xyz/facilitator, no key, its own relayer; it logs every
// settlement at wafermap.xyz/facilitator/log). The USDG still moves straight
// from the payer to PAY_TO. A refusal is final: a payment one facilitator
// turned down is never tried on the next. Verify and settle always go to the
// same facilitator.

export const NETWORK = 'eip155:4663';
export const USDG = '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168';
/** 0.05 USDG (6 decimals): a fresh call costs Omen about 0.03 in model fees. */
export const PRICE_ATOMIC = '50000';
export const PRICE_USD = 0.05;
// Long enough to cover Omen's work (up to about three minutes) before it settles.
const MAX_TIMEOUT_SEC = 600;

export type Requirements = {
  scheme: 'exact';
  network: string;
  asset: string;
  amount: string;
  payTo: string;
  maxTimeoutSeconds: number;
  extra: { name: string; version: string };
};

export const terms = (payTo: string, amount: string = PRICE_ATOMIC): Requirements => ({
  scheme: 'exact',
  network: NETWORK,
  asset: USDG,
  amount,
  payTo,
  maxTimeoutSeconds: MAX_TIMEOUT_SEC,
  // The token's EIP-712 domain, which the payer signs over.
  extra: { name: 'Global Dollar', version: '1' },
});

const RESOURCE = {
  url: 'https://omenagent.com/api/ask/paid',
  description: "A fresh trade call from Omen, a private agent on Robinhood Chain: BUY, SELL or WAIT on one watchlist token, with entry, invalidation, conviction, why and risk. POST {\"symbol\": \"NVDA\"}. Charged only when a call is delivered: a new one, or one under 30 minutes old.",
  mimeType: 'application/json',
};

const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
const unb64 = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)));

/** A 402: the terms in the PAYMENT-REQUIRED header (v2 clients) and the body (people, v1 readers). */
export function paymentRequired(payTo: string, code: string, message: string, extra: Record<string, unknown> = {}, amount: string = PRICE_ATOMIC): Response {
  const challenge = { x402Version: 2, error: message, resource: RESOURCE, accepts: [terms(payTo, amount)] };
  return Response.json(
    { ...challenge, error: code, message, price: { amount: Number(amount) / 1e6, asset: 'USDG', network: NETWORK }, ...extra },
    { status: 402, headers: { 'PAYMENT-REQUIRED': b64(JSON.stringify(challenge)), 'cache-control': 'no-store', 'access-control-expose-headers': 'PAYMENT-REQUIRED, PAYMENT-RESPONSE' } },
  );
}

/** The payment a request carries (PAYMENT-SIGNATURE, or v1's X-PAYMENT), decoded, or null. */
export function readPayment(req: Request): Record<string, any> | null {
  const raw = req.headers.get('payment-signature') || req.headers.get('x-payment');
  if (!raw) return null;
  try {
    const p = JSON.parse(unb64(raw.trim()));
    return p && typeof p === 'object' ? p : null;
  } catch {
    return null;
  }
}

/** Whether the payment is for our terms at all: v2, our network, asset, wallet and at least our price. */
export function forUs(p: Record<string, any>, ours: Requirements): string | null {
  if (p.x402Version !== 2) return 'Send an x402 v2 payment (PAYMENT-SIGNATURE).';
  const a = p.accepted ?? {};
  const auth = p.payload?.authorization ?? {};
  if (a.scheme !== 'exact' || a.network !== ours.network) return `Pay with scheme "exact" on ${ours.network}.`;
  if (String(a.asset).toLowerCase() !== ours.asset.toLowerCase()) return 'Pay in USDG.';
  if (String(a.payTo).toLowerCase() !== ours.payTo.toLowerCase() || String(auth.to ?? '').toLowerCase() !== ours.payTo.toLowerCase()) return "Pay Omen's wallet, the payTo in the terms.";
  try {
    if (BigInt(auth.value ?? a.amount ?? 0) < BigInt(ours.amount)) return `The price is ${Number(ours.amount) / 1e6} USDG.`;
  } catch {
    return 'The payment amount is unreadable.';
  }
  return null;
}

export type Facilitator = { name: string; url: string; key?: string };

/** Wafermap's facilitator, the backup after Priors. Checked 11 Dec 2026: GET /supported lists x402 v2 exact on eip155:4663. */
export const WAFERMAP_FACILITATOR: Facilitator = { name: 'wafermap', url: 'https://wafermap.xyz/facilitator' };

/** Priors first, then Wafermap. */
export const facilitators = (url: string, key?: string): Facilitator[] => [{ name: 'priors', url, key }, WAFERMAP_FACILITATOR];

/** Thrown for transport-level failures only: the facilitator is down, not refusing. */
class Down extends Error {}

async function facilitator(f: Facilitator, path: string, payment: Record<string, any>, ours: Requirements, ms: number): Promise<any> {
  let res: Response;
  try {
    res = await fetch(`${f.url.replace(/\/$/, '')}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(f.key ? { authorization: `Bearer ${f.key}` } : {}) },
      body: JSON.stringify({ x402Version: 2, paymentPayload: payment, paymentRequirements: ours }),
      signal: AbortSignal.timeout(ms),
    });
  } catch (e) {
    throw new Down((e as Error)?.name === 'TimeoutError' ? 'timeout' : 'no answer');
  }
  if (res.status >= 500 || [401, 404, 429].includes(res.status)) throw new Down(`http_${res.status}`);
  const j = await res.json().catch(() => null);
  if (!j) throw new Down(`http_${res.status} without JSON`);
  return j;
}

/**
 * Check the payment before any work: valid, funded, unused. Tries each
 * facilitator in order while they are down; the first one that answers
 * decides, and settles later (`via`).
 */
export async function verify(list: Facilitator[], payment: Record<string, any>, ours: Requirements): Promise<{ ok: true; payer: string; via: Facilitator } | { ok: false; reason: string }> {
  for (const f of list) {
    try {
      const v = await facilitator(f, '/verify', payment, ours, 20_000);
      return v?.isValid ? { ok: true, payer: String(v.payer ?? ''), via: f } : { ok: false, reason: String(v?.invalidReason || v?.error || 'invalid') };
    } catch (e) {
      console.warn(`[x402] ${f.name} down on verify: ${(e as Error).message}`);
    }
  }
  return { ok: false, reason: 'facilitator_unreachable' };
}

/** Move the money, once the call is delivered. */
export async function settle(f: Facilitator, payment: Record<string, any>, ours: Requirements, timeoutMs = 45_000): Promise<{ ok: true; tx: string; payer: string } | { ok: false; reason: string }> {
  try {
    const s = await facilitator(f, '/settle', payment, ours, timeoutMs);
    return s?.success ? { ok: true, tx: String(s.transaction), payer: String(s.payer ?? '') } : { ok: false, reason: String(s?.errorReason || s?.error || 'settle_failed') };
  } catch (e) {
    console.warn(`[x402] ${f.name} down on settle: ${(e as Error).message}`);
    return { ok: false, reason: 'facilitator_unreachable' };
  }
}

/** Value for the PAYMENT-RESPONSE header. */
export const paymentResponse = (tx: string, payer: string) => b64(JSON.stringify({ success: true, transaction: tx, network: NETWORK, payer }));

/** What makes a payment one payment: its payer and its EIP-3009 nonce. Null when either is missing. */
export function paymentId(p: Record<string, any>): string | null {
  const a = p.payload?.authorization ?? {};
  const from = String(a.from ?? '').toLowerCase();
  const nonce = String(a.nonce ?? '').toLowerCase();
  return /^0x[0-9a-f]{40}$/.test(from) && /^0x[0-9a-f]{64}$/.test(nonce) ? `${from}:${nonce}` : null;
}

/** Take a payment for one ask. False when another request already has it. */
export async function claimPayment(db: D1Database, id: string, at: number): Promise<boolean> {
  const r = await db.prepare('INSERT OR IGNORE INTO payment_claims (id, at) VALUES (?, ?)').bind(id, at).run();
  return r.meta.changes === 1;
}

/** Give it back, when no call was delivered for it. */
export async function releasePayment(db: D1Database, id: string): Promise<void> {
  await db.prepare('DELETE FROM payment_claims WHERE id = ?').bind(id).run().catch((e) => console.error('[x402] release', e));
}
