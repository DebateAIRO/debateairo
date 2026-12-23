"use client";

import { useEffect, useRef, useState } from "react";
import { I } from "@/components/ui/kit";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { cancelWaiting, type CancelWaitingOutcome } from "@/lib/v4/cancelWaiting";

/*
 * "Cancel" on a debate or a dig that waits for its turn. One press, no question first: nothing was taken for it, and a question is kept.
 * Whatever comes of it, the page is told and reads the run again, so what it shows is always the server's own word.
 */
export function V4CancelWaiting({ runId, onOutcome, catalog, press = cancelWaiting }: Readonly<{
  runId: string;
  /** Told once per press, also when no clear answer came (the page then reads the run again). */
  onOutcome: (outcome: CancelWaitingOutcome) => void;
  catalog: MessageCatalog;
  press?: (runId: string) => Promise<CancelWaitingOutcome>;
}>) {
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const send = async (): Promise<void> => {
    setSending(true);
    setFailed(false);
    const outcome = await press(runId);
    if (!mounted.current) return;
    // Taken back or no longer waiting: the button stays pressed until the page's own read replaces it.
    if (outcome.kind === "FAILED") {
      setSending(false);
      setFailed(true);
    }
    onOutcome(outcome);
  };
  return (
    <div className="stack g8" data-wait-cancel="">
      <div className="row">
        <button type="button" className={`btn out sm m4Btn${sending ? " off mp-sPress" : ""}`} aria-disabled={sending ? "true" : undefined}
          aria-busy={sending ? "true" : undefined} onClick={() => { if (!sending) void send(); }}>{t(catalog, "v4.wait.cancel")}</button>
      </div>
      {failed ? <p className="err" role="status"><I.warn /><span>{t(catalog, "v4.makePublic.stopFailed")}</span></p> : null}
    </div>
  );
}
