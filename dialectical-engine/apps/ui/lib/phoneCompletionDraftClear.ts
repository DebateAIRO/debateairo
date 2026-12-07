/*
 * Forgetting the phone-completion draft, and the count that tells a read in flight that the draft changed under it.
 *
 * In a file of its own (phone loading, 7 Dec 2026). Signing out forgets the draft, and the sign-out code is on every
 * page (the account menu). lib/phoneCompletionDraft.ts checks a draft against the ask's schemas, so reading the
 * forgetting from there sent every page those schemas and the library that runs them. That file still exports what is
 * here, and keeps the checking.
 */
export const PHONE_COMPLETION_DRAFT_KEY = 'debateai.phone-completion-draft.v1';

let revision = 0;

/** Grows with every write and every forgetting, so a read that started before can tell it is out of date. */
export function phoneDraftRevision(): number {
    return revision;
}

/** Called by the one function that writes the draft, right after the write. */
export function notePhoneDraftWritten(): void {
    revision++;
}

export function clearPhoneCompletionDraft(): void {
    revision++;
    try { if (typeof window !== 'undefined') window.sessionStorage.removeItem(PHONE_COMPLETION_DRAFT_KEY); } catch {}
}
