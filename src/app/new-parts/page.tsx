import Link from "next/link";
import { loadFromValuemizeAction, requestQuotes, requestQuotesForAll, simulateSupplierReply } from "../actions";
import { Notice } from "@/components/notice";
import { Submit } from "@/components/submit";
import { Badge, btn, Card, Empty, PageHeader } from "@/components/ui";
import { eur } from "@/lib/costing";
import { liveSend } from "@/lib/mail/mailbox";
import { quoteStatus } from "@/lib/quotes";
import { inScope, variantInScope } from "@/lib/scope";
import { fmtDate } from "@/components/ui";
import { valuemizeConnected } from "@/lib/valuemize-mcp";
import { refreshFromValuemize } from "@/lib/valuemize-sync";
import { db } from "@/lib/store";
import { getPartsForProductVariant, getProductVariants } from "@/lib/valuemize";

// Parts introduced in product variants that have no supplier or quote yet. Loaded with the
// same valuemize calls the MCP server exposes (get_product_variants, get_parts_for_product_variant).

export default async function NewPartsPage({ searchParams }: PageProps<"/new-parts">) {
  const sp = await searchParams;
  const connected = await valuemizeConnected();
  // with the real valuemize connected, its unpriced parts are loaded (at most every 10 minutes)
  const load = connected ? await refreshFromValuemize() : null;
  const [variantsAll, partsAll, outbox, offers] = await Promise.all([getProductVariants(), db.all("parts"), db.all("outbox"), db.all("offers")]);
  const variants = variantsAll.filter((v) => variantInScope(v, connected));
  const isNew = new Set(partsAll.filter((p) => p.newPart || p.status === "new").map((p) => p.id));
  const groups = (
    await Promise.all(variants.map(async (v) => ({ v, data: await getPartsForProductVariant(v.variantId) })))
  )
    .map(({ v, data }) => ({ v, parts: (data?.parts ?? []).filter((p) => isNew.has(p.partId)) }))
    .filter((g) => g.parts.length);

  const sentFor = (partId: string) => outbox.filter((o) => o.partId === partId && o.status === "sent");
  const quotesFor = (partId: string) => offers.filter((o) => o.partId === partId && quoteStatus(o) !== "dismissed");
  const open = partsAll.filter((p) => p.status === "new" && inScope(p, connected));
  const notRequested = open.filter((p) => !sentFor(p.id).length);
  // demo helper while nothing goes to real suppliers
  const canSimulate = !liveSend();

  return (
    <>
      <Notice notice={typeof sp.notice === "string" ? sp.notice : undefined} error={typeof sp.error === "string" ? sp.error : undefined} />
      <PageHeader
        title="New parts"
        subtitle={
          <>
            Engineering added these parts to product variants in valuemize; they have no supplier or quote yet. Loaded through the valuemize MCP tools{" "}
            {connected ? (
              <>
                <code className="font-mono text-xs">list-projects</code>, <code className="font-mono text-xs">list-variants</code> and{" "}
                <code className="font-mono text-xs">get-bom</code>
              </>
            ) : (
              <>
                <code className="font-mono text-xs">get_product_variants</code> and <code className="font-mono text-xs">get_parts_for_product_variant</code>
              </>
            )}
            .
            One click is your approval: the pricing agent finds suppliers and e-mails each a request for quotation with an RFQ PDF. It reads the
            quotes that come back, also from PDFs, and lists them under <Link href="/quotes" className="text-brand underline">Supplier quotes</Link>.
          </>
        }
        actions={
          <>
            {connected && (
              <form action={loadFromValuemizeAction}>
                <Submit className={btn.ghost} pendingText="Loading…">Reload from valuemize</Submit>
              </form>
            )}
            {notRequested.length > 0 && (
              <form action={requestQuotesForAll}>
                <Submit className={btn.primary} pendingText="Starting…">
                  Request Quotes for All Parts ({notRequested.length})
                </Submit>
              </form>
            )}
          </>
        }
      />
      {connected && load && (
        <p className={`-mt-3 mb-5 text-xs ${load.error ? "text-bad" : "text-muted"}`}>
          {load.error
            ? `Loading from valuemize failed: ${load.error}`
            : `Live from valuemize (eth-sandbox): ${load.parts} purchased parts in ${load.projects} project${load.projects === 1 ? "" : "s"} checked ${fmtDate(load.at)}; ${load.newParts} without a price.`}
        </p>
      )}
      {groups.length === 0 ? (
        <Card>
          <Empty>
            {connected
              ? "Every purchased part in valuemize has a price. When engineering adds a part to a variant without a cost, it shows up here."
              : "No new parts in valuemize right now."}
          </Empty>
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
                  {v.variantId.startsWith("vmz-") ? <Badge tone="green">valuemize</Badge> : v.status === "planned" && <Badge tone="dark">Planned</Badge>}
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
                            {p.price > 0 ? eur(p.price, 2) : "–"}
                            <div className="text-xs text-muted">{p.price > 0 ? p.priceType : "no price yet"}</div>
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
                            {canSimulate && !priced && sent.some((o) => !o.replyMailId && !o.testReplySentAt) && (
                              <form action={simulateSupplierReply.bind(null, p.partId)} className="mt-2 flex items-center gap-2">
                                <Submit className="text-xs text-muted underline hover:text-ink" pendingText="Replying…">
                                  Simulate a supplier reply (PDF)
                                </Submit>
                                <input
                                  name="unitPrice"
                                  type="number"
                                  step="0.01"
                                  min="0.01"
                                  placeholder="€ optional"
                                  aria-label="Quoted unit price in EUR (optional)"
                                  className="w-24 rounded border border-line px-1.5 py-0.5 text-xs"
                                />
                              </form>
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
