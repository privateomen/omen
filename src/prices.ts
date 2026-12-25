// A stock token's price is held against its share before anything reads it (25 Dec 2026).
//
// On 21 and 22 Dec 2026 AAPL's only pool on DexScreener showed about $68 for hours while
// the share traded near $342. Three scans saw it, and call 1379 was closed as invalidated
// by it. A pair that far from the share is now left out before prices are kept, so no
// scan, grading run or page can use it. With no sound pair left the token has no price:
// its calls wait, they are not closed. Tokens without a share (WALLET) are not covered.

import { MAX_PRICE_GAP, type Watchlist } from './omen';

type Pair = { baseToken?: { address?: string }; priceUsd?: string | number };

/** Splits off every pair priced more than `maxGap` from the share its token tracks. No share price, no check. */
export function soundPairs<P extends Pair>(pairs: P[], list: Watchlist, shares: Record<string, number>, maxGap = MAX_PRICE_GAP) {
  const share = new Map(Object.entries(list).filter(([s]) => shares[s] > 0).map(([s, a]) => [a.toLowerCase(), { symbol: s, price: shares[s] }]));
  const kept: P[] = [];
  const refused: { symbol: string; price: number; share: number }[] = [];
  for (const p of pairs) {
    const ref = share.get(p.baseToken?.address?.toLowerCase() ?? '');
    const price = Number(p.priceUsd);
    // Written so that a price that is not a number is refused too.
    if (ref && !(Math.abs(price / ref.price - 1) <= maxGap)) refused.push({ symbol: ref.symbol, price, share: ref.price });
    else kept.push(p);
  }
  return { kept, refused };
}
