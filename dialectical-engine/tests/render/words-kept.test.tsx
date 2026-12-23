// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import english from "../../apps/ui/messages/en/v4.json" with { type: "json" };
import { V4WordsKept } from "../../apps/ui/components/v4/V4WordsKept.js";
import { addRefusedDig, dismissDig, resetDigUndo, type DigTypedWords } from "../../apps/ui/lib/v4/digUndo.js";
import { useWordsKept } from "../../apps/ui/lib/v4/wordsInBoxes.js";

/*
 * The words a page keeps to be copied: not said twice while a dig's note holds them, and never lost because one once did.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const WORDS: DigTypedWords = { of: "VIEW", text: "Rural towns differ." };
let host: HTMLDivElement;
let root: Root;
let keep: (more: readonly DigTypedWords[]) => void;
function Page() {
  const kept = useWordsKept();
  keep = kept.keep;
  return <V4WordsKept typed={kept.words} onClose={kept.forget} catalog={english} />;
}
const shown = (): string[] => [...host.querySelectorAll("textarea")].map((field) => field.value);
const note = (): number => addRefusedDig({ parentRunId: "p", runIds: [], message: "No.", typed: [{ ...WORDS }],
  dig: { target: { kind: "open", questions: [] }, mode: "quick", sendsAt: Date.now() } });

beforeEach(() => {
  resetDigUndo();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  act(() => root.render(<Page />));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  resetDigUndo();
});

it("a note held them before, and was closed before their box went: they are shown", () => {
  let id = 0;
  act(() => { id = note(); });
  act(() => dismissDig(id));
  act(() => keep([{ ...WORDS }]));
  expect(shown()).toEqual([WORDS.text]);
});

it("a note that holds them says them, and they are not said again once the person closed it", () => {
  let id = 0;
  act(() => { id = note(); });
  act(() => keep([{ ...WORDS }]));
  expect(shown()).toEqual([]);
  act(() => dismissDig(id));
  expect(shown()).toEqual([]);
});

it("typed again later, in a box that then goes: they are shown again, once", () => {
  let id = 0;
  act(() => { id = note(); });
  act(() => keep([{ ...WORDS }]));
  act(() => dismissDig(id));
  act(() => keep([{ ...WORDS }]));
  expect(shown()).toEqual([WORDS.text]);
  act(() => keep([{ ...WORDS }]));
  expect(shown()).toEqual([WORDS.text]);
});
