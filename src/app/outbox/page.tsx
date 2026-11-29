import Link from "next/link";
import { approveDraft, discardDraft, simulateReply, updateDraft } from "../actions";
import { Submit } from "@/components/submit";
import { Badge, btn, Card, Empty, fmtDate, PageHeader } from "@/components/ui";
import { canSendTestMail, mailboxStatus } from "@/lib/mail/mailbox";
import { db } from "@/lib/store";
import type { OutboxMail } from "@/lib/types";

const order = { draft: 0, sent: 1, approved: 1, discarded: 2 } as const;

export default async function OutboxPage() {
  const [mails, parts, mailbox, realTestMail] = await Promise.all([db.all("outbox"), db.all("parts"), mailboxStatus(), canSendTestMail()]);
  const sendMode: SendMode = !mailbox.connected ? "none" : mailbox.liveSend ? "live" : "test";
  const partById = new Map(parts.map((p) => [p.id, p]));
  const sorted = mails.sort((a, b) => order[a.status] - order[b.status] || b.createdAt.localeCompare(a.createdAt));
  const drafts = sorted.filter((m) => m.status === "draft").length;

  return (
    <>
      <PageHeader
        title="Outbox"
        subtitle={
          sendMode === "none" ? (
            <>
              Enquiries the agent drafted for critical parts. <strong>No mailbox is connected, so no e-mail leaves Valuemax:</strong> approving marks
              a draft as sent here only. Use “Simulate supplier reply” to test the follow-up step.
            </>
          ) : sendMode === "test" ? (
            <>
              Enquiries the agent drafted for critical parts. <strong>Test mode:</strong> approving sends the enquiry to our own mailbox (
              {mailbox.connected && mailbox.email}), not to the supplier. Reply to it in Outlook, then sync the mailbox to test the follow-up step.
            </>
          ) : (
            <>
              Enquiries the agent drafted for critical parts. <strong>Live sending is on:</strong> approving sends the e-mail to the supplier from{" "}
              {mailbox.connected && mailbox.email}. Check the address and text first.
            </>
          )
        }
        actions={<Badge tone={drafts ? "warn" : "neutral"}>{drafts} awaiting approval</Badge>}
      />
      {sorted.length === 0 ? (
        <Card>
          <Empty>
            No enquiries yet. They appear when the agent finds a critical part, for example after processing the ElectroDrive mail in the{" "}
            <Link href="/inbox" className="text-brand underline">mailbox</Link>.
          </Empty>
        </Card>
      ) : (
        <div className="space-y-4">
          {sorted.map((m) => (
            <OutboxItem key={m.id} mail={m} sendMode={sendMode} realTestMail={realTestMail} partLabel={m.partId ? `${partById.get(m.partId)?.partNumber} ${partById.get(m.partId)?.name}` : null} />
          ))}
        </div>
      )}
    </>
  );
}

type SendMode = "none" | "test" | "live";
const approveLabel: Record<SendMode, string> = {
  none: "Approve & mark sent",
  test: "Approve & send test to our mailbox",
  live: "Approve & send to supplier",
};

function OutboxItem({
  mail: m,
  partLabel,
  sendMode,
  realTestMail,
}: {
  mail: OutboxMail;
  partLabel: string | null;
  sendMode: SendMode;
  realTestMail: boolean;
}) {
  const realReply = Boolean(m.delivery) && realTestMail;
  const tone = m.status === "draft" ? (m.sendError ? "bad" : "warn") : m.status === "sent" ? "green" : "neutral";
  const label =
    m.status === "sent"
      ? m.delivery
        ? m.delivery.mode === "live"
          ? "Sent"
          : "Sent as test"
        : "Marked sent (no e-mail)"
      : m.status === "draft"
        ? m.sendError
          ? "Not sent"
          : "Draft"
        : "Discarded";
  return (
    <Card className={m.status === "discarded" ? "opacity-60" : ""}>
      <div id={m.id} className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-3">
        <div className="min-w-0">
          <div className="text-sm font-semibold">{m.toName}</div>
          <div className="text-xs text-muted">
            {partLabel && <>Part {partLabel} · </>}created {fmtDate(m.createdAt)}
            {m.sentAt && <> · {m.delivery ? "sent" : "marked sent"} {fmtDate(m.sentAt)}</>}
            {m.runId && (
              <>
                {" · "}
                <Link href={`/runs/${m.runId}`} className="text-brand hover:underline">agent run</Link>
              </>
            )}
          </div>
        </div>
        <Badge tone={tone}>{label}</Badge>
      </div>
      <div className="px-5 py-3 text-sm text-muted">
        <span className="font-medium text-ink">Why: </span>
        {m.reasoning}
      </div>
      {m.status === "draft" ? (
        <form action={updateDraft} className="space-y-2 px-5 pb-4">
          {m.sendError && (
            <div className="rounded-lg border border-bad/30 bg-bad-soft px-3 py-2 text-sm text-bad">Sending failed: {m.sendError}</div>
          )}
          <input type="hidden" name="id" value={m.id} />
          <label className="block text-xs text-muted">
            To
            <input name="to" defaultValue={m.to} className="mt-1 w-full rounded-lg border border-line px-3 py-2 text-sm text-ink" />
          </label>
          <label className="block text-xs text-muted">
            Subject
            <input name="subject" defaultValue={m.subject} className="mt-1 w-full rounded-lg border border-line px-3 py-2 text-sm text-ink" />
          </label>
          <textarea name="body" defaultValue={m.body} rows={10} className="w-full rounded-lg border border-line px-3 py-2 font-sans text-sm" />
          <div className="flex flex-wrap gap-2">
            <Submit className={btn.ghost} pendingText="Saving…">Save edits</Submit>
            <button formAction={approveDraft.bind(null, m.id)} className={btn.primary}>{approveLabel[sendMode]}</button>
            <button formAction={discardDraft.bind(null, m.id)} className={btn.danger}>Discard</button>
          </div>
        </form>
      ) : (
        <div className="px-5 pb-4">
          <div className="mb-2 text-xs text-muted">
            To: {m.to} · Subject: {m.subject}
            {m.delivery?.mode === "test" && <> · test copy delivered to {m.delivery.deliveredTo}</>}
          </div>
          <pre className="whitespace-pre-wrap rounded-lg bg-bg p-3 font-sans text-sm">{m.body}</pre>
          {m.status === "sent" && (
            <div className="mt-3 flex gap-2">
              {m.replyMailId ? (
                <Link href={`/inbox?id=${m.replyMailId}`} className={btn.ghost}>Open supplier reply</Link>
              ) : m.testReplySentAt ? (
                <span className="text-xs text-muted">Test reply e-mailed {fmtDate(m.testReplySentAt)}; it is linked here after the next sync.</span>
              ) : (
                <form action={simulateReply.bind(null, m.id)}>
                  <Submit className={btn.ghost} pendingText={realReply ? "Sending…" : "Creating…"}>
                    {realReply ? "Send a test reply e-mail" : "Simulate supplier reply"}
                  </Submit>
                </form>
              )}
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
