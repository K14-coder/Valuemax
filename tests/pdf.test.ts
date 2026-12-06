// PDFs in both directions, the recommendation e-mail and the one approval for supplier enquiries.
import { test } from "node:test";
import assert from "node:assert/strict";

delete process.env.ANTHROPIC_API_KEY;
delete process.env.ANTRHOPIC_API_KEY;
delete process.env.MAIL_PASSWORD;
delete process.env.MS_CLIENT_ID;
delete process.env.REDIS_URL;
delete process.env.KV_REST_API_URL;
delete process.env.AGENT_NOTIFY_EMAILS;

test("an RFQ PDF carries the part, its volume and the RFQ number", async () => {
  const { rfqPdf, pdfText } = await import("../src/lib/pdf");
  const bytes = await rfqPdf({
    rfqNumber: "RFQ-VM-4001-ABCDE", supplierName: "Baltic PCB Assembly", partNumber: "VM-4001",
    partName: "Smart-grid gateway module (SG-Ready, Modbus)", commodity: "electronics", annualVolume: 400, usedIn: ["HX-12 Smart Grid"],
  });
  assert.equal(Buffer.from(bytes.slice(0, 5)).toString(), "%PDF-");
  const text = (await pdfText(bytes))!;
  for (const s of ["Request for Quotation", "RFQ-VM-4001-ABCDE", "VM-4001", "400 pieces", "HX-12 Smart Grid"]) assert.ok(text.includes(s), `${s} in ${text}`);
});

test("a quote that only arrives as a PDF is read and matched to its part", async () => {
  const { quotePdf, pdfText, forAgent } = await import("../src/lib/pdf");
  const { db } = await import("../src/lib/store");
  const { rulesDetect } = await import("../src/lib/agent/rules");
  const pdf = await quotePdf({
    supplierName: "Baltic PCB Assembly", partNumber: "VM-4001", partName: "Smart-grid gateway module",
    unitPrice: 131.4, leadTimeWeeks: 9, annualVolume: 400, reference: "Q-1",
  });
  const mail = {
    id: "mail-pdf", receivedAt: new Date().toISOString(), from: "sales@baltic.example", fromName: "Baltic PCB Assembly",
    subject: "RE: Request for quotation", body: "Please find our quotation attached.", processed: false,
    attachments: [{ filename: "Quotation.pdf", contentType: "application/pdf", size: pdf.byteLength, text: await pdfText(pdf) }],
  };
  const withoutPdf = rulesDetect({ ...mail, attachments: [] }, await db.all("materials"), await db.all("parts"));
  assert.equal(withoutPdf.offer ?? null, null, "the mail text alone has no price");
  const r = rulesDetect(forAgent(mail), await db.all("materials"), await db.all("parts"));
  assert.deepEqual(r.offer, { partId: "p-4001", unitPrice: 131.4, leadTimeWeeks: 9 });
});

test("enquiries wait on their recommendation until it is accepted; the team mail lists them", async () => {
  const { db } = await import("../src/lib/store");
  const { createRun, executeRun } = await import("../src/lib/agent/pipeline");
  const run = await createRun({ kind: "mail", mailId: "mail-001" }); // copper price notice
  await executeRun(run.id);
  const done = (await db.get("runs", run.id))!;
  assert.equal(done.status, "done", JSON.stringify(done.steps));

  const recs = (await db.all("recommendations")).filter((r) => r.runId === run.id);
  const quoteRec = recs.find((r) => r.enquiryIds?.length);
  assert.ok(quoteRec, "a get-new-quotes recommendation carries the drafted enquiries");
  const drafts = (await db.all("outbox")).filter((o) => quoteRec!.enquiryIds!.includes(o.id));
  assert.ok(drafts.length > 0 && drafts.every((d) => d.status === "draft"), "nothing is sent before the approval");

  const mails = (await db.all("notifications")).filter((n) => n.runId === run.id);
  assert.equal(mails.length, 1);
  assert.equal(mails[0].status, "not_sent", "no recipients configured in the test");
  assert.match(mails[0].text, /Accepting sends a request for quotation to/);
  assert.match(done.steps.find((s) => s.key === "decide")!.summary, /AGENT_NOTIFY_EMAILS/);
});

test("a simulated supplier reply can replay a known price", async () => {
  const { simulatedQuote, pdfText } = await import("../src/lib/pdf");
  const part = { partNumber: "HP07-5103", name: "3-way diverter valve DN25", price: 215, commodity: "valves" };
  const q = await simulatedQuote("enq-1", part, "Valve Supplier GmbH", 40000, 225.44);
  assert.equal(q.unitPrice, 225.44);
  assert.match((await pdfText(q.pdf)) ?? "", /EUR 225\.44 per piece/);
  const made = await simulatedQuote("enq-1", part, "Valve Supplier GmbH", 40000);
  assert.ok(made.unitPrice >= 215 * 0.86 && made.unitPrice < 215, "without a price it stays below the target");
});
