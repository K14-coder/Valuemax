import Link from "next/link";
import { addInboundMail, processAllNew, processMail } from "../actions";
import { Submit } from "@/components/submit";
import { Badge, btn, Card, Empty, fmtDate, PageHeader } from "@/components/ui";
import { db } from "@/lib/store";
import type { InboxMail } from "@/lib/types";

const kindTone: Record<string, "green" | "warn" | "bad" | "neutral" | "dark"> = {
  price_notice: "warn", market_news: "neutral", supplier_offer: "green", quote: "green", irrelevant: "neutral", unknown: "neutral",
};
const kindLabel: Record<string, string> = {
  price_notice: "Price notice", market_news: "Market news", supplier_offer: "Supplier offer", quote: "Quote", irrelevant: "Not relevant", unknown: "Unknown",
};

function KindBadge({ mail }: { mail: InboxMail }) {
  if (!mail.processed) return <Badge tone="dark">New</Badge>;
  return <Badge tone={kindTone[mail.kind ?? "unknown"]}>{kindLabel[mail.kind ?? "unknown"]}</Badge>;
}

export default async function InboxPage({ searchParams }: PageProps<"/inbox">) {
  const { id } = await searchParams;
  const mails = (await db.all("inbox")).sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
  const selected = mails.find((m) => m.id === id) ?? mails[0];
  const unprocessed = mails.filter((m) => !m.processed).length;

  return (
    <>
      <PageHeader
        title="Operator mailbox"
        subtitle="Price notices, quotes, market news and supplier replies. In production this is the Outlook mailbox; here incoming mail is seeded or added below."
        actions={
          unprocessed > 0 && (
            <form action={processAllNew}>
              <Submit className={btn.primary} pendingText="Starting…">Process {unprocessed} new</Submit>
            </form>
          )
        }
      />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-2">
          {mails.length ? (
            <ul className="divide-y divide-line">
              {mails.map((m) => (
                <li key={m.id}>
                  <Link href={`/inbox?id=${m.id}`} className={`block px-5 py-3 ${selected?.id === m.id ? "bg-brand-soft/60" : "hover:bg-bg"}`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className={`truncate text-sm ${m.processed ? "" : "font-semibold"}`}>{m.fromName}</span>
                      <span className="shrink-0 text-xs text-muted">{fmtDate(m.receivedAt)}</span>
                    </div>
                    <div className="mt-0.5 flex items-center justify-between gap-2">
                      <span className="truncate text-sm text-muted">{m.subject}</span>
                      <KindBadge mail={m} />
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>Mailbox is empty.</Empty>
          )}
        </Card>

        <div className="space-y-6 lg:col-span-3">
          {selected && (
            <Card>
              <div className="border-b border-line px-5 py-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="text-lg font-semibold">{selected.subject}</h2>
                    <div className="mt-1 text-sm text-muted">
                      {selected.fromName} &lt;{selected.from}&gt; · {fmtDate(selected.receivedAt)}
                    </div>
                  </div>
                  <KindBadge mail={selected} />
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <form action={processMail.bind(null, selected.id)}>
                    <Submit className={selected.processed ? btn.ghost : btn.primary} pendingText="Starting…">
                      {selected.processed ? "Run agent again" : "Run agent on this mail"}
                    </Submit>
                  </form>
                  {selected.runId && <Link href={`/runs/${selected.runId}`} className={btn.ghost}>View agent run</Link>}
                  {selected.relatedEnquiryId && <Link href={`/outbox#${selected.relatedEnquiryId}`} className={btn.ghost}>Reply to our enquiry</Link>}
                </div>
              </div>
              <pre className="whitespace-pre-wrap px-5 py-4 font-sans text-sm leading-relaxed">{selected.body}</pre>
            </Card>
          )}

          <Card title="Simulate an incoming mail">
            <form action={addInboundMail} className="grid grid-cols-1 gap-3 p-5 sm:grid-cols-2">
              <input name="fromName" placeholder="Sender name, e.g. AluForm Extrusions NV" className="rounded-lg border border-line px-3 py-2 text-sm" />
              <input name="from" placeholder="sender@company.example" className="rounded-lg border border-line px-3 py-2 text-sm" />
              <input name="subject" placeholder="Subject" className="rounded-lg border border-line px-3 py-2 text-sm sm:col-span-2" />
              <textarea
                name="body"
                required
                rows={6}
                placeholder={"Paste a price notice or market news, e.g.\nDue to higher energy costs we increase the price of VM-2030 Enclosure aluminium by 6 % from February."}
                className="rounded-lg border border-line px-3 py-2 text-sm sm:col-span-2"
              />
              <div className="sm:col-span-2">
                <Submit className={btn.dark} pendingText="Adding…">Add to mailbox</Submit>
              </div>
            </form>
          </Card>
        </div>
      </div>
    </>
  );
}
