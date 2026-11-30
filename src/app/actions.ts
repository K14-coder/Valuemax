"use server";

import { after } from "next/server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { autoProcessNewMail } from "@/lib/agent/auto";
import { createRun, executeRun } from "@/lib/agent/pipeline";
import { annualPartVolume } from "@/lib/costing";
import { canSendTestMail, deliver, mailboxStatus, sendTestMail, syncInbox } from "@/lib/mail/mailbox";
import { pdfText, quotePdf } from "@/lib/pdf";
import { dismissQuote, setAutoSyncQuotes, syncAllQuotes, syncQuote } from "@/lib/quotes";
import { requireMailboxUser } from "@/lib/session";
import { db, newId, nowIso, resetDemoData } from "@/lib/store";
import { disconnectValuemize } from "@/lib/valuemize-mcp";
import { loadFromValuemize } from "@/lib/valuemize-sync";
import { inScope } from "@/lib/scope";
import { valuemizeConnected } from "@/lib/valuemize-mcp";
import { loadWorld } from "@/lib/valuemize";

function startRun(run: Awaited<ReturnType<typeof createRun>>) {
  // Respond immediately; the workflow continues in the background and the
  // run page polls for progress.
  after(() => executeRun(run.id));
}

const notice = (path: string, text: string, kind: "notice" | "error" = "notice") =>
  `${path}${path.includes("?") ? "&" : "?"}${kind}=${encodeURIComponent(text)}`;

/** "Check market prices" for one product (Claude web search, or the simulated market feed). */
export async function checkProduct(productId: string) {
  const run = await createRun({ kind: "manual", productId });
  startRun(run);
  redirect(`/runs/${run.id}`);
}

/** "Check market prices" for every product, one run each. */
export async function checkAllProducts() {
  const products = (await db.all("products")).filter((p) => p.source !== "valuemize").sort((a, b) => a.id.localeCompare(b.id));
  const runs: Awaited<ReturnType<typeof createRun>>[] = [];
  for (const p of products) runs.push(await createRun({ kind: "manual", productId: p.id }));
  after(async () => {
    for (const r of runs) await executeRun(r.id);
  });
  redirect("/runs");
}

/**
 * "Check mailbox now": import new mail from the connected mailbox and let the agent analyse it.
 * The mailbox itself is read in Gmail or Outlook; the agent only shows what it did with each mail
 * (agent runs, supplier quotes). Without a mailbox, the built-in demo mails are analysed instead.
 */
export async function checkMailbox() {
  const mailbox = await mailboxStatus();
  if (mailbox.connected) {
    await requireMailboxUser();
    let imported = 0;
    try {
      imported = (await syncInbox()).imported;
    } catch (e) {
      console.error("[agent-studio] mail sync", e);
      redirect(notice("/", `Mailbox check failed: ${e instanceof Error ? e.message : "unknown error"}`, "error"));
    }
    after(() => autoProcessNewMail().catch((e) => console.error("[agent-studio] auto-process", e)));
    redirect(notice("/runs", imported ? `${imported} new mail${imported === 1 ? "" : "s"}: the agent is analysing them.` : "No new mail."));
  }
  const mails = (await db.all("inbox")).filter((m) => !m.processed).sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));
  // sequential, so cost changes from one mail do not race another
  const runs: Awaited<ReturnType<typeof createRun>>[] = [];
  for (const m of mails) runs.push(await createRun({ kind: "mail", mailId: m.id }));
  after(async () => {
    for (const r of runs) await executeRun(r.id);
  });
  redirect(notice("/runs", runs.length ? `${runs.length} demo mail${runs.length === 1 ? "" : "s"}: the agent is analysing them.` : "No new mail."));
}

/** Run the agent again on a mail (e.g. after a failed run). */
export async function rerunMail(mailId: string) {
  const run = await createRun({ kind: "mail", mailId });
  startRun(run);
  redirect(`/runs/${run.id}`);
}

// --- Recommendations: the one approval ---

/**
 * Accept a recommendation. If the agent drafted supplier enquiries for it, accepting sends them:
 * through the connected mailbox (to our own address while test mode is on), otherwise they are
 * only marked as sent.
 */
export async function acceptRecommendation(id: string) {
  const r = await db.get("recommendations", id);
  if (!r || r.status !== "open") return;
  const drafts = (await db.all("outbox")).filter((o) => r.enquiryIds?.includes(o.id) && o.status === "draft");
  if (drafts.length) {
    const mailbox = await mailboxStatus();
    if (mailbox.connected) await requireMailboxUser();
    for (const m of drafts) {
      if (!mailbox.connected) {
        await db.put("outbox", { ...m, status: "sent", sentAt: nowIso(), updatedAt: nowIso() });
        continue;
      }
      try {
        const delivery = await deliver(m);
        await db.put("outbox", { ...m, status: "sent", sentAt: nowIso(), delivery, sendError: null, updatedAt: nowIso() });
      } catch (e) {
        await db.put("outbox", { ...m, sendError: e instanceof Error ? e.message : "Sending failed.", updatedAt: nowIso() });
      }
    }
  }
  await db.put("recommendations", { ...r, status: "accepted", decidedAt: nowIso() });
  revalidatePath("/recommendations");
  revalidatePath("/");
}

export async function rejectRecommendation(id: string) {
  const r = await db.get("recommendations", id);
  if (!r || r.status !== "open") return;
  const drafts = (await db.all("outbox")).filter((o) => r.enquiryIds?.includes(o.id) && o.status === "draft");
  if (drafts.length) await db.put("outbox", ...drafts.map((m) => ({ ...m, status: "discarded" as const, updatedAt: nowIso() })));
  await db.put("recommendations", { ...r, status: "rejected", decidedAt: nowIso() });
  revalidatePath("/recommendations");
  revalidatePath("/");
}

/** Undo a decision. Enquiries that were already sent stay sent. */
export async function reopenRecommendation(id: string) {
  const r = await db.get("recommendations", id);
  if (!r || r.status === "open") return;
  const drafts = (await db.all("outbox")).filter((o) => r.enquiryIds?.includes(o.id) && o.status === "discarded");
  if (drafts.length) await db.put("outbox", ...drafts.map((m) => ({ ...m, status: "draft" as const, updatedAt: nowIso() })));
  await db.put("recommendations", { ...r, status: "open", decidedAt: null });
  revalidatePath("/recommendations");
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
  const [parts, outbox, connected] = await Promise.all([db.all("parts"), db.all("outbox"), valuemizeConnected()]);
  const requested = new Set(outbox.filter((o) => o.status === "sent").map((o) => o.partId));
  await requestQuotes(parts.filter((p) => p.status === "new" && inScope(p, connected) && !requested.has(p.id)).map((p) => p.id));
}

/** "Reload from valuemize": read the projects again and mirror their unpriced parts. */
export async function loadFromValuemizeAction() {
  let text: string;
  try {
    const r = await loadFromValuemize();
    text = `Loaded from valuemize: ${r.parts} purchased parts in ${r.projects} projects, ${r.newParts} without a price.`;
  } catch (e) {
    redirect(notice("/new-parts", `Loading from valuemize failed: ${e instanceof Error ? e.message : "unknown error"}`, "error"));
  }
  redirect(notice("/new-parts", text));
}

export async function syncQuoteAction(id: string) {
  try {
    await syncQuote(id);
  } catch (e) {
    redirect(notice("/quotes", `Sync failed: ${e instanceof Error ? e.message : "unknown error"}`, "error"));
  }
  revalidatePath("/quotes");
  revalidatePath("/new-parts");
}

export async function syncAllQuotesAction() {
  try {
    await syncAllQuotes();
  } catch (e) {
    redirect(notice("/quotes", `Sync failed: ${e instanceof Error ? e.message : "unknown error"}`, "error"));
  }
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

/**
 * Demo helper (test mode only): a supplier answers one of the requests for quotation for this
 * part with a quotation PDF. With the IMAP mailbox the reply is e-mailed into our own mailbox,
 * threaded on the request, and analysed after the next mailbox check; without a mailbox it is
 * analysed right away.
 */
export async function simulateSupplierReply(partId: string) {
  const [outbox, part, w] = await Promise.all([db.all("outbox"), db.get("parts", partId), loadWorld()]);
  if (!part) return;
  const m = outbox
    .filter((o) => o.partId === partId && o.status === "sent" && !o.replyMailId && !o.testReplySentAt)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
  if (!m) redirect(notice("/new-parts", `Every request for ${part.partNumber} already has a reply.`, "error"));

  // deterministic pseudo-random factor between 0.86 and 1.00 of the target price, based on the id;
  // a part without a target price (e.g. fresh from valuemize) gets a typical price for its commodity
  let h = 0;
  for (const c of m.id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const typical: Record<string, number> = { electronics: 14.8, valves: 9.6, plastics: 2.4, "sheet metal": 6.9, cabling: 3.3, fans: 11.5, "aluminium enclosures": 18 };
  const base = part.price > 0 ? part.price : (typical[part.commodity] ?? 4.2);
  const unitPrice = Math.round(base * (0.86 + (h % 140) / 1000) * 100) / 100;
  const leadTimeWeeks = 6 + (h % 14);
  const reference = `Q-${part.partNumber}-${(h % 9000) + 1000}`;
  const pdf = await quotePdf({
    supplierName: m.toName, partNumber: part.partNumber, partName: part.name, unitPrice, leadTimeWeeks,
    annualVolume: annualPartVolume(w).get(part.id) ?? 0, reference,
  });
  const filename = `Quotation_${reference}.pdf`;
  const body = `Dear Cost Management team,

thank you for your request for quotation for ${part.partNumber}. Please find our quotation attached.

Best regards
${m.toName}

> ${m.body.split("\n").slice(0, 3).join("\n> ")}`;

  if (m.delivery && (await canSendTestMail())) {
    await requireMailboxUser();
    try {
      await sendTestMail({
        fromName: `${m.toName} (test reply)`,
        subject: `RE: [TEST for ${m.to}] ${m.subject}`,
        body,
        inReplyTo: m.delivery.internetMessageId,
        attachments: [{ filename, content: pdf }],
      });
    } catch (e) {
      redirect(notice("/new-parts", `Test reply not sent: ${e instanceof Error ? e.message : "unknown error"}`, "error"));
    }
    await db.put("outbox", { ...m, testReplySentAt: nowIso(), updatedAt: nowIso() });
    redirect(notice("/new-parts", `${m.toName} replied with a quotation PDF to the agent's mailbox. It is analysed with the next mailbox check (every 30 minutes, or "Check mailbox now" on the dashboard).`));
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
    attachments: [{ filename, contentType: "application/pdf", size: pdf.byteLength, text: await pdfText(pdf) }],
  });
  await db.put("outbox", { ...m, replyMailId: mailId, updatedAt: nowIso() });
  const run = await createRun({ kind: "mail", mailId });
  startRun(run);
  redirect(`/runs/${run.id}`);
}

// --- Connections ---

export async function disconnectValuemizeAction() {
  await requireMailboxUser();
  await disconnectValuemize();
  revalidatePath("/");
}

export async function resetDemo() {
  await resetDemoData();
  redirect("/");
}
