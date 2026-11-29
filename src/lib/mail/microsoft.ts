import "server-only";
import { msConfig } from "../auth";
import { b64url, fromB64url, sha256 } from "../crypto";

// Microsoft identity platform (OAuth 2.0 authorization code + PKCE) and Microsoft Graph mail.
// Outlook.com no longer accepts passwords from apps, so the mailbox owner grants access once
// on Microsoft's own sign-in page and we keep a refresh token.

export const LOGIN_SCOPES = "openid profile email";
export const MAILBOX_SCOPES = "openid profile email offline_access User.Read Mail.ReadWrite Mail.Send";
const GRAPH = "https://graph.microsoft.com/v1.0";

function cfg() {
  const c = msConfig();
  if (!c) throw new Error("Microsoft sign-in is not configured (MS_CLIENT_ID / MS_CLIENT_SECRET).");
  return c;
}

export async function pkceChallenge(verifier: string) {
  return b64url(await sha256(verifier));
}

export async function authorizeUrl(opts: {
  redirectUri: string;
  scopes: string;
  state: string;
  verifier: string;
  selectAccount: boolean;
  loginHint?: string;
}) {
  const c = cfg();
  const u = new URL(`https://login.microsoftonline.com/${c.tenant}/oauth2/v2.0/authorize`);
  u.search = new URLSearchParams({
    client_id: c.clientId,
    response_type: "code",
    redirect_uri: opts.redirectUri,
    response_mode: "query",
    scope: opts.scopes,
    state: opts.state,
    code_challenge: await pkceChallenge(opts.verifier),
    code_challenge_method: "S256",
    ...(opts.selectAccount ? { prompt: "select_account" } : {}),
    ...(opts.loginHint ? { login_hint: opts.loginHint } : {}),
  }).toString();
  return u.toString();
}

export type TokenResponse = {
  access_token: string;
  refresh_token?: string;
  id_token?: string;
  expires_in: number;
  scope: string;
};

async function tokenRequest(params: Record<string, string>): Promise<TokenResponse> {
  const c = cfg();
  const res = await fetch(`https://login.microsoftonline.com/${c.tenant}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, ...params }),
    cache: "no-store",
  });
  const json = (await res.json()) as TokenResponse & { error?: string; error_description?: string };
  if (!res.ok || json.error) throw new Error(`Microsoft token request failed: ${json.error_description ?? json.error ?? res.status}`);
  return json;
}

export function exchangeCode(code: string, redirectUri: string, verifier: string, scopes: string) {
  return tokenRequest({ grant_type: "authorization_code", code, redirect_uri: redirectUri, code_verifier: verifier, scope: scopes });
}

export function refreshTokens(refreshToken: string) {
  return tokenRequest({ grant_type: "refresh_token", refresh_token: refreshToken, scope: MAILBOX_SCOPES });
}

/** Claims of an ID token received directly from the token endpoint over TLS (no signature check needed for the code flow). */
export function idTokenClaims(idToken: string | undefined): { email: string; name: string } | null {
  if (!idToken) return null;
  try {
    const c = JSON.parse(new TextDecoder().decode(fromB64url(idToken.split(".")[1]))) as Record<string, string>;
    const email = (c.preferred_username || c.email || "").toLowerCase();
    return email ? { email, name: c.name || email } : null;
  } catch {
    return null;
  }
}

async function graph<T>(accessToken: string, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${GRAPH}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json", ...init.headers },
    cache: "no-store",
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
    throw new Error(`Microsoft Graph ${res.status}: ${body?.error?.message ?? body?.error?.code ?? res.statusText}`);
  }
  return (res.status === 202 || res.status === 204 ? null : await res.json()) as T;
}

export async function getMe(accessToken: string) {
  const me = await graph<{ mail: string | null; userPrincipalName: string; displayName: string }>(
    accessToken,
    "/me?$select=mail,userPrincipalName,displayName",
  );
  return { email: (me.mail || me.userPrincipalName).toLowerCase(), name: me.displayName };
}

export type GraphMessage = {
  id: string;
  subject: string | null;
  receivedDateTime: string;
  conversationId: string;
  internetMessageId: string;
  from?: { emailAddress: { address: string; name: string } };
  body: { contentType: string; content: string };
};

export async function listInbox(accessToken: string, sinceIso: string, top = 50) {
  const q = new URLSearchParams({
    $top: String(top),
    $orderby: "receivedDateTime desc",
    $filter: `receivedDateTime ge ${sinceIso}`,
    $select: "id,subject,receivedDateTime,conversationId,internetMessageId,from,body",
  });
  const r = await graph<{ value: GraphMessage[] }>(accessToken, `/me/mailFolders/inbox/messages?${q}`, {
    headers: { Prefer: 'outlook.body-content-type="text"' },
  });
  return r.value;
}

/** Create the message as a draft (to learn its conversation id), then send it. */
export async function sendMail(accessToken: string, m: { to: string; toName: string; subject: string; body: string }) {
  const draft = await graph<{ id: string; conversationId: string; internetMessageId: string }>(accessToken, "/me/messages", {
    method: "POST",
    body: JSON.stringify({
      subject: m.subject,
      body: { contentType: "Text", content: m.body },
      toRecipients: [{ emailAddress: { address: m.to, name: m.toName } }],
    }),
  });
  await graph(accessToken, `/me/messages/${encodeURIComponent(draft.id)}/send`, { method: "POST" });
  return { conversationId: draft.conversationId, internetMessageId: draft.internetMessageId };
}
