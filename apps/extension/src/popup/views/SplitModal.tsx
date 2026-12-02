import React, { useEffect, useRef, useState } from "react";
import { Receipt, X } from "lucide-react";
import { splitShares, validateSplit, type QorTransferQuote, type SplitDraft } from "@zeni/core";
import { useWallet } from "../context/WalletContext";
import { TransactionExplorerLink } from "../components/TransactionExplorerLink";
import { HandlePicker } from "../components/HandlePicker";

type RequestLink = { payer: string; amount: string; url: string };
type Verified = { recipient: string; amount: string; splitId: string; receipt: { title: string; breakdown: string; total: string; count: number } };
const input = "block w-full mt-1.5 rounded-xl bg-black border border-zinc-700 p-2.5 text-white text-xs focus:border-[#F29172]";
const primary = "w-full rounded-xl bg-[#F29172] text-black py-2.5 font-semibold disabled:opacity-50";
async function request<T>(type: string, payload: object): Promise<T> {
  const r = await chrome.runtime.sendMessage({ type, ...payload });
  if (!r?.success) throw new Error(r?.error || "Wallet unavailable.");
  return r.data;
}

export function SplitModal() {
  const { activeAddress, openModal, sendTokens } = useWallet();
  const dialog = useRef<HTMLDialogElement>(null), running = useRef(false);
  const [mode, setMode] = useState<"create" | "open">("create");
  const [title, setTitle] = useState(""), [total, setTotal] = useState(""), [people, setPeople] = useState(""), [details, setDetails] = useState("");
  const [short, setShort] = useState(false), [draft, setDraft] = useState<SplitDraft | null>(null);
  const [links, setLinks] = useState<RequestLink[]>([]), [url, setUrl] = useState("");
  const [verified, setVerified] = useState<Verified | null>(null), [quote, setQuote] = useState<QorTransferQuote | null>(null);
  const [marker, setMarker] = useState(""), [busy, setBusy] = useState(false), [notice, setNotice] = useState("");
  const linksKey = `split-links:${activeAddress}`;
  const paymentKey = (v: Verified) => `split-payment:${activeAddress}:${v.recipient}:${v.splitId}`;
  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    let live = true;
    chrome.storage.session.get(linksKey).then(r => { if (live && r[linksKey]) setLinks(r[linksKey]); }).catch(() => {});
    return () => { live = false; el?.close(); };
  }, [linksKey]);
  async function run(action: () => Promise<void>) {
    if (running.current) return;
    running.current = true; setBusy(true); setNotice("");
    try { await action(); } catch (e) { setNotice((e as Error).message); }
    finally { running.current = false; setBusy(false); }
  }
  async function create() {
    if (!draft) {
      const intent = validateSplit("zeni_createSplit", [{ title, total, breakdown: details, participants: people.trim().split(/[\s,]+/) }]);
      if (intent.kind === "createSplit") setDraft(intent.draft);
      return;
    }
    const result = await request<RequestLink[]>("CREATE_WALLET_SPLIT", { account: activeAddress, draft, short });
    setLinks(result); setDraft(null); setTitle(""); setTotal(""); setPeople(""); setDetails("");
    await chrome.storage.session.set({ [linksKey]: result });
  }
  async function open() {
    const result = await request<Verified>("OPEN_WALLET_SPLIT", { account: activeAddress, url: url.trim() });
    setMarker((await chrome.storage.local.get(paymentKey(result)))[paymentKey(result)] ?? "");
    setVerified(result);
  }
  async function pay() {
    if (!verified) return;
    const key = paymentKey(verified);
    const existing = (await chrome.storage.local.get(key))[key];
    if (existing) { setMarker(existing); return; }
    if (!quote) {
      setQuote(await request<QorTransferQuote>("PREPARE_QOR_TRANSFER", { to: verified.recipient, amount: verified.amount }));
      return;
    }
    if (Date.now() >= quote.expiresAt) { setQuote(null); throw new Error("Fee review expired. Review the fee again."); }
    await chrome.storage.local.set({ [key]: "pending" }); setMarker("pending");
    const hash = await sendTokens(verified.recipient, verified.amount, "QOR", quote.id);
    await chrome.storage.local.set({ [key]: hash }); setMarker(hash);
  }
  return <dialog ref={dialog} onCancel={e => { e.preventDefault(); if (!busy) openModal(null); }} aria-labelledby="split-title"
    className="mt-auto mb-0 mx-auto w-full max-w-md max-h-[96dvh] overflow-y-auto rounded-t-3xl border-t border-zinc-700 bg-[#101012] p-5 text-white backdrop:bg-black/85">
    <header className="flex justify-between items-center mb-3"><div><p className="text-[10px] tracking-widest font-mono text-[#F29172]">PRIVATE RECEIPTS / DIANA</p>
      <h2 id="split-title" className="flex gap-2 items-center text-xl font-semibold"><Receipt size={19} />Zeni Split</h2></div>
      <button disabled={busy} aria-label="Close Split" onClick={() => openModal(null)} className="rounded-full bg-zinc-800 p-2"><X size={16}/></button></header>
    <fieldset disabled={busy} className="space-y-3 text-xs text-zinc-300">
      <div className="grid grid-cols-2 p-1 rounded-xl bg-black">{(["create","open"] as const).map(m =>
        <button key={m} aria-pressed={mode === m} onClick={() => { setMode(m); setNotice(""); }} className={`py-2 rounded-lg ${m === mode ? "bg-zinc-800 text-white" : ""}`}>{m === "create" ? "Create a split" : "Open a request"}</button>)}</div>
      {mode === "create" ? links.length ? <>
        <h3 className="font-semibold text-white">Share one link per participant</h3>
        {links.map((l,i) => <div key={l.payer} className="p-3 rounded-xl bg-zinc-900"><div className="flex justify-between"><strong>{l.amount} QOR</strong>
          <button className="text-[#F29172]" onClick={() => void run(async () => { await navigator.clipboard.writeText(l.url); setNotice(`Copied link for participant ${i+1}.`); })}>Copy link</button></div><p className="mt-2 font-mono break-all">{l.payer}</p></div>)}
        <button onClick={() => void run(async () => { await chrome.storage.session.remove(linksKey); setLinks([]); })}>Start another bill</button>
      </> : <>
        {draft ? <div className="bg-zinc-900 rounded-xl p-3 space-y-2"><strong>{draft.title} · {draft.total} QOR</strong><p className="whitespace-pre-wrap break-words">{draft.breakdown}</p>
          {splitShares(draft).map(s => <p key={s.payer} className="break-all"><strong>{s.amount} QOR</strong> · {s.payer}</p>)}
          <button onClick={() => setDraft(null)} className="underline">Edit bill</button></div> : <>
          <label className="block">Bill title<input className={input} maxLength={120} value={title} onChange={e=>setTitle(e.target.value)} placeholder="Dinner with friends"/></label>
          <label className="block">Total QOR<input className={input} inputMode="decimal" value={total} onChange={e=>setTotal(e.target.value)} placeholder="18.50"/></label>
          <label className="block">Paying participants<textarea className={input} value={people} onChange={e=>setPeople(e.target.value)} placeholder="One qor1 address per line"/></label>
          <HandlePicker useAddress={address => setPeople(current => `${current.trim()}\n${address}`.trim())} />
          <label className="block">Receipt details<textarea className={input} maxLength={2200} value={details} onChange={e=>setDetails(e.target.value)} placeholder="Items, tax, tip…"/></label>
          <p>Split equally between the addresses you enter. Each participant needs private notes enabled in Receive.</p>
          <label className="block"><input type="checkbox" checked={short} onChange={e=>setShort(e.target.checked)}/> Use short links via the encrypted relay</label>
        </>}
        <p>{short ? "Only encrypted receipts are uploaded." : "Each link carries its encrypted receipt. No relay upload."} Creating a request moves no QOR.</p>
        <button className={primary} onClick={() => void run(create)}>{draft ? "Sign & create links" : "Review shares"}</button>
      </> : !verified ? <>
        <label className="block">Payment link<textarea className={input} maxLength={33000} value={url} onChange={e=>setUrl(e.target.value)} placeholder="https://zeni-wallet.vercel.app/pay?…"/></label>
        <p>Open the receipt privately in this wallet. No payment is sent.</p>
        <button className={primary} onClick={() => void run(open)}>Verify &amp; open receipt</button>
      </> : <>
        <div className="space-y-2 rounded-xl bg-zinc-900 p-3"><span className="text-emerald-400">Verified receipt</span><h3 className="text-base text-white break-words">{verified.receipt.title}</h3>
          <p className="whitespace-pre-wrap break-words">{verified.receipt.breakdown}</p><p>{verified.receipt.total} QOR across {verified.receipt.count} shares</p>
          <p className="break-all">Pay <strong>{verified.amount} QOR</strong> to {verified.recipient}</p></div>
        {marker ? marker === "pending" ? <><p>Payment was requested. Check Activity before trying again.</p>
          <button className="underline" onClick={() => void run(async () => { if (window.confirm("Only reset if Activity shows no pending or confirmed payment. Otherwise you may pay twice.")) { await chrome.storage.local.remove(paymentKey(verified)); setMarker(""); setQuote(null); } })}>I checked Activity: reset marker</button></> : <><p>Payment confirmed</p><TransactionExplorerLink hash={marker}/></> : <>
          {quote && <p>Maximum network fee: <strong>{quote.maxNetworkFee} QOR</strong>. {quote.registrationRequired && "Includes first-time signing key registration."}</p>}
          <button className={primary} onClick={() => void run(pay)}>{quote ? "Authorize & settle" : "Review payment fee"}</button></>}
        <button onClick={() => {setVerified(null);setQuote(null);setMarker("");setUrl("");setNotice("");}}>Open another request</button>
      </>}
    </fieldset>
    <p role="status" className="mt-2 text-xs text-[#F5B39D] break-words">{busy ? "Working in your wallet…" : notice}</p>
  </dialog>;
}
