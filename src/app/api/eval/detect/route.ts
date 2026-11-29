import { NextResponse, type NextRequest } from "next/server";
import { claudeDetect, hasClaude, MODEL } from "@/lib/agent/llm";
import { spentTodayUsd } from "@/lib/agent/budget";
import { DETECT_SET } from "@/lib/eval/detect-set";
import { scoreCase, summarise, type CaseScore } from "@/lib/eval/score";
import { catalogForPrompt } from "@/lib/valuemize";

// Runs the Detect step on the labelled test set (src/lib/eval/detect-set.ts) and reports how many
// price signals it caught and how many it got exactly right. Read-only apart from the daily Claude
// budget, which it counts against like any other run. It costs real money, so it only runs with
// the CRON_SECRET bearer token. Started by the "Detect eval" GitHub workflow.

export const maxDuration = 300;

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`)
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!hasClaude()) return NextResponse.json({ error: "Claude is not configured." }, { status: 503 });

  const catalog = await catalogForPrompt();
  const spentBefore = await spentTodayUsd();
  const started = Date.now();
  const scores: (CaseScore & { seconds: number })[] = [];
  const errors: { id: string; error: string }[] = [];

  // five at a time keeps the run inside the function's time limit
  const queue = [...DETECT_SET];
  await Promise.all(
    Array.from({ length: 5 }, async () => {
      for (let c = queue.shift(); c; c = queue.shift()) {
        const t0 = Date.now();
        try {
          const r = await claudeDetect(
            { id: `eval-${c.id}`, receivedAt: new Date().toISOString(), processed: false, ...c.mail },
            catalog,
          );
          scores.push({ ...scoreCase(c, r), seconds: Math.round((Date.now() - t0) / 100) / 10 });
        } catch (e) {
          errors.push({ id: c.id, error: e instanceof Error ? e.message : String(e) });
        }
      }
    }),
  );

  scores.sort((a, b) => a.id.localeCompare(b.id));
  const spent = (await spentTodayUsd()) - spentBefore;
  return NextResponse.json({
    model: MODEL,
    ranAt: new Date().toISOString(),
    seconds: Math.round((Date.now() - started) / 1000),
    costUsd: Math.round(spent * 1000) / 1000,
    summary: summarise(scores),
    errors,
    cases: scores,
  });
}
