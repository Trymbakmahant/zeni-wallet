// Offline only: no provider, signer, nonce or broadcast.
import { readFileSync } from 'node:fs';
import { keccak256 } from 'ethers';

const artifact = JSON.parse(readFileSync(new URL('../out/ZeniID.sol/ZeniID.json', import.meta.url)));
const creation = artifact.bytecode.object;
const runtimeHash = '0xcdf97e40fc8428ce9a23d09538ccaa9bdbd7b832d62527bd6e57e990048161c9';
if (keccak256(creation) !== '0x09caee6b88602ad195dcc9c99f493d60253f5065e4efdfa7fd0bd93c7ba1a0e9'
    || keccak256(artifact.deployedBytecode.object) !== runtimeHash) {
  throw new Error('Artifact differs from tested candidate. Review the toolchain, source and tests before deployment.');
}
console.log(JSON.stringify({ chainId: '0x2648', value: '0x0', data: creation }, null, 2));
