"use client";
import { useCallback, useRef, useState, type ReactNode } from "react";
import { ContractHttpError } from "@debateai/contract";
import { TurnstileChallenge } from "@/components/auth/TurnstileChallenge";
import { validTurnstilePublicConfig, type TurnstileAction, type TurnstilePublicConfig } from "@/lib/turnstile";

/** How long a submit waits for a widget that is still working before it goes on without a proof. */
export const BOT_CHECK_WAIT_MS = 5_000;

export type BotCheck = Readonly<{
  /** The widget to draw inside the form, or null when the page has no usable public config. */
  widget: ReactNode;
  /**
   * The proof for one attempt, handed out once. While the widget is still working it waits for it (at most
   * BOT_CHECK_WAIT_MS); without one (no config, the script blocked, the check failed) it answers undefined.
   */
  take(): Promise<string | undefined>;
  /**
   * After every attempt, passed or refused: a proof is single-use, and a check that failed may pass when run again,
   * so the widget starts over.
   */
  spent(): void;
}>;

/**
 * The bot check on a form whose server asks for the proof only while its own setting is on: the email and password
 * step of sign-in, and the public recovery starts. The page cannot tell whether that setting is on, so the widget
 * runs whenever the page has the public config, its proof goes with the request when there is one, and the request
 * goes without it otherwise. With the setting off the server ignores the field, so a blocked widget never stops
 * anyone; with it on, the server refuses a missing or bad proof with a code botCheckRefusal recognises, and the form
 * says so in a sentence of its own.
 */
export function useBotCheck(config: TurnstilePublicConfig | undefined, action: TurnstileAction, locale: string): BotCheck {
  const configured = config !== undefined && validTurnstilePublicConfig(config);
  const [resetKey, setResetKey] = useState(0);
  const proof = useRef<string | null>(null);
  const failed = useRef(false);
  const waiting = useRef(new Set<() => void>());
  const settle = useCallback(() => { for (const done of [...waiting.current]) done(); }, []);
  const onToken = useCallback((token: string | null) => {
    proof.current = token;
    if (token !== null) { failed.current = false; settle(); }
  }, [settle]);
  const onError = useCallback(() => { failed.current = true; settle(); }, [settle]);
  const take = useCallback(async () => {
    if (!configured) return undefined;
    if (proof.current === null && !failed.current) {
      await new Promise<void>(resolve => {
        const done = () => { clearTimeout(timer); waiting.current.delete(done); resolve(); };
        const timer = setTimeout(done, BOT_CHECK_WAIT_MS);
        waiting.current.add(done);
      });
    }
    const token = proof.current;
    proof.current = null;
    return token ?? undefined;
  }, [configured]);
  const spent = useCallback(() => setResetKey(value => value + 1), []);
  const widget = configured
    ? <TurnstileChallenge siteKey={config.siteKey} nonce={config.nonce} action={action} locale={locale} resetKey={resetKey} onToken={onToken} onError={onError} />
    : null;
  return { widget, take, spent };
}

/** The arguments a client call takes after its own: the proof when there is one, nothing otherwise. */
export function withProof(proof: string | undefined): [] | [string] {
  return proof === undefined ? [] : [proof];
}

/**
 * Which refusal of the bot check a failed request is, or null for any other failure. Only a server whose setting is
 * on answers these: "rejected" when the proof was missing, used or refused, "unavailable" when it could not be checked.
 */
export function botCheckRefusal(failure: unknown): "rejected" | "unavailable" | null {
  if (!(failure instanceof ContractHttpError)) return null;
  return failure.serverCode === "TURNSTILE_REJECTED" ? "rejected" : failure.serverCode === "TURNSTILE_UNAVAILABLE" ? "unavailable" : null;
}
