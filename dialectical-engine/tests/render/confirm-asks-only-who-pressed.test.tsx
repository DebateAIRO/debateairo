// @vitest-environment jsdom

import { act, createRef, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";
import v4 from "../../apps/ui/messages/en/v4.json" with { type: "json" };
import { V4DeletePrivate } from "../../apps/ui/components/v4/V4DeletePrivate.js";
import { V4MakePublic } from "../../apps/ui/components/v4/V4MakePublic.js";
import { V4PrivateCopyDelete } from "../../apps/ui/components/v4/V4PrivateCopyDelete.js";
import { closeSignInAgain, readSignInAgain } from "../../apps/ui/lib/signInAgain.js";
import { openPageOf, type OpenPage } from "../support/open-page-of.js";
import { mount, unmount } from "./task11-harness.js";

/*
 * Delete, Make public and the Delete of a private copy ask the person to confirm. Bogdan presses on Ana's open page and she is signed in
 * again before the page asks: she is not asked to confirm what he pressed, and nothing tells her of it: no window opens, no line says a word,
 * and the keyboard is not left on the button. Her own press, when only her sign-in had ended, goes on to its confirmation. The parts are the page's own; the security check is one button and the site is made up.
 */
vi.mock("@/components/auth/SignedInSecurityConfirmation", () => ({
  SignedInSecurityConfirmation: ({ onConfirmed, onNotTheirs }: { onConfirmed: (result: unknown) => void; onNotTheirs: () => void }) => <>
    <button type="button" data-proof="" onClick={() => onConfirmed({ step_up_grant: { token: "g".repeat(43) } })}>proof</button>
    <button type="button" data-not-theirs="" onClick={onNotTheirs}>refused</button>
  </>
}));

const RUN = "11111111-1111-4111-8111-111111111111";
const C = v4 as Record<string, string>;
let here: OpenPage;
let close: () => Promise<void> = async () => undefined;
/** What the site was asked to change, and as whom. */
let took: string[] = [];
/** What happens on the browser while the next answer is on its way. */
let meanwhile: (() => Promise<void>) | null = null;
const refusal = () => new ContractHttpError("SESSION_REQUIRED", 401, "SESSION_REQUIRED", "SESSION_REQUIRED");
const site = <Answer,>(answer: Answer, change?: string) => async (): Promise<Answer> => {
  const as = here.account();
  const first = meanwhile;
  meanwhile = null;
  await first?.();
  if (as !== "ana") throw refusal();
  if (change !== undefined) took.push(change);
  return answer;
};
const client = {
  readRunVisibility: site({ state: "PRIVATE", public_ref: null, may_publish: true }), readAccountEmail: site({ email: "a@example.com", recovery_email: null, pending: null }),
  readPublishRequest: site(null), readCleanedVersion: site({ state: "NONE" }), readDebateDeletion: async () => { throw new ContractHttpError("HTTP_ERROR", 404, "x", "NOT_FOUND"); },
  deletePrivateDebate: site({ status: "CLEANED" }, "delete"), publishRun: site({ state: "PUBLISHED", public_ref: RUN }, "publish"),
  deletePrivateCopy: site({ state: "DELETED", dig_count: 0 }, "delete copy")
} as never;
const none = (): void => undefined;
const PARTS: readonly (readonly [string, () => ReactNode, string, string])[] = [
  ["Delete this debate", () => <V4DeletePrivate runId={RUN} catalog={C} client={client} working={false} withDigs={false} onDeleted={none} onBusy={none} waits={[0]} />,
    C["v4.deletePrivate.open"]!, "[data-delete-private-dialog]"],
  ["Make public", () => <V4MakePublic runId={RUN} catalog={C} client={client} placeRef={createRef<HTMLDivElement>()} onPublished={none} onRemoved={none} />,
    C["v4.makePublic.open"]!, "[data-make-public-step]"],
  ["Delete the private copy", () => <V4PrivateCopyDelete publicRef={RUN} deleteTarget={RUN} digRunning={false} catalog={C} client={client} onDeleted={none} onRefused={none} />,
    C["v4.privateCopy.delete.open"]!, "[data-private-copy-delete-dialog]"]
];
/** Signs in in another tab. While an answer is on its way (`meanwhile`) the page is drawn by the press that waits for it. */
const signsIn = (who: string | null): Promise<void> => act(() => here.signsIn(who));
const settle = () => act(async () => { for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setTimeout(resolve, 0)); });
const named = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === name);
const press = async (button: HTMLElement | null | undefined): Promise<void> => {
  expect(button).toBeTruthy();
  // A press puts the keyboard on the button, and a dialog gives it back as it closes.
  await act(async () => { button!.focus(); button!.click(); });
  await settle();
};
const shown = async (part: () => ReactNode): Promise<void> => {
  const { host, root } = await mount(part());
  close = () => unmount(root, host);
  await settle();
};
/** No window, no dialog, and nothing said to a screen reader. */
const silent = (dialog: string): void => {
  expect(readSignInAgain()).toBeNull();
  expect(document.querySelector(dialog)).toBeNull();
  expect([...document.querySelectorAll("[role=status]")].map((line) => line.textContent).join("")).toBe("");
};
/** From the warning to the security check. */
const agrees = async (): Promise<void> => {
  const tick = document.querySelector<HTMLInputElement>("[type=checkbox]");
  if (tick !== null) await press(tick);
  await press(document.querySelector<HTMLElement>("[data-delete-private-press], [data-make-public-press], [data-private-copy-delete-press]") ?? named(C["v4.privateCopy.delete.press"]!));
};

beforeEach(async () => {
  took = [];
  meanwhile = null;
  here = await openPageOf("ana", `/debates/${RUN}`, (work) => work());
});
afterEach(async () => {
  await act(async () => { closeSignInAgain(); });
  await close();
  here.close();
  vi.restoreAllMocks();
});

describe.each(PARTS.slice(0, 2))("%s", (_name, part, open, dialog) => {
  it("Bogdan presses and Ana is signed in before the page has looked: nothing opens for her and nothing is said", async () => {
    await shown(part);
    await signsIn("bogdan");
    meanwhile = () => here.signsIn("ana");
    const before = document.body.textContent;
    await press(named(open));
    silent(dialog);
    expect(document.body.textContent).toBe(before);
    expect(document.activeElement).toBe(document.body);
    // Her own press opens it.
    await press(named(open));
    expect(document.querySelector(dialog)).not.toBeNull();
    expect(took).toEqual([]);
  });

  it("the page's look went well all the same: nothing opens and nothing is said either", async () => {
    await shown(part);
    await signsIn("bogdan");
    const account = vi.spyOn(here, "account").mockReturnValue("ana");
    meanwhile = () => here.signsIn("ana");
    await press(named(open));
    account.mockRestore();
    silent(dialog);
  });

  it("the same, while it cannot be read who is signed in: nothing opens and nothing is said", async () => {
    await shown(part);
    await signsIn("bogdan");
    here.cannotSay(true);
    meanwhile = () => here.signsIn("ana");
    await press(named(open));
    silent(dialog);
    here.cannotSay(false);
  });

  it("Ana's own press, refused as her session ended, and she is signed in again before the page has looked: the warning opens", async () => {
    await shown(part);
    vi.spyOn(here, "account").mockReturnValueOnce(null);
    meanwhile = () => here.signsIn("ana");
    await press(named(open));
    expect(readSignInAgain()).toBeNull();
    expect(document.querySelector(dialog)).not.toBeNull();
    expect(took).toEqual([]);
  });

  it("only Ana's sign-in had ended and she signs in, in the window: the warning opens", async () => {
    await shown(part);
    await signsIn(null);
    await press(named(open));
    expect(readSignInAgain()).toMatchObject({ step: "SIGNED_OUT" });
    expect(document.querySelector(dialog)?.getAttribute("data-make-public-step") ?? "OPENING").toBe("OPENING");
    await signsIn("ana");
    await settle();
    expect(readSignInAgain()).toBeNull();
    expect(document.querySelector(dialog)).not.toBeNull();
  });
});

describe.each(PARTS)("%s, confirmed", (_name, part, open, dialog) => {
  it("by Bogdan, and Ana is signed in before the answer came: the dialog closes without a word, off the button, and nothing is done", async () => {
    await shown(part);
    await press(named(open));
    await agrees();
    await signsIn("bogdan");
    meanwhile = () => here.signsIn("ana");
    await press(document.querySelector<HTMLElement>("[data-proof]"));
    silent(dialog);
    expect(document.activeElement).toBe(document.body);
    expect(took).toEqual([]);
    // Her own press puts the keyboard back on the button, as always.
    await press(named(open));
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await settle();
    expect(document.querySelector(dialog)).toBeNull();
    expect(document.activeElement).toBe(named(open));
  });

  it("the check itself refused for Bogdan, and Ana is there: the dialog closes without a word, off the button", async () => {
    await shown(part);
    await press(named(open));
    await agrees();
    await press(document.querySelector<HTMLElement>("[data-not-theirs]"));
    silent(dialog);
    expect(document.activeElement).toBe(document.body);
  });

  it("by Bogdan, who is still there: the window opens for him, and says to press again once Ana signs in there", async () => {
    await shown(part);
    await press(named(open));
    await agrees();
    await signsIn("bogdan");
    await press(document.querySelector<HTMLElement>("[data-proof]"));
    expect(readSignInAgain()).toMatchObject({ step: "OTHER_ACCOUNT" });
    await signsIn("ana");
    expect(readSignInAgain()).toMatchObject({ step: "PRESS_AGAIN" });
    expect(took).toEqual([]);
  });
});

it.each([["the site took the deletion all the same: the page goes on as for any deleted debate", "MARKED", ["PENDING"]],
  ["the site holds none: not a word", "NONE", []]] as const)("Delete, confirmed by Bogdan, the answer lost and Ana back: %s", async (_name, state, ends) => {
  const deleted: string[] = [];
  let asked = 0;
  const odd = { ...client as object, deletePrivateDebate: async () => { throw new ContractHttpError("NETWORK_FAILURE", 0, "lost"); },
    readDebateDeletion: async () => {
      asked += 1;
      if (asked === 1) { await here.signsIn("ana"); throw refusal(); }
      if (state === "NONE") throw new ContractHttpError("HTTP_ERROR", 404, "x", "NOT_FOUND");
      return { state };
    } } as never;
  await shown(() => <V4DeletePrivate runId={RUN} catalog={C} client={odd} working={false} withDigs={false} onDeleted={(how) => { deleted.push(how); }} onBusy={none} waits={[0]} />);
  await press(named(C["v4.deletePrivate.open"]!));
  await agrees();
  await signsIn("bogdan");
  await press(document.querySelector<HTMLElement>("[data-proof]"));
  await settle();
  silent("[data-delete-private-dialog]");
  expect(asked).toBe(2);
  expect(deleted).toEqual(ends);
});
