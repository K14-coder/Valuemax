import "server-only";
import { appSecret, microsoftConfigured } from "../auth";
import { decrypt, encrypt, sha256, b64url } from "../crypto";
import { db, kv, nowIso } from "../store";
import { annualPartVolume } from "../costing";
import { rfqPdf } from "../pdf";
import type { InboxMail, MailAttachment, OutboxMail } from "../types";
import { imapConfig, imapConfigured, imapFetchRecent, smtpSend } from "./imap";
import { getMe, listInbox, refreshTokens, sendMail, type TokenResponse } from "./microsoft";

// The agent mailbox: one per deployment, shared by the team. Two ways to reach it:
// - "imap": any provider with IMAP/SMTP and an app password (Gmail, Infomaniak, GMX, ...),
//   configured with MAILBOX_ADDRESS + MAIL_PASSWORD in Vercel. Used whenever MAIL_PASSWORD is set.
// - "outlook": an Outlook.com mailbox via Microsoft OAuth + Graph (needs a Microsoft app).
//
// Safety rules enforced here:
// - the app only sends from MAILBOX_ADDRESS and only imports mail addressed to it,
// - test mode is the default: every enquiry goes to our own mailbox, not to the supplier,
//   until MAIL_LIVE_SEND=true is set in the Vercel project,
// - reserved demo addresses (*.example) are never sent to.

const KEY = "mailbox";
const SYNC_DAYS = 14;
const MAX_BODY = 20_000;

type SyncInfo = { lastSyncAt: string | null; lastSyncResult: string | null };
const IMAP_SYNC_KEY = "mailbox-imap-sync";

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
      provider: "imap" | "outlook";
      email: string;
      name: string;
      connectedAt: string | null;
      connectedBy: string;
      lastSyncAt: string | null;
      lastSyncResult: string | null;
      liveSend: boolean;
    };

export const liveSend = () => process.env.MAIL_LIVE_SEND === "true";

/** The only mailbox the app may connect to. Any other account is refused at connect time. */
export const MAILBOX_ADDRESS = (process.env.MAILBOX_ADDRESS || "valuemax2026@outlook.com").trim().toLowerCase();

export class WrongMailboxError extends Error {
  constructor(email: string) {
    super(`${email} is not the agent mailbox. On Microsoft's page, choose ${MAILBOX_ADDRESS}.`);
    this.name = "WrongMailboxError";
  }
}

export async function mailboxStatus(): Promise<MailboxStatus> {
  if (imapConfigured()) {
    let address: string;
    try {
      address = imapConfig()!.address;
    } catch (e) {
      return { connected: false, available: false, reason: (e as Error).message, mailboxAddress: process.env.MAILBOX_ADDRESS ?? "" };
    }
    const sync = (await kv.get<SyncInfo>(IMAP_SYNC_KEY)) ?? { lastSyncAt: null, lastSyncResult: null };
    return {
      connected: true,
      available: true,
      provider: "imap",
      email: address,
      name: "Valuemize Agent Studio",
      connectedAt: null,
      connectedBy: "the Vercel settings (MAIL_PASSWORD)",
      ...sync,
      liveSend: liveSend(),
    };
  }
  if (!microsoftConfigured())
    return {
      connected: false,
      available: false,
      reason: "No mailbox is set up yet: add MAILBOX_ADDRESS, MAIL_PROVIDER and MAIL_PASSWORD in Vercel (see the README).",
      mailboxAddress: MAILBOX_ADDRESS,
    };
  const s = await kv.get<Stored>(KEY);
  if (!s || s.email !== MAILBOX_ADDRESS) return { connected: false, available: true, reason: null, mailboxAddress: MAILBOX_ADDRESS };
  return {
    connected: true,
    available: true,
    provider: "outlook",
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
  if (!microsoftConfigured()) throw new Error("The Microsoft app is not set up (MS_CLIENT_ID, MS_CLIENT_SECRET).");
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

type Incoming = {
  id: string;
  receivedAt: string;
  from: string;
  fromName: string;
  subject: string;
  body: string;
  messageId: string | null;
  conversationId: string | null; // Outlook conversation
  references: string[]; // In-Reply-To / References (IMAP)
  source: "imap" | "outlook";
  attachments: MailAttachment[];
};

async function fetchIncoming(): Promise<{ messages: Incoming[]; done: (result: string) => Promise<void> }> {
  const c = imapConfig();
  if (c) {
    const mails = await imapFetchRecent(c, SYNC_DAYS);
    const messages: Incoming[] = [];
    for (const m of mails)
      messages.push({
        id: `im-${b64url(await sha256(m.key)).slice(0, 20)}`,
        receivedAt: m.receivedAt, from: m.from, fromName: m.fromName, subject: m.subject, body: m.body,
        messageId: m.messageId, conversationId: null, references: m.references, source: "imap", attachments: m.attachments ?? [],
      });
    return { messages, done: (r) => kv.set(IMAP_SYNC_KEY, { lastSyncAt: nowIso(), lastSyncResult: r } satisfies SyncInfo) };
  }
  const { token, s } = await accessToken();
  const since = new Date(Date.now() - SYNC_DAYS * 86400_000).toISOString();
  const messages: Incoming[] = [];
  for (const msg of await listInbox(token, since)) {
    if (!msg.from) continue;
    messages.push({
      id: await mailId(msg.id),
      receivedAt: msg.receivedDateTime,
      from: msg.from.emailAddress.address,
      fromName: msg.from.emailAddress.name || msg.from.emailAddress.address,
      subject: msg.subject || "(no subject)",
      body: msg.body.content,
      messageId: msg.internetMessageId,
      conversationId: msg.conversationId,
      references: [],
      source: "outlook",
      attachments: [], // Graph attachments are not fetched
    });
  }
  return { messages, done: (r) => kv.set(KEY, { ...s, lastSyncAt: nowIso(), lastSyncResult: r }) };
}

/** Import new mail addressed to the agent mailbox. Already-imported messages are skipped. */
export async function syncInbox(): Promise<{ imported: number; skipped: number }> {
  const [{ messages, done }, inbox, outbox] = await Promise.all([fetchIncoming(), db.all("inbox"), db.all("outbox")]);
  const have = new Set(inbox.map((m) => m.id));
  const sent = outbox.filter((o) => o.delivery);
  const ourIds = new Set(sent.map((o) => o.delivery!.internetMessageId));
  const byConversation = new Map(sent.map((o) => [o.delivery!.conversationId, o]));
  const byMessageId = new Map(sent.map((o) => [o.delivery!.internetMessageId, o]));

  const fresh: InboxMail[] = [];
  const replies = new Map<string, OutboxMail>();
  let skipped = 0;
  for (const msg of messages) {
    // our own test sends land in this inbox too; skip those, keep real replies
    if (have.has(msg.id) || (msg.messageId && ourIds.has(msg.messageId))) {
      skipped++;
      continue;
    }
    const enquiry =
      (msg.conversationId ? byConversation.get(msg.conversationId) : undefined) ??
      msg.references.map((r) => byMessageId.get(r)).find(Boolean);
    fresh.push({
      id: msg.id,
      receivedAt: msg.receivedAt,
      from: msg.from,
      fromName: msg.fromName,
      subject: msg.subject,
      body: msg.body.slice(0, MAX_BODY),
      processed: false,
      source: msg.source,
      conversationId: msg.conversationId,
      relatedEnquiryId: enquiry?.id ?? null,
      ...(msg.attachments?.length ? { attachments: msg.attachments } : {}),
    });
    if (enquiry && !enquiry.replyMailId && !replies.has(enquiry.id)) replies.set(enquiry.id, { ...enquiry, replyMailId: msg.id, updatedAt: nowIso() });
  }
  if (fresh.length) await db.put("inbox", ...fresh);
  if (replies.size) await db.put("outbox", ...replies.values());
  await done(`${fresh.length} new, ${skipped} already known`);
  return { imported: fresh.length, skipped };
}

/** Send an approved enquiry through the mailbox. In test mode it goes to our own address. */
export async function deliver(m: OutboxMail): Promise<NonNullable<OutboxMail["delivery"]>> {
  const live = liveSend();
  if (live && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(m.to))
    throw new Error(`"${m.to}" is not an e-mail address. Enter the supplier's real address.`);
  if (live && /\.example$/i.test(m.to.split("@")[1] ?? ""))
    throw new Error(`${m.to} is a demo address and cannot receive mail. Enter the supplier's real address.`);

  const c = imapConfig();
  if (c) {
    const to = live ? m.to : c.address;
    const { subject, body } = testWrap(m, live, c.address);
    const pdf = await enquiryPdf(m);
    const messageId = await smtpSend(c, {
      to,
      toName: live ? m.toName : "Valuemize Agent Studio",
      subject,
      text: body,
      attachments: pdf ? [{ filename: pdf.filename, content: pdf.content }] : undefined,
    });
    return { mode: live ? "live" : "test", deliveredTo: to, conversationId: messageId, internetMessageId: messageId };
  }

  const { token, s } = await accessToken();
  const to = live ? m.to : s.email;
  const { subject, body } = testWrap(m, live, s.email);
  const r = await sendMail(token, { to, toName: live ? m.toName : s.name, subject, body });
  return { mode: live ? "live" : "test", deliveredTo: to, ...r };
}

/** The RFQ document for an enquiry about a part (attached to the mail). */
export async function enquiryPdf(m: OutboxMail): Promise<{ filename: string; content: Uint8Array } | null> {
  if (!m.partId) return null;
  const [parts, materials, variants] = await Promise.all([db.all("parts"), db.all("materials"), db.all("variants")]);
  const part = parts.find((p) => p.id === m.partId);
  if (!part) return null;
  const world = { parts: new Map(parts.map((p) => [p.id, p])), materials: new Map(materials.map((x) => [x.id, x])), variants };
  const rfqNumber = `RFQ-${part.partNumber}-${m.id.slice(-5).toUpperCase()}`;
  const content = await rfqPdf({
    rfqNumber,
    supplierName: m.toName,
    partNumber: part.partNumber,
    partName: part.name,
    commodity: part.commodity,
    annualVolume: annualPartVolume(world).get(part.id) ?? 0,
    usedIn: variants.filter((v) => v.bom.some((l) => l.partId === part.id)).map((v) => v.name),
    targetPrice: part.status === "new" ? part.price : null,
  });
  return { filename: `${rfqNumber}.pdf`, content };
}

/** Real mail can be injected for testing only over IMAP/SMTP, and only in test mode. */
export async function canSendTestMail() {
  return !liveSend() && imapConfigured() && (await mailboxStatus()).connected;
}

/**
 * Test helper: send a real e-mail into the agent mailbox, e.g. a supplier reply threaded on an
 * enquiry we sent, or a price notice. It always goes from and to MAILBOX_ADDRESS (the display name
 * can name the pretend sender), and only while test mode is on. It arrives with the next sync.
 */
export async function sendTestMail(m: {
  fromName: string;
  subject: string;
  body: string;
  inReplyTo?: string;
  attachments?: { filename: string; content: Uint8Array }[];
}) {
  if (liveSend()) throw new Error("Test mails are only available while test mode is on.");
  const c = imapConfig();
  if (!c) throw new Error("Test mails need the IMAP/SMTP mailbox.");
  return smtpSend(c, {
    to: c.address,
    toName: "Valuemize Agent Studio",
    fromName: m.fromName,
    subject: m.subject,
    text: m.body,
    inReplyTo: m.inReplyTo,
    attachments: m.attachments,
  });
}

function testWrap(m: OutboxMail, live: boolean, own: string) {
  if (live) return { subject: m.subject, body: m.body };
  return {
    subject: `[TEST for ${m.to}] ${m.subject}`,
    body: `TEST MODE: Valuemize Agent Studio sent this to its own mailbox (${own}) instead of ${m.toName} <${m.to}>. Reply to this mail to test the follow-up step.\n\n---\n\n${m.body}`,
  };
}
