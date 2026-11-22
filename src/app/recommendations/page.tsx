import Link from "next/link";
import { setRecommendationStatus } from "../actions";
import { Submit } from "@/components/submit";
import { Badge, btn, Card, Empty, fmtDate, PageHeader } from "@/components/ui";
import { eur } from "@/lib/costing";
import { db } from "@/lib/store";

const typeLabel: Record<string, string> = {
  switch_variant: "Switch variant", raise_price: "Raise price", discontinue: "Discontinue", renegotiate: "Renegotiate / re-source", monitor: "Monitor",
};
const typeTone = { switch_variant: "green", raise_price: "warn", discontinue: "bad", renegotiate: "green", monitor: "neutral" } as const;

export default async function RecommendationsPage() {
  const [recs, products, variants] = await Promise.all([db.all("recommendations"), db.all("products"), db.all("variants")]);
  const pName = new Map(products.map((p) => [p.id, p.name]));
  const vName = new Map(variants.map((v) => [v.id, v.name]));
  const sorted = recs.sort((a, b) => (a.status === "open" ? 0 : 1) - (b.status === "open" ? 0 : 1) || b.costImpactPerYear - a.costImpactPerYear);
  const open = sorted.filter((r) => r.status === "open");

  return (
    <>
      <PageHeader
        title="Recommendations"
        subtitle="Proposals for the cost manager, each with cost impact and reasoning. The cost manager decides (human in the loop)."
        actions={<Badge tone="green">{eur(open.reduce((s, r) => s + r.costImpactPerYear, 0))} / year open</Badge>}
      />
      {sorted.length === 0 ? (
        <Card><Empty>No recommendations yet. Run the agent on a price notice in the <Link className="text-brand underline" href="/inbox">mailbox</Link>.</Empty></Card>
      ) : (
        <div className="space-y-3">
          {sorted.map((r) => (
            <Card key={r.id} className={r.status !== "open" ? "opacity-70" : ""}>
              <div className="flex flex-wrap items-start gap-4 px-5 py-4">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={typeTone[r.type]}>{typeLabel[r.type]}</Badge>
                    <span className="text-xs text-muted">
                      {pName.get(r.productId) ?? r.productId}
                      {r.variantId && <> · {vName.get(r.variantId) ?? r.variantId}</>} · {fmtDate(r.createdAt)} ·{" "}
                      <Link href={`/runs/${r.runId}`} className="text-brand hover:underline">run</Link>
                    </span>
                  </div>
                  <h3 className="mt-1.5 font-semibold">{r.title}</h3>
                  <p className="mt-1 text-sm text-muted">{r.reasoning}</p>
                </div>
                <div className="flex flex-col items-end gap-2">
                  <div className="tabular text-xl font-semibold text-brand">{eur(r.costImpactPerYear)}</div>
                  <div className="text-xs text-muted">per year</div>
                  {r.status === "open" ? (
                    <div className="flex gap-2">
                      <form action={setRecommendationStatus.bind(null, r.id, "accepted")}><Submit className={btn.primary}>Accept</Submit></form>
                      <form action={setRecommendationStatus.bind(null, r.id, "rejected")}><Submit className={btn.ghost}>Reject</Submit></form>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <Badge tone={r.status === "accepted" ? "green" : "neutral"}>{r.status}</Badge>
                      <form action={setRecommendationStatus.bind(null, r.id, "open")}><button className="text-xs text-muted underline">undo</button></form>
                    </div>
                  )}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
