import { describe, expect, it } from 'vitest';
import { FUNDING_FOR, fundingLine, readFunding } from '../src/stockpit';

const now = Math.floor(Date.parse('2026-12-21T09:00:00Z') / 1000);
const answer = (over: Record<string, unknown> = {}, summary: Record<string, unknown> = {}) => ({
  read_at: '2026-12-21T08:51:55.667Z',
  source: 'api.rh.lighter.xyz',
  symbol: 'NVDA',
  summary: { hours: 168, avg_apr_pct: 9.469143, min_apr_pct: -89.352, max_apr_pct: 98.988, longs_paid_hours: 153, ...summary },
  ...over,
});

describe('stockpit funding', () => {
  it('reads the 7-day summary', () => {
    const f = readFunding(answer(), now)!;
    expect(f).toMatchObject({ hours: 168, longs_paid_hours: 153, avg_apr_pct: 9.5, source: 'Stockpit' });
  });

  it('drops missing, odd, short or old readings', () => {
    expect(readFunding(null, now)).toBeNull();
    expect(readFunding(answer({ summary: null }), now)).toBeNull();
    expect(readFunding(answer({}, { hours: 12, longs_paid_hours: 6 }), now)).toBeNull();
    expect(readFunding(answer({}, { longs_paid_hours: 200 }), now)).toBeNull();
    expect(readFunding(answer({}, { avg_apr_pct: 'x' }), now)).toBeNull();
    expect(readFunding(answer({ read_at: '2026-12-21T05:00:00Z' }), now)).toBeNull();
  });

  it('covers the watchlist stocks with a Lighter perp only', () => {
    expect(FUNDING_FOR.has('NVDA')).toBe(true);
    expect(FUNDING_FOR.has('WALLET')).toBe(false);
  });

  it('says on the call page that it is background only', () => {
    const line = fundingLine(readFunding(answer(), now));
    expect(line).toContain('Longs paid shorts in 153 of 168 hours');
    expect(line).toContain('+9.5% a year');
    expect(line).toContain('not part of this call');
    expect(fundingLine(null)).toBe('');
    expect(fundingLine(readFunding(answer({}, { avg_apr_pct: -3.21 }), now))).toContain('-3.2% a year');
  });
});
