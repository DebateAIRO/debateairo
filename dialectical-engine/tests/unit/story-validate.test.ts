import { describe, expect, it } from "vitest";
import { STORY_BODY_LIMITS, type StoryBody } from "@debateai/contract";
import { schemaFailureLocator, type ContentClassification, type FramedSizeLimit } from "@debateai/providers";
import {
  STORY_CHECKER_RUNAWAY_LIMITS,
  STORY_ENGINE_TOKENS,
  StoryCheckerV4VerdictSchema,
  classifyCheckerContent,
  classifyStoryContent,
  parseCheckerVerdict,
  parseStoryBody,
  type StoryMaterialIndex
} from "@debateai/story";

/**
 * Verdict story, Task 2 — the deterministic checks that run as the
 * storyteller's content classifier (spec §5.3). A refusal must reach the
 * repair packet as a CODE and a machine PATH, never as the model's own words.
 */

/**
 * The material names points by short references (Task 3); the index holds
 * exactly those, and every score and threshold of the material as a story
 * might print it (R1): here a winner of 0.64, a runner-up of 0.58, a high cut
 * of 0.7 (also 0,7: the material prints it as 0.7) and a low cut of 0.35
 * (whose rounding to 0,3 the material never prints).
 */
const SCORE_TEXTS: ReadonlySet<string> = new Set([
  "0.64", "0,64", "0.58", "0,58", "0.70", "0,70", "0.7", "0,7", "0.35", "0,35"
]);
const INDEX: StoryMaterialIndex = {
  nodeIds: new Set(["P1", "P2", "P3", "P4"]),
  positionIds: new Set(["P1", "P2"]),
  positionOrder: ["P1", "P2"],
  shapeIds: new Set(["general", "health"]),
  pathCap: 8,
  scoreTexts: SCORE_TEXTS,
  engineTokens: new Set(STORY_ENGINE_TOKENS)
};

function paragraph(text: string, refs: readonly string[] = ["P3"]): { text: string; node_refs: string[] } {
  return { text, node_refs: [...refs] };
}

function story(): StoryBody {
  return {
    shape_id: "general",
    short: {
      headline: "The debate backs funding the extension, on the city's own figures.",
      summary: "Our reading of your question: whether the extension is worth its cost. It is, on the figures argued.",
      confidence: "Fairly sure, as long as the ridership forecast holds.",
      paths: [
        { position_ref: "P1", fate: "HELD_UP", line: "Fund it: the savings argument held up.", node_refs: ["P1", "P3"] },
        { position_ref: "P2", fate: "FELL", line: "Do not fund it: the cost objection was answered.", node_refs: ["P2", "P4"] }
      ],
      change: paragraph("A measured drop in ridership would move the savings point.")
    },
    why: {
      reasons: [paragraph("The savings argument held up: fares cover the running costs (P3).", ["P1", "P3"])]
    },
    long: {
      sections: [
        { title: "What you are really trying to decide", paragraphs: [paragraph("Our reading of your question: ...", [])] },
        { title: "The verdict in one paragraph", paragraphs: [paragraph("The debate supports funding it.", ["P1"])] },
        { title: "The paths explored", paragraphs: [paragraph("Funding held up.", ["P1", "P3"])] }
      ]
    },
    reviewer_note: null
  };
}

function refused(result: ContentClassification): { code: string; path: string; limit?: FramedSizeLimit } {
  if (result.parseStatus === "PARSED") throw new Error("expected the classifier to refuse the content");
  return { ...schemaFailureLocator(result) };
}

/** The refusals below that broke a size limit, and the limit their repair states (practice 2026-10-14). */
const STATED_SIZE_LIMITS: Readonly<Record<string, Omit<FramedSizeLimit, "path">>> = {
  "a blank confidence sentence": { bound: "at least", size: 1, unit: "characters" },
  "a confidence sentence over 2000 characters": { bound: "at most", size: 2000, unit: "characters" },
  "a story with no reasons": { bound: "at least", size: 1, unit: "items" },
  "four reasons": { bound: "at most", size: 3, unit: "items" },
  "a reason over 5000 characters": { bound: "at most", size: 5000, unit: "characters" }
};

/** The refusals below that broke one of the story's own rules: their repair names that rule's code; every other is the schema's. */
const CONTENT_CODES: Readonly<Record<string, string>> = {
  "a path whose position_ref is not a position": "STORY_NOT_A_POSITION",
  "the same position twice": "STORY_DUPLICATE_POSITION",
  "a position left out": "STORY_POSITION_COVERAGE",
  "a shape that is not offered": "STORY_UNKNOWN_SHAPE",
  "an unknown citation in the change text": "STORY_UNKNOWN_NODE_REF",
  "an unknown citation in a path line": "STORY_UNKNOWN_NODE_REF",
  "an unknown citation in the reviewer's note": "STORY_UNKNOWN_NODE_REF",
  "an unknown citation in a reason": "STORY_UNKNOWN_NODE_REF"
};

describe("verdict story — the story classifier", () => {
  it("accepts a well-formed story and parses it unchanged", () => {
    const content = JSON.stringify(story());
    expect(classifyStoryContent(content, INDEX)).toEqual({ parseStatus: "PARSED", parseError: null });
    expect(parseStoryBody(content, INDEX)).toEqual(story());
  });

  it("refuses text that is not JSON as PARSE_FAILED", () => {
    expect(classifyStoryContent("Here is the story: {", INDEX).parseStatus).toBe("PARSE_FAILED");
  });

  it("refuses a headline over 1000 characters with a code and the member's path", () => {
    const body = story();
    body.short.headline = "h".repeat(1001);
    // Practice 2026-10-14: a size refusal's repair also states the limit the model must keep.
    expect(refused(classifyStoryContent(JSON.stringify(body), INDEX))).toEqual({
      code: "SCHEMA_FAILED", path: "short.headline",
      limit: { path: "short.headline", bound: "at most", size: 1000, unit: "characters" }
    });
  });

  it("drops a member the form does not have, names the repair, and reads the story unchanged (LG-A, UNASKED_KEYS)", () => {
    const content = JSON.stringify({ ...story(), notes: "extra" });
    expect(classifyStoryContent(content, INDEX)).toEqual({ parseStatus: "PARSED", parseError: null, jsonRepair: "UNASKED_KEYS" });
    expect(parseStoryBody(content, INDEX)).toEqual(story());
  });

  it("refuses a citation of a point the debate does not have, by path, without echoing it", () => {
    const body = story();
    body.long.sections[1]!.paragraphs[0]!.node_refs = ["P1", "node:invented-by-the-model"];
    const result = classifyStoryContent(JSON.stringify(body), INDEX);
    expect(refused(result)).toEqual({ code: "STORY_UNKNOWN_NODE_REF", path: "long.sections.1.paragraphs.0.node_refs.1" });
    expect(result.parseError).not.toContain("invented-by-the-model");
    expect(() => parseStoryBody(JSON.stringify(body), INDEX))
      .toThrowError(expect.objectContaining({ code: "STORY_CONTENT_INVALID" }));
  });

  it("accepts markup and links as plain text: the story is data, never rendered", () => {
    const body = story();
    const text = "<script>alert(1)</script> See [the council report](https://example.com/report) for more.";
    body.long.sections[2]!.paragraphs[0]!.text = text;
    body.short.headline = "<b>Fund it</b>";
    const content = JSON.stringify(body);
    expect(classifyStoryContent(content, INDEX).parseStatus).toBe("PARSED");
    const parsed = parseStoryBody(content, INDEX);
    expect(parsed.long.sections[2]!.paragraphs[0]!.text).toBe(text);
    expect(parsed.short.headline).toBe("<b>Fund it</b>");
  });

  it.each([
    ["a path whose position_ref is not a position", (body: StoryBody): void => {
      body.short.paths[1]!.position_ref = "P3";
    }, "short.paths.1.position_ref"],
    ["the same position twice", (body: StoryBody): void => {
      body.short.paths[1]!.position_ref = "P1";
    }, "short.paths.1.position_ref"],
    ["a position left out", (body: StoryBody): void => {
      body.short.paths = [body.short.paths[0]!];
    }, "short.paths"],
    ["a shape that is not offered", (body: StoryBody): void => {
      body.shape_id = "legal";
    }, "shape_id"],
    ["an unknown citation in the change text", (body: StoryBody): void => {
      body.short.change.node_refs = ["node:elsewhere"];
    }, "short.change.node_refs.0"],
    ["an unknown citation in a path line", (body: StoryBody): void => {
      body.short.paths[0]!.node_refs = ["P1", "node:elsewhere"];
    }, "short.paths.0.node_refs.1"],
    ["an unknown citation in the reviewer's note", (body: StoryBody): void => {
      body.reviewer_note = paragraph("The verdict leans on one argued point.", ["node:elsewhere"]);
    }, "reviewer_note.node_refs.0"],
    ["an unknown citation in a reason", (body: StoryBody): void => {
      body.why.reasons[0]!.node_refs = ["node:elsewhere"];
    }, "why.reasons.0.node_refs.0"],
    ["a story with no confidence sentence", (body: StoryBody): void => {
      delete (body.short as Partial<StoryBody["short"]>).confidence;
    }, "short.confidence"],
    ["a blank confidence sentence", (body: StoryBody): void => {
      body.short.confidence = "   ";
    }, "short.confidence"],
    ["a confidence sentence over 2000 characters", (body: StoryBody): void => {
      body.short.confidence = "s".repeat(2001);
    }, "short.confidence"],
    ["a story with no reasons", (body: StoryBody): void => {
      body.why.reasons = [];
    }, "why.reasons"],
    ["four reasons", (body: StoryBody): void => {
      body.why.reasons = [1, 2, 3, 4].map((index) => paragraph(`Reason ${String(index)}.`));
    }, "why.reasons"],
    ["a reason over 5000 characters", (body: StoryBody): void => {
      body.why.reasons[0]!.text = "r".repeat(5001);
    }, "why.reasons.0.text"],
    ["a story without why", (body: StoryBody): void => {
      delete (body as Partial<StoryBody>).why;
    }, "why"]
  ])("refuses %s", (name, mutate, path) => {
    const body = story();
    mutate(body);
    // Practice 2026-10-14: a size refusal's repair also states the limit; every other refusal is a code and a path.
    const limit = STATED_SIZE_LIMITS[name];
    expect(refused(classifyStoryContent(JSON.stringify(body), INDEX)))
      .toEqual({ code: CONTENT_CODES[name] ?? "SCHEMA_FAILED", path, ...(limit === undefined ? {} : { limit: { path, ...limit } }) });
  });

  it.each([
    ["a NUL in the headline", (body: StoryBody): void => {
      body.short.headline = "Fund the\u0000 extension";
    }, "short.headline"],
    ["a right-to-left override in a paragraph", (body: StoryBody): void => {
      body.long.sections[2]!.paragraphs[0]!.text = "Funding \u202Edleh\u202C up.";
    }, "long.sections.2.paragraphs.0.text"],
    ["a directional isolate in a path line", (body: StoryBody): void => {
      body.short.paths[1]!.line = "Do not fund it: \u2067the cost objection\u2069 was answered.";
    }, "short.paths.1.line"],
    ["an escape character in a section title", (body: StoryBody): void => {
      body.long.sections[0]!.title = "What you are \u001B[31mreally\u001B[0m deciding";
    }, "long.sections.0.title"],
    ["a control character in the reviewer's note", (body: StoryBody): void => {
      body.reviewer_note = paragraph("The verdict leans on one\u0007 argued point.", ["P3"]);
    }, "reviewer_note.text"],
    ["an isolate in the summary", (body: StoryBody): void => {
      body.short.summary = "Our reading of your question: \u2066whether the extension is worth its cost.";
    }, "short.summary"],
    ["an override in the change text", (body: StoryBody): void => {
      body.short.change.text = "A measured drop in \u202Dridership would move the savings point.";
    }, "short.change.text"],
    ["an isolate in the confidence sentence", (body: StoryBody): void => {
      body.short.confidence = "Fairly sure, as long as \u2068the forecast\u2069 holds.";
    }, "short.confidence"],
    ["a control character in a reason", (body: StoryBody): void => {
      body.why.reasons[0]!.text = "The savings\u0008 argument held up.";
    }, "why.reasons.0.text"]
  ])("takes %s out in code instead of refusing the reply: the story is accepted with every visible character kept", (_name, mutate, path) => {
    const body = story();
    mutate(body);
    const content = JSON.stringify(body);
    expect(classifyStoryContent(content, INDEX).parseStatus).toBe("PARSED");
    const textAt = (value: unknown): string => String(path.split(".").reduce<unknown>((at, key) => (at as Record<string, unknown>)[key], value));
    const sent = textAt(body);
    const read = textAt(parseStoryBody(content, INDEX));
    expect(read).not.toMatch(/[\u0000-\u0008\u000B-\u001F\u202A-\u202E\u2066-\u2069]/u);
    expect(read).toBe(sent.replace(/[\u0000-\u0008\u000B-\u001F\u202A-\u202E\u2066-\u2069]/gu, ""));
  });

  describe("no point numbers in the texts the site shows (there is no appendix there)", () => {
    it.each([
      ["the headline", (body: StoryBody): void => {
        body.short.headline = "Fund the extension: P3 carries it.";
      }, "short.headline"],
      ["the summary", (body: StoryBody): void => {
        body.short.summary = "Our reading of your question: whether the extension is worth its cost. It is, mainly on P3.";
      }, "short.summary"],
      ["a path line", (body: StoryBody): void => {
        body.short.paths[1]!.line = "Do not fund it: the cost objection (P3) was answered.";
      }, "short.paths.1.line"],
      ["the change text", (body: StoryBody): void => {
        body.short.change.text = "A measured drop in ridership would move P3.";
      }, "short.change.text"],
      ["the reviewer's note", (body: StoryBody): void => {
        body.reviewer_note = paragraph("The verdict leans on P3, which was only argued.", ["P3"]);
      }, "reviewer_note.text"],
      ["the confidence sentence", (body: StoryBody): void => {
        body.short.confidence = "Fairly sure, as long as P3 holds.";
      }, "short.confidence"]
    ])("refuses a point number in %s, at its own path, without echoing the text", (_name, mutate, path) => {
      const body = story();
      mutate(body);
      const result = classifyStoryContent(JSON.stringify(body), INDEX);
      expect(refused(result)).toEqual({ code: "STORY_SHORT_POINT_NUMBER", path });
      expect(result.parseError).toContain("STORY_SHORT_POINT_NUMBER");
      expect(result.parseError).not.toMatch(/carries it|mainly on|cost objection|ridership|leans on|as long as/u);
      expect(() => parseStoryBody(JSON.stringify(body), INDEX))
        .toThrowError(expect.objectContaining({ code: "STORY_CONTENT_INVALID" }));
    });

    it("still accepts a point number in the long version", () => {
      const body = story();
      body.long.sections[2]!.paragraphs[0]!.text = "Funding held up, mainly on P3 and P14.";
      expect(classifyStoryContent(JSON.stringify(body), INDEX)).toEqual({ parseStatus: "PARSED", parseError: null });
    });

    it("still accepts a point number in a reason: why is printed only in the full report", () => {
      const body = story();
      body.why.reasons = [
        paragraph("The fares cover the running costs (P3).", ["P3"]),
        paragraph("The overrun objection was answered, see P4.", ["P4"])
      ];
      expect(classifyStoryContent(JSON.stringify(body), INDEX)).toEqual({ parseStatus: "PARSED", parseError: null });
    });

    it("still lets the reviewer's note cite points in its node_refs, naming them in words", () => {
      const body = story();
      body.reviewer_note = paragraph("The verdict leans on the savings point, which was only argued.", ["P3"]);
      expect(classifyStoryContent(JSON.stringify(body), INDEX)).toEqual({ parseStatus: "PARSED", parseError: null });
    });

    it.each([
      ["PS", "Fund it. PS: the savings held up."],
      ["P0", "Fund it: P0 is not a point number."],
      ["a letter glued to it", "Fund it, even with the MP3 archive and the P3a annex."],
      ["a lowercase p", "Fund it: p3 is not how a point is named."]
    ])("does not refuse %s in a short text", (_name, headline) => {
      const body = story();
      body.short.headline = headline;
      expect(classifyStoryContent(JSON.stringify(body), INDEX).parseStatus).toBe("PARSED");
    });
  });

  describe("no score or threshold of the material in any text (R1: the story speaks to the person)", () => {
    it("refuses \u201ea ob\u021binut 0,64\u201d at its own path, with a code, without echoing the text", () => {
      const body = story();
      body.long.sections[1]!.paragraphs[0]!.text = "Mutarea treptat\u0103 a ob\u021binut 0,64.";
      const result = classifyStoryContent(JSON.stringify(body), INDEX);
      expect(refused(result)).toEqual({ code: "STORY_TEXT_SCORE_VALUE", path: "long.sections.1.paragraphs.0.text" });
      expect(result.parseError).toContain("STORY_TEXT_SCORE_VALUE");
      expect(result.parseError).not.toMatch(/Mutarea|ob\u021binut|0,64/u);
      expect(() => parseStoryBody(JSON.stringify(body), INDEX))
        .toThrowError(expect.objectContaining({ code: "STORY_CONTENT_INVALID" }));
    });

    it("refuses 0.64 in a reason", () => {
      const body = story();
      body.why.reasons[0]!.text = "The savings argument scored 0.64 once the objections were counted.";
      const result = classifyStoryContent(JSON.stringify(body), INDEX);
      expect(refused(result)).toEqual({ code: "STORY_TEXT_SCORE_VALUE", path: "why.reasons.0.text" });
      expect(result.parseError).toContain("STORY_TEXT_SCORE_VALUE");
    });

    it("refuses a threshold written with one decimal, 0,7", () => {
      const body = story();
      body.long.sections[2]!.paragraphs[0]!.text = "Nicio variant\u0103 nu a ajuns la pragul de 0,7.";
      const result = classifyStoryContent(JSON.stringify(body), INDEX);
      expect(refused(result)).toEqual({ code: "STORY_TEXT_SCORE_VALUE", path: "long.sections.2.paragraphs.0.text" });
      expect(result.parseError).toContain("STORY_TEXT_SCORE_VALUE");
    });

    it.each([
      ["the headline", (body: StoryBody): void => { body.short.headline = "Fund it: it scored 0.64."; }, "short.headline"],
      ["the summary", (body: StoryBody): void => { body.short.summary = "Funding scored 0,58 against the rest."; }, "short.summary"],
      ["the confidence sentence", (body: StoryBody): void => { body.short.confidence = "Fairly sure: below the 0.70 line."; }, "short.confidence"],
      ["a path line", (body: StoryBody): void => { body.short.paths[1]!.line = "Do not fund it: it ended at 0.58."; }, "short.paths.1.line"],
      ["the change text", (body: StoryBody): void => { body.short.change.text = "Anything that lifts it past 0,7 would change it."; }, "short.change.text"],
      ["a section title", (body: StoryBody): void => { body.long.sections[1]!.title = "Why 0.64 is not enough"; }, "long.sections.1.title"],
      ["a paragraph", (body: StoryBody): void => { body.long.sections[2]!.paragraphs[0]!.text = "Funding held up (0,35 was the floor)."; }, "long.sections.2.paragraphs.0.text"],
      ["a reason", (body: StoryBody): void => { body.why.reasons[0]!.text = "It led, 0.64 to 0.58."; }, "why.reasons.0.text"],
      ["the reviewer's note", (body: StoryBody): void => {
        body.reviewer_note = paragraph("The leading answer sits at 0,64 only.", ["P3"]);
      }, "reviewer_note.text"]
    ])("refuses a score value in %s, at its own path", (_name, mutate, path) => {
      const body = story();
      mutate(body);
      const result = classifyStoryContent(JSON.stringify(body), INDEX);
      expect(refused(result)).toEqual({ code: "STORY_TEXT_SCORE_VALUE", path });
      expect(result.parseError).toContain("STORY_TEXT_SCORE_VALUE");
    });

    it.each([
      ["a percentage the debate argued", "The new salary is 35% higher than the old one."],
      ["a figure with a digit on either side", "The rent is 10,640 lei a year, not 0,645 of the salary."],
      ["a longer decimal that only starts like a score", "Inflation ran at 0.643 last quarter."],
      ["a number the material does not hold", "The tram runs every 0.25 hours at peak."],
      ["a rounding of a threshold the material never prints", "Roughly 0,3 of the budget is fixed."],
      ["a range that only looks like one, the point read literally", "Children aged 0-7 ride free, and 0 64 is a bus line."],
      // A percentage is the debate's own figure, even when its digits match a
      // threshold: an interest rate of 0,35% a month, a fee of 0.64 %.
      ["a small percentage that shares a threshold's digits", "The loan costs 0,35% a month, and the fee is 0.64 % of the sum."]
    ])("accepts %s", (_name, text) => {
      const body = story();
      body.long.sections[2]!.paragraphs[0]!.text = text;
      body.short.summary = text;
      expect(classifyStoryContent(JSON.stringify(body), INDEX)).toEqual({ parseStatus: "PARSED", parseError: null });
    });

    it("still refuses a score followed by other punctuation, or by a percent sign further on", () => {
      for (const text of ["It led at 0,64, clearly.", "It led (0.64).", "0,64 of the way; 5% more needed."]) {
        const body = story();
        body.short.summary = text;
        const result = classifyStoryContent(JSON.stringify(body), INDEX);
        expect(refused(result)).toEqual({ code: "STORY_TEXT_SCORE_VALUE", path: "short.summary" });
        expect(result.parseError).toContain("STORY_TEXT_SCORE_VALUE");
      }
    });

    it("accepts every text when the material holds no score at all", () => {
      const body = story();
      body.short.headline = "Fund it: it scored 0.64.";
      expect(classifyStoryContent(JSON.stringify(body), { ...INDEX, scoreTexts: new Set() }).parseStatus).toBe("PARSED");
    });

    it("throws for score texts that are not a printed decimal: an empty one would refuse every text", () => {
      const content = JSON.stringify(story());
      for (const bad of ["", "0.6.4", "abc", "0,64 "]) {
        expect(() => classifyStoryContent(content, { ...INDEX, scoreTexts: new Set(["0.64", bad]) }))
          .toThrowError(expect.objectContaining({ code: "STORY_SCORE_TEXTS_INVALID" }));
      }
    });
  });

  describe("no code token of the material in any text (fix round 2: STORY_TEXT_ENGINE_TOKEN)", () => {
    it("holds the labels, the fates, the ways of knowing and the material's underscore keys", () => {
      for (const token of [
        "SUPPORTED", "CONTESTED", "UNSUPPORTED", "SPLIT", "HELD_UP", "PARTLY_HELD", "FELL", "SET_ASIDE",
        "LOOKED_UP", "RAN", "REASONING",
        "known_by", "rule_in_words", "confidence_band", "judge_spread", "high_cut", "low_cut", "tie_margin"
      ]) {
        expect([token, STORY_ENGINE_TOKENS.includes(token)]).toEqual([token, true]);
      }
      // Only code's shapes: all capitals and underscores, or a key with an underscore.
      for (const token of STORY_ENGINE_TOKENS) expect(token).toMatch(/^(?:[A-Z_]+|[a-z]+(?:_[a-z]+)+)$/u);
    });

    it.each([
      ["a label in the headline", (body: StoryBody): void => { body.short.headline = "Fund it: SUPPORTED."; }, "short.headline"],
      ["a fate in a path line", (body: StoryBody): void => { body.short.paths[0]!.line = "Funding HELD_UP under scrutiny."; }, "short.paths.0.line"],
      ["a way of knowing in a paragraph", (body: StoryBody): void => {
        body.long.sections[2]!.paragraphs[0]!.text = "The savings point is REASONING only.";
      }, "long.sections.2.paragraphs.0.text"],
      ["RAN as a whole capital token in the summary", (body: StoryBody): void => {
        body.short.summary = "The fare model was RAN, so it is a finding.";
      }, "short.summary"],
      ["a material key in a reason", (body: StoryBody): void => { body.why.reasons[0]!.text = "Its known_by was a source."; }, "why.reasons.0.text"],
      ["a material key in the change text", (body: StoryBody): void => {
        body.short.change.text = "See rule_in_words for what would change it.";
      }, "short.change.text"],
      ["a material key in the confidence sentence", (body: StoryBody): void => {
        body.short.confidence = "Fairly sure: the confidence_band is FULL.";
      }, "short.confidence"],
      ["a threshold key in a section title", (body: StoryBody): void => { body.long.sections[1]!.title = "Inside the tie_margin"; }, "long.sections.1.title"],
      ["a label in the reviewer's note", (body: StoryBody): void => {
        body.reviewer_note = paragraph("A CONTESTED label hides how close it was.", ["P3"]);
      }, "reviewer_note.text"]
    ])("refuses %s, at its own path, without echoing the text", (_name, mutate, path) => {
      const body = story();
      mutate(body);
      const result = classifyStoryContent(JSON.stringify(body), INDEX);
      expect(refused(result)).toEqual({ code: "STORY_TEXT_ENGINE_TOKEN", path });
      expect(result.parseError).toContain("STORY_TEXT_ENGINE_TOKEN");
      expect(result.parseError).not.toMatch(/Fund it|scrutiny|savings|fare model|what would|Fairly sure|Inside|hides/u);
    });

    it.each([
      ["the same words in ordinary case", "The plan ran well, fell short once, is supported by the figures and was contested by the council."],
      ["a capitalised first word", "Supported by the council, the plan went ahead. Reasoning alone cannot settle it."],
      ["longer words that start like a token", "RANDOM checks and FELLOWS agreed; the UNSUPPORTEDLY loud claim fell."],
      ["longer words that end like a token", "The project OVERRAN, and MISREASONING, not the budget, was to blame."],
      ["the key's words written apart", "Known by a source, set aside for now, the tie margin of the vote was small."],
      ["a token glued to a letter or digit", "The HELD_UPx code and REASONING2 are not tokens here."]
    ])("accepts %s", (_name, text) => {
      const body = story();
      body.short.summary = text;
      body.long.sections[2]!.paragraphs[0]!.text = text;
      expect(classifyStoryContent(JSON.stringify(body), INDEX)).toEqual({ parseStatus: "PARSED", parseError: null });
    });

    it("refuses only the tokens the index holds: one the question itself uses is left out of it (fix round 3)", () => {
      const withoutRan = new Set(STORY_ENGINE_TOKENS.filter((token) => token !== "RAN"));
      const body = story();
      body.short.summary = "Open RAN lets the operator mix vendors, so the plan holds.";
      expect(classifyStoryContent(JSON.stringify(body), { ...INDEX, engineTokens: withoutRan }))
        .toEqual({ parseStatus: "PARSED", parseError: null });
      // The same text against the full set is refused: the exemption comes from the index alone.
      expect(refused(classifyStoryContent(JSON.stringify(body), INDEX))).toEqual({ code: "STORY_TEXT_ENGINE_TOKEN", path: "short.summary" });
      // And every other token still is.
      body.short.summary = "Open RAN is SUPPORTED.";
      expect(classifyStoryContent(JSON.stringify(body), { ...INDEX, engineTokens: withoutRan }).parseError)
        .toContain("STORY_TEXT_ENGINE_TOKEN");
    });

    it("throws for engine tokens that are not code tokens: an empty one would refuse every text", () => {
      const content = JSON.stringify(story());
      for (const bad of ["", "RAN|FELL", "set aside", "ran"]) {
        expect(() => classifyStoryContent(content, { ...INDEX, engineTokens: new Set(["SUPPORTED", bad]) }))
          .toThrowError(expect.objectContaining({ code: "STORY_ENGINE_TOKENS_INVALID" }));
      }
    });

    it("never refuses the story's own fate codes, which are data, not text", () => {
      const body = story();
      body.short.paths[0]!.fate = "SET_ASIDE";
      expect(classifyStoryContent(JSON.stringify(body), INDEX)).toEqual({ parseStatus: "PARSED", parseError: null });
    });
  });

  it("accepts line feeds and tabs inside a text", () => {
    const body = story();
    body.long.sections[2]!.paragraphs[0]!.text = "Funding held up.\n\tThe savings point was never answered.";
    expect(classifyStoryContent(JSON.stringify(body), INDEX).parseStatus).toBe("PARSED");
  });

  describe("more positions than the site shows (the 8-path cap)", () => {
    // Task 3 numbers the positions strongest first, so P1 is the strongest and P9 the weakest.
    const positions = Array.from({ length: 9 }, (_, index) => `P${String(index + 1)}`);
    const wide: StoryMaterialIndex = {
      nodeIds: new Set(positions),
      positionIds: new Set(positions),
      positionOrder: positions,
      shapeIds: new Set(["general"]),
      pathCap: 8,
      scoreTexts: SCORE_TEXTS,
      engineTokens: new Set(STORY_ENGINE_TOKENS)
    };
    function withPaths(ids: readonly string[]): string {
      const body = story();
      body.short.paths = ids.map((id) => ({
        // The short version never names a point number (Task 11 fix round 1), so the line does not either.
        position_ref: id, fate: "PARTLY_HELD" as const, line: "One of the positions argued.", node_refs: [id]
      }));
      body.short.change.node_refs = [];
      body.why.reasons.forEach((entry) => { entry.node_refs = []; });
      body.long.sections.forEach((section) => section.paragraphs.forEach((entry) => { entry.node_refs = []; }));
      return JSON.stringify(body);
    }

    it("accepts the 8 strongest of 9 positions", () => {
      expect(classifyStoryContent(withPaths(positions.slice(0, 8)), wide).parseStatus).toBe("PARSED");
    });

    it("refuses 8 entries that drop the strongest, at the entry that is not among the 8 strongest", () => {
      const result = classifyStoryContent(withPaths(positions.slice(1, 9)), wide);
      expect(refused(result)).toEqual({ code: "STORY_PATH_NOT_AMONG_STRONGEST", path: "short.paths.7.position_ref" });
      expect(result.parseError).toContain("STORY_PATH_NOT_AMONG_STRONGEST");
    });

    it("reads the strength order from positionOrder, not from the reference numbers", () => {
      const weakestFirst: StoryMaterialIndex = { ...wide, positionOrder: [...positions].reverse() };
      expect(classifyStoryContent(withPaths(positions.slice(1, 9)), weakestFirst).parseStatus).toBe("PARSED");
      expect(refused(classifyStoryContent(withPaths(positions.slice(0, 8)), weakestFirst))).toEqual({
        code: "STORY_PATH_NOT_AMONG_STRONGEST", path: "short.paths.0.position_ref"
      });
    });

    it("refuses 7 entries for 9 positions", () => {
      expect(refused(classifyStoryContent(withPaths(positions.slice(0, 7)), wide))).toEqual({ code: "STORY_POSITION_COVERAGE", path: "short.paths" });
    });

    it("refuses 9 entries: the form caps the paths at 8", () => {
      expect(refused(classifyStoryContent(withPaths(positions), wide))).toEqual({
        code: "SCHEMA_FAILED", path: "short.paths", limit: { path: "short.paths", bound: "at most", size: 8, unit: "items" }
      });
    });
  });

  describe("an index built wrongly is a programming error, thrown loudly", () => {
    const content = JSON.stringify(story());

    it.each([0, 9, 2.5, Number.NaN])("refuses a pathCap of %s", (pathCap) => {
      expect(() => classifyStoryContent(content, { ...INDEX, pathCap }))
        .toThrowError(expect.objectContaining({ code: "STORY_PATH_CAP_INVALID" }));
      expect(() => parseStoryBody(content, { ...INDEX, pathCap }))
        .toThrowError(expect.objectContaining({ code: "STORY_PATH_CAP_INVALID" }));
    });

    it("accepts the schema's own cap as the pathCap", () => {
      expect(classifyStoryContent(content, { ...INDEX, pathCap: STORY_BODY_LIMITS.maxPaths }).parseStatus).toBe("PARSED");
    });

    it.each([
      ["a position missing from the order", ["P1"]],
      ["a reference that is not a position", ["P1", "P3"]],
      ["a position listed twice", ["P1", "P2", "P1"]]
    ])("refuses a positionOrder with %s", (_name, positionOrder) => {
      expect(() => classifyStoryContent(content, { ...INDEX, positionOrder }))
        .toThrowError(expect.objectContaining({ code: "STORY_POSITION_ORDER_INVALID" }));
    });
  });
});

const SATISFIED = {
  satisfied: true,
  objection: null,
  criteria: {
    faithful_to_material: true,
    agrees_with_label: true,
    fair_to_losing_paths: true,
    no_overstatement: true,
    citations_correct: true,
    reviewer_note_separate: true,
    goal_marked_as_reading: true,
    speaks_to_the_person: true
  }
};

describe("verdict story — the checker classifier", () => {
  it("accepts a satisfied verdict and an unsatisfied one with its objection", () => {
    expect(classifyCheckerContent(JSON.stringify(SATISFIED))).toEqual({ parseStatus: "PARSED", parseError: null });
    const unsatisfied = {
      ...SATISFIED,
      satisfied: false,
      objection: "The summary calls the answer settled; the label says the debate did not settle it.",
      criteria: { ...SATISFIED.criteria, agrees_with_label: false }
    };
    expect(parseCheckerVerdict(JSON.stringify(unsatisfied))).toEqual(unsatisfied);
  });

  it("refuses an unsatisfied verdict that gives no objection, at the objection's path", () => {
    const content = JSON.stringify({ ...SATISFIED, satisfied: false });
    expect(refused(classifyCheckerContent(content))).toEqual({ code: "STORY_CHECKER_OBJECTION_REQUIRED", path: "objection" });
  });

  it.each([
    ["a NUL", "The summary calls the answer settled;\u0000 the label does not."],
    ["a right-to-left override", "The summary calls the answer \u202Edelttes\u202C; the label does not."]
  ])("takes %s out of an objection in code instead of refusing it", (_name, objection) => {
    const content = JSON.stringify({
      ...SATISFIED, satisfied: false, objection, criteria: { ...SATISFIED.criteria, agrees_with_label: false }
    });
    expect(classifyCheckerContent(content).parseStatus).toBe("PARSED");
    expect(parseCheckerVerdict(content).objection).toBe(objection.replace(/[\u0000\u202C\u202E]/gu, ""));
  });

  it("refuses a satisfied verdict with an unmet criterion, at satisfied", () => {
    const content = JSON.stringify({ ...SATISFIED, criteria: { ...SATISFIED.criteria, no_overstatement: false } });
    const result = classifyCheckerContent(content);
    expect(refused(result)).toEqual({ code: "STORY_CHECKER_SATISFIED_WITH_UNMET_CRITERION", path: "satisfied" });
    expect(result.parseError).toContain("STORY_CHECKER_SATISFIED_WITH_UNMET_CRITERION");
    expect(() => parseCheckerVerdict(content))
      .toThrowError(expect.objectContaining({ code: "STORY_CHECKER_CONTENT_INVALID" }));
  });

  it("refuses a verdict that leaves out a criterion", () => {
    const { goal_marked_as_reading: _left, ...criteria } = SATISFIED.criteria;
    expect(refused(classifyCheckerContent(JSON.stringify({ ...SATISFIED, criteria })))).toEqual({
      code: "SCHEMA_FAILED", path: "criteria.goal_marked_as_reading"
    });
    const { speaks_to_the_person: _alsoLeft, ...withoutSpeaks } = SATISFIED.criteria;
    expect(refused(classifyCheckerContent(JSON.stringify({ ...SATISFIED, criteria: withoutSpeaks })))).toEqual({
      code: "SCHEMA_FAILED", path: "criteria.speaks_to_the_person"
    });
  });

  it("refuses a satisfied verdict for a story that does not speak to the person", () => {
    const content = JSON.stringify({ ...SATISFIED, criteria: { ...SATISFIED.criteria, speaks_to_the_person: false } });
    expect(refused(classifyCheckerContent(content))).toEqual({ code: "STORY_CHECKER_SATISFIED_WITH_UNMET_CRITERION", path: "satisfied" });
    const objected = {
      ...SATISFIED,
      satisfied: false,
      objection: "The summary talks about the judges and never answers the question.",
      criteria: { ...SATISFIED.criteria, speaks_to_the_person: false }
    };
    expect(parseCheckerVerdict(JSON.stringify(objected))).toEqual(objected);
  });

  it("drops an extra member (LG-A, UNASKED_KEYS) and refuses text that is not JSON", () => {
    expect(classifyCheckerContent(JSON.stringify({ ...SATISFIED, score: 9 }))).toEqual({ parseStatus: "PARSED", parseError: null, jsonRepair: "UNASKED_KEYS" });
    expect(classifyCheckerContent("Looks fine to me.").parseStatus).toBe("PARSE_FAILED");
    expect(() => parseCheckerVerdict("Looks fine to me."))
      .toThrowError(expect.objectContaining({ code: "STORY_CHECKER_CONTENT_INVALID" }));
  });
});

/**
 * Story v4 (R1d, design decision 2; INTERFACE §5.4): the AI never writes the shape. Code chose one
 * (`storyShapeOf`), the material index carries it (`fixedShapeId`), and the reader sets `shape_id` on the decoded
 * reply before the fixer, the trailing-object test and the schema. The pack still bounds it (STORY_UNKNOWN_SHAPE).
 */
describe("story v4 — the shape is set by code, and still checked against the pack", () => {
  const STOP = { finishReason: "stop" } as const;
  const V4_INDEX: StoryMaterialIndex = { ...INDEX, fixedShapeId: "health" };
  function withoutShape(): Omit<StoryBody, "shape_id"> {
    const { shape_id: _shape, ...rest } = story();
    return rest;
  }

  it("accepts a v4 reply with no shape_id and reads it with the shape code chose", () => {
    const content = JSON.stringify(withoutShape());
    expect(classifyStoryContent(content, V4_INDEX)).toEqual({ parseStatus: "PARSED", parseError: null });
    expect(parseStoryBody(content, V4_INDEX)).toEqual({ ...story(), shape_id: "health" });
  });

  it("overwrites a shape_id the AI wrote anyway, and names no repair for it", () => {
    const content = JSON.stringify({ ...story(), shape_id: "general" });
    expect(classifyStoryContent(content, V4_INDEX)).toEqual({ parseStatus: "PARSED", parseError: null });
    expect(parseStoryBody(content, V4_INDEX).shape_id).toBe("health");
  });

  it("still refuses a shape the pack does not offer, at shape_id (an index built with a foreign shape)", () => {
    const result = classifyStoryContent(JSON.stringify(withoutShape()), { ...INDEX, fixedShapeId: "legal" });
    expect(refused(result)).toEqual({ code: "STORY_UNKNOWN_SHAPE", path: "shape_id" });
    expect(result.parseError).toContain("STORY_UNKNOWN_SHAPE");
  });

  it("sets the shape inside the trailing-object check too (a reply that ends with its object after prose)", () => {
    // A straight quote written raw inside a text (MiMo's habit), after prose with no brace: no earlier read decodes it,
    // so only the trailing-object read does, and its check passes only with code's shape set.
    const sent = withoutShape();
    sent.long.sections[2]!.paragraphs[0]!.text = "Funding held up, „as the city said\" in its report.";
    const content = `I checked the material first.\n${JSON.stringify(sent).replace("\\\"", "\"")}`;
    expect(classifyStoryContent(content, V4_INDEX, STOP)).toMatchObject({ parseStatus: "PARSED", jsonRepair: "TRAILING_OBJECT" });
    const body = parseStoryBody(content, V4_INDEX, STOP);
    expect(body.shape_id).toBe("health");
    // Task 12 review Minor 2 (final wave B16): the raw-quote text is read back whole, its stray quote kept as written.
    expect(body.long.sections[2]!.paragraphs[0]!.text).toBe("Funding held up, „as the city said\" in its report.");
    // Control: the same reply against a v3 index (no shape set by code) stays refused.
    expect(classifyStoryContent(content, INDEX, STOP).parseStatus).toBe("PARSE_FAILED");
  });

  it("v3 is unchanged: an index without fixedShapeId reads the AI's own shape and refuses a missing one", () => {
    expect(Object.hasOwn(INDEX, "fixedShapeId")).toBe(false);
    expect(parseStoryBody(JSON.stringify({ ...story(), shape_id: "health" }), INDEX).shape_id).toBe("health");
    expect(refused(classifyStoryContent(JSON.stringify(withoutShape()), INDEX))).toEqual({ code: "SCHEMA_FAILED", path: "shape_id" });
  });
});

/**
 * Story v4 (R1d, spec §7.2 item 7; INTERFACE §5.3): the checker says whether a problem would MISLEAD the person.
 * Only `misleading: true` starts round 2 (Task 15); `satisfied: false, misleading: false` is a wording note.
 */
describe("story v4 — the checker's misleading", () => {
  const V4_SATISFIED = { satisfied: true, misleading: false, objection: null, criteria: SATISFIED.criteria };
  const MISLEADING = {
    satisfied: false,
    misleading: true,
    objection: "The summary presents the disputed fare model as settled.",
    criteria: { ...SATISFIED.criteria, no_overstatement: false }
  };
  const WORDING_NOTE = { ...MISLEADING, misleading: false, objection: "Say fares rather than tickets in the headline." };

  it("accepts a satisfied verdict, a misleading problem and a wording note, each read back exactly", () => {
    for (const verdict of [V4_SATISFIED, MISLEADING, WORDING_NOTE]) {
      const content = JSON.stringify(verdict);
      expect(classifyCheckerContent(content, undefined, undefined, true)).toEqual({ parseStatus: "PARSED", parseError: null });
      expect(parseCheckerVerdict(content, undefined, true)).toEqual(verdict);
    }
    expect(StoryCheckerV4VerdictSchema.safeParse(MISLEADING).success).toBe(true);
  });

  it("refuses misleading with a satisfied verdict, at misleading", () => {
    const result = classifyCheckerContent(JSON.stringify({ ...V4_SATISFIED, misleading: true }), undefined, undefined, true);
    expect(refused(result)).toEqual({ code: "STORY_CHECKER_MISLEADING_WITHOUT_OBJECTION", path: "misleading" });
    expect(result.parseError).toContain("STORY_CHECKER_MISLEADING_WITHOUT_OBJECTION");
  });

  it("refuses misleading without an objection: v3's rule speaks first, the misleading rule too", () => {
    const result = classifyCheckerContent(JSON.stringify({ ...MISLEADING, objection: null }), undefined, undefined, true);
    expect(refused(result)).toEqual({ code: "STORY_CHECKER_OBJECTION_REQUIRED", path: "objection" });
    expect(result.parseError).toContain("STORY_CHECKER_OBJECTION_REQUIRED");
    expect(result.parseError).toContain("STORY_CHECKER_MISLEADING_WITHOUT_OBJECTION");
    expect(() => parseCheckerVerdict(JSON.stringify({ ...MISLEADING, objection: null }), undefined, true))
      .toThrowError(expect.objectContaining({ code: "STORY_CHECKER_CONTENT_INVALID" }));
  });

  it("refuses a v4 verdict that leaves out misleading, and keeps v3's three rules", () => {
    expect(refused(classifyCheckerContent(JSON.stringify(SATISFIED), undefined, undefined, true)))
      .toEqual({ code: "SCHEMA_FAILED", path: "misleading" });
    expect(refused(classifyCheckerContent(JSON.stringify({ ...V4_SATISFIED, criteria: { ...SATISFIED.criteria, citations_correct: false } }),
      undefined, undefined, true))).toEqual({ code: "STORY_CHECKER_SATISFIED_WITH_UNMET_CRITERION", path: "satisfied" });
    expect(refused(classifyCheckerContent(JSON.stringify({ ...WORDING_NOTE, objection: null }), undefined, undefined, true)))
      .toEqual({ code: "STORY_CHECKER_OBJECTION_REQUIRED", path: "objection" });
    // A hidden character is taken out in code, never a reason to ask again.
    const hidden = JSON.stringify({ ...WORDING_NOTE, objection: "Fix the ‮headline‬." });
    expect(classifyCheckerContent(hidden, undefined, undefined, true).parseStatus).toBe("PARSED");
    expect(parseCheckerVerdict(hidden, undefined, true).objection).toBe("Fix the headline.");
  });

  it("a verdict read with the schema alone, outside the classifiers, still has a hidden character in its objection refused", () => {
    const raw = { ...MISLEADING, objection: "Fix the \u202eheadline\u202c." };
    const parsed = StoryCheckerV4VerdictSchema.safeParse(raw);
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => issue.message)).toContain("STORY_TEXT_CONTROL_CHARACTER");
  });

  it("holds the objection to LG-A's runaway limit, not to a number the form states", () => {
    const at = "x".repeat(STORY_CHECKER_RUNAWAY_LIMITS.maxObjectionChars);
    expect(classifyCheckerContent(JSON.stringify({ ...MISLEADING, objection: at }), undefined, undefined, true).parseStatus).toBe("PARSED");
    expect(refused(classifyCheckerContent(JSON.stringify({ ...MISLEADING, objection: `${at}x` }), undefined, undefined, true))).toEqual({
      code: "SCHEMA_FAILED", path: "objection",
      limit: { path: "objection", bound: "at most", size: STORY_CHECKER_RUNAWAY_LIMITS.maxObjectionChars, unit: "characters" }
    });
  });

  it("a v3 verdict object never gains misleading: absent from the form, dropped when a reply writes it anyway", () => {
    expect(Object.hasOwn(parseCheckerVerdict(JSON.stringify(SATISFIED)), "misleading")).toBe(false);
    expect(Object.hasOwn(parseCheckerVerdict(JSON.stringify(SATISFIED), undefined, false), "misleading")).toBe(false);
    // LG-A's fixer drops a root key the v3 form never names (UNASKED_KEYS): misleading is not a v3 member.
    const smuggled = JSON.stringify({ ...SATISFIED, misleading: true });
    expect(classifyCheckerContent(smuggled)).toEqual({ parseStatus: "PARSED", parseError: null, jsonRepair: "UNASKED_KEYS" });
    const read = parseCheckerVerdict(smuggled);
    expect(read).toEqual(SATISFIED);
    expect(Object.hasOwn(read, "misleading")).toBe(false);
  });
});
