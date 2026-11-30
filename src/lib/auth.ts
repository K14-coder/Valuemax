// Team sign-in. Pure helpers (no next/headers), so the proxy can use them.
//
// Sign-in is ON when AUTH_ALLOWED_EMAILS lists the team's e-mail addresses and a way to sign in
// exists: an e-mail login link (sent from the agent mailbox, so MAIL_PASSWORD must be set) or
// Microsoft sign-in (MS_CLIENT_ID, MS_CLIENT_SECRET). Without the list the site is public.

import { sign, verify } from "./crypto";

export const SESSION_COOKIE = "vm_session";
export const OAUTH_COOKIE = "vm_oauth";
const SESSION_DAYS = 14;

export type Session = { email: string; name: string; exp: number };
export type OAuthState = { state: string; verifier: string; purpose: "login" | "mailbox"; next: string; exp: number };

export function msConfig() {
  const clientId = process.env.MS_CLIENT_ID?.trim();
  const clientSecret = process.env.MS_CLIENT_SECRET?.trim();
  // "consumers" = personal Microsoft accounts (outlook.com). Set a tenant ID for a company directory.
  const tenant = process.env.MS_TENANT?.trim() || "consumers";
  return clientId && clientSecret ? { clientId, clientSecret, tenant } : null;
}

export function allowedEmails(): string[] {
  return (process.env.AUTH_ALLOWED_EMAILS ?? "")
    .split(/[,;\s]+/)
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

/** The Microsoft app is configured, so the Outlook mailbox can be connected. */
export function microsoftConfigured() {
  return msConfig() !== null;
}

/** Login links can be e-mailed from the agent mailbox (IMAP/SMTP). */
export function emailLoginAvailable() {
  return Boolean(process.env.MAIL_PASSWORD);
}

export function authEnabled() {
  return allowedEmails().length > 0 && (msConfig() !== null || emailLoginAvailable());
}

export function isAllowed(email: string) {
  return allowedEmails().includes(email.trim().toLowerCase());
}

/**
 * Secret for signing cookies and encrypting stored tokens: SESSION_SECRET if set, otherwise
 * derived from another secret that is already configured. Changing that secret signs everyone out.
 */
export function appSecret(): string {
  const s = process.env.SESSION_SECRET?.trim() || process.env.MS_CLIENT_SECRET?.trim();
  if (s) return s;
  if (process.env.MAIL_PASSWORD) return `valuemax-session-v1:${process.env.MAIL_PASSWORD}`;
  if (process.env.VALUEMIZE_CLIENT_SECRET) return `agent-studio-session-v1:${process.env.VALUEMIZE_CLIENT_SECRET.trim()}`;
  throw new Error("No SESSION_SECRET, MS_CLIENT_SECRET, MAIL_PASSWORD or VALUEMIZE_CLIENT_SECRET configured");
}

export async function createSession(email: string, name: string) {
  return sign({ email: email.toLowerCase(), name, exp: Date.now() + SESSION_DAYS * 86400_000 } satisfies Session, appSecret());
}

export async function readSession(cookie: string | undefined | null): Promise<Session | null> {
  if (!cookie || !authEnabled()) return null;
  const s = await verify<Session>(cookie, appSecret());
  // removing someone from the allowlist signs them out on their next request
  return s && isAllowed(s.email) ? s : null;
}

export const sessionCookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
  maxAge: SESSION_DAYS * 86400,
};

/** Public base URL, so the redirect URI matches what is registered with Microsoft. */
export function appUrl(requestOrigin: string) {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, "");
  if (process.env.VERCEL_ENV === "production" && process.env.VERCEL_PROJECT_PRODUCTION_URL)
    return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  return requestOrigin;
}

export const redirectUri = (origin: string) => `${appUrl(origin)}/api/auth/callback`;
