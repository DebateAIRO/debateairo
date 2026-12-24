import { createContext, useContext } from "react";

/** An answer to "whose session is this?" that takes longer than this leaves the page in doubt: most answers are in long before. */
export const SESSION_ANSWER_LATE_MS = 1_000;

/**
 * True while this browser holds another session than the one the page shows, and the server has not said in time whose it is
 * (./usePageSession.ts). Whoever draws a page that follows its session provides it; a part further down that shows what is one person's
 * shows none of it meanwhile. What is typed stays: most often it is the same person with a new session.
 */
export const SessionDoubt = createContext(false);
export const useSessionDoubt = (): boolean => useContext(SessionDoubt);
