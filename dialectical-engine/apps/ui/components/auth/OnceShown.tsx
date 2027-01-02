"use client";
import { useEffect, useRef } from "react";

/** Runs `then` once its screen is up: the screen that took the place of the step a person was at, whose secrets can go. */
export function OnceShown({ then }: Readonly<{ then: () => void }>): null {
  const run = useRef(then);
  run.current = then;
  useEffect(() => run.current(), []);
  return null;
}
