#!/bin/sh
# Make Omen's identity wallet and set it as the agentWallet of ERC-8004 agent
# 26927, so Tokyo Futuro (tokyo.ts) shows Omen as a verified agent.
#   1. A new key is made and stored as the Worker secret TOKYO_KEY. It is never
#      printed or written to disk; the wallet holds no funds and needs none.
#   2. The new wallet signs its consent (EIP-712 AgentWalletSet), valid about 4
#      minutes: the registry refuses a deadline over 5 minutes away.
#   3. A page opens at http://localhost:8787: the owner wallet 0xf7FB…E378 sends
#      setAgentWallet(26927, newWallet, deadline, signature). Gas only.
# Missed the window? Run it again: a new key replaces the old one.
# Run from omen/site:  sh tools/setup-tokyo-wallet.sh
set -e
cd "$(dirname "$0")/.."
mkdir -p tools/out
node --input-type=module -e "
import { generatePrivateKey, privateKeyToAccount } from './node_modules/viem/_esm/accounts/index.js';
import { createPublicClient, http, parseAbi, encodeFunctionData } from './node_modules/viem/_esm/index.js';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
const R = '0x8004A169FB4a3325136EB29fA0ceB6D2e539a432', OWNER = '0xf7FB02c56521EE477b9Bfb1C8b3A7a68C028E378', ID = 26927n;
const k = generatePrivateKey();
const a = privateKeyToAccount(k);
const r = spawnSync('./node_modules/.bin/wrangler', ['secret', 'put', 'TOKYO_KEY'], { input: k, stdio: ['pipe', 'ignore', 'inherit'] });
if (r.status !== 0) { console.error('wrangler secret put failed'); process.exit(1); }
const c = createPublicClient({ transport: http('https://rpc.mainnet.chain.robinhood.com') });
const deadline = (await c.getBlock()).timestamp + 280n;
const signature = await a.signTypedData({
  domain: { name: 'ERC8004IdentityRegistry', version: '1', chainId: 4663, verifyingContract: R },
  types: { AgentWalletSet: [{ name: 'agentId', type: 'uint256' }, { name: 'newWallet', type: 'address' }, { name: 'owner', type: 'address' }, { name: 'deadline', type: 'uint256' }] },
  primaryType: 'AgentWalletSet',
  message: { agentId: ID, newWallet: a.address, owner: OWNER, deadline },
});
const data = encodeFunctionData({ abi: parseAbi(['function setAgentWallet(uint256,address,uint256,bytes)']), functionName: 'setAgentWallet', args: [ID, a.address, deadline, signature] });
// Checked before the page opens: the owner's call would go through.
await c.call({ account: OWNER, to: R, data });
const page = readFileSync('tools/set-agent-wallet.html', 'utf8').replaceAll('__DATA__', data).replaceAll('__WALLET__', a.address).replaceAll('__DEADLINE__', String(deadline));
writeFileSync('tools/out/set-agent-wallet.html', page);
console.log('TOKYO_KEY set. Omen identity wallet: ' + a.address + '. Send the transaction within 4 minutes.');
"
# Served on localhost, not opened as a file: wallet extensions do not reach file:// pages.
# The server stops by itself after 5 minutes.
node --input-type=module -e "
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { exec } from 'node:child_process';
const page = readFileSync('tools/out/set-agent-wallet.html');
const s = createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); r.end(page); }).listen(8787, '127.0.0.1', () => {
  console.log('Open http://localhost:8787 in the browser that has the owner wallet.');
  exec('open http://localhost:8787');
});
setTimeout(() => { s.close(); process.exit(0); }, 300000);
"
