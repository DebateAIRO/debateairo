import { describe, expect, it } from "vitest";
import { z } from "zod";
import * as contract from "../../packages/contract/src/index.js";
import { ContractHttpError, createContractClient } from "../../packages/contract/src/client.js";

const refusal = {
  error: "PUBLICATION_CONTENT_REFUSED",
  message: "The content check refused to publish this debate. It stays private.",
  statement: {
    outcome: "BLOCK",
    parts: ["QUESTION", "ARGUMENTS"],
    ground: "TERMS_AND_POSSIBLY_ILLEGAL",
    automated: true,
    visibility: "PRIVATE"
  }
};

describe("statement schema", () => {
  // Property: the exact public envelope round-trips without dropping facts.
  it("parses the exact refusal body", () => {
    expect(contract.PublicationContentRefusalSchema?.safeParse(refusal)).toEqual({ success: true, data: refusal });
  });

  // Property: all five parts in order and an uncertain Terms-only refusal are valid.
  it.each([
    { ...refusal.statement, parts: ["QUESTION", "SUMMARY", "ARGUMENTS", "REVIEWS", "STORY"] },
    { ...refusal.statement, outcome: "UNSURE", ground: "TERMS", parts: ["STORY"] },
    { ...refusal.statement, ground: "TERMS" },
    // A refusal for personal details says where and what it found, in order; beside another ground, or on an UNSURE, too.
    { outcome: "BLOCK", parts: ["QUESTION"], ground: "PERSONAL_DATA", personal_details: { parts: ["QUESTION"], kinds: ["PHONE"] }, automated: true, visibility: "PRIVATE" },
    { outcome: "BLOCK", parts: ["QUESTION", "ARGUMENTS"], ground: "PERSONAL_DATA", personal_details: { parts: ["QUESTION", "ARGUMENTS"],
      kinds: ["EMAIL", "PHONE", "IBAN", "CARD", "NATIONAL_ID", "ID_NUMBER", "IDENTIFIES_PRIVATE_PERSON"] }, automated: true, visibility: "PRIVATE" },
    { outcome: "UNSURE", parts: ["QUESTION"], ground: "PERSONAL_DATA", personal_details: { parts: ["QUESTION"], kinds: ["IDENTIFIES_PRIVATE_PERSON"] }, automated: true, visibility: "PRIVATE" },
    { outcome: "BLOCK", parts: ["QUESTION", "ARGUMENTS"], ground: "TERMS_AND_POSSIBLY_ILLEGAL", personal_details: { parts: ["QUESTION"], kinds: ["IDENTIFIES_PRIVATE_PERSON"] }, automated: true, visibility: "PRIVATE" }
  ])("accepts the valid statement %j", (statement) => {
    expect(contract.PublicationRefusalStatementSchema?.safeParse(statement)).toEqual({ success: true, data: statement });
  });

  // Property: closed statements cannot carry empty/duplicate/unordered parts or ungrounded claims.
  it.each([
    ["empty parts", { parts: [] }],
    ["unordered parts", { parts: ["ARGUMENTS", "QUESTION"] }],
    ["duplicate parts", { parts: ["QUESTION", "QUESTION"] }],
    ["unknown part", { parts: ["TITLE"] }],
    ["uncertain illegality", { outcome: "UNSURE", ground: "TERMS_AND_POSSIBLY_ILLEGAL" }],
    ["unknown outcome", { outcome: "ALLOW" }],
    ["unknown ground", { ground: "LAW" }],
    ["human decision", { automated: false }],
    ["public visibility", { visibility: "PUBLISHED" }],
    ["free text", { reason: "untrusted text" }],
    // The personal-data ground always says where and what; what it found is named by part and kind only.
    ["personal data without where and what", { ground: "PERSONAL_DATA" }],
    ["personal details as a bare list", { ground: "PERSONAL_DATA", personal_details: ["PHONE"] }],
    ["personal details with no part", { ground: "PERSONAL_DATA", personal_details: { parts: [], kinds: ["PHONE"] } }],
    ["personal details with no kind", { ground: "PERSONAL_DATA", personal_details: { parts: ["QUESTION"], kinds: [] } }],
    ["an unknown kind", { ground: "PERSONAL_DATA", personal_details: { parts: ["QUESTION"], kinds: ["URL_QUERY"] } }],
    ["the detail itself", { ground: "PERSONAL_DATA", personal_details: { parts: ["QUESTION"], kinds: ["0722 123 456"] } }],
    ["unordered kinds", { ground: "PERSONAL_DATA", personal_details: { parts: ["QUESTION"], kinds: ["PHONE", "EMAIL"] } }],
    ["duplicate kinds", { ground: "PERSONAL_DATA", personal_details: { parts: ["QUESTION"], kinds: ["PHONE", "PHONE"] } }],
    ["unordered personal parts", { ground: "PERSONAL_DATA", personal_details: { parts: ["ARGUMENTS", "QUESTION"], kinds: ["PHONE"] } }],
    ["the detail as an extra member", { ground: "PERSONAL_DATA", personal_details: { parts: ["QUESTION"], kinds: ["PHONE"], value: "0722 123 456" } }]
  ])("rejects %s", (_name, patch) => {
    expect(contract.PublicationRefusalStatementSchema?.safeParse({ ...refusal.statement, ...patch }).success).toBe(false);
  });

  // Property: the envelope admits neither a different code/message nor extra text.
  it.each([
    { error: "OTHER_ERROR" },
    { message: "untrusted text" },
    { reason: "untrusted text" }
  ])("rejects the invalid envelope %j", (patch) => {
    expect(contract.PublicationContentRefusalSchema?.safeParse({ ...refusal, ...patch }).success).toBe(false);
  });
});

describe("client exposes the statement", () => {
  // Property: only a valid 409 envelope becomes a typed statement; other errors keep their status and code.
  it.each([
    ["valid refusal", 409, refusal, refusal.statement, "PUBLICATION_CONTENT_REFUSED", "SERVER_FAILURE"],
    ["invalid parts", 409, { ...refusal, statement: { ...refusal.statement, parts: [] } }, null, "PUBLICATION_CONTENT_REFUSED", "SERVER_FAILURE"],
    ["extra envelope text", 409, { ...refusal, reason: "untrusted" }, null, "PUBLICATION_CONTENT_REFUSED", "SERVER_FAILURE"],
    ["wrong status", 503, refusal, null, "PUBLICATION_CONTENT_REFUSED", "SERVER_FAILURE"],
    ["unavailable", 503, { error: "PUBLICATION_CHECK_UNAVAILABLE", message: "PUBLICATION_CHECK_UNAVAILABLE" }, null, "PUBLICATION_CHECK_UNAVAILABLE", "SERVER_FAILURE"],
    ["not found", 404, { error: "RUN_NOT_FOUND" }, null, "RUN_NOT_FOUND", "NOT_FOUND"]
  ] as const)("preserves %s", async (_name, status, body, statement, serverCode, code) => {
    const client = createContractClient("https://contract.invalid", async () =>
      new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
    const error: unknown = await client.publishRun("run-test", "a".repeat(43)).catch((failure: unknown) => failure);
    expect(error).toBeInstanceOf(ContractHttpError);
    expect(error).toMatchObject({ statement, serverCode, status, code });
  });
});

describe("the release before reads this release's refusal statements", () => {
  // The statement as the release the site runs now parses it, copied from its contract: a page it served that is still open
  // when this release goes up reads this release's 409 with it. Every statement on the content rule's grounds keeps exactly that
  // shape. A statement that names personal details does not parse there: such a page shows its generic line ("Publication change was not
  // authorized...") and the debate stays private; a reload brings this release's page, which shows the whole statement.
  const PARTS = ["QUESTION", "SUMMARY", "ARGUMENTS", "REVIEWS", "STORY"] as const;
  const WayBackStatement = z.object({
    outcome: z.enum(["BLOCK", "UNSURE"]),
    parts: z.array(z.enum(PARTS)).min(1),
    ground: z.enum(["TERMS", "TERMS_AND_POSSIBLY_ILLEGAL"]),
    automated: z.literal(true),
    visibility: z.literal("PRIVATE")
  }).strict();
  const WayBackRefusal = z.object({ error: z.literal("PUBLICATION_CONTENT_REFUSED"), message: z.literal(refusal.message), statement: WayBackStatement }).strict();
  it.each([
    ["BLOCK, possibly illegal", { verdict: "BLOCK", rules: [1], parts: ["question"], possibly_illegal: true }],
    ["BLOCK under rules 1 and 2", { verdict: "BLOCK", rules: [1, 2], parts: ["question"], possibly_illegal: false }],
    ["UNSURE naming rule 1", { verdict: "UNSURE", rules: [1], parts: ["question"], possibly_illegal: false }],
    ["UNSURE", { verdict: "UNSURE", rules: [], parts: ["question"], possibly_illegal: false }]
  ])("a statement on the content rule's ground (%s) parses there unchanged", async (_name, answer) => {
    const { judgeParts } = await import("../../apps/api/src/publication-check/check.js");
    const { createPartJudgeStub } = await import("../support/hs-s02-judge-stub.js");
    const judged = await judgeParts({ judge: createPartJudgeStub({ question: JSON.stringify(answer) }), deadlineMs: 60_000 }, [{ kind: "QUESTION", text: "q" }]);
    const body = contract.PublicationContentRefusalSchema.parse({ ...refusal, statement: (judged.result as { statement: unknown }).statement });
    expect(WayBackRefusal.safeParse(body).success).toBe(true);
  });
  it.each([
    ["on the personal-data ground", { outcome: "BLOCK", parts: ["QUESTION"], ground: "PERSONAL_DATA", personal_details: { parts: ["QUESTION"], kinds: ["PHONE"] }, automated: true, visibility: "PRIVATE" }],
    ["on the Terms ground, naming personal details too", { outcome: "BLOCK", parts: ["QUESTION", "ARGUMENTS"], ground: "TERMS", personal_details: { parts: ["QUESTION"], kinds: ["IDENTIFIES_PRIVATE_PERSON"] }, automated: true, visibility: "PRIVATE" }]
  ])("a statement that names personal details (%s) does not parse there", (_name, statement) => {
    const body = contract.PublicationContentRefusalSchema.parse({ ...refusal, statement });
    expect(WayBackRefusal.safeParse(body).success).toBe(false);
  });
});
