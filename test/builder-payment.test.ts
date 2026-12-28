import { beforeEach, expect, it, vi } from 'vitest';
import { translate } from '../web/builder';
import { chatOffer, signTransfer, displayUSDG } from '../web/payment';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { studioChat, studioKey } from '../web/studio';

vi.mock('../web/studio',()=>({studioKey:vi.fn(),studioChat:vi.fn()}));

const offer={
  scheme:'exact', network:'eip155:4663', amount:'30000', maxTimeoutSeconds:600,
  asset:'0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168', payTo:'0x39BC3261547ad2b4f44C673B324Fb4Be782D7697',
  extra:{name:'Global Dollar',version:'1'}
};
const challenge={status:402,body:{error:{code:'payment_required'},accepts:[offer]}};
const rules={asset:'stocks',side:'both' as const,level:3,limit:'single' as const,fee:0.1,size:250};
const chat=vi.mocked(studioChat);
const authorize=vi.fn();
const tx='0x'+'a'.repeat(64);
function reply(answer:string){
  return {status:200,body:{completion:{},paid:{tx},run:{receipts:['rcpt-abc']}},
    open:async()=>({choices:[{message:{content:answer}}]})};
}
const run=()=>translate(['NVDA'],rules,[{question:'First',answer:'EDIT level=3'}],'Hanya BUY',new AbortController().signal,authorize);
beforeEach(()=>{
  vi.resetAllMocks();
  vi.mocked(studioKey).mockResolvedValue({quoted:true,bound:true,public_key:'a'.repeat(64)});
  authorize.mockResolvedValue('signed-once');
});

it.each([{network:'eip155:1'},{asset:offer.payTo},{payTo:offer.asset},{amount:'30001'},{amount:30000},
  {scheme:'upto'},{maxTimeoutSeconds:601},{extra:{name:'Global Dollar',version:'2'}},{extra:null}])('rejects mismatched Studio terms %j before requesting a wallet',async bad=>{
  chat.mockResolvedValueOnce({...challenge,body:{...challenge.body,accepts:[{...offer,...bad}]}});
  await expect(run()).rejects.toThrow('verify');
  expect(authorize).not.toHaveBeenCalled();
});
it('leaves the wallet alone for a free response',async()=>{
  chat.mockResolvedValueOnce(reply('EDIT side=BUY'));
  expect((await run()).payment).toBeNull();
  expect(authorize).not.toHaveBeenCalled();
});
it('sends the same conversation once with payment and applies only the approved fields',async()=>{
  chat.mockResolvedValueOnce(challenge).mockResolvedValueOnce(reply('OK\nEDIT side=BUY'));
  const out=await run();
  expect(authorize).toHaveBeenCalledOnce();
  expect(authorize.mock.calls[0][0]).toEqual(offer);
  expect(chat).toHaveBeenCalledTimes(2);
  expect(chat.mock.calls[1][2]).toEqual(chat.mock.calls[0][2]);
  expect(chat.mock.calls[1][2][0].content).toContain('First');
  expect(chat.mock.calls[0][3]?.payment).toBeUndefined();
  expect(chat.mock.calls[1][3]?.payment).toBe('signed-once');
  expect(out.rules).toEqual({...rules,side:'BUY'});
  expect(out.payment?.url).toBe('https://robinhoodchain.blockscout.com/tx/'+tx);
  expect(out.receipt).toContain('rcpt-abc');
});
it('keeps the receipt if the paid response cannot be applied',async()=>{
  chat.mockResolvedValueOnce(challenge).mockResolvedValueOnce(reply('EDIT size=997'));
  const out=await run();
  expect(out.rules).toEqual(rules);
  expect(out.reply).toBe('EDIT size=997');
  expect(out.warning).toContain('unchanged');
  expect(out.payment?.url).toContain(tx);
});
it('retains a plain-language answer and receipt without adding a malformed command to the next prompt',async()=>{
  const text='Pilih satu saham dulu. Mau NVDA atau TSLA?';
  chat.mockResolvedValueOnce(challenge).mockResolvedValueOnce(reply(text));
  const out=await run();
  expect(out.reply).toEqual(text);
  expect(out.rules).toEqual(rules);
  expect(out.answer).toBe('');
  expect(out.payment?.url).toContain(tx);
  expect(out.receipt).toContain('rcpt-abc');
  expect(chat).toHaveBeenCalledTimes(2);
});
it('retains the transaction link without displaying unreadable content on decryption failure',async()=>{
  chat.mockResolvedValueOnce(challenge).mockResolvedValueOnce({...reply('private'),open:async()=>{throw Error('decryption failed')}});
  const out=await run();
  expect(out.reply).toBe('');
  expect(out.warning).toContain('encrypted reply');
  expect(out.payment?.url).toContain(tx);
  expect(out.rules).toEqual(rules);
});
it('keeps the wallet closed after a cancellation',async()=>{
  chat.mockResolvedValueOnce(challenge);
  authorize.mockResolvedValueOnce(null);
  await expect(run()).rejects.toThrow('cancelled');
  expect(chat).toHaveBeenCalledOnce();
});
it.each([challenge,{status:502,body:{error:{code:'agents_unavailable'}}},null])('never retries a signed turn on payment or transport errors',async result=>{
  chat.mockResolvedValueOnce(challenge).mockResolvedValueOnce(result);
  await expect(run()).rejects.toThrow(/declined|unknown/);
  expect(chat).toHaveBeenCalledTimes(2);
  expect(authorize).toHaveBeenCalledOnce();
});
it('does not sign after the account changes or the user cancels',async()=>{
  const address='0x'+'b'.repeat(40);
  const request=vi.fn().mockResolvedValueOnce('0x1237').mockResolvedValueOnce('0x1237').mockResolvedValueOnce([offer.payTo]);
  await expect(signTransfer({request},address,offer)).rejects.toThrow('account');
  expect(request.mock.calls.flat().map(i=>i.method)).not.toContain('eth_signTypedData_v4');
  await expect(signTransfer({request},address,offer,AbortSignal.abort())).rejects.toThrow();
  expect(request).toHaveBeenCalledTimes(3);
  expect(chatOffer([offer])).toEqual(offer);
});
it('stops an underfunded payment before the wallet signature',async()=>{
  const address='0x'+'a'.repeat(40);
  const request=vi.fn(async ({method})=>{
    if(method==='eth_chainId')return '0x1237';
    if(method==='eth_accounts')return [address];
    if(method==='eth_call')return '0x752f';
    throw Error(method);
  });
  await expect(signTransfer({request},address,offer)).rejects.toThrow('0.029999 USDG');
  expect(displayUSDG(30000n)).toBe('0.03 USDG');
  expect(request.mock.calls.map(([r])=>r.method)).not.toContain('eth_signTypedData_v4');
});
it.each(['standard','parity','wrong signer'])('verifies the transfer for %s wallet signatures',async format=>{
  const payer=privateKeyToAccount(generatePrivateKey());
  const request=vi.fn(async ({method,params})=>{
    if(method==='eth_chainId')return '0x1237';
    if(method==='eth_accounts')return [payer.address];
    if(method==='eth_call')return '0x7530';
    if(method!=='eth_signTypedData_v4')throw Error(method);
    const wallet=format==='wrong signer'?privateKeyToAccount(generatePrivateKey()):payer;
    const signature=await wallet.signTypedData(JSON.parse(params[1]));
    return format==='parity'?signature.slice(0,-2)+(signature.endsWith('1b')?'00':'01'):signature;
  });
  const result=signTransfer({request},payer.address,offer);
  if(format==='wrong signer'){
    await expect(result).rejects.toThrow('does not match');
    return;
  }
  const {payload,accepted}=JSON.parse(atob(await result));
  expect(accepted).toEqual(offer);
  expect(payload.signature).toMatch(/(1b|1c)$/);
  expect(payload.authorization.from).toBe(payer.address);
  expect(payload.authorization.value).toBe('30000');
});
it('shows a useful error if OffRouter reports a changed balance after signing',async()=>{
  chat.mockResolvedValueOnce(challenge).mockResolvedValueOnce({status:402,body:{error:{code:'payment_unfunded'}}});
  await expect(run()).rejects.toThrow('less than 0.03 USDG');
  expect(authorize).toHaveBeenCalledOnce();
  expect(chat).toHaveBeenCalledTimes(2);
});
it('shows a decryptable answer even if payment confirmation is incomplete',async()=>{
  const result=reply('OK\nEDIT side=BUY');
  chat.mockResolvedValueOnce(challenge).mockResolvedValueOnce({...result,status:502,body:{completion:{}}});
  const out=await run();
  expect(out.reply).toBe('OK');
  expect(out.warning).toContain('unconfirmed');
  expect(out.payment).toBeNull();
  expect(chat).toHaveBeenCalledTimes(2);
});
