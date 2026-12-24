/**
 * The debate's owner and the version that can go public (apps/api/src/cleaned-version/own.ts): what they are shown, what a press of Make
 * public is bound to, and when a private text of theirs may stand on a page some details were taken out of. The store is a fake; the real
 * one, with the publish itself, is in tests/integration/cleaned-version-publish.test.ts.
 */
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import type { CleanedVersionOwn, Pool } from "@debateai/db";
import { cleanedVersionShownOf, cleanedVersionsOf } from "../../apps/api/src/cleaned-version/own.js";
import type { KeptVersion } from "../../apps/api/src/cleaned-version/prepare.js";

const ASKER = { ownerRef: "44444444-4444-4444-8444-444444444444", runId: "11111111-1111-4111-8111-111111111111" };
const PROPOSAL = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", PAGE = "77777777-7777-4777-8777-777777777777";
const [OWN_COPY, CLEANED, OTHER] = ["a".repeat(64), "b".repeat(64), "c".repeat(64)];
const kept = { cleaned_digest: CLEANED, language: "en", dropped_sources: [{ title: "Her page", site: "her.example", link: null }],
  changes: [{ kind: "QUESTION", reason: "PRIVATE_PERSON", before: "Ilinca Vrabiescu bakes", after: "the tenant bakes" }],
  version: { details: [{ id: "TENANT", reason: "PRIVATE_PERSON", role: "TENANT", forms: ["Ilinca Vrabiescu"] }] } } as unknown as KeptVersion;
const row = (change: Partial<CleanedVersionOwn>): CleanedVersionOwn => ({ proposal_id: PROPOSAL, state: "OFFERED", outcome: "READY", copy_digest: OWN_COPY, accepted_digest: null,
  publication_ref: null, content: {} as never, ...change }) as CleanedVersionOwn;
function owned(own: CleanedVersionOwn | null) {
  const answers: unknown[] = [];
  const versions = cleanedVersionsOf(null as unknown as Pool, { readOwn: async () => own, readOwnList: async () => [], readPublicMark: async () => null,
    answerOwn: async (given: unknown) => { answers.push(given); return "RECORDED"; } } as never, async () => kept);
  return { versions, answers };
}

describe("what the owner is shown", () => {
  it.each<readonly [string, Partial<CleanedVersionOwn>, string]>([
    ["it is being prepared", { state: "PREPARING", outcome: null }, "PREPARING"], ["it is ready", {}, "OFFERED"], ["they said yes", { state: "ACCEPTED" }, "ACCEPTED"],
    ["it cannot be made", { state: "NOT_POSSIBLE", outcome: "CANNOT" }, "NOT_POSSIBLE"], ["they kept it private", { state: "KEPT_PRIVATE" }, "NONE"],
    ["the debate moved past it", { state: "OUT_OF_DATE" }, "NONE"], ["it is public", { state: "PUBLISHED" }, "NONE"]
  ])("%s", (_what, change, state) => { expect(cleanedVersionShownOf(row(change), kept).state).toBe(state); });

  it("each change with its reason, and nothing of what the details are", () => {
    const shown = cleanedVersionShownOf(row({}), kept);
    expect(shown).toEqual({ state: "OFFERED", proposal_id: PROPOSAL, changes: [{ reason: "PRIVATE_PERSON", before: "Ilinca Vrabiescu bakes", after: "the tenant bakes" }],
      dropped_sources: [{ title: "Her page", site: "her.example", link: null }] });
  });
});

describe("what a press of Make public is bound to", () => {
  const accepted = row({ state: "ACCEPTED", accepted_digest: CLEANED });
  it.each<readonly [string, CleanedVersionOwn | null, string | null | undefined, string, string | null]>([
    ["the version they said yes to, named", accepted, PROPOSAL, OWN_COPY, CLEANED],
    ["the same, from a page that knows of no versions", accepted, undefined, OWN_COPY, CLEANED],
    ["their debate's own copy, said so", accepted, null, OWN_COPY, OWN_COPY],
    ["no version was ever made", null, undefined, OWN_COPY, OWN_COPY],
    ["a version they have not answered", row({}), undefined, OWN_COPY, OWN_COPY],
    ["one they never said yes to, named", row({}), PROPOSAL, OWN_COPY, null],
    ["another version than the one named", accepted, PAGE, OWN_COPY, null],
    ["one made from another copy", accepted, PROPOSAL, OTHER, null],
    ["a yes the debate moved past, named", { ...accepted, state: "OUT_OF_DATE" }, PROPOSAL, OWN_COPY, null],
    ["a yes the debate moved past, from a page that knows of no versions", { ...accepted, state: "OUT_OF_DATE" }, undefined, OWN_COPY, null],
    ["a version named where there is none", null, PROPOSAL, OWN_COPY, null]
  ])("%s", async (_what, own, named, copy, bound) => { expect(await owned(own).versions.pressedDigest(ASKER, named, copy)).toBe(bound); });
});

describe("their answer", () => {
  it("a yes is to the digest of the copy they were shown, and an answer to another version is out of date", async () => {
    const { versions, answers } = owned(row({}));
    expect(await versions.answer(ASKER, { proposal_id: PROPOSAL, answer: "PUBLISH_THIS_VERSION" })).toEqual({ state: "SAID" });
    expect(answers).toEqual([expect.objectContaining({ proposalId: PROPOSAL, copyDigest: OWN_COPY, answer: { kind: "TAKEN", cleanedDigest: CLEANED } })]);
    expect(await versions.answer(ASKER, { proposal_id: PAGE, answer: "PUBLISH_THIS_VERSION" })).toEqual({ state: "OUT_OF_DATE" });
    expect(answers).toHaveLength(1);
  });
});

describe("a text of the owner's debate that its page never showed", () => {
  const published = row({ state: "PUBLISHED", accepted_digest: CLEANED, publication_ref: PAGE });
  it.each<readonly [string, CleanedVersionOwn | null, string, string, boolean]>([
    ["says nothing of what was taken out", published, PAGE, "Would a second oven pay?", true],
    ["says the name", published, PAGE, "Would Ilinca Vrabiescu move?", false],
    ["says a part of it", published, PAGE, "Would Mrs Vrabiescu move?", false],
    ["may say it: a part of it beside somebody else's name", published, PAGE, "Would Radu Vrabiescu move?", false],
    ["another page of theirs", published, PROPOSAL, "Would a second oven pay?", false],
    ["what was taken out is not known", null, PAGE, "Would a second oven pay?", false]
  ])("%s", async (_what, own, page, text, may) => { expect(await owned(own).versions.mayGoOnPage(ASKER, page, text)).toBe(may); });

  it("goes through that question at every place a path left out before Start is read for the public side", async () => {
    const source = await readFile(new URL("../../apps/api/src/index.ts", import.meta.url), "utf8");
    const readers = [...source.matchAll(/branches\?\.more\.find\(/gu)].map(({ index }) => source.slice(index - 320, index));
    expect(readers).toHaveLength(2);
    for (const reader of readers) expect(reader).toContain("forThePage(request,");
  });
});
