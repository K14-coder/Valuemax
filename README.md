# Valuemax

A working prototype of the **AI cost agent on the valuemize MCP**: it reads the operator mailbox and market prices, maps every price signal to the bills of materials, recalculates each product variant, recommends actions and drafts supplier enquiries.

**No e-mail ever leaves the platform.** Supplier enquiries go to an in-app **outbox**, where the cost manager edits, approves ("mark sent") or discards them. Supplier replies can be simulated to exercise the follow-up step.

**Live demo:** https://valuemax-five.vercel.app (password protected: ask the project owner for the password; any username works).

## Try it in five minutes

1. **Mailbox** → open "Price adjustment for copper components" → **Run agent on this mail**.
2. Watch the run: Detect → Map → Assess → Decide, with the cost impact per variant.
3. **Recommendations** → accept or reject what the agent suggests.
4. **Outbox** → edit a supplier enquiry, **Approve & mark sent**, then **Simulate supplier reply**.
5. Back in the **Mailbox**, run the agent on the reply: the follow-up step compares the offers.
6. **Products** → open a product → **Check market prices** triggers the agent without a mail.
7. **Cost tracking** → apply a recorded price change to the master data.

**Reset demo data** on the dashboard puts everything back to the original sample data. The live demo is shared, so let the team know before you reset it.

## The workflow

| Step | What happens | Where |
|---|---|---|
| 1 Detect | Classify a mail (price notice, market news, supplier offer, irrelevant) and extract part / material price changes | `src/lib/agent/llm.ts` → `claudeDetect` |
| 2 Map | Find affected parts and variants in the BOMs | `src/lib/costing.ts` → `affectedPartIds` |
| 3 Assess | Recalculate unit cost and margin per variant; record changes in cost tracking as scenarios | `src/lib/costing.ts` → `assess` |
| 4 Decide | Recommend raise price / switch variant / discontinue / renegotiate; pick critical parts and draft enquiries (Claude can research new suppliers with web search) | `claudeDecide`, `claudeSupplierResearch` |
| 5 Follow up | When a supplier reply arrives, store the offer and compare all offers for that part | `src/lib/agent/pipeline.ts` |

Triggers: a mail in the mailbox ("Run agent on this mail", or "Process N new" for all unprocessed mails), or a manual market check for a product (Claude uses web search; without a key a simulated market feed is used).

The control flow is plain code (`pipeline.ts`); Claude (`claude-opus-5-5`) is called inside individual steps with structured outputs. Without `ANTHROPIC_API_KEY` every step runs a deterministic rule-based fallback (`rules.ts`), so the whole app works offline. The banner at the top of the app shows which mode is active.

## valuemize (mock) and the MCP server

valuemize is the system of record. Here it is mocked with illustrative, made-up data (`src/lib/seed.ts`: two products, five variants, 63 parts, 20 suppliers; supplier addresses use reserved `.example` domains) behind a service layer (`src/lib/valuemize.ts`). The same functions are exposed over MCP at **`/api/mcp`** (Streamable HTTP): `list_products`, `get_product`, `get_bom`, `search_parts`, `get_part`, `list_materials`, `list_suppliers`, `recalculate`, `record_cost_change`, `get_cost_changes`. When `MCP_TOKEN` is set, clients must send `Authorization: Bearer <token>`. To connect the real valuemize, replace the service layer.

## Project layout

```
src/
  app/                 Next.js pages (dashboard, inbox, outbox, runs, recommendations,
                       products, costs, mcp) and server actions (actions.ts)
  app/api/mcp/         MCP server
  components/          shared UI
  lib/
    agent/pipeline.ts  the five-step workflow
    agent/llm.ts       Claude calls (structured outputs, web search)
    agent/rules.ts     rule-based fallback for every step
    agent/schemas.ts   zod schemas for Claude's outputs
    costing.ts         cost engine (unit cost, margin, impact)
    valuemize.ts       mock valuemize service layer
    seed.ts            demo data
    store.ts           storage (Redis or in-memory)
  proxy.ts             password gate (APP_PASSWORD)
tests/                 rule and cost-engine tests
```

## Run locally

Needs Node.js 20.9 or newer.

```bash
git clone https://github.com/K14-coder/Valuemax.git
cd Valuemax
npm install
cp .env.example .env.local   # optionally add your own ANTHROPIC_API_KEY
npm run dev                  # http://localhost:3000
```

Locally the app stores data in memory (it resets when you restart the dev server), so you can experiment freely. Do not copy the production `REDIS_URL` into `.env.local`: your local runs would then change the shared live demo.

Before pushing:

```bash
npm test        # rule and cost-engine tests
npm run lint
npm run build
```

## Making changes

- Work on a branch and open a pull request; run the checks above before asking for review.
- Merging to `main` deploys to production automatically. If a build fails, the previous version stays live.
- The Vercel project is on the Hobby plan. For a private repo, Vercel only deploys commits authored by the project owner, so pushes from other team members do not get preview URLs, and the owner should do the merge (a merge commit, not a squash, so the owner is the author). Moving the project to a Vercel Pro team lifts this.
- Secrets (`ANTHROPIC_API_KEY`, `APP_PASSWORD`, `MCP_TOKEN`, `REDIS_URL`) live only in the Vercel project settings, never in the repo.

## Safety

- Mail and web content are treated as untrusted data in every prompt; the Detect step has no tools.
- The only tool that "writes" outward is `draft_enquiry`, which only creates outbox drafts. A human approves each one, and approval never sends anything.
- Cost changes are recorded as scenarios; the cost manager applies them to master data on the Cost tracking page.
- `APP_PASSWORD` keeps strangers from triggering paid Claude runs. `MCP_TOKEN` protects the MCP endpoint, which the password does not cover.

## Known limitations

- The Claude path has not been run end to end yet; until `ANTHROPIC_API_KEY` is set, the live demo uses the rule-based fallback.
- The free Redis plan has no persistence: if the database restarts, the app reseeds the demo data.
- Several runs flagging the same part can create duplicate outbox drafts.
- In rule-based mode, enquiry text says "announced price change" even when the trigger was a market check.

## Current deployment

| | Status |
|---|---|
| Hosting | Vercel project `valuemax`, deploys automatically from `main` |
| Storage | Redis (free plan), connected |
| Password (`APP_PASSWORD`) | Set for production |
| Claude (`ANTHROPIC_API_KEY`) | Not set yet: the agent runs its rule-based fallback |
| MCP token (`MCP_TOKEN`) | Not set yet: `/api/mcp` is open |

## Setting up a new deployment from scratch

Only needed to create a second, separate deployment; the one above is already set up.

1. Import the GitHub repo in Vercel (framework preset: Next.js).
2. Add **Redis** (by Redis, free 30 MB plan, no card) from the Vercel Marketplace (Storage tab) and connect it to the project; it sets `REDIS_URL`. **Upstash for Redis** also works (`KV_REST_API_URL` / `KV_REST_API_TOKEN`) but needs a card on Vercel. Without either, data is kept in memory, which is not shared between serverless instances, so runs may appear to vanish.
3. Add `ANTHROPIC_API_KEY`, `APP_PASSWORD` and optionally `MCP_TOKEN` under Settings → Environment Variables, then redeploy.
4. Web search for supplier research and market checks must be enabled for your organisation in the Claude Console.
