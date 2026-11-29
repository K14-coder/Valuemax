import { NextResponse, type NextRequest } from "next/server";
import { mailboxStatus, syncInbox } from "@/lib/mail/mailbox";

// Called once a day by Vercel Cron (vercel.json); the Mailbox page also has a "Sync now" button.
// When CRON_SECRET is set, Vercel sends it as a bearer token and other callers are refused.
// The response only contains counts, never mail content.
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") !== `Bearer ${secret}`)
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const status = await mailboxStatus();
  if (!status.connected) return NextResponse.json({ skipped: true, reason: status.reason ?? "No mailbox connected." });
  try {
    return NextResponse.json(await syncInbox());
  } catch (e) {
    console.error("[valuemax] mail sync", e);
    return NextResponse.json({ error: e instanceof Error ? e.message : "sync failed" }, { status: 500 });
  }
}
