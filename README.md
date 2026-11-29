# Valuemax

A working prototype of the **AI cost agent on the valuemize MCP**: it reads the operator mailbox and market prices, maps every price signal to the bills of materials, recalculates each product variant, recommends actions and drafts supplier enquiries.

Supplier enquiries go to an in-app **outbox**, where the cost manager edits, approves or discards them. **Nothing is sent without a human approving it.** Without a connected mailbox, approving only marks the enquiry as sent and supplier replies can be simulated. With a real mailbox connected, Valuemax imports mail addressed to it and sends approved enquiries from it; in test mode (the default) they go to the Valuemax mailbox itself instead of the supplier.

**Live demo:** https://valuemax-five.vercel.app (public, no password).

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

## Pitch video voice-over

`node scripts/voiceover.mjs voices` and `node scripts/voiceover.mjs generate --voice <id>` turn the texts in `video/voiceover/scenes.json` into MP3s with ElevenLabs (`video/voiceover/out/`, not committed). The key goes in `video/.env.elevenlabs` (ignored by Git), never in the repo or a chat.

## Pricing new parts

1. valuemize has new parts in product variants (here: the planned variants "HX-12 Smart Grid" and "BS-10 Commercial 30 kWh", parts VM-4001 to VM-4005 with only a target price).
2. **New parts** lists them, loaded through `get_product_variants` and `get_parts_for_product_variant`.
3. **Request Quotes / Start Pricing Agent** (per part, or **Request Quotes for All Parts**) starts the pricing agent: it finds up to 3 suppliers per part (Claude with web search; without Claude, the known suppliers of that commodity) and e-mails each a request for quotation. The click is the approval, so the requests are sent right away; in test mode they go to the Valuemax mailbox itself.
4. The mailbox is checked every 30 minutes. A reply with a price is recognised as a quote, matched to its part and listed under **Supplier quotes**.
5. With **Automatically Sync Quotes to Valuemize** on, a quote is written to valuemize at once if it is the lowest for its part so far; otherwise quotes wait for **Sync** or **Sync All Quotes** (the lowest pending quote per part, never replacing a lower price already synced). Syncing calls `update_part_variant_price` with price type "quote"; for a new part the quoting supplier becomes its supplier and the part counts as priced.

Planned variants are not in series production, so price notices don't count them in cost impacts.

## valuemize (mock) and the MCP server

valuemize is the system of record. Here it is mocked with illustrative, made-up data (`src/lib/seed.ts`: two products, five variants in production plus two planned ones, 68 parts of which 5 are new, 20 suppliers; supplier addresses use reserved `.example` domains) behind a service layer (`src/lib/valuemize.ts`). The same functions are exposed over MCP at **`/api/mcp`** (Streamable HTTP): `list_products`, `get_product`, `get_bom`, `search_parts`, `get_part`, `list_materials`, `list_suppliers`, `recalculate`, `record_cost_change`, `get_cost_changes`, and for pricing new parts `get_product_variants`, `get_parts_for_product_variant` and `update_part_variant_price` (price + price type: quote, target, standard, contract). `update_part_variant_price` changes master data, so set `MCP_TOKEN` before giving the endpoint to anyone. When `MCP_TOKEN` is set, clients must send `Authorization: Bearer <token>`. To connect the real valuemize, replace the service layer.

## Project layout

```
src/
  app/                 Next.js pages (dashboard, inbox, outbox, runs, recommendations,
                       products, costs, mcp) and server actions (actions.ts)
  app/api/mcp/         MCP server
  app/api/auth/        mailbox connection and optional team sign-in (Microsoft OAuth callback)
  app/api/mail/sync/   mailbox sync (daily Vercel Cron, see vercel.json)
  app/login/           sign-in page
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
    auth.ts, session.ts  optional team sign-in (allowlist, signed session cookie)
    crypto.ts          cookie signing, token encryption
    mail/microsoft.ts  Microsoft OAuth and Graph mail API
    mail/mailbox.ts    connected mailbox: sync, send, test mode
  proxy.ts             optional sign-in gate (and optional APP_PASSWORD)
tests/                 rule, cost-engine, sign-in and mailbox tests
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
- Secrets (`ANTHROPIC_API_KEY`, `MS_CLIENT_SECRET`, `MCP_TOKEN`, `REDIS_URL` and the others in `.env.example`) live only in the Vercel project settings, never in the repo. Never put a mailbox password anywhere: the mailbox is connected through Microsoft's sign-in page.

## Safety

- Mail and web content are treated as untrusted data in every prompt; the Detect step has no tools.
- The only tool that "writes" outward is `draft_enquiry`, which only creates outbox drafts. A human approves each one; only then is it sent, and only through the connected mailbox.
- Valuemax only sends from `MAILBOX_ADDRESS` and only imports mail whose To or Cc is exactly that address (checked per message after the server search).
- **Team sign-in** (on when `AUTH_ALLOWED_EMAILS` lists the team): a team member enters their address on the login page and gets a one-time link from the Valuemax mailbox (valid 15 minutes; opening it shows a "Sign in" button, so mail scanners cannot use it up). Only listed addresses get mail, at most 5 links per hour each, and the page answers the same for any address. Removing someone from the list signs them out. Sessions last 14 days. The cookie is signed with `SESSION_SECRET`, or a key derived from `MAIL_PASSWORD` (changing it signs everyone out). Always reachable without signing in: the scheduled sync (`/api/mail/sync`; set `CRON_SECRET` to lock it) and the MCP endpoint (set `MCP_TOKEN`).
- While test mode is on, approved enquiries can only ever reach the Valuemax mailbox itself. Live sending also refuses anything that is not a valid address (e.g. "unknown").
- Test mode is the default: approved enquiries go to our own mailbox, marked `[TEST for supplier@…]`. Only `MAIL_LIVE_SEND=true` in Vercel sends to suppliers, and reserved demo addresses (`*.example`) are always refused.
- Mailbox tokens are stored encrypted in Redis. Valuemax never sees the mailbox password.
- Claude spend is capped per day (`CLAUDE_DAILY_BUDGET_CHF`, default CHF 5). Every response's usage is priced (tokens per model, including refusal fallbacks, plus web searches) and added to a daily counter; once the cap is reached, the agent switches to its rule-based steps until midnight Swiss time. One call in flight can overshoot slightly, so also set a monthly spend limit for the workspace in the Claude Console as a hard ceiling.
- Cost changes are recorded as scenarios; the cost manager applies them to master data on the Cost tracking page.
- Because the site is public, anyone with the link can trigger Claude runs; the daily spend cap below limits what that can cost. `MCP_TOKEN` protects the MCP endpoint, which neither optional gate covers.

## Known limitations

- The Claude path has not been run end to end yet; until `ANTHROPIC_API_KEY` is set, the live demo uses the rule-based fallback.
- The free Redis plan has no persistence: if the database restarts, the app reseeds the demo data.
- Several runs flagging the same part can create duplicate outbox drafts.
- The mailbox is checked every 30 minutes by a GitHub Actions job (`.github/workflows/mail-sync.yml`; GitHub may start it 10-20 minutes late), plus Vercel's daily cron and **Sync now**. New mail is then analysed by the agent automatically, one mail at a time; each mail once (a failed run is not retried; use **Run agent again**). Enquiries still need a person's approval. The job uses about 1,500 of GitHub's 2,000 free Actions minutes per month for private repos.
- The demo parts and suppliers are made up, so real supplier mail will rarely match a part number until real valuemize data is connected.
- In rule-based mode, enquiry text says "announced price change" even when the trigger was a market check.

## Current deployment

| | Status |
|---|---|
| Hosting | Vercel project `valuemax`, deploys automatically from `main` |
| Storage | Redis (free plan), connected |
| Team sign-in | On: e-mail login links for the 4 addresses in `AUTH_ALLOWED_EMAILS` (ask the owner to be added) |
| Mailbox | valuemax2026@gmail.com over IMAP/SMTP, test mode (enquiries only reach the mailbox itself) |
| Mail sync | Every 30 minutes (GitHub Actions) plus daily (Vercel Cron); `/api/mail/sync` requires `CRON_SECRET`, set in both Vercel and the GitHub repo secrets |
| Password (`APP_PASSWORD`) | Off |
| Claude key | Set in Vercel as `ANTRHOPIC_API_KEY` (this spelling is accepted alongside `ANTHROPIC_API_KEY`) |
| Claude spend cap | CHF 5 per day (`CLAUDE_DAILY_BUDGET_CHF`), shown in the sidebar |
| MCP token (`MCP_TOKEN`) | Not set yet: `/api/mcp` is open |

## Connecting the mailbox

Valuemax reads mail over IMAP and sends over SMTP with an app password, so any normal mail provider works. Use a mailbox that is **only for Valuemax**: its password then opens nothing else.

1. **Create the mailbox**, for example a free Gmail account, or a new address on your own domain at Infomaniak.
2. **Create an app password**:
   - Gmail: turn on 2-Step Verification, then https://myaccount.google.com/apppasswords → create one named "Valuemax". IMAP is on by default.
   - Infomaniak: the mailbox password works; if two-factor login is on, create an application password in the Infomaniak manager.
   - GMX: enable "POP3/IMAP access" in the mailbox settings.
3. **Vercel** → Settings → Environment Variables (Production), then redeploy:
   - `MAILBOX_ADDRESS`: the mailbox address
   - `MAIL_PASSWORD`: the app password (mark it Sensitive; never put it in the repo)
   - `MAIL_PROVIDER`: `gmail`, `infomaniak` or `gmx` (detected automatically for gmail.com, gmx.* and ik.me addresses; required for your own domain). Other providers: set `MAIL_IMAP_HOST` and `MAIL_SMTP_HOST` instead.
   - optional: `MAIL_USER` if the login name differs from the address; `CRON_SECRET` so only Vercel can trigger the daily sync
4. **Test**: open **Mailbox** → **Sync now**; send a price notice to the address from another account and run the agent on it; approve an enquiry in the outbox (it arrives in the Valuemax mailbox as `[TEST for …]`), reply to it, **Sync now** and run the agent on the reply.
5. **Go live** only when the suppliers' real addresses are in the drafts: set `MAIL_LIVE_SEND=true` and redeploy.

Syncing never marks mail as read. Sent enquiries are filed in the mailbox's Sent folder (Gmail does this itself).

### Alternative: Outlook.com through Microsoft

Outlook.com does not accept app passwords, so an Outlook mailbox needs a Microsoft app registration instead (`MS_CLIENT_ID`, `MS_CLIENT_SECRET`; register with "Personal Microsoft accounts" allowed, redirect URI `https://valuemax-five.vercel.app/api/auth/callback`, delegated Graph permissions `Mail.ReadWrite`, `Mail.Send`, `User.Read`, `offline_access`), then **Mailbox → Connect Outlook mailbox**. When `MAIL_PASSWORD` is set, the IMAP mailbox is used instead. The same registration can provide optional team sign-in (`AUTH_ALLOWED_EMAILS`).
