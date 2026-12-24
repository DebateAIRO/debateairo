import { PREVIEW_V2_FINAL_SEATS } from "@debateai/providers";

/**
 * Debate shape (spec §3.3 steps 2–3) — who writes what. Positions go to DIFFERENT makers, the opener-rotation seat
 * first; a position whose maker sits out goes to a maker without one, else to one that already argues one. A point,
 * reply or defence is written by a maker other than the one it answers, rotating.
 */
export function shapeSeatOrder<T extends Readonly<{ main: Readonly<{ maker: string }> }>>(seats: readonly T[]): readonly T[] {
  const seen = new Set<string>();
  const first: T[] = [];
  const rest: T[] = [];
  for (const seat of seats) {
    if (seen.has(seat.main.maker)) rest.push(seat); else { seen.add(seat.main.maker); first.push(seat); }
  }
  return Object.freeze([...first, ...rest]);
}

export type ShapeHandOver = Readonly<{ kind: "SWAP" | "SHARE"; withIndex: number }> | Readonly<{ kind: "NONE" }>;

export function shapeHandOverRoot(input: Readonly<{ makers: readonly string[]; rootCount: number; rootIndex: number; sitsOut: (index: number) => boolean }>): ShapeHandOver {
  const arguing = new Set(input.makers.slice(0, input.rootCount).filter((_maker, index) => index !== input.rootIndex && !input.sitsOut(index)));
  for (let index = input.rootCount; index < input.makers.length; index += 1) {
    if (!input.sitsOut(index) && !arguing.has(input.makers[index]!)) return Object.freeze({ kind: "SWAP", withIndex: index });
  }
  for (let step = 1; step < input.rootCount; step += 1) {
    const index = (input.rootIndex + step) % input.rootCount;
    if (!input.sitsOut(index)) return Object.freeze({ kind: "SHARE", withIndex: index });
  }
  return Object.freeze({ kind: "NONE" });
}

/**
 * R22 (owner ruling 2026-10-30, "Yes, use the spare debater") — THE SPARE DEBATER A POSITION IS HANDED TO WHEN ITS
 * ANSWER WAS REFUSED AFTER EVERY REPAIR: the SWAP `shapeHandOverRoot` makes for a position whose maker sits out, among
 * the seats no position uses that may take it (`takes`: up, not sitting out, never refused a position, arguing no other
 * position) and whose maker is none of the refused seat's (`refusedMakers`). Never a SHARE: a seat that already argues
 * a position is no spare. Null when no spare is left (today's opening has none: every seat argues), so the refusal
 * fails the debate as today.
 */
export function shapeSpareForRefusedRoot(input: Readonly<{ makers: readonly string[]; rootCount: number; rootIndex: number;
  sitsOut: (index: number) => boolean; refusedMakers: readonly string[]; takes: (index: number) => boolean }>): number | null {
  const handOver = shapeHandOverRoot({ makers: input.makers, rootCount: input.rootCount, rootIndex: input.rootIndex,
    sitsOut: (index) => index < input.rootCount ? input.sitsOut(index)
      : !input.takes(index) || input.refusedMakers.includes(input.makers[index]!) });
  return handOver.kind === "SWAP" ? handOver.withIndex : null;
}

/**
 * V4 start step, Task 45 (spec 2026-11-03 §4.3; Review Focus 3) — WHO TAKES A PATH'S ROOT WHEN ITS ANSWER WAS REFUSED: the
 * first seat, scanning the seats no root uses (rootCount onwards), then the other roots' seats in turn after this one,
 * that does not sit out, may take it (`takes`), and whose maker is neither a refused one's (`refusedMakers`) nor the
 * root's own seat's. Unlike `shapeSpareForRefusedRoot`, a seat arguing another root may take it: a run can have more
 * paths than makers. Null when none may: the path then ends without its root.
 */
export function pathsRootHandOver(input: Readonly<{ makers: readonly string[]; rootCount: number; rootIndex: number;
  sitsOut: (index: number) => boolean; refusedMakers: readonly string[]; takes: (index: number) => boolean }>): number | null {
  const ownMaker = input.makers[input.rootIndex];
  const open = (index: number): boolean => !input.sitsOut(index) && input.takes(index)
    && !input.refusedMakers.includes(input.makers[index]!) && input.makers[index] !== ownMaker;
  for (let index = input.rootCount; index < input.makers.length; index += 1) {
    if (open(index)) return index;
  }
  for (let step = 1; step < input.rootCount; step += 1) {
    const index = (input.rootIndex + step) % input.rootCount;
    if (open(index)) return index;
  }
  return null;
}

/**
 * R22 (owner ruling 2026-10-30) — A RESUMED RUN KEEPS ITS SPARE: the seat no position uses whose member answered root
 * `rootIndex`'s site on an earlier pass (`answeredBy`, the replay book's routes), when no member of the root's own seat
 * did; null otherwise. The root is handed to it before any call, so the refused member is never asked again and the
 * spare's answer is replayed from the record, not bought twice.
 */
export function shapeSpareThatAnswered(input: Readonly<{ seatRefs: readonly (readonly string[])[]; rootCount: number;
  rootIndex: number; answeredBy: readonly string[]; sitsOut: (index: number) => boolean }>): number | null {
  const answered = (index: number): boolean => input.seatRefs[index]!.some((ref) => input.answeredBy.includes(ref));
  if (input.seatRefs[input.rootIndex] === undefined || answered(input.rootIndex)) return null;
  for (let index = input.rootCount; index < input.seatRefs.length; index += 1) {
    if (answered(index) && !input.sitsOut(index)) return index;
  }
  return null;
}

export function shapeWriterSeat(input: Readonly<{ seatMakers: readonly string[]; avoidMakers: readonly string[];
  preferMaker: string | null; offset: number; sitsOut: (index: number) => boolean }>): number | null {
  const count = input.seatMakers.length;
  const open = (index: number): boolean => !input.sitsOut(index) && !input.avoidMakers.includes(input.seatMakers[index]!);
  const at = (step: number): number => (((input.offset + step) % count) + count) % count;
  if (input.preferMaker !== null) {
    for (let step = 0; step < count; step += 1) {
      const index = at(step);
      if (open(index) && input.seatMakers[index] === input.preferMaker) return index;
    }
  }
  for (let step = 0; step < count; step += 1) {
    const index = at(step);
    if (open(index)) return index;
  }
  return null;
}

/**
 * A one-company debate's leg writer (every seat is one company's): the first seat, rotating as `shapeWriterSeat`, whose member is not
 * the one that wrote what the leg answers (`avoidRef`), preferring `preferRef` (a defence: its point's own writer); when no other is up,
 * that same seat (the one model takes every seat). Null only when every seat sits out.
 */
export function oneCompanyWriterSeat(input: Readonly<{ seatRefs: readonly string[]; avoidRef: string | null; preferRef: string | null;
  offset: number; sitsOut: (index: number) => boolean }>): number | null {
  const rotating = { seatMakers: input.seatRefs, preferMaker: input.preferRef, offset: input.offset, sitsOut: input.sitsOut };
  return shapeWriterSeat({ ...rotating, avoidMakers: input.avoidRef === null ? [] : [input.avoidRef] })
    ?? shapeWriterSeat({ ...rotating, avoidMakers: [] });
}

/** The distinct makers among the seats that do not sit out: the most positions the shape can argue (spec §3.3 step 2). */
export function shapeDistinctMakers<T extends Readonly<{ main: Readonly<{ maker: string }> }>>(seats: readonly T[], sitsOut: (seat: T) => boolean): number {
  return new Set(seats.filter((seat) => !sitsOut(seat)).map((seat) => seat.main.maker)).size;
}

/**
 * Task 13 fix round 1 (spec §3.3 step 3: a leg is written by a maker other than the one it answers) — the bar a shaped
 * leg puts on WHO may answer it: every member of the writer's seat (its main and its backup) and any cheaper maker a
 * refused call moves to (B9). Undefined when nothing is to be avoided (today's call: no rule).
 */
export function shapeMakerBar(avoidMakers: readonly (string | null | undefined)[]):
  ((member: Readonly<{ maker: string }>) => boolean) | undefined {
  const barred = avoidMakers.filter((maker): maker is string => typeof maker === "string" && maker !== "");
  return barred.length === 0 ? undefined : (member) => !barred.includes(member.maker);
}

/**
 * Final review M-1 (owner principle: positions argued by different AIs) — the bar a shaped ROOT puts on who may answer
 * it: never a maker that already answered ANOTHER root (`otherRootMakers`, read each time a member is weighed, so a root
 * answered meanwhile counts), for its main, its backup and a cheaper maker a refused call moves to (B9). Its own seat's
 * maker always stays allowed: a SHARE hand-over puts one seat in two positions by design.
 */
export function shapeRootMakerBar(ownMaker: string, otherRootMakers: () => readonly (string | null | undefined)[]):
  (member: Readonly<{ maker: string }>) => boolean {
  return (member) => member.maker === ownMaker || !otherRootMakers().includes(member.maker);
}

/** One AI as the ordered list of checkers reads it: the ref it is asked under, and its model. */
export type ListedChecker = Readonly<{ providerRef: string; model: string }>;
/** The same, with its company. */
export type CheckerOfACompany = ListedChecker & Readonly<{ maker: string }>;

/**
 * WHO CHECKS ONE THING IN A ONE-COMPANY DEBATE (a point, or an answer), IN THE ORDER THEY ARE ASKED. The first is asked; one that
 * cannot answer is passed over and the next is asked; when none is left the thing stays unchecked. In order:
 *  1. who already answered this same check in an earlier copy of the debate (`answeredHere`), so its paid answer is used and nothing
 *     is bought twice;
 *  2. the AIs of other companies that can be asked now (`otherCompanies`), first asked first;
 *  3. the company's AIs of another model than the writer's, the model named by `firstModel` before the rest;
 *  4. the writer's own model, the writer's own ref first.
 * Each AI is listed once. Everything is kept per AI (its ref), never per company: every AI of the debate may be one company's.
 */
export function oneCompanyCheckersOf<T extends ListedChecker>(input: Readonly<{
  otherCompanies: readonly T[];
  company: readonly T[];
  writer: ListedChecker;
  firstModel?: string;
  answeredHere?: readonly string[];
  passedOver?: (providerRef: string) => boolean;
}>): readonly T[] {
  const { writer } = input;
  const otherModels = input.company.filter((member) => member.model !== writer.model);
  const sameModel = input.company.filter((member) => member.model === writer.model);
  const inOrder = [
    ...input.otherCompanies,
    ...otherModels.filter((member) => member.model === input.firstModel), ...otherModels.filter((member) => member.model !== input.firstModel),
    ...sameModel.filter((member) => member.providerRef === writer.providerRef),
    ...sameModel.filter((member) => member.providerRef !== writer.providerRef)
  ];
  const answered = (input.answeredHere ?? []).flatMap((ref) => inOrder.filter((member) => member.providerRef === ref));
  const listed = new Map<string, T>();
  for (const member of [...answered, ...inOrder]) {
    if (!listed.has(member.providerRef) && input.passedOver?.(member.providerRef) !== true) listed.set(member.providerRef, member);
  }
  return Object.freeze([...listed.values()]);
}

/**
 * A one-company debate's final seats (its paths' answers so far, its main answer and its story): every member is that company's, so the
 * two-company rule above never holds. The writer is the member with the final writer's model when the members hold it, else the first;
 * the checker is the first of the ordered list above: another model of the company where the members hold one (the final checker's
 * model first), else the writer itself. Such a check is never called a check by a second AI. Null only when there is no member.
 */
export function oneCompanyFinalSeatsOf<T extends CheckerOfACompany>(members: readonly T[]):
  Readonly<{ writer: T; checker: T }> | null {
  const writer = members.find((member) => member.model === PREVIEW_V2_FINAL_SEATS.writer) ?? members[0];
  if (writer === undefined) return null;
  const checker = oneCompanyCheckersOf({ otherCompanies: [], company: members, writer, firstModel: PREVIEW_V2_FINAL_SEATS.checker })[0] ?? writer;
  return Object.freeze({ writer, checker });
}
