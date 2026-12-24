import { Fragment, type JSX } from "react";
import { Document, Link, Page, StyleSheet, Text, View, type Styles } from "@react-pdf/renderer";
import { formatNumber } from "../i18n/translate.js";
import { AI_GENERATED_KEYWORD, REPORT_PDF_VERSION } from "./pdfAiMark.js";
import { REPORT_FONT_FAMILIES } from "./reportFonts.js";
import { reportLineBreaker } from "./reportLineBreaks.js";
import { reportLayout, reportPrintedText, type ReportLayout } from "./reportLayout.js";
import { ReportGraphicBlock } from "./ReportGraphic.js";
import { resultLeadOf } from "../v4/endGameModel.js";
import type { InvestigationReportPdfEndGame, InvestigationReportPdfModel, InvestigationReportPdfPath } from "./investigationReportModel.js";

/**
 * The report's PDF (plan 2026-10-31 decision 17): a plain document over InvestigationReportPdfModel, one flow of pages. It follows
 * ReportDocument's measured rules for react-pdf 4.9.0 (each is explained there): a text's line height is set with its own font
 * size and never on the page; every text sets textkit's infinite penalty between runs and the line breaker of its whole text;
 * a heading sits in an unbreakable View with minPresenceAhead; a right-to-left report gives every text its direction, runs each
 * row from the right and mirrors the indent. Small labels are capitalised by the code, in the report's own locale.
 * The only links leaving the file are the sources' own addresses, printed in full, since a printed link cannot be followed.
 * Decision 27: a path carries its points, each with its trust word beside it; a dig's first path opens with what was dug. A big tree
 * flows across pages: a row may break between pages, each row keeps a little of itself ahead, and a deep path stops moving in at four steps.
 * Round 2 r2-20 (owner, 3 Nov 2026): the column beside a path holds its one trust word, never an outcome tag.
 * The end game (design 2026-12-22): the thing the person asked for prints first, under the notes, whole: what was asked for, the warning, its
 * title and what it builds on, its headings and lines, then what could still change it, why this version (with the report's own text at its
 * end), what was set aside, the paths, the story and the sources, the debate page's order. One the team corrected prints its plain lines and
 * the report as before. With neither, the report is as it was, with the warning line above what the debate points to where the read gives it.
 * A line's mark stands under it, in the site's words. Each line is its own text: a row is its name at the line's start and its amount at its end, the amount always read left to right (its own text, set
 * "ltr"), with one column for the "*" so the amounts line up. The direction of the rest is the report's, never a line's first character: in
 * a right-to-left report a plain line that starts with an amount ("500 g קמח") is drawn as that amount, one left-to-right piece, and the rest,
 * the same two pieces the page draws (lib/v4/endGameModel.ts resultLeadOf), since textkit would read "500 g" as two runs and print "g 500".
 * Final review C-I2: a right-to-left row's amount is split the same way (its leading number one left-to-right piece, the rest in the
 * report's direction); a left-to-right report prints every amount as one text, as before.
 */
const INK = "#121826";
const STRONG = "#0B101B";
const TEXT_2 = "#4A5468";
const MUTED = "#5E6779";
const LINE = "#D3D9E4";
const ACCENT = "#2350D8";
const LINK = "#2350D8";
const BODY = 10.5;
/** The path's one trust word (r2-20), beside its line. */
const PATH_WORD_COLUMN = 92;
const FATE_GUTTER = 12;
/** The trust word beside each point. */
const TRUST_COLUMN = 76;
/** A follow-up debate's path sits one step in per level, up to four steps: a deep tree keeps room for its words. */
const LEVEL_INDENT = 14;
const LEVEL_INDENT_STEPS = 4;
const NEVER_BREAK_BETWEEN_RUNS = 10000;
/** The "*" column: one width on every line, so the amounts end on one edge whether or not a line is marked. */
const RESULT_MARK_COLUMN = 8;
const WARN = "#C2410C";

const styles = StyleSheet.create({
  page: { paddingTop: 58, paddingBottom: 74, paddingHorizontal: 62, fontFamily: REPORT_FONT_FAMILIES.text, fontSize: BODY, color: INK },
  notice: { marginBottom: 18, paddingVertical: 7, paddingHorizontal: 11, borderWidth: 1, borderColor: LINE, borderRadius: 6 },
  noticeText: { fontSize: 8.5, lineHeight: 1.5, color: MUTED },
  eyebrow: { fontWeight: 700, fontSize: 8, letterSpacing: 1.6, color: ACCENT, marginBottom: 12 },
  question: { fontWeight: 700, fontSize: 21, lineHeight: 1.28, color: STRONG, marginBottom: 12 },
  meta: { fontSize: 9, lineHeight: 1.45, color: MUTED, marginBottom: 2 },
  headingBox: { marginTop: 24, marginBottom: 10, paddingBottom: 6, borderBottomWidth: 1, borderBottomColor: LINE },
  heading: { fontFamily: REPORT_FONT_FAMILIES.display, fontWeight: 700, fontSize: 16, color: STRONG },
  lead: { fontWeight: 700, fontSize: 13, lineHeight: 1.4, color: STRONG, marginBottom: 8 },
  paragraph: { fontSize: BODY, lineHeight: 1.6, marginBottom: 9 },
  note: { fontSize: 9, lineHeight: 1.5, color: MUTED, marginBottom: 9 },
  pathRow: { flexDirection: "row", marginTop: 3, marginBottom: 2 },
  pathWord: { width: PATH_WORD_COLUMN, paddingRight: FATE_GUTTER, paddingTop: 2.5, fontWeight: 700, fontSize: 8, lineHeight: 1.35, letterSpacing: 0.6, color: MUTED },
  pathBody: { flex: 1 },
  pathLine: { fontSize: BODY, lineHeight: 1.5 },
  pathSummary: { marginTop: 2, fontSize: 9.5, lineHeight: 1.5, color: TEXT_2 },
  digBox: { marginTop: 6, marginBottom: 6, paddingLeft: 8, borderLeftWidth: 1, borderLeftColor: LINE },
  digLabel: { fontWeight: 700, fontSize: 8, lineHeight: 1.35, letterSpacing: 0.6, color: MUTED, marginBottom: 2 },
  digText: { fontSize: 9.5, lineHeight: 1.5, color: TEXT_2, marginBottom: 3 },
  pointRow: { flexDirection: "row", marginBottom: 5 },
  pointWord: { width: TRUST_COLUMN, paddingRight: FATE_GUTTER, paddingTop: 1.5, fontWeight: 700, fontSize: 7.5, lineHeight: 1.3, letterSpacing: 0.4, color: MUTED },
  pointSide: { width: TRUST_COLUMN, paddingRight: FATE_GUTTER, fontSize: 7.5, lineHeight: 1.3, color: MUTED },
  pointText: { flex: 1, fontSize: 9.5, lineHeight: 1.45 },
  listRow: { flexDirection: "row", marginBottom: 6 },
  listMark: { width: 14, fontSize: BODY, lineHeight: 1.55, color: ACCENT },
  listText: { flex: 1, fontSize: BODY, lineHeight: 1.55 },
  source: { marginBottom: 11 },
  sourceSite: { fontWeight: 700, fontSize: 9.5, lineHeight: 1.4, color: STRONG },
  sourceTitle: { fontSize: 9.5, lineHeight: 1.45 },
  sourceNote: { marginTop: 2, fontSize: 9.5, lineHeight: 1.5, color: TEXT_2 },
  sourceQuote: { marginTop: 2, fontSize: 9.5, lineHeight: 1.5, fontStyle: "italic", color: TEXT_2 },
  sourceLinkLine: { marginTop: 2, fontSize: 8.5, lineHeight: 1.4 },
  sourceLink: { color: LINK, textDecoration: "underline" },
  resultWarn: { marginTop: 18, paddingVertical: 7, paddingHorizontal: 11, borderWidth: 1, borderColor: LINE, borderLeftWidth: 3, borderLeftColor: WARN, borderRadius: 6 },
  resultWarnText: { fontWeight: 700, fontSize: 9.5, lineHeight: 1.5, color: INK },
  resultLabel: { fontSize: 9, lineHeight: 1.5, color: MUTED, marginBottom: 6 },
  resultPart: { fontWeight: 700, fontSize: 11, lineHeight: 1.4, color: STRONG, marginTop: 8, marginBottom: 3 },
  resultLine: { flexDirection: "row", alignItems: "flex-end", paddingVertical: 1.5 },
  resultRow: { borderBottomWidth: 0.5, borderBottomColor: LINE, borderBottomStyle: "dotted" },
  resultName: { flex: 1, fontSize: BODY, lineHeight: 1.5 },
  resultAmount: { maxWidth: "60%", paddingLeft: 12, fontSize: BODY, lineHeight: 1.5 },
  resultLead: { paddingLeft: 4, fontSize: BODY, lineHeight: 1.5 },
  resultAmountBox: { maxWidth: "60%", paddingLeft: 12 },
  resultAmountRest: { flexShrink: 1, fontSize: BODY, lineHeight: 1.5 },
  resultTitle: { fontWeight: 700, fontSize: 16, lineHeight: 1.3, color: STRONG, marginTop: 14, marginBottom: 4 },
  resultAsked: { fontSize: BODY, lineHeight: 1.5, color: TEXT_2, marginTop: 18 },
  resultStates: { fontSize: 8.5, lineHeight: 1.4, color: MUTED, marginBottom: 2 },
  resultChoice: { fontWeight: 700, fontSize: BODY, lineHeight: 1.5 },
  resultMark: { width: RESULT_MARK_COLUMN, paddingLeft: 2, fontSize: BODY, lineHeight: 1.5 },
  resultListTitle: { fontWeight: 700, fontSize: 9.5, lineHeight: 1.4, color: TEXT_2, marginTop: 10, marginBottom: 3 },
  resultText: { fontSize: BODY, lineHeight: 1.55, marginBottom: 6 },
  footerLeft: { position: "absolute", bottom: 32, left: 62, fontSize: 8, color: MUTED },
  footerRight: { position: "absolute", bottom: 32, right: 62, fontSize: 8, color: MUTED }
});

type Style = Styles[string];
type TextStyle = Style | Style[];

type Look = Readonly<{
  model: InvestigationReportPdfModel;
  layout: ReportLayout;
  page: Style;
  heading: Style;
  tracked: Style;
  text: Style;
  row: Style;
  fate: Style;
  /** The dig's rule and its inset run from the reading side. */
  digBox: Style;
  /** The warning's edge and the amounts sit on the side a line starts and ends on. */
  resultWarn: Style;
  resultAmount: Style;
  resultMark: Style;
}>;

function lookOf(model: InvestigationReportPdfModel): Look {
  const layout = reportLayout(model.language, reportPrintedText(model));
  const rtl = layout.direction === "rtl";
  return {
    model,
    layout,
    page: rtl ? { fontFamily: [...layout.faces.body], textAlign: layout.textAlign } : { fontFamily: [...layout.faces.body] },
    heading: { fontFamily: [...layout.faces.heading], fontWeight: layout.faces.headingWeight },
    tracked: layout.trackedCapitals ? {} : { letterSpacing: 0 },
    text: rtl ? { direction: "rtl" } : {},
    row: layout.markerSide === "right" ? { flexDirection: "row-reverse" } : {},
    fate: layout.markerSide === "right" ? { paddingRight: 0, paddingLeft: FATE_GUTTER } : {},
    digBox: layout.markerSide === "right" ? { paddingLeft: 0, paddingRight: 8, borderLeftWidth: 0, borderRightWidth: 1, borderRightColor: LINE } : {},
    resultWarn: layout.markerSide === "right" ? { borderLeftWidth: 1, borderLeftColor: LINE, borderRightWidth: 3, borderRightColor: WARN } : {},
    resultAmount: layout.markerSide === "right" ? { paddingLeft: 0, paddingRight: 12, textAlign: "left" } : { textAlign: "right" },
    resultMark: layout.markerSide === "right" ? { paddingLeft: 0, paddingRight: 2 } : {}
  };
}

function Words({ look, style, text, fixed = false }: { look: Look; style: TextStyle; text: string; fixed?: boolean }): JSX.Element {
  return (
    <Text
      style={[...(Array.isArray(style) ? style : [style]), look.text]}
      fixed={fixed}
      hyphenationPenalty={NEVER_BREAK_BETWEEN_RUNS}
      hyphenationCallback={reportLineBreaker(text)}
    >
      {text}
    </Text>
  );
}

function Heading({ look, title }: { look: Look; title: string }): JSX.Element {
  return (
    <View wrap={false} minPresenceAhead={60} style={styles.headingBox}>
      <Words look={look} style={[styles.heading, look.heading]} text={title} />
    </View>
  );
}

const capitals = (look: Look, text: string): string => text.toLocaleUpperCase(look.model.language);

/** A small label and the first words it names stay on one page, so a label never ends a page alone; the rest flows. */
function DigPart({ look, titles, items }: { look: Look; titles: readonly string[]; items: readonly string[] }): JSX.Element {
  return (
    <>
      <View wrap={false}>
        {titles.map((title, at) => <Words key={at} look={look} style={[styles.digLabel, look.tracked]} text={capitals(look, title)} />)}
        {items[0] === undefined ? null : <Words look={look} style={styles.digText} text={items[0]} />}
      </View>
      {items.slice(1).map((item, at) => <Words key={at} look={look} style={styles.digText} text={item} />)}
    </>
  );
}

/**
 * The step in (`inward`) is the block's own, never a box around it: react-pdf 4.9.0 moves a box to the next page when nothing of it fits
 * above the page's end, but one that is the only thing in another box it squeezes, whole, into what is left of the page.
 */
function Dig({ look, dig, inward }: { look: Look; dig: NonNullable<InvestigationReportPdfPath["dig"]>; inward: Style }): JSX.Element {
  // A dig on the person's own words alone has no pick to name: its label rides on the next part's.
  const leading = dig.picks.length === 0 ? [dig.title] : [];
  const view = dig.ownView === null ? null
    : { titles: [...leading, dig.ownView.title], items: [...dig.ownView.words, ...(dig.ownView.verdict === null ? [] : [dig.ownView.verdict])] };
  const changed = dig.changed === null ? null : { titles: [...(view === null ? leading : []), dig.changed.title], items: dig.changed.items };
  return (
    <View style={[styles.digBox, look.digBox, inward]}>
      {dig.picks.length === 0 ? null : <DigPart look={look} titles={[dig.title]} items={dig.picks} />}
      {view === null ? null : <DigPart look={look} titles={view.titles} items={view.items} />}
      {changed === null ? null : <DigPart look={look} titles={changed.titles} items={changed.items} />}
    </View>
  );
}

/** A point is its own row of the page's flow, under its path's text, so a long tree breaks between points, never in a wide gap. */
function Point({ look, point, inward }: { look: Look; point: InvestigationReportPdfPath["points"][number]; inward: Style }): JSX.Element {
  const words = point.marks === null ? point.text : `${point.text} ${point.marks}`;
  return (
    <View style={[styles.pointRow, look.row, inward]} minPresenceAhead={18}>
      <View style={{ width: TRUST_COLUMN }}>
        {point.trustWords === null ? null : <Words look={look} style={[styles.pointWord, look.tracked, look.fate]} text={capitals(look, point.trustWords)} />}
        {/* The grey mark is a sentence, not a word: set plain, so it breaks into short lines in the column. */}
        {point.markWords === undefined ? null : <Words look={look} style={[styles.pointSide, look.fate]} text={point.markWords} />}
        {point.sideWords === null ? null : <Words look={look} style={[styles.pointSide, look.fate]} text={point.sideWords} />}
      </View>
      <Words look={look} style={styles.pointText} text={words} />
    </View>
  );
}

function PathRow({ look, path }: { look: Look; path: InvestigationReportPdfPath }): JSX.Element {
  const indent = LEVEL_INDENT * Math.min(path.level, LEVEL_INDENT_STEPS);
  const rtl = look.layout.markerSide === "right";
  const inward = rtl ? { marginRight: indent } : { marginLeft: indent };
  // A point sits under its path's words, past the path's word column.
  const under = rtl ? { marginRight: indent + PATH_WORD_COLUMN } : { marginLeft: indent + PATH_WORD_COLUMN };
  return (
    <>
      {path.dig === null ? null : <Dig look={look} dig={path.dig} inward={inward} />}
      <View style={[styles.pathRow, look.row, inward]} minPresenceAhead={path.points.length === 0 ? 0 : 36}>
        {path.trustWords === null
          ? <View style={[styles.pathWord, look.fate]} />
          : <Words look={look} style={[styles.pathWord, look.tracked, look.fate]} text={capitals(look, path.trustWords)} />}
        <View style={styles.pathBody}>
          <Words look={look} style={styles.pathLine} text={path.line} />
          {path.summary === null ? null : <Words look={look} style={styles.pathSummary} text={path.summary} />}
        </View>
      </View>
      {path.points.map((point, at) => <Point key={at} look={look} point={point} inward={under} />)}
    </>
  );
}

function Source({ look, source }: { look: Look; source: NonNullable<InvestigationReportPdfModel["sources"]>["items"][number] }): JSX.Element {
  return (
    <View style={styles.source} minPresenceAhead={24}>
      <Words look={look} style={styles.sourceSite} text={`${source.number}. ${source.site}`} />
      {source.title === null ? null : <Words look={look} style={styles.sourceTitle} text={source.title} />}
      {source.note === null ? null : <Words look={look} style={styles.sourceNote} text={source.note} />}
      <Words look={look} style={styles.sourceQuote} text={`“${source.quote}”`} />
      {source.link === null ? null : (
        // An address reads left to right in any report.
        <Text style={[styles.sourceLinkLine, { direction: "ltr" }]} hyphenationPenalty={NEVER_BREAK_BETWEEN_RUNS} hyphenationCallback={reportLineBreaker(source.link)}>
          <Link src={source.link} style={styles.sourceLink}>{source.link}</Link>
        </Text>
      )}
    </View>
  );
}

/** An amount: one left-to-right piece in any report, so "500 g" never reads "g 500". */
function Amount({ style, text }: { style: TextStyle; text: string }): JSX.Element {
  return (
    <Text style={[...(Array.isArray(style) ? style : [style]), { direction: "ltr" }]} hyphenationPenalty={NEVER_BREAK_BETWEEN_RUNS} hyphenationCallback={reportLineBreaker(text)}>
      {text}
    </Text>
  );
}

type EndGameRow = InvestigationReportPdfEndGame["rows"][number];

function ResultLine({ look, line }: { look: Look; line: EndGameRow }): JSX.Element {
  // Only a right-to-left report needs the amount a plain line starts with apart: left to right, the line reads in order as it is.
  const rtl = look.layout.direction === "rtl";
  const lead = rtl && line.amount === null ? resultLeadOf(line.name, true) : null;
  // Final review C-I2: in a right-to-left report only a row amount's leading number is a left-to-right piece; a unit in the report's
  // script ("350 גרם") or words after the number read in the report's direction, so the amount never reads "grams 350". The number may
  // be a range, a time, a fraction or a decimal there ("20–25", "9:30", "½"): resultLeadOf's right-to-left rule, the page's own.
  const amountLead = rtl && line.amount !== null ? resultLeadOf(line.amount, true) : null;
  const amountRest = amountLead === null ? "" : amountLead.rest.trimStart();
  const row = (
    <View style={[styles.resultLine, look.row, line.amount === null ? {} : styles.resultRow]} wrap={false}>
      {lead === null ? null : <Amount style={styles.resultLead} text={lead.amount} />}
      <Words look={look} style={styles.resultName} text={lead === null ? line.name : lead.rest.trimStart()} />
      {line.amount === null ? null : amountLead === null || amountRest.length === 0
        ? <Amount style={[styles.resultAmount, look.resultAmount]} text={line.amount} />
        : (
          <View style={[styles.resultAmountBox, look.resultAmount, look.row]}>
            <Amount style={styles.resultLead} text={amountLead.amount} />
            <Words look={look} style={styles.resultAmountRest} text={amountRest} />
          </View>
        )}
      <View style={[styles.resultMark, look.resultMark]}>{line.star ? <Words look={look} style={{}} text="*" /> : null}</View>
    </View>
  );
  // The mark stays with the line it speaks of.
  return line.mark === null ? row : <View wrap={false}>{row}<Words look={look} style={styles.resultStates} text={line.mark} /></View>;
}

/** The warning on a subject that could harm, in its edged box. */
function Warning({ look, text }: { look: Look; text: string }): JSX.Element {
  return <View wrap={false} style={[styles.resultWarn, look.resultWarn]}><Words look={look} style={styles.resultWarnText} text={text} /></View>;
}

/** The rows, a heading kept on one page with the line under it. */
function Rows({ look, rows }: { look: Look; rows: readonly EndGameRow[] }): JSX.Element {
  const headed = (at: number): boolean => rows[at - 1]?.heading === true;
  return (
    <>
      {rows.map((row, at) => row.heading ? (
        <View key={at} wrap={false}>
          <Words look={look} style={styles.resultPart} text={row.name} />
          {rows[at + 1] === undefined || rows[at + 1]!.heading ? null : <ResultLine look={look} line={rows[at + 1]!} />}
        </View>
      ) : headed(at) ? null : <ResultLine key={at} look={look} line={row} />)}
    </>
  );
}

/** What was asked for, the warning, the line on one no AI could check, the title and what it builds on, the rows, then the site's lines on it; the corrected reasons last. */
function EndGame({ look, game }: { look: Look; game: InvestigationReportPdfEndGame }): JSX.Element {
  return (
    <>
      <View wrap={false}>
        {game.askedFor === null ? null : <Words look={look} style={styles.resultAsked} text={game.askedFor} />}
        {game.warning === null ? null : <Warning look={look} text={game.warning} />}
        {game.unchecked === undefined ? null : <Words look={look} style={[styles.note, { marginTop: 8 }]} text={game.unchecked} />}
        {game.sameCompany === undefined ? null : <Words look={look} style={[styles.note, { marginTop: 8 }]} text={game.sameCompany} />}
        {game.title === null ? <View style={{ marginTop: 14 }} /> : <Words look={look} style={[styles.resultTitle, look.heading]} text={game.title} />}
        {game.basis === null ? null : <Words look={look} style={styles.resultLabel} text={game.basis} />}
      </View>
      <Rows look={look} rows={game.rows} />
      {game.correctedNote === null ? null : <Words look={look} style={[styles.note, { marginTop: 8 }]} text={game.correctedNote} />}
      {game.amountsNote === null ? null : <Words look={look} style={[styles.note, { marginTop: 8 }]} text={game.amountsNote} />}
      {game.details.map((line, at) => <Words key={at} look={look} style={styles.paragraph} text={line} />)}
    </>
  );
}

/** Under it: what could still change it, why this version (with the report's own text at its end), what was set aside. */
function EndGameDetails({ look, game }: { look: Look; game: InvestigationReportPdfEndGame }): JSX.Element {
  const { couldChange, why, setAside } = game;
  return (
    <>
      {couldChange?.items.map((item, at) => (
        <View key={at} wrap={false}>
          {/* The heading never ends a page alone: it stays with its first item. */}
          {at > 0 ? null : <Heading look={look} title={couldChange.title} />}
          <View style={[styles.listRow, look.row]}>
            <Words look={look} style={styles.listMark} text="•" />
            <View style={{ flex: 1 }}>
              <Words look={look} style={{ fontSize: BODY, lineHeight: 1.55 }} text={item.text} />
              <Words look={look} style={styles.resultStates} text={item.mark} />
              {item.wouldChange === null ? null : <Words look={look} style={{ fontSize: BODY, lineHeight: 1.55 }} text={item.wouldChange} />}
            </View>
          </View>
        </View>
      ))}
      {why === null ? null : (
        <>
          <Heading look={look} title={why.title} />
          {why.reasons.map((reason, at) => <Words key={at} look={look} style={styles.paragraph} text={reason} />)}
          {why.choices.map((one, at) => (
            <Fragment key={at}>
              <View wrap={false} minPresenceAhead={18}><Words look={look} style={styles.resultChoice} text={one.choice} /></View>
              <Words look={look} style={styles.resultText} text={one.why} />
            </Fragment>
          ))}
          {why.checkingChanged === null ? null : (
            <>
              <View wrap={false} minPresenceAhead={18}><Words look={look} style={styles.resultListTitle} text={why.checkingChanged.title} /></View>
              <Words look={look} style={styles.resultText} text={why.checkingChanged.text} />
            </>
          )}
          {look.model.pointsTo.paragraphs.map((paragraph, at) => <Words key={at} look={look} style={styles.paragraph} text={paragraph} />)}
          {look.model.pointsTo.reservation === null ? null : <Words look={look} style={styles.note} text={look.model.pointsTo.reservation} />}
        </>
      )}
      {setAside?.items.map((item, at) => (
        <Fragment key={at}>
          <View wrap={false} minPresenceAhead={18}>
            {at > 0 ? null : <Heading look={look} title={setAside.title} />}
            <Words look={look} style={styles.resultChoice} text={item.what} />
          </View>
          <Words look={look} style={styles.resultText} text={item.why} />
        </Fragment>
      ))}
      {(setAside?.shortened ?? null) === null ? null : (
        <View wrap={false}>
          {setAside!.items.length > 0 ? null : <Heading look={look} title={setAside!.title} />}
          <Words look={look} style={[styles.note, { marginTop: 8 }]} text={setAside!.shortened!} />
        </View>
      )}
    </>
  );
}

function Paths({ look }: { look: Look }): JSX.Element | null {
  const { paths } = look.model;
  return paths === null ? null : (
    <>
      <Heading look={look} title={paths.title} />
      <Words look={look} style={styles.note} text={paths.intro} />
      {paths.items.map((path, at) => <PathRow key={at} look={look} path={path} />)}
    </>
  );
}

function Graphic({ look, at }: { look: Look; at: number }): JSX.Element | null {
  const graphic = look.model.graphics[at];
  return graphic === undefined ? null : (
    <ReportGraphicBlock graphic={graphic} locale={look.model.language} rtl={look.layout.direction === "rtl"}
      Words={({ style, text }) => <Words look={look} style={style} text={text} />} />
  );
}

function pageWords(model: InvestigationReportPdfModel, page: number, total: number): string {
  return model.footer.pageWords.replace("{page}", formatNumber(model.language, page)).replace("{total}", formatNumber(model.language, total));
}

export function InvestigationReportDocument({ model }: { model: InvestigationReportPdfModel }): JSX.Element {
  const look = lookOf(model);
  const pagesLeft = look.layout.pageNumberSide === "left";
  const game = model.endGame;
  // The thing asked for with all it was built from; one the team corrected is above the report as it always reads.
  const first = game !== null && game.why !== null;
  return (
    <Document
      title={model.documentTitle}
      author="Dialectical Engine"
      subject={model.metadataSubject}
      creator="Dialectical Engine"
      producer="Dialectical Engine"
      keywords={AI_GENERATED_KEYWORD}
      language={model.language}
      pdfVersion={REPORT_PDF_VERSION}
    >
      <Page size="A4" style={[styles.page, look.page]}>
        <View style={styles.notice}><Words look={look} style={styles.noticeText} text={model.notAdvice} /></View>
        <Words look={look} style={[styles.eyebrow, look.tracked]} text={capitals(look, model.eyebrow)} />
        <Words look={look} style={styles.question} text={model.question} />
        <Words look={look} style={styles.meta} text={model.versionLine} />
        <Words look={look} style={styles.meta} text={model.disclosure} />
        {model.webNote === null ? null : <Words look={look} style={styles.meta} text={model.webNote} />}
        {model.oneCompany === undefined ? null : <Words look={look} style={styles.meta} text={model.oneCompany} />}
        {model.shortened === null ? null : <Words look={look} style={styles.meta} text={model.shortened} />}
        {game === null ? null : <EndGame look={look} game={game} />}
        {first ? (
          <>
            {model.totals === null ? null : <Words look={look} style={styles.note} text={model.totals} />}
            <EndGameDetails look={look} game={game!} />
            <Paths look={look} />
          </>
        ) : null}
        {model.adviceLine === null ? null : <Warning look={look} text={model.adviceLine} />}
        {model.uncheckedLine === undefined ? null : <Words look={look} style={[styles.note, { marginTop: 8 }]} text={model.uncheckedLine} />}

        {/* Under the thing asked for, the story comes after the paths: its short answer and the graphics, the report's own text being above. */}
        {first && model.pointsTo.lead === null && model.graphics.length === 0 ? null : <Heading look={look} title={model.pointsTo.title} />}
        {model.pointsTo.lead === null ? null : <Words look={look} style={styles.lead} text={model.pointsTo.lead} />}
        {model.pointsTo.storyNotChecked === null ? null : <Words look={look} style={styles.note} text={model.pointsTo.storyNotChecked} />}
        <Graphic look={look} at={0} />
        {first || model.totals === null ? null : <Words look={look} style={styles.note} text={model.totals} />}
        {first ? null : model.pointsTo.paragraphs.map((paragraph, at) => <Words key={at} look={look} style={styles.paragraph} text={paragraph} />)}
        <Graphic look={look} at={1} />
        {first || model.pointsTo.reservation === null ? null : <Words look={look} style={styles.note} text={model.pointsTo.reservation} />}

        {model.wouldChange === null ? null : (
          <>
            <Heading look={look} title={model.wouldChange.title} />
            <Words look={look} style={styles.paragraph} text={model.wouldChange.text} />
          </>
        )}

        {first ? null : <Paths look={look} />}

        {model.howItWent === null ? null : (
          <>
            <Heading look={look} title={model.howItWent.title} />
            {model.howItWent.paragraphs.map((paragraph, at) => <Words key={at} look={look} style={styles.paragraph} text={paragraph} />)}
          </>
        )}

        {model.stillOpen === null ? null : (
          <>
            {/* The heading never ends a page alone: it stays with its first item. */}
            {model.stillOpen.items.map((item, at) => (
              <View key={at} wrap={at > 0}>
                {at > 0 ? null : <Heading look={look} title={model.stillOpen!.title} />}
                <View style={[styles.listRow, look.row]}>
                  <Words look={look} style={styles.listMark} text="•" />
                  <Words look={look} style={styles.listText} text={item} />
                </View>
              </View>
            ))}
          </>
        )}

        {model.sources === null ? null : (
          <Fragment>
            <Heading look={look} title={model.sources.title} />
            {model.sources.items.map((source, at) => <Source key={at} look={look} source={source} />)}
          </Fragment>
        )}

        <Words look={look} style={pagesLeft ? styles.footerRight : styles.footerLeft} fixed text={model.footer.text} />
        <Text
          style={[pagesLeft ? styles.footerLeft : styles.footerRight, look.text]}
          fixed
          hyphenationPenalty={NEVER_BREAK_BETWEEN_RUNS}
          render={({ pageNumber, totalPages }) => pageWords(model, pageNumber, totalPages)}
        />
      </Page>
    </Document>
  );
}
