import assert from 'node:assert/strict';
import test from 'node:test';
import { readZeniId, zeniIdLabel } from '../dist/rpc/zeni-id.js';

test('Zeni ID lookup rejects configuration, label, network or code mismatches before resolver calldata', async () => {
  const to = '0x1111111111111111111111111111111111111111';
  const reader = { send: async () => '0x1', getCode: async () => '0x', call: () => assert.fail('unexpected resolver call') };
  assert.equal(zeniIdLabel(' ravi.zeni '), 'ravi');
  for (const label of ['@ravi', 'Ravi.zeni', 'ra.vi', 'ra', 'rаvi.zeni', 'ravi.zeni.zeni'])
    assert.throws(() => zeniIdLabel(label));
  await assert.rejects(readZeniId('ravi', reader, ''), /not configured/);
  await assert.rejects(readZeniId('ravi', reader, to), /Cannot verify/);
  await assert.rejects(readZeniId('ravi', { ...reader, send: async () => '0x2648' }, to), /Cannot verify/);
});
