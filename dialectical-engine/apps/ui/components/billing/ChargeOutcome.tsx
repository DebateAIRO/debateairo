"use client";

import { useState, type JSX, type ReactNode } from "react";
import type { BillingChargeStatusResponse } from "@debateai/contract";
import { Says, type IconName, type TileKind } from "@/components/ui/kit";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import billingEnglish from "@/messages/en/billing.json";
import { ChargeStatusPoller, type ChargeStatus } from "./ChargeStatusPoller";

/**
 * How a payment outcome looks (45-plans.js, "After paying"): the statement card's mark says what the page says. Blue,
 * we are telling you (waiting, refunding, we will email); ink, done; red, the payment failed. Only the wait for the
 * bank is really running, so only its ring turns. `quiet`: the way on is the outlined button (nothing more to do here).
 */
export type OutcomeLook = Readonly<{ icon: IconName; kind: TileKind; run: boolean; title: string; text: string | null; quiet: boolean }>;

/** The refund sentences: money was taken and goes back, never "no money was taken". */
const REFUNDS: ReadonlySet<string> = new Set(["billing.checkout.refunded", "billing.checkout.refundedBeforeStart"]);

export function outcomeLook(
  status: ChargeStatus, catalog: MessageCatalog, declined: Readonly<{ title: string; text: string }> | null
): OutcomeLook {
  switch (status.state) {
    case "PENDING": return { icon: "clock", kind: "tell", run: true, title: status.text, text: null, quiet: true };
    case "SUCCEEDED": return { icon: "tick", kind: "done", run: false, title: status.text, text: null, quiet: false };
    case "TIMED_OUT": return { icon: "mail", kind: "tell", run: false, title: status.text, text: null, quiet: true };
    case "FAILED": {
      // The design sets the refund's two sentences apart: what happens, then the email to come.
      if (status.failureKey === "billing.checkout.refundPending") {
        return {
          icon: "refresh", kind: "tell", run: false, quiet: true,
          title: t(catalog, "billing.checkout.refundPendingTitle"), text: t(catalog, "billing.checkout.refundPendingText")
        };
      }
      if (status.failureKey !== null && REFUNDS.has(status.failureKey)) {
        return { icon: "refresh", kind: "tell", run: false, title: status.text, text: null, quiet: true };
      }
      if (status.failureKey === null && declined !== null) {
        return { icon: "warn", kind: "bad", run: false, title: declined.title, text: declined.text, quiet: false };
      }
      return { icon: "warn", kind: "bad", run: false, title: status.text, text: null, quiet: false };
    }
  }
}

/**
 * How a statement card that waits for an answer arrives: the card itself rises once with its page; when its answer
 * comes, the card stays where it is and the answer's own parts rise in it (45-plans.css), so the longer sentence and
 * the lower button arrive instead of jumping there.
 */
export function useOutcomeArrival(state: string | undefined): "rise" | "co-settled" {
  const [first] = useState(state);
  return state === first ? "rise" : "co-settled";
}

/** The outcome as the design's statement card (k.says), in its live region. */
export function ChargeOutcomeCard({
  look, label, tag = "h1", acts, more, state
}: Readonly<{ look: OutcomeLook; label?: ReactNode; tag?: "h1" | "h2"; acts?: ReactNode; more?: ReactNode; state?: string }>): JSX.Element {
  const arrival = useOutcomeArrival(state);
  return (
    <div className={arrival} role="status" aria-live="polite" data-charge-state={state}>
      <Says icon={look.icon} kind={look.kind} run={look.run} label={label} tag={tag} title={look.title}
        text={look.text ?? undefined} more={more} acts={acts} />
    </div>
  );
}

/**
 * /checkout/return's status (spec §2.6.5): what our server says about the payment, asked every 2 s for up to 2 minutes
 * (ChargeStatusPoller), drawn as the design's statement card, with "Go to Settings" in every state. `initial`: the
 * charge as the page read it, so a payment already settled never shows the wait first.
 */
export function CheckoutReturnStatus({
  chargeRef, catalog = billingEnglish, initial = null
}: Readonly<{ chargeRef: string; catalog?: MessageCatalog; initial?: BillingChargeStatusResponse | null }>): JSX.Element {
  const declined = { title: t(catalog, "billing.checkout.failedTitle"), text: t(catalog, "billing.checkout.failedText") };
  return (
    <ChargeStatusPoller
      chargeRef={chargeRef}
      initial={initial}
      catalog={catalog}
      successText={t(catalog, "billing.checkout.returnSucceeded")}
      upgradeSuccessText={t(catalog, "billing.checkout.upgradeSucceeded")}
      failureText={t(catalog, "billing.checkout.failed")}
      render={(status) => {
        const look = outcomeLook(status, catalog, declined);
        return (
          <ChargeOutcomeCard
            look={look} label={t(catalog, "billing.checkout.returnTitle")} tag="h1" state={status.state}
            acts={<a className={look.quiet ? "btn out" : "btn"} href="/settings">{t(catalog, "billing.checkout.goToSettings")}</a>}
          />
        );
      }}
    />
  );
}
