"use client";

/*
 * A part of a page with threads behind it (build/app/gen.js flowJs): the host holds a canvas.flow; the threads meet at the
 * element marked data-flow-focus and dim behind anything marked data-quiet. Used by the sign-in shell's side and the
 * landing page.
 */
import { useEffect, useRef, type ElementType, type JSX, type ReactNode, type HTMLAttributes } from "react";
import { startThreads } from "./threads.mjs";

export function ThreadsHost({ as: Tag = "div", density = 0.5, className, children, ...rest }: {
  as?: ElementType; density?: number; className?: string; children?: ReactNode;
} & HTMLAttributes<HTMLElement>): JSX.Element {
  const host = useRef<HTMLElement | null>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const h = host.current, c = canvas.current;
    if (h === null || c === null || typeof c.getContext !== "function" || c.getContext("2d") === null) return;
    let threads: ReturnType<typeof startThreads> | null = null;
    try {
      threads = startThreads({
        host: h, cvs: c, focus: h.querySelector("[data-flow-focus]") ?? h, lands: [], tall: false, dens: density,
        quiet: [["[data-quiet]", 22, 0.66]]
      });
    } catch {
      threads = null; // a browser without what the threads need shows the part without them
    }
    return () => threads?.destroy();
  }, [density]);
  return (
    <Tag ref={host} className={`flowHost${className ? ` ${className}` : ""}`} data-flow={density} {...rest}>
      <canvas ref={canvas} className="flow" aria-hidden="true" />
      {children}
    </Tag>
  );
}
