import { after, NextResponse, type NextRequest } from "next/server";
import { autoProcessNewMail, pendingMailIds } from "@/lib/agent/auto";
import { mailboxStatus, syncInbox } from "@/lib/mail/mailbox";

// Fetches new mail and then analyses it in the background. Called every 30 minutes by the
// GitHub Actions job (.github/workflows/mail-sync.yml), once a day by Vercel Cron (vercel.json),
// and by "Sync now" on the Mailbox page (through a server action).
// When CRON_SECRET is set, callers must send it as a bearer token.
// The response only contains counts, never mail content.

export const maxDuration = 300;

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") !== `Bearer ${secret}`)
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const status = await mailboxStatus();
  if (!status.connected) return NextResponse.json({ skipped: true, reason: status.reason ?? "No mailbox connected." });
  try {
    const result = await syncInbox();
    const pending = (await pendingMailIds()).length;
    // respond now; the agent keeps working after the response
    if (pending) after(() => autoProcessNewMail().catch((e) => console.error("[agent-studio] auto-process", e)));
    return NextResponse.json({ ...result, analysing: pending });
  } catch (e) {
    console.error("[agent-studio] mail sync", e);
    return NextResponse.json({ error: e instanceof Error ? e.message : "sync failed" }, { status: 500 });
  }
}
