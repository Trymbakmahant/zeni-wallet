import { Wallet } from "ethers";
import { type DerivedAccountKeys } from "../crypto/derivation.js";
import { nativeAddress } from "../crypto/notes.js";
import { splitUrl, validateSplit, type SplitLink } from "../account/split.js";
import { deliverPacket } from "./note-relay.js";

const base = "https://zeni-wallet.onrender.com/v1/split/";
const domain = { name: "Zeni Split Inbox", version: "1", chainId: 9800 };
const types = { Inbox: [{name:"action",type:"string"},{name:"nonce",type:"bytes32"},{name:"content",type:"string"}] };
export type SplitHistoryRow = { digest: string; sender: string; payer: string; splitId: string; amount: string; createdAt: string };
async function post(route: string, data: object, transport: typeof fetch) {
  const r = await transport(base + route, {method:"POST", redirect:"error", credentials:"omit", cache:"no-store",
    signal:AbortSignal.timeout(15000), headers:{"Content-Type":"application/json"}, body:JSON.stringify(data)});
  if (!r.ok) throw new Error("Split history unavailable. Retry later.");
  return r.json();
}
async function authenticated(account: DerivedAccountKeys, action: "send" | "history", digests: string[], check: () => void, transport: typeof fetch) {
  check();
  const { nonce } = await post("challenge",{account:account.cosmosAddress},transport);
  if (typeof nonce !== "string" || !/^0x[0-9a-f]{64}$/.test(nonce)) throw new Error("Invalid inbox challenge.");
  check();
  const signature = await new Wallet(account.classicalPrivateKey).signTypedData(domain,types,{action,nonce,content:digests.join(",")});
  check(); return post(action,{nonce,signature,digests},transport);
}
export async function deliverSplitRequests(account: DerivedAccountKeys, links: (SplitLink & {payer:string})[], check: () => void, transport = fetch) {
  const digests: string[] = [];
  for (const link of links) { check(); digests.push(await deliverPacket(link.packet,transport)); }
  await authenticated(account,"send",digests,check,transport); check();
  return digests;
}
export function historyLink(row: SplitHistoryRow) {
  if (!/^0x[0-9a-f]{64}$/.test(row.digest)) throw new Error("Invalid request fingerprint.");
  const link = {splitId:row.splitId,recipient:row.sender,amount:row.amount,packet:`relay1:${row.digest}`};
  validateSplit("zeni_openSplit",[link]); return splitUrl(link);
}
export async function readSplitHistory(account: DerivedAccountKeys, check: () => void, transport = fetch): Promise<SplitHistoryRow[]> {
  const {rows} = await authenticated(account,"history",[],check,transport); check();
  if (!Array.isArray(rows) || rows.length > 50) throw new Error("Invalid Split history.");
  for (const row of rows) {
    if (!row || (row.sender !== account.cosmosAddress && row.payer !== account.cosmosAddress) ||
      !Number.isFinite(Date.parse(row.createdAt))) throw new Error("Invalid Split history entry.");
    nativeAddress(row.payer); historyLink(row);
  }
  return rows;
}
