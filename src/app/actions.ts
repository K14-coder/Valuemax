"use server";

import { after } from "next/server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createRun, executeRun } from "@/lib/agent/pipeline";
import { db, newId, nowIso, resetDemoData } from "@/lib/store";
import { applyCostChange } from "@/lib/valuemize";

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

/** Approve a draft. It is marked as sent inside Valuemax only: no e-mail leaves the platform. */
export async function approveDraft(id: string, formData?: FormData) {
  const m = await db.get("outbox", id);
  if (!m || m.status !== "draft") return;
  // keep any unsaved edits from the draft form
  const field = (k: string, fallback: string) => (formData?.get(k) as string | null) ?? fallback;
  await db.put("outbox", {
    ...m,
    to: field("to", m.to),
    subject: field("subject", m.subject),
    body: field("body", m.body),
    status: "sent",
    sentAt: nowIso(),
    updatedAt: nowIso(),
  });
  revalidatePath("/outbox");
  revalidatePath("/");
}

export async function discardDraft(id: string) {
  const m = await db.get("outbox", id);
  if (!m || m.status !== "draft") return;
  await db.put("outbox", { ...m, status: "discarded", updatedAt: nowIso() });
  revalidatePath("/outbox");
}

/** Demo helper: create a plausible supplier reply in the mailbox for a "sent" enquiry. */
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
  const mailId = newId("mail");
  await db.put("inbox", {
    id: mailId,
    receivedAt: nowIso(),
    from: m.to,
    fromName: m.toName,
    subject: `RE: ${m.subject}`,
    body: `Dear Cost Management team,

thank you for your enquiry. We are pleased to offer:

Part: ${part.partNumber} – ${part.name}
Unit price: EUR ${unitPrice.toFixed(2)} per piece
Lead time: ${lead} weeks
Validity: 90 days, price fixed for 12 months at the stated volume.

We look forward to your order.

Best regards
${m.toName}

> ${m.body.split("\n").slice(0, 3).join("\n> ")}`,
    processed: false,
    relatedEnquiryId: m.id,
  });
  await db.put("outbox", { ...m, replyMailId: mailId, updatedAt: nowIso() });
  redirect(`/inbox?id=${mailId}`);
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

export async function resetDemo() {
  await resetDemoData();
  redirect("/");
}
