import { describe, expect, it } from 'vitest';
import { computeLine, readIndex } from '../src/flopx';

const NOW = 1797_400_000;
const answer = (over: Record<string, unknown> = {}, gpu: Record<string, unknown> = {}) => ({
  updatedAt: new Date((NOW - 120) * 1000).toISOString(),
  gpus: [{ gpu: 'B200', label: 'B200', index: 8.55 }, { gpu: 'H100_SXM', label: 'H100 SXM', index: 2.7751, ...gpu }],
  ...over,
});

describe('FLOPX index', () => {
  it('reads the H100 figure, rounded to cents', () => {
    expect(readIndex(answer(), NOW)).toEqual({ gpu: 'H100 SXM', usd_hr: 2.78, at: NOW - 120, source: 'FLOPX', url: 'https://flopx.xyz' });
  });
  it('leaves out an old, odd or missing figure', () => {
    expect(readIndex(answer({ updatedAt: new Date((NOW - 3 * 3600) * 1000).toISOString() }), NOW)).toBeNull();
    expect(readIndex(answer({}, { index: 0 }), NOW)).toBeNull();
    expect(readIndex(answer({}, { index: '2.7' }), NOW)).toBeNull();
    expect(readIndex(answer({ gpus: [] }), NOW)).toBeNull();
    expect(readIndex(null, NOW)).toBeNull();
  });
  it('says on the page that the figure is not part of the call', () => {
    const line = computeLine(readIndex(answer(), NOW));
    expect(line).toContain('$2.78 per GPU-hour');
    expect(line).toContain('not part of this call');
    expect(computeLine(null)).toBe('');
  });
});
