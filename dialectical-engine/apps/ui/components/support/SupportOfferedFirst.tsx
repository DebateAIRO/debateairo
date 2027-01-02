"use client";

import type { ReactNode, ReactElement } from "react";
import { SupportOfferedFirstAnswer } from "./availability.js";

/** Hands the server's answer to "is support offered here" to everything under it (see availability.ts). */
export function SupportOfferedFirst({ answer, children }: Readonly<{ answer: boolean | null; children: ReactNode }>): ReactElement {
  return <SupportOfferedFirstAnswer.Provider value={answer}>{children}</SupportOfferedFirstAnswer.Provider>;
}
