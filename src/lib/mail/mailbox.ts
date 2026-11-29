import "server-only";
import { appSecret, authEnabled } from "../auth";
import { decrypt, encrypt, sha256, b64url } from "../crypto";
import { db, kv, nowIso } from "../store";
import type { InboxMail, OutboxMail } from "../types";
import { getMe, listInbox, refreshTokens, sendMail, type TokenResponse } from "./microsoft";

// The connected Outlook mailbox: one per deployment, shared by the team.
//
// Safety rules enforced here:
// - real-mailbox features only work when team sign-in is on (the site is otherwise public),
// - test mode is the default: every enquiry goes to our own mailbox, not to the supplier,
//   until MAIL_LIVE_SEND=true is set in the Vercel project,
// - reserved demo addresses (*.example) are never sent to.

const KEY = "mailbox";
const SYNC_DAYS = 14;
const MAX_BODY = 20_000;

type Stored = {
  email: string;
  name: string;
  connectedAt: string;
  connectedBy: string;
  refreshToken: string; // encrypted
  accessToken: string; // encrypted
  accessExpiresAt: number;
  lastSyncAt: string | null;
  lastSyncResult: string | null;
};

export type MailboxStatus =
  | { connected: false; available: boolean; reason: string | null; mailboxAddress: string }
  | {
      connected: true;
      available: true;
      email: string;
      name: string;
      connectedAt: string;
      connectedBy: string;
      lastSyncAt: string | null;
      lastSyncResult: string | null;
      liveSend: boolean;
    };

export const liveSend = () => process.env.MAIL_LIVE_SEND === "true";

/** The only mailbox Valuemax may connect to. Any other account is refused at connect time. */
export const MAILBOX_ADDRESS = (process.env.MAILBOX_ADDRESS || "valuemax2026@outlook.com").trim().toLowerCase();

export class WrongMailboxError extends Error {
  constructor(email: string) {
    super(`${email} is not the Valuemax mailbox. On Microsoft's page, choose ${MAILBOX_ADDRESS}.`);
    this.name = "WrongMailboxError";
  }
}

export async function mailboxStatus(): Promise<MailboxStatus> {
  if (!authEnabled())
    return {
      connected: false,
      available: false,
      reason: "Turn on team sign-in first (MS_CLIENT_ID, MS_CLIENT_SECRET and AUTH_ALLOWED_EMAILS in Vercel), so strangers cannot read the mailbox.",
      mailboxAddress: MAILBOX_ADDRESS,
    };
  const s = await kv.get<Stored>(KEY);
  if (!s || s.email !== MAILBOX_ADDRESS) return { connected: false, available: true, reason: null, mailboxAddress: MAILBOX_ADDRESS };
  return {
    connected: true,
    available: true,
    email: s.email,
    name: s.name,
    connectedAt: s.connectedAt,
    connectedBy: s.connectedBy,
    lastSyncAt: s.lastSyncAt,
    lastSyncResult: s.lastSyncResult,
    liveSend: liveSend(),
  };
}

export async function saveConnection(t: TokenResponse, connectedBy: string) {
  if (!t.refresh_token) throw new Error("Microsoft did not return a refresh token (offline_access missing).");
  const me = await getMe(t.access_token);
  if (me.email !== MAILBOX_ADDRESS) throw new WrongMailboxError(me.email);
  const secret = appSecret();
  await kv.set(KEY, {
    email: me.email,
    name: me.name,
    connectedAt: nowIso(),
    connectedBy,
    refreshToken: await encrypt(t.refresh_token, secret),
    accessToken: await encrypt(t.access_token, secret),
    accessExpiresAt: Date.now() + (t.expires_in - 120) * 1000,
    lastSyncAt: null,
    lastSyncResult: null,
  } satisfies Stored);
  return me;
}

export async function disconnect() {
  await kv.del(KEY);
}

async function accessToken(): Promise<{ token: string; s: Stored }> {
  if (!authEnabled()) throw new Error("Team sign-in is off; the mailbox is disabled.");
  const s = await kv.get<Stored>(KEY);
  if (!s) throw new Error("No mailbox connected.");
  if (s.email !== MAILBOX_ADDRESS) throw new WrongMailboxError(s.email);
  const secret = appSecret();
  if (s.accessExpiresAt > Date.now()) return { token: await decrypt(s.accessToken, secret), s };
  const t = await refreshTokens(await decrypt(s.refreshToken, secret));
  const next: Stored = {
    ...s,
    accessToken: await encrypt(t.access_token, secret),
    // Microsoft rotates refresh tokens; keep the newest one
    refreshToken: t.refresh_token ? await encrypt(t.refresh_token, secret) : s.refreshToken,
    accessExpiresAt: Date.now() + (t.expires_in - 120) * 1000,
  };
  await kv.set(KEY, next);
  return { token: t.access_token, s: next };
}

async function mailId(graphId: string) {
  return `ms-${b64url(await sha256(graphId)).slice(0, 20)}`;
}

/** Import new messages from the Outlook inbox. Already-imported messages are skipped. */
export async function syncInbox(): Promise<{ imported: number; skipped: number }> {
  const { token, s } = await accessToken();
  const since = new Date(Date.now() - SYNC_DAYS * 86400_000).toISOString();
  const [messages, inbox, outbox] = await Promise.all([listInbox(token, since), db.all("inbox"), db.all("outbox")]);
  const have = new Set(inbox.map((m) => m.id));
  const ourIds = new Set(outbox.map((o) => o.delivery?.internetMessageId).filter(Boolean));
  const byConversation = new Map(outbox.filter((o) => o.delivery).map((o) => [o.delivery!.conversationId, o]));

  const fresh: InboxMail[] = [];
  const replies: OutboxMail[] = [];
  let skipped = 0;
  for (const msg of messages) {
    const id = await mailId(msg.id);
    // our own test sends land in this inbox too; skip those, keep real replies
    if (have.has(id) || !msg.from || ourIds.has(msg.internetMessageId)) {
      skipped++;
      continue;
    }
    const enquiry = byConversation.get(msg.conversationId);
    fresh.push({
      id,
      receivedAt: msg.receivedDateTime,
      from: msg.from.emailAddress.address,
      fromName: msg.from.emailAddress.name || msg.from.emailAddress.address,
      subject: msg.subject || "(no subject)",
      body: msg.body.content.slice(0, MAX_BODY),
      processed: false,
      source: "outlook",
      conversationId: msg.conversationId,
      relatedEnquiryId: enquiry?.id ?? null,
    });
    if (enquiry && !enquiry.replyMailId) replies.push({ ...enquiry, replyMailId: id, updatedAt: nowIso() });
  }
  if (fresh.length) await db.put("inbox", ...fresh);
  if (replies.length) await db.put("outbox", ...replies);
  await kv.set(KEY, { ...s, lastSyncAt: nowIso(), lastSyncResult: `${fresh.length} new, ${skipped} already known` });
  return { imported: fresh.length, skipped };
}

/** Send an approved enquiry through the mailbox. In test mode it goes to our own address. */
export async function deliver(m: OutboxMail): Promise<NonNullable<OutboxMail["delivery"]>> {
  const { token, s } = await accessToken();
  const live = liveSend();
  if (live && /\.example$/i.test(m.to.split("@")[1] ?? ""))
    throw new Error(`${m.to} is a demo address and cannot receive mail. Enter the supplier's real address.`);
  const to = live ? m.to : s.email;
  const subject = live ? m.subject : `[TEST for ${m.to}] ${m.subject}`;
  const body = live
    ? m.body
    : `TEST MODE: Valuemax sent this to its own mailbox instead of ${m.toName} <${m.to}>. Reply to this mail to test the follow-up step.\n\n---\n\n${m.body}`;
  const r = await sendMail(token, { to, toName: live ? m.toName : s.name, subject, body });
  return { mode: live ? "live" : "test", deliveredTo: to, ...r };
}
