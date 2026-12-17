# Zeni multichain post-quantum wallet plan

Decision record, 2026-12-17. Prioritize native enforcement. Keep QoreChain
Diana (9800) operational; start Ethereum research first. This is not a
list of supported networks or a promise of mainnet activation dates.

## Ethereum first: Hegota

The unpacked Chrome extension exposes two experimental provider methods.
Use a test-only wallet on HTTPS or localhost. No separate app, SDK, raw signing
or network switch is required. This is not in the iOS bridge. Standard
`eth_chainId`, `eth_sendTransaction`, balances and history still use Diana.

```js
const provider = window.zeni;
const [from] = await provider.request({ method: "eth_requestAccounts" });
const account = { from, chainId: "0x2a0f1895" };

// Optional: ask for the key to register in your application.
const { publicKey, key, verifier } = await provider.request({
  method: "zeni_getHegotaKey", params: [account],
});

// Call from a user action after funding `from` with devnet ETH.
async function send(to, data = "0x", value = "0x0") {
  return provider.request({
    method: "zeni_sendHegotaTransaction",
    params: [{ ...account, to, data, value }],
  });
}
```

Fund `from` using the [devnet faucet](https://faucet.hegota-devnet-0.ethpandaops.io/).
For a transfer use `await send(recipient, "0x", "0x1")` (one test wei).
For contracts supply ABI-encoded calldata. Only a single external target
is supported; no self-calls, delegation, reserved targets, custom frames,
deployment or blobs. Calldata is capped at 4096 bytes and is not simulated.
The SENDER frame budgets 500,000 execution and 500,000 state gas. The whole
transaction caps fees at 0.01 test ETH with a 1 gwei priority fee per gas.

Each method needs a connected origin and user approval. Rejection is `4001`;
invalid input is `-32602`. A successful send returns a transaction hash,
not confirmation. Query `eth_getTransactionReceipt` on
`https://rpc.hegota-devnet-0.ethpandaops.io` (chain 705632405), not
`window.zeni`. Check the SENDER frame outcome, not just inclusion.
If submission is uncertain check the hash and pending nonce before retrying.

**Authorization boundary:** this is an EOA transaction with two native proofs,
not a PQ-only account. The node must validate both proofs for this transaction.
The default VERIFY frame approves payment and execution using the secp256k1
claim. An ordinary classical transaction can still spend from this EOA.
For mandatory PQ authorization in a receiving application, enforce
`HASCLAIM(0x81a3, storedKey, TXPARAM(0x08))` on every protected path.
Bind `storedKey` to the intended user through trusted enrollment, never
accept a caller-selected key as authority. This requires Hegota-aware code.

Pin [Hegota devnet-0 tests v0.1.0](https://github.com/ethereum/execution-specs/releases/tag/tests-hegota-devnet%40v0.1.0),
[EIP-8141 revision](https://github.com/ethereum/EIPs/blob/2a8d5a46622e01fe04eb602965c33fdd1cc6d57f/EIPS/eip-8141.md)
and [lean-sphincs e03316d](https://github.com/ethereum/lean-sphincs/tree/e03316d).
Do not mix earlier 7,740-byte signatures, later parameter sets, SLH-DSA
or consensus leanXMSS with this execution-layer scheme.

- `0x81a3` is a claim-only protocol verifier, **not** a CALL/STATICCALL
  precompile. Only a leading PROOF frame can invoke it.
- Wire data: `keccak256(pk) || zero32 || pk || signature` (32 + 32 + 36 +
  5646 bytes). Zero resolves to the canonical transaction hash for signing,
  distinct from the transaction ID. Sign `digest || 00000000`.
- The wallet pins chain ID and genesis, uses the pending nonce and signs
  both claims over the same proof-elided type-6 envelope. No fallback.
- Experimental derivation: Keccak-256 of UTF-8
  `zeni:hegota-devnet-0:lean-e03316d:v1:<decimal account index>:` followed
  by the BIP-39 seed. No raw secret is exposed to sites. The same account
  returns the same key across origins. Do not use for production: the
  standard profile's 340,000 signing request budget is not tracked across
  devices or restores. No automated signing. Upstream review, live funded
  client tests and key lifecycle controls remain release gates.

## Native-first network backlog

Native account authentication, a callable precompile, a protocol verifier
and a contract implementation are different capabilities. Record each per
network and fork. Require published semantics, activation evidence, known
answer tests and a transaction proving enforcement before enabling spending.
An RPC response or a verifier address alone does not prove protection.

| Network | Integration and release gate |
| --- | --- |
| QoreChain Diana | Keep ML-DSA-87 hybrid native flows. [EVM windows](CONTRACT_TRANSACTIONS.md) authorize a classical EVM transaction, not a hybrid EVM signature. Keep ML-KEM notes, IDs and splits chain-specific. |
| [Sui](https://docs.sui.io/develop/transactions/transaction-auth/post-quantum-signatures) | ML-DSA-65 from protocol 145. New accounts or aliases; remove every classical alias after testing recovery. |
| [NEAR](https://docs.near.org/protocol/accounts-contracts/access-keys) | ML-DSA-65 access keys. Review full and restricted keys, contract authority and recovery before retirement. |
| [Algorand](https://dev.algorand.co/concepts/accounts/post-quantum/) | Check v42 activation and fees. Falcon-1024 accounts or rekey; recheck after closure and refund because authorization resets. |
| QRL | XMSS requires crash-safe, rollback-resistant one-time index reservation and coordinated devices. A phrase alone is insufficient. |
| Base, Polygon, Arbitrum, Optimism, BNB | Verify each fork independently. Do not inherit Ethereum capabilities. ERC-4337/1271 vaults are separate research, not native support. |
| Solana | Track native verification. A PDA vault would also need program, upgrade authority, packet size and compute review. A backup key alone is insufficient. |
| XRPL, TON, Starknet, Bitcoin | Track key rotation, wallet opcodes, account validation and output migration respectively. Do not enable based on forecasts or draft proposals. |

## Shared architecture and migration

1. **Crypto engine:** preserve existing derivation. Use reviewed implementations,
   chain-standard derivation and distinct keys per chain, algorithm, account
   and version. Back up account metadata and test restoration on a second
   device. Never put secrets in this document, logs or exported proofs.
2. **Chain adapters:** share balance, asset, fee, transaction review,
   signing, broadcast, capability and migration interfaces across Chrome
   and iOS. Reject unsupported forks; never silently fall back to classical.
3. **Zeni Migrate:** inspect current authority, generate and recover the new
   key, register it, confirm a test operation, then separately review and
   approve retirement of old authorities. Re-read finalized state. If rotation
   is impossible, explain address changes and asset moves before proceeding.
4. **Quantum Shield:** classify individual assets as native PQ, mandatory
   hybrid, audited vault, partial, classical or unknown. Inspect delegated
   spenders, thresholds, recovery, sessions and admin upgrades. Exclude
   unknowns from protected totals. Account protection is not consensus security.
5. **Vault, Connect and SDK:** expose verified capabilities to applications,
   not raw signing or private keys. Require independent security review,
   interoperability tests and explicit user approval before real funds.

After Ethereum devnet interoperability, prioritize Sui and NEAR for shared
ML-DSA-65 work, then Algorand. Keep contract vaults and stateful signing
separate from the native rollout. Reassess timing against activated forks.
