import { parseSignature, serializeSignature, verifyTypedData, type Address, type Hex } from 'viem';

export const CHAIN = { id: 4663, hex: '0x1237', name: 'Robinhood Chain', rpc: 'https://rpc.mainnet.chain.robinhood.com', explorer: 'https://robinhoodchain.blockscout.com' };
export type Accept = { scheme: string; network: string; asset: string; amount: string; payTo: string; maxTimeoutSeconds: number; extra: { name: string; version: string } };
export type Eip1193 = { request(args: { method: string; params?: unknown[] }): Promise<any>; on?(event: string, fn: (...a: any[]) => void): void };
export type Found = { name: string; icon?: string; rdns?: string; provider: Eip1193 };
export const USDG = '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168';
export const OMEN = '0x39BC3261547ad2b4f44C673B324Fb4Be782D7697';
const price = '30000';
export const amountLabel = (Number(price)/1e6).toFixed(2)+' USDG';

// Chat is paid to the Studio agent. The site's Quick Ask recipient is a different wallet.
export function chatOffer(accepts: unknown): Accept | null {
  if (!Array.isArray(accepts)) return null;
  const a = accepts.find(a=>a?.scheme==='exact' && a.network==='eip155:'+CHAIN.id &&
    typeof a.asset==='string' && a.asset.toLowerCase()===USDG.toLowerCase() &&
    typeof a.payTo==='string' && a.payTo.toLowerCase()===OMEN.toLowerCase() &&
    a.amount===price && a.maxTimeoutSeconds===600 && a.extra?.name==='Global Dollar' && a.extra.version==='1');
  return a ? { scheme:a.scheme, network:a.network, asset:a.asset, amount:a.amount, payTo:a.payTo,
    maxTimeoutSeconds:a.maxTimeoutSeconds, extra:{ name:a.extra.name, version:a.extra.version } } : null;
}

const random32 = () => `0x${[...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('')}`;

const found: Found[] = [];
if (typeof window !== 'undefined') {
  window.addEventListener('eip6963:announceProvider', (e: any) => {
    const d = e.detail;
    if (typeof d?.provider?.request === 'function' && !found.some(f=>f.provider===d.provider || (f.rdns && f.rdns===d.info?.rdns))) {
      found.push({ name: String(d.info?.name || 'Wallet'), icon: d.info?.icon, rdns: d.info?.rdns, provider: d.provider });
    }
  });
  window.dispatchEvent(new Event('eip6963:requestProvider'));
}

export function wallets(): Found[] {
  const eth = (window as any).ethereum as Eip1193 | undefined;
  return found.length ? found : eth ? [{ name: 'Browser wallet', provider: eth }] : [];
}

export class WalletError extends Error {}

export function displayUSDG(value:bigint) {
  const digits=value.toString().padStart(7,'0');
  return digits.slice(0,-6)+'.'+digits.slice(-6).replace(/0{1,4}$/,'')+' USDG';
}

export function paymentError(code:unknown) {
  if (code==='payment_unfunded') return 'OffRouter found less than '+amountLabel+' in the paying wallet on Robinhood Chain. Check the selected account. No transfer was made.';
  const reason=typeof code==='string' && /^[a-z][a-z0-9_]{1,56}$/.test(code)?' ('+code+')':'';
  return 'OffRouter declined the payment'+reason+'. Check wallet activity before signing again.';
}

export async function checkFunds(eth:Eip1193,from:string,signal?:AbortSignal) {
  if (!/^0x[0-9a-f]{40}$/i.test(from)) throw new WalletError('Select a wallet account first.');
  signal?.throwIfAborted();
  const selected=await eth.request({method:'eth_chainId'});
  signal?.throwIfAborted();
  if (Number(selected)!==CHAIN.id) {
    try {
      await eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: CHAIN.hex }] });
    } catch (e: any) {
      if (e?.code !== 4902) throw e;
      signal?.throwIfAborted();
      await eth.request({ method: 'wallet_addEthereumChain', params: [{ chainId: CHAIN.hex, chainName: CHAIN.name, nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: [CHAIN.rpc], blockExplorerUrls: [CHAIN.explorer] }] });
      signal?.throwIfAborted();
      if (Number(await eth.request({method:'eth_chainId'}))!==CHAIN.id)
        await eth.request({ method:'wallet_switchEthereumChain',params:[{chainId:CHAIN.hex}] });
    }
  }
  signal?.throwIfAborted();
  const chain = await eth.request({method:'eth_chainId'});
  const accounts = await eth.request({method:'eth_accounts'});
  if (Number(chain)!==CHAIN.id || accounts?.[0]?.toLowerCase()!==from.toLowerCase()) throw new WalletError('Check the active account and network.');
  const data='0x70a08231'+from.slice(2).toLowerCase().padStart(64,'0');
  const raw=await eth.request({method:'eth_call',params:[{to:USDG,data},'latest']}).catch(()=>null);
  if (typeof raw!=='string' || !/^0x[0-9a-f]{1,64}$/i.test(raw)) throw new WalletError('Could not read your USDG balance. Check Robinhood Chain in your wallet.');
  const balance=BigInt(raw);
  if (balance<BigInt(price)) throw new WalletError(`${from.slice(0,6)}…${from.slice(-4)} holds ${displayUSDG(balance)} on Robinhood Chain. You need ${amountLabel} in this wallet. No signature requested.`);
  return balance;
}

export async function signTransfer(eth: Eip1193, from: string, offer: Accept, signal?: AbortSignal): Promise<string> {
  const accept=chatOffer([offer]);
  if (!accept) throw new WalletError('Wallet or payment terms invalid.');
  await checkFunds(eth,from,signal);
  signal?.throwIfAborted();
  const now = Math.floor(Date.now() / 1000);
  const authorization = { from, to: accept.payTo, value: accept.amount, validAfter: '0', validBefore: String(now + accept.maxTimeoutSeconds), nonce: random32() };
  const typed = {
    types: {
      EIP712Domain: [
        { name: 'name', type: 'string' },
        { name: 'version', type: 'string' },
        { name: 'chainId', type: 'uint256' },
        { name: 'verifyingContract', type: 'address' },
      ],
      TransferWithAuthorization: [
        { name: 'from', type: 'address' },
        { name: 'to', type: 'address' },
        { name: 'value', type: 'uint256' },
        { name: 'validAfter', type: 'uint256' },
        { name: 'validBefore', type: 'uint256' },
        { name: 'nonce', type: 'bytes32' },
      ],
    },
    domain: { name: accept.extra.name, version: accept.extra.version, chainId: CHAIN.id, verifyingContract: accept.asset },
    primaryType: 'TransferWithAuthorization',
    message: authorization,
  } as const;
  const signed = await eth.request({ method: 'eth_signTypedData_v4', params: [from, JSON.stringify(typed)] });
  signal?.throwIfAborted();
  if (typeof signed!=='string' || !/^0x[0-9a-f]{130}$/i.test(signed) || Date.now()/1000 >= Number(authorization.validBefore)-15)
    throw new WalletError('The wallet returned an invalid or expired signature. Nothing submitted.');
  // Wallets encode the recovery byte as either parity or 27/28. USDG expects 27/28.
  const signature=serializeSignature(parseSignature(signed as Hex));
  const valid=await verifyTypedData({
    primaryType:typed.primaryType, types:{TransferWithAuthorization:typed.types.TransferWithAuthorization},
    domain:{...typed.domain,verifyingContract:accept.asset as Address},address:from as Address,signature,
    message:{from:from as Address,to:accept.payTo as Address,value:BigInt(authorization.value),
      validAfter:0n,validBefore:BigInt(authorization.validBefore),nonce:authorization.nonce as Hex},
  }).catch(()=>false);
  if (!valid) throw new WalletError('The signature does not match this account and transfer. Nothing submitted.');
  signal?.throwIfAborted();
  return btoa(JSON.stringify({ x402Version: 2, accepted: accept, payload: { signature, authorization } }));
}
