// @vitest-environment jsdom

import { act,createContext,createElement,useContext,type ReactNode } from "react";
import { createRoot,type Root } from "react-dom/client";
import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";
import type { LocaleCode } from "../../apps/ui/lib/i18n/locales.js";
import type { MessageCatalog } from "../../apps/ui/lib/i18n/translate.js";
import chromeEn from "../../apps/ui/messages/en/chrome.json" with { type: "json" };
import supportEn from "../../apps/ui/messages/en/support.json" with { type: "json" };
import homeEn from "../../apps/ui/messages/en/home.json" with { type: "json" };

const Context = createContext<Readonly<{ locale: LocaleCode;catalog: MessageCatalog }> | null>(null);
vi.mock("@/lib/i18n/I18nProvider",() => ({
  I18nProvider({ locale,catalog,children }: Readonly<{ locale: LocaleCode;catalog: MessageCatalog;children: ReactNode }>) {
    return createElement(Context.Provider,{ value: { locale,catalog } },children);
  },
  useChromeI18n() {
    return useContext(Context) ?? { locale: "en",catalog: { ...chromeEn,...supportEn,...homeEn } };
  }
}));

import { Assistant,supportAssistantClient,type SupportAssistantClient } from "../../apps/ui/components/support/Assistant.js";
import { announceSessionChange } from "../../apps/ui/components/support/sessionChange.js";

/**
 * The help chat saves its conversations on the server. The server names a saved conversation with a token the browser
 * sends back with the next message, and a short reference the full help page shows. The panel holds both in memory
 * only, keeps them when a reply carries none, and drops them whenever the conversation is cleared.
 */
type Reply = Awaited<ReturnType<SupportAssistantClient["sendMessage"]>>;
const TOKEN_1 = "a".repeat(43);
const TOKEN_2 = "B".repeat(42) + "-";
const saved = (token: string,reference: string): Reply => ({ outcome: "NO_SOURCE",text: "An answer",saved: { token,reference } });
const unsaved: Reply = { outcome: "NO_SOURCE",text: "An answer" };
let root: Root | null = null;

function transport(...replies: Reply[]) {
  const queue = [...replies];
  return {
    sendMessage: vi.fn(async (_text: string,_language: string,_conversation?: string) => queue.shift() ?? unsaved),
    isSignedIn: vi.fn(async () => false)
  };
}
async function render(client: SupportAssistantClient,fullPage = true) {
  await act(async () => root!.render(<Assistant client={client} signedIn={false} fullPage={fullPage} />));
}
async function send(text = "Help me") {
  const form = document.querySelector<HTMLFormElement>("form[data-support-composer]")!;
  const input = form.querySelector<HTMLInputElement>('input[name="support-message"]')!;
  await act(async () => {
    input.value = text;
    form.dispatchEvent(new Event("submit",{ bubbles: true,cancelable: true }));
    await Promise.resolve();
  });
}
const reference = () => document.querySelector("[data-support-reference]");

describe("the help chat's saved conversation",() => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
    sessionStorage.clear();
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    if (root !== null) await act(async () => root!.unmount());
    root = null;
    document.body.replaceChildren();
    sessionStorage.clear();
    vi.unstubAllGlobals();
  });

  it("sends no token first, then the token the server gave, and shows its reference under This conversation",async () => {
    const client = transport(saved(TOKEN_1,"0A1B2C3D"),saved(TOKEN_1,"0A1B2C3D"));
    await render(client);
    expect(reference()).toBeNull();
    await send("First");
    expect(client.sendMessage.mock.calls[0]).toEqual(["First","en"]);
    expect(reference()?.textContent).toBe(`${supportEn["support.conversationReference"]}0A1B2C3D`);
    expect(reference()?.closest("section")?.querySelector("h2")?.textContent).toBe(supportEn["support.thisConversation"]);
    await send("Second");
    expect(client.sendMessage.mock.calls[1]).toEqual(["Second","en",TOKEN_1]);
  });

  it("keeps the conversation it holds when a reply carries none, and takes a new one when the server starts one",async () => {
    const client = transport(saved(TOKEN_1,"0A1B2C3D"),unsaved,saved(TOKEN_2,"FFEE0011"),unsaved);
    await render(client);
    await send("One");
    await send("Two");
    expect(client.sendMessage.mock.calls[1]![2]).toBe(TOKEN_1);
    expect(reference()?.textContent).toContain("0A1B2C3D");
    await send("Three");
    expect(client.sendMessage.mock.calls[2]![2]).toBe(TOKEN_1);
    expect(reference()?.textContent).toContain("FFEE0011");
    await send("Four");
    expect(client.sendMessage.mock.calls[3]![2]).toBe(TOKEN_2);
  });

  it("forgets the conversation on New conversation: no reference, and the next message carries no token",async () => {
    const client = transport(saved(TOKEN_1,"0A1B2C3D"));
    await render(client);
    await send("One");
    expect(reference()).not.toBeNull();
    await act(async () => document.querySelector<HTMLButtonElement>("[data-support-new]")!.click());
    expect(reference()).toBeNull();
    await send("Two");
    expect(client.sendMessage.mock.calls[1]).toEqual(["Two","en"]);
  });

  it("drops a reply that arrives after New conversation: no message, no token, no reference, not busy",async () => {
    let resolveFirst: (reply: Reply) => void = () => undefined;
    const client = {
      sendMessage: vi.fn((_text: string,_language: string,_conversation?: string): Promise<Reply> => client.sendMessage.mock.calls.length === 1
        ? new Promise<Reply>((resolve) => { resolveFirst = resolve; })
        : Promise.resolve(unsaved)),
      isSignedIn: vi.fn(async () => false)
    };
    await render(client);
    await send("One");
    await act(async () => document.querySelector<HTMLButtonElement>("[data-support-new]")!.click());
    await act(async () => { resolveFirst(saved(TOKEN_1,"0A1B2C3D")); await Promise.resolve(); });
    expect(document.querySelectorAll("[data-support-conversation] > li")).toHaveLength(0);
    expect(reference()).toBeNull();
    expect(document.querySelector<HTMLButtonElement>("[data-support-send]")!.disabled).toBe(false);
    await send("Two");
    expect(client.sendMessage.mock.calls[1]).toEqual(["Two","en"]);
  });

  it("forgets the conversation when the signed-in person changes",async () => {
    const client = transport(saved(TOKEN_1,"0A1B2C3D"));
    await render(client,false);
    await send("One");
    await act(async () => { announceSessionChange(); await Promise.resolve(); });
    await send("Two");
    expect(client.sendMessage.mock.calls[1]).toEqual(["Two","en"]);
  });

  it("never writes the token or the reference to the browser's storage",async () => {
    const client = transport(saved(TOKEN_1,"0A1B2C3D"));
    await render(client);
    await send("One");
    for (const store of [sessionStorage,localStorage]) {
      for (let index = 0; index < store.length; index += 1) {
        const value = store.getItem(store.key(index)!) ?? "";
        expect(value).not.toContain(TOKEN_1);
        expect(value).not.toContain("0A1B2C3D");
      }
    }
  });

  it("reads the pair from the response and sends the token in the body only",async () => {
    const bodies: unknown[] = [];
    const fetch = vi.fn(async (url: string,init?: RequestInit) => {
      if (url === "/api/v1/support/messages") {
        bodies.push(JSON.parse(String(init?.body)));
        expect(JSON.stringify(init?.headers ?? {})).not.toContain(TOKEN_1);
        return new Response(JSON.stringify({ outcome: "NO_SOURCE",text: "Answer",conversation: TOKEN_1,reference: "0A1B2C3D" }),
          { status: 200,headers: { "content-type": "application/json" } });
      }
      throw new Error(`UNEXPECTED_FETCH:${url}`);
    });
    vi.stubGlobal("fetch",fetch);
    const first = await supportAssistantClient.sendMessage("Question","en");
    expect(first.saved).toEqual({ token: TOKEN_1,reference: "0A1B2C3D" });
    await supportAssistantClient.sendMessage("Again","en",TOKEN_1);
    expect(bodies).toEqual([{ text: "Question",language: "en" },{ text: "Again",language: "en",conversation: TOKEN_1 }]);
    expect(fetch.mock.calls.every(([url]) => !String(url).includes(TOKEN_1))).toBe(true);
  });

  it("tells the person to quote the reference after the support address in the widget, and only while one is held",async () => {
    const client = transport(saved(TOKEN_1,"0A1B2C3D"));
    await render(client,false);
    const openHuman = async () => act(async () => document.querySelector<HTMLButtonElement>("[data-support-escalate]")!.click());
    await openHuman();
    const address = () => document.querySelector("[data-support-human-address]");
    expect(address()?.textContent).toContain("support@dezbatere.ro");
    expect(document.querySelector("[data-support-human-reference]")).toBeNull();
    await openHuman();
    await send("One");
    await openHuman();
    expect(document.querySelector("[data-support-human-reference]")?.textContent)
      .toBe(supportEn["support.humanAddressReference"].replace("{reference}","0A1B2C3D"));
    expect(address()?.textContent).toContain("0A1B2C3D");
    // A fixed notice in the panel's foot, never inside a reply marked as made by an AI.
    expect(address()?.closest("[data-ai-generated]")).toBeNull();
  });

  it("shows the reference sentence under a crisis reply's Talk to a human on the full page, and drops it on New conversation",async () => {
    const client = transport(saved(TOKEN_1,"0A1B2C3D"),{ outcome: "CRISIS",text: "Help numbers" },{ outcome: "CRISIS",text: "Help numbers" });
    await render(client);
    await send("One");
    await send("Two");
    await act(async () => document.querySelector<HTMLButtonElement>("[data-support-help-human]")!.click());
    expect(document.querySelector("[data-support-human-reference]")?.textContent).toContain("0A1B2C3D");
    expect(document.querySelector("[data-support-human-address]")?.closest("[data-ai-generated]")).toBeNull();
    await act(async () => document.querySelector<HTMLButtonElement>("[data-support-new]")!.click());
    await send("Three");
    await act(async () => document.querySelector<HTMLButtonElement>("[data-support-help-human]")!.click());
    expect(document.querySelector("[data-support-human-address]")).not.toBeNull();
    expect(document.querySelector("[data-support-human-reference]")).toBeNull();
  });

  it("says the conversation is saved, with a link to the Privacy Policy, beside the AI lines",async () => {
    await render(transport());
    const notice = document.querySelector("[data-support-notice]")!;
    expect(notice.textContent).toContain(supportEn["support.aiLead"]);
    expect(notice.textContent).toContain(supportEn["support.notice"]);
    const link = notice.querySelector<HTMLAnchorElement>("a[data-support-privacy-link]")!;
    expect(link.getAttribute("href")).toBe("/privacy");
    expect(link.textContent).toBe(supportEn["support.noticePrivacyLink"]);
  });
});
