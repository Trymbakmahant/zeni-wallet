# QoreX handles in Zeni

In the extension or on iPhone, choose **Find a friend by @handle** under Send or
Split bill. Verify the handle, compare the full native address with your friend,
then confirm. Zeni remembers the accepted address on the device and warns before
replacing it. The existing payment or Split review uses that address, not a
second lookup. Private receipts still require a registered recipient KEM key.

## Release configuration

Lookup is disabled until QoreChain supplies both of these public settings through
a trusted channel. Do not learn the verification key from a lookup response.

- Relay: set `QOREX_HANDLE_REGISTRY_URL` to the official HTTPS API base and
  retain the allowed extension and iOS origins. Redeploy. This proxy only
  fetches `/resolve/<handle>`; it receives the searched name, not any wallet key.
- Client builds: set `QOREX_HANDLE_REGISTRY_PUBLIC_KEY` to the official 64 hex
  digits (registry Ed25519 public key). Rebuild the extension ZIP and the iOS
  engine. The SDK verifies the owner and registry signatures on-device; Zeni
  additionally checks that the verified record matches the requested name.
- Before release, resolve a known handle and compare the result with its owner's
  address in QoreX. Unavailable or unverified lookups never supply a payment destination.

## Claiming

**Receive → Claim a QoreX @handle** explains eligibility and links to the official
claim instructions. This is not a native Zeni registration form. The current
QoreX SDK requires the native address derived from the owner's compressed public
key via RIPEMD160(SHA256(pubkey)). Zeni uses a coin-60 Ethereum account and
encodes the Ethereum address as `qor1…`. The same prefix does not make these
addresses interchangeable. Do not sign claims for substitute addresses or ask
users to import recovery phrases into another app. QoreX documents claiming
from its signed-in mobile app for eligible native accounts.

[Official SDK and integration limits](https://docs.qorechain.io/developer-tools/chain-bridge/)
· [QoreX claim guide](https://docs.qorechain.io/qorex/account-and-dashboard/#handle)
