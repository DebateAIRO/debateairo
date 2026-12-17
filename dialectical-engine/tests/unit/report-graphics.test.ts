// tests/unit/report-graphics.test.ts
// The report PDF's graphics (design 2026-12-17): one call picks and fills them, and only code checks the reply, so each rule is held here:
// every kind has a reply that passes, and whatever the report does not say costs that graphic, never the other one and never the report.
import { describe, expect, it } from "vitest";
import { REPORT_GRAPHIC_KINDS, REPORT_GRAPHIC_KIND_NAMES, ReportGraphicsSchema, type ReportGraphicKind } from "@debateai/contract";
import { replyLanguageCheckFor } from "@debateai/kernel";
import { previewThinkingStepOf, type PromptPacket } from "@debateai/providers";
import {
  REPORT_GRAPHIC_PROSE, REPORT_GRAPHIC_V1_ANSWER_FORM, REPORT_GRAPHIC_V1_INSTRUCTION, classifyReportGraphicContent, graphicFiguresOf, investigationReportCallSiteKey,
  investigationReportCallSiteRole, readReportGraphics, reportGraphicRequest
} from "@debateai/story";

const QUESTION = "Should we build a second pier?";
/** A made-up report that holds the words every kind below rests on. */
const TEXT = "A ticket costs about 12,400 lei a year. Trains carry 12,400 people a day, while buses carry 3,100 people a day. Most estimates fall between 60 and 75 percent "
  + "for one dose and 90 to 98 percent for two. Some 1 in 10 people notice a side effect. Housing takes 60% of the budget and food takes 40% of it. "
  + "Trips were 81 million in 2015, then 34 million in 2020, and 88 million in 2025. Accidents fell from 120 a year to 74 a year. Renting costs less at first, "
  + "while buying gives more security later. Renting lets you move with one month of notice, and buying ties you down. Seal the windows first, then insulate the roof, "
  + "and change the boiler last. If you rent, a plug-in unit makes sense. If you own, a fixed pump is cheaper. The old town floods every spring, and nobody has measured the new one.";

type Reply = Record<string, unknown>;
const GOOD: Readonly<Record<ReportGraphicKind, Reply>> = {
  key_number: { title: "A ticket costs about 12,400 lei", entries: [{ name: "Cost a year", number: "about 12,400 lei", quote: "costs about 12,400 lei a year" }] },
  bars: { title: "Trains carry more", entries: [{ name: "Trains", number: "12,400", quote: "Trains carry 12,400 people a day" }, { name: "Buses", number: "3,100", quote: "buses carry 3,100 people a day" }] },
  range: { title: "Two doses protect more", entries: [{ name: "One dose", number: "60 to 75 percent", quote: "between 60 and 75 percent" }, { name: "Two", number: "90 to 98 percent", quote: "90 to 98 percent for two" }] },
  people: { title: "Few notice it", entries: [{ name: "people", number: "1 in 10", quote: "1 in 10 people notice a side effect" }] },
  parts: { title: "Housing takes most", entries: [{ name: "Housing", number: "60%", quote: "Housing takes 60% of the budget" }, { name: "Food", number: "40%", quote: "food takes 40% of it" }] },
  trend: { title: "Trips recovered", entries: [{ name: "2015", number: "81 million", quote: "81 million in 2015" }, { name: "2020", number: "34 million", quote: "34 million in 2020" }, { name: "2025", number: "88 million", quote: "88 million in 2025" }] },
  change: { title: "Accidents fell", heads: ["Before", "After"], entries: [{ name: "Accidents", number: "120", number_to: "74", quote: "from 120 a year to 74 a year" }] },
  options: { title: "Renting is freer", heads: ["Rent", "Buy"], result: "Buying gives more security later.", entries: [
    { name: "At first", cells: ["Costs less", null], quote: "Renting costs less at first" }, { name: "Moving", cells: ["One month", "Ties you down"], quote: "Renting lets you move with one month of notice" }] },
  ranking: { title: "Windows first", result: "Start with the windows.", entries: [{ name: "Windows", quote: "Seal the windows first" }, { name: "Roof", quote: "then insulate the roof" }, { name: "Boiler", quote: "change the boiler last" }] },
  two_sides: { title: "Both have a case", heads: ["For", "Against"], result: "It is close.", entries: [{ name: "Cheaper", side: 1, quote: "Renting costs less at first" }, { name: "Security", side: 2, quote: "buying gives more security later" }] },
  fork: { title: "Rent or own", entries: [{ name: "If you rent", text: "A plug-in unit.", quote: "If you rent, a plug-in unit makes sense" }, { name: "If you own", text: "A fixed pump.", quote: "If you own, a fixed pump is cheaper" }] },
  steps: { title: "Windows, roof, boiler", entries: [{ name: "Seal the windows", quote: "Seal the windows first" }, { name: "Insulate the roof", quote: "then insulate the roof" }, { name: "Change the boiler", quote: "change the boiler last" }] },
  checklist: { title: "Three things", entries: [{ name: "Windows", quote: "Seal the windows first" }, { name: "Roof", quote: "then insulate the roof" }, { name: "Boiler", quote: "change the boiler last" }] },
  timeline: { title: "Three years", entries: [{ name: "2015", text: "A high year.", quote: "81 million in 2015" }, { name: "2020", text: "A low one.", quote: "34 million in 2020" }, { name: "2025", text: "Back up.", quote: "88 million in 2025" }] },
  known: { title: "One is known", heads: ["Known", "Not known"], entries: [{ name: "The old town floods", side: 1, quote: "The old town floods every spring" }, { name: "The new town", side: 2, quote: "nobody has measured the new one" }] },
  claims: { title: "It holds", result: "Renting is cheaper at first.", entries: [{ name: "Renting is cheaper", text: "At first.", side: 2, quote: "Renting costs less at first" }] },
  causes: { title: "Two causes", result: "People stay put.", entries: [{ name: "Buying ties you down", quote: "buying ties you down" }, { name: "Floods", quote: "The old town floods every spring" }] },
  chain: { title: "One after another", entries: [{ name: "Windows", quote: "Seal the windows first" }, { name: "Roof", quote: "then insulate the roof" }, { name: "Boiler", quote: "change the boiler last" }] },
  outlook: { title: "Part is open", heads: ["Under way", "Open"], entries: [{ name: "Floods", side: 1, quote: "The old town floods every spring" }, { name: "The new town", side: 2, quote: "nobody has measured the new one" }] }
};
const read = (...graphics: readonly Reply[]) => readReportGraphics({ graphics }, [TEXT], QUESTION);
const one = (kind: ReportGraphicKind, over: Reply = {}) => read({ kind, ...GOOD[kind], ...over });
/** The kind's good reply with its first entry changed. */
const first = (kind: ReportGraphicKind, over: Reply) => {
  const [entry, ...rest] = GOOD[kind].entries as Reply[];
  return one(kind, { entries: [{ ...entry, ...over }, ...rest] });
};

describe("a reply that keeps the rules", () => {
  it.each(REPORT_GRAPHIC_KIND_NAMES)("%s is read into the shape the PDF draws", (kind) => {
    const { graphics, dropped } = one(kind);
    expect(dropped).toEqual([]);
    expect(ReportGraphicsSchema.parse(graphics)[0]!.kind).toBe(kind);
    // The words it rests on are for the check alone: they are not stored.
    expect(JSON.stringify(graphics)).not.toContain("quote");
  });

  it("reads each figure's value from its text, never from the AI", () => {
    expect(one("bars").graphics[0]!.entries.map((entry) => entry.value)).toEqual([12_400, 3_100]);
    expect(one("range").graphics[0]!.entries.map((entry) => [entry.value, entry.value_to])).toEqual([[60, 75], [90, 98]]);
    expect(one("people").graphics[0]!.entries[0]).toMatchObject({ value: 1, value_to: 10 });
    expect(one("change").graphics[0]!.entries[0]).toMatchObject({ value: 120, value_to: 74 });
  });

  it("puts back the doubt a figure dropped", () => {
    expect(first("key_number", { number: "12,400 lei" }).graphics[0]!.entries[0]!.number).toBe("≈ 12,400 lei");
    expect(one("key_number").graphics[0]!.entries[0]!.number).toBe("about 12,400 lei");
  });

  it("prints a from-to figure as one, whatever words the sentence joined it with", () => {
    const printed = (number: string, quote: string) => readReportGraphics({ graphics: [{ kind: "range", title: "A range", entries: [{ name: "Share", number, quote }] }] }, [quote], QUESTION)
      .graphics[0]?.entries[0]!.number;
    expect(printed("90 and 98 percent", "usually somewhere between 90 and 98 percent")).toBe("90–98 percent");
    expect(printed("between 90 and 98 percent", "usually between 90 and 98 percent")).toBe("90–98 percent");
    expect(printed("$5 to $8", "It costs $5 to $8 a day")).toBe("$5–$8");
    expect(printed("60% la 75%", "ajută de la 60% la 75% dintre ei")).toBe("60%–75%");
    // Two joining words may name a scale ("5 thousand to 9 million"), so the figure stays as it is written.
    expect(printed("5 million to 9 million", "from 5 million to 9 million trips")).toBe("5 million to 9 million");
    expect(one("people").graphics[0]!.entries[0]!.number).toBe("1 in 10");
  });

  it("two equal bars are a point too: nothing differs", () => {
    const text = "Pain was reported by 27 percent on a statin and 27 percent on a placebo.";
    expect(readReportGraphics({ graphics: [{ kind: "bars", title: "No difference", entries: [{ name: "Statin", number: "27 percent", quote: "27 percent on a statin" },
      { name: "Placebo", number: "27 percent", quote: "27 percent on a placebo" }] }] }, [text], QUESTION).dropped).toEqual([]);
  });

  it("no graphic is a good reply", () => {
    expect(read()).toEqual({ graphics: [], dropped: [] });
  });
});

describe("whatever the report does not say costs the graphic", () => {
  it.each([
    ["a quote that is not in the report", first("fork", { quote: "If you rent, a fixed pump makes sense" }), "GRAPHIC_QUOTE_NOT_IN_TEXT"],
    ["no quote", first("fork", { quote: "" }), "GRAPHIC_QUOTE_NOT_IN_TEXT"],
    ["two cases that rest on the same words", first("fork", { quote: "If you own, a fixed pump is cheaper" }), "GRAPHIC_QUOTE_TWICE"],
    ["a number the report never gives", one("fork", { title: "It costs 999 lei" }), "GRAPHIC_NUMBER_NOT_IN_TEXT"],
    ["a figure of another sentence", first("bars", { number: "3,100" }), "GRAPHIC_FIGURE_NOT_IN_QUOTE"],
    ["a unit the quote does not give", first("trend", { number: "81 thousand" }), "GRAPHIC_FIGURE_NOT_IN_QUOTE"],
    ["two figures where one is asked", first("bars", { number: "60 to 75", quote: "between 60 and 75 percent" }), "GRAPHIC_FIGURE_UNREADABLE"],
    ["one figure where a range is asked", first("range", { number: "60 percent", quote: "between 60 and 75 percent" }), "GRAPHIC_FIGURE_UNREADABLE"],
    ["two units on one scale", first("bars", { number: "60%", quote: "Housing takes 60% of the budget" }), "GRAPHIC_UNITS_DIFFER"],
    ["parts that make no whole", first("parts", { number: "60 percent", quote: "between 60 and 75 percent" }), "GRAPHIC_UNITS_DIFFER"],
    ["the same words for two entries", first("fork", { name: "If you own" }), "GRAPHIC_SAME_WORDS"],
    ["a table with too many empty cells", one("options", { entries: (GOOD.options.entries as Reply[]).map((entry) => ({ ...entry, cells: [null, "Later"] })) }), "GRAPHIC_EMPTY_CELLS"],
    ["no overall result where one is asked", one("claims", { result: "" }), "GRAPHIC_SHAPE"],
    ["one side only", first("two_sides", { side: 2 }), "GRAPHIC_SHAPE"],
    ["too few steps", one("steps", { entries: (GOOD.steps.entries as Reply[]).slice(0, 2) }), "GRAPHIC_SHAPE"],
    ["a title that does not fit", one("fork", { title: "x".repeat(131) }), "GRAPHIC_SHAPE"],
    ["a line break", one("fork", { title: "Rent\nor own" }), "GRAPHIC_CHARACTERS"],
    ["a kind nobody draws", read({ ...GOOD.fork, kind: "pie" }), "GRAPHIC_SHAPE"]
  ] as const)("%s", (_what, reading, code) => {
    expect(reading).toEqual({ graphics: [], dropped: [code] });
  });

  it("parts must come to a whole", () => {
    const text = "Housing takes 60% and food takes 20%.";
    expect(readReportGraphics({ graphics: [{ kind: "parts", title: "Housing", entries: [{ name: "Housing", number: "60%", quote: "Housing takes 60%" },
      { name: "Food", number: "20%", quote: "food takes 20%" }] }] }, [text], QUESTION).dropped).toEqual(["GRAPHIC_NOT_A_WHOLE"]);
  });

  it("one bad graphic costs itself only; a second of the same group, or a third, is left out", () => {
    expect(read({ kind: "pie" }, { kind: "fork", ...GOOD.fork })).toMatchObject({ graphics: [{ kind: "fork" }], dropped: ["GRAPHIC_SHAPE"] });
    expect(read({ kind: "steps", ...GOOD.steps }, { kind: "checklist", ...GOOD.checklist })).toMatchObject({ graphics: [{ kind: "steps" }], dropped: ["GRAPHIC_SAME_GROUP"] });
    expect(read({ kind: "steps", ...GOOD.steps }, { kind: "fork", ...GOOD.fork }, { kind: "bars", ...GOOD.bars }).dropped).toEqual(["GRAPHIC_OVER_LIMIT"]);
  });

  it("a graphic in another language than the question's is left out", () => {
    const check = replyLanguageCheckFor("Ar trebui să construim un al doilea debarcader în oraș?", { code: "ro", name: "Romanian" } as never, REPORT_GRAPHIC_PROSE);
    expect(readReportGraphics({ graphics: [{ kind: "claims", ...GOOD.claims, title: "The whole debate says that renting is the cheaper choice at first" }] }, [TEXT], QUESTION, check).dropped)
      .toEqual(["GRAPHIC_LANGUAGE"]);
  });

  it.each([null, 7, "graphics", [], {}, { graphics: "none" }])("a reply of no form gives none: %j", (value) => {
    expect(readReportGraphics(value, [TEXT], QUESTION)).toEqual({ graphics: [], dropped: ["GRAPHIC_SHAPE"] });
  });
});

describe("the numbers of a figure", () => {
  it.each([["12,400", [12_400]], ["12.400", [12_400]], ["12 400 lei", [12_400]], ["1,234,567", [1_234_567]], ["2,5 %", [2.5]], ["0.125", [0.125]], ["1.234,56", [1_234.56]],
    ["60–75%", [60, 75]], ["2,6 Millionen Tonnen CO2", [2.6]], ["٣٥٪", [35]], ["約13%", [13]], ["none", []]] as const)("%s", (text, values) => {
    expect(graphicFiguresOf(text).map((figure) => figure.value)).toEqual(values);
  });
});

describe("the one call", () => {
  it("is the writer's, on the story lane, sent once and never repaired", () => {
    const request = reportGraphicRequest({ runId: "r", subjectItemId: "s", contractHash: "h", providerRef: "ref", material: [{ name: "question", content: QUESTION }],
      guard: async (packet: PromptPacket) => packet });
    expect(request).toMatchObject({ callSiteKey: "INVESTIGATION_REPORT:GRAPHIC:1", role: "SYNTHESIZER", lane: "story", bound: { maxAttempts: 1 } });
    expect(investigationReportCallSiteRole(request.callSiteKey!)).toBe("SYNTHESIZER");
    expect(previewThinkingStepOf(request)).toBe("report_graphic");
    expect(investigationReportCallSiteRole("INVESTIGATION_REPORT:GRAPHIC:2")).toBeNull();
    expect(() => investigationReportCallSiteKey("GRAPHIC", 2)).toThrow();
  });

  it("names every kind, with how many entries code takes, in the words the AI reads", () => {
    for (const kind of REPORT_GRAPHIC_KIND_NAMES) {
      expect(REPORT_GRAPHIC_V1_INSTRUCTION).toContain(`- ${kind}:`);
      const [least, most] = REPORT_GRAPHIC_KINDS[kind].entries;
      if (kind !== "key_number" && kind !== "people") expect(REPORT_GRAPHIC_V1_ANSWER_FORM).toMatch(new RegExp(`\\b${kind} \\(${String(least)} to ${String(most)}`, "u"));
    }
  });

  it("classifies by the outer shape only: a bad graphic is the reader's to leave out", () => {
    expect(classifyReportGraphicContent("{\"graphics\":[{\"kind\":\"pie\"}]}").parseStatus).toBe("PARSED");
    expect(classifyReportGraphicContent("{\"nothing\":1}").parseStatus).toBe("SCHEMA_FAILED");
    expect(classifyReportGraphicContent("no").parseStatus).toBe("PARSE_FAILED");
  });
});
