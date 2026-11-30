import "server-only";
import { annualPartVolume, assess, type Assessment, eur, pct } from "../costing";
import { simulatedMarket } from "../seed";
import { db, newId, nowIso } from "../store";
import type { AgentRun, DetectedChange, OutboxMail, Recommendation, RunStep, RunTrigger, StepKey } from "../types";
import { deliver, mailboxStatus } from "../mail/mailbox";
import { notifiedText, notifyTeam, quoteMail, recommendationMail } from "../notify";
import { forAgent } from "../pdf";
import { onQuoteRecorded } from "../quotes";
import { catalogForPrompt, loadWorld, recordCostChanges } from "../valuemize";
import {
  claudeDecide,
  claudeDetect,
  claudeMarketCheck,
  claudeNewPartSourcing,
  claudeSupplierResearch,
  describeClaudeError,
  hasClaude,
} from "./llm";
import { budgetStatus, BudgetExceededError } from "./budget";
import { rulesDecide, rulesDetect, rulesEnquiries, rulesFollowUp, rulesRfqs } from "./rules";
import type { DecideResult, DetectResult, EnquiryDraft } from "./schemas";

// The five-step workflow from the design: Detect -> Map -> Assess -> Decide -> Follow up.
// The control flow is plain code; Claude is called inside individual steps.

const STEP_KEYS: StepKey[] = ["detect", "map", "assess", "decide", "follow_up"];

export async function createRun(trigger: RunTrigger): Promise<AgentRun> {
  const run: AgentRun = {
    id: newId("run"),
    createdAt: nowIso(),
    trigger,
    // once today's Claude budget is used up, new runs use the rule-based steps
    mode: hasClaude() && !(await budgetStatus()).exhausted ? "claude" : "rules",
    status: "running",
    steps: STEP_KEYS.map((key) => ({ key, status: "pending", summary: "" })),
  };
  await db.put("runs", run);
  return run;
}

const BUDGET_NOTE = " (Daily Claude budget reached: rule-based fallback used.)";

class RunCtx {
  budgetHit = false;
  constructor(public run: AgentRun) {}

  /** Claude for this piece of work, or the rules when not configured or the daily budget ran out. */
  async claudeOr<T>(claude: () => Promise<T>, rules: () => T | Promise<T>): Promise<T> {
    if (this.run.mode === "claude" && !this.budgetHit) {
      try {
        return await claude();
      } catch (e) {
        if (!(e instanceof BudgetExceededError)) throw e;
        this.budgetHit = true;
      }
    }
    return rules();
  }

  private async save() {
    await db.put("runs", this.run);
  }
  async step<T>(key: StepKey, fn: () => Promise<{ summary: string; data?: unknown; value: T }>): Promise<T> {
    const s = this.run.steps.find((x) => x.key === key)!;
    s.status = "running";
    s.startedAt = nowIso();
    await this.save();
    try {
      const hitBefore = this.budgetHit;
      const r = await fn();
      const summary = this.budgetHit && !hitBefore ? r.summary + BUDGET_NOTE : r.summary;
      Object.assign(s, { status: "done", summary, data: r.data, finishedAt: nowIso() } satisfies Partial<RunStep>);
      await this.save();
      return r.value;
    } catch (e) {
      Object.assign(s, { status: "error", summary: describeClaudeError(e), finishedAt: nowIso() } satisfies Partial<RunStep>);
      await this.save();
      throw e;
    }
  }
  async skip(keys: StepKey[], summary: string) {
    for (const k of keys) {
      const s = this.run.steps.find((x) => x.key === k)!;
      if (s.status === "pending") Object.assign(s, { status: "skipped", summary });
    }
    await this.save();
  }
  async finish(error?: unknown) {
    this.run.status = error ? "error" : "done";
    if (error) this.run.error = describeClaudeError(error);
    this.run.finishedAt = nowIso();
    await this.save();
  }
}

export async function executeRun(runId: string) {
  const run = await db.get("runs", runId);
  if (!run) return;
  const ctx = new RunCtx(run);
  try {
    if (run.trigger.kind === "mail") await mailFlow(ctx, run.trigger.mailId);
    else if (run.trigger.kind === "manual") await manualFlow(ctx, run.trigger.productId);
    else if (run.trigger.kind === "pricing") await pricingFlow(ctx, run.trigger.partIds);
    await ctx.finish();
  } catch (e) {
    console.error("[agent-studio] run failed", runId, e);
    await ctx.skip(STEP_KEYS, "Not reached because an earlier step failed.");
    await ctx.finish(e);
  }
}

async function mailFlow(ctx: RunCtx, mailId: string) {
  const mail = await db.get("inbox", mailId);
  if (!mail) throw new Error(`Mail ${mailId} not found`);

  const detected = await ctx.step<DetectResult>("detect", async () => {
    const result = await ctx.claudeOr(
      async () => claudeDetect(forAgent(mail), await catalogForPrompt()),
      async () => rulesDetect(forAgent(mail), await db.all("materials"), await db.all("parts")),
    );
    await db.put("inbox", { ...mail, kind: result.kind, processed: true, runId: ctx.run.id });
    return { summary: `${labelKind(result.kind)}: ${result.summary}`, data: result, value: result };
  });

  if (detected.offer && !(detected.offer.unitPrice > 0)) detected.offer = null; // no usable price
  if (detected.offer) {
    await ctx.skip(["map", "assess", "decide"], "Not needed: this mail is a supplier offer.");
    await followUpOffer(ctx, mail.id, mail.from, mail.fromName, detected.offer);
    return;
  }
  if (!detected.relevant || detected.changes.length === 0) {
    await ctx.skip(["map", "assess", "decide", "follow_up"], "No cost-relevant signal, nothing to do.");
    return;
  }
  await impactFlow(ctx, detected.changes, `${mail.fromName}: ${detected.summary}`, `Mail from ${mail.fromName}`);
}

async function manualFlow(ctx: RunCtx, productId: string) {
  const product = await db.get("products", productId);
  if (!product) throw new Error(`Product ${productId} not found`);
  const w = await loadWorld();
  const matIds = new Set<string>();
  for (const v of w.variants.filter((x) => x.productId === productId))
    for (const l of v.bom) for (const m of w.parts.get(l.partId)?.materials ?? []) matIds.add(m.materialId);
  const mats = [...matIds].map((id) => w.materials.get(id)!).filter(Boolean);

  const changes = await ctx.step<DetectedChange[]>("detect", async () => {
    let how = "web search";
    const found: DetectedChange[] = await ctx.claudeOr(
      () => claudeMarketCheck(mats),
      () => {
        how = ctx.run.mode === "claude" ? "simulated market feed" : "simulated market feed (no API key)";
        return mats
        .map((m) => ({ m, p: (simulatedMarket[m.id] ?? m.pricePerUnit) / m.pricePerUnit - 1 }))
        .filter(({ p }) => Math.abs(p) >= 0.02)
        .map(({ m, p }) => ({
          target: { kind: "material" as const, materialId: m.id },
          label: m.name,
          changePct: p,
          evidence: `Simulated market feed: ${eur(simulatedMarket[m.id], 2)}/${m.unit} vs reference ${eur(m.pricePerUnit, 2)}/${m.unit}`,
        }));
      },
    );
    return {
      summary: `Checked ${mats.length} materials in ${product.name} via ${how}; ${found.length} moved by 2 % or more${found.length ? `: ${found.map((c) => `${c.label} ${pct(c.changePct)}`).join(", ")}` : ""}.`,
      data: { kind: "market_check", productId, checked: mats.map((m) => m.name), changes: found },
      value: found,
    };
  });
  if (!changes.length) {
    await ctx.skip(["map", "assess", "decide", "follow_up"], "Market prices within 2 % of reference, nothing to do.");
    return;
  }
  await impactFlow(ctx, changes, `Manual market check for ${product.name}`, "Manual market check", productId);
}

async function impactFlow(ctx: RunCtx, changes: DetectedChange[], context: string, source: string, onlyProductId?: string) {
  const w = await loadWorld();
  const scoped = onlyProductId ? { ...w, variants: w.variants.filter((v) => v.productId === onlyProductId) } : w;

  const assessment0 = assess(changes, scoped);
  await ctx.step("map", async () => {
    const usedIn = (partId: string) => scoped.variants.filter((v) => v.bom.some((l) => l.partId === partId)).map((v) => v.name);
    const parts = assessment0.parts.map((p) => ({ partId: p.partId, partNumber: p.partNumber, name: p.name, abcClass: p.abcClass, critical: p.critical, usedIn: usedIn(p.partId) }));
    const variants = new Set(parts.flatMap((p) => p.usedIn));
    return {
      summary: `${parts.length} part(s) in ${variants.size} variant(s) affected${parts.filter((p) => p.abcClass === "C").length ? `, incl. ${parts.filter((p) => p.abcClass === "C").length} long-tail C-parts` : ""}.`,
      data: { parts },
      value: null,
    };
  });

  const assessment = await ctx.step<Assessment>("assess", async () => {
    const records = await recordCostChanges(changes, source, ctx.run.id);
    const worst = [...assessment0.variants].sort((a, b) => b.deltaPerYear - a.deltaPerYear)[0];
    return {
      summary: `Recalculated ${assessment0.variants.length} variant(s): ${eur(assessment0.totalAnnualImpact)} per year${worst ? `; largest hit ${worst.name} ${eur(worst.deltaPerUnit, 2)}/unit` : ""}. ${records.length} cost change(s) recorded as scenario.`,
      data: { assessment: assessment0, costChangeIds: records.map((r) => r.id) },
      value: assessment0,
    };
  });

  const drafts = await ctx.step<number>("decide", async () => {
    const decision: DecideResult = await ctx.claudeOr(
      () => claudeDecide(assessment, context, w.parts),
      () => rulesDecide(assessment, w.parts),
    );
    const recs: Recommendation[] = decision.recommendations
      .filter((r) => r.productId)
      .map((r) => ({ ...r, id: newId("rec"), createdAt: nowIso(), runId: ctx.run.id, status: "open" }));

    // Critical parts: the agent drafts supplier enquiries and attaches them to a "get new quotes"
    // recommendation. Accepting it is the one approval; only then are the enquiries sent.
    const suppliers = await db.all("suppliers");
    const vol = annualPartVolume(w);
    const outbox: OutboxMail[] = [];
    const enquiriesByRec = new Map<string, OutboxMail[]>();
    for (const cp of decision.criticalParts) {
      const part = w.parts.get(cp.partId);
      if (!part) continue;
      const impact = assessment.parts.find((p) => p.partId === part.id);
      const current = suppliers.find((s) => s.id === part.supplierId) ?? null;
      const enquiries: EnquiryDraft[] = await ctx.claudeOr(
        () =>
          claudeSupplierResearch({
            part, currentSupplier: current, knownSuppliers: suppliers,
            annualVolume: vol.get(part.id) ?? 0, changePct: impact?.changePct ?? 0, reason: cp.reason,
          }),
        () => {
          // alternative sources: suppliers covering the same purchasing category,
          // candidates first (new competition), then other existing suppliers
          const alternatives = suppliers
            .filter((s) => s.id !== part.supplierId && s.commodities.includes(part.commodity))
            .sort((a, b) => Number(a.existing) - Number(b.existing));
          return current ? rulesEnquiries(part, current, alternatives, vol.get(part.id) ?? 0, impact?.changePct ?? 0) : [];
        },
      );
      if (!enquiries.length) continue;
      const recId = newId("rec");
      const drafts: OutboxMail[] = enquiries.map((e) => ({
        id: newId("out"), createdAt: nowIso(), updatedAt: nowIso(), runId: ctx.run.id, partId: part.id,
        supplierId: e.supplierId, to: e.email, toName: e.supplierName, subject: e.subject, body: e.body,
        reasoning: `${e.newSupplier ? "New supplier candidate. " : ""}${e.reasoning}`, status: "draft",
      }));
      outbox.push(...drafts);
      enquiriesByRec.set(recId, drafts);
      const variant = scoped.variants.find((v) => v.bom.some((l) => l.partId === part.id));
      recs.push({
        id: recId, createdAt: nowIso(), runId: ctx.run.id, productId: variant?.productId ?? "", variantId: null,
        type: "renegotiate",
        title: `Get new quotes for ${part.partNumber} ${part.name}`,
        reasoning: `${cp.reason} The agent drafted ${drafts.length} request${drafts.length === 1 ? "" : "s"} for quotation (${drafts.map((d) => d.toName).join(", ")}).`,
        costImpactPerYear: Math.round(Math.abs(impact?.annualImpact ?? 0)),
        status: "open",
        partId: part.id,
        enquiryIds: drafts.map((d) => d.id),
      });
    }
    if (outbox.length) await db.put("outbox", ...outbox);
    if (recs.length) await db.put("recommendations", ...recs);

    let notified = "";
    if (recs.length) {
      const mail = recommendationMail({
        context, summary: decision.summary, annualImpact: assessment.totalAnnualImpact, recs, enquiries: enquiriesByRec, runId: ctx.run.id,
      });
      notified = notifiedText(await notifyTeam({ runId: ctx.run.id, kind: "recommendations", ...mail }));
    }
    return {
      summary: `${decision.summary} → ${recs.length} recommendation(s) for the cost manager${outbox.length ? `, ${outbox.length} supplier enquiry draft(s) waiting for their approval` : ""}.${notified}`,
      data: { summary: decision.summary, recommendationIds: recs.map((r) => r.id), outboxIds: outbox.map((o) => o.id), criticalParts: decision.criticalParts },
      value: outbox.length,
    };
  });

  await ctx.skip(
    ["follow_up"],
    drafts
      ? `Waiting for the cost manager: accepting a "get new quotes" recommendation sends its ${drafts} enquiry draft(s). Replies are compared automatically.`
      : "No supplier enquiries needed.",
  );
}

async function followUpOffer(
  ctx: RunCtx,
  mailId: string,
  fromEmail: string,
  fromName: string,
  offer: { partId: string; unitPrice: number; leadTimeWeeks: number | null },
) {
  await ctx.step("follow_up", async () => {
    const [part, suppliers, outbox, mail] = await Promise.all([
      db.get("parts", offer.partId),
      db.all("suppliers"),
      db.all("outbox"),
      db.get("inbox", mailId),
    ]);
    if (!part) throw new Error("Offered part not found");
    // A reply synced from Outlook is linked to its enquiry by conversation (in test mode it
    // comes from our own address); otherwise match by part and sender address.
    const linked = mail?.relatedEnquiryId ? outbox.find((o) => o.id === mail.relatedEnquiryId) : undefined;
    const enquiry =
      (linked?.partId === part.id ? linked : undefined) ??
      outbox.find((o) => o.partId === part.id && o.to.toLowerCase() === fromEmail.toLowerCase() && o.status === "sent");
    const supplier =
      suppliers.find((s) => s.email.toLowerCase() === fromEmail.toLowerCase()) ??
      (enquiry?.supplierId ? suppliers.find((s) => s.id === enquiry.supplierId) : undefined) ??
      null;
    const quote = {
      id: newId("off"), createdAt: nowIso(), partId: part.id, supplierId: supplier?.id ?? null,
      supplierName: supplier?.name ?? enquiry?.toName ?? fromName, unitPrice: offer.unitPrice, leadTimeWeeks: offer.leadTimeWeeks, mailId,
      enquiryId: enquiry?.id ?? null, status: "pending" as const,
    };
    await db.put("offers", quote);
    // link the reply to the enquiry it answers
    if (enquiry) await db.put("outbox", { ...enquiry, replyMailId: mailId, updatedAt: nowIso() });
    const m = await db.get("inbox", mailId);
    if (m && enquiry) await db.put("inbox", { ...m, relatedEnquiryId: enquiry.id });

    const isNewPart = part.status === "new";
    // hand the quote to "New Supplier Quotes" (synced to valuemize right away if that is switched on)
    const autoSynced = await onQuoteRecorded(quote);
    const offers = (await db.all("offers")).filter((o) => o.partId === part.id && o.status !== "dismissed");
    const w = await loadWorld();
    const vol = annualPartVolume(w).get(part.id) ?? 0;
    const cmp = rulesFollowUp(`${part.partNumber} ${part.name}`, part.price, offers, vol);
    const best = [...offers].sort((a, b) => a.unitPrice - b.unitPrice)[0];
    const quoteNote = autoSynced
      ? ` Synced to valuemize automatically (price type "quote").`
      : " Waiting on the Supplier quotes page.";
    const fromPdf = Boolean(mail?.attachments?.some((a) => a.text && /unit price/i.test(a.text)) && !/unit price/i.test(mail?.body ?? ""));
    const qm = quoteMail({
      partNumber: part.partNumber, partName: part.name, supplierName: quote.supplierName, unitPrice: quote.unitPrice,
      leadTimeWeeks: quote.leadTimeWeeks,
      reference: part.price > 0 ? { label: isNewPart ? "target price" : "current price", price: part.price } : null,
      quoteCount: offers.length, best: { supplierName: best.supplierName, unitPrice: best.unitPrice },
      synced: autoSynced, fromPdf, runId: ctx.run.id,
    });
    const notified = notifiedText(await notifyTeam({ runId: ctx.run.id, kind: "quote", ...qm }));
    const summary = isNewPart
      ? `${offers.length} quote(s) for new part ${part.partNumber} ${part.name}. Best: ${best.supplierName} at ${eur(best.unitPrice, 2)}${part.price > 0 ? ` (target ${eur(part.price, 2)})` : ""}${best.leadTimeWeeks ? `, ${best.leadTimeWeeks} weeks lead time` : ""}.${quoteNote}`
      : cmp.summary + quoteNote;
    const pdfNote = fromPdf ? " Price read from the attached PDF." : "";
    // a new part has no current price to renegotiate; its quotes are handled on the quotes page
    if (!isNewPart && cmp.best && cmp.saving > 1000) {
      const variant = w.variants.find((v) => v.bom.some((l) => l.partId === part.id));
      await db.put("recommendations", {
        id: newId("rec"), createdAt: nowIso(), runId: ctx.run.id, productId: variant?.productId ?? "", variantId: null,
        type: "renegotiate",
        title: `Use offer from ${cmp.best.supplierName} for ${part.partNumber}`,
        reasoning: cmp.summary,
        costImpactPerYear: Math.round(cmp.saving),
        status: "open",
      });
    }
    return {
      summary: summary + pdfNote + notified,
      data: { partId: part.id, currentPrice: part.price, annualVolume: vol, offers, enquiryId: enquiry?.id ?? null },
      value: null,
    };
  });
}

function labelKind(k: string) {
  return (
    { price_notice: "Price notice", quote: "Quote", market_news: "Market news", supplier_offer: "Supplier offer", irrelevant: "Not relevant", unknown: "Unknown" } as Record<string, string>
  )[k] ?? k;
}

/**
 * Pricing agent for new parts ("Request Quotes"): load the parts from valuemize, find suppliers
 * (Claude with web search; otherwise known suppliers of the same commodity) and send each a
 * request for quotation. The cost manager's click on "Request Quotes" is the approval, so the
 * requests are sent right away: in test mode to our own mailbox, and without a mailbox they are
 * only marked as sent. Quotes that come back are matched to the part by the follow-up step.
 */
async function pricingFlow(ctx: RunCtx, partIds: string[]) {
  const w = await loadWorld();
  const vol = annualPartVolume(w);
  const usedIn = (id: string) => w.variants.filter((v) => v.bom.some((l) => l.partId === id)).map((v) => v.name);

  const parts = await ctx.step("detect", async () => {
    const list = partIds.map((id) => w.parts.get(id)).filter((p): p is NonNullable<typeof p> => Boolean(p) && p!.status === "new");
    return {
      summary: list.length
        ? `${list.length} new part(s) from valuemize (${list.some((p) => p.vmz) ? "get-bom, live" : "get_parts_for_product_variant"}): ${list.map((p) => `${p.partNumber} ${p.name}`).join(", ")}.`
        : "None of the selected parts still needs a quote.",
      data: { kind: "pricing", parts: list.map((p) => ({ partId: p.id, partNumber: p.partNumber, name: p.name, commodity: p.commodity, targetPrice: p.price, annualVolume: vol.get(p.id) ?? 0, usedIn: usedIn(p.id) })) },
      value: list,
    };
  });
  if (!parts.length) {
    await ctx.skip(["map", "assess", "decide", "follow_up"], "Nothing to do.");
    return;
  }
  await ctx.skip(["map", "assess"], "Not needed: new parts have no current cost to recalculate.");

  const drafts = await ctx.step<OutboxMail[]>("decide", async () => {
    const suppliers = await db.all("suppliers");
    const outbox: OutboxMail[] = [];
    for (const part of parts) {
      const annualVolume = vol.get(part.id) ?? 0;
      const rfqs = await ctx.claudeOr(
        () => claudeNewPartSourcing({ part, annualVolume, usedIn: usedIn(part.id), knownSuppliers: suppliers }),
        () => rulesRfqs(part, suppliers, annualVolume, usedIn(part.id)),
      );
      for (const e of rfqs)
        outbox.push({
          id: newId("out"), createdAt: nowIso(), updatedAt: nowIso(), runId: ctx.run.id, partId: part.id,
          supplierId: e.supplierId, to: e.email, toName: e.supplierName, subject: e.subject, body: e.body,
          reasoning: `Request for quotation for new part ${part.partNumber}. ${e.newSupplier ? "New supplier candidate. " : ""}${e.reasoning}`,
          status: "draft",
        });
    }
    if (outbox.length) await db.put("outbox", ...outbox);
    const per = parts.map(
      (p) =>
        `${p.partNumber}: ${
          outbox.filter((o) => o.partId === p.id).map((o) => o.toName).join(", ") ||
          (ctx.run.mode === "claude" && !ctx.budgetHit
            ? "no supplier found"
            : `no known supplier for ${p.commodity} (the Claude pricing agent searches the web for one)`)
        }`,
    );
    return { summary: `${outbox.length} request(s) for quotation prepared. ${per.join("; ")}.`, data: { outboxIds: outbox.map((o) => o.id) }, value: outbox };
  });

  await ctx.step("follow_up", async () => {
    const mailbox = await mailboxStatus();
    let sent = 0;
    const failed: string[] = [];
    for (const m of drafts) {
      if (!mailbox.connected) {
        await db.put("outbox", { ...m, status: "sent", sentAt: nowIso(), updatedAt: nowIso() });
        sent++;
        continue;
      }
      try {
        const delivery = await deliver(m);
        await db.put("outbox", { ...m, status: "sent", sentAt: nowIso(), delivery, sendError: null, updatedAt: nowIso() });
        sent++;
      } catch (e) {
        await db.put("outbox", { ...m, sendError: e instanceof Error ? e.message : "Sending failed.", updatedAt: nowIso() });
        failed.push(m.toName);
      }
    }
    const how = !mailbox.connected
      ? "marked as sent (no mailbox connected, nothing left the app)"
      : mailbox.liveSend
        ? `e-mailed to the suppliers from ${mailbox.email}`
        : `e-mailed in test mode to ${mailbox.email}`;
    return {
      summary: `${sent} request(s) ${how}${sent && mailbox.connected ? ", each with the RFQ as a PDF" : ""}.${failed.length ? ` ${failed.length} not sent (${failed.join(", ")}).` : ""} Quotes that come back, in the mail or as a PDF, are matched to the part and listed under Supplier quotes.`,
      data: { sent, failed },
      value: null,
    };
  });
}
