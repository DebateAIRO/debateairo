import { PathSettlesSchema } from "@debateai/contract";
import type { PathLineEntry } from "@debateai/db";
import type { PathDigFinds } from "./end-game-after-dig.js";
import { dossierDigResultOf, type DossierInput, type DossierPath } from "./investigation-dossier.js";
import type { DigPack } from "./notebook.js";

/**
 * WHAT THE DIGS OF A DEBATE FOUND, PATH BY PATH, FROM WHAT IS STORED (stage 2, Task 33b), for the notebook its answer is written from again. Only the
 * author's own private digs are read, and which those are is told (`privateDigs`). A path whose newest text a dig on the public page wrote has no entry,
 * whoever dug it, so its words come into the notebook as the page shows them; and no pack of such a dig is opened: its pages, its objections and its
 * short texts stay with whoever dug it.
 */
export type PathDigFindsReads = Readonly<{
  /** Whether the dig is a private one: no contribution to a public page. */
  isPrivate: (digRunId: string) => Promise<boolean>;
  /** The newest finished text of one of the first debate's own paths, on its author's own page. */
  newestOn: (positionRef: string) => Promise<PathLineEntry | null>;
  /** What that text's row sealed; null: the dig was erased. */
  contentOf: (entry: PathLineEntry) => Promise<unknown>;
  /** The notebook's entry the dig was started from. */
  dugOf: (digRunId: string) => Promise<PathDigFinds["dug"]>;
  /** The packs a dig's own paths kept, with the addresses of the pages that hold an example or lost one. */
  packsOf: (digRunId: string) => Promise<readonly Pick<DigPack, "pack" | "links">[]>;
}>;

const lower = (id: string): string => id.toLowerCase();

/** The labels the saved points of one run cite, as its sources name them. */
const citedIn = (sources: DossierPath["sources"]): ReadonlySet<string> => new Set(sources.flatMap((source) => source.code ?? []));

/** The finished digs under a first-level path, however deep, in the tree's order: each climbs to it. */
function digsUnder(tree: DossierInput, path: DossierPath): DossierInput["digs"] {
  const byRun = new Map(tree.digs.map((dig) => [lower(dig.runId), dig] as const));
  const rootPathOf = (dig: DossierInput["digs"][number]): string | null => {
    let at = dig;
    // A dig names the one it was dug from; more steps than there are digs is a ring, which hangs under no path.
    for (let steps = 0; steps <= tree.digs.length; steps += 1) {
      if (lower(at.parentRunId) === lower(tree.first.runId)) return at.positionRef;
      const above = byRun.get(lower(at.parentRunId));
      if (above === undefined) return null;
      at = above;
    }
    return null;
  };
  return tree.digs.filter((dig) => dig.rewrite !== null && dig.rewrite.state !== "FAILED" && rootPathOf(dig) === path.ref);
}

/** By first-level path. One without an entry was dug by nobody, or its newest text is a public dig's: its words come into the notebook as ever. */
export async function pathDigFindsOf(tree: DossierInput, reads: PathDigFindsReads): Promise<ReadonlyMap<string, PathDigFinds>> {
  const packsOf = async (digRunId: string, cited: ReadonlySet<string>, pathRef?: string): Promise<readonly DigPack[]> => !await reads.isPrivate(digRunId) ? []
    : (await reads.packsOf(digRunId)).filter(({ pack }) => pathRef === undefined || pack.pathRef === pathRef).map((read) => Object.freeze({ dig: digRunId, ...read, cited }));
  const finds = new Map<string, PathDigFinds>();
  for (const path of tree.first.paths) {
    // Of a path a dig added, its pages alone: it has no items, and its words are its answer.
    const entry = path.added === undefined ? await reads.newestOn(path.ref) : null;
    if (path.added === undefined && (entry === null || !await reads.isPrivate(entry.run_id))) continue;
    const packs: DigPack[] = path.added === undefined ? [] : [...await packsOf(path.added.runId, citedIn(path.sources), path.added.pathId)];
    const privateDigs: string[] = [];
    for (const dig of digsUnder(tree, path)) {
      if (!await reads.isPrivate(dig.runId)) continue;
      privateDigs.push(dig.runId);
      packs.push(...await packsOf(dig.runId, citedIn(dig.ownMaterial?.sources ?? [])));
    }
    const content = entry === null ? null : await reads.contentOf(entry);
    const settles = PathSettlesSchema.safeParse((content as Readonly<{ settles?: unknown }> | null)?.settles);
    const settled = dossierDigResultOf(content)?.settled ?? null;
    // A text with neither: what the path says now comes in beside its items (Ruling 95), so nothing the dig found is missing from the notebook. The dig
    // itself says it settled nothing, so the point it was started from stays.
    const inWords = content !== null && !settles.success && settled === null;
    finds.set(path.ref, Object.freeze({ runId: entry?.run_id ?? path.added!.runId, settles: settles.success ? settles.data : null,
      settled: inWords ? path.current?.line ?? null : settled, packs: Object.freeze(packs), privateDigs: Object.freeze(privateDigs),
      dug: entry === null || inWords ? null : await reads.dugOf(entry.run_id) }));
  }
  return finds;
}
