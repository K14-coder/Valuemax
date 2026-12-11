import { createMcpHandler } from "mcp-handler";
import { z } from "zod";
import {
  getBom,
  getPart,
  getPartsForProductVariant,
  getProduct,
  getProductVariants,
  listMaterials,
  PRICE_TYPES,
  listProducts,
  listSuppliers,
  recalculate,
  recordCostChanges,
  searchParts,
  updatePartVariantPrice,
} from "@/lib/valuemize";
import { db } from "@/lib/store";

// The "valuemize MCP server": the system-of-record tools from the design,
// exposed over MCP (Streamable HTTP) for the agent and any MCP client.
// Set MCP_TOKEN to require `Authorization: Bearer <token>`.

export const dynamic = "force-dynamic";

const json = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] });

const changeSchema = z.object({
  targetKind: z.enum(["material", "part"]),
  targetId: z.string().describe("Material id (mat-...) or part id (p-...)"),
  changePct: z.number().describe("Relative change, 0.05 = +5 %"),
  label: z.string().optional(),
});
const toChanges = (cs: z.infer<typeof changeSchema>[]) =>
  cs.map((c) => ({
    target: c.targetKind === "material" ? { kind: "material" as const, materialId: c.targetId } : { kind: "part" as const, partId: c.targetId },
    label: c.label ?? c.targetId,
    changePct: c.changePct,
    evidence: "MCP client",
  }));

const handler = createMcpHandler(
  (server) => {
    server.registerTool(
      "list_products",
      { title: "List products", description: "All products with their variants, unit cost and margin.", inputSchema: z.object({}) },
      async () => json(await listProducts()),
    );
    server.registerTool(
      "get_product",
      { title: "Get product", description: "One product with variants, cost breakdown and full BOM.", inputSchema: z.object({ productId: z.string() }) },
      async ({ productId }) => json(await getProduct(productId)),
    );
    server.registerTool(
      "get_bom",
      { title: "Get BOM", description: "Bill of materials for one product variant.", inputSchema: z.object({ variantId: z.string() }) },
      async ({ variantId }) => json(await getBom(variantId)),
    );
    server.registerTool(
      "search_parts",
      {
        title: "Search parts",
        description: "Find purchased parts by name/part number and/or by material content. Returns spend and where-used.",
        inputSchema: z.object({ query: z.string().optional(), materialId: z.string().optional() }),
      },
      async ({ query, materialId }) => json(await searchParts(query, materialId)),
    );
    server.registerTool(
      "get_part",
      { title: "Get part", description: "Part master data, supplier, where-used, offers and cost history.", inputSchema: z.object({ partId: z.string() }) },
      async ({ partId }) => json(await getPart(partId)),
    );
    server.registerTool(
      "list_materials",
      { title: "List materials", description: "Materials with reference prices.", inputSchema: z.object({}) },
      async () => json(await listMaterials()),
    );
    server.registerTool(
      "list_suppliers",
      { title: "List suppliers", description: "Supplier master data.", inputSchema: z.object({}) },
      async () => json(await listSuppliers()),
    );
    server.registerTool(
      "recalculate",
      {
        title: "Recalculate costs",
        description: "What-if recalculation of all variants for a set of material or part price changes. Does not change any data.",
        inputSchema: z.object({ changes: z.array(changeSchema) }),
      },
      async ({ changes }) => json(await recalculate(toChanges(changes))),
    );
    server.registerTool(
      "record_cost_change",
      {
        title: "Record cost change",
        description: "Record price changes in cost tracking as a scenario. A cost manager applies them to master data in the app.",
        inputSchema: z.object({ changes: z.array(changeSchema), source: z.string() }),
      },
      async ({ changes, source }) => json(await recordCostChanges(toChanges(changes), source, null)),
    );
    server.registerTool(
      "get_cost_changes",
      { title: "Cost tracking", description: "Recorded cost changes (scenario, applied, dismissed).", inputSchema: z.object({}) },
      async () => json((await db.all("costChanges")).sort((a, b) => b.createdAt.localeCompare(a.createdAt))),
    );
    server.registerTool(
      "get_product_variants",
      {
        title: "Get product variants",
        description: "Product variants from valuemize (active and planned), with how many of their parts are new and still need suppliers and prices.",
        inputSchema: z.object({ productId: z.string().optional().describe("Only this product's variants") }),
      },
      async ({ productId }) => json(await getProductVariants(productId)),
    );
    server.registerTool(
      "get_parts_for_product_variant",
      {
        title: "Get parts for product variant",
        description: "The parts of one product variant with quantity, price, price type, supplier and status (new = not yet priced).",
        inputSchema: z.object({ variantId: z.string() }),
      },
      async ({ variantId }) => json(await getPartsForProductVariant(variantId)),
    );
    server.registerTool(
      "update_part_variant_price",
      {
        title: "Update part price",
        description:
          "Set a part's price in valuemize with its price type (quote = supplier offer, target, standard, contract). A quote for a new part marks it as priced. Recorded in cost tracking.",
        inputSchema: z.object({
          partId: z.string(),
          price: z.number().positive().describe("EUR per piece"),
          priceType: z.enum(PRICE_TYPES as [string, ...string[]]),
          supplierId: z.string().optional().describe("Quoting supplier; becomes the supplier of a new part"),
          source: z.string().optional(),
        }),
      },
      async (a) => json(await updatePartVariantPrice({ ...a, priceType: a.priceType as (typeof PRICE_TYPES)[number] })),
    );
  },
  { serverInfo: { name: "valuemize-agent-studio-test", version: "0.1.0" } },
);

async function guarded(req: Request) {
  const token = process.env.MCP_TOKEN;
  if (token && req.headers.get("authorization") !== `Bearer ${token}`) {
    return new Response("Unauthorized", { status: 401, headers: { "WWW-Authenticate": "Bearer" } });
  }
  return handler(req);
}

export { guarded as GET, guarded as POST, guarded as DELETE };
