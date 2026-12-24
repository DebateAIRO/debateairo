import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { onlyTyped, type DigTypedWords } from "./digUndo.js";

/*
 * What the person has typed in the boxes a page shows. Each box that holds typed words says so while it is on the page, so a new drawing
 * that takes the box away can hand its words over instead of losing them. Memory only: nothing is stored or sent.
 */
type Box = () => readonly DigTypedWords[];
const boxes = new Set<Box>();

/** This component holds words the person typed (`words`: only theirs, never a text the page wrote; or how to ask for them), for as long as it is on the page. */
export function useWordsInBox(words: readonly DigTypedWords[] | Box): void {
  const latest = useRef(words);
  useLayoutEffect(() => { latest.current = words; });
  useLayoutEffect(() => {
    const box: Box = () => (typeof latest.current === "function" ? latest.current() : latest.current);
    boxes.add(box);
    return () => { boxes.delete(box); };
  }, []);
}

/** Whether any box, also one closed with its words kept for later, holds words the person typed. */
export function anyWordsInBoxes(): boolean {
  return [...boxes].some((box) => box().some((words) => words.text.trim() !== ""));
}

/** Runs `draw`, which must be on screen when it returns, and gives the words that no box holds any more. */
export function wordsLostTo(draw: () => void): readonly DigTypedWords[] {
  const before = [...boxes].flatMap((box) => box());
  draw();
  const still = new Set([...boxes].flatMap((box) => box()).map((words) => words.text));
  return before.filter((words) => words.text.trim() !== "" && !still.has(words.text));
}

/**
 * The words a page keeps to be copied once their boxes went from it, until the person closes them (components/v4/V4WordsKept.tsx). A text kept
 * again is the newer one: closing a note that held it before says nothing of it. `ownOnly`: of a text half the page's, only their part stays.
 */
export function useWordsKept(): Readonly<{
  words: readonly DigTypedWords[]; keep: (more: readonly DigTypedWords[]) => void; ownOnly: () => void; forget: () => void;
}> {
  const [words, setWords] = useState<readonly DigTypedWords[]>([]);
  const keep = useCallback((more: readonly DigTypedWords[]): void => {
    if (more.length > 0) setWords((kept) => [...kept.filter((known) => !more.some((one) => one.text === known.text)), ...more]);
  }, []);
  const forget = useCallback((): void => setWords([]), []);
  const ownOnly = useCallback((): void => setWords((kept) => (kept.some((one) => one.own !== undefined) ? onlyTyped(kept) : kept)), []);
  return useMemo(() => ({ words, keep, ownOnly, forget }), [words, keep, ownOnly, forget]);
}
