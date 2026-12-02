# Zeni ID on Diana

`ravi.zeni` is a Zeni-issued ERC-721 name, not a QoreX `@handle`, ENS domain,
or identity verification. The NFT owner is the payment address. Transferring
the NFT changes where **future** lookups point. An already-reviewed transfer or
signed Split receipt remains bound to the address originally selected.

## Status and signing protocol

Deployed on Diana (EVM 9800) at `0xeeb41A340E5ae69873fDb6e98b2A377B0C49983C`
in block `11163429`, transaction `0xa078b9c7f869b776e92b9fdfcb0660ce5f19110884db5905524dc0335498d7b1`.
Both development clients pin runtime keccak256 `0xcdf97e40fc8428ce9a23d09538ccaa9bdbd7b832d62527bd6e57e990048161c9`.

1. Register the account's ML-DSA-87 key on Diana. Read
   `claimDigest(label, account, deadline)` from the verified registry. Sign
   the raw 32-byte digest (no `personal_sign` prefix) after explicit approval.
   Send `claim(label, deadline, proof)` from that account with zero value.
2. To move a name, the recipient must also have a registered ML-DSA-87 key.
   Read `transferDigest(tokenId, recipient, deadline)` and sign the raw digest
   with the owner's pinned key. Only the owner may submit
   `transferWithProof(recipient, tokenId, deadline, proof)`. The contract
   increments the token nonce and pins the recipient's registered key.
3. Both digests bind action, chain ID, registry address, token ID, old and new
   owner, destination key hash, nonce and deadline (at most one hour ahead).
   The registry reads the key from `0x0a02` and verifies the signature at
   `0x0a01`. Lookup is public; this protocol does not encrypt names or payments.

Ordinary NFT approvals and transfers are disabled, including both
`safeTransferFrom` overloads. There is no recovery administrator. **Transfer
the name before retiring its pinned key**: losing or rotating that key can
permanently lock control of the name. This design has not been independently
audited.

## Wallet flow

- In the Chrome extension or iOS app: **Home → Claim your Zeni ID**. Enter
  3–20 lowercase ASCII letters or digits. The review shows the full name,
  receiving account, and maximum total fees. Authorizing submits a zero-value
  contract call through Zeni's existing PQ authorization window flow. A
  submitted hash is not proof of minting: check confirmation in Activity.
- In **Send** or **Split bill**, choose **Find a friend by Zeni ID**,
  enter the name, verify the full address, and confirm. The native address is
  the `qor1` encoding of the on-chain owner. Previously accepted names whose
  owner changes display a warning. Split participants still need private notes
  enabled. `.zeni` resolution needs the chain RPC, not the relay or QoreX.
- V1 uses first-confirmed registration, no expiry, no mint price, and no
  admin reassignment. There is no reservation period or anti-squatting
  guarantee. Only a guarded transfer may redirect a name.

## Release checks

1. Build and test with the locked dependencies, Solidity 0.8.33 and the
   repository Foundry profile: `pnpm --filter @zeni/contracts test`.
2. Check chain ID, deployment receipt and `eth_getCode` against the pins above.
   Do not redeploy for a new wallet build or change the pin to match unknown code.
3. Run `pnpm zip:ext` and `node apps/ios/Scripts/build-wallet-engine.mjs` and
   rebuild iOS. No deployment credentials or registry environment overrides are needed.
4. The read-only review compares the locally constructed digest with the contract
   result. Its fee ceiling covers up to two million gas at the quoted price plus
   one bounded native authorization window. After approval, simulate the actual
   signed claim and reject a quote exceeding that ceiling before opening a window.
   An existing registered signing key is required. UI for transferring ownership
   of a name is not included.
5. Before store publication, confirm a user-authorized testnet mint and look up
   the registered name from a second wallet in Send and Split.
