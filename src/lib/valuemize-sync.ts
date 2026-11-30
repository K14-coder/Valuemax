import "server-only";
import { db, kv, nowIso } from "./store";
import type { Part, Product, Variant } from "./types";
import { callValuemize, valuemizeConnected } from "./valuemize-mcp";

// Bridge between the real valuemize (MCP) and the agent.
//
// In valuemize, products are projects with variants and a BOM tree. A part (a MATERIAL leaf that
// is bought, or not decided yet) that has no cost in its variants is a "new part": engineering
// added it, purchasing has not priced it. loadFromValuemize() mirrors those parts (and the variants they belong to) into the
// agent's store, so the pricing agent, the quote matching and the pages work on them like on any
// other part. Syncing a quote writes it back as a BUY "DetailedQuote" cost and recalculates the
// project (writeQuoteToValuemize).

const LAST_LOAD = "valuemize-last-load";
/** Planning assumption for RFQs: annual units per variant (valuemize holds no sales volumes). */
const ANNUAL_UNITS = Number(process.env.VALUEMIZE_ANNUAL_UNITS) || 1000;
/** Optional: only these valuemize project ids are watched (comma-separated); default all. */
const PROJECT_IDS = (process.env.VALUEMIZE_PROJECT_IDS ?? "").split(/[,\s]+/).filter(Boolean).map(Number).filter(Number.isFinite);

type VmzProject = { id: number; name: string; currencyCode: string };
type VmzVariant = { id: number; name: string; description?: string; mainFactoryId?: string };
type VmzCost = { variantId: number; totalCostsBottomUp?: string | null; totalCosts?: string | null };
type VmzNode = {
  id: number;
  name: string;
  partNumber: string | null;
  type: string;
  makeOrBuy: "MAKE" | "BUY" | null;
  quantity: string;
  totalQuantity: string;
  quantityUnit: string;
  totalTargetCosts: string | null;
  isActive: boolean;
  variantIds?: number[] | null;
  costs?: VmzCost[];
  children?: VmzNode[];
};

export type LoadResult = { at: string; projects: number; parts: number; newParts: number; error?: string | null };

export async function lastValuemizeLoad() {
  return kv.get<LoadResult>(LAST_LOAD);
}

// rough purchasing category from the part name, so the rule-based fallback can pick suppliers
function commodityFor(name: string) {
  const n = name.toLowerCase();
  if (/pcb|sensor|board|electronic|display|controller|control unit|ecu|led|module|chip|wifi|bluetooth/.test(n)) return "electronics";
  if (/plastic|abs|pp\b|pa6|polymer|silicone|rubber|seal|tub(e|ing)/.test(n)) return "plastics";
  if (/steel|sheet|panel|housing|bracket|frame|chassis/.test(n)) return "sheet metal";
  if (/alu/.test(n)) return "aluminium enclosures";
  if (/cable|wiring|harness|copper/.test(n)) return "cabling";
  if (/valve/.test(n)) return "valves";
  if (/pump|motor|fan/.test(n)) return "fans";
  return "standard parts";
}

const num = (s: string | null | undefined) => (s == null ? 0 : Number(s) || 0);

/** Mirror valuemize's unpriced purchased parts (and their variants) into the agent's store. */
export async function loadFromValuemize(): Promise<LoadResult> {
  const projects = (await callValuemize<VmzProject[]>("list-projects")).filter((p) => !PROJECT_IDS.length || PROJECT_IDS.includes(p.id));
  const [existingParts, existingVariants] = await Promise.all([db.all("parts"), db.all("variants")]);
  const localPart = new Map(existingParts.map((p) => [p.id, p]));
  const products: Product[] = [];
  const variants: Variant[] = [];
  const parts: Part[] = [];
  let partCount = 0;

  for (const project of projects) {
    const [{ variants: vs }, bom] = await Promise.all([
      callValuemize<{ variants: VmzVariant[] }>("list-variants", { projectId: project.id }),
      callValuemize<VmzNode>("get-bom", { projectId: project.id }),
    ]);
    const allVariantIds = vs.map((v) => v.id);
    const newByVariant = new Map<number, { partId: string; qty: number }[]>();

    const walk = (n: VmzNode) => {
      const leaf = !n.children?.length;
      // a purchased part, or a part engineering just added (no make/buy decision and no cost yet)
      const candidate = n.type === "MATERIAL" && (n.makeOrBuy === "BUY" || n.makeOrBuy == null);
      if (leaf && candidate && n.isActive !== false && n.partNumber) {
        partCount++;
        const inVariants = n.variantIds == null ? allVariantIds : n.variantIds;
        if (inVariants.length) {
          const costs = (n.costs ?? []).filter((c) => inVariants.includes(c.variantId));
          const priced = costs.some((c) => num(c.totalCostsBottomUp) > 0 || num(c.totalCosts) > 0);
          const id = `vmz-n${n.id}`;
          const known = localPart.get(id);
          if (!priced || known) {
            // keep what the agent already knows (e.g. a synced quote); update the master data
            const status: Part["status"] = priced ? "active" : known?.status === "active" ? "active" : "new";
            parts.push({
              ...(known ?? {}),
              id,
              partNumber: n.partNumber,
              name: n.name,
              supplierId: known?.supplierId ?? "",
              price: known && known.price > 0 ? known.price : num(n.totalTargetCosts),
              priceType: known?.priceType ?? "target",
              status,
              newPart: true,
              abcClass: known?.abcClass ?? "C",
              critical: known?.critical ?? false,
              commodity: known?.commodity ?? commodityFor(n.name),
              materials: [],
              lastReviewed: known?.lastReviewed ?? null,
              vmz: { projectId: project.id, nodeId: n.id, variantIds: n.variantIds ?? null, calculationId: known?.vmz?.calculationId ?? null },
            });
            for (const vid of inVariants) newByVariant.set(vid, [...(newByVariant.get(vid) ?? []), { partId: id, qty: num(n.totalQuantity) || 1 }]);
          }
        }
      }
      for (const c of n.children ?? []) walk(c);
    };
    walk(bom);

    if (!newByVariant.size) continue;
    const productId = `vmz-p${project.id}`;
    products.push({ id: productId, name: project.name, description: `valuemize project ${project.id}`, variantIds: [...newByVariant.keys()].map((v) => `vmz-v${v}`), source: "valuemize" });
    for (const v of vs) {
      const bomLines = newByVariant.get(v.id);
      if (!bomLines) continue;
      const prev = existingVariants.find((x) => x.id === `vmz-v${v.id}`);
      variants.push({
        id: `vmz-v${v.id}`,
        productId,
        name: v.name, // the product (project) name is shown next to it
        status: "planned", // not counted in cost impacts of price signals
        salesPrice: 0,
        annualUnits: prev?.annualUnits ?? ANNUAL_UNITS,
        labourCost: 0,
        overheadPct: 0,
        bom: bomLines,
        source: "valuemize",
      });
    }
  }

  if (products.length) await db.put("products", ...products);
  if (variants.length) await db.put("variants", ...variants);
  if (parts.length) await db.put("parts", ...parts);
  const result: LoadResult = { at: nowIso(), projects: projects.length, parts: partCount, newParts: parts.filter((p) => p.status === "new").length, error: null };
  await kv.set(LAST_LOAD, result);
  return result;
}

/** Load when connected and the last load is older than `maxAgeMs`. Never throws. */
export async function refreshFromValuemize(maxAgeMs = 10 * 60_000): Promise<LoadResult | null> {
  if (!(await valuemizeConnected())) return null;
  const last = await lastValuemizeLoad();
  if (last && !last.error && Date.now() - Date.parse(last.at) < maxAgeMs) return last;
  try {
    return await loadFromValuemize();
  } catch (e) {
    const failed: LoadResult = { at: nowIso(), projects: last?.projects ?? 0, parts: last?.parts ?? 0, newParts: last?.newParts ?? 0, error: e instanceof Error ? e.message : String(e) };
    await kv.set(LAST_LOAD, failed);
    return failed;
  }
}

/** valuemize supplier ids are codes such as "ZUERICH_TECHNIK_AG" (at most 20 characters). */
const supplierCode = (name: string) =>
  name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 20);

async function valuemizeSupplierId(name: string, country?: string | null): Promise<string> {
  const found = await callValuemize<{ id: string; name: string }[]>("list-suppliers", { search: name.slice(0, 40) });
  const exact = found.find((s) => s.name.trim().toLowerCase() === name.trim().toLowerCase());
  if (exact) return exact.id;
  const id = supplierCode(name);
  const same = found.find((s) => s.id === id);
  if (same) return same.id;
  await callValuemize("create-supplier", { id, name, ...(country && /^[A-Z]{2}$/.test(country) ? { countryOfOriginId: country } : {}) });
  return id;
}

const OUR_TAG = "(Valuemize Agent Studio)";
type NodeCosts = { calculations?: { id: number; type: string; description?: string | null }[] };

/** The cost calculation this app wrote on a node earlier, if any. */
async function ourCalculationId(projectId: number, nodeId: number): Promise<number | null> {
  const r = await callValuemize<NodeCosts>("get-node-costs", { projectId, nodeId });
  return r.calculations?.find((c) => c.type === "ActualCost" && c.description?.endsWith(OUR_TAG))?.id ?? null;
}

/**
 * Write a supplier quote to valuemize: a BUY cost with method DetailedQuote (one price tier at
 * order quantity 1, lot size = planned annual volume) on the part's BOM node, then a
 * recalculation of the project. A later, better quote updates the same cost calculation.
 */
export async function writeQuoteToValuemize(part: Part, quote: { supplierName: string; supplierId: string | null; unitPrice: number }) {
  if (!part.vmz) throw new Error(`${part.partNumber} is not a valuemize part.`);
  const { projectId, nodeId } = part.vmz;
  const local = quote.supplierId ? await db.get("suppliers", quote.supplierId) : null;
  const supplierId = await valuemizeSupplierId(quote.supplierName, local?.country);
  const annualVolume = (await db.all("variants"))
    .filter((v) => v.bom.some((l) => l.partId === part.id))
    .reduce((s, v) => s + v.annualUnits * (v.bom.find((l) => l.partId === part.id)?.qty ?? 1), 0);
  const existing = await ourCalculationId(projectId, nodeId);
  await callValuemize("set-node-cost", {
    projectId,
    nodeId,
    ...(existing ? { calculationId: existing } : {}),
    calculationType: "ActualCost",
    makeOrBuy: "BUY",
    method: "DetailedQuote",
    currencyCode: "EUR",
    description: `Quote from ${quote.supplierName} ${OUR_TAG}`,
    isActive: true,
    buy: {
      supplierId,
      ...(annualVolume ? { lotSize: Math.round(annualVolume) } : {}),
      orderQuantityPrices: [{ orderQuantity: 1, price: Math.round(quote.unitPrice * 10000) / 10000 }],
    },
  });
  await callValuemize("calculate-project", { projectId });
  return { supplierId, calculationId: existing ?? (await ourCalculationId(projectId, nodeId)) };
}
