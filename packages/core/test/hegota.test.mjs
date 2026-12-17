import assert from "node:assert/strict";
import test from "node:test";
import { concat, dataSlice, decodeRlp, encodeRlp, keccak256, recoverAddress, Wallet, ZeroHash } from "ethers";
import { hegotaIntent, hegotaKey, sendHegotaTransaction, verifyHegotaProof } from "@zeni/core/hegota";
// ethereum/execution-specs@58942c65b3 tests/bogota/eip8141_frame_transactions/leansphincs_vectors.json
import vector from "./fixtures/hegota-lean.json" with { type: "json" };

const digest = vector.message.slice(0, 66);
test("Hegota accepts Ethereum's second_counter vector and rejects altered fields", () => {
  const data = concat([keccak256(vector.publicKey), digest, vector.publicKey, vector.signature]);
  assert.equal(verifyHegotaProof(data).digest, digest);
  for (const i of [2, 66, 130, data.length - 1]) {
    const altered = data.slice(0, i) + (data[i] === "0" ? "1" : "0") + data.slice(i + 1);
    assert.throws(() => verifyHegotaProof(altered));
  }
  assert.throws(() => verifyHegotaProof(data.slice(0, -2)));
  assert.throws(() => verifyHegotaProof(concat([keccak256(vector.publicKey), ZeroHash, vector.publicKey, vector.signature])));
});

const mnemonic = "test test test test test test test test test test test junk";
const wallet = Wallet.fromPhrase(mnemonic);
const account = { mnemonic, index: 0, classicalPrivateKey: wallet.privateKey };
const call = { chainId: "0x2a0f1895", from: wallet.address, to: "0x" + "22".repeat(20), data: "0x1234", value: "0x1" };
const intent = change => hegotaIntent("zeni_sendHegotaTransaction", [{ ...call, ...change }], wallet.address);

test("devnet request rejects frame injection, self delegation and wrong networks", () => {
  for (const change of [{ frames: [] }, { to: call.from }, { chainId: "0x1" }, { from: call.to }, { data: "0xa" }, { value: "-1" }]) {
    assert.throws(() => intent(change));
  }
});

test("developer call submits one type-6 transaction with two proofs bound to the same call", async t => {
  const key = hegotaKey(account);
  let submissions = 0;
  let raw;
  let expectedHash;
  t.mock.method(globalThis, "fetch", async (_, options) => {
    const { method, params } = JSON.parse(options.body);
    let result = {
      eth_chainId: call.chainId, eth_getCode: "0x", eth_getBalance: "0xde0b6b3a7640000",
      eth_getTransactionCount: "0x0",
      eth_getBlockByNumber: { hash: "0x5007c225d6a8656c8d3e01ec3cfa9823490b8df1f5e3835999162d7bfc48a758", baseFeePerGas: "0x7" },
    }[method];
    if (method === "eth_sendRawTransaction") {
      submissions++;
      raw = params[0];
      const decoded = decodeRlp(dataSlice(raw, 1));
      const witnesses = decoded[4].slice(0, 2).map(frame => {
        const proof = dataSlice(frame[5], 64);
        frame[5] = [dataSlice(frame[5], 0, 64), (proof.length === 132 ? "0x41" : "0x1632")];
        return keccak256(proof);
      });
      const hash = keccak256(concat(["0x06", encodeRlp(decoded)]));
      result = expectedHash = keccak256(concat(["0x06", encodeRlp([hash, keccak256(concat(witnesses))])]));
    }
    return Response.json({ id: 1, result });
  });
  const hash = await sendHegotaTransaction(intent(), account, () => {});
  assert.equal(hash, expectedHash);
  assert.equal(submissions, 1);
  assert.equal(dataSlice(raw, 0, 1), "0x06");
  const tx = decodeRlp(dataSlice(raw, 1));
  const [pq, secp, verify, send] = tx[4];
  assert.deepEqual(tx.slice(0, 4), [call.chainId, [], "0x", call.from.toLowerCase()]);
  assert.deepEqual(tx[4].map(f => f[0]), ["0x03", "0x03", "0x01", "0x02"]);
  assert.equal(verify[1], "0x03");
  assert.equal(send[2], call.to);
  assert.deepEqual(send.slice(4), ["0x01", call.data]);
  assert.equal(pq[2], key.verifier);
  assert.equal(dataSlice(pq[5], 0, 64), concat([key.key, ZeroHash]));
  const signature = dataSlice(secp[5], 64);
  const witness = dataSlice(pq[5], 64);
  pq[5] = [dataSlice(pq[5], 0, 64), "0x1632"];
  secp[5] = [dataSlice(secp[5], 0, 64), "0x41"];
  const signingHash = keccak256(concat(["0x06", encodeRlp(tx)]));
  assert.equal(verifyHegotaProof(concat([key.key, signingHash, witness])).key, key.key);
  assert.equal(recoverAddress(signingHash, concat([dataSlice(signature, 1), dataSlice(signature, 0, 1)])), call.from);
});
