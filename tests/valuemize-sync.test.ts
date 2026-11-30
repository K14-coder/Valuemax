// The real valuemize over MCP, with the MCP client replaced by a fake server: unpriced parts are
// loaded as new parts, a PDF quote is matched by the real part number, and syncing writes a BUY
// DetailedQuote cost and recalculates the project. A later quote updates the same cost.
import { test, mock, before } from "node:test";
import assert from "node:assert/strict";

delete process.env.ANTHROPIC_API_KEY;
delete process.env.ANTRHOPIC_API_KEY;
delete process.env.MAIL_PASSWORD;
delete process.env.REDIS_URL;
delete process.env.KV_REST_API_URL;
delete process.env.AGENT_NOTIFY_EMAILS;

type Call = { name: string; args: Record<string, unknown> };
const calls: Call[] = [];
const costs = new Map<number, { id: number; type: string; description: string }[]>();
const suppliers = [{ id: "ZUERICH_TECHNIK_AG", name: "Zuerich Technik AG" }];

const node = (id: number, partNumber: string, name: string, extra: Record<string, unknown> = {}) => ({
  id, name, partNumber, type: "MATERIAL", makeOrBuy: null, quantity: "1", totalQuantity: "1", quantityUnit: "PC",
  totalTargetCosts: null, isActive: true, costs: [], children: [], ...extra,
});

async function fakeValuemize(name: string, args: Record<string, unknown> = {}): Promise<unknown> {
  calls.push({ name, args });
  switch (name) {
    case "list-projects":
      return [{ id: 5, name: "Coffetto Home Cappuccino 2027", currencyCode: "EUR" }];
    case "list-variants":
      return { variants: [{ id: 10, name: "Cappuccino 2027" }] };
    case "get-bom":
      return node(1, "PN200000", "Coffetto Home Cappuccino 2027", {
        makeOrBuy: "MAKE",
        children: [
          node(2, "PN200101", "Milk temperature sensor (NTC, food-grade)"),
          node(3, "PN200102", "Milk pump controller PCB"),
          // already priced: not a new part
          node(4, "PN100027", "Screws", { makeOrBuy: "BUY", costs: [{ variantId: 10, totalCostsBottomUp: "0.08" }] }),
          // a MAKE part is never sourced from suppliers
          node(5, "PN200110", "Bracket (in-house)", { makeOrBuy: "MAKE" }),
        ],
      });
    case "list-suppliers":
      return suppliers.filter((s) => s.name.toLowerCase().includes(String(args.search ?? "").toLowerCase()));
    case "create-supplier":
      suppliers.push({ id: String(args.id), name: String(args.name) });
      return { success: true };
    case "get-node-costs":
      return { calculations: costs.get(Number(args.nodeId)) ?? [] };
    case "set-node-cost": {
      const list = costs.get(Number(args.nodeId)) ?? [];
      if (!args.calculationId) list.push({ id: 900 + list.length, type: String(args.calculationType), description: String(args.description) });
      costs.set(Number(args.nodeId), list);
      return { success: true };
    }
    case "calculate-project":
      return { taskId: "t1" };
    default:
      throw new Error(`unexpected tool ${name}`);
  }
}

before(async () => {
  const real = await import("../src/lib/valuemize-mcp");
  mock.module("../src/lib/valuemize-mcp.ts", {
    namedExports: { ...real, callValuemize: fakeValuemize, valuemizeConnected: async () => true },
  });
});

test("unpriced parts in valuemize become new parts; priced and MAKE parts do not", async () => {
  const { loadFromValuemize } = await import("../src/lib/valuemize-sync");
  const { db } = await import("../src/lib/store");
  const r = await loadFromValuemize();
  assert.deepEqual([r.projects, r.newParts], [1, 2]);
  const sensor = (await db.get("parts", "vmz-n2"))!;
  assert.deepEqual([sensor.partNumber, sensor.status, sensor.commodity, sensor.vmz?.projectId, sensor.vmz?.nodeId], ["PN200101", "new", "electronics", 5, 2]);
  assert.equal(await db.get("parts", "vmz-n4"), null);
  assert.equal(await db.get("parts", "vmz-n5"), null);
  const variant = (await db.get("variants", "vmz-v10"))!;
  assert.equal(variant.status, "planned", "never counted in cost impacts");
  assert.equal(variant.name, "Cappuccino 2027");
});

test("a PDF quote for a real part number is matched, and syncing writes it to valuemize", async () => {
  const { quotePdf, pdfText, forAgent } = await import("../src/lib/pdf");
  const { rulesDetect } = await import("../src/lib/agent/rules");
  const { db } = await import("../src/lib/store");
  const { syncQuote } = await import("../src/lib/quotes");

  const pdf = await quotePdf({ supplierName: "Zuerich Technik AG", partNumber: "PN200102", partName: "Milk pump controller PCB", unitPrice: 13.81, leadTimeWeeks: 9, annualVolume: 1000, reference: "Q-7" });
  const mail = { id: "m1", receivedAt: "", from: "a@b.example", fromName: "Zuerich Technik AG", subject: "RE: RFQ", body: "Quotation attached.", processed: false,
    attachments: [{ filename: "q.pdf", contentType: "application/pdf", size: pdf.byteLength, text: await pdfText(pdf) }] };
  const detected = rulesDetect(forAgent(mail), await db.all("materials"), await db.all("parts"));
  assert.deepEqual(detected.offer, { partId: "vmz-n3", unitPrice: 13.81, leadTimeWeeks: 9 });

  await db.put("offers", { id: "off-1", createdAt: "", partId: "vmz-n3", supplierId: null, supplierName: "Zuerich Technik AG", unitPrice: 13.81, leadTimeWeeks: 9, mailId: "m1", status: "pending" });
  await syncQuote("off-1");
  const set = calls.filter((c) => c.name === "set-node-cost");
  assert.equal(set.length, 1);
  assert.deepEqual(
    [set[0].args.projectId, set[0].args.nodeId, set[0].args.calculationType, set[0].args.method, set[0].args.makeOrBuy, set[0].args.calculationId],
    [5, 3, "ActualCost", "DetailedQuote", "BUY", undefined],
  );
  assert.deepEqual((set[0].args.buy as { supplierId: string }).supplierId, "ZUERICH_TECHNIK_AG", "an existing valuemize supplier is reused");
  assert.ok(calls.some((c) => c.name === "calculate-project" && c.args.projectId === 5));
  assert.equal((await db.get("parts", "vmz-n3"))?.status, "active");

  // a second, cheaper quote from a supplier valuemize does not know yet
  await db.put("offers", { id: "off-2", createdAt: "", partId: "vmz-n3", supplierId: null, supplierName: "Nordic Boards Oy", unitPrice: 12.9, leadTimeWeeks: 7, mailId: "m2", status: "pending" });
  await syncQuote("off-2");
  const set2 = calls.filter((c) => c.name === "set-node-cost")[1];
  assert.equal(set2.args.calculationId, 900, "the same cost calculation is updated");
  assert.ok(calls.some((c) => c.name === "create-supplier" && c.args.id === "NORDIC_BOARDS_OY"));
});

test("the project filter also hides parts loaded from other projects before it was set", async () => {
  const { inScope, variantInScope } = await import("../src/lib/scope");
  const part = { vmz: { projectId: 5, nodeId: 2, variantIds: null } };
  process.env.VALUEMIZE_PROJECT_IDS = "6";
  assert.equal(inScope(part, true), false);
  assert.equal(variantInScope({ variantId: "vmz-v10", productId: "vmz-p5" }, true), false);
  assert.equal(variantInScope({ variantId: "vmz-v12", productId: "vmz-p6" }, true), true);
  delete process.env.VALUEMIZE_PROJECT_IDS;
  assert.equal(inScope(part, true), true);
  assert.equal(inScope(part, false), false, "demo mode never shows valuemize parts");
});
