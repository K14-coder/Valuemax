import { RunList } from "@/components/run-list";
import { AutoRefresh } from "@/components/auto-refresh";
import { Card, Empty, PageHeader } from "@/components/ui";
import { db } from "@/lib/store";

export default async function RunsPage() {
  const [runs, inbox, products] = await Promise.all([db.all("runs"), db.all("inbox"), db.all("products")]);
  const sorted = runs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return (
    <>
      <AutoRefresh active={sorted.some((r) => r.status === "running")} />
      <PageHeader title="Agent runs" subtitle="Each run walks through Detect → Map → Assess → Decide → Follow up." />
      <Card>
        {sorted.length ? (
          <RunList runs={sorted} mails={new Map(inbox.map((m) => [m.id, m]))} products={new Map(products.map((p) => [p.id, p]))} />
        ) : (
          <Empty>No runs yet.</Empty>
        )}
      </Card>
    </>
  );
}
