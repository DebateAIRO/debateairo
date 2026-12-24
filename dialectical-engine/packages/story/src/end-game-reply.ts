import { z } from "zod";
import { TypedDomainError } from "@debateai/kernel";
import {
  buildFramedPrompt, decodeModelJson, decodedRepairsOf, parsedWithRepairs, type ContentClassification, type FramedMaterialField, type FramedPrompt,
  type ModelReplyFacts, type PromptContract
} from "@debateai/providers";
import type { EndGameCall } from "./end-game.js";

/** How the end game's calls and a leftover's two are framed and read: this package's own, never handed out by its index. */

/** A text or null; a blank text says nothing, so it reads as null. */
export const orNull = <T extends z.ZodType<string>>(text: T) =>
  z.preprocess((value) => (typeof value === "string" && value.trim() === "" ? null : value), text.nullable());

/** `said`: the reply as decoded, before the schema read it; null when it was refused. */
export type Read<T> = Readonly<{ classification: ContentClassification; value: T | null; said: unknown }>;

/** One reply: its form, then code's checks (`issuesOf`), then the question's language (over `spoken`, the texts it is checked on). */
export function readReply<T>(content: string, reply: ModelReplyFacts | undefined, schema: z.ZodType<T>, issuesOf: (value: T) => readonly unknown[],
  language: EndGameCall["languageCheck"], spoken: (value: T) => unknown): Read<T> {
  const decoded = decodeModelJson(content, reply, { trailingObjectAccepted: (value) => {
    const candidate = schema.safeParse(value);
    return candidate.success && issuesOf(candidate.data).length === 0;
  } });
  if (!decoded.ok) return { classification: { parseStatus: "PARSE_FAILED", parseError: decoded.error }, value: null, said: null };
  const parsed = schema.safeParse(decoded.value);
  if (!parsed.success) return { classification: { parseStatus: "SCHEMA_FAILED", parseError: parsed.error.message }, value: null, said: null };
  const own = issuesOf(parsed.data);
  const issues = own.length === 0 ? language?.(spoken(parsed.data)) ?? [] : own;
  if (issues.length > 0) return { classification: { parseStatus: "SCHEMA_FAILED", parseError: JSON.stringify(issues) }, value: null, said: null };
  return { classification: parsedWithRepairs(decodedRepairsOf(decoded)), value: parsed.data, said: decoded.value };
}

/** One fence for every call of one answer, so the shared fields are read from the cache; a material that holds it takes a fresh one. */
export function framedWith(call: Pick<EndGameCall, "randomBytes">, contract: PromptContract, material: readonly FramedMaterialField[]): FramedPrompt {
  try {
    return buildFramedPrompt({ contract, material, randomBytes: call.randomBytes });
  } catch (error) {
    if (!(error instanceof TypedDomainError) || (error.code !== "PROMPT_FENCE_UNAVAILABLE" && error.code !== "PROMPT_CANARY_UNAVAILABLE")) throw error;
    return buildFramedPrompt({ contract, material });
  }
}
