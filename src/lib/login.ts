import "server-only";
import { emailLoginAvailable, isAllowed } from "./auth";
import { b64url, randomToken, sha256 } from "./crypto";
import { imapConfig, smtpSend } from "./mail/imap";
import { counter, kv } from "./store";

// E-mail login links. A team member enters their address on /login; if it is on
// AUTH_ALLOWED_EMAILS, a one-time link is e-mailed from the agent mailbox. The link opens a
// confirmation page whose button signs them in (mail scanners that open links do not use it up).
//
// - Links are only ever sent to addresses on the list, at most 5 per address per hour.
// - The page answers the same whether or not an address is on the list.
// - Only a hash of the token is stored; it is valid for 15 minutes and works once.

const LINK_MINUTES = 15;
const MAX_PER_HOUR = 5;

type Pending = { email: string; exp: number; next: string };
const key = async (token: string) => `login-link:${b64url(await sha256(token))}`;

const safeNext = (next: string | null | undefined) => (next && next.startsWith("/") && !next.startsWith("//") ? next : "/");

/** Returns true if a link was sent. Callers show the same message either way. */
export async function requestLoginLink(emailRaw: string, baseUrl: string, next?: string | null): Promise<boolean> {
  const email = emailRaw.trim().toLowerCase();
  if (!emailLoginAvailable() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !isAllowed(email)) return false;
  if ((await counter.incr(`login-rate:${email}`, 1, 3600)) > MAX_PER_HOUR) return false;
  const c = imapConfig();
  if (!c) return false;

  const token = randomToken(32);
  await kv.set(await key(token), { email, exp: Date.now() + LINK_MINUTES * 60_000, next: safeNext(next) } satisfies Pending);
  const link = `${baseUrl.replace(/\/$/, "")}/login/verify?token=${encodeURIComponent(token)}`;
  await smtpSend(c, {
    to: email,
    toName: email,
    subject: "Your Valuemize Agent Studio sign-in link",
    text: `Hello,

use this link to sign in to Valuemize Agent Studio. It works once and expires in ${LINK_MINUTES} minutes:

${link}

If you did not ask for it, you can ignore this e-mail.

Valuemize Agent Studio`,
  });
  return true;
}

/** The address a valid, unused link belongs to (without using it up), or null. */
export async function peekLoginLink(token: string): Promise<Pending | null> {
  if (!token) return null;
  const p = await kv.get<Pending>(await key(token));
  return p && p.exp > Date.now() && isAllowed(p.email) ? p : null;
}

/** Use the link up and return who it signs in, or null if it is invalid, used or expired. */
export async function consumeLoginLink(token: string): Promise<Pending | null> {
  const k = await key(token);
  // atomic claim: only the first request with this token gets 1
  if ((await counter.incr(`${k}:used`, 1, (LINK_MINUTES + 5) * 60)) !== 1) return null;
  const p = await peekLoginLink(token);
  await kv.del(k);
  return p;
}
