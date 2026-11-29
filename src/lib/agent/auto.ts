import "server-only";
import { counter, db } from "../store";
import { createRun, executeRun } from "./pipeline";

// Automatic analysis of new mailbox mail, run after every sync (the 30-minute GitHub job,
// the daily Vercel cron and "Sync now"). Enquiries the agent drafts still wait in the
// outbox for a person to approve them; nothing is sent from here.
//
// - Only mail synced from the real mailbox is picked up, never the demo mails.
// - Each mail is analysed once: a mail that already has an agent run is skipped, so a run
//   that fails is not retried every 30 minutes (use "Run agent again" for that).
// - Mails are processed one after another, oldest first, within a time budget; whatever
//   is left is picked up by the next sync.
// - A lock keeps two syncs from analysing at the same time.

const LOCK = "auto-process-lock";
const TIME_BUDGET_MS = 200_000; // the function may run up to 300 s

export async function pendingMailIds(): Promise<string[]> {
  const [inbox, runs] = await Promise.all([db.all("inbox"), db.all("runs")]);
  const hasRun = new Set(runs.flatMap((r) => (r.trigger.kind === "mail" ? [r.trigger.mailId] : [])));
  return inbox
    .filter((m) => (m.source === "imap" || m.source === "outlook") && !m.processed && !hasRun.has(m.id))
    .sort((a, b) => a.receivedAt.localeCompare(b.receivedAt))
    .map((m) => m.id);
}

/** Analyse pending mailbox mail. Returns how many runs were started. */
export async function autoProcessNewMail(): Promise<number> {
  // counter.incr is atomic: the first caller gets 1 and holds the lock for up to 5 minutes
  if ((await counter.incr(LOCK, 1, 300)) !== 1) return 0;
  const started = Date.now();
  let n = 0;
  try {
    for (const mailId of await pendingMailIds()) {
      if (Date.now() - started > TIME_BUDGET_MS) break;
      const run = await createRun({ kind: "mail", mailId });
      await executeRun(run.id);
      n++;
    }
  } finally {
    await counter.incr(LOCK, -(await counter.get(LOCK)), 1);
  }
  return n;
}
