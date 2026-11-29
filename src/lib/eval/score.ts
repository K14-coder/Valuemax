import type { DetectResult } from "../agent/schemas";
import type { EvalCase } from "./detect-set";

// Scores one Detect result against its label.
// caught: a price signal was flagged with at least one change or an offer.
// exact: the same targets with the same relative change (±0.15 percentage points), or the same
// offered part and unit price (±1 cent).
// falsePositive: a mail without a price signal was flagged as relevant.

export type CaseScore = { id: string; signal: boolean; caught: boolean; exact: boolean; falsePositive: boolean; got: string };

const targetId = (c: DetectResult["changes"][number]) => (c.target.kind === "part" ? c.target.partId : c.target.materialId);

export function scoreCase(c: EvalCase, r: DetectResult): CaseScore {
  const flagged = r.relevant && (r.changes.length > 0 || !!r.offer);
  const got = r.offer
    ? `offer ${r.offer.partId} ${r.offer.unitPrice}`
    : r.changes.map((x) => `${targetId(x)} ${(x.changePct * 100).toFixed(2)} %`).join(", ") || (r.relevant ? "relevant, no change" : "irrelevant");
  if (!c.expected.signal) return { id: c.id, signal: false, caught: false, exact: !flagged, falsePositive: flagged, got };

  let exact = false;
  if (c.expected.offer) {
    exact = !!r.offer && r.offer.partId === c.expected.offer.partId && Math.abs(r.offer.unitPrice - c.expected.offer.unitPrice) < 0.011;
  } else if (c.expected.changes) {
    const want = new Map(c.expected.changes.map((x) => [x.targetId, x.changePct]));
    exact =
      r.changes.length === want.size &&
      r.changes.every((x) => want.has(targetId(x)) && Math.abs(x.changePct - want.get(targetId(x))!) < 0.0015);
  }
  return { id: c.id, signal: true, caught: flagged, exact: flagged && exact, falsePositive: false, got };
}

export function summarise(scores: CaseScore[]) {
  const signals = scores.filter((s) => s.signal);
  const others = scores.filter((s) => !s.signal);
  const pct = (n: number, d: number) => (d ? Math.round((1000 * n) / d) / 10 : 0);
  const caught = signals.filter((s) => s.caught).length;
  const exact = signals.filter((s) => s.exact).length;
  const fp = others.filter((s) => s.falsePositive).length;
  return {
    mails: scores.length,
    signals: signals.length,
    caught,
    caughtPct: pct(caught, signals.length),
    rightPartAndChange: exact,
    rightPartAndChangePct: pct(exact, signals.length),
    otherMails: others.length,
    falsePositives: fp,
    correctlyIgnoredPct: pct(others.length - fp, others.length),
  };
}
