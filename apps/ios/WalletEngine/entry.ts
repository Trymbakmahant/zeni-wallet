import { AccountActivityClient, mergeAccountActivity, type ActivityCursor } from '../../../packages/core/src/rpc/activity';
import { resolveTransactionExplorerUrl } from '../../../packages/core/src/rpc/explorer';
import { ownsZeniId, resolveZeniId, prepareAuthorizedZeniClaim, reviewZeniClaim, verifySplitParticipant } from '../../../packages/core/src/rpc/zeni-id';
import { EvmTransactionClient } from '../../../packages/core/src/rpc/evm-transaction';
import { validateDappRequest } from '../../../packages/core/src/account/dapp';
import { createSplit, openSplit, parseSplitUrl, splitShares, splitUrl, validateSplit } from '../../../packages/core/src/account/split';
import { lookupKem, openNote, sealNote } from '../../../packages/core/src/crypto/notes';
import { deliverPacket, retrievePacket } from '../../../packages/core/src/rpc/note-relay';
import { deliverSplitRequests, readSplitHistory, historyLink } from '../../../packages/core/src/rpc/split-history';
import { ethers } from 'ethers';
import { clearPqcStatusCache, fetchPqcStatus, isRegisteredPqcKey } from '@qorechain/sdk';
import { bech32ToEvmAddress, deriveAccountKeys, derivePqcKeypair, generateNewMnemonic, isValidMnemonic, normalizeMnemonic } from '../../../packages/core/src/crypto/derivation';
import { AmmSwapClient, swapReceivedAmount } from '../../../packages/core/src/rpc/amm';
import { QorTransferClient } from '../../../packages/core/src/rpc/qor-transfer';
import { NativeTxError } from '../../../packages/core/src/rpc/native-transaction';
import { QORECHAIN_CONFIG, transactionExplorerUrl, transferNoteContext } from '../../../packages/core/src/account/constants';

const native = (kind: string, payload: unknown) => (window as any).webkit.messageHandlers.wallet.postMessage({ kind, payload: JSON.parse(JSON.stringify(payload)) });
// All networking goes through the native allowlist; WebKit has no network access.
globalThis.fetch = async (input: any, options: any = {}) => {
  const request = new Request(input, options);
  if (request.signal.aborted) throw new Error('Request cancelled.');
  const body = request.method === 'GET' ? undefined : await request.text();
  const result = await native('request', { url: request.url, method: request.method, body });
  if (request.signal.aborted) throw new Error('Request cancelled.');
  return new Response(result.body, { status: result.status, headers: { 'content-type': 'application/json' } });
};
if (!crypto.randomUUID) (crypto as any).randomUUID = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128;
  const h = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};

let account: ReturnType<typeof deriveAccountKeys> | null = null;
type PublicAccount = {
  classicalAddress: string;
  cosmosAddress: string;
  pqcPublicKeyHex: string;
  pqcPublicKeyHash: string;
};
let publicAccount: PublicAccount | null = null;
let epoch = 0;
let busy = false;
let history: any[] = [];
const quotes = new Map<string, { kind: string; quote: any; noteDigest?: string }>();
const chainHistory = new Map<string, { items: any[]; nextCursor: ActivityCursor | null; updatedAt: number | null }>();
const historyRequests = new Map<string, Promise<any>>();
async function accountActivity(older: boolean) {
  const active = watching(), version = epoch;
  const address = active.classicalAddress;
  let snapshot = chainHistory.get(address);
  let error: string | null = null;
  if (!older || !snapshot || snapshot.nextCursor) {
    let request = historyRequests.get(address);
    if (!request) {
      request = new AccountActivityClient().page(address, older ? snapshot?.nextCursor : null);
      historyRequests.set(address, request);
    }
    try {
      const page = await request;
      const combined = mergeAccountActivity(snapshot?.items || [], page.items);
      snapshot = { items: combined.slice(0,500), nextCursor: combined.length >= 500 ? null : page.nextCursor, updatedAt: Date.now() };
      chainHistory.set(address, snapshot);
      while (chainHistory.size > 10) chainHistory.delete(chainHistory.keys().next().value!);
    } catch { error = 'Could not refresh on-chain history. Available activity is shown below. Please retry.'; }
    finally { if (historyRequests.get(address) === request) historyRequests.delete(address); }
  }
  if (version !== epoch || !samePublicAccount(publicAccount, active)) throw new Error('Account changed. Refresh activity.');
  const local = history.filter(item => item.account === active.cosmosAddress || item.account?.toLowerCase() === address.toLowerCase()).map(item => ({
    ...item, source: 'local', type: item.stage === 'swap' ? 'SWAP' : item.stage === 'registration' ? 'SETUP' : 'SEND',
    amount: item.stage === 'transfer' ? item.amountIn : undefined, token: item.tokenIn, to: item.recipient,
  }));
  const items = mergeAccountActivity(local, snapshot?.items || []).map(item => ({
    ...item, account: active.cosmosAddress, nativeChain: item.nativeChain === true, hasPrivateNote: !!(item.encryptedNote || item.noteFileRef?.relay),
    stage: item.type === 'SETUP' ? 'registration' : item.type === 'SEND' ? 'transfer' : item.type.toLowerCase(),
    amountIn: item.amount ?? item.amountIn, tokenIn: item.token ?? item.tokenIn, recipient: item.to,
  }));
  return { items, hasMore: !!snapshot?.nextCursor, updatedAt: snapshot?.updatedAt ?? null, error };
}
const messageReviews = new Map<string, { hex: string; expiresAt: number }>();

function errorMessage(error: any): string {
  if (error instanceof NativeTxError) return error.message;
  return error?.info?.error?.message || error?.reason || error?.shortMessage || error?.message || 'QoreChain request failed.';
}
async function record(item: any) {
  const previous = history.find(entry => entry.hash === item.hash);
  const next = { ...previous, ...item, timestamp: previous?.timestamp || Date.now() };
  // Persist before broadcasting. Retain every unresolved transaction, even when history is long.
  const others = history.filter(entry => entry.hash !== item.hash);
  history = [next, ...others.filter(entry => entry.status === 'PENDING'), ...others.filter(entry => entry.status !== 'PENDING').slice(0, 100)];
  await native('activity', history);
}
const provider = new ethers.JsonRpcProvider(QORECHAIN_CONFIG.rpcUrls[0], undefined, { batchMaxCount: 1, cacheTimeout: -1 });
const swaps = new AmmSwapClient(provider);
// Quote preparation needs public key registration status, never a private signing key.
async function publicStatus(active: PublicAccount) {
  clearPqcStatusCache();
  const status = await fetchPqcStatus({ rest: QORECHAIN_CONFIG.restUrl, address: active.cosmosAddress, fetch: globalThis.fetch });
  if (status.registered) {
    if (isRegisteredPqcKey(status, ethers.getBytes(active.pqcPublicKeyHex)) !== true) {
      throw new Error('This account has a different or unreadable PQC key registered. Restore the original wallet before sending.');
    }
    if (status.possessionProven === false) throw new Error('The registered PQC key needs proof-of-possession migration before sending.');
  }
  return status;
}
class PublicSwapQuotes extends AmmSwapClient {
  protected override status(active: any) { return publicStatus(active); }
}
class PublicTransferQuotes extends QorTransferClient {
  protected override status(active: any) { return publicStatus(active); }
}
const swapQuotes = new PublicSwapQuotes(provider);
const transferQuotes = new PublicTransferQuotes(provider);
function watching(): PublicAccount {
  if (!publicAccount) throw new Error('Import a wallet before viewing balances.');
  return publicAccount;
}
function samePublicAccount(a: PublicAccount | null, b: PublicAccount): boolean {
  return a?.classicalAddress === b.classicalAddress && a.cosmosAddress === b.cosmosAddress
    && a.pqcPublicKeyHex === b.pqcPublicKeyHex && a.pqcPublicKeyHash === b.pqcPublicKeyHash;
}
const transfers = new QorTransferClient(provider);
function unlocked() {
  if (!account) throw new Error('Unlock your wallet to continue.');
  return account;
}
function checkSession(active: any, version: number) {
  if (account !== active || version !== epoch) throw new Error('Wallet locked or account changed. Review again.');
}
async function reconcile() {
  for (const item of [...history].filter(i => i.status === 'PENDING')) {
    try {
      if (item.nativeChain) {
        const receipt = await swaps.receipt(item.hash);
        if (!receipt || receipt.code === undefined || BigInt(receipt.height || '0') <= 0n) continue;
        await record({ ...item, status: Number(receipt.code) === 0 ? 'CONFIRMED' : 'FAILED', amountOut: item.stage === 'swap' && Number(receipt.code) === 0 ? swapReceivedAmount(receipt, item.account, item.tokenOut) : undefined, error: Number(receipt.code) === 0 ? undefined : receipt.raw_log });
      } else {
        const receipt = await provider.getTransactionReceipt(item.hash);
        if (receipt && receipt.status !== null) await record({ ...item, status: receipt.status === 1 ? 'CONFIRMED' : 'FAILED', gasCost: `${ethers.formatEther(receipt.fee)} QOR` });
      }
    } catch { /* Unknown remains pending: never infer success from a network error. */ }
  }
  return history;
}
async function noPending(active: any) {
  await reconcile();
  if (history.some(i => i.account === active.cosmosAddress && i.status === 'PENDING')) throw new Error('A previous transaction is pending. Check Activity before sending another.');
}
function remember(kind: string, quote: any, noteDigest?: string) {
  for (const [id, item] of quotes) if (item.quote.expiresAt <= Date.now()) quotes.delete(id);
  if (quotes.size >= 20) quotes.delete(quotes.keys().next().value!);
  quotes.set(quote.id, { kind, quote, noteDigest });
  return quote;
}
async function invoke(method: string, payload: any) {
  try {
    if (method === 'explorerUrl') return resolveTransactionExplorerUrl(payload.hash);
    if (method === 'resolveHandle') return resolveZeniId(payload.handle, provider);
    if (method === 'ownsZeniId') return ownsZeniId(payload.address, provider);
    if (method === 'verifySplitParticipant') return verifySplitParticipant(payload.handle, provider);
    if (method === 'generateMnemonic') return generateNewMnemonic(128);
    if (method === 'validateMnemonic') return typeof payload.mnemonic === 'string' && isValidMnemonic(normalizeMnemonic(payload.mnemonic));
    if (method === 'restoreActivity') { history = payload; return true; }
    if (method === 'watchAccount') {
      const next: PublicAccount = {
        classicalAddress: ethers.getAddress(payload.evmAddress), cosmosAddress: payload.cosmosAddress,
        pqcPublicKeyHex: payload.pqcPublicKeyHex, pqcPublicKeyHash: payload.pqcPublicKeyHashHex,
      };
      if (ethers.getAddress(bech32ToEvmAddress(next.cosmosAddress)) !== next.classicalAddress
        || !ethers.isHexString(next.pqcPublicKeyHex) || !ethers.isHexString(next.pqcPublicKeyHash, 32)) {
        throw new Error('Invalid public wallet account.');
      }
      if (!samePublicAccount(publicAccount, next)) {
        if (busy) throw new Error('A transaction is still in progress.');
        epoch++; account = null; quotes.clear(); messageReviews.clear(); publicAccount = next;
      }
      return true;
    }
    if (method === 'lock' || method === 'releaseReviewKeys') {
      epoch++; account = null; messageReviews.clear();
      if (method === 'lock') quotes.clear();
      return true;
    }
    if (method === 'unlock' || method === 'derivePublicAccount') {
      if (busy) throw new Error('A transaction is still in progress.');
      const mnemonic = normalizeMnemonic(payload.mnemonic);
      if (!isValidMnemonic(mnemonic)) throw new Error('Enter a valid BIP-39 recovery phrase.');
      const index = payload.accountIndex ?? 0;
      if (!Number.isSafeInteger(index) || index < 0 || index >= 100) throw new Error('Invalid account index.');
      const next = deriveAccountKeys(mnemonic, '', index);
      const keypair = derivePqcKeypair(next);
      const pqcPublicKeyHex = ethers.hexlify(keypair.publicKey);
      keypair.secretKey.fill(0);
      const metadata: PublicAccount = { classicalAddress: next.classicalAddress, cosmosAddress: next.cosmosAddress,
        pqcPublicKeyHex, pqcPublicKeyHash: next.pqcPublicKeyHash };
      const result = { evmAddress: next.classicalAddress, cosmosAddress: next.cosmosAddress, pqcPublicKeyHex, pqcPublicKeyHashHex: next.pqcPublicKeyHash };
      if (method === 'derivePublicAccount') return result; // Derivation does not unlock or change the signing session.
      // Preserve canonical reviews only when authentication loads the exact reviewed public account.
      if (!samePublicAccount(publicAccount, metadata)) { quotes.clear(); messageReviews.clear(); }
      epoch++; publicAccount = metadata; account = next;
      return result;
    }
    if (method === 'reconcile') return await reconcile();
    if (method === 'accountActivity') return await accountActivity(payload.older === true);
    if (method === 'balances') {
      const active = watching();
      const [bank, evm] = await Promise.all([swaps.balances(active.cosmosAddress), provider.getBalance(active.classicalAddress, 'pending')]);
      if (!samePublicAccount(publicAccount, active)) throw new Error('Account changed. Refresh balances.');
      return { bank, evmQor: ethers.formatEther(evm) };
    }
    const signing = ['executeSwap', 'executeTransfer', 'mintId', 'signDappMessage', 'reviewKem', 'registerKem', 'createSplit', 'openSplit', 'splitHistory', 'openPaymentNote'].includes(method);
    const active = signing ? unlocked() : watching(), version = epoch;
    const check = () => {
      if (version !== epoch || (signing ? account !== active : publicAccount !== active)) {
        throw new Error('Wallet session changed. Review again.');
      }
    };
    // Shared quote APIs accept DerivedAccountKeys, but their public-status adapters above read only metadata.
    const quoteAccount = active as ReturnType<typeof deriveAccountKeys>;
    if (busy) throw new Error('A transaction is already in progress.');
    if (method === 'reviewId') {
      const review = await reviewZeniClaim(payload.name, active, provider);
      check(); return remember('id', review);
    }
    if (method === 'splitHistory') return (await readSplitHistory(unlocked(),check)).map(row=>({...row,url:historyLink(row)}));
    if (method === 'splitShares' || method === 'createSplit') {
      const intent = validateSplit('zeni_createSplit', [payload.draft]);
      if (intent.kind !== 'createSplit') throw new Error('Invalid split.');
      if (method === 'splitShares') return splitShares(intent.draft);
      const result = [];
      const links = await createSplit(unlocked(), intent.draft, check);
      let digests: string[] | undefined;
      if (payload.inbox === true) {
        try { digests = await deliverSplitRequests(unlocked(),links,check); } catch { check(); }
      }
      for (const link of links) {
        check();
        const packet: string = digests ? `relay1:${digests[result.length]}` : payload.short === true && !payload.inbox ? `relay1:${await deliverPacket(link.packet)}` : link.packet;
        result.push({ payer: link.payer, amount: link.amount, delivered: !!digests, url: splitUrl({ ...link, packet }) });
      }
      check(); return result;
    }
    if (method === 'openSplit') {
      const link = parseSplitUrl(payload.url);
      if (link.packet.startsWith('relay1:')) link.packet = await retrievePacket(link.packet.slice(7));
      check();
      const receipt = await openSplit(unlocked(), link);
      check(); return { ...receipt, recipient: link.recipient, amount: link.amount, splitId: link.splitId };
    }
    if (method === 'openPaymentNote') {
      const item = chainHistory.get(active.classicalAddress)?.items.find(i => i.hash === payload.hash);
      const note = item?.encryptedNote ?? item?.noteFileRef;
      if (!note || (!note.packet && !note.relay)) throw new Error('Refresh Activity to load this payment.');
      const packet = note.packet ?? await retrievePacket(note.digest);
      check(); const text = await openNote(unlocked(), packet, note.sender, 'transfer', note.units);
      check(); return text;
    }
    if (method === 'reviewKem') {
      const budget = await transfers.kemBudget(unlocked()); check();
      if (!budget) return { registered: true };
      return remember('kem', { ...budget, registered: false, from: active.cosmosAddress, id: crypto.randomUUID(), expiresAt: Date.now()+120000 });
    }
    if (method === 'registerKem') {
      const q = quotes.get(payload.quoteId);
      if (q?.kind !== 'kem' || q.quote.from !== active.cosmosAddress || q.quote.expiresAt <= Date.now()) throw new Error('Review setup fees again.');
      quotes.delete(payload.quoteId); busy = true;
      try {
        await noPending(active); check();
        const u = await transfers.registerKem(unlocked(), q.quote, () => {check(); if (Date.now() >= q.quote.expiresAt) throw new Error('Review expired. Check Activity.');}, u =>
          record({ account: active.cosmosAddress, hash: u.hash, nativeChain: true, stage: 'registration', status: u.status, gasCost: `${ethers.formatUnits(u.feeUqor, 6)} QOR`, error: u.error }));
        return u.hash;
      } finally { busy = false; }
    }
    if (method === 'prepareDapp') {
      const intent = validateDappRequest(payload.method, payload.params, active.classicalAddress);
      if (intent.kind === 'message') {
        const reviewId = crypto.randomUUID();
        messageReviews.clear();
        messageReviews.set(reviewId, { hex: intent.hex, expiresAt: Date.now() + 120000 });
        return { kind: 'message', message: intent.text, reviewId };
      }
      await noPending(active); check();
      const quote = await transferQuotes.prepare(quoteAccount, intent.to, intent.amount);
      check(); remember('transfer', quote);
      return { kind: 'transfer', quote, reviewId: quote.id };
    }
    if (method === 'signDappMessage') {
      const review = messageReviews.get(payload.reviewId);
      messageReviews.delete(payload.reviewId);
      if (!review || review.expiresAt <= Date.now()) throw new Error('Message review expired. Review again.');
      check();
      const signature = await new ethers.Wallet(unlocked().classicalPrivateKey).signMessage(ethers.getBytes(review.hex));
      check(); return signature;
    }
    if (method === 'prepareSwap') {
      await noPending(active); check();
      const quote = await swapQuotes.prepareSwap(quoteAccount, payload.tokenIn, payload.tokenOut, payload.amount, payload.slippageBps);
      check(); return remember('swap', quote);
    }
    if (method === 'prepareTransfer') {
      await noPending(active); check();
      const quote = await transferQuotes.prepare(quoteAccount, payload.recipient.trim(), payload.amount, undefined, undefined, payload.token);
      let digest: string | undefined;
      if (payload.note) {
        if (payload.amount === 'MAX') throw new Error('Enter an exact amount for a confidential transfer.');
        const bytes = ethers.toUtf8Bytes(payload.note);
        if (bytes.length > 4096) throw new Error('Private notes must be at most 4096 UTF-8 bytes.');
        if (!await lookupKem(quote.nativeTo)) throw new Error('Ask the recipient to enable private notes in Receive.');
        // Keep only the commitment with the quote. Signing waits for final Keychain approval.
        digest = ethers.sha256(bytes);
      }
      check(); return remember('transfer', quote, digest);
    }
    const kind = method === 'mintId' ? 'id' : method === 'executeSwap' ? 'swap' : method === 'executeTransfer' ? 'transfer' : null;
    if (!kind) throw new Error('Unsupported wallet operation.');
    const stored = quotes.get(payload.quoteId);
    if (!stored || stored.kind !== kind || stored.quote.expiresAt <= Date.now()) throw new Error('This review expired. Get a fresh quote.');
    const quote = stored.quote;
    quotes.delete(quote.id);
    busy = true;
    try {
      await noPending(active); check();
      // Re-check expiry throughout multi-step registration/authorization, not only at entry.
      const reviewed = () => { check(); if (Date.now() >= quote.expiresAt) throw new Error('The review expired. Completed setup fees may have been charged. Review again.'); };
      if (kind === 'id') {
        const signedClaim = await prepareAuthorizedZeniClaim(quote, unlocked(), provider, reviewed);
        return await new EvmTransactionClient(provider).send(unlocked(), signedClaim, reviewed,
          u => record({ account: active.cosmosAddress, stage: 'setup', nativeChain: true, hash: u.hash, status: u.status, gasCost: `${ethers.formatUnits(u.feeUqor, 6)} QOR`, error: u.error }),
          u => record({ account: active.cosmosAddress, stage: 'zeniId', nativeChain: false, hash: u.hash, status: u.status, error: u.error }));
      }
      if (kind === 'swap') {
        let stage = 'swap';
        try {
          return await swaps.executeSwap(unlocked(), quote, reviewed, async (update, currentStage) => {
            stage = currentStage;
            await record({ hash: update.hash, account: active.cosmosAddress, nativeChain: true, stage, tokenIn: quote.tokenIn, tokenOut: quote.tokenOut, amountIn: quote.amountIn, amountOut: stage === 'swap' ? swapReceivedAmount(update.receipt, active.cosmosAddress, quote.tokenOut) : undefined, status: update.status, gasCost: `${ethers.formatUnits(update.feeUqor, 6)} QOR`, error: update.error });
          });
        } catch (error) {
          if (error instanceof NativeTxError) return { hash: error.update.hash, stage, status: error.update.status, explorerUrl: transactionExplorerUrl(error.update.hash), error: error.message };
          throw error;
        }
      }
      const observe = (stage: string) => (u: import('../../../packages/core/src/rpc/native-transaction').NativeTxUpdate) =>
        record({ account: active.cosmosAddress, tokenIn: quote.token, amountIn: quote.amount, recipient: quote.to, stage, nativeChain: true, hash: u.hash, status: u.status, gasCost: `${ethers.formatUnits(u.feeUqor, 6)} QOR`, error: u.error });
      try {
        const digest = payload.note ? ethers.sha256(ethers.toUtf8Bytes(payload.note)) : undefined;
        if (digest !== stored.noteDigest) throw new Error('The private note changed. Review the transfer again.');
        if (stored.noteDigest) {
          reviewed();
          const packet = await sealNote(unlocked(), quote.nativeTo, 'transfer', transferNoteContext(quote.token, quote.amountUnits), payload.note);
          reviewed();
          quote.note = { packet, dataFeeUqor: '0' };
        }
        const hash = await transfers.send(unlocked(), quote, reviewed, observe('registration'), observe('transfer'));
        return { hash, stage: 'transfer', status: 'CONFIRMED', explorerUrl: transactionExplorerUrl(hash) };
      } catch (error) {
        if (error instanceof NativeTxError) return { hash: error.update.hash, stage: history.find(item => item.hash === error.update.hash)?.stage || 'transfer', status: error.update.status, explorerUrl: transactionExplorerUrl(error.update.hash), error: error.message };
        throw error;
      }
    } finally { busy = false; }
  } catch (error) { throw new Error(errorMessage(error)); }
}
(window as any).ZeniEngine = { invoke };
