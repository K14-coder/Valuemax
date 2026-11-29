import "server-only";
import { counter } from "../store";

// Daily spend cap for Claude. Every response's reported usage is priced and added to a
// per-day counter (Europe/Zurich calendar day). Once the cap is reached, Claude calls are
// refused and the agent falls back to its rule-based steps until the next day.
//
// The cap is checked before each call, so one call in flight can overshoot it slightly.
// For a hard ceiling, also set a spend limit for the workspace in the Claude Console.

/** USD per million tokens: [input, output, cache read]. Cache writes: 1.25x input (5 min), 2x (1 h). */
const PRICES: Record<string, [number, number, number]> = {
  "claude-opus-5-5": [4, 20, 0.2],
  "claude-opus-5": [5, 25, 0.5],
  "claude-opus-4-8": [5, 25, 0.5],
  "claude-sonnet-5-5": [2, 10, 0.1],
  "claude-sonnet-5": [2, 10, 0.2],
};
// a model we have no price for is counted at the top of the range, so the cap errs low
const UNKNOWN_PRICE: [number, number, number] = [10, 50, 1];
const WEB_SEARCH_USD = 0.01; // $10 per 1,000 searches

export function dailyBudgetChf() {
  const v = Number(process.env.CLAUDE_DAILY_BUDGET_CHF ?? 5);
  return Number.isFinite(v) && v >= 0 ? v : 5;
}

/**
 * Exchange rate used to convert the CHF budget into the USD Anthropic bills in.
 * Default 1.0 is deliberately conservative (it treats 1 USD as 1 CHF, so the cap is hit
 * a little early); set USD_PER_CHF to the current rate for a precise cap.
 */
export function usdPerChf() {
  const v = Number(process.env.USD_PER_CHF ?? 1);
  return Number.isFinite(v) && v > 0 ? v : 1;
}

const MICRO = 1_000_000;
const dayKey = (d = new Date()) =>
  `claude-spend:${new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Zurich" }).format(d)}`;

type TokenUsage = {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_creation?: { ephemeral_5m_input_tokens?: number | null; ephemeral_1h_input_tokens?: number | null } | null;
  model?: string | null;
  type?: string;
};

export type UsageLike = TokenUsage & {
  iterations?: TokenUsage[] | null;
  server_tool_use?: { web_search_requests?: number | null } | null;
};

function tokenCost(u: TokenUsage, model: string): number {
  const [inP, outP, readP] = PRICES[model] ?? UNKNOWN_PRICE;
  const w1h = u.cache_creation?.ephemeral_1h_input_tokens ?? 0;
  const w5m = u.cache_creation?.ephemeral_5m_input_tokens ?? Math.max(0, (u.cache_creation_input_tokens ?? 0) - w1h);
  return (
    (u.input_tokens * inP + u.output_tokens * outP + (u.cache_read_input_tokens ?? 0) * readP + w5m * inP * 1.25 + w1h * inP * 2) / 1e6
  );
}

/** USD cost of one response. With a refusal fallback, each attempt is priced at its own model. */
export function costUsd(message: { model: string; usage: UsageLike }): number {
  const u = message.usage;
  const topLevel = tokenCost(u, message.model);
  const iterations = (u.iterations ?? []).filter((i) => i.type === "message" || i.type === "fallback_message");
  const perAttempt = iterations.reduce((sum, i) => sum + tokenCost(i, i.model || message.model), 0);
  const searches = (u.server_tool_use?.web_search_requests ?? 0) * WEB_SEARCH_USD;
  // take the larger reading, so the cap never under-counts
  return Math.max(topLevel, perAttempt) + searches;
}

export class BudgetExceededError extends Error {
  constructor() {
    super(`Daily Claude budget of CHF ${dailyBudgetChf().toFixed(2)} reached; using the rule-based fallback until tomorrow.`);
    this.name = "BudgetExceededError";
  }
}

export async function spentTodayUsd() {
  return (await counter.get(dayKey())) / MICRO;
}

export async function budgetStatus() {
  const spentUsd = await spentTodayUsd();
  const capChf = dailyBudgetChf();
  const spentChf = spentUsd / usdPerChf();
  return { spentChf, capChf, exhausted: spentChf >= capChf };
}

export async function assertBudget() {
  if ((await budgetStatus()).exhausted) throw new BudgetExceededError();
}

/** Add a response's cost to today's total; returns true while budget is left. */
export async function recordUsage(message: { model: string; usage: UsageLike }): Promise<boolean> {
  const micro = costUsd(message) * MICRO;
  await counter.incr(dayKey(), micro, 3 * 86400);
  return !(await budgetStatus()).exhausted;
}
