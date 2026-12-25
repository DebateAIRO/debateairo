import {
  buildDevelopmentProviderPanel,
  DEVELOPMENT_UNAVAILABLE_CLI_MODEL
} from "../../apps/runner/src/dev-provider-panel.js";

export const TEST_DEVELOPMENT_PROVIDER_DOCUMENT = Object.freeze({
  providers: Object.freeze([
    Object.freeze({
      provider_ref: "development:codex-cli",
      maker: "OpenAI",
      base_url: "http://127.0.0.1:8791/v1",
      model: "gpt-test-real",
      authorization_header: "Bearer test-codex"
    }),
    Object.freeze({
      provider_ref: "development:codex-premium-cli",
      maker: "OpenAI",
      base_url: "http://127.0.0.1:8795/v1",
      model: "gpt-premium-test-real",
      authorization_header: "Bearer test-codex-premium"
    }),
    Object.freeze({
      provider_ref: "development:claude-cli",
      maker: "Anthropic",
      base_url: "http://127.0.0.1:8792/v1",
      model: "claude-test-real",
      authorization_header: "Bearer test-claude"
    }),
    Object.freeze({
      provider_ref: "development:claude-premium-cli",
      maker: "Anthropic",
      base_url: "http://127.0.0.1:8796/v1",
      model: "claude-premium-test-real",
      authorization_header: "Bearer test-claude-premium"
    }),
    Object.freeze({
      provider_ref: "development:grok-cli",
      maker: "xAI",
      base_url: "http://127.0.0.1:8793/v1",
      model: DEVELOPMENT_UNAVAILABLE_CLI_MODEL
    }),
    // Model scorecard §2.10: the two appended subscription slots, absent here so
    // every consumer's healthy set is unchanged.
    Object.freeze({
      provider_ref: "development:agy-cli",
      maker: "Google",
      base_url: "http://127.0.0.1:8797/v1",
      model: DEVELOPMENT_UNAVAILABLE_CLI_MODEL
    }),
    Object.freeze({
      provider_ref: "development:pi-glm-cli",
      maker: "Z.AI",
      base_url: "http://127.0.0.1:8798/v1",
      model: DEVELOPMENT_UNAVAILABLE_CLI_MODEL
    })
  ])
});

export const TEST_DEVELOPMENT_PROVIDER_PANEL = buildDevelopmentProviderPanel(
  TEST_DEVELOPMENT_PROVIDER_DOCUMENT.providers.map((provider) => Object.freeze({
    providerRef: provider.provider_ref,
    baseUrl: provider.base_url,
    model: provider.model,
    ...("authorization_header" in provider
      ? { authorizationHeader: provider.authorization_header } : {})
  }))
);

/** Where a hosted site reaches each maker's model: its own company's address, or DeepInfra's, which runs the other makers' models. */
const HOSTED_ADDRESS_OF_MAKER: Readonly<Record<string, string>> = Object.freeze({
  OpenAI: "https://api.openai.com/v1", Anthropic: "https://api.anthropic.com/v1"
});

/**
 * The same configured providers as a HOSTED release declares them: the https address of a company the code knows, no inline
 * credential (a credential file nothing reads here), and a price. `addressOf` gives one provider another address.
 */
export function hostedDevelopmentTargetsJson(addressOf: Readonly<Record<string, string>> = {}): string {
  const rows = JSON.parse(TEST_DEVELOPMENT_PROVIDER_PANEL.targetsJson) as (Record<string, unknown> & { provider_ref: string; maker: string })[];
  return JSON.stringify(rows.map((row, index) => {
    const { authorization_header: _inline, ...rest } = row;
    return {
      ...rest,
      base_url: addressOf[row.provider_ref] ?? HOSTED_ADDRESS_OF_MAKER[row.maker] ?? "https://api.deepinfra.com/v1/openai",
      authorization_file: `/etc/debateai/providers/vendor-${String(index)}.key`,
      input_price_micros_per_million: 1,
      output_price_micros_per_million: 1
    };
  }));
}
