import { NextResponse, type NextRequest } from "next/server";
import {
  appSecret,
  authEnabled,
  createSession,
  isAllowed,
  OAUTH_COOKIE,
  readSession,
  redirectUri,
  SESSION_COOKIE,
  sessionCookieOptions,
  type OAuthState,
} from "@/lib/auth";
import { verify } from "@/lib/crypto";
import { saveConnection } from "@/lib/mail/mailbox";
import { exchangeCode, idTokenClaims, LOGIN_SCOPES, MAILBOX_SCOPES } from "@/lib/mail/microsoft";

function fail(req: NextRequest, message: string) {
  const res = NextResponse.redirect(new URL(`/login?error=${encodeURIComponent(message)}`, req.url));
  res.cookies.delete({ name: OAUTH_COOKIE, path: "/api/auth" });
  return res;
}

export async function GET(req: NextRequest) {
  if (!authEnabled()) return NextResponse.redirect(new URL("/", req.url));
  const p = req.nextUrl.searchParams;
  if (p.get("error")) return fail(req, p.get("error_description") ?? p.get("error") ?? "Sign-in was cancelled.");

  const st = await verify<OAuthState>(req.cookies.get(OAUTH_COOKIE)?.value, appSecret());
  if (!st || st.state !== p.get("state") || !p.get("code")) return fail(req, "Sign-in expired or was started in another browser. Please try again.");

  try {
    const tokens = await exchangeCode(p.get("code")!, redirectUri(req.nextUrl.origin), st.verifier, st.purpose === "mailbox" ? MAILBOX_SCOPES : LOGIN_SCOPES);
    const res = NextResponse.redirect(new URL(st.next, req.url));
    res.cookies.delete({ name: OAUTH_COOKIE, path: "/api/auth" });

    if (st.purpose === "login") {
      const who = idTokenClaims(tokens.id_token);
      if (!who) return fail(req, "Microsoft did not return an e-mail address.");
      if (!isAllowed(who.email)) return fail(req, `${who.email} is not on the team list (AUTH_ALLOWED_EMAILS).`);
      res.cookies.set(SESSION_COOKIE, await createSession(who.email, who.name), sessionCookieOptions);
      return res;
    }

    // mailbox: the person clicking must still be a signed-in team member
    const session = await readSession(req.cookies.get(SESSION_COOKIE)?.value);
    if (!session) return fail(req, "Please sign in before connecting the mailbox.");
    await saveConnection(tokens, session.email);
    return res;
  } catch (e) {
    console.error("[valuemax] auth callback", e);
    return fail(req, e instanceof Error ? e.message : "Sign-in failed.");
  }
}
