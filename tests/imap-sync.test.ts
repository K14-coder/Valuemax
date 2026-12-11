// Sync over IMAP: our own test copy is skipped, a reply is linked to its enquiry through
// In-Reply-To / References, and nothing is imported twice. The IMAP fetch is replaced by a fake.
import { test, mock, before } from "node:test";
import assert from "node:assert/strict";

const OWN = "agent-studio.test@gmail.com";
process.env.MAILBOX_ADDRESS = OWN;
process.env.MAIL_PASSWORD = "x";
process.env.MAIL_PROVIDER = "gmail";
delete process.env.REDIS_URL;
delete process.env.KV_REST_API_URL;

type Fetched = { key: string; messageId: string | null; references: string[]; receivedAt: string; from: string; fromName: string; subject: string; body: string };
let inbox: Fetched[] = [];
const sent: { to: string; subject: string }[] = [];

before(async () => {
  const real = await import("../src/lib/mail/imap");
  mock.module("../src/lib/mail/imap.ts", {
    namedExports: {
      ...real,
      imapFetchRecent: async () => inbox,
      smtpSend: async (_c: unknown, m: { to: string; subject: string }) => {
        sent.push(m);
        return `<agent-studio-${sent.length}@gmail.com>`;
      },
    },
  });
});

test("IMAP sync links the reply to its enquiry", async () => {
  const mb = await import("../src/lib/mail/mailbox");
  const { db } = await import("../src/lib/store");
  const enquiry = {
    id: "out-1", createdAt: "", updatedAt: "", runId: null, partId: "p-1090", supplierId: "sup-kwr",
    to: "vertrieb@kupferwerk-rhein.example", toName: "Kupferwerk", subject: "VM-1090", body: "Dear team", reasoning: "", status: "draft" as const,
  };
  const delivery = await mb.deliver(enquiry);
  assert.equal(sent[0].to, OWN);
  await db.put("outbox", { ...enquiry, status: "sent", delivery });

  const base = { receivedAt: "2026-11-29T10:00:00.000Z", from: OWN, fromName: "Agent Studio", body: "x" };
  inbox = [
    { ...base, key: delivery.internetMessageId, messageId: delivery.internetMessageId, references: [], subject: "[TEST for …] VM-1090" },
    { ...base, key: "<reply@gmail.com>", messageId: "<reply@gmail.com>", references: [delivery.internetMessageId], subject: "RE: [TEST for …] VM-1090", body: "Unit price EUR 40" },
    { ...base, key: "<news@x>", messageId: "<news@x>", references: [], from: "news@metals.com", subject: "Copper +5 %" },
  ];
  assert.deepEqual(await mb.syncInbox(), { imported: 2, skipped: 1 });
  const imported = (await db.all("inbox")).filter((m) => m.source === "imap");
  const reply = imported.find((m) => m.subject.startsWith("RE:"))!;
  assert.equal(reply.relatedEnquiryId, "out-1");
  assert.equal((await db.get("outbox", "out-1"))?.replyMailId, reply.id);
  assert.deepEqual(await mb.syncInbox(), { imported: 0, skipped: 3 });
  const st = await mb.mailboxStatus();
  assert.ok(st.connected && st.lastSyncResult === "0 new, 3 already known");
});
