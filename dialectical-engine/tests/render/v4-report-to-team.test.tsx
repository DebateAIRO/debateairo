// @vitest-environment jsdom
import { readdirSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError, PublicFlagToTeamRequestSchema } from "@debateai/contract";
import { V4PublicFlag } from "../../apps/ui/components/v4/V4PublicFlag.js";
import { tPlural } from "../../apps/ui/lib/i18n/translate.js";
import { toGoogleAndBack } from "../support/sign-in-trip.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
/**
 * A report the automatic check stopped (the owner's pick of 30 Dec 2026, design C "Three stamps"): the dialog keeps the person's words and sends them
 * to a person with one press, three times a day (migration 0304). What it says is true in each case, and the routes of the law stay in all of them.
 */
const root = resolve(process.cwd(), "apps/ui/messages");
const catalogOf = (language: string) => JSON.parse(readFileSync(resolve(root, language, "v4.json"), "utf8")) as Record<string, string>;
const V4 = catalogOf("en");
const say = (key: string): string => V4[`v4.public.flag.stopped.${key}`]!;
const REF = "11111111-1111-4111-8111-111111111111";
/** The database's own number (migration 0304), as the read tells it. */
const A_DAY = 3;
const READ = "44444444-4444-4444-8444-444444444444";
const WORDS = { where: "The first path", claim: "It names a private person's home.", good_faith: true };
let page: Root | undefined, host: HTMLDivElement | undefined;
afterEach(() => { act(() => page?.unmount()); host?.remove(); page = undefined; });

const find = <T extends HTMLElement = HTMLElement>(selector: string): T | null => host!.querySelector<T>(selector);
const toggle = (): HTMLButtonElement => find<HTMLButtonElement>("[data-public-report]")!;
const key = (): HTMLButtonElement | null => find<HTMLButtonElement>("[data-report-to-team-send]");
const line = (): string => find("[data-public-flag-line]")!.textContent ?? "";
/** What a part says now, without the hidden copy that keeps the dialog's height. */
const now = (selector: string): string => find(`${selector} .pdT-now`)!.textContent ?? "";
const says = (): string => now("[data-report-to-team-says]");
const count = (): string => now("[data-report-to-team-count]");
const stamps = (): number => host!.querySelectorAll(".pdT-mount .pdT-stamp:not(.pdT-go)").length;
const press = (button: HTMLElement) => act(async () => { button.click(); });
const closeIt = () => press(find(`.pd-flagH button[aria-label="${V4["v4.dig.close"]}"]`)!);
type Ports = Readonly<{ readToTeam: ReturnType<typeof vi.fn>; sendToTeam: ReturnType<typeof vi.fn> }>;
function ports(left = 3, checked = true, sendToTeam: () => Promise<unknown> = async () => ({ state: "SENT", left: left - 1 })): Ports {
  return { readToTeam: vi.fn(async () => ({ left, a_day: A_DAY, read_report: checked ? READ : null })), sendToTeam: vi.fn(sendToTeam) };
}
async function put(given: Ports, send: () => Promise<unknown> = async () => ({ state: "NOT_FOUND" })) {
  host = document.body.appendChild(document.createElement("div"));
  page = createRoot(host);
  await act(async () => { page!.render(<V4PublicFlag publicRef={REF} catalog={V4} locale="en" send={send as never} readSession={async () => undefined}
    readToTeam={given.readToTeam as never} sendToTeam={given.sendToTeam as never} />); });
}
async function report() {
  const set = (field: HTMLInputElement | HTMLTextAreaElement, value: string) => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field) as object, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  await act(async () => { set(find<HTMLInputElement>("input[name=where]")!, WORDS.where); set(find<HTMLTextAreaElement>("textarea[name=claim]")!, WORDS.claim); find("input[name=goodFaith]")!.click(); });
  await act(async () => { find("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
}
async function stopped(given: Ports): Promise<Ports> {
  await put(given);
  await press(toggle());
  await report();
  return given;
}
function held(): [() => Promise<unknown>, (value: unknown) => Promise<void>, () => Promise<void>, (error: Error) => Promise<void>] {
  let done: (value: unknown) => void = () => undefined, fail: (error: Error) => void = () => undefined;
  return [() => new Promise((settle, refuse) => { done = settle; fail = refuse; }), (value) => act(async () => { done(value); }), () => act(async () => { fail(new Error("down")); }), (error) => act(async () => { fail(error); })];
}

describe("a stopped report, before the press", () => {
  it("says what the check found and that nobody has read it, keeps the person's words, and holds the day's three", async () => {
    const given = await stopped(ports());
    expect(given.readToTeam).toHaveBeenCalledExactlyOnceWith(REF);
    expect(says()).toBe(`${say("title")}${say("checked")}`);
    expect(find(".pdT-where")!.textContent).toBe(WORDS.where);
    expect(find(".pdT-claim")!.textContent).toBe(WORDS.claim);
    expect(count()).toBe(`3 left today${say("each")}`);
    expect([stamps(), host!.querySelectorAll(".pdT-mount").length]).toEqual([3, A_DAY]);
    expect(key()!.textContent).toBe(say("send"));
    expect(document.activeElement, "focus is on what is said").toBe(find("[data-report-to-team-says]"));
    expect(find("[data-report-to-team-says]")!.getAttribute("role")).toBe("status");
    expect(given.sendToTeam).not.toHaveBeenCalled();
  });
  it("no two of the day's stamps show the same person, and the row is no text for a screen reader", async () => {
    await stopped(ports());
    expect(new Set([...host!.querySelectorAll(".pdT-mount .pdT-head")].map((one) => one.getAttribute("d"))).size).toBe(3);
    expect(find(".pdT-mounts")!.getAttribute("aria-hidden")).toBe("true");
  });
  it("the check did not run: the text does not say that it found nothing", async () => {
    await stopped(ports(3, false));
    expect(says()).toBe(`${say("title")}${say("notChecked")}`);
    expect(host!.textContent).not.toContain(say("checked"));
  });
  it("what is left cannot be read: the line that is true of every stop, with its addresses", async () => {
    await stopped({ readToTeam: vi.fn(async () => { throw new Error("down"); }), sendToTeam: vi.fn() });
    expect(find("[data-report-to-team]")).toBeNull();
    expect(find("[data-public-flag-sent]")!.textContent).toBe(V4["v4.public.flag.NOT_FOUND"]);
  });
  it.each([[3, true], [1, true], [0, true], [2, false]])("%i left, checked %s: the routes of the law are one press away", async (left, checked) => {
    await stopped(ports(left, checked));
    expect(find(".pdT-law summary")!.textContent).toBe(say("routes"));
    expect(find(".pdT-law p")!.textContent).toBe(say("routesText"));
    expect(find(".pdT-law a")!.getAttribute("href")).toBe("mailto:office@dezbatere.ro");
  });
});

describe("the press", () => {
  it("sends the same words once, however often it is pressed; then a person has it, and one stamp fewer is left", async () => {
    const [send, answer] = held();
    const given = await stopped(ports(3, true, send));
    key()!.focus();
    await press(key()!);
    await press(key()!);
    expect(given.sendToTeam).toHaveBeenCalledTimes(1);
    const [ref, body] = given.sendToTeam.mock.calls[0]! as [string, Record<string, unknown>];
    expect(ref).toBe(REF);
    expect(PublicFlagToTeamRequestSchema.parse(body)).toEqual({ ...WORDS, request_id: body.request_id, read_report: READ });
    expect([key()!.textContent, key()!.getAttribute("aria-busy"), key()!.getAttribute("aria-disabled")]).toEqual([say("sending"), "true", "true"]);
    expect([stamps(), count()]).toEqual([2, `2 left today${say("each")}`]);
    expect(says(), "not thanked before it is there").toContain(say("title"));
    await answer({ state: "SENT", left: 2 });
    expect(says()).toBe(`${say("thanks")}${say("willRead")}${say("withTeam")}`);
    expect([key()!.textContent, key()!.getAttribute("aria-busy"), key()!.getAttribute("aria-disabled")]).toEqual([say("sent"), null, "true"]);
    expect([stamps(), count()]).toEqual([2, `2 left today${say("each")}`]);
    expect(document.activeElement, "the Key keeps its focus").toBe(key());
    await press(key()!);
    expect(given.sendToTeam).toHaveBeenCalledTimes(1);
    await closeIt();
    expect([line(), document.activeElement]).toEqual(["", toggle()]);
    await press(toggle());
    expect(find<HTMLTextAreaElement>("textarea[name=claim]")!.value, "a fresh form").toBe("");
  });
  it("the last of the day says when there are three again", async () => {
    await stopped(ports(1));
    await press(key()!);
    expect([stamps(), count()]).toEqual([0, `${say("noneLeft")}You have 3 again tomorrow.`]);
    expect(says()).toContain(say("willRead"));
  });
  it("it fails: the stamp comes back, the dialog says so, and the next press is the same report", async () => {
    const [send, , fail] = held();
    const given = await stopped(ports(2, true, send));
    await press(key()!);
    await fail();
    expect(find("[data-public-flag-failed]")!.getAttribute("role")).toBe("alert");
    expect([stamps(), count(), key()!.textContent]).toEqual([2, `2 left today${say("each")}`, say("send")]);
    expect(document.activeElement).toBe(key());
    await press(key()!);
    const ids = given.sendToTeam.mock.calls.map(([, body]) => (body as { request_id: string }).request_id);
    expect([ids.length, new Set(ids).size]).toEqual([2, 1]);
    expect(find("[data-public-flag-failed]")).toBeNull();
  });
  it("the debate left the public pages meanwhile: no press can work, so the line that is true of every stop takes the Key's place, open or closed", async () => {
    for (const shut of [false, true]) {
      const [send, , , refuse] = held();
      await stopped(ports(2, true, send));
      await press(key()!);
      if (shut) await closeIt();
      await refuse(new ContractHttpError("NOT_FOUND" as never, 404, "DEBATE_NOT_FOUND"));
      expect([key(), find("[data-public-flag-failed]")]).toEqual([null, null]);
      expect(shut ? line() : find("[data-public-flag-sent]")!.textContent).toBe(V4["v4.public.flag.NOT_FOUND"]);
      if (!shut) expect(document.activeElement).toBe(find("[data-public-flag-sent]"));
      act(() => page?.unmount()); host?.remove();
    }
  });
  it("none is left after all (used in another tab): no Key, the address and tomorrow, and focus is not lost", async () => {
    await stopped(ports(1, true, async () => ({ state: "NONE_LEFT", left: 0 })));
    key()!.focus();
    await press(key()!);
    expect(key()).toBeNull();
    expect(find(".pdT-none")!.textContent).toBe(say("noneText"));
    expect(says()).toContain(say("title"));
    expect(document.activeElement).toBe(find("[data-report-to-team-says]"));
  });
  it("none left when it opens: the same, and nothing to press", async () => {
    const given = await stopped(ports(0));
    expect([key(), stamps(), count()]).toEqual([null, 0, `${say("noneLeft")}You have 3 again tomorrow.`]);
    expect(find(".pdT-none a")!.getAttribute("href")).toBe("mailto:support@dezbatere.ro");
    expect(given.sendToTeam).not.toHaveBeenCalled();
  });
});

describe("the dialog closed", () => {
  it("before the press: the quiet line says nobody has read it and leads back; a new report starts from an empty form", async () => {
    const given = await stopped(ports());
    await closeIt();
    expect(line()).toBe(`${say("title")} ${say("see")}`);
    await press(find("[data-report-to-team-open]")!);
    expect(find(".pdT-claim")!.textContent).toBe(WORDS.claim);
    expect(line()).toBe("");
    await closeIt();
    await press(toggle());
    expect(find<HTMLTextAreaElement>("textarea[name=claim]")!.value).toBe("");
    expect(find("[data-report-to-team]")).toBeNull();
    expect(given.sendToTeam).not.toHaveBeenCalled();
  });
  it("none was left; the next day the way back has the Key again, with the same words", async () => {
    const given = await stopped(ports(0));
    await closeIt();
    given.readToTeam.mockResolvedValue({ left: 3, a_day: A_DAY, read_report: null });
    await press(find("[data-report-to-team-open]")!);
    expect([stamps(), key()!.textContent, find(".pdT-claim")!.textContent]).toEqual([3, say("send"), WORDS.claim]);
    expect(says(), "still what the check found").toContain(say("checked"));
  });
  it("a new report that fails to send leaves the stopped one where it was", async () => {
    let answers = 0;
    await put(ports(), async () => { answers += 1; if (answers > 1) throw new Error("down"); return { state: "NOT_FOUND" }; });
    await press(toggle());
    await report();
    await closeIt();
    await press(toggle());
    await report();
    expect(find("[data-public-flag-failed]")).not.toBeNull();
    await closeIt();
    expect(line()).toBe(`${say("title")} ${say("see")}`);
  });
  it("while it is on its way: its answer lands in the quiet line", async () => {
    const [send, answer] = held();
    await stopped(ports(3, true, send));
    await press(key()!);
    await closeIt();
    expect(line()).toBe("");
    await answer({ state: "SENT", left: 2 });
    expect(line()).toBe(V4["v4.public.flag.WITH_A_PERSON"]);
    await press(toggle());
    expect(find("form")).not.toBeNull();
  });
  it.each([["it failed", null], ["none was left", { state: "NONE_LEFT", left: 0 }]])("while it is on its way, and %s: the way back stays, and the form is a fresh one", async (_case, value) => {
    const [send, answer, fail] = held();
    await stopped(ports(1, true, send));
    await press(key()!);
    await closeIt();
    await (value === null ? fail() : answer(value));
    expect(line()).toBe(`${say("title")} ${say("see")}`);
    await press(toggle());
    expect(find("form")).not.toBeNull();
  });
});

describe("the tab goes to Google for the sign-in and comes back", () => {
  const away = async () => { act(() => page?.unmount()); host?.remove(); };
  it("the stopped report that was being sent goes once more, the same report", async () => {
    window.history.replaceState(null, "", `/public/debate/${REF}`);
    const before = await stopped(ports(3, true, () => new Promise(() => undefined)));
    await press(key()!);
    const given = ports();
    const trip = await toGoogleAndBack({ purpose: "REQUEST", leave: away, load: async () => { await put(given); await act(async () => { await new Promise((done) => setTimeout(done, 20)); }); } });
    expect([trip.left, trip.after]).toEqual([true, null]);
    expect(given.sendToTeam.mock.calls).toEqual(before.sendToTeam.mock.calls);
    expect(says()).toContain(say("willRead"));
  });
  it("closed, a stopped report comes back closed, with its way back", async () => {
    window.history.replaceState(null, "", `/public/debate/${REF}`);
    await stopped(ports());
    await closeIt();
    await toGoogleAndBack({ purpose: "VOTE" as never, leave: away, load: async () => { await put(ports()); await act(async () => { await new Promise((done) => setTimeout(done, 20)); }); } });
    expect([find("[data-report-to-team]"), line()]).toEqual([null, `${say("title")} ${say("see")}`]);
    await press(find("[data-report-to-team-open]")!);
    expect(find(".pdT-claim")!.textContent).toBe(WORDS.claim);
  });
  it("a new report being written after a stopped one was closed is what comes back, not the stopped one", async () => {
    window.history.replaceState(null, "", `/public/debate/${REF}`);
    await stopped(ports());
    await closeIt();
    await press(toggle());
    await act(async () => { const claim = find<HTMLTextAreaElement>("textarea[name=claim]")!; Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(claim, "Another thing."); claim.dispatchEvent(new Event("input", { bubbles: true })); });
    await toGoogleAndBack({ purpose: "REQUEST", leave: away, load: async () => { await put(ports()); await act(async () => { await new Promise((done) => setTimeout(done, 20)); }); } });
    expect(find("[data-report-to-team]")).toBeNull();
    expect(find<HTMLTextAreaElement>("textarea[name=claim]")!.value).toBe("Another thing.");
  });
});

describe("in every language", () => {
  const languages = readdirSync(root).filter((name) => statSync(resolve(root, name)).isDirectory());
  it.each(languages)("%s: every text, each count in its own form, the two addresses", (language) => {
    const words = catalogOf(language);
    const plain = Object.keys(V4).filter((name) => name.startsWith("v4.public.flag.stopped.") && !/\.(?:one|other)$/u.test(name));
    expect(plain.length).toBe(15);
    for (const name of plain) {
      expect(words[name]?.trim().length, name).toBeGreaterThan(0);
      if (language !== "en") expect(words[name], name).not.toBe(V4[name]);
    }
    expect(words["v4.public.flag.stopped.noneText"]).toContain("support@dezbatere.ro");
    expect(words["v4.public.flag.stopped.routesText"]).toContain("office@dezbatere.ro");
    const forms = new Set([1, 2, 3].map((n) => new Intl.PluralRules(language).select(n)));
    for (const form of forms) expect(words[`v4.public.flag.stopped.left.${form}`], `left.${form}`).toBeDefined();
    expect(words[`v4.public.flag.stopped.tomorrow.${new Intl.PluralRules(language).select(A_DAY)}`]).toContain("{count}");
    expect(new Set([1, 2, 3].map((n) => tPlural(words, "v4.public.flag.stopped.left", n, language))).size, "1, 2 and 3 read apart").toBe(3);
    expect(tPlural(words, "v4.public.flag.stopped.left", 3, language)).toContain("3");
  });
});
