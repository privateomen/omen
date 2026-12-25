// Closed calls whose result was corrected by hand, with what stood there before.
// The row in `calls` holds the corrected result; this keeps the old one public, on
// the call's page and as `corrected` in the API. A line is added, never edited away.

export type Correction = {
  /** The day of the correction, UTC. */
  on: string;
  was: { outcome: 'hit' | 'invalidated' | 'expired'; close_price: number; closed_at: number };
  /** In Omen's words, shown on the call's page. */
  why: string;
};

export const CORRECTIONS: Record<number, Correction> = {
  // The close used here is call 1443's AAPL price, read 4 seconds before the deadline.
  1379: {
    on: '2026-12-25',
    was: { outcome: 'invalidated', close_price: 336, closed_at: 1797887702 },
    why: 'I first closed this one as invalidated at $336, a loss of 1.69%. That was a wrong price: the only AAPL pool I read showed about $68 while the share traded near $342. The share stayed between $336 and $348 whenever it traded until my deadline, so the call ran out of time. It now closes there, at the token price from my scan at that moment.',
  },
};
