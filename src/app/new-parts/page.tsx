import Link from "next/link";
import { requestQuotes, requestQuotesForAll } from "../actions";
import { Submit } from "@/components/submit";
import { Badge, btn, Card, Empty, PageHeader } from "@/components/ui";
import { eur } from "@/lib/costing";
import { quoteStatus } from "@/lib/quotes";
import { db } from "@/lib/store";
import { getPartsForProductVariant, getProductVariants } from "@/lib/valuemize";

// Parts introduced in product variants that have no supplier or quote yet. Loaded with the
// same valuemize calls the MCP server exposes (get_product_variants, get_parts_for_product_variant).

export default async function NewPartsPage() {
  const [variants, partsAll, outbox, offers] = await Promise.all([getProductVariants(), db.all("parts"), db.all("outbox"), db.all("offers")]);
  const isNew = new Set(partsAll.filter((p) => p.newPart || p.status === "new").map((p) => p.id));
  const groups = (
    await Promise.all(variants.map(async (v) => ({ v, data: await getPartsForProductVariant(v.variantId) })))
  )
    .map(({ v, data }) => ({ v, parts: (data?.parts ?? []).filter((p) => isNew.has(p.partId)) }))
    .filter((g) => g.parts.length);

  const sentFor = (partId: string) => outbox.filter((o) => o.partId === partId && o.status === "sent");
  const quotesFor = (partId: string) => offers.filter((o) => o.partId === partId && quoteStatus(o) !== "dismissed");
  const open = partsAll.filter((p) => p.status === "new");
  const notRequested = open.filter((p) => !sentFor(p.id).length);

  return (
    <>
      <PageHeader
        title="New parts"
        subtitle={
          <>
            Parts in valuemize product variants that have no supplier or quote yet, loaded through the valuemize MCP tools{" "}
            <code className="font-mono text-xs">get_product_variants</code> and <code className="font-mono text-xs">get_parts_for_product_variant</code>.
            The pricing agent finds suppliers and e-mails them a request for quotation; replies show up under{" "}
            <Link href="/quotes" className="text-brand underline">Supplier quotes</Link>.
          </>
        }
        actions={
          notRequested.length > 0 && (
            <form action={requestQuotesForAll}>
              <Submit className={btn.primary} pendingText="Starting…">
                Request Quotes for All Parts ({notRequested.length})
              </Submit>
            </form>
          )
        }
      />
      {groups.length === 0 ? (
        <Card>
          <Empty>No new parts in valuemize right now.</Empty>
        </Card>
      ) : (
        <div className="space-y-6">
          {groups.map(({ v, parts }) => (
            <Card
              key={v.variantId}
              title={
                <span className="flex flex-wrap items-center gap-2 normal-case tracking-normal">
                  <span className="text-sm font-semibold text-ink">{v.name}</span>
                  <span className="text-xs font-normal text-muted">{v.productName}</span>
                  {v.status === "planned" && <Badge tone="dark">Planned</Badge>}
                </span>
              }
            >
              <div className="overflow-x-auto">
                <table className="tabular w-full text-sm">
                  <thead className="bg-bg text-xs uppercase tracking-wider text-muted">
                    <tr>
                      <th className="px-5 py-2 text-left">Part</th>
                      <th className="px-3 py-2 text-left">Commodity</th>
                      <th className="px-3 py-2 text-right">Volume / yr</th>
                      <th className="px-3 py-2 text-right">Price</th>
                      <th className="px-3 py-2 text-left">Status</th>
                      <th className="px-5 py-2 text-right"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {parts.map((p) => {
                      const sent = sentFor(p.partId);
                      const quotes = quotesFor(p.partId);
                      const best = [...quotes].sort((a, b) => a.unitPrice - b.unitPrice)[0];
                      const priced = p.status !== "new";
                      return (
                        <tr key={p.partId} className="align-top">
                          <td className="px-5 py-3">
                            <div className="font-medium">{p.partNumber}</div>
                            <div className="text-muted">{p.name}</div>
                          </td>
                          <td className="px-3 py-3 text-muted">{p.commodity}</td>
                          <td className="px-3 py-3 text-right">{p.annualVolume.toLocaleString("en")}</td>
                          <td className="px-3 py-3 text-right">
                            {eur(p.price, 2)}
                            <div className="text-xs text-muted">{p.priceType}</div>
                          </td>
                          <td className="px-3 py-3">
                            {priced ? (
                              <Badge tone="green">Priced{p.supplier ? ` · ${p.supplier}` : ""}</Badge>
                            ) : quotes.length ? (
                              <Badge tone="green">
                                {quotes.length} quote{quotes.length === 1 ? "" : "s"}, best {eur(best.unitPrice, 2)}
                              </Badge>
                            ) : sent.length ? (
                              <Badge tone="warn">
                                {sent.length} request{sent.length === 1 ? "" : "s"} sent
                              </Badge>
                            ) : (
                              <Badge>Needs quotes</Badge>
                            )}
                          </td>
                          <td className="px-5 py-3 text-right">
                            {!priced && (
                              <form action={requestQuotes.bind(null, [p.partId])}>
                                <Submit className={`${sent.length ? btn.ghost : btn.primary} whitespace-nowrap`} pendingText="Starting…">
                                  {sent.length ? "Request more quotes" : "Request Quotes / Start Pricing Agent"}
                                </Submit>
                              </form>
                            )}
                            {quotes.length > 0 && (
                              <Link href="/quotes" className="mt-2 inline-block text-xs text-brand hover:underline">
                                See quotes
                              </Link>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
