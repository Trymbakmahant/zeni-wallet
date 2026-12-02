import { sha256, toUtf8Bytes } from "ethers";

const endpoint = "https://zeni-wallet.onrender.com/v1/notes/";
export const packetDigest = (packet: string) => sha256(toUtf8Bytes(packet));
const opts = (): RequestInit => ({ redirect: "error", credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(15000) });

export async function retrievePacket(digest: string, transport: typeof fetch = fetch): Promise<string> {
  if (!/^0x[0-9a-f]{64}$/.test(digest)) throw new Error("Invalid encrypted note fingerprint.");
  const response = await transport(endpoint + digest, opts());
  if (!response.ok) throw new Error("Encrypted note unavailable. Retry later.");
  const { packet } = await response.json();
  if (typeof packet !== "string" || packet.length > 16000 || packetDigest(packet) !== digest) throw new Error("Encrypted note fingerprint mismatch.");
  return packet;
}

export async function deliverPacket(packet: string, transport: typeof fetch = fetch) {
  const digest = packetDigest(packet);
  const response = await transport(endpoint + digest, { ...opts(), method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify({ packet }) });
  if (!response.ok) throw new Error("Encrypted delivery unavailable. Retry later.");
  await retrievePacket(digest, transport);
  return digest;
}
