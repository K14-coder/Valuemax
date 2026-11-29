"use server";

import { after } from "next/server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { autoProcessNewMail } from "@/lib/agent/auto";
import { createRun, executeRun } from "@/lib/agent/pipeline";
import { db, newId, nowIso, resetDemoData } from "@/lib/store";
import { applyCostChange } from "@/lib/valuemize";
import { dismissQuote, setAutoSyncQuotes, syncAllQuotes, syncQuote } from "@/lib/quotes";
import { canSendTestMail, deliver, disconnect, mailboxStatus, sendTestMail, syncInbox } from "@/lib/mail/mailbox";
import { requireMailboxUser } from "@/lib/session";

function startRun(run: Awaited<ReturnType<typeof createRun>>) {
  // Respond immediately; the workflow continues in the background and the
  // run page polls for progress.
  after(() => executeRun(run.id));
}

export async function processMail(mailId: string) {
  const run = await createRun({ kind: "mail", mailId });
  startRun(run);
  redirect(`/runs/${run.id}`);
}

export async function processAllNew() {
  const mails = (await db.all("inbox")).filter((m) => !m.processed).sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));
  // sequential, so cost changes from one mail do not race another
  const runs: Awaited<ReturnType<typeof createRun>>[] = [];
  for (const m of mails) runs.push(await createRun({ kind: "mail", mailId: m.id }));
  after(async () => {
    for (const r of runs) await executeRun(r.id);
  });
  redirect("/runs");
}

export async function checkProduct(productId: string) {
  const run = await createRun({ kind: "manual", productId });
  startRun(run);
  redirect(`/runs/${run.id}`);
}

export async function addInboundMail(formData: FormData) {
  const fromName = String(formData.get("fromName") || "").trim() || "Unknown sender";
  const from = String(formData.get("from") || "").trim() || "unknown@sender.example";
  const subject = String(formData.get("subject") || "").trim() || "(no subject)";
  const body = String(formData.get("body") || "").trim();
  if (!body) return;
  const id = newId("mail");
  await db.put("inbox", { id, receivedAt: nowIso(), from, fromName, subject, body, processed: false });
  redirect(`/inbox?id=${id}`);
}

export async function updateDraft(formData: FormData) {
  const id = String(formData.get("id"));
  const m = await db.get("outbox", id);
  if (!m || m.status !== "draft") return;
  await db.put("outbox", {
    ...m,
    to: String(formData.get("to") ?? m.to),
    subject: String(formData.get("subject") ?? m.subject),
    body: String(formData.get("body") ?? m.body),
    updatedAt: nowIso(),
  });
  revalidatePath("/outbox");
}

/**
 * Approve a draft. With a connected mailbox it is really sent (to our own address while test
 * mode is on); without one it is only marked as sent inside Valuemax.
 */
export async function approveDraft(id: string, formData?: FormData) {
  const m = await db.get("outbox", id);
  if (!m || m.status !== "draft") return;
  // keep any unsaved edits from the draft form
  const field = (k: string, fallback: string) => ((formData?.get(k) as string | null) ?? fallback).trim();
  const edited = { ...m, to: field("to", m.to), subject: field("subject", m.subject), body: field("body", m.body), updatedAt: nowIso() };

  const mailbox = await mailboxStatus();
  if (mailbox.connected) {
    await requireMailboxUser();
    try {
      const delivery = await deliver(edited);
      await db.put("outbox", { ...edited, status: "sent", sentAt: nowIso(), delivery, sendError: null });
    } catch (e) {
      await db.put("outbox", { ...edited, sendError: e instanceof Error ? e.message : "Sending failed." });
    }
  } else {
    await db.put("outbox", { ...edited, status: "sent", sentAt: nowIso() });
  }
  revalidatePath("/outbox");
  revalidatePath("/");
}

export async function syncMailbox() {
  await requireMailboxUser();
  try {
    await syncInbox();
    // analyse the new mail in the background, as the scheduled sync does
    after(() => autoProcessNewMail().catch((e) => console.error("[valuemax] auto-process", e)));
  } catch (e) {
    console.error("[valuemax] mail sync", e);
    redirect(`/inbox?mailError=${encodeURIComponent(`Sync failed: ${e instanceof Error ? e.message : "unknown error"}`)}`);
  }
  redirect("/inbox");
}

export async function disconnectMailbox() {
  await requireMailboxUser();
  await disconnect();
  redirect("/inbox");
}

export async function discardDraft(id: string) {
  const m = await db.get("outbox", id);
  if (!m || m.status !== "draft") return;
  await db.put("outbox", { ...m, status: "discarded", updatedAt: nowIso() });
  revalidatePath("/outbox");
}

/**
 * Demo helper: a plausible supplier reply for a "sent" enquiry. If the enquiry really went out
 * (test mode), the reply is e-mailed into our own mailbox, threaded on the enquiry, and arrives
 * with the next sync; otherwise it is placed in the mailbox directly.
 */
export async function simulateReply(id: string) {
  const m = await db.get("outbox", id);
  if (!m || m.status !== "sent" || !m.partId) return;
  const part = await db.get("parts", m.partId);
  if (!part) return;
  // deterministic pseudo-random factor between 0.90 and 1.04 based on the id
  let h = 0;
  for (const c of m.id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const factor = 0.9 + (h % 140) / 1000;
  const unitPrice = Math.round(part.price * factor * 100) / 100;
  const lead = 6 + (h % 20);
  const body = `Dear Cost Management team,

thank you for your enquiry. We are pleased to offer:

Part: ${part.partNumber} – ${part.name}
Unit price: EUR ${unitPrice.toFixed(2)} per piece
Lead time: ${lead} weeks
Validity: 90 days, price fixed for 12 months at the stated volume.

We look forward to your order.

Best regards
${m.toName}

> ${m.body.split("\n").slice(0, 3).join("\n> ")}`;

  if (m.delivery && (await canSendTestMail())) {
    await requireMailboxUser();
    if (m.testReplySentAt) redirect(`/outbox#${m.id}`);
    try {
      await sendTestMail({
        fromName: `${m.toName} (test reply)`,
        subject: `RE: [TEST for ${m.to}] ${m.subject}`,
        body,
        inReplyTo: m.delivery.internetMessageId,
      });
    } catch (e) {
      redirect(`/inbox?mailError=${encodeURIComponent(`Test reply not sent: ${e instanceof Error ? e.message : "unknown error"}`)}`);
    }
    await db.put("outbox", { ...m, testReplySentAt: nowIso(), updatedAt: nowIso() });
    redirect(`/inbox?mailNotice=${encodeURIComponent(`A test reply from ${m.toName} was e-mailed to the Valuemax mailbox. It is picked up and analysed with the next sync (every 30 minutes, or "Sync now").`)}`);
  }

  const mailId = newId("mail");
  await db.put("inbox", {
    id: mailId,
    receivedAt: nowIso(),
    from: m.to,
    fromName: m.toName,
    subject: `RE: ${m.subject}`,
    body,
    processed: false,
    relatedEnquiryId: m.id,
  });
  await db.put("outbox", { ...m, replyMailId: mailId, updatedAt: nowIso() });
  redirect(`/inbox?id=${mailId}`);
}

/** Test helper: e-mail the "Simulate an incoming mail" form into the real mailbox (test mode only). */
export async function sendInboundTestMail(formData: FormData) {
  await requireMailboxUser();
  const fromName = String(formData.get("fromName") || "").trim() || "Test sender";
  const from = String(formData.get("from") || "").trim();
  const subject = String(formData.get("subject") || "").trim() || "(no subject)";
  const body = String(formData.get("body") || "").trim();
  if (!body) return;
  try {
    await sendTestMail({ fromName: from ? `${fromName} (${from})` : fromName, subject, body });
  } catch (e) {
    redirect(`/inbox?mailError=${encodeURIComponent(`Test mail not sent: ${e instanceof Error ? e.message : "unknown error"}`)}`);
  }
  redirect(`/inbox?mailNotice=${encodeURIComponent(`"${subject}" was e-mailed to the Valuemax mailbox. It is picked up and analysed with the next sync (every 30 minutes, or "Sync now").`)}`);
}

export async function setRecommendationStatus(id: string, status: "accepted" | "rejected" | "open") {
  const r = await db.get("recommendations", id);
  if (!r) return;
  await db.put("recommendations", { ...r, status });
  revalidatePath("/recommendations");
  revalidatePath("/");
}

export async function applyChange(id: string) {
  await applyCostChange(id);
  revalidatePath("/costs");
  revalidatePath("/products");
}

export async function dismissChange(id: string) {
  const c = await db.get("costChanges", id);
  if (!c || c.status !== "scenario") return;
  await db.put("costChanges", { ...c, status: "dismissed" });
  revalidatePath("/costs");
}

// --- New parts and supplier quotes ---

/** "Request Quotes / Start Pricing Agent" for one or more new parts. */
export async function requestQuotes(partIds: string[]) {
  const parts = await db.all("parts");
  const ids = partIds.filter((id) => parts.some((p) => p.id === id && p.status === "new"));
  if (!ids.length) redirect("/new-parts");
  const run = await createRun({ kind: "pricing", partIds: ids });
  startRun(run);
  redirect(`/runs/${run.id}`);
}

/** "Request Quotes for All Parts": every new part no request has been sent for yet. */
export async function requestQuotesForAll() {
  const [parts, outbox] = await Promise.all([db.all("parts"), db.all("outbox")]);
  const requested = new Set(outbox.filter((o) => o.status === "sent").map((o) => o.partId));
  await requestQuotes(parts.filter((p) => p.status === "new" && !requested.has(p.id)).map((p) => p.id));
}

export async function syncQuoteAction(id: string) {
  await syncQuote(id);
  revalidatePath("/quotes");
  revalidatePath("/new-parts");
}

export async function syncAllQuotesAction() {
  await syncAllQuotes();
  revalidatePath("/quotes");
  revalidatePath("/new-parts");
}

export async function dismissQuoteAction(id: string) {
  await dismissQuote(id);
  revalidatePath("/quotes");
}

export async function setAutoSyncQuotesAction(on: boolean) {
  await setAutoSyncQuotes(on);
  revalidatePath("/quotes");
}

export async function resetDemo() {
  await resetDemoData();
  redirect("/");
}
