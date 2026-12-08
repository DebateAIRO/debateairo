/** One `app/...` entry of the build: its scripts in Next's form (`[chunk id, file, chunk id, file, ...]`) and the ids of the modules in them. */
export type BuildEntry = Readonly<{ name: string; chunkList: readonly string[]; moduleIds: ReadonlySet<string> }>;
/** A route's merged list as Next wrote it (`<route>_client-reference-manifest.js`). */
export type RouteManifest = { clientModules: Record<string, { id: string | number; chunks: readonly string[] }> };

/** Next's own rule (flight-manifest-plugin, `entryNameToGroupName`): the folder an entry's list is merged under. */
export function groupNameOf(entryName: string): string;
/**
 * Gives each part of one route the route's own scripts where Next named another page's; `manifest` is changed in
 * place. Returns how many parts were changed. Throws when the build has no entry for `pageEntry`.
 */
export function giveRouteItsOwnChunks(pageEntry: string, manifest: RouteManifest, entries: readonly BuildEntry[]): number;
/** The build step (browser build, not the development server). A list it does not understand fails the build. */
export class OwnChunksPlugin {
  constructor(webpack: unknown);
  apply(compiler: unknown): void;
  rewrite(compilation: unknown, sources: unknown): void;
}
