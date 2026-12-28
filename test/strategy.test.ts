import { afterEach, expect, it, vi } from 'vitest';
import { instruction, proposal, unsupported, type Rules } from '../web/strategy';
import { translate } from '../web/builder';

const rules: Rules = { asset:'all', side:'both', limit:'single', level:0, size:100, fee:0 };
const symbols = ['NVDA','TSLA','WALLET'];
const controller = new AbortController();

it('preserves prior settings across edits and clarifying questions',()=>{
  const draft = proposal('Permintaan Anda telah diperbarui.\nEDIT asset=stocks side=BUY level=4 size=250 fee=0.2\n',rules,symbols);
  expect(draft.rules).toEqual({...rules,asset:'stocks',side:'BUY',level:4,size:250,fee:0.2});
  const refined=proposal('EDIT limit=repeat fee=0.1',draft.rules,symbols);
  expect(refined.rules).toEqual({...draft.rules,limit:'repeat',fee:0.1});
  expect(proposal('Which token?\nEDIT none',refined.rules,symbols)).toEqual({reply:'Which token?',rules:refined.rules});
  expect(rules.asset).toBe('all');
});
it.each(['BUY NVDA','EDIT size=75','EDIT asset=BTC','EDIT side=BUY leverage=2','EDIT level=1 level=5','EDIT asset=all\nEDIT fee=0','EDIT fee=0.1%','EDIT side=BUY name=Oops','EDIT __proto__=1','EDIT level=6','EDIT limit=repeat;'])('rejects the entire invalid edit %s',answer=>{
  expect(()=>proposal(answer,rules,symbols)).toThrow();
  expect(rules.side).toBe('both');
});
it('rejects common unsupported requests locally and accepts decimal commas',()=>{
  for(const q of ['NVDA dan TSLA','pakai cut loss','stop-loss at 5%','size $75','fee 0,25%'])expect(unsupported(q,symbols)).toBeTruthy();
  for(const q of ['Hanya BUY saham, conviction minimal 4, $250 per call dan biaya 0,2%.','Only NVDA $1,000, fee 0.5%'])expect(unsupported(q,symbols)).toBe('');
});
it('sends only three recent exchanges for context',()=>{
  const prompt=instruction(symbols,rules,['oldest','one','two','three'].map(question=>({question,answer:'EDIT none'})),'Change direction');
  expect(prompt).not.toContain('oldest');
  expect(prompt).toContain('three');
  expect(prompt).toContain('NVDA');
});
afterEach(()=>vi.unstubAllGlobals());
const pk='a'.repeat(64);
const report_data=pk+'0'.repeat(64);
const key={algo:'x25519-aes-256-gcm-hkdf-sha256',public_key:pk,report_data,quote:'0400'+'0'.repeat(1132)+report_data};
const ask=()=>translate(symbols,rules,[],'Private phrase',controller.signal);
it('stops before posting when a key does not match the quote',async()=>{
  const mock=vi.fn().mockResolvedValue(Response.json({...key,public_key:'b'.repeat(64)}));
  vi.stubGlobal('fetch',mock);
  await expect(ask()).rejects.toThrow('Nothing sent');
  expect(mock).toHaveBeenCalledTimes(1);
});
it('retries a temporary Studio failure once with fresh ciphertext',async()=>{
  const unavailable=()=>Response.json({status:502,body:{error:{code:'agents_unavailable'}}});
  const mock=vi.fn().mockResolvedValueOnce(Response.json(key)).mockResolvedValueOnce(unavailable()).mockResolvedValueOnce(unavailable());
  vi.stubGlobal('fetch',mock);
  await expect(ask()).rejects.toThrow('could not answer');
  expect(mock).toHaveBeenCalledTimes(3);
  expect(mock.mock.calls[1][1].body).not.toBe(mock.mock.calls[2][1].body);
});
it.each([402,502,200])('only posts ciphertext and rejects unpaid, failed and plaintext replies (%d)',async status=>{
  const fake={status,body:{completion:{choices:[{message:{content:'EDIT side=BUY'}}]}}};
  const mock=vi.fn().mockResolvedValueOnce(Response.json(key)).mockResolvedValueOnce(Response.json(fake,{status}));
  vi.stubGlobal('fetch',mock);
  await expect(ask()).rejects.toThrow(status===402?'Free chat':status===502?'could not answer':'encrypted reply');
  expect(mock).toHaveBeenCalledTimes(2);
  const [url,options]=mock.mock.calls[1];
  expect(url).toMatch(/^https:\/\/offrouter\.org\/v1\/studio\/agents\/0x[a-f0-9]+\/chat$/);
  expect(options.credentials).toBe('omit');
  expect(options.referrerPolicy).toBe('no-referrer');
  expect(options.body).not.toContain('Private phrase');
  const body=JSON.parse(options.body);
  expect(Object.keys(body)).toEqual(['e2ee','messages']);
  expect(body.messages[0].content).toMatch(/^[a-f0-9]+$/);
});
