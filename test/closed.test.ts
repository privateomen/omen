import { describe, expect, it } from 'vitest';
import { buildBoard, closedDescription, closedMain } from '../src/closed';
import type { Share } from '../src/v2';

const CLOSE = 1798135200; // 24 Dec 2026 18:00 UTC
const T = CLOSE + 6 * 3600;
const shut = (price: number): Share => ({ price, open: false, session_end: CLOSE, last_at: CLOSE });
const call = (id: number, symbol: string, action: string, at: number) => ({ id, symbol, action, conviction: 3, at, target: null, invalidation: null, outcome: null });

describe('closed-market board', () => {
  const shares = new Map([['NVDA', shut(100)], ['TSLA', shut(400)], ['AAPL', shut(250)]]);
  const tokens = new Map<string, number | null>([['NVDA', 103], ['TSLA', 396], ['AAPL', null]]);
  const calls = [call(3, 'NVDA', 'SELL', CLOSE + 3600), call(2, 'NVDA', 'WAIT', CLOSE + 600), call(1, 'NVDA', 'BUY', CLOSE - 600)];

  it('puts the widest gap first and counts only calls since the close', () => {
    const b = buildBoard(['NVDA', 'TSLA', 'AAPL'], tokens, shares, calls, CLOSE + 4 * 86400, T);
    expect(b.open).toBe(false);
    expect(b.closed_since).toBe(CLOSE);
    expect(b.rows.map((r) => r.symbol)).toEqual(['NVDA', 'TSLA', 'AAPL']);
    expect(b.rows[0].gap).toBeCloseTo(0.03);
    expect(b.rows[0].calls).toEqual({ buy: 0, sell: 1, wait: 1 });
    expect(b.rows[0].latest?.id).toBe(3);
    expect(b.rows[2].gap).toBeNull();
    expect(b.reopens).toBe(CLOSE + 4 * 86400);
  });

  it('says the shares are trading while any session is open, and counts no calls', () => {
    const open = new Map([...shares].map(([k, v]) => [k, { ...v, open: true, last_at: T - 60 }]));
    const b = buildBoard(['NVDA'], tokens, open, calls, null, T);
    expect(b.open).toBe(true);
    expect(b.closed_since).toBeNull();
    expect(b.rows[0].latest).toBeNull();
    expect(closedMain(b)).toContain('The shares are trading');
  });

  it('treats a session window with no recent trade as closed (holidays, early closes)', () => {
    const stale = new Map([...shares].map(([k, v]) => [k, { ...v, open: true }]));
    expect(buildBoard(['NVDA'], tokens, stale, calls, null, T).open).toBe(false);
  });

  it('renders the page without a link for a token with no call, and says when the shares reopen', () => {
    const b = buildBoard(['NVDA', 'TSLA'], tokens, shares, calls, CLOSE + 4 * 86400, T);
    const html = closedMain(b);
    expect(html).toContain('href="/c/3"');
    expect(html).toContain('<span class="sym">TSLA</span>');
    expect(html).toContain('reopen 28 Dec, 18:00 UTC');
    expect(html).toContain('+3.00%');
    // Phones keep the calls and drop the token price instead.
    expect(html).toContain('<th class="cl-gap cl-calls">Calls since the close</th>');
    expect(html).toContain('<th class="r hide-s">Token now</th>');
    expect(closedDescription(b)).toContain('Widest gap now: NVDA +3.00%');
  });
});
