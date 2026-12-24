"use client";

import { useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useModalSurface } from "@/components/consent/modalSemantics";
import { useHideOutside } from "@/components/dialogSurface";
import { Tile } from "@/components/ui/kit";
import type { MessageCatalog } from "@/lib/i18n/translate";
import { AUTH_TITLE_ID } from "./AuthParts";
import { LockoutPrompt, type LockoutHead, type LockoutPromptClient } from "./LockoutPrompt";

export type RecoveryCodesCardProps = Readonly<{ catalog: MessageCatalog; onDone: () => void; client?: LockoutPromptClient }>;

/**
 * The reminder the sign-in page shows after a sign-in (LockoutPrompt, `moment="sign-in"`), as a dialog over the page the person is on. Nothing
 * is drawn while the account is checked, nor for an account that has codes.
 */
export function RecoveryCodesCard({ catalog, onDone, client }: RecoveryCodesCardProps) {
  return <LockoutPrompt moment="sign-in" catalog={catalog} onDone={onDone} {...(client === undefined ? {} : { client })}
    frame={(head, body) => (head === null ? null : <CardDialog head={head}>{body}</CardDialog>)} />;
}

function CardDialog({ head, children }: Readonly<{ head: LockoutHead; children: ReactNode }>) {
  const dialog = useRef<HTMLDivElement | null>(null);
  const title = useRef<HTMLHeadingElement | null>(null);
  useHideOutside(dialog);
  // Escape leaves the card alone: it can show codes that are said once. "Not now" and "Continue" are its ways out.
  useModalSurface(true, { containerRef: dialog, initialFocusRef: title, onClose: () => undefined });
  return createPortal((
    <div className="scrim pd-scrim" data-codes-card-scrim="">
      <div ref={dialog} tabIndex={-1} className="dlg stack g16" role="dialog" aria-modal="true" aria-labelledby={AUTH_TITLE_ID} data-codes-card="">
        <div className="row g12 v4MakePublicHead">
          <Tile icon={head.icon} kind="ask" />
          <h2 ref={title} tabIndex={-1} className="h-sec grow v4MakePublicTitle" id={AUTH_TITLE_ID}>{head.title}</h2>
        </div>
        {head.lede === undefined ? null : <p className="sm t2">{head.lede}</p>}
        <div className="stack g12">{children}</div>
      </div>
    </div>
  ), document.body);
}
