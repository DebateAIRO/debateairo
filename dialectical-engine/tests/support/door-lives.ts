/*
 * Random lives of one browser in front of the page's door (apps/ui/lib/pageAccount.ts). Ana left a page open; she and Bogdan sign in, sign out
 * and get renewed sessions in other tabs, whoever is there presses on that page, and the answers to "who is signed in" are slow or lost. Time
 * is counted here and not waited for, and one seed always gives the same lives.
 */
export type Door = Pick<typeof import("../../apps/ui/lib/pageAccount.js"), "pageLoaded" | "sendAsThisPage" | "sessionNamed">;
export type Person = "Ana" | "Bogdan";
/** `failing`: the share of answers that are lost; `unclear`: of those that arrive but name nobody although the session stays. */
export type LivesOf = Readonly<{ seed: number; lives: number; slowestMs: number; failing: number; unclear?: number }>;
/** What became of one press. `sentAs`: whose session it left with, null when none was left; `ownSaid`: the server named her for the session of the press. */
export type Pressed = Readonly<{ by: Person; sentAs: Person | null | "NOT_SENT"; status: number | "LOST"; hereAtTheEnd: Person | null; ownSaid: boolean; asked: boolean }>;

/** A small generator of numbers from 0 to 1 (mulberry32). */
function numbers(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** As much of a `Response` as the door reads, answered without leaving the microtasks. */
function answered(status: number, body: unknown = null): Response {
  const response = { status, ok: status >= 200 && status < 300, clone: () => response, json: async () => body };
  return response as unknown as Response;
}

export async function doorLives(door: Door, { seed, lives, slowestMs, failing, unclear = 0 }: LivesOf): Promise<readonly Pressed[]> {
  const next = numbers(seed);
  const presses: Pressed[] = [];
  let made = 0;
  for (let life = 0; life < lives; life += 1) {
    const owners = new Map<string, Person>();
    /** Sessions the server ends: signed out, or renewed under a new value. */
    const ended = new Set<string>();
    let held: string | null = null;
    const events: Array<{ at: number; does: () => void }> = [];
    let now = 0;
    const later = (inMs: number, does: () => void): void => { events.push({ at: now + inMs, does }); };
    const here = (): Person | null => (held === null ? null : owners.get(held)!);
    const signIn = (person: Person): void => {
      held = `s${made += 1}`;
      owners.set(held, person);
    };
    const signOut = (): void => {
      if (held !== null) ended.add(held);
      held = null;
    };
    /** The sessions the server has named somebody for, in an answer that arrived. */
    const said = new Set<string>();
    const readSession = (): Promise<Response> => {
      const cookie = held;
      const takes = next() * slowestMs;
      const lost = next() < failing;
      const unwell = next() < 0.5;
      const namesNobody = unclear > 0 && next() < unclear;
      return new Promise((resolve, reject) => {
        let answer = answered(401, { error: "SESSION_REQUIRED" });
        // The server looks at some moment before its answer arrives.
        later(takes * next(), () => {
          if (cookie !== null && !ended.has(cookie)) answer = answered(200, { asker_id: owners.get(cookie) });
        });
        later(takes, () => {
          if (lost) return unwell ? resolve(answered(503)) : reject(new TypeError("Failed to fetch"));
          // A page that cannot be read, or a refusal that is not our API's own.
          if (namesNobody) return resolve(unwell ? answered(200) : answered(401, { error: "PROXY" }));
          if (answer.ok && cookie !== null) said.add(cookie);
          resolve(answer);
        });
      });
    };
    const press = (): void => {
      const by = here();
      const cookie = held;
      if (by === null) return;
      let sentAs: Pressed["sentAs"] = "NOT_SENT";
      let asked = false;
      const over = (status: Pressed["status"]): void => {
        presses.push({ by, sentAs, status, hereAtTheEnd: here(), ownSaid: by === "Ana" && cookie !== null && said.has(cookie), asked });
      };
      void door.sendAsThisPage("/v1/runs", () => { asked = true; return readSession(); }, async () => {
        sentAs = here();
        return answered(204);
      }).then(({ status }) => over(status), () => over("LOST"));
    };

    signIn("Ana");
    door.pageLoaded(() => held, "/settings");
    door.sessionNamed(held, "Ana");
    for (let at = 0, step = 0; step < 30; step += 1) {
      at += next() * 12_000;
      const what = next();
      events.push({ at, does: () => {
        if (what < 0.5) press();
        else if (what < 0.65) signIn("Bogdan");
        else if (what < 0.8) signIn("Ana");
        else if (what < 0.9) signOut();
        else if (held !== null) {
          // A security check gives the same person a new session; the one before is over.
          const person = here()!;
          signOut();
          signIn(person);
        }
      } });
    }
    while (events.length > 0) {
      const first = events.reduce((soonest, event) => (event.at < soonest.at ? event : soonest));
      events.splice(events.indexOf(first), 1);
      now = first.at;
      first.does();
      for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
    }
  }
  return presses;
}
