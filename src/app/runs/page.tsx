import { RunList } from "@/components/run-list";
import { AutoRefresh } from "@/components/auto-refresh";
import { Notice } from "@/components/notice";
import { Card, Empty, PageHeader } from "@/components/ui";
import { db } from "@/lib/store";

export default async function RunsPage({ searchParams }: PageProps<"/runs">) {
  const sp = await searchParams;
  const [runs, inbox, products] = await Promise.all([db.all("runs"), db.all("inbox"), db.all("products")]);
  const sorted = runs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return (
    <>
      <AutoRefresh active={sorted.some((r) => r.status === "running")} />
      <Notice notice={typeof sp.notice === "string" ? sp.notice : undefined} error={typeof sp.error === "string" ? sp.error : undefined} />
      <PageHeader
        title="Agent runs"
        subtitle="Everything the agent did: pricing new parts, every mail it read in the mailbox (quotes, price notices) and every market check. Each run shows its steps and what it decided."
      />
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
