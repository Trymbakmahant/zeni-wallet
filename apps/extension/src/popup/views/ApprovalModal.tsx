import React, { useEffect, useState } from "react";
import { Globe, Check, X, LoaderCircle } from "lucide-react";
import type { QorTransferQuote, EvmQuote } from "@zeni/core";
import { splitShares } from "@zeni/core";
import { formatEther } from "ethers";
import { EvmReview } from "./EvmReview";
import { useWallet, type PendingApproval } from "../context/WalletContext";

export const ApprovalModal: React.FC = () => {
  const { pendingApprovals } = useWallet();
  const current = pendingApprovals[0];
  return current ? <ApprovalReview key={current.internalId} current={current} /> : null;
};

function ApprovalReview({ current }: { current: PendingApproval }) {
  const { resolveApproval, activeAddress } = useWallet();
  const [quote, setQuote] = useState<QorTransferQuote | EvmQuote | null>(null);
  const [loading, setLoading] = useState(false), [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0), [now, setNow] = useState(Date.now());
  const isConnect = current.payload.method === "eth_requestAccounts";
  const intent = current.intent;
  const isEvm = intent?.kind === "evm";
  const hegota = intent?.kind === "hegota" || intent?.kind === "hegotaKey";
  useEffect(() => {
    if (intent?.kind !== "transfer" && intent?.kind !== "evm") return;
    let disposed = false;
    setLoading(true); setError(null); setQuote(null);
    const timeout = setTimeout(() => {
      disposed = true;
      setLoading(false);
      setError("Fee calculation timed out. Retry fee review to continue.");
    }, 30_000);
    chrome.runtime.sendMessage({ type: "PREPARE_DAPP_APPROVAL", internalId: current.internalId }, response => {
      const transportError = chrome.runtime.lastError?.message;
      if (disposed) return;
      clearTimeout(timeout);
      setLoading(false);
      if (transportError || !response?.success) setError(transportError || response?.error || "Could not calculate fees.");
      else setQuote(response.data);
    });
    return () => { disposed = true; clearTimeout(timeout); };
  }, [current.internalId, intent?.kind, attempt]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const expired = !!quote && quote.expiresAt <= now;
  const unavailable = !isConnect && !intent;
  const needsReview = (intent?.kind === "transfer" || intent?.kind === "evm") && (loading || !quote || expired || !!error);
  const canApprove = !busy && !unavailable && !needsReview;
  async function decide(approved: boolean) {
    if (busy || (approved && !canApprove)) return;
    setBusy(true); setError(null);
    try { await resolveApproval(current.internalId, approved, quote?.id); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "Request failed. Check Activity before retrying."); }
    finally { setBusy(false); }
  }
  const detailClass = "p-3.5 rounded-2xl bg-[#0D0D10] border border-[#222226] space-y-2 text-xs";
  return <div className="fixed inset-0 bg-black/95 backdrop-blur-md z-50 flex flex-col p-5 text-white animate-fade-in">
    <div data-approval-content className="flex-1 min-h-0 overflow-y-auto pb-3">
      <div className={isEvm ? "flex items-center gap-3 pb-3 border-b border-[#222226]" : "flex flex-col items-center pt-2 pb-4 text-center border-b border-[#222226]"}>
        <Globe className={isEvm ? "w-6 h-6 shrink-0 text-[#E06341]" : "w-8 h-8 text-[#E06341] mb-2"} />
        <div className="min-w-0">
        <h2 className={isEvm ? "font-semibold text-sm truncate" : "font-bold text-base break-words w-full"}>{current.title || "External Application"}</h2>
        <span className="text-xs font-mono text-[#E06341] break-all">{current.origin}</span>
        </div>
      </div>
      <h3 className={isEvm ? "font-semibold mt-3 mb-1" : "font-semibold my-4"}>{hegota ? (intent.kind === "hegotaKey" ? "Share leanSPHINCS public key?" : "Send EIP-8141 transaction?") : isConnect ? "Connect account" : intent?.kind === "createSplit" ? "Sign encrypted payment requests" : intent?.kind === "openSplit" ? "Share a decrypted receipt?" : intent?.kind === "message" ? "Sign message" : intent?.kind === "evm" ? (intent.to ? "Review contract transaction" : "Review contract deployment") : "Review QOR transfer"}</h3>
      <p className={isEvm ? "text-[11px] text-zinc-400 mb-2" : "text-xs text-zinc-400 mb-3"}>{hegota ? "Ethereum Hegota devnet-0 · Chain 705632405" : "QoreChain Diana testnet · Chain 9800"}</p>
      <div className={isEvm ? "text-[11px] space-y-1" : detailClass}><span className="text-zinc-400">Account</span><p className="font-mono break-all">{current.account || activeAddress}</p></div>
      {intent?.kind === "hegotaKey" && <p className="text-xs mt-3">This site can link your devnet public key to this account. No signing or payment.</p>}
      {intent?.kind === "hegota" && <div className={`${detailClass} mt-3`}>
        <p className="text-zinc-400">Recipient / target</p><p className="font-mono break-all">{intent.to}</p>
        <p>Value: <strong>{formatEther(intent.value)} test ETH</strong></p>
        <p>Maximum total fee: {formatEther(intent.maxFee)} test ETH</p>
        <p className="text-amber-300">Experimental. Zeni sends both leanSPHINCS and ECDSA proofs. This does not disable ECDSA-only spending.</p>
        {intent.data !== "0x" && <><p>Unsimulated contract data. This can move tokens or grant permissions.</p>
          <p className="font-mono break-all">{intent.data}</p></>}
      </div>}
      {isConnect && <p className="text-xs text-zinc-400 mt-3">This website can see your account address and request signatures, transfers, or contract transactions. Each request needs your approval.</p>}
      {intent?.kind === "createSplit" && <div className={detailClass}><strong>{intent.draft.title}</strong><p className="whitespace-pre-wrap">{intent.draft.breakdown}</p><p>Total: {intent.draft.total} QOR. No funds will move.</p>{splitShares(intent.draft).map(s => <p key={s.payer} className="break-all">{s.payer}: {s.amount} QOR</p>)}</div>}
      {intent?.kind === "openSplit" && <div className={detailClass}><p>Allow {current.origin} to read this receipt if its signature verifies? This does not authorize payment.</p><p className="break-all">Claimed owner: {intent.link.recipient}</p><p>Requested: {intent.link.amount} QOR</p></div>}
      {intent?.kind === "message" && <div className="mt-3 space-y-3"><p className="text-xs text-zinc-400">Sign only if you understand and trust the complete message below. Signing a message costs no network fee.</p><pre dir="auto" className={`${detailClass} whitespace-pre-wrap break-words font-mono`}>{intent.text}</pre></div>}
      {intent?.kind === "transfer" && <div className="mt-3 space-y-3">
        <div className={detailClass}><span className="text-zinc-400">Recipient</span><p className="font-mono break-all">{intent.to}</p><span className="text-zinc-400 block pt-2">Amount</span><p className="font-semibold">{intent.amount} QOR</p></div>
        {quote?.kind === "native-qor" && <div className={detailClass}><p>Maximum network and setup fees: <strong>{quote.maxNetworkFee} QOR</strong></p><p className="text-zinc-400">This native transfer is signed with both your classical and post-quantum keys.</p><p className="font-mono break-all">{quote.nativeTo}</p>{quote.registrationRequired && <p className="text-zinc-400">First-time key registration uses your classical key and proof of possession before the hybrid-signed transfer.</p>}<p className="text-zinc-400">Setup fees may be charged even if the transfer fails. Check Activity before retrying.</p></div>}
      </div>}
      {intent?.kind === "evm" && <EvmReview intent={intent} quote={quote?.kind === "evm" ? quote : null} />}
    </div>
    <div className="shrink-0 pt-3 border-t border-[#222226]">
      {isEvm && <p className="text-[11px] leading-4 text-zinc-400 mb-2">Approves this transaction and required setup. Setup fees may apply even if the transaction fails.</p>}
      <div id="approval-status" aria-live="polite" className="text-xs mb-3 space-y-2 max-h-28 overflow-y-auto">
        {error && <p role="alert" className="text-red-300 break-words">{error}</p>}
        {unavailable && <p role="alert" className="text-orange-300">This request is missing review details. Reject it, reload the extension, and request approval again.</p>}
        {expired && !error && <p className="text-orange-300">Fee review expired. Refresh fees before approving.</p>}
        {loading && <p className="flex items-center gap-2 text-zinc-400"><LoaderCircle className="w-4 h-4 animate-spin" />Calculating network and setup fees…</p>}
        {needsReview && !loading && !busy && <button type="button" className="text-[#E06341] underline cursor-pointer" onClick={() => { setQuote(null); setError(null); setLoading(true); setAttempt(value => value + 1); }}>Retry fee review</button>}
        {busy && <p className="text-zinc-400">Processing your decision. Check Activity before retrying a transfer.</p>}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <button type="button" disabled={busy} onClick={() => void decide(false)} className="py-3 rounded-xl bg-[#141416] border border-[#27272A] font-semibold text-sm text-zinc-300 flex items-center justify-center gap-1.5 disabled:opacity-40 cursor-pointer"><X className="w-4 h-4" />Reject</button>
        <button type="button" aria-describedby="approval-status" disabled={!canApprove} onClick={() => void decide(true)} className="py-3 rounded-xl bg-[#E06341] font-semibold text-sm flex items-center justify-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer">{busy ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}{busy ? "Processing…" : loading ? "Getting fees…" : intent?.kind === "evm" ? "Authorize & send" : intent?.kind === "transfer" ? "Approve & send" : "Approve"}</button>
      </div>
    </div>
  </div>;
}
