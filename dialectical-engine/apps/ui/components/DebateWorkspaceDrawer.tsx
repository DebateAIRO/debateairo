"use client";

import type { DebateDetail, SingleShotResult } from "@/lib/types";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import debateDrawersEnglish from "@/messages/en/debateDrawers.json";
import { useDialogSurface } from "@/components/dialogSurface";
import { I, Tile } from "@/components/ui/kit";

/** Which model, worker and prompt made an artifact, as parts side by side (the design writes no middle dots). */
function Provenance({ provenance }: { provenance: Record<string, unknown> }) {
  const parts = [provenance.model_id, provenance.worker_id, provenance.prompt_id]
    .filter((part): part is string => typeof part === "string" && part !== "");
  return parts.length === 0 ? null : (
    <p className="mut cl-parts">{parts.map((part) => <span key={part}>{part}</span>)}</p>
  );
}

function sideKey(side: "pro" | "con" | "balanced"): "debateDrawers.workspace.sidePro" | "debateDrawers.workspace.sideCon" | "debateDrawers.workspace.sideBalanced" {
  return side === "pro" ? "debateDrawers.workspace.sidePro" : side === "con" ? "debateDrawers.workspace.sideCon" : "debateDrawers.workspace.sideBalanced";
}

export function DebateWorkspaceDrawer({
  debate,
  singleShot,
  onClose,
  catalog = debateDrawersEnglish
}: {
  debate: DebateDetail;
  singleShot: SingleShotResult | null;
  onClose: () => void;
  catalog?: MessageCatalog;
}) {
  const dialogRef = useDialogSurface<HTMLElement>(onClose);
  const dialogName = t(catalog, "debateDrawers.workspace.ariaLabel");
  return (
    <>
      <div className="scrim cl-over" onClick={onClose} />
      <aside ref={dialogRef} tabIndex={-1} className="drawer cl-d" role="dialog" aria-modal aria-label={dialogName}>
        {/* A Tab stop of its own: the body is what scrolls (keyboard audit 2026-11-12). */}
        <div className="stack g24 cl-dBody" data-drawer-body tabIndex={0} role="region" aria-label={dialogName}>
          <header className="cl-dh">
            <Tile icon="doc" />
            <div className="stack g4 grow">
              <h2 className="h-sec">{t(catalog, "debateDrawers.workspace.title")}</h2>
            </div>
            <button type="button" className="ibtn bare" onClick={onClose} aria-label={t(catalog, "debateDrawers.common.close")}>
              <I.x />
            </button>
          </header>

          {debate.analyzer_runs.length ? (
            <section className="stack g8">
              <h3 className="b">{t(catalog, "debateDrawers.workspace.analyzers")}</h3>
              <ul className="rows sm cl-recs">
                {debate.analyzer_runs.map((run) => (
                  <li key={run.id}>
                    <div className="row g8"><h4 className="b">{run.analyzer_type}</h4><span className="tag">{run.status}</span></div>
                    <p className="t2" data-ai-generated={run.output.findings?.[0] ? "true" : undefined}>{run.output.findings?.[0] || t(catalog, "debateDrawers.workspace.noFinding")}</p>
                    <Provenance provenance={run.provenance} />
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {debate.agent_runs.length ? (
            <section className="stack g8">
              <h3 className="b">{t(catalog, "debateDrawers.workspace.agentBreakdown")}</h3>
              <ul className="rows sm cl-recs">
                {debate.agent_runs.map((run) => (
                  <li key={run.id}>
                    <div className="row g8"><h4 className="b">{run.agent_name || run.role || run.id}</h4><span className="tag">{run.status}</span></div>
                    <p className="t2" data-ai-generated={run.summary ? "true" : undefined}>{run.summary || run.agent.description || t(catalog, "debateDrawers.workspace.noSummary")}</p>
                    {run.skills_used.length ? (
                      <p className="mut">{t(catalog, "debateDrawers.workspace.skills", { skills: run.skills_used.map((s) => s.name || s.id).join(", ") })}</p>
                    ) : null}
                    <div className="grid2 cl-wsCols">
                      <div className="stack g4">
                        <p className="stance pro">{t(catalog, "debateDrawers.workspace.pros", { count: run.pros.length })}</p>
                        <ul className="stack g4" data-ai-generated="true">
                          {run.pros.map((item) => (
                            <li key={item} className="t2">{item}</li>
                          ))}
                        </ul>
                      </div>
                      <div className="stack g4">
                        <p className="stance con">{t(catalog, "debateDrawers.workspace.cons", { count: run.cons.length })}</p>
                        <ul className="stack g4" data-ai-generated="true">
                          {run.cons.map((item) => (
                            <li key={item} className="t2">{item}</li>
                          ))}
                        </ul>
                      </div>
                    </div>
                    <Provenance provenance={run.provenance} />
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {singleShot ? (
            <section className="stack g8">
              <h3 className="b">{t(catalog, "debateDrawers.workspace.singleShot")}</h3>
              <p className="t2" data-ai-generated="true">{singleShot.final_text}</p>
              <p className="sm mut cl-parts">
                {t(catalog, "debateDrawers.workspace.singleShotWinner", { model: singleShot.model_id, side: t(catalog, sideKey(singleShot.global_winner.side)) })
                  .split(/\s+·\s+/u).map((part, index) => <span key={index}>{part}</span>)}
              </p>
            </section>
          ) : null}

          {!debate.analyzer_runs.length && !debate.agent_runs.length && !singleShot ? (
            <p className="t2">{t(catalog, "debateDrawers.workspace.empty")}</p>
          ) : null}
        </div>
      </aside>
    </>
  );
}
