import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { Logo } from "@/components/logo";
import { Nav } from "@/components/nav";
import { budgetStatus } from "@/lib/agent/budget";
import { hasClaude, MODEL } from "@/lib/agent/llm";
import { authEnabled } from "@/lib/auth";
import { mailboxStatus } from "@/lib/mail/mailbox";
import { getSession } from "@/lib/session";
import { db, storageKind } from "@/lib/store";
import { valuemizeStatus } from "@/lib/valuemize-mcp";
import { inScope } from "@/lib/scope";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Valuemize Agent Studio",
  description: "AI agents on the valuemize MCP: price new parts in product variants, read supplier quotes, watch market prices and recommend what to do.",
};

export const dynamic = "force-dynamic";
// agent runs continue in the background after the response (next/server `after`)
export const maxDuration = 300;

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const session = await getSession();
  const html = (body: React.ReactNode) => (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="min-h-full">{body}</body>
    </html>
  );
  // signed-out visitors only ever see the login page (the proxy redirects everything else)
  if (authEnabled() && !session)
    return html(
      <main className="mx-auto max-w-xl px-4 py-10">
        <div className="mb-8">
          <Logo subtitle="AI agents for cost engineering" />
        </div>
        {children}
      </main>,
    );

  const [outbox, recs, mailbox, budget, parts, offers, vmz] = await Promise.all([
    db.all("outbox"),
    db.all("recommendations"),
    mailboxStatus(),
    budgetStatus(),
    db.all("parts"),
    db.all("offers"),
    valuemizeStatus(),
  ]);
  const requested = new Set(outbox.filter((o) => o.status === "sent").map((o) => o.partId));
  const counts = {
    "/recommendations": recs.filter((r) => r.status === "open").length,
    "/new-parts": parts.filter((p) => p.status === "new" && inScope(p, vmz.connected) && !requested.has(p.id)).length,
    "/quotes": offers.filter((o) => (o.status ?? "pending") === "pending").length,
  };
  const claude = hasClaude();
  return html(
        <div className="flex min-h-screen flex-col md:flex-row">
          <aside className="bg-charcoal px-4 py-4 text-white md:sticky md:top-0 md:h-screen md:w-60 md:shrink-0 md:py-6">
            <div className="mb-4 px-2 md:mb-8">
              <Logo dark />
            </div>
            <Nav counts={counts} />
            <div className="mt-6 hidden space-y-2 px-2 text-[11px] text-white/50 md:block">
              <div>
                Agent:{" "}
                <span className={claude ? "text-emerald-300" : "text-amber-300"}>{claude ? MODEL : "rule-based (no API key)"}</span>
              </div>
              {claude && (
                <div>
                  Claude today:{" "}
                  <span className={budget.exhausted ? "text-amber-300" : "text-emerald-300"}>
                    CHF {budget.spentChf.toFixed(2)} of {budget.capChf.toFixed(2)}
                  </span>
                </div>
              )}
              <div>
                valuemize:{" "}
                <span className={vmz.connected ? "text-emerald-300" : "text-amber-300"}>{vmz.connected ? `MCP (${vmz.server})` : "demo data"}</span>
              </div>
              <div>
                Storage: <span className={storageKind === "redis" ? "text-emerald-300" : "text-amber-300"}>{storageKind === "redis" ? "Redis" : "in-memory"}</span>
              </div>
              <div>
                E-mail:{" "}
                {mailbox.connected ? (
                  <span className={mailbox.liveSend ? "text-emerald-300" : "text-amber-300"}>
                    {mailbox.email} ({mailbox.liveSend ? "live sending" : "test mode"})
                  </span>
                ) : (
                  <span>not connected (demo mails)</span>
                )}
              </div>
              {session && (
                <form action="/api/auth/logout" method="post" className="flex flex-wrap items-center gap-x-2 pt-2">
                  <span className="truncate text-white/70">{session.email}</span>
                  <button className="text-white/50 underline hover:text-white">Sign out</button>
                </form>
              )}
            </div>
          </aside>
          <main className="min-w-0 flex-1 px-4 py-6 md:px-10 md:py-8">
            {!claude && (
              <div className="mb-6 rounded-lg border border-warn/30 bg-warn-soft px-4 py-2.5 text-sm text-warn">
                No <code className="font-mono">ANTHROPIC_API_KEY</code> configured: the agent runs its rule-based fallback. Add the key to switch to Claude.
              </div>
            )}
            {claude && budget.exhausted && (
              <div className="mb-6 rounded-lg border border-warn/30 bg-warn-soft px-4 py-2.5 text-sm text-warn">
                Today&apos;s Claude budget (CHF {budget.capChf.toFixed(2)}) is used up. The agent uses its rule-based fallback until midnight (Swiss time).
              </div>
            )}
            {children}
          </main>
        </div>,
  );
}
