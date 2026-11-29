import Link from "next/link";
import type { AgentRun, InboxMail, Product } from "@/lib/types";
import { Badge, fmtDate } from "./ui";

export function runTitle(r: AgentRun, mails: Map<string, InboxMail>, products: Map<string, Product>) {
  if (r.trigger.kind === "mail") {
    const m = mails.get(r.trigger.mailId);
    return m ? `Mail: ${m.subject}` : "Mail";
  }
  if (r.trigger.kind === "manual") return `Market check: ${products.get(r.trigger.productId)?.name ?? r.trigger.productId}`;
  if (r.trigger.kind === "pricing") return `Pricing agent: quotes for ${r.trigger.partIds.length} new part${r.trigger.partIds.length === 1 ? "" : "s"}`;
  return `Web: ${r.trigger.query}`;
}

export function RunStatus({ run }: { run: AgentRun }) {
  if (run.status === "running") return <Badge tone="warn">Running</Badge>;
  if (run.status === "error") return <Badge tone="bad">Error</Badge>;
  return <Badge tone="green">Done</Badge>;
}

export function StepDots({ run }: { run: AgentRun }) {
  const color = { pending: "bg-line", running: "bg-warn animate-pulse", done: "bg-brand", skipped: "bg-line/70 ring-1 ring-line", error: "bg-bad" } as const;
  return (
    <span className="flex gap-1" aria-label="step progress">
      {run.steps.map((s) => (
        <span key={s.key} title={`${s.key}: ${s.status}`} className={`h-2 w-5 rounded-full ${color[s.status]}`} />
      ))}
    </span>
  );
}

export function RunList({ runs, mails, products }: { runs: AgentRun[]; mails: Map<string, InboxMail>; products: Map<string, Product> }) {
  return (
    <ul className="divide-y divide-line">
      {runs.map((r) => (
        <li key={r.id}>
          <Link href={`/runs/${r.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 hover:bg-bg">
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{runTitle(r, mails, products)}</span>
            <StepDots run={r} />
            <RunStatus run={r} />
            <span className="w-28 text-right text-xs text-muted">{fmtDate(r.createdAt)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
