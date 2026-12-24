/**
 * Start-up and the Provider Register. Both programs start with the server's declared list of model addresses as it is: it still
 * names NanoGPT, whose model no debate may ask any more, and a server is never kept from starting by an address it does not use.
 */
import { describe, expect, it } from "vitest";
import {
  PREVIEW_REVIEWED_PROVIDER_REFS, assertDeploymentProviderTargets, assertPreviewTargetSet, assertPricedProviderTargets, parseProviderDiscoveryTargets,
  previewModelRowForRef, previewTargetJsonRow
} from "@debateai/providers";
import { parseDeclaredProviderTargets } from "../../apps/api/src/provider-discovery.js";

const configuredOf = (refs: readonly string[]) => refs.map((ref) => {
  const row = previewModelRowForRef(ref)!;
  return { providerRef: ref, maker: row.maker, adapterKind: row.adapterKind };
});
const jsonOf = (refs: readonly string[]): string => JSON.stringify(refs.map(previewTargetJsonRow));
const HOSTED = Object.freeze({ mode: "hosted", nodeEnv: "production" } as const);
/** The live server's list, and the same before OpenAI's own address was set: Luna is reached through NanoGPT alone. */
const LIVE = PREVIEW_REVIEWED_PROVIDER_REFS;
const BEFORE_OPENAI = LIVE.filter((ref) => ref !== "preview:gpt-6-luna-openai");

describe("start-up with the server's declared addresses", () => {
  it.each([["the live list", LIVE], ["the list before OpenAI's own address", BEFORE_OPENAI]] as const)(
    "%s, NanoGPT's address included, starts the API and the runner", (_name, refs) => {
      expect(refs).toContain("preview:gpt-6-luna-nanogpt");
      // The API's start-up decision (apps/api/src/main.ts, stage "provider-targets").
      const declared = parseDeclaredProviderTargets({ targetsJson: jsonOf(refs), configuredProviders: configuredOf(refs), ...HOSTED });
      expect(declared.map((target) => target.providerRef)).toEqual(refs);
      expect(() => assertPreviewTargetSet(declared)).not.toThrow();
      // The runner's (readRunnerSiteContext), statement for statement.
      const runner = parseProviderDiscoveryTargets(jsonOf(refs), configuredOf(refs));
      expect(() => {
        assertDeploymentProviderTargets(runner, HOSTED);
        assertPricedProviderTargets(runner, "hosted");
        assertPreviewTargetSet(runner);
      }).not.toThrow();
    });
});
