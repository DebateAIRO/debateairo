// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HELP_CHAT_OUTCOMES } from "@debateai/contract";
import { HelpChatReadersPanel } from "../../apps/ui/components/staff/HelpChatReadersPanel.js";
import { HelpChatsPanel } from "../../apps/ui/components/staff/HelpChatsPanel.js";
import { createHelpChatsClient, type HelpChatReadersClient } from "../../apps/ui/lib/helpChatsApi.js";
import english from "../../apps/ui/messages/en/staff.json";
import romanian from "../../apps/ui/messages/ro/staff.json";
import { CSRF_COOKIE, holdReadableCookies, STAFF_CSRF_COOKIE } from "../support/sessionCookie.js";

beforeEach(() => holdReadableCookies(CSRF_COOKIE, STAFF_CSRF_COOKIE).drop);

/**
 * The Team page's "Help chats" (migration 0252), through the real client over a fake server: the list with no words (when each
 * started, its last message, its language, signed in or not, how many messages, its reference), Open in the row's first cell, a box
 * that finds by reference, "Show older" with the cursor passed back as it came; a refused read draws nothing, a server fault keeps
 * the list and says so. Open draws the reading panel, and one more press opens the conversation: who wrote each turn, when, the
 * help chat's reply kind in plain words, the text, its articles, buttons and link; each refusal in plain words; closing drops what
 * was read. Below, the Owner's list of who may read help chats. Words are made up.
 */
const S = english as Readonly<Record<string, string>>;
const FIRST = "a1000000-0000-4000-8000-000000000001";
const SECOND = "b2000000-0000-4000-8000-000000000002";
const THIRD = "c3000000-0000-4000-8000-000000000003";
const MEMBER = "e5000000-0000-4000-8000-000000000005";
const PERSON = "How do I make my debate public?";
const HELPER = "Open the debate and press Publish.";
const CURSOR = "2026-12-10T08:00:00.123456+00:00";
const listed = (id: string, more: Record<string, unknown> = {}) => ({ id, reference: id.slice(0, 8).toUpperCase(), started_at: "2026-12-10T09:00:00.000Z",
  last_message_at: "2026-12-10T09:05:00.000Z", language: "en", signed_in: false, turns: 4, ...more });
const READ = { id: FIRST, reference: "A1000000", language: "de", signed_in: false, started_at: "2026-12-10T09:00:00.000Z", last_message_at: "2026-12-10T09:05:00.000Z",
  turns: [
    { seq: 1, role: "person", at: "2026-12-10T09:00:00.000Z", outcome: "ANSWER_GROUNDED", text: PERSON, sources: [], actions: [], link: null },
    { seq: 2, role: "helper", at: "2026-12-10T09:00:05.000Z", outcome: "ANSWER_GROUNDED", text: HELPER, sources: ["publish-a-debate"], actions: ["open-debates"], link: "/help" },
    { seq: 3, role: "person", at: "2026-12-10T09:05:00.000Z", outcome: "OFF_TOPIC", text: "And the weather?", sources: [], actions: [], link: null },
    { seq: 4, role: "helper", at: "2026-12-10T09:05:02.000Z", outcome: "OFF_TOPIC", text: "I can only help with this site.", sources: [], actions: [], link: null }
  ] };

type Asked = Readonly<{ path: string; search: string; method: string; body: unknown; cache: string | undefined; csrf: string | null }>;
function server(options: Readonly<{ list?: () => Response; read?: () => Response }> = {}) {
  const asked: Asked[] = [];
  const fetchImplementation = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input).slice(String(input).indexOf("/v1/")), "http://localhost");
    asked.push({ path: url.pathname, search: url.search, method: init?.method ?? "GET", body: init?.body === undefined ? null : JSON.parse(String(init.body)),
      cache: init?.cache, csrf: new Headers(init?.headers).get("x-staff-csrf-token") });
    if (url.pathname === "/v1/admin/help-chats") {
      if (options.list !== undefined) return options.list();
      if (url.searchParams.get("before") === CURSOR) return Response.json({ conversations: [listed(THIRD, { language: "ar", signed_in: true })], next_before: null });
      if (url.searchParams.get("reference") !== null) return Response.json({ conversations: [listed(SECOND)], next_before: null });
      return Response.json({ conversations: [listed(FIRST, { signed_in: true, language: "ro" }), listed(SECOND)], next_before: CURSOR });
    }
    if (url.pathname === `/v1/admin/help-chats/${FIRST}/read`) return (options.read ?? (() => Response.json(READ)))();
    return Response.json({ error: "UNEXPECTED" }, { status: 500 });
  }) as typeof fetch;
  return { client: createHelpChatsClient({ fetchImplementation }), asked };
}

let root: Root;
let host: HTMLDivElement;
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const mount = async (api: ReturnType<typeof server>) => { await act(async () => root.render(<HelpChatsPanel client={api.client} catalog={english}/>)); };
const text = (selector: string) => host.querySelector(selector)?.textContent ?? "";
async function press(element: Element | null) { await act(async () => { (element as HTMLElement).click(); }); }
const button = (words: string) => [...host.querySelectorAll("button")].find((item) => item.textContent === words) ?? null;
async function type(value: string) {
  const input = host.querySelector<HTMLInputElement>("#help-chats-reference")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function submit() { await act(async () => { host.querySelector("[data-help-chats-find]")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); }
const rows = () => [...host.querySelectorAll("[data-help-chat]")].map((row) => row.getAttribute("data-help-chat"));

describe("Help chats: the list", () => {
  it("lists each conversation with no words: started, last message, language, signed in or not, messages, reference; Open in the first cell", async () => {
    const api = server();
    await mount(api);
    expect(text("#sf-help-chats-t")).toBe("Help chats");
    expect(api.asked).toEqual([{ path: "/v1/admin/help-chats", search: "", method: "GET", body: null, cache: "no-store", csrf: null }]);
    expect([...host.querySelectorAll("[data-help-chats-rows] th")].map((cell) => cell.textContent))
      .toEqual(["Started (UTC)", "Last message (UTC)", "Language", "Signed in", "Messages", "Reference"]);
    expect(rows()).toEqual([FIRST, SECOND]);
    const first = [...host.querySelector(`[data-help-chat="${FIRST}"]`)!.querySelectorAll("td")].map((cell) => cell.textContent);
    expect(first.slice(1)).toEqual([expect.stringContaining("09:05"), "Română", "Signed in", "4", "A1000000"]);
    expect(first[0]).toContain("09:00");
    expect(text(`[data-help-chat="${SECOND}"]`)).toContain("Not signed in");
    for (const open of host.querySelectorAll("[data-help-chats-open]")) expect(open.closest("td")).toBe(open.closest("tr")!.querySelector("td"));
    expect(host.innerHTML).not.toContain(PERSON);
  });

  it("finds by reference in upper case, refuses a reference that cannot be one without asking, and Show all lists everyone again", async () => {
    const api = server();
    await mount(api);
    await type("b2z");
    await submit();
    expect(text("[data-help-chats-said]")).toBe(S["staff.helpChats.badReference"]);
    expect(api.asked).toHaveLength(1);
    await type("b2");
    await submit();
    expect(api.asked.at(-1)).toMatchObject({ path: "/v1/admin/help-chats", search: "?reference=B2" });
    expect(rows()).toEqual([SECOND]);
    expect(text("[data-help-chats-said]")).toBe("");
    await press(host.querySelector("[data-help-chats-all]"));
    expect(api.asked.at(-1)).toMatchObject({ search: "" });
    expect(rows()).toEqual([FIRST, SECOND]);
    expect(host.querySelector("[data-help-chats-all]")).toBeNull();
  });

  it("warns when a full reference finds more than one conversation; not for one, and not for a shorter search", async () => {
    // Two conversations whose ids start with the same eight characters, as can happen once there are very many.
    const twin = "a1000000-1111-4000-8000-000000000009";
    let answer = [listed(FIRST), listed(twin, { language: "de" })];
    await mount(server({ list: () => Response.json({ conversations: answer, next_before: null }) }));
    const shared = () => host.querySelector("[data-help-chats-shared]")?.textContent ?? null;
    // The whole list holds both, but nothing was looked for: no line.
    expect(shared()).toBeNull();
    await type("a1000000");
    await submit();
    expect(rows()).toEqual([FIRST, twin]);
    expect(shared()).toBe(S["staff.helpChats.sharedReference"]);
    // A shorter search that finds both: no line.
    await type("a1");
    await submit();
    expect(rows()).toEqual([FIRST, twin]);
    expect(shared()).toBeNull();
    // A full reference that finds one: no line.
    answer = [listed(FIRST)];
    await type("A1000000");
    await submit();
    expect(rows()).toEqual([FIRST]);
    expect(shared()).toBeNull();
  });

  it("says when no saved help chat has the reference", async () => {
    await mount(server({ list: () => Response.json({ conversations: [], next_before: null }) }));
    expect(text("[data-help-chats-empty]")).toBe(S["staff.helpChats.empty"]);
    await type("ff");
    await submit();
    expect(text("[data-help-chats-empty]")).toBe("No saved help chat has a reference starting with FF.");
  });

  it("Show older asks with the cursor exactly as it came and adds the older conversations below", async () => {
    const api = server();
    await mount(api);
    await press(host.querySelector("[data-help-chats-more]"));
    expect(api.asked.at(-1)!.search).toBe(`?before=${encodeURIComponent(CURSOR)}`);
    expect(rows()).toEqual([FIRST, SECOND, THIRD]);
    expect(host.querySelector("[data-help-chats-more]")).toBeNull();
    expect(text(`[data-help-chat="${THIRD}"]`)).toContain("العربية");
  });

  it("draws nothing when the read is refused, and keeps the list with a line when the server could not answer later", async () => {
    await mount(server({ list: () => Response.json({ error: "STAFF_REQUEST_REFUSED" }, { status: 403 }) }));
    expect(host.innerHTML).toBe("");
    let fail = false;
    await act(async () => root.unmount());
    root = createRoot(host);
    const api = server({ list: () => fail ? Response.json({ error: "STAFF_UNAVAILABLE" }, { status: 503 })
      : Response.json({ conversations: [listed(FIRST)], next_before: null }) });
    await mount(api);
    fail = true;
    await type("a1");
    await submit();
    expect(text("[data-help-chats-said]")).toBe(S["staff.helpChats.failed"]);
    expect(rows()).toEqual([FIRST]);
  });
});

describe("Help chats: reading one", () => {
  it("opens the panel first, then the conversation with one more press; who, when, the reply kind, the text; closing drops it", async () => {
    const api = server();
    await mount(api);
    await press(host.querySelector(`[data-help-chats-open="${FIRST}"]`));
    expect(text("#help-chats-read-title")).toBe("Read this conversation");
    expect(text("[data-help-chats-read]")).toContain(S["staff.helpChats.read.hint"]);
    expect(text("[data-help-chats-read]")).toContain("Reference A1000000");
    expect(document.activeElement?.textContent).toBe(S["staff.helpChats.read.open"]);
    expect(api.asked.filter((request) => request.method === "POST")).toEqual([]);
    await press(button(S["staff.helpChats.read.open"]!));
    expect(api.asked.filter((request) => request.method === "POST")).toEqual([{ path: `/v1/admin/help-chats/${FIRST}/read`, search: "", method: "POST",
      body: {}, cache: "no-store", csrf: expect.any(String) }]);
    const turns = [...host.querySelectorAll("[data-help-chats-turn]")];
    expect(turns.map((turn) => turn.getAttribute("data-help-chats-turn"))).toEqual(["person", "helper", "person", "helper"]);
    expect(turns.map((turn) => turn.querySelector("p.b")!.textContent)).toEqual(["The person", "The help chat", "The person", "The help chat"]);
    expect(turns.map((turn) => turn.querySelector("[data-help-chats-text]")!.textContent)).toEqual([PERSON, HELPER, "And the weather?", "I can only help with this site."]);
    expect(turns[0]!.querySelector("[data-help-chats-turn-at]")!.textContent).toMatch(/09:00:00 UTC$/u);
    // The reply kind is said on the help chat's turns only, in plain words.
    expect(turns.map((turn) => turn.querySelector("[data-help-chats-kind]")?.textContent ?? null))
      .toEqual([null, "Answered from a help article", null, "Refused: off topic"]);
    expect(turns[1]!.querySelector("[data-help-chats-sources]")!.textContent).toBe("Help articles: publish-a-debate");
    expect(turns[1]!.querySelector("[data-help-chats-actions]")!.textContent).toBe("Buttons offered: open-debates");
    expect(turns[1]!.querySelector("[data-help-chats-link]")!.textContent).toBe("Link shown: /help");
    expect(turns[0]!.querySelector("[data-help-chats-text]")!.getAttribute("lang")).toBe("de");
    expect(button(S["staff.helpChats.read.open"]!)).toBeNull();
    await press(button(S["staff.helpChats.read.close"]!));
    expect(host.querySelector("[data-help-chats-read]")).toBeNull();
    expect(host.innerHTML).not.toContain(PERSON);
    await press(host.querySelector(`[data-help-chats-open="${FIRST}"]`));
    expect(host.innerHTML).not.toContain(PERSON);
    expect(button(S["staff.helpChats.read.open"]!)).not.toBeNull();
  });

  it("says each refusal in plain words, and shows no conversation", async () => {
    const cases: ReadonlyArray<readonly [number, string, string]> = [
      [404, "HELP_CHAT_READ_NOT_FOUND", S["staff.helpChats.read.notFound"]!],
      [409, "HELP_CHAT_READ_GONE", S["staff.helpChats.read.gone"]!],
      [409, "HELP_CHAT_READ_EXPIRED", S["staff.helpChats.read.expired"]!],
      [503, "STAFF_ALERT_UNAVAILABLE", S["staff.helpChats.read.locked"]!],
      [403, "STAFF_REQUEST_REFUSED", S["staff.helpChats.read.failed"]!],
      [503, "STAFF_UNAVAILABLE", S["staff.helpChats.read.failed"]!]
    ];
    for (const [status, code, words] of cases) {
      await act(async () => root.unmount());
      root = createRoot(host);
      await mount(server({ read: () => Response.json({ error: code }, { status }) }));
      await press(host.querySelector(`[data-help-chats-open="${FIRST}"]`));
      await press(button(S["staff.helpChats.read.open"]!));
      expect(text("[data-help-chats-read-said]"), code).toBe(words);
      expect(host.querySelector("[data-help-chats-turn]"), code).toBeNull();
    }
  });
});

describe("Help chats: the words", () => {
  it("every reply kind the chat saves has plain words, never its code", () => {
    for (const outcome of HELP_CHAT_OUTCOMES) {
      const words = S[`staff.helpChats.kind.${outcome}`];
      expect(words, outcome).toBeTruthy();
      expect(words, outcome).not.toMatch(/[A-Z]{2,}_|_[A-Z]{2,}/u);
    }
  });

  it("names no AI model or vendor, and calls the feature the help chat", () => {
    const keys = Object.keys(S).filter((key) => key.startsWith("staff.helpChats.") || key.startsWith("staff.helpChatReaders."));
    const words = keys.map((key) => S[key]!).join("\n");
    expect(words).not.toMatch(/anthropic|claude|openai|gpt|deepinfra|perplexity|bedrock|nano-?gpt|qwen|glm|deepseek|llama|mistral|gemini|model/iu);
    expect(words).not.toMatch(/support assistant|support chat|helper/iu);
  });

  it("the Romanian catalogue holds every new key in Romanian, with the same placeholders", () => {
    const ro = romanian as Readonly<Record<string, string>>;
    const keys = Object.keys(S).filter((key) => key.startsWith("staff.helpChats.") || key.startsWith("staff.helpChatReaders."));
    expect(keys.length).toBe(71);
    const placeholders = (text: string) => (text.match(/\{[a-zA-Z]+\}/gu) ?? []).sort().join(",");
    // A time with its zone reads the same in both languages; every other text differs from the English one.
    const sameInBoth = new Set(["staff.helpChats.read.at"]);
    for (const key of keys) {
      expect(typeof ro[key], key).toBe("string");
      expect(placeholders(ro[key]!), key).toBe(placeholders(S[key]!));
      if (!sameInBoth.has(key)) expect(ro[key], key).not.toBe(S[key]);
    }
  });
});

describe("Who may read help chats", () => {
  const members = (since: string | null) => ({ members: [{ staff_id: MEMBER, pseudonym: `staff-${MEMBER.replaceAll("-", "")}`, since }] });
  function readers(first: ReturnType<typeof members> | Error, after = first) {
    let current = first;
    return {
      cancel: vi.fn(),
      read: vi.fn(async () => { if (current instanceof Error) throw current; return current; }),
      give: vi.fn(async () => { current = after; return { operation_id: MEMBER, outcome: "COMPLETED", recorded_at: "2026-12-11T04:00:00.000Z" }; }),
      takeBack: vi.fn(async () => { current = after; return { operation_id: MEMBER, outcome: "COMPLETED", recorded_at: "2026-12-11T04:00:00.000Z" }; })
    };
  }
  const show = async (client: ReturnType<typeof readers>) => {
    await act(async () => root.render(<HelpChatReadersPanel client={client as unknown as HelpChatReadersClient} catalog={english}/>));
    await act(async () => { await Promise.resolve(); });
  };

  it("renders nothing for anyone but the Owner", async () => {
    await show(readers(new Error("FORBIDDEN")));
    expect(host.innerHTML).toBe("");
  });

  it("lists each member with whether they may read; Allow asks for the key, then says it is done; Take back can be cancelled", async () => {
    const client = readers(members(null), members("2026-12-11T04:00:00.000Z"));
    await show(client);
    expect(text("#sf-help-chat-readers-t")).toBe("Who may read help chats");
    expect(text("[data-help-chat-reader]")).toContain(S["staff.helpChatReaders.mayNot"]);
    await press(button(S["staff.helpChatReaders.give"]!));
    expect(text("[data-help-chat-readers-confirm]")).toContain(`Allow staff-${MEMBER.replaceAll("-", "")} to read help chats?`);
    expect(client.give).not.toHaveBeenCalled();
    await press(button(S["staff.helpChatReaders.confirm"]!));
    expect(client.give).toHaveBeenCalledWith(MEMBER);
    expect(text("[data-help-chat-readers]")).toContain(S["staff.helpChatReaders.given"]);
    expect(text("[data-help-chat-reader]")).toContain("May read help chats since 11 Dec 2026");
    await press(button(S["staff.helpChatReaders.takeBack"]!));
    await press(button(S["staff.helpChatReaders.cancel"]!));
    expect(client.takeBack).not.toHaveBeenCalled();
  });

  it("says the database's refusals in plain words", async () => {
    const { ContractHttpError } = await import("@debateai/contract");
    const client = readers(members(null));
    client.give.mockRejectedValueOnce(new ContractHttpError("SERVER_FAILURE", 409, "STAFF_REQUEST_FAILED", "HELP_CHAT_READER_ALREADY"));
    await show(client);
    await press(button(S["staff.helpChatReaders.give"]!));
    await press(button(S["staff.helpChatReaders.confirm"]!));
    expect(text("[data-help-chat-readers]")).toContain(S["staff.helpChatReaders.already"]);
  });
});
