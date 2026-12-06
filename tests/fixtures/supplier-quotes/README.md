# Supplier quote test set (AT-7 Hydraulic Station)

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
| `Q01_RheinArmaturen_3WayDiverterValve.pdf` | standard | quoted | Save quote to valuemize for AT7-23-03: CHF 209.66 per piece, MOQ 50, 3 weeks. |
| `Q02_NeckarArmaturenwerk_Staffelpreise.pdf` | price_breaks_german | quoted | Save both items with all three price breaks; parse the German number format; note 2 valves per unit (80,000 pcs/year), so the 5,000+ break applies: 2 x 170.80 + 9.49 = CHF 351.09 per unit. |
| `Q03_LimmatHaustechnik_Magnetitabscheider_CHF.pdf` | chf_incl_vat | quoted | Convert the gross price to net: CHF 201.21 / 1.081 = CHF 186.13; save the net price for AT7-41-04 and record that the document quoted prices including 8.1 % MWST. |
| `Q04_KesslerBlechform_Luefterkonsole_Werkzeug.pdf` | tooling_one_time_costs | quoted | Save unit prices by annual volume (40,000/year: EUR 16.25); record tooling EUR 2,400.00 and first-article charge EUR 380.00 as one-time charges, not in the unit price; record samples after 4 weeks and series 8 weeks after sample approval. |
| `Q05_Nordkupfer_LineSet_CopperSurcharge.pdf` | metal_surcharge | quoted | Save EUR 78.05 per set as base price 61.40 plus copper surcharge 16.65 (DEL basis 150.00, DEL 1,050.00 on 2 Dec 2026, 1.85 kg); flag the 7-day validity (until 10 Dec 2026) and the holiday closure from the e-mail. |
| `Q06_SevernFlow_SafetyGroup_Alternative.pdf` | alternative_part | alternative | Record as alternative to AT7-41-05, do not accept automatically; flag for engineering review (pressure gauge supplied loose, insulation shell added, 10 weeks lead time). |
| `Q07_BodenseeMesstechnik_Absage.pdf` | no_bid | no_bid | Record the no-bid for AT7-13-05 from Bodensee Messtechnik; do not send reminders to this supplier for this RFQ. |
| `Q08_MoravaValve_3WayValve_Rev2.pdf` | revised | revised | Replace quote MVS-Q-2026-0388 with Rev. 2 for AT7-23-03 (CHF 214.90, 7 weeks) instead of adding a second entry; record the 10,000 pcs/year condition from the e-mail; best offer for AT7-23-03 stays Rhein Armaturen at CHF 209.66. |
| `Q09_PadanaIdrotermica_MessyLayout.pdf` | messy_layout | quoted | Extract from running text and footnotes: tee EUR 10.40 (MOQ 500 pcs = 50 VPE of 10), valve EUR 189.50 (MOQ 20 pcs), delivery CW 6/2027, 3 % early-payment discount, freight EUR 145.00 per pallet shipment as a separate surcharge. |
| `Q10_MainfrankenGebaeudetechnik_Teilangebot.pdf` | partial | partial | Save the two priced items; mark AT7-13-05 as not quoted (reason only in the e-mail); flag missing MOQ for both items and lead time 'auf Anfrage' for AT7-41-05; draft a follow-up asking for MOQ and lead time and pass the thread-type question to engineering. |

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
