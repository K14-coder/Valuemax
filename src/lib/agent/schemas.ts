import { z } from "zod";
import type { DetectedChange, InboxMail } from "../types";

// Structured-output schemas for the Claude steps, plus the shared result types
// the rule-based fallback also produces.

export const DetectSchema = z.object({
  relevant: z.boolean().describe("true if the text contains a cost-relevant price signal or a supplier offer"),
  kind: z.enum(["price_notice", "quote", "market_news", "supplier_offer", "irrelevant"]),
  summary: z.string().describe("One or two sentences for the cost manager"),
  changes: z.array(
    z.object({
      targetKind: z.enum(["material", "part"]),
      targetId: z.string().describe("A material id (mat-...) or part id (p-...) from the catalog"),
      changePct: z.number().describe("Relative change, e.g. 0.075 for +7.5 %, -0.03 for -3 %"),
      evidence: z.string().describe("Short quote from the text supporting this change"),
    }),
  ),
  offer: z
    .object({
      partId: z.string(),
      unitPrice: z.number().describe("Offered unit price in EUR"),
      leadTimeWeeks: z.number().nullable(),
    })
    .nullable()
    .describe("Only for supplier offers / quotes that state a unit price for one catalog part"),
});

export type DetectResult = {
  relevant: boolean;
  kind: NonNullable<InboxMail["kind"]>;
  summary: string;
  changes: DetectedChange[];
  offer: { partId: string; unitPrice: number; leadTimeWeeks: number | null } | null;
};

export const DecideSchema = z.object({
  summary: z.string().describe("Two to three sentences for the cost manager"),
  recommendations: z.array(
    z.object({
      productId: z.string(),
      variantId: z.string().nullable(),
      type: z.enum(["switch_variant", "raise_price", "discontinue", "renegotiate", "monitor"]),
      title: z.string(),
      reasoning: z.string().describe("Cite the numbers from the assessment"),
      costImpactPerYear: z.number().describe("EUR per year of margin protected or gained, from the assessment numbers"),
    }),
  ),
  criticalParts: z
    .array(z.object({ partId: z.string(), reason: z.string() }))
    .describe("At most 2 parts that justify asking suppliers for quotes"),
});

export type DecideResult = z.infer<typeof DecideSchema>;

export type EnquiryDraft = {
  supplierId: string | null;
  supplierName: string;
  email: string;
  newSupplier: boolean;
  subject: string;
  body: string;
  reasoning: string;
};

export const MarketSchema = z.object({
  materials: z.array(
    z.object({
      materialId: z.string(),
      marketPrice: z.number().nullable().describe("Current market price in EUR per unit, if found"),
      changePct: z.number().describe("Relative change versus our reference price, e.g. 0.05 for +5 %"),
      evidence: z.string().describe("Source and date of the figure"),
    }),
  ),
});
