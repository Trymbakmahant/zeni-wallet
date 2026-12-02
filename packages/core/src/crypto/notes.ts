import { mlkem1024, mldsa87, shake256 } from "@qorechain/pqc";
import { clearPqcStatusCache, fetchPqcStatus, KEM_ALGORITHM_ML_KEM_1024, parseKemKey, pqcStatusPublicKey, validateKemPublicKey } from "@qorechain/sdk";
import { concat, decodeBase64, encodeBase64, getBytes, toUtf8Bytes } from "ethers";
import { QORECHAIN_CONFIG } from "../account/constants.js";
import { bech32ToEvmAddress, derivePqcKeypair, evmToBech32Address, type DerivedAccountKeys } from "./derivation.js";

const network = QORECHAIN_CONFIG.cosmosChainId;
type Purpose = "transfer" | "split";
const bytes = (s: string) => new Uint8Array(toUtf8Bytes(s));
export function nativeAddress(value: string) {
  if (typeof value !== "string" || !/^qor1[a-z0-9]{38}$/.test(value) || evmToBech32Address(bech32ToEvmAddress(value)) !== value) throw new Error("Enter a canonical qor1 account address.");
  return value;
}

export function deriveKemKeypair(account: Pick<DerivedAccountKeys, "pqcSeedHex">) {
  const seed = shake256(getBytes(concat([bytes("zeni:ml-kem-1024:diana:v1"), getBytes(account.pqcSeedHex)])), 64);
  try { return mlkem1024.keygen(seed); } finally { seed.fill(0); }
}

export async function lookupKem(address: string, fetchImpl: typeof fetch = fetch) {
  const response = await fetchImpl(`${QORECHAIN_CONFIG.restUrl}/qorechain/pqc/v1/kem/${nativeAddress(address)}`, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error("The KEM registry is unavailable.");
  const raw = await response.json();
  // Do not treat a partial node response as permission to replace an existing key.
  if (typeof raw?.found !== "boolean" || raw.found !== !!raw.key) throw new Error("Unreadable KEM registry response.");
  const result = parseKemKey(raw);
  if (!result.found) return null;
  const k = result.key;
  if (!k || k.address !== address || k.algorithmId !== KEM_ALGORITHM_ML_KEM_1024) throw new Error("Invalid recipient KEM registry binding.");
  validateKemPublicKey(k.publicKey, k.algorithmId);
  return k.publicKey;
}

export async function registeredSigner(address: string, fetchImpl: typeof fetch = fetch) {
  clearPqcStatusCache();
  const status = await fetchPqcStatus({ rest: QORECHAIN_CONFIG.restUrl, address: nativeAddress(address), fetch: fetchImpl });
  const key = pqcStatusPublicKey(status);
  if (!status.registered || status.possessionProven === false || !key || key.length !== 2592 || (status.algorithmId !== undefined && status.algorithmId !== 1)) throw new Error("A registered ML-DSA-87 signing key is required.");
  return key;
}

// A fixed-position, versioned transcript avoids ambiguous concatenation and signs
// both identities, the intended application, its context, and all ciphertext bytes.
export async function sealNote(account: DerivedAccountKeys, to: string, purpose: Purpose, context: string, text: string, fetchImpl: typeof fetch = fetch) {
  const data = bytes(text);
  if (!data.length || data.length > 4096 || context.length > 100) throw new Error("Notes must contain 1 to 4096 UTF-8 bytes.");
  const pub = await lookupKem(to, fetchImpl);
  if (!pub) throw new Error(`No ML-KEM-1024 key registered for ${to}. Ask the recipient to enable confidential notes in Receive.`);
  const { cipherText, sharedSecret } = mlkem1024.encapsulate(pub);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const header = ["zeni-note/1", network, purpose, context, account.cosmosAddress, to, encodeBase64(cipherText), encodeBase64(iv)];
  try {
    const key = await crypto.subtle.importKey("raw", new Uint8Array(sharedSecret), "AES-GCM", false, ["encrypt"]);
    const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: bytes(JSON.stringify(header)) }, key, data);
    const body = [...header, encodeBase64(new Uint8Array(cipher))];
    const signer = derivePqcKeypair(account);
    try { return JSON.stringify([...body, encodeBase64(mldsa87.sign(signer.secretKey, bytes(JSON.stringify(body)), { hedged: true }))]); }
    finally { signer.secretKey.fill(0); }
  } finally { sharedSecret.fill(0); data.fill(0); }
}

export async function openNote(account: DerivedAccountKeys, packet: string, from: string, purpose: Purpose, context: string, fetchImpl: typeof fetch = fetch) {
  if (typeof packet !== "string" || packet.length > 16000) throw new Error("Invalid encrypted note.");
  const p = JSON.parse(packet);
  if (!Array.isArray(p) || p.length !== 10 || !p.every(v => typeof v === "string") ||
      p[0] !== "zeni-note/1" || p[1] !== network || p[2] !== purpose || p[3] !== context ||
      p[4] !== nativeAddress(from) || p[5] !== account.cosmosAddress) throw new Error("Note does not match this account or request.");
  const [kem, iv, cipher, sig] = p.slice(6).map(v => new Uint8Array(decodeBase64(v)));
  if (kem.length !== 1568 || iv.length !== 12 || cipher.length < 17 || cipher.length > 4112 || sig.length !== 4627 ||
      !mldsa87.verify(await registeredSigner(from, fetchImpl), bytes(JSON.stringify(p.slice(0, 9))), sig)) throw new Error("Invalid note signature or packet.");
  const pair = deriveKemKeypair(account);
  try {
    const secret = mlkem1024.decapsulate(pair.secretKey, kem);
    try {
      const key = await crypto.subtle.importKey("raw", new Uint8Array(secret), "AES-GCM", false, ["decrypt"]);
      const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: bytes(JSON.stringify(p.slice(0, 8))) }, key, cipher);
      return new TextDecoder("utf-8", { fatal: true }).decode(plain);
    } finally { secret.fill(0); }
  } finally { pair.secretKey.fill(0); }
}
