import { useEffect, useRef, useState } from "react";
import { parseEther, toQuantity } from "ethers";
import { deliverPacket, retrievePacket, evmToBech32Address, validateSplit, type SplitLink } from "@zeni/core";
import "./split.css";

interface Provider {
  request(args: { method: string; params?: unknown[] }): Promise<any>;
  on(event: string, cb: () => void): void;
  removeListener(event: string, cb: () => void): void;
}
const wallet = () => {
  const provider = (window as unknown as { zeni?: Provider }).zeni;
  if (!provider) throw new Error("Open this page in Chrome with the current Zeni extension installed.");
  return provider;
};
async function readLink() {
  const q = new URLSearchParams(location.search);
  if (location.hash.length > 32000 || [...q.keys()].length !== 3) throw new Error("Incomplete or invalid payment link.");
  const intent = validateSplit("zeni_openSplit", [{ recipient: q.get("recipient"), amount: q.get("amount"), splitId: q.get("splitId"), packet: decodeURIComponent(location.hash.slice(1)) }]);
  if (intent.kind !== "openSplit") throw new Error("Invalid payment link.");
  if (intent.link.packet.startsWith("relay1:")) return { ...intent.link, packet: await retrievePacket(intent.link.packet.slice(7)) };
  return intent.link;
}
function payUrl(link: SplitLink) {
  const u = new URL("/pay", location.origin);
  u.search = new URLSearchParams({ splitId: link.splitId, amount: link.amount, recipient: link.recipient }).toString();
  u.hash = encodeURIComponent(link.packet);
  return u.href;
}
type Receipt = { title: string; breakdown: string; total: string; count: number; payer: string };
type Verified = { link: SplitLink; receipt: Receipt; account: string; url: string };
const settlementKey = (v: Verified) => `zeni:split:1:${v.link.recipient}:${v.link.splitId}:${v.account}`;

export function SplitPage() {
  const pay = location.pathname.replace(/\/$/, "") === "/pay";
  const [title, setTitle] = useState(""), [breakdown, setBreakdown] = useState("");
  const [total, setTotal] = useState(""), [count, setCount] = useState(2), [addresses, setAddresses] = useState("");
  const [links, setLinks] = useState<(SplitLink & { payer: string })[]>([]);
  const [shortLinks, setShortLinks] = useState(true);
  const [verified, setVerified] = useState<Verified | null>(null);
  const [busy, setBusy] = useState(false), [notice, setNotice] = useState(""), [settlement, setSettlement] = useState("");
  const generation = useRef(0), running = useRef(false);
  useEffect(() => {
    document.title = pay ? "Open payment request | Zeni Split" : "Zeni Split | Confidential expenses";
    const reset = () => { generation.current++; setVerified(null); setLinks([]); setNotice(""); setSettlement(""); };
    const provider = (window as unknown as { zeni?: Provider }).zeni;
    provider?.on("accountsChanged", reset);
    window.addEventListener("hashchange", reset);
    return () => { generation.current++; provider?.removeListener("accountsChanged", reset); window.removeEventListener("hashchange", reset); };
  }, [pay]);

  async function run(action: "create" | "open" | "settle") {
    if (running.current) return;
    running.current = true; setBusy(true); setNotice("");
    try {
      const provider = wallet();
      const [account] = await provider.request({ method: action === "settle" ? "eth_accounts" : "eth_requestAccounts" });
      const gen = generation.current;
      if (!account) throw new Error("Unlock and connect your Zeni account.");
      const check = () => { if (gen !== generation.current) throw new Error("The active account or link changed."); };
      if (action === "create") {
        setLinks([]);
        const participants = addresses.trim().split(/[\s,]+/);
        if (participants.length !== count) throw new Error("Enter one address for each paying participant.");
        const draft = { participants, title, breakdown, total };
        validateSplit("zeni_createSplit", [draft]);
        const result = await provider.request({ method: "zeni_createSplit", params: [draft] });
        check();
        const delivered = [];
        for (const link of result as (SplitLink & { payer: string })[]) {
          check();
          delivered.push(shortLinks ? { ...link, packet: `relay1:${await deliverPacket(link.packet)}` } : link);
        }
        check(); setLinks(delivered);
      } else if (action === "open") {
        const url = location.href;
        const link = await readLink();
        check();
        const receipt = await provider.request({ method: "zeni_openSplit", params: [link] });
        check();
        if (receipt.payer !== evmToBech32Address(account)) throw new Error("Connect the participant account.");
        const v = { link, receipt, account, url };
        setVerified(v); setSettlement(localStorage.getItem(settlementKey(v)) || "");
      } else if (verified) {
        if (verified.account !== account || verified.url !== location.href) throw new Error("Reopen this receipt with its participant account.");
        const key = settlementKey(verified);
        if (localStorage.getItem(key)) throw new Error("A payment was already requested on this browser. Check Activity.");
        localStorage.setItem(key, "pending"); setSettlement("pending");
        try {
          const hash = await provider.request({ method: "zeni_sendQor", params: [{ from: account, to: verified.link.recipient, value: toQuantity(parseEther(verified.link.amount)), chainId: "0x2648" }] });
          if (!/^[a-f0-9]{64}$/i.test(hash)) throw new Error("Unknown submission status. Check Activity.");
          localStorage.setItem(key, hash); check(); setSettlement(hash);
        } catch (e) {
          if ((e as {code?: number}).code === 4001) { localStorage.removeItem(key); if (gen === generation.current) setSettlement(""); }
          throw e;
        }
      }
    } catch (e) { setNotice((e as Error).message); }
    finally { running.current = false; setBusy(false); }
  }

  return <main className="split-page"><div className="split-sheet">
    <nav><a href="/">ZENI / WALLET</a><a href="/split">NEW SPLIT ↗</a></nav>
    <header><small>DIANA TESTNET · CONFIDENTIAL EXPENSES</small><h1>{pay ? "Your share." : "Zeni Split."}</h1>
      <p>{pay ? "Open the signed receipt before authorizing any payment." : "One bill. A private receipt for each participant."}</p></header>
    {!pay ? <form onSubmit={e => { e.preventDefault(); void run("create"); }}><fieldset disabled={busy}>
      <label>Expense title<input required maxLength={120} placeholder="Dinner at the harbor" value={title} onChange={e => {setLinks([]); setTitle(e.target.value);}} /></label>
      <div className="split-pair"><label>Total QOR<input required inputMode="decimal" placeholder="18.50" value={total} onChange={e => {setLinks([]); setTotal(e.target.value);}} /></label>
      <label>Paying participants<input type="number" min="1" max="16" required value={count || ""} onChange={e => {setLinks([]); setCount(Number(e.target.value));}} /></label></div>
      <label>Participant addresses<textarea required rows={3} value={addresses} placeholder="One qor1… address per line" onChange={e => {setLinks([]); setAddresses(e.target.value);}} /></label>
      <label>Private receipt breakdown<textarea rows={3} value={breakdown} maxLength={2200} placeholder="Items, tax, tip…" onChange={e => {setLinks([]); setBreakdown(e.target.value);}} /></label>
      <p>Split equally in micro-QOR; the first addresses receive any one-unit remainder. Include yourself only if you owe a share. Participants must enable confidential notes in Zeni → Receive.</p>
      <label><span><input type="checkbox" checked={shortLinks} onChange={e => { setLinks([]); setShortLinks(e.target.checked); }} /> Use short links</span></label>
      <p>{shortLinks ? "Store each encrypted receipt on Zeni’s relay. The payment link carries only its fingerprint and public payment terms." : "Keep the encrypted receipt inside each link. No relay upload."}</p>
      <button>Sign &amp; encrypt requests</button></fieldset></form> :
      verified ? <section><small>VERIFIED OWNER · ML-DSA-87</small><h2>{verified.receipt.title}</h2><p className="split-receipt">{verified.receipt.breakdown}</p>
        <p>{verified.receipt.total} QOR across {verified.receipt.count} shares</p><h2>{verified.link.amount} QOR</h2><p>Pay to {verified.link.recipient}</p>
        {!settlement ? <button disabled={busy} onClick={() => void run("settle")}>Authorize &amp; Settle</button> : settlement === "pending" ? <div><p>Payment requested. An interrupted request may still have moved funds. Check wallet Activity before retrying.</p>
          <button disabled={busy} onClick={() => { if (window.confirm("Have you verified in Activity that no payment is pending or confirmed? Resetting this local marker could let you pay twice.")) { localStorage.removeItem(settlementKey(verified)); setSettlement(""); } }}>I checked Activity: reset local marker</button></div> : <p>Settled · <a href={`https://explore.qore.network/tx/${settlement}`}>View native transaction</a></p>}
      </section> : <section><h2>Sealed receipt</h2><p>Use the Zeni account this request was addressed to. Opening it shares the verified expense details with this page, but moves no funds.</p><button disabled={busy} onClick={() => void run("open")}>Connect &amp; open receipt</button></section>}
    {!!links.length && <section><small>SIGNED PAYMENT LINKS</small>{links.map(l => <div className="split-link" key={l.payer}><b>{l.amount} QOR</b><p>{l.payer}</p><button type="button" onClick={() => navigator.clipboard.writeText(payUrl(l)).then(() => setNotice("Copied the complete encrypted link."), () => setNotice("Clipboard blocked. Copy the payment link using its context menu."))}>Copy link</button> <a href={payUrl(l)}>Payment link</a></div>)}</section>}
    <p role="status">{busy ? "Waiting for your Zeni wallet…" : notice}</p>
    <footer>ML-KEM-1024 / AES-256-GCM<br />The receipt is private. The payment amount and addresses are public.</footer>
  </div></main>;
}
