import React from "react";

export function NoteFileDownload({ hash, packet }: { hash: string; packet: string }) {
  return <button type="button" className="rounded-xl px-3 py-2 text-xs font-semibold bg-[#29201D] text-[#FFA88B]" onClick={() => {
    const file = new Blob([packet], { type: "application/json" });
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = `zeni-note-${hash}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }}>Download encrypted note</button>;
}
