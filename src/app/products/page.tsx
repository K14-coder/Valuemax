import Link from "next/link";
import { Badge, Card, PageHeader } from "@/components/ui";
import { eur } from "@/lib/costing";
import { listProducts } from "@/lib/valuemize";

export default async function ProductsPage() {
  const products = await listProducts();
  return (
    <>
      <PageHeader title="Products & BOMs" subtitle="Master data from valuemize: products, variants, bills of materials and the cost calculation." />
      <div className="space-y-6">
        {products.map((p) => (
          <Card key={p.id} title={p.name} action={<Link href={`/products/${p.id}`} className="text-xs text-brand hover:underline">Open BOM</Link>}>
            <div className="overflow-x-auto">
              <table className="tabular w-full text-sm">
                <thead className="bg-bg text-xs uppercase tracking-wider text-muted">
                  <tr>
                    <th className="px-5 py-2 text-left">Variant</th>
                    <th className="px-3 py-2 text-right">Units / yr</th>
                    <th className="px-3 py-2 text-right">Sales price</th>
                    <th className="px-3 py-2 text-right">Purchased parts</th>
                    <th className="px-3 py-2 text-right">Unit cost</th>
                    <th className="px-5 py-2 text-right">Margin</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {p.variants.map((v) => (
                    <tr key={v.variantId}>
                      <td className="px-5 py-2 font-medium">{v.name}</td>
                      <td className="px-3 py-2 text-right">{v.annualUnits.toLocaleString("en")}</td>
                      <td className="px-3 py-2 text-right">{eur(v.salesPrice)}</td>
                      <td className="px-3 py-2 text-right">{eur(v.partsCost)}</td>
                      <td className="px-3 py-2 text-right">{eur(v.unitCost)}</td>
                      <td className="px-5 py-2 text-right">
                        <Badge tone={v.marginPct < 0.1 ? "bad" : v.marginPct < 0.2 ? "warn" : "green"}>{(v.marginPct * 100).toFixed(1)} %</Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        ))}
      </div>
    </>
  );
}
