/*
 * The end game (design 2026-12-22, stage 1): the debates whose answer IS the thing the person asked for, so the debate page can be seen
 * drawing it. Four finished ones (a paid recipe of 31 lines with every mark, a Free health plan with the warning, a Hebrew loaf, a plan
 * rewritten after a dig), one whose answer could not be written though its paths were argued, and the made-up thing a new question gets
 * when Start's answers ask for one. Every text is made up; every page is on an `.example` site. server.ts serves them, check.ts reads
 * them, README.md names each address. The recipe and the Hebrew loaf have a finished report too, whose version carries the thing.
 */
import {
  DIG_OPEN_POINT_GONE, DIG_PICKS_ONE_PATH, endGamePlaceOf, endGamePlainTexts, mainAnswerTrustWordOf, parseEndGamePlace, pathIdOf, publicAddedPathRefOf, type AnswerBranches, type AnswerWeb, type EndGame, type EndGameLineState, type PageEndGame, type RunProjection,
  type TrustWord
} from "../../packages/contract/src/index.js";
import { publicOpenPointPlaceOf } from "../../packages/serve/src/open-point-place.js";
import { webOfPaths } from "./branches.js";
import type { WebCase } from "./web-seed.js";

type ScenePath = Readonly<{ title: string; question: string; line: string; summary: string; settled?: string }>;
type SceneDug = Readonly<{ path_id: string; digRunId: string; digAnswerId: string; seq: number; question: string; askedAt: string; settledAt: string;
  rewrittenAt: string; line: string; summary: string; what_changed: readonly string[]; moved: string;
  /** The answer before the dig, as its plain text was stored. */
  firstAnswer: readonly string[] }>;
export type EndGameScene = Readonly<{
  key: "RECIPE" | "FREE_HEALTH" | "HEBREW" | "DUG"; runRef: string; answerId: string; seq: number; web: WebCase;
  language: Readonly<{ tag: string; name: string }> | null; question: string; askedAt: string; settledAt: string;
  /** When its report was written (its one version carries the thing); null: its investigation is open, no report yet. */
  reportAt: string | null;
  paths: readonly ScenePath[]; endGame: EndGame; dug: SceneDug | null;
}>;

const line = (text: string, state: EndGameLineState = "SETTLED", more: Readonly<{ other?: string; why?: string; unargued?: boolean; changed?: true }> = {}): EndGame["parts"][number]["lines"][number] =>
  ({ text, state, other: more.other ?? null, why: more.why ?? null, unargued_amount: more.unargued === true, ...(more.changed === true ? { changed: true as const } : {}) });

/** What a dig from an open point needs: its notebook entry, and the scene's path it belongs to (1, 2, …; null: none). */
const dig = (ref: string, path: number | null): NonNullable<EndGame["open"][number]["dig"]> => ({ ref, path_id: path === null ? null : pathIdOf(path) });

const RECIPE_PATHS: readonly ScenePath[] = [
  { title: "Flour and dough", question: "Which flour, and how much of everything, makes a dough a home oven can bake?",
    line: "Strong flour with a middle amount of butter rises well in a home oven.",
    summary: "The richer doughs taste better and collapse more often. The middle one rose every time.",
    settled: "Strong flour: 500 g\nWater: 230 g\nSugar: 120 g" },
  { title: "Time and heat", question: "How long does each rise take, and how warm must it be?",
    line: "One long rise in the evening and a shorter one in the morning.",
    summary: "Two days are enough with yeast. A colder kitchen needs two more hours.",
    settled: "First rise: 12 hours at 26 °C\nSecond rise: 5 hours\nBaking: 170 °C for 50 minutes" },
  { title: "Fruit and flavour", question: "Which fruit goes in, and when?",
    line: "Candied orange and raisins, folded in last.",
    summary: "Fruit added early tears the dough." }
];

export const END_GAME_SCENES: readonly EndGameScene[] = Object.freeze([
  {
    key: "RECIPE", runRef: "b5000000-0000-4000-8000-000000000011", answerId: "aaaab500-0000-4000-8000-000000000011", seq: 60, web: "PAID", language: null,
    question: "How do I bake a panettone for a home baking contest?", askedAt: "2026-12-21T18:00:00.000Z", settledAt: "2026-12-21T18:40:00.000Z", reportAt: "2026-12-21T18:50:00.000Z",
    paths: RECIPE_PATHS, dug: null,
    endGame: {
      asked_for: "a complete recipe you can bake",
      title: "Two-day panettone",
      parts: [
        { heading: "First dough, in the evening", lines: [
          line("Strong flour: 500 g"), line("Water: 230 g"), line("Sugar: 120 g"),
          line("Butter: 180 g", "STILL_OPEN", { other: "200 g", why: "The richer dough tastes better and may collapse in a home oven." }),
          line("Egg yolks: 6"), line("Yeast: 7 g", "STILL_OPEN", { why: "Less yeast needs a longer night." })
        ] },
        { heading: "Second dough, in the morning", lines: [
          line("Salt: 10 g", "NOT_ARGUED", { unargued: true }), line("Honey: 20 g"), line("Vanilla: 1 pod", "NOT_ARGUED", { unargued: true }), line("Candied orange: 150 g"),
          line("Raisins: 200 g"), line("Orange zest: 1 orange"), line("Mix these into the first dough, the fruit last")
        ] },
        { heading: "Day one", lines: [
          line("18:00 Mix the first dough until it is smooth"), line("Knead it for 20 minutes, until a thin sheet of it does not tear"),
          line("Soak the raisins in warm water and dry them"), line("Cover the dough and leave it at 26 °C"), line("Let it rise for 12 hours, until it is three times as big")
        ] },
        { heading: "Day two", lines: [
          line("Add everything for the second dough, in the order above"), line("Shape it into a ball and put it in a 1 kg mould"),
          line("Let it rise for 5 hours, to two fingers under the rim"), line("Cut a cross in the top and put a little butter in it"),
          line("Bake it at 170 °C for 50 minutes, to 94 °C inside")
        ] },
        { heading: "Cooling and keeping", lines: [line("Hang it upside down for 10 hours"), line("Wrap it once it is cold"), line("It keeps for two weeks")] }
      ],
      choices: [
        { choice: "Yeast, not a sourdough starter", why: "A starter needs weeks of feeding before the first bake." },
        { choice: "One mould of 1 kg", why: "It is the size a home oven bakes evenly." }
      ],
      reasons: {
        why_this_version: "It is the version that rose every time in a home oven and still tastes of butter.",
        stands_against: "A contest jury may prefer the richer dough.",
        what_next: "Bake it once a week before the contest."
      },
      open: [
        { text: "Butter: 180 g (200 g) — The richer dough tastes better and may collapse in a home oven.", mark: "STILL_OPEN", would_change: null, dig: dig("N5", 1) },
        { text: "Yeast: 7 g — Less yeast needs a longer night.", mark: "STILL_OPEN", would_change: null, dig: dig("N8", 2) },
        { text: "Whether a hand mixer can knead this dough", mark: "NOT_CHECKED", would_change: null, dig: dig("N14", null) },
        { text: "A starter gives a longer shelf life", mark: "SETTLED_LEFT_OUT", would_change: null },
        { text: "A glaze of almonds and sugar on top", mark: "FOUND_LEFT_OUT", would_change: null, dig: dig("N21", 3) }
      ],
      set_aside: [
        { what: "A three-day recipe with a sourdough starter", why: "It cannot be ready in two days.", reason: null },
        { what: "A baker's manual of festive breads", why: null, reason: "NOT_READ_IN_FULL" }
      ],
      checking_changed: "The second rise was made longer, because four hours left the middle heavy.",
      builds_on: [
        { title: "A home panettone, step by step", site: "bakery.example", link: "https://bakery.example/panettone" },
        { title: null, site: "flourguild.example", link: null }
      ],
      harm: false
    }
  },
  {
    key: "FREE_HEALTH", runRef: "b5000000-0000-4000-8000-000000000012", answerId: "aaaab500-0000-4000-8000-000000000012", seq: 61, web: "FREE", language: null,
    question: "How should I start walking to lower my blood pressure?", askedAt: "2026-12-21T19:00:00.000Z", settledAt: "2026-12-21T19:20:00.000Z", reportAt: null,
    paths: [
      { title: "How much", question: "How much walking is enough to begin with?", line: "Start short and add ten minutes every two weeks.",
        summary: "Most plans that lasted began with less than people wanted.", settled: "Weeks 1 and 2: 15 minutes a day\nWeeks 3 and 4: 25 minutes a day" },
      { title: "When to stop", question: "Which signs mean you should stop and ask someone?", line: "Dizziness and chest pain are the two to act on.",
        summary: "Being a little out of breath is expected.", settled: "Stop when dizzy" }
    ],
    dug: null,
    endGame: {
      asked_for: "a plan I can follow", title: "A walking plan for eight weeks",
      parts: [
        { heading: "The weeks", lines: [line("Weeks 1 and 2: 15 minutes a day"), line("Weeks 3 and 4: 25 minutes a day"),
          line("Weeks 5 to 8: 30 minutes on most days", "STILL_OPEN", { other: "40 minutes on three days", why: "Both lowered it about as much." })] },
        { heading: "Every time", lines: [line("Walk at a pace at which you can still talk"), line("Stop and rest if you feel dizzy"), line("Drink water after it", "NOT_ARGUED")] }
      ],
      choices: [],
      reasons: { why_this_version: "It begins low enough to keep.", stands_against: "", what_next: "Write down your blood pressure once a week." },
      open: [{ text: "Weeks 5 to 8: 30 minutes on most days (40 minutes on three days) — Both lowered it about as much.", mark: "STILL_OPEN", would_change: null, dig: dig("N4", 1) },
        { text: "Whether hills help more than flat ground", mark: "NOT_CHECKED", would_change: null, dig: dig("N9", null) }],
      set_aside: [], checking_changed: null, builds_on: null, harm: true
    }
  },
  {
    key: "HEBREW", runRef: "b5000000-0000-4000-8000-000000000013", answerId: "aaaab500-0000-4000-8000-000000000013", seq: 62, web: "PAID",
    language: { tag: "he", name: "Hebrew" },
    question: "איך אופים לחם מחמצת בבית?", askedAt: "2026-12-21T20:00:00.000Z", settledAt: "2026-12-21T20:25:00.000Z", reportAt: "2026-12-21T20:35:00.000Z",
    paths: [
      { title: "הבצק", question: "כמה קמח, מים ומחמצת?", line: "בצק לא רטוב מדי קל יותר ללישה.", summary: "הכמות הנמוכה של המים הצליחה בכל פעם.", settled: "קמח: 500 גרם\nמים: 350 גרם" },
      { title: "האפייה", question: "באיזה חום וכמה זמן?", line: "תנור חם מאוד בהתחלה, ואז פחות.", summary: "סיר סגור שומר על האדים.", settled: "אפייה: 45 דקות" }
    ],
    dug: null,
    endGame: {
      asked_for: "מתכון שלם שאפשר לאפות", title: "לחם מחמצת ביתי",
      parts: [
        { heading: "בצק", lines: [line("500 g קמח"), line("מים: 350 גרם", "STILL_OPEN", { other: "380 גרם", why: "בצק רטוב יותר אוורירי, וקשה יותר ללישה." }), line("מחמצת: 100 g"), line("שמן זית: 20 גרם"),
          line("מלח: 10 g", "NOT_ARGUED", { unargued: true }), line("דבש: 15 גרם", "NOT_ARGUED", { unargued: true }), line("מערבבים קמח ומים ומחכים שעה")] },
        { heading: "התפחה", lines: [line("התפחה ראשונה: 4 שעות"), line("מקפלים את הבצק כל 30 דקות"), line("מעצבים כיכר"), line("לילה במקרר: 12 שעות")] },
        { heading: "אפייה", lines: [line("230 °C במשך 25 דקות בסיר סגור"), line("20–25 דקות בלי המכסה"), line("מקררים שעה לפני החיתוך"), line("שומרים בשקית בד")] },
        { heading: "למחרת", lines: [line("קולים את הפרוסות"), line("מקפיאים את מה שנשאר")] }
      ],
      choices: [{ choice: "לילה במקרר", why: "הטעם עמוק יותר והבוקר קל יותר." }],
      reasons: { why_this_version: "זו הגרסה שהצליחה גם במטבח קר.", stands_against: "היא לוקחת יומיים.", what_next: "להאכיל את המחמצת ערב קודם." },
      open: [{ text: "מים: 350 גרם (380 גרם) — בצק רטוב יותר אוורירי, וקשה יותר ללישה.", mark: "STILL_OPEN", would_change: null, dig: dig("N3", 1) }, { text: "אם קמח מלא מתאים", mark: "NOT_CHECKED", would_change: null, dig: dig("N10", null) }],
      set_aside: [{ what: "אפייה בלי סיר", why: "הקרום יצא רך.", reason: null }, { what: "ספר לחמים ארוך", why: null, reason: "NOT_READ_IN_FULL" }],
      checking_changed: "זמן ההתפחה הוארך, כי הבצק לא תפח מספיק במטבח קר.", builds_on: [], harm: false
    }
  },
  {
    key: "DUG", runRef: "b5000000-0000-4000-8000-000000000014", answerId: "aaaab500-0000-4000-8000-000000000014", seq: 63, web: "PAID", language: null,
    question: "How do we start a tool library in our street?", askedAt: "2026-12-21T08:00:00.000Z", settledAt: "2026-12-21T08:30:00.000Z", reportAt: null,
    paths: [
      { title: "Where the tools stand", question: "Where can the tools be kept so everyone can reach them?", line: "A shared garage works better than a shed.",
        summary: "A garage is dry and somebody is near it.", settled: "Place: a shared garage\nOpen: Saturday mornings" },
      { title: "Who pays", question: "How is it paid for?", line: "A small yearly fee keeps it alive.", summary: "Free libraries ran out of money for repairs.",
        settled: "Fee: 20 euros a year" }
    ],
    dug: {
      path_id: "b1", digRunId: "b5000000-0000-4000-8000-000000000015", digAnswerId: "aaaab500-0000-4000-8000-000000000015", seq: 64,
      question: "Would a shed on the square be used more than a garage?", askedAt: "2026-12-21T12:00:00.000Z", settledAt: "2026-12-21T12:20:00.000Z",
      rewrittenAt: "2026-12-21T12:25:00.000Z",
      line: "A shed on the square is used more, once it has a lock with a code.", summary: "People borrow what they walk past.",
      what_changed: ["The place moved from the garage to the square."], moved: "The tools now stand in a shed on the square.",
      firstAnswer: ["A tool library in three months", "Find a dry garage", "Ask every house for 20 euros a year", "Open on Saturday mornings"]
    },
    endGame: {
      asked_for: "a plan we can follow", title: "A tool library in three months",
      parts: [
        { heading: "Month one", lines: [line("Ask the town for a place on the square"), line("Ask every house for 20 euros a year")] },
        { heading: "Month two", lines: [line("Put up a shed with a code lock", "SETTLED", { changed: true }), line("Collect the tools nobody uses", "STILL_OPEN", { other: "buy ten good ones", why: "Old tools are free, and some need repair first." })] },
        { heading: "Month three", lines: [line("Open on Saturday mornings"), line("Name two people who repair things", "NOT_ARGUED")] }
      ],
      choices: [{ choice: "A shed on the square", why: "It is seen every day." }],
      reasons: { why_this_version: "A place people walk past is used.", stands_against: "The town may say no.", what_next: "Ask the town this week." },
      open: [{ text: "Collect the tools nobody uses (buy ten good ones) — Old tools are free, and some need repair first.", mark: "STILL_OPEN", would_change: null, dig: dig("N11", 2) }],
      set_aside: [], checking_changed: null, builds_on: [{ title: "Tool libraries that lasted", site: "streets.example", link: null }], harm: false
    }
  }
] satisfies readonly EndGameScene[]);

/**
 * How a scene's investigation opens (server.ts): with its report written at `reportAt`, one finished closing over its answer, CLOSED; with
 * none, OPEN and no closing.
 */
export function endGameSceneInvestigation(scene: EndGameScene): Readonly<{
  state: "OPEN" | "CLOSED"; closings: readonly Readonly<{ report_version: number; closed_at: string; report: "READY"; answer_id: string }>[];
}> {
  return scene.reportAt === null ? { state: "OPEN", closings: [] }
    : { state: "CLOSED", closings: [{ report_version: 1, closed_at: scene.reportAt, report: "READY", answer_id: scene.answerId }] };
}

/** The debate whose answer could not be written: its paths were argued, and Continue would go on from there. */
export const END_GAME_FAILED = Object.freeze({
  runRef: "b5000000-0000-4000-8000-000000000016", seq: 65, reason: "RUNNER_EXECUTION_FAILED:END_GAME_WRITE_FAILED", quotaUsed: "SOME" as const,
  question: "What should our choir sing at the winter concert?",
  paths: [
    { title: "The songs", question: "Which songs can this choir sing well in six weeks?", line: "Four known songs and two new ones.",
      summary: "New songs take two weeks each.", settled: "Known songs: 4\nNew songs: 2" },
    { title: "The order", question: "In which order do they hold a room?", line: "Begin and end with a song everybody knows.", summary: "The quiet ones sit in the middle." }
  ] as readonly ScenePath[]
});

/** The seeded positions the paths stand on, in their order (seed.ts NODE_SPECS). */
const POSITIONS = ["n-mix", "n-renew", "n-nuclear", "n-smr"] as const;
const TRUST: readonly TrustWord[] = ["SURE_FOR_CASE", "STILL_ARGUED", "SURE_FOR_CASE", "STILL_ARGUED"];

function branchesOf(paths: readonly ScenePath[]): AnswerBranches {
  return {
    source: "MENU", width: paths.length, more: [], also_raised: [], carry_on_to_report: false, main_trust: mainAnswerTrustWordOf(paths.map((_, at) => TRUST[at]!)),
    paths: paths.map((path, at) => ({
      path_id: pathIdOf(at + 1), order: at + 1, title: path.title, question: path.question, author: "AI_SUGGESTION" as const,
      viewpoints: [{ title: path.title, question: path.question, own: false }], state: "ARGUED" as const, root_node_id: POSITIONS[at]!,
      outcome: { state: "READY" as const, text: { line: path.line, summary: path.summary, fate: "PARTLY_HELD" as const }, what_changed: [], view: null,
        trust: TRUST[at]!, rests_on: [], ...(path.settled === undefined ? {} : { settled: path.settled }) }
    }))
  };
}

const segmentsOf = (texts: readonly string[]) => texts.map((text, at) => ({ segment_id: `seg:${String(at + 1)}`, text, load_bearing: at === 0, served_number_refs: [] as string[] }));

/** What an end-game scene's answer carries beside a seeded answer: its paths, the thing itself and, after a dig, what the dig changed. */
export function endGameAnswerPart(scene: EndGameScene, web?: AnswerWeb) {
  const branches = branchesOf(scene.paths);
  const { dug } = scene;
  const texts = endGamePlainTexts(scene.endGame);
  const rewritten = dug === null ? null : { line: dug.line, summary: dug.summary, fate: "PARTLY_HELD" as const };
  const version = dug === null ? null : { version: 1, updated_at: dug.rewrittenAt, trigger: "PATH_REWRITE" as const, position_ref: dug.path_id,
    segments: texts.map((text) => ({ text })), moved: dug.moved, dug_by: "OWNER" as const };
  return {
    branches,
    ...(web === undefined ? {} : { web: webOfPaths(branches, web) }),
    composed_text: segmentsOf(dug === null ? texts : [dug.firstAnswer.join("\n\n")]),
    // Its version, which the place of an open point names: the first answer, or the one the dig's update wrote.
    end_game_version: dug === null ? "first" : "b5000000-0000-4000-8000-0000000000e1",
    end_game: structuredClone(scene.endGame),
    ...(dug === null || rewritten === null || version === null ? {} : {
      path_rewrites: {
        paths: [{ position_ref: dug.path_id, current: rewritten, history: [{
          rewrite_id: "b5000000-0000-4000-8000-0000000000d1", dig_run_id: dug.digRunId, dig_level: 1, dig_finished_at: dug.settledAt, state: "READY" as const,
          rewritten_at: dug.rewrittenAt, changed: true, text: rewritten, what_changed: [...dug.what_changed], fate_before: "PARTLY_HELD" as const, view: null, dig_paths: []
        }] }],
        changed_since: { count: 1, since_report_version: null }
      },
      main_answer: { current: version, history: [version] }
    })
  };
}

/** A scene's whole answer, from a seed (seed.ts createSeed). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function endGameAnswerOf(seed: Readonly<{ answer(input: any): any }>, scene: EndGameScene): any {
  const base = seed.answer({ answerId: scene.answerId, runRef: scene.runRef, question: scene.question, askedAt: scene.askedAt, servedAt: scene.settledAt, web: scene.web });
  return { ...base, ...endGameAnswerPart(scene, base.web) };
}

/**
 * The open point a place "eg:<version>:<index>" names in an answer, as the API finds it: `path_id` the path it belongs to, null for none.
 * Null when the answer no longer shows it there, or when no dig starts from it.
 */
export function openPointOfAnswer(answer: Readonly<{ end_game?: EndGame | undefined; end_game_version?: string | undefined }> | null | undefined, place: string): Readonly<{ path_id: string | null }> | null {
  const named = parseEndGamePlace(place);
  return named === null || named.version !== answer?.end_game_version ? null : answer.end_game?.open[named.index]?.dig ?? null;
}

/**
 * The name under which an open point of no path is taken on the debate's public page ("op:…", made from its words, as the API makes it); null for
 * a point of a path, one no dig starts from, and every other place.
 */
export function openPointCardOf(answer: Parameters<typeof openPointOfAnswer>[0], place: string): string | null {
  const text = openPointOfAnswer(answer, place)?.path_id === null ? answer?.end_game?.open[parseEndGamePlace(place)!.index]?.text : undefined;
  return text === undefined ? null : publicOpenPointPlaceOf(text);
}

/** The version of the answer a mock page shows once a dig wrote it again: its own seeds name none. */
const PUBLIC_MOCK_VERSION = "f4200000-0000-4000-8000-000000000001";
type PublicMockPage = Readonly<{ end_game?: unknown; main_answer_update?: unknown; contributions?: readonly Readonly<{ position_ref?: unknown }>[] }>;
/**
 * A public page as the API gives it to a page that says it knows open points: each open point of its answer a dig can start from says that place
 * and the path it lands on. The mock's public pages name their paths by words of their own, so every point here is dug as a path of its own.
 * `own`: the version of a private copy's own answer, when the page is that copy's.
 */
export function publicPageWithPlaces<T extends PublicMockPage>(page: T, own?: string): T {
  const game = page.end_game as EndGame | undefined;
  if (game === undefined || !("open" in game)) return page;
  const version = own ?? (page.main_answer_update === undefined ? "first" : PUBLIC_MOCK_VERSION);
  return { ...page, end_game: { ...game, open: game.open.map((item, index) => (item.mark === "SETTLED_LEFT_OUT" ? item
    : { ...item, dig_place: endGamePlaceOf({ version, index }), dig_lands_on: publicAddedPathRefOf(publicOpenPointPlaceOf(item.text))! })) } };
}
/** The same page without those places, for a page that does not say it knows them. */
export function withoutPlaces<T extends PublicMockPage>(page: T): T {
  const game = page.end_game as EndGame | undefined;
  return game === undefined || !("open" in game) ? page : { ...page, end_game: { ...game, open: (game as PageEndGame).open.map(({ dig_place: _place, dig_lands_on: _lands, ...item }) => item) } };
}
/**
 * What the API answers a dig, or its brief, on an open point of a public page (`public_parent`, its admission's own order): its name where it can
 * start, or the refusal. Undefined: it names no open point. `held`: the cards and points of that page somebody is digging.
 */
export function publicPointAnswer(page: PublicMockPage, asked: Readonly<{ places: readonly string[]; picks?: readonly Readonly<{ place?: string }>[] | undefined; dig_ref?: string | undefined }>,
  held: readonly string[], own?: string): Readonly<{ card: string }> | Readonly<{ status: 400 | 409; error: string }> | undefined {
  if (![...asked.places, ...(asked.picks ?? []).map((pick) => pick.place)].some((place) => place?.startsWith("eg:") === true)) return undefined;
  if (asked.places.length !== 1 || asked.picks !== undefined) return { status: 400, error: DIG_PICKS_ONE_PATH };
  const game = publicPageWithPlaces(page, own).end_game as PageEndGame | undefined;
  const item = asked.dig_ref !== undefined || game === undefined || !("open" in game) ? undefined : game.open.find((one) => one.dig_place === asked.places[0]);
  if (item === undefined) return { status: 400, error: DIG_OPEN_POINT_GONE };
  const card = publicOpenPointPlaceOf(item.text);
  const onPage = (page.contributions ?? []).some((one) => one.position_ref === publicAddedPathRefOf(card));
  return !onPage && held.includes(card) ? { status: 409, error: "PUBLIC_DIG_CARD_DIGGING" } : { card };
}

/** What the failed debate's run read carries beside a failed run's: its paths, done, with what each settled. */
export function endGameFailedRunPart(): Pick<RunProjection, "branches" | "path_progress"> {
  const branches = branchesOf(END_GAME_FAILED.paths);
  return { branches, path_progress: branches.paths.map((path) => ({ path_id: path.path_id, step: null, points: [], findings: [] })) };
}

/** Its run read, whole. */
export function endGameFailedRunOf() {
  return { run_ref: END_GAME_FAILED.runRef, question_line: END_GAME_FAILED.question, state: "FAILED" as const, terminal_reason: END_GAME_FAILED.reason, hold_until: null,
    quota_used: END_GAME_FAILED.quotaUsed, continuable: true as const, ...endGameFailedRunPart() };
}

/**
 * The made-up thing a NEW question's debate gives on the mock when Start's answers ask for one (an answer marked `result`, as the
 * clarifying call's `#thing` scene assumes one), so "change nothing, get the thing" can be seen in the click test. The same plain plan for
 * every question; Free's written from the AIs' own knowledge, a paid one's from one page (no link). Null when no answer asks for a thing.
 */
export function askedEndGameOf(lines: Readonly<{ answers?: readonly Readonly<{ answer: string; result?: boolean }>[]; harm?: boolean }> | undefined,
  web: WebCase): EndGame | null {
  const asked = (lines?.answers ?? []).find((answer) => answer.result === true);
  if (asked === undefined) return null;
  return {
    asked_for: asked.answer, title: "Step by step",
    parts: [{ heading: null, lines: [
      line("First: say in one sentence what you want to change"), line("Then: ask the people it touches most what they think"),
      line("Next: try the smallest version of it for two weeks", "STILL_OPEN", { other: "for a month", why: "Two weeks may be too short to see a difference." }), line("After that: keep what worked and drop what did not")
    ] }],
    choices: [], reasons: { why_this_version: "It is the smallest plan that shows whether the idea works.", stands_against: "", what_next: "Write the one sentence today." },
    open: [{ text: "Next: try the smallest version of it for two weeks (for a month) — Two weeks may be too short to see a difference.", mark: "STILL_OPEN", would_change: null, dig: dig("N2", null) },
      { text: "What it would cost", mark: "NOT_CHECKED", would_change: null, dig: dig("N6", null) }],
    set_aside: [], checking_changed: null,
    builds_on: web === "FREE" ? null : [{ title: "Small steps first", site: "plans.example", link: null }], harm: lines?.harm === true
  };
}

/** `unchecked=`: whether no AI could check any seeded answer that is the thing asked for. */
export const UNCHECKED_MODES = ["OFF", "ON"] as const;
export type UncheckedMode = (typeof UNCHECKED_MODES)[number];

/**
 * `unchecked=ON`: one reply as the API serves it when no AI could check the thing: its end game carries the mark wherever it stands (an answer,
 * a public page, a report's version), a public page and its list row say it beside it, and neither is labelled a clear answer. A thing a dig
 * wrote again was checked with that dig, so it keeps none. `pageOf`: a public page's own body by its reference, for the list row.
 */
export function uncheckedBody(mode: UncheckedMode, body: unknown, pageOf: (ref: string) => unknown): unknown {
  if (mode === "OFF") return body;
  const loose = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
  const rewritten = (holder: Record<string, unknown>): boolean => holder.main_answer_update !== undefined
    || (loose(holder.main_answer) && loose(holder.main_answer.current));
  const capped = (label: unknown): unknown => (label === "SUPPORTED" ? "CONTESTED" : label);
  const walk = (value: unknown, checked: boolean): unknown => {
    if (Array.isArray(value)) return value.map((one) => walk(one, checked));
    if (!loose(value)) return value;
    const own = checked || rewritten(value);
    const out = Object.fromEntries(Object.entries(value).map(([key, inside]) => [key, walk(inside, own)]));
    if (own) return out;
    const page = typeof out.public_ref === "string";
    if (loose(out.end_game)) {
      out.end_game = { ...out.end_game, unchecked: true };
      if (page && loose(out.answer)) return { ...out, answer: { ...out.answer, verdict: capped(out.answer.verdict) }, answer_unchecked: true };
      return out;
    }
    const whole = page && "verdict" in out && "published_at" in out ? pageOf(out.public_ref as string) : undefined;
    return loose(whole) && loose(whole.end_game) && !rewritten(whole) ? { ...out, verdict: capped(out.verdict), answer_unchecked: true } : out;
  };
  return walk(body, false);
}
