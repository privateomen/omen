import { amountLabel, CHAIN, wallets, signTransfer, checkFunds, displayUSDG, WalletError, type Accept } from './payment';

export function checkout(offer: Accept, signal: AbortSignal): Promise<string | null> {
  signal.throwIfAborted();
  const dialog=document.querySelector<HTMLDialogElement>('#pay-chat')!;
  const list=dialog.querySelector<HTMLSelectElement>('select')!;
  const confirm=dialog.querySelector<HTMLButtonElement>('#pay-sign')!;
  const cancel=dialog.querySelector<HTMLButtonElement>('#pay-cancel')!;
  const note=dialog.querySelector<HTMLElement>('#pay-note')!;
  const to=dialog.querySelector<HTMLAnchorElement>('#pay-to')!;
  const choices=wallets();
  const attempt=new AbortController();
  const active=AbortSignal.any([signal,attempt.signal]);
  list.replaceChildren(...choices.map((w,i)=>new Option(w.name,String(i))));
  list.parentElement!.hidden=!choices.length;
  list.disabled=false;
  to.textContent=offer.payTo;
  to.href=CHAIN.explorer+'/address/'+offer.payTo;
  let account='';
  const reset=()=>{
    account='';
    confirm.textContent='Connect & check USDG';
    note.textContent='';
  };
  reset();
  list.onchange=reset;
  confirm.hidden=!choices.length;
  confirm.disabled=false;
  note.textContent=choices.length?'':'No wallet detected. Open Lab in a wallet browser or use a browser wallet extension.';
  return new Promise(resolve=>{
    let finished=false;
    function finish(payment: string|null) {
      if (finished) return;
      finished=true;
      attempt.abort();
      signal.removeEventListener('abort',stop);
      dialog.oncancel=cancel.onclick=confirm.onclick=null;
      list.onchange=null;
      dialog.close();
      list.replaceChildren();
      resolve(payment);
    }
    function stop(){ finish(null); }
    dialog.oncancel=e=>{e.preventDefault();stop()};
    signal.addEventListener('abort',stop,{once:true});
    cancel.onclick=stop;
    confirm.onclick=async()=>{
      if (confirm.disabled || finished) return;
      const eth=choices[list.selectedIndex]?.provider;
      if (!eth) return;
      confirm.disabled=list.disabled=true;
      note.textContent=account?'Check the amount and recipient in your wallet.':'Checking the selected account on Robinhood Chain…';
      try {
        if (!account) {
          const accounts=await eth.request({method:'eth_requestAccounts'});
          if (!accounts?.[0]) throw new WalletError('No account selected.');
          const balance=await checkFunds(eth,accounts[0],active);
          if (active.aborted) return;
          account=accounts[0];
          note.textContent=account.slice(0,6)+'…'+account.slice(-4)+' · '+displayUSDG(balance)+' available';
          confirm.textContent='Sign for '+amountLabel;
          confirm.disabled=list.disabled=false;
          return;
        }
        const payment=await signTransfer(eth,account,offer,active);
        if (!active.aborted) finish(payment);
      } catch(e:any) {
        if (active.aborted) return;
        reset();
        note.textContent=e instanceof WalletError?e.message:e?.code===4001?'Wallet request declined. Nothing submitted.':'Could not connect or sign. Check the selected account and network. Nothing submitted.';
        confirm.disabled=list.disabled=false;
      }
    };
    dialog.showModal();
  });
}
