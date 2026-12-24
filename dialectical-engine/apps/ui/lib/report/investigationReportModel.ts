import type { InvestigationReportVersion, OtherCompanyChecked, ReportGraphic, RunTotals } from "@debateai/contract";
import { formatDate, formatNumber, t } from "../i18n/translate.js";
import type { LocaleCode } from "../i18n/locales.js";
import { apartFromQuestion } from "../v4/reportPaths.js";
import { v4EndGameOf, type V4EndGameLine } from "../v4/endGameModel.js";
import { totalsLine } from "../v4/runTotals.js";
import { companyHeadKey, companyLineKey, companyStateOf, otherCheckedOnReport, type CompanyState } from "../v4/oneCompany.js";
import { oneCompanyReportPaths, oneCompanyWord } from "../v4/trust.js";
import { pathTrustWord } from "./pathTrust.js";
import type { ReportCatalogs } from "./reportLanguage.js";

/**
 * What the report's PDF prints (plan 2026-10-31 decision 17): the current version of the final report over an investigation, in
 * the question's language. Earlier versions stay readable on the report page. It is made by code from the stored version
 * alone, so a finished report stays as written whatever is erased later (decision 16). Its parts, plain: the question, what
 * the debate points to, what would change it, the paths, how the investigation went, what is still open, the sources with their
 * addresses. Decision 27: "much larger, with as much useful information as possible": each path at every level with its points and
 * their trust words and the sources they cite, what each dig was about, what it changed, and the person's own views, all of it what
 * the AIs already wrote, with no extra AI call. Only words: the version holds no score, no round count and no engine number, and this
 * model reads nothing else. The numbers beside a point, and in its words where the AI wrote a source's code, are its sources' places in the
 * list at the end.
 * Round 2 (owner, 3 Nov 2026): r2-20, each path prints ONE trust word worked out from its points (lib/report/pathTrust.ts),
 * never an outcome tag ("Held up", "Partly held", "Set aside", "Fell"); r2-13, a Free debate prints "Not checked on the web.",
 * the honest half of the screen's line.
 * V4 start step, Task 55f: the digs on the main question print after every path, under a row that is the question itself, so they sit
 * one step in as every follow-up debate does, never under the last path (lib/v4/reportPaths.ts apartFromQuestion, the page's split).
 * A version written before the mark prints as it always did.
 * The end game (design 2026-12-22): when the person asked for a thing, that thing is the answer and prints first, under the notes, laid out
 * by the pages' own view-model (lib/v4/endGameModel.ts): each line a name and an amount or one plain line, its mark in words, then what could
 * still change it, why this version and what was set aside; the site's words in the report's language; "Builds on" names its pages but
 * links none. One the team corrected is its plain lines and what says so. A version without one prints as before, with the one line that it
 * is no professional advice where the read gives it. Every string of it is in this model, so the font picker reads them all.
 * Pure data, so it is tested without drawing a PDF; InvestigationReportDocument turns it into pages.
 */
export type FinishedInvestigationReport = Extract<InvestigationReportVersion, { state: "READY" | "READY_WITH_RESERVATION" }>;

export type InvestigationReportPdfSource = Readonly<{ number: string; site: string; title: string | null; note: string | null; quote: string; link: string | null }>;
export type InvestigationReportPdfPoint = Readonly<{ trustWords: string | null;
  /** The grey mark in words, on a point only an AI of the writer's own company checked, and agreed with. Absent on every other point. */
  markWords?: string;
  sideWords: string | null; text: string; marks: string | null }>;
/** What a dig's first path opens with: what was dug, the person's own view and what became of it, what the dig changed. */
export type InvestigationReportPdfDig = Readonly<{
  title: string;
  picks: readonly string[];
  ownView: Readonly<{ title: string; words: readonly string[]; verdict: string | null }> | null;
  changed: Readonly<{ title: string; items: readonly string[] }> | null;
}>;
export type InvestigationReportPdfPath = Readonly<{
  /** r2-20: the path's one trust word (null: no point of it was checked). */
  level: number; trustWords: string | null; line: string; summary: string | null;
  points: readonly InvestigationReportPdfPoint[];
  dig: InvestigationReportPdfDig | null;
}>;

/** A label and what it names. */
type Titled<T> = Readonly<{ title: string } & T>;

/**
 * The thing the person asked for, in the order it prints. A row is a heading, or a line: a name and its amount (`amount` set) or one plain
 * line (`amount` null, its whole text in `name`); `star`: no path argued its amount, so a "*" follows it, tied to the note, which carries
 * the "*" it explains; `mark`: the line's mark in the site's words, null on a settled one. One the team corrected has no title and no part:
 * its rows are plain lines, `correctedNote` says so, and `details` holds the corrected reasons. `wouldChange`: what an open point would
 * change, null where the server says nothing of it; `shortened`: the debate was too long to be read whole, said last under what was set aside
 * (alone when nothing was). A line a dig changed is not marked: a report never says whose dig wrote it.
 */
export type InvestigationReportPdfEndGame = Readonly<{
  askedFor: string | null;
  warning: string | null;
  /** The line of one no AI could check; absent on every other. */
  unchecked?: string;
  /** The line of one only the same company's AIs checked; absent on every other, on one no AI could check and on one the team corrected. */
  sameCompany?: string;
  title: string | null;
  basis: string | null;
  rows: readonly Readonly<{ heading: boolean; name: string; amount: string | null; star: boolean; mark: string | null }>[];
  correctedNote: string | null;
  amountsNote: string | null;
  couldChange: Titled<{ items: readonly Readonly<{ text: string; mark: string; wouldChange: string | null }>[] }> | null;
  /** Never null on a full one: the report's own text prints at its end. */
  why: Titled<{ reasons: readonly string[]; choices: readonly Readonly<{ choice: string; why: string }>[]; checkingChanged: Titled<{ text: string }> | null }> | null;
  setAside: Titled<{ items: readonly Readonly<{ what: string; why: string }>[]; shortened: string | null }> | null;
  details: readonly string[];
}>;

export type InvestigationReportPdfModel = Readonly<{
  language: LocaleCode;
  documentTitle: string;
  /** The English disclosure in the file's metadata, whatever language the pages are in (as the debate's report). */
  metadataSubject: string;
  footer: Readonly<{ text: string; pageWords: string }>;
  notAdvice: string;
  eyebrow: string;
  question: string;
  versionLine: string;
  disclosure: string;
  /** r2-13: on Free, "Not checked on the web."; null on a paid plan. */
  webNote: string | null;
  /**
   * Only AIs from one company took part in the debate: the line that says so, under the web note. Absent on every other debate, so
   * their model, and their pages, stay as they were.
   */
  oneCompany?: string;
  shortened: string | null;
  /** The thing the person asked for, printed first; null when the version holds none. */
  endGame: InvestigationReportPdfEndGame | null;
  /** No `endGame` to say it, and the read says the answer is no professional advice: the warning line above what the debate points to. */
  adviceLine: string | null;
  /** No `endGame` to say it, and the read says that no AI could check the answer: the line in the same place. Absent otherwise. */
  uncheckedLine?: string;
  /**
   * `storyNotChecked`: "A second AI could not check this summary." under the short answer, when the story was served with no check
   * (migration 0259: its checker could never be asked); null otherwise.
   */
  pointsTo: Readonly<{ title: string; lead: string | null; storyNotChecked: string | null; paragraphs: readonly string[]; reservation: string | null }>;
  /** The graphics (design 2026-12-17): the first under the short answer, the second after the answer's paragraphs. Empty: none. */
  graphics: readonly ReportGraphic[];
  /** What went into the answer, the debate and its digs counted together, under the short answer; null: no line. */
  totals: string | null;
  wouldChange: Readonly<{ title: string; text: string }> | null;
  paths: Readonly<{ title: string; intro: string; items: readonly InvestigationReportPdfPath[] }> | null;
  howItWent: Readonly<{ title: string; paragraphs: readonly string[] }> | null;
  stillOpen: Readonly<{ title: string; items: readonly string[] }> | null;
  sources: Readonly<{ title: string; items: readonly InvestigationReportPdfSource[] }> | null;
}>;

const TRUST_KEYS = Object.freeze({
  SURE: "public.report.trust.SURE", SURE_FOR_CASE: "public.report.trust.SURE_FOR_CASE", STILL_ARGUED: "public.report.trust.STILL_ARGUED", DIDNT_HOLD: "public.report.trust.DIDNT_HOLD"
} as const);
const VIEW_KEYS = Object.freeze({
  HELPED: "public.report.investigation.viewHelped", DID_NOT_HELP: "public.report.investigation.viewDidNotHelp", NOT_SETTLED: "public.report.investigation.viewNotSettled"
} as const);

type StoredPath = NonNullable<FinishedInvestigationReport["paths"]>[number];

function pdfDigOf(dig: NonNullable<StoredPath["dig"]>, catalogs: ReportCatalogs): InvestigationReportPdfDig {
  const { publicCatalog } = catalogs;
  const verdict = dig.view === null ? null : `${t(publicCatalog, VIEW_KEYS[dig.view.outcome])} ${dig.view.reason}`;
  return Object.freeze({
    title: t(publicCatalog, "public.report.investigation.followUp"),
    picks: Object.freeze([...dig.picks]),
    ownView: dig.own_words.length === 0 ? null
      : Object.freeze({ title: t(publicCatalog, "public.report.investigation.ownView"), words: Object.freeze([...dig.own_words]), verdict }),
    changed: dig.changed.length === 0 ? null
      : Object.freeze({ title: t(publicCatalog, "public.report.investigation.changed"), items: Object.freeze([...dig.changed]) })
  });
}

/** A number group the stored words carry where an AI wrote a source's code ("[4]", "[4, 7]"). */
const NUMBERS_IN_WORDS = /\[([0-9]+(?:, [0-9]+)*)\]/gu;

/**
 * A point's words and the numbers printed after them: a number of one of its own sources that its words already carry (the runner writes it
 * where the AI wrote the source's code) is printed there, as the list writes it, and not a second time after them.
 */
function pointWords(point: Readonly<{ text: string; sources: readonly number[] }>, locale: LocaleCode): Readonly<{ text: string; marks: string | null }> {
  const own = new Set(point.sources.map((at) => at + 1));
  const said = new Set<number>();
  const text = point.text.replace(NUMBERS_IN_WORDS, (written: string, group: string) => {
    const numbers = group.split(", ").map(Number);
    if (!numbers.every((number) => own.has(number))) return written;
    for (const number of numbers) said.add(number);
    return `[${numbers.map((number) => formatNumber(locale, number)).join(", ")}]`;
  });
  const left = [...own].filter((number) => !said.has(number));
  return Object.freeze({ text, marks: left.length === 0 ? null : `[${left.map((number) => formatNumber(locale, number)).join(", ")}]` });
}

function pdfPathOf(path: StoredPath, catalogs: ReportCatalogs, oneCompany: boolean): InvestigationReportPdfPath {
  const { publicCatalog, locale } = catalogs;
  const counted = pathTrustWord(path.fate, (path.points ?? []).map((point) => point.trust));
  const word = oneCompany ? oneCompanyWord(counted) : counted;
  return Object.freeze({
    level: path.level,
    trustWords: word === null ? null : t(publicCatalog, TRUST_KEYS[word]),
    line: path.line,
    summary: path.summary,
    points: Object.freeze((path.points ?? []).map((point) => Object.freeze({
      trustWords: point.trust === null ? null : t(publicCatalog, TRUST_KEYS[point.trust]),
      ...(point.mark === undefined ? {} : { markWords: t(publicCatalog, "public.report.trust.sameCompany") }),
      sideWords: point.side === null ? null : t(publicCatalog, point.side === "for" ? "public.report.investigation.sideFor" : "public.report.investigation.sideAgainst"),
      ...pointWords(point, locale)
    }))),
    dig: path.dig === undefined ? null : pdfDigOf(path.dig, catalogs)
  });
}

/** The pages an answer builds on, named in the report's language ("A and B"); joined with commas where the language has no list form. */
function pagesList(locale: LocaleCode, labels: readonly string[]): string {
  try {
    return new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(labels);
  } catch {
    return labels.join(", ");
  }
}

/** The open points' marks, in the report's own words. */
const OPEN_KEYS = Object.freeze({
  STILL_OPEN: "public.report.endGame.stillOpen", NOT_CHECKED: "public.report.endGame.notChecked",
  SETTLED_LEFT_OUT: "public.report.endGame.settledLeftOut", FOUND_LEFT_OUT: "public.report.endGame.foundLeftOut"
} as const);

/** A line's mark in words, from its state alone; null on a settled line. */
function lineMark(line: V4EndGameLine, catalogs: ReportCatalogs): string | null {
  const { publicCatalog } = catalogs;
  if (line.state === "SETTLED") return null;
  if (line.state === "NOT_ARGUED") return t(publicCatalog, "public.report.endGame.notArgued");
  return line.other === null ? t(publicCatalog, "public.report.endGame.stillOpen") : t(publicCatalog, "public.report.endGame.stillOpenOr", { other: line.other });
}

function pdfEndGameOf(endGame: FinishedInvestigationReport["end_game"], catalogs: ReportCatalogs, company: CompanyState): InvestigationReportPdfEndGame | null {
  const { publicCatalog, locale } = catalogs;
  // The view-model's one label of its own is asked for in the report's language, never the reader's.
  const view = v4EndGameOf(endGame, undefined, { "v4.endGame.notReadInFull": t(publicCatalog, "public.report.endGame.notReadInFull") });
  if (view === null) return null;
  const plain = (name: string) => Object.freeze({ heading: false, name, amount: null, star: false, mark: null });
  const warning = view.harm ? t(publicCatalog, "public.report.result.notAdvice") : null;
  const unchecked = view.unchecked ? { unchecked: t(publicCatalog, "public.answer.uncheckedByAny") } : {};
  const onlyCompany = view.unchecked ? null : companyLineKey(company, "PDF_WHOLE_ANSWER");
  const markOf = (mark: keyof typeof OPEN_KEYS): string => (mark === "SETTLED_LEFT_OUT" ? companyLineKey(company, "PDF_LEFT_OUT") : null) ?? OPEN_KEYS[mark];
  if (view.corrected !== null) {
    return Object.freeze({
      askedFor: null, warning, ...unchecked, title: null, basis: null, rows: Object.freeze(view.corrected.answer.map(plain)),
      correctedNote: t(publicCatalog, "public.report.endGame.corrected"), amountsNote: null, couldChange: null, why: null, setAside: null,
      details: Object.freeze([...view.corrected.details])
    });
  }
  return Object.freeze({
    askedFor: view.askedFor === null ? null : t(publicCatalog, "public.report.endGame.askedFor", { what: view.askedFor }),
    warning,
    ...unchecked,
    ...(onlyCompany === null ? {} : { sameCompany: t(publicCatalog, onlyCompany) }),
    title: view.title,
    basis: view.buildsOn === null ? t(publicCatalog, "public.report.result.ownKnowledge")
      : view.buildsOn.length === 0 ? null
      : t(publicCatalog, "public.report.result.buildsOn", { pages: pagesList(locale, view.buildsOn.map((page) => page.label)) }),
    rows: Object.freeze(view.parts.flatMap((part) => [
      ...(part.heading === null ? [] : [Object.freeze({ ...plain(part.heading), heading: true })]),
      ...part.lines.map((line) => Object.freeze({
        heading: false, name: line.row === null ? line.text : line.row.name, amount: line.row === null ? null : line.row.amount,
        star: line.unargued, mark: lineMark(line, catalogs)
      }))
    ])),
    correctedNote: null,
    amountsNote: view.anyUnargued ? `* ${t(publicCatalog, "public.report.result.amountsNote")}` : null,
    couldChange: view.open.length === 0 ? null : Object.freeze({
      title: t(publicCatalog, "public.report.endGame.couldChange"),
      items: Object.freeze(view.open.map((item) => Object.freeze({ text: item.text, mark: t(publicCatalog, markOf(item.mark)), wouldChange: item.would_change })))
    }),
    why: Object.freeze({
      title: t(publicCatalog, "public.report.endGame.why"),
      reasons: Object.freeze([...view.reasons]),
      choices: Object.freeze(view.choices.map((one) => Object.freeze({ ...one }))),
      checkingChanged: view.checkingChanged === null ? null
        : Object.freeze({ title: t(publicCatalog, "public.report.endGame.checkingChanged"), text: view.checkingChanged })
    }),
    setAside: view.setAside.length === 0 && view.shortened !== true ? null : Object.freeze({
      title: t(publicCatalog, "public.report.endGame.setAside"),
      items: Object.freeze(view.setAside.map((one) => Object.freeze({ what: one.what, why: one.why }))),
      shortened: view.shortened === true ? t(publicCatalog, "public.report.endGame.shortened") : null
    }),
    details: Object.freeze([])
  });
}

export function buildInvestigationReportPdfModel(input: Readonly<{
  question: string;
  version: FinishedInvestigationReport;
  catalogs: ReportCatalogs;
  /** r2-13: the debate ran on the Free plan, which never looks anything up on the web. */
  free?: boolean;
  /**
   * The totals of the debate and its digs as they stood when this PDF was made (a dig made later shows in a PDF made later),
   * printed in the words of `catalogs.totalsCatalog`. Absent, null, or without those words: no line.
   */
  totals?: RunTotals | null;
  /** Only AIs from one company took part in the debate (its read's `one_company`): the meta lines say so. Absent or false: no line. */
  oneCompany?: boolean;
  /** With it: what AIs of another company checked in the debate since (its read's `other_company_checked`), which the line then says. */
  otherChecked?: OtherCompanyChecked | undefined;
  /** No AI could check the answer (the public read's `answer_unchecked`): said also where the thing asked for may not be served. */
  answerUnchecked?: boolean;
}>): InvestigationReportPdfModel {
  const { question, version, catalogs } = input;
  const { publicCatalog, locale } = catalogs;
  const { story, answer, sources } = version;
  // A one-company debate: its paths' own words withheld as its pages show them (lib/v4/trust.ts), whatever the stored version says.
  const oneCompany = input.oneCompany === true;
  const company = companyStateOf(oneCompany, otherCheckedOnReport((version.paths ?? []).flatMap((path) => path.points ?? []), input.otherChecked));
  const unchecked = input.answerUnchecked === true || (version.end_game !== undefined && version.end_game.unchecked === true);
  const companyLine = companyHeadKey(company, "PDF", unchecked);
  const paths = (oneCompany ? oneCompanyReportPaths(version.paths) : version.paths) ?? [];
  const endGame = pdfEndGameOf(version.end_game, catalogs, company);
  const { tree, question: onQuestion } = apartFromQuestion(paths);
  const questionRow: InvestigationReportPdfPath = Object.freeze({ level: 0, trustWords: null, line: question, summary: null, points: Object.freeze([]), dig: null });
  const items = [...tree.map((path) => pdfPathOf(path, catalogs, oneCompany)),
    ...(onQuestion.length === 0 ? [] : [questionRow, ...onQuestion.map((path) => pdfPathOf(path, catalogs, oneCompany))])];
  return Object.freeze({
    language: locale,
    documentTitle: t(publicCatalog, "public.report.documentTitle", { question }),
    metadataSubject: t(catalogs.metadataCatalog, "public.report.disclosure"),
    footer: Object.freeze({ text: t(publicCatalog, "public.report.footer"), pageWords: t(publicCatalog, "public.report.pageOf") }),
    notAdvice: t(publicCatalog, "public.report.notAdvice"),
    eyebrow: t(publicCatalog, "public.report.eyebrow"),
    question,
    versionLine: t(publicCatalog, "public.report.investigation.version", { n: version.report_version,
      date: formatDate(locale, version.written_at, { dateStyle: "long" }) }),
    disclosure: t(publicCatalog, "public.report.disclosure"),
    webNote: input.free === true ? t(publicCatalog, "public.report.investigation.notOnWeb") : null,
    ...(companyLine === null ? {} : { oneCompany: t(publicCatalog, companyLine) }),
    shortened: version.shortened ? t(publicCatalog, "public.report.investigation.shortened") : null,
    endGame,
    adviceLine: version.end_game === undefined && version.advice_line === true ? t(publicCatalog, "public.report.result.notAdvice") : null,
    ...(version.end_game === undefined && input.answerUnchecked === true ? { uncheckedLine: t(publicCatalog, "public.answer.uncheckedByAny") } : {}),
    pointsTo: Object.freeze({
      title: t(publicCatalog, "public.report.investigation.pointsTo"),
      lead: story?.short_answer ?? null,
      storyNotChecked: story !== null && version.story_not_checked === true ? t(publicCatalog, "public.story.notChecked") : null,
      paragraphs: Object.freeze([...answer.segments]),
      // An answer served with no check (migration 0260) says so in place of the reservation line; neither where "No AI could check this
      // answer." stands above.
      reservation: version.answer_not_checked === true && (endGame === null ? input.answerUnchecked === true : endGame.unchecked !== undefined) ? null
        : version.answer_not_checked === true ? t(publicCatalog, "public.answer.notChecked")
        : version.state === "READY_WITH_RESERVATION" ? t(publicCatalog, "public.story.reservation") : null
    }),
    graphics: Object.freeze([...(version.graphics ?? [])]),
    totals: catalogs.totalsCatalog === undefined ? null : totalsLine(input.totals, catalogs.totalsCatalog, locale),
    wouldChange: story === null ? null : Object.freeze({ title: t(publicCatalog, "public.story.changeLead"), text: story.what_would_change }),
    paths: paths.length === 0 ? null : Object.freeze({
      title: t(publicCatalog, "public.report.investigation.paths"),
      intro: t(publicCatalog, "public.report.investigation.pathsIntro"),
      items: Object.freeze(items)
    }),
    howItWent: story === null || story.how_it_went.length === 0 ? null
      : Object.freeze({ title: t(publicCatalog, "public.report.investigation.howItWent"), paragraphs: Object.freeze(story.how_it_went.map((entry) => entry.paragraph)) }),
    stillOpen: story === null || story.still_open.length === 0 ? null
      : Object.freeze({ title: t(publicCatalog, "public.report.investigation.stillOpen"), items: Object.freeze([...story.still_open]) }),
    sources: sources.length === 0 ? null : Object.freeze({
      title: t(publicCatalog, "public.report.investigation.sources"),
      items: Object.freeze(sources.map((source, at) => Object.freeze({ number: formatNumber(locale, at + 1), site: source.site, title: source.title, note: source.line, quote: source.quote, link: source.link ?? null })))
    })
  });
}
