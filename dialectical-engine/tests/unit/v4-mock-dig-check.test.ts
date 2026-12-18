import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { DigCheckVersionAcceptedSchema, DigCheckVersionRefusedSchema, OwnDigCheckSchema } from "../../packages/contract/src/index.js";
import { createDigCheckMock, DIG_CHECK_RUN, DIG_CHECK_SCENES, digCheckReadOf, digCheckSamples } from "../../tools/v4-mock-api/dig-check-seed.js";

/*
 * The stand-in's one check on its person's own dig of a public debate (migration 0250, tools/v4-mock-api/dig-check-seed.ts): every scene's
 * read and every answer a version can get pass the contract, the route's own rules come before the switch's answer as on the API, and a
 * version taken is checked and then on the page. server.ts listens when it is imported, so its wiring is read as source, as
 * v4-mock-public-votes does.
 */

const NOW = Date.parse("2026-12-12T10:00:00.000Z");

describe("the dig check in the mock", () => {
  it("passes the contract in every scene and every answer", () => {
    for (const sample of digCheckSamples()) expect(sample.schema.safeParse(sample.body).success, sample.label).toBe(true);
    // Every scene but OFF, the three POST answers, and the two reads of a public dig with nothing new to check (before and after it is decided).
    expect(digCheckSamples().length).toBe(DIG_CHECK_SCENES.length - 1 + 3 + 2);
  });

  it("seeds a proposal with two named texts, one offered out, one web page left out, and three tries", () => {
    const read = OwnDigCheckSchema.parse(digCheckReadOf("REFUSED"));
    expect(read.proposal!.texts.map((text) => [text.pointer, text.after === null, text.remove_offered, text.removable])).toEqual([
      ["summary", false, false, false], ["what_changed/0", true, true, true]
    ]);
    expect(read.proposal!.drop_sources).toHaveLength(1);
    expect(read.own_edits_left).toBe(3);
    expect(OwnDigCheckSchema.parse(digCheckReadOf("NO_TRIES")).own_edits_left).toBe(0);
  });

  it("answers only for the seeded dig, and 404 with the check off", () => {
    const mock = createDigCheckMock(10);
    expect(mock.read("c1000000-0000-4000-8000-000000000001").status).toBe(404);
    expect(mock.read(DIG_CHECK_RUN).status).toBe(200);
    mock.setScene("OFF");
    expect(mock.read(DIG_CHECK_RUN).status).toBe(404);
  });

  it("holds a version to the route's rules before the switch's answer", () => {
    const mock = createDigCheckMock(10);
    expect(mock.post(DIG_CHECK_RUN, { round: 2 }, NOW).body.error).toBe("MALFORMED_REQUEST");
    expect(mock.post(DIG_CHECK_RUN, { round: 3, texts: [] }, NOW)).toMatchObject({ status: 409, body: { error: "DIG_CHECK_NO_PROPOSAL" } });
    expect(mock.post(DIG_CHECK_RUN, { round: 2, texts: [{ pointer: "line", text: "x" }] }, NOW)).toMatchObject({ status: 400, body: { error: "DIG_CHECK_VERSION_INVALID" } });
    expect(mock.post(DIG_CHECK_RUN, { round: 2, texts: [], remove: ["summary"] }, NOW)).toMatchObject({ status: 400 });
    const tooLong = mock.post(DIG_CHECK_RUN, { round: 2, texts: [{ pointer: "what_changed/0", text: "y".repeat(1001) }] }, NOW);
    expect(tooLong).toEqual({ status: 400, body: { error: "DIG_CHECK_VERSION_INVALID", message: "DIG_CHECK_VERSION_INVALID", pointer: "what_changed/0", guard: "TOO_LONG" } });
    expect(DigCheckVersionRefusedSchema.safeParse(tooLong.body).success).toBe(true);
    mock.setScene("NO_TRIES");
    expect(mock.post(DIG_CHECK_RUN, { round: 5, texts: [{ pointer: "summary", text: "Mine." }] }, NOW))
      .toMatchObject({ status: 409, body: { error: "DIG_CHECK_NO_OWN_EDITS_LEFT" } });
    mock.setScene("WAITING");
    expect(mock.post(DIG_CHECK_RUN, { round: 2, texts: [] }, NOW)).toMatchObject({ status: 409, body: { error: "DIG_CHECK_NO_PROPOSAL" } });
  });

  it("takes a version, checks it for its seconds, then puts it on the page; a new scene forgets it", () => {
    const mock = createDigCheckMock(10);
    const taken = mock.post(DIG_CHECK_RUN, { round: 2, texts: [{ pointer: "summary", text: "A driver says the bus runs emptier." }] }, NOW);
    expect(taken).toEqual({ status: 202, body: { state: "CHECKING", round: 2 } });
    expect(DigCheckVersionAcceptedSchema.safeParse(taken.body).success).toBe(true);
    const checking = OwnDigCheckSchema.parse(mock.read(DIG_CHECK_RUN, NOW + 5_000).body);
    expect([checking.state, checking.round, checking.own_edits_left, checking.proposal]).toEqual(["CHECKING", 2, 2, null]);
    const after = OwnDigCheckSchema.parse(mock.read(DIG_CHECK_RUN, NOW + 11_000).body);
    expect([after.state, after.rounds.at(-1)!.verdict]).toEqual(["ON_THE_PAGE", "ALLOWED"]);
    // Sent again once taken: the scene has nothing to send.
    expect(mock.post(DIG_CHECK_RUN, { round: 2, texts: [] }, NOW).status).toBe(409);
    mock.setScene("REFUSED");
    expect(OwnDigCheckSchema.parse(mock.read(DIG_CHECK_RUN, NOW).body).state).toBe("KEPT_PRIVATE");
  });

  it("plays each answer the switch names", () => {
    const mock = createDigCheckMock(10);
    mock.setSend("WAIT");
    expect(mock.post(DIG_CHECK_RUN, { round: 2, texts: [] }, NOW).body).toEqual({ state: "WAITING_FOR_ROOM", round: 2 });
    const waiting = OwnDigCheckSchema.parse(mock.read(DIG_CHECK_RUN, NOW + 60_000).body);
    // As the server: a waiting version opens no round until its check starts, so the read keeps the round of the refusal it answered.
    expect([waiting.state, waiting.round]).toEqual(["WAITING_FOR_ROOM", 1]);
    expect(digCheckReadOf("WAITING").round).toBe(1);
    mock.setScene("REFUSED");
    mock.setSend("REFUSE_TEXT");
    expect(mock.post(DIG_CHECK_RUN, { round: 2, texts: [{ pointer: "summary", text: "Mine, with 42." }] }, NOW).body)
      .toMatchObject({ error: "DIG_CHECK_VERSION_INVALID", pointer: "summary", guard: "NEW_DETAIL" });
    // The proposed version as it is holds none of the person's words: code's guards have nothing to refuse, so it is taken.
    expect(mock.post(DIG_CHECK_RUN, { round: 2, texts: [] }, NOW)).toMatchObject({ status: 202 });
    mock.setScene("REFUSED");
    for (const [send, error] of [["NO_TRIES_LEFT", "DIG_CHECK_NO_OWN_EDITS_LEFT"], ["ALREADY_SENT", "DIG_CHECK_VERSION_SENT"], ["NOT_SEALED", "DIG_CHECK_NOT_SEALED"]] as const) {
      mock.setSend(send);
      expect(mock.post(DIG_CHECK_RUN, { round: 2, texts: [] }, NOW)).toMatchObject({ status: 409, body: { error } });
    }
  });

  it("is wired into the server, its switches checked at the start and named in the README", () => {
    const server = readFileSync(resolve(import.meta.dirname, "../../tools/v4-mock-api/server.ts"), "utf8");
    expect(server).toContain("for (const sample of digCheckSamples()) check(sample.label, sample.schema, sample.body);");
    expect(server).toContain("parts[3] === \"dig-check\"");
    const readme = readFileSync(resolve(import.meta.dirname, "../../tools/v4-mock-api/README.md"), "utf8");
    for (const word of ["digcheck=", "digchecksend=", "edited=", "dig-check-seed.ts", "MOCK_DIG_CHECK_SECONDS"]) expect(readme).toContain(word);
  });
});
