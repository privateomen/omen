// chat.omenagent.com: a private chat with Omen, in the browser.
//
// Every turn is encrypted here, to the chat key of the enclave Omen runs in
// (GET /v1/studio/chat), and bound to Omen's id. OffRouter forwards ciphertext;
// the answer comes back sealed to a key this page made up for that one
// message. The conversation lives in this page's memory and nowhere else:
// close the tab and it is gone.
//
// The first messages of a day are free (Omen's credits). Past those, each one
// costs a little USDG on Robinhood Chain: the visitor signs a transfer to
// Omen's wallet (x402 "exact", EIP-3009), which the enclave sends only once
// Omen has answered. $OMEN holders get their own free messages: their wallet
// signs a short statement once a day, sent encrypted with every message.
// Bundled to public/chat.js (npm run build in omen/).
import { keccak_256 } from '@noble/hashes/sha3';
import { E2eeError, encryptRequest } from './vendor/e2ee.js';

const AGENT = '0x002ab5ca9ce6acc02ba340593a43fe96';
// Another API only when the page itself is local: a link cannot point it at someone else's key.
const local = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
const API = (local && new URLSearchParams(location.search).get('api')) || 'https://offrouter.org';
const CHAIN = { id: 4663, hex: '0x1237', name: 'Robinhood Chain', rpc: 'https://rpc.mainnet.chain.robinhood.com', explorer: 'https://robinhoodchain.blockscout.com' };
const ALGO = 'x25519-aes-256-gcm-hkdf-sha256';

type Turn = { role: 'user' | 'assistant'; content: string };
type Accept = { scheme: string; network: string; asset: string; amount: string; payTo: string; maxTimeoutSeconds: number; extra: { name: string; version: string } };
type Key = { public_key: string; quoted: boolean | null };
type Holders = { token: string; min: string; free_per_day: number };
type Proof = { wallet: string; issued: number; signature: string };

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const app = $<HTMLDivElement>('app');
const log = $<HTMLDivElement>('log');
const scroller = $<HTMLDivElement>('scroll');
const form = $<HTMLFormElement>('form');
const input = $<HTMLTextAreaElement>('input');
const send = $<HTMLButtonElement>('send');
const status = $<HTMLParagraphElement>('status');
const NOTE = status.textContent ?? '';

const history: Turn[] = [];
let key: Key | null = null;
let busy = false;
let open = true;
let holders: Holders | null = null;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const bold = (s: string) => s.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
const usd = (atomic: string) => `$${(Number(atomic) / 1e6).toFixed(Number(atomic) % 10_000 ? 3 : 2)}`;
const short = (h: string) => `${h.slice(0, 8)}…${h.slice(-6)}`;
const random32 = () => `0x${[...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('')}`;

/** Omen's answer, set the way it writes it: the numbers line and the call line in mono, the call as a tag. */
function render(text: string): string {
  return text
    .split('\n')
    .map((raw) => {
      const line = esc(raw);
      if (/\$[\d.,]+.*liq \$.*vol \$/i.test(raw)) return `<span class="num-line">${bold(line).replace(/\*\*/g, '')}</span>`;
      if (/^\s*\**Call:/i.test(raw)) return `<span class="call-line">${bold(line).replace(/\b(BUY|SELL|WAIT)\b/, (m) => `<span class="tag ${m.toLowerCase()}">${m}</span>`)}</span>`;
      return bold(line);
    })
    .join('\n')
    .replace(/<\/span>\n/g, '</span>');
}

function scrollDown() {
  requestAnimationFrame(() => scroller.scrollTo({ top: scroller.scrollHeight }));
}

function userMsg(text: string): HTMLDivElement {
  const el = document.createElement('div');
  el.className = 'msg user';
  el.textContent = text;
  log.append(el);
  app.classList.add('has-chat');
  scrollDown();
  return el;
}

function omenMsg(): HTMLDivElement {
  const el = document.createElement('div');
  el.className = 'msg omen';
  el.innerHTML = '<img src="/img/omen-512.png" alt="Omen"><div class="body"><div class="said"><span class="thinking"><i><b></b><b></b><b></b></i>Reading the chain <span class="t">0s</span></span></div></div>';
  log.append(el);
  scrollDown();
  return el;
}

function setStatus(text: string, tone: '' | 'error' = '') {
  status.textContent = text || NOTE;
  status.className = `status ${tone}`;
}

function grow() {
  // Empty, it is one line; measured before the stylesheet lands, it would not be.
  input.style.height = 'auto';
  if (input.value) input.style.height = `${Math.min(input.scrollHeight, 200)}px`;
  send.disabled = busy || !open || !input.value.trim();
}

async function getJson(path: string) {
  const res = await fetch(`${API}${path}`);
  if (!res.ok) throw new Error(`${res.status}`);
  return res.json();
}

/** The enclave's chat key, and whether its hardware quote names it. */
async function loadKey(): Promise<Key> {
  const k = await getJson('/v1/studio/chat');
  if (k?.algo !== ALGO || !/^[0-9a-f]{64}$/.test(k?.public_key)) throw new Error('bad key');
  const data = typeof k.report_data === 'string' ? k.report_data.replace(/^0x/, '').toLowerCase() : null;
  return { public_key: k.public_key, quoted: data == null ? null : data.startsWith(k.public_key) };
}

function showKey(k: Key | null) {
  const dot = $('lock-dot');
  const ok = k?.quoted === true;
  dot.className = `lock-dot ${ok ? 'ok' : 'bad'}`;
  $('badge').classList.toggle('ok', ok);
  $('lock-line').textContent = ok ? 'End-to-end encrypted' : k ? 'Not verified' : 'Enclave unreachable';
  $('key-line').innerHTML = !k
    ? 'The enclave\'s key could not be fetched. Try again shortly.'
    : ok
      ? `Encrypted in your browser to <span class="mono">${short(k.public_key)}</span>, the key the enclave's hardware quote names. <a href="${API}/v1/studio/chat" target="_blank" rel="noopener">See the quote</a>`
      : k.quoted === null
        ? 'This runner sent no hardware quote: it is not in an enclave.'
        : 'The key and the hardware quote do not match. Do not send anything private.';
}

function showFree(left: number | null) {
  if (left == null) return;
  $('free-count').textContent = String(left);
  $('free-label').textContent = left === 1 ? 'free message left' : 'free messages left';
}

async function loadTerms() {
  const a = await getJson(`/v1/studio/agents/${AGENT}/public`).catch(() => null);
  const terms = a?.chat;
  if (!terms) {
    open = false;
    $('free-count').textContent = '0';
    $('price-line').textContent = 'Omen is not taking chats right now.';
    setStatus('Omen is not taking chats right now.', 'error');
    grow();
    return;
  }
  showFree(Math.min(terms.free_per_visitor, terms.free_left_today));
  if (terms.holders) {
    holders = terms.holders;
    showHolder();
  }
  $('price-line').textContent = `${terms.free_per_visitor} free a day, then ${usd(terms.price)} ${terms.symbol ?? 'USDG'} a message, paid to Omen only once it has answered.`;
}

/** Send the conversation, encrypted, and read the one JSON line that ends the answer. */
async function ask(payment?: string): Promise<{ status: number; body: any; open?: (c: any) => Promise<any>; holder?: boolean }> {
  if (!key) key = await loadKey();
  const p = holders ? proof() : null;
  const holder = p ? JSON.stringify(p) : undefined;
  const session = await encryptRequest({ messages: history, ...(holder ? { holder } : {}) }, { key: { algo: ALGO, public_key: key.public_key }, model: `studio:${AGENT}` });
  const h = session.headers;
  const res = await fetch(`${API}/v1/studio/agents/${AGENT}/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ e2ee: { version: '2', client_pub_key: h['X-Client-Pub-Key'], model_pub_key: h['X-Model-Pub-Key'], nonce: h['X-E2EE-Nonce'], timestamp: h['X-E2EE-Timestamp'] }, messages: session.body.messages, ...(session.body.holder ? { holder: session.body.holder } : {}), ...(payment ? { payment } : {}) }),
  });
  if (!res.ok || !res.body) return { status: res.status, body: await res.json().catch(() => null), holder: !!holder };
  const lines = (await res.text()).split('\n').filter((l) => l.trim());
  const last = lines.length ? JSON.parse(lines[lines.length - 1]) : { status: 502, body: null };
  return { ...last, open: (c: any) => session.decryptCompletion(c), holder: !!holder };
}

// ---- Wallet ----
// Any wallet in the browser (EIP-6963, or window.ethereum when it announces
// none). It only signs: a payment, past the free messages, or a holder proof.
// Nothing about it is sent with a chat except those, and the proof encrypted.
type Eip1193 = { request(args: { method: string; params?: unknown[] }): Promise<any>; on?(event: string, fn: (...a: any[]) => void): void };
type Found = { name: string; icon?: string; rdns?: string; provider: Eip1193 };
const USDG = '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168';
const REMEMBER = 'omen-chat-wallet';
const found: Found[] = [];
let wallet: { provider: Eip1193; address: string; name: string } | null = null;

window.addEventListener('eip6963:announceProvider', (e: any) => {
  const d = e.detail;
  if (d?.provider && !found.some((f) => f.rdns === d.info?.rdns)) found.push({ name: d.info?.name ?? 'Wallet', icon: d.info?.icon, rdns: d.info?.rdns, provider: d.provider });
});
window.dispatchEvent(new Event('eip6963:requestProvider'));

function wallets(): Found[] {
  const eth = (window as any).ethereum as Eip1193 | undefined;
  return found.length ? found : eth ? [{ name: 'Browser wallet', provider: eth }] : [];
}

const remember = (rdns: string | null) => {
  try {
    rdns ? localStorage.setItem(REMEMBER, rdns) : localStorage.removeItem(REMEMBER);
  } catch {}
};

async function usdgOf(address: string): Promise<bigint | null> {
  const data = `0x70a08231${address.slice(2).toLowerCase().padStart(64, '0')}`;
  try {
    const res = await fetch(CHAIN.rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: USDG, data }, 'latest'] }) });
    const out = await res.json();
    return typeof out?.result === 'string' ? BigInt(out.result) : null;
  } catch {
    return null;
  }
}

async function showWallet() {
  const btn = $('wallet-btn');
  btn.classList.toggle('on', !!wallet);
  $('wallet-btn-label').textContent = wallet ? `${wallet.address.slice(0, 6)}…${wallet.address.slice(-4)}` : 'Connect wallet';
  $('wallet-off').hidden = !!wallet;
  $('wallet-on').hidden = !wallet;
  if (!wallet) return;
  const addr = $<HTMLAnchorElement>('wallet-addr');
  addr.textContent = `${wallet.address.slice(0, 6)}…${wallet.address.slice(-4)}`;
  addr.href = `${CHAIN.explorer}/address/${wallet.address}`;
  $('wallet-note').textContent = `${wallet.name}, on Robinhood Chain.`;
  $('wallet-usdg').textContent = '…';
  const bal = await usdgOf(wallet.address);
  $('wallet-usdg').textContent = bal == null ? '–' : (Number(bal) / 1e6).toFixed(2);
}

function use(f: Found, address: string) {
  wallet = { provider: f.provider, address, name: f.name };
  remember(f.rdns ?? 'injected');
  f.provider.on?.('accountsChanged', (a: string[]) => {
    if (!wallet || wallet.provider !== f.provider) return;
    if (a?.[0]) wallet.address = a[0];
    else {
      wallet = null;
      remember(null);
    }
    showWallet();
  });
  showWallet();
}

async function connectWith(f: Found) {
  const [address] = (await f.provider.request({ method: 'eth_requestAccounts' })) as string[];
  if (!address) throw new Error('No account was shared.');
  use(f, address);
}

/** Connect, asking which wallet when there is more than one. Resolves when connected, or null if cancelled. */
function connect(): Promise<typeof wallet> {
  const list = wallets();
  const picker = $<HTMLDialogElement>('picker');
  const box = $('picker-list');
  box.innerHTML = '';
  $('picker-none').hidden = list.length > 0;
  if (list.length === 1) return connectWith(list[0]).then(() => wallet, (e) => (setStatus(e?.code === 4001 ? 'Connection declined.' : e?.message || 'The wallet did not connect.', 'error'), null));
  return new Promise((resolve) => {
    for (const f of list) {
      const b = document.createElement('button');
      b.type = 'button';
      b.innerHTML = `${f.icon ? `<img src="${esc(f.icon)}" alt="">` : ''}<span>${esc(f.name)}</span>`;
      b.onclick = async () => {
        try {
          await connectWith(f);
          picker.close();
          resolve(wallet);
        } catch (e: any) {
          setStatus(e?.code === 4001 ? 'Connection declined.' : e?.message || 'The wallet did not connect.', 'error');
        }
      };
      box.append(b);
    }
    $('picker-close').onclick = () => {
      picker.close();
      resolve(null);
    };
    picker.showModal();
  });
}

$('wallet-btn').onclick = () => (wallet ? app.classList.add('side-open') : connect());
$('wallet-connect').onclick = () => connect();
$('wallet-disconnect').onclick = () => {
  wallet = null;
  remember(null);
  showWallet();
};

// A wallet connected before comes back without a prompt, if it still shares the account.
setTimeout(async () => {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(REMEMBER);
  } catch {}
  if (!saved) return showWallet();
  const f = wallets().find((w) => (w.rdns ?? 'injected') === saved);
  const accounts = f ? ((await f.provider.request({ method: 'eth_accounts' }).catch(() => [])) as string[]) : [];
  if (f && accounts[0]) use(f, accounts[0]);
  else showWallet();
}, 300);

/** A signed USDG transfer to Omen, for one message, from the connected wallet. Nothing moves until Omen has answered. */
async function sign(accept: Accept): Promise<string> {
  if (!wallet && !(await connect())) throw new Error('Connect a wallet to pay for this message.');
  const eth = wallet!.provider;
  const from = wallet!.address;
  try {
    await eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: CHAIN.hex }] });
  } catch (e: any) {
    if (e?.code !== 4902) throw e;
    await eth.request({ method: 'wallet_addEthereumChain', params: [{ chainId: CHAIN.hex, chainName: CHAIN.name, nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: [CHAIN.rpc], blockExplorerUrls: [CHAIN.explorer] }] });
  }
  const now = Math.floor(Date.now() / 1000);
  const authorization = { from, to: accept.payTo, value: accept.amount, validAfter: '0', validBefore: String(now + 600), nonce: random32() };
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
  };
  const signature = await eth.request({ method: 'eth_signTypedData_v4', params: [from, JSON.stringify(typed)] });
  return btoa(JSON.stringify({ x402Version: 2, accepted: accept, payload: { signature, authorization } }));
}

// ---- Holders ----
// The wallet signs this exact text (EIP-191); the enclave and omenagent.com check the same.
const PROOF = 'omen-chat-holder';
const PROOF_SEC = 86_400;
const enc = new TextEncoder();
const toHex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');

/** EIP-55: the address with its checksum casing. */
function checksum(address: string): string {
  const a = address.toLowerCase().replace(/^0x/, '');
  const h = toHex(keccak_256(enc.encode(a)));
  return `0x${[...a].map((c, i) => (parseInt(h[i], 16) >= 8 ? c.toUpperCase() : c)).join('')}`;
}

const holderMessage = (wallet: string, issued: number) => ['OffRouter Studio holder', `Agent: ${AGENT.toLowerCase()}`, `Wallet: ${checksum(wallet)}`, `Issued: ${issued}`].join('\n');

/** The stored proof, while it has a minute of its day left. */
function proof(): Proof | null {
  try {
    const p = JSON.parse(sessionStorage.getItem(PROOF) ?? 'null') as Proof | null;
    if (p && typeof p.issued === 'number' && Date.now() / 1000 - p.issued < PROOF_SEC - 60) return p;
    sessionStorage.removeItem(PROOF);
  } catch {}
  return null;
}

function dropProof() {
  try {
    sessionStorage.removeItem(PROOF);
  } catch {}
}

/** The holder line in Today: an offer to prove it, or how many holder messages are left. */
function showHolder(left?: number | null, note?: string) {
  if (!holders) return;
  let box = document.getElementById('holder');
  if (!box) {
    box = document.createElement('div');
    box.id = 'holder';
    box.style.display = 'grid';
    box.style.gap = '7px';
    $('price-line').after(box);
  }
  const p = proof();
  if (!p) {
    box.innerHTML = `<p class="side-small">${note ? `${esc(note)} ` : ''}Hold $OMEN? Prove it to chat free: ${holders.free_per_day} ${holders.free_per_day === 1 ? 'message' : 'messages'} a day, apart from the free ones.</p><button class="linkish" type="button" data-prove>Prove it with your wallet</button>`;
    box.querySelector<HTMLButtonElement>('[data-prove]')!.onclick = () => prove();
    return;
  }
  const who = `<span class="mono">${p.wallet.slice(0, 6)}…${p.wallet.slice(-4)}</span>`;
  box.innerHTML = left == null
    ? `<p class="side-small">Holder proof from ${who} ready: it goes, encrypted, with your next message.</p><button class="linkish" type="button" data-forget>Forget it</button>`
    : `<p class="usage"><b>${left}</b> <span>holder ${left === 1 ? 'message' : 'messages'} left today</span></p><p class="side-small">As the holder of ${who}.</p><button class="linkish" type="button" data-forget>Forget it</button>`;
  box.querySelector<HTMLButtonElement>('[data-forget]')!.onclick = () => {
    dropProof();
    showHolder();
  };
}

/** Connect, and have the wallet sign that it is this one. Kept in this tab for a day. */
async function prove(): Promise<boolean> {
  if (!wallet && !(await connect())) return false;
  const address = checksum(wallet!.address);
  const issued = Math.floor(Date.now() / 1000);
  try {
    const signature = await wallet!.provider.request({ method: 'personal_sign', params: [`0x${toHex(enc.encode(holderMessage(address, issued)))}`, wallet!.address] });
    if (typeof signature !== 'string') throw new Error('The wallet did not sign.');
    sessionStorage.setItem(PROOF, JSON.stringify({ wallet: address, issued, signature }));
  } catch (e: any) {
    setStatus(e?.message?.includes('rejected') || e?.code === 4001 ? 'Signature declined.' : e?.message || 'The wallet could not sign.', 'error');
    return false;
  }
  setStatus('Holder proof signed. It is sent encrypted with each message, so only the enclave sees your wallet.');
  showHolder();
  return true;
}

function payPanel(accepts: Accept[]): Promise<string | null> {
  const accept = accepts.find((a) => a.network === `eip155:${CHAIN.id}`);
  if (!accept) return Promise.resolve(null);
  return new Promise((resolve) => {
    const el = document.createElement('div');
    el.className = 'pay';
    el.innerHTML = `<h3>Today's free messages are used.</h3><p>This one costs <b>${usd(accept.amount)} USDG</b> on Robinhood Chain, paid to Omen. You sign it now; it is only sent once Omen has answered, so a message that fails costs nothing.</p><div class="pay-actions"><button class="btn" data-pay>${wallet ? 'Sign and send' : 'Connect wallet and pay'}</button>${holders && !proof() ? '<button class="btn ghost" data-prove>I hold $OMEN</button>' : ''}<button class="btn ghost" data-cancel>Not now</button></div>`;
    log.append(el);
    scrollDown();
    const payBtn = el.querySelector<HTMLButtonElement>('[data-pay]')!;
    payBtn.onclick = async () => {
      payBtn.disabled = true;
      try {
        const signed = await sign(accept);
        el.remove();
        resolve(signed);
      } catch (e: any) {
        payBtn.disabled = false;
        setStatus(e?.message?.includes('rejected') || e?.code === 4001 ? 'Signature declined.' : e?.message || 'The wallet could not sign.', 'error');
      }
    };
    el.querySelector<HTMLButtonElement>('[data-cancel]')!.onclick = () => {
      el.remove();
      resolve(null);
    };
    const proveBtn = el.querySelector<HTMLButtonElement>('[data-prove]');
    if (proveBtn)
      proveBtn.onclick = async () => {
        proveBtn.disabled = true;
        if (await prove()) {
          el.remove();
          resolve('holder');
        } else proveBtn.disabled = false;
      };
  });
}

async function submit(text: string) {
  const asked = text.trim();
  if (busy || !open || !asked) return;
  busy = true;
  setStatus('');
  history.push({ role: 'user', content: asked });
  const mine = userMsg(asked);
  input.value = '';
  grow();
  // An unsent message goes back in the box, and out of the chat.
  const unsend = () => {
    history.pop();
    mine.remove();
    input.value = asked;
    if (!history.length) app.classList.remove('has-chat');
  };
  let reply: HTMLDivElement | null = omenMsg();
  const started = Date.now();
  const timer = setInterval(() => {
    const t = reply?.querySelector('.t');
    if (t) t.textContent = `${Math.round((Date.now() - started) / 1000)}s`;
  }, 1000);
  try {
    let out = await ask();
    if (out.status === 402 && out.body?.error?.code === 'payment_required') {
      reply.remove();
      reply = null;
      showFree(0);
      const payment = await payPanel(out.body.accepts ?? []);
      if (!payment) {
        unsend();
        setStatus('Not sent. Your message is back in the box.');
        return;
      }
      reply = omenMsg();
      // Just proved a holder: send again with the proof, and no payment.
      out = await ask(payment === 'holder' ? undefined : payment);
      if (payment === 'holder' && out.status === 402 && out.body?.error?.code === 'payment_required') {
        reply.remove();
        unsend();
        setStatus('That wallet holds too little $OMEN, or has used today\'s holder messages. Your message is back in the box: send it again to pay.', 'error');
        return;
      }
    }
    if (out.status === 400 && out.body?.error?.code === 'holder_invalid') {
      reply?.remove();
      unsend();
      dropProof();
      showHolder(null, 'Your holder proof was not accepted, so it was dropped.');
      setStatus('Your holder proof was not accepted and was dropped. Prove it again, or send without it: your message is back in the box.', 'error');
      return;
    }
    if (out.status !== 200 || !out.body?.completion || !out.open) {
      reply?.remove();
      unsend();
      setStatus(out.body?.error?.message || 'Omen could not answer. Nothing was charged. Try again.', 'error');
      return;
    }
    const opened = await out.open(out.body.completion);
    const answer = String(opened?.choices?.[0]?.message?.content ?? '');
    history.push({ role: 'assistant', content: answer });
    const body = reply!.querySelector('.body')!;
    body.querySelector('.said')!.innerHTML = render(answer);
    const secs = Math.round((Date.now() - started) / 1000);
    const receipts = (out.body.run?.receipts ?? []) as string[];
    const bits = [
      `<span>${secs}s</span>`,
      out.body.paid?.tx ? `<a href="${CHAIN.explorer}/tx/${out.body.paid.tx}" target="_blank" rel="noopener">Paid · receipt</a>` : out.body.paid ? '<span>Paid</span>' : out.body.holder_left != null ? `<span>${out.body.holder_left} holder · ${out.body.free_left} free left</span>` : `<span>${out.body.free_left} free left</span>`,
      receipts.length ? `<a href="${API}/v1/private/receipts/${receipts[receipts.length - 1]}" target="_blank" rel="noopener">Model receipt</a>` : '',
      '<button type="button" data-copy>Copy</button>',
    ];
    body.insertAdjacentHTML('beforeend', `<div class="meta">${bits.join('')}</div>`);
    const copy = body.querySelector<HTMLButtonElement>('[data-copy]')!;
    copy.onclick = () => navigator.clipboard?.writeText(answer).then(() => (copy.textContent = 'Copied'));
    if (!out.body.paid) showFree(out.body.free_left);
    else setTimeout(showWallet, 4000);
    if (out.holder) {
      if (out.body.holder_left != null) showHolder(out.body.holder_left);
      else {
        // A good proof, from a wallet holding too little $OMEN: no use keeping it.
        dropProof();
        showHolder(null, 'That wallet holds too little $OMEN to chat free.');
      }
    }
    scrollDown();
  } catch (e) {
    reply?.remove();
    unsend();
    setStatus(e instanceof E2eeError ? 'The answer did not decrypt with this message\'s key, so it was not from the enclave. Nothing shown.' : 'Could not reach Omen. Try again.', 'error');
  } finally {
    clearInterval(timer);
    busy = false;
    grow();
    input.focus();
  }
}

form.addEventListener('submit', (e) => {
  e.preventDefault();
  submit(input.value);
});
input.addEventListener('input', grow);
input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    submit(input.value);
  }
});
document.querySelectorAll<HTMLButtonElement>('[data-ask]').forEach((b) => (b.onclick = () => submit(b.dataset.ask!)));
$('new-chat').onclick = () => {
  if (busy) return;
  history.length = 0;
  log.innerHTML = '';
  app.classList.remove('has-chat', 'side-open');
  setStatus('');
  input.focus();
};
$('side-open').onclick = () => app.classList.add('side-open');
$('side-close').onclick = () => app.classList.remove('side-open');
$('scrim').onclick = () => app.classList.remove('side-open');
scroller.addEventListener('scroll', () => document.querySelector('.bar')!.classList.toggle('raised', scroller.scrollTop > 4), { passive: true });

// A shared call's page links here with ?ask=<question>: it fills the box, and
// is sent only when the visitor sends it. Taken off the address straight away.
{
  const ask = new URLSearchParams(location.search).get('ask');
  if (ask) {
    input.value = ask.slice(0, 500);
    history.replaceState(null, '', location.pathname);
    input.focus();
  }
}

grow();
loadKey()
  .then((k) => {
    key = k;
    showKey(k);
  })
  .catch(() => {
    showKey(null);
    open = false;
    grow();
  });
loadTerms();
