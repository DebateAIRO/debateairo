// A mark an open page is told by (0277) held against what the page reads: between any two looks at one thing that follow each other, the
// mark is another one if and only if the read answers something else, and one mark never stands for two answers however far apart. Both are
// looked at together: the read stands between two reads of the mark, and is taken again when something was written meanwhile.
import type { Pool } from "@debateai/db";

export type LiveMarkMove = Readonly<{ ref: string; from: string; to: string; members: readonly string[] }>;
type Seen = Readonly<{ mark: string; read: string }>;

/** `read`: what the reader gets, as text to compare (an object's JSON says which members changed), with the value the caller wants back. */
export function watchMarks<T>(input: Readonly<{ mark: (ref: string) => Promise<string>; read: (ref: string) => Promise<Readonly<{ text: string; value: T }>> }>) {
  const last = new Map<string, Seen>();
  /** What was read at each mark ever seen of it: a page that was hidden in between must not come back changed under an old mark. */
  const readAt = new Map<string, string>();
  const moves: LiveMarkMove[] = [];
  const membersOf = (from: string, to: string): string[] => {
    if (!from.startsWith("{") || !to.startsWith("{")) return [`${from.startsWith("{") ? "SHOWN" : from}>${to.startsWith("{") ? "SHOWN" : to}`];
    const [was, is] = [JSON.parse(from), JSON.parse(to)] as [Record<string, unknown>, Record<string, unknown>];
    return [...new Set([...Object.keys(was), ...Object.keys(is)])].filter((name) => JSON.stringify(was[name]) !== JSON.stringify(is[name])).sort();
  };
  return {
    moves,
    /** Looks once, holds it against the look before, and answers what the read answered. */
    async look(ref: string): Promise<Readonly<{ value: T; mark: string }>> {
      for (let turn = 0; turn < 20; turn += 1) {
        const mark = await input.mark(ref);
        const { text: read, value } = await input.read(ref);
        if (await input.mark(ref) !== mark) continue;
        const known = readAt.get(`${ref} ${mark}`);
        if (known !== undefined && known !== read) throw new Error(`LIVE_MARK_STOOD_STILL: the page reads differently (${membersOf(known, read).join(", ")}) and an open page is not told`);
        readAt.set(`${ref} ${mark}`, read);
        const before = last.get(ref);
        last.set(ref, { mark, read });
        if (before !== undefined && (before.mark !== mark || before.read !== read)) {
          const members = membersOf(before.read, read);
          if (before.read === read) throw new Error("LIVE_MARK_MOVED_ALONE: the page reads the same and an open page is told of a change");
          moves.push({ ref, from: before.mark, to: mark, members });
        }
        return { value, mark };
      }
      throw new Error("LIVE_MARK_NEVER_STILL");
    }
  };
}

/** The same for a public debate's page. */
export function watchLiveMarks(input: Readonly<{
  pool: () => Pick<Pool, "query">;
  /** The public read: the page, or null when there is none. */
  read: (ref: string) => Promise<unknown>;
  /** Whether the page says that it is under review. Both answers have no text, and they are two. */
  held: (ref: string) => Promise<boolean>;
}>) {
  const watch = watchMarks<unknown>({
    mark: async (ref) => {
      const row = (await input.pool().query<{ state: string; mark: string }>("SELECT state,mark FROM identity.read_live_public_marks(ARRAY[$1]::uuid[])", [ref])).rows[0];
      return row === undefined ? "GONE" : `${row.state}:${row.mark}`;
    },
    read: async (ref) => {
      const page = await input.read(ref);
      return { value: page, text: page === null ? (await input.held(ref) ? "HELD" : "GONE") : JSON.stringify(page) };
    }
  });
  return {
    moves: watch.moves,
    look: async <T>(ref: string): Promise<Readonly<{ page: T | null; mark: string }>> => {
      const { value, mark } = await watch.look(ref);
      return { page: value as T | null, mark };
    }
  };
}
