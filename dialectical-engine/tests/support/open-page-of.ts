import { ContractHttpError } from "@debateai/contract";
import { heldSessionCookie } from "../../apps/ui/lib/contractClient.js";
import { pageLoaded } from "../../apps/ui/lib/pageAccount.js";
import { hostSignInAgain, signInAgainPageOpened } from "../../apps/ui/lib/signInAgain.js";
import { holdSessionCookies } from "./sessionCookie.js";

/** An open page of one account, and who is signed in on that browser meanwhile. The sign-in dialog's engine is the real one; nothing is drawn. */
export type OpenPage = Readonly<{
  /** Who is signed in now. */
  account(): string | null;
  /** Signs this account in with a session of its own, or everybody out, and tells the page. */
  signsIn(account: string | null): Promise<void>;
  /** Who is signed in cannot be read (true), or can again. */
  cannotSay(lost: boolean): void;
  close(): void;
}>;

const turns = async (): Promise<void> => { for (let at = 0; at < 60; at += 1) await Promise.resolve(); };

/** `drawn`: runs the page's work and draws what came of it (React's own `act`). */
export async function openPageOf(account: string, path: string, drawn: (work: () => Promise<void>) => Promise<void>): Promise<OpenPage> {
  let now: string | null = null;
  let sessions = 0;
  let lost = false;
  let cookies: Readonly<{ drop(): void }> | null = null;
  let change: () => void = () => undefined;
  const holds = (one: string | null): void => {
    cookies?.drop();
    now = one;
    cookies = one === null ? null : holdSessionCookies(sessions += 1);
  };
  holds(account);
  pageLoaded(heldSessionCookie, path);
  const unhost = hostSignInAgain({
    client: { readSession: async () => {
      if (lost) throw new TypeError("Failed to fetch");
      if (now === null) throw new ContractHttpError("SESSION_REQUIRED", 401, "SESSION_REQUIRED", "SESSION_REQUIRED");
      return { asker_id: now } as never;
    } },
    onSignInChange: (listener) => { change = listener; return () => undefined; },
    later: () => () => undefined,
    loadAnew: () => { throw new Error("not in these tests"); }
  });
  signInAgainPageOpened(path);
  await drawn(turns);
  return {
    account: () => now,
    signsIn: async (one) => { await drawn(async () => { holds(one); change(); await turns(); }); },
    cannotSay: (is) => { lost = is; },
    close: () => { unhost(); cookies?.drop(); }
  };
}
