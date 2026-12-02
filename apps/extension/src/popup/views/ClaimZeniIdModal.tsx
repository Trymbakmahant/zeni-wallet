import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { TransactionExplorerLink } from "../components/TransactionExplorerLink";
import { useWallet } from "../context/WalletContext";

export function ClaimZeniIdModal() {
  const { openModal } = useWallet();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { const node = dialog.current; node?.showModal(); return () => node?.close(); }, []);
  const [name, setName] = useState(""), [busy, setBusy] = useState(false), [notice, setNotice] = useState("");
  const [review, setReview] = useState<{id: string; name: string; owner: string; maxFee: string}>();
  const [hash, setHash] = useState("");
  const running = useRef(false);
  const label = name.trim().replace(/\.zeni$/, "");
  const valid = /^[a-z0-9]{3,20}$/.test(label);
  return <dialog ref={dialog} aria-labelledby="claim-heading" onCancel={e => { e.preventDefault(); if (!busy) openModal(null); }} className="mt-auto mb-0 mx-auto w-full max-w-md max-h-[96dvh] overflow-y-auto rounded-t-3xl bg-[#141417] p-5 text-white text-sm backdrop:bg-black/85">
    <header className="flex items-center justify-between"><span className="font-mono text-[10px] tracking-widest text-[#F29172]">WALLET ID / DIANA TESTNET</span><button type="button" disabled={busy} aria-label="Close claim" className="rounded-full bg-zinc-800 p-2" onClick={() => openModal(null)}><X size={16} /></button></header>
    <h2 id="claim-heading" className="my-2 text-xl font-semibold">{hash ? "Claim submitted" : review ? "Review your claim" : "Claim your Zeni ID"}</h2>
    <p className="text-xs text-zinc-400">One public name for receiving payments and splitting bills.</p>
    <div className="my-4 rounded-2xl border border-[#614238] bg-gradient-to-br from-[#41291F] to-[#201A19] px-4 py-5">
      <span className="font-mono text-[10px] tracking-widest text-[#F29172]">{hash ? "SUBMITTED NAME" : "NAME PREVIEW"}</span>
      <p className="mt-1 break-all font-serif text-3xl tracking-tight">{label || "yourname"}<span className="text-[#F29172]">.zeni</span></p>
    </div>
    <fieldset disabled={busy} className="space-y-3">
      {!review && !hash && <label className="block">Choose a name
        <input aria-label="Zeni ID" placeholder="ravi" maxLength={25} autoCapitalize="none" spellCheck={false} autoComplete="off" className="mt-1 w-full rounded-xl border border-zinc-700 bg-black p-3 font-mono"
          value={name} onChange={e => {setName(e.target.value); setNotice("");}} />
        <span className="mt-1 block text-xs text-zinc-400">3–20 lowercase letters or numbers.</span>
      </label>}
      {review && <dl className="space-y-1 rounded-xl bg-black/50 p-3"><dt className="text-xs text-zinc-400">Receiving wallet</dt><dd className="break-all font-mono text-xs">{review.owner}</dd><dt className="mt-2 text-xs text-zinc-400">Maximum network and setup fees</dt><dd className="font-semibold">{review.maxFee} QOR</dd></dl>}
      {!hash && <p className="text-xs leading-relaxed text-zinc-400">No mint price; network fees apply. Losing or replacing your registered ML-DSA-87 key can permanently lock the name.</p>}
      {!hash && <button type="button" disabled={!valid} className="w-full rounded-xl bg-[#F29172] p-3 font-semibold text-[#20130F] disabled:opacity-50" onClick={async () => {
        if (running.current) return;
        running.current = true; setBusy(true); setNotice("");
        try {
          const r = await chrome.runtime.sendMessage(review ? {type:"MINT_ZENI_ID", id:review.id} : {type:"REVIEW_ZENI_ID", name});
          if (!r?.success) throw new Error(r?.error || "Could not process this claim.");
          if (review) { setHash(r.data); setReview(undefined); } else setReview(r.data);
        } catch (e) { setReview(undefined); setNotice((e as Error).message); }
        finally { running.current = false; setBusy(false); }
      }}>{busy ? "Working…" : review ? "Authorize mint" : "Review claim"}</button>}
      {review && <button type="button" className="w-full py-1 text-zinc-300" onClick={() => setReview(undefined)}>Edit name</button>}
      {notice && <p role="alert">{notice}</p>}
      {hash && <p>Claim submitted. Check confirmation: <TransactionExplorerLink hash={hash} /></p>}
    </fieldset>
  </dialog>;
}
