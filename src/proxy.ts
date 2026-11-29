import { NextResponse, type NextRequest } from "next/server";
import { authEnabled, readSession, SESSION_COOKIE } from "@/lib/auth";

// Two optional gates, both off unless configured in the Vercel project:
// - Team sign-in with Microsoft: on when MS_CLIENT_ID, MS_CLIENT_SECRET and AUTH_ALLOWED_EMAILS
//   are set. Required before a real mailbox can be connected.
// - APP_PASSWORD: a shared password (HTTP Basic auth, any username).
// The MCP endpoint has its own bearer token (MCP_TOKEN); the cron sync uses CRON_SECRET.

const PUBLIC_PATHS = ["/login", "/api/auth/", "/api/mail/sync"];

export async function proxy(req: NextRequest) {
  const password = process.env.APP_PASSWORD;
  if (password) {
    const header = req.headers.get("authorization");
    const given = header?.startsWith("Basic ") ? atob(header.slice(6)).split(":").slice(1).join(":") : null;
    if (given !== password)
      return new NextResponse("Authentication required", {
        status: 401,
        headers: { "WWW-Authenticate": 'Basic realm="Valuemax"' },
      });
  }

  if (!authEnabled()) return NextResponse.next();
  const path = req.nextUrl.pathname;
  if (PUBLIC_PATHS.some((p) => path === p || path.startsWith(p))) return NextResponse.next();
  if (await readSession(req.cookies.get(SESSION_COOKIE)?.value)) return NextResponse.next();

  if (req.method === "GET" || req.method === "HEAD") {
    const login = new URL("/login", req.url);
    login.searchParams.set("next", path + req.nextUrl.search);
    return NextResponse.redirect(login);
  }
  return new NextResponse("Sign in required", { status: 401 });
}

export const config = {
  matcher: ["/((?!api/mcp|_next/static|_next/image|favicon.ico).*)"],
};
