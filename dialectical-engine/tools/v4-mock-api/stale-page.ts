/**
 * A public page that went out of date (`digstale=`): the next dig on it, or its brief with `digstaleat=BRIEF`, is refused as the API refuses
 * it, naming the cause beside the code, and from then on the page reads as it is after what the cause says. `OLDER_SERVER` refuses as a server
 * from before the causes does: the path is gone too, and the refusal names no cause. OFF puts the page back as it was seeded.
 */
export const DIG_STALE_SCENES = ["OFF", "QUESTION_CHANGED", "PLACE_GONE", "PARENT_GONE", "NOT_PUBLIC", "UNDER_REVIEW", "OLDER_SERVER"] as const;
export type DigStaleScene = (typeof DIG_STALE_SCENES)[number];
export const DIG_STALE_AT = ["START", "BRIEF"] as const;
export type DigStaleAt = (typeof DIG_STALE_AT)[number];

// The mock's pages are plain JSON, as everywhere in this folder.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
type StalePlace = Readonly<{ public_ref: string; dig_ref?: string | undefined; places: readonly string[] }>;

/** The refusal of a scene: the code every page knows, and the cause in its message. */
export function staleRefusalOf(scene: Exclude<DigStaleScene, "OFF">): Readonly<{ status: number; body: Readonly<{ error: string; message: string }> }> {
  if (scene === "OLDER_SERVER") return { status: 400, body: { error: "PUBLIC_DIG_NEEDS_A_PATH", message: "PUBLIC_DIG_NEEDS_A_PATH" } };
  const notFound = scene === "NOT_PUBLIC" || scene === "UNDER_REVIEW" || scene === "PARENT_GONE";
  return { status: notFound ? 404 : 400, body: { error: notFound ? "RUN_NOT_FOUND" : "PUBLIC_DIG_NEEDS_A_PATH", message: `PUBLIC_DIG_${scene}` } };
}

/** The page as it reads after the scene; null when it is no longer public. A page under review keeps its content (the mock hides it itself). */
export function stalePageOf(debate: Json, scene: Exclude<DigStaleScene, "OFF">, place: StalePlace): Json {
  if (scene === "NOT_PUBLIC") return null;
  const next = structuredClone(debate);
  if (scene === "PARENT_GONE") {
    const gone = place.dig_ref ?? next.contributions?.at(-1)?.update_ref;
    next.contributions = (next.contributions ?? []).filter((one: Json) => one.update_ref !== gone);
  } else if (scene === "PLACE_GONE" || scene === "OLDER_SERVER") {
    const path = place.places.map((one) => one.replace(/^(?:path|open):/u, ""))[0] ?? "";
    if (next.story_short?.paths !== undefined) next.story_short.paths = next.story_short.paths.filter((one: Json) => one.position_ref !== path);
    if (next.answer?.nodes !== undefined) next.answer.nodes = next.answer.nodes.filter((one: Json) => one.node_id !== path);
    next.contributions = (next.contributions ?? []).filter((one: Json) => one.position_ref !== path);
    if (next.open_now !== undefined) next.open_now = next.open_now.filter((one: Json) => one.under !== path);
  } else if (scene === "QUESTION_CHANGED") {
    // The narrower point and the dig that left it open say the same, as on the API's page.
    const text = "Whether the same holds in towns with no evening service.";
    if (next.open_now !== undefined) next.open_now = next.open_now.map((one: Json) => (one.kind === "STILL_OPEN" ? { ...one, text } : one));
    if (next.contributions !== undefined) next.contributions = next.contributions.map((one: Json) => (one.still_open ? { ...one, still_open: { ...one.still_open, text } } : one));
    if (next.story_short?.change !== undefined) next.story_short.change = { ...next.story_short.change, text: "The answer would change if evening services were cut in the smaller towns." };
  }
  return next;
}
