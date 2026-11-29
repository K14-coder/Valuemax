// Automatic analysis after a sync: only real mailbox mail, each mail once, oldest first.
import { test } from "node:test";
import assert from "node:assert/strict";

delete process.env.ANTHROPIC_API_KEY;
delete process.env.ANTRHOPIC_API_KEY;
delete process.env.REDIS_URL;
delete process.env.KV_REST_API_URL;

test("new mailbox mail is analysed once; demo mail is left alone", async () => {
  const { db } = await import("../src/lib/store");
  const { autoProcessNewMail, pendingMailIds } = await import("../src/lib/agent/auto");
  const mail = (id: string, receivedAt: string, body: string) => ({
    id, receivedAt, from: "sales@kupfer.de", fromName: "Kupferwerk", subject: "Price notice", body, processed: false, source: "imap" as const,
  });
  await db.put("inbox",
    mail("im-new-2", "2026-11-29T11:00:00Z", "VM-1090 Copper piping kit: +5 % from January."),
    mail("im-new-1", "2026-11-29T10:00:00Z", "Thanks for your order."),
  );
  assert.deepEqual(await pendingMailIds(), ["im-new-1", "im-new-2"], "oldest first, demo mails excluded");
  assert.equal(await autoProcessNewMail(), 2);
  const runs = (await db.all("runs")).filter((r) => r.trigger.kind === "mail" && r.trigger.mailId.startsWith("im-new"));
  assert.equal(runs.length, 2);
  assert.ok(runs.every((r) => r.status === "done"));
  assert.equal((await db.get("inbox", "im-new-2"))?.kind, "price_notice");
  // nothing left, and a second pass starts no new runs
  assert.deepEqual(await pendingMailIds(), []);
  assert.equal(await autoProcessNewMail(), 0);
  // demo mails are untouched
  assert.equal((await db.get("inbox", "mail-001"))?.processed, false);
});

test("a mail whose run failed is not retried automatically", async () => {
  const { db } = await import("../src/lib/store");
  const { pendingMailIds } = await import("../src/lib/agent/auto");
  await db.put("inbox", { id: "im-failed", receivedAt: "2026-11-29T12:00:00Z", from: "a@b.c", fromName: "A", subject: "x", body: "x", processed: false, source: "imap" });
  await db.put("runs", { id: "run-x", createdAt: "", trigger: { kind: "mail", mailId: "im-failed" }, mode: "claude", status: "error", steps: [] });
  assert.ok(!(await pendingMailIds()).includes("im-failed"));
});
