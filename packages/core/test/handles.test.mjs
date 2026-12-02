import test from 'node:test';
import assert from 'node:assert/strict';
import { ed25519 } from '@noble/curves/ed25519';
import { SigningKey, computeAddress, getBytes, hexlify, ripemd160, sha256 } from 'ethers';
import { recordSignBytes, signClaim } from '@qorechain/handles';
import { evmToBech32Address, resolveQorexHandle } from '../dist/index.js';

test('Diana recipient lookup binds both signatures and the requested name', async () => {
  const owner = crypto.getRandomValues(new Uint8Array(32)), registry = ed25519.utils.randomPrivateKey();
  const pub = SigningKey.computePublicKey(owner, true);
  const qorAddress = evmToBech32Address(ripemd160(sha256(pub)));
  const base = { handle: 'ravi', qorAddress, pqcRegistered: false, createdAt: 1, ...signClaim('ravi', qorAddress, owner) };
  const record = { ...base, sigRegistryHex: hexlify(ed25519.sign(recordSignBytes(base), registry)).slice(2) };
  const lookup = (input, r) => resolveQorexHandle(input, {
    registryKey: hexlify(ed25519.getPublicKey(registry)).slice(2), transport: async () => Response.json({ record: r }),
  });
  assert.deepEqual(await lookup('@Ravi', record), {handle: '@ravi', address: qorAddress});
  await assert.rejects(lookup('@someone', record), /different handle/);
  await assert.rejects(lookup('@ravi', {...record, sigRegistryHex:'00'.repeat(64)}), /verification/);
  await assert.rejects(lookup('@ravi', {...record, sigOwnerHex:'00'.repeat(64)}), /verification/);
  await assert.rejects(resolveQorexHandle('@ravi', { registryKey: '', transport: () => assert.fail('unexpected network request') }), /not configured/);
  assert.throws(() => signClaim('ravi', evmToBech32Address(computeAddress(pub)), getBytes(owner)), /does not control/);
});
