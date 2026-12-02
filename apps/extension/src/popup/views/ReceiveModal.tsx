import React, { useEffect, useRef, useState } from "react";
import { Check, Copy, LoaderCircle, LockKeyhole, X } from "lucide-react";
import QRCode from "qrcode";
import { handleClaimGuide } from "@zeni/core";
import { TransactionExplorerLink } from "../components/TransactionExplorerLink";
import { useWallet } from "../context/WalletContext";

type Setup =
  | { stage: "checking" | "publishing" | "expired" }
  | { stage: "review"; id: string; maxFee: string; bootstrap: boolean; expires: number }
  | { stage: "ready"; hash?: string }
  | { stage: "error"; message: string; afterConfirmation: boolean };

function PrivateNotes({ address }: { address: string }) {
  const [setup, setSetup] = useState<Setup>({ stage: "checking" });
  const [attempt, setAttempt] = useState(0);
  const signing = useRef(false);
  useEffect(() => {
    let current = true;
    setSetup({ stage: "checking" });
    // Skip a discarded mount: issuing a second review invalidates the first fee quote.
    Promise.resolve().then(() => current ? chrome.runtime.sendMessage({ type: "REVIEW_KEM" }) : null).then(r => {
      if (!current) return;
      if (!r?.success) throw new Error(r?.error || "Could not check this account.");
      if (r.data.registered) setSetup({ stage: "ready" });
      else setSetup({ stage: "review", ...r.data });
    }).catch(e => { if (current) setSetup({ stage: "error", message: e.message, afterConfirmation: false }); });
    return () => { current = false; };
  }, [address, attempt]);

  useEffect(() => {
    if (setup.stage !== "review") return;
    const timer = setTimeout(() => setSetup({ stage: "expired" }), Math.max(0, setup.expires - Date.now()));
    return () => clearTimeout(timer);
  }, [setup]);

  async function confirm() {
    if (setup.stage !== "review" || signing.current) return;
    if (Date.now() >= setup.expires) { setSetup({ stage: "expired" }); return; }
    signing.current = true;
    setSetup({ stage: "publishing" });
    try {
      const r = await chrome.runtime.sendMessage({ type: "REGISTER_KEM", id: setup.id });
      if (!r?.success) throw new Error(r?.error || "Registration could not be confirmed.");
      setSetup({ stage: "ready", hash: r.data.hash });
    } catch (e) {
      setSetup({ stage: "error", message: (e as Error).message, afterConfirmation: true });
    } finally { signing.current = false; }
  }

  const ready = setup.stage === "ready";
  const needsFunds = setup.stage === "error" && /insufficient spendable QOR/i.test(setup.message);
  return <section aria-labelledby="notes-heading" className={`rounded-2xl p-4 border ${ready ? "border-emerald-900 bg-emerald-950/35" : "border-[#533126] bg-gradient-to-br from-[#261A16] to-[#141315]"}`}>
    <div className="flex items-center gap-2">
      {ready ? <Check className="w-4 h-4 text-emerald-400" /> : <LockKeyhole className="w-4 h-4 text-[#F29172]" />}
      <h3 id="notes-heading" className="text-sm font-semibold text-white">Private payment notes</h3>
    </div>
    <div aria-live="polite" className="mt-2 text-xs leading-relaxed text-zinc-300">
      {setup.stage === "checking" && <p className="flex items-center gap-2"><LoaderCircle className="w-4 h-4 animate-spin" />Checking your setup on Diana…</p>}
      {setup.stage === "review" && <>
        <p>Let people send you private notes and Split receipts. This one-time setup publishes your encryption key, not your private key.</p>
        <div className="border-y border-white/10 my-3 py-2 space-y-1">
          <div className="flex justify-between gap-2"><span>Maximum setup fee</span><strong className="text-white">{setup.maxFee} QOR</strong></div>
          <p className="text-[11px] text-zinc-400">{setup.bootstrap ? "Includes two transactions: your signing key, then your encryption key." : "One transaction registers your ML-KEM-1024 public key."}</p>
        </div>
        <button type="button" onClick={confirm} className="w-full rounded-xl bg-[#F29172] text-black font-semibold py-2.5 hover:bg-[#FFA88B]">Confirm &amp; enable private notes</button>
      </>}
      {setup.stage === "publishing" && <><p className="flex items-center gap-2 text-white"><LoaderCircle className="w-4 h-4 animate-spin" />Waiting for network confirmation…</p><p className="mt-1">You don’t need to submit again. If you close this window, check Activity for progress.</p></>}
      {setup.stage === "ready" && <><p className="font-semibold text-emerald-300">Ready to receive</p><p>Share your QoreChain address below with the sender. Only your wallet can open notes encrypted for you.</p>
        {setup.hash && <TransactionExplorerLink hash={setup.hash} className="mt-2 inline-flex items-center gap-1 text-emerald-300 underline" />}</>}
      {setup.stage === "expired" && <p>The fee estimate expired. Refresh it before confirming.</p>}
      {setup.stage === "error" && <><p className="font-semibold text-white">{needsFunds ? "Add testnet QOR for setup" : setup.afterConfirmation ? "Check registration status" : "Setup unavailable"}</p>
        <p className="break-words">{needsFunds ? "Copy your QoreChain address below and fund it from the Diana faucet, then check again." : setup.message}</p>
        {setup.afterConfirmation && <p>Check Activity before trying again. A setup transaction may already have been submitted.</p>}
        {needsFunds && <a href="https://dashboard.qorechain.io/faucet" target="_blank" rel="noreferrer" className="inline-block mt-2 text-[#FFA88B] underline">Open Diana faucet</a>}</>}
    </div>
    {(setup.stage === "expired" || setup.stage === "error") && <button type="button" onClick={() => setAttempt(x => x + 1)} className="mt-2 rounded-lg border border-white/20 px-3 py-2 text-xs text-white">{setup.stage === "expired" ? "Refresh fee estimate" : "Check again"}</button>}
  </section>;
}

function AddressCard({ address, evm }: { address: string; evm: boolean }) {
  const [qr, setQr] = useState("");
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    let current = true;
    QRCode.toDataURL(address, { width: 180, margin: 4 }).then(url => { if (current) setQr(url); }).catch(() => {});
    return () => { current = false; };
  }, [address]);
  return <section className="flex gap-3 items-center rounded-2xl p-3 bg-[#151518] border border-[#27272A]">
    {qr && <img src={qr} alt={`${evm ? "EVM" : "QoreChain"} receive address QR code`} className="w-24 h-24 rounded-lg shrink-0" />}
    <div className="min-w-0">
      <h3 className="font-semibold text-xs text-white">{evm ? "EVM address" : "Your QoreChain address"}</h3>
      <p className="my-1.5 select-all break-all font-mono text-[11px] leading-relaxed text-zinc-300">{address}</p>
      <button type="button" className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F29172]" onClick={async () => {
        try { await navigator.clipboard.writeText(address); setCopy("copied"); } catch { setCopy("failed"); }
      }}>{copy === "copied" ? <Check size={14} /> : <Copy size={14} />}<span aria-live="polite">{copy === "copied" ? "Copied" : "Copy address"}</span></button>
      {copy === "failed" && <p role="status" className="text-xs text-zinc-400">Select the address to copy it manually.</p>}
    </div>
  </section>;
}

export const ReceiveModal: React.FC = () => {
  const { openModal, activeAddress, cosmosAddress } = useWallet();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  return <dialog ref={dialog} aria-labelledby="receive-heading" onCancel={e => { e.preventDefault(); openModal(null); }}
    className="mt-auto mb-0 mx-auto w-full max-w-md max-h-[96dvh] overflow-y-auto rounded-t-3xl border-t border-[#27272A] bg-[#0D0D10] p-5 text-white backdrop:bg-black/85">
    <header className="flex justify-between items-center mb-4">
      <div><p className="text-[10px] font-mono tracking-wider text-zinc-400">QORECHAIN / DIANA TESTNET</p><h2 id="receive-heading" className="text-xl font-semibold">Receive</h2></div>
      <button type="button" aria-label="Close Receive" onClick={() => openModal(null)} className="rounded-full bg-[#242426] p-2"><X size={16} /></button>
    </header>
    {cosmosAddress && <div className="space-y-3"><PrivateNotes key={cosmosAddress} address={cosmosAddress} /><AddressCard key={`qor:${cosmosAddress}`} address={cosmosAddress} evm={false} /></div>}
    <details className="mt-3 rounded-xl border border-zinc-700 p-3 text-xs">
      <summary>Claim a QoreX @handle</summary>
      <p className="my-2">QoreX accepts claims for eligible native accounts in its signed-in mobile app. This Zeni address is Ethereum-derived and cannot claim a handle. A handle claimed for another account pays that account, not this one.</p>
      <a href={handleClaimGuide} target="_blank" rel="noreferrer" className="underline">Open official QoreX claim instructions</a>
    </details>
    {activeAddress && <details className="mt-3 text-xs text-zinc-400">
      <summary className="cursor-pointer py-2">Receiving on the EVM lane? Use your 0x address</summary>
      <AddressCard key={activeAddress} address={activeAddress} evm />
    </details>}
  </dialog>;
};
