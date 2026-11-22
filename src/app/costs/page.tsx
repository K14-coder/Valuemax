import Link from "next/link";
import { applyChange, dismissChange } from "../actions";
import { Submit } from "@/components/submit";
import { Badge, btn, Card, Empty, fmtDate, PageHeader } from "@/components/ui";
import { eur, pct } from "@/lib/costing";
import { db } from "@/lib/store";

export default async function CostsPage() {
  const [changes, materials, parts] = await Promise.all([db.all("costChanges"), db.all("materials"), db.all("parts")]);
  const mat = new Map(materials.map((m) => [m.id, m]));
  const part = new Map(parts.map((p) => [p.id, p]));
  const sorted = changes.sort((a, b) => (a.status === "scenario" ? 0 : 1) - (b.status === "scenario" ? 0 : 1) || b.createdAt.localeCompare(a.createdAt));
  return (
    <>
      <PageHeader
        title="Cost tracking"
        subtitle="Price changes the agent recorded in valuemize. They stay scenarios until the cost manager applies them to master data."
      />
      <Card>
        {sorted.length === 0 ? (
          <Empty>No cost changes recorded yet.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="tabular w-full text-sm">
              <thead className="bg-bg text-xs uppercase tracking-wider text-muted">
                <tr>
                  <th className="px-5 py-2 text-left">Item</th>
                  <th className="px-3 py-2 text-right">Old → new</th>
                  <th className="px-3 py-2 text-right">Change</th>
                  <th className="px-3 py-2 text-left">Source</th>
                  <th className="px-3 py-2 text-left">Status</th>
                  <th className="px-5 py-2 text-right"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {sorted.map((c) => {
                  const label =
                    c.target.kind === "material"
                      ? `${mat.get(c.target.materialId)?.name ?? c.target.materialId} (material)`
                      : `${part.get(c.target.partId)?.partNumber} ${part.get(c.target.partId)?.name}`;
                  return (
                    <tr key={c.id}>
                      <td className="px-5 py-2">
                        <div className="font-medium">{label}</div>
                        <div className="text-xs text-muted">{fmtDate(c.createdAt)}</div>
                      </td>
                      <td className="px-3 py-2 text-right">{eur(c.oldValue, 2)} → {eur(c.newValue, 2)}</td>
                      <td className="px-3 py-2 text-right"><Badge tone={c.changePct > 0 ? "bad" : "green"}>{pct(c.changePct)}</Badge></td>
                      <td className="px-3 py-2 text-muted">
                        {c.source}
                        {c.runId && <> · <Link href={`/runs/${c.runId}`} className="text-brand hover:underline">run</Link></>}
                      </td>
                      <td className="px-3 py-2"><Badge tone={c.status === "applied" ? "green" : c.status === "scenario" ? "warn" : "neutral"}>{c.status}</Badge></td>
                      <td className="px-5 py-2">
                        {c.status === "scenario" && (
                          <div className="flex justify-end gap-2">
                            <form action={applyChange.bind(null, c.id)}><Submit className={btn.ghost}>Apply</Submit></form>
                            <form action={dismissChange.bind(null, c.id)}><Submit className={btn.ghost}>Dismiss</Submit></form>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
