// NV-07: while a detected restore holds public reads, the public debate and the library answer as if nothing were
// published, before any lease, pool or key is touched (apps/api/src/publications.ts, PostgresPublicationApplication).
import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { MemoryPublicationKeyStore, PublicationCipher, loadKek } from "../../packages/crypto/src/index.js";
import { joinPublicDigAtStart } from "../../apps/api/src/public-tree.js";
import { PostgresPublicationApplication, PublicDebateUnavailableError } from "../../apps/api/src/publications.js";
import type { PostgresPublicationRepository } from "@debateai/db";
import { TypedDomainError } from "@debateai/kernel";

function harness(held: () => boolean) {
  const cipher = new PublicationCipher(new MemoryPublicationKeyStore(loadKek(Buffer.alloc(32, 0xd7))));
  const withContentLease = vi.fn(async <T>(_publicationRef: string, use: () => Promise<T>) => use());
  const readPublic = vi.fn(async () => null);
  const listPublicRefs = vi.fn(async () => ({ refs: [] as string[], total: 0 }));
  const readPublicUpvoteCount = vi.fn(async () => 5);
  const repository = { withContentLease, readPublic, listPublicRefs, readPublicUpvoteCount } as unknown as PostgresPublicationRepository;
  const application = new PostgresPublicationApplication(
    repository, cipher, () => new Date("2026-10-28T00:00:00.000Z"), repository, undefined, undefined, null, null, held
  );
  return { application, withContentLease, readPublic, listPublicRefs, readPublicUpvoteCount };
}

describe("NV-07 the public read hold", () => {
  it("reads no page count while held, and the repository's when not (owner, 30 Nov 2026: the count on a public page)", async () => {
    let held = true;
    const { application, readPublicUpvoteCount } = harness(() => held);
    await expect(application.readVoteCount(randomUUID())).resolves.toBeNull();
    expect(readPublicUpvoteCount).not.toHaveBeenCalled();
    held = false;
    await expect(application.readVoteCount(randomUUID())).resolves.toBe(5);
    expect(readPublicUpvoteCount).toHaveBeenCalledTimes(1);
  });

  it("answers not found and an empty library while held, touching no lease, pool or key", async () => {
    const { application, withContentLease, readPublic, listPublicRefs } = harness(() => true);
    await expect(application.readPublicDebate(randomUUID())).resolves.toBeNull();
    await expect(application.list(10, 0)).resolves.toEqual({ items: [], total: 0 });
    expect(withContentLease).not.toHaveBeenCalled();
    expect(readPublic).not.toHaveBeenCalled();
    expect(listPublicRefs).not.toHaveBeenCalled();
  });

  it("a dig's own read of the page, as it is now or as of a moment, finds nothing while held and touches no lease, pool or key", async () => {
    const { application, withContentLease, readPublic } = harness(() => true);
    await expect(application.readPublicPageForDig(randomUUID())).resolves.toBeNull();
    await expect(application.readPublicPageForDig(randomUUID(), { asOf: { seq: 1, at: "2026-10-28T00:00:00.000Z" }, added: [] })).resolves.toBeNull();
    expect(withContentLease).not.toHaveBeenCalled();
    expect(readPublic).not.toHaveBeenCalled();
  });

  it("a dig's own read that does not get the page's lease in time finds nothing, and throws nothing", async () => {
    const { application, withContentLease } = harness(() => false);
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    withContentLease.mockRejectedValueOnce(new TypedDomainError("PUBLICATION_LEASE_CONTENDED", "test: the lease is held"));
    try { await expect(application.readPublicPageForDig(randomUUID())).resolves.toBeNull(); } finally { logged.mockRestore(); }
  });

  it("a database error in a dig's own read never fails its Start: the dig stays the person's own, nothing of the page is kept for it", async () => {
    const { application, withContentLease, readPublic } = harness(() => false);
    const gone = Object.assign(new Error("test: the connection ended"), { code: "57P01" });
    withContentLease.mockRejectedValue(gone);
    readPublic.mockRejectedValue(gone);
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const recordMaterial = vi.fn(async () => "RECORDED");
    const recordPicks = vi.fn(async () => "RECORDED");
    const lines: string[] = [];
    // As the server wires it: a page that cannot be read is said so, and read again before the dig is left out.
    const read = vi.fn((ref: string, asked: Readonly<{ sayUnavailable: true }>) => application.readPublicPageForDig(ref, undefined, asked));
    expect(await joinPublicDigAtStart({ ownerRef: randomUUID(), childRunId: randomUUID(), now: new Date(), pool: {} as never,
      admission: { kind: "ADMIT", publicationRef: randomUUID(), parentRunId: randomUUID(), positionRef: "p1", places: ["path:p1"], mode: "quick", picks: [] },
      tree: { join: async () => ({ outcome: "JOINED" }), recordMaterial } as never, contributions: { recordPicks } as never,
      readPublicPageForDig: read, pause: async () => undefined, log: (line) => { lines.push(line); } })).toBe("PUBLIC_DIG_NOT_JOINED");
    logged.mockRestore();
    expect(read).toHaveBeenCalledTimes(3);
    for (const one of read.mock.results) await expect(one.value).rejects.toBeInstanceOf(PublicDebateUnavailableError);
    expect(lines.map((line) => JSON.parse(line) as unknown)).toEqual([{ kind: "DEBATEAI_PUBLIC_DIG", code: "PUBLIC_DIG_NOT_JOINED" }]);
    expect([recordMaterial.mock.calls, recordPicks.mock.calls]).toEqual([[], []]);
  });

  it("reads as before when not held", async () => {
    const { application, withContentLease, readPublic, listPublicRefs } = harness(() => false);
    await expect(application.readPublicDebate(randomUUID())).resolves.toBeNull();
    await expect(application.list(10, 0)).resolves.toEqual({ items: [], total: 0 });
    expect(withContentLease).toHaveBeenCalledTimes(1);
    expect(readPublic).toHaveBeenCalledTimes(1);
    expect(listPublicRefs).toHaveBeenCalledTimes(1);
  });

  it("reads the hold at each call, so a release of the hold takes effect at once", async () => {
    let held = true;
    const { application, readPublic } = harness(() => held);
    await application.readPublicDebate(randomUUID());
    expect(readPublic).not.toHaveBeenCalled();
    held = false;
    await application.readPublicDebate(randomUUID());
    expect(readPublic).toHaveBeenCalledTimes(1);
  });
});
