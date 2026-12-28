import { studioChat, studioKey } from './studio';
import { amountLabel, CHAIN, chatOffer, paymentError, type Accept } from './payment';
export { checkout } from './checkout';
import { instruction, proposal, unsupported, type Exchange, type Rules } from './strategy';

const api = 'https://offrouter.org';

type Pay = (offer:Accept, signal:AbortSignal)=>Promise<string|null>;
export async function translate(symbols: string[], current: Rules, recent: Exchange[], question: string, signal: AbortSignal, pay?: Pay) {
  const problem = unsupported(question, symbols);
  if (problem) throw Error(problem);
  const freeSignal=AbortSignal.any([signal,AbortSignal.timeout(90000)]);
  const key = await studioKey(api, freeSignal).catch(()=>null);
  if (!key?.quoted || !key.bound) throw Error('Could not match the chat key to its hardware report. Nothing sent.');
  const content = instruction(symbols, current, recent, question);
  const messages=[{role:'user' as const,content}];
  const ask = () => studioChat(api, key, messages, { signal:freeSignal }).catch(()=>null);
  let result = await ask();
  if (result?.status === 502 && result.body?.error?.code === 'agents_unavailable' && !signal.aborted) {
    await new Promise(resolve=>setTimeout(resolve,1200));
    if (!signal.aborted) result = await ask();
  }
  let signed=false;
  if (result?.status === 402) {
    const offer=chatOffer(result.body?.accepts);
    if (!offer || result.body?.error?.code!=='payment_required' || !pay)
      throw Error('Free chat messages are used up. Could not verify the payment terms. Continue with the form.');
    const payment=await pay(offer,signal);
    if (!payment || signal.aborted) throw Error('Payment cancelled. Your message is still here.');
    signed=true;
    // A lost response may still have settled. Never retry a signed turn.
    const paidSignal=AbortSignal.any([signal,AbortSignal.timeout(offer.maxTimeoutSeconds*1000)]);
    result=await studioChat(api,key,messages,{payment,signal:paidSignal}).catch(()=>null);
    const code=result?.body?.error?.code;
    if (!result?.body?.paid && !result?.body?.completion) {
      if (result?.status===402) throw Error(paymentError(code));
      const detail=typeof code==='string' && /^[a-z][a-z0-9_]{1,56}$/.test(code)?' ('+code+')':'';
      throw Error('Payment status unknown'+detail+'. Check wallet activity before signing again. Your draft is unchanged.');
    }
  }
  const tx=result?.body?.paid?.tx;
  const payment=signed && typeof tx==='string' && /^0x[0-9a-f]{64}$/i.test(tx)
    ? {label:'Paid · '+amountLabel,url:CHAIN.explorer+'/tx/'+tx} : null;
  const receipt = result?.body?.run?.receipts?.at?.(-1);
  const info={
    payment,
    receipt: typeof receipt === 'string' && /^rcpt-[a-z0-9-]+$/i.test(receipt) ? api+'/v1/private/receipts/'+receipt : '',
    remaining: signed ? 0 : Number.isSafeInteger(result?.body?.free_left) && result.body.free_left>=0 ? result.body.free_left : null,
    warning:signed && !payment?'Payment unconfirmed. Check your wallet before signing again.':''
  };
  const failed=(message:string)=>{
    if (!signed) throw Error(message);
    return {...info, rules:current, reply:'',answer:'',warning:[message,info.warning].filter(Boolean).join(' ')};
  };
  if (result?.status === 429 && !signed) throw Error('OffRouter is busy. Wait a moment before sending again.');
  if ((!signed && result?.status !== 200) || !result?.body?.completion || !result.open)
    return failed('OffRouter could not answer. Your rules are unchanged.');
  const opened = await result.open(result.body.completion).catch(()=>null);
  const answer = opened?.choices?.[0]?.message?.content;
  if (typeof answer !== 'string' || !answer.trim()) return failed('Could not open the encrypted reply. No changes made.');
  try {
    return {...info,...proposal(answer,current,symbols),answer};
  } catch {
    // A readable answer is still useful when its proposed edit cannot be applied.
    const warning=['Omen did not return a supported edit. Your rules are unchanged.',info.warning].filter(Boolean).join(' ');
    return {...info,rules:current,reply:answer.trim(),answer:'',warning};
  }
}
