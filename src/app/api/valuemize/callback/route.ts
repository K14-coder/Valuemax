import { after, NextResponse, type NextRequest } from "next/server";
import { finishConnect } from "@/lib/valuemize-mcp";
import { refreshFromValuemize } from "@/lib/valuemize-sync";

// GET /api/valuemize/callback?code=…&state=…  (valuemize sends the browser back here)
export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  const fail = (msg: string) => NextResponse.redirect(new URL(`/?valuemizeError=${encodeURIComponent(msg)}`, req.url));
  if (p.get("error")) return fail(`valuemize: ${p.get("error_description") || p.get("error")}`);
  const code = p.get("code");
  const state = p.get("state");
  if (!code || !state) return fail("valuemize did not return a sign-in code.");
  try {
    const next = await finishConnect(code, state, p.get("iss"));
    // load the new parts right away
    after(() => refreshFromValuemize(0).catch(() => {}));
    return NextResponse.redirect(new URL(`${next}${next.includes("?") ? "&" : "?"}valuemize=connected`, req.url));
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Connecting valuemize failed.");
  }
}
