import Link from "next/link";
import { dismissQuoteAction, setAutoSyncQuotesAction, syncAllQuotesAction, syncQuoteAction } from "../actions";
import { MailButton } from "@/components/mail-dialog";
import { Notice } from "@/components/notice";
import { mailView } from "@/components/mail-view";
import { Submit } from "@/components/submit";
import { Badge, btn, Card, Empty, fmtDate, PageHeader } from "@/components/ui";
import { eur, pct } from "@/lib/costing";
import { autoSyncQuotes, quotesInScope, quoteStatus } from "@/lib/quotes";
import { db, type Offer } from "@/lib/store";
import { valuemizeConnected } from "@/lib/valuemize-mcp";

const statusBadge: Record<NonNullable<Offer["status"]>, { tone: "green" | "warn" | "neutral" | "dark"; label: string }> = {
  pending: { tone: "warn", label: "Pending" },
  synced: { tone: "green", label: "Synced to valuemize" },
  superseded: { tone: "neutral", label: "Not chosen" },
  dismissed: { tone: "neutral", label: "Dismissed" },
};

export default async function QuotesPage({ searchParams }: PageProps<"/quotes">) {
  const sp = await searchParams;
  const [allOffers, parts, auto, inbox, outbox, connected] = await Promise.all([db.all("offers"), db.all("parts"), autoSyncQuotes(), db.all("inbox"), db.all("outbox"), valuemizeConnected()]);
  const offers = await quotesInScope(allOffers);
  const partById = new Map(parts.map((p) => [p.id, p]));
  const mailById = new Map(inbox.map((m) => [m.id, m]));
  const rfqById = new Map(outbox.map((o) => [o.id, o]));
  const order = { pending: 0, synced: 1, superseded: 2, dismissed: 3 } as const;
  const quotes = offers.sort((a, b) => order[quoteStatus(a)] - order[quoteStatus(b)] || b.createdAt.localeCompare(a.createdAt));
  const pending = quotes.filter((q) => quoteStatus(q) === "pending");
  const pendingParts = new Set(pending.map((q) => q.partId)).size;
  const lowest = new Map<string, number>();
  for (const q of quotes) if (quoteStatus(q) !== "dismissed") lowest.set(q.partId, Math.min(lowest.get(q.partId) ?? Infinity, q.unitPrice));

  return (
    <>
      <Notice notice={typeof sp.notice === "string" ? sp.notice : undefined} error={typeof sp.error === "string" ? sp.error : undefined} />
      <PageHeader
        title="New supplier quotes"
        subtitle={
          connected
            ? "Quotes the agent found in supplier replies, in the mail text or in an attached PDF, matched to their part. Syncing writes the price into valuemize as a BUY quote cost on the part (MCP tools set-node-cost and calculate-project); the quoting supplier becomes its supplier."
            : "Quotes the agent found in supplier replies, in the mail text or in an attached PDF, matched to their part. Syncing writes the price into valuemize through the MCP tool update_part_variant_price (price type “quote”); for a new part the quoting supplier becomes its supplier."
        }
        actions={
          pending.length > 0 && (
            <form action={syncAllQuotesAction}>
              <Submit className={btn.primary} pendingText="Syncing…">
                Sync All Quotes ({pendingParts} part{pendingParts === 1 ? "" : "s"})
              </Submit>
            </form>
          )
        }
      />

      <Card className="mb-6">
        <form action={setAutoSyncQuotesAction.bind(null, !auto)} className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
          <div className="min-w-0 text-sm">
            <div className="font-semibold">Automatically Sync Quotes to Valuemize</div>
            <div className="mt-1 text-muted">
              {auto
                ? "On: an incoming quote is written to valuemize right away if it is the lowest quote for that part so far."
                : "Off: quotes are collected here and written to valuemize only when you sync them."}
            </div>
          </div>
          <button
            type="submit"
            role="switch"
            aria-checked={auto}
            aria-label="Automatically sync quotes to valuemize"
            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors ${auto ? "bg-brand" : "bg-line"}`}
          >
            <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${auto ? "translate-x-6" : "translate-x-1"}`} />
          </button>
        </form>
      </Card>

      <Card>
        {quotes.length === 0 ? (
          <Empty>
            No quotes yet. Start the pricing agent on the <Link href="/new-parts" className="text-brand underline">New parts</Link> page; replies are
            matched here automatically.
          </Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="tabular w-full text-sm">
              <thead className="bg-bg text-xs uppercase tracking-wider text-muted">
                <tr>
                  <th className="px-5 py-2 text-left">Part</th>
                  <th className="px-3 py-2 text-left">Supplier</th>
                  <th className="px-3 py-2 text-right">Unit price</th>
                  <th className="px-3 py-2 text-right">vs valuemize</th>
                  <th className="px-3 py-2 text-right">Lead time</th>
                  <th className="px-3 py-2 text-left">Received</th>
                  <th className="px-3 py-2 text-left">Status</th>
                  <th className="px-5 py-2 text-right"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {quotes.map((q) => {
                  const part = partById.get(q.partId);
                  const st = quoteStatus(q);
                  const ref = part?.price ?? 0;
                  const isLowest = lowest.get(q.partId) === q.unitPrice;
                  const mail = mailById.get(q.mailId);
                  const rfq = q.enquiryId ? rfqById.get(q.enquiryId) : undefined;
                  const pdf = mail?.attachments?.find((a) => a.text);
                  return (
                    <tr key={q.id} className={`align-top ${st === "dismissed" || st === "superseded" ? "opacity-60" : ""}`}>
                      <td className="px-5 py-3">
                        <div className="font-medium">
                          {part?.partNumber ?? q.partId} {part?.newPart && <Badge tone="dark">New part</Badge>}
                        </div>
                        <div className="text-muted">{part?.name}</div>
                      </td>
                      <td className="px-3 py-3">
                        {q.supplierName}
                        {isLowest && st !== "dismissed" && <div className="text-xs text-brand">lowest for this part</div>}
                      </td>
                      <td className="px-3 py-3 text-right font-medium">{eur(q.unitPrice, 2)}</td>
                      <td className="px-3 py-3 text-right">
                        {ref ? <span className={q.unitPrice <= ref ? "text-brand" : "text-bad"}>{pct(q.unitPrice / ref - 1)}</span> : "–"}
                        <div className="text-xs text-muted">{ref ? `${eur(ref, 2)} ${part?.priceType ?? "standard"}` : "no price before"}</div>
                      </td>
                      <td className="px-3 py-3 text-right">{q.leadTimeWeeks ? `${q.leadTimeWeeks} wk` : "–"}</td>
                      <td className="px-3 py-3 text-muted">
                        {fmtDate(q.createdAt)}
                        {mail && (
                          <div className="flex items-center gap-1.5">
                            <MailButton
                              mail={mailView(mail)}
                              label="Details"
                              extra={
                                <div className="grid grid-cols-2 gap-x-6 gap-y-1 rounded-lg bg-bg px-4 py-3 text-sm sm:grid-cols-4">
                                  <div><div className="text-xs text-muted">Part</div>{part?.partNumber ?? q.partId}</div>
                                  <div><div className="text-xs text-muted">Unit price</div><span className="font-semibold">{eur(q.unitPrice, 2)}</span></div>
                                  <div><div className="text-xs text-muted">Lead time</div>{q.leadTimeWeeks ? `${q.leadTimeWeeks} weeks` : "–"}</div>
                                  <div><div className="text-xs text-muted">Answers</div>{rfq ? `RFQ of ${fmtDate(rfq.sentAt ?? rfq.createdAt)}` : "–"}</div>
                                </div>
                              }
                            />
                            {pdf && <Badge>PDF</Badge>}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3">
                        <Badge tone={statusBadge[st].tone}>{statusBadge[st].label}</Badge>
                        {q.syncedAt && <div className="mt-1 text-xs text-muted">{fmtDate(q.syncedAt)}</div>}
                      </td>
                      <td className="px-5 py-3 text-right">
                        {(st === "pending" || st === "superseded") && (
                          <div className="flex justify-end gap-2">
                            <form action={syncQuoteAction.bind(null, q.id)}>
                              <Submit className={btn.primary} pendingText="Syncing…">Sync</Submit>
                            </form>
                            {st === "pending" && (
                              <form action={dismissQuoteAction.bind(null, q.id)}>
                                <Submit className={btn.ghost} pendingText="…">Dismiss</Submit>
                              </form>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
