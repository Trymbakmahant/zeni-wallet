import { AbiCoder, formatEther, getAddress, getBytes, hexlify, id, Interface, JsonRpcProvider, keccak256, parseEther, parseUnits, ZeroAddress } from "ethers";
import { mldsa87 } from "@qorechain/pqc";
import { recommendedGasPriceUqor } from "@qorechain/sdk";
import { QORECHAIN_CONFIG } from "../account/constants.js";
import { validateEvmRequest } from "../account/evm-request.js";
import { derivePqcKeypair, evmToBech32Address, type DerivedAccountKeys } from "../crypto/derivation.js";
import { EvmTransactionClient } from "./evm-transaction.js";
import { NATIVE_GAS_CAP } from "./native-transaction.js";
import { lookupKem, nativeAddress } from "../crypto/notes.js";

export const ZENI_ID_REGISTRY = "0xeeb41A340E5ae69873fDb6e98b2A377B0C49983C";
export const ZENI_ID_RUNTIME_HASH = "0xcdf97e40fc8428ce9a23d09538ccaa9bdbd7b832d62527bd6e57e990048161c9";
const abi = new Interface(["function balanceOf(address) view returns(uint256)", "function resolve(string) view returns(address)", "function claimDigest(string,address,uint256) view returns(bytes32)", "function claim(string,uint256,bytes)"]);
let defaultProvider: JsonRpcProvider | undefined;

export function zeniIdLabel(name: string) {
  const label = name.trim().replace(/\.zeni$/, "");
  if (!/^[a-z0-9]{3,20}$/.test(label)) throw new Error("Use 3-20 lowercase letters or digits before .zeni.");
  return label;
}

type Reader = Pick<JsonRpcProvider, "send" | "getCode" | "call">;
async function verifiedRegistry(provider?: Reader, deployment = ZENI_ID_REGISTRY) {
  if (!deployment || getAddress(deployment) === ZeroAddress) throw new Error("Zeni ID is not configured on Diana in this build.");
  const to = getAddress(deployment);
  const reader = provider ?? (defaultProvider ??= new JsonRpcProvider(QORECHAIN_CONFIG.rpcUrls[0], undefined, { batchMaxCount: 1, cacheTimeout: -1 }));
  if (BigInt(await reader.send("eth_chainId", [])) !== 9800n || keccak256(await reader.getCode(to)) !== ZENI_ID_RUNTIME_HASH)
    throw new Error("Cannot verify the Zeni ID registry on Diana.");
  return { reader, to };
}

export async function ownsZeniId(account: string, provider?: Reader) {
  const { reader, to } = await verifiedRegistry(provider);
  const data = abi.encodeFunctionData("balanceOf", [getAddress(account)]);
  const result = await reader.call({ to, data });
  return abi.decodeFunctionResult("balanceOf", result)[0] > 0n;
}

export async function readZeniId(name: string, provider?: Reader, deployment = ZENI_ID_REGISTRY) {
  const label = zeniIdLabel(name);
  const { reader, to } = await verifiedRegistry(provider, deployment);
  const result = await reader.call({ to, data: abi.encodeFunctionData("resolve", [label]) });
  const owner = getAddress(abi.decodeFunctionResult("resolve", result)[0]);
  return { label, to, owner };
}

export async function resolveZeniId(name: string, provider?: Reader) {
  const { label, owner } = await readZeniId(name, provider);
  if (owner === ZeroAddress) throw new Error("This Zeni ID has not been claimed.");
  return { handle: `${label}.zeni`, address: evmToBech32Address(owner) };
}

type ClaimAccount = Pick<DerivedAccountKeys, "classicalAddress" | "pqcPublicKeyHash">;
export async function verifySplitParticipant(input: string, provider?: Reader) {
  const value = input.trim();
  const person = value.startsWith("qor1") && !value.endsWith(".zeni")
    ? {handle: "", address: nativeAddress(value)}
    : value.startsWith("0x") && !value.endsWith(".zeni")
      ? {handle: "", address: evmToBech32Address(getAddress(value))}
      : await resolveZeniId(value, provider);
  if (!await lookupKem(person.address)) throw new Error("Private receipts aren’t enabled for this wallet. Ask them to enable private notes in Receive.");
  return person;
}
export interface IdReview { id: string; name: string; owner: string; digest: string; maxFee: string; deadline: number; expiresAt: number }

async function claimDigest(name: string, account: ClaimAccount, deadline: number, provider: Reader) {
  const { label, owner, to } = await readZeniId(name, provider);
  if (owner !== ZeroAddress) throw new Error("This Zeni ID is already claimed.");
  // Reconstruct locally: never sign an arbitrary digest supplied by an RPC node.
  const digest = keccak256(AbiCoder.defaultAbiCoder().encode(
    ["bytes32","uint256","address","uint256","address","address","bytes32","uint256","uint256"],
    [id("ZeniID.claim.v1"), 9800, to, id(label), ZeroAddress, account.classicalAddress, account.pqcPublicKeyHash, 0, deadline]));
  let result;
  try {
    result = await provider.call({ to, data: abi.encodeFunctionData("claimDigest", [label, account.classicalAddress, deadline]) });
  } catch { throw new Error("Cannot verify your registered ML-DSA-87 key. Check PQ key registration and retry."); }
  if (abi.decodeFunctionResult("claimDigest", result)[0] !== digest) throw new Error("Registered signing key or claim digest mismatch.");
  return digest;
}

export async function reviewZeniClaim(name: string, account: ClaimAccount, provider: Reader): Promise<IdReview> {
  const label = zeniIdLabel(name), now = Date.now(), deadline = Math.floor(now / 1000) + 300;
  const digest = await claimDigest(label, account, deadline, provider);
  const [price, setup] = await Promise.all([provider.send("eth_gasPrice", []), recommendedGasPriceUqor({rest: QORECHAIN_CONFIG.restUrl, fetch: globalThis.fetch})]);
  const gasPrice = BigInt(price), setupPrice = parseUnits(setup, 12);
  if (gasPrice <= 0n || setupPrice <= 0n) throw new Error("Network fees unavailable.");
  // This is a spending ceiling, not a simulated quote. Simulation needs the real proof.
  const setupWei = ((setupPrice * NATIVE_GAS_CAP + 10n**12n - 1n) / 10n**12n) * 10n**12n;
  return { id: crypto.randomUUID(), name: `${label}.zeni`, owner: account.classicalAddress, deadline, digest,
    expiresAt: now + 120000, maxFee: formatEther(gasPrice * 2_000_000n + setupWei) };
}

export async function prepareAuthorizedZeniClaim(review: IdReview, account: DerivedAccountKeys, provider: JsonRpcProvider, check: () => void) {
  const assertCurrent = () => {
    check();
    if (review.owner !== account.classicalAddress || Date.now() >= review.expiresAt) throw new Error("Claim review expired or account changed.");
  };
  assertCurrent();
  const digest = await claimDigest(review.name, account, review.deadline, provider);
  if (digest !== review.digest) throw new Error("Claim changed. Review again.");
  assertCurrent();
  const pair = derivePqcKeypair(account);
  let proof: string;
  try {
    if (keccak256(pair.publicKey) !== account.pqcPublicKeyHash) throw new Error("Local signing key mismatch.");
    proof = hexlify(mldsa87.sign(pair.secretKey, getBytes(digest), { hedged: true }));
  } finally { pair.secretKey.fill(0); }
  const data = abi.encodeFunctionData("claim", [zeniIdLabel(review.name), review.deadline, proof]);
  const intent = validateEvmRequest([{from: review.owner, to: ZENI_ID_REGISTRY, value: "0x0", data}], review.owner);
  const quote = await new EvmTransactionClient(provider).prepare(account, intent);
  assertCurrent();
  if (quote.registrationRequired || parseEther(quote.maxNetworkFee) > parseEther(review.maxFee)) throw new Error("Setup or fees changed beyond the reviewed limit. No transaction sent.");
  quote.expiresAt = Math.min(quote.expiresAt, review.expiresAt);
  return quote;
}
