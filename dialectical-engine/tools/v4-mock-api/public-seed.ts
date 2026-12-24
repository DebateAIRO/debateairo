/*
 * Decisions 13, 16 and 22 of 31 Oct: the mock's public debates. Everything is made up, in plain English, and passes PublicDebateSchema at the mock's start.
 * PUBLIC_DEBATE: a story with four paths, one contribution with its dig's own paths, a changed main answer and one report. Its tree is published
 * (public-d1 A, owner review 3 Nov): every point carries a second AI's review, so the page shows each path's trust word and bar and the strongest point
 * For and Against; one point is still argued (an open question under its path, with the star) and one rests on a checked page ("Sure").
 * PUBLIC_AUTHOR_GONE: the author's account is gone and no dig is on it (a report is written from what the page holds, Task 56h; a dig is allowed).
 * Run ids never appear here: only the page's own references.
 * Upvotes (design 2026-11-26): three plain pages more (bikes, homework, a four-day week), so the list of public debates has five rows.
 * The "how sure" mix on each row (design frame LibraryPublic; owner, 30 Nov 2026): the three plain pages publish a small tree too, so the list
 * shows three different mixes (mostly sure, mixed, mostly sure for the case named) beside the first page's, and none for the page with no tree.
 * The list counts each row's mix by the contract's one public rule (public-votes.ts), the rule the page itself counts with, so they agree.
 * The homework page has a path a dig added from "would change the answer" (its reference names that card), with the dig's own path under it,
 * the main answer that took it in, and a report written before it, so the page says its report is older than the debate.
 */
import { endGamePlainTexts, type EndGame, type EndGameLineState } from "../../packages/contract/src/index.js";
import { mockDigCalls, mockRunCalls, mockRunTotals } from "./calls-seed.js";
import { reportHoldsOf, type MockReportHolds } from "./rewrite-seed.js";
export const PUBLIC_REF = "f1000000-0000-4000-8000-000000000001";
export const PUBLIC_REF_AUTHOR_GONE = "f1000000-0000-4000-8000-000000000002";
export const PUBLIC_UPDATE_REF = "f2000000-0000-4000-8000-000000000001";
export const PUBLIC_REF_BIKES = "f4000000-0000-4000-8000-000000000001";
export const PUBLIC_REF_HOMEWORK = "f4000000-0000-4000-8000-000000000002";
export const PUBLIC_REF_FOUR_DAY = "f4000000-0000-4000-8000-000000000003";
/** The homework page's added path: its reference names the card it was dug from, and its contribution's own reference. */
export const PUBLIC_ADDED_PATH_REF = "added:w";
export const PUBLIC_ADDED_PATH_UPDATE_REF = "f4100000-0000-4000-8000-000000000002";

const QUESTION = "Should cities make public transport free?";

const storyShort = {
  headline: "Our answer: cheaper fares help most when the service is already good; free fares alone rarely move drivers out of their cars.",
  summary: "You asked whether cities should make public transport free. Free fares fill buses mostly with people who already walked or cycled. Service that runs often does more to win over drivers, and it costs the same money.",
  confidence: "How sure we are: fairly sure about the direction, less sure for very small towns.",
  paths: [
    { position_ref: "p-fares", fate: "PARTLY_HELD", line: "Free fares for everyone: partly held. They help people with little money, but few drivers switch.", node_refs: ["p-fares", "n-fares", "n-drivers"] },
    { position_ref: "p-service", fate: "HELD_UP", line: "Better service first: held up. People follow frequent, reliable lines.", node_refs: ["p-service", "n-service"] },
    { position_ref: "p-targeted", fate: "HELD_UP", line: "Free fares only for those who need them: held up. The same help costs far less.", node_refs: ["p-targeted", "n-targeted"] }
  ],
  change: { text: "A large city that made fares free and saw many drivers leave their cars for years, not months.", node_refs: ["n-fares"] },
  reviewer_note: null,
  double_checked: true
};

const answer = {
  terminal: "SERVED", verdict: "SUPPORTED", verdict_available: true, confidence_band: "moderate",
  summary_segments: [{ text: storyShort.summary }], badges: [], residual_objections: ["Small towns were barely studied."],
  reversal_point: storyShort.change.text, as_of: "2026-10-20T08:00:00.000Z"
};

/** A made-up number the engine would carry; the public page never shows it (public-f1), it only ranks the strongest point on each side. */
function made(value: number) {
  return { value, kind: "probability", source: "mock", producer: "mock", provenance_ref: "REDACTED_OWNER_ONLY", replay_handle: "REDACTED_OWNER_ONLY" };
}

/**
 * One published point with a second AI's review (agree / dispute / cannot-assess), or none yet (null: not checked by a second AI);
 * `checked`: it rests on a page this debate looked up and checked.
 */
function point(id: string, claim: string, outcome: "agree" | "dispute" | "cannot-assess" | null, score: number, checked = false): Record<string, unknown> {
  const page = { extract_id: "S1-1", quote: "Riders follow lines that come every ten minutes.", title: "A made-up study of bus lines", site: "example.org",
    link: "https://example.org/made-up-lines", read_depth: "WHOLE", explanation: { text: "A made-up page for the click-test.", language: "en" }, published_on: "2026-03-01" };
  return {
    node_id: id, claim, way_of_knowing: checked ? "LOOKED_UP" : "REASONING", base_score: made(score), final_strength: made(score), provenance_ref: "REDACTED_OWNER_ONLY",
    maker_lineage: { maker: "mock", model_id: "mock-model" },
    review: outcome === null ? null : { outcome, reasons: [outcome === "agree" ? "The second AI agreed." : outcome === "dispute" ? "The second AI was not convinced."
      : "The second AI could not check it."], provenance_ref: "REDACTED_OWNER_ONLY", reviewer_lineage: { maker: "mock-other", model_id: "mock-checker" } },
    locator: checked ? "S1-1" : null, stranger_restatement: { check_status: "NOT_SAMPLED" }, defeater_refs: [], defeater_exhaustion_marked: true,
    disagreement: null, condition_marks: [], abstention: null, staleness_state: "FRESH", relevant_as_of: "2026-10-20T08:00:00.000Z",
    ...(checked ? { sources: [page], looked_up_checked: true } : {})
  };
}

/** An argument for (support) or against (attack) the point it answers. */
function edge(id: string, from: string, to: string, relation: "support" | "attack"): Record<string, unknown> {
  return { edge_id: id, from_node_ref: from, target_kind: "NODE", target_ref: to, relation, strength: { status: "PRESENT", number: made(0.6) },
    provenance_ref: "REDACTED_OWNER_ONLY", placeholder: false };
}

/** PUBLIC_DEBATE's published tree: three positions, the points under them, and which side each point argues. */
const tree = {
  nodes: [
    point("p-fares", "Free fares for everyone are worth their cost.", "agree", 0.5),
    point("n-fares", "Free fares help people with little money get to work.", "agree", 0.7),
    point("n-drivers", "Free fares move many drivers out of their cars.", "dispute", 0.3),
    point("p-service", "Better service does more than free fares.", "agree", 0.7),
    point("n-service", "Riders follow frequent, reliable lines.", "agree", 0.8, true),
    point("p-targeted", "Free fares only for those who need them give the same help for less.", "agree", 0.6),
    point("n-targeted", "Targeted passes cost a fraction of free fares for all.", "agree", 0.6)
  ],
  edges: [
    edge("e-fares", "n-fares", "p-fares", "support"),
    edge("e-drivers", "n-drivers", "p-fares", "attack"),
    edge("e-service", "n-service", "p-service", "support"),
    edge("e-targeted", "n-targeted", "p-targeted", "support")
  ],
  tree_included: true
};

const REPORT = {
  report_version: 1,
  written_at: "2026-10-30T10:00:00.000Z",
  writer: "Quiet Heron",
  answer: { segments: ["Service first, and free fares for those who need them. A dig on small towns found the same picture there, with fewer studies."] },
  story: {
    short_answer: "Service first, and free fares for those who need them.",
    what_would_change: "A large city that made fares free and kept many former drivers on its buses for years.",
    how_it_went: [{ dig_run_id: PUBLIC_UPDATE_REF, paragraph: "A dig asked about small towns: the same picture, with fewer studies behind it." }],
    still_open: ["How much the answer holds for very small towns."]
  },
  sources: [{ site: "example.org", title: "A made-up page on bus use", quote: "A made-up line this page was found to hold.", line: "A made-up study of one city's buses.", link: "https://example.org/made-up" }],
  shortened: false
};

/**
 * The Debates library's languages (design of 11 Dec 2026): public debates asked in other languages than English, each its own debate
 * written in its own language, not a copy of an English one. The list serves them only to a reader who asks by language (server.ts),
 * so every list read without languages stays the English seed above.
 */
export const PUBLIC_REF_RO_TRAMS = "f4200000-0000-4000-8000-000000000001";
export const PUBLIC_REF_RO_VILLAGES = "f4200000-0000-4000-8000-000000000002";
export const PUBLIC_REF_DE_SUNDAY = "f4200000-0000-4000-8000-000000000003";
export const PUBLIC_REF_FR_CANTEENS = "f4200000-0000-4000-8000-000000000004";

function languagePage(publicRef: string, language: string, pseudonym: string, question: string, publishedAt: string,
  story: Readonly<{ headline: string; summary: string; line: string; change: string; sure: string }>): Record<string, unknown> {
  return {
    public_ref: publicRef, author_pseudonym: pseudonym, question, published_at: publishedAt, language,
    answer: { ...answer, as_of: publishedAt, summary_segments: [{ text: story.summary }], residual_objections: [], reversal_point: story.change },
    story_short: { ...storyShort, headline: story.headline, summary: story.summary, confidence: story.sure,
      paths: [{ position_ref: "p-main", fate: "PARTLY_HELD", line: story.line, node_refs: ["p-main"] }],
      change: { text: story.change, node_refs: ["p-main"] } }
  };
}

export function seedLanguagePages(): readonly Record<string, unknown>[] {
  return [
    languagePage(PUBLIC_REF_RO_TRAMS, "ro", "Vulpea Blândă", "Ar trebui Bucureștiul să aibă mai multe linii de tramvai?", "2026-11-02T08:00:00.000Z", {
      headline: "Răspunsul nostru: liniile noi ajută acolo unde tramvaiul are cale proprie.",
      summary: "Ai întrebat dacă Bucureștiul ar trebui să aibă mai multe linii de tramvai. Unde tramvaiul nu stă în trafic, călătorii vin; altfel, câștigul e mic.",
      line: "Mai multe linii aduc mai mulți călători: a rezistat în parte.",
      change: "Orașe care au construit linii cu cale proprie și nu au câștigat călători.",
      sure: "Cât de siguri suntem: destul de siguri pentru orașele mari."
    }),
    languagePage(PUBLIC_REF_RO_VILLAGES, "ro-RO", "Bufnița Atentă", "Ar trebui satele mici să aibă școală proprie?", "2026-11-04T08:00:00.000Z", {
      headline: "Răspunsul nostru: o școală aproape ajută copiii mici, dacă are profesori stabili.",
      summary: "Ai întrebat dacă satele mici ar trebui să aibă școală proprie. Pentru copiii mici, drumul scurt contează; fără profesori care rămân, școala mică pierde.",
      line: "O școală în fiecare sat: a rezistat în parte.",
      change: "Studii care arată că navetiștii mici învață la fel de bine.",
      sure: "Cât de siguri suntem: mai puțin siguri, studiile sunt puține."
    }),
    languagePage(PUBLIC_REF_DE_SUNDAY, "de", "Ruhiger Dachs", "Sollten Geschäfte auch sonntags öffnen dürfen?", "2026-11-06T08:00:00.000Z", {
      headline: "Unsere Antwort: wenige Sonntage helfen dem Handel, viele belasten die Beschäftigten.",
      summary: "Du hast gefragt, ob Geschäfte sonntags öffnen dürfen sollten. Einzelne offene Sonntage bringen Umsatz; dauernde Öffnung verschiebt ihn nur und kostet freie Zeit.",
      line: "Sonntagsöffnung bringt mehr Umsatz: teilweise gehalten.",
      change: "Städte, in denen der Umsatz mit jeder Sonntagsöffnung dauerhaft stieg.",
      sure: "Wie sicher wir sind: ziemlich sicher für größere Städte."
    }),
    languagePage(PUBLIC_REF_FR_CANTEENS, "fr", "Hérisson Calme", "Les cantines scolaires devraient-elles servir un repas végétarien par jour ?", "2026-11-08T08:00:00.000Z", {
      headline: "Notre réponse : un choix végétarien chaque jour aide, s'il reste un choix.",
      summary: "Tu as demandé si les cantines devraient servir un repas végétarien par jour. Proposé comme choix, il est bien accepté ; imposé, il finit souvent à la poubelle.",
      line: "Un repas végétarien quotidien : a tenu en partie.",
      change: "Des écoles où le repas imposé a été mangé autant que les autres.",
      sure: "À quel point nous sommes sûrs : assez sûrs pour les écoles primaires."
    })
  ];
}

/** The thing the person asked for on the page of a later school start (a plan), made up in plain English; it passes EndGameSchema. */
const planLine = (text: string, state: EndGameLineState = "SETTLED", other: string | null = null): EndGame["parts"][number]["lines"][number] =>
  ({ text, state, other, why: null, unargued_amount: false });
export const PUBLIC_END_GAME: EndGame = Object.freeze<EndGame>({
  asked_for: "a plan our school can follow", title: "A later start, step by step",
  parts: [{ heading: "The school year", lines: [
    planLine("Spring: ask families and staff, and plan the buses again"),
    planLine("Autumn term: older pupils start at 9:30", "STILL_OPEN", "at 9:00"),
    planLine("Keep a room with an adult open from 8:00 for those who come early", "NOT_ARGUED")
  ] }],
  choices: [{ choice: "The older pupils first", why: "They gain the most sleep." }],
  reasons: { why_this_version: "It changes the most for those who gain the most.", stands_against: "The buses may cost more.", what_next: "Ask the families this spring." },
  open: [{ text: "Whether younger children should start later too", mark: "STILL_OPEN", would_change: null },
    { text: "What the new bus times cost", mark: "NOT_CHECKED", would_change: null }],
  set_aside: [{ what: "Moving every class at once", why: "The buses cannot do it in one year.", reason: null }],
  checking_changed: null,
  builds_on: [{ title: "Later school start times", site: "sleepstudy.example", link: null }],
  harm: false
});

/**
 * A page with a path that came from an open point of the answer: two paths did not agree on one amount, a visitor dug into that point, which
 * belonged to no path, and the dig added a path of its own. The point is closed in the answer, which has taken the amount in. The path is
 * named by the point's own words, as the server names it (packages/serve `publicOpenPointPlaceOf`; a test holds the two together). On its
 * own, not among `seedPublicDebates()`: the list of public debates keeps its five rows.
 */
export const PUBLIC_REF_OPEN_POINT = "f4000000-0000-4000-8000-000000000005";
export const PUBLIC_DUG_POINT_TEXT = "The dough — Butter: 180 g / The baking — Butter: 200 g";
export const PUBLIC_POINT_PATH_REF = "added:op:61f5a532930e7d9107df96fd836c9396";
export function seedOpenPointPage(): Record<string, unknown> {
  const end_game: EndGame = {
    ...PUBLIC_END_GAME, asked_for: "a complete recipe", title: "A tall panettone for a home oven",
    parts: [{ heading: "The dough", lines: [planLine("Flour: 500 g"), planLine("Butter: 180 g")] }, { heading: "The baking", lines: [planLine("45 minutes at 170 °C")] }],
    choices: [{ choice: "A slow first rise", why: "It keeps the crumb open." }],
    reasons: { why_this_version: "It rises well without a baker's oven.", stands_against: "It takes two days.", what_next: "Bake it once as it stands." },
    open: [{ text: "Whether a second night in the cold helps", mark: "NOT_CHECKED", would_change: null }], set_aside: [], builds_on: []
  };
  return {
    ...plainPage(PUBLIC_REF_OPEN_POINT, "Calm Otter", "Give me a complete recipe for panettone.", "2026-12-23T08:00:00.000Z", {
      headline: "Our answer: a slow dough with 180 g of butter.",
      summary: "You asked for a complete recipe for panettone. A slow first rise and a buttery dough give a tall loaf in a home oven.",
      path: { position_ref: "p-dough", fate: "HELD_UP", line: "A slow dough rises best: held up.", node_refs: ["p-dough"] },
      more: [{ position_ref: "p-baking", fate: "PARTLY_HELD", line: "A home oven bakes it well: partly held.", node_refs: ["p-baking"] }],
      change: "Bakers who get a taller loaf from a quick dough."
    }),
    end_game,
    contributions: [{
      position_ref: PUBLIC_POINT_PATH_REF, contributor: "Maria", contributed_on: "2026-12-24",
      line: "180 g of butter for 500 g of flour keeps the loaf tall: held up.",
      summary: "A dig compared the two amounts. With 200 g the dough rose less in a home oven.",
      fate: "HELD_UP", what_changed: ["A new path: which of the two amounts of butter the recipe needs."],
      update_ref: "f4100000-0000-4000-8000-000000000005", own_rewrite: true, on_ref: null,
      dig_paths: [{ position_ref: "f4100000-0000-4000-8000-0000000000e1", line: "More butter makes a heavier dough: held up.", fate: "HELD_UP",
        points: ["Fat slows the rise, so a heavier dough needs a stronger oven."] }],
      added_path: true, result: "SETTLED", basis: "REASONING", settled: "180 g of butter, not 200 g."
    }],
    main_answer_update: { updated_at: "2026-12-24T10:00:00.000Z", segments: endGamePlainTexts(end_game).map((text) => ({ text })) }
  };
}

/**
 * The API's rule: once staff corrected a page's text, the page serves the two plain texts line by line, with the warning, and nothing of the
 * structure, so a correction is never undone by a mark or a list. On the mock every correction is a pointer into the first copy, so the
 * lines are the thing's own, as they were written. Its reports show the same, also one written before the correction. A page without one is
 * served as it is.
 */
export function publicPageAfterCorrection<T extends Record<string, unknown>>(page: T, firstCopyCorrected: boolean): T {
  const game = page.end_game as EndGame | undefined;
  if (!firstCopyCorrected || game === undefined) return page;
  const [answer = [], details = []] = endGamePlainTexts(game).map((text) => text.split("\n").map((line) => line.trim()).filter((line) => line !== ""));
  const end_game = { harm: game.harm, corrected: { answer, details } };
  const reports = page.reports as readonly Readonly<Record<string, unknown>>[] | undefined;
  return { ...page, end_game, ...(reports === undefined ? {} : { reports: reports.map((report) => (report.end_game === undefined ? report : { ...report, end_game })) }) };
}

export function seedPublicDebates(): readonly Record<string, unknown>[] {
  return [
    {
      public_ref: PUBLIC_REF, author_pseudonym: "Calm Otter", question: QUESTION, published_at: "2026-10-20T08:00:00.000Z", language: "en", answer: { ...answer, ...tree },
      story_short: storyShort,
      contributions: [{
        position_ref: "p-fares", contributor: "Quiet Heron", contributed_on: "2026-10-28",
        line: "Free fares for everyone: partly held, also in small towns, where the few studies show the same small move away from cars.",
        summary: "A dig looked at small towns. Free fares filled buses there too, mostly with people who already walked.",
        fate: "PARTLY_HELD", what_changed: ["Small towns are now covered, with a note that the studies are few."],
        update_ref: PUBLIC_UPDATE_REF, own_rewrite: true, on_ref: null,
        dig_paths: [{ position_ref: "p-towns", line: "Small towns behave like large cities here: partly held.", fate: "PARTLY_HELD", points: ["Only a few towns were studied."] }]
      }],
      main_answer_update: { updated_at: "2026-10-28T16:00:00.000Z", segments: [{ text: "Better service first, and free fares for those who need them, also in small towns, though the studies there are few." }] },
      // The page as the API serves it, its dig's copy counted in: the debate itself looked nothing up (no path made a web call); only its
      // dig searched the web.
      calls: { paths: [
        { path_id: "b1", counts: [{ kind: "ARGUING", calls: 5, retries: 0 }, { kind: "SCORING", calls: 10, retries: 1 }, { kind: "SUMMING", calls: 2, retries: 0 }] },
        { path_id: "b2", counts: [{ kind: "ARGUING", calls: 5, retries: 0 }, { kind: "SCORING", calls: 10, retries: 0 }, { kind: "SUMMING", calls: 2, retries: 0 }] }
      ], totals: { ais: 4, calls: 58, searches: 3, pages: 7, digs: 1, first_searches: 0 } },
      reports: [REPORT],
      // V4 start step, Task 75d: the level the debate was asked at, last, as the API copies it at publish time. The page below was
      // published before the level was copied: it names none and reads as Plain words.
      reading_level: "background"
    },
    {
      public_ref: PUBLIC_REF_AUTHOR_GONE, author_pseudonym: "a contributor", author_name_gone: true, question: "Should schools start an hour later?",
      published_at: "2026-10-22T08:00:00.000Z", language: "en", answer: { ...answer, as_of: "2026-10-22T08:00:00.000Z" },
      story_short: { ...storyShort, headline: "Our answer: a later start helps teenagers most.", summary: "You asked whether schools should start an hour later. Teenagers sleep longer and do a little better; younger children gain less.", paths: [
        { position_ref: "p-teens", fate: "HELD_UP", line: "Teenagers gain the most: held up.", node_refs: ["n-teens"] }
      ], change: { text: "Long studies that find no gain in sleep.", node_refs: ["n-teens"] } },
      // The thing the person asked for (a plan), as the API merges it in from its row beside the page's first copy: the page's answer.
      end_game: PUBLIC_END_GAME
    },
    // Mostly sure: three points on checked pages, two argued and agreed, one still argued, and the position of a path that fell. A dig on
    // that path confirmed it fell: its result says what the dig did (Settled), its trust word what became of the path (Didn't hold).
    {
    ...plainPage(PUBLIC_REF_BIKES, "Brisk Wren", "Should cities build more bike lanes?", "2026-10-24T08:00:00.000Z", {
      headline: "Our answer: more bike lanes help when they join up into a network.",
      summary: "You asked whether cities should build more bike lanes. Lanes that connect into a network bring many new riders; single short lanes bring few.",
      path: { position_ref: "p-network", fate: "HELD_UP", line: "Joined-up lanes bring new riders: held up.", node_refs: ["p-network", "n-network", "n-riders", "n-safety", "n-cost", "n-shops"] },
      more: [{ position_ref: "p-paint", fate: "FELL", line: "Painted lines alone bring many new riders: didn't hold.", node_refs: ["p-paint"] }],
      change: "Cities that built full networks and saw no more people cycling."
    }, plainTree([
      point("p-network", "Lanes that join up into a network bring many new riders.", "agree", 0.8, true),
      point("n-network", "Cities that joined their lanes up saw cycling grow year after year.", "agree", 0.8, true),
      point("n-riders", "Most new riders say a safe route all the way is what made them start.", "agree", 0.7, true),
      point("n-safety", "Separated lanes make streets safer for everyone on them.", "agree", 0.6),
      point("n-cost", "A network costs less per trip than new roads do.", "agree", 0.6),
      point("n-shops", "Shops on streets that lose parking lose customers.", "dispute", 0.4),
      point("p-paint", "Painted lines on busy roads alone bring many new riders.", "agree", 0.3)
    ], "p-network", ["n-network", "n-riders", "n-safety", "n-cost"], ["n-shops"])),
    // The page as the API serves it, its dig's copy counted in: the debate looked things up, and so did its dig.
    calls: { paths: mockRunCalls(PUBLIC_REF_BIKES, ["b1", "b2"], false).paths, totals: { ais: 5, calls: 212, searches: 12, pages: 41, digs: 1, first_searches: 9 } },
    contributions: [{
      position_ref: "p-paint", contributor: "Calm Otter", contributed_on: "2026-11-05",
      line: "Painted lines alone bring many new riders: didn't hold. Riders came only where the paint joined a protected route.",
      summary: "A dig looked at cities that painted lanes on busy roads. Cycling grew only where the paint led into a protected network.",
      fate: "FELL", what_changed: ["The dig found that paint alone brought few new riders, so the path still did not hold."],
      update_ref: "f4100000-0000-4000-8000-000000000004", own_rewrite: true, on_ref: null,
      // The dig's own path, under the path it rewrote: its first point checked against a page it cites (marked, with its source), its
      // second only reasoned (plain text).
      dig_paths: [{ position_ref: "f4100000-0000-4000-8000-0000000000d1", line: "Paint that led into no protected route brought few new riders: held up.", fate: "HELD_UP",
        points: ["In the cities studied, painted lanes on busy roads added only a handful of riders a day [S1-1].",
          "Riders feel unsafe on a painted line beside fast traffic, so paint alone cannot draw the cautious ones."],
        sources: [{ extract_id: "S1-1", quote: "Painted lanes on arterial roads added fewer than ten cyclists a day in most of the cities counted.",
          title: "A made-up count of riders on painted lanes", site: "streets.example.org", link: "https://streets.example.org/painted-lanes", read_depth: "WHOLE",
          explanation: { text: "A made-up count of cyclists before and after lanes were painted.", language: "en" }, published_on: "2025-05-14", cited_by: [1] }],
        checked: [{ place: 1, extract_id: "S1-1" }] }],
      // What the dig gave back: it settled the path's fate (it fell), resting on checked pages.
      result: "SETTLED",
      basis: "SOURCES",
      settled: "Painted lines on busy roads alone brought few new riders in the cities studied."
    }],
    // Worked out by the API at each read from the page's copies; seeded here as the API would give it (no card under the question was dug).
    open_now: [{ kind: "CARD", place: "o:0", text: "Small towns were barely studied." },
      { kind: "CARD", place: "w", text: "Cities that built full networks and saw no more people cycling." }]
    },
    // Mixed: one point sure, one sure for the case named, two still argued, and one no second AI checked.
    {
      ...plainPage(PUBLIC_REF_HOMEWORK, "Mild Badger", "Should schools stop giving homework?", "2026-10-26T08:00:00.000Z", {
        headline: "Our answer: a little homework helps older pupils; young children gain little from it.",
        summary: "You asked whether schools should stop giving homework. Short, regular homework helps older pupils a bit; for young children it adds stress and little learning.",
        path: { position_ref: "p-age", fate: "PARTLY_HELD", line: "Homework helps only older pupils: partly held.", node_refs: ["p-age", "n-age", "n-stress", "n-young", "n-parents"] },
        change: "Careful studies that find young children learn clearly more with homework."
      }, plainTree([
        point("p-age", "Homework helps older pupils and does little for young children.", "agree", 0.6),
        point("n-age", "Studies find a small gain from homework from about age twelve.", "agree", 0.7, true),
        point("n-stress", "Homework adds stress at home for young children.", "dispute", 0.4),
        point("n-young", "Young children learn more from reading for fun than from set tasks.", "cannot-assess", 0.4),
        point("n-parents", "Homework shows parents what their children learn.", null, 0.3)
      ], "p-age", ["n-age", "n-young"], ["n-stress", "n-parents"])),
      // A visitor dug into "would change the answer": the dig added one path beside the debate's own, and the main answer took it in. The
      // report was asked for before, so it is older than the debate (the API works that out at each read; the mock keeps it as written).
      contributions: [{
        position_ref: PUBLIC_ADDED_PATH_REF, contributor: "Gentle Finch", contributed_on: "2026-11-04",
        line: "Careful studies of young children found no clear gain from homework: held up.",
        summary: "A dig looked for careful studies of homework in the first school years. The few it found saw no clear gain in what children learned.",
        fate: "HELD_UP", what_changed: ["A new path: the careful studies of young children the answer said could change it."],
        update_ref: PUBLIC_ADDED_PATH_UPDATE_REF, own_rewrite: true, on_ref: null,
        // Two paths of the dig's own, under the added path on the map: one whose points cite two checked pages (S1-1, S1-2), one with none.
        // The first point is checked against its page (marked); the second cites a page only previewed, which no second AI agreed with.
        dig_paths: [{ position_ref: "f4100000-0000-4000-8000-0000000000c1", line: "Studies of young children are few and small: partly held.", fate: "PARTLY_HELD",
          points: ["Most studies of homework look at pupils over twelve [S1-1].", "The few careful studies of children under ten found no clear gain [S1-2]."],
          sources: [
            { extract_id: "S1-1", quote: "Of the studies we found, most followed pupils aged twelve and over.", title: "A made-up review of homework studies",
              site: "learning.example.org", link: "https://learning.example.org/homework-review", read_depth: "WHOLE",
              explanation: { text: "A made-up overview of what homework studies looked at.", language: "en" }, published_on: "2024-03-08", cited_by: [1] },
            { extract_id: "S1-2", quote: "In the first school years, children with homework did no better on reading tests.", title: null,
              site: "schools.example.org", link: "https://schools.example.org/early-years", read_depth: "PREVIEW_ONLY", explanation: null, published_on: null,
              cited_by: [2], fewer_readers: true }
          ],
          checked: [{ place: 1, extract_id: "S1-1" }] },
        { position_ref: "f4100000-0000-4000-8000-0000000000c2", line: "Reading for fun at home helps young children more than set tasks: still argued.", fate: "SET_ASIDE",
          points: ["Reading for fun builds the habit that later homework relies on."] }],
        added_path: true,
        // The dig's own AI calls, shown in the added path's panel.
        calls: mockDigCalls(mockRunCalls(PUBLIC_ADDED_PATH_UPDATE_REF, ["added:w"], true)),
        // What the dig gave back: settled, nothing narrower left open (the card "w" is dug, its path stands in its place).
        result: "SETTLED",
        basis: "SOURCES",
        settled: "The careful studies of young children found no clear gain in learning from homework."
      }],
      main_answer_update: { updated_at: "2026-11-04T16:00:00.000Z", segments: [{ text: "A little homework helps older pupils. For young children, the careful studies found no clear gain, so little or none suits them best." }],
        moved: "For young children the answer now says little or no homework, because the careful studies found no clear gain." },
      // Worked out by the API at each read from the page's copies; seeded here as the API would give it.
      dug_cards: [{ place: "w", position_ref: PUBLIC_ADDED_PATH_REF, result: "SETTLED" }],
      open_now: [],
      reports: [{ ...REPORT, written_at: "2026-11-01T10:00:00.000Z", writer: "Mild Badger", story: { ...REPORT.story, how_it_went: [] },
        answer: { segments: ["A little homework helps older pupils; young children gain little from it."] } }],
      report_older: true
    },
    {
      // A path debate (V4 start step): its one path is b1, and the snapshot carries each path's AI calls (calls-seed.ts). A visitor's dig
      // on b1 shows on the page, so the totals line counts it too, as the public read adds up the counts its copies keep.
      ...plainPage(PUBLIC_REF_FOUR_DAY, "Keen Plover", "Should offices move to a four-day week?", "2026-10-28T08:00:00.000Z", {
        headline: "Our answer: a four-day week works well in many offices, when the work is planned for it.",
        summary: "You asked whether offices should move to a four-day week. Trials found people as productive and less tired, where teams cut meetings and planned their work.",
        path: { position_ref: "b1", fate: "HELD_UP", line: "Office trials kept the same output: held up.", node_refs: ["n-trials"] },
        change: "Long trials in which output fell after the first year."
      }),
      branches: {
        source: "MENU", width: 1, also_raised: [], main_trust: null,
        paths: [{ path_id: "b1", order: 1, title: "Office trials kept the same output", question: "Did office trials of a four-day week keep the same output?",
          author: "AI_SUGGESTION", viewpoints: [], state: "ARGUED", outcome: null }]
      },
      contributions: [{
        position_ref: "b1", contributor: "Steady Lark", contributed_on: "2026-11-02",
        line: "Office trials kept the same output, also in teams that serve customers every day: held up.",
        summary: "A dig looked at customer-facing teams. They kept their output where they shared the fifth day in turns.",
        fate: "HELD_UP", what_changed: ["Customer-facing teams are now covered, with the shared fifth day they needed."],
        update_ref: "f4100000-0000-4000-8000-000000000003", own_rewrite: true, on_ref: null,
        dig_paths: [{ position_ref: "f4100000-0000-4000-8000-0000000000b1", line: "Customer-facing teams kept their output with a shared fifth day: held up.", fate: "HELD_UP",
          points: ["Teams that took the fifth day in turns answered customers as fast as before."] }],
        // The dig's own AI calls, shown under it as each of the debate's paths shows its own.
        calls: mockDigCalls(mockRunCalls("f4100000-0000-4000-8000-000000000003", ["b1"], true)),
        // What the dig gave back: something settled, and a narrower point still open under b1, which can be dug in turn: NARROWED.
        result: "NARROWED",
        basis: "REASONING",
        settled: "Customer-facing teams kept their output where they took the fifth day in turns.",
        still_open: { text: "Whether the shared fifth day still works in teams of fewer than five people.",
          would_settle: "Trial results from small teams that cover each other's days." }
      }],
      // What would change the answer now: the narrower point under b1, then the card nobody dug.
      open_now: [{ kind: "STILL_OPEN", text: "Whether the shared fifth day still works in teams of fewer than five people.",
        would_settle: "Trial results from small teams that cover each other's days.", under: "b1", place: "open:b1" },
      { kind: "CARD", place: "w", text: "Long trials in which output fell after the first year." }],
      calls: { paths: mockRunCalls(PUBLIC_REF_FOUR_DAY, ["b1"], false).paths,
        totals: mockRunTotals([mockRunCalls(PUBLIC_REF_FOUR_DAY, ["b1"], false), mockRunCalls("f4100000-0000-4000-8000-000000000003", ["b1"], true)]) }
    }
  ];
}

/**
 * Upvotes (design 2026-11-26): a plain page in the second page's shape, with its own summary, its path (and `more` paths) and its own change;
 * with `tree`, its published tree, whose points give the page its words and the public list's row its mix (owner, 30 Nov 2026).
 */
function plainPage(publicRef: string, pseudonym: string, question: string, publishedAt: string,
  story: Readonly<{ headline: string; summary: string; path: Record<string, unknown>; more?: readonly Record<string, unknown>[]; change: string }>,
  tree?: Readonly<{ nodes: readonly Record<string, unknown>[]; edges: readonly Record<string, unknown>[]; tree_included: true }>): Record<string, unknown> {
  const nodeRefs = (story.path.node_refs as readonly string[]).filter((ref) => !ref.startsWith("p-"));
  return {
    public_ref: publicRef, author_pseudonym: pseudonym, question, published_at: publishedAt, language: "en",
    answer: { ...answer, as_of: publishedAt, summary_segments: [{ text: story.summary }], reversal_point: story.change, ...(tree ?? {}) },
    story_short: { ...storyShort, headline: story.headline, summary: story.summary, paths: [story.path, ...(story.more ?? [])],
      change: { text: story.change, node_refs: nodeRefs.slice(0, 1) } }
  };
}

/** A plain page's published tree: its points, each `pros` point arguing for the position, each `cons` point against it. */
function plainTree(nodes: readonly Record<string, unknown>[], position: string, pros: readonly string[], cons: readonly string[]):
  Readonly<{ nodes: readonly Record<string, unknown>[]; edges: readonly Record<string, unknown>[]; tree_included: true }> {
  const edges = [
    ...pros.map((from) => edge(`e-${from}`, from, position, "support")),
    ...cons.map((from) => edge(`e-${from}`, from, position, "attack"))
  ];
  return { nodes, edges, tree_included: true };
}

/**
 * Owner screen review (3 Nov, public-d2 A), DRAFT field `dig_suggestions` of the public read: each path's own suggestions, as the page's dig box shows
 * them as chips; one has been dug near since (`dug_on`, `dug_ref`: that dig's contribution), so its chip opens that result instead. The contract's
 * PublicDebate is strict and does not name the field yet, so the website does not receive it: it is on the draft view only
 * (`/__mock/draft/v1/public/debates/<ref>`).
 */
export const PUBLIC_DIG_SUGGESTIONS: readonly Record<string, unknown>[] = [
  { position_ref: "p-fares", suggestions: [
    { suggestion_id: "pub-fares-towns", kind: "UNDOCUMENTED", side: null, text: "Do free fares work the same way in small towns?", places: ["path:p-fares"],
      dug_on: "2026-10-28", dug_ref: PUBLIC_UPDATE_REF },
    { suggestion_id: "pub-fares-drivers", kind: "CONTRADICTING", side: null, text: "Did any city see many drivers switch for good after fares went free?", places: ["path:p-fares"] }
  ] },
  { position_ref: "p-service", suggestions: [
    { suggestion_id: "pub-service-cost", kind: "HELPS_MAIN_QUESTION", side: "FOR", text: "What does running buses more often cost compared with free fares?", places: ["path:p-service"] }
  ] }
];

/**
 * Owner screen review (public-f26): where a debate is on its way to a public page, for the click-test: `/__mock/set?publicstate=…`. The visibility read
 * says PUBLISHED (with the first public debate's reference) for PUBLISHED and PRIVATE for every other one; the draft view adds the DRAFT field
 * `public_stage` (WILL_BE_PUBLIC, BEING_CHECKED, KEPT_PRIVATE), which the contract does not name yet.
 */
export const PUBLIC_STATES = ["PRIVATE", "WILL_BE_PUBLIC", "BEING_CHECKED", "PUBLISHED", "KEPT_PRIVATE"] as const;
export type PublicState = (typeof PUBLIC_STATES)[number];

/** The visibility read for a debate of the asker's, in the click-test's public state; `draft` adds the stage field. */
/**
 * Which seeded page a PUBLISHED question names, for the click-test: `/__mock/set?publicpage=…` (FIRST, the default, is the first public
 * debate; HOMEWORK the page with a path a dig added from a card, so the owner's own map shows that path with its result word).
 */
export const PUBLIC_PAGES = ["FIRST", "HOMEWORK"] as const;
export type PublicPage = (typeof PUBLIC_PAGES)[number];
export const PUBLIC_PAGE_REFS: Readonly<Record<PublicPage, string>> = Object.freeze({ FIRST: PUBLIC_REF, HOMEWORK: PUBLIC_REF_HOMEWORK });

export function visibilityOf(state: PublicState, draft: boolean, page: PublicPage = "FIRST"): Record<string, unknown> {
  const body = state === "PUBLISHED" ? { state: "PUBLISHED", public_ref: PUBLIC_PAGE_REFS[page] } : { state: "PRIVATE", public_ref: null };
  return draft && state !== "PRIVATE" && state !== "PUBLISHED" ? { ...body, public_stage: state } : body;
}

/**
 * What a dig or a report waits on, for the click-test: `/__mock/set?public=…`. REPORT_STUCK (public-f9): "Write a report" is accepted but its version
 * never arrives, so the page keeps its "Being written" card, its checks slow down, and after 10 minutes it says it is taking longer, with "Check again".
 */
export const PUBLIC_MODES = ["OPEN", "ONGOING", "REPORT_WRITING", "TOO_DEEP", "REPORT_STUCK"] as const;
export type PublicMode = (typeof PUBLIC_MODES)[number];

/** A new report the mock "writes" a few seconds after the press. */
export function writtenReport(version: number, writtenAt: string, page: MockReportHolds = {}): Record<string, unknown> {
  return { ...REPORT, report_version: version, written_at: writtenAt, writer: "Mock Tester", story: { ...REPORT.story, how_it_went: [] },
    answer: { segments: [`Version ${String(version)}: service first, and free fares for those who need them.`] },
    // What the page held when the report was written, a copy: its end game, or else its advice line. None on a page without either.
    ...reportHoldsOf(page) };
}

/**
 * The digger's own rewrite of the path, as the dig's answer carries it once it is on the page (`contribution.rewrite`): the new text of a
 * contribution, or, with "#confirm" in the view, the path's text as it was and nothing changed ("Confirmed: the answer holds.").
 */
export function contributionRewriteOf(contribution: Record<string, unknown> | null, sameLine: string | null): Record<string, unknown> {
  if (contribution === null) return { line: sameLine ?? "", summary: "The dig looked again and the path holds as it was.", fate: "PARTLY_HELD", what_changed: [] };
  return { line: contribution.line, summary: contribution.summary, fate: contribution.fate, what_changed: contribution.what_changed };
}

/** A dig that passed the check, as its page shows it. */
export function contributionOf(positionRef: string, onRef: string | null, updateRef: string, on: string, view: string): Record<string, unknown> {
  return {
    position_ref: positionRef, contributor: "Mock Tester", contributed_on: on,
    line: "This path, after a dig from the click-test: partly held, with one more point in it.",
    summary: `A dig weighed this view and kept what held: ${view.slice(0, 200)}`,
    fate: "PARTLY_HELD", what_changed: ["The dig added one point to this path."], update_ref: updateRef, own_rewrite: true, on_ref: onRef,
    dig_paths: [{ position_ref: `p-${updateRef.slice(0, 8)}`, line: "A path of this dig's own.", fate: "HELD_UP", points: ["A made-up point this dig argued."] }]
  };
}

/** Decision 35's pretend check: "hide" in the claim hides, "#person" goes to a person, anything else is the one refusal every refusal shares (the DSA notices, D5). */
export function mockFlagStateOf(claim: string): "WITH_A_PERSON" | "HIDDEN" | "NOT_FOUND" {
  return claim.includes("#person") ? "WITH_A_PERSON" : claim.includes("hide") ? "HIDDEN" : "NOT_FOUND";
}

/**
 * V4 start step, Task 79c (owner answer Q33 A, 5 Nov): what a row of GET /v1/answers says of a dig made on someone else's public page, for
 * its own card on "Your maps" ("Dig: {its pick}"): `dug_on_public`, its first pick's words (`dig_pick`) when it had a pick, and the page it
 * shows on with the path it was made on (`dig_public_ref`, `dig_public_place`) while the dig is on that page. Every other row says false. Contract members (AnswerSummarySchema, OpenRunSummarySchema), so the website's view carries them too.
 */
export function publicDigRowPart(dig: Readonly<{ pick: string | null; publicRef?: string; place?: string | null }> | undefined, onPage = false):
  { dug_on_public: boolean; dig_pick?: string; dig_public_ref?: string; dig_public_place?: string } {
  if (dig === undefined) return { dug_on_public: false };
  return {
    dug_on_public: true,
    ...(dig.pick === null ? {} : { dig_pick: dig.pick }),
    // The public page it shows on and the path of that page it was made on, as the API's list names them: only while the dig is on it.
    ...(dig.publicRef === undefined || !onPage ? {} : { dig_public_ref: dig.publicRef,
      ...(dig.place === undefined || dig.place === null ? {} : { dig_public_place: dig.place }) })
  };
}
