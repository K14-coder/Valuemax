import { test } from "node:test";
import assert from "node:assert/strict";
import { decrypt, encrypt, sign, verify } from "../src/lib/crypto";

test("signed cookies verify, and tampering or expiry is rejected", async () => {
  const t = await sign({ email: "a@b.com", exp: Date.now() + 60_000 }, "secret-1");
  assert.equal((await verify<{ email: string }>(t, "secret-1"))?.email, "a@b.com");
  assert.equal(await verify(t, "other-secret"), null);
  const [payload, sig] = t.split(".");
  const forged = Buffer.from(JSON.stringify({ email: "evil@x.com", exp: Date.now() + 60_000 })).toString("base64url");
  assert.equal(await verify(`${forged}.${sig}`, "secret-1"), null);
  assert.equal(await verify(`${payload}`, "secret-1"), null);
  const expired = await sign({ email: "a@b.com", exp: Date.now() - 1 }, "secret-1");
  assert.equal(await verify(expired, "secret-1"), null);
});

test("token encryption round-trips and needs the right secret", async () => {
  const c = await encrypt("refresh-token-value", "secret-1");
  assert.notEqual(c, "refresh-token-value");
  assert.equal(await decrypt(c, "secret-1"), "refresh-token-value");
  await assert.rejects(decrypt(c, "secret-2"));
});

test("sign-in turns on only with Microsoft config and an allowlist", async () => {
  const keys = ["MS_CLIENT_ID", "MS_CLIENT_SECRET", "AUTH_ALLOWED_EMAILS"] as const;
  const saved = keys.map((k) => process.env[k]);
  const { authEnabled, isAllowed, createSession, readSession } = await import("../src/lib/auth");
  try {
    for (const k of keys) delete process.env[k];
    assert.equal(authEnabled(), false);
    process.env.MS_CLIENT_ID = "id";
    process.env.MS_CLIENT_SECRET = "s3cret";
    assert.equal(authEnabled(), false);
    process.env.AUTH_ALLOWED_EMAILS = "Team@Example.com, other@example.com";
    assert.equal(authEnabled(), true);
    assert.equal(isAllowed("team@example.com"), true);
    assert.equal(isAllowed("stranger@example.com"), false);
    const cookie = await createSession("team@example.com", "Team");
    assert.equal((await readSession(cookie))?.email, "team@example.com");
    // removing someone from the list signs them out
    process.env.AUTH_ALLOWED_EMAILS = "other@example.com";
    assert.equal(await readSession(cookie), null);
  } finally {
    keys.forEach((k, i) => (saved[i] === undefined ? delete process.env[k] : (process.env[k] = saved[i])));
  }
});
