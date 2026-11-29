import "server-only";
import { ImapFlow } from "imapflow";
import { simpleParser, type AddressObject } from "mailparser";
import nodemailer from "nodemailer";
import { randomToken } from "../crypto";

// A mailbox reached over standard IMAP (read) and SMTP (send) with an app password,
// e.g. Gmail, an Infomaniak mailbox or GMX. Configured entirely in Vercel:
//   MAILBOX_ADDRESS  the only address Valuemax sends from and reads mail for
//   MAIL_PASSWORD    the mailbox's (app) password; entered by the owner, never in the repo
//   MAIL_PROVIDER    gmail | infomaniak | gmx (or MAIL_IMAP_HOST / MAIL_SMTP_HOST for others)
//   MAIL_USER        login name if it differs from MAILBOX_ADDRESS

type Server = { host: string; port: number };
const PRESETS: Record<string, { imap: Server; smtp: Server; savesSent: boolean }> = {
  // Gmail files SMTP-sent mail in "Sent" itself; the others need an IMAP copy
  gmail: { imap: { host: "imap.gmail.com", port: 993 }, smtp: { host: "smtp.gmail.com", port: 465 }, savesSent: true },
  infomaniak: { imap: { host: "mail.infomaniak.com", port: 993 }, smtp: { host: "mail.infomaniak.com", port: 465 }, savesSent: false },
  gmx: { imap: { host: "imap.gmx.net", port: 993 }, smtp: { host: "mail.gmx.net", port: 465 }, savesSent: false },
};

function providerFor(address: string): string | null {
  const explicit = process.env.MAIL_PROVIDER?.trim().toLowerCase();
  if (explicit) return explicit;
  const domain = address.split("@")[1] ?? "";
  if (/^(gmail|googlemail)\.com$/.test(domain)) return "gmail";
  if (/^gmx\./.test(domain)) return "gmx";
  if (/^(ik\.me|etik\.com|ikmail\.com)$/.test(domain)) return "infomaniak";
  return null;
}

export type ImapConfig = {
  address: string;
  user: string;
  pass: string;
  imap: Server;
  smtp: Server;
  savesSent: boolean;
};

/** null when not configured; throws when half-configured so the mistake is visible. */
export function imapConfig(): ImapConfig | null {
  const pass = process.env.MAIL_PASSWORD;
  if (!pass) return null;
  const address = process.env.MAILBOX_ADDRESS?.trim().toLowerCase();
  if (!address || !address.includes("@")) throw new Error("MAIL_PASSWORD is set but MAILBOX_ADDRESS is missing.");
  const preset = PRESETS[providerFor(address) ?? ""];
  const imapHost = process.env.MAIL_IMAP_HOST?.trim() || preset?.imap.host;
  const smtpHost = process.env.MAIL_SMTP_HOST?.trim() || preset?.smtp.host;
  if (!imapHost || !smtpHost)
    throw new Error(`Unknown mail provider for ${address}: set MAIL_PROVIDER (gmail, infomaniak, gmx) or MAIL_IMAP_HOST and MAIL_SMTP_HOST.`);
  return {
    address,
    user: process.env.MAIL_USER?.trim() || address,
    pass,
    imap: { host: imapHost, port: Number(process.env.MAIL_IMAP_PORT) || preset?.imap.port || 993 },
    smtp: { host: smtpHost, port: Number(process.env.MAIL_SMTP_PORT) || preset?.smtp.port || 465 },
    savesSent: preset?.savesSent ?? false,
  };
}

export const imapConfigured = () => Boolean(process.env.MAIL_PASSWORD);

// only for the local test server's self-signed certificate; ignored in production
const insecureTls = () =>
  process.env.NODE_ENV !== "production" && process.env.MAIL_TLS_INSECURE === "true" ? { rejectUnauthorized: false } : undefined;

function client(c: ImapConfig) {
  return new ImapFlow({
    host: c.imap.host,
    port: c.imap.port,
    secure: c.imap.port === 993,
    auth: { user: c.user, pass: c.pass },
    logger: false,
    tls: insecureTls(),
  });
}

export type FetchedMail = {
  key: string; // stable id for de-duplication
  messageId: string | null;
  references: string[]; // In-Reply-To + References, to link replies to our enquiries
  receivedAt: string;
  from: string;
  fromName: string;
  subject: string;
  body: string;
};

const addresses = (a: AddressObject | AddressObject[] | undefined) =>
  (Array.isArray(a) ? a : a ? [a] : []).flatMap((o) => o.value.map((v) => (v.address ?? "").toLowerCase()));

/**
 * Parse one raw message. Returns null unless it is addressed (To or Cc) exactly to `address`:
 * IMAP's TO search matches substrings ("x@a.com" also finds "max@a.com"), so this is the real filter.
 */
export async function parseInboxMessage(source: Buffer, address: string, uid: number, internalDate: Date | null): Promise<FetchedMail | null> {
  const m = await simpleParser(source);
  if (![...addresses(m.to), ...addresses(m.cc)].includes(address.toLowerCase())) return null;
  const refs = [m.inReplyTo, ...(Array.isArray(m.references) ? m.references : m.references ? [m.references] : [])].filter(
    (x): x is string => Boolean(x),
  );
  const sender = m.from?.value[0];
  return {
    key: m.messageId || `uid-${uid}`,
    messageId: m.messageId ?? null,
    references: refs,
    receivedAt: (m.date ?? internalDate ?? new Date()).toISOString(),
    from: (sender?.address ?? "unknown").toLowerCase(),
    fromName: sender?.name || sender?.address || "Unknown sender",
    subject: m.subject || "(no subject)",
    body: m.text ?? "",
  };
}

/** Messages in INBOX from the last `days` days that are addressed (To or Cc) to MAILBOX_ADDRESS. */
export async function imapFetchRecent(c: ImapConfig, days: number, max = 50): Promise<FetchedMail[]> {
  const imap = client(c);
  await imap.connect();
  const out: FetchedMail[] = [];
  try {
    const lock = await imap.getMailboxLock("INBOX");
    try {
      const since = new Date(Date.now() - days * 86400_000);
      const uids = await imap.search({ since, or: [{ to: c.address }, { cc: c.address }] }, { uid: true });
      if (!uids || !uids.length) return out;
      // source is fetched with BODY.PEEK, so messages stay unread in the mailbox
      for await (const msg of imap.fetch(uids.slice(-max), { uid: true, source: { maxLength: 2_000_000 }, internalDate: true }, { uid: true })) {
        if (!msg.source) continue;
        const mail = await parseInboxMessage(msg.source, c.address, msg.uid, msg.internalDate instanceof Date ? msg.internalDate : null);
        if (mail) out.push(mail);
      }
    } finally {
      lock.release();
    }
  } finally {
    await imap.logout().catch(() => imap.close());
  }
  return out;
}

/** Send one plain-text mail. From is always MAILBOX_ADDRESS. Returns the Message-ID we set. */
export async function smtpSend(c: ImapConfig, m: { to: string; toName: string; subject: string; text: string }) {
  const messageId = `<valuemax-${randomToken(12)}@${c.address.split("@")[1]}>`;
  const message = {
    from: { name: "Valuemax", address: c.address },
    to: { name: m.toName, address: m.to },
    subject: m.subject,
    text: m.text,
    messageId,
  };
  // build the raw message once: it is sent over SMTP and filed in "Sent" over IMAP
  const raw = (await nodemailer.createTransport({ streamTransport: true, buffer: true }).sendMail(message)).message as Buffer;
  const smtp = nodemailer.createTransport({
    host: c.smtp.host,
    port: c.smtp.port,
    secure: c.smtp.port === 465,
    auth: { user: c.user, pass: c.pass },
    tls: insecureTls(),
  });
  await smtp.sendMail({ envelope: { from: c.address, to: [m.to] }, raw });
  if (!c.savesSent) await fileInSent(c, raw).catch((e) => console.error("[valuemax] could not file sent mail", e));
  return messageId;
}

async function fileInSent(c: ImapConfig, raw: Buffer) {
  const imap = client(c);
  await imap.connect();
  try {
    const boxes = await imap.list();
    const sent = boxes.find((b) => b.specialUse === "\\Sent") ?? boxes.find((b) => /^(sent|sent items|gesendet)/i.test(b.name));
    if (sent) await imap.append(sent.path, raw, ["\\Seen"]);
  } finally {
    await imap.logout().catch(() => imap.close());
  }
}
