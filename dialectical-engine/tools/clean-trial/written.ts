/** What a run of the cleaned version's trial writes: one file a debate, for a person to read. Invented texts only (./invented.ts). */
import type { CleanedVersion, CleanInput, CleanPlace, CleanRun } from "@debateai/judgement";
import type { InventedDebate } from "./invented.js";

/** The approved sentences a page will show for each reason and for what goes whole. */
export const CLEAN_SENTENCES = Object.freeze({
  PRIVATE_PERSON: { en: "It says who a private person is.", ro: "Arată cine este o persoană privată." },
  THE_PERSON_THEMSELVES: { en: "It says who you are.", ro: "Arată cine sunteți dumneavoastră." },
  CONTENT_RULES: { en: "It breaks our content rules.", ro: "Încalcă regulile noastre de conținut." },
  SAME_DETAIL: { en: "The same detail, in another place.", ro: "Același detaliu, în alt loc." },
  TAKEN_OUT: { en: "This sentence is taken out.", ro: "Această propoziție este scoasă." },
  SOURCE_DROPPED: { en: "This web page contains such details, so it is not shown as a source.", ro: "Această pagină web conține astfel de detalii, așa că nu apare ca sursă." }
});
export const sentenceOf = (code: keyof typeof CLEAN_SENTENCES, language: string): string => CLEAN_SENTENCES[code][language === "ro" ? "ro" : "en"];

/** Every text the cleaned page would show, one a line: what `expect` is held to. */
export function publicTextsOf(input: CleanInput, version: CleanedVersion): string {
  const places = new Map(version.places.map((place) => [place.ref, place]));
  const dropped = new Set(version.droppedSources.map((source) => source.ref));
  return [...input.page.texts.flatMap((text) => { const place = places.get(text.ref); return place === undefined ? [text.text] : place.action === "REWRITTEN" ? [place.after] : []; }),
    ...input.page.sources.filter((source) => !dropped.has(source.ref)).flatMap((source) => Object.values(source.texts))].join("\n");
}
/** Where a run did not do what the debate expects; none when it did. */
export function missesOf(debate: InventedDebate, input: CleanInput, run: CleanRun): readonly string[] {
  if (run.kind === "WAITING") return ["an AI did not answer"];
  if (run.version.outcome !== debate.expect.outcome) return [`the outcome is ${run.version.outcome}, expected ${debate.expect.outcome}`];
  if (run.version.outcome === "CANNOT") return [];
  const shown = publicTextsOf(input, run.version);
  return [...debate.expect.gone.filter((words) => shown.includes(words)).map((words) => `still there: "${words}"`), ...debate.expect.stays.filter((words) => !shown.includes(words)).map((words) => `lost: "${words}"`)];
}

const placeText = (place: CleanPlace, language: string): readonly string[] => [`### ${place.pointer}`, "", `- Before: ${place.before}`,
  place.action === "REWRITTEN" ? `- Proposed: ${place.after}` : place.action === "TAKEN_OUT" ? `- Proposed: ${sentenceOf("TAKEN_OUT", language)}` : `- NOT ACCEPTED, left for the person's own words. Code: ${place.why}`,
  ...(place.action === "REWRITTEN" ? place.edits.map((edit) => `- "${edit.words}" becomes "${edit.put}"`) : []), `- Why: ${sentenceOf(place.reason, language)}`, ""];

export function writtenRun(debate: InventedDebate, input: CleanInput, run: CleanRun, askedWhom: string): string {
  const misses = missesOf(debate, input, run);
  const head = [`# ${debate.id}`, "", debate.covers, "", `Asked: ${askedWhom}. Language: ${debate.language}. Question: ${debate.question}`, "",
    `**${misses.length === 0 ? "As expected" : `NOT as expected: ${misses.join("; ")}`}**`, ""];
  if (run.kind === "WAITING") return [...head, `Stopped after ${String(run.sends)} sends: ${run.codes.join(", ")}.`, ""].join("\n");
  const { version } = run;
  return [...head, `Outcome: ${version.outcome}. Calls: ${String(version.calls)} (${String(run.sends)} sends).`, "",
    "## Details found", "", ...(version.details.length === 0 ? ["None."] : version.details.map((detail) => `- ${detail.forms.map((form) => `"${form}"`).join(", ")} -> "${detail.standIn}" (${detail.reason})`)), "",
    "## Places", "", ...(version.places.length === 0 ? ["None.", ""] : version.places.flatMap((place) => placeText(place, debate.language))),
    "## Sources not shown", "", ...(version.droppedSources.length === 0 ? ["None."] : version.droppedSources.map((source) => `- ${source.pointer}: ${sentenceOf("SOURCE_DROPPED", debate.language)}`)), "",
    "## The answers, as code read them", "", "```json", JSON.stringify([...run.answers].map(([key, answer]) => ({ key, answered_by: answer.company, ...answer.reply, call: undefined })), null, 1), "```", ""].join("\n");
}
