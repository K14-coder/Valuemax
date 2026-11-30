import { NextResponse, type NextRequest } from "next/server";
import { authEnabled, readSession, SESSION_COOKIE } from "@/lib/auth";

// Two optional gates, both off unless configured in the Vercel project:
// - Team sign-in: on when AUTH_ALLOWED_EMAILS lists the team (e-mail login links from the
//   agent mailbox, or Microsoft sign-in).
// - APP_PASSWORD: a shared password (HTTP Basic auth, any username).
// Always reachable: the sign-in pages, the scheduled mail sync and the Detect eval (GitHub
// Actions / Vercel Cron; both check CRON_SECRET) and the MCP endpoint (excluded below; protect it
// with MCP_TOKEN).

const BEARER_PATHS = ["/api/mail/sync", "/api/eval/"];
const PUBLIC_PATHS = ["/login", "/api/auth/", ...BEARER_PATHS];
const isPublic = (path: string) => PUBLIC_PATHS.some((p) => path === p || path.startsWith(p));

export async function proxy(req: NextRequest) {
  const path = req.nextUrl.pathname;
  const password = process.env.APP_PASSWORD;
  // the scheduled jobs cannot answer a password prompt
  if (password && !BEARER_PATHS.some((p) => path.startsWith(p))) {
    const header = req.headers.get("authorization");
    const given = header?.startsWith("Basic ") ? atob(header.slice(6)).split(":").slice(1).join(":") : null;
    if (given !== password)
      return new NextResponse("Authentication required", {
        status: 401,
        headers: { "WWW-Authenticate": 'Basic realm="Valuemize Agent Studio"' },
      });
  }

  if (!authEnabled()) return NextResponse.next();
  if (isPublic(path)) return NextResponse.next();
  if (await readSession(req.cookies.get(SESSION_COOKIE)?.value)) return NextResponse.next();

  if (req.method === "GET" || req.method === "HEAD") {
    const login = new URL("/login", req.url);
    login.searchParams.set("next", path + req.nextUrl.search);
    return NextResponse.redirect(login);
  }
  return new NextResponse("Sign in required", { status: 401 });
}

export const config = {
  matcher: ["/((?!api/mcp|_next/static|_next/image|favicon.ico|icon.svg).*)"],
};
