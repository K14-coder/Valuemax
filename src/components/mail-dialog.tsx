"use client";

import { useRef } from "react";
import type { MailView } from "./mail-view";

const fmt = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Zurich" });

/** A button that opens the mail (and the text read from its PDF attachments) in a popup. */
export function MailButton({ mail, label = "Details", className, extra }: { mail: MailView; label?: string; className?: string; extra?: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button type="button" onClick={() => ref.current?.showModal()} className={className ?? "text-xs text-brand hover:underline"}>
        {label}
      </button>
      <dialog
        ref={ref}
        onClick={(e) => e.target === ref.current && ref.current?.close()}
        className="m-auto w-[min(720px,calc(100vw-32px))] rounded-xl border border-line bg-surface p-0 text-left text-ink shadow-2xl backdrop:bg-black/40"
      >
        <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <div className="text-base font-semibold">{mail.subject}</div>
            <div className="mt-1 text-sm text-muted">
              {mail.fromName} &lt;{mail.from}&gt; · {fmt(mail.receivedAt)}
            </div>
          </div>
          <button type="button" onClick={() => ref.current?.close()} className="rounded-md px-2 py-1 text-sm text-muted hover:bg-bg" aria-label="Close">
            ✕
          </button>
        </div>
        <div className="max-h-[70vh] space-y-4 overflow-y-auto px-5 py-4">
          {extra}
          <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed">{mail.body}</pre>
          {mail.attachments?.map((a, i) => (
            <div key={i} className="rounded-lg border border-line">
              <div className="flex items-center justify-between gap-3 border-b border-line bg-bg px-4 py-2 text-xs">
                <span className="font-semibold">📎 {a.filename}</span>
                <span className="text-muted">{Math.max(1, Math.round(a.size / 1024))} KB{a.text ? " · text read by the agent" : ""}</span>
              </div>
              {a.text ? (
                <pre className="max-h-72 overflow-y-auto whitespace-pre-wrap px-4 py-3 font-sans text-xs leading-relaxed text-muted">{a.text}</pre>
              ) : (
                <div className="px-4 py-3 text-xs text-muted">No readable text.</div>
              )}
            </div>
          ))}
        </div>
      </dialog>
    </>
  );
}
