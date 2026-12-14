// The one place the Worker signs a payment: nothing is signed unless the quote fits the pinned limits.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { generatePrivateKey } from 'viem/accounts';
import { buyCheck } from '../src/wafermap';

const OFFER = { scheme: 'exact', network: 'eip155:4663', asset: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168', payTo: '0xefa0fdf4ca8fd79227fb9a19e5cfd24a2a864b81', amount: '10000', maxTimeoutSeconds: 120, extra: { name: 'Global Dollar', version: '1' } };
let offer: Record<string, unknown>;
let paid: any[];
const check = () => buyCheck(generatePrivateKey(), 'NVDA', OFFER.asset, true);

beforeEach(() => {
  offer = { ...OFFER };
  paid = [];
  vi.stubGlobal('fetch', async (_: string, init: RequestInit) => {
    const sig = new Headers(init.headers).get('payment-signature');
    if (!sig) return new Response('', { status: 402, headers: { 'payment-required': btoa(JSON.stringify({ accepts: [offer] })) } });
    paid.push(JSON.parse(atob(sig)));
    return Response.json({ result: { premiumPct: 0.4, signal: { stance: 'neutral', summary: 'Close to the share.' } }, receipt: { tx: '0xfeed', amountUsd: 0.01 } });
  });
});
afterEach(() => vi.unstubAllGlobals());

it('pays a quote inside the limits and keeps the receipt', async () => {
  expect(await check()).toMatchObject({ ok: true, premium_pct: 0.4, level: 'neutral', tx: '0xfeed', usd: 0.01 });
  expect(paid[0].payload.authorization).toMatchObject({ to: OFFER.payTo, value: '10000' });
});

it.each([
  ['over the cap', { amount: '20001' }],
  ['of zero', { amount: '0' }],
  ['paying another wallet', { payTo: `0x${'ab'.repeat(20)}` }],
  ['in another token', { asset: `0x${'ab'.repeat(20)}` }],
  ['on another network', { network: 'eip155:1' }],
])('signs nothing for a quote %s', async (_, over) => {
  Object.assign(offer, over);
  const r = await check();
  expect(r.ok).toBe(false);
  expect(r.error).toEqual(expect.any(String));
  expect(paid).toEqual([]);
});
