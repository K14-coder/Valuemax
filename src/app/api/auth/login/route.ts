import { NextResponse, type NextRequest } from "next/server";
import { appSecret, authEnabled, microsoftConfigured, OAUTH_COOKIE, readSession, redirectUri, SESSION_COOKIE, type OAuthState } from "@/lib/auth";
import { randomToken, sign } from "@/lib/crypto";
import { MAILBOX_ADDRESS } from "@/lib/mail/mailbox";
import { authorizeUrl, LOGIN_SCOPES, MAILBOX_SCOPES } from "@/lib/mail/microsoft";

// GET /api/auth/login            → sign in a team member
// GET /api/auth/login?purpose=mailbox → connect the Outlook mailbox (signed-in members only when sign-in is on)
export async function GET(req: NextRequest) {
  const purpose = req.nextUrl.searchParams.get("purpose") === "mailbox" ? "mailbox" : "login";
  const rawNext = req.nextUrl.searchParams.get("next") ?? (purpose === "mailbox" ? "/inbox" : "/");
  const next = rawNext.startsWith("/") && !rawNext.startsWith("//") ? rawNext : "/";

  if (purpose === "login" ? !authEnabled() : !microsoftConfigured()) return NextResponse.redirect(new URL(purpose === "login" ? "/login" : "/inbox", req.url));
  if (purpose === "mailbox" && authEnabled() && !(await readSession(req.cookies.get(SESSION_COOKIE)?.value)))
    return NextResponse.redirect(new URL(`/login?next=${encodeURIComponent(next)}`, req.url));

  const st: OAuthState = { state: randomToken(16), verifier: randomToken(32), purpose, next, exp: Date.now() + 10 * 60_000 };
  const url = await authorizeUrl({
    redirectUri: redirectUri(req.nextUrl.origin),
    scopes: purpose === "mailbox" ? MAILBOX_SCOPES : LOGIN_SCOPES,
    state: st.state,
    verifier: st.verifier,
    // let the user pick the shared mailbox account rather than their own
    selectAccount: purpose === "mailbox",
    // pre-fill the only mailbox Valuemax accepts
    loginHint: purpose === "mailbox" ? MAILBOX_ADDRESS : undefined,
  });
  const res = NextResponse.redirect(url);
  res.cookies.set(OAUTH_COOKIE, await sign(st, appSecret()), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/api/auth",
    maxAge: 600,
  });
  return res;
}
