// Christmas 2026. Two phases, both ending on their own, without a deploy:
//   snow   21 Dec 00:00 UTC to the early close: snow on the site, a countdown to the close.
//   night  24 Dec 18:00 UTC to 28 Dec 14:30 UTC: US stocks do not trade, the site goes dark
//          and a paid ask costs a quarter less.
// Hours from NYSE's 2026 calendar: early close at 1:00 p.m. ET on Thursday 24 December,
// closed on Friday 25 December, then the weekend. Monday opens at 9:30 a.m. ET.
// To end it early, set OFF to true and deploy.

import { PRICE_ATOMIC, terms, type Requirements } from './x402';

const OFF = false;
const at = (iso: string) => Date.parse(iso) / 1000;
export const SNOW_FROM = at('2026-12-21T00:00Z');
export const CLOSES = at('2026-12-24T18:00Z');
export const REOPENS = at('2026-12-28T14:30Z');

export type Phase = 'snow' | 'night' | null;

export function phaseAt(t: number): Phase {
  if (OFF || t < SNOW_FROM || t >= REOPENS) return null;
  return t < CLOSES ? 'snow' : 'night';
}

/** A quarter off 0.05 USDG while US stocks are closed. */
export const NIGHT_ATOMIC = '37500';
/** A payment signed just before the price went back up is still taken this long after. */
const GRACE_SEC = 600;

export const priceAt = (t: number): string => (phaseAt(t) === 'night' ? NIGHT_ATOMIC : PRICE_ATOMIC);
export const inUsd = (atomic: string): number => Number(atomic) / 1e6;

/**
 * The terms to hold a payment to. Normally the price now; but a payment signed
 * at the other price, on the far side of a change, keeps the price it was quoted,
 * so the facilitator is asked to settle exactly what was signed.
 */
export function termsFor(payTo: string, payment: Record<string, any>, t: number): Requirements {
  const signed = String(payment.payload?.authorization?.value ?? payment.accepted?.amount ?? '');
  const night = phaseAt(t) === 'night';
  if (night && signed === PRICE_ATOMIC) return terms(payTo, PRICE_ATOMIC);
  if (!OFF && !night && signed === NIGHT_ATOMIC && t >= REOPENS && t < REOPENS + GRACE_SEC) return terms(payTo, NIGHT_ATOMIC);
  return terms(payTo, priceAt(t));
}
