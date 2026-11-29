import assert from "node:assert/strict";
import { test } from "node:test";
import { DETECT_SET } from "../src/lib/eval/detect-set";
import { scoreCase, summarise } from "../src/lib/eval/score";

const byId = (id: string) => DETECT_SET.find((c) => c.id === id)!;
const none = { relevant: false, kind: "irrelevant" as const, summary: "", changes: [], offer: null };

test("the test set is labelled consistently", () => {
  assert.equal(DETECT_SET.length, 30);
  assert.equal(new Set(DETECT_SET.map((c) => c.id)).size, 30);
  assert.equal(DETECT_SET.filter((c) => c.expected.signal).length, 18);
});

test("a price notice scores as caught and exact only with the right part and change", () => {
  const c = byId("s01");
  const right = { ...none, relevant: true, kind: "price_notice" as const, changes: [{ target: { kind: "part" as const, partId: "p-1020" }, label: "", changePct: 0.05, evidence: "" }] };
  assert.deepEqual([scoreCase(c, right).caught, scoreCase(c, right).exact], [true, true]);
  const wrongPct = { ...right, changes: [{ ...right.changes[0], changePct: 0.5 }] };
  assert.deepEqual([scoreCase(c, wrongPct).caught, scoreCase(c, wrongPct).exact], [true, false]);
  assert.equal(scoreCase(c, none).caught, false);
});

test("offers and false positives are scored", () => {
  const offer = { ...none, relevant: true, kind: "supplier_offer" as const, offer: { partId: "p-4001", unitPrice: 149.2, leadTimeWeeks: 15 } };
  assert.equal(scoreCase(byId("s17"), offer).exact, true);
  const fp = scoreCase(byId("n07"), { ...offer });
  assert.equal(fp.falsePositive, true);
  const s = summarise([scoreCase(byId("s17"), offer), fp, scoreCase(byId("n01"), none)]);
  assert.deepEqual([s.caughtPct, s.rightPartAndChangePct, s.falsePositives, s.correctlyIgnoredPct], [100, 100, 1, 50]);
});
