import { describe, expect, it } from 'vitest';
import { TOOL_FIRST, askTask, headline, parseAnswer, scanTask, STARTING_WATCHLIST, type TaskResult } from '../src/omen';
import { FAULT_WAIT_MS, PART_TRIES, SCAN_DEADLINE_MS, joinAnswers, nextGo, parts, runParts } from '../src/scan';

const ok = (answer: string): TaskResult => ({ ok: true, answer, run_at: 7, spent: 0.01 });
const bad = (code: string): TaskResult => ({ ok: false, code, spent: 0.01 });
const part = (name: string, startLean = false) => ({ startLean, full: async () => `${name}:full`, lean: async () => `${name}:lean` });

/** Runs parts against scripted answers, and keeps what was sent and how long it waited. */
async function go(names: string[], script: TaskResult[], tick = 0, startLean = false) {
  const sent: string[] = [];
  const waits: number[] = [];
  let t = 0;
  const r = await runParts(names.map((n) => part(n, startLean)), async (task) => { sent.push(task); t += tick; return script.shift()!; }, { sleep: async (ms) => { waits.push(ms); }, clock: () => t });
  return { r, sent, waits };
}

describe('parts', () => {
  it('covers every token once, in order', () => {
    expect(parts(STARTING_WATCHLIST)).toHaveLength(1);
    const p = parts(STARTING_WATCHLIST, 5);
    expect(p.map((x) => Object.keys(x).length)).toEqual([5, 5]);
    expect(p.flatMap((x) => Object.keys(x))).toEqual(Object.keys(STARTING_WATCHLIST));
  });
  it('names only its own tokens in the task', () => {
    const [first] = parts(STARTING_WATCHLIST, 5);
    const task = scanTask(first);
    expect(task).toContain('NVDA');
    expect(task).not.toContain('AAPL');
  });
  it('asks for a tool first when the numbers are already in the task', () => {
    expect(scanTask(STARTING_WATCHLIST, 'brief', 'NVDA $1')).toMatch(new RegExp(`${TOOL_FIRST}$`));
    expect(askTask('NVDA', STARTING_WATCHLIST, '', 'NVDA $1')).toMatch(new RegExp(`${TOOL_FIRST}$`));
    expect(scanTask(STARTING_WATCHLIST)).not.toContain(TOOL_FIRST);
  });
});

describe('runParts', () => {
  it('sends each part once when all goes well, and adds up the cost', async () => {
    const { r, sent, waits } = await go(['a', 'b'], [ok('A'), ok('B')]);
    expect(sent).toEqual(['a:full', 'b:full']);
    expect(r).toMatchObject({ answers: ['A', 'B'], run_at: 7, codes: [], tries: 2 });
    expect(r.spent).toBeCloseTo(0.02);
    expect(waits).toEqual([]);
  });
  it('waits and sends the same task again after a payment fault', async () => {
    const { sent, waits, r } = await go(['a'], [bad('model_402'), ok('A')]);
    expect(sent).toEqual(['a:full', 'a:full']);
    expect(waits).toEqual([FAULT_WAIT_MS]);
    expect(r.codes).toEqual([]);
  });
  it('goes lean at once after an unusable answer', async () => {
    const { sent, waits } = await go(['a'], [bad('no_action'), bad('no_action'), ok('A')]);
    expect(sent).toEqual(['a:full', 'a:lean', 'a:lean']);
    expect(waits).toEqual([]);
  });
  it('keeps the other part when one fails every go', async () => {
    const { r } = await go(['a', 'b'], [...Array(PART_TRIES)].map(() => bad('no_action')).concat(ok('B')));
    expect(r.answers).toEqual(['B']);
    expect(r.codes).toEqual(['no_action']);
  });
  it('does not repeat a lean task Studio refused on cost, nor a scan with no credits', async () => {
    expect((await go(['a'], [bad('model_too_expensive')], 0, true)).sent).toEqual(['a:lean']);
    expect((await go(['a'], [bad('no_credits')])).sent).toEqual(['a:full']);
  });
  it('starts nothing new past the deadline', async () => {
    const { sent, r } = await go(['a', 'b'], [ok('A')], SCAN_DEADLINE_MS + 1);
    expect(sent).toEqual(['a:full']);
    expect(r.codes).toEqual(['out_of_time']);
  });
  it('knows which faults pass on their own', () => {
    expect(['model_402', 'model_500', 'agents_unavailable'].map((c) => nextGo(c, false))).toEqual(['wait', 'wait', 'wait']);
    expect(nextGo('timeout', false)).toBe('stop');
  });
});

describe('joinAnswers', () => {
  const block = (s: string, risk: string) => `${s}  $202.26  (24h -0.65%)  liq $1.10M  vol $2.62M\nCall: WAIT   Entry: 198.00 to 201.00   Invalidation: 194.00   Conviction: 2/5\nWhy: Quiet. Risk: ${risk}`;
  it('reads as one scan: one headline, all blocks, no leftovers in the last field', () => {
    const joined = joinAnswers([
      `**The omen: quiet.**\n\n${block('NVDA', 'Thin.')}\n\nNot financial advice.`,
      `The omen: loud.\n\n${block('AAPL', 'News.')}\n\nNot financial advice.`,
    ]);
    const calls = parseAnswer(joined);
    expect(headline(joined)).toBe('The omen: quiet.');
    expect(calls.map((c) => c.symbol)).toEqual(['NVDA', 'AAPL']);
    expect(calls.map((c) => c.risk)).toEqual(['Thin.', 'News.']);
  });
});
