# Encrypted apps on Diana

Use the [packaged Chrome extension](../README.md#chrome-extension-qor-transfers)
or the [native iOS build](../apps/ios/README.md) with two funded Diana test
accounts. Two separate Chrome profiles also work. Only the optional web flow
below requires the extension; never enter wallet secrets in the web app.

## Two-wallet Split demo (no rollup required)

In either wallet, open **Home → Split bill**, enter the bill and add friends by
address or Zeni ID. Your share is included automatically. Review the shares,
then send the requests. When inbox delivery is available, the recipient can
open their receipt from **Split history**. Alternatively, select **Only create
shareable links** under **Receipt options** and paste the participant's link in
**Open request**. Read the receipt before reviewing the fee and authorizing
settlement. Neither creating nor opening a request sends QOR.

1. In both wallets, open **Receive**. Under **Private payment notes**, review
   the maximum fee and choose **Confirm & enable private notes**. If you see
   **Ready to receive**, skip setup and copy your QoreChain address. First use can require two transactions: the signing
   key bootstrap and the hybrid-signed `MsgRegisterKEMKey`. The latter is the
   ML-DSA binding of the recipient address to its ML-KEM-1024 public key.
2. In the owner's profile open `/split`. Enter an expense, total, number of
   paying participants and their `qor1` addresses. Review the itemization,
   addresses and exact shares in the wallet. Share each complete payment link
   privately with its intended participant. Short links store one encrypted packet per
   participant on the relay. Uncheck **Use short links** for self-contained links.
3. In the participant profile, open the link, choose **Connect & open receipt**,
   and approve disclosure to the displayed site. Verify the private receipt and
   payment terms, choose **Authorize & Settle**, and approve the wallet's fee
   review. Check the returned 64-digit native transaction ID in Activity.
4. Try the link with a third wallet, edit `amount` or `recipient`, or exchange
   two links' fragments. None should open a verified receipt or enable payment.

The query contains public settlement terms. The fragment contains a relay fingerprint
or a separately encrypted, signed request and is not sent to the web host in the HTTP request.
The owner must have a registered signing key; each payer must have a registered
encryption key. A local payment marker helps avoid accidentally repeating a
payment in the same browser. This is not a globally single-use invoice.

## Native transfer with a confidential note

By default the wallet encrypts locally, then after approval uploads the packet to
the [Supabase-backed Zeni relay](../apps/relay/README.md#durable-encrypted-notes-and-split-receipts)
and verifies readback before broadcasting any setup or payment transaction. A native
transfer memo of `zeni:note:relay1:<digest>` binds the exact bytes to the payment.
The recipient opens Activity, which fetches the packet, verifies payment and sender
bindings, and decrypts locally. A relay outage after confirmation affects the note,
not the payment; use **Retry note**, not a second transfer. Legacy file-only and
on-chain receipts remain readable. Ordinary sends never upload a packet.

### Optional on-chain delivery (not required for the default build)

Diana's `max_memo_characters` is 256; a KEM ciphertext alone needs 1,568
bytes. With a configured inbox, Zeni attaches the packet with `MsgPostRollupData` in the
**same** hybrid-signed transaction as `MsgSend`, not as a plaintext Cosmos
memo, a second transfer, or a pointer to a server. The review includes the
chain's posted-data fee in addition to the network and possible setup fees.
The indexed transaction body is the source used by Activity.

**Operator prerequisite:** provision a Zeni-operated active public based inbox
on Diana that accepts arbitrary application data. Use QoreChain RDK with
`sequencing=based`, no encapsulated rollup privacy and no enforced application
transaction format. Creation requires stake and is not performed by wallet
installation or by the build. Run this read-only preflight before a demo:

```sh
pnpm notes:inbox
```

If missing, the preflight exits with status 2 and prints a `--generate-only`
command using Diana's current minimum stake. The `gaming` profile with explicit
`--sequencing based` supports permissionless data posting without the qledger
payload format. Review the unsigned message and financial terms. An authorized,
funded operator must separately sign and broadcast with their Diana key and
appropriate network fees. Run the preflight again after confirmation and verify
the creator address. See [RDK v3.2.8](https://docs.qorechain.io/rollups/rdk-v328/)
and the [staking and burn rules](https://docs.qorechain.io/user-guide/deploying-rollups/).

The operator preflight uses `zeni-notes` by default. To opt into an **operator-owned** inbox,
run `VITE_ZENI_NOTE_INBOX=your-inbox-id pnpm zip:ext` and reload the unpacked
extension. An absent or inactive inbox blocks the confidential send at review;
ordinary QOR transfers and Split links do not use this inbox.

In the sender wallet, enter a QOR amount, the recipient and an optional
confidential note. Review and authorize. In the recipient wallet open Activity
after confirmation. The wallet verifies the sender's registered signing key,
the packet signature, local recipient, network, purpose and bank amount before
displaying **PQC Decrypted Memo**. Nothing posts the plaintext.

## Privacy and recovery

The extension derives a separate deterministic 64-byte KEM keygen seed from
the account seed under the `zeni:ml-kem-1024:diana:v1` domain. Each packet
uses fresh encapsulation and a fresh 96-bit AES-GCM nonce. The ML-DSA-87
signature covers the version, chain, purpose, payment context, addresses,
encapsulation, nonce and authenticated ciphertext. The registry is read through
the configured Diana HTTPS REST endpoint, not through a key supplied by the
website or link. There is no plaintext or classical fallback.

Amounts, addresses, timing and ciphertext sizes remain public. Compromise of
the recoverable recipient key can expose old notes; there is no forward secrecy.
Sender verification uses the **current** registered signing key, so historical
notes may no longer verify after a key rotation. Full transaction history
requires a reachable indexer. Wallet decryption never exports its secret key;
approved Split pages do receive the decrypted receipt.
