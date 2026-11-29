import type { CSSProperties } from "react";
import { makerIdentityLabel } from "@/lib/makerIdentity";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import miscEnglish from "@/messages/en/misc.json";
import composeEnglish from "@/messages/en/compose.json";

export function modelColor(identity: string): string {
  switch (identity.trim().toLowerCase()) {
    case "anthropic":
      return "var(--m-claude)";
    case "openai":
      return "var(--m-gpt)";
    case "google":
      return "var(--m-gemini)";
    case "xai":
      return "var(--m-grok)";
    case "alibaba":
      return "var(--m-qwen)";
    default:
      return "var(--m-default)";
  }
}

export function modelColorStyle(identity: string): CSSProperties {
  const color = modelColor(identity);
  return { "--model-color": color, "--node-model-color": color } as CSSProperties;
}

type ModelIdentityProps = {
  modelId: string | null;
  maker?: string | null;
  className?: string;
  catalog?: MessageCatalog;
  /** The reader's `compose` catalogue, for the friendly model family name. */
  composeCatalog?: MessageCatalog;
};

/**
 * Who wrote a point, as the redesign names it (build/app/screens/15-classic.js): the house and the exact recorded model
 * id, "<maker> <model id>" (the ids live only in packages/contract/src/plan-tiers.ts). No friendly family between them, no middle dot and no coloured dot: in a debate blue and
 * orange mean For and Against and nothing else, so a model has no colour of its own. With no recorded house the line
 * says so, and says why to a screen reader.
 */
export function modelIdentityText(maker: string | null | undefined, modelId: string | null): string {
  return [maker ?? null, modelId].filter((part): part is string => part !== null && part.trim() !== "").join(" ");
}

export function ModelMetaLine({
  modelId,
  maker,
  className = "metaLine",
  catalog = miscEnglish,
  composeCatalog = composeEnglish
}: ModelIdentityProps) {
  const label = makerIdentityLabel({ maker, modelId, catalog: composeCatalog });
  const visibleLabel = label.absence ? t(catalog, "misc.model.houseUnavailable") : modelIdentityText(maker, modelId);
  const absenceExplanation = t(catalog, "misc.model.noRecordedHouse");
  return (
    <span
      className={className}
      data-maker={maker ?? undefined}
      data-model-id={label.absence ? undefined : modelId ?? undefined}
      data-maker-absence={label.absence ? "true" : undefined}
      title={label.absence ? absenceExplanation : undefined}
      aria-label={label.absence ? absenceExplanation : undefined}
    >
      {visibleLabel}
    </span>
  );
}

export function ModelBadge({ modelId, maker, catalog = miscEnglish, composeCatalog = composeEnglish }: ModelIdentityProps) {
  const label = makerIdentityLabel({ maker, modelId, catalog: composeCatalog });
  const visibleLabel = label.absence ? t(catalog, "misc.model.houseUnavailable") : modelIdentityText(maker, modelId);
  const absenceExplanation = t(catalog, "misc.model.noRecordedHouse");
  const identity = maker ?? modelId ?? "maker-absent";
  const color = modelColor(identity);
  return (
    <span
      className="badge modelBadge"
      style={label.absence ? undefined : ({ "--model-color": color } as CSSProperties)}
      data-model-id={modelId ?? undefined}
      data-maker={maker ?? undefined}
      data-maker-absence={label.absence ? "true" : undefined}
      data-model-color={label.absence ? undefined : color}
      title={label.absence ? absenceExplanation : undefined}
      aria-label={label.absence ? absenceExplanation : undefined}
    >
      {visibleLabel}
    </span>
  );
}
