#!/bin/sh
# Makes the key Omen's alerts are signed with (VAPID, P-256) and stores it as the
# Worker secret ALERTS_KEY. It is never printed or written to disk.
# Every browser subscribes to this key, so a new one ends every subscription:
# the script stops if the secret is there already (FORCE=1 replaces it).
# Run from omen/site:  sh tools/setup-alerts.sh
set -e
cd "$(dirname "$0")/.."
W=./node_modules/.bin/wrangler
if [ -z "$FORCE" ] && $W secret list | grep -q '"ALERTS_KEY"'; then
  echo "ALERTS_KEY is already set. Nothing changed."
  exit 0
fi
node --input-type=module -e "
import { generateKeyPairSync } from 'node:crypto';
import { spawnSync } from 'node:child_process';
const { kty, crv, d, x, y } = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' });
const r = spawnSync('$W', ['secret', 'put', 'ALERTS_KEY'], { input: JSON.stringify({ kty, crv, d, x, y }), stdio: ['pipe', 'ignore', 'inherit'] });
if (r.status !== 0) { console.error('wrangler secret put failed'); process.exit(1); }
console.log('ALERTS_KEY set.');
"
