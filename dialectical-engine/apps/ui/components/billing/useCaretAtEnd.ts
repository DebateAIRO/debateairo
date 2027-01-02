"use client";
import { useEffect, type RefObject } from "react";

/**
 * A field that comes filled in with the page the server sends has its caret at the start, where a field filled in by a script has it at
 * the end. A press on the field's label, or the page's own move to it, then typed the digits of a phone in front of its "+40", and the
 * server refused the number. So each filled field of the form gets its caret at the end once, when the form arrives; a field a person is
 * already in is left alone, and nothing takes the focus.
 */
export function useCaretAtEnd(form: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    for (const field of form.current?.querySelectorAll<HTMLInputElement>("input") ?? []) {
      // Null for the kinds that have no caret to set (an email field, a tick box).
      if (field.value === "" || field.selectionStart === null || field === document.activeElement) continue;
      field.setSelectionRange(field.value.length, field.value.length);
    }
  }, [form]);
}
