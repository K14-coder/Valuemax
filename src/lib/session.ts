import "server-only";
import { cookies } from "next/headers";
import { authEnabled, readSession, SESSION_COOKIE, type Session } from "./auth";

export async function getSession(): Promise<Session | null> {
  return readSession((await cookies()).get(SESSION_COOKIE)?.value);
}

/** For server actions that touch the real mailbox: signed-in team member required. */
export async function requireMailboxUser(): Promise<Session> {
  if (!authEnabled()) throw new Error("Team sign-in is off; the real mailbox is disabled.");
  const s = await getSession();
  if (!s) throw new Error("Please sign in first.");
  return s;
}
