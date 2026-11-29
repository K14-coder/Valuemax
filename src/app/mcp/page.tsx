import { headers } from "next/headers";
import { Badge, Card, PageHeader } from "@/components/ui";

const tools = [
  ["list_products", "All products with variants, unit cost and margin"],
  ["get_product", "One product with variants, cost breakdown and BOM"],
  ["get_bom", "Bill of materials for one variant"],
  ["search_parts", "Find parts by name, part number or material; spend and where-used"],
  ["get_part", "Part master data, supplier, offers, cost history"],
  ["list_materials", "Materials with reference prices"],
  ["list_suppliers", "Supplier master data"],
  ["recalculate", "What-if recalculation for material or part price changes"],
  ["record_cost_change", "Record price changes in cost tracking (as scenario)"],
  ["get_cost_changes", "Cost tracking history"],
  ["get_product_variants", "Product variants (active and planned) and how many of their parts are new"],
  ["get_parts_for_product_variant", "Parts of one variant with price, price type, supplier and status"],
  ["update_part_variant_price", "Set a part's price and price type (quote, target, standard, contract)"],
];

export default async function McpPage() {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const url = `${proto}://${host}/api/mcp`;
  const protectedByToken = Boolean(process.env.MCP_TOKEN);
  return (
    <>
      <PageHeader
        title="valuemize MCP server"
        subtitle="The system of record behind the agent, exposed over the Model Context Protocol. This is a mock of valuemize with illustrative data; swap the service layer for the real valuemize API when it is available."
      />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card title="Connect an MCP client">
          <div className="space-y-3 p-5 text-sm">
            <div>
              Endpoint (Streamable HTTP):
              <pre className="mt-1 overflow-x-auto rounded-lg bg-charcoal px-3 py-2 font-mono text-xs text-white">{url}</pre>
            </div>
            <div className="flex items-center gap-2">
              Auth: {protectedByToken ? <Badge tone="green">Bearer token required (MCP_TOKEN)</Badge> : <Badge tone="warn">open – set MCP_TOKEN to protect it</Badge>}
            </div>
            <pre className="overflow-x-auto rounded-lg bg-bg px-3 py-2 font-mono text-xs">{JSON.stringify({ mcpServers: { valuemize: { url, ...(protectedByToken ? { headers: { Authorization: "Bearer <MCP_TOKEN>" } } : {}) } } }, null, 2)}</pre>
          </div>
        </Card>
        <Card title="Tools">
          <ul className="divide-y divide-line">
            {tools.map(([n, d]) => (
              <li key={n} className="px-5 py-2.5 text-sm">
                <span className="font-mono text-xs font-semibold">{n}</span>
                <div className="text-muted">{d}</div>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}
