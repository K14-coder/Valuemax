import "server-only";
import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";
import type { InboxMail } from "./types";

// PDFs in both directions:
// - every request for quotation goes out with an RFQ document attached (rfqPdf),
// - suppliers often answer with their quotation as a PDF: its text is read on import (pdfText)
//   and handed to the agent together with the mail body (mailText).

const MAX_TEXT = 12_000;

/** Text of a PDF, or null if it has none (e.g. a scan) or cannot be read. */
export async function pdfText(bytes: Uint8Array): Promise<string | null> {
  try {
    const { extractText, getDocumentProxy } = await import("unpdf");
    const doc = await getDocumentProxy(new Uint8Array(bytes));
    const { text } = await extractText(doc, { mergePages: true });
    const clean = String(text).replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
    return clean ? clean.slice(0, MAX_TEXT) : null;
  } catch (e) {
    console.error("[agent-studio] could not read PDF", e);
    return null;
  }
}

/** What the agent reads of a mail: the body plus the text of its PDF attachments. */
export function mailText(mail: Pick<InboxMail, "body" | "attachments">): string {
  const parts = [mail.body];
  for (const a of mail.attachments ?? [])
    if (a.text) parts.push(`--- Attachment: ${a.filename} ---\n${a.text}`);
    else if (/pdf/i.test(a.contentType)) parts.push(`--- Attachment: ${a.filename} (PDF without readable text) ---`);
  return parts.join("\n\n");
}

/** A mail as the agent sees it, with its attachments folded into the body. */
export const forAgent = <T extends InboxMail>(mail: T): T => ({ ...mail, body: mailText(mail) });

// --- writing PDFs ---

// the standard PDF fonts only cover Windows-1252; replace anything else
const safe = (s: string) =>
  s
    .replace(/[→⇒]/g, "->")
    .replace(/[≈]/g, "~")
    .replace(/[^\x20-\x7e\xa0-\xff€–—‘’“”•…\n]/g, "?");

type Writer = { page: PDFPage; y: number; font: PDFFont; bold: PDFFont };

function line(w: Writer, text: string, opts: { size?: number; bold?: boolean; color?: [number, number, number]; gap?: number } = {}) {
  const size = opts.size ?? 10.5;
  const font = opts.bold ? w.bold : w.font;
  const maxWidth = 595 - 2 * 56;
  // simple word wrap
  for (const para of safe(text).split("\n")) {
    let current = "";
    for (const word of para.split(" ")) {
      const next = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) > maxWidth && current) {
        w.page.drawText(current, { x: 56, y: w.y, size, font, color: rgb(...(opts.color ?? [0.12, 0.13, 0.15])) });
        w.y -= size * 1.45;
        current = word;
      } else current = next;
    }
    w.page.drawText(current, { x: 56, y: w.y, size, font, color: rgb(...(opts.color ?? [0.12, 0.13, 0.15])) });
    w.y -= size * 1.45;
  }
  w.y -= opts.gap ?? 0;
}

function table(w: Writer, rows: [string, string][]) {
  for (const [k, v] of rows) {
    w.page.drawText(safe(k), { x: 56, y: w.y, size: 10.5, font: w.bold, color: rgb(0.35, 0.37, 0.4) });
    w.page.drawText(safe(v), { x: 210, y: w.y, size: 10.5, font: w.font, color: rgb(0.12, 0.13, 0.15) });
    w.y -= 17;
  }
  w.y -= 8;
}

async function doc(title: string, subtitle: string) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  pdf.setProducer("Valuemize Agent Studio");
  const page = pdf.addPage([595, 842]); // A4
  const w: Writer = { page, y: 842 - 64, font: await pdf.embedFont(StandardFonts.Helvetica), bold: await pdf.embedFont(StandardFonts.HelveticaBold) };
  page.drawRectangle({ x: 0, y: 842 - 10, width: 595, height: 10, color: rgb(0.07, 0.58, 0.35) });
  line(w, title, { size: 20, bold: true, gap: 2 });
  line(w, subtitle, { size: 10, color: [0.42, 0.44, 0.47], gap: 14 });
  return { pdf, w };
}

const today = () => new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "long", year: "numeric", timeZone: "Europe/Zurich" });

/** The RFQ document attached to a request for quotation. */
export async function rfqPdf(r: {
  rfqNumber: string;
  supplierName: string;
  partNumber: string;
  partName: string;
  commodity: string;
  annualVolume: number;
  usedIn: string[];
  targetPrice?: number | null;
}) {
  const { pdf, w } = await doc("Request for Quotation", `${r.rfqNumber} · ${today()}`);
  line(w, `To: ${r.supplierName}`, { gap: 10 });
  line(w, "We are preparing a new product variant and ask for your quotation for the following part.", { gap: 10 });
  table(w, [
    ["Part number", r.partNumber],
    ["Description", r.partName],
    ["Commodity", r.commodity],
    ["Annual volume", `approx. ${r.annualVolume.toLocaleString("en")} pieces`],
    ["Used in", r.usedIn.join(", ") || "new product variant"],
    ["Start of delivery", "Q2 2027"],
    ["Incoterms", "FCA, your plant"],
  ]);
  line(w, "Please quote, stating the part number and this RFQ number:", { bold: true, gap: 2 });
  line(w, "• unit price at the stated annual volume (EUR per piece)\n• price validity and minimum order quantity\n• lead time in weeks\n• tooling costs, if any", { gap: 10 });
  line(w, "Drawings and specifications are available on request under NDA. Please reply to the e-mail this document came with.", { gap: 18 });
  line(w, "Kind regards\nCost Management", { gap: 0 });
  return pdf.save();
}

/**
 * The supplier reply used by "Simulate a supplier reply" (test mode): a deterministic price
 * between 86 % and 100 % of the target price (a part without one gets a typical price for its
 * commodity), a lead time, and the quotation PDF.
 */
export async function simulatedQuote(
  enquiryId: string,
  part: { partNumber: string; name: string; price: number; commodity: string },
  supplierName: string,
  annualVolume: number,
  /** A known price to replay (e.g. a supplier's list price); otherwise one is made up from the target. */
  quotedPrice?: number,
) {
  let h = 0;
  for (const c of enquiryId) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const typical: Record<string, number> = { electronics: 14.8, valves: 9.6, plastics: 2.4, "sheet metal": 6.9, cabling: 3.3, fans: 11.5, "aluminium enclosures": 18 };
  const base = part.price > 0 ? part.price : (typical[part.commodity] ?? 4.2);
  const unitPrice = quotedPrice && quotedPrice > 0 ? Math.round(quotedPrice * 100) / 100 : Math.round(base * (0.86 + (h % 140) / 1000) * 100) / 100;
  const leadTimeWeeks = 6 + (h % 14);
  const reference = `Q-${part.partNumber}-${(h % 9000) + 1000}`;
  const pdf = await quotePdf({ supplierName, partNumber: part.partNumber, partName: part.name, unitPrice, leadTimeWeeks, annualVolume, reference });
  return { unitPrice, leadTimeWeeks, reference, filename: `Quotation_${reference}.pdf`, pdf };
}

/** A supplier's quotation as a PDF (used for simulated supplier replies in test mode). */
export async function quotePdf(q: {
  supplierName: string;
  partNumber: string;
  partName: string;
  unitPrice: number;
  leadTimeWeeks: number;
  annualVolume: number;
  reference: string;
}) {
  const { pdf, w } = await doc(`Quotation – ${q.supplierName}`, `Ref. ${q.reference} · ${today()}`);
  line(w, "Thank you for your request. We are pleased to quote as follows:", { gap: 10 });
  table(w, [
    ["Part", `${q.partNumber} – ${q.partName}`],
    ["Quantity basis", `${q.annualVolume.toLocaleString("en")} pieces per year`],
    ["Unit price", `EUR ${q.unitPrice.toFixed(2)} per piece`],
    ["Lead time", `${q.leadTimeWeeks} weeks`],
    ["Validity", "90 days; price fixed for 12 months at the stated volume"],
    ["Payment terms", "30 days net"],
  ]);
  line(w, `Best regards\n${q.supplierName}`);
  return pdf.save();
}
