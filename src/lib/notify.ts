import "server-only";
import { appUrl } from "./auth";
import { eur } from "./costing";
import { imapConfig, smtpSend } from "./mail/imap";
import { db, newId, nowIso } from "./store";
import type { Notification, OutboxMail, Recommendation } from "./types";

// The agent e-mails the team what it found, so they do not have to watch the app:
// - after a price signal or market check: its recommendations, incl. the supplier enquiries
//   that accepting one would send,
// - when a supplier quote arrives for a part.
// Recipients: AGENT_NOTIFY_EMAILS (comma-separated), sent from the agent's mailbox. Every mail is
// also kept as a notification record, so the run page shows what was sent (or why not).

const MAX_RECIPIENTS = 10;

export function notifyRecipients(): string[] {
  return (process.env.AGENT_NOTIFY_EMAILS ?? "")
    .split(/[,;\s]+/)
    .map((e) => e.trim().toLowerCase())
    .filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))
    .slice(0, MAX_RECIPIENTS);
}

/** Public base URL for links in the mails. */
export function publicUrl() {
  return appUrl(`http://localhost:${process.env.PORT ?? 3000}`);
}

export async function notifyTeam(n: { runId: string | null; kind: Notification["kind"]; subject: string; text: string }): Promise<Notification> {
  const to = notifyRecipients();
  const c = (() => {
    try {
      return imapConfig();
    } catch {
      return null;
    }
  })();
  const record: Notification = { id: newId("ntf"), createdAt: nowIso(), runId: n.runId, kind: n.kind, to, subject: n.subject, text: n.text, status: "not_sent" };
  if (!to.length) record.note = "No recipients: set AGENT_NOTIFY_EMAILS.";
  else if (!c) record.note = "No mailbox connected, so nothing was e-mailed.";
  else {
    const failed: string[] = [];
    for (const addr of to) {
      try {
        await smtpSend(c, { to: addr, toName: addr, subject: n.subject, text: n.text });
      } catch (e) {
        failed.push(`${addr}: ${e instanceof Error ? e.message : "failed"}`);
      }
    }
    record.status = failed.length === to.length ? "not_sent" : "sent";
    if (failed.length) record.note = `Not delivered to ${failed.join("; ")}`;
  }
  await db.put("notifications", record);
  return record;
}

/** One line for the run summary: who got the mail, or why nobody did. */
export function notifiedText(n: Notification) {
  return n.status === "sent" ? ` E-mailed to ${n.to.length} ${n.to.length === 1 ? "person" : "people"}.` : n.note ? ` (${n.note})` : "";
}

const typeLabel: Record<string, string> = {
  switch_variant: "Switch variant",
  raise_price: "Raise price",
  discontinue: "Discontinue",
  renegotiate: "Get new quotes",
  monitor: "Monitor",
};

/** The recommendation mail after a price signal or market check. */
export function recommendationMail(o: {
  context: string;
  summary: string;
  annualImpact: number;
  recs: Recommendation[];
  enquiries: Map<string, OutboxMail[]>;
  runId: string;
}) {
  const url = publicUrl();
  const total = o.recs.reduce((s, r) => s + r.costImpactPerYear, 0);
  const lines = o.recs.map((r, i) => {
    const enq = o.enquiries.get(r.id) ?? [];
    return [
      `${i + 1}. ${typeLabel[r.type] ?? r.type}: ${r.title} (${eur(r.costImpactPerYear)} / year)`,
      `   ${r.reasoning}`,
      ...(enq.length ? [`   Accepting sends a request for quotation to ${enq.map((e) => e.toName).join(", ")}.`] : []),
    ].join("\n");
  });
  const subject = `${o.recs.length} recommendation${o.recs.length === 1 ? "" : "s"}: ${o.context}`.slice(0, 140);
  const text = `Hello,

I found a cost signal and checked it against the bills of materials in valuemize.

${o.summary}
Cost impact: ${eur(o.annualImpact)} per year across the affected variants.

What I recommend:

${lines.join("\n\n")}

${total > 0 ? `Together: ${eur(total)} per year.\n\n` : ""}Accept or reject them here (nothing is sent to a supplier until you accept):
${url}/recommendations

How I got there, step by step:
${url}/runs/${o.runId}

Valuemize Agent Studio`;
  return { subject, text };
}

/** The mail when a supplier quote arrives. */
export function quoteMail(o: {
  partNumber: string;
  partName: string;
  supplierName: string;
  unitPrice: number;
  leadTimeWeeks: number | null;
  reference: { label: string; price: number } | null;
  quoteCount: number;
  best: { supplierName: string; unitPrice: number };
  synced: boolean;
  fromPdf: boolean;
  runId: string;
}) {
  const url = publicUrl();
  const vs = o.reference && o.reference.price ? ` (${o.unitPrice <= o.reference.price ? "below" : "above"} the ${o.reference.label} of ${eur(o.reference.price, 2)})` : "";
  const isBest = o.best.supplierName === o.supplierName && o.best.unitPrice === o.unitPrice;
  const subject = `New quote for ${o.partNumber}: ${eur(o.unitPrice, 2)} from ${o.supplierName}`;
  const text = `Hello,

${o.supplierName} quoted ${o.partNumber} ${o.partName} at ${eur(o.unitPrice, 2)} per piece${o.leadTimeWeeks ? `, lead time ${o.leadTimeWeeks} weeks` : ""}${vs}.${o.fromPdf ? " I read the price from the PDF they attached." : ""}

${o.quoteCount === 1 ? "This is the first quote for this part." : `That makes ${o.quoteCount} quotes for this part. ${isBest ? "This one is the lowest so far." : `The lowest so far is ${o.best.supplierName} at ${eur(o.best.unitPrice, 2)}.`}`}

${o.synced ? "I wrote it to valuemize as the part's quote price (automatic sync is on)." : `Write the best price to valuemize with one click:\n${url}/quotes`}

Details: ${url}/runs/${o.runId}

Valuemize Agent Studio`;
  return { subject, text };
}
