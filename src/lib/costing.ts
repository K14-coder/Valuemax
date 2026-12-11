// Pure cost engine: the "calculation logic" behind the offline demo data.
// No I/O here so it can be unit-tested and reused by the agent and the MCP server.

import type { DetectedChange, Material, Part, Variant } from "./types";

export type CostWorld = {
  materials: Map<string, Material>;
  parts: Map<string, Part>;
  variants: Variant[];
};

export type Overrides = {
  materialPct: Map<string, number>; // materialId -> relative change
  partPct: Map<string, number>; // partId -> relative change (direct price notice)
};

export const noOverrides = (): Overrides => ({ materialPct: new Map(), partPct: new Map() });

export function overridesFrom(changes: DetectedChange[]): Overrides {
  const o = noOverrides();
  for (const c of changes) {
    if (c.target.kind === "material") o.materialPct.set(c.target.materialId, c.changePct);
    else o.partPct.set(c.target.partId, c.changePct);
  }
  return o;
}

/**
 * Price of a part under a scenario. A direct part price change wins; otherwise
 * material price moves are passed through on the part's material content
 * (only the material share of the price moves, conversion cost stays).
 */
export function partPrice(part: Part, w: CostWorld, o: Overrides): number {
  const direct = o.partPct.get(part.id);
  if (direct !== undefined) return part.price * (1 + direct);
  let p = part.price;
  for (const mc of part.materials) {
    const pct = o.materialPct.get(mc.materialId);
    const mat = w.materials.get(mc.materialId);
    if (pct !== undefined && mat) p += mc.qty * mat.pricePerUnit * pct;
  }
  return p;
}

export type VariantCost = {
  variantId: string;
  name: string;
  productId: string;
  annualUnits: number;
  salesPrice: number;
  partsCost: number;
  labourCost: number;
  overhead: number;
  unitCost: number;
  margin: number;
  marginPct: number;
};

export function variantCost(v: Variant, w: CostWorld, o: Overrides = noOverrides()): VariantCost {
  let partsCost = 0;
  for (const line of v.bom) {
    const part = w.parts.get(line.partId);
    if (part) partsCost += line.qty * partPrice(part, w, o);
  }
  const overhead = partsCost * v.overheadPct;
  const unitCost = partsCost + v.labourCost + overhead;
  const margin = v.salesPrice - unitCost;
  return {
    variantId: v.id,
    name: v.name,
    productId: v.productId,
    annualUnits: v.annualUnits,
    salesPrice: v.salesPrice,
    partsCost,
    labourCost: v.labourCost,
    overhead,
    unitCost,
    margin,
    marginPct: margin / v.salesPrice,
  };
}

/** Which parts are touched by a set of detected changes. */
export function affectedPartIds(changes: DetectedChange[], w: CostWorld): string[] {
  const ids = new Set<string>();
  const mats = new Set(changes.flatMap((c) => (c.target.kind === "material" ? [c.target.materialId] : [])));
  for (const c of changes) if (c.target.kind === "part") ids.add(c.target.partId);
  for (const p of w.parts.values()) if (p.materials.some((m) => mats.has(m.materialId))) ids.add(p.id);
  return [...ids];
}

/** Annual purchased volume (pieces) per part across all variants. */
export function annualPartVolume(w: CostWorld): Map<string, number> {
  const vol = new Map<string, number>();
  for (const v of w.variants)
    for (const l of v.bom) vol.set(l.partId, (vol.get(l.partId) ?? 0) + l.qty * v.annualUnits);
  return vol;
}

export type PartImpact = {
  partId: string;
  partNumber: string;
  name: string;
  abcClass: Part["abcClass"];
  critical: boolean;
  supplierId: string;
  oldPrice: number;
  newPrice: number;
  changePct: number;
  annualVolume: number;
  annualImpact: number;
};

export type VariantImpact = {
  variantId: string;
  name: string;
  productId: string;
  annualUnits: number;
  salesPrice: number;
  before: VariantCost;
  after: VariantCost;
  deltaPerUnit: number;
  deltaPerYear: number;
  marginPctBefore: number;
  marginPctAfter: number;
};

export type Assessment = {
  parts: PartImpact[];
  variants: VariantImpact[];
  totalAnnualImpact: number;
};

export function assess(changes: DetectedChange[], w: CostWorld): Assessment {
  const o = overridesFrom(changes);
  // volumes from variants in series production only (planned variants don't count yet)
  const vol = annualPartVolume({ ...w, variants: w.variants.filter((v) => v.status !== "planned") });
  const parts: PartImpact[] = affectedPartIds(changes, w)
    .map((id) => w.parts.get(id)!)
    .filter(Boolean)
    .map((p) => {
      const newPrice = partPrice(p, w, o);
      const annualVolume = vol.get(p.id) ?? 0;
      return {
        partId: p.id,
        partNumber: p.partNumber,
        name: p.name,
        abcClass: p.abcClass,
        critical: p.critical,
        supplierId: p.supplierId,
        oldPrice: p.price,
        newPrice,
        changePct: p.price ? newPrice / p.price - 1 : 0,
        annualVolume,
        annualImpact: (newPrice - p.price) * annualVolume,
      };
    })
    .filter((p) => Math.abs(p.newPrice - p.oldPrice) > 0.005)
    .sort((a, b) => Math.abs(b.annualImpact) - Math.abs(a.annualImpact));

  const touched = new Set(parts.map((p) => p.partId));
  const variants: VariantImpact[] = w.variants
    // planned variants are not in series production yet, so price signals don't hit them
    .filter((v) => v.status !== "planned" && v.bom.some((l) => touched.has(l.partId)))
    .map((v) => {
      const before = variantCost(v, w);
      const after = variantCost(v, w, o);
      const deltaPerUnit = after.unitCost - before.unitCost;
      return {
        variantId: v.id,
        name: v.name,
        productId: v.productId,
        annualUnits: v.annualUnits,
        salesPrice: v.salesPrice,
        before,
        after,
        deltaPerUnit,
        deltaPerYear: deltaPerUnit * v.annualUnits,
        marginPctBefore: before.marginPct,
        marginPctAfter: after.marginPct,
      };
    });

  return {
    parts,
    variants,
    totalAnnualImpact: variants.reduce((s, v) => s + v.deltaPerYear, 0),
  };
}

export const eur = (n: number, digits = 0) =>
  new Intl.NumberFormat("en-IE", { style: "currency", currency: "EUR", maximumFractionDigits: digits, minimumFractionDigits: digits }).format(n);

export const pct = (n: number, digits = 1) => `${n >= 0 ? "+" : ""}${(n * 100).toFixed(digits)} %`;
