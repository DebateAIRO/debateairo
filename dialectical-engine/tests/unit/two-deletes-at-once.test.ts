import { randomUUID } from "node:crypto";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FileRunContentKeyStore, FileUserDekStore, generateDek, loadKek, type RunContentKeyStore } from "@debateai/crypto";
import {
  AccountErasureCoordinator, DebateDeletionCoordinator, PostgresDebateDeletionRepository, PrivateRunErasureCoordinator,
  SynthesisCheckErasureCoordinator, type PostgresPrivateRunErasureRepository
} from "@debateai/db";

/**
 * Two erasures of one run at the same moment, over the real key store on disk: the second one finds the key going away under it. That is
 * the run being deleted, never a failure; a key that is there and may not be read, or is somebody else's, stays refused.
 */
const [userId, ownerRef, otherOwner] = [randomUUID(), randomUUID(), randomUUID()];
const SOURCE = { ip: "192.0.2.90", userAgent: "two-deletes", requestId: "two-deletes" };
const INPUT = { userId, ownerRef, sessionId: randomUUID(), grantTokenHash: "0".repeat(64), source: SOURCE };

let root: string;
let users: FileUserDekStore;
let runId: string;
let keys: FileRunContentKeyStore;
const storeWith = (over: Partial<typeof fs>) => new FileRunContentKeyStore(root, users, async () => userId, { ...fs, ...over });
const folder = () => join(root, "runs", runId);
const keyFile = () => join(folder(), "content-key.v1.json");

beforeEach(async () => {
  root = await fs.mkdtemp(join(tmpdir(), "debateai-two-deletes-"));
  users = new FileUserDekStore(root, loadKek(generateDek()));
  await users.store(userId, generateDek());
  keys = new FileRunContentKeyStore(root, users, async () => userId);
  runId = randomUUID();
  await keys.store(runId, { userId, ownerRef }, generateDek());
});
afterEach(async () => { await fs.rm(root, { recursive: true, force: true }); });

/** The records of one marked run, as the database keeps them: the first finalize writes the tombstone and takes the mark away, a later one
 *  finds nothing marked, and the status then says NOT_FOUND. */
function marked(owner = ownerRef) {
  const erasureId = randomUUID();
  let state: "PREPARED" | "CLEANED" = "PREPARED";
  let finalized = 0;
  const repository = {
    resume: async () => state === "PREPARED" ? { outcome: "PREPARED", erasureId } : { outcome: "NOT_FOUND", erasureId: null },
    prepare: async () => ({ outcome: "NOT_FOUND", erasureId: null }),
    status: async () => state === "PREPARED" ? "PREPARED" : "NOT_FOUND",
    manifest: async () => state === "PREPARED" ? { runId, ownerRef: owner, cleanupPublicationRefs: [] } : null,
    finalize: async () => {
      if (state === "CLEANED") return "NOT_FOUND";
      state = "CLEANED";
      finalized += 1;
      return "COMMITTED";
    }
  } as unknown as PostgresPrivateRunErasureRepository;
  return { repository, erasureId, finalized: () => finalized, state: () => state };
}

describe("a run's key goes while a second erasure looks at it", () => {
  const meetings: readonly (readonly [string, (other: () => Promise<unknown>) => RunContentKeyStore])[] = [
    ["before its owner is read", (other) => {
      const store = storeWith({});
      return Object.assign(Object.create(store) as RunContentKeyStore, { ownerRef: async (id: string) => { await other(); return store.ownerRef(id); } });
    }],
    ["with its file open", (other) => {
      let met = false;
      return storeWith({ open: (async (...asked: Parameters<typeof fs.open>) => {
        const handle = await fs.open(...asked);
        if (!met && String(asked[0]) === keyFile()) { met = true; await other(); }
        return handle;
      }) as typeof fs.open });
    }],
    ["just before it is destroyed", (other) => {
      const store = storeWith({});
      return Object.assign(Object.create(store) as RunContentKeyStore, { destroy: async (id: string) => { await other(); return store.destroy(id); } });
    }],
    ["just after it was destroyed", (other) => {
      const store = storeWith({});
      return Object.assign(Object.create(store) as RunContentKeyStore, { destroy: async (id: string) => { const said = await store.destroy(id); await other(); return said; } });
    }]
  ];

  it.each(meetings)("%s: both say it is deleted, and it is written down once", async (_when, meeting) => {
    const run = marked();
    const said: unknown[] = [];
    const first = new PrivateRunErasureCoordinator(run.repository, keys);
    const second = new PrivateRunErasureCoordinator(run.repository, meeting(async () => { said.push(await first.execute({ runId, ...INPUT })); }));
    said.push(await second.execute({ runId, ...INPUT }));
    expect(said).toEqual(["CLEANED", "CLEANED"]);
    expect([run.finalized(), await keys.exists(runId)]).toEqual([1, false]);
  });

  it("before its record is read: the second one says it is deleted too", async () => {
    const run = marked();
    const first = new PrivateRunErasureCoordinator(run.repository, keys);
    const late = Object.assign(Object.create(run.repository) as PostgresPrivateRunErasureRepository, { manifest: async (id: string) => {
      expect(await first.complete(id, SOURCE)).toBe("CLEANED");
      return run.repository.manifest(id);
    } });
    expect(await new PrivateRunErasureCoordinator(late, keys).execute({ runId, ...INPUT })).toBe("CLEANED");
    expect(run.finalized()).toBe(1);
  });

  it("with its file gone and its folder still there: the second one goes on and finishes the run", async () => {
    let met = false;
    const store = storeWith({ open: (async (...asked: Parameters<typeof fs.open>) => {
      const handle = await fs.open(...asked);
      if (!met && String(asked[0]) === keyFile()) { met = true; await fs.unlink(keyFile()); }
      return handle;
    }) as typeof fs.open });
    const run = marked();
    expect(await new PrivateRunErasureCoordinator(run.repository, store).complete(run.erasureId, SOURCE)).toBe("CLEANED");
    expect([met, run.finalized(), await keys.exists(runId)]).toEqual([true, 1, false]);
  });
});

describe("the other erasures of a run's key, when it goes while they read its owner", () => {
  /** The first read of an owner finds the key's folder just taken away by another erasure. */
  const goesAtTheRead = () => {
    let met = false;
    const store = storeWith({});
    return { met: () => met, runs: Object.assign(Object.create(store) as RunContentKeyStore, { ownerRef: async (id: string) => {
      if (!met) { met = true; await keys.destroy(id); }
      return store.ownerRef(id);
    }, listByOwner: (owner: string) => store.listByOwner(owner) }) };
  };

  it("the end-of-debate check's deletion finishes the run in the same pass", async () => {
    const { runs, met } = goesAtTheRead();
    const repository = {
      prepareRequested: async () => [], pendingCleanup: async () => [randomUUID()],
      manifest: async () => ({ runId, ownerRef, cleanupPublicationRefs: [] }), finalize: async () => "COMMITTED"
    } as unknown as ConstructorParameters<typeof SynthesisCheckErasureCoordinator>[0];
    expect(await new SynthesisCheckErasureCoordinator(repository, runs).reconcile()).toEqual([{ runId, outcome: "CLEANED" }]);
    expect(met()).toBe(true);
  });

  it("the cleanup of a key whose run never started finishes in the same pass", async () => {
    const { runs, met } = goesAtTheRead();
    const repository = {
      claimRunKeyProvisionCleanup: async () => [{ runId, ownerRef, claimToken: randomUUID() }], completeRunKeyProvisionCleanup: async () => true
    } as unknown as ConstructorParameters<typeof AccountErasureCoordinator>[0];
    expect(await new AccountErasureCoordinator(repository, users, runs).reconcileRunKeyProvisionIntents()).toEqual([{ runId, outcome: "CLEANED" }]);
    expect(met()).toBe(true);
  });

  it.each([["the account's records name", true], ["only the key store names", false]] as const)("closing the account goes on past a run that %s", async (_which, named) => {
    const { runs, met } = goesAtTheRead();
    let status = "PREPARED";
    const repository = {
      preview: async () => null, status: async () => status, completionNotificationsReady: async () => true,
      cleanupManifest: async () => ({ userId, ownerRef, runIds: named ? [runId] : [], currentPublicationRefs: [], cleanupPublicationRefs: [] }),
      withNotificationLease: async (_user: string, use: () => Promise<unknown>) => use(),
      finalize: async () => { status = "CLEANED"; return "COMMITTED"; }
    } as unknown as ConstructorParameters<typeof AccountErasureCoordinator>[0];
    const support = { shredOwnerForErasure: async () => "NONE", liveOwnerKeyCount: async () => 0 } as unknown as ConstructorParameters<typeof AccountErasureCoordinator>[4];
    expect(await new AccountErasureCoordinator(repository, users, runs, undefined, support).execute(randomUUID(), SOURCE)).toBe("CLEANED");
    expect([met(), await users.exists(userId)]).toEqual([true, false]);
  });
});

describe("what a second look never forgives", () => {
  it("a key anybody may read is refused, and stays", async () => {
    await fs.chmod(keyFile(), 0o666);
    const run = marked();
    await expect(new PrivateRunErasureCoordinator(run.repository, keys).complete(run.erasureId, SOURCE)).rejects.toMatchObject({ code: "SECRET_CUSTODY_INVALID" });
    expect([run.state(), await keys.exists(runId)]).toEqual(["PREPARED", true]);
  });

  it("another person's key is never destroyed", async () => {
    const run = marked(otherOwner);
    expect(await new PrivateRunErasureCoordinator(run.repository, keys).complete(run.erasureId, SOURCE)).toBe("INVALID_EVIDENCE");
    expect([run.state(), await keys.exists(runId)]).toEqual(["PREPARED", true]);
  });

  it("a run whose record cannot be written, and is not written by anybody else, is not said to be deleted", async () => {
    const run = marked();
    const refusing = Object.assign(Object.create(run.repository) as PostgresPrivateRunErasureRepository, { finalize: async () => "NOT_FOUND" as const });
    expect(await new PrivateRunErasureCoordinator(refusing, keys).complete(run.erasureId, SOURCE)).toBe("NOT_FOUND");
    expect(run.state()).toBe("PREPARED");
    const unread = Object.assign(Object.create(run.repository) as PostgresPrivateRunErasureRepository, { manifest: async () => null });
    expect(await new PrivateRunErasureCoordinator(unread, keys).complete(run.erasureId, SOURCE)).toBe("NOT_FOUND");
  });
});

describe("two kept presses of one debate", () => {
  const press = { runId: randomUUID(), userId, ownerRef, sessionId: INPUT.sessionId, grantTokenHash: INPUT.grantTokenHash };
  const answering = (...answers: readonly (string | Error)[]) => {
    const left = [...answers];
    const pool = { query: async () => {
      const next = left.shift()!;
      if (next instanceof Error) throw next;
      return { rows: [{ outcome: next }] };
    } } as unknown as ConstructorParameters<typeof PostgresDebateDeletionRepository>[0];
    return { left, coordinator: new DebateDeletionCoordinator(new PostgresDebateDeletionRepository(pool), { complete: async () => "CLEANED" }) };
  };
  const unique = (message: string) => Object.assign(new Error(message), { code: "23505" });

  it("the one that found the other already written down says that the debate is leaving", async () => {
    expect(await answering(unique("DEBATE_DELETION_ASKED_BEFORE")).coordinator.press(press)).toBe("LEAVING");
  });
  it("any other clash stays a failure", async () => {
    await expect(answering(unique("duplicate key value")).coordinator.press(press)).rejects.toThrow("duplicate key value");
  });
  it("a confirmation the same press sent twice had used is asked once more; one that was never good stays not found", async () => {
    expect(await answering("NOT_FOUND", "LEAVING").coordinator.press(press)).toBe("LEAVING");
    const never = answering("NOT_FOUND", "NOT_FOUND", "KEPT");
    expect(await never.coordinator.press(press)).toBe("NOT_FOUND");
    expect(never.left).toEqual(["KEPT"]);
  });
});
