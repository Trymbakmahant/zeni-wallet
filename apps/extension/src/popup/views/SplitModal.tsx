import React, { useEffect, useRef, useState } from "react";
import { BadgeCheck, Mail, Receipt, UserPlus, X } from "lucide-react";
import { historyLink, splitShares, validateSplit, type QorTransferQuote, type SplitDraft, type SplitHistoryRow } from "@zeni/core";
import { useWallet } from "../context/WalletContext";
import { TransactionExplorerLink } from "../components/TransactionExplorerLink";

type RequestLink = { payer: string; amount: string; url: string; delivered?: boolean };
type Person = { handle: string; address: string; previous?: string };
const abbreviated = (address: string) => `${address.slice(0, 8)}…${address.slice(-6)}`;
type Verified = { recipient: string; amount: string; splitId: string; receipt: { title: string; breakdown: string; total: string; count: number } };
const input = "block w-full mt-1.5 rounded-xl bg-black border border-zinc-700 p-2.5 text-white text-xs focus:border-[#F29172]";
const primary = "w-full min-h-11 rounded-xl bg-[#F29172] text-black py-2.5 font-semibold disabled:opacity-50";
async function request<T>(type: string, payload: object): Promise<T> {
  const r = await chrome.runtime.sendMessage({ type, ...payload });
  if (!r?.success) throw new Error(r?.error || "Wallet unavailable.");
  return r.data;
}

export function SplitModal() {
  const { activeAddress, cosmosAddress, openModal, sendTokens } = useWallet();
  const dialog = useRef<HTMLDialogElement>(null), running = useRef(false);
  const [mode, setMode] = useState<"create" | "open">("create");
  const [title, setTitle] = useState(""), [total, setTotal] = useState(""), [people, setPeople] = useState<Person[]>([]), [details, setDetails] = useState("");
  const [entry, setEntry] = useState(""), [candidate, setCandidate] = useState<Person | null>(null);
  const [linkOnly, setLinkOnly] = useState(false), [draft, setDraft] = useState<SplitDraft | null>(null);
  const [history,setHistory] = useState<SplitHistoryRow[]>([]), [historyNotice,setHistoryNotice] = useState("");
  const [links, setLinks] = useState<RequestLink[]>([]), [url, setUrl] = useState("");
  const [verified, setVerified] = useState<Verified | null>(null), [quote, setQuote] = useState<QorTransferQuote | null>(null);
  const [marker, setMarker] = useState(""), [busy, setBusy] = useState(false), [notice, setNotice] = useState("");
  const linksKey = `split-links:${activeAddress}`;
  const paymentKey = (v: Verified) => `split-payment:${activeAddress}:${v.recipient}:${v.splitId}`;
  async function loadHistory() {
    try { setHistory(await request<SplitHistoryRow[]>("GET_SPLIT_HISTORY",{account:activeAddress})); setHistoryNotice(""); }
    catch { setHistoryNotice("History unavailable. Try refreshing."); }
  }
  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    let live = true;
    request<SplitHistoryRow[]>("GET_SPLIT_HISTORY",{account:activeAddress}).then(rows=>{if(live)setHistory(rows);}).catch(()=>{if(live)setHistoryNotice("History unavailable. Try refreshing.");});
    chrome.storage.session.get(linksKey).then(r => { if (live && r[linksKey]) setLinks(r[linksKey]); }).catch(() => {});
    return () => { live = false; el?.close(); };
  }, [linksKey]);
  async function run(action: () => Promise<void>) {
    if (running.current) return;
    running.current = true; setBusy(true); setNotice("");
    try { await action(); } catch (e) { setNotice((e as Error).message); }
    finally { running.current = false; setBusy(false); }
  }
  async function add() {
    if (people.length >= 15) throw new Error("A bill can have up to 16 people including you.");
    const person = candidate ?? await request<Person>("VERIFY_SPLIT_PARTICIPANT", { input: entry, account: activeAddress });
    if (person.address === cosmosAddress) throw new Error("You’re already included.");
    if (people.some(p => p.address === person.address)) throw new Error("Already added to this bill.");
    if (person.handle) {
      const key = `zeni.qorex.diana.${person.handle}`;
      if (!candidate) { setCandidate({ ...person, previous: (await chrome.storage.local.get(key))[key] }); return; }
      await chrome.storage.local.set({ [key]: person.address });
    }
    setPeople(current => [...current, person]); setEntry(""); setCandidate(null);
  }
  async function create() {
    if (!draft) {
      if (!cosmosAddress) throw new Error("Open Split with your active wallet.");
      const intent = validateSplit("zeni_createSplit", [{ title, total, breakdown: details, organizer: cosmosAddress, participants: [cosmosAddress, ...people.map(p => p.address)] }]);
      if (intent.kind === "createSplit") setDraft(intent.draft);
      return;
    }
    const result = await request<RequestLink[]>("CREATE_WALLET_SPLIT", { account: activeAddress, draft, inbox: !linkOnly });
    setLinks(result); setDraft(null); setTitle(""); setTotal(""); setPeople([]); setDetails("");
    await chrome.storage.session.set({ [linksKey]: result });
    if (result.some(r=>r.delivered)) await loadHistory();
  }
  async function open(value = url.trim()) {
    const result = await request<Verified>("OPEN_WALLET_SPLIT", { account: activeAddress, url: value });
    setMarker((await chrome.storage.local.get(paymentKey(result)))[paymentKey(result)] ?? "");
    setQuote(null); setVerified(result); setMode("open");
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
    <header className="flex justify-between items-center mb-3"><div>
      <h2 id="split-title" className="flex gap-2 items-center text-xl font-semibold"><Receipt size={19} />Zeni Split</h2></div>
      <button disabled={busy} aria-label="Close Split" onClick={() => openModal(null)} className="rounded-full bg-zinc-800 p-2"><X size={16}/></button></header>
    <fieldset disabled={busy} className="space-y-3 text-xs text-zinc-300">
      <div className="grid grid-cols-2 p-1 rounded-xl bg-black">{(["create","open"] as const).map(m =>
        <button key={m} aria-pressed={mode === m} onClick={() => { setMode(m); setNotice(""); }} className={`py-2 rounded-lg ${m === mode ? "bg-zinc-800 text-white" : ""}`}>{m === "create" ? "Create a split" : "Open a request"}</button>)}</div>
      {mode === "create" ? links.length ? <>
        <h3 className="font-semibold text-white">{links.every(l=>l.delivered) ? "Delivered to Split history" : "Share these links instead"}</h3>
        {!links.every(l=>l.delivered) && <p>Inbox delivery wasn’t confirmed. These links open the same requests.</p>}
        {links.map((l,i) => <div key={l.payer} className="p-3 rounded-xl bg-zinc-900"><div className="flex justify-between"><strong>{l.amount} QOR</strong>
          <button className="text-[#F29172]" onClick={() => void run(async () => { await navigator.clipboard.writeText(l.url); setNotice(`Copied link for participant ${i+1}.`); })}>Copy link</button></div><p className="mt-2 font-mono break-all">{l.payer}</p></div>)}
        <button onClick={() => void run(async () => { await chrome.storage.session.remove(linksKey); setLinks([]); })}>Start another bill</button>
      </> : <>
        {draft ? <div className="bg-zinc-900 rounded-xl p-3 space-y-2"><strong>{draft.title} · {draft.total} QOR</strong><p className="whitespace-pre-wrap break-words">{draft.breakdown}</p>
          {splitShares(draft).map(s => <p key={s.payer} className="break-all"><strong>{s.amount} QOR</strong> · {s.payer === draft.organizer && "You · "}{s.payer}</p>)}
          <button onClick={() => setDraft(null)} className="underline">Edit bill</button></div> : <>
          <section className="rounded-2xl bg-zinc-900 px-4 py-3">
            <label className="block text-zinc-400">Bill total <span className="flex items-baseline gap-2"><input className="min-w-0 w-full bg-transparent py-2 text-4xl font-semibold tracking-tight text-white" inputMode="decimal" value={total} onChange={e=>setTotal(e.target.value)} placeholder="0.00"/><b className="text-[#F29172]">QOR</b></span></label>
            <input aria-label="Bill title" className="w-full border-t border-zinc-700 bg-transparent pt-3 text-sm" maxLength={120} value={title} onChange={e=>setTitle(e.target.value)} placeholder="What was it for?"/>
          </section>
          <section className="rounded-2xl bg-zinc-900 p-4 space-y-3"><h3 className="font-semibold text-white">People · {people.length + 1}</h3>
            {cosmosAddress && <div className="flex items-center justify-between"><strong>You</strong><span className="font-mono" title={cosmosAddress}>{abbreviated(cosmosAddress)}</span></div>}
            <div className="flex items-center gap-2"><input aria-label="Participant" className="min-w-0 flex-1 rounded-lg bg-black p-2.5" value={entry} placeholder="Address or Zeni ID" onChange={e=>{setEntry(e.target.value);setCandidate(null);setNotice("");}} onKeyDown={e=>{if(e.key==="Enter" && entry.trim() && !candidate){e.preventDefault();void run(add);}}}/>
            <button className="rounded-lg px-3 py-2 font-semibold text-[#F29172] disabled:opacity-40" disabled={!entry.trim() || !!candidate} onClick={()=>void run(add)}>Add</button></div>
            {candidate && <div className="space-y-2 rounded-xl bg-black/40 p-3"><strong className="break-all text-base text-white">{candidate.handle}</strong><p className="break-all font-mono">{candidate.address}</p>{candidate.previous && candidate.previous !== candidate.address && <p className="break-all text-orange-300">Address changed from {candidate.previous}. Check with your friend.</p>}
              <button className={`${primary} flex min-h-11 items-center justify-center gap-2`} onClick={()=>void run(add)}><UserPlus size={16} aria-hidden="true"/>Confirm address</button></div>}
            {people.map(p=><div key={p.address} className="flex items-center justify-between border-t border-zinc-800 pt-2"><span>{p.handle && <b className="mr-2 text-white">{p.handle}</b>}<span title={p.address} className="font-mono">{abbreviated(p.address)}</span></span><button aria-label={`Remove ${p.handle || p.address}`} onClick={()=>setPeople(people.filter(v=>v.address!==p.address))}><X size={16}/></button></div>)}
          </section>
          <details className="px-1"><summary>Receipt options</summary><label className="mt-2 block">Private note<textarea className={input} maxLength={2200} value={details} onChange={e=>setDetails(e.target.value)}/></label>
          <label className="mt-2 block"><input type="checkbox" checked={linkOnly} onChange={e=>setLinkOnly(e.target.checked)}/> Only create shareable links</label></details>
        </>}
        {draft && <p>{linkOnly ? "Creates encrypted links." : "Delivers to each friend’s Split history."} No QOR is sent.</p>}
        <button className={primary} disabled={!draft && (!people.length || !!entry.trim() || !title.trim() || !total.trim())} onClick={() => void run(create)}>{draft ? linkOnly ? "Sign & create links" : "Send requests" : "Review shares"}</button>
      </> : !verified ? <>
        <section className="space-y-3 rounded-2xl bg-zinc-900 p-4"><Mail size={40} className="rounded-xl bg-[#33221b] p-2 text-[#F29172]" aria-hidden="true"/>
          <h3 className="text-lg font-semibold text-white">Open a private receipt</h3><p>Paste your Split link. Opening it won’t send QOR.</p>
          <label className="block"><span className="sr-only">Payment link</span><textarea className={input} rows={2} maxLength={33000} value={url} onChange={e=>setUrl(e.target.value)} placeholder="Paste payment link" spellCheck={false}/></label>
        </section>
        <button className={primary} disabled={!url.trim()} onClick={() => void run(open)}>Verify &amp; open receipt</button>
      </> : <>
        <section className="space-y-2 rounded-2xl bg-zinc-900 p-4"><span className="flex items-center gap-1.5 font-semibold text-emerald-400"><BadgeCheck size={15} aria-hidden="true"/>Verified receipt</span><h3 className="break-words text-lg font-semibold text-white">{verified.receipt.title}</h3>
          <p className="border-t border-zinc-700 pt-3">Your share</p><p className="break-all text-3xl font-semibold tracking-tight text-white">{verified.amount} <span className="text-base text-[#F29172]">QOR</span></p>
          <p>{verified.receipt.total} QOR split between {verified.receipt.count} people</p></section>
        <div className="space-y-2 rounded-2xl bg-zinc-900 p-4"><strong className="text-white">Pay to</strong><p className="break-all font-mono">{verified.recipient}</p>
          {verified.receipt.breakdown && <details className="border-t border-zinc-700 pt-2"><summary>Receipt details</summary><p className="mt-2 whitespace-pre-wrap break-words">{verified.receipt.breakdown}</p></details>}</div>
        {marker ? marker === "pending" ? <><p>Payment was requested. Check Activity before trying again.</p>
          <button className="underline" onClick={() => void run(async () => { if (window.confirm("Only reset if Activity shows no pending or confirmed payment. Otherwise you may pay twice.")) { await chrome.storage.local.remove(paymentKey(verified)); setMarker(""); setQuote(null); } })}>I checked Activity: reset marker</button></> : <><p>Payment confirmed</p><TransactionExplorerLink hash={marker}/></> : <>
          {quote && <p>Maximum network fee: <strong>{quote.maxNetworkFee} QOR</strong>. {quote.registrationRequired && "Includes first-time signing key registration."}</p>}
          <button className={primary} onClick={() => void run(pay)}>{quote ? "Authorize & settle" : "Review payment fee"}</button></>}
        <button className="min-h-11 w-full rounded-xl bg-zinc-800 font-semibold text-white" onClick={() => {setVerified(null);setQuote(null);setMarker("");setUrl("");setNotice("");}}>Open another request</button>
      </>}
    </fieldset>
    <section className="mt-5 border-t border-zinc-800 pt-4 text-xs"><header className="mb-2 flex items-center justify-between"><h3 className="text-sm font-semibold">Split history</h3><button disabled={busy} className="rounded-lg bg-zinc-800 px-3 py-2" onClick={()=>void run(loadHistory)}>Refresh</button></header>
      {historyNotice || !history.length ? <p className="text-zinc-400">{historyNotice || "No recent requests."}</p> : null}
      {history.map(row=><div key={row.digest} className="flex items-center justify-between gap-2 border-b border-zinc-800 py-3"><div><b>{row.payer===cosmosAddress ? "Received request" : "Sent request"} · {row.amount} QOR</b><p className="font-mono text-zinc-400">{abbreviated(row.payer===cosmosAddress ? row.sender : row.payer)}</p></div>
        {row.payer===cosmosAddress && <button disabled={busy} className="rounded-lg bg-[#F29172] px-3 py-2 font-semibold text-black" onClick={()=>void run(()=>open(historyLink(row)))}>Open receipt</button>}</div>)}
    </section>
    <p role="status" className="mt-2 text-xs text-[#F5B39D] break-words">{busy ? "Working in your wallet…" : notice}</p>
  </dialog>;
}
