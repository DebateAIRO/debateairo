// Intent first, part 3b, Task 4: a published debate's page shows its result. The result goes through the publication check with the body,
// is never stored in the page's first copy (the release before parses that copy strictly), goes in its own row beside it right after the
// publish (migration 0276), and is merged into the page at each read: the newest main-answer copy's result when one carries one, else the
// first row's; a report the page serves shows the page's result. Made-up data only.
import { afterEach, describe, expect, it, vi } from "vitest";
import { AnswerSchema, DebateResultSchema, PublicDebateSchema, type Answer, type DebateResult, type PublicDebate } from "@debateai/contract";
import type { CryptoEnvelope } from "@debateai/crypto";
import type { PostgresPublicationRepository, PublicPageUpdateRead, PublicReportCopyRead } from "@debateai/db";
import { MemoryPublicationKeyStore, PublicationCipher, loadKek } from "../../packages/crypto/src/index.js";
import { extractCheckedText } from "../../apps/api/src/publication-check/material.js";
import { mergedPublicDebate, publicAnswerCopyOf, storedPublicCopyOf } from "../../apps/api/src/public-tree.js";
import { buildPublicDebateBody, PostgresPublicationApplication, type PublicPageReader } from "../../apps/api/src/publications.js";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PUBLIC_REF_AUTHOR_GONE, PUBLIC_RESULT, publicPageAfterCorrection, seedPublicDebates, writtenReport } from "../../tools/v4-mock-api/public-seed.js";
import { sweepPublicReviewPurge } from "../../apps/api/src/public-flag.js";
import { buildFairShapedAnswer } from "../support/v2uiFixtures.js";

const RESULT: DebateResult = DebateResultSchema.parse({
  parts: [
    { heading: "First dough", lines: ["Strong flour: 250 g", "Starter: 75 g"] },
    { heading: null, lines: ["Bake at 170 °C for about 50 minutes"] }
  ],
  still_argued: ["The yolk level; the lower figure is used."],
  not_argued: ["The salt."],
  testing_changed: "The butter was lowered after an objection.",
  unargued_amount_lines: ["Starter: 75 g"],
  builds_on: [{ title: "A home panettone", site: "bakery.example", link: "https://bakery.example/panettone" }, { title: null, site: "guild.example", link: null }],
  harm: false
});
const LATER: DebateResult = DebateResultSchema.parse({ ...RESULT, parts: [{ heading: null, lines: ["Strong flour: 300 g", "Starter: 90 g"] }], unargued_amount_lines: [] });

const RUN = "e6000000-0000-4000-8000-000000000001";
const PUBLICATION = "f6000000-0000-4000-8000-0000000000a1";
const OWNER = { userId: "a6000000-0000-4000-8000-000000000001", ownerRef: "b6000000-0000-4000-8000-000000000001" } as const;
const SOURCE = { requestId: "request-1" } as never;

const answerWith = (result?: DebateResult): Answer =>
  AnswerSchema.parse({ ...buildFairShapedAnswer(), run_ref: RUN, ...(result === undefined ? {} : { result }) });

/** The readers an owner's Publish reads the body with: a debate with no story, floor, map view or paths. */
const bodyReaders = {
  readArgumentLanguageTag: async () => "en", readAnswerFloor: async () => null, readRunReadingLevel: async () => "plain"
};
const bodyOf = (answer: Answer) => buildPublicDebateBody({ runId: RUN, answer, owner: { ...OWNER }, source: SOURCE,
  readers: { stories: { readStoryShort: async () => null } as never, repository: bodyReaders as never, mapViews: { readMapView: async () => null } as never } });
const pageOf = async (answer: Answer): Promise<PublicDebate> =>
  PublicDebateSchema.parse({ ...await bodyOf(answer), public_ref: PUBLICATION, author_pseudonym: "Quiet Heron", published_at: "2026-12-21T10:00:00.000Z" });

/** Every text a person reads in a result, in the order the check's lists name them. */
const textsOf = (result: DebateResult): readonly string[] => [
  ...result.parts.flatMap((part) => part.heading === null ? [] : [part.heading]), ...result.parts.flatMap((part) => part.lines),
  ...result.still_argued, ...result.not_argued, ...(result.testing_changed === null ? [] : [result.testing_changed]), ...result.unargued_amount_lines,
  ...(result.builds_on ?? []).flatMap((page) => [page.title, page.site, page.link].filter((text): text is string => text !== null))
];

const updateRow = (seq: number, value: unknown, kind: "MAIN_ANSWER" | "PATH" = "MAIN_ANSWER"): PublicPageUpdateRead => ({
  update_id: `c6000000-0000-4000-8000-00000000000${seq}`, update_seq: seq, kind, position_ref: null, contributor: null, contributed_at: null,
  recorded_at: `2026-12-21T1${seq}:00:00.000Z`, content: value as never
} as unknown as PublicPageUpdateRead);
const reportRow = (content: unknown): PublicReportCopyRead => ({ report_version: 1, recorded_at: "2026-12-21T12:30:00.000Z",
  requested_at: "2026-12-21T12:00:00.000Z", writer: "Quiet Heron", content: content as never });
const REPORT_COPY = { answer: { segments: ["Bake it in two doughs."] }, story: null, sources: [], shortened: false };
const open = (envelope: unknown) => envelope;

describe("the result goes through the publication check with the body, and never into the stored first copy", () => {
  it("a body built from an answer with a result holds it last, and the check reads every one of its texts", async () => {
    const body = await bodyOf(answerWith(RESULT));
    expect(body.result).toEqual(RESULT);
    expect(Object.keys(body).at(-1)).toBe("result");
    const checked = extractCheckedText(await pageOf(answerWith(RESULT))).map((one) => one.text);
    for (const text of textsOf(RESULT)) expect(checked, text).toContain(text);
    // Every result text is judged with the arguments (the plan's kind), the pages it builds on as a point's sources are.
    const kinds = new Map(extractCheckedText(await pageOf(answerWith(RESULT))).map((one) => [one.text, one.kind]));
    for (const text of textsOf(RESULT)) expect(kinds.get(text), text).toBe("ARGUMENTS");
  });

  it("the stored copy has no result; an answer without one stores today's bytes, the same as the copy of an answer with one", async () => {
    const withResult = storedPublicCopyOf(await pageOf(answerWith(RESULT)));
    expect(withResult).not.toHaveProperty("result");
    const without = storedPublicCopyOf(await pageOf(answerWith()));
    expect(await bodyOf(answerWith())).not.toHaveProperty("result");
    expect(JSON.stringify(withResult)).toBe(JSON.stringify(without));
  });
});

describe("mergedPublicDebate: the page's result", () => {
  const first = async () => pageOf(answerWith());

  it("is the first row's, opened beside the copy; none without one, and a row that is not a result is none, with no throw", async () => {
    const snapshot = await first();
    expect(mergedPublicDebate(snapshot, { updates: [], reports: [], open, firstResult: RESULT }).result).toEqual(RESULT);
    const none = mergedPublicDebate(snapshot, { updates: [], reports: [], open });
    expect(none).not.toHaveProperty("result");
    expect(none).toEqual(mergedPublicDebate(snapshot, { updates: [], reports: [], open, firstResult: undefined }));
    for (const garbage of [null, "a recipe", { parts: [] }, { ...RESULT, extra: 1 }]) {
      expect(mergedPublicDebate(snapshot, { updates: [], reports: [], open, firstResult: garbage }), JSON.stringify(garbage)).not.toHaveProperty("result");
    }
  });

  it("is replaced by the newest main-answer copy the page shows that carries one; a copy whose result does not parse is passed over", async () => {
    const snapshot = await first();
    const copy = (result: unknown) => ({ v: 1, segments: ["Bake it in two doughs, with more flour."], written_at: "2026-12-21T11:00:00.000Z", result });
    expect(mergedPublicDebate(snapshot, { updates: [updateRow(1, copy(LATER))], reports: [], open, firstResult: RESULT }).result).toEqual(LATER);
    expect(mergedPublicDebate(snapshot, { updates: [updateRow(1, copy(LATER))], reports: [], open }).result).toEqual(LATER);
    // A later copy with no result, or with one that does not parse, keeps the newest result that did.
    const later = { v: 1, segments: ["Bake it in two doughs."], written_at: "2026-12-21T12:00:00.000Z" };
    expect(mergedPublicDebate(snapshot, { updates: [updateRow(1, copy(LATER)), updateRow(2, later)], reports: [], open, firstResult: RESULT }).result).toEqual(LATER);
    expect(mergedPublicDebate(snapshot, { updates: [updateRow(1, copy({ parts: "no" }))], reports: [], open, firstResult: RESULT }).result).toEqual(RESULT);
    // A copy that does not open is left out, whatever it carried.
    const throwing = { ...updateRow(1, null), content: "sealed" as never };
    expect(mergedPublicDebate(snapshot, { updates: [throwing], reports: [], open: (envelope) => {
      if ((envelope as unknown) === "sealed") throw new Error("does not open");
      return envelope;
    }, firstResult: RESULT }).result).toEqual(RESULT);
  });

  it("a report the page serves shows the page's result at this read, never one stored in its copy", async () => {
    const snapshot = await first();
    const report = (input: Readonly<{ firstResult?: unknown; updates?: readonly PublicPageUpdateRead[]; content?: unknown }>) =>
      mergedPublicDebate(snapshot, { updates: input.updates ?? [], reports: [reportRow(input.content ?? REPORT_COPY)], open,
        ...("firstResult" in input ? { firstResult: input.firstResult } : {}) }).reports?.[0];
    expect(report({ firstResult: RESULT })).toMatchObject({ report_version: 1, result: RESULT });
    expect(report({})).not.toHaveProperty("result");
    expect(report({ content: { ...REPORT_COPY, result: LATER } })).not.toHaveProperty("result");
    expect(report({ firstResult: RESULT, content: { ...REPORT_COPY, result: LATER } })?.result).toEqual(RESULT);
    const copy = { v: 1, segments: ["Bake it in two doughs, with more flour."], written_at: "2026-12-21T11:00:00.000Z", result: LATER };
    expect(report({ firstResult: RESULT, updates: [updateRow(1, copy)] })?.result).toEqual(LATER);
  });

  it("a snapshot that carries a result itself (built, never stored) shows the row's rule, not its own", async () => {
    const built = await pageOf(answerWith(RESULT));
    expect(mergedPublicDebate(built, { updates: [], reports: [], open })).not.toHaveProperty("result");
    expect(mergedPublicDebate(built, { updates: [], reports: [], open, firstResult: LATER }).result).toEqual(LATER);
  });
});

describe("a main-answer version's copy keeps its result when it reads as the contract's", () => {
  it("keeps a result that parses, leaves out one that does not, and keeps the version either way", () => {
    const sealed = { v: 1, segments: ["Bake it in two doughs."], position_ref: "added:w", trigger: "PATH_ADDED" };
    expect(publicAnswerCopyOf({ ...sealed, result: RESULT }, "2026-12-21T11:00:00.000Z")).toMatchObject({ segments: ["Bake it in two doughs."], result: RESULT });
    const bad = publicAnswerCopyOf({ ...sealed, result: { parts: [] } }, "2026-12-21T11:00:00.000Z");
    expect(bad).not.toBeNull();
    expect(bad).not.toHaveProperty("result");
    expect(publicAnswerCopyOf(sealed, "2026-12-21T11:00:00.000Z")).not.toHaveProperty("result");
  });
});

/* ---------------------------------------------------------------- the application: written after each publish, read at each page read */

const keys = () => new PublicationCipher(new MemoryPublicationKeyStore(loadKek(Buffer.alloc(32, 0xd7))));
type PageCalls = { recorded: Array<Readonly<{ publicationRef: string; ownerRef: string; content: CryptoEnvelope }>> };

function pageReader(calls: PageCalls, behaviour: Readonly<{
  record?: () => Promise<"RECORDED" | "ALREADY" | "NOT_FOUND">; read?: (publicationRef: string) => Promise<CryptoEnvelope | null>;
}> = {}): PublicPageReader {
  return {
    readUpdates: async () => [], readReports: async () => [],
    recordResult: async (publicationRef, ownerRef, content) => {
      calls.recorded.push({ publicationRef, ownerRef, content });
      return behaviour.record === undefined ? "RECORDED" : behaviour.record();
    },
    readResult: behaviour.read ?? (async () => null)
  };
}

/** An owner's own debate, private and theirs, read through the readers an owner's Publish reads with. */
function ownerRepository(extra: Record<string, unknown> = {}) {
  return {
    ...bodyReaders,
    readAuthorPseudonym: async () => "Quiet Heron", readRunIsDig: async () => false, readOwnedVisibility: async () => ({ state: "PRIVATE" }),
    preflightGrant: async () => true, prepareKeyProvision: async () => true, publish: async () => true, abandonKeyProvision: async () => true,
    ...extra
  } as unknown as PostgresPublicationRepository;
}
const allow = { check: async () => ({ outcome: "ALLOW" }) } as never;
const endCheck = { stateOf: async () => "SHOW" as const, decide: async () => "PROCEED" as const } as never;
const leaseOf = (answer: Answer) => ({ run: <T>(use: () => Promise<T>) => use(), readAnswer: async () => answer });
const AUTHENTICATED = { userId: OWNER.userId, ownerRef: OWNER.ownerRef, session: { session_id: "c6000000-0000-4000-8000-000000000099" } } as never;

describe("the application writes the result beside the first copy right after each publish, and never fails the publish for it", () => {
  afterEach(() => vi.restoreAllMocks());

  const freePublish = (application: PostgresPublicationApplication, answer: Answer) => application.publishFreeDebate({
    runId: RUN, answer, owner: { ...OWNER }, purposeLines: null, source: SOURCE, contentCheck: allow, endCheck, lease: leaseOf(answer),
    store: { prepare: async () => ({ outcome: "PREPARED", grantTokenHash: "hash" }), publish: async () => "PUBLISHED", refuse: async () => "RECORDED" }
  });

  it("a Free debate: the result is sealed under the publication's own key and recorded once; the stored copy has none", async () => {
    const cipher = keys();
    const calls: PageCalls = { recorded: [] };
    let stored: CryptoEnvelope | null = null;
    const application = new PostgresPublicationApplication(ownerRepository(), cipher, () => new Date("2026-12-21T10:00:00.000Z"), undefined, undefined, undefined, null, pageReader(calls));
    const outcome = await application.publishFreeDebate({
      runId: RUN, answer: answerWith(RESULT), owner: { ...OWNER }, purposeLines: null, source: SOURCE, contentCheck: allow, endCheck, lease: leaseOf(answerWith(RESULT)),
      store: { prepare: async () => ({ outcome: "PREPARED", grantTokenHash: "hash" }), refuse: async () => "RECORDED",
        publish: async (input) => { stored = input.content; return "PUBLISHED"; } }
    });
    expect(outcome).toBe("PUBLISHED");
    expect(calls.recorded).toHaveLength(1);
    const [{ publicationRef, ownerRef, content }] = calls.recorded as [PageCalls["recorded"][number]];
    // Named as the debate's owner: the database writes it only for that owner, in their own request or a publishing sweep.
    expect(ownerRef).toBe(OWNER.ownerRef);
    expect(content.keyId).toBe(`publication-snapshot:${publicationRef}:v1`);
    const opened = await cipher.open(publicationRef, RUN);
    try {
      expect(opened.decrypt(content)).toEqual(RESULT);
      expect(opened.decrypt(stored!)).not.toHaveProperty("result");
    } finally {
      opened.close();
    }
  });

  it("nothing is recorded for a debate without a result, nor when the publish does not go through", async () => {
    const calls: PageCalls = { recorded: [] };
    const application = new PostgresPublicationApplication(ownerRepository(), keys(), () => new Date("2026-12-21T10:00:00.000Z"), undefined, undefined, undefined, null, pageReader(calls));
    await expect(freePublish(application, answerWith())).resolves.toBe("PUBLISHED");
    await expect(application.publishFreeDebate({
      runId: RUN, answer: answerWith(RESULT), owner: { ...OWNER }, purposeLines: null, source: SOURCE, contentCheck: allow, endCheck, lease: leaseOf(answerWith(RESULT)),
      store: { prepare: async () => ({ outcome: "PREPARED", grantTokenHash: "hash" }), publish: async () => "NOT_WAITING", refuse: async () => "RECORDED" }
    })).resolves.toBe("NOT_WAITING");
    expect(calls.recorded).toEqual([]);
  });

  it("a write that fails, or that the database does not record, is told once with a code and no text, and the publish stands", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (const record of [async (): Promise<never> => { throw new Error("connection reset"); }, async () => "NOT_FOUND" as const]) {
      logged.mockClear();
      const calls: PageCalls = { recorded: [] };
      const application = new PostgresPublicationApplication(ownerRepository(), keys(), () => new Date("2026-12-21T10:00:00.000Z"), undefined, undefined, undefined, null,
        pageReader(calls, { record }));
      await expect(freePublish(application, answerWith(RESULT))).resolves.toBe("PUBLISHED");
      expect(calls.recorded).toHaveLength(1);
      const lines = logged.mock.calls.map(([line]) => String(line));
      expect(lines).toHaveLength(1);
      expect(JSON.parse(lines[0]!)).toMatchObject({ event: "api.publication.result_not_recorded", id: calls.recorded[0]!.publicationRef });
      for (const text of textsOf(RESULT)) expect(lines[0]!, text).not.toContain(text);
    }
  });

  it("an owner's Publish and a Publish that waited for its checks record it too, after the publish", async () => {
    const calls: PageCalls = { recorded: [] };
    const order: string[] = [];
    const repository = ownerRepository({ publish: async () => { order.push("publish"); return true; } });
    const page = pageReader(calls);
    const recordResult = page.recordResult!;
    const application = new PostgresPublicationApplication(repository, keys(), () => new Date("2026-12-21T10:00:00.000Z"), undefined, undefined, undefined, null,
      { ...page, recordResult: async (ref, owner, content) => { order.push("result"); return recordResult(ref, owner, content); } });
    const owned = await application.publish({ runId: RUN, answer: answerWith(RESULT), authenticated: AUTHENTICATED, grantToken: "grant-token-of-thirty-two-characters-or-more", source: SOURCE, contentCheck: allow });
    expect(owned).toMatchObject({ state: "PUBLISHED" });
    expect(order).toEqual(["publish", "result"]);
    expect(calls.recorded.map((one) => [one.publicationRef, one.ownerRef])).toEqual([[(owned as { public_ref: string }).public_ref, OWNER.ownerRef]]);

    const digest = await application.publicCopyDigest({ runId: RUN, answer: answerWith(RESULT), authenticated: AUTHENTICATED, source: SOURCE });
    expect(digest).not.toBe(await application.publicCopyDigest({ runId: RUN, answer: answerWith(), authenticated: AUTHENTICATED, source: SOURCE }));
    const waited = await application.publishWaitingDebate({
      runId: RUN, answerId: answerWith().answer_id, answerVersion: answerWith().answer_version, owner: { ...OWNER }, source: SOURCE, publicCopyDigest: digest!,
      contentCheck: allow, endCheck, lease: leaseOf(answerWith(RESULT)),
      store: { prepare: async () => ({ outcome: "PREPARED", grantTokenHash: "hash" }), publish: async () => "PUBLISHED" }
    });
    expect(waited).toEqual({ kind: "PUBLISHED" });
    expect(calls.recorded).toHaveLength(2);
    expect(calls.recorded[1]!.ownerRef).toBe(OWNER.ownerRef);
  });
});

describe("the public read merges the first result in, and serves the page without it when the row cannot be read or opened", () => {
  afterEach(() => vi.restoreAllMocks());

  async function readHarness(read: (cipher: PublicationCipher) => (publicationRef: string) => Promise<CryptoEnvelope | null>, extra: Partial<PublicPageReader> = {},
    releases: ConstructorParameters<typeof PostgresPublicationApplication>[6] = null) {
    const cipher = keys();
    const created = await cipher.create(PUBLICATION, RUN);
    const page = await pageOf(answerWith(RESULT));
    const contentCiphertext = created.encrypt(storedPublicCopyOf(page));
    created.close();
    const repository = {
      withContentLease: async <T>(_ref: string, use: (client: unknown) => Promise<T>) => use(null),
      readPublic: async () => ({ runId: RUN, publicationRef: PUBLICATION, createdAt: new Date(page.published_at), authorPseudonym: "Quiet Heron", contentCiphertext }),
      revalidatePublic: async () => true
    } as unknown as PostgresPublicationRepository;
    const calls: PageCalls = { recorded: [] };
    return new PostgresPublicationApplication(repository, cipher, () => new Date(), repository, undefined, undefined, releases, { ...pageReader(calls, { read: read(cipher) }), ...extra });
  }
  const sealedWith = (cipher: PublicationCipher, value: unknown) => async (): Promise<CryptoEnvelope> => {
    const prepared = await cipher.open(PUBLICATION, RUN);
    try { return prepared.encrypt(value); } finally { prepared.close(); }
  };

  it("the page shows the result its row holds", async () => {
    const application = await readHarness((cipher) => sealedWith(cipher, RESULT));
    expect((await application.readPublicDebate(PUBLICATION))?.result).toEqual(RESULT);
  });

  // The one-company work joined with this one: the page's one-company fact (its run's receipt) and its first result (its own row) are read
  // side by side, and a dig's copy moves each by its own rule.
  it("a one-company debate's page shows its result and says one company; a several-company dig's copy drops the fact and brings its own result", async () => {
    const releases = { ownReleaseKey: "r1-000000000000", readRunReleaseKey: async () => null, readRunOneCompany: async (runId: string) => runId === RUN };
    let sealer: PublicationCipher | null = null;
    const first = (cipher: PublicationCipher) => { sealer = cipher; return sealedWith(cipher, RESULT); };
    const alone = await (await readHarness(first, {}, releases)).readPublicDebate(PUBLICATION);
    expect(alone).toMatchObject({ one_company: true, result: RESULT });
    const answered = (extra: Record<string, unknown>) => ({ v: 1, segments: ["Bake it in two doughs, with more flour."], written_at: "2026-12-21T11:00:00.000Z", result: LATER, ...extra });
    const withCopy = async (copy: unknown) => (await readHarness(first, { readUpdates: async () => [updateRow(1, await sealedWith(sealer!, copy)())] }, releases))
      .readPublicDebate(PUBLICATION);
    const own = await withCopy(answered({ one_company: true }));
    expect(own).toMatchObject({ one_company: true, result: LATER, main_answer_update: { one_company: true } });
    const several = await withCopy(answered({}));
    expect(several).toMatchObject({ result: LATER });
    expect(several).not.toHaveProperty("one_company");
    expect(several!.main_answer_update).not.toHaveProperty("one_company");
  });

  describe("a page staff corrected (fix round 2): its first result goes at once; a result rebuilt after a dig keeps its own rules", () => {
    /** The page as the harness reads it, with `overlay` (each correction's text sealed under the page's key) and `copies` (sealed main-answer copies). */
    async function corrected(input: Readonly<{ corrections?: readonly Readonly<{ piece_kind: "SNAPSHOT" | "UPDATE" | "REPORT"; piece_key: string; pointer: string; text: string }>[];
      copies?: readonly unknown[] }>) {
      let sealer: PublicationCipher | null = null;
      const seal = async (value: unknown) => sealedWith(sealer!, value)();
      const application = await readHarness((cipher) => { sealer = cipher; return sealedWith(cipher, RESULT); }, {
        readOverlay: async () => ({ changed: (input.corrections ?? []).length > 0, corrections: await Promise.all((input.corrections ?? []).map(async (correction) => ({
          piece_kind: correction.piece_kind, piece_key: correction.piece_key, pointer: correction.pointer, content: await seal({ text: correction.text }) }))) }),
        readUpdates: async () => Promise.all((input.copies ?? []).map(async (copy, index) => ({ ...updateRow(index + 1, null), content: await seal(copy) as never })))
      });
      return application.readPublicDebate(PUBLICATION);
    }
    const copy = (result?: unknown) => ({ v: 1, segments: ["Bake it in two doughs, with more flour."], written_at: "2026-12-21T11:00:00.000Z", ...(result === undefined ? {} : { result }) });
    const UPDATE_ID = "c6000000-0000-4000-8000-000000000001";

    it("(a) no correction: the first result is shown", async () => {
      expect((await corrected({}))?.result).toEqual(RESULT);
    });

    it("(b) any correction of the first copy, even one far from the result: the page serves no first result, at once", async () => {
      const page = await corrected({ corrections: [{ piece_kind: "SNAPSHOT", piece_key: PUBLICATION, pointer: "/question", text: "What should a home panettone weigh?" }] });
      expect(page?.question).toBe("What should a home panettone weigh?");
      expect(page).not.toHaveProperty("result");
    });

    it("(c) a correction only of a main-answer copy or of a report: the first result is still shown", async () => {
      const page = await corrected({ copies: [copy()], corrections: [
        { piece_kind: "UPDATE", piece_key: UPDATE_ID, pointer: "/segments/0", text: "Bake it in two doughs." },
        { piece_kind: "REPORT", piece_key: "1", pointer: "/answer/segments/0", text: "A corrected report line." }] });
      expect(page?.main_answer_update?.segments).toEqual([{ text: "Bake it in two doughs." }]);
      expect(page?.result).toEqual(RESULT);
    });

    it("(d) a dig's rebuilt result with the first copy corrected: the rebuilt one shows, under its own corrections; one they break shows none, never the first", async () => {
      const SNAPSHOT_FIX = { piece_kind: "SNAPSHOT", piece_key: PUBLICATION, pointer: "/question", text: "What should a home panettone weigh?" } as const;
      expect((await corrected({ copies: [copy(LATER)], corrections: [SNAPSHOT_FIX] }))?.result).toEqual(LATER);
      const fixedLine = { piece_kind: "UPDATE", piece_key: UPDATE_ID, pointer: "/result/parts/0/lines/0", text: "Strong flour: 280 g" } as const;
      const shown = await corrected({ copies: [copy(LATER)], corrections: [SNAPSHOT_FIX, fixedLine] });
      expect(shown?.result?.parts[0]?.lines[0]).toBe("Strong flour: 280 g");
      // A correction that the result's shape refuses (a line past its bound): the page has no result, not the first one.
      const broken = await corrected({ copies: [copy(LATER)], corrections: [SNAPSHOT_FIX, { ...fixedLine, text: "x".repeat(401) }] });
      expect(broken).not.toHaveProperty("result");
    });
  });

  it("the row is read beside the page's other copies, not after them: the page's changes wait here until the result was asked for", async () => {
    let asked!: () => void;
    const resultAsked = new Promise<void>((resolve) => { asked = resolve; });
    const never = new Promise<never>((_resolve, reject) => setTimeout(() => reject(new Error("the result was not asked for meanwhile")), 500));
    never.catch(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const application = await readHarness((cipher) => { const read = sealedWith(cipher, RESULT); return async () => { asked(); return read(); }; },
      { readUpdates: async () => { await Promise.race([resultAsked, never]); return []; } });
    expect((await application.readPublicDebate(PUBLICATION))?.result).toEqual(RESULT);
  });

  it("a row that cannot be read, does not open, or is not a result: the page without a result, no throw, a code-only line for a failed read", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const other = keys();
    await (await other.create(PUBLICATION, RUN)).close();
    for (const read of [
      () => async (): Promise<never> => { throw new Error("connection reset"); },
      () => sealedWith(other, RESULT),
      (cipher: PublicationCipher) => sealedWith(cipher, { parts: [] }),
      () => async () => null
    ]) {
      const application = await readHarness(read);
      const page = await application.readPublicDebate(PUBLICATION);
      expect(page).not.toBeNull();
      expect(page).not.toHaveProperty("result");
      expect(page!.question).toBe(answerWith().question_line);
    }
    const lines = logged.mock.calls.map(([line]) => JSON.parse(String(line)) as { event: string });
    expect(lines.map((line) => line.event)).toEqual(["api.publication.result_unread", "api.publication.result_unread"]);
  });
});

describe("the mock's public scene", () => {
  it("the page of a later school start shows a result that passes the contract, whole", () => {
    expect(DebateResultSchema.safeParse(PUBLIC_RESULT).success).toBe(true);
    const page = seedPublicDebates().find((one) => one.public_ref === PUBLIC_REF_AUTHOR_GONE);
    const parsed = PublicDebateSchema.safeParse(page);
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    expect(parsed.data?.result).toEqual(PUBLIC_RESULT);
    // Only that page: the others read as before.
    expect(seedPublicDebates().filter((one) => "result" in one).map((one) => one.public_ref)).toEqual([PUBLIC_REF_AUTHOR_GONE]);
  });

  // Task 5 (gate): the mock plays the API's rule of fix round 2, so the owner can see on the mock that a page whose first copy staff
  // corrected shows no result (/__mock/review … step=CORRECT). Every mock correction is a pointer into the first copy.
  it("a page whose first copy staff corrected shows no result; an uncorrected page keeps it", () => {
    const page = seedPublicDebates().find((one) => one.public_ref === PUBLIC_REF_AUTHOR_GONE)!;
    expect(publicPageAfterCorrection(page, false)).toEqual(page);
    const corrected = publicPageAfterCorrection(page, true);
    expect(corrected).not.toHaveProperty("result");
    expect(corrected).toEqual(Object.fromEntries(Object.entries(page).filter(([key]) => key !== "result")));
    expect(PublicDebateSchema.safeParse(corrected).success).toBe(true);
    // The seed itself is never changed.
    expect(page.result).toEqual(PUBLIC_RESULT);
    const server = readFileSync(resolve(import.meta.dirname, "../../tools/v4-mock-api/server.ts"), "utf8");
    expect(server).toContain("return { ...publicPageAfterCorrection(copy, row.corrected.size > 0), changed_after_review: true };");
  });
});

describe("final review C-M5: the mock's public report freezes the page's result", () => {
  it("a report written on the page with a result carries that result, a copy; a later change of the page's result leaves it", () => {
    const page = structuredClone(seedPublicDebates().find((one) => one.public_ref === PUBLIC_REF_AUTHOR_GONE)!) as Record<string, unknown>;
    const report = writtenReport(1, "2026-12-21T10:00:00.000Z", page.result);
    expect(report.result).toEqual(PUBLIC_RESULT);
    // The page and its report together, as the click test sees them once "Write my report" is pressed there (check.ts presses it).
    const both = PublicDebateSchema.safeParse({ ...page, reports: [report] });
    expect(both.success, JSON.stringify(both.error?.issues)).toBe(true);
    expect(both.data!.result).toEqual(PUBLIC_RESULT);
    expect((both.data!.reports![0] as { result?: unknown }).result).toEqual(PUBLIC_RESULT);
    (page.result as { parts: { lines: string[] }[] }).parts[0]!.lines[0] = "Changed after the report was written";
    expect(report.result).toEqual(PUBLIC_RESULT);
    // A page without a result: its report has none, as before.
    expect(writtenReport(2, "2026-12-21T10:00:00.000Z")).not.toHaveProperty("result");
    const server = readFileSync(resolve(import.meta.dirname, "../../tools/v4-mock-api/server.ts"), "utf8");
    expect(server).toContain("writtenReport(version, iso(Date.now()), mockReviewed(debate).result)");
  });
});

describe("decision 36's sweep takes the result beside a purged first copy (0276)", () => {
  const REF = "e6000000-0000-4000-8000-0000000000a1";
  const cipher = keys();
  const withKey = async <T,>(publicationRef: string, runId: string, use: (cipher: Awaited<ReturnType<PublicationCipher["open"]>>) => T): Promise<T> => {
    const opened = await cipher.open(publicationRef, runId);
    try { return use(opened); } finally { opened.close(); }
  };

  it("runs right after the pass's pieces, after a first copy's purge; a failure is logged with its code and the next pass takes what is left", async () => {
    const prepared = await cipher.create(REF, RUN);
    const content = prepared.encrypt({ question: "Should the ferry keep running in winter?" });
    prepared.close();
    const calls: string[] = [];
    const logged: Array<readonly [string, Record<string, unknown>]> = [];
    let dues: unknown[] = [{ publication_ref: REF, run_id: RUN, piece_kind: "SNAPSHOT", piece_id: REF, mode: "BAKED", up_to_revision: 3, content, corrections: [] }];
    const results = [Object.assign(new Error("deadlock detected"), { code: "40P01" }), 1];
    const repository = {
      deleteWordsDue: async () => 0,
      readPurgeDue: async () => { const due = dues; dues = []; return due as never; },
      purge: async (input: Readonly<{ pieceKind: string }>) => { calls.push(`purge:${input.pieceKind}`); return "PURGED" as const; },
      purgeResults: async (limit: number) => {
        calls.push(`results:${limit}`);
        const next = results.shift();
        if (next instanceof Error) throw next;
        return next as number;
      }
    };
    const pass = () => sweepPublicReviewPurge({ repository, withKey, log: (event, detail) => logged.push([event, detail]) });
    expect(await pass()).toEqual({ purged: 1, words: 0, results: 0 });
    expect(calls).toEqual(["purge:SNAPSHOT", "results:50"]);
    expect(logged).toEqual([["PUBLIC_RESULT_NOT_PURGED", { code: "40P01" }]]);
    // The next pass has no piece due, and still takes the result the failed one left.
    expect(await pass()).toEqual({ purged: 0, words: 0, results: 1 });
    expect(calls).toEqual(["purge:SNAPSHOT", "results:50", "results:50"]);
    expect(logged).toHaveLength(1);
  });
});
