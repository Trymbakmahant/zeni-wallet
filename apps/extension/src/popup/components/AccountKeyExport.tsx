import { useEffect, useRef, useState } from "react";

export function AccountKeyExport({ address, number }: { address: string; number: number }) {
  const [open, setOpen] = useState(false);
  return <section className="space-y-2 rounded-2xl border border-[#222226] bg-[#0D0D10] p-4">
    <h3 className="text-xs font-semibold text-white">Account {number} private key</h3>
    <p className="text-[11px] text-zinc-400">Export the EVM key for this account only.</p>
    <button type="button" className="w-full rounded-xl border border-zinc-800 bg-zinc-900 py-2.5 text-xs font-semibold" onClick={() => setOpen(true)}>Export private key</button>
    {open && <RevealDialog address={address} number={number} close={() => setOpen(false)} />}
  </section>;
}

function RevealDialog({ address, number, close }: { address: string; number: number; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null), password = useRef<HTMLInputElement>(null);
  const [secret, setSecret] = useState(""), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const live = useRef(false);
  useEffect(() => {
    live.current = true;
    const node = dialog.current;
    node?.showModal();
    const hide = () => { if (document.hidden) close(); };
    document.addEventListener("visibilitychange", hide);
    return () => { live.current = false; node?.close(); document.removeEventListener("visibilitychange", hide); };
  }, []);
  useEffect(() => {
    if (!secret) return;
    const timer = window.setTimeout(close, 30000);
    return () => clearTimeout(timer);
  }, [secret]);
  return <dialog ref={dialog} aria-labelledby="export-key-title" onCancel={close} className="m-auto w-[90%] max-w-sm space-y-3 rounded-2xl border border-zinc-700 bg-[#171719] p-5 text-sm text-white backdrop:bg-black/85">
    <h3 id="export-key-title" className="text-lg font-semibold">Account {number} private key</h3>
    <p className="break-all font-mono text-xs text-zinc-300">{address}</p>
    <p className="text-xs leading-relaxed text-orange-200">Anyone with this key can sign as this account on EVM networks. Never share it. It does not back up your other accounts or your post-quantum signing key.</p>
    {secret ? <><code className="block select-all break-all rounded-xl bg-black p-3">{secret}</code>
      <p className="text-xs text-zinc-400">Hidden after 30 seconds. Nothing is copied automatically.</p></> :
      <form className="space-y-3" onSubmit={async e => {
        e.preventDefault(); if (!password.current || busy) return;
        setBusy(true); setError("");
        try {
          const request = chrome.runtime.sendMessage({type:"EXPORT_ACCOUNT_PRIVATE_KEY", address, password:password.current.value});
          password.current.value = "";
          const reply = await request;
          if (!reply?.success) throw new Error();
          if (live.current) setSecret(reply.data);
        } catch { if (live.current) setError("Could not verify the account and password."); }
        finally { if (live.current) setBusy(false); }
      }}>
        <label className="block text-xs">Wallet password<input ref={password} type="password" required autoComplete="off" className="mt-1 block w-full rounded-lg bg-black p-3" /></label>
        {error && <p role="alert" className="text-xs text-red-300">{error}</p>}
        <button disabled={busy} className="w-full rounded-lg bg-orange-200 py-2 font-semibold text-black">{busy ? "Verifying…" : "Reveal private key"}</button>
      </form>}
    <button type="button" className="w-full py-2 text-zinc-300" onClick={close}>{secret ? "Hide and close" : "Cancel"}</button>
  </dialog>;
}
