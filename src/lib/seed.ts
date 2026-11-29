import type {
  InboxMail,
  Material,
  Part,
  Product,
  Supplier,
  Variant,
} from "./types";

// Illustrative demo data. All supplier addresses use the reserved `.example`
// top-level domain, so nothing here can ever reach a real mailbox.

export const materials: Material[] = [
  { id: "mat-cu", name: "Copper", category: "metal", unit: "kg", pricePerUnit: 9.2, aliases: ["copper", "kupfer", "cu", "lme copper"] },
  { id: "mat-al", name: "Aluminium", category: "metal", unit: "kg", pricePerUnit: 2.45, aliases: ["aluminium", "aluminum", "alu", "al"] },
  { id: "mat-st", name: "Steel (hot-rolled)", category: "metal", unit: "kg", pricePerUnit: 0.78, aliases: ["steel", "stahl", "hot-rolled coil", "hrc"] },
  { id: "mat-ss", name: "Stainless steel 1.4404", category: "metal", unit: "kg", pricePerUnit: 2.9, aliases: ["stainless", "stainless steel", "edelstahl", "1.4404", "316l"] },
  { id: "mat-gs", name: "Galvanised steel sheet", category: "metal", unit: "kg", pricePerUnit: 0.95, aliases: ["galvanised", "galvanized", "zinc-coated steel", "sheet steel"] },
  { id: "mat-pa6", name: "Polyamide PA6", category: "polymer", unit: "kg", pricePerUnit: 2.6, aliases: ["pa6", "polyamide", "nylon"] },
  { id: "mat-abs", name: "ABS", category: "polymer", unit: "kg", pricePerUnit: 1.9, aliases: ["abs"] },
  { id: "mat-pu", name: "PU foam", category: "polymer", unit: "kg", pricePerUnit: 3.4, aliases: ["pu", "polyurethane", "pu foam"] },
  { id: "mat-pvc", name: "PVC compound", category: "polymer", unit: "kg", pricePerUnit: 1.3, aliases: ["pvc"] },
  { id: "mat-igbt", name: "IGBT power module", category: "electronics", unit: "pcs", pricePerUnit: 42, aliases: ["igbt", "power semiconductor", "power semiconductors", "power module"] },
  { id: "mat-mcu", name: "Microcontroller (32-bit)", category: "electronics", unit: "pcs", pricePerUnit: 6.5, aliases: ["mcu", "microcontroller", "chips", "semiconductors"] },
  { id: "mat-lfp", name: "LFP battery cell (280 Ah)", category: "electronics", unit: "pcs", pricePerUnit: 52, aliases: ["lfp", "lithium iron phosphate", "battery cell", "cells"] },
];

// Simulated market feed used when no Claude API key is configured
// (the "rules" fallback for the manual trigger). Values are EUR per unit.
export const simulatedMarket: Record<string, number> = {
  "mat-cu": 9.86, // +7.2 %
  "mat-al": 2.53, // +3.3 %
  "mat-st": 0.76, // -2.6 %
  "mat-ss": 2.95,
  "mat-gs": 0.97,
  "mat-pa6": 2.61,
  "mat-abs": 1.88,
  "mat-pu": 3.55, // +4.4 %
  "mat-pvc": 1.31,
  "mat-igbt": 46.5, // +10.7 %
  "mat-mcu": 6.4,
  "mat-lfp": 49.1, // -5.6 %
};

const baseSuppliers: Omit<Supplier, "commodities">[] = [
  { id: "sup-kwr", name: "Kupferwerk Rhein GmbH", country: "DE", email: "vertrieb@kupferwerk-rhein.example", existing: true },
  { id: "sup-cmp", name: "Scrolltech Compressors S.r.l.", country: "IT", email: "sales@scrolltech.example", existing: true, notes: "Single source for scroll compressors" },
  { id: "sup-hex", name: "Nordic Heat Exchangers AB", country: "SE", email: "orders@nordic-hx.example", existing: true },
  { id: "sup-edr", name: "ElectroDrive Systems GmbH", country: "DE", email: "key-account@electrodrive.example", existing: true, notes: "Inverter boards, 26 week lead time" },
  { id: "sup-pcb", name: "Baltic PCB Assembly", country: "PL", email: "quotes@baltic-pcb.example", existing: true },
  { id: "sup-fan", name: "AirMotion Fans GmbH", country: "DE", email: "sales@airmotion.example", existing: true },
  { id: "sup-sht", name: "Blechform Sauerland GmbH", country: "DE", email: "anfrage@blechform.example", existing: true },
  { id: "sup-alu", name: "AluForm Extrusions NV", country: "BE", email: "commercial@aluform.example", existing: true },
  { id: "sup-val", name: "Precision Valves AG", country: "CH", email: "verkauf@precision-valves.example", existing: true, notes: "Single source EEV" },
  { id: "sup-gas", name: "CoolChem Refrigerants", country: "NL", email: "sales@coolchem.example", existing: true },
  { id: "sup-cbl", name: "KabelTec Harness s.r.o.", country: "CZ", email: "obchod@kabeltec.example", existing: true },
  { id: "sup-std", name: "Rhein-Ruhr Industrial Supply", country: "DE", email: "service@industrial-supply.example", existing: true },
  { id: "sup-bat", name: "CellCore Energy Ltd.", country: "CN", email: "export@cellcore.example", existing: true, notes: "LFP cells" },
  { id: "sup-inv", name: "VoltBridge Inverters", country: "AT", email: "sales@voltbridge.example", existing: true },
  { id: "sup-plx", name: "Plastiform Injection GmbH", country: "DE", email: "info@plastiform.example", existing: true },
  // Candidates from earlier market research (not yet supplying us)
  { id: "sup-c-cup", name: "Cuprotec Coils B.V.", country: "NL", email: "rfq@cuprotec.example", existing: false, notes: "Candidate: copper coils and piping" },
  { id: "sup-c-inv", name: "Inverta Power Electronics GmbH", country: "DE", email: "sales@inverta.example", existing: false, notes: "Candidate: drive and inverter electronics" },
  { id: "sup-c-cmp", name: "Compressori Veneti S.p.A.", country: "IT", email: "export@compressori-veneti.example", existing: false, notes: "Candidate: scroll compressors" },
  { id: "sup-c-val", name: "Valvex Controls Kft.", country: "HU", email: "sales@valvex.example", existing: false, notes: "Candidate: electronic expansion valves" },
  { id: "sup-c-bat", name: "Nordvolt Cells AB", country: "SE", email: "commercial@nordvolt-cells.example", existing: false, notes: "Candidate: LFP modules made in EU" },
];

const supplierCommodities: Record<string, string[]> = {
  "sup-kwr": ["copper components", "coils", "cabling"],
  "sup-cmp": ["compressors"],
  "sup-hex": ["heat exchangers", "coils"],
  "sup-edr": ["power electronics"],
  "sup-pcb": ["electronics"],
  "sup-fan": ["fans"],
  "sup-sht": ["sheet metal"],
  "sup-alu": ["aluminium enclosures", "sheet metal"],
  "sup-val": ["valves"],
  "sup-gas": ["refrigerants"],
  "sup-cbl": ["cabling", "copper components"],
  "sup-std": ["standard parts"],
  "sup-bat": ["batteries"],
  "sup-inv": ["power electronics"],
  "sup-plx": ["plastics", "standard parts"],
  "sup-c-cup": ["copper components", "coils"],
  "sup-c-inv": ["power electronics", "electronics"],
  "sup-c-cmp": ["compressors"],
  "sup-c-val": ["valves"],
  "sup-c-bat": ["batteries"],
};

export const suppliers: Supplier[] = baseSuppliers.map((s) => ({ ...s, commodities: supplierCommodities[s.id] ?? [] }));

const coreParts: Omit<Part, "commodity">[] = [
  // Heat pump HX-12
  { id: "p-1001", partNumber: "VM-1001", name: "Scroll compressor 12 kW", supplierId: "sup-cmp", price: 1850, abcClass: "A", critical: true, materials: [{ materialId: "mat-st", qty: 18 }, { materialId: "mat-cu", qty: 2.5 }], lastReviewed: "2026-02-14" },
  { id: "p-1002", partNumber: "VM-1002", name: "Scroll compressor 16 kW (Pro)", supplierId: "sup-cmp", price: 2400, abcClass: "A", critical: true, materials: [{ materialId: "mat-st", qty: 23 }, { materialId: "mat-cu", qty: 3.4 }], lastReviewed: "2026-02-14" },
  { id: "p-1010", partNumber: "VM-1010", name: "Plate heat exchanger 40 plates", supplierId: "sup-hex", price: 720, abcClass: "A", critical: false, materials: [{ materialId: "mat-ss", qty: 9 }, { materialId: "mat-cu", qty: 1.2 }], lastReviewed: "2026-03-02" },
  { id: "p-1020", partNumber: "VM-1020", name: "Evaporator coil Cu/Al", supplierId: "sup-kwr", price: 980, abcClass: "A", critical: false, materials: [{ materialId: "mat-cu", qty: 6 }, { materialId: "mat-al", qty: 8 }], lastReviewed: "2025-11-20" },
  { id: "p-1030", partNumber: "VM-1030", name: "Inverter drive board 3-phase", supplierId: "sup-edr", price: 1100, abcClass: "A", critical: true, materials: [{ materialId: "mat-igbt", qty: 6 }, { materialId: "mat-mcu", qty: 2 }, { materialId: "mat-cu", qty: 0.4 }], lastReviewed: "2026-01-09" },
  { id: "p-1040", partNumber: "VM-1040", name: "Controller PCB with HMI", supplierId: "sup-pcb", price: 240, abcClass: "B", critical: false, materials: [{ materialId: "mat-mcu", qty: 3 }], lastReviewed: null },
  { id: "p-1050", partNumber: "VM-1050", name: "EC fan assembly 630 mm", supplierId: "sup-fan", price: 410, abcClass: "B", critical: false, materials: [{ materialId: "mat-al", qty: 3 }, { materialId: "mat-st", qty: 2 }, { materialId: "mat-cu", qty: 0.8 }], lastReviewed: null },
  { id: "p-1060", partNumber: "VM-1060", name: "Housing panel set, powder coated", supplierId: "sup-sht", price: 520, abcClass: "B", critical: false, materials: [{ materialId: "mat-gs", qty: 38 }], lastReviewed: "2025-06-30" },
  { id: "p-1070", partNumber: "VM-1070", name: "Refrigerant R290 charge 1.2 kg", supplierId: "sup-gas", price: 95, abcClass: "B", critical: false, materials: [], lastReviewed: null },
  { id: "p-1080", partNumber: "VM-1080", name: "Electronic expansion valve", supplierId: "sup-val", price: 185, abcClass: "B", critical: true, materials: [{ materialId: "mat-ss", qty: 0.6 }], lastReviewed: null },
  { id: "p-1090", partNumber: "VM-1090", name: "Copper piping kit", supplierId: "sup-kwr", price: 310, abcClass: "B", critical: false, materials: [{ materialId: "mat-cu", qty: 4.5 }], lastReviewed: null },
  { id: "p-1100", partNumber: "VM-1100", name: "Insulation kit PU", supplierId: "sup-plx", price: 85, abcClass: "C", critical: false, materials: [{ materialId: "mat-pu", qty: 3 }], lastReviewed: null },
  { id: "p-1110", partNumber: "VM-1110", name: "Cable harness main", supplierId: "sup-cbl", price: 120, abcClass: "C", critical: false, materials: [{ materialId: "mat-cu", qty: 1.1 }, { materialId: "mat-pvc", qty: 0.8 }], lastReviewed: null },
  { id: "p-1120", partNumber: "VM-1120", name: "Sensor pack (T/P)", supplierId: "sup-pcb", price: 65, abcClass: "C", critical: false, materials: [{ materialId: "mat-mcu", qty: 1 }], lastReviewed: null },
  { id: "p-1130", partNumber: "VM-1130", name: "Base frame welded", supplierId: "sup-sht", price: 230, abcClass: "B", critical: false, materials: [{ materialId: "mat-st", qty: 22 }], lastReviewed: "2025-06-30" },
  { id: "p-1140", partNumber: "VM-1140", name: "Smart connectivity module", supplierId: "sup-pcb", price: 150, abcClass: "B", critical: false, materials: [{ materialId: "mat-mcu", qty: 2 }], lastReviewed: null },
  { id: "p-1150", partNumber: "VM-1150", name: "Sound enclosure PA6/steel", supplierId: "sup-plx", price: 290, abcClass: "B", critical: false, materials: [{ materialId: "mat-pa6", qty: 6 }, { materialId: "mat-st", qty: 9 }], lastReviewed: null },
  // Battery storage BS-10
  { id: "p-2001", partNumber: "VM-2001", name: "LFP battery module 10 kWh", supplierId: "sup-bat", price: 2900, abcClass: "A", critical: true, materials: [{ materialId: "mat-lfp", qty: 32 }, { materialId: "mat-al", qty: 4 }], lastReviewed: "2026-04-18" },
  { id: "p-2010", partNumber: "VM-2010", name: "Hybrid inverter 10 kW", supplierId: "sup-inv", price: 1450, abcClass: "A", critical: false, materials: [{ materialId: "mat-igbt", qty: 4 }, { materialId: "mat-mcu", qty: 2 }, { materialId: "mat-cu", qty: 1.5 }], lastReviewed: "2026-04-18" },
  { id: "p-2020", partNumber: "VM-2020", name: "Battery management board", supplierId: "sup-pcb", price: 260, abcClass: "B", critical: false, materials: [{ materialId: "mat-mcu", qty: 4 }], lastReviewed: null },
  { id: "p-2030", partNumber: "VM-2030", name: "Enclosure aluminium, IP55", supplierId: "sup-alu", price: 380, abcClass: "B", critical: false, materials: [{ materialId: "mat-al", qty: 14 }], lastReviewed: null },
  { id: "p-2040", partNumber: "VM-2040", name: "DC cabling and busbars", supplierId: "sup-kwr", price: 140, abcClass: "C", critical: false, materials: [{ materialId: "mat-cu", qty: 3 }], lastReviewed: null },
  { id: "p-2050", partNumber: "VM-2050", name: "Front cover ABS", supplierId: "sup-plx", price: 45, abcClass: "C", critical: false, materials: [{ materialId: "mat-abs", qty: 2.2 }], lastReviewed: null },
];

// The long tail: many small C-parts that nobody reviews manually.
const tailNames: [string, number, string | null, number][] = [
  ["Hex bolt M8x25 A2 (pack of 50)", 14.5, "mat-ss", 0.9],
  ["Hex nut M8 A2 (pack of 100)", 9.8, "mat-ss", 0.6],
  ["Washer M8 (pack of 100)", 5.2, "mat-st", 0.5],
  ["Gasket EPDM DN40", 6.9, null, 0],
  ["Gasket EPDM DN25", 4.8, null, 0],
  ["Mounting bracket left", 18.4, "mat-gs", 1.6],
  ["Mounting bracket right", 18.4, "mat-gs", 1.6],
  ["Cable gland M20", 3.1, "mat-pa6", 0.02],
  ["Cable gland M25", 3.9, "mat-pa6", 0.03],
  ["Condensate tray", 26.0, "mat-gs", 2.1],
  ["Vibration damper set", 22.5, null, 0],
  ["Terminal block 12-pole", 11.2, "mat-cu", 0.08],
  ["Label set CE/type plate", 4.4, null, 0],
  ["Service valve 3/8\"", 24.0, "mat-cu", 0.25],
  ["Service valve 5/8\"", 31.0, "mat-cu", 0.38],
  ["Filter drier", 19.5, "mat-cu", 0.2],
  ["Sight glass", 16.0, "mat-cu", 0.15],
  ["Pressure switch HP", 28.0, null, 0],
  ["Pressure switch LP", 26.5, null, 0],
  ["Crankcase heater", 21.0, "mat-cu", 0.1],
  ["Contactor 25 A", 34.0, "mat-cu", 0.12],
  ["Circuit breaker C16", 17.5, null, 0],
  ["EMC filter", 44.0, "mat-cu", 0.3],
  ["DIN rail 35 mm (1 m)", 3.6, "mat-st", 0.3],
  ["Cable duct 40x60", 7.9, "mat-pvc", 0.4],
  ["Ferrite core set", 6.2, null, 0],
  ["Rubber grommet set", 3.3, null, 0],
  ["Hinge stainless", 12.0, "mat-ss", 0.2],
  ["Quarter-turn lock", 9.6, null, 0],
  ["Air filter mat", 8.8, null, 0],
  ["Fan guard grille", 27.0, "mat-st", 1.8],
  ["Thermal paste (syringe)", 5.5, null, 0],
  ["Heat sink extruded", 38.0, "mat-al", 1.4],
  ["Copper earthing strap", 7.4, "mat-cu", 0.12],
  ["Spring clamp set", 4.1, "mat-st", 0.1],
  ["Packaging crate", 42.0, null, 0],
  ["Pallet EUR (one-way)", 11.0, null, 0],
  ["Operating manual print", 3.8, null, 0],
  ["Drain hose 2 m", 6.0, "mat-pvc", 0.5],
  ["Wall bracket set", 64.0, "mat-gs", 5.5],
];
const tailSuppliers = ["sup-std", "sup-std", "sup-plx", "sup-sht", "sup-cbl", "sup-kwr"];

const tailParts: Omit<Part, "commodity">[] = tailNames.map(([name, price, mat, qty], i) => ({
  id: `p-3${String(i + 1).padStart(3, "0")}`,
  partNumber: `VM-3${String(i + 1).padStart(3, "0")}`,
  name,
  supplierId: tailSuppliers[i % tailSuppliers.length],
  price,
  abcClass: "C",
  critical: false,
  materials: mat ? [{ materialId: mat, qty }] : [],
  lastReviewed: null,
}));

const partCommodity: Record<string, string> = {
  "p-1001": "compressors", "p-1002": "compressors", "p-1010": "heat exchangers", "p-1020": "coils",
  "p-1030": "power electronics", "p-1040": "electronics", "p-1050": "fans", "p-1060": "sheet metal",
  "p-1070": "refrigerants", "p-1080": "valves", "p-1090": "copper components", "p-1100": "plastics",
  "p-1110": "cabling", "p-1120": "electronics", "p-1130": "sheet metal", "p-1140": "electronics",
  "p-1150": "plastics", "p-2001": "batteries", "p-2010": "power electronics", "p-2020": "electronics",
  "p-2030": "aluminium enclosures", "p-2040": "copper components", "p-2050": "plastics",
};

// New parts identified in the planned variants below: no supplier and no quote yet, only a
// target price from engineering. They appear on the "New parts" page for the pricing agent.
const newParts: Part[] = [
  { id: "p-4001", partNumber: "VM-4001", name: "Smart-grid gateway module (SG-Ready, Modbus)", commodity: "electronics", targetPrice: 145 },
  { id: "p-4002", partNumber: "VM-4002", name: "Wi-Fi/LTE connectivity board", commodity: "electronics", targetPrice: 62 },
  { id: "p-4003", partNumber: "VM-4003", name: "Acoustic fan shroud (silent mode)", commodity: "plastics", targetPrice: 38 },
  { id: "p-4004", partNumber: "VM-4004", name: "Hydraulic buffer tank 50 l", commodity: "sheet metal", targetPrice: 210 },
  { id: "p-4005", partNumber: "VM-4005", name: "Aerosol fire suppression unit", commodity: "safety components", targetPrice: 95 },
].map(({ targetPrice, ...p }) => ({
  ...p,
  supplierId: "",
  price: targetPrice,
  priceType: "target",
  status: "new",
  newPart: true,
  abcClass: "B",
  critical: false,
  materials: [],
  lastReviewed: null,
}));

export const parts: Part[] = [
  ...[...coreParts, ...tailParts].map((p) => ({ ...p, commodity: partCommodity[p.id] ?? "standard parts" })),
  ...newParts,
];

// quantities of the tail per unit (deterministic, 1-8)
const tailBom = (offset: number, count: number) =>
  tailParts.slice(offset, offset + count).map((p, i) => ({ partId: p.id, qty: ((i * 7 + offset) % 6) + 1 }));

const hxCommon = [
  { partId: "p-1010", qty: 1 },
  { partId: "p-1020", qty: 1 },
  { partId: "p-1030", qty: 1 },
  { partId: "p-1040", qty: 1 },
  { partId: "p-1050", qty: 1 },
  { partId: "p-1060", qty: 1 },
  { partId: "p-1070", qty: 1 },
  { partId: "p-1080", qty: 1 },
  { partId: "p-1090", qty: 1 },
  { partId: "p-1100", qty: 1 },
  { partId: "p-1110", qty: 1 },
  { partId: "p-1120", qty: 1 },
  { partId: "p-1130", qty: 1 },
  ...tailBom(0, 40),
];

export const variants: Variant[] = [
  { id: "v-hx-std", productId: "prd-hx12", name: "HX-12 Standard", salesPrice: 13900, annualUnits: 1000, labourCost: 980, overheadPct: 0.08, bom: [{ partId: "p-1001", qty: 1 }, ...hxCommon] },
  { id: "v-hx-plus", productId: "prd-hx12", name: "HX-12 Plus", salesPrice: 14900, annualUnits: 700, labourCost: 1020, overheadPct: 0.08, bom: [{ partId: "p-1001", qty: 1 }, ...hxCommon, { partId: "p-1140", qty: 1 }] },
  { id: "v-hx-pro", productId: "prd-hx12", name: "HX-12 Pro (16 kW)", salesPrice: 16900, annualUnits: 300, labourCost: 1150, overheadPct: 0.08, bom: [{ partId: "p-1002", qty: 1 }, ...hxCommon, { partId: "p-1140", qty: 1 }, { partId: "p-1150", qty: 1 }] },
  { id: "v-bs-home", productId: "prd-bs10", name: "BS-10 Home 10 kWh", salesPrice: 9200, annualUnits: 1200, labourCost: 420, overheadPct: 0.07, bom: [{ partId: "p-2001", qty: 1 }, { partId: "p-2010", qty: 1 }, { partId: "p-2020", qty: 1 }, { partId: "p-2030", qty: 1 }, { partId: "p-2040", qty: 1 }, { partId: "p-2050", qty: 1 }, ...tailBom(5, 18)] },
  { id: "v-bs-com", productId: "prd-bs10", name: "BS-10 Commercial 20 kWh", salesPrice: 14500, annualUnits: 400, labourCost: 560, overheadPct: 0.07, bom: [{ partId: "p-2001", qty: 2 }, { partId: "p-2010", qty: 1 }, { partId: "p-2020", qty: 1 }, { partId: "p-2030", qty: 1 }, { partId: "p-2040", qty: 2 }, { partId: "p-2050", qty: 1 }, ...tailBom(5, 18)] },
  // Planned variants (2027) with new parts that still need suppliers and quotes
  { id: "v-hx-smart", productId: "prd-hx12", name: "HX-12 Smart Grid (planned 2027)", status: "planned", salesPrice: 15900, annualUnits: 400, labourCost: 1040, overheadPct: 0.08, bom: [{ partId: "p-1001", qty: 1 }, ...hxCommon, { partId: "p-1140", qty: 1 }, { partId: "p-4001", qty: 1 }, { partId: "p-4002", qty: 1 }, { partId: "p-4003", qty: 1 }, { partId: "p-4004", qty: 1 }] },
  { id: "v-bs-xl", productId: "prd-bs10", name: "BS-10 Commercial 30 kWh (planned 2027)", status: "planned", salesPrice: 19900, annualUnits: 150, labourCost: 640, overheadPct: 0.07, bom: [{ partId: "p-2001", qty: 3 }, { partId: "p-2010", qty: 1 }, { partId: "p-2020", qty: 1 }, { partId: "p-2030", qty: 1 }, { partId: "p-2040", qty: 3 }, { partId: "p-2050", qty: 1 }, { partId: "p-4005", qty: 1 }, ...tailBom(5, 18)] },
];

export const products: Product[] = [
  { id: "prd-hx12", name: "Heat pump HX-12", description: "Air-to-water heat pump for commercial buildings, 12–16 kW", variantIds: ["v-hx-std", "v-hx-plus", "v-hx-pro", "v-hx-smart"] },
  { id: "prd-bs10", name: "Battery storage BS-10", description: "LFP home and commercial energy storage system", variantIds: ["v-bs-home", "v-bs-com", "v-bs-xl"] },
];

const daysAgo = (d: number, h = 9) => {
  const t = new Date("2026-11-20T00:00:00Z");
  t.setUTCDate(t.getUTCDate() - d);
  t.setUTCHours(h);
  return t.toISOString();
};

export const inbox: InboxMail[] = [
  {
    id: "mail-001",
    receivedAt: daysAgo(0, 8),
    from: "vertrieb@kupferwerk-rhein.example",
    fromName: "Kupferwerk Rhein GmbH",
    subject: "Price adjustment for copper components from 1 January 2027",
    body: `Dear valued customer,

due to the sustained rise of the LME copper price (+9 % over the last quarter) we are forced to adjust our prices for copper-based components effective 1 January 2027.

Affected positions in your frame agreement:
- VM-1090 Copper piping kit: +7.5 %
- VM-1020 Evaporator coil Cu/Al: +6.0 %
- VM-2040 DC cabling and busbars: +8.0 %

We regret this step and remain available for a discussion about volume commitments.

Kind regards
Jonas Weber
Key Account Management, Kupferwerk Rhein GmbH`,
    processed: false,
  },
  {
    id: "mail-002",
    receivedAt: daysAgo(1, 14),
    from: "key-account@electrodrive.example",
    fromName: "ElectroDrive Systems GmbH",
    subject: "Allocation notice: IGBT modules – price and lead time update",
    body: `Hello,

the market for IGBT power modules remains on allocation. Our supplier has announced a price increase of 11 % and lead times of up to 30 weeks.

For the inverter drive board VM-1030 this results in a price increase of 9 % from Q1 2027. Lead time will increase from 26 to 30 weeks.

Please confirm your forecast for 2027 so we can secure capacity.

Best regards
Sabine Krüger
ElectroDrive Systems`,
    processed: false,
  },
  {
    id: "mail-003",
    receivedAt: daysAgo(2, 7),
    from: "newsletter@commodity-weekly.example",
    fromName: "Commodity Weekly",
    subject: "Weekly market update: copper rallies, steel softens, aluminium firm",
    body: `COMMODITY WEEKLY – market summary

• Copper: +8.4 % month-on-month on supply disruptions in South America.
• Aluminium: +3 % on higher energy costs in European smelters.
• Hot-rolled steel coil: -2.5 % as demand from construction weakens.
• PA6 polyamide: flat.
• LFP cell prices continue to fall, -6 % quarter-on-quarter.

This newsletter is for information only.`,
    processed: false,
  },
  {
    id: "mail-004",
    receivedAt: daysAgo(3, 11),
    from: "events@hvac-expo.example",
    fromName: "HVAC Expo 2027",
    subject: "Your invitation: HVAC Expo 2027 early-bird tickets",
    body: `Join 40,000 professionals at HVAC Expo 2027! Early-bird tickets are available until 15 December. Visit our booth area for heat pump innovations.`,
    processed: false,
  },
];
