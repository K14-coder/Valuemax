// Domain model for Valuemize Agent Studio: a local copy of the valuemize system of record
// (materials, parts, suppliers, products, variants, BOMs, cost tracking)
// plus the agent's own records (mail, supplier requests, runs, recommendations, notifications).

export type Material = {
  id: string;
  name: string;
  category: "metal" | "polymer" | "electronics" | "other";
  unit: "kg" | "pcs";
  pricePerUnit: number; // EUR, current reference price
  aliases: string[]; // names used in mails / market news
};

export type MaterialContent = { materialId: string; qty: number }; // qty in material unit per part

/** valuemize price types: quote = supplier offer, target = planning/target price, standard, contract. */
export type PriceType = "quote" | "target" | "standard" | "contract";

export type Part = {
  id: string;
  partNumber: string;
  name: string;
  supplierId: string; // "" while a new part has no supplier yet
  price: number; // EUR purchase price per piece (for a new part: its target price until quoted)
  priceType?: PriceType; // missing = standard
  status?: "new" | "active"; // new = identified in a product variant, not yet sourced/priced
  newPart?: boolean; // introduced with a planned variant; stays true after it is priced
  priceUpdatedAt?: string | null;
  abcClass: "A" | "B" | "C";
  critical: boolean; // single source / long lead time / safety relevant
  commodity: string; // purchasing category, e.g. "copper components"
  materials: MaterialContent[];
  lastReviewed: string | null; // ISO date of last manual cost review
  // set for parts loaded from the real valuemize (a BUY node in a project's BOM)
  vmz?: { projectId: number; nodeId: number; variantIds: number[] | null; calculationId?: number | null } | null;
};

export type Supplier = {
  id: string;
  name: string;
  country: string;
  email: string;
  existing: boolean; // false = candidate not yet buying from (e.g. found in earlier market research)
  commodities: string[]; // what they can supply, used to find alternative sources
  notes?: string;
};

export type BomLine = { partId: string; qty: number };

export type Variant = {
  id: string;
  productId: string;
  name: string;
  status?: "active" | "planned"; // planned = not in series production yet (no effect on cost impacts)
  salesPrice: number; // EUR per unit
  annualUnits: number;
  labourCost: number; // EUR per unit (in-house assembly)
  overheadPct: number; // overhead on material cost, e.g. 0.08
  bom: BomLine[];
  source?: "valuemize"; // mirrored from the real valuemize (only its new parts)
};

export type Product = {
  id: string;
  name: string;
  description: string;
  variantIds: string[];
  source?: "valuemize"; // a valuemize project, mirrored for its new parts
};

export type CostChange = {
  id: string;
  createdAt: string;
  runId: string | null;
  target: { kind: "material"; materialId: string } | { kind: "part"; partId: string };
  oldValue: number;
  newValue: number;
  changePct: number;
  source: string; // e.g. "Mail from Kupferwerk Rhein", "Web search", "Manual"
  status: "scenario" | "applied" | "dismissed";
};

export type MailDirection = "inbound" | "outbound";

/** A file attached to an incoming mail. PDFs are read on import; only their text is stored. */
export type MailAttachment = { filename: string; contentType: string; size: number; text?: string | null };

export type InboxMail = {
  id: string;
  receivedAt: string;
  from: string;
  fromName: string;
  subject: string;
  body: string;
  kind?: "price_notice" | "quote" | "market_news" | "supplier_offer" | "irrelevant" | "unknown";
  processed: boolean;
  runId?: string | null;
  relatedEnquiryId?: string | null; // set when this mail answers an outbox enquiry
  source?: "demo" | "outlook" | "imap"; // synced from the connected mailbox (Outlook via Graph, or IMAP)
  conversationId?: string | null; // Outlook conversation, used to match replies to enquiries
  attachments?: MailAttachment[];
};

export type OutboxStatus = "draft" | "approved" | "sent" | "discarded";

export type OutboxMail = {
  id: string;
  createdAt: string;
  updatedAt: string;
  runId: string | null;
  partId: string | null;
  supplierId: string | null;
  to: string;
  toName: string;
  subject: string;
  body: string;
  reasoning: string; // why the agent wants to send this
  status: OutboxStatus;
  sentAt?: string | null;
  replyMailId?: string | null;
  // set when the enquiry really went out through the connected mailbox
  delivery?: {
    mode: "test" | "live"; // test = delivered to our own mailbox instead of the supplier
    deliveredTo: string;
    conversationId: string;
    internetMessageId: string;
  } | null;
  sendError?: string | null;
  testReplySentAt?: string | null; // a real test reply was e-mailed into our mailbox (test mode)
  attachmentName?: string | null; // the RFQ PDF sent with it
};

export type RecommendationType =
  | "switch_variant"
  | "raise_price"
  | "discontinue"
  | "renegotiate"
  | "monitor";

export type Recommendation = {
  id: string;
  createdAt: string;
  runId: string;
  productId: string;
  variantId: string | null;
  type: RecommendationType;
  title: string;
  reasoning: string;
  costImpactPerYear: number; // EUR, positive = margin protected / gained
  status: "open" | "accepted" | "rejected";
  partId?: string | null;
  // supplier enquiries the agent drafted for this recommendation; accepting it sends them
  enquiryIds?: string[];
  decidedAt?: string | null;
};

/** An e-mail the agent sent to the team (recommendations, new quotes). */
export type Notification = {
  id: string;
  createdAt: string;
  runId: string | null;
  kind: "recommendations" | "quote";
  to: string[];
  subject: string;
  text: string;
  status: "sent" | "not_sent";
  note?: string | null; // why it was not sent, or what failed
};

export type StepKey = "detect" | "map" | "assess" | "decide" | "follow_up";

export type RunStep = {
  key: StepKey;
  status: "pending" | "running" | "done" | "skipped" | "error";
  summary: string;
  data?: unknown;
  startedAt?: string;
  finishedAt?: string;
};

export type RunTrigger =
  | { kind: "mail"; mailId: string }
  | { kind: "pricing"; partIds: string[] } // pricing agent: request quotes for new parts
  | { kind: "manual"; productId: string }
  | { kind: "web"; query: string };

export type AgentRun = {
  id: string;
  createdAt: string;
  finishedAt?: string;
  trigger: RunTrigger;
  mode: "claude" | "rules"; // rules = no API key configured, deterministic fallback
  status: "running" | "done" | "error";
  error?: string;
  steps: RunStep[];
};

export type DetectedChange = {
  target: { kind: "material"; materialId: string } | { kind: "part"; partId: string };
  label: string;
  changePct: number; // +0.08 = +8 %
  evidence: string;
};
