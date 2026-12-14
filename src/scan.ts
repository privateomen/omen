// Running a scan with its own retries (14 Dec 2026). A long watchlist goes out in parts of PART_SIZE tokens, each with
// up to PART_TRIES goes, so one fault no longer costs the whole scan. The parts' answers are joined into one, read and
// saved as a single scan. Tokens still without a call are picked up by the retry cron (worker.ts, retry).

import type { TaskResult, Watchlist } from './omen';

export const PART_SIZE = 10;
/** Goes per part, the first included. Each costs about 0.01 USDG. */
export const PART_TRIES = 3;
/** How long to wait after a payment or model fault before the same task is sent again. */
export const FAULT_WAIT_MS = 40_000;
/** No new go starts after this long, so a scan is over before the retry cron, 15 minutes later. */
export const SCAN_DEADLINE_MS = 8 * 60_000;

/** The watchlist in parts, in its own order. */
export function parts(list: Watchlist, size = PART_SIZE): Watchlist[] {
  const all = Object.entries(list);
  const out: Watchlist[] = [];
  for (let i = 0; i < all.length; i += size) out.push(Object.fromEntries(all.slice(i, i + size)));
  return out;
}

/** What to do after a failed go: send the lean task, send the same one after a wait, or give up on this part. */
export function nextGo(code: string, wasLean: boolean): 'lean' | 'wait' | 'stop' {
  // Studio refused the task for its length or cost: the same one again would be refused again.
  if (code === 'invalid_task' || code === 'model_too_expensive') return wasLean ? 'stop' : 'lean';
  if (code === 'no_action') return 'lean';
  // model_402 is a payment that did not settle in time. It has passed on every later try so far.
  if (/^model_(402|429|5\d\d)$/.test(code) || code === 'model_no_answer' || code === 'agents_unavailable') return 'wait';
  // no_credits, timeout and anything unknown: the retry cron has its own go.
  return 'stop';
}

export type Part = { full: () => Promise<string>; lean: () => Promise<string>; startLean?: boolean };
export type PartsResult = { answers: string[]; run_at: number | null; spent: number | null; codes: string[]; tries: number };

/** Run the parts one after the other: they are paid from one wallet. `codes` holds the last error of each part that failed. */
export async function runParts(
  list: Part[],
  run: (task: string) => Promise<TaskResult>,
  deps: { sleep: (ms: number) => Promise<unknown>; clock: () => number; onFail?: (code: string, lean: boolean) => Promise<unknown> | unknown },
): Promise<PartsResult> {
  const started = deps.clock();
  const out: PartsResult = { answers: [], run_at: null, spent: null, codes: [], tries: 0 };
  for (const part of list) {
    let lean = !!part.startLean;
    let code: string | null = null;
    for (let go = 0; go < PART_TRIES; go++) {
      if (deps.clock() - started > SCAN_DEADLINE_MS) { code ??= 'out_of_time'; break; }
      const r = await run(await (lean ? part.lean() : part.full()));
      out.tries++;
      if (r.spent != null) out.spent = (out.spent ?? 0) + r.spent;
      if (r.ok) {
        out.answers.push(r.answer);
        out.run_at ??= r.run_at;
        code = null;
        break;
      }
      code = r.code;
      await deps.onFail?.(r.code, lean);
      const next = nextGo(r.code, lean);
      if (next === 'stop') break;
      if (next === 'lean') lean = true;
      else if (go < PART_TRIES - 1) await deps.sleep(FAULT_WAIT_MS);
    }
    if (code) out.codes.push(code);
  }
  return out;
}

/** The parts' answers as one: the first headline on top, then every part's blocks, without the other headlines and the sign-offs. */
export function joinAnswers(answers: string[]): string {
  const isHead = (l: string) => /^\**The omen:/i.test(l.trim());
  const isSignOff = (l: string) => /^\W*Not financial advice/i.test(l.trim());
  const head = answers.flatMap((a) => a.split('\n')).find(isHead);
  const blocks = answers.map((a) => a.split('\n').filter((l) => !isHead(l) && !isSignOff(l)).join('\n').trim());
  return [head?.trim(), ...blocks].filter(Boolean).join('\n\n');
}
