import { notFound } from "next/navigation";
import { checkProduct } from "../../actions";
import { Submit } from "@/components/submit";
import { Badge, btn, Card, PageHeader } from "@/components/ui";
import { eur } from "@/lib/costing";
import { getProduct } from "@/lib/valuemize";

export default async function ProductPage({ params }: PageProps<"/products/[id]">) {
  const { id } = await params;
  const data = await getProduct(id);
  if (!data) notFound();
  return (
    <>
      <PageHeader
        title={data.product.name}
        subtitle={data.product.description}
        actions={
          <form action={checkProduct.bind(null, id)}>
            <Submit className={btn.primary} pendingText="Starting…">Check market prices for its parts</Submit>
          </form>
        }
      />
      <div className="space-y-6">
        {data.variants.map(({ variant, cost, bom }) => (
          <Card key={variant.id} title={variant.name}>
            <div className="grid grid-cols-2 gap-4 border-b border-line px-5 py-4 text-sm sm:grid-cols-5">
              <Kv k="Sales price" v={eur(cost.salesPrice)} />
              <Kv k="Purchased parts" v={eur(cost.partsCost)} />
              <Kv k="Labour + overhead" v={eur(cost.labourCost + cost.overhead)} />
              <Kv k="Unit cost" v={eur(cost.unitCost)} />
              <Kv k="Margin" v={`${eur(cost.margin)} (${(cost.marginPct * 100).toFixed(1)} %)`} />
            </div>
            <details>
              <summary className="cursor-pointer px-5 py-3 text-sm text-brand">BOM: {bom.length} lines</summary>
              <div className="overflow-x-auto">
                <table className="tabular w-full text-sm">
                  <thead className="bg-bg text-xs uppercase tracking-wider text-muted">
                    <tr>
                      <th className="px-5 py-2 text-left">Part</th>
                      <th className="px-3 py-2 text-left">Supplier</th>
                      <th className="px-3 py-2 text-right">Qty</th>
                      <th className="px-3 py-2 text-right">Unit price</th>
                      <th className="px-3 py-2 text-right">Line cost</th>
                      <th className="px-5 py-2 text-left">Class</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {bom
                      .sort((a, b) => b.lineCost - a.lineCost)
                      .map((l) => (
                        <tr key={l.partId}>
                          <td className="px-5 py-1.5"><span className="font-mono text-xs text-muted">{l.part.partNumber}</span> {l.part.name}</td>
                          <td className="px-3 py-1.5 text-muted">{l.supplier?.name}</td>
                          <td className="px-3 py-1.5 text-right">{l.qty}</td>
                          <td className="px-3 py-1.5 text-right">{eur(l.part.price, 2)}</td>
                          <td className="px-3 py-1.5 text-right">{eur(l.lineCost, 2)}</td>
                          <td className="px-5 py-1.5">
                            <span className="flex gap-1">
                              <Badge>{l.part.abcClass}</Badge>
                              {l.part.critical && <Badge tone="bad">critical</Badge>}
                            </span>
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </details>
          </Card>
        ))}
      </div>
    </>
  );
}

function Kv({ k, v }: { k: string; v: string }) {
  return (
    <div>
      <div className="text-xs text-muted">{k}</div>
      <div className="tabular font-semibold">{v}</div>
    </div>
  );
}
