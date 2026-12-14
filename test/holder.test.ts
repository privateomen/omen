import { describe, expect, it } from 'vitest';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { holderMessage, PROOF_SEC, readProof } from '../src/holder';

const AGENT = `0x${'0a'.repeat(16)}`;
const NOW = 1_800_000_000;
const account = privateKeyToAccount(generatePrivateKey());
const header = async (issued: number, over: Record<string, unknown> = {}, agent = AGENT) =>
  btoa(JSON.stringify({ wallet: account.address, issued, signature: await account.signMessage({ message: holderMessage(agent, account.address, issued) }), ...over }));

describe('holder proofs', () => {
  it('takes a fresh one from its own wallet', async () => {
    expect(await readProof(await header(NOW - 60), AGENT, NOW)).toEqual({ wallet: account.address, issued: NOW - 60 });
  });
  it('is null when there is none', async () => expect(await readProof(null, AGENT, NOW)).toBeNull());
  it.each([
    ['older than a day', () => header(NOW - PROOF_SEC - 1)],
    ['dated in the future', () => header(NOW + 3600)],
    ['signed for another agent', () => header(NOW, {}, `0x${'0b'.repeat(16)}`)],
    ['carrying another wallet', () => header(NOW, { wallet: privateKeyToAccount(generatePrivateKey()).address })],
    ['with its date changed', () => header(NOW - 60, { issued: NOW })],
    ['without a signature', () => header(NOW, { signature: undefined })],
    ['that is not base64', async () => '%%%'],
  ])('refuses one %s', async (_, make) => expect(await readProof(await make(), AGENT, NOW)).toBe('invalid'));
});
