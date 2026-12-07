"use client";

/*
 * The reader's `auth` catalogue for the client-only auth routes (/enroll-mfa and its /verify-email entry), SERVED WITH
 * THE SERVER RENDER by those routes' layouts (FIX-DEBATE-CATALOGS follow-up 4, review F5). It replaces 35 client
 * `import()` chunks behind an English first state, so the enrolment page paints in the reader's locale on its first
 * render and never falls back to English when a chunk fails.
 *
 * In a file of its own (phone loading, 7 Dec 2026): the root layout mounts this provider on every page. Read from the
 * sign-in shell's file, it brought the shell, its threads and the sign-in pages' English lines to every page. The hook
 * that reads the catalogue (and falls back to those English lines) stays in components/AuthShell.tsx.
 */
import { createContext, type ReactNode } from "react";
import type { MessageCatalog } from "@/lib/i18n/translate";

export const AuthCatalogContext = createContext<MessageCatalog | null>(null);

export function AuthCatalogProvider({ catalog, children }: { catalog: MessageCatalog; children: ReactNode }) {
  return <AuthCatalogContext.Provider value={catalog}>{children}</AuthCatalogContext.Provider>;
}
