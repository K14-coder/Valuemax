#!/usr/bin/env python3
"""Checks the supplier quote test set built by generate_quotes.py.

1. Every value in answer-key.json appears in the PDF text (or in the e-mail for e-mail-only facts),
   except fields listed in an entry's derived_fields.
2. The arithmetic printed in each PDF holds (line totals, sums, surcharge, VAT conversion).
3. Layout: no text outside the page, no overlapping text spans; footer present on every page.
4. Optionally renders page 1 of each PDF to PNG:  python3 verify_quotes.py --render /some/dir

Needs: pip install pypdf pymupdf
"""

import json
import os
import re
import sys
from decimal import Decimal as D

import fitz  # PyMuPDF
from pypdf import PdfReader

HERE = os.path.dirname(os.path.abspath(__file__))
FOOTER = "Fictitious test document for the VAS agent. Not a real offer."
MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October",
          "November", "December"]


def norm(s):
    return re.sub(r"\s+", " ", s.replace(" ", " ")).strip()


def money_forms(x):
    v = D(str(x)).quantize(D("0.01"))
    en = "{:,.2f}".format(v)
    de = en.replace(",", "X").replace(".", ",").replace("X", ".")
    ch = en.replace(",", "'")
    return {en, de, ch, en.replace(",", ""), de.replace(".", "")}


def int_forms(n):
    en = "{:,}".format(int(n))
    return {str(int(n)), en, en.replace(",", "."), en.replace(",", "'")}


def date_forms(iso):
    y, m, d = iso.split("-")
    return {"%s.%s.%s" % (d, m, y), "%d %s %s" % (int(d), MONTHS[int(m) - 1], y),
            "%s %s %s" % (d, MONTHS[int(m) - 1][:3], y), "%s/%s/%s" % (d, m, y), iso}


def any_in(forms, text):
    return any(f in text for f in forms)


def num_forms(v):
    if isinstance(v, int) or float(v).is_integer() and abs(v) >= 1:
        return int_forms(v) | money_forms(v)
    return money_forms(v)


# Arithmetic as printed: (description, expected relation, numbers that must appear in the PDF text)
def product(a, b, c):
    return ("%s x %s = %s" % (a, b, c), D(str(a)) * D(str(b)) == D(str(c)), [a, b, c])


def total(parts, c):
    return ("%s = %s" % (" + ".join(map(str, parts)), c), sum(D(str(p)) for p in parts) == D(str(c)), list(parts) + [c])


ARITH = {
    "Q01": [product(50, "209.66", "10483.00")],
    "Q02": [product(80000, "170.80", "13664000.00"), product(40000, "9.49", "379600.00"),
            total(["13664000.00", "379600.00"], "14043600.00"), total(["170.80", "170.80", "9.49"], "351.09")],
    "Q03": [product(100, "201.21", "20121.00"),
            ("201.21 / 1.081 = 186.13 (net, derived)", (D("201.21") / D("1.081")).quantize(D("0.01")) == D("186.13"), ["201.21"])],
    "Q04": [product(40000, "16.25", "650000.00"), total(["650000.00", "2400.00", "380.00"], "652780.00")],
    "Q05": [("(1050.00 - 150.00) / 100 x 1.85 = 16.65", (D("1050") - D("150")) / 100 * D("1.85") == D("16.65"), ["1050.00", "150.00", "16.65"]),
            total(["61.40", "16.65"], "78.05"), product(3000, "78.05", "234150.00")],
    "Q06": [product(500, "66.80", "33400.00")],
    "Q07": [],
    "Q08": [product(500, "214.90", "107450.00")],
    "Q09": [product(5000, "10.40", "52000.00"), product(1000, "189.50", "189500.00"),
            total(["52000.00", "189500.00"], "241500.00")],
    "Q10": [product(50, "192.40", "9620.00"), product(50, "68.90", "3445.00"), total(["9620.00", "3445.00"], "13065.00")],
}


def check_layout(path):
    problems = []
    doc = fitz.open(path)
    for pno, page in enumerate(doc, 1):
        rect = page.rect
        spans = []
        for block in page.get_text("dict")["blocks"]:
            for line in block.get("lines", []):
                for sp in line["spans"]:
                    if not sp["text"].strip():
                        continue
                    r = fitz.Rect(sp["bbox"])
                    if r.x0 < rect.x0 - 0.5 or r.y0 < rect.y0 - 0.5 or r.x1 > rect.x1 + 0.5 or r.y1 > rect.y1 + 0.5:
                        problems.append("p%d text outside page: %r" % (pno, sp["text"][:40]))
                    spans.append((r, sp["text"]))
        for a in range(len(spans)):
            for b in range(a + 1, len(spans)):
                ra, rb = spans[a][0], spans[b][0]
                inter = ra & rb
                if inter.is_empty:
                    continue
                # ignore hairline overlaps from line spacing (ascender/descender boxes)
                if inter.height > 0.35 * min(ra.height, rb.height) and inter.width > 2:
                    problems.append("p%d overlap: %r / %r" % (pno, spans[a][1][:30], spans[b][1][:30]))
        if FOOTER not in page.get_text():
            problems.append("p%d footer missing" % pno)
    return problems, len(doc)


def main():
    render_dir = None
    if "--render" in sys.argv:
        render_dir = sys.argv[sys.argv.index("--render") + 1]
        os.makedirs(render_dir, exist_ok=True)
    keys = json.load(open(os.path.join(HERE, "answer-key.json"), encoding="utf-8"))
    report, failures = [], 0
    for K in keys:
        qid = K["file"][:3]
        path = os.path.join(HERE, K["file"])
        text = norm(" ".join(p.extract_text() or "" for p in PdfReader(path).pages))
        email = norm(open(os.path.join(HERE, qid + "_email.txt"), encoding="utf-8").read())
        derived = set(K.get("derived_fields", []))
        missing = []

        def need(label, forms, where=text):
            if not any_in(forms, where):
                missing.append(label)

        for fld in ["supplier", "quote_number", "rfq_reference", "supersedes", "incoterms", "payment_terms", "contact_person", "currency"]:
            if K.get(fld):
                need(fld, {K[fld]})
        for fld in ["quote_date", "valid_until"]:
            if K.get(fld):
                need(fld, date_forms(K[fld]))
        for n, it in enumerate(K["items"]):
            pre = "items[%d]" % n
            if it.get("item_status") == "not_quoted":
                continue  # requested in the RFQ but absent from the quote by design
            for fld in ["internal_part_id", "supplier_part_no", "description", "lead_time_text"]:
                if it.get(fld) and "%s.%s" % (pre, fld) not in derived:
                    need("%s.%s" % (pre, fld), {it[fld]})
            if it.get("moq") is not None and "%s.moq" % pre not in derived:
                need("%s.moq" % pre, int_forms(it["moq"]))
            for m, pb in enumerate(it["price_breaks"]):
                for fld in ["unit_price_net", "unit_price_gross", "base_price_net", "min_qty", "max_qty"]:
                    v = pb.get(fld)
                    lab = "%s.price_breaks[%d].%s" % (pre, m, fld)
                    if v is not None and lab not in derived:
                        need(lab, num_forms(v))
        for c in K["one_time_charges"]:
            need("one_time_charge %s" % c["type"], money_forms(c["amount"]))
            need("one_time_charge description", {c["description"]})
        for s in K["surcharges"]:
            need("surcharge %s amount" % s["type"], money_forms(s["amount"] if "amount" in s else s["amount_per_unit"]))
            for fld in ["basis_value", "index_value"]:
                if s.get(fld) is not None:
                    need("surcharge %s" % fld, money_forms(s[fld]))
        for qn in K["open_questions"]:
            need("open_question", {qn["question"]})
        for fact in K["facts_from_email_only"]:
            need("email fact %s" % fact["field"], {fact["value"]}, email)
            if fact["value"] in text:
                missing.append("email-only fact also in PDF: %s" % fact["field"])
        if K["rfq_reference"] not in email:
            missing.append("rfq_reference not in e-mail subject/body")

        arith_bad = []
        for label, ok, nums in ARITH[qid]:
            if not ok:
                arith_bad.append("wrong: " + label)
            for x in nums:
                if not any_in(num_forms(D(str(x)) if not isinstance(x, int) else x), text):
                    arith_bad.append("not printed: %s (in %s)" % (x, label))

        layout, pages = check_layout(path)
        if render_dir:
            pix = fitz.open(path)[0].get_pixmap(dpi=110)
            pix.save(os.path.join(render_dir, qid + "_p1.png"))
        problems = missing + arith_bad + layout
        failures += bool(problems)
        report.append((K["file"], K["case"], pages, K["currency"], problems))

    for f, case, pages, cur, probs in report:
        print("%-52s %-26s pages=%d %-4s %s" % (f, case, pages, cur or "-", "OK" if not probs else "PROBLEMS"))
        for p in probs:
            print("    - " + p)
    print("\n%d of %d files with problems" % (failures, len(report)))
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
