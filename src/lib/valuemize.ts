import "server-only";
import { annualPartVolume, assess, type CostWorld, variantCost } from "./costing";
import { db, newId, nowIso } from "./store";
import type { CostChange, DetectedChange, Part, PriceType } from "./types";

// Service layer that plays the role of valuemize, the system of record.
// The MCP server (/api/mcp) and the agent both call these functions, so the
// agent sees exactly what an external MCP client would see.

export async function loadWorld(): Promise<CostWorld> {
  const [materials, parts, variants] = await Promise.all([db.all("materials"), db.all("parts"), db.all("variants")]);
  return {
    materials: new Map(materials.map((m) => [m.id, m])),
    parts: new Map(parts.map((p) => [p.id, p])),
    variants: variants.sort((a, b) => a.id.localeCompare(b.id)),
  };
}

export async function listProducts() {
  const [products, w] = await Promise.all([db.all("products"), loadWorld()]);
  return products
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((p) => ({
      ...p,
      variants: w.variants.filter((v) => v.productId === p.id).map((v) => variantCost(v, w)),
    }));
}

export async function getProduct(productId: string) {
  const [product, w, suppliers] = await Promise.all([db.get("products", productId), loadWorld(), db.all("suppliers")]);
  if (!product) return null;
  const sup = new Map(suppliers.map((s) => [s.id, s]));
  const variants = w.variants.filter((v) => v.productId === productId);
  return {
    product,
    variants: variants.map((v) => ({
      variant: v,
      cost: variantCost(v, w),
      bom: v.bom.map((l) => {
        const part = w.parts.get(l.partId)!;
        return { ...l, part, supplier: sup.get(part.supplierId) ?? null, lineCost: l.qty * part.price };
      }),
    })),
  };
}

export async function getBom(variantId: string) {
  const w = await loadWorld();
  const v = w.variants.find((x) => x.id === variantId);
  if (!v) return null;
  return {
    variant: { id: v.id, name: v.name, productId: v.productId },
    lines: v.bom.map((l) => {
      const p = w.parts.get(l.partId)!;
      return { partId: p.id, partNumber: p.partNumber, name: p.name, qty: l.qty, unitPrice: p.price, abcClass: p.abcClass, critical: p.critical, materials: p.materials };
    }),
  };
}

export async function searchParts(query?: string, materialId?: string) {
  const [w, suppliers] = await Promise.all([loadWorld(), db.all("suppliers")]);
  const sup = new Map(suppliers.map((s) => [s.id, s.name]));
  const vol = annualPartVolume(w);
  const q = query?.toLowerCase().trim();
  return [...w.parts.values()]
    .filter((p) => !q || p.name.toLowerCase().includes(q) || p.partNumber.toLowerCase().includes(q))
    .filter((p) => !materialId || p.materials.some((m) => m.materialId === materialId))
    .map((p) => ({
      partId: p.id,
      partNumber: p.partNumber,
      name: p.name,
      supplier: sup.get(p.supplierId) ?? p.supplierId,
      price: p.price,
      abcClass: p.abcClass,
      critical: p.critical,
      annualVolume: vol.get(p.id) ?? 0,
      annualSpend: (vol.get(p.id) ?? 0) * p.price,
      usedIn: w.variants.filter((v) => v.bom.some((l) => l.partId === p.id)).map((v) => v.name),
    }));
}

export async function getPart(partId: string) {
  const [w, suppliers, offers, changes] = await Promise.all([loadWorld(), db.all("suppliers"), db.all("offers"), db.all("costChanges")]);
  const p = w.parts.get(partId);
  if (!p) return null;
  return {
    part: p,
    supplier: suppliers.find((s) => s.id === p.supplierId) ?? null,
    annualVolume: annualPartVolume(w).get(p.id) ?? 0,
    usedIn: w.variants.filter((v) => v.bom.some((l) => l.partId === p.id)).map((v) => ({ id: v.id, name: v.name })),
    offers: offers.filter((o) => o.partId === partId),
    costHistory: changes.filter((c) => c.target.kind === "part" && c.target.partId === partId),
  };
}

export async function listMaterials() {
  return (await db.all("materials")).sort((a, b) => a.id.localeCompare(b.id));
}

export async function listSuppliers() {
  return (await db.all("suppliers")).sort((a, b) => a.name.localeCompare(b.name));
}

export async function recalculate(changes: DetectedChange[]) {
  return assess(changes, await loadWorld());
}

export async function recordCostChanges(changes: DetectedChange[], source: string, runId: string | null) {
  const w = await loadWorld();
  const records: CostChange[] = changes.map((c) => {
    const oldValue =
      c.target.kind === "material"
        ? (w.materials.get(c.target.materialId)?.pricePerUnit ?? 0)
        : (w.parts.get(c.target.partId)?.price ?? 0);
    return {
      id: newId("cc"),
      createdAt: nowIso(),
      runId,
      target: c.target,
      oldValue,
      newValue: oldValue * (1 + c.changePct),
      changePct: c.changePct,
      source,
      status: "scenario",
    };
  });
  if (records.length) await db.put("costChanges", ...records);
  return records;
}

/** Apply a scenario cost change to master data (cost manager action). */
export async function applyCostChange(id: string) {
  const cc = await db.get("costChanges", id);
  if (!cc || cc.status !== "scenario") return;
  if (cc.target.kind === "material") {
    const m = await db.get("materials", cc.target.materialId);
    if (m) {
      // pass the material move through to parts before updating the reference price
      const parts = await db.all("parts");
      const updated = parts
        .filter((p) => p.materials.some((x) => x.materialId === m.id))
        .map((p) => {
          const qty = p.materials.filter((x) => x.materialId === m.id).reduce((s, x) => s + x.qty, 0);
          return { ...p, price: Math.round((p.price + qty * (cc.newValue - m.pricePerUnit)) * 100) / 100 };
        });
      if (updated.length) await db.put("parts", ...updated);
      await db.put("materials", { ...m, pricePerUnit: Math.round(cc.newValue * 1000) / 1000 });
    }
  } else {
    const p = await db.get("parts", cc.target.partId);
    if (p) await db.put("parts", { ...p, price: Math.round(cc.newValue * 100) / 100 });
  }
  await db.put("costChanges", { ...cc, status: "applied" });
}

// --- Pricing of new parts (the MCP tools get_product_variants, get_parts_for_product_variant,
// update_part_variant_price) ---

/** get_product_variants: all product variants, with how many of their parts are new (not priced yet). */
export async function getProductVariants(productId?: string) {
  const [w, products] = await Promise.all([loadWorld(), db.all("products")]);
  const productName = new Map(products.map((p) => [p.id, p.name]));
  return w.variants
    .filter((v) => !productId || v.productId === productId)
    .map((v) => {
      const parts = v.bom.map((l) => w.parts.get(l.partId)).filter((p): p is Part => Boolean(p));
      return {
        variantId: v.id,
        name: v.name,
        productId: v.productId,
        productName: productName.get(v.productId) ?? v.productId,
        status: v.status ?? "active",
        annualUnits: v.annualUnits,
        partCount: parts.length,
        newPartCount: parts.filter((p) => p.status === "new").length,
      };
    });
}

/** get_parts_for_product_variant: the variant's parts with price, price type and sourcing status. */
export async function getPartsForProductVariant(variantId: string) {
  const [w, suppliers] = await Promise.all([loadWorld(), db.all("suppliers")]);
  const v = w.variants.find((x) => x.id === variantId);
  if (!v) return null;
  const sup = new Map(suppliers.map((s) => [s.id, s.name]));
  const vol = annualPartVolume(w);
  return {
    variant: { id: v.id, name: v.name, productId: v.productId, status: v.status ?? "active", annualUnits: v.annualUnits },
    parts: v.bom.map((l) => {
      const p = w.parts.get(l.partId)!;
      return {
        partId: p.id,
        partNumber: p.partNumber,
        name: p.name,
        qtyPerUnit: l.qty,
        price: p.price,
        priceType: p.priceType ?? "standard",
        status: p.status ?? "active",
        supplier: p.supplierId ? (sup.get(p.supplierId) ?? p.supplierId) : null,
        commodity: p.commodity,
        annualVolume: vol.get(p.id) ?? 0,
      };
    }),
  };
}

export const PRICE_TYPES: PriceType[] = ["quote", "target", "standard", "contract"];

/**
 * update_part_variant_price: set a part's price and price type in valuemize. A quote for a new
 * part also makes the quoting supplier the part's supplier and marks the part as priced.
 * The change is recorded in cost tracking as applied.
 */
export async function updatePartVariantPrice(args: {
  partId: string;
  price: number;
  priceType: PriceType;
  supplierId?: string | null;
  source?: string;
}) {
  if (!Number.isFinite(args.price) || args.price <= 0) throw new Error("price must be a positive number");
  if (!PRICE_TYPES.includes(args.priceType)) throw new Error(`priceType must be one of ${PRICE_TYPES.join(", ")}`);
  const p = await db.get("parts", args.partId);
  if (!p) throw new Error(`Part ${args.partId} not found`);
  const price = Math.round(args.price * 100) / 100;
  const updated: Part = {
    ...p,
    price,
    priceType: args.priceType,
    priceUpdatedAt: nowIso(),
    ...(p.status === "new" && args.priceType === "quote" ? { status: "active" as const } : {}),
    ...(!p.supplierId && args.supplierId ? { supplierId: args.supplierId } : {}),
  };
  await db.put("parts", updated);
  await db.put("costChanges", {
    id: newId("cc"),
    createdAt: nowIso(),
    runId: null,
    target: { kind: "part", partId: p.id },
    oldValue: p.price,
    newValue: price,
    changePct: p.price ? price / p.price - 1 : 0,
    source: args.source ?? `Price update (${args.priceType})`,
    status: "applied",
  });
  return { partId: p.id, partNumber: p.partNumber, oldPrice: p.price, newPrice: price, priceType: args.priceType, status: updated.status ?? "active" };
}

export async function catalogForPrompt() {
  const [materials, parts, suppliers] = await Promise.all([listMaterials(), db.all("parts"), db.all("suppliers")]);
  const sup = new Map(suppliers.map((s) => [s.id, s.name]));
  return {
    materials: materials.map((m) => ({ id: m.id, name: m.name, unit: m.unit, referencePrice: m.pricePerUnit, aliases: m.aliases })),
    parts: parts
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((p) => ({ id: p.id, partNumber: p.partNumber, name: p.name, supplier: sup.get(p.supplierId), price: p.price })),
    suppliers: suppliers.map((s) => ({ id: s.id, name: s.name, email: s.email })),
  };
}

/** Parts reviewed on or after this date (ISO day) count as manually reviewed within the last 12 months. */
export function reviewCutoff() {
  return new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10);
}
