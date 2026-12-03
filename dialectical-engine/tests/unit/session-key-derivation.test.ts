import { createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { createEmailBlindIndex } from "../../packages/crypto/src/index.js";
import {
  AUTH_POLICY_REGISTER_ROWS,
  authPolicyFromRegisterRows
} from "../../packages/register/src/auth-policy.js";
import {
  MFA_POLICY_REGISTER_ROW,
  mfaPolicyFromValue
} from "../../packages/register/src/mfa-policy.js";
import {
  SESSION_POLICY_REGISTER_ROW,
  sessionPolicyFromValue
} from "../../packages/register/src/session-policy.js";
import { SessionService } from "../../apps/api/src/sessions.js";

const authPolicy = authPolicyFromRegisterRows(AUTH_POLICY_REGISTER_ROWS);
const mfaPolicy = mfaPolicyFromValue(MFA_POLICY_REGISTER_ROW.value);
const sessionPolicy = sessionPolicyFromValue(
  SESSION_POLICY_REGISTER_ROW.value,
  SESSION_POLICY_REGISTER_ROW.sourceRef
);

const SESSION_TOKEN = "s".repeat(43);
const USER_AGENT = "Mozilla/5.0 (X11; Linux x86_64) DebateAI/1.0";
const source = Object.freeze({
  ip: "203.0.113.9", userAgent: USER_AGENT, requestId: "req-l2-f5"
});

/**
 * The binding hash the sign-in and confirmation ceremonies tie their two steps
 * with, as the service derives it for a browser line (the consumer producer
 * hands it to those ceremonies).
 */
async function bindingHashFor(keys: Readonly<{
  blindIndexKey: Uint8Array;
  bindingKey?: Uint8Array;
}>): Promise<string> {
  const service = await SessionService.create({
    repository: {} as never,
    riskSignals: { recordForSession: async () => undefined } as never,
    onRiskSignalFailure: () => undefined,
    dekStore: { load: async () => Buffer.alloc(32) } as never,
    argon2: {} as never,
    authPolicy,
    mfaPolicy,
    sessionPolicy,
    blindIndexKey: keys.blindIndexKey,
    ...(keys.bindingKey === undefined ? {} : { bindingKey: keys.bindingKey }),
    dummyPasswordHash: `$argon2id$v=19$m=65536,t=3,p=1$${"A".repeat(22)}$${"A".repeat(43)}`
  });
  return service.consumerProducer().bindingHash(source);
}

describe("S5 session key derivation (L2-F5)", () => {
  it("derives the session binding key from the blind-index key instead of reusing it", async () => {
    // L2-F5: the user-agent binding HMAC and the login rate key were keyed with
    // the raw email blind-index key, so one 32-byte secret served three
    // purposes and none of them could be rotated without invalidating the
    // others.
    const blindIndexKey = Buffer.alloc(32, 0x51);
    const bindingHash = await bindingHashFor({ blindIndexKey });

    const reused = `sha256:${createHmac("sha256", blindIndexKey)
      .update("debateai:session-user-agent:v1\0", "utf8")
      .update(USER_AGENT, "utf8").digest("hex")}`;
    expect(bindingHash).not.toBe(reused);

    const derived = createHmac("sha256", blindIndexKey)
      .update("debateai:kdf:session-binding:v1", "utf8").digest();
    expect(bindingHash).toBe(`sha256:${createHmac("sha256", derived)
      .update("debateai:session-user-agent:v1\0", "utf8")
      .update(USER_AGENT, "utf8").digest("hex")}`);

    // A different KDF label must give a different key, so the login rate key
    // cannot collide with the binding key.
    const loginRate = createHmac("sha256", blindIndexKey)
      .update("debateai:kdf:login-rate:v1", "utf8").digest();
    expect(loginRate.equals(derived)).toBe(false);
  });

  it("keeps the binding hash bound to its root key and leaves the blind index untouched", async () => {
    const first = Buffer.alloc(32, 0x51);
    const second = Buffer.alloc(32, 0x52);
    expect(await bindingHashFor({ blindIndexKey: first }))
      .not.toBe(await bindingHashFor({ blindIndexKey: second }));

    // An explicitly provisioned binding key stays the root of the derivation,
    // so a deployment that already separates the secret keeps working.
    expect(await bindingHashFor({ blindIndexKey: first, bindingKey: second }))
      .toBe(await bindingHashFor({ blindIndexKey: second }));

    // The email blind index itself must NOT move: rotating it is a separate,
    // migration-bearing decision and this change is not one.
    const email = "person@example.test";
    expect(createEmailBlindIndex(first, email).toString("hex"))
      .toBe(createEmailBlindIndex(Buffer.alloc(32, 0x51), email).toString("hex"));
    expect(createEmailBlindIndex(first, email).toString("hex"))
      .not.toBe(createEmailBlindIndex(second, email).toString("hex"));
  });

  it("keys the login rate limiter from its own purpose label", async () => {
    // The rate key never leaves the process, so the source is the evidence: it
    // must not be keyed with the raw blind-index key any more.
    const sessions = await readFile(
      new URL("../../apps/api/src/sessions.ts", import.meta.url), "utf8"
    );
    expect(sessions).toContain("debateai:kdf:session-binding:v1");
    expect(sessions).toContain("debateai:kdf:login-rate:v1");
    // The two ruled HMAC domains are kept.
    expect(sessions).toContain("debateai:session-user-agent:v1\\0");
    expect(sessions).toContain("debateai:login-rate-key:v1\\0");
    expect(sessions).not.toMatch(/createHmac\("sha256", this\.dependencies\.bindingKey\)/);
  });
});

describe("A session survives a change of its browser line (0203)", () => {
  it("looks a signed-in request's session up by its token alone, whatever the browser line says", async () => {
    const seen: Record<string, unknown>[] = [];
    const record = Object.freeze({
      sessionId: "00000000-0000-4000-8000-000000000203", userId: "00000000-0000-4000-8000-000000000001",
      ownerRef: "00000000-0000-4000-8000-000000000002", csrfTokenHash: `sha256:${"c".repeat(64)}`
    });
    const repository = {
      authenticateSession: async (input: Record<string, unknown>) => { seen.push(input); return record; },
      authenticateAccountErasureStatusSession: async (input: Record<string, unknown>) => { seen.push(input); return record; }
    };
    const service = await SessionService.create({
      repository: repository as never,
      riskSignals: { recordForSession: async () => undefined } as never,
      onRiskSignalFailure: () => undefined,
      dekStore: { load: async () => Buffer.alloc(32) } as never,
      argon2: {} as never,
      authPolicy,
      mfaPolicy,
      sessionPolicy,
      blindIndexKey: Buffer.alloc(32, 0x51),
      dummyPasswordHash: `$argon2id$v=19$m=65536,t=3,p=1$${"A".repeat(22)}$${"A".repeat(43)}`
    });
    const desktop = { ...source, userAgent: "Mozilla/5.0 (X11; Linux x86_64) Chrome/141.0 Safari/537.36" };
    for (const line of [source, desktop, { ...source, userAgent: "" }]) {
      await expect(service.authenticate(SESSION_TOKEN, line)).resolves.toMatchObject({ userId: record.userId, ownerRef: record.ownerRef });
      await expect(service.authenticateErasureStatus(SESSION_TOKEN, line)).resolves.toMatchObject({ userId: record.userId });
    }
    // The repository is asked by the token's hash and the times only; no browser line reaches it.
    expect(seen.map((input) => Object.keys(input).sort())).toEqual([
      ["idleExpiresAt", "occurredAt", "tokenHash"], ["occurredAt", "tokenHash"],
      ["idleExpiresAt", "occurredAt", "tokenHash"], ["occurredAt", "tokenHash"],
      ["idleExpiresAt", "occurredAt", "tokenHash"], ["occurredAt", "tokenHash"]
    ]);
    expect(new Set(seen.map((input) => input.tokenHash)).size).toBe(1);
  });
});
