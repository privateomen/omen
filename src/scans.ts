// How steady the scans are, week by week (27 Dec 2026): /api/record v2.scan_weeks
// and the table under "Which model" on /record. A scan is due at :30 every four
// hours UTC; one that fails is tried again at :45 and logged as a second scan. So
// a week is counted twice: scans that gave calls, and slots that got any.
import { weekStart } from './week';

const WEEK = 7 * 86_400;
const SLOT = 4 * 3600;
/** The first slot of a UTC day starts at 00:30. */
const FIRST = 1800;
/** A slot with no calls yet counts as missed only once its retry has had time to end. */
const GRACE = 1800;

export type ScanRun = { at: number; ok: number };
export type ScanWeek = { start: string; end: string; running: boolean; scans: number; usable: number; usable_rate: number; slots: number; filled: number };

const slotOf = (t: number) => Math.floor((t - FIRST) / SLOT);
const iso = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);

/** Newest week first. The first week starts at the first logged scan, not at its Monday. */
export function scanWeeks(runs: ScanRun[], now: number): ScanWeek[] {
  if (!runs.length) return [];
  const first = Math.min(...runs.map((r) => r.at));
  const weeks: ScanWeek[] = [];
  for (let start = weekStart(now); start + WEEK > first; start -= WEEK) {
    const end = start + WEEK;
    const mine = runs.filter((r) => r.at >= start && r.at < end);
    const usable = mine.filter((r) => r.ok);
    const got = new Set(usable.map((r) => slotOf(r.at)));
    let slots = 0;
    for (let s = Math.max(slotOf(first), slotOf(start) + 1); FIRST + s * SLOT < end; s++) {
      if (got.has(s) || FIRST + s * SLOT + GRACE <= now) slots++;
    }
    weeks.push({
      start: iso(start), end: iso(end), running: now < end,
      scans: mine.length, usable: usable.length, usable_rate: mine.length ? Math.round((usable.length / mine.length) * 1000) / 1000 : 0,
      slots, filled: got.size,
    });
  }
  return weeks;
}

export const loadScanWeeks = async (db: D1Database, now: number): Promise<ScanWeek[]> =>
  scanWeeks((await db.prepare('SELECT at, ok FROM scan_runs').all<ScanRun>()).results, now);
