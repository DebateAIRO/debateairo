import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { AnswerSummarySchema } from "@debateai/contract";

const root = new URL("../../", import.meta.url);

const ROW = Object.freeze({
  answer_id: "answer:dl3-f2",
  run_ref: "run:dl3-f2",
  answer_version: 1,
  question_line: "Does the index state its own lineage?",
  verdict_state: "CONTESTED",
  abstention: null,
  serve_state: "COMPOSED",
  staleness_state: "FRESH",
  builds_on_previous: false,
  created_at_sequence: 1
});

/**
 * DL3-F2. The home page used to read the index and then issue one FULL answer
 * read per row — up to 50 sequential, decrypting upstream calls for decorative
 * library metadata. The index row carries its own lineage instead, exactly as
 * PublicDebateSummarySchema has carried `models` for public debates all along.
 *
 * The index query itself then read every listed debate in full (each point
 * decrypted, one statement at a time on the lease's one connection) to fill a
 * handful of row fields: about half a second a debate, seven seconds for a
 * person's fourteen. A row is now read on its own, and no debate is opened for
 * the list.
 */
describe("DL3-F2 the owned answer index carries its own model lineage", () => {
  it("lets an index row state the models that made it", () => {
    expect(AnswerSummarySchema.parse({ ...ROW, models: ["gpt-5", "claude-opus-5"] }).models)
      .toEqual(["gpt-5", "claude-opus-5"]);
  });

  it("keeps lineage optional so absence stays typed rather than invented", () => {
    expect(AnswerSummarySchema.parse(ROW).models).toBeUndefined();
    expect(AnswerSummarySchema.safeParse({ ...ROW, models: [""] }).success).toBe(false);
    expect(AnswerSummarySchema.safeParse({ ...ROW, models: "gpt-5" }).success).toBe(false);
  });

  it("reads each row on its own: the index opens no debate in full, and still states the lineage", async () => {
    const serve = await readFile(new URL("packages/serve/src/index.ts", root), "utf8");
    const readAnswerIndex = serve.slice(serve.indexOf("async readAnswerIndex("));
    const body = readAnswerIndex.slice(0, readAnswerIndex.indexOf("\n  async "));
    expect(body).toContain("DL3-F2");
    expect(body).toContain("models: answer.models");
    // The debate's own page read decrypts every point; nothing the list does may go through it, or through the points' read.
    expect(body).not.toContain("readAnswerProjection(");
    const rowReads = serve.slice(serve.indexOf("async #readAnswerListHead("), serve.indexOf("async readAnswerIndex("));
    expect(rowReads).toContain("async #answerListRowOf(");
    expect(rowReads).toContain("async #readPointModels(");
    expect(rowReads).not.toContain("readAnswerProjection(");
    expect(rowReads).not.toContain("readNodesForRun(");
    // One key load a debate for the whole page, never one per field.
    expect(body).toContain("prepareLeasedContentEncryptionForRuns(");
    expect(rowReads).not.toContain("decryptContentForRun(");
    expect(rowReads).toContain("projectNodeMakerLineage(");
  });

  it("leaves no per-row answer read in the server-rendered library page", async () => {
    const serverApi = await readFile(new URL("apps/ui/lib/serverApi.ts", root), "utf8");
    const tail = serverApi.slice(serverApi.indexOf("export async function listDebatesPageServer("));
    const listPage = tail.slice(0, tail.indexOf("\nexport ", 1));
    expect(listPage).toContain("readAnswerIndex(");
    expect(listPage).not.toContain("readAnswer(");
  });
});
