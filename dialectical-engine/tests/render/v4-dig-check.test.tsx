// @vitest-environment jsdom

import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";
import v4 from "../../apps/ui/messages/en/v4.json" with { type: "json" };
import { V4DigCheck } from "../../apps/ui/components/v4/V4DigCheck.js";
import { digCheckNothingNewReadOf, digCheckReadOf } from "../../tools/v4-mock-api/dig-check-seed.js";
import { mount, unmount } from "./task11-harness.js";
import { toGoogleAndBack } from "../support/sign-in-trip.js";

/*
 * The one check on the person's own dig of a public debate, as the dig's page shows it under its note (V4DigCheck), with the shapes the
 * real server answers (GET and POST /v1/runs/{id}/dig-check, apps/api/src/dig-check.ts), from the stand-in's seed: the named texts as they
 * are and as proposed, the reason, the web page left out, the tries, the share of the month before each press, own words and their
 * errors beside the text, what the page says right after a send, and one calm sentence for every other state. Made-up texts and shares.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const RUN = "c1000000-0000-4000-8000-000000000003";
const PUBLIC_REF = "f1000000-0000-4000-8000-000000000001";
const C = v4 as Record<string, string>;
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { while (cleanups.length) await cleanups.pop()!(); });

const settle = () => act(async () => { for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setTimeout(resolve, 0)); });

type Read = ReturnType<typeof digCheckReadOf>;
function clientWith(reads: Array<Read | Error>, sends: Array<unknown> = []) {
  return {
    readOwnDigCheck: vi.fn(async () => {
      const next = reads.length > 1 ? reads.shift()! : reads[0]!;
      if (next instanceof Error) throw next;
      return next;
    }),
    sendDigCheckVersion: vi.fn(async () => {
      const next = sends.shift();
      if (next instanceof Error) throw next;
      return next as never;
    })
  };
}

async function shown(client: ReturnType<typeof clientWith>, noteState: "KEPT_PRIVATE" | "CHECKING" | "ON_THE_PAGE" = "KEPT_PRIVATE") {
  const { host, root } = await mount(<V4DigCheck runId={RUN} publicRef={PUBLIC_REF} noteState={noteState} catalog={C} locale="en" client={client} recheckMs={60_000} />);
  cleanups.push(() => unmount(root, host));
  await settle();
  return host;
}

const textOf = (host: HTMLElement, pointer: string) => host.querySelector<HTMLElement>(`[data-dig-check-text='${pointer}']`)!;
const choose = async (host: HTMLElement, pointer: string, choice: string) => {
  // As a keyboard or a pointer picks it: the choice has focus, then it is picked.
  const radio = textOf(host, pointer).querySelector<HTMLInputElement>(`[data-dig-check-choice='${choice}']`)!;
  await act(async () => { radio.focus(); radio.click(); });
  await settle();
};
const type = async (host: HTMLElement, pointer: string, value: string) => {
  const field = textOf(host, pointer).querySelector<HTMLTextAreaElement>("[data-dig-check-own]")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const send = async (host: HTMLElement) => {
  await act(async () => { host.querySelector<HTMLButtonElement>("[data-dig-check-send]")!.click(); });
  await settle();
};
const http = (status: number, code: string | null) => new ContractHttpError(status === 404 ? "NOT_FOUND" : "SERVER_FAILURE", status, "x", code);

describe("the tab goes to Google for the sign-in and comes back", () => {
  const OWN = "The dig looked at small towns. A driver says the bus runs emptier.";
  const gone = async () => { while (cleanups.length) await cleanups.pop()!(); };
  const typedOwn = async (client: ReturnType<typeof clientWith>) => {
    window.history.replaceState(null, "", `/public/debate/${PUBLIC_REF}`);
    const host = await shown(client);
    await choose(host, "summary", "OWN");
    await type(host, "summary", OWN);
    return host;
  };

  it("the version that was being sent goes once more, as it was typed", async () => {
    const waits = clientWith([digCheckReadOf("REFUSED")]);
    waits.sendDigCheckVersion = vi.fn(() => new Promise<never>(() => undefined));
    await send(await typedOwn(waits));
    const client = clientWith([digCheckReadOf("REFUSED"), { ...digCheckReadOf("CHECKING"), own_edits_left: 2 }], [{ state: "CHECKING", round: 2 }]);
    let host!: HTMLElement;
    const trip = await toGoogleAndBack({ purpose: "VERSION", leave: gone, load: async () => { host = await shown(client); } });
    expect([trip.left, trip.after]).toEqual([true, null]);
    await settle();
    expect(client.sendDigCheckVersion.mock.calls).toEqual([[RUN, { round: 2, texts: [{ pointer: "summary", text: OWN }] }]]);
    expect(host.querySelector("[data-dig-check='CHECKING']")).not.toBeNull();
  });

  it("too long after the press: the words are in their box again and nothing is sent", async () => {
    const waits = clientWith([digCheckReadOf("REFUSED")]);
    waits.sendDigCheckVersion = vi.fn(() => new Promise<never>(() => undefined));
    await send(await typedOwn(waits));
    const client = clientWith([digCheckReadOf("REFUSED")]);
    let host!: HTMLElement;
    await toGoogleAndBack({ purpose: "VERSION", pressedAtMs: Date.now() - 31 * 60_000, leave: gone, load: async () => { host = await shown(client); } });
    await settle();
    expect(textOf(host, "summary").querySelector<HTMLTextAreaElement>("[data-dig-check-own]")!.value).toBe(OWN);
    expect(client.sendDigCheckVersion).not.toHaveBeenCalled();
  });
});

describe("the check's proposed version, to take, change and send", () => {
  it("shows each named text as it is and as proposed, the reason, the page left out, the tries and the share of the proposed version", async () => {
    const host = await shown(clientWith([digCheckReadOf("REFUSED")]));
    expect(host.querySelector("h2")!.textContent).toBe("The check's proposed changes");
    expect(host.querySelector("[data-dig-check-why]")!.textContent).toBe("Why: the check found details that could identify a person.");
    const summary = textOf(host, "summary");
    expect(summary.querySelector("[data-dig-check-name]")!.textContent).toBe("The path's summary");
    expect(summary.querySelector("[data-dig-check-before]")!.textContent).toContain("Ana Pop");
    expect(summary.querySelector("[data-dig-check-after]")!.textContent).toBe("The dig looked at small towns. A local bus driver says the bus runs emptier since fares went.");
    expect([...summary.querySelectorAll<HTMLInputElement>("[data-dig-check-choice]")].map((radio) => [radio.dataset.digCheckChoice, radio.checked]))
      .toEqual([["OFFER", true], ["OWN", false]]);
    const changed = textOf(host, "what_changed/0");
    expect(changed.querySelector("[data-dig-check-name]")!.textContent).toBe("What changed, sentence 1");
    expect(changed.querySelector("[data-dig-check-after]")!.textContent).toBe("Proposed: take this part out.");
    expect(changed.querySelector("[data-dig-check-choice='OFFER']")!.parentElement!.textContent).toBe("Take it out, as proposed");
    expect(host.querySelector("[data-dig-check-sources] li")!.textContent).toBe("Valea Mare bus timetable and driver rota (valea-mare.example)");
    expect(host.querySelector("[data-dig-check-tries]")!.textContent).toBe("Tries left with your own words: 3 of 3. Sending the proposed version as it is does not use a try.");
    expect(host.querySelector("[data-dig-check-kind]")!.textContent).toBe("If you send the proposed version unchanged, only the changed parts are checked.");
    expect(host.querySelector("[data-dig-check-share]")!.textContent).toBe("Sending this uses about 0.1% of your month's quota.");
    expect(host.querySelector("[data-dig-check-send]")!.textContent).toBe("Send the proposed version");
    // The AIs' texts keep their mark; nothing on the page names a model, a code word or an amount of money.
    expect(summary.querySelector("[data-dig-check-before]")!.getAttribute("data-ai-generated")).toBe("true");
    expect(host.textContent).not.toMatch(/pointer|round|verdict|basis point|\$|€|lei/iu);
  });

  it("with own words, says the full check's share and a try is used, and sends only what was changed", async () => {
    const client = clientWith([digCheckReadOf("REFUSED"), { ...digCheckReadOf("CHECKING"), own_edits_left: 2 }], [{ state: "CHECKING", round: 2 }]);
    const host = await shown(client);
    await choose(host, "summary", "OWN");
    const field = textOf(host, "summary").querySelector<HTMLTextAreaElement>("[data-dig-check-own]")!;
    // Changed on purpose: picking a choice no longer moves focus into the box, so arrow keys go on through the choices; the box
    // follows the group, where Tab reaches it.
    expect(document.activeElement).toBe(textOf(host, "summary").querySelector("[data-dig-check-choice='OWN']"));
    expect(field.compareDocumentPosition(textOf(host, "summary").querySelector("[data-dig-check-choice='OWN']")!) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(field.value).toBe("The dig looked at small towns. A local bus driver says the bus runs emptier since fares went.");
    expect(field.maxLength).toBe(4000);
    expect(textOf(host, "summary").querySelector("label.label")!.textContent).toBe("Your words for this part");
    await type(host, "summary", "The dig looked at small towns. A driver says the bus runs emptier.");
    expect(host.querySelector("[data-dig-check-share]")!.textContent).toBe("Sending this uses about 1.2% of your month's quota.");
    expect(host.querySelector("[data-dig-check-kind]")!.textContent).toBe("A version with your own words is checked again in full.");
    expect(host.querySelector("[data-dig-check-send]")!.textContent).toBe("Send my version");
    await send(host);
    expect(client.sendDigCheckVersion).toHaveBeenCalledWith(RUN, { round: 2, texts: [{ pointer: "summary", text: "The dig looked at small towns. A driver says the bus runs emptier." }] });
    const state = host.querySelector<HTMLElement>("[data-dig-check='CHECKING']")!;
    expect(state.getAttribute("role")).toBe("status");
    expect(state.textContent).toBe("Your version was sent.The check is reading your version now. This page shows its answer when it is ready.");
    expect(document.activeElement).toBe(state);
  });

  it("shows a text the server refused beside it, keeps what was typed, and lets it be fixed", async () => {
    const refusal = { error: "DIG_CHECK_VERSION_INVALID", message: "DIG_CHECK_VERSION_INVALID", pointer: "summary", guard: "NEW_DETAIL" };
    const client = clientWith([digCheckReadOf("REFUSED")], [refusal]);
    const host = await shown(client);
    await choose(host, "summary", "OWN");
    await type(host, "summary", "A driver on line 42 says the bus runs emptier.");
    await send(host);
    const summary = textOf(host, "summary");
    const field = summary.querySelector<HTMLTextAreaElement>("[data-dig-check-own]")!;
    const error = summary.querySelector<HTMLElement>("[data-dig-check-error='summary']")!;
    expect(error.textContent).toBe("This adds a number, a link or an email address that this part did not have. Take it out, then send again.");
    expect(error.getAttribute("role")).toBe("alert");
    expect(field.value).toBe("A driver on line 42 says the bus runs emptier.");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(field.getAttribute("aria-describedby")).toContain(error.id);
    expect(document.activeElement).toBe(field);
    await type(host, "summary", "A driver says the bus runs emptier.");
    expect(summary.querySelector("[data-dig-check-error]")).toBeNull();
  });

  it("refuses own words left empty before sending, beside the text", async () => {
    const client = clientWith([digCheckReadOf("REFUSED")]);
    const host = await shown(client);
    await choose(host, "what_changed/0", "OWN");
    await type(host, "what_changed/0", "   ");
    await send(host);
    expect(client.sendDigCheckVersion).not.toHaveBeenCalled();
    expect(textOf(host, "what_changed/0").querySelector("[data-dig-check-error]")!.textContent).toBe("Write your words for this part, or choose another way above.");
  });

  it("says each refusal of the server in its own words, and reads the check again where it moved", async () => {
    const lines: ReadonlyArray<readonly [unknown, string]> = [
      [http(409, "DIG_CHECK_NO_OWN_EDITS_LEFT"), "You have no tries with your own words left. You can still send the proposed version as it is."],
      [http(409, "DIG_CHECK_VERSION_SENT"), "A version was already sent for this. The page now shows where it is."],
      [http(409, "DIG_CHECK_NOT_SEALED"), "Your version could not be saved, so nothing was sent. Please try again in a moment."],
      [http(429, "ADMISSION_RATE_LIMITED"), "Too many sends in a short time. Wait a minute, then send again."],
      [new ContractHttpError("NETWORK_FAILURE", 0, "lost"), "We could not confirm that your version was sent. Your words are kept here. Send again; if it was already sent, the page will say so."]
    ];
    for (const [failure, line] of lines) {
      const client = clientWith([digCheckReadOf("REFUSED")], [failure]);
      const host = await shown(client);
      await send(host);
      const error = host.querySelector<HTMLElement>("[data-dig-check-form-error]")!;
      expect(error.textContent).toBe(line);
      expect(error.getAttribute("role")).toBe("alert");
      expect(document.activeElement).toBe(error);
      await cleanups.pop()!();
    }
  });

  it("with no tries of their own left, offers only the proposed version and the team's address", async () => {
    const host = await shown(clientWith([digCheckReadOf("NO_TRIES")]));
    expect(host.querySelector("[data-dig-check-choice]")).toBeNull();
    expect(host.querySelector("[data-dig-check-own]")).toBeNull();
    expect(host.querySelector("[data-dig-check-tries]")!.textContent).toBe("You have used your 3 tries with your own words. You can still send the proposed version as it is.");
    expect(host.querySelector("[data-dig-check-send]")!.textContent).toBe("Send the proposed version");
    const ask = host.querySelector("[data-dig-check-ask-team]")!;
    // The same address the refusal's note above names for asking a person to review it.
    expect(ask.textContent).toBe("To ask a person on our team to look at this dig, write to office@dezbatere.ro.");
    expect(ask.querySelector("a")!.getAttribute("href")).toBe("mailto:office@dezbatere.ro");
    expect(C["v4.makePublic.refused.appeal"]).toContain("office@dezbatere.ro");
  });

  it("says when the path is written again first, at the larger figure for both presses", async () => {
    const host = await shown(clientWith([digCheckReadOf("REWRITES")]));
    expect(host.querySelector("[data-dig-check-kind]")!.textContent).toBe("The public page changed after your dig, so your dig is first rewritten to fit it, then checked in full.");
    expect(host.querySelector("[data-dig-check-share]")!.textContent).toBe("Sending this uses about 2.6% of your month's quota.");
  });

  it("says plainly when the server cannot say the share", async () => {
    const { recheck_month_basis_points: _full, offer_check_month_basis_points: _small, ...read } = digCheckReadOf("REFUSED");
    const host = await shown(clientWith([read as Read]));
    expect(host.querySelector("[data-dig-check-share]")!.textContent).toBe("We can't say beforehand how much of your month's quota sending this uses.");
  });
});

describe("every other state, in one calm sentence", () => {
  const cases: ReadonlyArray<readonly [Parameters<typeof digCheckReadOf>[0], string]> = [
    ["WAITING", "Your version is kept. Its check waits until your month's quota has room and no other check of yours is running. It starts when you open this page after that, or by itself while this page stays open."],
    ["UNAVAILABLE", "The check could not run for this dig, so it stays private. Only you can see it.To ask a person on our team to look at this dig, write to office@dezbatere.ro."],
    ["CHECKING", "The check is reading your version now. This page shows its answer when it is ready."],
    ["ON_THE_PAGE", "Your version passed the check and is on the public page.See the public page"],
    ["CANNOT_SEND", "Your version is kept, but it can no longer go on the public page: the debate is no longer public, or this dig was taken off it."],
    ["OFF_TOPIC", "The check found that this dig is not about the debate's subject, so it proposed no other version."]
  ];
  for (const [scene, line] of cases) {
    it(scene, async () => {
      const host = await shown(clientWith([digCheckReadOf(scene)]));
      const box = host.querySelector<HTMLElement>("[data-dig-check]")!;
      expect(box.textContent).toBe(line);
      expect(box.getAttribute("role")).toBe("status");
      expect(host.querySelector("form")).toBeNull();
    });
  }

  it("does not say again what the dig's note already says, and shows nothing for a run with no check", async () => {
    const first = { ...digCheckReadOf("CHECKING"), round: 1, rounds: [] };
    expect((await shown(clientWith([first]), "CHECKING")).querySelector("[data-dig-check]")).toBeNull();
    expect((await shown(clientWith([http(404, "RUN_NOT_FOUND")]))).innerHTML).toBe("");
  });

  it("never says \"passed the check\" of a dig that went public with nothing new to check: there was no check, and the note says where it stands", async () => {
    for (const noteState of ["CHECKING", "ON_THE_PAGE", "KEPT_PRIVATE"] as const) {
      const host = await shown(clientWith([digCheckNothingNewReadOf("2026-11-05T08:00:00.000Z")]), noteState);
      expect(host.innerHTML).toBe("");
    }
    // A dig the check allowed still says so where the note does not already.
    const checked = { ...digCheckNothingNewReadOf("2026-11-05T08:00:00.000Z"), rounds: [{ round: 1, verdict: "ALLOWED" as const, reason: null, recorded_at: "2026-11-05T08:00:00.000Z" }] };
    expect((await shown(clientWith([checked]), "CHECKING")).querySelector("[data-dig-check]")!.textContent)
      .toBe("This dig passed the check and is on the public page.See the public page");
  });

  it("reads the check again while a version is being checked, then says it is on the page", async () => {
    vi.useFakeTimers();
    try {
      const client = clientWith([digCheckReadOf("CHECKING"), digCheckReadOf("ON_THE_PAGE")]);
      const { host, root } = await mount(<V4DigCheck runId={RUN} publicRef={PUBLIC_REF} noteState="KEPT_PRIVATE" catalog={C} locale="en" client={client} recheckMs={1_000} />);
      cleanups.push(() => unmount(root, host));
      await act(async () => { await vi.advanceTimersByTimeAsync(10); });
      expect(host.querySelector("[data-dig-check]")!.getAttribute("data-dig-check")).toBe("CHECKING");
      await act(async () => { await vi.advanceTimersByTimeAsync(1_100); });
      expect(host.querySelector("[data-dig-check]")!.getAttribute("data-dig-check")).toBe("ON_THE_PAGE");
      expect(host.querySelector("a")!.getAttribute("href")).toBe(`/public/debate/${PUBLIC_REF}`);
    } finally {
      vi.useRealTimers();
    }
  });

  it("offers to read again when the read fails", async () => {
    const client = clientWith([new Error("down"), digCheckReadOf("REFUSED")]);
    const host = await shown(client);
    expect(host.querySelector("[data-dig-check='FAILED']")!.textContent).toBe("The check's answer for this dig can't be shown right now.Try again");
    await act(async () => { host.querySelector<HTMLButtonElement>("[data-dig-check='FAILED'] button")!.click(); });
    await settle();
    expect(host.querySelector("[data-dig-check='FORM']")).not.toBeNull();
  });
});

describe("the gaps found in review", () => {
  const deferred = <T,>() => {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((done) => { resolve = done; });
    return { promise, resolve };
  };

  it("with no tries left after a refusal that said so, every text is the proposed version again: no box, and the proposed version is sent", async () => {
    const oneLeft = { ...digCheckReadOf("REFUSED"), own_edits_left: 1 };
    const noneLeft = { ...digCheckReadOf("REFUSED"), own_edits_left: 0 };
    const client = clientWith([oneLeft, noneLeft], [http(409, "DIG_CHECK_NO_OWN_EDITS_LEFT"), { state: "CHECKING", round: 2 }]);
    const host = await shown(client);
    await choose(host, "summary", "OWN");
    await type(host, "summary", "A driver says the bus runs emptier.");
    await send(host);
    expect(host.querySelector("[data-dig-check-form-error]")!.textContent).toBe("You have no tries with your own words left. You can still send the proposed version as it is.");
    expect(host.querySelector("[data-dig-check-own]")).toBeNull();
    expect(host.querySelector("[data-dig-check-choice]")).toBeNull();
    expect(host.querySelector("[data-dig-check-send]")!.textContent).toBe("Send the proposed version");
    await send(host);
    expect(client.sendDigCheckVersion).toHaveBeenLastCalledWith(RUN, { round: 2, texts: [] });
  });

  it("also when the read after that refusal cannot be had: the server's word is enough", async () => {
    const client = clientWith([{ ...digCheckReadOf("REFUSED"), own_edits_left: 1 }, new Error("down")], [http(409, "DIG_CHECK_NO_OWN_EDITS_LEFT")]);
    const host = await shown(client);
    await choose(host, "summary", "OWN");
    await type(host, "summary", "A driver says the bus runs emptier.");
    await send(host);
    expect(host.querySelector("[data-dig-check-own]")).toBeNull();
    expect(host.querySelector("[data-dig-check-send]")!.textContent).toBe("Send the proposed version");
  });

  it("puts focus on the state line when the send and the read after it answer late", async () => {
    const sendGate = deferred<unknown>();
    const readGate = deferred<ReturnType<typeof digCheckReadOf>>();
    let reads = 0;
    const client = {
      readOwnDigCheck: vi.fn(async () => (reads++ === 0 ? digCheckReadOf("REFUSED") : readGate.promise)),
      sendDigCheckVersion: vi.fn(async () => sendGate.promise as never)
    };
    const host = await shown(client);
    await send(host);
    expect(host.querySelector("[data-dig-check-send]")!.textContent).toBe("Sending…");
    await act(async () => { sendGate.resolve({ state: "CHECKING", round: 2 }); });
    await settle();
    const state = host.querySelector<HTMLElement>("[data-dig-check='CHECKING']")!;
    expect(state.textContent).toBe("Your version was sent.The check is reading your version now. This page shows its answer when it is ready.");
    expect(document.activeElement).toBe(state);
    await act(async () => { readGate.resolve(digCheckReadOf("CHECKING")); });
    await settle();
    expect(document.activeElement).toBe(host.querySelector("[data-dig-check='CHECKING']"));
  });

  it("says a signed-out send honestly, keeps the words, offers sign-in in a new tab, and does not read again", async () => {
    const client = clientWith([digCheckReadOf("REFUSED")], [http(401, "SESSION_REQUIRED")]);
    const host = await shown(client);
    await choose(host, "summary", "OWN");
    await type(host, "summary", "A driver says the bus runs emptier.");
    await send(host);
    const error = host.querySelector<HTMLElement>("[data-dig-check-form-error='SIGNED_OUT']")!;
    expect(error.textContent).toBe("Your sign-in has ended, so nothing was sent. Your words are kept here. Sign in again in a new tab, then send again."
      + "Sign in again, in a new tab");
    const link = error.querySelector<HTMLAnchorElement>("[data-dig-check-sign-in]")!;
    expect([link.getAttribute("target"), link.getAttribute("rel"), link.getAttribute("href")!.startsWith("/login")]).toEqual(["_blank", "noopener", true]);
    expect(textOf(host, "summary").querySelector<HTMLTextAreaElement>("[data-dig-check-own]")!.value).toBe("A driver says the bus runs emptier.");
    expect(client.readOwnDigCheck).toHaveBeenCalledTimes(1);
  });

  it("says a send the security check refused, and one too large, in their own words", async () => {
    for (const [failure, line] of [
      [http(403, "CSRF_INVALID"), "This send was not accepted, so nothing was sent. Your words are kept here. Send again; if it happens again, copy your words, then reload the page."],
      [http(413, null), "Your own words are too long to send together. Shorten some of them."]
    ] as const) {
      const host = await shown(clientWith([digCheckReadOf("REFUSED")], [failure]));
      await send(host);
      expect(host.querySelector("[data-dig-check-form-error]")!.textContent).toBe(line);
      await cleanups.pop()!();
    }
  });

  it("keeps the form and the typed words when the read after a send fails, and says the read failed beside them", async () => {
    const client = clientWith([digCheckReadOf("REFUSED"), http(401, "SESSION_REQUIRED")], [new ContractHttpError("NETWORK_FAILURE", 0, "lost")]);
    const host = await shown(client);
    await choose(host, "summary", "OWN");
    await type(host, "summary", "A driver says the bus runs emptier.");
    await send(host);
    expect(client.readOwnDigCheck).toHaveBeenCalledTimes(2);
    expect(host.querySelector("[data-dig-check='FORM']")).not.toBeNull();
    expect(textOf(host, "summary").querySelector<HTMLTextAreaElement>("[data-dig-check-own]")!.value).toBe("A driver says the bus runs emptier.");
    expect(host.querySelector("[data-dig-check-read-failed]")!.textContent).toBe("The check's answer for this dig can't be shown right now.");
  });

  it("on a version the server could not take as it is, reads again by itself and keeps the words", async () => {
    const client = clientWith([digCheckReadOf("REFUSED")], [{ error: "DIG_CHECK_VERSION_INVALID", message: "DIG_CHECK_VERSION_INVALID" }]);
    const host = await shown(client);
    await choose(host, "summary", "OWN");
    await type(host, "summary", "A driver says the bus runs emptier.");
    await send(host);
    expect(host.querySelector("[data-dig-check-form-error]")!.textContent)
      .toBe("This version could not be sent as it is. The page now shows the latest. Check your words, then send again.");
    expect(client.readOwnDigCheck).toHaveBeenCalledTimes(2);
    expect(textOf(host, "summary").querySelector<HTMLTextAreaElement>("[data-dig-check-own]")!.value).toBe("A driver says the bus runs emptier.");
  });

  it("does not read again while the tab is hidden, and reads at once when it is shown again", async () => {
    vi.useFakeTimers();
    let hidden = false;
    const visibility = vi.spyOn(document, "visibilityState", "get").mockImplementation(() => (hidden ? "hidden" : "visible"));
    try {
      const client = clientWith([digCheckReadOf("CHECKING"), digCheckReadOf("ON_THE_PAGE")]);
      const { host, root } = await mount(<V4DigCheck runId={RUN} publicRef={PUBLIC_REF} noteState="KEPT_PRIVATE" catalog={C} locale="en" client={client} recheckMs={1_000} />);
      cleanups.push(() => unmount(root, host));
      await act(async () => { await vi.advanceTimersByTimeAsync(10); });
      hidden = true;
      await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
      expect(client.readOwnDigCheck).toHaveBeenCalledTimes(1);
      hidden = false;
      await act(async () => { document.dispatchEvent(new Event("visibilitychange")); await vi.advanceTimersByTimeAsync(10); });
      expect(client.readOwnDigCheck).toHaveBeenCalledTimes(2);
      expect(host.querySelector("[data-dig-check]")!.getAttribute("data-dig-check")).toBe("ON_THE_PAGE");
    } finally {
      visibility.mockRestore();
      vi.useRealTimers();
    }
  });

  it("stops waiting for a send that never answers: says it could not confirm it, reads again, and the form stays", async () => {
    vi.useFakeTimers();
    try {
      const client = { readOwnDigCheck: vi.fn(async () => digCheckReadOf("REFUSED")), sendDigCheckVersion: vi.fn(() => new Promise<never>(() => undefined)) };
      const { host, root } = await mount(<V4DigCheck runId={RUN} publicRef={PUBLIC_REF} noteState="KEPT_PRIVATE" catalog={C} locale="en" client={client}
        sendGiveUpMs={2_000} />);
      cleanups.push(() => unmount(root, host));
      await act(async () => { await vi.advanceTimersByTimeAsync(10); });
      await act(async () => { host.querySelector<HTMLButtonElement>("[data-dig-check-send]")!.click(); await vi.advanceTimersByTimeAsync(10); });
      expect(host.querySelector("[data-dig-check-send]")!.textContent).toBe("Sending…");
      await act(async () => { await vi.advanceTimersByTimeAsync(2_100); });
      expect(host.querySelector("[data-dig-check-form-error]")!.textContent)
        .toBe("We could not confirm that your version was sent. Your words are kept here. Send again; if it was already sent, the page will say so.");
      expect(host.querySelector("[data-dig-check-send]")!.textContent).not.toBe("Sending…");
      expect(client.readOwnDigCheck).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("tells the page when the check moved on, so the dig's note above is read again", async () => {
    const onMoved = vi.fn();
    const client = clientWith([digCheckReadOf("REFUSED"), digCheckReadOf("CHECKING")], [{ state: "CHECKING", round: 2 }]);
    const { host, root } = await mount(<V4DigCheck runId={RUN} publicRef={PUBLIC_REF} noteState="KEPT_PRIVATE" catalog={C} locale="en" client={client} onMoved={onMoved} />);
    cleanups.push(() => unmount(root, host));
    await settle();
    expect(onMoved).not.toHaveBeenCalled();
    await send(host);
    expect(onMoved).toHaveBeenCalled();
  });
});
