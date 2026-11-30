import "server-only";
import { Redis } from "@upstash/redis";
import { createClient } from "redis";
import * as seed from "./seed";
import type {
  AgentRun,
  CostChange,
  InboxMail,
  Material,
  Notification,
  OutboxMail,
  Part,
  Product,
  Recommendation,
  Supplier,
  Variant,
} from "./types";

// A tiny document store, one Redis hash per collection. Backends, in order:
// - REDIS_URL: any Redis over TCP (e.g. the "Redis" Vercel Marketplace integration),
// - KV_REST_API_* / UPSTASH_REDIS_REST_*: Upstash over REST,
// - otherwise process memory (resets on restart, not shared between instances).

/** A supplier quote for one part, recorded from a mail ("New Supplier Quotes"). */
export type Offer = {
  id: string;
  createdAt: string;
  partId: string;
  supplierId: string | null;
  supplierName: string;
  unitPrice: number;
  leadTimeWeeks: number | null;
  mailId: string;
  enquiryId?: string | null; // the RFQ / enquiry this quote answers
  // missing = pending (quotes recorded before the sync feature)
  status?: "pending" | "synced" | "dismissed" | "superseded";
  syncedAt?: string | null;
};

type Collections = {
  materials: Material;
  parts: Part;
  suppliers: Supplier;
  products: Product;
  variants: Variant;
  costChanges: CostChange;
  inbox: InboxMail;
  outbox: OutboxMail;
  runs: AgentRun;
  recommendations: Recommendation;
  offers: Offer;
  notifications: Notification;
};
export type CollectionName = keyof Collections;

const SEED_VERSION = "3";
// Bumped when seed rows are added. Adds only what is missing and keeps all existing data
// (runs, mail, quotes), unlike a SEED_VERSION bump, which resets everything.
const ADDITIONS_VERSION = "1";
const PREFIX = "valuemax:";

interface Backend {
  getAll(col: string): Promise<Record<string, unknown>>;
  get(col: string, id: string): Promise<unknown | null>;
  put(col: string, entries: Record<string, unknown>): Promise<void>;
  del(col: string, id: string): Promise<void>;
  clear(cols: string[]): Promise<void>;
  getMeta(key: string): Promise<string | null>;
  setMeta(key: string, value: string): Promise<void>;
  delMeta(key: string): Promise<void>;
  /** Atomic integer increment; returns the new value. The key expires after ttlSeconds. */
  incrMeta(key: string, by: number, ttlSeconds: number): Promise<number>;
}

function redisFromEnv(): Redis | null {
  const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  return new Redis({ url, token });
}

class RedisBackend implements Backend {
  constructor(private r: Redis) {}
  async getAll(col: string) {
    return ((await this.r.hgetall(PREFIX + col)) ?? {}) as Record<string, unknown>;
  }
  async get(col: string, id: string) {
    return (await this.r.hget(PREFIX + col, id)) ?? null;
  }
  async put(col: string, entries: Record<string, unknown>) {
    if (Object.keys(entries).length) await this.r.hset(PREFIX + col, entries);
  }
  async del(col: string, id: string) {
    await this.r.hdel(PREFIX + col, id);
  }
  async clear(cols: string[]) {
    if (cols.length) await this.r.del(...cols.map((c) => PREFIX + c));
  }
  async getMeta(key: string) {
    // the Upstash client JSON-parses values on read ("3" comes back as 3), so normalise to a string
    const v = await this.r.get(PREFIX + "meta:" + key);
    return v == null ? null : typeof v === "string" ? v : JSON.stringify(v);
  }
  async setMeta(key: string, value: string) {
    await this.r.set(PREFIX + "meta:" + key, value);
  }
  async delMeta(key: string) {
    await this.r.del(PREFIX + "meta:" + key);
  }
  async incrMeta(key: string, by: number, ttlSeconds: number) {
    const v = await this.r.incrby(PREFIX + "meta:" + key, by);
    await this.r.expire(PREFIX + "meta:" + key, ttlSeconds);
    return v;
  }
}

type TcpClient = ReturnType<typeof createClient>;
const gTcp = globalThis as unknown as { __valuemaxTcp?: Promise<TcpClient> };

class TcpRedisBackend implements Backend {
  constructor(private url: string) {}
  // One connection per server instance, reused across requests.
  private client() {
    gTcp.__valuemaxTcp ??= (async () => {
      const c = createClient({ url: this.url, socket: { connectTimeout: 5000 } });
      c.on("error", (e) => console.error("[agent-studio] redis error", e));
      await c.connect();
      return c;
    })().catch((e) => {
      gTcp.__valuemaxTcp = undefined;
      throw e;
    });
    return gTcp.__valuemaxTcp;
  }
  async getAll(col: string) {
    const raw = await (await this.client()).hGetAll(PREFIX + col);
    return Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, JSON.parse(v)]));
  }
  async get(col: string, id: string) {
    const v = await (await this.client()).hGet(PREFIX + col, id);
    return v == null ? null : JSON.parse(v);
  }
  async put(col: string, entries: Record<string, unknown>) {
    const flat = Object.fromEntries(Object.entries(entries).map(([k, v]) => [k, JSON.stringify(v)]));
    if (Object.keys(flat).length) await (await this.client()).hSet(PREFIX + col, flat);
  }
  async del(col: string, id: string) {
    await (await this.client()).hDel(PREFIX + col, id);
  }
  async clear(cols: string[]) {
    if (cols.length) await (await this.client()).del(cols.map((c) => PREFIX + c));
  }
  async getMeta(key: string) {
    return (await (await this.client()).get(PREFIX + "meta:" + key)) ?? null;
  }
  async setMeta(key: string, value: string) {
    await (await this.client()).set(PREFIX + "meta:" + key, value);
  }
  async delMeta(key: string) {
    await (await this.client()).del(PREFIX + "meta:" + key);
  }
  async incrMeta(key: string, by: number, ttlSeconds: number) {
    const c = await this.client();
    const v = await c.incrBy(PREFIX + "meta:" + key, by);
    await c.expire(PREFIX + "meta:" + key, ttlSeconds);
    return v;
  }
}

type MemState = { data: Map<string, Map<string, unknown>>; meta: Map<string, string> };
const g = globalThis as unknown as { __valuemaxMem?: MemState };

class MemoryBackend implements Backend {
  private s: MemState;
  constructor() {
    g.__valuemaxMem ??= { data: new Map(), meta: new Map() };
    this.s = g.__valuemaxMem;
  }
  private col(c: string) {
    let m = this.s.data.get(c);
    if (!m) this.s.data.set(c, (m = new Map()));
    return m;
  }
  async getAll(col: string) {
    return Object.fromEntries(structuredClone([...this.col(col).entries()]));
  }
  async get(col: string, id: string) {
    const v = this.col(col).get(id);
    return v === undefined ? null : structuredClone(v);
  }
  async put(col: string, entries: Record<string, unknown>) {
    for (const [k, v] of Object.entries(entries)) this.col(col).set(k, structuredClone(v));
  }
  async del(col: string, id: string) {
    this.col(col).delete(id);
  }
  async clear(cols: string[]) {
    for (const c of cols) this.s.data.delete(c);
  }
  async getMeta(key: string) {
    return this.s.meta.get(key) ?? null;
  }
  async setMeta(key: string, value: string) {
    this.s.meta.set(key, value);
  }
  async delMeta(key: string) {
    this.s.meta.delete(key);
  }
  async incrMeta(key: string, by: number) {
    const v = Number(this.s.meta.get(key) ?? 0) + by;
    this.s.meta.set(key, String(v));
    return v;
  }
}

// Ignore placeholders such as "database_provisioning_in_progress".
const redisUrl = /^rediss?:\/\//.test(process.env.REDIS_URL ?? "") ? process.env.REDIS_URL! : null;
const upstash = redisUrl ? null : redisFromEnv();
const backend: Backend = redisUrl
  ? new TcpRedisBackend(redisUrl)
  : upstash
    ? new RedisBackend(upstash)
    : new MemoryBackend();
export const storageKind: "redis" | "memory" = redisUrl || upstash ? "redis" : "memory";

const ALL: CollectionName[] = [
  "materials", "parts", "suppliers", "products", "variants", "costChanges",
  "inbox", "outbox", "runs", "recommendations", "offers", "notifications",
];

let seeding: Promise<void> | null = null;

async function writeSeed() {
  await backend.clear(ALL);
  const byId = <T extends { id: string }>(xs: T[]) => Object.fromEntries(xs.map((x) => [x.id, x]));
  await backend.put("materials", byId(seed.materials));
  await backend.put("parts", byId(seed.parts));
  await backend.put("suppliers", byId(seed.suppliers));
  await backend.put("products", byId(seed.products));
  await backend.put("variants", byId(seed.variants));
  await backend.put("inbox", byId(seed.inbox));
  await backend.setMeta("seed", SEED_VERSION);
  await backend.setMeta("additions", ADDITIONS_VERSION);
}

async function addMissingSeedRows() {
  for (const [col, rows] of [
    ["materials", seed.materials],
    ["suppliers", seed.suppliers],
    ["parts", seed.parts],
    ["variants", seed.variants],
  ] as const) {
    const have = await backend.getAll(col);
    const missing = Object.fromEntries(rows.filter((r) => !(r.id in have)).map((r) => [r.id, r]));
    await backend.put(col, missing);
  }
  const products = (await backend.getAll("products")) as Record<string, Product>;
  const merged: Record<string, Product> = {};
  for (const p of seed.products) {
    const cur = products[p.id];
    if (!cur) merged[p.id] = p;
    else if (p.variantIds.some((v) => !cur.variantIds.includes(v)))
      merged[p.id] = { ...cur, variantIds: [...cur.variantIds, ...p.variantIds.filter((v) => !cur.variantIds.includes(v))] };
  }
  await backend.put("products", merged);
  await backend.setMeta("additions", ADDITIONS_VERSION);
}

async function ensureSeeded() {
  if (seeding) return seeding;
  seeding = (async () => {
    if ((await backend.getMeta("seed")) !== SEED_VERSION) await writeSeed();
    else if ((await backend.getMeta("additions")) !== ADDITIONS_VERSION) await addMissingSeedRows();
  })();
  try {
    await seeding;
  } catch (e) {
    seeding = null;
    throw e;
  }
}

export async function resetDemoData() {
  await writeSeed();
  seeding = Promise.resolve();
}

export const db = {
  async all<C extends CollectionName>(col: C): Promise<Collections[C][]> {
    await ensureSeeded();
    return Object.values(await backend.getAll(col)) as Collections[C][];
  },
  async get<C extends CollectionName>(col: C, id: string): Promise<Collections[C] | null> {
    await ensureSeeded();
    return (await backend.get(col, id)) as Collections[C] | null;
  },
  async put<C extends CollectionName>(col: C, ...items: Collections[C][]): Promise<void> {
    await ensureSeeded();
    await backend.put(col, Object.fromEntries(items.map((i) => [(i as { id: string }).id, i])));
  },
  async del(col: CollectionName, id: string) {
    await ensureSeeded();
    await backend.del(col, id);
  },
};

/** Settings that survive "Reset demo data" (e.g. the mailbox connection). Values are JSON. */
export const kv = {
  async get<T>(key: string): Promise<T | null> {
    const v = await backend.getMeta("kv:" + key);
    return v == null ? null : ((JSON.parse(v) as { v: T }).v ?? null);
  },
  async set(key: string, value: unknown) {
    // wrapped in an object so every backend round-trips it the same way
    await backend.setMeta("kv:" + key, JSON.stringify({ v: value }));
  },
  async del(key: string) {
    await backend.delMeta("kv:" + key);
  },
};

/** Integer counters (e.g. daily Claude spend). Also survive "Reset demo data". */
export const counter = {
  async get(key: string): Promise<number> {
    return Number((await backend.getMeta("n:" + key)) ?? 0) || 0;
  },
  async incr(key: string, by: number, ttlSeconds: number): Promise<number> {
    return backend.incrMeta("n:" + key, Math.round(by), ttlSeconds);
  },
};

export function newId(prefix: string) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export const nowIso = () => new Date().toISOString();
