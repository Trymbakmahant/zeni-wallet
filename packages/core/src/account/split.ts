import { formatUnits, hexlify, parseUnits } from "ethers";
import { derivePqcKeypair, type DerivedAccountKeys } from "../crypto/derivation.js";
import { nativeAddress, openNote, registeredSigner, sealNote } from "../crypto/notes.js";

export interface SplitDraft { title: string; breakdown: string; total: string; participants: string[]; organizer?: string }
export interface SplitLink { splitId: string; amount: string; recipient: string; packet: string }
export type SplitIntent = { kind: "createSplit"; draft: SplitDraft } | { kind: "openSplit"; link: SplitLink };

export const SPLIT_SITE = "https://zeni-wallet.vercel.app";
export function splitUrl(link: SplitLink, origin = SPLIT_SITE) {
  const url = new URL("/pay", origin);
  url.search = new URLSearchParams({ splitId: link.splitId, amount: link.amount, recipient: link.recipient }).toString();
  url.hash = encodeURIComponent(link.packet);
  return url.href;
}

export function parseSplitUrl(value: string, origin = SPLIT_SITE): SplitLink {
  if (typeof value !== "string" || value.length > 33000) throw new Error("Invalid Split link.");
  const url = new URL(value);
  if (url.origin !== origin || url.username || url.password || !/^\/pay\/?$/.test(url.pathname) || !url.hash || [...url.searchParams.keys()].length !== 3) throw new Error("Paste a complete Zeni payment link.");
  const intent = validateSplit("zeni_openSplit", [{ splitId: url.searchParams.get("splitId"), amount: url.searchParams.get("amount"), recipient: url.searchParams.get("recipient"), packet: decodeURIComponent(url.hash.slice(1)) }]);
  if (intent.kind !== "openSplit") throw new Error("Invalid Split link.");
  return intent.link;
}

function amount(value: unknown) {
  if (typeof value !== "string" || !/^\d{1,18}(?:\.\d{1,6})?$/.test(value) || parseUnits(value, 6) <= 0n) throw new Error("Use a positive QOR amount with up to six decimals.");
  return parseUnits(value, 6);
}

export function validateSplit(method: string, params: unknown): SplitIntent {
  if (!Array.isArray(params) || params.length !== 1 || !params[0] || typeof params[0] !== "object") throw new Error("Invalid split request.");
  const x = params[0];
  if (method === "zeni_createSplit") {
    const units = amount(x.total);
    if (typeof x.title !== "string" || !x.title.trim() || x.title.length > 120 || typeof x.breakdown !== "string" || new TextEncoder().encode(x.breakdown).length > 2200) throw new Error("Enter a title (120 characters) and receipt details (up to 2200 bytes).");
    if (!Array.isArray(x.participants) || x.participants.length < 1 || x.participants.length > 16 || new Set(x.participants).size !== x.participants.length || units < BigInt(x.participants.length)) throw new Error("Use 1–16 distinct participants with at least one micro-QOR each.");
    const participants = x.participants.map(nativeAddress);
    if (x.organizer !== undefined && (x.organizer !== participants[0] || participants.length < 2)) throw new Error("Include your wallet and at least one friend.");
    return { kind: "createSplit", draft: { title: x.title.trim(), breakdown: x.breakdown, total: formatUnits(units, 6), participants, ...(x.organizer === undefined ? {} : { organizer: x.organizer }) } };
  }
  if (method !== "zeni_openSplit" || typeof x.splitId !== "string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(x.splitId) || typeof x.packet !== "string" || x.packet.length > 16000) throw new Error("Malformed payment link.");
  const normalized = formatUnits(amount(x.amount), 6);
  if (x.amount !== normalized) throw new Error("Payment link amount changed.");
  return { kind: "openSplit", link: { splitId: x.splitId, amount: normalized, recipient: nativeAddress(x.recipient), packet: x.packet } };
}

export function splitShares(draft: SplitDraft) {
  const total = amount(draft.total), n = BigInt(draft.participants.length);
  return draft.participants.map((payer, i) => ({ payer, amount: formatUnits(total / n + (BigInt(i) < total % n ? 1n : 0n), 6) }));
}

export async function createSplit(account: DerivedAccountKeys, draft: SplitDraft, check: () => void, fetchImpl: typeof fetch = fetch) {
  if (draft.organizer !== undefined && draft.organizer !== account.cosmosAddress) throw new Error("Bill owner changed. Review the split again.");
  const registered = await registeredSigner(account.cosmosAddress, fetchImpl);
  const signer = derivePqcKeypair(account);
  try { if (hexlify(registered) !== hexlify(signer.publicKey)) throw new Error("The bill owner's registered signing key does not match this wallet."); }
  finally { signer.secretKey.fill(0); }
  const splitId = crypto.randomUUID(), links = [];
  const receipt = JSON.stringify({ title: draft.title, breakdown: draft.breakdown, total: draft.total, count: draft.participants.length });
  for (const share of splitShares(draft)) {
    if (share.payer === draft.organizer) continue;
    check();
    const packet = await sealNote(account, share.payer, "split", `${splitId}:${share.amount}`, receipt, fetchImpl);
    links.push({ ...share, splitId, recipient: account.cosmosAddress, packet });
  }
  check();
  return links;
}

export async function openSplit(account: DerivedAccountKeys, link: SplitLink, fetchImpl: typeof fetch = fetch) {
  const raw = await openNote(account, link.packet, link.recipient, "split", `${link.splitId}:${link.amount}`, fetchImpl);
  const receipt = JSON.parse(raw);
  if (!receipt || typeof receipt.title !== "string" || typeof receipt.breakdown !== "string" || typeof receipt.total !== "string" || !Number.isInteger(receipt.count)) throw new Error("Invalid signed receipt.");
  return { title: receipt.title, breakdown: receipt.breakdown, total: receipt.total, count: receipt.count, payer: account.cosmosAddress };
}
