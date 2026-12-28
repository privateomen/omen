export type Rules = { asset: string; side: 'both'|'BUY'|'SELL'; limit: 'single'|'repeat'; level: number; size: number; fee: number };
export type Exchange = { question: string; answer: string };

export function instruction(symbols: string[], current: Rules, recent: Exchange[], question: string) {
  return `Use the Studio final answer action as instructed by your system. Inside that action help me edit an Omen Lab paper strategy. Translate my latest request into filters on Omen's recorded BUY/SELL calls. No market forecast, external calls, orders, returns or trading advice.
In the answer field write one short sentence in my language, then exactly one line starting with EDIT followed by only the requested changes like EDIT side=SELL size=50. No markdown.
Allowed fields and exact values:
asset: "all", "stocks" (stock tokens only), or ONE of ${JSON.stringify(symbols)}
side: "both", "BUY", "SELL"
limit: "single" (one open position per token) or "repeat" (allow overlap)
level: minimum conviction 0 (any), 1, 2, 3, 4 or 5
size: USD per call 50, 100, 250, 500 or 1000
fee: round trip percent 0, 0.1, 0.2, 0.5 or 1
If any part is unsupported (custom exits, dates, price triggers, other values), unclear, or just a question, return EDIT none and explain or ask a question. Never approximate. Lab always uses Omen's recorded closes.
Recent conversation: ${JSON.stringify(recent.slice(-3))}
Current rules: ${JSON.stringify(current)}
Latest request: ${JSON.stringify(question)}
Now respond using your required Studio action format. Put the sentence and EDIT line inside the final answer action, never as raw text.`;
}

const choices = {
  side: ['both','BUY','SELL'], limit: ['single','repeat'], level: [0,1,2,3,4,5],
  size: [50,100,250,500,1000], fee: [0,0.1,0.2,0.5,1],
};

export function proposal(answer: string, current: Rules, symbols: string[]) {
  const allowed = new Map<string, readonly (string | number)[]>(Object.entries({
    asset: ['all','stocks',...symbols], ...choices,
  }));
  const invalid = 'Omen did not return a supported edit. Try one change at a time. Your rules are unchanged.';
  if (typeof answer !== 'string' || answer.length > 1500) throw Error(invalid);
  const lines = answer.trim().split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
  const edit = lines.pop()?.match(/^EDIT\s+(.+)$/);
  if (!edit || lines.some(line=>/^EDIT\b/.test(line))) throw Error(invalid);
  const reply = lines.join(' ');
  const rules = { ...current };
  if (edit[1] === 'none') return { reply: reply || 'Which rule would you like to change?', rules };
  const seen = new Set<string>();
  for (const token of edit[1].split(/\s+/)) {
    const parts = token.split('=');
    const field = parts[0];
    const value = allowed.get(field)?.find(v=>String(v)===parts[1]);
    if (parts.length !== 2 || value === undefined || seen.has(field)) throw Error(invalid);
    seen.add(field);
    Object.assign(rules, { [field]: value });
  }
  return { reply: reply || 'Check the proposed rules below.', rules };
}

export function unsupported(text: string, symbols: string[]) {
  if (/\b(stop[ -]?loss|take[ -]?profit|trailing stop|leverage|shorting|rsi|macd|moving average|cut loss|batas rugi|stop harga)\b/i.test(text))
    return 'Lab uses the recorded entry and close. It can filter calls by token, direction and conviction. Remove custom triggers or leverage and try again.';
  const words = new Set(text.toUpperCase().match(/[A-Z0-9]+/g));
  if (symbols.filter(s=>words.has(s)).length > 1)
    return 'Choose one token, all stock tokens or the full watchlist. Lab cannot combine individual tokens yet.';
  for (const match of text.matchAll(/(?:\$|USD\s*)\s*([\d.,]+)|([\d.,]+)\s*%/gi)) {
    if (match[1] && !choices.size.includes(Number(match[1].replace(/[,.]$/, '').replace(/[.,]000$/, '000'))))
      return 'Choose $50, $100, $250, $500 or $1,000 per call.';
    if (match[2] && !choices.fee.includes(Number(match[2].replace(',', '.'))))
      return 'Lab supports round-trip fees of 0%, 0.1%, 0.2%, 0.5% or 1%.';
  }
  return '';
}
