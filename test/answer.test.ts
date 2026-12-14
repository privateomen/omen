import { describe, expect, it } from 'vitest';
import { amount, checkPrices, headline, parseAnswer } from '../src/omen';

const BUY = `**The omen: chips lead.**
**NVDA** $189.40 (24h +1.25%) liq $1.57M vol $305K
**Call: BUY** Entry: $188.00 to $190.00 Target: 206.00 Horizon: 24h Invalidation: $181.50 **Conviction: 4/5**
**Why:** Bids held $185. **Risk:** A gap at the open.
Not financial advice.`;

describe('amounts', () => {
  it.each([['1.57M', 1_570_000], ['$40,629', 40_629], ['305K', 305_000], ['-2', -2]])('%s', (s, n) => expect(amount(s)).toBeCloseTo(n));
  it('gives null for what is not a number', () => {
    expect(amount('N/A')).toBeNull();
    expect(amount(undefined)).toBeNull();
  });
});

describe('reading an answer', () => {
  it('reads every level of a BUY', () => {
    expect(parseAnswer(BUY)).toEqual([
      { symbol: 'NVDA', action: 'BUY', price: 189.4, change_24h: 1.25, liquidity: 1_570_000, volume: 305_000, entry_lo: 188, entry_hi: 190, invalidation: 181.5, target: 206, horizon_sec: 86_400, conviction: 4, why: 'Bids held $185.', risk: 'A gap at the open.' },
    ]);
    expect(headline(BUY)).toBe('The omen: chips lead.');
  });
  it('gives a WAIT no target and no horizon', () => {
    const [c] = parseAnswer(BUY.replace('BUY', 'WAIT'));
    expect(c).toMatchObject({ action: 'WAIT', target: null, horizon_sec: null });
  });
  it('reads conviction as dots and horizons in days, up to a week', () => {
    const [c] = parseAnswer(BUY.replace('4/5', '●●●○○').replace('24h I', '30d I'));
    expect(c).toMatchObject({ conviction: 3, horizon_sec: 7 * 86_400 });
  });
  it('splits two tokens and skips one with no call', () => {
    const two = `${BUY}\nTSLA $400.00 (24h -0.50%) liq $900K vol $10K\nNothing clear here.\nAAPL $250.00 (24h 0.10%) liq $1M vol $20K\nCall: SELL Entry: 249 - 251 Invalidation: 260 Conviction: 2/5`;
    expect(parseAnswer(two).map((c) => [c.symbol, c.action])).toEqual([['NVDA', 'BUY'], ['AAPL', 'SELL']]);
  });
  it('reads nothing out of plain prose', () => expect(parseAnswer('The market is quiet.')).toEqual([]));
});

describe('checking a call against the live price', () => {
  it('drops a misread, keeps the rest', () => {
    const calls = [{ symbol: 'GOOGL', price: 558.49 }, { symbol: 'NVDA', price: 190 }, { symbol: 'NEW', price: 1 }];
    const { kept, dropped } = checkPrices(calls, new Map([['GOOGL', 284], ['NVDA', 189]]));
    expect(kept.map((c) => c.symbol)).toEqual(['NVDA', 'NEW']);
    expect(dropped).toEqual([{ symbol: 'GOOGL', price: 558.49, live: 284 }]);
  });
});
