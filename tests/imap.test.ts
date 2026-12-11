// IMAP/SMTP mailbox: parsing and the address filter, a real send through a local SMTP server,
// and replies matched to enquiries.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { SMTPServer } from "smtp-server";
import { simpleParser } from "mailparser";

const OWN = "agent-studio.test@gmail.com";
process.env.MAILBOX_ADDRESS = OWN;
process.env.MAIL_PASSWORD = "app-password-for-tests";
process.env.MAIL_PROVIDER = "gmail"; // Gmail files sent mail itself, so no IMAP copy is attempted
delete process.env.MAIL_LIVE_SEND;
delete process.env.REDIS_URL;
delete process.env.KV_REST_API_URL;

const raw = (headers: Record<string, string>, body = "Hello") =>
  Buffer.from(Object.entries(headers).map(([k, v]) => `${k}: ${v}`).join("\r\n") + "\r\n\r\n" + body + "\r\n");

test("only mail addressed exactly to the agent address is imported", async () => {
  const { parseInboxMessage } = await import("../src/lib/mail/imap");
  const base = { From: "Supplier <sales@kupfer.de>", Subject: "Offer", Date: "Sun, 29 Nov 2026 10:00:00 +0100", "Message-ID": "<a1@kupfer.de>" };
  const direct = await parseInboxMessage(raw({ ...base, To: `Agent Studio <${OWN}>` }, "Unit price EUR 40"), OWN, 1, null);
  assert.equal(direct?.from, "sales@kupfer.de");
  assert.equal(direct?.body.trim(), "Unit price EUR 40");
  assert.ok(await parseInboxMessage(raw({ ...base, To: "someone@else.com", Cc: OWN.toUpperCase() }), OWN, 2, null), "Cc counts, case-insensitive");
  // IMAP's TO search would match these substrings; the exact check must not
  assert.equal(await parseInboxMessage(raw({ ...base, To: `x${OWN}` }), OWN, 3, null), null);
  assert.equal(await parseInboxMessage(raw({ ...base, To: "other@gmail.com" }), OWN, 4, null), null);
  const reply = await parseInboxMessage(
    raw({ ...base, To: OWN, "In-Reply-To": "<agent-studio-abc@gmail.com>", References: "<root@x> <agent-studio-abc@gmail.com>" }),
    OWN, 5, null,
  );
  assert.deepEqual(new Set(reply?.references), new Set(["<agent-studio-abc@gmail.com>", "<root@x>"]));
});

test("a half-configured mailbox explains what is missing", async () => {
  const { imapConfig } = await import("../src/lib/mail/imap");
  const saved = process.env.MAILBOX_ADDRESS;
  try {
    process.env.MAILBOX_ADDRESS = "someone@custom-domain.ch";
    delete process.env.MAIL_PROVIDER;
    assert.throws(() => imapConfig(), /MAIL_PROVIDER/);
  } finally {
    process.env.MAILBOX_ADDRESS = saved;
    process.env.MAIL_PROVIDER = "gmail";
  }
});

type Received = { from: string; to: string[]; raw: Buffer };
const received: Received[] = [];
const server = new SMTPServer({
  authOptional: false,
  allowInsecureAuth: true,
  disabledCommands: ["STARTTLS"],
  onAuth(auth, _session, cb) {
    cb(auth.username === OWN && auth.password === "app-password-for-tests" ? null : new Error("bad login"), { user: auth.username });
  },
  onData(stream, session, cb) {
    const chunks: Buffer[] = [];
    stream.on("data", (c: Buffer) => chunks.push(c));
    stream.on("end", () => {
      received.push({
        from: session.envelope.mailFrom ? session.envelope.mailFrom.address : "",
        to: session.envelope.rcptTo.map((r) => r.address),
        raw: Buffer.concat(chunks),
      });
      cb();
    });
  },
});
after(() => server.close());

test("test mode sends from and to the agent address only, and the reply is matched", async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.server.address() as { port: number }).port;
  process.env.MAIL_SMTP_HOST = "127.0.0.1";
  process.env.MAIL_SMTP_PORT = String(port);
  process.env.MAIL_IMAP_HOST = "127.0.0.1";

  const mb = await import("../src/lib/mail/mailbox");
  const st = await mb.mailboxStatus();
  assert.ok(st.connected && st.provider === "imap" && st.email === OWN);

  const enquiry = {
    id: "out-imap", createdAt: "", updatedAt: "", runId: null, partId: "p-1090", supplierId: "sup-kwr",
    to: "vertrieb@kupferwerk-rhein.example", toName: "Kupferwerk Rhein", subject: "VM-1090 price review", body: "Dear team,\nplease quote.",
    reasoning: "", status: "draft" as const,
  };
  const delivery = await mb.deliver(enquiry);
  assert.equal(delivery.mode, "test");
  assert.equal(received.length, 1);
  const got = received[0];
  assert.equal(got.from, OWN, "envelope sender");
  assert.deepEqual(got.to, [OWN], "test mode: only our own address receives it");
  const parsed = await simpleParser(got.raw);
  assert.equal(parsed.from?.value[0].address, OWN, "From header");
  assert.match(parsed.subject ?? "", /^\[TEST for vertrieb@kupferwerk-rhein\.example\] VM-1090 price review$/);
  assert.equal(parsed.messageId, delivery.internetMessageId);
  assert.match(parsed.text ?? "", /TEST MODE/);

  // live mode refuses addresses that cannot be real
  process.env.MAIL_LIVE_SEND = "true";
  try {
    await assert.rejects(mb.deliver({ ...enquiry, to: "unknown" }), /not an e-mail address/);
    await assert.rejects(mb.deliver(enquiry), /demo address/);
  } finally {
    delete process.env.MAIL_LIVE_SEND;
  }
  assert.equal(received.length, 1, "nothing else was sent");


  // test mails: a supplier reply threaded on the enquiry, always from and to our own address
  await mb.sendTestMail({ fromName: "Kupferwerk Rhein (test reply)", subject: "RE: VM-1090 price review", body: "Unit price: EUR 295.00", inReplyTo: delivery.internetMessageId });
  const tr = received[received.length - 1];
  assert.deepEqual(tr.to, [OWN]);
  assert.equal(tr.from, OWN);
  const trp = await simpleParser(tr.raw);
  assert.equal(trp.from?.value[0].address, OWN);
  assert.equal(trp.from?.value[0].name, "Kupferwerk Rhein (test reply)");
  assert.equal(trp.inReplyTo, delivery.internetMessageId);
  assert.ok(String(trp.references ?? "").includes(delivery.internetMessageId));
  process.env.MAIL_LIVE_SEND = "true";
  try {
    await assert.rejects(mb.sendTestMail({ fromName: "x", subject: "x", body: "x" }), /only available while test mode/);
  } finally {
    delete process.env.MAIL_LIVE_SEND;
  }

  // a wrong password is explained, not reported as a bare "Command failed"
  const savedPass = process.env.MAIL_PASSWORD;
  process.env.MAIL_PASSWORD = "the-normal-account-password";
  try {
    await assert.rejects(mb.deliver(enquiry), /must be a Gmail app password/);
  } finally {
    process.env.MAIL_PASSWORD = savedPass;
  }
});
