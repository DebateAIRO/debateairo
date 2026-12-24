/**
 * V4 start step, Task 15 (spec 2026-11-03 §2.7, §4.3): each path's answer so far (its outcome), the gap round, the trust
 * word from the evidence, and the "+ N more to explore" list. A FAILED path has nothing; a READY one always has its text.
 * The trust word: no words → none; every word DIDNT_HOLD → DIDNT_HOLD; else the weakest of the rest (SURE > SURE_FOR_CASE
 * > STILL_ARGUED), the same rule for a path (from its points) and the main answer (from its paths).
 */
import { describe, expect, it } from "vitest";
import {
  PATH_RESULT_LIMITS, PathGapRoundSchema, PathOutcomeSchema, PathSettlesSchema, SettledItemSchema, mainAnswerTrustWordOf, oneCompanyMainTrustWordOf, pathTrustWordOf,
  settledItemsOf, settledTextOf, settlesBytesOf, startMoreOf, type PathSettles, type StartMenu, type TrustWord
} from "@debateai/contract";

const TEXT = { line: "Nuclear costs more than it saves within 20 years.", summary: "The costs come first; the savings much later.", fate: "HELD_UP" };
const READY = { state: "READY", text: TEXT, what_changed: ["The costs were checked against two sources."], view: null, trust: "SURE_FOR_CASE",
  rests_on: ["n1", "n2"] };
const FAILED = { state: "FAILED", text: null, what_changed: [], view: null, trust: null, rests_on: [] };
const path = (n: number) => ({ path_ref: `kp0${n}`, title: `Path ${n}`, question: `Question ${n}?`, viewpoint_ids: [`pt1${n}`], put_together: false, is_new: n === 3 });
const MENU = {
  menu_id: "AAAAAAAAAAAAAAAAAAAAAA", revision: 1, language: { code: "en", name: "English" },
  angles: [{ angle_id: "g1", kind: "GENERAL", label: "The whole picture" }],
  viewpoints: [1, 2, 3].map((n) => ({ viewpoint_id: `pt1${n}`, title: `Path ${n}`, question: `Question ${n}?`, why: "It matters.", angle_id: "g1", repeat_ids: [] })),
  repeats: [], paths: [1, 2, 3].map(path), cards: [], suggestions: []
} as StartMenu;

describe("a path's outcome", () => {
  it("has its text when ready, and nothing when it failed", () => {
    expect(PATH_RESULT_LIMITS).toEqual({ whatChangedMax: 3, restsOnMax: 120, gapPointsMax: 40, gapPointMaxChars: 400, moreMax: 54, settledMaxChars: 6000,
      settlesMaxBytes: 180_000, settlesItemsMax: 60, settlesItemMaxChars: 400, settlesNotTakenMax: 120, settlesWhatMaxChars: 200, settlesWhyMaxChars: 600,
      settlesNothingMaxChars: 2000 });
    expect(PathOutcomeSchema.safeParse(READY).success).toBe(true);
    expect(PathOutcomeSchema.safeParse(FAILED).success).toBe(true);
    expect(PathOutcomeSchema.safeParse({ ...FAILED, text: TEXT }).success).toBe(false);
    expect(PathOutcomeSchema.safeParse({ ...READY, text: null }).success).toBe(false);
    expect(PathOutcomeSchema.safeParse({ ...READY, what_changed: ["a", "b", "c", "d"] }).success).toBe(false);
    expect(PathOutcomeSchema.safeParse({ ...READY, rests_on: Array.from({ length: 121 }, (_, i) => `n${i}`) }).success).toBe(false);
  });

  // Intent first, part 2, Task 4 (spec 2026-12-21 §7 wording H): in a result debate a ready path also stores what it settled for the result.
  it("may store what the path settled, line breaks kept; a failed path never has it; a row written before it parses as it is", () => {
    const settled = "Flour 500 g\nButter 180 g\nDisputed: sugar 150 g or 200 g.";
    const read = PathOutcomeSchema.safeParse({ ...READY, settled });
    expect(read.success).toBe(true);
    expect(read.data?.settled).toBe(settled);
    expect(PathOutcomeSchema.parse({ ...READY, settled })).toEqual({ ...READY, settled });
    // Older rows (no settled member) parse unchanged, and gain no member.
    expect(Object.keys(PathOutcomeSchema.parse(READY))).toEqual(Object.keys(READY));
    expect(PathOutcomeSchema.parse(READY)).not.toHaveProperty("settled");
    expect(PathOutcomeSchema.safeParse({ ...FAILED, settled }).success).toBe(false);
    expect(PathOutcomeSchema.safeParse({ ...READY, settled: "" }).success).toBe(false);
    expect(PathOutcomeSchema.safeParse({ ...READY, settled: "x".repeat(PATH_RESULT_LIMITS.settledMaxChars) }).success).toBe(true);
    expect(PathOutcomeSchema.safeParse({ ...READY, settled: "x".repeat(PATH_RESULT_LIMITS.settledMaxChars + 1) }).success).toBe(false);
    expect(PathOutcomeSchema.safeParse({ ...READY, settled: null }).success).toBe(false);
  });

  it("keeps the gap round's points to a path id or none, each at most 400 characters, at most 40", () => {
    expect(PathGapRoundSchema.safeParse({ points: [{ text: "What about storage?", path_id: "b2" }, { text: "Any other way?", path_id: null }] }).success).toBe(true);
    expect(PathGapRoundSchema.safeParse({ points: [{ text: "x", path_id: "b9" }] }).success).toBe(false);
    expect(PathGapRoundSchema.safeParse({ points: [{ text: "x".repeat(401), path_id: null }] }).success).toBe(false);
    expect(PathGapRoundSchema.safeParse({ points: Array.from({ length: 41 }, () => ({ text: "x", path_id: null })) }).success).toBe(false);
  });
});

// The end game, stage 2, Task 19: what a path settled, item by item, and what it did not take.
describe("what a path settled, item by item", () => {
  const settles: PathSettles = { items: [{ item: "Butter: 180 g", rests_on: ["n1"], disputed: true, other: "200 g" },
    { item: "Salt: 8 g", rests_on: [], disputed: false, other: null }], not_taken: [], nothing_settled: null };
  const noVersion: PathSettles = { ...settles, items: [{ item: "Yeast: 7 g", rests_on: ["n2"], disputed: true, other: null }] };
  const nothing: PathSettles = { items: [], not_taken: [], nothing_settled: "The arguing settled no amount." };
  const reads = (value: unknown): boolean => PathSettlesSchema.safeParse(value).success;
  const itemOf = (item: string): PathSettles["items"][number] => ({ item, rests_on: [], disputed: false, other: null });
  const refusalOf = (more: Partial<PathSettles["not_taken"][number]> = {}): PathSettles["not_taken"][number] =>
    ({ point: "n3", what: "More butter", why: "It needs a strong mixer.", path_id: null, ...more });
  /** Items whose text, one to a line, is exactly `length` characters long. */
  const itemsOfTotalLength = (length: number): PathSettles["items"] => {
    const items: PathSettles["items"][number][] = [];
    for (let left = length; left > 0; left -= 401) items.push(itemOf("x".repeat(Math.min(400, left))));
    return items;
  };
  /** Chinese refusals until the part as it is stored takes exactly `bytes` bytes. */
  const settlesOfBytes = (bytes: number): PathSettles => {
    const withRefusals = (not_taken: PathSettles["not_taken"]): PathSettles => ({ items: [itemOf("黄油：180 克")], not_taken, nothing_settled: null });
    const refusals: PathSettles["not_taken"][number][] = [];
    const short = refusalOf({ point: "p", what: "x", why: "x" });
    for (;;) {
      const full = refusalOf({ point: `n${String(refusals.length)}`, what: "面".repeat(200), why: "面".repeat(600) });
      if (settlesBytesOf(withRefusals([...refusals, full, short])) > bytes) break;
      refusals.push(full);
    }
    const left = bytes - settlesBytesOf(withRefusals([...refusals, short]));
    const signs = Math.min(599, Math.floor(left / 3));
    const more = Math.min(199, Math.floor((left - signs * 3) / 3));
    return withRefusals([...refusals, refusalOf({ point: "p".repeat(1 + left - (signs + more) * 3), what: `x${"面".repeat(more)}`, why: `x${"面".repeat(signs)}` })]);
  };

  it("reads whole: items, refusals with their reason and the path they belong to, or nothing settled in one line", () => {
    const whole: PathSettles = { ...settles, not_taken: [refusalOf(), refusalOf({ point: "n4", why: "It is about the oven.\nThat is another path.", path_id: "b2" })] };
    for (const value of [settles, noVersion, nothing, whole]) expect(PathSettlesSchema.parse(value)).toEqual(value);
    for (const bad of [{ ...settles, extra: 1 }, { ...settles, not_taken: [{ ...refusalOf(), extra: 1 }] }, { ...settles, items: [{ ...itemOf("x"), extra: 1 }] },
      { ...settles, not_taken: [refusalOf({ path_id: "b9" as never })] }, { ...settles, not_taken: [refusalOf({ point: "" })] },
      { ...settles, items: [{ item: "x", disputed: false, other: null }] }]) expect(reads(bad), JSON.stringify(bad).slice(0, 120)).toBe(false);
  });

  it("says that nothing was settled exactly when it has no item, and another side only of a disputed item", () => {
    expect(reads({ ...settles, nothing_settled: "x" })).toBe(false);
    expect(reads({ ...nothing, nothing_settled: null })).toBe(false);
    expect(reads({ ...settles, items: [{ ...itemOf("Salt: 8 g"), other: "9 g" }] })).toBe(false);
    expect(reads(noVersion)).toBe(true);
  });

  it("bounds every text and list, and keeps an item, its other side and a refusal's name on one line", () => {
    const disputed = (other: string) => ({ ...settles, items: [{ ...itemOf("x"), disputed: true, other }] });
    const refusal = (more: Parameters<typeof refusalOf>[0]) => ({ ...settles, not_taken: [refusalOf(more)] });
    const of = (count: number) => Array.from({ length: count }, () => 0);
    for (const [fits, over] of [
      [{ ...settles, items: [itemOf("x".repeat(400))] }, { ...settles, items: [itemOf("x".repeat(401))] }],
      [disputed("x".repeat(400)), disputed("x".repeat(401))], [disputed("a b"), disputed("a\nb")],
      [refusal({ what: "x".repeat(200) }), refusal({ what: "x".repeat(201) })], [refusal({ what: "a b" }), refusal({ what: "a\u2028b" })],
      [refusal({ why: "x".repeat(600) }), refusal({ why: "x".repeat(601) })],
      [{ ...nothing, nothing_settled: "x".repeat(2_000) }, { ...nothing, nothing_settled: "x".repeat(2_001) }],
      [{ ...nothing, nothing_settled: "a b" }, { ...nothing, nothing_settled: "a\nb" }],
      [{ ...settles, items: of(60).map(() => itemOf("x")) }, { ...settles, items: of(61).map(() => itemOf("x")) }],
      [{ ...settles, not_taken: of(120).map(() => refusalOf()) }, { ...settles, not_taken: of(121).map(() => refusalOf()) }],
      [{ ...settles, items: itemsOfTotalLength(6_000) }, { ...settles, items: itemsOfTotalLength(6_001) }]
    ] as const) {
      expect(reads(fits), JSON.stringify(fits).slice(0, 120)).toBe(true);
      expect(reads(over), JSON.stringify(over).slice(0, 120)).toBe(false);
    }
  });

  it("is refused when the part it is stored in, its text and itself, would pass 180,000 bytes", () => {
    expect(settlesBytesOf(settles)).toBe(Buffer.byteLength(JSON.stringify({ settled: settledTextOf(settles), settles }), "utf8"));
    for (const [bytes, fits] of [[180_000, true], [180_001, false]] as const) {
      const one = settlesOfBytes(bytes);
      expect(settlesBytesOf(one)).toBe(bytes);
      expect(reads(one)).toBe(fits);
    }
  });

  it("as text: one item to a line, a disputed one with its other side in brackets, or (?) when that side gave none", () => {
    expect(settledTextOf(settles)).toBe("Butter: 180 g (200 g)\nSalt: 8 g");
    expect(settledTextOf(noVersion)).toBe("Yeast: 7 g (?)");
    expect(settledTextOf(nothing)).toBe("The arguing settled no amount.");
  });

  it("as a page may show it: each item, whether it is open, and its other side; never what it rests on, nor a refusal", () => {
    expect(settledItemsOf(settles)).toEqual([{ text: "Butter: 180 g", open: true, other: "200 g" }, { text: "Salt: 8 g", open: false, other: null }]);
    expect(settledItemsOf(noVersion)).toEqual([{ text: "Yeast: 7 g", open: true, other: null }]);
    expect(settledItemsOf(nothing)).toEqual([]);
    for (const item of [...settledItemsOf(settles), ...settledItemsOf(noVersion)]) expect(SettledItemSchema.parse(item)).toEqual(item);
    expect(SettledItemSchema.safeParse({ text: "Salt: 8 g", open: false, other: "9 g" }).success).toBe(false);
  });

  it("stands beside the text of a ready path, never alone and never on a failed one", () => {
    const settled = settledTextOf(settles);
    expect(PathOutcomeSchema.parse({ ...READY, settled, settles })).toEqual({ ...READY, settled, settles });
    expect(PathOutcomeSchema.safeParse({ ...READY, settles }).success).toBe(false);
    expect(PathOutcomeSchema.safeParse({ ...FAILED, settles }).success).toBe(false);
    expect(PathOutcomeSchema.safeParse({ ...FAILED, settled, settles }).success).toBe(false);
    expect(PathOutcomeSchema.parse({ ...READY, settled })).not.toHaveProperty("settles");
  });
});

describe("the trust word from the evidence", () => {
  it("takes the weakest word that held, or DIDNT_HOLD when nothing held", () => {
    const table: readonly (readonly [readonly (TrustWord | null)[], TrustWord | null])[] = [
      [[], null], [[null, null], null], [["SURE", "SURE"], "SURE"], [["SURE", "SURE_FOR_CASE"], "SURE_FOR_CASE"],
      [["SURE", "STILL_ARGUED", null], "STILL_ARGUED"], [["DIDNT_HOLD", "SURE"], "SURE"], [["DIDNT_HOLD", "DIDNT_HOLD"], "DIDNT_HOLD"],
      [["DIDNT_HOLD", "STILL_ARGUED"], "STILL_ARGUED"]
    ];
    for (const [words, expected] of table) {
      expect(pathTrustWordOf(words), JSON.stringify(words)).toBe(expected);
      expect(mainAnswerTrustWordOf(words), JSON.stringify(words)).toBe(expected);
    }
  });
});

describe("the main answer's word in a debate one company wrote", () => {
  const ready = (trust: TrustWord | null) => ({ state: "READY" as const, trust });
  const failed = { state: "FAILED" as const, trust: null };
  it("is never Sure, and never Didn't hold beside a path that stands with its word withheld", () => {
    const table: readonly (readonly [Parameters<typeof oneCompanyMainTrustWordOf>[0], TrustWord | null])[] = [
      [[], null], [[ready("SURE"), ready("SURE_FOR_CASE")], null], [[ready(null), ready(null)], null],
      [[ready(null), ready("STILL_ARGUED")], "STILL_ARGUED"], [[ready(null), ready("DIDNT_HOLD")], null],
      [[ready("DIDNT_HOLD"), ready("STILL_ARGUED"), ready(null)], "STILL_ARGUED"],
      // Every path that finished fell: a path that failed, or has no answer yet, does not stand.
      [[ready("DIDNT_HOLD"), failed, null], "DIDNT_HOLD"], [[ready("DIDNT_HOLD"), ready("DIDNT_HOLD")], "DIDNT_HOLD"]
    ];
    for (const [paths, expected] of table) expect(oneCompanyMainTrustWordOf(paths, true), JSON.stringify(paths)).toBe(expected);
  });
  it("with no point checked, is what the paths' words alone say, as in every debate, but never Sure", () => {
    for (const paths of [[ready(null), ready("DIDNT_HOLD")], [ready("STILL_ARGUED"), ready(null)], [ready(null)], [ready("DIDNT_HOLD"), failed], []]) {
      expect(oneCompanyMainTrustWordOf(paths, false), JSON.stringify(paths)).toBe(mainAnswerTrustWordOf(paths.map((path) => path.trust)));
    }
    expect(oneCompanyMainTrustWordOf([ready("SURE")], false)).toBeNull();
  });
});

describe("+ N more to explore", () => {
  it("lists the menu paths none of whose viewpoints was chosen, in menu order", () => {
    expect(startMoreOf(MENU, new Set(["pt11"])).map((item) => item.more_id)).toEqual(["more-kp02", "more-kp03"]);
    expect(startMoreOf(MENU, new Set(["pt11"]))[1]).toEqual({ more_id: "more-kp03", title: "Path 3", question: "Question 3?", is_new: true });
  });
});
