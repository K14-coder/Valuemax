import "server-only";
import { cookies } from "next/headers";
import { authEnabled, readSession, SESSION_COOKIE, type Session } from "./auth";

export async function getSession(): Promise<Session | null> {
  return readSession((await cookies()).get(SESSION_COOKIE)?.value);
}

/**
 * For server actions that touch the real mailbox. With team sign-in on, a signed-in member is
 * required; with it off the site is public by choice, so anyone may act (returns null).
 */
export async function requireMailboxUser(): Promise<Session | null> {
  if (!authEnabled()) return null;
  const s = await getSession();
  if (!s) throw new Error("Please sign in first.");
  return s;
}
