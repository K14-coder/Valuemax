import Link from "next/link";
import { checkAllProducts, checkMailbox, checkProduct, disconnectValuemizeAction, resetDemo } from "./actions";
import { Notice } from "@/components/notice";
import { RunList } from "@/components/run-list";
import { Submit } from "@/components/submit";
import { Badge, btn, Card, Empty, fmtDate, PageHeader, Stat } from "@/components/ui";
import { annualPartVolume, eur } from "@/lib/costing";
import { mailboxStatus } from "@/lib/mail/mailbox";
import { notifyRecipients } from "@/lib/notify";
import { quoteStatus } from "@/lib/quotes";
import { db } from "@/lib/store";
import { loadWorld } from "@/lib/valuemize";
import { valuemizeStatus } from "@/lib/valuemize-mcp";
import { inScope } from "@/lib/scope";

export default async function Dashboard({ searchParams }: PageProps<"/">) {
  const sp = await searchParams;
  const [w, inbox, outbox, recs, runs, products, offers, mailbox, vmz] = await Promise.all([
    loadWorld(), db.all("inbox"), db.all("outbox"), db.all("recommendations"), db.all("runs"), db.all("products"), db.all("offers"),
    mailboxStatus(), valuemizeStatus(),
  ]);
  const vol = annualPartVolume(w);
  const parts = [...w.parts.values()].filter((p) => (vol.get(p.id) ?? 0) > 0 && p.status !== "new" && !p.vmz);
  const marketProducts = products.filter((p) => p.source !== "valuemize");
  const spend = parts.reduce((s, p) => s + p.price * (vol.get(p.id) ?? 0), 0);
  const requested = new Set(outbox.filter((o) => o.status === "sent").map((o) => o.partId));
  const newParts = [...w.parts.values()].filter((p) => p.status === "new" && inScope(p, vmz.connected));
  const waiting = newParts.filter((p) => !requested.has(p.id));
  const pendingQuotes = offers.filter((o) => quoteStatus(o) === "pending");
  const openRecs = recs.filter((r) => r.status === "open");
  const recent = runs.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 7);
  const recipients = notifyRecipients();
  const variantsPerProduct = (id: string) => w.variants.filter((v) => v.productId === id && v.status !== "planned").length;
  const seriesVariants = w.variants.filter((v) => v.status !== "planned" && !v.source).length;
  const str = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

  return (
    <>
      <Notice notice={str(sp.notice) ?? (str(sp.valuemize) === "connected" ? "valuemize is connected." : undefined)} error={str(sp.error) ?? str(sp.valuemizeError)} />
      <PageHeader
        title="Dashboard"
        subtitle="The agent prices the new parts in your valuemize product variants and watches market prices for the parts already in production. You approve once; it sends the requests, reads the quotes and e-mails you what it recommends."
      />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-5">
        <Card
          title="Check market prices"
          className="xl:col-span-2"
          action={
            <form action={checkAllProducts}>
              <Submit className="text-xs font-medium text-brand hover:underline" pendingText="Starting…">Check all</Submit>
            </form>
          }
        >
          <p className="px-5 pt-4 text-sm text-muted">
            The agent searches current prices for every material in a product&apos;s bills of materials, recalculates each variant and recommends what to do.
          </p>
          <ul className="mt-2 divide-y divide-line">
            {marketProducts.sort((a, b) => a.id.localeCompare(b.id)).map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 px-5 py-3">
                <div className="min-w-0">
                  <div className="text-sm font-medium">{p.name}</div>
                  <div className="truncate text-xs text-muted">
                    {variantsPerProduct(p.id)} variants in production · {p.description}
                  </div>
                </div>
                <form action={checkProduct.bind(null, p.id)}>
                  <Submit className={`${btn.primary} whitespace-nowrap`} pendingText="Starting…">Run check</Submit>
                </form>
              </li>
            ))}
          </ul>
        </Card>

        <Card title="Recent agent runs" className="xl:col-span-3" action={<Link href="/runs" className="text-xs text-brand hover:underline">All runs</Link>}>
          {recent.length ? (
            <RunList runs={recent} mails={new Map(inbox.map((m) => [m.id, m]))} products={new Map(products.map((p) => [p.id, p]))} />
          ) : (
            <Empty>No runs yet. Request quotes for a new part or run a market check to start.</Empty>
          )}
        </Card>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="New parts without quotes" value={waiting.length} hint={`${newParts.length} new part${newParts.length === 1 ? "" : "s"} in valuemize variants`} href="/new-parts" />
        <Stat label="Quotes to sync" value={pendingQuotes.length} hint="received, not yet written to valuemize" href="/quotes" />
        <Stat label="Open recommendations" value={openRecs.length} hint={`${eur(openRecs.reduce((s, r) => s + r.costImpactPerYear, 0))} / year at stake`} href="/recommendations" />
        <Stat label="Spend watched" value={eur(spend / 1e6, 1) + "M"} hint={`${parts.length} parts in ${seriesVariants} variants, per year`} />
      </div>

      <Card title="Connections" className="mt-6">
        <ul className="divide-y divide-line text-sm">
          <li className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
            <div className="min-w-0">
              <div className="font-medium">valuemize MCP</div>
              <div className="text-xs text-muted">
                {vmz.connected
                  ? `Connected to ${vmz.server} by ${vmz.connectedBy}, ${fmtDate(vmz.connectedAt)}.${vmz.lastError ? ` Last error: ${vmz.lastError}` : ""}`
                  : vmz.configured
                    ? "Not connected yet. Sign in once with a valuemize account; the agent then reads new parts and writes quote prices through the MCP tools. Until then it works on built-in demo data."
                    : "Not set up. Until then the agent works on built-in demo data."}
              </div>
            </div>
            {vmz.connected ? (
              <div className="flex items-center gap-2">
                <Badge tone="green">Connected</Badge>
                <form action={disconnectValuemizeAction}>
                  <Submit className="text-xs text-muted underline hover:text-ink" pendingText="…">Disconnect</Submit>
                </form>
              </div>
            ) : vmz.configured ? (
              <a href="/api/valuemize/connect" className={btn.primary}>Connect valuemize</a>
            ) : (
              <Badge tone="warn">Demo data</Badge>
            )}
          </li>
          <li className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
            <div className="min-w-0">
              <div className="font-medium">Agent mailbox</div>
              <div className="text-xs text-muted">
                {mailbox.connected
                  ? `${mailbox.email} · ${mailbox.liveSend ? "sends to suppliers" : "test mode: requests go to this mailbox itself"} · checked every 30 minutes${mailbox.lastSyncAt ? `, last ${fmtDate(mailbox.lastSyncAt)}` : ""}. Read it in Gmail or Outlook; the agent analyses every new mail.`
                  : "Not connected. The agent analyses the built-in demo mails instead."}
              </div>
            </div>
            <form action={checkMailbox}>
              <Submit className={btn.ghost} pendingText="Checking…">Check mailbox now</Submit>
            </form>
          </li>
          <li className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
            <div className="min-w-0">
              <div className="font-medium">Recommendation e-mails</div>
              <div className="text-xs text-muted">
                {recipients.length
                  ? `The agent e-mails its recommendations and new quotes to ${recipients.join(", ")}.`
                  : "Nobody gets them yet: list the recipients in AGENT_NOTIFY_EMAILS."}
              </div>
            </div>
            <Badge tone={recipients.length && mailbox.connected ? "green" : "warn"}>
              {recipients.length ? `${recipients.length} recipient${recipients.length === 1 ? "" : "s"}` : "Off"}
            </Badge>
          </li>
        </ul>
      </Card>

      <div className="mt-10 flex items-center justify-between gap-4 border-t border-line pt-4 text-xs text-muted">
        <span>Demo data is illustrative. Reset restores it and clears runs, quotes and recommendations.</span>
        <form action={resetDemo}>
          <Submit className={btn.danger} pendingText="Resetting…">Reset demo data</Submit>
        </form>
      </div>
    </>
  );
}
