import { NextResponse, type NextRequest } from "next/server";
import { appUrl, authEnabled, readSession, SESSION_COOKIE } from "@/lib/auth";
import { startConnect, valuemizeConfigured } from "@/lib/valuemize-mcp";

// GET /api/valuemize/connect → valuemize's sign-in page; it returns to /api/valuemize/callback.
// The proxy already requires a signed-in team member when sign-in is on.
export async function GET(req: NextRequest) {
  if (!valuemizeConfigured()) return NextResponse.redirect(new URL("/?valuemizeError=VALUEMIZE_CLIENT_ID%20is%20not%20set", req.url));
  const session = authEnabled() ? await readSession(req.cookies.get(SESSION_COOKIE)?.value) : null;
  try {
    const url = await startConnect(`${appUrl(req.nextUrl.origin)}/api/valuemize/callback`, session?.email ?? "a team member", "/");
    return NextResponse.redirect(url);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Could not reach valuemize.";
    return NextResponse.redirect(new URL(`/?valuemizeError=${encodeURIComponent(msg)}`, req.url));
  }
}
