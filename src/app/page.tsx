import Link from "next/link";
import { checkProduct, processAllNew, resetDemo } from "./actions";
import { RunList } from "@/components/run-list";
import { Submit } from "@/components/submit";
import { Badge, btn, Card, Empty, PageHeader, Stat } from "@/components/ui";
import { annualPartVolume, eur } from "@/lib/costing";
import { db } from "@/lib/store";
import { loadWorld, reviewCutoff } from "@/lib/valuemize";

export default async function Dashboard() {
  const [w, inbox, outbox, recs, runs, products] = await Promise.all([
    loadWorld(), db.all("inbox"), db.all("outbox"), db.all("recommendations"), db.all("runs"), db.all("products"),
  ]);
  const vol = annualPartVolume(w);
  const parts = [...w.parts.values()].filter((p) => (vol.get(p.id) ?? 0) > 0);
  const spend = parts.reduce((s, p) => s + p.price * (vol.get(p.id) ?? 0), 0);
  const yearAgo = reviewCutoff();
  const reviewed = parts.filter((p) => p.lastReviewed && p.lastReviewed >= yearAgo);
  const reviewedSpend = reviewed.reduce((s, p) => s + p.price * (vol.get(p.id) ?? 0), 0);
  const blind = parts.length - reviewed.length;
  const openRecs = recs.filter((r) => r.status === "open");
  const drafts = outbox.filter((o) => o.status === "draft");
  const newMail = inbox.filter((m) => !m.processed);
  const recent = runs.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 6);

  return (
    <>
      <PageHeader
        title="Cost monitoring"
        subtitle="The agent reads the operator mailbox and market prices, maps every signal to the BOMs in valuemize, recalculates each product variant and proposes actions. Supplier e-mails are only drafted into the outbox."
        actions={
          <form action={processAllNew}>
            <Submit className={btn.primary} pendingText="Starting…">
              Process {newMail.length} new mail{newMail.length === 1 ? "" : "s"}
            </Submit>
          </form>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Parts monitored" value={parts.length} hint={`all BOM items across ${w.variants.length} variants`} href="/products" />
        <Stat label="Purchased spend / year" value={eur(spend / 1e6, 1) + "M"} hint={`${eur((spend - reviewedSpend) / 1e6, 1)}M not reviewed in 12 months`} />
        <Stat label="Open recommendations" value={openRecs.length} hint={`${eur(openRecs.reduce((s, r) => s + r.costImpactPerYear, 0))} / year at stake`} href="/recommendations" />
        <Stat label="Drafts awaiting approval" value={drafts.length} hint="in the outbox, nothing sent" href="/outbox" />
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-5">
        <Card title="Where attention goes" className="xl:col-span-3">
          <div className="space-y-4 p-5">
            <Bar label="Parts" reviewed={reviewed.length / parts.length} leftText={`${reviewed.length} reviewed`} rightText={`${blind} long tail`} />
            <Bar label="Spend" reviewed={reviewedSpend / spend} leftText={`${Math.round((reviewedSpend / spend) * 100)} % reviewed`} rightText={`${Math.round((1 - reviewedSpend / spend) * 100)} %`} />
            <p className="text-sm">
              <span className="font-semibold">Blind spot without the agent:</span> {blind} parts and {eur(spend - reviewedSpend)} of annual spend
              where price changes go unnoticed. The agent watches all {parts.length}.
            </p>
          </div>
        </Card>
        <Card title="Check market prices" className="xl:col-span-2">
          <ul className="divide-y divide-line">
            {products.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 px-5 py-3">
                <div className="min-w-0">
                  <Link href={`/products/${p.id}`} className="text-sm font-medium hover:underline">{p.name}</Link>
                  <div className="truncate text-xs text-muted">{p.description}</div>
                </div>
                <form action={checkProduct.bind(null, p.id)}>
                  <Submit className={btn.ghost} pendingText="Starting…">Run check</Submit>
                </form>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <Card title="Recent agent runs" className="mt-6" action={<Link href="/runs" className="text-xs text-brand hover:underline">All runs</Link>}>
        {recent.length ? (
          <RunList runs={recent} mails={new Map(inbox.map((m) => [m.id, m]))} products={new Map(products.map((p) => [p.id, p]))} />
        ) : (
          <Empty>No runs yet. Process the new mails or run a market check to start.</Empty>
        )}
      </Card>

      <div className="mt-10 flex items-center justify-between gap-4 border-t border-line pt-4 text-xs text-muted">
        <span>
          Demo data is illustrative. <Badge>reset</Badge> restores the seed and clears runs, outbox and recommendations.
        </span>
        <form action={resetDemo}>
          <Submit className={btn.danger} pendingText="Resetting…">Reset demo data</Submit>
        </form>
      </div>
    </>
  );
}

function Bar({ label, reviewed, leftText, rightText }: { label: string; reviewed: number; leftText: string; rightText: string }) {
  const w = Math.max(8, Math.min(92, reviewed * 100));
  return (
    <div className="flex items-center gap-3">
      <span className="w-12 text-sm text-muted">{label}</span>
      <div className="flex h-9 flex-1 overflow-hidden rounded-md text-xs font-medium">
        <div className="flex items-center justify-center bg-charcoal text-white" style={{ width: `${w}%` }}>{leftText}</div>
        <div className="flex flex-1 items-center justify-center bg-line text-ink">{rightText}</div>
      </div>
    </div>
  );
}
