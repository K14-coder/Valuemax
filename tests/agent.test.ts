import { test } from "node:test";
import assert from "node:assert/strict";
import { assess, type CostWorld, variantCost } from "../src/lib/costing";
import { rulesDecide, rulesDetect } from "../src/lib/agent/rules";
import * as seed from "../src/lib/seed";

const world = (): CostWorld => ({
  materials: new Map(seed.materials.map((m) => [m.id, m])),
  parts: new Map(seed.parts.map((p) => [p.id, p])),
  variants: seed.variants,
});
const mail = (id: string) => seed.inbox.find((m) => m.id === id)!;

test("seed variants have healthy baseline margins", () => {
  for (const v of seed.variants) {
    const c = variantCost(v, world());
    assert.ok(c.marginPct > 0.15 && c.marginPct < 0.35, `${v.name} margin ${c.marginPct}`);
  }
});

test("supplier price notice yields part-level increases", () => {
  const r = rulesDetect(mail("mail-001"), seed.materials, seed.parts);
  assert.equal(r.kind, "price_notice");
  assert.deepEqual(
    r.changes.map((c) => [c.target.kind === "part" && c.target.partId, c.changePct]),
    [["p-1090", 0.075], ["p-1020", 0.06], ["p-2040", 0.08]],
  );
});

test("'increase of 9 %' next to a part number is positive", () => {
  const r = rulesDetect(mail("mail-002"), seed.materials, seed.parts);
  const c = r.changes.find((x) => x.target.kind === "part" && x.target.partId === "p-1030");
  assert.equal(c?.changePct, 0.09);
});

test("market news maps to materials with correct signs", () => {
  const r = rulesDetect(mail("mail-003"), seed.materials, seed.parts);
  const byMat = Object.fromEntries(r.changes.map((c) => [c.target.kind === "material" ? c.target.materialId : "", c.changePct]));
  assert.equal(byMat["mat-cu"], 0.084);
  assert.equal(byMat["mat-st"], -0.025);
  assert.equal(byMat["mat-lfp"], -0.06);
});

test("newsletter invitation is irrelevant", () => {
  assert.equal(rulesDetect(mail("mail-004"), seed.materials, seed.parts).relevant, false);
});

test("supplier offer is recognised", () => {
  const r = rulesDetect(
    { id: "x", receivedAt: "", from: "a@b.example", fromName: "Cuprotec", subject: "RE: RFQ", body: "Part: VM-1090 – Copper piping kit\nUnit price: EUR 289.50 per piece\nLead time: 8 weeks", processed: false },
    seed.materials,
    seed.parts,
  );
  assert.deepEqual(r.offer, { partId: "p-1090", unitPrice: 289.5, leadTimeWeeks: 8 });
});

test("cost increase on a critical part leads to quotes and a price recommendation", () => {
  const w = world();
  const r = rulesDetect(mail("mail-002"), seed.materials, seed.parts);
  const a = assess(r.changes, w);
  assert.ok(a.totalAnnualImpact > 0);
  const d = rulesDecide(a, w.parts);
  assert.ok(d.criticalParts.some((c) => c.partId === "p-1030"));
  assert.ok(d.recommendations.some((x) => x.type === "raise_price"));
});
