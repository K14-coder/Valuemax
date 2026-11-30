// Deterministic fallback for every agent step. Used when no ANTHROPIC_API_KEY is
// configured, so the whole workflow can be demonstrated (and tested) offline.

import type { Assessment, VariantImpact } from "../costing";
import { eur, pct } from "../costing";
import type { DetectedChange, InboxMail, Material, Part, Supplier } from "../types";
import type { DecideResult, DetectResult, EnquiryDraft } from "./schemas";

const PCT_RE = /([+\-−]?\s?\d+(?:[.,]\d+)?)\s?%/;
const NEG_WORDS = /\b(fall|falls|fell|falling|decrease[sd]?|down|lower|reduc\w*|soften\w*|weaken\w*|drop\w*|cheaper)\b/i;
const POS_WORDS = /\b(increase[sd]?|rise[sn]?|rising|up|higher|surcharge|rall\w*)\b/i;

function signedPct(line: string): number | null {
  const m = line.match(PCT_RE);
  if (!m) return null;
  const raw = m[1].replace(/\s/g, "").replace("−", "-").replace(",", ".");
  let v = parseFloat(raw);
  if (Number.isNaN(v)) return null;
  if (!raw.startsWith("+") && !raw.startsWith("-") && NEG_WORDS.test(line) && !POS_WORDS.test(line)) v = -Math.abs(v);
  return v / 100;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A regex that finds any known part number (longest first, so "PN1000051" is not read as "PN100005"). */
function partNumberRe(parts: Part[]) {
  const nums = [...new Set(parts.map((p) => p.partNumber).filter(Boolean))].sort((a, b) => b.length - a.length);
  return nums.length ? new RegExp(`(?<![A-Za-z0-9])(?:${nums.map(escapeRe).join("|")})(?![A-Za-z0-9])`, "i") : /VM-\d{4}/i;
}

export function rulesDetect(mail: InboxMail, materials: Material[], parts: Part[]): DetectResult {
  const text = `${mail.subject}\n${mail.body}`;
  const lines = text.split(/\n/);
  const byNumber = new Map(parts.map((p) => [p.partNumber.toLowerCase(), p]));
  const numRe = partNumberRe(parts);

  // Supplier offer in reply to an enquiry (format of simulated replies and typical quotes)
  const priceMatch = text.match(/unit price[^\d]{0,20}([\d.,]+)/i);
  const partMatch = text.match(numRe);
  if (priceMatch && partMatch) {
    const part = byNumber.get(partMatch[0].toLowerCase());
    const unitPrice = parseFloat(priceMatch[1].replace(/,/g, ""));
    const lead = text.match(/lead time[^\d]{0,20}(\d+)\s*weeks?/i);
    if (part && Number.isFinite(unitPrice) && unitPrice > 0) {
      return {
        relevant: true,
        kind: "supplier_offer",
        summary: `${mail.fromName} offers ${part.partNumber} ${part.name} at ${eur(unitPrice, 2)} per piece${lead ? `, lead time ${lead[1]} weeks` : ""}.`,
        changes: [],
        offer: { partId: part.id, unitPrice, leadTimeWeeks: lead ? parseInt(lead[1]) : null },
      };
    }
  }

  const partChanges: DetectedChange[] = [];
  const matChanges: DetectedChange[] = [];
  for (const line of lines) {
    const p = signedPct(line);
    if (p === null || p === 0) continue;
    const num = line.match(numRe);
    if (num) {
      const part = byNumber.get(num[0].toLowerCase());
      if (part) {
        partChanges.push({ target: { kind: "part", partId: part.id }, label: `${part.partNumber} ${part.name}`, changePct: p, evidence: line.trim() });
        continue;
      }
    }
    for (const m of materials) {
      const hit = m.aliases.some((a) => new RegExp(`\\b${a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(line));
      if (hit && !matChanges.some((c) => c.target.kind === "material" && c.target.materialId === m.id)) {
        matChanges.push({ target: { kind: "material", materialId: m.id }, label: m.name, changePct: p, evidence: line.trim() });
        break;
      }
    }
  }
  // A supplier notice naming concrete part numbers is more specific than the
  // market context it quotes, so it wins over material-level lines.
  const changes = partChanges.length ? partChanges : matChanges;
  const kind: InboxMail["kind"] = !changes.length
    ? "irrelevant"
    : partChanges.length
      ? "price_notice"
      : "market_news";
  return {
    relevant: changes.length > 0,
    kind,
    summary: changes.length
      ? `${changes.length} price signal(s): ${changes.map((c) => `${c.label} ${pct(c.changePct)}`).join(", ")}.`
      : "No cost-relevant price signal found.",
    changes,
    offer: null,
  };
}

export function rulesDecide(a: Assessment, partById: Map<string, Part>): DecideResult {
  const recs: DecideResult["recommendations"] = [];
  const byProduct = new Map<string, VariantImpact[]>();
  for (const v of a.variants) byProduct.set(v.productId, [...(byProduct.get(v.productId) ?? []), v]);

  for (const [productId, vs] of byProduct) {
    const best = [...vs].sort((x, y) => y.after.marginPct - x.after.marginPct)[0];
    for (const v of vs) {
      if (Math.abs(v.deltaPerYear) < 1000) continue;
      if (v.deltaPerYear < 0) continue; // cost decreases handled as renegotiation below
      if (v.after.margin < 0) {
        recs.push({
          productId, variantId: v.variantId, type: "discontinue",
          title: `Review or discontinue ${v.name}`,
          reasoning: `After the price changes the unit cost (${eur(v.after.unitCost)}) exceeds the sales price (${eur(v.salesPrice)}). Each unit sold loses ${eur(-v.after.margin)}.`,
          costImpactPerYear: Math.round(-v.after.margin * v.annualUnits),
        });
        continue;
      }
      // ignore margin moves below 0.3 points unless the money is significant
      if (v.marginPctBefore - v.marginPctAfter < 0.003 && v.deltaPerYear < 20000) continue;
      const increase = Math.ceil(v.deltaPerUnit / 10) * 10;
      recs.push({
        productId, variantId: v.variantId, type: "raise_price",
        title: `Raise price of ${v.name} by ${eur(increase)}`,
        reasoning: `Unit cost rises by ${eur(v.deltaPerUnit, 2)}; margin falls from ${(v.marginPctBefore * 100).toFixed(1)} % to ${(v.marginPctAfter * 100).toFixed(1)} %. A ${eur(increase)} price increase (${pct(increase / v.salesPrice)}) restores the previous margin.`,
        costImpactPerYear: Math.round(v.deltaPerYear),
      });
      // Only steer volume when the change pushes this variant's margin below 15 %
      // and a sister variant still earns clearly more.
      if (best && best.variantId !== v.variantId && v.after.marginPct < 0.15 && best.after.marginPct - v.after.marginPct > 0.04) {
        const shifted = Math.round(v.annualUnits * 0.1);
        const gain = shifted * (best.after.margin - v.after.margin);
        if (gain > 0)
          recs.push({
            productId, variantId: v.variantId, type: "switch_variant",
            title: `Steer customers from ${v.name} to ${best.name}`,
            reasoning: `${best.name} keeps a ${(best.after.marginPct * 100).toFixed(1)} % margin after the change versus ${(v.after.marginPct * 100).toFixed(1)} % for ${v.name}. Shifting 10 % of volume (${shifted} units) earns ${eur(best.after.margin - v.after.margin)} more per unit.`,
            costImpactPerYear: Math.round(gain),
          });
      }
    }
  }

  const decreases = a.parts.filter((p) => p.annualImpact < -1000);
  if (decreases.length) {
    const saving = -decreases.reduce((s, p) => s + p.annualImpact, 0);
    const first = a.variants.find((v) => v.deltaPerYear < 0) ?? a.variants[0];
    recs.push({
      productId: first?.productId ?? "",
      variantId: null,
      type: "renegotiate",
      title: `Ask suppliers to pass on falling prices (${decreases.length} parts)`,
      reasoning: `Market prices fell for ${decreases.map((p) => p.partNumber).join(", ")}. Passing the decrease on would save ${eur(saving)} per year.`,
      costImpactPerYear: Math.round(saving),
    });
  }

  const critical = a.parts
    .filter((p) => p.changePct > 0 && (p.critical || (p.abcClass === "A" && p.changePct >= 0.03) || p.annualImpact > 25000))
    .slice(0, 2)
    .map((p) => ({
      partId: p.partId,
      reason: `${partById.get(p.partId)?.critical ? "Critical part" : `${p.abcClass}-part`} with ${pct(p.changePct)} price change, ${eur(p.annualImpact)} per year.`,
    }));

  return {
    summary: `Annual cost impact ${eur(a.totalAnnualImpact)} across ${a.variants.length} variant(s). ${critical.length ? `Quotes needed for ${critical.length} part(s).` : "No part needs new quotes."}`,
    recommendations: recs,
    criticalParts: critical,
  };
}

export function rulesEnquiries(part: Part, current: Supplier, alternatives: Supplier[], annualVolume: number, changePct: number): EnquiryDraft[] {
  const drafts: EnquiryDraft[] = [
    {
      supplierId: current.id,
      supplierName: current.name,
      email: current.email,
      newSupplier: false,
      subject: `${part.partNumber} ${part.name} – request to review announced price change`,
      body: `Dear ${current.name} team,

thank you for your recent information regarding ${part.partNumber} (${part.name}). The announced change of ${pct(changePct)} has a material impact on our product costs.

Our expected demand for 2027 is approximately ${annualVolume.toLocaleString("en")} pieces. Could you please send us an updated offer stating:
- unit price at this volume,
- price validity and any index clause,
- lead time.

We are open to discussing a longer volume commitment in exchange for price stability.

Kind regards
Cost Management`,
      reasoning: `Current supplier; renegotiate before accepting ${pct(changePct)} on ${annualVolume} pcs/year.`,
    },
  ];
  for (const alt of alternatives.slice(0, 1))
    drafts.push({
      supplierId: alt.id,
      supplierName: alt.name,
      email: alt.email,
      newSupplier: !alt.existing,
      subject: `Request for quotation: ${part.name} (${part.partNumber})`,
      body: `Dear ${alt.name} team,

we are looking for an additional source for the following part:

Part: ${part.partNumber} – ${part.name}
Annual volume: approx. ${annualVolume.toLocaleString("en")} pieces
Start of delivery: Q2 2027

Could you please send us your quotation including unit price, tooling cost (if any) and lead time? Drawings and specifications are available on request under NDA.

Kind regards
Cost Management`,
      reasoning: `Alternative source to create competition for ${part.partNumber}.`,
    });
  return drafts;
}

export function rulesFollowUp(partName: string, current: number, offers: { supplierName: string; unitPrice: number; leadTimeWeeks: number | null }[], annualVolume: number) {
  const sorted = [...offers].sort((a, b) => a.unitPrice - b.unitPrice);
  const best = sorted[0];
  const saving = best ? (current - best.unitPrice) * annualVolume : 0;
  return {
    summary: best
      ? `${offers.length} offer(s) for ${partName}. Best: ${best.supplierName} at ${eur(best.unitPrice, 2)} (current ${eur(current, 2)})${best.leadTimeWeeks ? `, ${best.leadTimeWeeks} weeks lead time` : ""}. ${saving > 0 ? `Switching or matching saves ${eur(saving)} per year.` : "No offer beats the current price."}`
      : "No offers yet.",
    saving,
    best,
  };
}

/** Pricing agent fallback: requests for quotation for a new part to known suppliers of its commodity. */
export function rulesRfqs(part: Part, suppliers: Supplier[], annualVolume: number, usedIn: string[]): EnquiryDraft[] {
  return suppliers
    .filter((s) => s.commodities.includes(part.commodity))
    .sort((a, b) => Number(b.existing) - Number(a.existing))
    .slice(0, 3)
    .map((s) => ({
      supplierId: s.id,
      supplierName: s.name,
      email: s.email,
      newSupplier: !s.existing,
      subject: `Request for quotation: ${part.partNumber} ${part.name}`,
      body: `Dear ${s.name} team,

we are preparing a new product variant (${usedIn.join(", ")}) and are looking for a supplier for the following part:

Part: ${part.partNumber} – ${part.name}
Annual volume: approx. ${annualVolume.toLocaleString("en")} pieces
Start of delivery: Q2 2027

Could you please send us your quotation, quoting the part number, with:
- unit price at this volume,
- price validity and minimum order quantity,
- lead time.

Drawings and specifications are available on request under NDA.

Kind regards
Cost Management`,
      reasoning: `${s.existing ? "Existing supplier" : "Supplier candidate"} for ${part.commodity}.`,
    }));
}
