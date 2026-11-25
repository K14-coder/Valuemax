# Valuemax

A working prototype of the **AI cost agent on the valuemize MCP**: it reads the operator mailbox and market prices, maps every price signal to the bills of materials, recalculates each product variant, recommends actions and drafts supplier enquiries.

**No e-mail ever leaves the platform.** Supplier enquiries go to an in-app **outbox**, where the cost manager edits, approves ("mark sent") or discards them. Supplier replies can be simulated to exercise the follow-up step.

## The workflow

| Step | What happens | Where |
|---|---|---|
| 1 Detect | Classify a mail (price notice, market news, supplier offer, irrelevant) and extract part / material price changes | `src/lib/agent/llm.ts` → `claudeDetect` |
| 2 Map | Find affected parts and variants in the BOMs | `src/lib/costing.ts` → `affectedPartIds` |
| 3 Assess | Recalculate unit cost and margin per variant; record changes in cost tracking as scenarios | `src/lib/costing.ts` → `assess` |
| 4 Decide | Recommend raise price / switch variant / discontinue / renegotiate; pick critical parts and draft enquiries (Claude can research new suppliers with web search) | `claudeDecide`, `claudeSupplierResearch` |
| 5 Follow up | When a supplier reply arrives, store the offer and compare all offers for that part | `src/lib/agent/pipeline.ts` |

Triggers: a mail in the mailbox, "Process new mails", or a manual market check for a product (Claude uses web search; without a key a simulated market feed is used).

The control flow is plain code (`pipeline.ts`); Claude (`claude-opus-5-5`) is called inside individual steps with structured outputs. Without `ANTHROPIC_API_KEY` every step runs a deterministic rule-based fallback (`rules.ts`), so the whole app works offline.

## valuemize (mock) and the MCP server

valuemize is the system of record. Here it is mocked with illustrative data (`src/lib/seed.ts`: two products, five variants, 63 parts, 20 suppliers) behind a service layer (`src/lib/valuemize.ts`). The same functions are exposed over MCP at **`/api/mcp`** (Streamable HTTP): `list_products`, `get_product`, `get_bom`, `search_parts`, `get_part`, `list_materials`, `list_suppliers`, `recalculate`, `record_cost_change`, `get_cost_changes`. To connect the real valuemize, replace the service layer.

## Safety

- Mail and web content are treated as untrusted data in every prompt; the Detect step has no tools.
- The only tool that "writes" outward is `draft_enquiry`, which only creates outbox drafts. A human approves each one, and approval never sends anything.
- Cost changes are recorded as scenarios; the cost manager applies them to master data on the Cost tracking page.
- Set `APP_PASSWORD` before sharing a deployment so strangers cannot trigger paid Claude runs. Set `MCP_TOKEN` to protect the MCP endpoint.

## Run locally

```bash
npm install
cp .env.example .env.local   # optionally add ANTHROPIC_API_KEY
npm run dev
npm test                     # rule and cost-engine tests
```

## Deploy on Vercel

1. Import the GitHub repo in Vercel (framework preset: Next.js).
2. Add **Redis** (by Redis, free 30 MB plan, no card) from the Vercel Marketplace (Storage tab) and connect it to the project; it sets `REDIS_URL`. **Upstash for Redis** also works (`KV_REST_API_URL` / `KV_REST_API_TOKEN`) but needs a card on Vercel. Without either, the deployment falls back to in-memory storage, which is not shared between serverless instances, so runs may appear to vanish. The free Redis plan has no persistence: if the database restarts, the app reseeds the demo data.
3. Add `ANTHROPIC_API_KEY`, `APP_PASSWORD` and optionally `MCP_TOKEN` under Settings → Environment Variables, then redeploy.
4. Web search for supplier research and market checks must be enabled for your organisation in the Claude Console.

The Vercel project is linked to this repo: every push to `main` deploys to production, and every other branch gets its own preview URL.
