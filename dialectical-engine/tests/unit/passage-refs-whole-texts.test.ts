// The recorded form puts a passage's reference only where the passage stands as a whole JSON text. A passage's characters
// that follow an escaped quotation mark inside a longer text stay as they are, a passage that holds another goes on record
// whole, and the sent form still gives back the packet byte for byte. Every packet is a real framed prompt, so the door is
// passed on the recorded form and the sent form is held to it. Everything is made up.
import { describe, expect, it } from "vitest";
import { webExtractTextRef } from "@debateai/db";
import {
  CONTENT_FOLLOW_UP_SENTENCES, FRAMED_MATERIAL_FORMAT, PROMPT_FRAME_VERSION, appendFramedRejection, assertFramedPrompt, assertSentForm,
  buildFramedPatchPrompt, buildFramedPrompt, buildFramedReAskWithOwnReply, buildFramedRevisionPrompt, packetWithPageTexts, packetWithPassageRefs, readPromptFrame, type PromptPacket
} from "@debateai/providers";

const contract = { contractId: "test.whole-texts.v1", instruction: "Read the material.", answerForm: "Return JSON." };
const refOf = (n: number): string => webExtractTextRef(`11111111-1111-4111-8111-${String(n).padStart(12, "0")}`);
const [R1, R2, R3] = [refOf(1), refOf(2), refOf(3)] as const;

type Field = { name: string; content: string };

/** `value` as a field's content at escape level `level`: plain, in a pack (a JSON list), or in a pack inside a digest. */
function atLevel(level: 0 | 1 | 2 | 3, value: string): string {
  if (level === 0) return value;
  if (level === 1) return JSON.stringify([{ id: "S1-1", quote: value }]);
  if (level === 2) return JSON.stringify({ digest: JSON.stringify([{ id: "S1-1", quote: value }]) });
  return JSON.stringify({ outer: JSON.stringify({ digest: JSON.stringify([{ id: "S1-1", quote: value }]) }) });
}

/** The value `atLevel` put in `content`. */
function valueAt(level: 0 | 1 | 2 | 3, content: string): string {
  if (level === 0) return content;
  const packOf = (json: string): string => (JSON.parse(json) as { quote: string }[])[0]!.quote;
  if (level === 1) return packOf(content);
  if (level === 2) return packOf((JSON.parse(content) as { digest: string }).digest);
  return packOf((JSON.parse((JSON.parse(content) as { outer: string }).outer) as { digest: string }).digest);
}

/** `packet` recorded over `texts`: the door passed on the recorded form, filled back byte for byte, the sent form held to it. */
function recordedOf(packet: PromptPacket, texts: ReadonlyMap<string, string>): PromptPacket {
  const recorded = packetWithPassageRefs(packet, texts);
  assertFramedPrompt(recorded);
  const sent = packetWithPageTexts(recorded, texts);
  expect(sent.messages.map((message) => message.content)).toEqual(packet.messages.map((message) => message.content));
  assertSentForm(recorded, sent);
  assertFramedPrompt(sent);
  return recorded;
}

/** Records `material` over `texts` as `recordedOf` does. Returns the recorded material turns and fields by name. */
function recordAndSend(material: readonly Field[], texts: ReadonlyMap<string, string>): { material: string; field: (name: string) => string } {
  const recorded = recordedOf(buildFramedPrompt({ contract, material }).packet, texts);
  const fields = readPromptFrame(recorded).fields;
  // The material turns as recorded (the safety frame has words of its own, such as "courts").
  const recordedMaterial = recorded.messages.filter((message) => message.role === "user").map((message) => message.content).join("\n");
  return { material: recordedMaterial, field: (name) => fields.find((field) => field.name === name)!.content };
}

const LEVELS = [0, 1, 2] as const;

describe("packetWithPassageRefs takes a passage only where it stands as a whole text", () => {
  it.each(LEVELS)("an empty passage is skipped, and a value ending with a quotation mark stays (level %i)", (level) => {
    const question = "What does the law call \"fair use\"";
    const passage = "The pier \"opened\" in May.";
    const texts = new Map([[R1, ""], [R2, passage]]);
    const { material, field } = recordAndSend([
      { name: "question", content: atLevel(level, question) },
      { name: "empty", content: atLevel(level, "") },
      { name: "passage", content: atLevel(level, passage) }
    ], texts);
    expect(valueAt(level, field("question"))).toBe(question);
    expect(valueAt(level, field("empty"))).toBe("");
    expect(valueAt(level, field("passage"))).toBe(R2);
    expect(material).not.toContain(R1);
  });

  it.each(LEVELS)("a short passage after a value's escaped quotation mark stays there, and is taken where it stands whole (level %i)", (level) => {
    const texts = new Map([[R1, "2030"]]);
    const { field } = recordAndSend([
      { name: "agenda", content: atLevel(level, "Agenda \"2030") },
      { name: "year", content: atLevel(level, "2030") }
    ], texts);
    expect(valueAt(level, field("agenda"))).toBe("Agenda \"2030");
    expect(valueAt(level, field("year"))).toBe(R1);
  });

  it.each(LEVELS)("a passage that ends a longer passage after its quotation mark: both are taken whole (level %i)", (level) => {
    const longer = "The court spoke of \"fair use";
    const texts = new Map([[R1, "fair use"], [R2, longer]]);
    const { material, field } = recordAndSend([
      { name: "short", content: atLevel(level, "fair use") },
      { name: "long", content: atLevel(level, longer) }
    ], texts);
    expect(valueAt(level, field("short"))).toBe(R1);
    expect(valueAt(level, field("long"))).toBe(R2);
    expect(material).not.toContain("court");
  });

  it("a passage holding backslashes and quotation marks itself is taken whole at every level", () => {
    const passage = "C:\\docs\\\"draft\" said \\\"no\\\" \u2014 a \"quoted\" end\\";
    const texts = new Map([[R1, passage]]);
    const levels = [0, 1, 2, 3] as const;
    const { material, field } = recordAndSend(levels.map((level) => ({ name: `at_${String(level)}`, content: atLevel(level, passage) })), texts);
    for (const level of levels) expect(valueAt(level, field(`at_${String(level)}`))).toBe(R1);
    expect(material).not.toContain("draft");
    expect(material).not.toContain("quoted");
  });

  it.each([
    { part: "suffix", longer: "The court spoke of \"fair use" },
    { part: "prefix", longer: "\"fair use\" is what the court called it" },
    { part: "middle", longer: "The court spoke of \"fair use\" in 2030" }
  ])("a passage that is the $part of another: the longer one is taken whole, whichever is named first", ({ longer }) => {
    for (const order of [[[R1, "fair use"], [R2, longer]], [[R2, longer], [R1, "fair use"]]] as const) {
      const texts = new Map<string, string>(order);
      for (const level of LEVELS) {
        const { material, field } = recordAndSend([
          { name: "short", content: atLevel(level, "fair use") },
          { name: "long", content: atLevel(level, longer) },
          { name: "both", content: JSON.stringify([{ quote: longer }, { quote: "fair use" }]) }
        ], texts);
        expect(valueAt(level, field("short"))).toBe(R1);
        expect(valueAt(level, field("long"))).toBe(R2);
        expect(JSON.parse(field("both"))).toEqual([{ quote: R2 }, { quote: R1 }]);
        expect(material).not.toContain("court");
      }
    }
  });

  it("a passage taken just before a place does not hide the backslash that refuses that place", () => {
    // The note reads "a\\"b" (a quotation mark, a, two backslashes, a quotation mark, b, a quotation mark): the passage a\
    // stands whole in it, and b's opening mark is the escaped one that closes a\.
    const texts = new Map([[R1, "a\\"], [R2, "b"]]);
    const { field } = recordAndSend([
      { name: "note", content: "\"a\\\\\"b\"" },
      { name: "single", content: "b" }
    ], texts);
    expect(field("note")).toBe(`"${R1}"b"`);
    expect(field("single")).toBe(R2);
  });

  it("the same passage under two references is taken once, and filled back exactly", () => {
    const passage = "Ferries ran at \"dawn\".";
    const texts = new Map([[R1, passage], [R2, passage]]);
    const { material, field } = recordAndSend([
      { name: "plain", content: passage },
      { name: "pack", content: atLevel(1, passage) }
    ], texts);
    expect(field("plain")).toBe(R1);
    expect(valueAt(1, field("pack"))).toBe(R1);
    expect(material).not.toContain("Ferries");
  });

  it("a short common passage is taken wherever it stands whole, a field of its own and a pack's value included", () => {
    const texts = new Map([[R1, "yes"], [R3, "The vote said \"yes\" twice."]]);
    const { field } = recordAndSend([
      { name: "answer", content: "yes" },
      { name: "pack", content: JSON.stringify([{ verdict: "yes", quote: "The vote said \"yes\" twice." }, { quote: "yes" }]) },
      { name: "note", content: "They said \"yes\" and left." }
    ], texts);
    expect(field("answer")).toBe(R1);
    expect(JSON.parse(field("pack"))).toEqual([{ verdict: R1, quote: R3 }, { quote: R1 }]);
    expect(field("note")).toBe(`They said "${R1}" and left.`);
  });

  it("200 seeded pairs of passages over quotation marks, backslashes, letters, spaces and newlines go on record and back exactly", () => {
    const draw = seededDraw(0x5eed_2026, ["\"", "\\", "a", "b", " ", "\n"]);
    for (let pair = 0; pair < 200; pair += 1) {
      const [first, second] = [draw(), draw()];
      const texts = new Map([[R1, first], [R2, second]]);
      const material: Field[] = [
        { name: "first", content: first },
        { name: "second", content: second },
        { name: "joined", content: `${first}"${second}` },
        { name: "pack", content: JSON.stringify([{ quote: first }, { quote: second }, { note: `${second}"${first}"` }]) },
        { name: "digest", content: atLevel(2, `${first}"${second}`) }
      ];
      const { field } = recordAndSend(material, texts);
      const stands = (value: string, text: string): boolean => (text === "" ? value === "" : texts.get(value) === text);
      expect(stands(field("first"), first), JSON.stringify({ pair, first, second })).toBe(true);
      expect(stands(field("second"), second), JSON.stringify({ pair, first, second })).toBe(true);
      const pack = JSON.parse(field("pack")) as { quote: string }[];
      expect(stands(pack[0]!.quote, first) && stands(pack[1]!.quote, second), JSON.stringify({ pair, first, second })).toBe(true);
    }
  });
});

/** The words the frame writes around the material (`renderMaterialBlock`), and field names real builders use. */
const ENVELOPE_WORDS = ["format", "frame", "fields", "name", "content", FRAMED_MATERIAL_FORMAT, PROMPT_FRAME_VERSION, ":", ",", ":[{", "},{"];
const FIELD_NAMES = ["question", "sources", "cited_extract", "machine_rejection_code", "machine_rejection_path", "machine_rejection_paths",
  "machine_reply_form", "revision_problems"];

describe("packetWithPassageRefs never takes the material block's own words", () => {
  it.each([...ENVELOPE_WORDS, ...FIELD_NAMES])("a passage reading %j goes on record only where it is a field's content or deeper", (word) => {
    const other = "The pier opened in May.";
    const texts = new Map([[R1, word], [R2, other]]);
    const base = buildFramedPrompt({ contract, material: [
      { name: "question", content: "Is the second pier worth it?" },
      { name: "sources", content: JSON.stringify([{ id: "S1-1", quote: word }, { id: "S1-2", quote: other }]) },
      { name: "cited_extract", content: word },
      { name: "nested", content: atLevel(2, word) }
    ] }).packet;
    const locator = { code: "SCHEMA_FAILED", path: "verdict" };
    const packets = {
      first: base,
      reAsk: appendFramedRejection(base, locator),
      patch: buildFramedPatchPrompt(base, "{\"verdict\": \"maybe\"}", { code: "SCHEMA_FAILED", paths: ["verdict"] }),
      revision: buildFramedRevisionPrompt(base, "A first draft.", "The draft names no source.", locator)
    };
    for (const [kind, packet] of Object.entries(packets)) {
      const recorded = recordedOf(packet, texts);
      const before = readPromptFrame(packet).fields;
      const after = readPromptFrame(recorded).fields;
      expect(after.map((field) => field.name), kind).toEqual(before.map((field) => field.name));
      const field = (name: string): string => after.find((one) => one.name === name)!.content;
      expect(field("question"), kind).toBe("Is the second pier worth it?");
      expect(field("cited_extract"), kind).toBe(R1);
      // A word of JSON's punctuation is taken inside a field's content too, between two of the pack's own texts, so the
      // recorded pack reads back only once filled; the round trip above holds it to the byte.
      if (/[a-z]/u.test(word)) {
        expect(JSON.parse(field("sources")), kind).toEqual([{ id: "S1-1", quote: R1 }, { id: "S1-2", quote: R2 }]);
        expect(valueAt(2, field("nested")), kind).toBe(R1);
      }
      for (const [index, one] of before.entries()) {
        if (one.name.startsWith("machine_") || one.name === "revision_problems") expect(after[index]!.content, kind).toBe(one.content);
      }
    }
  });

  it("a passage equal to a field the program writes for itself stays there, on every follow-up, and goes where it is material", () => {
    const reason = CONTENT_FOLLOW_UP_SENTENCES.SCHEMA_FAILED;
    const limit = { path: "verdict", bound: "at most", size: 200, unit: "characters" } as const;
    const followUps = (base: PromptPacket): Record<string, PromptPacket> => {
      const reAsk = appendFramedRejection(base, { code: "SCHEMA_FAILED", path: "verdict", limit, reason });
      return {
        reAsk,
        reAskWithOwnReply: buildFramedReAskWithOwnReply(base, reAsk, "{\"verdict\": \"maybe\"}")!,
        patch: buildFramedPatchPrompt(base, "{\"verdict\": \"maybe\"}", { code: "SCHEMA_FAILED", paths: ["verdict", "score"], limits: [limit], reason }),
        revision: buildFramedRevisionPrompt(base, "A first draft.", "The draft names no source.", { code: "SCHEMA_FAILED", path: "verdict", limit, reason })
      };
    };
    const baseOf = (passage: string): PromptPacket => buildFramedPrompt({ contract, material: [
      { name: "question", content: "Is the second pier worth it?" },
      { name: "echo", content: passage },
      { name: "sources", content: JSON.stringify([{ id: "S1-1", quote: passage }]) }
    ] }).packet;
    // Every field the follow-up writers put in their block, read back from what they wrote.
    const template = baseOf("x");
    const own = Object.values(followUps(template)).flatMap((packet) => readPromptFrame(packet).fields.slice(readPromptFrame(template).fields.length))
      .filter((field) => field.name !== "revision_problems");
    expect(new Set(own.map((field) => field.name))).toEqual(new Set(["machine_rejection_code", "machine_rejection_path", "machine_rejection_paths",
      "machine_rejection_limit", "machine_rejection_limits", "machine_rejection_reason", "machine_reply_form"]));
    for (const passage of new Set(own.map((field) => field.content))) {
      const base = baseOf(passage);
      for (const [kind, packet] of Object.entries(followUps(base))) {
        const recorded = recordedOf(packet, new Map([[R1, passage]]));
        const before = readPromptFrame(packet).fields;
        const after = readPromptFrame(recorded).fields;
        const shared = readPromptFrame(base).fields.length;
        expect(after.slice(shared), `${kind} ${passage}`).toEqual(before.slice(shared));
        expect(after.find((field) => field.name === "echo")!.content, `${kind} ${passage}`).toBe(R1);
        expect(JSON.parse(after.find((field) => field.name === "sources")!.content), `${kind} ${passage}`).toEqual([{ id: "S1-1", quote: R1 }]);
      }
    }
    // The checker's problems are its own text, material like any other: a passage standing as all of it goes.
    const revision = followUps(baseOf("x")).revision!;
    const recorded = recordedOf(revision, new Map([[R1, "The draft names no source."]]));
    expect(readPromptFrame(recorded).fields.find((field) => field.name === "revision_problems")!.content).toBe(R1);
  });

  it("a passage of JSON's punctuation alone is taken inside a pack, between the pack's own texts, and still fills back exactly", () => {
    // Pinned as it stands: the recorded pack does not read as JSON until it is filled, the door passes, the bytes come back.
    const { field } = recordAndSend([
      { name: "question", content: "Is the second pier worth it?" },
      { name: "sources", content: JSON.stringify([{ id: "S1-1", quote: "x" }]) }
    ], new Map([[R1, ":"]]));
    expect(field("sources")).toBe(`[{"id"${R1}"S1-1","quote"${R1}"x"}]`);
    expect(field("question")).toBe("Is the second pier worth it?");
  });

  it("a block spelled other than the frame writes it keeps the backslash rule alone, so a field's whole passage still goes", () => {
    const passage = "Is the second pier worth it?";
    const built = buildFramedPrompt({ contract, material: [{ name: "question", content: passage }, { name: "note", content: "Ferries ran." }] }).packet;
    const [fence, middle] = built.messages[1]!.content.split("\n");
    // The same envelope over several lines, with spaces: the door reads it, though no builder writes it.
    const spelled = `${fence!}\n${JSON.stringify(JSON.parse(middle!), null, 1)}\n${fence!}`;
    const packet: PromptPacket = { messages: [built.messages[0]!, { role: "user", content: spelled }] };
    const recorded = recordedOf(packet, new Map([[R1, passage]]));
    expect(readPromptFrame(recorded).fields).toEqual([{ name: "question", content: R1 }, { name: "note", content: "Ferries ran." }]);
  });

  it("200 seeded pairs over the block's own words and JSON's punctuation go on record and back exactly", () => {
    const draw = seededDraw(0x2026_1211, ["\"", "\\", "a", "b", " ", "\n", ":", ",", "{", "}", "[", "]", ...ENVELOPE_WORDS.slice(0, 7), "question"]);
    for (let pair = 0; pair < 200; pair += 1) {
      const [first, second] = [draw(), draw()];
      const texts = new Map([[R1, first], [R2, second]]);
      const { field } = recordAndSend([
        { name: "question", content: first },
        { name: "content", content: second },
        { name: "name", content: `${first}"${second}` },
        { name: "fields", content: JSON.stringify([{ quote: first }, { quote: second }, { content: second, name: first }]) }
      ], texts);
      const stands = (value: string, text: string): boolean => (text === "" ? value === "" : texts.get(value) === text);
      expect(stands(field("question"), first), JSON.stringify({ pair, first, second })).toBe(true);
      expect(stands(field("content"), second), JSON.stringify({ pair, first, second })).toBe(true);
    }
  });
});

/** Seeded draws of 0 to 6 tokens from `alphabet` (mulberry32), so every run draws the same texts. */
function seededDraw(start: number, alphabet: readonly string[]): () => string {
  let seed = start;
  const next = (): number => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  return () => Array.from({ length: Math.floor(next() * 7) }, () => alphabet[Math.floor(next() * alphabet.length)]!).join("");
}
