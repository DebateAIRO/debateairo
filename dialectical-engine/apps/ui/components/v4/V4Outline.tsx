"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { t } from "@/lib/i18n/translate";
import { digGround } from "@/lib/v4/mapLooks";
import { CardGo, I, cx } from "@/components/ui/kit";
import { Fold } from "@/components/ui/live";
import { DigResultWord } from "./V4DigGaveBack";
import { useMapKeys } from "@/lib/v4/useMapKeys";
import type { DigView, V4OpenQuestion, V4Selection } from "@/lib/v4/types";
import {
  DigCardWords,
  digSprouts,
  digsUnder,
  firstCardQuestion,
  HoldsSeal,
  lineParts,
  LevelWords,
  m4Ground,
  MapLegendItems,
  MoreToExploreRow,
  NewDot,
  OpenWord,
  openNote,
  pathExtras,
  pathMarks,
  pathTitle,
  PickBox,
  PickReasonRow,
  resolveSelection,
  ResultTag,
  selectionIdOf,
  shortText,
  subParentOf,
  SubPathCard,
  textLangOf,
  TitleText,
  TrustWordTag,
  undugOpen,
  V4PathCard,
  viaKeyboard,
  type MapPiecesProps,
  type V4SubPath
} from "./V4MapTree";
import { useDigSeeds, V4DigSeedLeaves } from "./V4DigSeed";
import { pickReasonPlaces, PickRoom, type PickGroup, type PickReasonPlace } from "./V4DigSuggest";
import { V4RewriteCardNote } from "./V4PathRewrite";
import { V4TrustBar } from "./V4TrustBar";
import { wordsOfMap } from "@/lib/v4/trust";

/*
 * V4 initial (2026-10-28): the phone map (D7) as an indented list: the question, then its own open questions, then
 * each path with its open questions and digs. Every open question has its pick box (the outline doubles as the tray).
 * Tapping a row calls onSelect; the page then shows that question in the panel. W4-6: a rewritten path's row carries its
 * new text and one line about its rewrite, as the tree's card does; the panel shows the rest.
 * V4 screen review (3 Nov): the same looks as the tree (journey-f2: open ground hatched with "Open", a dig at work with a
 * slow pulse, the paths a dig opened dashed "New", the rest solid with its bar), each path's one trust word and its result
 * tag (r2-20 A, journey-f11), no counts (map-f28). map-f10: the real tree promised for screen readers: one keyboard stop
 * moved with the arrow keys, every row says its level, a path folds (Right and Left, or its own fold button beside it,
 * which alone says whether it is open: the row itself opens the path in the panel), and "What the shades mean" is one
 * folded line at the top. map-d3 shows it beside the panel on tablets too.
 * V4 start step, Task 61: a chosen path's row is its one card in compact form (V4MapTree's V4PathCard), the same while the
 * AIs look into it (the title, the step line, the dots to its right) and once it is filled in; what the page adds under the
 * question (rootExtra) sits right under its row; "+ N more to explore" under the paths; a map with no path lists none.
 */

function OpenRow(props: Readonly<{ question: V4OpenQuestion; pieces: MapPiecesProps; selectedId: V4Selection; group: string; level: number }>) {
  const { question, pieces } = props;
  const id: V4Selection = `open:${question.id}`;
  const picked = pieces.picked.has(question.id);
  const selected = props.selectedId === id;
  // A point a dig left open is dug through its path (its panel offers that dig), so it has no pick box of its own.
  const pickable = pieces.readOnly !== true && question.stillOpen === undefined;
  // The tree's open-question card (12-map.js openCard), on the indented list.
  return (
    <li className={cx("m4OutRow m4OutOpen", m4Ground("OPEN"), selected && "m4OutSelected")}
      {...(question.stillOpen === undefined ? {} : { "data-still-open": "" })}>
      <div className={cx("card tight dash mp-open mp-cb", (selected || picked) && "on")}>
        <button
          type="button"
          className="mp-cbMain m4OutMain"
          data-rove=""
          data-row={`${id}@${props.group}`}
          data-parent={props.group}
          aria-current={selected ? "true" : undefined}
          onClick={(event) => pieces.onSelect(id, viaKeyboard(event))}
        >
          <span className="sm mut m4MapNote"><span data-pick-note="">{openNote(question, picked, pieces.catalog)}</span></span>
          {question.star ? (
            <span className="sm b m4MapStarWords"><span className="mp-star m4MapStar" aria-hidden="true">★</span> {t(pieces.catalog, "v4.map.starHint")}</span>
          ) : null}
          <span className="mp-oq m4OutTitle"><span data-ai-generated="true" {...textLangOf(pieces.textLang)}>{shortText(question.text)}</span></span>
          {/* As on the tree's open card: the pick box's room shares the last line, or takes one of its own when both do
              not fit, so the box laid over it never covers the words. */}
          <span className="row between g8 mp-openFoot">
            <span className="row g8">
              <span className="sm b"><OpenWord catalog={pieces.catalog} /></span>
              {selected ? <span className="sm b m4OutHere">{t(pieces.catalog, "v4.outline.here")}</span> : null}
              {pieces.changed.has(id) ? <NewDot catalog={pieces.catalog} /> : null}
            </span>
            {pickable ? <PickRoom catalog={pieces.catalog} /> : null}
          </span>
          <LevelWords level={props.level} catalog={pieces.catalog} />
        </button>
        {/* public-d1 A: the read-only map of a public debate has no pick boxes (MapPiecesProps.readOnly). */}
        {!pickable ? null : (
          <PickBox
            question={question}
            picked={picked}
            onTogglePick={pieces.onTogglePick}
            catalog={pieces.catalog}
            className="mp-cbPick m4OutPick"
            {...(pieces.choice === undefined ? {} : { choice: pieces.choice })}
          />
        )}
      </div>
    </li>
  );
}

function DigRow(props: Readonly<{ dig: DigView; pieces: MapPiecesProps; selectedId: V4Selection; group: string; level: number }>) {
  const { dig, pieces } = props;
  const id: V4Selection = `dig:${dig.link.childRunId}`;
  const selected = props.selectedId === id;
  const ground = digGround(dig);
  const row = `${id}@${props.group}`;
  const sprouts = digSprouts(dig);
  const fresh = pieces.changed.has(id) || pieces.changed.has(props.group);
  const [newWord, ...newRest] = lineParts(t(pieces.catalog, "v4.ground.new"));
  return (
    <li className={`m4OutRow m4OutDig${selected ? " m4OutSelected" : ""}`}>
      <button
        type="button"
        className={cx("card tight mp-dig m4OutMain", m4Ground(ground), selected && "on", pieces.reveal?.has(id) === true && "m4Reveal")}
        data-rove=""
        data-row={row}
        data-parent={props.group}
        aria-current={selected ? "true" : undefined}
        onClick={(event) => pieces.onSelect(id, viaKeyboard(event))}
      >
        <DigCardWords dig={dig} catalog={pieces.catalog} locale={pieces.locale} readOnly={pieces.readOnly === true} map={pieces.map} digs={pieces.digs} />
        {selected ? <span className="sm b m4OutHere">{t(pieces.catalog, "v4.outline.here")}</span> : null}
        {pieces.changed.has(id) ? <NewDot catalog={pieces.catalog} /> : null}
        <LevelWords level={props.level} catalog={pieces.catalog} />
      </button>
      {sprouts.length > 0 ? (
        <ul className="mp-outGroup m4OutGroup m4OutSprouts" data-group={row}>
          {sprouts.map((sprout) => (
            <li key={sprout.key} className="m4OutRow">
              <button
                type="button"
                className={cx("card tight mp-sprout m4OutMain m4MapSprout", fresh && "dash", m4Ground(fresh ? "NEW" : "SETTLED"))}
                data-rove=""
                data-row={`sprout:${dig.link.childRunId}:${sprout.key}`}
                data-parent={row}
                onClick={(event) => pieces.onSelect(id, viaKeyboard(event))}
              >
                {fresh ? (
                  <span className="row g8 m4GroundNewTag">
                    <span className="tag tell">{newWord}</span>
                    {newRest.length > 0 ? <span className="sm mut">{newRest.join(" ")}</span> : null}
                  </span>
                ) : null}
                <span className="sm b m4MapSproutTitle" data-ai-generated="true">{sprout.line}</span>
                <LevelWords level={props.level + 1} catalog={pieces.catalog} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function Children(props: Readonly<{
  open: readonly V4OpenQuestion[];
  digs: readonly DigView[];
  pieces: MapPiecesProps;
  selectedId: V4Selection;
  groupKey: string;
  /** The row these hang under ("root", or the path's selection id). */
  group: string;
  level: number;
  /** W3-4: the path's suggestions and "Dig here too" (null: none). */
  extra?: ReactNode;
  /** dig-f22: where this group's visible reason line goes (absent: it has none). */
  reason?: PickReasonPlace;
  /** A public page's map: the paths digs found under this path (absent or empty: none). */
  subs?: readonly V4SubPath[];
}>) {
  const extra = props.extra ?? null;
  const subs = props.subs ?? [];
  // A dig in its Undo window grows its seed in the outline too (the tablet's list, the phone's Map sheet).
  const seeds = useDigSeeds(props.pieces.map.runId, props.groupKey);
  if (props.open.length === 0 && props.digs.length === 0 && extra === null && seeds.length === 0 && subs.length === 0) return null;
  const reasonRow = (before: string): ReactNode => (props.reason?.before === before
    ? <PickReasonRow key={`reason/${props.groupKey}`} place={props.reason} pieces={props.pieces} className="m4OutRow m4OutReason" />
    : null);
  return (
    <ul className="mp-outGroup m4OutGroup m4OutLeaves" data-group={props.group}>
      {props.open.flatMap((question) => [
        reasonRow(question.id),
        <OpenRow
          key={`${props.groupKey}/${question.id}`}
          question={question}
          pieces={props.pieces}
          selectedId={props.selectedId}
          group={props.group}
          level={props.level}
        />
      ])}
      {props.digs.map((dig) => (
        <DigRow key={dig.link.childRunId} dig={dig} pieces={props.pieces} selectedId={props.selectedId} group={props.group} level={props.level} />
      ))}
      {subs.map((sub) => (
        <li key={`sub/${sub.id}`} className={cx("m4OutRow m4OutSub", props.selectedId === `sub:${sub.id}` && "m4OutSelected")}>
          <SubPathCard sub={sub} pieces={props.pieces} selectedId={props.selectedId} group={props.group} level={props.level} className="m4OutMain" />
        </li>
      ))}
      {extra === null ? null : reasonRow("suggestions")}
      {extra}
      <V4DigSeedLeaves runId={props.pieces.map.runId} groupKey={props.groupKey} catalog={props.pieces.catalog} />
    </ul>
  );
}

export function V4Outline(props: MapPiecesProps) {
  const { map, digs, catalog } = props;
  // A path a dig found (a public page's map) is selected by its own id.
  const selectedId = subParentOf(props) === null ? selectionIdOf(resolveSelection(map, digs, props.selected)) : props.selected;
  const rootSelected = selectedId === "root";
  /** map-f10: the paths folded with Left (or their fold button); every path starts open. */
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set());
  const treeRef = useRef<HTMLUListElement | null>(null);
  const setFold = (row: string, fold: boolean): boolean => {
    if (!row.startsWith("path:")) return false;
    const id = row.slice("path:".length);
    if (folded.has(id) === fold) return false;
    setFolded((before) => (fold ? new Set([...before, id]) : new Set([...before].filter((key) => key !== id))));
    return true;
  };
  const hintId = useId();
  const keys = useMapKeys(treeRef, { hint: hintId, onExpand: (row) => setFold(row, false), onCollapse: (row) => setFold(row, true) });
  // dig-f22: a visible line above the first box greyed for each reason, in the order the rows are drawn (a folded path
  // draws none of its boxes).
  const rootOpen = undugOpen(map.open, digs);
  const reasons = pickReasonPlaces([
    { key: "root", path: null, open: rootOpen, suggestions: false },
    ...map.paths.map((path): PickGroup => (folded.has(path.id)
      ? { key: path.id, path, open: [], suggestions: false }
      : { key: path.id, path, open: undugOpen(path.open, digs), suggestions: pathExtras(path, props, "outline") !== null }))
  ], props.picked, props.choice);
  const reasonOf = (key: string) => {
    const place = reasons.get(key);
    return place === undefined ? {} : { reason: place };
  };
  // A one-company debate's map: only the shades it shows (lib/v4/trust.ts). Any other debate: null, every shade as always.
  const shownShades = map.oneCompany === true ? wordsOfMap(map) : null;
  return (
    <nav className="stack g12 mp-out m4Out" aria-label={t(catalog, "v4.outline.label")}>
      {/* The design's legend words (12-map.js), folded under "What the shades mean" (an inline fold, .mp-inl). A one-company page that shows no
          trust word and no grey mark has nothing to explain: no fold at all. */}
      {shownShades !== null && shownShades.size === 0 && map.sameCompanyAgreed === undefined ? null : (
      <div className="mp-inl sm m4OutShades">
        <Fold head={t(catalog, "v4.outline.shades")}>
          <div className="mp-inB">
            <ul className="key mp-keyList m4MapLegend m4OutLegend">
              <MapLegendItems catalog={catalog} grey={map.sameCompanyAgreed} {...(shownShades === null ? {} : { only: shownShades })} />
            </ul>
          </div>
        </Fold>
      </div>
      )}
      {/* V4B-M1 (keyboard audit 2026-11-12): the outline's keys, shown while a row has the keyboard's ring (app/design/screens/12-map.css).
          Above the tree, so it is in view when focus enters at the top of a long outline. A read-only outline (a public
          debate) has no pick boxes: its line names only the keys that move. */}
      <p id={hintId} className="sm mut m4MapKeysHint">{t(catalog, props.readOnly === true ? "v4.map.keysHintReadOnly" : "v4.map.keysHint")}</p>
      <ul className="mp-outTree m4OutTree" ref={treeRef} onKeyDown={keys.onKeyDown} onFocus={keys.onFocus}>
        <li className="m4OutRow">
          <button
            type="button"
            className={cx("card tight mp-root m4OutRoot", rootSelected && "on m4OutSelected")}
            data-rove=""
            data-row="root"
            data-parent=""
            aria-current={rootSelected ? "true" : undefined}
            onClick={(event) => props.onSelect("root", viaKeyboard(event))}
          >
            {/* V4 start step, Task 62 (r2-8): a path debate's question as it was sent, its answers sentences in it. */}
            <span className="q m4OutRootTitle" {...textLangOf(props.textLang)}>{firstCardQuestion(map)}</span>
            {props.changed.has("root") ? <NewDot catalog={catalog} /> : null}
            <LevelWords level={1} catalog={catalog} />
          </button>
          {/* V4B-M3: what hangs under the question keeps its own Tab stops (it is not one of the rows). */}
          {props.rootExtra === undefined ? null : <div className="mp-rootExtra m4MapRootExtra" data-rove-skip="">{props.rootExtra}</div>}
          <Children
            groupKey="root"
            group="root"
            level={2}
            open={rootOpen}
            digs={digsUnder(map, digs, null)}
            pieces={props}
            selectedId={selectedId}
            {...reasonOf("root")}
          />
          {map.paths.length === 0
            ? (map.phase === "RUN" ? null : <p className="sm mut m4MapEmpty">{t(catalog, "v4.map.noPaths")}</p>)
            : (
              <ul className="mp-outGroup m4OutGroup" data-group="root">
                {map.paths.map((path) => {
                  const id: V4Selection = `path:${path.id}`;
                  const selected = selectedId === id;
                  const news = props.changed.has(id);
                  const marks = pathMarks(path, digs, news);
                  const open = undugOpen(path.open, digs);
                  const below = digsUnder(map, digs, path.id);
                  const extra = pathExtras(path, props, "outline");
                  const subs = props.subPaths?.(path.id) ?? [];
                  const hasChildren = open.length > 0 || below.length > 0 || extra !== null || subs.length > 0;
                  const isFolded = folded.has(path.id);
                  return (
                    <li key={path.id} className="m4OutRow">
                      <div className="row g8 nowrap mp-outLine m4OutPathLine">
                      {path.branch !== undefined ? (
                        // Task 61: a chosen path's one card, in its compact form.
                        <V4PathCard
                          path={path}
                          selected={selected}
                          changed={news}
                          phase={map.phase === "RUN" ? "RUN" : "ANSWER"}
                          running={props.running === true}
                          compact
                          onSelect={(keyboard) => props.onSelect(id, keyboard)}
                          answerOneCompany={map.answerOneCompany}
                          catalog={catalog}
                          locale={props.locale ?? "en"}
                          digs={digs}
                          reveal={props.reveal?.has(id) === true}
                          {...(hasChildren ? { expanded: !isFolded } : {})}
                        />
                      ) : (
                      <button
                        type="button"
                        className={cx("card tight mp-path m4OutPath", m4Ground("SETTLED"), selected && "on m4OutSelected", props.reveal?.has(id) === true && "m4Reveal")}
                        data-rove=""
                        data-row={id}
                        data-parent="root"
                        data-expanded={hasChildren ? String(!isFolded) : undefined}
                        aria-current={selected ? "true" : undefined}
                        onClick={(event) => props.onSelect(id, viaKeyboard(event))}
                      >
                        <TitleText className="q m4OutTitle" title={pathTitle(path, catalog)} catalog={catalog} lang={props.textLang} />
                        <V4TrustBar counts={path.counts} unchecked={path.unchecked} sameCompanyAgreed={path.sameCompanyAgreed} catalog={catalog} {...(path.oneCompany === true ? { oneCompany: true } : {})} />
                        <span className="mp-cFoot">
                          <span className="mp-cWords m4OutMeta">
                            {marks.tag !== null ? <ResultTag result={marks.tag} catalog={catalog} /> : null}
                            {path.result === undefined ? null : <DigResultWord view={path.result} catalog={catalog} oneCompany={path.oneCompany === true} />}
                            <TrustWordTag path={path} catalog={catalog} />
                            {marks.seal ? <HoldsSeal catalog={catalog} /> : null}
                            {selected ? <span className="sm b m4OutHere">{t(catalog, "v4.outline.here")}</span> : null}
                            {news && marks.tag === null ? <NewDot catalog={catalog} /> : null}
                            <V4RewriteCardNote path={path} catalog={catalog} locale={props.locale ?? "en"} digs={digs} answerOneCompany={map.answerOneCompany === true} />
                          </span>
                          <CardGo />
                        </span>
                        <LevelWords level={2} catalog={catalog} />
                      </button>
                      )}
                      {hasChildren ? (
                        // map-f10: the path's own fold button, for a pointer or a finger (the arrow keys reach it from the row).
                        <button
                          type="button"
                          className="ibtn bare mp-outFold m4OutFold"
                          data-no-rove=""
                          aria-expanded={!isFolded}
                          aria-label={t(catalog, isFolded ? "v4.outline.unfold" : "v4.outline.fold")}
                          onClick={() => setFold(id, !isFolded)}
                        >
                          <span className="m4OutFoldMark" aria-hidden="true"><I.chev /></span>
                        </button>
                      ) : null}
                      </div>
                      {hasChildren && isFolded ? (
                        <span className="sm mut mp-groundLeft m4MapGroundMark m4OutFoldedMark">
                          <i className="mp-kOpen m4MapGroundKey" aria-hidden="true" />
                          {t(catalog, "v4.map.openGround")}
                        </span>
                      ) : null}
                      {isFolded ? null : (
                        <Children
                          groupKey={path.id}
                          group={id}
                          level={3}
                          open={open}
                          digs={below}
                          pieces={props}
                          selectedId={selectedId}
                          extra={extra}
                          subs={subs}
                          {...reasonOf(path.id)}
                        />
                      )}
                    </li>
                  );
                })}
                <MoreToExploreRow pieces={props} selected={selectedId === "more"} />
              </ul>
            )}
        </li>
      </ul>
    </nav>
  );
}
