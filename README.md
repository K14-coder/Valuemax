# Valuemize Agent Studio

**An AI agent that turns cost estimates into real supplier quotes.**

A working prototype of AI agents for cost engineering, built on top of valuemize and connected to it through valuemize's MCP server (ETH Zürich, Building Agentic AI, December 2026). It does two jobs:

1. **Pricing new parts.** Engineering adds new parts to product variants in valuemize. The pricing agent finds suppliers, e-mails each a request for quotation with an RFQ PDF, reads the quotes that come back (in the mail text or an attached PDF), compares them and writes the chosen price back to valuemize.
2. **Watching prices.** For parts already in production, the agent reads price notices in its mailbox and checks market prices, maps every signal to the bills of materials, recalculates each variant and e-mails the team what it recommends.

**You approve once.** Clicking **Request Quotes** for a new part is the approval to send its requests. Where the agent wants to ask suppliers for new quotes after a price signal, it attaches the drafted enquiries to a recommendation; accepting that recommendation sends them. Nothing else goes to a supplier.

The agent's mailbox is read in Gmail or Outlook as usual; the app only shows what the agent did with each mail (agent runs, supplier quotes).

**Live demo:** https://valuemax-five.vercel.app (team sign-in).

## Presentation

Our ETH Zurich *Building Agentic AI* presentation (December 2026): the problem, an example, the agent workflow, the business case, the implementation plan, KPIs and risks. [Open the PDF](docs/presentation.pdf).

[![Title slide: valuemize Agent Studio, Design Products Cost Aware](docs/slides/slide-01.png)](docs/presentation.pdf)

<details>
<summary>All slides</summary>

![Slide 2](docs/slides/slide-02.png)
![Slide 3](docs/slides/slide-03.png)
![Slide 4](docs/slides/slide-04.png)
![Slide 5](docs/slides/slide-05.png)
![Slide 6](docs/slides/slide-06.png)
![Slide 7](docs/slides/slide-07.png)
![Slide 8](docs/slides/slide-08.png)
![Slide 9](docs/slides/slide-09.png)

</details>

## Try it in five minutes

1. **New parts** → **Request Quotes / Start Pricing Agent** for a part. The run shows the parts read live from valuemize, the suppliers the agent found and the requests it sent.
2. Back on **New parts** → **Simulate a supplier reply (PDF)** (test mode only). The supplier answers with a quotation PDF; the agent reads the price from it.
3. **Supplier quotes** → **Details** shows the mail, the PDF text and what the agent extracted. **Sync** writes the price to valuemize (`set-node-cost`, then `calculate-project`).
4. **Dashboard** → **Check market prices** → **Run check** for a product: the agent compares material prices, recalculates the variants and recommends actions.
5. **Recommendations** → **Accept & send** sends the supplier enquiries the agent drafted, each with an RFQ PDF. Every recommendation also arrives by e-mail (`AGENT_NOTIFY_EMAILS`).

**Reset demo data** on the dashboard puts everything back to the original sample data. The live demo is shared, so let the team know before you reset it.

## Pages

| Page | What it is for |
|---|---|
| Dashboard | Check market prices, recent agent runs, counts, and the connections (valuemize MCP, agent mailbox, recommendation e-mails) with **Check mailbox now** |
| New parts | New parts in valuemize variants; **Request Quotes** starts the pricing agent |
| Supplier quotes | Quotes read from supplier replies, each with a mail and PDF popup; **Sync** to valuemize |
| Recommendations | What the agent proposes after a price signal or market check; accepting sends any drafted enquiries |
| Agent runs | Every run step by step, including the trigger mail and the e-mails sent to the team |

## The workflow

| Step | What happens | Where |
|---|---|---|
| 1 Detect | Classify a mail (price notice, market news, supplier offer, irrelevant) and extract part / material price changes; PDF attachments are read as part of the mail | `src/lib/agent/llm.ts` → `claudeDetect`, `src/lib/pdf.ts` |
| 2 Map | Find affected parts and variants in the BOMs | `src/lib/costing.ts` → `affectedPartIds` |
| 3 Assess | Recalculate unit cost and margin per variant; record changes in cost tracking as scenarios | `src/lib/costing.ts` → `assess` |
| 4 Decide | Recommend raise price / switch variant / discontinue / get new quotes; for critical parts, draft supplier enquiries (Claude can research new suppliers with web search) and attach them to a recommendation; e-mail the recommendations to the team | `claudeDecide`, `claudeSupplierResearch`, `src/lib/notify.ts` |
| 5 Follow up | When a supplier reply arrives, store the quote, compare all quotes for that part and e-mail the team | `src/lib/agent/pipeline.ts` |

Triggers: new mail in the agent mailbox (checked every 30 minutes, or **Check mailbox now**), **Request Quotes** for new parts, or **Check market prices** (Claude uses web search; without a key a simulated market feed is used).

## How the agent works

The pricing agent, supplier research and the market check are **agent loops**: Claude (`claude-opus-5-5`) runs in the Anthropic SDK's tool runner with its own tools and decides itself what to search, which results to trust and when it is done (`src/lib/agent/llm.ts`).

| Agent | Claude's tools | What it hands back |
|---|---|---|
| Pricing agent (`claudeNewPartSourcing`) | `web_search`, `draft_rfq` | up to 3 credible suppliers per part, each with a drafted request for quotation |
| Supplier research (`claudeSupplierResearch`) | `web_search`, `draft_enquiry` | new suppliers and drafted enquiries for a critical part |
| Market check (`claudeMarketCheck`) | `web_search`, `report_market_prices` | current material prices with sources |

Reading a mail or PDF (Detect) and choosing what to recommend (Decide) are single Claude calls with structured outputs. Plain code (`pipeline.ts`) chains the steps, reads and writes valuemize over MCP, and is the only part that sends mail or writes prices, and only after a person's approval.

Without `ANTHROPIC_API_KEY` every step runs a deterministic rule-based fallback (`rules.ts`), so the whole app also works offline. The banner at the top of the app shows which mode is active.

## Pricing new parts

1. valuemize has new parts in product variants: parts that are bought but have no cost yet.
2. **New parts** lists them, read live from valuemize over MCP (`list-projects`, `list-variants`, `get-bom`; see below). Without a valuemize connection the app uses its demo data instead (the planned variants "HX-12 Smart Grid" and "BS-10 Commercial 30 kWh", parts VM-4001 to VM-4005 with only a target price).
3. **Request Quotes / Start Pricing Agent** (per part, or **Request Quotes for All Parts**) starts the pricing agent: it finds up to 3 suppliers per part (Claude with web search; without Claude, the known suppliers of that commodity) and e-mails each a request for quotation with an RFQ PDF (`RFQ-<part>-<id>.pdf`). The click is the approval, so the requests are sent right away; in test mode they go to the agent mailbox itself.
4. The mailbox is checked every 30 minutes. A reply with a price, in the text or in an attached PDF, is recognised as a quote, matched to its part, listed under **Supplier quotes** and e-mailed to the team.
5. With **Automatically Sync Quotes to Valuemize** on, a quote is written to valuemize at once if it is the lowest for its part so far; otherwise quotes wait for **Sync** or **Sync All Quotes** (the lowest pending quote per part, never replacing a lower price already synced). Syncing writes the quote to valuemize as a BUY cost (`set-node-cost`) and recalculates the project (`calculate-project`); for a new part the quoting supplier becomes its supplier and the part counts as priced. (On the demo data, syncing uses the demo's `update_part_variant_price`.)

Planned variants are not in series production, so price notices don't count them in cost impacts.

## PDFs

- **Outgoing:** every request for quotation carries an RFQ document (part, description, commodity, annual volume, variants, start of delivery, what to quote), generated with `pdf-lib` (`rfqPdf` in `src/lib/pdf.ts`).
- **Incoming:** PDF attachments of imported mail are read with `unpdf`; only their text is stored (up to 12,000 characters per file, 5 files per mail) and handed to the agent with the mail body. Scanned PDFs without a text layer are listed but not read. Attachments are read for the IMAP mailbox; the Outlook (Graph) path does not fetch them yet.

## Recommendation e-mails

After a price signal or market check the agent e-mails its recommendations, including the enquiries that accepting one would send, and it e-mails every new supplier quote. Recipients are listed in `AGENT_NOTIFY_EMAILS`; the mails go out from the agent mailbox. Each run page lists the e-mails it sent, or why none were sent.

## valuemize and the MCP

valuemize is the system of record. The agent works on live valuemize data through valuemize's own MCP server.

- **Connection:** the app connects to the valuemize MCP server (`VALUEMIZE_MCP_URL`, default the ETH sandbox) over OAuth (authorization code flow with PKCE, scopes `mcp:read mcp:write`). Locally it registers itself as a client (dynamic client registration, no secret). The ETH sandbox allows that only for localhost, so the live site uses a manual OAuth client created in valuemize under Access Management → AI apps, with the redirect URL `https://valuemax-five.vercel.app/api/valuemize/callback` (`VALUEMIZE_CLIENT_ID`, `VALUEMIZE_CLIENT_SECRET` in Vercel). A team member clicks **Connect valuemize** on the dashboard once and approves access with their valuemize account; the agent then acts with that account's permissions. Tokens are stored encrypted and refreshed automatically (`src/lib/valuemize-mcp.ts`). `/api/valuemize/tools` lists the server's tools.
  - **New parts** come from `list-projects`, `list-variants` and `get-bom`: every part (a MATERIAL leaf that is bought or not decided yet) without a cost in its variants. They are mirrored into the agent's store with their variants (`src/lib/valuemize-sync.ts`), at most every 10 minutes or on **Reload from valuemize**. valuemize holds no sales volumes, so requests for quotation assume `VALUEMIZE_ANNUAL_UNITS` (default 1,000) per variant.
  - **Syncing a quote** writes a BUY cost with method `DetailedQuote` (calculation type `ActualCost`, supplier, price tier, lot size) with `set-node-cost`, creates the supplier with `create-supplier` if valuemize does not know it, and recalculates the project with `calculate-project`. A later quote updates the same cost.
  - Only projects the connected account may edit can be written to; the Coffetto portfolio projects in the sandbox are read-only. `VALUEMIZE_PROJECT_IDS` (optional) narrows the agent to some projects.
  - Market checks and price notices still work on the demo BOMs: the sandbox BOMs carry no material contents to map market prices to.
- **Offline demo data:** while no valuemize account is connected, the agent works on illustrative, made-up data (`src/lib/seed.ts`: two products, five variants in production plus two planned ones, 68 parts of which 5 are new, 20 suppliers; supplier addresses use reserved `.example` domains) behind a service layer (`src/lib/valuemize.ts`). For testing, the same functions are also served as a small MCP server at `/api/mcp` (protected by `MCP_TOKEN` when set).

## Project layout

```
src/
  app/                   Next.js pages (dashboard, new parts, quotes, recommendations, runs)
                         and server actions (actions.ts)
  app/api/valuemize/     connect to the real valuemize MCP (OAuth start, callback, tool list)
  app/api/mcp/           small test MCP server over the offline demo data
  app/api/auth/          optional team sign-in and Outlook mailbox connection
  app/api/mail/sync/     mailbox sync (GitHub Actions every 30 minutes, daily Vercel Cron)
  app/login/             sign-in page
  components/            shared UI (incl. the mail popup)
  lib/
    agent/pipeline.ts    the five-step workflow
    agent/llm.ts         Claude calls (structured outputs, web search)
    agent/rules.ts       rule-based fallback for every step
    agent/schemas.ts     zod schemas for Claude's outputs
    costing.ts           cost engine (unit cost, margin, impact)
    valuemize.ts         service layer over the offline demo data
    valuemize-mcp.ts     client for the real valuemize MCP (OAuth + Streamable HTTP)
    pdf.ts               RFQ PDFs out, PDF text in
    notify.ts            recommendation and quote e-mails to the team
    quotes.ts            supplier quotes and syncing them to valuemize
    seed.ts              demo data
    store.ts             storage (Redis or in-memory)
    auth.ts, session.ts  optional team sign-in (allowlist, signed session cookie)
    crypto.ts            cookie signing, token encryption
    mail/imap.ts         IMAP/SMTP mailbox
    mail/microsoft.ts    Microsoft OAuth and Graph mail API
    mail/mailbox.ts      connected mailbox: sync, send, test mode
  proxy.ts               optional sign-in gate (and optional APP_PASSWORD)
tests/                   rules, cost engine, pricing, PDFs, sign-in and mailbox tests
```

## Run locally

Needs Node.js 20.9 or newer.

```bash
git clone https://github.com/K14-coder/valuemize-agent-studio.git
cd valuemize-agent-studio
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
- The Vercel project is on the Hobby plan. The repo is public; if it is made private again, Vercel only deploys commits authored by the project owner, so pushes from other team members get no preview URLs and the owner should do the merge (a merge commit, not a squash, so the owner is the author).
- Secrets (`ANTHROPIC_API_KEY`, `MAIL_PASSWORD`, `VALUEMIZE_CLIENT_SECRET`, `MS_CLIENT_SECRET`, `MCP_TOKEN`, `REDIS_URL` and the others in `.env.example`) live only in the Vercel project settings (and your own `.env.local`), never in the repo.

## Safety

- Mail and web content are treated as untrusted data in every prompt; the Detect step has no tools.
- Claude's own tools only draft (`draft_rfq`, `draft_enquiry`) or report (`report_market_prices`); none of them sends mail or writes to valuemize. Drafted enquiries are attached to a recommendation and sent only when a person accepts it, and only through the connected mailbox. Requests for quotation for new parts are sent when a person clicks **Request Quotes**.
- The app only sends from `MAILBOX_ADDRESS` and only imports mail whose To or Cc is exactly that address (checked per message after the server search).
- **Team sign-in** (on when `AUTH_ALLOWED_EMAILS` lists the team): a team member enters their address on the login page and gets a one-time link from the agent mailbox (valid 15 minutes; opening it shows a "Sign in" button, so mail scanners cannot use it up). Only listed addresses get mail, at most 5 links per hour each, and the page answers the same for any address. Removing someone from the list signs them out. Sessions last 14 days. The cookie is signed with `SESSION_SECRET`, or a key derived from `MAIL_PASSWORD` (changing it signs everyone out). Always reachable without signing in: the scheduled sync (`/api/mail/sync`; set `CRON_SECRET` to lock it) and the MCP endpoint (set `MCP_TOKEN`).
- While test mode is on, approved enquiries can only ever reach the agent mailbox itself. Live sending also refuses anything that is not a valid address (e.g. "unknown").
- Test mode is the default: approved enquiries go to our own mailbox, marked `[TEST for supplier@…]`. Only `MAIL_LIVE_SEND=true` in Vercel sends to suppliers, and reserved demo addresses (`*.example`) are always refused.
- Mailbox and valuemize tokens are stored encrypted in Redis.
- Recommendation e-mails go only to the addresses in `AGENT_NOTIFY_EMAILS` (at most 10).
- Claude spend is capped per day (`CLAUDE_DAILY_BUDGET_CHF`, default CHF 5). Every response's usage is priced (tokens per model, including refusal fallbacks, plus web searches) and added to a daily counter; once the cap is reached, the agent switches to its rule-based steps until midnight Swiss time. One call in flight can overshoot slightly, so also set a monthly spend limit for the workspace in the Claude Console as a hard ceiling.
- Price changes from signals are recorded as scenarios; only syncing a supplier quote writes a price to valuemize.
- Without team sign-in, anyone with the link can trigger Claude runs; the daily spend cap limits what that can cost. `MCP_TOKEN` protects the test MCP server at `/api/mcp`, which neither optional gate covers.

## Known limitations

- The free Redis plan has no persistence: if the database restarts, the app reseeds the demo data.
- Several runs flagging the same part can create duplicate "get new quotes" recommendations.
- The mailbox is checked every 30 minutes by a GitHub Actions job (`.github/workflows/mail-sync.yml`; GitHub may start it 10-20 minutes late), plus Vercel's daily cron and **Check mailbox now**. New mail is then analysed by the agent automatically, one mail at a time; each mail once (a failed run is not retried; use **Run agent again** on the run page). Enquiries still need a person's approval. The repo is public, so the job's Actions minutes are free.
- Suppliers that do not reply are not reminded yet.
- On the offline demo data the parts and suppliers are made up, so real supplier mail rarely matches them.
- In rule-based mode, enquiry text says "announced price change" even when the trigger was a market check.

## Current deployment

| | Status |
|---|---|
| Hosting | Vercel project `valuemax`, deploys automatically from `main` |
| Storage | Redis (free plan), connected |
| Team sign-in | On: e-mail login links for the addresses in `AUTH_ALLOWED_EMAILS` (ask the owner to be added) |
| Mailbox | valuemax2026@gmail.com over IMAP/SMTP, test mode (enquiries only reach the mailbox itself) |
| Mail sync | Every 30 minutes (GitHub Actions) plus daily (Vercel Cron); `/api/mail/sync` requires `CRON_SECRET`, set in both Vercel and the GitHub repo secrets |
| Password (`APP_PASSWORD`) | Off |
| Claude key | Set in Vercel as `ANTRHOPIC_API_KEY` (this spelling is accepted alongside `ANTHROPIC_API_KEY`) |
| Claude spend cap | CHF 5 per day (`CLAUDE_DAILY_BUDGET_CHF`), shown in the sidebar |
| valuemize MCP | ETH sandbox, manual OAuth client "Valuemize Agentic Studio" (`VALUEMIZE_CLIENT_ID`, `VALUEMIZE_CLIENT_SECRET`); a team member clicks **Connect valuemize** on the dashboard once |
| Recommendation e-mails | `AGENT_NOTIFY_EMAILS` |
| Test MCP token (`MCP_TOKEN`) | Not set: the test MCP server at `/api/mcp` is open |



Outlook.com does not accept app passwords, so an Outlook mailbox needs a Microsoft app registration instead (`MS_CLIENT_ID`, `MS_CLIENT_SECRET`; register with "Personal Microsoft accounts" allowed, redirect URI `https://valuemax-five.vercel.app/api/auth/callback`, delegated Graph permissions `Mail.ReadWrite`, `Mail.Send`, `User.Read`, `offline_access`), then connect it through `/api/auth/login?purpose=mailbox`. When `MAIL_PASSWORD` is set, the IMAP mailbox is used instead. The same registration can provide optional team sign-in (`AUTH_ALLOWED_EMAILS`).
