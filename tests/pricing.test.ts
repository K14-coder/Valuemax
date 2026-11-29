// New parts → pricing agent → requests for quotation → quotes come back → synced to valuemize.
import { test } from "node:test";
import assert from "node:assert/strict";

delete process.env.ANTHROPIC_API_KEY;
delete process.env.ANTRHOPIC_API_KEY;
delete process.env.MAIL_PASSWORD;
delete process.env.MS_CLIENT_ID;
delete process.env.REDIS_URL;
delete process.env.KV_REST_API_URL;

test("MCP: product variants and their new parts", async () => {
  const { getProductVariants, getPartsForProductVariant } = await import("../src/lib/valuemize");
  const variants = await getProductVariants();
  const smart = variants.find((v) => v.variantId === "v-hx-smart")!;
  assert.equal(smart.status, "planned");
  assert.equal(smart.newPartCount, 4);
  assert.equal(variants.find((v) => v.variantId === "v-hx-std")!.newPartCount, 0);
  const bom = (await getPartsForProductVariant("v-hx-smart"))!;
  const gw = bom.parts.find((p) => p.partNumber === "VM-4001")!;
  assert.deepEqual([gw.status, gw.priceType, gw.supplier, gw.annualVolume], ["new", "target", null, 400]);
  assert.equal(await getPartsForProductVariant("nope"), null);
});

test("planned variants do not change cost impacts of price signals", async () => {
  const { recalculate } = await import("../src/lib/valuemize");
  const a = await recalculate([{ target: { kind: "part", partId: "p-1090" }, label: "VM-1090", changePct: 0.075, evidence: "" }]);
  assert.ok(!a.variants.some((v) => v.variantId === "v-hx-smart"));
  assert.equal(a.parts[0].annualVolume, 2000, "volume from series variants only");
});

test("pricing agent sends requests, the quote is matched and synced", async () => {
  const { db } = await import("../src/lib/store");
  const { createRun, executeRun } = await import("../src/lib/agent/pipeline");
  const quotes = await import("../src/lib/quotes");

  const run = await createRun({ kind: "pricing", partIds: ["p-4001", "p-1001"] });
  await executeRun(run.id);
  const done = (await db.get("runs", run.id))!;
  assert.equal(done.status, "done", JSON.stringify(done.steps));
  assert.match(done.steps.find((s) => s.key === "detect")!.summary, /1 new part/, "existing parts are ignored");
  const rfqs = (await db.all("outbox")).filter((o) => o.runId === run.id);
  assert.ok(rfqs.length >= 1 && rfqs.length <= 3);
  assert.ok(rfqs.every((o) => o.partId === "p-4001" && o.status === "sent" && o.subject.includes("VM-4001")));
  assert.match(done.steps.find((s) => s.key === "follow_up")!.summary, /marked as sent \(no mailbox/);

  // a supplier replies with a quote
  const rfq = rfqs[0];
  const reply = (id: string, price: string) => ({
    id, receivedAt: new Date().toISOString(), from: rfq.to, fromName: rfq.toName, subject: `RE: ${rfq.subject}`,
    body: `Part: VM-4001 Smart-grid gateway module\nUnit price: EUR ${price} per piece\nLead time: 8 weeks`, processed: false,
    relatedEnquiryId: rfq.id,
  });
  await db.put("inbox", reply("mail-q1", "139.00"));
  const r1 = await createRun({ kind: "mail", mailId: "mail-q1" });
  await executeRun(r1.id);
  const fu = (await db.get("runs", r1.id))!.steps.find((s) => s.key === "follow_up")!;
  assert.match(fu.summary, /quote\(s\) for new part VM-4001.*Waiting on the New Supplier Quotes page/);
  const q1 = (await db.all("offers")).find((o) => o.mailId === "mail-q1")!;
  assert.deepEqual([q1.status, q1.unitPrice, q1.enquiryId, q1.supplierName], ["pending", 139, rfq.id, rfq.toName]);
  assert.equal((await db.get("parts", "p-4001"))!.status, "new", "auto-sync is off by default");

  // auto-sync on: a cheaper quote is written to valuemize, a dearer one is not
  await quotes.setAutoSyncQuotes(true);
  await db.put("inbox", reply("mail-q2", "131.50"));
  await executeRun((await createRun({ kind: "mail", mailId: "mail-q2" })).id);
  let part = (await db.get("parts", "p-4001"))!;
  assert.deepEqual([part.price, part.priceType, part.status], [131.5, "quote", "active"]);
  assert.equal(part.supplierId, rfq.supplierId ?? "", "the quoting supplier becomes the part's supplier");
  await db.put("inbox", reply("mail-q3", "150.00"));
  await executeRun((await createRun({ kind: "mail", mailId: "mail-q3" })).id);
  assert.equal((await db.get("parts", "p-4001"))!.price, 131.5);
  const q3 = (await db.all("offers")).find((o) => o.mailId === "mail-q3")!;
  assert.equal(q3.status, "pending");
  await quotes.setAutoSyncQuotes(false);

  // cost tracking records the synced price as applied
  const cc = (await db.all("costChanges")).filter((c) => c.target.kind === "part" && c.target.partId === "p-4001");
  assert.ok(cc.some((c) => c.status === "applied" && c.newValue === 131.5 && /synced automatically/.test(c.source)));

  // "Sync All Quotes" never replaces a lower price already synced (131.50) with a higher pending one
  assert.equal(await quotes.syncAllQuotes(), 0);
  assert.equal((await db.get("offers", q1.id))!.status, "superseded");
  assert.equal((await db.get("offers", q3.id))!.status, "superseded");
  assert.equal((await db.get("parts", "p-4001"))!.price, 131.5);

  // for a part with only pending quotes it syncs the lowest one
  await db.put("offers",
    { id: "off-a", createdAt: "", partId: "p-4003", supplierId: null, supplierName: "A", unitPrice: 41, leadTimeWeeks: null, mailId: "m", status: "pending" },
    { id: "off-b", createdAt: "", partId: "p-4003", supplierId: null, supplierName: "B", unitPrice: 36.5, leadTimeWeeks: null, mailId: "m", status: "pending" },
  );
  assert.equal(await quotes.syncAllQuotes(), 1);
  part = (await db.get("parts", "p-4003"))!;
  assert.deepEqual([part.price, part.status], [36.5, "active"]);
  assert.equal((await db.get("offers", "off-a"))!.status, "superseded");
});

test("update_part_variant_price validates its input", async () => {
  const { updatePartVariantPrice } = await import("../src/lib/valuemize");
  await assert.rejects(updatePartVariantPrice({ partId: "p-4002", price: -1, priceType: "quote" }), /positive/);
  await assert.rejects(updatePartVariantPrice({ partId: "p-4002", price: 10, priceType: "bogus" as never }), /priceType/);
  await assert.rejects(updatePartVariantPrice({ partId: "nope", price: 10, priceType: "quote" }), /not found/);
  const r = await updatePartVariantPrice({ partId: "p-4002", price: 59.904, priceType: "target" });
  assert.deepEqual([r.newPrice, r.status], [59.9, "new"], "a target price keeps the part open for quotes");
});
