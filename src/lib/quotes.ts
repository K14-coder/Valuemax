import "server-only";
import { db, kv, nowIso, type Offer } from "./store";
import { inScope } from "./scope";
import { updatePartVariantPrice } from "./valuemize";
import { valuemizeConnected } from "./valuemize-mcp";
import { writeQuoteToValuemize } from "./valuemize-sync";

// Supplier quotes ("New Supplier Quotes"). Quotes are recorded by the agent's follow-up step
// when a supplier offer arrives in the mailbox. Syncing a quote writes its price into valuemize:
// for a part from the real valuemize as a BUY quote cost (set-node-cost, then calculate-project),
// for a demo part through the demo's update_part_variant_price (price type "quote").
//
// "Automatically Sync Quotes to Valuemize" on: an incoming quote is synced right away if it is
// the lowest quote for that part so far, so a later, higher quote never overwrites a better one.
// Off: quotes wait on the page for "Sync" or "Sync All Quotes".

const AUTO_KEY = "settings:auto-sync-quotes";

export async function autoSyncQuotes(): Promise<boolean> {
  return (await kv.get<boolean>(AUTO_KEY)) ?? false;
}

export async function setAutoSyncQuotes(on: boolean) {
  await kv.set(AUTO_KEY, on);
}

export const quoteStatus = (o: Offer) => o.status ?? "pending";

export async function syncQuote(offerId: string, how: "manual" | "auto" = "manual") {
  const o = await db.get("offers", offerId);
  if (!o || quoteStatus(o) === "synced") return null;
  if (!(o.unitPrice > 0)) throw new Error(`The quote from ${o.supplierName} has no valid price.`);
  const part = await db.get("parts", o.partId);
  // a part from the real valuemize: write the quote there first (BUY cost + recalculation)
  if (part?.vmz) {
    const { calculationId } = await writeQuoteToValuemize(part, o);
    await db.put("parts", { ...part, vmz: { ...part.vmz, calculationId } });
  }
  const result = await updatePartVariantPrice({
    partId: o.partId,
    price: o.unitPrice,
    priceType: "quote",
    supplierId: o.supplierId,
    source: `Quote from ${o.supplierName}${how === "auto" ? " (synced automatically)" : ""}`,
  });
  await db.put("offers", { ...o, status: "synced", syncedAt: nowIso() });
  return result;
}

/**
 * "Sync All Quotes": per part, sync the lowest pending quote, unless a quote already synced for
 * that part is as low or lower. The other pending quotes for the part are marked "not chosen".
 */
/** Quotes of the parts on screen: the valuemize projects in scope when connected, else the demo parts. */
export async function quotesInScope(offers: Offer[]) {
  const [parts, connected] = await Promise.all([db.all("parts"), valuemizeConnected()]);
  const partById = new Map(parts.map((p) => [p.id, p]));
  return offers.filter((o) => {
    const p = partById.get(o.partId);
    return p ? inScope(p, connected) : !connected;
  });
}

export async function syncAllQuotes(): Promise<number> {
  const all = await db.all("offers");
  const pending = (await quotesInScope(all)).filter((o) => quoteStatus(o) === "pending");
  const byPart = new Map<string, Offer[]>();
  for (const o of pending) byPart.set(o.partId, [...(byPart.get(o.partId) ?? []), o]);
  let n = 0;
  for (const quotes of byPart.values()) {
    const [best, ...rest] = [...quotes].sort((a, b) => a.unitPrice - b.unitPrice);
    const syncedLow = Math.min(...all.filter((o) => o.partId === best.partId && quoteStatus(o) === "synced").map((o) => o.unitPrice));
    const notChosen = best.unitPrice < syncedLow ? rest : quotes;
    if (best.unitPrice < syncedLow) {
      await syncQuote(best.id);
      n++;
    }
    if (notChosen.length) await db.put("offers", ...notChosen.map((o) => ({ ...o, status: "superseded" as const })));
  }
  return n;
}

export async function dismissQuote(offerId: string) {
  const o = await db.get("offers", offerId);
  if (o && quoteStatus(o) === "pending") await db.put("offers", { ...o, status: "dismissed" });
}

/** Called when the agent records a new quote. Returns true if it was synced automatically. */
export async function onQuoteRecorded(offer: Offer): Promise<boolean> {
  if (!(await autoSyncQuotes())) return false;
  const others = (await db.all("offers")).filter((o) => o.partId === offer.partId && o.id !== offer.id && quoteStatus(o) !== "dismissed");
  if (others.some((o) => o.unitPrice <= offer.unitPrice)) return false;
  await syncQuote(offer.id, "auto");
  return true;
}
