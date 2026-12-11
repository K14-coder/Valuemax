// The Outlook mailbox flow against a fake Microsoft identity platform + Graph API.
import { test, before } from "node:test";
import assert from "node:assert/strict";

process.env.MS_CLIENT_ID = "test-client";
process.env.MS_CLIENT_SECRET = "test-secret";
delete process.env.AUTH_ALLOWED_EMAILS; // sign-in off: the mailbox must work on a public site
delete process.env.REDIS_URL;
delete process.env.KV_REST_API_URL;
delete process.env.MAIL_LIVE_SEND;

const OWN = "valuemax2026@outlook.com";
type Sent = { to: string; subject: string; body: string };
const sent: Sent[] = [];
let inboxMessages: unknown[] = [];

before(() => {
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
    if (url.includes("/oauth2/v2.0/token"))
      return json({ access_token: "access-2", refresh_token: "refresh-2", expires_in: 3600, scope: "Mail.Send" });
    if (url.includes("/me?")) return json({ mail: null, userPrincipalName: OWN, displayName: "Agent Studio" });
    if (url.endsWith("/me/messages") && init?.method === "POST") {
      const b = JSON.parse(String(init.body));
      sent.push({ to: b.toRecipients[0].emailAddress.address, subject: b.subject, body: b.body.content });
      return json({ id: `draft-${sent.length}`, conversationId: `conv-${sent.length}`, internetMessageId: `<msg-${sent.length}@outlook.com>` }, 201);
    }
    if (url.includes("/send")) return new Response(null, { status: 202 });
    if (url.includes("/mailFolders/inbox/messages")) return json({ value: inboxMessages });
    throw new Error(`unexpected fetch ${url}`);
  }) as typeof fetch;
});

test("connect, send in test mode, ignore our own copy, link the reply", async () => {
  const mb = await import("../src/lib/mail/mailbox");
  const { db } = await import("../src/lib/store");

  assert.equal((await mb.mailboxStatus()).connected, false);
  await mb.saveConnection({ access_token: "access-1", refresh_token: "refresh-1", expires_in: 3600, scope: "" }, "team@example.com");
  const st = await mb.mailboxStatus();
  assert.ok(st.connected && st.email === OWN && !st.liveSend);

  // tokens are stored encrypted
  const { kv } = await import("../src/lib/store");
  const raw = JSON.stringify(await kv.get("mailbox"));
  assert.ok(!raw.includes("refresh-1") && !raw.includes("access-1"));

  const enquiry = {
    id: "out-1", createdAt: "", updatedAt: "", runId: null, partId: "p-1", supplierId: "sup-1",
    to: "sales@kupferwerk.example", toName: "Kupferwerk", subject: "VM-1090 price review", body: "Dear team", reasoning: "", status: "draft" as const,
  };
  const delivery = await mb.deliver(enquiry);
  assert.equal(delivery.mode, "test");
  assert.equal(sent[0].to, OWN, "test mode must deliver to our own mailbox");
  assert.match(sent[0].subject, /^\[TEST for sales@kupferwerk\.example\]/);
  await db.put("outbox", { ...enquiry, status: "sent", delivery });

  inboxMessages = [
    // our own test copy arriving in the inbox: must be skipped
    { id: "g1", subject: sent[0].subject, receivedDateTime: "2026-11-29T10:00:00Z", conversationId: delivery.conversationId,
      internetMessageId: delivery.internetMessageId, from: { emailAddress: { address: OWN, name: "Agent Studio" } }, body: { contentType: "text", content: "x" } },
    // the reply in the same conversation: imported and linked to the enquiry
    { id: "g2", subject: "RE: " + sent[0].subject, receivedDateTime: "2026-11-29T11:00:00Z", conversationId: delivery.conversationId,
      internetMessageId: "<reply@outlook.com>", from: { emailAddress: { address: OWN, name: "Agent Studio" } }, body: { contentType: "text", content: "Unit price EUR 40" } },
    // unrelated new mail
    { id: "g3", subject: "Copper up 5 %", receivedDateTime: "2026-11-29T12:00:00Z", conversationId: "other",
      internetMessageId: "<n@x>", from: { emailAddress: { address: "news@metals.com", name: "Metals" } }, body: { contentType: "text", content: "copper +5 %" } },
  ];
  const r1 = await mb.syncInbox();
  assert.deepEqual(r1, { imported: 2, skipped: 1 });
  const inbox = (await db.all("inbox")).filter((m) => m.source === "outlook");
  const reply = inbox.find((m) => m.subject.startsWith("RE:"))!;
  assert.equal(reply.relatedEnquiryId, "out-1");
  assert.equal((await db.get("outbox", "out-1"))?.replyMailId, reply.id);

  // syncing again imports nothing twice
  assert.deepEqual(await mb.syncInbox(), { imported: 0, skipped: 3 });
});

test("live mode refuses reserved demo addresses", async () => {
  const mb = await import("../src/lib/mail/mailbox");
  process.env.MAIL_LIVE_SEND = "true";
  try {
    await assert.rejects(
      mb.deliver({ id: "o", createdAt: "", updatedAt: "", runId: null, partId: null, supplierId: null, to: "a@b.example", toName: "A", subject: "s", body: "b", reasoning: "", status: "draft" }),
      /demo address/,
    );
  } finally {
    delete process.env.MAIL_LIVE_SEND;
  }
});

test("an expired access token is refreshed and the rotated refresh token kept", async () => {
  const mb = await import("../src/lib/mail/mailbox");
  const { kv } = await import("../src/lib/store");
  const { decrypt } = await import("../src/lib/crypto");
  const s = (await kv.get<{ accessExpiresAt: number; refreshToken: string }>("mailbox"))!;
  await kv.set("mailbox", { ...s, accessExpiresAt: Date.now() - 1000 });
  inboxMessages = [];
  await mb.syncInbox();
  const after = (await kv.get<{ accessExpiresAt: number; refreshToken: string }>("mailbox"))!;
  assert.equal(await decrypt(after.refreshToken, "test-secret"), "refresh-2");
  assert.ok(after.accessExpiresAt > Date.now());
});

test("only valuemax2026@outlook.com can be connected", async () => {
  const mb = await import("../src/lib/mail/mailbox");
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input).includes("/me?"))
      return new Response(JSON.stringify({ mail: null, userPrincipalName: "someone.else@outlook.com", displayName: "X" }), { status: 200 });
    return realFetch(input, init);
  }) as typeof fetch;
  try {
    await assert.rejects(
      mb.saveConnection({ access_token: "a", refresh_token: "r", expires_in: 3600, scope: "" }, "team@example.com"),
      /not the agent mailbox/,
    );
    // the existing (correct) connection is untouched
    const st = await mb.mailboxStatus();
    assert.ok(st.connected && st.email === OWN);
  } finally {
    globalThis.fetch = realFetch;
  }
});
