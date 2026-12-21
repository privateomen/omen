import { describe, expect, it } from 'vitest';
import { SHIPS, changelogMain, changelogRss, shipped } from '../src/changelog';

const at = (iso: string) => Date.parse(iso) / 1000;

describe('changelog', () => {
  it('keeps a ship dated ahead off the page and the feed until its day begins', () => {
    const before = at('2026-12-20T23:59:59Z'), after = at('2026-12-21T00:00:00Z');
    for (const out of [changelogMain, changelogRss]) {
      expect(out(before)).not.toContain('christmas-2026');
      expect(out(after)).toContain('christmas-2026');
    }
  });

  it('dates the feed by the newest ship it shows', () => {
    expect(changelogRss(at('2026-12-16T00:00:00Z'))).toContain('<lastBuildDate>Tue, 15 Dec 2026 12:00:00 GMT</lastBuildDate>');
  });

  it('lists newest first, with every id once', () => {
    const dates = SHIPS.map((s) => s.date);
    expect(dates).toEqual([...dates].sort().reverse());
    expect(new Set(SHIPS.map((s) => s.id)).size).toBe(SHIPS.length);
    expect(shipped(at('2026-12-31T00:00:00Z'))).toHaveLength(SHIPS.length);
  });
});
