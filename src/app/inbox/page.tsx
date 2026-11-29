import Link from "next/link";
import { addInboundMail, disconnectMailbox, processAllNew, processMail, sendInboundTestMail, syncMailbox } from "../actions";
import { Submit } from "@/components/submit";
import { Badge, btn, Card, Empty, fmtDate, PageHeader } from "@/components/ui";
import { canSendTestMail, mailboxStatus, type MailboxStatus } from "@/lib/mail/mailbox";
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
  const { id, mailError, mailNotice } = await searchParams;
  const [all, mailbox, realTestMail] = await Promise.all([db.all("inbox"), mailboxStatus(), canSendTestMail()]);
  const mails = all.sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
  const selected = mails.find((m) => m.id === id) ?? mails[0];
  const unprocessed = mails.filter((m) => !m.processed).length;

  return (
    <>
      <PageHeader
        title="Operator mailbox"
        subtitle={
          mailbox.connected
            ? `Price notices, quotes, market news and supplier replies from ${mailbox.email}, plus the demo mails.`
            : "Price notices, quotes, market news and supplier replies. Connect the Outlook mailbox below, or add a mail by hand."
        }
        actions={
          unprocessed > 0 && (
            <form action={processAllNew}>
              <Submit className={btn.primary} pendingText="Starting…">Process {unprocessed} new</Submit>
            </form>
          )
        }
      />
      {typeof mailNotice === "string" && (
        <div className="mb-4 rounded-lg border border-brand/30 bg-brand-soft px-4 py-2.5 text-sm text-brand-strong">{mailNotice}</div>
      )}
      <MailboxCard status={mailbox} mailError={typeof mailError === "string" ? mailError : null} />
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
                      <span className="flex shrink-0 gap-1">
                        {(m.source === "outlook" || m.source === "imap") && <Badge tone="neutral">Mailbox</Badge>}
                        <KindBadge mail={m} />
                      </span>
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
              <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
                <Submit className={btn.dark} pendingText="Adding…">Add to mailbox</Submit>
                {realTestMail && (
                  <>
                    <button formAction={sendInboundTestMail} className={btn.ghost}>
                      Send as real e-mail
                    </button>
                    <span className="text-xs text-muted">Test mode: e-mailed to {mailbox.connected && mailbox.email} and picked up by the next sync.</span>
                  </>
                )}
              </div>
            </form>
          </Card>
        </div>
      </div>
    </>
  );
}

function MailboxCard({ status, mailError }: { status: MailboxStatus; mailError: string | null }) {
  return (
    <Card className="mb-6">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
        <div className="min-w-0 text-sm">
          {status.connected ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">Mailbox: {status.email}</span>
                <Badge tone={status.liveSend ? "green" : "warn"}>{status.liveSend ? "Live sending" : "Test mode"}</Badge>
              </div>
              <div className="mt-1 text-muted">
                {status.provider === "imap" ? "Set up in Vercel (IMAP/SMTP)" : `Connected by ${status.connectedBy}`} · last sync {status.lastSyncAt ? `${fmtDate(status.lastSyncAt)} (${status.lastSyncResult})` : "never"}. Checked
                every 30 minutes; new mail is analysed by the agent automatically.
                {!status.liveSend && " Approved enquiries go to this mailbox, not to suppliers, until live sending is switched on."}
              </div>
            </>
          ) : status.available ? (
            <>
              <div className="font-semibold">No mailbox connected</div>
              <div className="mt-1 text-muted">
                Connect the Valuemax Outlook mailbox to import real mail and send approved enquiries. On Microsoft&apos;s page, sign in as{" "}
                <strong>{status.mailboxAddress}</strong> (no other account is accepted) and grant access. Valuemax never sees its password.
              </div>
            </>
          ) : (
            <>
              <div className="font-semibold">Mailbox not set up yet</div>
              <div className="mt-1 text-muted">{status.reason}</div>
            </>
          )}
          {mailError && <div className="mt-2 rounded-lg border border-bad/30 bg-bad-soft px-3 py-2 text-bad">{mailError}</div>}
        </div>
        {status.connected ? (
          <div className="flex gap-2">
            <form action={syncMailbox}>
              <Submit className={btn.primary} pendingText="Syncing…">Sync now</Submit>
            </form>
            {status.provider === "outlook" && (
              <form action={disconnectMailbox}>
                <Submit className={btn.danger} pendingText="Disconnecting…">Disconnect</Submit>
              </form>
            )}
          </div>
        ) : (
          status.available && (
            <a href="/api/auth/login?purpose=mailbox&next=/inbox" className={btn.primary}>
              Connect Outlook mailbox
            </a>
          )
        )}
      </div>
    </Card>
  );
}
