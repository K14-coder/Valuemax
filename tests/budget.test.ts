// Daily Claude spend cap: pricing, and an agent run that hits the cap partway through.
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.ANTHROPIC_API_KEY = "test-key-not-real";
process.env.CLAUDE_DAILY_BUDGET_CHF = "5";
process.env.USD_PER_CHF = "1";
delete process.env.REDIS_URL;
delete process.env.KV_REST_API_URL;

const usage = (o: Record<string, unknown> = {}) => ({
  input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, ...o,
});

test("responses are priced per model, per fallback attempt, plus web searches", async () => {
  const { costUsd } = await import("../src/lib/agent/budget");
  // Opus 5.5: $4 in / $20 out per million tokens
  assert.equal(costUsd({ model: "claude-opus-5-5", usage: usage({ input_tokens: 1_000_000, output_tokens: 100_000 }) }), 6);
  // cache reads $0.20/M, 5-minute cache writes 1.25x input
  const cached = costUsd({ model: "claude-opus-5-5", usage: usage({ cache_read_input_tokens: 1_000_000, cache_creation_input_tokens: 1_000_000 }) });
  assert.ok(Math.abs(cached - 5.2) < 1e-9);
  // 10 web searches at $0.01
  assert.ok(Math.abs(costUsd({ model: "claude-opus-5-5", usage: usage({ server_tool_use: { web_search_requests: 10 } }) }) - 0.1) < 1e-9);
  // a refusal fallback: each attempt at its own model's price
  const withFallback = costUsd({
    model: "claude-opus-5",
    usage: usage({
      input_tokens: 1_000_000,
      iterations: [
        { type: "message", model: "claude-opus-5-5", ...usage({ input_tokens: 1_000_000 }) },
        { type: "fallback_message", model: "claude-opus-5", ...usage({ input_tokens: 1_000_000 }) },
      ],
    }),
  });
  assert.equal(withFallback, 9);
  // unknown model: counted at the top of the range so the cap errs low
  assert.equal(costUsd({ model: "some-future-model", usage: usage({ input_tokens: 1_000_000 }) }), 10);
});

test("a run that hits the cap finishes with the rule-based steps", async () => {
  const { db } = await import("../src/lib/store");
  const parts = await db.all("parts");
  const vm1090 = parts.find((p) => p.partNumber === "VM-1090")!;
  let calls = 0;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.includes("api.anthropic.com")) throw new Error(`unexpected fetch ${url}`);
    calls++;
    // one Detect response that costs $6 (300k output tokens at $20/M): over the CHF 5 cap
    const body = {
      id: "msg_test", type: "message", role: "assistant", model: "claude-opus-5-5", stop_reason: "end_turn", stop_sequence: null,
      content: [{ type: "text", text: JSON.stringify({
        relevant: true, kind: "price_notice", summary: "Copper piping kit +7.5 %.",
        changes: [{ targetKind: "part", targetId: vm1090.id, changePct: 0.075, evidence: "VM-1090 +7.5 %" }], offer: null,
      }) }],
      usage: usage({ input_tokens: 0, output_tokens: 300_000 }),
    };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json", "request-id": "req_test" } });
  }) as typeof fetch;

  const { createRun, executeRun } = await import("../src/lib/agent/pipeline");
  const { budgetStatus } = await import("../src/lib/agent/budget");
  const run = await createRun({ kind: "mail", mailId: "mail-001" });
  assert.equal(run.mode, "claude");
  await executeRun(run.id);
  const done = (await db.get("runs", run.id))!;
  assert.equal(done.status, "done", JSON.stringify(done.steps));
  assert.equal(calls, 1, "after the cap no further Claude calls are made");
  const decide = done.steps.find((s) => s.key === "decide")!;
  assert.equal(decide.status, "done");
  assert.match(decide.summary, /budget reached: rule-based fallback used/);
  const b = await budgetStatus();
  assert.ok(b.exhausted && Math.abs(b.spentChf - 6) < 1e-6);
  // the next run starts directly in rule-based mode
  assert.equal((await createRun({ kind: "mail", mailId: "mail-002" })).mode, "rules");
});
