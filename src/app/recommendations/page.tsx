import Link from "next/link";
import { acceptRecommendation, rejectRecommendation, reopenRecommendation } from "../actions";
import { Submit } from "@/components/submit";
import { Badge, btn, Card, Empty, fmtDate, PageHeader } from "@/components/ui";
import { eur } from "@/lib/costing";
import { mailboxStatus } from "@/lib/mail/mailbox";
import { db } from "@/lib/store";
import type { OutboxMail } from "@/lib/types";

const typeLabel: Record<string, string> = {
  switch_variant: "Switch variant", raise_price: "Raise price", discontinue: "Discontinue", renegotiate: "Get new quotes", monitor: "Monitor",
};
const typeTone = { switch_variant: "green", raise_price: "warn", discontinue: "bad", renegotiate: "green", monitor: "neutral" } as const;

export default async function RecommendationsPage() {
  const [recs, products, variants, outbox, mailbox] = await Promise.all([
    db.all("recommendations"), db.all("products"), db.all("variants"), db.all("outbox"), mailboxStatus(),
  ]);
  const pName = new Map(products.map((p) => [p.id, p.name]));
  const vName = new Map(variants.map((v) => [v.id, v.name]));
  const enquiry = new Map(outbox.map((o) => [o.id, o]));
  const sorted = recs.sort((a, b) => (a.status === "open" ? 0 : 1) - (b.status === "open" ? 0 : 1) || b.createdAt.localeCompare(a.createdAt) || b.costImpactPerYear - a.costImpactPerYear);
  const open = sorted.filter((r) => r.status === "open");

  return (
    <>
      <PageHeader
        title="Recommendations"
        subtitle="What the agent proposes after a price signal or market check, with cost impact and reasoning. It also e-mails them to you. Where it drafted supplier enquiries, accepting the recommendation is the approval that sends them."
        actions={<Badge tone="green">{eur(open.reduce((s, r) => s + r.costImpactPerYear, 0))} / year open</Badge>}
      />
      {sorted.length === 0 ? (
        <Card>
          <Empty>No recommendations yet. Run a market check on the <Link className="text-brand underline" href="/">dashboard</Link>; price notices in the mailbox are analysed automatically.</Empty>
        </Card>
      ) : (
        <div className="space-y-3">
          {sorted.map((r) => {
            const drafts = (r.enquiryIds ?? []).map((id) => enquiry.get(id)).filter((o): o is OutboxMail => Boolean(o));
            const sent = drafts.filter((d) => d.status === "sent");
            const failed = drafts.filter((d) => d.sendError && d.status === "draft");
            return (
              <Card key={r.id} className={r.status !== "open" ? "opacity-75" : ""}>
                <div className="flex flex-wrap items-start gap-4 px-5 py-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={typeTone[r.type]}>{typeLabel[r.type]}</Badge>
                      <span className="text-xs text-muted">
                        {pName.get(r.productId) ?? r.productId}
                        {r.variantId && <> · {vName.get(r.variantId) ?? r.variantId}</>} · {fmtDate(r.createdAt)} ·{" "}
                        <Link href={`/runs/${r.runId}`} className="text-brand hover:underline">how the agent got there</Link>
                      </span>
                    </div>
                    <h3 className="mt-1.5 font-semibold">{r.title}</h3>
                    <p className="mt-1 text-sm text-muted">{r.reasoning}</p>
                    {drafts.length > 0 && (
                      <details className="mt-3 rounded-lg border border-line">
                        <summary className="cursor-pointer px-4 py-2 text-sm">
                          {r.status === "open"
                            ? mailbox.connected
                              ? `Accepting sends ${drafts.length} request${drafts.length === 1 ? "" : "s"} for quotation, each with an RFQ PDF${mailbox.liveSend ? "" : " (test mode: to the agent's own mailbox)"}`
                              : `Accepting marks ${drafts.length} request${drafts.length === 1 ? "" : "s"} for quotation as sent (no mailbox connected)`
                            : sent.length
                              ? `${sent.length} request${sent.length === 1 ? "" : "s"} sent${sent[0]?.delivery?.mode === "test" ? " (test mode: to the agent's own mailbox)" : ""}`
                              : `${drafts.length} request${drafts.length === 1 ? "" : "s"} not sent`}
                          {failed.length > 0 && <span className="text-bad"> · {failed.length} failed</span>}
                        </summary>
                        <ul className="divide-y divide-line border-t border-line">
                          {drafts.map((d) => (
                            <li key={d.id} className="px-4 py-3 text-sm">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-medium">
                                  {d.toName} <span className="font-normal text-muted">&lt;{d.to}&gt;</span>
                                </span>
                                {d.status === "sent" && <Badge tone="green">sent {fmtDate(d.sentAt)}</Badge>}
                                {d.status === "discarded" && <Badge>not sent</Badge>}
                              </div>
                              <div className="mt-1 text-xs text-muted">{d.reasoning}</div>
                              {d.sendError && <div className="mt-1 text-xs text-bad">{d.sendError}</div>}
                              <div className="mt-2 font-medium">{d.subject}</div>
                              <pre className="mt-1 max-h-48 overflow-y-auto whitespace-pre-wrap rounded-md bg-bg px-3 py-2 font-sans text-xs leading-relaxed">{d.body}</pre>
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </div>
                  <div className="flex flex-col items-end gap-2">
                    <div className="tabular text-xl font-semibold text-brand">{eur(r.costImpactPerYear)}</div>
                    <div className="text-xs text-muted">per year</div>
                    {r.status === "open" ? (
                      <div className="flex gap-2">
                        <form action={acceptRecommendation.bind(null, r.id)}>
                          <Submit className={btn.primary} pendingText={drafts.length ? "Sending…" : "…"}>
                            {drafts.length ? "Accept & send" : "Accept"}
                          </Submit>
                        </form>
                        <form action={rejectRecommendation.bind(null, r.id)}>
                          <Submit className={btn.ghost}>Reject</Submit>
                        </form>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <Badge tone={r.status === "accepted" ? "green" : "neutral"}>{r.status}</Badge>
                        {!sent.length && (
                          <form action={reopenRecommendation.bind(null, r.id)}>
                            <button className="text-xs text-muted underline">undo</button>
                          </form>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}
