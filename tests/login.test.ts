// E-mail login links, sent through a real local SMTP server.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { SMTPServer } from "smtp-server";
import { simpleParser } from "mailparser";

const OWN = "agent-studio.test@gmail.com";
Object.assign(process.env, {
  MAILBOX_ADDRESS: OWN,
  MAIL_PASSWORD: "app-password",
  MAIL_PROVIDER: "gmail",
  AUTH_ALLOWED_EMAILS: "team@example.com, Second@Example.com",
});
delete process.env.MS_CLIENT_ID;
delete process.env.REDIS_URL;
delete process.env.KV_REST_API_URL;

const mails: { to: string[]; raw: Buffer }[] = [];
const server = new SMTPServer({
  authOptional: true,
  disabledCommands: ["STARTTLS", "AUTH"],
  onData(stream, session, cb) {
    const chunks: Buffer[] = [];
    stream.on("data", (c: Buffer) => chunks.push(c));
    stream.on("end", () => {
      mails.push({ to: session.envelope.rcptTo.map((r) => r.address), raw: Buffer.concat(chunks) });
      cb();
    });
  },
});
after(() => server.close());

const tokenFrom = async (raw: Buffer) => {
  const text = (await simpleParser(raw)).text ?? "";
  const url = new URL(text.match(/https?:\/\/\S+/)![0]);
  assert.equal(url.pathname, "/login/verify");
  return url.searchParams.get("token")!;
};

test("login links: only listed addresses, once, with an hourly limit", async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  process.env.MAIL_SMTP_HOST = "127.0.0.1";
  process.env.MAIL_SMTP_PORT = String((server.server.address() as { port: number }).port);
  const { authEnabled } = await import("../src/lib/auth");
  const login = await import("../src/lib/login");
  assert.equal(authEnabled(), true, "the list plus a mailbox turns sign-in on");

  assert.equal(await login.requestLoginLink("stranger@example.com", "https://agent-studio.test"), false);
  assert.equal(await login.requestLoginLink("not an address", "https://agent-studio.test"), false);
  assert.equal(mails.length, 0, "nothing is sent to addresses that are not on the list");

  assert.equal(await login.requestLoginLink(" SECOND@example.com ", "https://agent-studio.test", "/quotes"), true);
  assert.equal(mails.length, 1);
  assert.deepEqual(mails[0].to, ["second@example.com"]);
  const parsed = await simpleParser(mails[0].raw);
  assert.equal(parsed.from?.value[0].address, OWN);
  const token = await tokenFrom(mails[0].raw);

  assert.equal((await login.peekLoginLink(token))?.email, "second@example.com", "opening the page does not use it up");
  const used = await login.consumeLoginLink(token);
  assert.deepEqual([used?.email, used?.next], ["second@example.com", "/quotes"]);
  assert.equal(await login.consumeLoginLink(token), null, "a link works once");
  assert.equal(await login.peekLoginLink("made-up-token"), null);

  // removing someone from the list invalidates their open links
  assert.equal(await login.requestLoginLink("team@example.com", "https://agent-studio.test", "//evil.example"), true);
  const t2 = await tokenFrom(mails[1].raw);
  assert.equal((await login.peekLoginLink(t2))?.next, "/", "external redirects are dropped");
  process.env.AUTH_ALLOWED_EMAILS = "second@example.com";
  assert.equal(await login.consumeLoginLink(t2), null);
  process.env.AUTH_ALLOWED_EMAILS = "team@example.com, second@example.com";

  // at most 5 links per address per hour (one already used above)
  for (let i = 0; i < 4; i++) assert.equal(await login.requestLoginLink("second@example.com", "https://agent-studio.test"), true);
  assert.equal(await login.requestLoginLink("second@example.com", "https://agent-studio.test"), false);
});

test("expired links do not work", async () => {
  const login = await import("../src/lib/login");
  const realNow = Date.now;
  try {
    assert.equal(await login.requestLoginLink("team@example.com", "https://agent-studio.test"), true);
    const token = await tokenFrom(mails[mails.length - 1].raw);
    Date.now = () => realNow() + 16 * 60_000;
    assert.equal(await login.consumeLoginLink(token), null);
  } finally {
    Date.now = realNow;
  }
});
