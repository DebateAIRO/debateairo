import type { JSX, ReactNode } from "react";
import { Circle, Line, Path, Polyline, StyleSheet, Svg, View, type Styles } from "@react-pdf/renderer";
import type { ReportGraphic, ReportGraphicEntry } from "@debateai/contract";
import { formatNumber } from "../i18n/translate.js";

/**
 * One graphic of the final report (design 2026-12-17), drawn from the stored graphic and nothing else: the runner's code has already held
 * every word and figure in it to the answer. The marks are boxes and lines; every word is a report text set by the caller's `Words`, so it
 * gets the report's faces, direction and line-break rule. A row runs from the reading side. No meaning is carried by colour alone: each
 * figure is printed beside its mark, and a claim's tick, wave and cross differ in shape. The block never breaks across pages.
 */
type Style = Styles[string];
type GraphicWords = (props: { style: Style | Style[]; text: string }) => JSX.Element;
type Draw = Readonly<{ graphic: ReportGraphic; Words: GraphicWords; rtl: boolean; locale: string; row: Style }>;

const INK = "#121826";
const STRONG = "#0B101B";
const TEXT_2 = "#4A5468";
const MUTED = "#5E6779";
const LINE = "#D3D9E4";
const ACCENT = "#2350D8";
const TINT = "#EEF2FC";
/** The shares of a whole, dark to light; a white gap parts them and the list under the strip names each in the same order. */
const SHARES = ["#16307F", "#2350D8", "#6F8FE8", "#A9BCF2", "#D3DDF8"] as const;
/** The page's text width (A4, 62pt margins) less the block's border and padding. */
const PADDING = 14;
const WIDTH = 595.28 - 2 * 62 - 2 * PADDING - 2;
const LABEL = 140;
const VALUE = 84;

const styles = StyleSheet.create({
  block: { marginTop: 8, marginBottom: 14, padding: PADDING, borderWidth: 1, borderColor: LINE, borderRadius: 6 },
  title: { fontWeight: 700, fontSize: 12, lineHeight: 1.35, color: STRONG },
  measure: { marginTop: 3, fontSize: 8.5, lineHeight: 1.45, color: MUTED },
  body: { marginTop: 11 },
  result: { marginTop: 11, paddingTop: 9, borderTopWidth: 1, borderTopColor: LINE, fontWeight: 700, fontSize: 10, lineHeight: 1.45, color: STRONG },
  caution: { marginTop: 10, flexDirection: "row" },
  cautionText: { flex: 1, fontSize: 9, lineHeight: 1.5, color: TEXT_2 },
  row: { flexDirection: "row", alignItems: "center" },
  top: { flexDirection: "row", alignItems: "flex-start" },
  name: { fontWeight: 700, fontSize: 9.5, lineHeight: 1.4, color: INK },
  label: { fontSize: 9, lineHeight: 1.35, color: INK },
  text: { fontSize: 9.5, lineHeight: 1.45, color: TEXT_2 },
  small: { fontSize: 8, lineHeight: 1.3, color: MUTED },
  figure: { fontWeight: 700, fontSize: 9.5, lineHeight: 1.3, color: STRONG },
  head: { fontWeight: 700, fontSize: 9.5, lineHeight: 1.35, color: STRONG },
  badge: { width: 18, height: 18, borderRadius: 9, backgroundColor: ACCENT, alignItems: "center", justifyContent: "center" },
  badgeText: { fontWeight: 700, fontSize: 9, lineHeight: 1, color: "#FFFFFF" },
  box: { backgroundColor: TINT, borderRadius: 6, paddingVertical: 7, paddingHorizontal: 10 }
});

/** A margin or padding on the side a line starts or ends. */
const start = (rtl: boolean, size: number): Style => (rtl ? { marginRight: size } : { marginLeft: size });

function NameAndText({ entry, Words }: { entry: ReportGraphicEntry; Words: GraphicWords }): JSX.Element {
  return (
    <View>
      <Words style={styles.name} text={entry.name} />
      {entry.text === undefined ? null : <Words style={[styles.text, { marginTop: 1 }]} text={entry.text} />}
    </View>
  );
}

function KeyNumber({ graphic, Words, rtl, row }: Draw): JSX.Element {
  const entry = graphic.entries[0]!;
  const length = Array.from(entry.number!).length;
  const size = length <= 8 ? 34 : length <= 16 ? 24 : 17;
  return (
    <View style={[styles.row, row]}>
      <Words style={{ fontWeight: 700, fontSize: size, lineHeight: 1.15, color: ACCENT, maxWidth: WIDTH * 0.55 }} text={entry.number!} />
      <View style={[{ flex: 1 }, start(rtl, 16)]}><Words style={{ fontSize: 10.5, lineHeight: 1.45, color: INK }} text={entry.name} /></View>
    </View>
  );
}

/** One bar from zero with its figure beside its end; `of` is the figure a full bar stands for. */
function Bar({ value, of, text, color, Words, rtl, row, room }: { value: number; of: number; text: string; color: string; room: number } & Pick<Draw, "Words" | "rtl" | "row">): JSX.Element {
  return (
    <View style={[styles.row, row, { width: room }]}>
      <View style={{ width: Math.max(1.5, (value / of) * (room - VALUE)), height: 13, backgroundColor: color, borderRadius: 2 }} />
      <View style={[{ width: VALUE - 6 }, start(rtl, 6)]}><Words style={styles.figure} text={text} /></View>
    </View>
  );
}

function Bars(draw: Draw): JSX.Element {
  const { graphic, Words, rtl, row } = draw;
  const most = Math.max(...graphic.entries.map((entry) => entry.value!));
  return (
    <>
      {graphic.entries.map((entry, at) => (
        <View key={at} style={[styles.row, row, { marginTop: at === 0 ? 0 : 7 }]}>
          <View style={{ width: LABEL }}><Words style={styles.label} text={entry.name} /></View>
          <View style={start(rtl, 10)}><Bar {...draw} value={entry.value!} of={most} text={entry.number!} color={ACCENT} room={WIDTH - LABEL - 10} /></View>
        </View>
      ))}
    </>
  );
}

/** The next round figure at or above `value`: one digit and zeros. */
function roundUp(value: number): number {
  const power = 10 ** Math.floor(Math.log10(value));
  return Math.ceil(value / power) * power;
}

function Ranges({ graphic, Words, rtl, row, locale }: Draw): JSX.Element {
  const room = WIDTH - LABEL - 10 - VALUE;
  const most = Math.max(...graphic.entries.map((entry) => entry.value_to!));
  const percent = graphic.entries.every((entry) => /[%‰٪]/u.test(entry.number!));
  const end = percent && most > 50 && most <= 100 ? 100 : roundUp(most);
  const sign = percent ? "%" : "";
  return (
    <>
      {graphic.entries.map((entry, at) => {
        const from = (entry.value! / end) * room;
        const size = Math.max(2, ((entry.value_to! - entry.value!) / end) * room);
        return (
          <View key={at} style={[styles.row, row, { marginTop: at === 0 ? 0 : 7 }]}>
            <View style={{ width: LABEL }}><Words style={styles.label} text={entry.name} /></View>
            <View style={[{ width: room, height: 13, position: "relative", justifyContent: "center" }, start(rtl, 10)]}>
              <View style={{ height: 1, width: room, backgroundColor: LINE }} />
              <View style={[{ position: "absolute", top: 0, width: size, height: 13, backgroundColor: ACCENT, borderRadius: 2 }, rtl ? { right: from } : { left: from }]} />
            </View>
            <View style={[{ width: VALUE - 6 }, start(rtl, 6)]}><Words style={styles.figure} text={entry.number!} /></View>
          </View>
        );
      })}
      <View style={[{ flexDirection: rtl ? "row-reverse" : "row", justifyContent: "space-between", alignSelf: rtl ? "flex-end" : "flex-start", width: room, marginTop: 4 }, start(rtl, LABEL + 10)]}>
        <Words style={styles.small} text={`${formatNumber(locale, 0)}${sign}`} />
        <Words style={styles.small} text={`${formatNumber(locale, end)}${sign}`} />
      </View>
    </>
  );
}

function People({ graphic, Words, rtl, row }: Draw): JSX.Element {
  return (
    <>
      {graphic.entries.map((entry, at) => {
        const all = entry.value_to!;
        const perRow = all <= 12 ? all : 20;
        const size = all <= 12 ? 14 : 8;
        const gap = all <= 12 ? 5 : 3;
        const rows = Array.from({ length: Math.ceil(all / perRow) }, (_, line) => Array.from({ length: Math.min(perRow, all - line * perRow) }, (_dot, dot) => line * perRow + dot));
        return (
          <View key={at} style={[styles.row, row, { marginTop: at === 0 ? 0 : 12 }]}>
            <View style={{ width: perRow * (size + gap) }}>
              {rows.map((dots, line) => (
                <View key={line} style={[styles.row, row, { marginTop: line === 0 ? 0 : gap }]}>
                  {dots.map((dot) => (
                    <View key={dot} style={[{ width: size, height: size, borderRadius: size / 2, borderWidth: 1, borderColor: dot < entry.value! ? ACCENT : "#AEB8CB",
                      backgroundColor: dot < entry.value! ? ACCENT : "#FFFFFF" }, rtl ? { marginLeft: gap } : { marginRight: gap }]} />
                  ))}
                </View>
              ))}
            </View>
            <View style={[{ flex: 1 }, start(rtl, 14)]}>
              <Words style={{ fontWeight: 700, fontSize: 17, lineHeight: 1.25, color: ACCENT }} text={entry.number!} />
              <Words style={styles.label} text={entry.name} />
            </View>
          </View>
        );
      })}
    </>
  );
}

function Parts({ graphic, Words, rtl, row }: Draw): JSX.Element {
  const whole = graphic.entries.reduce((sum, entry) => sum + entry.value!, 0);
  const room = WIDTH - 2 * (graphic.entries.length - 1);
  return (
    <>
      <View style={[styles.row, row]}>
        {graphic.entries.map((entry, at) => (
          <View key={at} style={[{ width: (entry.value! / whole) * room, height: 24, backgroundColor: SHARES[at]! }, at === 0 ? {} : start(rtl, 2)]} />
        ))}
      </View>
      {graphic.entries.map((entry, at) => (
        <View key={at} style={[styles.row, row, { marginTop: at === 0 ? 9 : 4 }]}>
          <View style={{ width: 10, height: 10, borderRadius: 2, backgroundColor: SHARES[at]! }} />
          <View style={[{ width: 62 }, start(rtl, 7)]}><Words style={styles.figure} text={entry.number!} /></View>
          <View style={{ flex: 1 }}><Words style={styles.label} text={entry.name} /></View>
        </View>
      ))}
    </>
  );
}

function Trend({ graphic, Words, rtl }: Draw): JSX.Element {
  const entries = graphic.entries;
  const cell = WIDTH / entries.length;
  const height = 92;
  const most = Math.max(...entries.map((entry) => entry.value!));
  // The line stands on zero, so a small change never looks like a large one. Dates that are plain years stand apart as the years do.
  const years = entries.map((entry) => /^[12]\d{3}$/u.test(entry.name) ? Number(entry.name) : NaN);
  const even = years.some((year, at) => Number.isNaN(year) || (at > 0 && year <= years[at - 1]!));
  const span = WIDTH - cell;
  const places = entries.map((_, at) => even ? at / (entries.length - 1) : (years[at]! - years[0]!) / (years.at(-1)! - years[0]!));
  // Years too close to stand apart would print over one another: they are set evenly.
  const crowded = places.some((place, at) => at > 0 && (place - places[at - 1]!) * span < 34);
  const x = (at: number): number => {
    const along = cell / 2 + (crowded ? at / (entries.length - 1) : places[at]!) * span;
    return rtl ? WIDTH - along : along;
  };
  const y = (value: number): number => height - (value / most) * (height - 22);
  const label = Math.min(cell, 90);
  // A figure stands over its point, and under it where the line turns up on both sides, so the line never runs through it.
  const under = (at: number): boolean => at > 0 && at < entries.length - 1 && entries[at]!.value! < entries[at - 1]!.value! && entries[at]!.value! < entries[at + 1]!.value!
    && height - y(entries[at]!.value!) > 20;
  return (
    <View style={{ width: WIDTH, height: height + 17, position: "relative" }}>
      <Svg width={WIDTH} height={height + 4} style={{ position: "absolute", top: 0, left: 0 }}>
        <Line x1={0} y1={height} x2={WIDTH} y2={height} stroke={LINE} strokeWidth={1} />
        <Polyline points={entries.map((entry, at) => `${x(at)},${y(entry.value!)}`).join(" ")} stroke={ACCENT} strokeWidth={2} fill="none" />
        {entries.map((entry, at) => <Circle key={at} cx={x(at)} cy={y(entry.value!)} r={3.5} fill={ACCENT} stroke="#FFFFFF" strokeWidth={1.2} />)}
      </Svg>
      {entries.map((entry, at) => (
        <View key={at} style={{ position: "absolute", top: y(entry.value!) + (under(at) ? 6 : -18), left: x(at) - label / 2, width: label }}>
          <Words style={[styles.figure, { textAlign: "center" }]} text={entry.number!} />
        </View>
      ))}
      {entries.map((entry, at) => (
        <View key={`date-${at}`} style={{ position: "absolute", top: height + 5, left: x(at) - label / 2, width: label }}>
          <Words style={[styles.small, { textAlign: "center" }]} text={entry.name} />
        </View>
      ))}
    </View>
  );
}

function Change(draw: Draw): JSX.Element {
  const { graphic, Words, rtl, row } = draw;
  return (
    <>
      {graphic.entries.map((entry, at) => {
        const most = Math.max(entry.value!, entry.value_to!);
        return (
          <View key={at} style={{ marginTop: at === 0 ? 0 : 11 }}>
            <Words style={styles.name} text={entry.name} />
            {([[entry.value!, entry.number!, "#97A3B9"], [entry.value_to!, entry.number_to!, ACCENT]] as const).map(([value, text, color], moment) => (
              <View key={moment} style={[styles.row, row, { marginTop: 4 }]}>
                <View style={{ width: 96 }}><Words style={styles.small} text={graphic.heads![moment]!} /></View>
                <View style={start(rtl, 8)}><Bar {...draw} value={value} of={most} text={text} color={color} room={WIDTH - 104} /></View>
              </View>
            ))}
          </View>
        );
      })}
    </>
  );
}

function Options({ graphic, Words, row }: Draw): JSX.Element {
  const heads = graphic.heads!;
  const first = 104;
  const each = (WIDTH - first) / heads.length;
  const line = (cells: readonly string[], at: number): JSX.Element => (
    <View key={at} style={[{ flexDirection: "row", borderTopWidth: at < 1 ? 0 : 1, borderTopColor: LINE }, row, at < 0 ? { backgroundColor: TINT } : {}]}>
      {cells.map((cell, place) => (
        <View key={place} style={{ width: place === 0 ? first : each, paddingVertical: 6, paddingHorizontal: 7 }}>
          {cell === "" ? null : <Words style={at < 0 ? styles.head : place === 0 ? styles.name : [styles.text, { fontSize: 9, color: INK }]} text={cell} />}
        </View>
      ))}
    </View>
  );
  return <>{line(["", ...heads], -1)}{graphic.entries.map((entry, at) => line([entry.name, ...entry.cells!.map((cell) => cell ?? "–")], at))}</>;
}

/** The steps' and the ranking's rows: a number, then the words; the steps' numbers are joined by a line, since they follow one another. */
function Numbered({ graphic, Words, rtl, row, locale }: Draw): JSX.Element {
  const joined = graphic.kind === "steps";
  return (
    <>
      {graphic.entries.map((entry, at) => (
        <View key={at} style={[{ flexDirection: "row" }, row]}>
          <View style={{ width: 18, alignItems: "center" }}>
            <View style={styles.badge}><Words style={styles.badgeText} text={formatNumber(locale, at + 1)} /></View>
            {joined && at < graphic.entries.length - 1 ? <View style={{ flex: 1, width: 1.5, backgroundColor: LINE }} /> : null}
          </View>
          <View style={[{ flex: 1, paddingTop: 2, paddingBottom: at < graphic.entries.length - 1 ? 9 : 0 }, start(rtl, 10)]}><NameAndText entry={entry} Words={Words} /></View>
        </View>
      ))}
    </>
  );
}

function Checklist({ graphic, Words, rtl, row }: Draw): JSX.Element {
  return (
    <>
      {graphic.entries.map((entry, at) => (
        <View key={at} style={[styles.top, row, { marginTop: at === 0 ? 0 : 8 }]}>
          <View style={{ width: 11, height: 11, marginTop: 1.5, borderWidth: 1.2, borderColor: ACCENT, borderRadius: 2 }} />
          <View style={[{ flex: 1 }, start(rtl, 10)]}><NameAndText entry={entry} Words={Words} /></View>
        </View>
      ))}
    </>
  );
}

function Timeline({ graphic, Words, rtl, row }: Draw): JSX.Element {
  return (
    <>
      {graphic.entries.map((entry, at) => (
        <View key={at} style={[{ flexDirection: "row" }, row]}>
          <View style={{ width: 104 }}><Words style={[styles.name, { color: ACCENT }]} text={entry.name} /></View>
          <View style={[{ width: 10, alignItems: "center" }, start(rtl, 6)]}>
            <View style={{ width: 9, height: 9, marginTop: 2.5, borderRadius: 4.5, backgroundColor: ACCENT }} />
            {at < graphic.entries.length - 1 ? <View style={{ flex: 1, width: 1.5, backgroundColor: LINE }} /> : null}
          </View>
          <View style={[{ flex: 1, paddingBottom: at < graphic.entries.length - 1 ? 10 : 0 }, start(rtl, 10)]}>
            {entry.text === undefined ? null : <Words style={[styles.text, { color: INK }]} text={entry.text} />}
          </View>
        </View>
      ))}
    </>
  );
}

/** Two columns side by side: for and against, known and not known, under way and open (the last two's second column has hollow marks). */
function Columns({ graphic, Words, rtl, row }: Draw): JSX.Element {
  const hollow = graphic.kind !== "two_sides";
  return (
    <View style={[{ flexDirection: "row" }, row]}>
      {graphic.heads!.map((head, column) => (
        <View key={column} style={[{ width: (WIDTH - 18) / 2 }, column === 0 ? {} : start(rtl, 18)]}>
          <View style={[styles.box, { paddingVertical: 5, marginBottom: 7 }]}><Words style={styles.head} text={head} /></View>
          {graphic.entries.filter((entry) => entry.side === column + 1).map((entry, at) => (
            <View key={at} style={[styles.top, row, { marginTop: at === 0 ? 0 : 7, paddingHorizontal: 4 }]}>
              <View style={{ width: 7, height: 7, marginTop: 3.5, borderRadius: 3.5, borderWidth: 1.2, borderColor: ACCENT, backgroundColor: hollow && column === 1 ? "#FFFFFF" : ACCENT }} />
              <View style={[{ flex: 1 }, start(rtl, 8)]}><NameAndText entry={entry} Words={Words} /></View>
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

/** An arrow the way the page is read, or down. */
function Arrow({ rtl, down = false }: { rtl: boolean; down?: boolean }): JSX.Element {
  const path = down ? "M7 1 L7 12 M3 8 L7 12 L11 8" : rtl ? "M13 7 L2 7 M6 3 L2 7 L6 11" : "M1 7 L12 7 M8 3 L12 7 L8 11";
  return <Svg width={14} height={14}><Path d={path} stroke={ACCENT} strokeWidth={1.5} fill="none" /></Svg>;
}

function Fork({ graphic, Words, rtl, row }: Draw): JSX.Element {
  return (
    <>
      {graphic.entries.map((entry, at) => (
        <View key={at} style={[styles.row, row, { marginTop: at === 0 ? 0 : 8 }]}>
          <View style={[styles.box, { width: 168 }]}><Words style={styles.name} text={entry.name} /></View>
          <View style={[{ width: 14 }, start(rtl, 9)]}><Arrow rtl={rtl} /></View>
          <View style={[{ flex: 1 }, start(rtl, 9)]}><Words style={[styles.text, { color: INK }]} text={entry.text ?? ""} /></View>
        </View>
      ))}
    </>
  );
}

const CLAIM_MARKS = { 1: "M4 9.4 L7.6 13 L14 5.6", 2: "M3.6 10.4 C5.4 6.6 7.4 6.6 9 9 C10.6 11.4 12.6 11.4 14.4 7.6", 3: "M5.2 5.2 L12.8 12.8 M12.8 5.2 L5.2 12.8" } as const;
function Claims({ graphic, Words, rtl, row }: Draw): JSX.Element {
  return (
    <>
      {graphic.entries.map((entry, at) => (
        <View key={at} style={[styles.top, row, { marginTop: at === 0 ? 0 : 9 }]}>
          <Svg width={18} height={18}>
            <Circle cx={9} cy={9} r={8.2} fill={entry.side === 1 ? ACCENT : "#FFFFFF"} stroke={entry.side === 3 ? INK : ACCENT} strokeWidth={1.2} />
            <Path d={CLAIM_MARKS[entry.side!]} stroke={entry.side === 1 ? "#FFFFFF" : entry.side === 3 ? INK : ACCENT} strokeWidth={1.7} fill="none" />
          </Svg>
          <View style={[{ flex: 1, paddingTop: 1 }, start(rtl, 10)]}><NameAndText entry={entry} Words={Words} /></View>
        </View>
      ))}
    </>
  );
}

/** Several causes, joined by a bracket, that lead to one finding: the graphic's result stands in the last box instead of under it. */
function Causes({ graphic, Words, rtl, row }: Draw): JSX.Element {
  const edge: Style = rtl ? { borderLeftWidth: 1.5, borderLeftColor: ACCENT } : { borderRightWidth: 1.5, borderRightColor: ACCENT };
  return (
    <View style={[styles.row, row]}>
      <View style={[{ width: WIDTH * 0.58, paddingVertical: 2 }, rtl ? { paddingLeft: 12 } : { paddingRight: 12 }, edge]}>
        {graphic.entries.map((entry, at) => <View key={at} style={{ marginTop: at === 0 ? 0 : 8 }}><NameAndText entry={entry} Words={Words} /></View>)}
      </View>
      <View style={[{ width: 14 }, start(rtl, 6)]}><Arrow rtl={rtl} /></View>
      <View style={[styles.box, { flex: 1 }, start(rtl, 8)]}><Words style={[styles.name, { fontSize: 10 }]} text={graphic.result!} /></View>
    </View>
  );
}

function Chain({ graphic, Words, rtl }: Draw): JSX.Element {
  return (
    <>
      {graphic.entries.map((entry, at) => (
        <View key={at}>
          {at === 0 ? null : <View style={[{ marginVertical: 3 }, rtl ? { alignItems: "flex-end", marginRight: 12 } : { marginLeft: 12 }]}><Arrow rtl={rtl} down /></View>}
          <View style={styles.box}><NameAndText entry={entry} Words={Words} /></View>
        </View>
      ))}
    </>
  );
}

const DRAWN: Readonly<Record<ReportGraphic["kind"], (draw: Draw) => ReactNode>> = Object.freeze({
  key_number: KeyNumber, bars: Bars, range: Ranges, people: People, parts: Parts, trend: Trend, change: Change, options: Options, ranking: Numbered,
  two_sides: Columns, fork: Fork, steps: Numbered, checklist: Checklist, timeline: Timeline, known: Columns, claims: Claims, causes: Causes,
  chain: Chain, outlook: Columns
});

export function ReportGraphicBlock({ graphic, locale, rtl, Words }: { graphic: ReportGraphic; locale: string; rtl: boolean; Words: GraphicWords }): JSX.Element {
  const row: Style = rtl ? { flexDirection: "row-reverse" } : {};
  const Drawn = DRAWN[graphic.kind];
  return (
    <View style={styles.block} wrap={false}>
      <Words style={styles.title} text={graphic.title} />
      {graphic.measure === undefined ? null : <Words style={styles.measure} text={graphic.measure} />}
      <View style={styles.body}>{Drawn({ graphic, Words, rtl, locale, row })}</View>
      {graphic.result === undefined || graphic.kind === "causes" ? null : <Words style={styles.result} text={graphic.result} />}
      {graphic.caution === undefined ? null : (
        <View style={[styles.caution, row]}>
          <Svg width={13} height={13} style={{ marginTop: 0.5 }}>
            <Circle cx={6.5} cy={6.5} r={5.9} stroke={INK} strokeWidth={1} fill="none" />
            <Path d="M6.5 3.2 L6.5 7.4 M6.5 9 L6.5 10" stroke={INK} strokeWidth={1.4} fill="none" />
          </Svg>
          <View style={[{ flex: 1 }, start(rtl, 8)]}><Words style={styles.cautionText} text={graphic.caution} /></View>
        </View>
      )}
    </View>
  );
}
