import { useState } from "react";
import { resolveZeniId } from "@zeni/core";

export function HandlePicker({ useAddress }: { useAddress: (address: string) => void }) {
  const [input, setInput] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [result, setResult] = useState<{ handle: string; address: string; previous?: string }>();
  const pin = (handle: string) => `zeni.qorex.diana.${handle}`;
  return <details className="text-xs text-zinc-300 rounded-xl border border-zinc-700 p-3">
    <summary className="cursor-pointer">Find a friend by Zeni ID</summary>
    <fieldset disabled={busy} className="space-y-2 mt-2">
      <input aria-label="Zeni ID" placeholder="ravi.zeni" maxLength={25} value={input} className="rounded bg-black p-2 w-full"
        onChange={e => { setInput(e.target.value); setResult(undefined); setError(""); }} />
      <button type="button" className="underline" onClick={async () => {
        setResult(undefined); setBusy(true); setError("");
        try {
          const r = await resolveZeniId(input);
          const saved = await chrome.storage.local.get(pin(r.handle));
          setResult({ ...r, previous: saved[pin(r.handle)] });
        } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
      }}>{busy ? "Checking…" : "Verify Zeni ID"}</button>
      {result && <div className="space-y-2 break-all">
        {result.previous && result.previous !== result.address && <p className="text-orange-300">Address changed. Previously: {result.previous}. Check with your friend first.</p>}
        <p>{result.handle} → {result.address}</p>
        <button type="button" className="underline" onClick={async () => {
          setBusy(true);
          try {
            await chrome.storage.local.set({ [pin(result.handle)]: result.address });
            useAddress(result.address); setResult(undefined); setInput("");
          } catch { setError("Could not save this address."); } finally { setBusy(false); }
        }}>Confirm and use this address</button>
      </div>}
      {error && <p role="alert">{error}</p>}
    </fieldset>
  </details>;
}
