import { addressForNetwork, HandleClient } from "@qorechain/handles";

// Release trust anchor: obtain out of band from QoreChain, never from the lookup response.
declare const __ZENI_QOREX_REGISTRY_KEY__: string;
const registryPublicKey = typeof __ZENI_QOREX_REGISTRY_KEY__ === "string" ? __ZENI_QOREX_REGISTRY_KEY__ : "";
export const handleClaimGuide = "https://docs.qorechain.io/qorex/account-and-dashboard/#handle";

export async function resolveQorexHandle(input: string, options: { registryKey?: string; transport?: typeof fetch } = {}) {
  const handle = input.trim().toLowerCase();
  if (!/^@[a-z0-9_]{3,20}$/.test(handle)) throw new Error("Enter @ followed by 3-20 letters, digits or underscores.");
  const key = options.registryKey ?? registryPublicKey;
  if (!/^[0-9a-f]{64}$/i.test(key)) throw new Error("QoreX handle lookup is not configured yet. Ask your friend for their qor1 address.");
  const transport = options.transport ?? fetch;
  const client = new HandleClient({
    baseUrl: "https://zeni-wallet.onrender.com/v1/handles",
    registryPubkeyHex: key,
    fetchImpl: url => transport(url, { redirect: "error", credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(10000) }),
  });
  const { record } = await client.resolve(handle);
  // A perfectly signed record for a different handle must never satisfy this lookup.
  if (`@${record.handle}` !== handle) throw new Error("QoreX returned a different handle. No address was selected.");
  const address = addressForNetwork(record, "cosmos:qorechain-diana");
  if (!address) throw new Error("No owner-signed Diana address for this handle.");
  return { handle, address };
}
