import "server-only";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { appSecret } from "./auth";
import { b64url, decrypt, encrypt, randomToken, sha256 } from "./crypto";
import { kv, nowIso } from "./store";

// Connection to the real valuemize MCP server (OAuth 2.1 authorization code flow with PKCE).
// A team member connects once with their valuemize account ("Connect valuemize" on the
// dashboard); the refresh token is stored encrypted and every agent run uses it from then on.
//
//   VALUEMIZE_MCP_URL        the MCP endpoint (default: the ETH sandbox)
//   VALUEMIZE_CLIENT_ID      optional: an OAuth client created by hand in valuemize
//   VALUEMIZE_CLIENT_SECRET  its secret, if it has one (Vercel only, never in the repo)
//
// Without VALUEMIZE_CLIENT_ID the app registers itself with valuemize (OAuth dynamic client
// registration) as a public client that uses PKCE, once per redirect URI, and keeps the client ID.
// Redirect URI: <app URL>/api/valuemize/callback

export const VALUEMIZE_MCP_URL = (process.env.VALUEMIZE_MCP_URL || "https://eth-sandbox.valuemize.io/api/mcp").trim();
const SCOPES = "mcp:read mcp:write";
const KEY = "valuemize-oauth";
const STATE_PREFIX = "valuemize-oauth-state:";

const REG_PREFIX = "valuemize-client:";
const envClientId = () => process.env.VALUEMIZE_CLIENT_ID?.trim() || "";
const envClientSecret = () => process.env.VALUEMIZE_CLIENT_SECRET?.trim() || "";

/** valuemize can be connected (with a configured client, or by registering one). */
export const valuemizeConfigured = () => Boolean(VALUEMIZE_MCP_URL);

type ServerMeta = {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint?: string;
  revocation_endpoint?: string;
};
type OAuthClient = { clientId: string; clientSecret: string };
let metaCache: ServerMeta | null = null;

async function serverMeta(): Promise<ServerMeta> {
  if (metaCache) return metaCache;
  const origin = new URL(VALUEMIZE_MCP_URL).origin;
  const r = await fetch(`${origin}/.well-known/oauth-authorization-server`, { cache: "no-store" });
  if (!r.ok) throw new Error(`valuemize did not return its OAuth settings (HTTP ${r.status}).`);
  metaCache = (await r.json()) as ServerMeta;
  return metaCache;
}

type Registered = { clientId: string; redirectUri: string; registeredAt: string };

/** The OAuth client for this redirect URI: the configured one, a registered one, or a new registration. */
async function clientFor(redirectUri: string): Promise<OAuthClient> {
  if (envClientId()) return { clientId: envClientId(), clientSecret: envClientSecret() };
  const known = await kv.get<Registered>(REG_PREFIX + redirectUri);
  if (known) return { clientId: known.clientId, clientSecret: "" };
  const meta = await serverMeta();
  if (!meta.registration_endpoint) throw new Error("valuemize does not let apps register themselves: set VALUEMIZE_CLIENT_ID.");
  const r = await fetch(meta.registration_endpoint, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      client_name: "Valuemize Agent Studio",
      redirect_uris: [redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      scope: SCOPES,
    }),
    cache: "no-store",
  });
  const data = (await r.json().catch(() => ({}))) as { client_id?: string; error?: string; error_description?: string };
  if (!r.ok || !data.client_id)
    throw new Error(
      `valuemize refused to register the app (${data.error_description || data.error || `HTTP ${r.status}`}). ` +
        `Create a manual OAuth client in valuemize (Access Management → AI apps) with the redirect URL ${redirectUri}, ` +
        "then set VALUEMIZE_CLIENT_ID and VALUEMIZE_CLIENT_SECRET.",
    );
  await kv.set(REG_PREFIX + redirectUri, { clientId: data.client_id, redirectUri, registeredAt: nowIso() } satisfies Registered);
  return { clientId: data.client_id, clientSecret: "" };
}

type Stored = {
  accessToken: string; // encrypted
  refreshToken: string | null; // encrypted
  expiresAt: number;
  scope: string;
  connectedAt: string;
  connectedBy: string;
  lastError?: string | null;
  clientId: string; // the client the tokens belong to (needed to refresh them)
};

type PendingState = { verifier: string; redirectUri: string; connectedBy: string; next: string; exp: number; clientId: string };

type TokenResponse = { access_token: string; refresh_token?: string; expires_in?: number; scope?: string; token_type?: string };

const s256 = async (verifier: string) => b64url(await sha256(verifier));

/** Step 1: the URL that sends the team member to valuemize's sign-in and consent page. */
export async function startConnect(redirectUri: string, connectedBy: string, next = "/") {
  const meta = await serverMeta();
  const client = await clientFor(redirectUri);
  const state = randomToken(16);
  const verifier = randomToken(48);
  await kv.set(STATE_PREFIX + state, { verifier, redirectUri, connectedBy, next, exp: Date.now() + 600_000, clientId: client.clientId } satisfies PendingState);
  const url = new URL(meta.authorization_endpoint);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: client.clientId,
    redirect_uri: redirectUri,
    scope: SCOPES,
    state,
    code_challenge: await s256(verifier),
    code_challenge_method: "S256",
    resource: VALUEMIZE_MCP_URL,
  }).toString();
  return url.toString();
}

async function tokenRequest(params: Record<string, string>, clientId: string): Promise<TokenResponse> {
  const meta = await serverMeta();
  const body = new URLSearchParams({ ...params, client_id: clientId, resource: VALUEMIZE_MCP_URL });
  // a hand-made client may have a secret; a registered public client relies on PKCE
  if (envClientSecret() && clientId === envClientId()) body.set("client_secret", envClientSecret());
  const r = await fetch(meta.token_endpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body,
    cache: "no-store",
  });
  const data = (await r.json().catch(() => ({}))) as TokenResponse & { error?: string; error_description?: string };
  if (!r.ok || !data.access_token)
    throw new Error(`valuemize refused the token request: ${data.error_description || data.error || `HTTP ${r.status}`}`);
  return data;
}

async function save(t: TokenResponse, connectedBy: string, clientId: string, previous?: Stored) {
  const secret = appSecret();
  const stored: Stored = {
    accessToken: await encrypt(t.access_token, secret),
    // valuemize may rotate refresh tokens; keep the newest one
    refreshToken: t.refresh_token ? await encrypt(t.refresh_token, secret) : (previous?.refreshToken ?? null),
    expiresAt: Date.now() + Math.max(60, (t.expires_in ?? 3600) - 120) * 1000,
    scope: t.scope ?? previous?.scope ?? SCOPES,
    connectedAt: previous?.connectedAt ?? nowIso(),
    connectedBy,
    lastError: null,
    clientId,
  };
  await kv.set(KEY, stored);
  return stored;
}

/** Step 2 (callback): exchange the code for tokens. Returns where to send the browser next. */
export async function finishConnect(code: string, state: string, iss: string | null): Promise<string> {
  const pending = await kv.get<PendingState>(STATE_PREFIX + state);
  await kv.del(STATE_PREFIX + state);
  if (!pending || pending.exp < Date.now()) throw new Error("The sign-in link expired or was already used. Click Connect valuemize again.");
  const meta = await serverMeta();
  if (iss && iss !== meta.issuer) throw new Error("The sign-in answer did not come from valuemize.");
  const t = await tokenRequest(
    { grant_type: "authorization_code", code, redirect_uri: pending.redirectUri, code_verifier: pending.verifier },
    pending.clientId,
  );
  await save(t, pending.connectedBy, pending.clientId);
  return pending.next;
}

export async function disconnectValuemize() {
  await kv.del(KEY);
}

export type ValuemizeStatus =
  | { configured: false; connected: false }
  | { configured: true; connected: false }
  | { configured: true; connected: true; connectedAt: string; connectedBy: string; server: string; lastError: string | null };

export async function valuemizeStatus(): Promise<ValuemizeStatus> {
  if (!valuemizeConfigured()) return { configured: false, connected: false };
  const s = await kv.get<Stored>(KEY);
  if (!s) return { configured: true, connected: false };
  return { configured: true, connected: true, connectedAt: s.connectedAt, connectedBy: s.connectedBy, server: new URL(VALUEMIZE_MCP_URL).host, lastError: s.lastError ?? null };
}

export const valuemizeConnected = async () => (await valuemizeStatus()).connected;

let refreshing: Promise<string> | null = null;

/** A valid access token, refreshed when it has expired. */
async function accessToken(force = false): Promise<string> {
  const s = await kv.get<Stored>(KEY);
  if (!s) throw new Error("valuemize is not connected.");
  const secret = appSecret();
  if (!force && s.expiresAt > Date.now()) return decrypt(s.accessToken, secret);
  if (!s.refreshToken) throw new Error("The valuemize sign-in expired. Connect valuemize again.");
  // one refresh at a time per instance, so a rotated refresh token is not used twice
  refreshing ??= (async () => {
    try {
      const t = await tokenRequest({ grant_type: "refresh_token", refresh_token: await decrypt(s.refreshToken!, secret) }, s.clientId);
      await save(t, s.connectedBy, s.clientId, s);
      return t.access_token;
    } catch (e) {
      await kv.set(KEY, { ...s, lastError: e instanceof Error ? e.message : String(e) } satisfies Stored);
      throw e;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

/** Run `fn` with a connected MCP client; the connection is closed afterwards. */
export async function withValuemize<T>(fn: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ name: "valuemize-agent-studio", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(VALUEMIZE_MCP_URL), {
    authProvider: {
      token: () => accessToken(),
      onUnauthorized: async () => {
        await accessToken(true);
      },
    },
  });
  await client.connect(transport);
  try {
    return await fn(client);
  } finally {
    await client.close().catch(() => {});
  }
}

/** Call one valuemize tool and return its result as data (structured content, else parsed JSON text). */
export async function callValuemize<T = unknown>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  return withValuemize(async (client) => {
    const r = (await client.callTool({ name, arguments: args })) as {
      isError?: boolean;
      structuredContent?: unknown;
      content?: { type: string; text?: string }[];
    };
    const text = (r.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("\n");
    if (r.isError) throw new Error(`valuemize ${name}: ${text || "tool error"}`);
    if (r.structuredContent !== undefined) return r.structuredContent as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      return text as T;
    }
  });
}

export async function listValuemizeTools() {
  return withValuemize(async (client) => (await client.listTools()).tools);
}
