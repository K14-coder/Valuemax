import { NextResponse, type NextRequest } from "next/server";

// Optional password gate for the whole app (HTTP Basic auth, any username).
// Set APP_PASSWORD in the Vercel project to stop strangers from triggering
// paid Claude runs. The MCP endpoint has its own bearer token (MCP_TOKEN).
export function proxy(req: NextRequest) {
  const password = process.env.APP_PASSWORD;
  if (!password) return NextResponse.next();
  const header = req.headers.get("authorization");
  if (header?.startsWith("Basic ")) {
    const decoded = atob(header.slice(6));
    const given = decoded.slice(decoded.indexOf(":") + 1);
    if (given === password) return NextResponse.next();
  }
  return new NextResponse("Authentication required", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="Valuemax"' },
  });
}

export const config = {
  matcher: ["/((?!api/mcp|_next/static|_next/image|favicon.ico).*)"],
};
