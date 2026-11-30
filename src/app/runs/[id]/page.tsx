import { notFound } from "next/navigation";
import { rerunMail } from "../../actions";
import { AutoRefresh } from "@/components/auto-refresh";
import { MailButton } from "@/components/mail-dialog";
import { mailView } from "@/components/mail-view";
import { Submit } from "@/components/submit";
import { runTitle, RunStatus } from "@/components/run-list";
import { Badge, btn, Card, fmtDate, PageHeader } from "@/components/ui";
import type { Assessment } from "@/lib/costing";
import { eur, pct } from "@/lib/costing";
import { db, type Offer } from "@/lib/store";
import type { DetectedChange, Notification, RunStep, StepKey } from "@/lib/types";

const STEP_META: Record<StepKey, { n: number; title: string; what: string }> = {
  detect: { n: 1, title: "Detect", what: "classify the signal, extract part, material and price change" },
  map: { n: 2, title: "Map", what: "find affected parts and materials in the BOM lists" },
  assess: { n: 3, title: "Assess", what: "recalculate cost per product and variant via valuemize" },
  decide: { n: 4, title: "Decide", what: "critical part or margin hit? choose the action" },
  follow_up: { n: 5, title: "Follow up", what: "monitor supplier replies and compare offers" },
};

// a pricing run (Request Quotes for new parts) uses three of the steps
const PRICING_STEP_META: Record<StepKey, { n: number; title: string; what: string }> = {
  detect: { n: 1, title: "New parts", what: "load the parts and volumes from valuemize via MCP" },
  map: { n: 2, title: "Map", what: "not used for new parts" },
  assess: { n: 3, title: "Assess", what: "not used for new parts" },
  decide: { n: 4, title: "Find suppliers", what: "research suppliers and write requests for quotation" },
  follow_up: { n: 5, title: "Send requests", what: "e-mail the requests with the RFQ as PDF; quotes are matched when they come back" },
};

export default async function RunPage({ params }: PageProps<"/runs/[id]">) {
  const { id } = await params;
  const run = await db.get("runs", id);
  if (!run) notFound();
  const [inbox, products, recs, outbox, parts, notifications] = await Promise.all([
    db.all("inbox"), db.all("products"), db.all("recommendations"), db.all("outbox"), db.all("parts"), db.all("notifications"),
  ]);
  const sentToTeam = notifications.filter((n) => n.runId === run.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const mails = new Map(inbox.map((m) => [m.id, m]));
  const partById = new Map(parts.map((p) => [p.id, p]));
  const mail = run.trigger.kind === "mail" ? mails.get(run.trigger.mailId) : null;

  return (
    <>
      <AutoRefresh active={run.status === "running"} />
      <PageHeader
        title={runTitle(run, mails, new Map(products.map((p) => [p.id, p])))}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <RunStatus run={run} />
            <Badge tone={run.mode === "claude" ? "green" : "warn"}>{run.mode === "claude" ? "Claude" : "Rule-based fallback"}</Badge>
            started {fmtDate(run.createdAt)}
            {mail && <MailButton mail={mailView(mail)} label={mail.attachments?.length ? `open mail (${mail.attachments.length} attachment${mail.attachments.length === 1 ? "" : "s"})` : "open mail"} className="text-brand hover:underline" />}
          </span>
        }
      />
      {run.error && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-bad/30 bg-bad-soft px-4 py-3 text-sm text-bad">
          <span>{run.error}</span>
          {mail && (
            <form action={rerunMail.bind(null, mail.id)}>
              <Submit className={btn.ghost} pendingText="Starting…">Run agent again</Submit>
            </form>
          )}
        </div>
      )}
      <ol className="space-y-4">
        {run.steps.map((s) => (
          <li key={s.key}>
            <StepCard step={s} meta={run.trigger.kind === "pricing" ? PRICING_STEP_META : STEP_META}>
              {s.status === "done" && s.key === "detect" && run.trigger.kind === "pricing" && <PricingPartsView data={s.data} />}
              {s.status === "done" && s.key === "detect" && run.trigger.kind !== "pricing" && <DetectView data={s.data} />}
              {s.status === "done" && s.key === "map" && <MapView data={s.data} />}
              {s.status === "done" && s.key === "assess" && <AssessView data={s.data} />}
              {s.status === "done" && s.key === "decide" && (
                <DecideView
                  recs={recs.filter((r) => r.runId === run.id && (s.data as { recommendationIds?: string[] })?.recommendationIds?.includes(r.id))}
                  drafts={outbox.filter((o) => (s.data as { outboxIds?: string[] })?.outboxIds?.includes(o.id))}
                  draftsTitle={run.trigger.kind === "pricing" ? "Requests for quotation" : undefined}
                />
              )}
              {s.status === "done" && s.key === "follow_up" && run.trigger.kind !== "pricing" && (
                <FollowUpView data={s.data} partName={(id: string) => partById.get(id)?.name ?? id} isNewPart={(id: string) => Boolean(partById.get(id)?.newPart)} />
              )}
            </StepCard>
          </li>
        ))}
      </ol>
      {sentToTeam.length > 0 && (
        <Card title="E-mails to the team" className="mt-6">
          <ul className="divide-y divide-line">
            {sentToTeam.map((n) => (
              <TeamMail key={n.id} n={n} />
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}

function TeamMail({ n }: { n: Notification }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm">
      <div className="min-w-0">
        <div className="font-medium">{n.subject}</div>
        <div className="text-xs text-muted">
          {n.status === "sent" ? `Sent to ${n.to.join(", ")}, ${fmtDate(n.createdAt)}` : `Not sent: ${n.note ?? "unknown reason"}`}
          {n.status === "sent" && n.note ? ` (${n.note})` : ""}
        </div>
      </div>
      <div className="flex items-center gap-3">
        <Badge tone={n.status === "sent" ? "green" : "warn"}>{n.status === "sent" ? "e-mailed" : "not sent"}</Badge>
        <MailButton
          label="Show e-mail"
          mail={{ fromName: "Valuemize Agent Studio", from: "agent mailbox", receivedAt: n.createdAt, subject: n.subject, body: n.text }}
        />
      </div>
    </li>
  );
}

function StepCard({ step, meta, children }: { step: RunStep; meta: typeof STEP_META; children?: React.ReactNode }) {
  const m = meta[step.key];
  const dot = {
    pending: "bg-line text-muted",
    running: "bg-warn text-white animate-pulse",
    done: "bg-brand text-white",
    skipped: "bg-bg text-muted ring-1 ring-line",
    error: "bg-bad text-white",
  }[step.status];
  return (
    <Card>
      <div className="flex gap-4 px-5 py-4">
        <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full text-sm font-semibold ${dot}`}>{m.n}</span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <h3 className="font-semibold">{m.title}</h3>
            <span className="text-sm text-muted">{m.what}</span>
          </div>
          <p className={`mt-1 text-sm ${step.status === "error" ? "text-bad" : ""}`}>
            {step.status === "pending" ? "Waiting…" : step.status === "running" ? "Working…" : step.summary}
          </p>
          {children && <div className="mt-3">{children}</div>}
        </div>
      </div>
    </Card>
  );
}

const th = "px-3 py-2 text-left text-xs font-semibold uppercase tracking-wider text-muted";
const td = "px-3 py-2 align-top";

function Table({ head, rows }: { head: string[]; rows: React.ReactNode[][] }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-line">
      <table className="tabular w-full text-sm">
        <thead className="bg-bg">
          <tr>{head.map((h, i) => <th key={i} className={th}>{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((r, i) => (
            <tr key={i}>{r.map((c, j) => <td key={j} className={td}>{c}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PricingPartsView({ data }: { data: unknown }) {
  const d = data as { parts?: { partId: string; partNumber: string; name: string; targetPrice: number; annualVolume: number; usedIn: string[] }[] } | undefined;
  if (!d?.parts?.length) return null;
  return (
    <Table
      head={["Part", "Target price", "Volume / year", "Used in"]}
      rows={d.parts.map((p) => [
        <span key="p" className="font-medium">{p.partNumber} {p.name}</span>,
        p.targetPrice > 0 ? eur(p.targetPrice, 2) : "–",
        p.annualVolume.toLocaleString("en"),
        <span key="u" className="text-muted">{p.usedIn.join(", ")}</span>,
      ])}
    />
  );
}

function DetectView({ data }: { data: unknown }) {
  const d = data as { changes?: DetectedChange[] } | undefined;
  if (!d?.changes?.length) return null;
  return (
    <Table
      head={["Signal", "Change", "Evidence"]}
      rows={d.changes.map((c) => [
        <span key="l" className="font-medium">{c.label}<span className="ml-2 text-xs text-muted">{c.target.kind}</span></span>,
        <Badge key="c" tone={c.changePct > 0 ? "bad" : "green"}>{pct(c.changePct)}</Badge>,
        <span key="e" className="text-muted">{c.evidence}</span>,
      ])}
    />
  );
}

function MapView({ data }: { data: unknown }) {
  const d = data as { parts: { partNumber: string; name: string; abcClass: string; critical: boolean; usedIn: string[] }[] };
  if (!d?.parts?.length) return null;
  return (
    <details>
      <summary className="cursor-pointer text-sm text-brand">Show {d.parts.length} affected parts</summary>
      <div className="mt-2">
        <Table
          head={["Part", "Class", "Used in"]}
          rows={d.parts.map((p) => [
            <span key="p"><span className="font-mono text-xs text-muted">{p.partNumber}</span> {p.name} {p.critical && <Badge tone="bad">critical</Badge>}</span>,
            p.abcClass,
            <span key="u" className="text-muted">{p.usedIn.join(", ")}</span>,
          ])}
        />
      </div>
    </details>
  );
}

function AssessView({ data }: { data: unknown }) {
  const a = (data as { assessment: Assessment })?.assessment;
  if (!a) return null;
  return (
    <div className="space-y-3">
      <Table
        head={["Variant", "Unit cost", "Δ / unit", "Δ / year", "Margin"]}
        rows={a.variants.map((v) => [
          <span key="n" className="font-medium">{v.name}</span>,
          `${eur(v.before.unitCost)} → ${eur(v.after.unitCost)}`,
          <span key="d" className={v.deltaPerUnit > 0 ? "text-bad" : "text-brand"}>{eur(v.deltaPerUnit, 2)}</span>,
          <span key="y" className={v.deltaPerYear > 0 ? "font-semibold text-bad" : "font-semibold text-brand"}>{eur(v.deltaPerYear)}</span>,
          `${(v.marginPctBefore * 100).toFixed(1)} % → ${(v.marginPctAfter * 100).toFixed(1)} %`,
        ])}
      />
      <details>
        <summary className="cursor-pointer text-sm text-brand">Part price impact</summary>
        <div className="mt-2">
          <Table
            head={["Part", "Price", "Change", "Volume / yr", "Impact / yr"]}
            rows={a.parts.slice(0, 30).map((p) => [
              <span key="p"><span className="font-mono text-xs text-muted">{p.partNumber}</span> {p.name}</span>,
              `${eur(p.oldPrice, 2)} → ${eur(p.newPrice, 2)}`,
              pct(p.changePct),
              p.annualVolume.toLocaleString("en"),
              eur(p.annualImpact),
            ])}
          />
        </div>
      </details>
    </div>
  );
}

function DecideView({
  recs,
  drafts,
  draftsTitle = "Supplier enquiries drafted (sent when you accept the recommendation)",
}: {
  recs: { id: string; title: string; reasoning: string; costImpactPerYear: number; type: string }[];
  drafts: { id: string; toName: string; subject: string; status: string }[];
  draftsTitle?: string;
}) {
  return (
    <div className="space-y-3">
      {recs.length > 0 && (
        <ul className="space-y-2">
          {recs.map((r) => (
            <li key={r.id} className="rounded-lg border border-brand/30 bg-brand-soft/50 px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-semibold">{r.title}</span>
                <span className="tabular text-sm font-semibold text-brand-strong">{eur(r.costImpactPerYear)} / yr</span>
              </div>
              <p className="mt-1 text-sm text-muted">{r.reasoning}</p>
            </li>
          ))}
        </ul>
      )}
      {drafts.length > 0 && (
        <div className="rounded-lg border border-line px-4 py-3 text-sm">
          <div className="mb-1 font-medium">{draftsTitle}</div>
          <ul className="list-inside list-disc text-muted">
            {drafts.map((d) => (
              <li key={d.id}>
                <span className="font-medium text-ink">{d.toName}</span>: {d.subject}
                {d.status === "sent" && <span className="text-brand"> · sent</span>}
                {d.status === "discarded" && <span> · not sent</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function FollowUpView({ data, partName, isNewPart }: { data: unknown; partName: (id: string) => string; isNewPart: (id: string) => boolean }) {
  const d = data as { partId: string; currentPrice: number; annualVolume: number; offers: Offer[] } | undefined;
  if (!d?.offers?.length) return null;
  const rows = [...d.offers].sort((a, b) => a.unitPrice - b.unitPrice);
  const ref = isNewPart(d.partId) ? "target" : "current";
  return (
    <Table
      head={[`Offers for ${partName(d.partId)}`, "Unit price", `vs ${ref}`, "Lead time", `${ref === "target" ? "Below target" : "Saving"} / yr`]}
      rows={[
        [<span key="c" className="text-muted">{ref === "target" ? "Target price" : "Current price"}</span>, d.currentPrice > 0 ? eur(d.currentPrice, 2) : "none yet", "–", "–", "–"],
        ...rows.map((o) => [
          <span key="s" className="font-medium">{o.supplierName}</span>,
          eur(o.unitPrice, 2),
          d.currentPrice > 0 ? pct(o.unitPrice / d.currentPrice - 1) : "–",
          o.leadTimeWeeks ? `${o.leadTimeWeeks} wk` : "–",
          <span key="v" className={o.unitPrice < d.currentPrice ? "font-semibold text-brand" : "text-muted"}>{d.currentPrice > 0 ? eur((d.currentPrice - o.unitPrice) * d.annualVolume) : "–"}</span>,
        ]),
      ]}
    />
  );
}
