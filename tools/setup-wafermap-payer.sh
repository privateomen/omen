#!/bin/sh
# Make Omen's payer wallet for Wafermap checks (wafermap.ts) and store its key
# as the Worker secret WAFERMAP_PAYER_KEY. The key goes straight from viem into
# wrangler and is never printed or written to disk; only the address is shown.
# Run from omen/site:  sh tools/setup-wafermap-payer.sh
set -e
cd "$(dirname "$0")/.."
node --input-type=module -e "
import { generatePrivateKey, privateKeyToAccount } from './node_modules/viem/_esm/accounts/index.js';
import { spawnSync } from 'node:child_process';
const k = generatePrivateKey();
const r = spawnSync('./node_modules/.bin/wrangler', ['secret', 'put', 'WAFERMAP_PAYER_KEY'], { input: k, stdio: ['pipe', 'ignore', 'inherit'] });
if (r.status !== 0) { console.error('wrangler secret put failed'); process.exit(1); }
console.log('WAFERMAP_PAYER_KEY set. Payer address: ' + privateKeyToAccount(k).address);
"
