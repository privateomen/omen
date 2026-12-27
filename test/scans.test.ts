import { expect, it } from 'vitest';
import { scanWeeks } from '../src/scans';

const t = (s: string) => Date.parse(`${s}Z`) / 1000;
/** Every slot of the week from Monday 14 Dec 2026, a minute after it opens. */
const full = Array.from({ length: 42 }, (_, i) => ({ at: t('2026-12-14T00:31:00') + i * 14_400, ok: 1 }));

it('counts a retry as a second scan in the same slot', () => {
  const runs = [...full, { at: t('2026-12-15T04:46:00'), ok: 1 }].map((r) => (r.at === t('2026-12-15T04:31:00') ? { ...r, ok: 0 } : r));
  expect(scanWeeks(runs, t('2026-12-21T00:00:00'))[1]).toEqual({
    start: '2026-12-14', end: '2026-12-21', running: false, scans: 43, usable: 42, usable_rate: 0.977, slots: 42, filled: 42,
  });
});

it('counts a slot that failed, and one with no scan at all, as missed', () => {
  const runs = full.filter((_, i) => i !== 10).map((r, i) => (i === 3 ? { ...r, ok: 0 } : r));
  expect(scanWeeks(runs, t('2026-12-21T00:00:00'))[1]).toMatchObject({ scans: 41, usable: 40, slots: 42, filled: 40 });
});

it('does not count a slot that is still being scanned', () => {
  const runs = full.slice(0, 2);
  expect(scanWeeks(runs, t('2026-12-14T08:35:00'))[0]).toMatchObject({ running: true, slots: 2, filled: 2 });
  expect(scanWeeks(runs, t('2026-12-14T09:00:00'))[0]).toMatchObject({ slots: 3, filled: 2 });
});

it('starts the first week at the first logged scan', () => {
  expect(scanWeeks(full.slice(39), t('2026-12-20T23:00:00'))).toMatchObject([{ start: '2026-12-14', slots: 3, filled: 3 }]);
  expect(scanWeeks([], t('2026-12-20T23:00:00'))).toEqual([]);
});
