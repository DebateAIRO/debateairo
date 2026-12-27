// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError, type AskParent, type PublicDigParent } from "@debateai/contract";

/*
 * A dig sent from a page of a debate the person deleted meanwhile, from another tab or device, through the one ask hook (useV4Ask): the server
 * starts nothing, and the page says what became of the debate, as far as the deletion is. The hook is the real one; only the server and the
 * pop-ups are stood in.
 */
const server = vi.hoisted(() => ({ createDebate: vi.fn(async (..._args: unknown[]): Promise<unknown> => ({ id: "unused" })),
  readDebateDeletion: vi.fn(async (_runId: string): Promise<unknown> => ({})) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/components/SensitiveDataConsent", () => ({
  isSensitiveDataConsentRefusal: () => false,
  useSensitiveDataConsent: () => ({ ensureConsent: async () => true, declined: false, dialog: null })
}));
vi.mock("@/components/QuestionLanguageChoice", () => ({ useQuestionLanguageChoice: () => ({ ensureChoice: async () => "KEEP", dialog: null }) }));
vi.mock("@/lib/api", () => ({
  COOKIE_SESSION_MARKER: "cookie",
  createDebate: (...args: unknown[]) => server.createDebate(...args),
  contractClient: {
    getAskRoom: async () => null,
    readReadingLevel: async () => ({ reading_level: "plain" }),
    saveReadingLevel: async () => ({ reading_level: "plain" }),
    readDebateDeletion: (runId: string) => server.readDebateDeletion(runId)
  }
}));

import { useV4Ask, type V4AskOutcome } from "../../apps/ui/lib/v4/useV4Ask.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const messages = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/en/${name}.json`), "utf8")) as Record<string, string>;
const CATALOG = messages("v4"), NEW_DEBATE = messages("newDebate");
const OWN: AskParent = { parent_run_id: "f6200000-0000-4000-8000-000000000001", places: ["w"], mode: "quick" };
const PUBLIC: PublicDigParent = { public_ref: "f6200000-0000-4000-8000-000000000002", places: ["path:p-fares"], mode: "quick" };
const NOT_THERE = new ContractHttpError("NOT_FOUND", 404, "RUN_NOT_FOUND", "RUN_NOT_FOUND");

let root: Root | null = null;
let host: HTMLDivElement | null = null;
beforeEach(() => { server.createDebate.mockReset().mockRejectedValue(NOT_THERE); server.readDebateDeletion.mockReset(); });
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

async function press(parent: PublicDigParent | AskParent): Promise<V4AskOutcome> {
  let submit: ReturnType<typeof useV4Ask>["submit"] | null = null;
  function Page(): ReactNode {
    const ask = useV4Ask({ catalog: CATALOG, homeCatalog: {}, newDebateCatalog: NEW_DEBATE, locale: "en", crisisCountryHint: null, mode: "quick", readingLevel: "plain" });
    submit = ask.submit;
    return <>{ask.dialogs}</>;
  }
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<Page />));
  let outcome: V4AskOutcome | null = null;
  await act(async () => { outcome = await submit!("Should the harbour keep its winter ferry? Dig: the fares.", "quick", "dig", parent); });
  return outcome!;
}

describe("a dig of a debate the person deleted meanwhile", () => {
  it.each([
    ["DONE", "Your debate was deleted."],
    ["MARKED", "Your debate is being deleted. Nobody can read it any more, and we finish the rest by ourselves."],
    ["MARKING", "Deleting your debate…"]
  ])("%s: the page says so, and asks about that debate once", async (state, sentence) => {
    server.readDebateDeletion.mockResolvedValue({ state, asked_at: "2034-05-01T10:00:00.000Z" });
    expect(await press(OWN)).toEqual({ kind: "REFUSED", message: sentence });
    expect(server.readDebateDeletion.mock.calls).toEqual([[OWN.parent_run_id]]);
    expect(server.createDebate).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["no deletion of theirs", () => Promise.reject(new ContractHttpError("NOT_FOUND", 404, "RUN_NOT_FOUND", "RUN_NOT_FOUND"))],
    ["a deletion that did not go through, for it went public first", () => Promise.resolve({ state: "WENT_PUBLIC", asked_at: "2034-05-01T10:00:00.000Z" })],
    ["an answer that did not come", () => Promise.reject(new Error("away"))]
  ])("%s: nothing is said to be deleted", async (_name, answer) => {
    server.readDebateDeletion.mockImplementation(answer);
    const outcome = await press(OWN);
    expect(outcome.kind).toBe("REFUSED");
    expect((outcome as { message: string }).message).not.toMatch(/delet/iu);
  });

  it("a dig of a public page is never told so: it is not the person's own debate", async () => {
    expect((await press(PUBLIC)).kind).toBe("REFUSED");
    expect(server.readDebateDeletion).not.toHaveBeenCalled();
  });
});
