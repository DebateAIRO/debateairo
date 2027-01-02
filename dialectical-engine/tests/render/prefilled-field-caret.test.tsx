// @vitest-environment jsdom
import { act, useRef } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useCaretAtEnd } from "../../apps/ui/components/billing/useCaretAtEnd.js";
import { lateIsNull } from "../../apps/ui/lib/lateIsNull.js";

/*
 * 2 Jan 2027: the checkout's "+40" came with the server's page, where a filled field has its caret at the start, so the digits typed after
 * a press on the label landed in front of it and the payment was refused.
 */
let root: Root | null = null;
beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true));
afterEach(() => { act(() => root?.unmount()); root = null; document.body.replaceChildren(); vi.unstubAllGlobals(); vi.useRealTimers(); });

function Form() {
  const form = useRef<HTMLFormElement>(null);
  useCaretAtEnd(form);
  return <form ref={form}><input id="phone" type="tel" defaultValue="+40" /><input id="name" defaultValue="Ana" /><input id="mail" type="email" defaultValue="a@b.ro" /><input id="tick" type="checkbox" /></form>;
}

it("puts the caret after what the server filled in, leaves the field a person is in, and takes no focus", () => {
  const box = document.createElement("div");
  box.innerHTML = renderToString(<Form />);
  document.body.append(box);
  const field = (id: string) => document.querySelector<HTMLInputElement>(`#${id}`)!;
  field("phone").setSelectionRange(0, 0);
  field("name").focus();
  field("name").setSelectionRange(1, 1);
  act(() => { root = hydrateRoot(box, <Form />); });
  expect([field("phone").selectionStart, field("phone").selectionEnd]).toEqual([3, 3]);
  expect(field("name").selectionStart).toBe(1);
  expect(document.activeElement).toBe(field("name"));
});

it("a page's read that is late is null, and one in time is its answer", async () => {
  vi.useFakeTimers();
  const late = lateIsNull(new Promise<string>((done) => { setTimeout(() => done("late"), 900); }), 600);
  const inTime = lateIsNull(new Promise<string>((done) => { setTimeout(() => done("in time"), 300); }), 600);
  await vi.advanceTimersByTimeAsync(1_000);
  expect([await late, await inTime]).toEqual([null, "in time"]);
});
