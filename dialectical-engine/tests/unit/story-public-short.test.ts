import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PUBLIC_STORY_NOT_CHECKED_BADGE,
  PublicDebateSchema,
  PublicStoryShortSchema,
  STORY_NOT_CHECKED_RESERVATION,
  StoryBodySchema,
  type PublicStoryShort,
  type StoryBody
} from "@debateai/contract";
import { TypedDomainError } from "@debateai/kernel";
import {
  MemoryPublicationKeyStore,
  PublicationCipher,
  loadKek,
  type CryptoEnvelope
} from "../../packages/crypto/src/index.js";
import type { PostgresPublicationRepository } from "@debateai/db";
import {
  PostgresPublicationApplication,
  type PublicationStoryReader
} from "../../apps/api/src/publications.js";
import { publicDebateOfStoredCopy } from "../../apps/api/src/public-tree.js";
import type { AuthenticatedSession } from "../../apps/api/src/sessions.js";
import { publicStoryNotChecked, toPublicStoryShort } from "../../packages/story/src/public.js";
import { countStoryPositions, morePathsWords } from "../../apps/ui/lib/v3/storyWords.js";
import publicEnglish from "../../apps/ui/messages/en/public.json" with { type: "json" };
import { buildFairShapedAnswer } from "../support/v2uiFixtures.js";
import { STORY_TEST_ANSWER_ID, STORY_TEST_BODY, storedStoryRecord } from "../support/storyApiFixtures.js";

const RUN_ID = "11111111-1111-4111-8111-111111111111";

const OLD_SNAPSHOT = {
  public_ref: "22222222-2222-4222-8222-222222222222",
  author_pseudonym: "Stable Public Name",
  question: "Should the public see this?",
  published_at: "2026-08-24T00:00:00.000Z",
  answer: {
    terminal: "SERVED",
    verdict: "SUPPORTED",
    verdict_available: true,
    confidence_band: "FULL",
    summary_segments: [{ text: "Only presentation text crosses the boundary." }],
    badges: [], residual_objections: [], reversal_point: "Contrary public evidence",
    as_of: "2026-08-24T00:00:00.000Z"
  }
} as const;

const SHORT: PublicStoryShort = {
  headline: STORY_TEST_BODY.short.headline,
  summary: STORY_TEST_BODY.short.summary,
  confidence: STORY_TEST_BODY.short.confidence,
  paths: STORY_TEST_BODY.short.paths,
  change: STORY_TEST_BODY.short.change,
  reviewer_note: null
};

const REQUEST_ID = `request:${randomUUID()}`;

afterEach(() => {
  vi.restoreAllMocks();
});

const authenticated = Object.freeze({
  session: Object.freeze({
    asker_id: "owner:44444444-4444-4444-8444-444444444444",
    session_id: "55555555-5555-4555-8555-555555555555",
    caller_scope: "ASKER" as const,
    ownership_provenance: "server_session" as const,
    provisional_identity_model: false as const
  }),
  userId: "66666666-6666-4666-8666-666666666666",
  ownerRef: "44444444-4444-4444-8444-444444444444",
  tokenHash: "sha256:session",
  csrfTokenHash: "sha256:csrf",
  authKind: "cookie" as const
}) satisfies AuthenticatedSession;

/** The run's question language as the publication repository reads it (core.run.argument_language_tag). */
type LanguageTagReader = (runId: string, userId: string, ownerRef: string) => Promise<string | null>;

async function publishWith(
  stories: PublicationStoryReader | undefined,
  readArgumentLanguageTag: LanguageTagReader = async () => "ro"
) {
  const cipher = new PublicationCipher(new MemoryPublicationKeyStore(loadKek(Buffer.alloc(32, 0xd3))));
  let stored: Readonly<{ publicationRef: string; runId: string; contentCiphertext: CryptoEnvelope }> | null = null;
  const repository = {
    preflightGrant: async () => true,
    // Security review F2 (0171): not a dig, so it may be published.
    readRunIsDig: async () => false,
    readAuthorPseudonym: async () => "Stable Public Name",
    readArgumentLanguageTag,
    // V4 start step, Task 75d: the run's reading level, copied with the language (none here: asked without one).
    readRunReadingLevel: async () => null,
    prepareKeyProvision: async () => true,
    publish: async (input: Readonly<{ publicationRef: string; runId: string; contentCiphertext: CryptoEnvelope }>) => {
      stored = { publicationRef: input.publicationRef, runId: input.runId, contentCiphertext: input.contentCiphertext };
      return true;
    },
    abandonKeyProvision: async () => true,
    readOwnedVisibility: async () => ({ state: "PRIVATE", publicRef: null }),
    readPublic: async () => null
  } as unknown as PostgresPublicationRepository;
  const application = stories === undefined
    ? new PostgresPublicationApplication(repository, cipher, () => new Date("2026-09-26T12:00:00.000Z"))
    : new PostgresPublicationApplication(repository, cipher, () => new Date("2026-09-26T12:00:00.000Z"), repository, stories);
  const transition = await application.publish({
    contentCheck: { check: async () => ({ outcome: "ALLOW" }) },
    runId: RUN_ID,
    answer: buildFairShapedAnswer({ run_ref: RUN_ID, answer_id: STORY_TEST_ANSWER_ID }),
    authenticated,
    grantToken: "g".repeat(43),
    source: { ip: "192.0.2.1", userAgent: "story test", requestId: REQUEST_ID }
  });
  expect(transition?.state).toBe("PUBLISHED");
  const snapshot = stored as Readonly<{ publicationRef: string; runId: string; contentCiphertext: CryptoEnvelope }> | null;
  if (snapshot === null) throw new TypeError("STORY_TEST_SNAPSHOT_MISSING");
  const prepared = await cipher.open(snapshot.publicationRef, snapshot.runId);
  try {
    // The stored copy holds no author name; it is read as the page reads it, with the account's.
    const read = publicDebateOfStoredCopy(prepared.decrypt(snapshot.contentCiphertext), "Stable Public Name");
    if (!read.success) throw read.error;
    return read.data;
  } finally {
    prepared.close();
  }
}

describe("public short story contract (spec §10)", () => {
  it("still parses every snapshot published before the story existed", () => {
    expect(PublicDebateSchema.parse(OLD_SNAPSHOT).story_short).toBeUndefined();
  });

  it("parses a snapshot that carries a short story", () => {
    expect(PublicDebateSchema.parse({ ...OLD_SNAPSHOT, story_short: SHORT }).story_short).toEqual(SHORT);
  });

  it("refuses a short story with a field the contract does not name", () => {
    expect(PublicStoryShortSchema.safeParse({ ...SHORT, long: STORY_TEST_BODY.long }).success).toBe(false);
    expect(PublicDebateSchema.safeParse({ ...OLD_SNAPSHOT, story_short: { ...SHORT, answer_id: "x" } }).success).toBe(false);
  });

  it("refuses a short story without its confidence sentence (R1)", () => {
    const { confidence: _left, ...withoutConfidence } = SHORT;
    expect(PublicStoryShortSchema.safeParse(withoutConfidence).success).toBe(false);
  });

  it("parses an old snapshot without a language and a new one with the question's language (R2)", () => {
    expect(PublicDebateSchema.parse(OLD_SNAPSHOT).language).toBeUndefined();
    expect(PublicDebateSchema.parse({ ...OLD_SNAPSHOT, language: "ro" }).language).toBe("ro");
    expect(PublicDebateSchema.parse({ ...OLD_SNAPSHOT, language: "und", story_short: SHORT }).language).toBe("und");
    // Still strict, and the tag is a bounded string, never an object or an empty value.
    expect(PublicDebateSchema.safeParse({ ...OLD_SNAPSHOT, language: "" }).success).toBe(false);
    expect(PublicDebateSchema.safeParse({ ...OLD_SNAPSHOT, language: "x".repeat(36) }).success).toBe(false);
    expect(PublicDebateSchema.safeParse({ ...OLD_SNAPSHOT, language: { tag: "ro" } }).success).toBe(false);
    expect(PublicDebateSchema.safeParse({ ...OLD_SNAPSHOT, argument_language: "ro" }).success).toBe(false);
  });

  it("refuses the checker's reservation: it stays owner-only", () => {
    expect(PublicStoryShortSchema.safeParse({ ...SHORT, reservation: null }).success).toBe(false);
    expect(PublicStoryShortSchema.safeParse({ ...SHORT, reservation: "P7 comes from one source." }).success).toBe(false);
  });

  /**
   * Final review, Important 2: the public page shows the gentle catalogue line
   * for a story the checker was not fully satisfied with, as the owner's page
   * and the PDF do. Only a flag crosses: never the checker's own text.
   */
  it("parses a short story with and without the double-checked flag, and nothing but a boolean in it", () => {
    // Old snapshots, and READY stories, carry no flag.
    expect(PublicDebateSchema.parse({ ...OLD_SNAPSHOT, story_short: SHORT }).story_short?.double_checked).toBeUndefined();
    expect(PublicStoryShortSchema.parse({ ...SHORT, double_checked: false }).double_checked).toBe(false);
    expect(PublicDebateSchema.parse({ ...OLD_SNAPSHOT, story_short: { ...SHORT, double_checked: false } }).story_short)
      .toEqual({ ...SHORT, double_checked: false });
    for (const refused of ["no", "Parts of this summary could not be fully double-checked.", 0, null, { checked: false }]) {
      expect(PublicStoryShortSchema.safeParse({ ...SHORT, double_checked: refused }).success).toBe(false);
    }
  });
});

/**
 * The public limits mirror the story body's (fix round 1, minor 2). A
 * published snapshot is parsed on every public read, so the two must never
 * drift: each probe sits at a limit or one past it, and the public schema and
 * the body schema must agree on it, at the spec's own limits.
 */
describe("public short story limits", () => {
  const at = (length: number): string => "x".repeat(length);
  const refs = (count: number): string[] => Array.from({ length: count }, (_, index) => `node:${String(index)}`);
  const path = STORY_TEST_BODY.short.paths[0]!;
  const paths = (count: number): PublicStoryShort["paths"] =>
    Array.from({ length: count }, (_, index) => ({ ...path, position_ref: `node:position-${String(index)}` }));
  const probes: readonly (readonly [string, Partial<PublicStoryShort>, boolean])[] = [
    ["a headline of 1000 characters", { headline: at(1000) }, true],
    ["a headline of 1001 characters", { headline: at(1001) }, false],
    ["a blank headline", { headline: "   " }, false],
    ["a summary of 6000 characters", { summary: at(6000) }, true],
    ["a summary of 6001 characters", { summary: at(6001) }, false],
    ["a confidence sentence of 2000 characters", { confidence: at(2000) }, true],
    ["a confidence sentence of 2001 characters", { confidence: at(2001) }, false],
    ["a blank confidence sentence", { confidence: "   " }, false],
    ["no path", { paths: [] }, false],
    ["8 paths", { paths: paths(8) }, true],
    ["9 paths", { paths: paths(9) }, false],
    ["a path line of 2000 characters", { paths: [{ ...path, line: at(2000) }] }, true],
    ["a path line of 2001 characters", { paths: [{ ...path, line: at(2001) }] }, false],
    ["a path citing 40 points", { paths: [{ ...path, node_refs: refs(40) }] }, true],
    ["a path citing 41 points", { paths: [{ ...path, node_refs: refs(41) }] }, false],
    ["a fate outside the four", { paths: [{ ...path, fate: "MAYBE" as never }] }, false],
    ["a change text of 3000 characters", { change: { text: at(3000), node_refs: [] } }, true],
    ["a change text of 3001 characters", { change: { text: at(3001), node_refs: [] } }, false],
    ["a reviewer's note of 8000 characters", { reviewer_note: { text: at(8000), node_refs: [] } }, true],
    ["a reviewer's note of 8001 characters", { reviewer_note: { text: at(8001), node_refs: [] } }, false]
  ];

  it.each(probes)("agrees with the story body on %s", (_name, change, accepted) => {
    const probe = { ...SHORT, ...change };
    const body: StoryBody = {
      ...STORY_TEST_BODY,
      short: {
        headline: probe.headline, summary: probe.summary, confidence: probe.confidence,
        paths: probe.paths, change: probe.change
      },
      reviewer_note: probe.reviewer_note
    };
    expect(StoryBodySchema.safeParse(body).success).toBe(accepted);
    expect(PublicStoryShortSchema.safeParse(probe).success).toBe(accepted);
  });
});

describe("toPublicStoryShort", () => {
  it("copies only the short fields of a READY story, with no reservation", () => {
    expect(toPublicStoryShort(storedStoryRecord())).toEqual(SHORT);
  });

  it("carries the reviewer's note and no owner-only field: no reservation, lineage, point numbers, verdict basis or pack", () => {
    const note = { text: "The rent could be lower in a cheaper district.", node_refs: ["node:defeater"] };
    const stored = storedStoryRecord({ body: { ...STORY_TEST_BODY, reviewer_note: note } });
    const short = toPublicStoryShort(stored);
    expect(short?.reviewer_note).toEqual(note);
    expect(Object.keys(short ?? {}).sort()).toEqual(["change", "confidence", "headline", "paths", "reviewer_note", "summary"]);
    const text = JSON.stringify(short);
    expect(text).not.toContain(stored.packFingerprint!);
    expect(text).not.toContain(stored.storytellerLineage!.model_id);
    expect(text).not.toContain(stored.checkerLineage!.model_id);
    expect(text).not.toContain("\"P1\"");
    expect(text).not.toContain(stored.verdictBasis!.trigger);
    // The long story and the reasons are for the full report only.
    expect(text).not.toContain(STORY_TEST_BODY.why.reasons[0]!.text);
    expect(text).not.toContain(STORY_TEST_BODY.long.sections[0]!.paragraphs[0]!.text);
  });

  it("publishes a READY_WITH_RESERVATION story as not fully double-checked, without the checker's reservation", () => {
    const short = toPublicStoryShort(storedStoryRecord({
      outcome: "READY_WITH_RESERVATION", reservation: "P7, the rent figure, comes from one source."
    }));
    // Final review, Important 2: the flag the public page's gentle line reads.
    expect(short).toEqual({ ...SHORT, double_checked: false });
    expect(Object.keys(short ?? {}).sort())
      .toEqual(["change", "confidence", "double_checked", "headline", "paths", "reviewer_note", "summary"]);
    expect(JSON.stringify(short)).not.toContain("the rent figure");
    expect(JSON.stringify(short)).not.toContain("P7");
  });

  it("publishes a READY story with no double-checked flag at all", () => {
    expect("double_checked" in (toPublicStoryShort(storedStoryRecord()) ?? {})).toBe(false);
  });

  it("publishes nothing for a FAILED story", () => {
    expect(toPublicStoryShort(storedStoryRecord({ outcome: "FAILED", failureCode: "STORY_WRITE_REJECTED", body: null }))).toBeNull();
  });

  it("never publishes the backup storyteller's record (engine redesign R1d): the short story is the same with or without it", () => {
    const backup = { code: "STORY_BACKUP_USED", signal: "TOO_SLOW", firstModel: "provider:openai" } as const;
    const withBackup = toPublicStoryShort(storedStoryRecord({ backup }));
    expect(withBackup).toEqual(toPublicStoryShort(storedStoryRecord()));
    expect(JSON.stringify(withBackup)).not.toMatch(/STORY_BACKUP_USED|TOO_SLOW|backup|firstModel/u);
  });
});

describe("publish copies the short story", () => {
  it("copies a ready story into the snapshot and asks for the published answer's own version", async () => {
    const readStoryShort = vi.fn(async () => SHORT);
    const debate = await publishWith({ readStoryShort });
    expect(debate.story_short).toEqual(SHORT);
    expect(readStoryShort).toHaveBeenCalledWith({
      answerId: STORY_TEST_ANSWER_ID, answerVersion: 1, ownerRef: authenticated.ownerRef
    });
  });

  it("marks a story nobody could check among the snapshot's answer badges, beside its double_checked false, and only such a story", async () => {
    const reserved = { ...SHORT, double_checked: false };
    // The published answer's own badges, as every snapshot carries them.
    const own = (await publishWith({ readStoryShort: async () => reserved })).answer.badges;
    expect(own).not.toContain(PUBLIC_STORY_NOT_CHECKED_BADGE);
    const marked = await publishWith({ readStoryShort: async () => reserved, readStoryNotChecked: async () => true });
    expect(marked.story_short).toEqual(reserved);
    expect(marked.answer.badges).toEqual([...own, PUBLIC_STORY_NOT_CHECKED_BADGE]);
    // A story a checker objected to, a checked story, or a read that fails: no mark.
    expect((await publishWith({ readStoryShort: async () => reserved, readStoryNotChecked: async () => false })).answer.badges).toEqual(own);
    expect((await publishWith({ readStoryShort: async () => SHORT, readStoryNotChecked: async () => true })).answer.badges).toEqual(own);
    expect((await publishWith({ readStoryShort: async () => reserved, readStoryNotChecked: async () => { throw new Error("read failed"); } })).answer.badges)
      .toEqual(own);
  });

  it("publicStoryNotChecked: a READY_WITH_RESERVATION story whose reservation is the not-checked code, with a body", () => {
    expect(publicStoryNotChecked(storedStoryRecord({ outcome: "READY_WITH_RESERVATION", reservation: STORY_NOT_CHECKED_RESERVATION }))).toBe(true);
    expect(publicStoryNotChecked(storedStoryRecord({ outcome: "READY_WITH_RESERVATION", reservation: "P7 comes from one source." }))).toBe(false);
    expect(publicStoryNotChecked(storedStoryRecord())).toBe(false);
  });

  it("keeps today's snapshot when there is no ready story", async () => {
    const debate = await publishWith({ readStoryShort: async () => null });
    expect("story_short" in debate).toBe(false);
    expect(debate.answer.summary_segments).toEqual([{ text: "The served answer prose." }]);
  });

  it("logs nothing when there is simply no ready story", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await publishWith({ readStoryShort: async () => null });
    expect(logged).not.toHaveBeenCalled();
  });

  it.each([
    ["a typed error logs its code", new TypedDomainError("STORY_ROW_INVALID", "row for question about my rent"), "STORY_ROW_INVALID"],
    ["an untyped error logs its class name", new TypeError("story store down reading my rent question"), "TypeError"],
    ["a thrown non-error logs a fixed code", "my rent question", "UNEXPECTED_ERROR"],
    ["an error named with free text logs a fixed code", Object.assign(new Error("x"), { name: "about my rent" }), "UNEXPECTED_ERROR"]
  ])("never lets a story read failure block publishing: %s, never the message", async (_name, thrown, diagnostic) => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const debate = await publishWith({ readStoryShort: async () => { throw thrown; } });
    expect("story_short" in debate).toBe(false);
    expect(logged).toHaveBeenCalledTimes(1);
    const line = String(logged.mock.calls[0]?.[0]);
    expect(line).not.toContain("rent");
    expect(JSON.parse(line)).toEqual({
      event: "api.publication.story_not_published", requestId: REQUEST_ID, diagnostic
    });
  });

  it("publishes without a story when the reader answers with something the public schema refuses", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const malformed = { ...SHORT, reservation: "P7, the rent figure, comes from one source." } as unknown as PublicStoryShort;
    const debate = await publishWith({ readStoryShort: async () => malformed });
    expect("story_short" in debate).toBe(false);
    expect(logged).toHaveBeenCalledTimes(1);
    const line = String(logged.mock.calls[0]?.[0]);
    expect(line).not.toContain("rent");
    expect(JSON.parse(line)).toEqual({
      event: "api.publication.story_not_published", requestId: REQUEST_ID, diagnostic: "STORY_PUBLIC_SHORT_REFUSED"
    });
  });

  it("publishes exactly as before when no reader is composed", async () => {
    const debate = await publishWith(undefined);
    expect("story_short" in debate).toBe(false);
  });
});

describe("publish copies the question's language from the run (R2, spec §14.3)", () => {
  it("copies the run's tag into the snapshot, read for the published run and its owner", async () => {
    const readArgumentLanguageTag = vi.fn(async () => "ro");
    const debate = await publishWith({ readStoryShort: async () => SHORT }, readArgumentLanguageTag);
    expect(debate.language).toBe("ro");
    expect(readArgumentLanguageTag).toHaveBeenCalledWith(RUN_ID, authenticated.userId, authenticated.ownerRef);
  });

  it("copies the language even when there is no story yet, and keeps und as it is", async () => {
    expect((await publishWith(undefined, async () => "ro")).language).toBe("ro");
    expect((await publishWith(undefined, async () => "und")).language).toBe("und");
  });

  it("publishes without a language when the run has none", async () => {
    const debate = await publishWith(undefined, async () => null);
    expect("language" in debate).toBe(false);
  });

  it("never lets a language read failure block publishing, and logs a code, never text", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const debate = await publishWith({ readStoryShort: async () => SHORT }, async () => {
      throw new TypeError("could not read the language of my rent question");
    });
    expect("language" in debate).toBe(false);
    expect(debate.story_short).toEqual(SHORT);
    expect(logged).toHaveBeenCalledTimes(1);
    const line = String(logged.mock.calls[0]?.[0]);
    expect(line).not.toContain("rent");
    expect(JSON.parse(line)).toEqual({
      event: "api.publication.language_not_published", requestId: REQUEST_ID, diagnostic: "TypeError"
    });
  });

  it("publishes without a language when the stored tag is not one the snapshot can carry", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const debate = await publishWith(undefined, async () => "x".repeat(40));
    expect("language" in debate).toBe(false);
    expect(JSON.parse(String(logged.mock.calls[0]?.[0]))).toEqual({
      event: "api.publication.language_not_published", requestId: REQUEST_ID, diagnostic: "LANGUAGE_TAG_REFUSED"
    });
  });
});

describe("story words", () => {
  it("counts positions the way the story does: nodes with no outgoing edge of any kind", () => {
    // Pre-flight ruling (2026-09-26), self-loop exemption confirmed in fix
    // round 1: a position is a maker root. `b` argues about `a`, `c` undercuts
    // an arrow, and `e` argues about a point the snapshot does not carry, so
    // none of them is a position. `d`'s only edge refers to itself, which is
    // not an argument about another point, so `d` still is one.
    const nodes = [{ node_id: "a" }, { node_id: "b" }, { node_id: "c" }, { node_id: "d" }, { node_id: "e" }];
    const edges = [
      { from_node_ref: "b", target_kind: "NODE" as const, target_ref: "a" },
      { from_node_ref: "c", target_kind: "EDGE" as const, target_ref: "edge:1" },
      { from_node_ref: "d", target_kind: "NODE" as const, target_ref: "d" },
      { from_node_ref: "e", target_kind: "NODE" as const, target_ref: "gone" }
    ];
    expect(countStoryPositions(nodes, edges)).toBe(2);
  });

  it("says how many positions the short version left out, from the catalogue it is handed", () => {
    expect(morePathsWords(0, publicEnglish, "en")).toBeNull();
    expect(morePathsWords(1, publicEnglish, "en")).toBe("and 1 more");
    expect(morePathsWords(4, publicEnglish, "en")).toBe("and 4 more");
  });
});
