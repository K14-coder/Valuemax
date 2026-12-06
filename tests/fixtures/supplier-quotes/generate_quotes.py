#!/usr/bin/env python3
"""Builds the supplier quotation test set for the "receive and extract quotes" step.

Writes, next to this script:
  Q01_..pdf .. Q10_..pdf   supplier quotations (text-based PDFs)
  Q01_email.txt .. Q10_email.txt   the e-mail each PDF is attached to
  answer-key.json          the correct extraction per PDF
  README.md                file / case / expected agent action

Every value in the PDFs comes from the same data that fills answer-key.json, so the two cannot
drift apart. Run:  python3 generate_quotes.py   (needs reportlab; on Python 3.9 use reportlab 4.2.x)
Check afterwards:  python3 verify_quotes.py      (needs: pip install pypdf pymupdf)

All companies, people, addresses, VAT numbers, e-mail addresses and phone numbers are invented.
"""

import json
import os
from decimal import Decimal, ROUND_HALF_UP

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_LEFT, TA_RIGHT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas
from reportlab.platypus import (KeepTogether, PageBreak, Paragraph, SimpleDocTemplate, Spacer,
                                Table, TableStyle)

OUT = os.path.dirname(os.path.abspath(__file__))
TEST_FOOTER = "Fictitious test document for the VAS agent. Not a real offer."
PAGE_W, PAGE_H = A4

BUYER_EMAIL = "Alpentherm Einkauf <rfq-alpentherm@example.com>"

# --------------------------------------------------------------------------------------------
# Fonts: system TrueType fonts where available (macOS), standard PDF fonts otherwise.

FONT_DIR = "/System/Library/Fonts/Supplemental"
FONT_FILES = {
    "Arial": ("Arial.ttf", "Arial Bold.ttf", "Arial Italic.ttf", "Arial Bold Italic.ttf"),
    "ArialNarrow": ("Arial Narrow.ttf", "Arial Narrow Bold.ttf", "Arial Narrow Italic.ttf", "Arial Narrow Bold Italic.ttf"),
    "Georgia": ("Georgia.ttf", "Georgia Bold.ttf", "Georgia Italic.ttf", "Georgia Bold Italic.ttf"),
    "Verdana": ("Verdana.ttf", "Verdana Bold.ttf", "Verdana Italic.ttf", "Verdana Bold Italic.ttf"),
    "Trebuchet": ("Trebuchet MS.ttf", "Trebuchet MS Bold.ttf", "Trebuchet MS Italic.ttf", "Trebuchet MS Bold Italic.ttf"),
    "TimesNR": ("Times New Roman.ttf", "Times New Roman Bold.ttf", "Times New Roman Italic.ttf", "Times New Roman Bold Italic.ttf"),
    "CourierNew": ("Courier New.ttf", "Courier New Bold.ttf", "Courier New Italic.ttf", "Courier New Bold Italic.ttf"),
    "Tahoma": ("Tahoma.ttf", "Tahoma Bold.ttf", "Tahoma.ttf", "Tahoma Bold.ttf"),
}
FALLBACK = {
    "Arial": "Helvetica", "ArialNarrow": "Helvetica", "Verdana": "Helvetica", "Trebuchet": "Helvetica",
    "Tahoma": "Helvetica", "Georgia": "Times", "TimesNR": "Times", "CourierNew": "Courier",
}
BUILTIN = {
    "Helvetica": ("Helvetica", "Helvetica-Bold", "Helvetica-Oblique", "Helvetica-BoldOblique"),
    "Times": ("Times-Roman", "Times-Bold", "Times-Italic", "Times-BoldItalic"),
    "Courier": ("Courier", "Courier-Bold", "Courier-Oblique", "Courier-BoldOblique"),
}
_fonts = {}


def font(family):
    """Returns (regular, bold, italic, bold-italic) font names for a family."""
    if family in _fonts:
        return _fonts[family]
    if family in BUILTIN:
        return BUILTIN[family]
    files = FONT_FILES[family]
    try:
        names = []
        for suffix, f in zip(("", "-Bold", "-Italic", "-BoldItalic"), files):
            name = family + suffix
            pdfmetrics.registerFont(TTFont(name, os.path.join(FONT_DIR, f)))
            names.append(name)
        pdfmetrics.registerFontFamily(family, normal=names[0], bold=names[1], italic=names[2], boldItalic=names[3])
        _fonts[family] = tuple(names)
    except Exception:
        _fonts[family] = BUILTIN[FALLBACK[family]]
    return _fonts[family]


# --------------------------------------------------------------------------------------------
# Numbers and dates

D = Decimal


def q2(x):
    return D(str(x)).quantize(D("0.01"), rounding=ROUND_HALF_UP)


def money(x, style="en"):
    s = "{:,.2f}".format(q2(x))
    if style == "de":
        s = s.replace(",", "X").replace(".", ",").replace("X", ".")
    elif style == "ch":
        s = s.replace(",", "'")
    return s


def num(n, style="en"):
    s = "{:,}".format(int(n))
    if style == "de":
        s = s.replace(",", ".")
    elif style == "ch":
        s = s.replace(",", "'")
    return s


MONTHS_EN = ["January", "February", "March", "April", "May", "June", "July", "August",
             "September", "October", "November", "December"]


def date_de(iso):
    y, m, d = iso.split("-")
    return "%s.%s.%s" % (d, m, y)


def date_en(iso):
    y, m, d = iso.split("-")
    return "%d %s %s" % (int(d), MONTHS_EN[int(m) - 1], y)


def date_en_short(iso):
    y, m, d = iso.split("-")
    return "%s %s %s" % (d, MONTHS_EN[int(m) - 1][:3], y)


def date_it(iso):
    y, m, d = iso.split("-")
    return "%s/%s/%s" % (d, m, y)


def f(x):
    """Decimal -> float for JSON."""
    return float(q2(x))


# --------------------------------------------------------------------------------------------
# Document plumbing: page header callbacks plus a canvas that writes "page x of y" and footer.


def numbered_canvas(footer_lines, page_fmt, font_name, accent=colors.HexColor("#666666")):
    class NumberedCanvas(canvas.Canvas):
        def __init__(self, *args, **kwargs):
            canvas.Canvas.__init__(self, *args, **kwargs)
            self._saved = []

        def showPage(self):
            self._saved.append(dict(self.__dict__))
            self._startPage()

        def save(self):
            total = len(self._saved)
            for state in self._saved:
                self.__dict__.update(state)
                self._footer(total)
                canvas.Canvas.showPage(self)
            canvas.Canvas.save(self)

        def _footer(self, total):
            self.saveState()
            self.setStrokeColor(colors.HexColor("#bbbbbb"))
            self.setLineWidth(0.4)
            self.line(18 * mm, 24 * mm, PAGE_W - 18 * mm, 24 * mm)
            self.setFont(font_name, 6.8)
            self.setFillColor(accent)
            y = 20.5 * mm
            for line in footer_lines:
                self.drawString(18 * mm, y, line)
                y -= 3.2 * mm
            self.drawRightString(PAGE_W - 18 * mm, 20.5 * mm, page_fmt % (self._pageNumber, total))
            self.setFont(font_name, 7)
            self.setFillColor(colors.HexColor("#b00020"))
            self.drawCentredString(PAGE_W / 2, 8 * mm, TEST_FOOTER)
            self.restoreState()

    return NumberedCanvas


def build(path, story, first, later=None, top=60 * mm, bottom=32 * mm, lr=20 * mm, footer=(),
          page_fmt="Page %d of %d", font_name="Helvetica", title="", author=""):
    doc = SimpleDocTemplate(path, pagesize=A4, topMargin=top, bottomMargin=bottom, leftMargin=lr,
                            rightMargin=lr, title=title, author=author,
                            subject=TEST_FOOTER, creator="generate_quotes.py")
    doc.build(story, onFirstPage=first, onLaterPages=later or first,
              canvasmaker=numbered_canvas(list(footer), page_fmt, font_name))


def styles(family, size=9.5, leading=None, color=colors.black):
    r, b, i, bi = font(family)
    lead = leading or size * 1.32
    return {
        "body": ParagraphStyle("body", fontName=r, fontSize=size, leading=lead, textColor=color),
        "bodyj": ParagraphStyle("bodyj", fontName=r, fontSize=size, leading=lead, textColor=color, alignment=4),
        "small": ParagraphStyle("small", fontName=r, fontSize=size - 1.5, leading=(size - 1.5) * 1.3, textColor=color),
        "cell": ParagraphStyle("cell", fontName=r, fontSize=size - 1, leading=(size - 1) * 1.25),
        "cellr": ParagraphStyle("cellr", fontName=r, fontSize=size - 1, leading=(size - 1) * 1.25, alignment=TA_RIGHT),
        "cellb": ParagraphStyle("cellb", fontName=b, fontSize=size - 1, leading=(size - 1) * 1.25),
        "cellbr": ParagraphStyle("cellbr", fontName=b, fontSize=size - 1, leading=(size - 1) * 1.25, alignment=TA_RIGHT),
        "h1": ParagraphStyle("h1", fontName=b, fontSize=size + 6, leading=(size + 6) * 1.2),
        "h2": ParagraphStyle("h2", fontName=b, fontSize=size + 1.5, leading=(size + 1.5) * 1.3, spaceBefore=4),
        "bold": ParagraphStyle("bold", fontName=b, fontSize=size, leading=lead),
        "right": ParagraphStyle("right", fontName=r, fontSize=size, leading=lead, alignment=TA_RIGHT),
        "center": ParagraphStyle("center", fontName=r, fontSize=size, leading=lead, alignment=TA_CENTER),
        "italic": ParagraphStyle("italic", fontName=i, fontSize=size, leading=lead),
        "fn": ParagraphStyle("fn", fontName=r, fontSize=size - 1.5, leading=(size - 1.5) * 1.35, leftIndent=10, firstLineIndent=-10),
        "fonts": (r, b, i, bi),
    }


def P(text, st):
    return Paragraph(text, st)


def lines(text, st):
    return P(text.replace("\n", "<br/>"), st)


BUYER_EN = "Alpentherm AG\nAttn. Ms Lena Meier, Procurement\nIndustriestrasse 99\n8400 Winterthur\nSwitzerland"
BUYER_DE = "Alpentherm AG\nFrau Lena Meier, Einkauf\nIndustriestrasse 99\nCH-8400 Winterthur\nSchweiz"
BUYER_CH = "Alpentherm AG\nEinkauf, Frau Lena Meier\nIndustriestrasse 99\n8400 Winterthur"


def key_base(**kw):
    base = {
        "file": None, "case": None, "status": "quoted", "supplier": None, "quote_number": None,
        "quote_date": None, "valid_until": None, "rfq_reference": None, "supersedes": None,
        "currency": None, "prices_include_vat": False, "incoterms": None, "payment_terms": None,
        "contact_person": None, "items": [], "one_time_charges": [], "surcharges": [], "discounts": [],
        "open_questions": [], "expected_agent_action": None, "facts_from_email_only": [],
        "derived_fields": [], "example_case": None,
    }
    base.update(kw)
    return base


def item(**kw):
    it = {
        "internal_part_id": None, "item_status": "quoted", "supplier_part_no": None, "description": None,
        "price_breaks": [], "unit": "pc", "moq": None, "lead_time_days": None, "lead_time_text": None,
        "alternative_to": None,
    }
    it.update(kw)
    return it


CASES = []


def case(fn):
    CASES.append(fn)
    return fn


# ============================================================================================
# Q01 Standard quote, English, CHF. Example case 1: the 3-way diverter valve at CHF 209.66.

@case
def q01():
    fam = "Helvetica"
    st = styles(fam, 9.5)
    r, b, i, bi = st["fonts"]
    price, qty = D("209.66"), 50
    total = q2(price * qty)
    K = key_base(
        file="Q01_RheinArmaturen_3WayDiverterValve.pdf", case="standard",
        supplier="Rhein Armaturen GmbH", quote_number="RA-Q-26-1187", quote_date="2026-12-03",
        valid_until="2027-01-02", rfq_reference="RFQ-AT7-2026-011", currency="CHF",
        incoterms="FCA Mannheim", payment_terms="30 days net", contact_person="Martin Keller",
        example_case="Case 1: one 3-way diverter valve (CHF 209.66) replaces two 2-way valves and a tee (CHF 351.09).",
        expected_agent_action="Save quote to valuemize for AT7-23-03: CHF 209.66 per piece, MOQ 50, 3 weeks.",
    )
    K["items"].append(item(
        internal_part_id="AT7-23-03", supplier_part_no="RA-3WV-1025",
        description='3-way motorised diverter valve, R 1", 230 V AC, Kvs 9.0',
        price_breaks=[{"min_qty": 50, "max_qty": None, "unit_price_net": f(price)}], moq=50,
        lead_time_days=21, lead_time_text="3 weeks"))
    it = K["items"][0]

    def first(c, doc):
        c.saveState()
        c.setFillColor(colors.HexColor("#1f4e8c"))
        c.rect(20 * mm, PAGE_H - 38 * mm, 18 * mm, 18 * mm, fill=1, stroke=0)
        c.setFillColor(colors.white)
        c.setFont(b, 15)
        c.drawCentredString(29 * mm, PAGE_H - 31.5 * mm, "RA")
        c.setFillColor(colors.HexColor("#1f4e8c"))
        c.setFont(b, 17)
        c.drawString(42 * mm, PAGE_H - 27 * mm, K["supplier"])
        c.setFont(r, 8.5)
        c.setFillColor(colors.HexColor("#444444"))
        c.drawString(42 * mm, PAGE_H - 32 * mm, "Valves and actuators for heating technology")
        c.drawString(42 * mm, PAGE_H - 36 * mm, "Hafenstrasse 41  |  68159 Mannheim  |  Germany")
        c.setFont(b, 20)
        c.setFillColor(colors.HexColor("#1f4e8c"))
        c.drawRightString(PAGE_W - 20 * mm, PAGE_H - 27 * mm, "QUOTATION")
        c.setStrokeColor(colors.HexColor("#1f4e8c"))
        c.setLineWidth(1.5)
        c.line(20 * mm, PAGE_H - 43 * mm, PAGE_W - 20 * mm, PAGE_H - 43 * mm)
        c.restoreState()

    details = Table([
        [P("Quotation no.", st["cellb"]), P(K["quote_number"], st["cell"])],
        [P("Date", st["cellb"]), P(date_en(K["quote_date"]), st["cell"])],
        [P("Your RFQ", st["cellb"]), P(K["rfq_reference"], st["cell"])],
        [P("Project", st["cellb"]), P("AT-7 Hydraulic Station", st["cell"])],
        [P("Contact", st["cellb"]), P("Martin Keller, Sales Engineer", st["cell"])],
        [P("Phone", st["cellb"]), P("+49 000 000-1187", st["cell"])],
        [P("E-mail", st["cellb"]), P("m.keller@rhein-armaturen.example.com", st["cell"])],
    ], colWidths=[22 * mm, 64 * mm])
    details.setStyle(TableStyle([("BOX", (0, 0), (-1, -1), 0.5, colors.HexColor("#1f4e8c")),
                                 ("BACKGROUND", (0, 0), (0, -1), colors.HexColor("#eaf0f8")),
                                 ("VALIGN", (0, 0), (-1, -1), "TOP"), ("TOPPADDING", (0, 0), (-1, -1), 2),
                                 ("BOTTOMPADDING", (0, 0), (-1, -1), 2)]))
    head = Table([[lines(BUYER_EN, st["body"]), details]], colWidths=[84 * mm, 86 * mm])
    head.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (0, 0), 0)]))

    hdr_st = ParagraphStyle("hdr", parent=st["cellb"], textColor=colors.white)
    rows = [[P(h, hdr_st) for h in ["Pos.", "Part no.", "Your part", "Description", "Qty", "Unit", "Unit price CHF", "Total CHF"]]]
    rows.append([P("10", st["cell"]), P(it["supplier_part_no"], st["cell"]), P(it["internal_part_id"], st["cell"]),
                 P(it["description"].replace('"', "&quot;"), st["cell"]), P(num(qty), st["cellr"]), P("pc", st["cell"]),
                 P(money(price), st["cellr"]), P(money(total), st["cellr"])])
    rows.append(["", "", "", P("Total net", st["cellb"]), "", "", "", P(money(total), st["cellbr"])])
    t = Table(rows, colWidths=[11 * mm, 24 * mm, 20 * mm, 50 * mm, 12 * mm, 11 * mm, 21 * mm, 21 * mm], repeatRows=1)
    t.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#1f4e8c")),
                           ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                           ("LINEBELOW", (0, 1), (-1, 1), 0.5, colors.grey),
                           ("LINEABOVE", (0, 2), (-1, 2), 1, colors.HexColor("#1f4e8c")),
                           ("VALIGN", (0, 0), (-1, -1), "TOP")]))

    terms = Table([
        [P("Minimum order quantity (MOQ)", st["cellb"]), P("50 pcs", st["cell"])],
        [P("Lead time", st["cellb"]), P("3 weeks after receipt of order", st["cell"])],
        [P("Validity", st["cellb"]), P("30 days (until %s)" % date_en(K["valid_until"]), st["cell"])],
        [P("Delivery terms", st["cellb"]), P("FCA Mannheim (Incoterms 2020)", st["cell"])],
        [P("Payment terms", st["cellb"]), P("30 days net", st["cell"])],
        [P("Packaging", st["cellb"]), P("Single carton, 10 pcs per outer box, included", st["cell"])],
    ], colWidths=[55 * mm, 115 * mm])
    terms.setStyle(TableStyle([("LINEBELOW", (0, 0), (-1, -1), 0.3, colors.HexColor("#cccccc")),
                               ("TOPPADDING", (0, 0), (-1, -1), 3)]))

    story = [head, Spacer(1, 8 * mm),
             P("<b>Quotation for %s: AT-7 Hydraulic Station</b>" % K["rfq_reference"], st["body"]), Spacer(1, 3 * mm),
             P("Dear Ms Meier,", st["body"]), Spacer(1, 2 * mm),
             P("Thank you for your request for quotation dated 1 December 2026. As requested, all prices are "
               "quoted in Swiss francs (CHF), net, excluding VAT. We are pleased to offer as follows:", st["body"]),
             Spacer(1, 4 * mm), t, Spacer(1, 6 * mm), P("Terms and conditions", st["h2"]), terms, Spacer(1, 6 * mm),
             P("The valve is a series product and fully compatible with the requested installation dimensions. "
               "Data sheet available on request.", st["body"]), Spacer(1, 4 * mm),
             P("We look forward to your order.", st["body"]), Spacer(1, 3 * mm),
             P("Kind regards<br/><br/>Martin Keller<br/>Sales Engineer, Rhein Armaturen GmbH", st["body"])]
    build(os.path.join(OUT, K["file"]), story, first, top=50 * mm, font_name=r, title="Quotation " + K["quote_number"],
          author=K["supplier"], footer=["Rhein Armaturen GmbH | Hafenstrasse 41 | 68159 Mannheim | Local court Mannheim HRB 000101 | VAT ID DE000000101",
                                        "Managing director: Paul Brenner | IBAN DE00 0000 0000 0000 0001 01"])
    email = {
        "subject": "Quotation RA-Q-26-1187 / your RFQ-AT7-2026-011 (AT7-23-03)",
        "from": "Martin Keller <m.keller@rhein-armaturen.example.com>",
        "body": "Dear Ms Meier,\n\nthank you for your enquiry RFQ-AT7-2026-011. Please find attached our quotation "
                "RA-Q-26-1187 for the 3-way motorised diverter valve (your part AT7-23-03).\n\n"
                "Kind regards\nMartin Keller\nRhein Armaturen GmbH",
    }
    return K, email


# ============================================================================================
# Q02 German quote with price breaks, CHF. Example case 1: two 2-way valves + tee = CHF 351.09.

@case
def q02():
    fam = "Arial"
    st = styles(fam, 9.2)
    r, b, i, bi = st["fonts"]
    valve = [(1, 499, D("194.60")), (500, 4999, D("182.30")), (5000, None, D("170.80"))]
    tee = [(1, 499, D("10.90")), (500, 4999, D("10.15")), (5000, None, D("9.49"))]
    set_price = q2(2 * valve[2][2] + tee[2][2])
    assert set_price == D("351.09")
    vol_valve, vol_tee = 80000, 40000
    tot_v, tot_t = q2(vol_valve * valve[2][2]), q2(vol_tee * tee[2][2])
    K = key_base(
        file="Q02_NeckarArmaturenwerk_Staffelpreise.pdf", case="price_breaks_german",
        supplier="Neckar Armaturenwerk GmbH", quote_number="AN-2026-04417", quote_date="2026-12-04",
        valid_until="2027-01-31", rfq_reference="RFQ-AT7-2026-012", currency="CHF",
        incoterms="FCA Heilbronn", payment_terms="14 Tage 2 % Skonto, 30 Tage netto", contact_person="Sabine Hartmann",
        discounts=[{"type": "early_payment", "percent": 2, "days": 14}],
        example_case="Case 1: the chosen design (two 2-way valves and a tee) costs CHF 351.09 per unit at the 5,000+ break.",
        expected_agent_action="Save both items with all three price breaks; parse the German number format; note 2 valves per "
                              "unit (80,000 pcs/year), so the 5,000+ break applies: 2 x 170.80 + 9.49 = CHF 351.09 per unit.",
    )

    def pb(rows):
        return [{"min_qty": a, "max_qty": z, "unit_price_net": f(p)} for a, z, p in rows]

    K["items"].append(item(internal_part_id="AT7-23-01", supplier_part_no="NA-KH-2510",
                           description='2-Wege-Motorkugelhahn 1", 230 V AC', price_breaks=pb(valve), moq=100,
                           lead_time_days=42, lead_time_text="6 Wochen", quantity_per_unit=2))
    K["items"].append(item(internal_part_id="AT7-23-02", supplier_part_no="NA-TS-1010",
                           description="T-Stück Rp 1 x Rp 1 x Rp 1, Rotguss", price_breaks=pb(tee), moq=500,
                           lead_time_days=14, lead_time_text="2 Wochen", quantity_per_unit=1))

    def first(c, doc):
        c.saveState()
        # logo: three wave lines
        c.setStrokeColor(colors.HexColor("#0a7a6b"))
        c.setLineWidth(2.2)
        for k in range(3):
            p = c.beginPath()
            y0 = PAGE_H - 20 * mm - k * 3.2 * mm
            p.moveTo(PAGE_W - 62 * mm, y0)
            p.curveTo(PAGE_W - 56 * mm, y0 + 3 * mm, PAGE_W - 50 * mm, y0 - 3 * mm, PAGE_W - 44 * mm, y0)
            c.drawPath(p, stroke=1, fill=0)
        c.setFont(b, 12)
        c.setFillColor(colors.HexColor("#0a7a6b"))
        c.drawString(PAGE_W - 62 * mm, PAGE_H - 34 * mm, "NECKAR")
        c.setFont(r, 7.5)
        c.drawString(PAGE_W - 62 * mm, PAGE_H - 37.5 * mm, "Armaturenwerk GmbH")
        c.setFillColor(colors.black)
        c.setFont(r, 7.5)
        y = PAGE_H - 44 * mm
        for ln in ["Salzstraße 18", "74076 Heilbronn", "Deutschland", "", "Tel. +49 000 000-4417",
                   "vertrieb@neckar-armaturen.example.com", "USt-IdNr. DE000000202"]:
            c.drawString(PAGE_W - 62 * mm, y, ln)
            y -= 3.6 * mm
        # DIN return address line
        c.setFont(r, 6.5)
        c.drawString(25 * mm, PAGE_H - 47 * mm, "Neckar Armaturenwerk GmbH · Salzstraße 18 · 74076 Heilbronn")
        c.setLineWidth(0.3)
        c.line(25 * mm, PAGE_H - 48 * mm, 110 * mm, PAGE_H - 48 * mm)
        c.restoreState()

    def later(c, doc):
        c.saveState()
        c.setFont(b, 9)
        c.setFillColor(colors.HexColor("#0a7a6b"))
        c.drawString(25 * mm, PAGE_H - 18 * mm, "Neckar Armaturenwerk GmbH  –  Angebot AN-2026-04417")
        c.restoreState()

    addr = lines(BUYER_DE, st["body"])
    info = Table([[P("Angebots-Nr.", st["cell"]), P(K["quote_number"], st["cellb"])],
                  [P("Datum", st["cell"]), P(date_de(K["quote_date"]), st["cell"])],
                  [P("Ihre Anfrage", st["cell"]), P(K["rfq_reference"], st["cell"])],
                  [P("Ansprechpartnerin", st["cell"]), P("Sabine Hartmann", st["cell"])],
                  [P("Gültig bis", st["cell"]), P(date_de(K["valid_until"]), st["cellb"])]],
                 colWidths=[30 * mm, 35 * mm])
    info.setStyle(TableStyle([("TOPPADDING", (0, 0), (-1, -1), 1), ("BOTTOMPADDING", (0, 0), (-1, -1), 1)]))
    top = Table([[addr, info]], colWidths=[100 * mm, 65 * mm])
    top.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (0, 0), 0)]))

    def break_table(pos, it, rows):
        hdr = [P(x, st["cellb"]) for x in ["Staffel (Stück)", "Einzelpreis CHF", "Preiseinheit"]]
        body = [hdr]
        for a, z, p in rows:
            rng = "%s – %s" % (num(a, "de"), num(z, "de")) if z else "ab %s" % num(a, "de")
            body.append([P(rng, st["cell"]), P(money(p, "de"), st["cellr"]), P("1 Stück", st["cell"])])
        bt = Table(body, colWidths=[40 * mm, 32 * mm, 26 * mm])
        bt.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#9fbfb9")),
                                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#d9eeea"))]))
        desc = [P("<b>Pos. %d  –  %s</b>" % (pos, it["description"].replace('"', "&quot;")), st["body"]),
                P("Ihre Teilenummer: %s   |   Unsere Art.-Nr.: %s" % (it["internal_part_id"], it["supplier_part_no"]), st["small"]),
                Spacer(1, 2 * mm), bt, Spacer(1, 2 * mm),
                P("Mindestbestellmenge: %s Stück   |   Lieferzeit: %s nach Auftragseingang" % (num(it["moq"], "de"), it["lead_time_text"]), st["body"])]
        return KeepTogether(desc)

    calc = Table([
        [P("<b>Beispielrechnung Jahresbedarf lt. Anfrage (40.000 Stationen)</b>", st["cell"]), "", "", ""],
        [P("Pos.", st["cellb"]), P("Menge", st["cellbr"]), P("Einzelpreis CHF", st["cellbr"]), P("Gesamt CHF", st["cellbr"])],
        [P("1  (2 Stück je Station)", st["cell"]), P(num(vol_valve, "de"), st["cellr"]), P(money(valve[2][2], "de"), st["cellr"]), P(money(tot_v, "de"), st["cellr"])],
        [P("2  (1 Stück je Station)", st["cell"]), P(num(vol_tee, "de"), st["cellr"]), P(money(tee[2][2], "de"), st["cellr"]), P(money(tot_t, "de"), st["cellr"])],
        [P("<b>Summe netto</b>", st["cell"]), "", "", P("<b>%s</b>" % money(tot_v + tot_t, "de"), st["cellr"])],
        [P("Je Station: 2 x %s + %s" % (money(valve[2][2], "de"), money(tee[2][2], "de")), st["cell"]), "", "",
         P(money(set_price, "de"), st["cellr"])],
    ], colWidths=[62 * mm, 30 * mm, 35 * mm, 38 * mm])
    calc.setStyle(TableStyle([("SPAN", (0, 0), (-1, 0)), ("LINEABOVE", (0, 4), (-1, 4), 0.8, colors.black),
                              ("BOX", (0, 0), (-1, -1), 0.5, colors.grey),
                              ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#f2f2f2"))]))

    story = [top, Spacer(1, 10 * mm), P("Angebot AN-2026-04417", st["h1"]), Spacer(1, 1 * mm),
             P("Projekt AT-7 Hydraulic Station  –  Ihre Anfrage %s vom 01.12.2026" % K["rfq_reference"], st["bold"]),
             Spacer(1, 5 * mm), P("Sehr geehrte Frau Meier,", st["body"]), Spacer(1, 2 * mm),
             P("vielen Dank für Ihre Anfrage. Gerne bieten wir Ihnen die folgenden Positionen an. Alle Preise verstehen "
               "sich in Schweizer Franken (CHF), netto, zuzüglich gesetzlicher Mehrwertsteuer. Es gilt jeweils der Preis "
               "der Staffel, in die die Abrufmenge fällt.", st["bodyj"]), Spacer(1, 5 * mm),
             break_table(1, K["items"][0], valve), Spacer(1, 6 * mm), break_table(2, K["items"][1], tee),
             PageBreak(), calc, Spacer(1, 7 * mm), P("Konditionen", st["h2"]),
             Table([[P("Lieferbedingung", st["cellb"]), P("FCA Heilbronn (Incoterms 2020)", st["cell"])],
                    [P("Zahlungsbedingungen", st["cellb"]), P(K["payment_terms"], st["cell"])],
                    [P("Gültig bis", st["cellb"]), P(date_de(K["valid_until"]), st["cell"])],
                    [P("Verpackung", st["cellb"]), P("Einwegkarton, im Preis enthalten", st["cell"])]],
                   colWidths=[45 * mm, 120 * mm], hAlign="LEFT"),
             Spacer(1, 7 * mm),
             P("Für Rückfragen stehen wir Ihnen gerne zur Verfügung und würden uns über Ihren Auftrag freuen.", st["body"]),
             Spacer(1, 4 * mm), P("Mit freundlichen Grüßen<br/><br/>Sabine Hartmann<br/>Vertriebsinnendienst", st["body"])]
    build(os.path.join(OUT, K["file"]), story, first, later, top=70 * mm, lr=25 * mm, font_name=r,
          page_fmt="Seite %d von %d", title="Angebot " + K["quote_number"], author=K["supplier"],
          footer=["Neckar Armaturenwerk GmbH | Sitz Heilbronn | Amtsgericht Stuttgart HRB 000202 | Geschäftsführer: Dr. Uwe Lang",
                  "Bank: Musterbank Heilbronn | IBAN DE00 0000 0000 0000 0002 02 | USt-IdNr. DE000000202"])
    email = {
        "subject": "Angebot AN-2026-04417 zu Ihrer Anfrage RFQ-AT7-2026-012",
        "from": "Sabine Hartmann <s.hartmann@neckar-armaturen.example.com>",
        "body": "Sehr geehrte Frau Meier,\n\nanbei erhalten Sie unser Angebot AN-2026-04417 für den 2-Wege-Motorkugelhahn "
                "(AT7-23-01) und das T-Stück (AT7-23-02) mit Staffelpreisen.\n\nMit freundlichen Grüßen\n"
                "Sabine Hartmann\nNeckar Armaturenwerk GmbH",
    }
    return K, email


# ============================================================================================
# Q03 Swiss supplier, CHF incl. 8.1 % MWST. Example case 2: magnetite separator, net CHF 186.13.

@case
def q03():
    fam = "Verdana"
    st = styles(fam, 8.6)
    r, b, i, bi = st["fonts"]
    gross, qty = D("201.21"), 100
    net = q2(gross / D("1.081"))
    assert net == D("186.13")
    total = q2(gross * qty)
    K = key_base(
        file="Q03_LimmatHaustechnik_Magnetitabscheider_CHF.pdf", case="chf_incl_vat",
        supplier="Limmat Haustechnik AG", quote_number="OF-26-0912", quote_date="2026-12-05",
        valid_until="2027-01-15", rfq_reference="RFQ-AT7-2026-013", currency="CHF", prices_include_vat=True,
        vat_rate_percent=8.1, incoterms="DAP Winterthur", payment_terms="30 Tage netto", contact_person="Reto Brunner",
        derived_fields=["items[0].price_breaks[0].unit_price_net"],
        example_case="Case 2: magnetite separator with built-in strainer, real price CHF 186.13 net (estimate was CHF 60.00).",
        expected_agent_action="Convert the gross price to net: CHF 201.21 / 1.081 = CHF 186.13; save the net price for AT7-41-04 "
                              "and record that the document quoted prices including 8.1 % MWST.",
    )
    K["items"].append(item(internal_part_id="AT7-41-04", supplier_part_no="LH-MAG-114",
                           description='Magnetitabscheider mit integriertem Schmutzfänger-Sieb, G 1 1/4"',
                           price_breaks=[{"min_qty": 20, "max_qty": None, "unit_price_net": f(net), "unit_price_gross": f(gross)}],
                           moq=20, lead_time_days=28, lead_time_text="4 Wochen"))
    it = K["items"][0]
    red = colors.HexColor("#c8102e")

    def first(c, doc):
        c.saveState()
        c.setFillColor(red)
        c.rect(0, PAGE_H - 12 * mm, PAGE_W, 12 * mm, fill=1, stroke=0)
        c.setFillColor(colors.white)
        c.setFont(b, 11)
        c.drawString(20 * mm, PAGE_H - 8 * mm, "LIMMAT HAUSTECHNIK AG")
        c.setFont(r, 7.5)
        c.drawRightString(PAGE_W - 20 * mm, PAGE_H - 8 * mm, "Heizung  |  Sanitär  |  Lüftung")
        # logo: red disc with two white waves
        c.setFillColor(red)
        c.circle(26 * mm, PAGE_H - 24 * mm, 6 * mm, fill=1, stroke=0)
        c.setStrokeColor(colors.white)
        c.setLineWidth(1.6)
        for dy in (-1.6 * mm, 1.6 * mm):
            p = c.beginPath()
            p.moveTo(21.5 * mm, PAGE_H - 24 * mm + dy)
            p.curveTo(24 * mm, PAGE_H - 22 * mm + dy, 28 * mm, PAGE_H - 26 * mm + dy, 30.5 * mm, PAGE_H - 24 * mm + dy)
            c.drawPath(p, stroke=1, fill=0)
        c.setFillColor(colors.black)
        c.setFont(r, 7.5)
        y = PAGE_H - 20 * mm
        for ln in ["Limmat Haustechnik AG", "Badenerstrasse 210", "8953 Dietikon", "Tel. +41 00 000 09 12",
                   "offerten@limmat-haustechnik.example.com", "CHE-000.000.912 MWST"]:
            c.drawString(36 * mm, y, ln)
            y -= 3.4 * mm
        c.restoreState()

    side = Table([
        [P("<b>Offerte</b>", st["cell"])], [P(K["quote_number"], st["cell"])],
        [P("<b>Datum</b>", st["cell"])], [P(date_de(K["quote_date"]), st["cell"])],
        [P("<b>Ihre Anfrage</b>", st["cell"])], [P(K["rfq_reference"], st["cell"])],
        [P("<b>Sachbearbeiter</b>", st["cell"])], [P("Reto Brunner", st["cell"])],
        [P("<b>Gültig bis</b>", st["cell"])], [P(date_de(K["valid_until"]), st["cell"])],
    ], colWidths=[42 * mm])
    side.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#f4f4f4")),
                              ("LINEBEFORE", (0, 0), (0, -1), 2, red), ("TOPPADDING", (0, 0), (-1, -1), 1.5),
                              ("BOTTOMPADDING", (0, 0), (-1, -1), 1.5)]))
    top = Table([[lines(BUYER_CH, st["body"]), side]], colWidths=[118 * mm, 52 * mm])
    top.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (0, 0), 0)]))

    rows = [[P(x, st["cellb"]) for x in ["Menge", "Einheit", "Artikel", "Bezeichnung", "Preis CHF", "Betrag CHF"]],
            [P(num(qty, "ch"), st["cellr"]), P("Stk", st["cell"]), P(it["supplier_part_no"], st["cell"]),
             P(it["description"].replace('"', "&quot;") + "<br/>Ihre Pos.: " + it["internal_part_id"], st["cell"]),
             P(money(gross, "ch"), st["cellr"]), P(money(total, "ch"), st["cellr"])],
            ["", "", "", P("<b>Total CHF inkl. MWST</b>", st["cell"]), "", P("<b>%s</b>" % money(total, "ch"), st["cellr"])]]
    t = Table(rows, colWidths=[16 * mm, 18 * mm, 25 * mm, 63 * mm, 22 * mm, 26 * mm])
    t.setStyle(TableStyle([("LINEBELOW", (0, 0), (-1, 0), 1, red), ("LINEBELOW", (0, 1), (-1, 1), 0.4, colors.grey),
                           ("VALIGN", (0, 0), (-1, -1), "TOP")]))
    story = [top, Spacer(1, 10 * mm), P("Offerte Nr. %s" % K["quote_number"], st["h1"]),
             P("Magnetitabscheider für Projekt AT-7 Hydraulic Station", st["bold"]), Spacer(1, 5 * mm),
             P("Grüezi Frau Meier", st["body"]), Spacer(1, 2 * mm),
             P("Besten Dank für Ihre Anfrage. Gerne offerieren wir Ihnen wie folgt. Alle Preise verstehen sich in CHF "
               "inkl. 8.1 % MWST.", st["body"]), Spacer(1, 5 * mm), t, Spacer(1, 7 * mm),
             P("Konditionen", st["h2"]),
             P("Mindestmenge: 20 Stk<br/>Lieferfrist: 4 Wochen ab Bestellung<br/>Lieferung: DAP Winterthur (Incoterms 2020)"
               "<br/>Zahlung: 30 Tage netto<br/>Gültigkeit: bis %s" % date_de(K["valid_until"]), st["body"]),
             Spacer(1, 7 * mm), P("Wir freuen uns auf Ihren Auftrag und stehen für Fragen gerne zur Verfügung.", st["body"]),
             Spacer(1, 4 * mm), P("Freundliche Grüsse<br/><br/>Limmat Haustechnik AG<br/>Reto Brunner, Verkauf Industrie", st["body"])]
    build(os.path.join(OUT, K["file"]), story, first, top=50 * mm, font_name=r, page_fmt="Seite %d/%d",
          title="Offerte " + K["quote_number"], author=K["supplier"],
          footer=["Limmat Haustechnik AG | Badenerstrasse 210 | 8953 Dietikon | CHE-000.000.912 MWST",
                  "Bank: Musterbank Zürich | IBAN CH00 0000 0000 0000 0091 2"])
    email = {
        "subject": "Offerte OF-26-0912 – Ihre Anfrage RFQ-AT7-2026-013",
        "from": "Reto Brunner <r.brunner@limmat-haustechnik.example.com>",
        "body": "Grüezi Frau Meier\n\nIm Anhang finden Sie unsere Offerte OF-26-0912 für den Magnetitabscheider G 1 1/4\" "
                "(AT7-41-04).\n\nFreundliche Grüsse\nReto Brunner\nLimmat Haustechnik AG",
    }
    return K, email


# ============================================================================================
# Q04 Custom sheet-metal part with one-time costs, German, EUR, two pages.

@case
def q04():
    fam = "Georgia"
    st = styles(fam, 9.2)
    r, b, i, bi = st["fonts"]
    tiers = [(10000, D("19.80")), (25000, D("17.40")), (40000, D("16.25"))]
    tooling, empb = D("2400.00"), D("380.00")
    vol = 40000
    series = q2(vol * tiers[2][1])
    first_year = q2(series + tooling + empb)
    K = key_base(
        file="Q04_KesslerBlechform_Luefterkonsole_Werkzeug.pdf", case="tooling_one_time_costs",
        supplier="Kessler Blechform GmbH", quote_number="KB-2612-031", quote_date="2026-12-07",
        valid_until="2027-02-28", rfq_reference="RFQ-AT7-2026-014", currency="EUR",
        incoterms="FCA Pforzheim", payment_terms="Serienteile: 30 Tage netto", contact_person="Anja Vogt",
        one_time_charges=[
            {"type": "tooling", "description": "Folgeverbundwerkzeug (einmalig)", "amount": f(tooling),
             "payment_terms": "50 % bei Bestellung, 50 % bei Erstmusterfreigabe"},
            {"type": "first_article", "description": "Erstmuster inkl. Erstmusterprüfbericht (EMPB), 10 Stück", "amount": f(empb),
             "payment_terms": None},
        ],
        expected_agent_action="Save unit prices by annual volume (40,000/year: EUR 16.25); record tooling EUR 2,400.00 and "
                              "first-article charge EUR 380.00 as one-time charges, not in the unit price; record samples after "
                              "4 weeks and series 8 weeks after sample approval.",
    )
    K["items"].append(item(internal_part_id="AT7-12-02", supplier_part_no="KB-AT7-1202-B",
                           description="Lüfterkonsole, Stahlblech DC01 2,0 mm, pulverbeschichtet RAL 7016, nach Zeichnung AT7-12-02 Rev. B",
                           price_breaks=[{"min_qty": a, "qty_basis": "annual_volume", "unit_price_net": f(p)} for a, p in tiers],
                           moq=1000, lead_time_days=56, lead_time_text="8 Wochen nach Erstmusterfreigabe",
                           sample_lead_time_text="4 Wochen nach Bestellung", drawing_revision="B"))
    it = K["items"][0]
    dark = colors.HexColor("#3b3b3b")

    def first(c, doc):
        c.saveState()
        c.setFillColor(dark)
        p = c.beginPath()
        p.moveTo(20 * mm, PAGE_H - 34 * mm)
        p.lineTo(32 * mm, PAGE_H - 18 * mm)
        p.lineTo(44 * mm, PAGE_H - 34 * mm)
        p.close()
        c.drawPath(p, fill=1, stroke=0)
        c.setFillColor(colors.HexColor("#d98c1f"))
        c.rect(28 * mm, PAGE_H - 34 * mm, 8 * mm, 6 * mm, fill=1, stroke=0)
        c.setFillColor(dark)
        c.setFont(b, 18)
        c.drawString(50 * mm, PAGE_H - 26 * mm, "Kessler Blechform")
        c.setFont(i, 9)
        c.drawString(50 * mm, PAGE_H - 31.5 * mm, "Stanzen  ·  Biegen  ·  Pulverbeschichten  –  seit 1971")
        c.setFont(r, 7.5)
        c.drawRightString(PAGE_W - 20 * mm, PAGE_H - 20 * mm, "Kessler Blechform GmbH")
        c.drawRightString(PAGE_W - 20 * mm, PAGE_H - 23.5 * mm, "Wilferdinger Straße 77, 75179 Pforzheim")
        c.drawRightString(PAGE_W - 20 * mm, PAGE_H - 27 * mm, "Tel. +49 000 000-2612")
        c.drawRightString(PAGE_W - 20 * mm, PAGE_H - 30.5 * mm, "projekte@kessler-blechform.example.com")
        c.setStrokeColor(colors.HexColor("#d98c1f"))
        c.setLineWidth(2)
        c.line(20 * mm, PAGE_H - 38 * mm, PAGE_W - 20 * mm, PAGE_H - 38 * mm)
        c.restoreState()

    def later(c, doc):
        c.saveState()
        c.setFont(b, 9)
        c.setFillColor(dark)
        c.drawString(20 * mm, PAGE_H - 18 * mm, "Kessler Blechform GmbH")
        c.setFont(r, 8.5)
        c.drawRightString(PAGE_W - 20 * mm, PAGE_H - 18 * mm, "Angebot KB-2612-031 vom 07.12.2026")
        c.setStrokeColor(colors.HexColor("#d98c1f"))
        c.line(20 * mm, PAGE_H - 20 * mm, PAGE_W - 20 * mm, PAGE_H - 20 * mm)
        c.restoreState()

    meta = Table([[P("Angebot", st["cellb"]), P(K["quote_number"], st["cell"]), P("Datum", st["cellb"]), P(date_de(K["quote_date"]), st["cell"])],
                  [P("Anfrage", st["cellb"]), P(K["rfq_reference"], st["cell"]), P("Gültig bis", st["cellb"]), P(date_de(K["valid_until"]), st["cell"])],
                  [P("Bearbeiterin", st["cellb"]), P("Dipl.-Ing. Anja Vogt", st["cell"]), P("Zeichnung", st["cellb"]), P("AT7-12-02 Rev. B", st["cell"])]],
                 colWidths=[24 * mm, 46 * mm, 22 * mm, 40 * mm])
    meta.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 0.3, colors.HexColor("#aaaaaa"))]))
    top = Table([[lines(BUYER_DE, st["body"])], [Spacer(1, 4 * mm)], [meta]], colWidths=[170 * mm])
    top.setStyle(TableStyle([("LEFTPADDING", (0, 0), (-1, -1), 0)]))

    prices = [[P(x, st["cellb"]) for x in ["Jahresmenge", "Stückpreis EUR"]]]
    for a, p in tiers:
        prices.append([P("%s Stück / Jahr" % num(a, "de"), st["cell"]), P(money(p, "de"), st["cellr"])])
    pt = Table(prices, colWidths=[50 * mm, 35 * mm], hAlign="LEFT")
    pt.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 0.4, dark), ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#f3e3c9"))]))

    once = [[P(x, st["cellb"]) for x in ["Einmalkosten", "Betrag EUR"]],
            [P("Folgeverbundwerkzeug (einmalig), geht nach vollständiger Bezahlung in Ihr Eigentum über", st["cell"]), P(money(tooling, "de"), st["cellr"])],
            [P("Erstmuster inkl. Erstmusterprüfbericht (EMPB), 10 Stück", st["cell"]), P(money(empb, "de"), st["cellr"])]]
    ot = Table(once, colWidths=[120 * mm, 35 * mm], hAlign="LEFT")
    ot.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 0.4, dark), ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#f3e3c9")),
                            ("VALIGN", (0, 0), (-1, -1), "TOP")]))

    calc = [[P("Kalkulationsbeispiel 1. Jahr bei 40.000 Stück", st["cellb"]), P("EUR", st["cellbr"])],
            [P("Serienteile: %s Stück x %s" % (num(vol, "de"), money(tiers[2][1], "de")), st["cell"]), P(money(series, "de"), st["cellr"])],
            [P("Werkzeug (einmalig)", st["cell"]), P(money(tooling, "de"), st["cellr"])],
            [P("Erstmuster / EMPB (einmalig)", st["cell"]), P(money(empb, "de"), st["cellr"])],
            [P("<b>Gesamt 1. Jahr netto</b>", st["cell"]), P("<b>%s</b>" % money(first_year, "de"), st["cellr"])]]
    ct = Table(calc, colWidths=[120 * mm, 35 * mm], hAlign="LEFT")
    ct.setStyle(TableStyle([("LINEABOVE", (0, 4), (-1, 4), 1, dark), ("BOX", (0, 0), (-1, -1), 0.4, dark)]))

    story = [top, Spacer(1, 8 * mm), P("Angebot Lüfterkonsole AT7-12-02", st["h1"]), Spacer(1, 3 * mm),
             P("Sehr geehrte Frau Meier,", st["body"]), Spacer(1, 2 * mm),
             P("auf Grundlage Ihrer Zeichnung AT7-12-02 Rev. B bieten wir Ihnen das folgende Zeichnungsteil an. Die "
               "Stückpreise gelten in Abhängigkeit von der verbindlich abgenommenen Jahresmenge. Werkzeug- und "
               "Erstmusterkosten werden getrennt und einmalig berechnet. Alle Preise netto in EUR.", st["bodyj"]),
             Spacer(1, 4 * mm), P("<b>Position 1</b>", st["body"]),
             P("%s<br/>Unsere Teilenummer: %s  |  Ihre Teilenummer: %s" % (it["description"], it["supplier_part_no"], it["internal_part_id"]), st["body"]),
             Spacer(1, 3 * mm), pt, Spacer(1, 6 * mm), ot, Spacer(1, 6 * mm), P("Termine", st["h2"]),
             P("Erstmuster: 4 Wochen nach Bestellung<br/>Serienlieferung: 8 Wochen nach Erstmusterfreigabe<br/>"
               "Losgröße / Mindestabnahme: 1.000 Stück pro Abruf", st["body"]),
             PageBreak(), ct, Spacer(1, 6 * mm), P("Konditionen", st["h2"]),
             P("Lieferbedingung: FCA Pforzheim (Incoterms 2020)<br/>Zahlungsbedingungen: Serienteile: 30 Tage netto; "
               "Werkzeug: 50 %% bei Bestellung, 50 %% bei Erstmusterfreigabe<br/>Angebot gültig bis: %s" % date_de(K["valid_until"]), st["body"]),
             Spacer(1, 5 * mm), P("Technische Annahmen", st["h2"]),
             P("1. Werkstoff DC01 nach EN 10130, Blechdicke 2,0 mm, Toleranzen nach DIN ISO 2768-m.<br/>"
               "2. Pulverbeschichtung RAL 7016 feinstruktur, Schichtdicke 60–80 µm.<br/>"
               "3. Verpackung in Gitterboxen, Mehrwegverpackung im Preis enthalten.<br/>"
               "4. Änderungen der Zeichnung nach Rev. B können Werkzeugänderungskosten auslösen.", st["body"]),
             Spacer(1, 7 * mm), P("Wir würden uns freuen, Sie bei diesem Projekt zu unterstützen.", st["body"]),
             Spacer(1, 4 * mm), P("Mit freundlichen Grüßen<br/><br/>Dipl.-Ing. Anja Vogt<br/>Projektvertrieb", st["body"])]
    build(os.path.join(OUT, K["file"]), story, first, later, top=45 * mm, font_name=r, page_fmt="Seite %d von %d",
          title="Angebot " + K["quote_number"], author=K["supplier"],
          footer=["Kessler Blechform GmbH | Amtsgericht Mannheim HRB 000303 | Geschäftsführer: Frank Kessler | USt-IdNr. DE000000303",
                  "IBAN DE00 0000 0000 0000 0003 03 | Es gelten unsere Allgemeinen Verkaufsbedingungen."])
    email = {
        "subject": "Angebot KB-2612-031 Lüfterkonsole – RFQ-AT7-2026-014",
        "from": "Anja Vogt <a.vogt@kessler-blechform.example.com>",
        "body": "Sehr geehrte Frau Meier,\n\nanbei unser Angebot KB-2612-031 für die Lüfterkonsole nach Zeichnung "
                "AT7-12-02 Rev. B, inklusive Werkzeug- und Erstmusterkosten.\n\nMit freundlichen Grüßen\nAnja Vogt\n"
                "Kessler Blechform GmbH",
    }
    return K, email


# ============================================================================================
# Q05 Copper-surcharge price, English, EUR, valid 7 days.

@case
def q05():
    fam = "TimesNR"
    st = styles(fam, 10)
    r, b, i, bi = st["fonts"]
    base, basis, delv, kg = D("61.40"), D("150.00"), D("1050.00"), D("1.85")
    sur = q2((delv - basis) / 100 * kg)
    price = q2(base + sur)
    qty = 3000
    total = q2(price * qty)
    K = key_base(
        file="Q05_Nordkupfer_LineSet_CopperSurcharge.pdf", case="metal_surcharge",
        supplier="Nordkupfer Leitungstechnik GmbH", quote_number="NK-26-Q-7731", quote_date="2026-12-03",
        valid_until="2026-12-10", rfq_reference="RFQ-AT7-2026-015", currency="EUR",
        incoterms="DAP Winterthur", payment_terms="45 days net", contact_person="Jonas Petersen",
        surcharges=[{"type": "copper", "index": "DEL-Notiz", "basis_value": f(basis), "index_value": f(delv),
                     "index_unit": "EUR/100 kg", "index_date": "2026-12-02", "copper_weight_kg": float(kg),
                     "amount_per_unit": f(sur), "included_in_unit_price": True}],
        facts_from_email_only=[{"field": "holiday_closure", "value": "23 December 2026 to 6 January 2027; no deliveries in that period",
                                "source": "email"}],
        expected_agent_action="Save EUR 78.05 per set as base price 61.40 plus copper surcharge 16.65 (DEL basis 150.00, DEL 1,050.00 "
                              "on 2 Dec 2026, 1.85 kg); flag the 7-day validity (until 10 Dec 2026) and the holiday closure from the e-mail.",
    )
    K["items"].append(item(internal_part_id="AT7-11-10", supplier_part_no="NK-LS-AT7-1110",
                           description="Copper refrigerant line set (suction, liquid, discharge), cut and bent to drawing AT7-11-10",
                           price_breaks=[{"min_qty": 200, "max_qty": None, "unit_price_net": f(price), "base_price_net": f(base)}],
                           unit="set", moq=200, lead_time_days=35, lead_time_text="5 weeks"))
    it = K["items"][0]
    copper = colors.HexColor("#b05a2a")

    def first(c, doc):
        c.saveState()
        c.setFillColor(copper)
        c.circle(PAGE_W / 2, PAGE_H - 22 * mm, 7 * mm, fill=1, stroke=0)
        c.setFillColor(colors.white)
        c.circle(PAGE_W / 2, PAGE_H - 22 * mm, 3.5 * mm, fill=1, stroke=0)
        c.setFillColor(colors.black)
        c.setFont(b, 15)
        c.drawCentredString(PAGE_W / 2, PAGE_H - 35 * mm, "NORDKUPFER LEITUNGSTECHNIK GMBH")
        c.setFont(r, 8.5)
        c.drawCentredString(PAGE_W / 2, PAGE_H - 40 * mm, "Billstraße 112  ·  20539 Hamburg  ·  Germany  ·  +49 000 000-7731  ·  sales@nordkupfer.example.com")
        c.setStrokeColor(copper)
        c.setLineWidth(0.8)
        c.line(20 * mm, PAGE_H - 43 * mm, PAGE_W - 20 * mm, PAGE_H - 43 * mm)
        c.line(20 * mm, PAGE_H - 44 * mm, PAGE_W - 20 * mm, PAGE_H - 44 * mm)
        c.restoreState()

    left = lines(BUYER_EN, st["body"])
    right = lines("<b>Quotation %s</b>\nDate: %s\nYour reference: %s\nContact: Jonas Petersen, Key Account Manager\n"
                  "j.petersen@nordkupfer.example.com" % (K["quote_number"], date_en(K["quote_date"]), K["rfq_reference"]), st["body"])
    top = Table([[left, right]], colWidths=[85 * mm, 85 * mm])
    top.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (0, 0), 0)]))

    box = Table([
        [P("<b>Price build-up per set</b>", st["cell"]), P("EUR", st["cellbr"])],
        [P("Base price (contains copper basis 150.00 EUR/100 kg)", st["cell"]), P(money(base), st["cellr"])],
        [P("Copper surcharge: (DEL-Notiz %s EUR/100 kg of 2 December 2026 − basis %s) / 100 x %s kg copper per set"
           % (money(delv), money(basis), kg), st["cell"]), P(money(sur), st["cellr"])],
        [P("<b>Price per set</b>", st["cell"]), P("<b>%s</b>" % money(price), st["cellr"])],
    ], colWidths=[130 * mm, 30 * mm])
    box.setStyle(TableStyle([("BOX", (0, 0), (-1, -1), 1, copper), ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#f6e7dd")),
                             ("LINEABOVE", (0, 3), (-1, 3), 0.8, copper), ("VALIGN", (0, 0), (-1, -1), "TOP")]))
    rows = [[P(x, st["cellb"]) for x in ["Item", "Your part / our part", "Description", "Quantity", "Price/set EUR", "Amount EUR"]],
            [P("1", st["cell"]), P("%s<br/>%s" % (it["internal_part_id"], it["supplier_part_no"]), st["cell"]), P(it["description"], st["cell"]),
             P("%s sets" % num(qty), st["cellr"]), P(money(price), st["cellr"]), P(money(total), st["cellr"])],
            ["", "", P("<b>Total net</b>", st["cell"]), "", "", P("<b>%s</b>" % money(total), st["cellr"])]]
    t = Table(rows, colWidths=[11 * mm, 30 * mm, 55 * mm, 22 * mm, 21 * mm, 25 * mm])
    t.setStyle(TableStyle([("LINEBELOW", (0, 0), (-1, 0), 0.8, colors.black), ("LINEBELOW", (0, 1), (-1, 1), 0.3, colors.grey),
                           ("VALIGN", (0, 0), (-1, -1), "TOP")]))
    story = [top, Spacer(1, 7 * mm), P("Dear Ms Meier,", st["body"]), Spacer(1, 2 * mm),
             P("thank you for your enquiry for the AT-7 Hydraulic Station. We quote the copper line set as follows. Because "
               "the copper content is a large share of the price, the price consists of a base price plus a copper surcharge "
               "based on the DEL-Notiz (German electrolytic copper quotation).", st["bodyj"]), Spacer(1, 4 * mm),
             t, Spacer(1, 5 * mm), box, Spacer(1, 5 * mm),
             P("<b>Important: this quotation is valid for 7 days only, until %s.</b> On order, the copper surcharge is "
               "recalculated with the DEL-Notiz of the order date." % date_en(K["valid_until"]), st["body"]), Spacer(1, 4 * mm),
             P("Minimum order quantity: 200 sets<br/>Lead time: 5 weeks after order and approval of bending samples<br/>"
               "Delivery terms: DAP Winterthur (Incoterms 2020)<br/>Payment terms: 45 days net", st["body"]),
             Spacer(1, 6 * mm), P("We would be pleased to receive your order.", st["body"]), Spacer(1, 3 * mm),
             P("Yours sincerely<br/><br/>Jonas Petersen<br/>Key Account Manager", st["body"])]
    build(os.path.join(OUT, K["file"]), story, first, top=50 * mm, font_name=r, title="Quotation " + K["quote_number"],
          author=K["supplier"], footer=["Nordkupfer Leitungstechnik GmbH | Local court Hamburg HRB 000404 | VAT ID DE000000404",
                                        "IBAN DE00 0000 0000 0000 0004 04 | Managing director: Ole Hansen"])
    email = {
        "subject": "Quotation NK-26-Q-7731 copper line sets – RFQ-AT7-2026-015",
        "from": "Jonas Petersen <j.petersen@nordkupfer.example.com>",
        "body": "Dear Ms Meier,\n\nplease find our quotation NK-26-Q-7731 for the copper line set AT7-11-10 attached. "
                "Please note the short validity because of the copper price.\n\nAlso note that our plant is closed from "
                "23 December 2026 to 6 January 2027; no deliveries in that period.\n\nBest regards\nJonas Petersen\n"
                "Nordkupfer Leitungstechnik GmbH",
    }
    return K, email


# ============================================================================================
# Q06 Alternative part offered, English, EUR.

@case
def q06():
    fam = "Trebuchet"
    st = styles(fam, 9.0)
    r, b, i, bi = st["fonts"]
    price, qty = D("66.80"), 500
    total = q2(price * qty)
    green = colors.HexColor("#2e7d32")
    K = key_base(
        file="Q06_SevernFlow_SafetyGroup_Alternative.pdf", case="alternative_part", status="alternative",
        supplier="Severn Flow Components Ltd", quote_number="SFC-QT-04521", quote_date="2026-12-08",
        valid_until="2027-02-08", rfq_reference="RFQ-AT7-2026-016", currency="EUR",
        incoterms="FCA Gloucester", payment_terms="30 days net", contact_person="Priya Shah",
        expected_agent_action="Record as alternative to AT7-41-05, do not accept automatically; flag for engineering review "
                              "(pressure gauge supplied loose, insulation shell added, 10 weeks lead time).",
    )
    K["items"].append(item(internal_part_id="AT7-41-05", item_status="alternative", supplier_part_no="SFC-SG-25-3",
                           description='Heating safety group, 3 bar, G 1", with automatic air vent; pressure gauge 0–4 bar supplied loose; incl. EPP insulation shell',
                           price_breaks=[{"min_qty": 100, "max_qty": None, "unit_price_net": f(price)}], moq=100,
                           lead_time_days=70, lead_time_text="10 weeks", alternative_to="AT7-41-05",
                           deviations=["pressure gauge supplied loose instead of pre-assembled",
                                       "EPP insulation shell included (not requested)", "lead time 10 weeks"]))
    it = K["items"][0]

    def first(c, doc):
        c.saveState()
        c.setFillColor(green)
        c.rect(0, PAGE_H - 40 * mm, 8 * mm, 40 * mm, fill=1, stroke=0)
        c.setFillColor(colors.HexColor("#a5d6a7"))
        p = c.beginPath()
        p.moveTo(20 * mm, PAGE_H - 30 * mm)
        p.lineTo(28 * mm, PAGE_H - 16 * mm)
        p.lineTo(36 * mm, PAGE_H - 30 * mm)
        p.close()
        c.drawPath(p, fill=1, stroke=0)
        c.setFillColor(green)
        c.setFont(b, 16)
        c.drawString(40 * mm, PAGE_H - 22 * mm, "Severn Flow Components Ltd")
        c.setFont(r, 8)
        c.setFillColor(colors.HexColor("#333333"))
        c.drawString(40 * mm, PAGE_H - 27 * mm, "Unit 4, Quayside Business Park, Gloucester GL0 0AA, United Kingdom")
        c.drawString(40 * mm, PAGE_H - 31 * mm, "+44 0000 004521  |  quotes@severnflow.example.com  |  VAT GB000000506")
        c.restoreState()

    meta = Table([[P("QUOTE", st["cellb"]), P("DATE", st["cellb"]), P("YOUR RFQ", st["cellb"]), P("VALID UNTIL", st["cellb"]), P("CONTACT", st["cellb"])],
                  [P(K["quote_number"], st["cell"]), P(date_en_short(K["quote_date"]), st["cell"]), P(K["rfq_reference"], st["cell"]),
                   P(date_en_short(K["valid_until"]), st["cell"]), P("Priya Shah, Technical Sales", st["cell"])]],
                 colWidths=[30 * mm, 26 * mm, 38 * mm, 28 * mm, 48 * mm])
    meta.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#e8f5e9")), ("BOX", (0, 0), (-1, -1), 0.5, green)]))

    dev = Table([[P(x, st["cellb"]) for x in ["Feature", "Your specification (AT7-41-05)", "Our alternative (SFC-SG-25-3)"]],
                 [P("Safety valve", st["cell"]), P("3 bar", st["cell"]), P("3 bar", st["cell"])],
                 [P("Connection", st["cell"]), P('G 1"', st["cell"]), P('G 1"', st["cell"])],
                 [P("Pressure gauge", st["cell"]), P("integrated, pre-assembled", st["cell"]), P("0–4 bar, supplied loose, to be fitted by customer", st["cell"])],
                 [P("Air vent", st["cell"]), P("integrated", st["cell"]), P("automatic air vent, integrated", st["cell"])],
                 [P("Insulation", st["cell"]), P("not specified", st["cell"]), P("EPP insulation shell included", st["cell"])],
                 [P("Lead time", st["cell"]), P("not specified", st["cell"]), P("10 weeks", st["cell"])]],
                colWidths=[32 * mm, 60 * mm, 78 * mm])
    dev.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 0.3, colors.HexColor("#9e9e9e")),
                             ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#e8f5e9")),
                             ("BACKGROUND", (2, 3), (2, 3), colors.HexColor("#fff3cd")),
                             ("BACKGROUND", (2, 5), (2, 6), colors.HexColor("#fff3cd"))]))
    rows = [[P(x, st["cellb"]) for x in ["Description", "Part no.", "Qty", "Unit price EUR", "Line total EUR"]],
            [P(it["description"].replace('"', "&quot;"), st["cell"]), P(it["supplier_part_no"], st["cell"]), P(num(qty), st["cellr"]),
             P(money(price), st["cellr"]), P(money(total), st["cellr"])],
            [P("<b>Total (net, excl. VAT)</b>", st["cell"]), "", "", "", P("<b>%s</b>" % money(total), st["cellr"])]]
    t = Table(rows, colWidths=[78 * mm, 28 * mm, 16 * mm, 22 * mm, 26 * mm])
    t.setStyle(TableStyle([("LINEBELOW", (0, 0), (-1, 0), 1, green), ("LINEBELOW", (0, 1), (-1, 1), 0.3, colors.grey),
                           ("VALIGN", (0, 0), (-1, -1), "TOP")]))
    story = [lines(BUYER_EN, st["body"]), Spacer(1, 5 * mm), meta, Spacer(1, 6 * mm),
             P("Alternative offer for AT7-41-05: heating safety group", st["h2"]), Spacer(1, 2 * mm),
             P("Dear Ms Meier,", st["body"]), Spacer(1, 2 * mm),
             P("Thank you for your RFQ. Unfortunately we are unable to supply AT7-41-05 exactly as specified (pressure gauge "
               "and air vent pre-assembled in one body). As an equivalent alternative we offer our safety group SFC-SG-25-3. "
               "Please check the deviations below with your engineering team before ordering.", st["bodyj"]), Spacer(1, 4 * mm),
             dev, Spacer(1, 6 * mm), t, Spacer(1, 6 * mm),
             P("<b>Terms</b><br/>Minimum order quantity: 100 pcs<br/>Lead time: 10 weeks from order<br/>"
               "Delivery: FCA Gloucester (Incoterms 2020)<br/>Payment: 30 days net<br/>Validity: until %s" % date_en(K["valid_until"]), st["body"]),
             Spacer(1, 6 * mm), P("We are happy to send a sample for your evaluation.", st["body"]), Spacer(1, 3 * mm),
             P("Kind regards<br/><br/>Priya Shah<br/>Technical Sales, Severn Flow Components Ltd", st["body"])]
    build(os.path.join(OUT, K["file"]), story, first, top=46 * mm, font_name=r, title="Quote " + K["quote_number"],
          author=K["supplier"], footer=["Severn Flow Components Ltd | Registered in England and Wales No. 00000506 | VAT GB000000506",
                                        "Registered office: Unit 4, Quayside Business Park, Gloucester GL0 0AA"])
    email = {
        "subject": "RFQ-AT7-2026-016 – alternative offer SFC-QT-04521 for AT7-41-05",
        "from": "Priya Shah <p.shah@severnflow.example.com>",
        "body": "Dear Ms Meier,\n\nwe cannot offer AT7-41-05 exactly as specified, but attached is our quote SFC-QT-04521 "
                "for an equivalent safety group. The deviations are listed in the quote.\n\nKind regards\nPriya Shah\n"
                "Severn Flow Components Ltd",
    }
    return K, email


# ============================================================================================
# Q07 No bid, German letter.

@case
def q07():
    fam = "Tahoma"
    st = styles(fam, 9.6)
    r, b, i, bi = st["fonts"]
    blue = colors.HexColor("#00609c")
    K = key_base(
        file="Q07_BodenseeMesstechnik_Absage.pdf", case="no_bid", status="no_bid",
        supplier="Bodensee Messtechnik GmbH", quote_number="BM-RM-26-0771", quote_date="2026-12-07",
        rfq_reference="RFQ-AT7-2026-017", currency=None, contact_person="Michael Graf",
        expected_agent_action="Record the no-bid for AT7-13-05 from Bodensee Messtechnik; do not send reminders to this "
                              "supplier for this RFQ.",
    )
    K["items"].append(item(internal_part_id="AT7-13-05", item_status="no_bid",
                           description="Kombinierter Durchfluss- und Temperatursensor, 5–100 l/min", unit=None,
                           no_bid_reason="Fertigungskapazität bis Ende Q2 2027 ausgelastet"))

    def first(c, doc):
        c.saveState()
        c.setStrokeColor(blue)
        c.setLineWidth(1.4)
        for k in range(4):
            c.circle(PAGE_W - 30 * mm, PAGE_H - 24 * mm, (2 + 2.2 * k) * mm, stroke=1, fill=0)
        c.setFillColor(blue)
        c.setFont(b, 14)
        c.drawString(20 * mm, PAGE_H - 22 * mm, "Bodensee Messtechnik GmbH")
        c.setFont(r, 8)
        c.setFillColor(colors.HexColor("#444444"))
        c.drawString(20 * mm, PAGE_H - 27 * mm, "Reichenaustraße 45  ·  78467 Konstanz  ·  Tel. +49 000 000-0771  ·  info@bodensee-messtechnik.example.com")
        c.restoreState()

    t = Table([[P(x, st["cellb"]) for x in ["Pos.", "Ihre Teilenummer", "Bezeichnung", "Status"]],
               [P("1", st["cell"]), P("AT7-13-05", st["cell"]), P(K["items"][0]["description"], st["cell"]), P("<b>Kein Angebot</b>", st["cell"])]],
              colWidths=[12 * mm, 32 * mm, 90 * mm, 30 * mm])
    t.setStyle(TableStyle([("LINEBELOW", (0, 0), (-1, 0), 0.8, blue), ("LINEBELOW", (0, 1), (-1, 1), 0.3, colors.grey)]))
    story = [lines(BUYER_DE, st["body"]), Spacer(1, 10 * mm),
             P("Konstanz, %s" % date_de(K["quote_date"]), st["right"]), Spacer(1, 6 * mm),
             P("<b>Rückmeldung Nr. %s zu Ihrer Anfrage %s</b>" % (K["quote_number"], K["rfq_reference"]), st["body"]),
             P("Projekt AT-7 Hydraulic Station  |  Ansprechpartner: Michael Graf, Vertriebsleiter", st["small"]),
             Spacer(1, 6 * mm), P("Sehr geehrte Frau Meier,", st["body"]), Spacer(1, 3 * mm),
             P("vielen Dank für Ihre Anfrage und das damit verbundene Vertrauen in unser Unternehmen.", st["bodyj"]), Spacer(1, 2 * mm),
             P("Leider müssen wir Ihnen mitteilen, dass wir für die angefragte Position kein Angebot abgeben können. Unsere "
               "Fertigungskapazität für Durchflusssensoren ist bis Ende Q2 2027 vollständig ausgelastet, so dass wir den von "
               "Ihnen genannten Bedarf von 40.000 Stück pro Jahr nicht zuverlässig bedienen könnten.", st["bodyj"]),
             Spacer(1, 4 * mm), t, Spacer(1, 5 * mm),
             P("Für zukünftige Projekte ab dem dritten Quartal 2027 stehen wir Ihnen sehr gerne wieder zur Verfügung.", st["bodyj"]),
             Spacer(1, 4 * mm), P("Mit freundlichen Grüßen<br/><br/>Bodensee Messtechnik GmbH<br/>Michael Graf<br/>Vertriebsleiter", st["body"])]
    build(os.path.join(OUT, K["file"]), story, first, top=45 * mm, lr=24 * mm, font_name=r, page_fmt="Seite %d von %d",
          title="Rückmeldung " + K["quote_number"], author=K["supplier"],
          footer=["Bodensee Messtechnik GmbH | Amtsgericht Freiburg HRB 000707 | USt-IdNr. DE000000707",
                  "Geschäftsführung: Claudia Ritter | IBAN DE00 0000 0000 0000 0007 07"])
    email = {
        "subject": "AW: Anfrage RFQ-AT7-2026-017 – keine Angebotsabgabe",
        "from": "Michael Graf <m.graf@bodensee-messtechnik.example.com>",
        "body": "Sehr geehrte Frau Meier,\n\nanbei unsere Rückmeldung zu Ihrer Anfrage RFQ-AT7-2026-017. Leider können wir "
                "für den Sensor AT7-13-05 aus Kapazitätsgründen kein Angebot abgeben.\n\nMit freundlichen Grüßen\n"
                "Michael Graf\nBodensee Messtechnik GmbH",
    }
    return K, email


# ============================================================================================
# Q08 Revised quote (Rev. 2) for AT7-23-03 from a second supplier, CHF. Competes with Q01.

@case
def q08():
    fam = "CourierNew"
    st = styles(fam, 8.8)
    r, b, i, bi = st["fonts"]
    old_p, new_p, qty = D("238.00"), D("214.90"), 500
    total = q2(new_p * qty)
    K = key_base(
        file="Q08_MoravaValve_3WayValve_Rev2.pdf", case="revised", status="revised",
        supplier="Morava Valve Systems s.r.o.", quote_number="MVS-Q-2026-0388-R2", quote_date="2026-12-09",
        valid_until="2027-01-31", rfq_reference="RFQ-AT7-2026-018", supersedes="MVS-Q-2026-0388", currency="CHF",
        incoterms="FCA Brno", payment_terms="60 days net", contact_person="Tomas Novak",
        superseded_values={"quote_date": "2026-12-02", "unit_price_net": f(old_p), "lead_time_text": "4 weeks"},
        facts_from_email_only=[
            {"field": "instruction", "value": "Please disregard our previous offer MVS-Q-2026-0388 of 2 December", "source": "email"},
            {"field": "price_condition", "value": "the revised price requires a framework agreement of at least 10,000 pcs per year", "source": "email"},
        ],
        example_case="Case 1 competitor: even after revision (CHF 214.90) this stays above the best 3-way valve quote of CHF 209.66 (Q01).",
        expected_agent_action="Replace quote MVS-Q-2026-0388 with Rev. 2 for AT7-23-03 (CHF 214.90, 7 weeks) instead of adding a "
                              "second entry; record the 10,000 pcs/year condition from the e-mail; best offer for AT7-23-03 stays "
                              "Rhein Armaturen at CHF 209.66.",
    )
    K["items"].append(item(internal_part_id="AT7-23-03", supplier_part_no="MVS-DV3-25-230",
                           description='3-way motorised diverter valve, R 1", 230 V AC, Kvs 9',
                           price_breaks=[{"min_qty": 100, "max_qty": None, "unit_price_net": f(new_p)}], moq=100,
                           lead_time_days=49, lead_time_text="7 weeks"))
    it = K["items"][0]

    def first(c, doc):
        c.saveState()
        c.setFont(b, 13)
        c.drawString(20 * mm, PAGE_H - 20 * mm, "MORAVA VALVE SYSTEMS s.r.o.")
        c.setFont(r, 8)
        c.drawString(20 * mm, PAGE_H - 24.5 * mm, "Kolejni 12, 612 00 Brno, Czech Republic")
        c.drawString(20 * mm, PAGE_H - 28 * mm, "Tel +420 000 000 388  sales@morava-valve.example.com  VAT CZ00000808")
        c.setFillColor(colors.HexColor("#d32f2f"))
        c.rect(PAGE_W - 70 * mm, PAGE_H - 30 * mm, 50 * mm, 13 * mm, fill=1, stroke=0)
        c.setFillColor(colors.white)
        c.setFont(b, 12)
        c.drawCentredString(PAGE_W - 45 * mm, PAGE_H - 23 * mm, "REVISION 2")
        c.setFont(r, 7)
        c.drawCentredString(PAGE_W - 45 * mm, PAGE_H - 27.5 * mm, "replaces Rev. 1")
        c.setFillColor(colors.black)
        c.setDash(3, 2)
        c.line(20 * mm, PAGE_H - 34 * mm, PAGE_W - 20 * mm, PAGE_H - 34 * mm)
        c.restoreState()

    hdr = ("QUOTATION NO. : %s\nREVISION      : 2\nSUPERSEDES    : %s (Rev. 1) dated %s\nDATE          : %s\n"
           "YOUR RFQ      : %s\nCUSTOMER      : Alpentherm AG, Ms Lena Meier, Industriestrasse 99, 8400 Winterthur, CH\n"
           "OUR CONTACT   : Tomas Novak, Export Sales\nVALID UNTIL   : %s"
           % (K["quote_number"], K["supersedes"], date_en_short("2026-12-02"), date_en_short(K["quote_date"]), K["rfq_reference"],
              date_en_short(K["valid_until"])))
    mono = ParagraphStyle("mono", fontName=r, fontSize=8.8, leading=12)
    rows = [[P(x, st["cellb"]) for x in ["LN", "OUR ITEM", "YOUR ITEM", "DESCRIPTION", "QTY", "UNIT CHF", "AMOUNT CHF"]],
            [P("001", st["cell"]), P(it["supplier_part_no"], st["cell"]), P(it["internal_part_id"], st["cell"]),
             P(it["description"].replace('"', "&quot;"), st["cell"]), P(num(qty), st["cellr"]), P(money(new_p), st["cellr"]), P(money(total), st["cellr"])],
            ["", "", "", P("TOTAL NET", st["cellb"]), "", "", P(money(total), st["cellbr"])]]
    t = Table(rows, colWidths=[10 * mm, 30 * mm, 21 * mm, 46 * mm, 13 * mm, 20 * mm, 30 * mm])
    t.setStyle(TableStyle([("LINEABOVE", (0, 0), (-1, 0), 0.6, colors.black, None, (2, 2)),
                           ("LINEBELOW", (0, 0), (-1, 0), 0.6, colors.black, None, (2, 2)),
                           ("LINEABOVE", (0, 2), (-1, 2), 0.6, colors.black, None, (2, 2)), ("VALIGN", (0, 0), (-1, -1), "TOP")]))
    chg = Table([[P(x, st["cellb"]) for x in ["FIELD", "REV. 1", "REV. 2"]],
                 [P("Unit price", st["cell"]), P("CHF %s" % money(old_p), st["cell"]), P("CHF %s" % money(new_p), st["cell"])],
                 [P("Lead time", st["cell"]), P("4 weeks", st["cell"]), P("7 weeks", st["cell"])],
                 [P("MOQ", st["cell"]), P("100 pcs", st["cell"]), P("100 pcs", st["cell"])]],
                colWidths=[35 * mm, 40 * mm, 40 * mm], hAlign="LEFT")
    chg.setStyle(TableStyle([("BOX", (0, 0), (-1, -1), 0.5, colors.black), ("LINEBELOW", (0, 0), (-1, 0), 0.5, colors.black)]))
    story = [P(hdr.replace("\n", "<br/>").replace("  ", "&nbsp;&nbsp;"), mono), Spacer(1, 6 * mm),
             P("This revision supersedes our quotation %s dated 2 December 2026 in full." % K["supersedes"], st["bold"]),
             Spacer(1, 4 * mm), t, Spacer(1, 6 * mm), P("CHANGES AGAINST REV. 1", st["bold"]), Spacer(1, 1 * mm), chg,
             Spacer(1, 6 * mm),
             P("MOQ.............: 100 pcs<br/>LEAD TIME.......: 7 weeks ARO<br/>INCOTERMS.......: FCA Brno (Incoterms 2020)<br/>"
               "PAYMENT.........: 60 days net<br/>CURRENCY........: CHF, prices net, excl. VAT", st["body"]), Spacer(1, 6 * mm),
             P("Dear Ms Meier, following our call we have reviewed our costing and can offer the improved price above. The longer "
               "lead time reflects the new production slot. We hope this revision meets your expectations.", st["body"]),
             Spacer(1, 3 * mm), P("Best regards<br/>Tomas Novak, Export Sales", st["body"])]
    build(os.path.join(OUT, K["file"]), story, first, top=40 * mm, font_name=r, title="Quotation " + K["quote_number"],
          author=K["supplier"], footer=["Morava Valve Systems s.r.o. | Registered at Regional Court Brno, Section C 00808 | VAT CZ00000808",
                                        "Printed from ERP system MVS-SALES v7, document type QT"])
    email = {
        "subject": "Revised quotation MVS-Q-2026-0388-R2 – RFQ-AT7-2026-018",
        "from": "Tomas Novak <t.novak@morava-valve.example.com>",
        "body": "Dear Ms Meier,\n\nplease find attached revision 2 of our quotation for the 3-way diverter valve AT7-23-03. "
                "Please disregard our previous offer MVS-Q-2026-0388 of 2 December.\n\nNote that the revised price requires a "
                "framework agreement of at least 10,000 pcs per year.\n\nBest regards\nTomas Novak\nMorava Valve Systems s.r.o.",
    }
    return K, email


# ============================================================================================
# Q09 Messy layout from an Italian distributor: running text, footnotes, CW, VPE, discount, freight.

@case
def q09():
    fam = "TimesNR"
    st = styles(fam, 10.5, leading=15)
    r, b, i, bi = st["fonts"]
    tee_p, valve_p = D("10.40"), D("189.50")
    tee_q, valve_q = 5000, 1000
    tee_t, valve_t = q2(tee_p * tee_q), q2(valve_p * valve_q)
    goods = tee_t + valve_t
    freight = D("145.00")
    K = key_base(
        file="Q09_PadanaIdrotermica_MessyLayout.pdf", case="messy_layout",
        supplier="Padana Idrotermica Distribuzione S.r.l.", quote_number="2026/PI/1543", quote_date="2026-12-10",
        valid_until="2027-01-15", rfq_reference="RFQ-AT7-2026-019", currency="EUR", incoterms="FCA Brescia",
        payment_terms="3% discount for payment within 10 days, otherwise 60 days net", contact_person="Giulia Ferraro",
        surcharges=[{"type": "freight", "description": "Freight to Winterthur, charged separately", "amount": f(freight),
                     "per": "pallet shipment", "included_in_unit_price": False}],
        discounts=[{"type": "early_payment", "percent": 3, "days": 10}],
        derived_fields=["items[0].moq", "items[0].lead_time_days", "items[1].lead_time_days"],
        expected_agent_action="Extract from running text and footnotes: tee EUR 10.40 (MOQ 500 pcs = 50 VPE of 10), valve EUR 189.50 "
                              "(MOQ 20 pcs), delivery CW 6/2027, 3 % early-payment discount, freight EUR 145.00 per pallet shipment "
                              "as a separate surcharge.",
    )
    K["items"].append(item(internal_part_id="AT7-23-02", supplier_part_no="PI-RT-111",
                           description="tee pieces Rp 1 x Rp 1 x Rp 1 in gunmetal",
                           price_breaks=[{"min_qty": 500, "max_qty": None, "unit_price_net": f(tee_p)}], moq=500,
                           packaging_unit=10, lead_time_days=60, lead_time_text="CW 6/2027"))
    K["items"].append(item(internal_part_id="AT7-23-01", supplier_part_no="PI-VS-2601",
                           description='2-way motorised ball valve 1" 230 V AC',
                           price_breaks=[{"min_qty": 20, "max_qty": None, "unit_price_net": f(valve_p)}], moq=20,
                           packaging_unit=1, lead_time_days=60, lead_time_text="CW 6/2027"))

    def first(c, doc):
        c.saveState()
        c.setFillColor(colors.HexColor("#1b5e20"))
        c.circle(25 * mm, PAGE_H - 22 * mm, 4 * mm, fill=1, stroke=0)
        c.setFillColor(colors.HexColor("#ffffff"))
        c.circle(25 * mm, PAGE_H - 22 * mm, 1.8 * mm, fill=1, stroke=0)
        c.setFillColor(colors.HexColor("#c62828"))
        c.circle(33 * mm, PAGE_H - 22 * mm, 4 * mm, fill=1, stroke=0)
        c.setFillColor(colors.black)
        c.setFont(bi, 15)
        c.drawString(40 * mm, PAGE_H - 21 * mm, "Padana Idrotermica Distribuzione S.r.l.")
        c.setFont(i, 8.5)
        c.drawString(40 * mm, PAGE_H - 26 * mm, "Via dell'Industria 23 – 25125 Brescia (BS) – Italia – P.IVA IT00000000909")
        c.drawString(40 * mm, PAGE_H - 30 * mm, "tel. +39 000 000 1543 – export@padana-idrotermica.example.com")
        c.restoreState()

    def later(c, doc):
        c.saveState()
        c.setFont(i, 8.5)
        c.drawString(20 * mm, PAGE_H - 18 * mm, "Padana Idrotermica Distribuzione S.r.l. – offer no. 2026/PI/1543 – continued")
        c.restoreState()

    sup = '<super rise="3" size="7">%s</super>'
    body = [
        P("Brescia, %s" % date_it(K["quote_date"]), st["right"]), Spacer(1, 4 * mm),
        lines("Spett.le\nAlpentherm AG\nc.a. Ms Lena Meier\nIndustriestrasse 99\n8400 Winterthur (CH)", st["body"]), Spacer(1, 6 * mm),
        P("<i>Offer no. 2026/PI/1543 – your ref. %s – project AT-7 Hydraulic Station</i>" % K["rfq_reference"], st["body"]),
        Spacer(1, 4 * mm), P("Dear Ms Meier,", st["body"]), Spacer(1, 2 * mm),
        P("following your kind request and the phone call with our Mr Rossi last week, we are pleased to send you our best "
          "offer for the items below, which we distribute from our warehouse in Brescia. As you know we work with leading "
          "European manufacturers and can guarantee constant quality and continuity of supply for series projects.", st["bodyj"]),
        Spacer(1, 2 * mm),
        P("For the tee pieces Rp 1 x Rp 1 x Rp 1 in gunmetal (your code AT7-23-02, our code PI-RT-111) our price is EUR %s "
          "each%s, while for the 2-way motorised ball valve 1\" 230 V AC (your code AT7-23-01, our code PI-VS-2601) we can "
          "offer EUR %s each, brass body with spring-return actuator, equivalent to the series you indicated."
          % (money(tee_p, "de"), sup % "1", money(valve_p, "de")), st["bodyj"]),
        Spacer(1, 2 * mm),
        P("Both items can be shipped in CW 6/2027 from our warehouse (delivery week)%s. Partial deliveries are possible on "
          "request. For a first lot of %s tees and %s valves the goods value amounts to EUR %s + EUR %s = EUR %s net%s."
          % (sup % "2", num(tee_q, "de"), num(valve_q, "de"), money(tee_t, "de"), money(valve_t, "de"), money(goods, "de"), sup % "3"), st["bodyj"]),
        Spacer(1, 2 * mm),
        P("Payment conditions and validity of the offer are reported in the notes%s. Our contact for this offer is "
          "Ms Giulia Ferraro, Ufficio Commerciale Estero, who remains at your disposal for any further information." % (sup % "4"), st["bodyj"]),
        Spacer(1, 3 * mm),
        P("Thanking you for the attention, we send you our best regards.", st["body"]), Spacer(1, 3 * mm),
        P("<i>Giulia Ferraro</i><br/>Ufficio Commerciale Estero", st["body"]),
        PageBreak(),
        P("<b>Notes</b>", st["body"]), Spacer(1, 2 * mm),
        P("1&nbsp;&nbsp;Tees are sold in packaging units only (VPE 10 = 10 pcs per bag); minimum order 50 VPE. Valves: VPE 1, minimum order 20 pcs.", st["fn"]),
        P("2&nbsp;&nbsp;Delivery week CW 6/2027 refers to both items and is subject to receipt of your order by 18/12/2026.", st["fn"]),
        P("3&nbsp;&nbsp;Prices FCA Brescia (Incoterms 2020), net, excluding VAT. Freight to Winterthur is charged separately: "
          "EUR %s per pallet shipment." % money(freight, "de"), st["fn"]),
        P("4&nbsp;&nbsp;Payment: 3%% discount for payment within 10 days, otherwise 60 days net. Offer valid until %s." % date_it(K["valid_until"]), st["fn"]),
        Spacer(1, 6 * mm),
        P("<b>General conditions of sale (extract)</b>", st["small"]),
        P("Goods travel at the risk of the buyer from the agreed place of delivery. Complaints must be made in writing within "
          "8 days of receipt of goods. Retention of title until full payment. Place of jurisdiction: Brescia. Italian law applies.", st["small"]),
    ]
    build(os.path.join(OUT, K["file"]), body, first, later, top=42 * mm, font_name=r, title="Offerta 2026/PI/1543",
          author=K["supplier"], footer=["Padana Idrotermica Distribuzione S.r.l. – Cap. soc. EUR 0,00 i.v. – REA BS-000909 – P.IVA IT00000000909"],
          page_fmt="pag. %d/%d")
    email = {
        "subject": "Offer 2026/PI/1543 - your ref. RFQ-AT7-2026-019",
        "from": "Giulia Ferraro <g.ferraro@padana-idrotermica.example.com>",
        "body": "Dear Ms Meier,\n\nas agreed please find attached our offer 2026/PI/1543 for tee pieces and ball valves.\n\n"
                "Best regards\nGiulia Ferraro\nUfficio Commerciale Estero\nPadana Idrotermica Distribuzione S.r.l.",
    }
    return K, email


# ============================================================================================
# Q10 Partial and incomplete quote, German, CHF: one item missing, MOQ missing, question on thread.

@case
def q10():
    fam = "ArialNarrow"
    st = styles(fam, 10)
    r, b, i, bi = st["fonts"]
    sep_p, sg_p, qty = D("192.40"), D("68.90"), 50
    sep_t, sg_t = q2(sep_p * qty), q2(sg_p * qty)
    tot = sep_t + sg_t
    question = ('Rückfrage zu Pos. 2: Bitte bestätigen Sie die Gewindeart des Anschlusses: G 1" Außengewinde '
                '(flachdichtend) oder Rp 1" Innengewinde? Davon hängt die Lieferzeit ab.')
    K = key_base(
        file="Q10_MainfrankenGebaeudetechnik_Teilangebot.pdf", case="partial", status="partial",
        supplier="Mainfranken Gebäudetechnik GmbH", quote_number="MGT-A-26-1290", quote_date="2026-12-11",
        valid_until="2027-01-08", rfq_reference="RFQ-AT7-2026-020", currency="CHF", incoterms="DAP Winterthur",
        payment_terms="30 Tage netto", contact_person="Patrick Wolf",
        open_questions=[{"internal_part_id": "AT7-41-05", "question": question}],
        facts_from_email_only=[{"field": "items[2].no_bid_reason",
                                "value": "Den Durchflusssensor (AT7-13-05) führen wir nicht im Sortiment und können ihn daher nicht anbieten.",
                                "source": "email"}],
        example_case="Case 2 competitor: separator at CHF 192.40 net, above the best quote of CHF 186.13 (Q03).",
        expected_agent_action="Save the two priced items; mark AT7-13-05 as not quoted (reason only in the e-mail); flag missing MOQ "
                              "for both items and lead time 'auf Anfrage' for AT7-41-05; draft a follow-up asking for MOQ and lead "
                              "time and pass the thread-type question to engineering.",
    )
    K["items"].append(item(internal_part_id="AT7-41-04", supplier_part_no="MGT-50114",
                           description='Magnetitabscheider mit eingebautem Schmutzfänger, G 1 1/4"',
                           price_breaks=[{"min_qty": None, "max_qty": None, "unit_price_net": f(sep_p)}], moq=None,
                           lead_time_days=21, lead_time_text="3 Wochen"))
    K["items"].append(item(internal_part_id="AT7-41-05", supplier_part_no="MGT-SG3-10",
                           description='Sicherheitsgruppe Heizung 3 bar, G 1", mit Manometer und Entlüfter',
                           price_breaks=[{"min_qty": None, "max_qty": None, "unit_price_net": f(sg_p)}], moq=None,
                           lead_time_days=None, lead_time_text="auf Anfrage"))
    K["items"].append(item(internal_part_id="AT7-13-05", item_status="not_quoted", unit=None,
                           description="Kombinierter Durchfluss- und Temperatursensor, 5–100 l/min (angefragt, nicht angeboten)"))

    def first(c, doc):
        c.saveState()
        c.setFillColor(colors.HexColor("#5d4037"))
        for k in range(3):
            c.rect(20 * mm + k * 5 * mm, PAGE_H - 30 * mm, 3.5 * mm, (6 + 4 * k) * mm, fill=1, stroke=0)
        c.setFont(b, 17)
        c.drawString(40 * mm, PAGE_H - 24 * mm, "Mainfranken Gebäudetechnik GmbH")
        c.setFont(r, 9)
        c.setFillColor(colors.HexColor("#555555"))
        c.drawString(40 * mm, PAGE_H - 29 * mm, "Großhandel für Heizungs- und Sanitärtechnik")
        c.setFont(r, 8)
        c.drawRightString(PAGE_W - 20 * mm, PAGE_H - 20 * mm, "Ohmstraße 9, 97076 Würzburg")
        c.drawRightString(PAGE_W - 20 * mm, PAGE_H - 24 * mm, "Tel. +49 000 000-1290")
        c.drawRightString(PAGE_W - 20 * mm, PAGE_H - 28 * mm, "angebote@mainfranken-gt.example.com")
        c.restoreState()

    meta = Table([[P("Angebot Nr.", st["cell"]), P("<b>%s</b>" % K["quote_number"], st["cell"])],
                  [P("Datum", st["cell"]), P(date_de(K["quote_date"]), st["cell"])],
                  [P("Ihre Anfrage", st["cell"]), P(K["rfq_reference"], st["cell"])],
                  [P("Ihr Ansprechpartner", st["cell"]), P("Patrick Wolf", st["cell"])]], colWidths=[32 * mm, 40 * mm])
    top = Table([[lines(BUYER_DE, st["body"]), meta]], colWidths=[98 * mm, 72 * mm])
    top.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (0, 0), 0)]))

    rows = [[P(x, st["cellb"]) for x in ["Pos.", "Ihre Nr.", "Art.-Nr.", "Bezeichnung", "Menge", "EP CHF", "GP CHF", "Lieferzeit"]]]
    for n, (it, p, t) in enumerate([(K["items"][0], sep_p, sep_t), (K["items"][1], sg_p, sg_t)], 1):
        rows.append([P(str(n), st["cell"]), P(it["internal_part_id"], st["cell"]), P(it["supplier_part_no"], st["cell"]),
                     P(it["description"].replace('"', "&quot;"), st["cell"]), P("%d Stk" % qty, st["cellr"]),
                     P(money(p, "de"), st["cellr"]), P(money(t, "de"), st["cellr"]), P(it["lead_time_text"], st["cell"])])
    rows.append(["", "", "", P("<b>Summe netto</b>", st["cell"]), "", "", P("<b>%s</b>" % money(tot, "de"), st["cellr"]), ""])
    t = Table(rows, colWidths=[10 * mm, 21 * mm, 20 * mm, 54 * mm, 15 * mm, 16 * mm, 18 * mm, 16 * mm])
    t.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#d7ccc8")),
                           ("ROWBACKGROUNDS", (0, 1), (-1, 2), [colors.white, colors.HexColor("#f5f0ee")]),
                           ("LINEABOVE", (0, 3), (-1, 3), 0.8, colors.black), ("VALIGN", (0, 0), (-1, -1), "TOP")]))
    qbox = Table([[P("<b>%s</b>" % question.replace('"', "&quot;"), st["body"])]], colWidths=[170 * mm])
    qbox.setStyle(TableStyle([("BOX", (0, 0), (-1, -1), 1, colors.HexColor("#e65100")),
                              ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#fff3e0"))]))
    story = [top, Spacer(1, 8 * mm), P("Angebot", st["h1"]), Spacer(1, 2 * mm),
             P("Sehr geehrte Frau Meier,", st["body"]), Spacer(1, 2 * mm),
             P("vielen Dank für Ihre Anfrage. Wir bieten Ihnen freibleibend an. Preise in CHF, netto, zzgl. MwSt. "
               "Die angegebene Menge dient als Berechnungsgrundlage für die Erstbestellung.", st["body"]), Spacer(1, 4 * mm),
             t, Spacer(1, 6 * mm), qbox, Spacer(1, 6 * mm),
             P("Lieferbedingung: DAP Winterthur (Incoterms 2020)<br/>Zahlung: 30 Tage netto<br/>Angebot gültig bis %s"
               % date_de(K["valid_until"]), st["body"]), Spacer(1, 6 * mm),
             P("Wir freuen uns auf Ihre Rückmeldung.", st["body"]), Spacer(1, 3 * mm),
             P("Mit freundlichen Grüßen<br/><br/>Patrick Wolf<br/>Vertrieb Industriekunden", st["body"])]
    build(os.path.join(OUT, K["file"]), story, first, top=42 * mm, font_name=r, page_fmt="Seite %d von %d",
          title="Angebot " + K["quote_number"], author=K["supplier"],
          footer=["Mainfranken Gebäudetechnik GmbH | Amtsgericht Würzburg HRB 001010 | USt-IdNr. DE000001010",
                  "Geschäftsführer: Stefan Brandl | IBAN DE00 0000 0000 0000 0010 10"])
    email = {
        "subject": "Angebot MGT-A-26-1290 zu RFQ-AT7-2026-020",
        "from": "Patrick Wolf <p.wolf@mainfranken-gt.example.com>",
        "body": "Sehr geehrte Frau Meier,\n\nanbei unser Angebot MGT-A-26-1290 für den Magnetitabscheider und die "
                "Sicherheitsgruppe. Den Durchflusssensor (AT7-13-05) führen wir nicht im Sortiment und können ihn daher "
                "nicht anbieten.\n\nZur Sicherheitsgruppe haben wir eine Rückfrage, siehe Angebot.\n\nMit freundlichen Grüßen\n"
                "Patrick Wolf\nMainfranken Gebäudetechnik GmbH",
    }
    return K, email


# ============================================================================================

README_HEAD = """# Supplier quote test set (AT-7 Hydraulic Station)

Ten fictitious supplier quotations for testing the **receive and extract quotes** step of Valuemize Agent
Studio: the agent reads a supplier reply (mail text plus PDF attachment), extracts price, MOQ and lead time
per part, and writes the best offer back to valuemize.

The buyer is the fictitious heat pump maker Alpentherm AG (Winterthur, buyer Lena Meier). Its RFQs went out on
1 Dec 2026 for project "AT-7 Hydraulic Station" (40,000 units per year). Every company, person, address, VAT
number, e-mail address and phone number here is invented. Every PDF page carries the footer
"Fictitious test document for the VAS agent. Not a real offer."

## Files

- `Q01_..pdf` to `Q10_..pdf`: the quotations (text-based, every value selectable)
- `Q01_email.txt` to `Q10_email.txt`: the mail each PDF is attached to (Subject, From, To, body)
- `answer-key.json`: the correct extraction per PDF; `null` means the document does not state it
- `generate_quotes.py`: builds all of the above (`pip install reportlab`, on Python 3.9 `reportlab<4.3`; then `python3 generate_quotes.py`)
- `verify_quotes.py`: checks the key against the PDF and mail text, the arithmetic, and renders page 1 to PNG
  (`pip install pypdf pymupdf`, then `python3 verify_quotes.py`)

## The example cases (CHF)

Four quotes reproduce the two VAS example cases, and two more compete with them:

| Example | Engineer's estimate | Quotes in this set | Best offer |
|---|---|---|---|
| Case 1: heating and hot water switching valves | CHF 200.00 for either valve set | Q02: two 2-way valves (2 x 170.80) plus a tee (9.49) = CHF 351.09 per unit. Q01: one 3-way diverter valve at CHF 209.66. Q08: competing 3-way valve, revised to CHF 214.90 | Q01, CHF 209.66 (saves CHF 141.43 per unit against the chosen design) |
| Case 2: magnetite and dirt separator | CHF 60.00 | Q03: CHF 201.21 including 8.1 % MWST = CHF 186.13 net. Q10: competing separator at CHF 192.40 | Q03, CHF 186.13 net |

## Cases

| File | Case tested | Status | Expected agent action |
|---|---|---|---|
"""

README_TAIL = """
## Answer key notes

- Each item has `item_status` (`quoted`, `alternative`, `no_bid`, `not_quoted`) because one quote can mix them (Q10).
- `price_breaks[].min_qty` is the quantity the price applies from. Q04 uses `qty_basis: "annual_volume"` because
  its prices depend on the annual volume, not on the order quantity.
- `lead_time_days` normalises the stated lead time (weeks x 7; for Q09 the days from the quote date to Monday of
  CW 6/2027). Fields in `derived_fields` are not printed in the document and have to be worked out: the net price
  in Q03, and MOQ and lead-time days in Q09.
- `facts_from_email_only` lists facts that are in the mail body and not in the PDF (Q05, Q08, Q10).
- Q08 says it supersedes `MVS-Q-2026-0388`. That earlier quote is not in this set. If the agent already holds it,
  it must replace it; if not, it must still store Rev. 2 only once.
- Extra fields beyond the base schema: `contact_person`, `discounts`, `derived_fields`, `example_case`,
  `vat_rate_percent` (Q03), `superseded_values` (Q08), and on items `quantity_per_unit`, `deviations`,
  `packaging_unit`, `sample_lead_time_text`, `drawing_revision`, `no_bid_reason`.
"""


def main():
    keys = []
    readme_rows = []
    for n, fn in enumerate(CASES, 1):
        K, email = fn()
        qid = "Q%02d" % n
        assert K["file"].startswith(qid + "_"), K["file"]
        keys.append(K)
        with open(os.path.join(OUT, "%s_email.txt" % qid), "w", encoding="utf-8") as fh:
            fh.write("Subject: %s\nFrom: %s\nTo: %s\nAttachment: %s\n\n%s\n" % (
                email["subject"], email["from"], BUYER_EMAIL, K["file"], email["body"]))
        readme_rows.append("| `%s` | %s | %s | %s |" % (K["file"], K["case"], K["status"], K["expected_agent_action"]))
    with open(os.path.join(OUT, "answer-key.json"), "w", encoding="utf-8") as fh:
        json.dump(keys, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
    with open(os.path.join(OUT, "README.md"), "w", encoding="utf-8") as fh:
        fh.write(README_HEAD + "\n".join(readme_rows) + "\n" + README_TAIL)
    print("Wrote %d quotes to %s" % (len(keys), OUT))


if __name__ == "__main__":
    main()
