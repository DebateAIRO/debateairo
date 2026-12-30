"use client";

import {
  useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type MouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode
} from "react";
import { I, State } from "@/components/ui/kit";
import { t, tPlural, type MessageCatalog } from "@/lib/i18n/translate";
import {
  cutText, isPicking, PATH_PLAN_LIMITS, pathPlanReduce, type PathPlan, type PathPlanAction, type PathPlanRefusal, type PlanPath, type PlanViewpoint
} from "@/lib/v4/pathPlan";
import { V4StartPile } from "./V4StartPile";

/*
 * V4 start step, Task 72 (choose-d3, choose-f6, choose-f7, choose-d4, chat-quota-word-on-choosing-card; spec 2026-11-03 §2
 * item 5 and its keyboard paragraph): the path rows the person shapes before Start, built once for the choosing card and,
 * later, a dig's picks (spec §9, dig-f35).
 *  - Clean rows (choose-d3): a number, the title and the question (the AIs' words marked as AI text; the person's never),
 *    "2 viewpoints together:" with the viewpoint chips (they wrap; a path holds any number of them, owner answer "Four per
 *    path" A, 5 Nov), the tag ("put together by us · Split", "combined by you · Split", "added by you", "Added when you
 *    widened", "new"), Rewrite and ⋯.
 *  - Design Document v2 (16b), which replaces the earlier "no tick box": on the choosing card (`ticks`) each row starts with
 *    a tick box, "tick two to combine them". The box is the path's place in the plan's one selection (`plan.selected`):
 *    ticking sends SELECT, unticking UNSELECT, so the boxes and "Combine with…" below always show the same picks. A ticked
 *    row has the brand edge. The box is offered as "Combine with…" is: with two paths or more (else it is greyed). Space on
 *    the box ticks it; Escape there unticks every box. With two or more ticked, the combine line (V4StartCombineBar) offers
 *    Combine and Keep apart, and the rows press as usual. A dig's rows have no box.
 *  - Two tab stops per row with a box (the box, then the row's button); one without. ArrowUp / ArrowDown move between
 *    rows, ArrowRight / ArrowLeft into and out of the chips (mirrored right to left), Enter opens ⋯, Escape brings focus
 *    back. A row asking "Rewrite it for me / Keep my wording", and the inline editor, add their own stops while they show.
 *  - ⋯ on a path: Rewrite · Combine with… (two paths or more) · Split apart (two viewpoints or more) · Move up · Move down ·
 *    Remove. ⋯ on a chip: Move to path N · Its own path · Remove.
 *  - Combine with… picks this path alone (its box is ticked, any other unticked); while exactly one path is picked, the
 *    combine line (V4StartCombineBar) says what combining frees, every other row's button adds ", press to combine with
 *    it", and pressing one (Enter, Space, or a tap anywhere on it but its box) picks it and combines. Ticking one box is the
 *    same state. Escape or Cancel combines nothing and puts focus on the first row. A refused combine (a fifth of the
 *    person's own points, or the technical bound) is reported and the first path stays picked, so another can be pressed.
 *  - The snap (one of the six moves): paths joining when their combined question is written, and parting on Split apart,
 *    under 0.5 s on its token; with reduced motion at once, with the 1-second highlight.
 *  - Phone (`narrow`, choose-f6): the title takes the whole row, the controls sit on a line under it, and Rewrite lives
 *    only in ⋯. No drag grip on a phone: Move up and Move down are in ⋯.
 * Task 77 (choose-d3, choose-f6; spec §2 item 5 "Drag"): drag is a mouse shortcut beside the menus. Only a mouse drags (never
 * touch, never a pen), a path from its row's grip (⋮⋮, on a computer only; hidden from screen readers and no tab stop, since
 * ⋯ does the same by keyboard) and a chip from itself, once the pointer has moved a few pixels (a press alone is still a
 * press). While dragging, a gap shows before each row and after the last, and the drop spot says what will happen:
 * a chip onto another path, "Drop to add · no extra path" (MOVE_CHIP); a chip onto a gap, "Drop to make its own path"
 * (MOVE_CHIP to NEW, then MOVE to that place); a path onto another path, "Drop to combine · frees 1 path" (SELECT both, then
 * COMBINE_SELECTED); a path onto a gap, the gap's line only (MOVE). A drop that would change nothing shows nothing. Escape,
 * or the browser taking the pointer back, ends a drag with nothing sent.
 * Every change goes through `dispatch` (the path plan model, through useStartPaths); a refusal goes to `onRefusal`, whose
 * words the card says (Task 73). Nothing here fetches, stores or keeps anything in the browser.
 * UX review finding 21, "the thread and the pile" (owner, 16 Dec 2026, draft ui_designs/paths-thread-pile-draft.html), which
 * replaces 16b's tick boxes on the choosing card (`ticks`): one press anywhere on a row picks it (a press on its title too;
 * the check box stays, hidden, for the keyboard and screen readers), and its number is drawn as a knot on a rail. From the
 * first picked row a blue thread runs down the rail into the pile under the list (V4StartPile), which holds the picked
 * paths and the one button that joins them, however many. "Combine with…" leaves this card's ⋯ (a dig keeps it). A path's
 * viewpoint chips fold under "N viewpoints" at the row's end (the reviewer's "Hide chips under '9 viewpoints'"); ArrowRight
 * from the row opens them and goes in, as before. Rewrite lives in ⋯ here, as on a phone.
 */

/** What the rows, the combine line and (Task 74) the drawer and suggestions share. */
export type StartPlanProps = Readonly<{
  plan: PathPlan;
  catalog: MessageCatalog;
  locale: string;
  /** One change to the plan; its refusal, or null (useStartPaths's dispatch). */
  dispatch(action: PathPlanAction): PathPlanRefusal | null;
  /** A refused change, with the action that was refused (the card says why, Task 73). */
  onRefusal(refusal: PathPlanRefusal, action: PathPlanAction): void;
  /**
   * The share after combining and its change: startShareChange(step, paths, paths − freed) (owner answer Q7), `freed` being
   * the combine line's startCombineFrees(plan): one path, or one less than the paths ticked.
   */
  share: Readonly<{ percent: number; delta: number }> | null;
  /** At most 600 px wide (choose-f6). */
  narrow: boolean;
  /** Design Document v2 (16b): a tick box leads each row, "tick two to combine them" (the choosing card). Absent: no box (a dig's rows). */
  ticks?: boolean;
}>;

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
/** How long a snapped row keeps its mark: the snap's token is under 0.5 s; the highlight (reduced motion) fades over 1 s. */
const SNAP_MARK_MS = 1_000;

/** True while the device asks for less motion (read once mounted; the server render assumes no). */
function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return undefined;
    const query = window.matchMedia(REDUCED_MOTION_QUERY);
    const update = (): void => setReduced(query.matches);
    update();
    query.addEventListener?.("change", update);
    return () => query.removeEventListener?.("change", update);
  }, []);
  return reduced;
}

/** A chip's words: the viewpoint's title, or the start of its question when it has none (the person's own words). */
export function chipText(viewpoint: PlanViewpoint): string {
  return viewpoint.title ?? cutText(viewpoint.question, PATH_PLAN_LIMITS.titleMaxChars);
}

/** The AI text mark: on every word the AIs wrote, never on the person's own. */
const aiMark = (ai: boolean): "true" | undefined => ai ? "true" : undefined;

/** Whether the arrows run right to left here (the page's `dir`, not a text's own "auto"), so "into the chips" is ArrowLeft. */
function rightToLeft(element: Element): boolean {
  return element.closest('[dir]:not([dir="auto"])')?.getAttribute("dir") === "rtl";
}

/** The title of what a picked key names: a path's title, or a chip's words. */
export function pickedTitle(plan: PathPlan, key: string): Readonly<{ text: string; ai: boolean }> | null {
  for (const path of plan.paths) {
    if (path.key === key) return { text: path.title, ai: path.wording !== "PERSON" };
    const chip = path.viewpoints.find((viewpoint) => viewpoint.key === key);
    if (chip !== undefined) return { text: chipText(chip), ai: chip.source.kind !== "OWN" };
  }
  return null;
}

/** Task 77: where a drag would land: a path's row, a chip (in its path), or the gap before row `index` (the list's length: after the last). */
export type StartDropTarget =
  | Readonly<{ kind: "PATH"; key: string }>
  | Readonly<{ kind: "CHIP"; key: string; pathKey: string }>
  | Readonly<{ kind: "GAP"; index: number }>;

/** Task 77: the drop target an element under the pointer is part of: a gap, a chip, or anywhere else on a path's row; else null. */
export function dropTargetOf(element: Element | null): StartDropTarget | null {
  if (element === null) return null;
  const gap = element.closest<HTMLElement>("[data-drop-gap]");
  if (gap !== null) {
    const index = Number(gap.dataset.dropGap);
    return Number.isSafeInteger(index) && index >= 0 ? { kind: "GAP", index } : null;
  }
  const row = element.closest<HTMLElement>("li[data-path-key]");
  const pathKey = row?.dataset.pathKey;
  if (row === null || pathKey === undefined) return null;
  const chipKey = element.closest<HTMLElement>("[data-chip-key]")?.dataset.chipKey;
  return chipKey === undefined ? { kind: "PATH", key: pathKey } : { kind: "CHIP", key: chipKey, pathKey };
}

/**
 * Task 77 (choose-f6): the catalogue key of what a drop there says, by what is dragged: a chip onto a path (or one of its
 * chips) adds it, with no extra path; a chip onto a gap makes it its own path; a path onto another path combines them; a path
 * onto a gap says nothing (the gap's line shows where it goes). Null with no target.
 */
export function dropLabelOf(dragged: "PATH" | "CHIP", target: StartDropTarget | null): string | null {
  if (target === null) return null;
  if (target.kind === "GAP") return dragged === "CHIP" ? "v4.start.drop.ownPath" : null;
  return dragged === "CHIP" ? "v4.start.drop.add" : "v4.start.drop.combine";
}

/** Task 77: what a drag holds: a path (`key` its own, `pathKey` the same), or a chip (`key` the viewpoint's) of the path `pathKey`. */
type Dragged = Readonly<{ kind: "PATH" | "CHIP"; key: string; pathKey: string }>;
/** A drag under way: what is dragged and where a drop would land now (null: a drop there changes nothing). */
type DragView = Readonly<{ dragged: Dragged; aim: StartDropTarget | null }>;
/** How far a mouse moves, pressed, before it drags: a press that stays put is still a press (a chip's ⋯). */
const DRAG_START_PX = 4;

/** The drop target `target` when a drop there would change the plan; null when it would not (its own path, its own place). */
function aimOf(dragged: Dragged, target: StartDropTarget | null, plan: PathPlan): StartDropTarget | null {
  if (target === null) return null;
  if (target.kind === "GAP") {
    if (dragged.kind === "CHIP") return target;
    const from = plan.paths.findIndex((path) => path.key === dragged.key);
    return from < 0 || target.index === from || target.index === from + 1 ? null : target;
  }
  const pathKey = target.kind === "PATH" ? target.key : target.pathKey;
  return pathKey === dragged.pathKey || !plan.paths.some((path) => path.key === pathKey) ? null : target;
}

/** The element under the pointer: the browser's own answer where it has one, else the event's target (a page without layout). */
function elementUnder(event: PointerEvent): Element | null {
  const under = typeof document.elementFromPoint === "function" ? document.elementFromPoint(event.clientX, event.clientY) : null;
  return under ?? (event.target instanceof Element ? event.target : null);
}

/** After a drag, the click its release makes (on what the pointer went down and up over) presses nothing. */
function swallowNextClick(): void {
  const swallow = (event: Event): void => {
    event.stopPropagation();
    event.preventDefault();
  };
  window.addEventListener("click", swallow, { capture: true, once: true });
  setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 0);
}

/** One item of a ⋯ menu. */
export type StartMenuItem = Readonly<{ id: string; label: string; disabled?: boolean; onChoose(): void }>;

/**
 * A ⋯ menu: its items as menu items, the first focused when it opens; ArrowUp / ArrowDown (and Home / End) move between
 * them, Escape closes it and gives focus back to what opened it, Tab or a press outside closes it.
 */
export function V4StartMenu({ label, items, onClose, opener }: Readonly<{
  label: string;
  items: readonly StartMenuItem[];
  onClose(returnFocus: boolean): void;
  /** What opens the menu (a chip, or a row's line with its button and ⋯): a press there is not "outside". */
  opener: HTMLElement | null;
}>) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not([aria-disabled="true"])')?.focus();
  }, []);
  useEffect(() => {
    const outside = (event: Event): void => {
      const target = event.target as Node | null;
      if (target !== null && (box.current?.contains(target) === true || opener?.contains(target) === true)) return;
      onClose(false);
    };
    // The press, not its mousedown: an iPhone sends no mousedown for a tap on plain text or empty page.
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [onClose, opener]);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const all = [...(box.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])];
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    const to = (index: number): void => { event.preventDefault(); all[(index + all.length) % all.length]?.focus(); };
    switch (event.key) {
      case "ArrowDown": to(at + 1); break;
      case "ArrowUp": to(at < 0 ? all.length - 1 : at - 1); break;
      case "Home": to(0); break;
      case "End": to(all.length - 1); break;
      case "Escape": event.preventDefault(); event.stopPropagation(); onClose(true); break;
      case "Tab": onClose(false); break;
      default: break;
    }
  };
  return (
    <div ref={box} className="pop ap-menu a4StartMenu" role="menu" aria-label={label} onKeyDown={onKeyDown}>
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="menuitem"
          tabIndex={-1}
          className="a4StartMenuItem"
          aria-disabled={item.disabled === true ? "true" : undefined}
          onClick={() => { if (item.disabled !== true) item.onChoose(); }}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

/** A viewpoint chip: its words (the AIs' marked), its place said to a screen reader, and its ⋯ on a press or Enter. */
export function V4StartChip({ viewpoint, n, count, path, picked, catalog, open, onOpen, onKeyDown, buttonRef, onPointerDown, dragged = false }: Readonly<{
  viewpoint: PlanViewpoint;
  /** Its place in the path, from 1. */
  n: number;
  count: number;
  /** The path's number on the list. */
  path: number;
  picked: boolean;
  catalog: MessageCatalog;
  open: boolean;
  onOpen(): void;
  onKeyDown(event: KeyboardEvent<HTMLButtonElement>): void;
  buttonRef(element: HTMLButtonElement | null): void;
  /** Task 77: a press that may become a mouse's drag (absent on a phone). */
  onPointerDown?: ((event: ReactPointerEvent<HTMLButtonElement>) => void) | undefined;
  /** Task 77: this chip is being dragged. */
  dragged?: boolean;
}>) {
  const words = chipText(viewpoint);
  return (
    <li className="a4StartChipItem">
      <button
        ref={buttonRef}
        type="button"
        tabIndex={-1}
        className={dragged ? "tag ap-chip a4StartChip a4StartChip--dragged" : "tag ap-chip a4StartChip"}
        onPointerDown={onPointerDown}
        dir="auto"
        data-chip-key={viewpoint.key}
        data-ai-generated={aiMark(viewpoint.source.kind !== "OWN")}
        aria-label={t(catalog, "v4.start.chip.a11y", {
          n, count, path, title: words, state: t(catalog, picked ? "v4.start.row.picked" : "v4.start.row.notSelected")
        })}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={onOpen}
        onKeyDown={onKeyDown}
      >
        {words}
      </button>
    </li>
  );
}

/** The inline editor of Rewrite: "Title" and "Your wording for path N", Save and Cancel; Escape cancels. */
function V4StartRewrite({ path, n, catalog, onSave, onCancel }: Readonly<{
  path: PlanPath;
  n: number;
  catalog: MessageCatalog;
  onSave(title: string, question: string): void;
  onCancel(): void;
}>) {
  const [title, setTitle] = useState(path.title);
  const [question, setQuestion] = useState(path.question);
  const titleRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const questionId = useId();
  useEffect(() => { titleRef.current?.focus(); }, []);
  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    onSave(title, question);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLFormElement>): void => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    onCancel();
  };
  return (
    <form className="stack g12 a4StartRewrite" onSubmit={submit} onKeyDown={onKeyDown}>
      <div className="field">
        <label className="label a4StartRewriteLabel" htmlFor={titleId}>{t(catalog, "v4.start.rewrite.title")}</label>
        <input ref={titleRef} id={titleId} className="input a4StartRewriteField" dir="auto" value={title} onChange={(event) => setTitle(event.target.value)} />
      </div>
      <div className="field">
        <label className="label a4StartRewriteLabel" htmlFor={questionId}>{t(catalog, "v4.start.rewrite.wording", { n })}</label>
        <textarea
          id={questionId}
          className="textarea a4StartRewriteField a4StartRewriteWording"
          dir="auto"
          rows={3}
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
        />
      </div>
      <div className="row g8 a4StartRewriteActions">
        <button type="submit" className="btn sm">{t(catalog, "v4.start.rewrite.save")}</button>
        <button type="button" className="btn quiet sm" onClick={onCancel}>{t(catalog, "v4.start.rewrite.cancel")}</button>
      </div>
    </form>
  );
}

/** What a row draws and does; the list owns the focus, the open menu, the editor and the snap. */
type RowProps = Readonly<{
  path: PlanPath;
  /** Its place on the list, from 0. */
  at: number;
  count: number;
  catalog: MessageCatalog;
  locale: string;
  narrow: boolean;
  /** "Combine with…" is picking (exactly one path is picked): this row is the one, or can be pressed to combine with it. */
  combining: boolean;
  /** This path is in the plan's selection: its box is ticked and its edge is the brand's. */
  picked: boolean;
  /** Design Document v2 (16b): the row's tick box; absent: none (a dig's rows). */
  tick?: RowTick | undefined;
  selected: readonly string[];
  menu: ReactNode;
  chipMenu: Readonly<{ chipKey: string; node: ReactNode }> | null;
  menuOpen: boolean;
  editing: boolean;
  snapClass: string | null;
  onPress(): void;
  onRowKey(event: KeyboardEvent<HTMLButtonElement>): void;
  onMore(): void;
  onRewrite(): void;
  onSplit(): void;
  onReword(keep: boolean): void;
  onSave(title: string, question: string): void;
  onCancelEdit(): void;
  onChip(chipKey: string): void;
  onChipKey(event: KeyboardEvent<HTMLButtonElement>, chip: number): void;
  rowRef(element: HTMLButtonElement | null): void;
  chipRef(chipKey: string, element: HTMLButtonElement | null): void;
  /** Task 77: the grip's press, which may become a mouse's drag of this path; absent: no grip (a phone). */
  onGripDown?: ((event: ReactPointerEvent<HTMLElement>) => void) | undefined;
  /** Task 77: a chip's press, which may become a mouse's drag of that chip; absent on a phone. */
  onChipDown?: ((event: ReactPointerEvent<HTMLButtonElement>, chipKey: string) => void) | undefined;
  /** Task 77: while something is dragged, what this row shows of it; null or absent: nothing is dragged. */
  drag?: RowDrag | null;
  /** Finding 21: the thread runs through this row (it is the first picked row or below it); absent: no thread. */
  threaded?: boolean;
  /** Finding 21: this row's viewpoint chips are unfolded (on the choosing card they fold under "N viewpoints"). */
  viewpointsOpen?: boolean;
  /** Finding 21: "N viewpoints" pressed: fold or unfold the chips. */
  onViewpoints?: () => void;
}>;

/** Design Document v2 (16b): a row's tick box: greyed when there is nothing to combine with, what a tick or untick sends, and its keys (Escape). */
type RowTick = Readonly<{
  disabled: boolean;
  onChange(checked: boolean): void;
  onKeyDown(event: KeyboardEvent<HTMLInputElement>): void;
}>;

/** Task 77: one row's part of a drag under way. */
type RowDrag = Readonly<{
  /** This path is what is dragged. */
  dragged: boolean;
  /** The chip of this path being dragged, if one is. */
  chipKey: string | null;
  /** A drop on this path would land here: the words it says, or "" for none. Null: it would not land here. */
  over: string | null;
  /** The gap before this row, and (on the last row) the gap after it: its place, and its words when a drop would land there ("" for none). */
  gaps: readonly Readonly<{ index: number; over: string | null }>[];
}>;

/** Task 77: the gap before a row (or after the last): where a drag lands between paths. Never read out: drag is a mouse's. */
function DropGap({ index, over, after }: Readonly<{ index: number; over: string | null; after: boolean }>) {
  const classes = ["ap-gap", "a4StartGap"];
  if (after) classes.push("a4StartGap--after");
  if (over !== null) classes.push("a4StartGap--over");
  return (
    <div className={classes.join(" ")} data-drop-gap={index} aria-hidden="true">
      {over === null || over === "" ? null : <span className="tag ink ap-drop a4StartDropLabel">{over}</span>}
    </div>
  );
}

/** The tag line (10-ask.js): the tag's words as a chip, "Split" on a path put together, and "new" on a late idea; null when none. */
function tagLine(path: PlanPath, catalog: MessageCatalog, onSplit: () => void): ReactNode {
  const parts: ReactNode[] = [];
  if (path.tag !== null) parts.push(<span key="tag" className="tag a4StartRowTagWord">{t(catalog, `v4.start.tag.${path.tag}`)}</span>);
  if ((path.tag === "PUT_TOGETHER_BY_US" || path.tag === "COMBINED_BY_YOU") && path.viewpoints.length > 1) {
    parts.push(<button key="split" type="button" tabIndex={-1} className="link sm ak-linkBtn a4StartRowSplit" onClick={onSplit}>{t(catalog, "v4.start.tag.split")}</button>);
  }
  if (path.isNew) parts.push(<span key="new" className="tag tell a4StartRowNew">{t(catalog, "v4.start.tag.new")}</span>);
  if (parts.length === 0) return null;
  return <span className="row g8 a4StartRowTag">{parts}</span>;
}

/** One path row. */
export function V4StartRow(props: RowProps) {
  const { path, at, count, catalog, locale, narrow, combining, picked, selected, chipMenu } = props;
  const n = at + 1;
  const ai = path.wording !== "PERSON";
  const viewpoints = tPlural(catalog, "v4.start.row.viewpoints", path.viewpoints.length, locale);
  const state = t(catalog, picked ? "v4.start.row.picked" : "v4.start.row.notSelected");
  const label = t(catalog, combining && !picked ? "v4.start.combineWith.rowA11y" : "v4.start.row.a11y", {
    n, count, title: path.title, viewpoints, state
  });
  const together = path.viewpoints.length > 1;
  // Keyboard audit 2026-11-12 (V4A-18): the chips are reached with ArrowRight from the row; a line says so (app/design/screens/10-ask.css).
  // On a right-to-left page the key is ArrowLeft (rightToLeft above), so the line names that one. The direction is the
  // page's, read once the line is on the page (the server draws the left-to-right words; the line is hidden until a key
  // puts the ring on its row, long after this has run).
  const chipsHintId = useId();
  const chipsId = useId();
  const chipsHintRef = useRef<HTMLSpanElement | null>(null);
  const [mirrored, setMirrored] = useState(false);
  useEffect(() => {
    if (chipsHintRef.current !== null) setMirrored(rightToLeft(chipsHintRef.current));
  }, [together]);
  // In "Combine with…", a tap anywhere on another row presses it (its own buttons, and its tick box, keep their own presses).
  const onRowClick = combining && !picked
    ? (event: MouseEvent<HTMLLIElement>): void => {
      if ((event.target as Element).closest("button, a, input, label, textarea, [role='menu']") !== null) return;
      props.onPress();
    }
    : undefined;
  const drag = props.drag ?? null;
  // The line that says how the keyboard reaches the chips: in the chips, or (finding 21) under the row while they are folded.
  const chipsHint = (
    <span id={chipsHintId} ref={chipsHintRef} className="sm mut ap-chipsHint a4StartChipsHint">
      {t(catalog, mirrored ? "v4.start.chip.keysHintRtl" : "v4.start.chip.keysHint")}
    </span>
  );
  // Finding 21: on the choosing card the row is a knot on the thread, and its chips fold under their count.
  const pick = props.tick !== undefined;
  const chipsShown = together && (!pick || props.viewpointsOpen === true);
  // The redesign (10-ask.js AskPaths): a path is a living card. The tick box is the card's one stretched control (a press
  // anywhere on it ticks it; while "Combine with…" picks, a press on another row combines instead); then the grip, the
  // number, the title (the row's own button: Enter opens its menu), its question and its tag, and Rewrite with ⋯ at the end.
  // The a4StartRow* classes are hooks (the page's focus moves, the drag, tests), styled by nothing.
  const classes = ["card", "tight", "ap-path", "a4StartRow"];
  if (narrow) classes.push("a4StartRow--narrow");
  if (pick) classes.push("ap-pick");
  if (pick && props.threaded === true) classes.push("a4StartRow--threaded");
  if (picked) classes.push("on", "a4StartRow--picked");
  else if (combining) classes.push("a4StartRow--pickable");
  if (props.snapClass !== null) classes.push(props.snapClass);
  if (drag?.dragged === true) classes.push("a4StartRow--dragged");
  if (drag !== null && drag.over !== null) classes.push("a4StartRow--drop");
  const gapBefore = drag?.gaps.find((gap) => gap.index === at);
  const gapAfter = drag?.gaps.find((gap) => gap.index === at + 1);
  return (
    <li className={classes.join(" ")} data-path-key={path.key} onClick={onRowClick}>
      {gapBefore === undefined ? null : <DropGap index={gapBefore.index} over={gapBefore.over} after={false} />}
      {drag === null || drag.over === null || drag.over === "" ? null : <span className="tag ink ap-drop a4StartDropLabel" aria-hidden="true">{drag.over}</span>}
      {props.tick === undefined ? <span aria-hidden="true" /> : (
        // Finding 21: the whole row is the check box's label (a real check box, hidden, that names itself); the path's number
        // is its knot on the thread.
        <label className={combining && !picked ? "ap-tick a4StartRowTick" : "ap-tick cardLink a4StartRowTick"}>
          <input
            type="checkbox"
            className="sr"
            checked={picked}
            disabled={props.tick.disabled}
            aria-label={t(catalog, "v4.start.row.tick", { n, title: path.title })}
            onChange={(event) => props.tick?.onChange(event.target.checked)}
            onKeyDown={props.tick.onKeyDown}
          />
          <span className="ap-knot a4StartRowNumber" aria-hidden="true">{n}</span>
        </label>
      )}
      {pick ? <><i className="ap-rail" aria-hidden="true" /><i className="ap-thread" aria-hidden="true" /></> : null}
      {narrow ? null : props.onGripDown === undefined ? <span className="ap-grip" aria-hidden="true" /> : (
        <span className="ap-grip a4StartRowGrip" aria-hidden="true" onPointerDown={props.onGripDown}>⋮⋮</span>
      )}
      {pick ? null : <span className="ap-n a4StartRowNumber" aria-hidden="true">{n}</span>}
      <span className="stack g4 a4StartRowBody">
        <button
          ref={props.rowRef}
          type="button"
          className="ap-title a4StartRowButton"
          aria-label={label}
          aria-describedby={together ? chipsHintId : undefined}
          aria-haspopup={combining ? undefined : "menu"}
          aria-expanded={combining ? undefined : props.menuOpen}
          onClick={props.onPress}
          onKeyDown={props.onRowKey}
        >
          <span className={narrow ? "a4StartRowTitle a4StartRowTitle--full" : "a4StartRowTitle"} dir="auto" data-ai-generated={aiMark(ai)}>
            {path.title}
          </span>
        </button>
        {props.editing
          ? <V4StartRewrite path={path} n={n} catalog={catalog} onSave={props.onSave} onCancel={props.onCancelEdit} />
          : <span className="t2 a4StartRowQuestion" dir="auto" data-ai-generated={aiMark(ai)}>{path.question}</span>}
        {path.wording === "WRITING" ? <State kind="run" className="state run a4StartRowWriting">{t(catalog, "v4.start.writing")}</State> : null}
        {path.askReword ? (
          <span className="stack g8 a4StartReword">
            <span className="sm t2 a4StartRewordLine">{t(catalog, "v4.start.reword.changed")}</span>
            <span className="row g8 a4StartRewordActions">
              <button type="button" className="btn out sm" onClick={() => props.onReword(false)}>{t(catalog, "v4.start.reword.rewrite")}</button>
              <button type="button" className="btn quiet sm" onClick={() => props.onReword(true)}>{t(catalog, "v4.start.reword.keep")}</button>
            </span>
          </span>
        ) : null}
        {chipsShown ? (
          <span id={chipsId} className="stack g8 ap-chips a4StartRowTogether">
            <span className="sm mut a4StartRowTogetherLine">{tPlural(catalog, "v4.start.row.together", path.viewpoints.length, locale)}</span>
            <ul className="row g8 a4StartChips">
              {path.viewpoints.map((viewpoint, chip) => (
                <V4StartChip
                  key={viewpoint.key}
                  viewpoint={viewpoint}
                  n={chip + 1}
                  count={path.viewpoints.length}
                  path={n}
                  picked={selected.includes(viewpoint.key)}
                  catalog={catalog}
                  open={chipMenu?.chipKey === viewpoint.key}
                  onOpen={() => props.onChip(viewpoint.key)}
                  onKeyDown={(event) => props.onChipKey(event, chip)}
                  buttonRef={(element) => props.chipRef(viewpoint.key, element)}
                  onPointerDown={narrow || props.onChipDown === undefined ? undefined : (event) => props.onChipDown?.(event, viewpoint.key)}
                  dragged={drag?.chipKey === viewpoint.key}
                />
              ))}
            </ul>
            {pick ? null : chipsHint}
            {chipMenu?.node ?? null}
          </span>
        ) : null}
        {pick && together ? chipsHint : null}
        {tagLine(path, catalog, props.onSplit)}
      </span>
      <span className="row g8 ap-acts a4StartRowControls">
        {!pick ? (
          <button type="button" tabIndex={-1} className="btn out sm a4StartRowRewrite" onClick={props.onRewrite}>
            {t(catalog, "v4.start.rewrite.open")}
          </button>
        ) : together ? (
          <button
            type="button"
            tabIndex={-1}
            className="ap-vp a4StartRowViewpoints"
            aria-label={t(catalog, "v4.start.row.viewpointsOf", { viewpoints, n })}
            aria-expanded={chipsShown}
            aria-controls={chipsShown ? chipsId : undefined}
            onClick={props.onViewpoints}
          >
            <span className="sm">{viewpoints}</span>
            <I.chev />
          </button>
        ) : <span className="sm mut ap-vp a4StartRowViewpoints">{viewpoints}</span>}
        <button
          type="button"
          tabIndex={-1}
          className="ibtn a4StartRowMore"
          aria-label={t(catalog, "v4.start.row.more", { n })}
          aria-haspopup="menu"
          aria-expanded={props.menuOpen}
          onClick={props.onMore}
        >
          <I.more />
        </button>
        {props.menu}
      </span>
      {gapAfter === undefined || at + 1 !== count ? null : <DropGap index={gapAfter.index} over={gapAfter.over} after />}
    </li>
  );
}

/** Where focus goes once a change has landed: a path by key (else its place on the list), or a chip. */
type FocusWish = Readonly<{ key?: string; index?: number; chip?: string }>;
type OpenMenu = Readonly<{ kind: "PATH" | "CHIP"; key: string }>;

/** The path rows, as an ordered list. */
export function V4StartList(props: StartPlanProps) {
  const { plan, catalog, locale, dispatch, onRefusal, narrow } = props;
  const reduced = useReducedMotion();
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [snap, setSnap] = useState<readonly string[]>([]);
  // Finding 21: the rows whose viewpoint chips are unfolded (the choosing card folds them under "N viewpoints").
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(() => new Set());
  const pick = props.ticks === true;
  const unfold = (key: string, open: boolean): void => setUnfolded((was) => {
    if (was.has(key) === open) return was;
    const next = new Set(was);
    if (open) next.add(key); else next.delete(key);
    return next;
  });
  // Finding 21: the thread starts at the first picked row and runs down to the pile.
  const firstPicked = pick ? plan.paths.findIndex((path) => plan.selected.includes(path.key)) : -1;
  const rowButtons = useRef(new Map<string, HTMLButtonElement>());
  const chipButtons = useRef(new Map<string, HTMLButtonElement>());
  const focusWish = useRef<FocusWish | null>(null);
  const splitWish = useRef<Readonly<{ index: number; count: number }> | null>(null);
  const pathsBefore = useRef(plan.paths);
  const snapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // One selection for the tick boxes and "Combine with…". "Combine with…" picks its path (the next row pressed is
  // combined with it); a ticked box is only a tick, as the design draws it, and two or more ticked get the combine
  // line's Combine.
  const anyPicked = plan.selected.length > 0;
  const combining = isPicking(plan);
  const canCombine = plan.paths.length > 1;
  // Task 77: the drag under way (drawn), how to end the one listening (null: none), and what it reads when it lands.
  const [drag, setDrag] = useState<DragView | null>(null);
  const dragEnd = useRef<((draw: boolean) => void) | null>(null);
  const current = useRef({ plan, dispatch, onRefusal });
  current.current = { plan, dispatch, onRefusal };
  useEffect(() => () => dragEnd.current?.(false), []);

  const send = (action: PathPlanAction): PathPlanRefusal | null => {
    const refusal = dispatch(action);
    if (refusal !== null) onRefusal(refusal, action);
    return refusal;
  };
  const rowAt = (index: number): HTMLButtonElement | null => {
    const path = plan.paths[Math.min(Math.max(index, 0), plan.paths.length - 1)];
    return path === undefined ? null : rowButtons.current.get(path.key) ?? null;
  };

  // Focus after a change lands (every commit, so a change that left the plan as it was still settles it).
  useEffect(() => {
    const wish = focusWish.current;
    if (wish === null) return;
    focusWish.current = null;
    const target = wish.chip !== undefined
      ? chipButtons.current.get(wish.chip)
      : wish.key !== undefined && rowButtons.current.has(wish.key)
        ? rowButtons.current.get(wish.key)
        : rowAt(wish.index ?? 0);
    target?.focus();
  });

  // The snap: a combined path whose question was just written, and the pieces of a split.
  useEffect(() => {
    const was = new Map(pathsBefore.current.map((path) => [path.key, path] as const));
    const changed = pathsBefore.current !== plan.paths;
    pathsBefore.current = plan.paths;
    if (!changed) return;
    const written = plan.paths.filter((path) => path.wording === "COMBINED" && was.get(path.key)?.wording === "WRITING").map((path) => path.key);
    const split = splitWish.current;
    splitWish.current = null;
    const pieces = split === null ? [] : plan.paths.slice(split.index, split.index + split.count).map((path) => path.key);
    const keys = [...written, ...pieces];
    if (keys.length === 0) return;
    setSnap(keys);
    if (snapTimer.current !== null) clearTimeout(snapTimer.current);
    snapTimer.current = setTimeout(() => { snapTimer.current = null; setSnap([]); }, SNAP_MARK_MS);
  }, [plan.paths]);
  useEffect(() => () => { if (snapTimer.current !== null) clearTimeout(snapTimer.current); }, []);

  const closeMenu = (returnFocus: boolean): void => {
    const open = menu;
    setMenu(null);
    if (!returnFocus || open === null) return;
    (open.kind === "PATH" ? rowButtons.current.get(open.key) : chipButtons.current.get(open.key))?.focus();
  };
  const cancelCombine = (): void => {
    send({ type: "CLEAR_SELECTION" });
    focusWish.current = { index: 0 };
  };
  /** A press on a row: in "Combine with…", pick it and combine (or, on the picked row, stop picking); else its ⋯, open or shut. */
  const pressRow = (path: PlanPath, at: number): void => {
    if (!combining) {
      setMenu(menu?.kind === "PATH" && menu.key === path.key ? null : { kind: "PATH", key: path.key });
      return;
    }
    if (plan.selected.includes(path.key)) {
      send({ type: "CLEAR_SELECTION" });
      focusWish.current = { key: path.key };
      return;
    }
    const places = plan.selected
      .map((key) => plan.paths.findIndex((one) => one.key === key || one.viewpoints.some((viewpoint) => viewpoint.key === key)))
      .filter((index) => index >= 0);
    dispatch({ type: "SELECT", key: path.key });
    const refusal = send({ type: "COMBINE_SELECTED" });
    if (refusal === null) {
      focusWish.current = { index: Math.min(at, ...places) };
      return;
    }
    dispatch({ type: "UNSELECT", key: path.key });
    focusWish.current = { key: path.key };
  };
  const split = (path: PlanPath, at: number): void => {
    setMenu(null);
    splitWish.current = { index: at, count: path.viewpoints.length };
    focusWish.current = { index: at };
    if (send({ type: "SPLIT", key: path.key }) !== null) {
      splitWish.current = null;
      focusWish.current = { key: path.key };
    }
  };
  const onRowKey = (event: KeyboardEvent<HTMLButtonElement>, path: PlanPath, at: number): void => {
    const into = rightToLeft(event.currentTarget) ? "ArrowLeft" : "ArrowRight";
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp": {
        event.preventDefault();
        const next = event.key === "ArrowDown" ? at + 1 : at - 1;
        if (next >= 0 && next < plan.paths.length) rowAt(next)?.focus();
        break;
      }
      case into: {
        if (path.viewpoints.length < 2) break;
        const firstKey = path.viewpoints[0]!.key;
        const first = chipButtons.current.get(firstKey);
        event.preventDefault();
        if (first !== undefined) {
          first.focus();
          break;
        }
        // Finding 21: folded chips unfold first; focus goes in once they are drawn.
        unfold(path.key, true);
        focusWish.current = { chip: firstKey };
        break;
      }
      // Enter only: Space is left to the button, which clicks on key-up (onPress). Opening the menu on Space's key-down
      // moved focus to its first item, and a browser that clicks what is focused at key-up then chose it (A1, round 4).
      case "Enter":
        event.preventDefault();
        pressRow(path, at);
        break;
      case "Escape":
        if (!anyPicked) break;
        event.preventDefault();
        cancelCombine();
        break;
      default:
        break;
    }
  };
  /** Design Document v2 (16b): a row's tick box. Ticking picks the path, unticking lets it go; Escape unticks every box. */
  const tickOf = (path: PlanPath): RowTick => ({
    disabled: !canCombine,
    onChange: (checked) => { dispatch({ type: checked ? "SELECT" : "UNSELECT", key: path.key }); },
    onKeyDown: (event) => {
      if (event.key !== "Escape" || !anyPicked) return;
      event.preventDefault();
      cancelCombine();
    }
  });
  const onChipKey = (event: KeyboardEvent<HTMLButtonElement>, path: PlanPath, at: number, chip: number): void => {
    const forward = rightToLeft(event.currentTarget) ? "ArrowLeft" : "ArrowRight";
    const back = forward === "ArrowRight" ? "ArrowLeft" : "ArrowRight";
    const chipAt = (index: number): HTMLButtonElement | undefined => {
      const viewpoint = path.viewpoints[index];
      return viewpoint === undefined ? undefined : chipButtons.current.get(viewpoint.key);
    };
    switch (event.key) {
      case forward:
        event.preventDefault();
        chipAt(chip + 1)?.focus();
        break;
      case back:
        event.preventDefault();
        (chip === 0 ? rowButtons.current.get(path.key) : chipAt(chip - 1))?.focus();
        break;
      case "ArrowDown":
      case "ArrowUp": {
        event.preventDefault();
        const next = event.key === "ArrowDown" ? at + 1 : at - 1;
        if (next >= 0 && next < plan.paths.length) rowAt(next)?.focus();
        break;
      }
      // Enter only, as on the row: Space opens the menu through the chip's own click on key-up (onOpen).
      case "Enter":
        event.preventDefault();
        setMenu({ kind: "CHIP", key: path.viewpoints[chip]!.key });
        break;
      case "Escape":
        event.preventDefault();
        if (anyPicked) cancelCombine();
        else rowButtons.current.get(path.key)?.focus();
        break;
      default:
        break;
    }
  };

  /** Task 77: a drag lands, on the plan as it is now (each change through the model; a refusal is reported as for the menus). */
  const land = (dragged: Dragged, target: StartDropTarget): void => {
    const now = current.current;
    const sent = (action: PathPlanAction): PathPlanRefusal | null => {
      const refusal = now.dispatch(action);
      if (refusal !== null) now.onRefusal(refusal, action);
      return refusal;
    };
    if (target.kind !== "GAP") {
      const into = target.kind === "PATH" ? target.key : target.pathKey;
      if (dragged.kind === "CHIP") {
        sent({ type: "MOVE_CHIP", chipKey: dragged.key, toPathKey: into });
        return;
      }
      // A path onto another: both picked, then combined, as "Combine with…" does; a refused combine leaves nothing picked.
      if (now.plan.selected.length > 0) now.dispatch({ type: "CLEAR_SELECTION" });
      now.dispatch({ type: "SELECT", key: dragged.key });
      now.dispatch({ type: "SELECT", key: into });
      if (sent({ type: "COMBINE_SELECTED" }) !== null) now.dispatch({ type: "CLEAR_SELECTION" });
      return;
    }
    if (dragged.kind === "PATH") {
      const from = now.plan.paths.findIndex((path) => path.key === dragged.key);
      sent({ type: "MOVE", key: dragged.key, to: target.index > from ? target.index - 1 : target.index });
      return;
    }
    // A chip onto a gap: its own path (made right under its path, Task 65), then moved to the gap's place: right above the
    // path that was below the gap (the chip's own path when the gap is just above it), or last.
    const own: PathPlanAction = { type: "MOVE_CHIP", chipKey: dragged.key, toPathKey: "NEW" };
    const after = pathPlanReduce(now.plan, own).plan;
    if (sent(own) !== null || after === now.plan) return;
    const madeAt = after.paths.findIndex((path) => path.viewpoints.length === 1 && path.viewpoints[0]!.key === dragged.key);
    if (madeAt < 0) return;
    const below = now.plan.paths[target.index];
    const belowAt = below === undefined ? -1 : below.key === dragged.pathKey ? madeAt - 1 : after.paths.findIndex((path) => path.key === below.key);
    const to = belowAt < 0 ? after.paths.length - 1 : belowAt > madeAt ? belowAt - 1 : belowAt;
    if (to !== madeAt) sent({ type: "MOVE", key: after.paths[madeAt]!.key, to });
  };

  /**
   * Task 77: a press that may become a drag. Only a mouse's main button, never on a phone; touch and pen press as before. The
   * drag starts once the pointer has moved DRAG_START_PX; from then on the page follows the pointer until it is let go
   * (landing), Escape, or the browser taking the pointer back (a cancel). The release's click then presses nothing.
   */
  const pressToDrag = (event: ReactPointerEvent<HTMLElement>, dragged: Dragged): void => {
    if (event.pointerType !== "mouse" || event.button !== 0 || narrow) return;
    dragEnd.current?.(true);
    const { pointerId, clientX: x, clientY: y } = event;
    let started = false;
    /** The aim last drawn, as text (null: none yet): the list is drawn again only when it changes, not on every move of the mouse. */
    let drawn: string | null = null;
    const aimAt = (moved: PointerEvent): StartDropTarget | null => aimOf(dragged, dropTargetOf(elementUnder(moved)), current.current.plan);
    const onMove = (moved: PointerEvent): void => {
      if (moved.pointerId !== pointerId) return;
      if (!started) {
        if (Math.hypot(moved.clientX - x, moved.clientY - y) < DRAG_START_PX) return;
        started = true;
        setMenu(null);
      }
      moved.preventDefault();
      const aim = aimAt(moved);
      const seen = JSON.stringify(aim);
      if (seen === drawn) return;
      drawn = seen;
      setDrag({ dragged, aim });
    };
    const onUp = (released: PointerEvent): void => {
      if (released.pointerId !== pointerId) return;
      const was = started;
      end(true);
      if (!was) return;
      swallowNextClick();
      const aim = aimAt(released);
      if (aim !== null) land(dragged, aim);
    };
    const onCancel = (cancelled: PointerEvent): void => {
      if (cancelled.pointerId === pointerId) end(true);
    };
    const onKey = (pressed: globalThis.KeyboardEvent): void => {
      if (pressed.key !== "Escape" || !started) return;
      pressed.preventDefault();
      end(true);
    };
    const onBlur = (): void => end(true);
    const end = (draw: boolean): void => {
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerup", onUp);
      document.removeEventListener("pointercancel", onCancel);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", onBlur);
      if (dragEnd.current === end) dragEnd.current = null;
      if (draw && started) setDrag(null);
    };
    document.addEventListener("pointermove", onMove);
    document.addEventListener("pointerup", onUp);
    document.addEventListener("pointercancel", onCancel);
    document.addEventListener("keydown", onKey);
    window.addEventListener("blur", onBlur);
    dragEnd.current = end;
  };

  /** Task 77: what one row shows of the drag under way. */
  const rowDrag = (path: PlanPath, at: number): RowDrag | null => {
    if (drag === null) return null;
    const { dragged, aim } = drag;
    const words = (): string => {
      const key = dropLabelOf(dragged.kind, aim);
      return key === null ? "" : t(catalog, key);
    };
    const overPath = aim === null || aim.kind === "GAP" ? null : aim.kind === "PATH" ? aim.key : aim.pathKey;
    const gapAt = (index: number): Readonly<{ index: number; over: string | null }> =>
      ({ index, over: aim?.kind === "GAP" && aim.index === index ? words() : null });
    return {
      dragged: dragged.kind === "PATH" && dragged.key === path.key,
      chipKey: dragged.kind === "CHIP" && dragged.pathKey === path.key ? dragged.key : null,
      over: overPath === path.key ? words() : null,
      gaps: at + 1 === plan.paths.length ? [gapAt(at), gapAt(at + 1)] : [gapAt(at)]
    };
  };

  const pathMenu = (path: PlanPath, at: number): ReactNode => {
    if (menu?.kind !== "PATH" || menu.key !== path.key) return null;
    const n = at + 1;
    const items: StartMenuItem[] = [{
      id: "rewrite", label: t(catalog, "v4.start.menu.rewrite"),
      onChoose: () => { setMenu(null); setEditing(path.key); }
    }];
    // Finding 21: on the choosing card a press picks and the pile joins, so "Combine with…" is a dig's only.
    if (canCombine && !pick) {
      items.push({
        id: "combine", label: t(catalog, "v4.start.menu.combineWith"),
        onChoose: () => {
          setMenu(null);
          if (plan.selected.length > 0) dispatch({ type: "CLEAR_SELECTION" });
          dispatch({ type: "SELECT", key: path.key, picking: true });
          focusWish.current = { key: path.key };
        }
      });
    }
    if (path.viewpoints.length > 1) items.push({ id: "split", label: t(catalog, "v4.start.menu.split"), onChoose: () => split(path, at) });
    const moveTo = (to: number) => (): void => {
      setMenu(null);
      send({ type: "MOVE", key: path.key, to });
      focusWish.current = { key: path.key };
    };
    items.push(
      { id: "up", label: t(catalog, "v4.start.menu.moveUp"), disabled: at === 0, onChoose: moveTo(at - 1) },
      { id: "down", label: t(catalog, "v4.start.menu.moveDown"), disabled: at === plan.paths.length - 1, onChoose: moveTo(at + 1) },
      {
        id: "remove", label: t(catalog, "v4.start.menu.remove"),
        onChoose: () => {
          setMenu(null);
          focusWish.current = send({ type: "REMOVE", key: path.key }) === null ? { index: at } : { key: path.key };
        }
      }
    );
    // The row's line (its button and ⋯) opens and shuts the menu itself, so a press there is not "outside".
    // The row's title (its button) and its ⋯ open and shut the menu themselves, so a press anywhere on the row is not "outside".
    const opener = rowButtons.current.get(path.key)?.closest<HTMLElement>("li[data-path-key]") ?? null;
    return <V4StartMenu label={t(catalog, "v4.start.row.more", { n })} items={items} onClose={closeMenu} opener={opener} />;
  };

  const chipMenu = (path: PlanPath, at: number): Readonly<{ chipKey: string; node: ReactNode }> | null => {
    if (menu?.kind !== "CHIP") return null;
    const viewpoint = path.viewpoints.find((one) => one.key === menu.key);
    if (viewpoint === undefined) return null;
    const moved = (action: PathPlanAction, wish: FocusWish) => (): void => {
      setMenu(null);
      focusWish.current = send(action) === null ? wish : { chip: viewpoint.key };
    };
    const items: StartMenuItem[] = plan.paths.flatMap((other, index) => other.key === path.key ? [] : [{
      id: `to:${other.key}`, label: t(catalog, "v4.start.chipMenu.moveTo", { n: index + 1 }),
      onChoose: moved({ type: "MOVE_CHIP", chipKey: viewpoint.key, toPathKey: other.key }, { index })
    }]);
    items.push(
      { id: "own", label: t(catalog, "v4.start.chipMenu.ownPath"), onChoose: moved({ type: "MOVE_CHIP", chipKey: viewpoint.key, toPathKey: "NEW" }, { index: at + 1 }) },
      { id: "remove", label: t(catalog, "v4.start.chipMenu.remove"), onChoose: moved({ type: "REMOVE", key: viewpoint.key }, { index: at }) }
    );
    return {
      chipKey: viewpoint.key,
      node: (
        <V4StartMenu
          label={t(catalog, "v4.start.chipMenu.label", { title: chipText(viewpoint) })}
          items={items}
          onClose={closeMenu}
          opener={chipButtons.current.get(viewpoint.key) ?? null}
        />
      )
    };
  };

  const snapClass = reduced ? "v4Highlight" : "ap-snap a4StartRow--snap";
  const list = (
    <ol className={drag === null ? "cards ap-list rise a4StartList" : "cards ap-list rise a4StartList a4StartList--dragging"}>
      {plan.paths.map((path, at) => (
        <V4StartRow
          key={path.key}
          path={path}
          at={at}
          count={plan.paths.length}
          catalog={catalog}
          locale={locale}
          narrow={narrow}
          combining={combining}
          picked={plan.selected.includes(path.key)}
          tick={props.ticks === true ? tickOf(path) : undefined}
          selected={plan.selected}
          menu={pathMenu(path, at)}
          chipMenu={chipMenu(path, at)}
          menuOpen={menu?.kind === "PATH" && menu.key === path.key}
          editing={editing === path.key}
          snapClass={snap.includes(path.key) ? snapClass : null}
          onPress={() => pressRow(path, at)}
          onRowKey={(event) => onRowKey(event, path, at)}
          onMore={() => setMenu(menu?.kind === "PATH" && menu.key === path.key ? null : { kind: "PATH", key: path.key })}
          onRewrite={() => { setMenu(null); setEditing(path.key); }}
          onSplit={() => split(path, at)}
          onReword={(keep) => { send(keep ? { type: "KEEP_WORDING", key: path.key } : { type: "REWORD", key: path.key }); }}
          onSave={(title, question) => {
            if (send({ type: "REWRITE", key: path.key, title, question }) !== null) return;
            setEditing(null);
            focusWish.current = { index: at };
          }}
          onCancelEdit={() => { setEditing(null); focusWish.current = { key: path.key }; }}
          onChip={(chipKey) => setMenu(menu?.kind === "CHIP" && menu.key === chipKey ? null : { kind: "CHIP", key: chipKey })}
          onChipKey={(event, chip) => onChipKey(event, path, at, chip)}
          rowRef={(element) => { if (element === null) rowButtons.current.delete(path.key); else rowButtons.current.set(path.key, element); }}
          chipRef={(chipKey, element) => { if (element === null) chipButtons.current.delete(chipKey); else chipButtons.current.set(chipKey, element); }}
          onGripDown={narrow ? undefined : (event) => pressToDrag(event, { kind: "PATH", key: path.key, pathKey: path.key })}
          onChipDown={narrow ? undefined : (event, chipKey) => pressToDrag(event, { kind: "CHIP", key: chipKey, pathKey: path.key })}
          drag={rowDrag(path, at)}
          threaded={firstPicked >= 0 && at >= firstPicked}
          viewpointsOpen={unfolded.has(path.key)}
          onViewpoints={() => unfold(path.key, !unfolded.has(path.key))}
        />
      ))}
    </ol>
  );
  if (!pick) return list;
  return (
    <>
      {list}
      <V4StartPile {...props} />
    </>
  );
}
