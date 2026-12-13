// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError, PRIVATE_COPY_START_REFUSALS, type AskParent, type PublicDigParent } from "@debateai/contract";

/*
 * A dig kept private, through the one ask hook (useV4Ask) the public page and the copy's page both press: each refusal of keeping a dig
 * private is its own plain sentence (on a public page's dig with the box ticked, and on a dig under a place the person's private dig found),
 * nothing else is said for it, and a Start the server put on the person's copy says so to the page. The hook is the real one; only the server
 * and the pop-ups are stood in.
 */
const server = vi.hoisted(() => ({ createDebate: vi.fn(async (..._args: unknown[]): Promise<unknown> => ({ id: "unused" })) }));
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
    saveReadingLevel: async () => ({ reading_level: "plain" })
  }
}));

import { useV4Ask, type V4AskOutcome } from "../../apps/ui/lib/v4/useV4Ask.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const messages = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/en/${name}.json`), "utf8")) as Record<string, string>;
const CATALOG = messages("v4");
const PUBLIC_REF = "f1000000-0000-4000-8000-000000000001";
const KEPT: PublicDigParent = { public_ref: PUBLIC_REF, places: ["path:p-fares"], mode: "quick", keep_private: true };
const UNDER_FINDING: AskParent = { parent_run_id: "f6100000-0000-4000-8000-000000000001", places: ["path:p-night"], mode: "quick" };
const STATUS = (code: string) => (code === "KEEP_PRIVATE_NEEDS_PAID_PLAN" ? 403 : code === "KEEP_PRIVATE_PLACE_INVALID" ? 400
  : code === "PRIVATE_COPY_UNAVAILABLE" ? 503 : 409);
/** The author's own map of their public debate, the box ticked: a dig of their own run, asked to be kept private. */
const AUTHOR_MAP: AskParent = { parent_run_id: "f6100000-0000-4000-8000-0000000000a1", places: ["path:p-fares"], mode: "quick", keep_private: true };

/** The sentence the owner approves for each refusal, as the catalogue holds it. */
const SENTENCES: Readonly<Record<(typeof PRIVATE_COPY_START_REFUSALS)[number], string>> = {
  KEEP_PRIVATE_NEEDS_PAID_PLAN: "Keeping a dig private is for paid plans. Nothing was started.",
  KEEP_PRIVATE_PLACE_NEWER: "This part of the debate changed after your private copy was made, so it cannot be dug on your copy. You can dig it publicly instead. Nothing was started.",
  KEEP_PRIVATE_DEBATE_HIDDEN: "Our team is reviewing this debate, so private copies of it are closed until the review ends. Nothing was started.",
  KEEP_PRIVATE_TOO_DEEP: "This dig would go deeper than digs can go. Nothing was started.",
  KEEP_PRIVATE_NOT_OFFERED: "Keeping a dig private is not offered yet. Nothing was started.",
  KEEP_PRIVATE_PLACE_INVALID: "This dig cannot be kept private from here. Nothing was started.",
  PRIVATE_COPY_UNAVAILABLE: "We couldn't reach your private copy just now. Nothing was started. Please try again."
};

let root: Root | null = null;
let host: HTMLDivElement | null = null;
beforeEach(() => { server.createDebate.mockReset(); });
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

async function press(parent: PublicDigParent | AskParent): Promise<V4AskOutcome> {
  let submit: ReturnType<typeof useV4Ask>["submit"] | null = null;
  function Page(): ReactNode {
    const ask = useV4Ask({ catalog: CATALOG, homeCatalog: {}, newDebateCatalog: {}, locale: "en", crisisCountryHint: null, mode: "quick", readingLevel: "plain" });
    submit = ask.submit;
    return <>{ask.dialogs}</>;
  }
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<Page />));
  let outcome: V4AskOutcome | null = null;
  await act(async () => { outcome = await submit!("Should cities make public transport free? Dig: the fares.", "quick", "dig", parent); });
  return outcome!;
}

describe("a dig kept private, as the one ask hook says it", () => {
  it.each(PRIVATE_COPY_START_REFUSALS.map((code) => [code]))("%s on a public page's dig with the box ticked: its own sentence, nothing else", async (code) => {
    expect(CATALOG[`v4.privateCopy.refused.${code}`]).toBe(SENTENCES[code]);
    server.createDebate.mockRejectedValue(new ContractHttpError("SERVER_FAILURE", STATUS(code), code, code));
    expect(await press(KEPT)).toEqual({ kind: "REFUSED", message: SENTENCES[code] });
    // The page's dig went with its box: keep_private, never without it.
    expect((server.createDebate.mock.calls[0]![7] as { publicParent: PublicDigParent }).publicParent.keep_private).toBe(true);
  });

  it.each(PRIVATE_COPY_START_REFUSALS.map((code) => [code]))("%s on a dig under a place the person's private dig found: the same sentence", async (code) => {
    server.createDebate.mockRejectedValue(new ContractHttpError("SERVER_FAILURE", STATUS(code), code, code));
    expect(await press(UNDER_FINDING)).toEqual({ kind: "REFUSED", message: SENTENCES[code] });
    // Sent as a dig of the private dig's own debate (`parent`), never as a public page's dig.
    expect(server.createDebate.mock.calls[0]![5]).toEqual(UNDER_FINDING);
    expect(server.createDebate.mock.calls[0]![7]).toBeUndefined();
  });

  it.each(PRIVATE_COPY_START_REFUSALS.map((code) => [code]))("%s on the author's own map with the box ticked: the same sentence, asked once", async (code) => {
    server.createDebate.mockRejectedValue(new ContractHttpError(code === "KEEP_PRIVATE_PLACE_INVALID" ? "MALFORMED_REQUEST" : "SERVER_FAILURE", STATUS(code), code, code));
    expect(await press(AUTHOR_MAP)).toEqual({ kind: "REFUSED", message: SENTENCES[code] });
    expect(server.createDebate).toHaveBeenCalledTimes(1);
    expect(server.createDebate.mock.calls[0]![5]).toEqual(AUTHOR_MAP);
  });

  it("a Start the server put on the person's copy says so; one that could not join it says that, and neither reads as a public dig", async () => {
    server.createDebate.mockResolvedValue({ id: "f6100000-0000-4000-8000-000000000003",
      on_private_copy: { private_copy: true, public_ref: PUBLIC_REF, state: "OPEN" } });
    expect(await press(KEPT)).toEqual({ kind: "STARTED", runId: "f6100000-0000-4000-8000-000000000003", onPrivateCopy: true });
    server.createDebate.mockReset();
    server.createDebate.mockResolvedValue({ id: "f6100000-0000-4000-8000-000000000004", private_copy_not_joined: true });
    expect(await press(KEPT)).toEqual({ kind: "STARTED", runId: "f6100000-0000-4000-8000-000000000004", privateCopyNotJoined: true });
  });
});
