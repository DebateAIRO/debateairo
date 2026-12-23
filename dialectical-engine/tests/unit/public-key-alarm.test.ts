import { randomUUID } from "node:crypto";
import { chmod, lstat, mkdir, mkdtemp, open, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { FilePublicationKeyStore, loadKek, MemoryPublicationKeyStore, PublicationCipher } from "@debateai/crypto";
import { createPublicKeyAlarm, PUBLIC_DEBATE_KEY_FAILED, PUBLIC_KEY_ALARM_EVERY_MS } from "../../apps/api/src/public-key-alarm.js";

/*
 * A public debate whose key or stored copy is broken: what the key store can say of a key it could not open, and the team's alarm, raised
 * once an hour for the same fault of the same debate however many visitors ask.
 */
const FILES = { chmod, lstat, mkdir, open, readdir, readFile, rename, rm, stat };
const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });

describe("what the store says of a key that could not be opened", () => {
  const kept = async () => {
    const root = await mkdtemp(join(tmpdir(), "debateai-key-state-"));
    roots.push(root);
    const cipher = new PublicationCipher(new FilePublicationKeyStore(root, loadKek(Buffer.alloc(32, 0x51))));
    const publicationRef = randomUUID();
    (await cipher.create(publicationRef, randomUUID())).close();
    return { root, cipher, publicationRef };
  };
  it("a broken record is there; a destroyed one is gone; with the whole store missing nothing is known of it", async () => {
    const { root, cipher, publicationRef } = await kept();
    await writeFile(join(root, "publications", publicationRef, "publication-key.v1.json"), "{}");
    await expect(cipher.open(publicationRef, randomUUID())).rejects.toThrow();
    expect(await cipher.keyState(publicationRef)).toBe("PRESENT");
    await cipher.destroy(publicationRef);
    expect(await cipher.keyState(publicationRef)).toBe("GONE");
    await rename(join(root, "publications"), join(root, "elsewhere"));
    expect(await cipher.keyState(publicationRef)).toBe("STORE_ABSENT");
  });
  it("a store that cannot be looked at is not called missing, nor the key gone: the question fails", async () => {
    const { root, publicationRef } = await kept();
    const refused = Object.assign(new Error("EACCES"), { code: "EACCES" });
    const looks: string[] = [];
    const store = new FilePublicationKeyStore(root, loadKek(Buffer.alloc(32, 0x51)), { ...FILES, lstat: (async (path: string) => {
      looks.push(path);
      if (path.endsWith("publications")) throw refused;
      return lstat(path);
    }) as typeof lstat });
    await expect(new PublicationCipher(store).keyState(randomUUID())).rejects.toBe(refused);
    expect(looks.at(-1)).toBe(join(root, "publications"));
    // One whose own record is found needs no look at the store.
    expect(await new PublicationCipher(store).keyState(publicationRef)).toBe("PRESENT");
  });
  it("a store in memory cannot go missing", async () => {
    expect(await new PublicationCipher(new MemoryPublicationKeyStore(loadKek(Buffer.alloc(32, 0x52)))).keyState(randomUUID())).toBe("GONE");
  });
});

describe("the alarm", () => {
  const raisedBy = () => {
    let now = 0;
    const raised: unknown[] = [];
    const alarm = createPublicKeyAlarm({ clock: () => now, raise: (name, facts) => { raised.push([name, facts]); } });
    return { alarm, raised, later: (ms: number) => { now += ms; } };
  };
  const debate = () => ({ publicationRef: randomUUID(), runId: randomUUID() });
  it("says which debate and what is wrong, in codes and ids, once an hour for the same fault", () => {
    const { alarm, raised, later } = raisedBy();
    const [one, other] = [debate(), debate()];
    for (let visit = 0; visit < 5; visit += 1) alarm("KEY_UNREADABLE", one);
    expect(raised).toEqual([[PUBLIC_DEBATE_KEY_FAILED, { code: "KEY_UNREADABLE", ...one }]]);
    alarm("KEY_UNREADABLE", other);
    alarm("COPY_UNREADABLE", one);
    expect(raised).toHaveLength(3);
    later(PUBLIC_KEY_ALARM_EVERY_MS - 1);
    alarm("KEY_UNREADABLE", one);
    expect(raised).toHaveLength(3);
    later(1);
    alarm("KEY_UNREADABLE", one);
    expect(raised).toHaveLength(4);
  });
  it("the whole store missing is one fault, whichever debate met it, and names none", () => {
    const { alarm, raised } = raisedBy();
    alarm("KEY_STORE_ABSENT", debate());
    alarm("KEY_STORE_ABSENT", debate());
    expect(raised).toEqual([[PUBLIC_DEBATE_KEY_FAILED, { code: "KEY_STORE_ABSENT" }]]);
  });
  it("remembers a bounded number of faults", () => {
    const { alarm, raised } = raisedBy();
    const first = debate();
    alarm("KEY_MISSING", first);
    for (let at = 0; at < 999; at += 1) alarm("KEY_MISSING", debate());
    alarm("KEY_MISSING", first);
    expect(raised).toHaveLength(1_000);
    alarm("KEY_MISSING", debate());
    alarm("KEY_MISSING", first);
    expect(raised).toHaveLength(1_002);
  });
});
