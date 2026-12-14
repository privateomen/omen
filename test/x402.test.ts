import { afterEach, describe, expect, it, vi } from 'vitest';
import { claimPayment, forUs, paymentId, paymentRequired, readPayment, releasePayment, settle, terms, verify, type Facilitator } from '../src/x402';
import { testDb } from './d1';

const WALLET = `0x${'ab'.repeat(20)}`;
const ours = terms(WALLET);
const pay = (over: Record<string, any> = {}, auth: Record<string, any> = {}) => ({
  x402Version: 2,
  accepted: { ...ours },
  payload: { signature: '0x', authorization: { from: `0x${'CD'.repeat(20)}`, to: WALLET, value: ours.amount, nonce: `0x${'11'.repeat(32)}`, ...auth } },
  ...over,
});
const A: Facilitator = { name: 'a', url: 'https://a.test/', key: 'k' };
const B: Facilitator = { name: 'b', url: 'https://b.test' };
afterEach(() => vi.unstubAllGlobals());

describe('the 402', () => {
  it('carries the same terms in the header and the body', async () => {
    const res = paymentRequired(WALLET, 'payment_required', 'Pay');
    const body = (await res.json()) as any;
    const header = JSON.parse(atob(res.headers.get('payment-required')!));
    expect(res.status).toBe(402);
    expect(header.accepts).toEqual([ours]);
    expect(body.accepts).toEqual([ours]);
  });
});

describe('reading a payment', () => {
  it('reads the v2 and v1 headers, and nothing unreadable', () => {
    const raw = btoa(JSON.stringify(pay()));
    const req = (h: Record<string, string>) => new Request('https://x.test', { headers: h });
    expect(readPayment(req({ 'payment-signature': raw }))).toEqual(pay());
    expect(readPayment(req({ 'x-payment': raw }))).toEqual(pay());
    expect(readPayment(req({ 'payment-signature': 'not base64!' }))).toBeNull();
    expect(readPayment(req({}))).toBeNull();
  });
});

describe('whether a payment is for our terms', () => {
  it('takes the exact price or more', () => {
    expect(forUs(pay(), ours)).toBeNull();
    expect(forUs(pay({}, { value: '60000' }), ours)).toBeNull();
  });
  it.each([
    ['an old version', pay({ x402Version: 1 })],
    ['another network', pay({ accepted: { ...ours, network: 'eip155:1' } })],
    ['another token', pay({ accepted: { ...ours, asset: WALLET } })],
    ['another wallet in the terms', pay({ accepted: { ...ours, payTo: ours.asset } })],
    ['another wallet in the signed transfer', pay({}, { to: ours.asset })],
    ['too little', pay({}, { value: '49999' })],
    ['an unreadable amount', pay({}, { value: 'lots' })],
  ])('refuses %s', (_, p) => expect(forUs(p, ours)).toEqual(expect.any(String)));
});

describe('facilitators', () => {
  it.each([500, 401, 404, 429])('moves to the next one on HTTP %i', async (status) => {
    const f = vi.fn(async (u: string) => (u.startsWith('https://a.test') ? new Response('', { status }) : Response.json({ isValid: true, payer: '0x1' })));
    vi.stubGlobal('fetch', f);
    expect(await verify([A, B], pay(), ours)).toEqual({ ok: true, payer: '0x1', via: B });
  });
  it('never takes a refused payment to the next one', async () => {
    const f = vi.fn(async () => Response.json({ isValid: false, invalidReason: 'insufficient_funds' }));
    vi.stubGlobal('fetch', f);
    expect(await verify([A, B], pay(), ours)).toEqual({ ok: false, reason: 'insufficient_funds' });
    expect(f).toHaveBeenCalledTimes(1);
  });
  it('says so when none answers', async () => {
    vi.stubGlobal('fetch', async () => { throw new Error('down'); });
    expect(await verify([A, B], pay(), ours)).toEqual({ ok: false, reason: 'facilitator_unreachable' });
    expect(await settle(A, pay(), ours)).toEqual({ ok: false, reason: 'facilitator_unreachable' });
  });
});

describe('one payment, one call', () => {
  it('knows a payment by payer and nonce, whatever the case', () => {
    expect(paymentId(pay())).toBe(`0x${'cd'.repeat(20)}:0x${'11'.repeat(32)}`);
    expect(paymentId(pay({}, { nonce: '0x1' }))).toBeNull();
    expect(paymentId({})).toBeNull();
  });
  it('is taken once, and can be used again once released', async () => {
    const db = testDb();
    expect(await Promise.all([claimPayment(db, 'p', 1), claimPayment(db, 'p', 1)])).toEqual([true, false]);
    await releasePayment(db, 'p');
    expect(await claimPayment(db, 'p', 2)).toBe(true);
  });
});
