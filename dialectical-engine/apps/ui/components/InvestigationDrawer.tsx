"use client";

import type { RefObject } from "react";
import type { DebateNode } from "@/lib/types";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import debateDrawersEnglish from "@/messages/en/debateDrawers.json";
import composeEnglish from "@/messages/en/compose.json";
import { useDialogSurface } from "@/components/dialogSurface";
import { I, State, Tile } from "@/components/ui/kit";

const RESOLUTIONS: { key: string; labelKey: string }[] = [
  { key: "contested", labelKey: "debateDrawers.investigation.contested" },
  { key: "strengthened", labelKey: "debateDrawers.investigation.strengthened" },
  { key: "refuted", labelKey: "debateDrawers.investigation.refuted" }
];

const STATUS_LABEL_KEYS: Record<string, string> = {
  working: "debateDrawers.investigation.investigating",
  contested: "debateDrawers.investigation.contested",
  strengthened: "debateDrawers.investigation.strengthened",
  refuted: "debateDrawers.investigation.refuted"
};

/** Stands in for the flagged words while the sentence around them is read from the catalogue (only they are AI text). */
const FLAGGED_SLOT = "⁣⁣";

export function InvestigationDrawer({
  node,
  status,
  flagged,
  onClose,
  onResolve,
  onClear,
  catalog = debateDrawersEnglish,
  composeCatalog = composeEnglish,
  returnFocusRef
}: {
  node: DebateNode | null;
  status: string;
  flagged?: string;
  onClose: () => void;
  onResolve: (status: string) => void;
  onClear: () => void;
  catalog?: MessageCatalog;
  /** The interface locale's `compose` catalogue: the scrutiny status table. */
  composeCatalog?: MessageCatalog;
  /** Where focus goes on close when the control that opened the drawer has left the page. */
  returnFocusRef?: RefObject<HTMLElement | null>;
}) {
  const dialogRef = useDialogSurface<HTMLElement>(onClose, returnFocusRef);
  // The scrutiny table's colours were the old look's; the design says the state with its mark and its word only, so the
  // compose catalogue that worded that table is no longer read here (the prop stays for the page's call).
  void composeCatalog;
  const currentLabel = t(catalog, STATUS_LABEL_KEYS[status] ?? STATUS_LABEL_KEYS.working);
  const resolved = status !== "working";
  // EU AI Act Art. 50(2): an AI claim and the words flagged in it are AI text; the question (the root claim) is the person's.
  const claimIsAi = node !== null && node.node_type !== "ROOT_CLAIM";
  const [flaggedBefore = "", flaggedAfter = ""] = t(catalog, "debateDrawers.investigation.flaggedSpan", { text: FLAGGED_SLOT }).split(FLAGGED_SLOT);

  const dialogName = t(catalog, "debateDrawers.investigation.title");
  return (
    <>
      <div className="scrim cl-over" onClick={onClose} />
      <aside ref={dialogRef} tabIndex={-1} className="drawer cl-d" role="dialog" aria-modal aria-label={dialogName}>
        {/* A Tab stop of its own: the body is what scrolls (keyboard audit 2026-11-12). */}
        <div className="stack g24 cl-dBody" data-drawer-body tabIndex={0} role="region" aria-label={dialogName}>
          {/* Nothing runs here: the claim waits for the person's own judgement, so its mark is the waiting one. */}
          <header className="cl-dh">
            <Tile icon="search" kind="ask" />
            <div className="stack g4 grow">
              <h2 className="h-sec">{dialogName}</h2>
              <State kind={resolved ? "done" : "wait"} data-scrutiny-status={status}>{currentLabel}</State>
            </div>
            <button type="button" className="ibtn bare" onClick={onClose} aria-label={t(catalog, "debateDrawers.common.close")}>
              <I.x />
            </button>
          </header>

          <div className="stack g8">
            <p className="sm mut">{t(catalog, "debateDrawers.investigation.flaggedClaim")}</p>
            <p className="q say plain" data-flagged-claim data-ai-generated={claimIsAi ? "true" : undefined}>{node?.claim ?? ""}</p>
            {flagged ? <p className="sm t2" data-flagged-span>{flaggedBefore}<span data-ai-generated={claimIsAi ? "true" : undefined}>{flagged}</span>{flaggedAfter}</p> : null}
          </div>

          <div className="stack g12">
            <h3 className="b">{t(catalog, "debateDrawers.investigation.resolution")}</h3>
            <p className="t2">{t(catalog, "debateDrawers.investigation.instructions")}</p>
            <div className="row g8" role="group" aria-label={t(catalog, "debateDrawers.investigation.resolution")}>
              {RESOLUTIONS.map((resolution) => {
                const active = status === resolution.key;
                return (
                  <button
                    key={resolution.key}
                    type="button"
                    className={active ? "btn sm" : "btn out sm"}
                    aria-pressed={active}
                    data-resolution={resolution.key}
                    onClick={() => onResolve(resolution.key)}
                  >
                    {t(catalog, resolution.labelKey)}
                  </button>
                );
              })}
            </div>
            {resolved ? (
              <div className="stack g12" data-investigation-final>
                <p className="sm" role="status">{t(catalog, "debateDrawers.investigation.recorded", { status: currentLabel })}</p>
                <button type="button" className="btn sm" onClick={onClear}>
                  {t(catalog, "debateDrawers.investigation.resolveAndClear")}
                </button>
              </div>
            ) : (
              <p className="sm mut">{t(catalog, "debateDrawers.investigation.awaitingJudgement")}</p>
            )}
          </div>
        </div>
      </aside>
    </>
  );
}
