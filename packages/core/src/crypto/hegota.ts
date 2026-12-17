import { mnemonicToSeedSync } from "@scure/bip39";
import { concat, encodeRlp, getAddress, getBytes, hexlify, keccak256, SigningKey, toBeHex, toUtf8Bytes, zeroPadValue, ZeroHash } from "ethers";
import * as Lean from "ox/LeanSphincs";

// Hegota devnet-0 v0.1.0, EIP-8141 at 2a8d5a4.
export const HEGOTA_VERIFIER = "0x00000000000000000000000000000000000081a3";
export const HEGOTA_CHAIN = "0x2a0f1895";
const SECP_VERIFIER = "0x00000000000000000000000000000000000081a1";
const genesis = "0x5007c225d6a8656c8d3e01ec3cfa9823490b8df1f5e3835999162d7bfc48a758";
const tip = 1_000_000_000n;
const maxFee = 10_000_000_000_000_000n;

export type HegotaIntent =
  | { kind: "hegotaKey"; from: string }
  | { kind: "hegota"; from: string; to: string; value: string; data: string; maxFee: string };

export function hegotaIntent(method: string, params: unknown, active: string): HegotaIntent {
  if (!Array.isArray(params) || params.length !== 1 || !params[0] || typeof params[0] !== "object") {
    throw new Error("Expected one Hegota request.");
  }
  const tx = params[0];
  const keyOnly = method === "zeni_getHegotaKey";
  const fields = keyOnly ? ["chainId", "from"] : ["chainId", "from", "to", "value", "data"];
  if ((!keyOnly && method !== "zeni_sendHegotaTransaction") || Object.keys(tx).some(k => !fields.includes(k))
    || tx.chainId !== HEGOTA_CHAIN || typeof tx.from !== "string" || getAddress(tx.from) !== getAddress(active)) {
    throw new Error("Expected Hegota devnet-0 and the connected account.");
  }
  const from = getAddress(active);
  if (keyOnly) return { kind: "hegotaKey", from };
  const { value = "0x0", data = "0x" } = tx;
  if (typeof tx.to !== "string" || typeof value !== "string" || !/^0x(?:0|[1-9a-fA-F][\da-fA-F]{0,63})$/.test(value)
    || typeof data !== "string" || !/^0x(?:[\da-fA-F]{2}){0,4096}$/.test(data)) {
    throw new Error("Provide an address, hex wei quantity and at most 4096 bytes of calldata.");
  }
  const to = getAddress(tx.to);
  // Never allow the default account's irreversible set-delegate operation.
  if (to === from || BigInt(to) < 65536n) throw new Error("Self and reserved targets are not supported.");
  return { kind: "hegota", from, to, value, data, maxFee: maxFee.toString() };
}

function payload(digest: string) {
  if (!/^0x[\da-fA-F]{64}$/.test(digest) || digest === ZeroHash) {
    throw new Error("Enter a nonzero 32-byte digest starting with 0x.");
  }
  return getBytes(digest + "00000000");
}

export function verifyHegotaProof(data: string) {
  if (data.length !== 2 + 5746 * 2 || !/^0x[\da-fA-F]+$/.test(data)) {
    throw new Error("Expected 5,746 bytes of hex proof data starting with 0x.");
  }
  const bytes = getBytes(data);
  const key = hexlify(bytes.subarray(0, 32));
  const digest = hexlify(bytes.subarray(32, 64));
  const publicKey = bytes.subarray(64, 100);
  const signature = bytes.subarray(100);
  if (key === ZeroHash || key !== keccak256(publicKey) ||
      !Lean.verify({ payload: payload(digest), publicKey, signature })) {
    throw new Error("Invalid leanSPHINCS proof.");
  }
  return { target: HEGOTA_VERIFIER, key, digest, data };
}

type Sender = Extract<HegotaIntent, { kind: "hegota" }>;
type Account = { mnemonic: string; index: number; classicalPrivateKey: string };

function withKey<T>(account: Account, use: (secret: Uint8Array, pk: string) => T): T {
  const seed = mnemonicToSeedSync(account.mnemonic);
  const secret = getBytes(keccak256(concat([toUtf8Bytes(`zeni:hegota-devnet-0:lean-e03316d:v1:${account.index}:`), seed])));
  seed.fill(0);
  try {
    return use(secret, Lean.getPublicKey({ privateKey: secret }));
  } finally {
    secret.fill(0);
  }
}

export function hegotaKey(account: Account) {
  return withKey(account, (_, publicKey) => ({ publicKey, key: keccak256(publicKey), verifier: HEGOTA_VERIFIER }));
}

const uint = (n: bigint | number) => BigInt(n) === 0n ? "0x" : toBeHex(n);

function signTransaction(tx: Sender, nonce: bigint, account: Account) {
  return withKey(account, (privateKey, pk) => {
    const pqClaim = concat([keccak256(pk), ZeroHash]);
    const ethClaim = concat([zeroPadValue(tx.from, 32), ZeroHash]);
    const proof = (target: string, gas: number, data: string | string[]) =>
      ["0x03", "0x", target, [uint(gas), "0x"], "0x", data];
    const envelope = (pq: string | string[], eth: string | string[]) => concat(["0x06", encodeRlp([
      HEGOTA_CHAIN, [], uint(nonce), tx.from, [
        proof(HEGOTA_VERIFIER, 24_000, pq),
        proof(SECP_VERIFIER, 6_000, eth),
        ["0x01", "0x03", tx.from, [uint(5000), "0x"], "0x", "0x"],
        ["0x02", "0x", tx.to, [uint(500_000), uint(500_000)], uint(BigInt(tx.value)), tx.data],
      ], [uint(maxFee), uint(tip)], [],
    ])]);
    // Zero msg resolves to this hash. The elided witness is a nested RLP list.
    const digest = keccak256(envelope([pqClaim, uint(5682)], [ethClaim, uint(65)]));
    const pq = concat([pk, Lean.sign({ privateKey, payload: payload(digest) })]);
    verifyHegotaProof(concat([keccak256(pk), digest, pq]));
    const sig = new SigningKey(account.classicalPrivateKey).sign(digest);
    const eth = concat([toBeHex(sig.yParity, 1), sig.r, sig.s]);
    const witness = keccak256(concat([keccak256(pq), keccak256(eth)]));
    return {
      raw: envelope(concat([pqClaim, pq]), concat([ethClaim, eth])),
      hash: keccak256(concat(["0x06", encodeRlp([digest, witness])])),
    };
  });
}

async function rpc(method: string, params: unknown[]) {
  const response = await fetch("https://rpc.hegota-devnet-0.ethpandaops.io", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    credentials: "omit", redirect: "error", signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error("Hegota RPC unavailable.");
  const reply = await response.json();
  if (reply.id !== 1 || reply.error || reply.result == null) throw new Error(`Hegota ${method} failed.`);
  return reply.result;
}

export async function sendHegotaTransaction(tx: Sender, account: Account, assertCurrent: () => void) {
  const [chain, block] = await Promise.all([rpc("eth_chainId", []), rpc("eth_getBlockByNumber", ["0x0", false])]);
  if (chain !== HEGOTA_CHAIN || block.hash !== genesis) throw new Error("Wrong Hegota network.");
  assertCurrent();
  const [code, balance, pending, latest] = await Promise.all([
    rpc("eth_getCode", [tx.from, "latest"]), rpc("eth_getBalance", [tx.from, "pending"]),
    rpc("eth_getTransactionCount", [tx.from, "pending"]), rpc("eth_getBlockByNumber", ["latest", false]),
  ]);
  if (code !== "0x") throw new Error("Only undelegated Hegota accounts are supported.");
  if (BigInt(balance) < maxFee + BigInt(tx.value)) throw new Error("Insufficient Hegota test ETH for value and maximum fee.");
  if (BigInt(pending) < 0n || BigInt(pending) >= 2n ** 64n - 1n) throw new Error("Invalid Hegota nonce.");
  // Upper bound for these four frames, including the 4096-byte calldata cap.
  if ((BigInt(latest.baseFeePerGas) + tip) * 1_300_000n > maxFee) throw new Error("Hegota fee cap exceeded.");
  assertCurrent();
  const signed = signTransaction(tx, BigInt(pending), account);
  await new Promise(resolve => setTimeout(resolve, 0));
  assertCurrent();
  try {
    const hash = await rpc("eth_sendRawTransaction", [signed.raw]);
    if (hash !== signed.hash) throw new Error("Unexpected transaction hash.");
    return signed.hash;
  } catch {
    throw new Error(`Submission not confirmed. Check Hegota for ${signed.hash} before retrying.`);
  }
}
