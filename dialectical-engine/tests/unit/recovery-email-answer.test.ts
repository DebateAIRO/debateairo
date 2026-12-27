import { randomBytes, randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { encrypt } from "@debateai/crypto";
import { recoveryEmailAad, RecoveryEmailService } from "../../apps/api/src/recovery-email.js";

/*
 * What a request for a new recovery address answers when a step around it fails. The address is saved as waiting, and the
 * mail with its link goes out, before the account is read once more: that last reading alone failing says nothing about
 * either, so the answer is the state the site knows.
 */
const userId = randomUUID();
const session = { userId, sessionId: randomUUID(), tokenHash: "sha256:x" } as never;
const source = { ip: "203.0.113.8", userAgent: "test", requestId: randomUUID(), mailLocale: "en" } as never;
const now = new Date("2026-10-12T09:00:00.000Z");
const grantToken = "g".repeat(43);
const dek = randomBytes(32);
const inUse = encrypt(dek, Buffer.from("old@example.test"), recoveryEmailAad(userId));
const lost = (): Error => new Error("READ_FAILED");

function setUp(read: ReturnType<typeof vi.fn>, outcome = "PENDING") {
  const steps: string[] = [];
  const request = vi.fn(async () => { steps.push("saved"); return outcome; });
  const sendRecoveryEmail = vi.fn(async () => { steps.push("mailed"); });
  const service = new RecoveryEmailService({
    repository: { read, request } as never, users: { load: async () => Buffer.from(dek) } as never,
    blindIndexKey: randomBytes(32), mail: { sendRecoveryEmail }, now: () => now
  });
  return { steps, request, sendRecoveryEmail, ask: () => service.requestRecoveryEmail(session, { email: " Next@Example.test ", grantToken }, source) };
}
const waiting = { email: "next@example.test", expires_at: "2026-10-13T09:00:00.000Z" };

describe("the answer to a request for a new recovery address", () => {
  it.each([["an address in use", inUse, "old@example.test"], ["none yet", null, null]] as const)("names what waits when only the last reading fails, with %s", async (_name, ciphertext, email) => {
    const one = setUp(vi.fn().mockResolvedValueOnce({ ciphertext, pending: null }).mockRejectedValue(lost()));
    await expect(one.ask()).resolves.toEqual({ state: "pending", email, pending: waiting });
    expect(one.steps).toEqual(["saved", "mailed"]);
  });

  it("still saves the new address and sends its link when the one in use cannot be read, so that it can be replaced", async () => {
    // Sealed with a key the site no longer has: it can never be opened again.
    const unreadable = encrypt(randomBytes(32), Buffer.from("old@example.test"), recoveryEmailAad(userId));
    for (const read of [vi.fn().mockResolvedValue({ ciphertext: unreadable, pending: null }), vi.fn().mockRejectedValue(lost())]) {
      const one = setUp(read);
      // The new address waits, and that is all the answer can say: the one in use cannot be read.
      await expect(one.ask()).resolves.toEqual({ state: "pending", email: null, pending: waiting });
      expect(one.steps).toEqual(["saved", "mailed"]);
    }
  });

  it("answers as the site then reads it when only the first reading failed", async () => {
    const one = setUp(vi.fn().mockRejectedValueOnce(lost()).mockResolvedValue({ ciphertext: inUse, pending: null }));
    await expect(one.ask()).resolves.toMatchObject({ email: "old@example.test" });
    expect(one.steps).toEqual(["saved", "mailed"]);
  });

  it("lets the database refuse, and record, a request whose session has ended", async () => {
    const one = setUp(vi.fn().mockResolvedValue(null), "DENIED");
    await expect(one.ask()).rejects.toMatchObject({ code: "STEP_UP_REQUIRED" });
    expect(one.request).toHaveBeenCalledTimes(1);
    expect(one.sendRecoveryEmail).not.toHaveBeenCalled();
  });

  it("asks for a new confirmation when the session ended while the mail went out, as before", async () => {
    const one = setUp(vi.fn().mockResolvedValueOnce({ ciphertext: inUse, pending: null }).mockResolvedValue(null));
    await expect(one.ask()).rejects.toMatchObject({ code: "STEP_UP_REQUIRED" });
    expect(one.steps).toEqual(["saved", "mailed"]);
  });

  it("says that it failed when the mail did not go", async () => {
    const one = setUp(vi.fn().mockResolvedValue({ ciphertext: inUse, pending: null }));
    one.sendRecoveryEmail.mockRejectedValue(new Error("MAIL_FAILED"));
    await expect(one.ask()).rejects.toThrow("MAIL_FAILED");
  });
});
