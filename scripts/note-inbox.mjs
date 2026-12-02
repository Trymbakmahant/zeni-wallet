// Read-only operator preflight: no wallet access, signature or broadcast.
const inbox = process.env.VITE_ZENI_NOTE_INBOX || 'zeni-notes';
if (!/^[a-z0-9][a-z0-9-]{2,63}$/.test(inbox)) throw new Error('Invalid inbox ID.');
const rest = 'https://api-testnet.qore.host';
async function read(path, allowMissing = false) {
  const res = await fetch(rest + path, {signal: AbortSignal.timeout(15000)});
  const data = await res.json();
  if (allowMissing && res.status === 404 && Number(data.code) === 5) return null;
  if (!res.ok) throw new Error(`Diana query failed (${res.status}): ${path}`);
  return data;
}
const [node, rdk, layers, entry] = await Promise.all([
  read('/cosmos/base/tendermint/v1beta1/node_info'), read('/qorechain/rdk/v1/params'),
  read('/qorechain/multilayer/v1/params'), read(`/qorechain/rdk/v1/rollup/${inbox}`, true),
]);
if (node.default_node_info?.network !== 'qorechain-diana') throw new Error('Wrong network.');
if (entry) {
  const r = entry.rollup;
  if (r?.rollup_id !== inbox || r.status !== 'active' || r.sequencing !== 'based' || r.execution_vm || r.privacy) throw new Error('Inbox is not compatible with public, arbitrary-data posting.');
  console.log(`Ready: ${inbox}. Check that creator ${r.creator} is your operator before distributing the build.`);
} else {
  const stake = rdk.params.min_stake_for_rollup;
  if (!/^[1-9]\d*$/.test(stake)) throw new Error('Unreadable stake requirement.');
  console.log(`Missing: ${inbox}. No transaction has been created or sent.
Rollup stake: ${stake} uqor; creation burn fraction: ${rdk.params.rollup_creation_burn_rate}.
Additional layer stake: ${layers.params.min_sidechain_stake} uqor, plus network fees.
Preview with the Diana v3.2.8+ CLI and your local operator key:
qorechaind tx rdk create-rollup ${inbox} gaming ${stake} --sequencing based --from YOUR_OPERATOR_KEY --node https://rpc-testnet.qore.host:443 --chain-id qorechain-diana --generate-only`);
  process.exitCode = 2;
}
