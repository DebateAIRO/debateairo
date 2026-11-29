"use client";

/*
 * What makes a screen answer the hand (build/app/gen.js liveJs): a card learns where the pointer is, so its two threads
 * meet there and it leans toward it; and a fold opens smoothly. It only sets style values on parts already in the markup.
 */
import { useEffect, useId, useState, type JSX, type ReactNode } from "react";
import { I } from "./kit";

/** Mounted once in the root layout: tells every `.card` and `[data-light]` where the pointer is (--mx, --my, --px, --py). */
export function LiveCards(): null {
  useEffect(() => {
    const move = (event: PointerEvent): void => {
      const target = event.target as Element | null;
      const card = target && typeof target.closest === "function" ? (target.closest(".card, [data-light]") as HTMLElement | null) : null;
      if (card === null) return;
      const r = card.getBoundingClientRect();
      const k = card.offsetWidth ? r.width / card.offsetWidth : 1;
      card.style.setProperty("--mx", `${Math.round((event.clientX - r.left) / k)}px`);
      card.style.setProperty("--my", `${Math.round((event.clientY - r.top) / k)}px`);
      card.style.setProperty("--px", (((event.clientX - r.left) / r.width) * 2 - 1).toFixed(2));
      card.style.setProperty("--py", (((event.clientY - r.top) / r.height) * 2 - 1).toFixed(2));
    };
    document.addEventListener("pointermove", move, { passive: true });
    return () => document.removeEventListener("pointermove", move);
  }, []);
  return null;
}

/** A fold: a heading that opens what is under it (kit.fold). Controlled when `open` and `onToggle` are given. */
export function Fold({ head, children, defaultOpen = false, open, onToggle, className }: {
  head: ReactNode; children: ReactNode; defaultOpen?: boolean; open?: boolean; onToggle?: (next: boolean) => void; className?: string;
}): JSX.Element {
  const [own, setOwn] = useState(defaultOpen);
  const isOpen = open ?? own;
  const id = useId();
  const toggle = (): void => {
    const next = !isOpen;
    if (open === undefined) setOwn(next);
    onToggle?.(next);
  };
  return (
    <div className={`fold${isOpen ? " open" : ""}${className ? ` ${className}` : ""}`}>
      <button type="button" className="foldH" aria-expanded={isOpen} aria-controls={id} onClick={toggle}>
        <span>{head}</span><I.chev />
      </button>
      <div className="foldB" id={id}><div>{children}</div></div>
    </div>
  );
}
