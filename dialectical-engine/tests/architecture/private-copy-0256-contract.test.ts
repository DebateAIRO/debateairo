// tests/architecture/private-copy-0256-contract.test.ts
// Migration 0256's guard, read from the source: a person's private copy of a public debate is reached only through its own schema's
// doors. Nothing else names the schema: no other migration (so no function the public page's readers, the page sweep, card states,
// counts, reports, another person's dig or the person's own later public dig call), and no module of the API, the runner, the website
// or the packages but the copy's own repository, its step's loader, the list of sealed carriers, and the runner's own branch for a dig of
// a copy with the one composition that wires it (the public lane is handed only a yes-or-no and the copies' sweep, never the copy). The step's grants are exactly its
// own doors', and it gives the erasure login nothing: the rows go by cascade.
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = new URL("../../", import.meta.url);
const STEP = "0256_private_copy.sql";
/**
 * The later steps that may name the schema, each for its own reason: 0262 adds to it (the reservation, the round's end, the re-open, the
 * stray) and gives the erasure login the copy's one Delete; 0263's public join only refuses a run that is a dig of a copy or a stray; 0264
 * adds the API's two reads of the person's own copies (their list, and the public references of the page rows their copy's digs hang under);
 * 0265 restates the copy's own doors for a debate hidden for a review or closed for good and adds the material sealed again, the clean close
 * of a dig and the runner's hold on a dig; 0266 keeps the page's review revision with each material and restates 0265's material doors and
 * close; 0269 drops the page text a copy keeps after a review or a closure, hides at read time what a review removed, and queues its owner's
 * notices; 0271 removes what the site keeps after deleting a closed copy twelve months later, notes the runs its deletion cannot take, and
 * keeps a mark that a person was told of a closure; 0272 adds the API's read-only check of a dig's place on the copy, for a dig's brief;
 * 0276's marks of a person's own list and own debate move with the state of their own copies and what a review did to them, and hand out a
 * digest only; 0279 asks the copy's own system read of a dig whether a waiting dig of it may still start, and answers a code.
 */
const LATER_STEPS = new Set(["0262_private_copy_way_out.sql", "0263_public_join_refuses_a_private_dig.sql", "0264_private_copy_list.sql",
  "0265_private_copy_closed_pages.sql", "0266_private_copy_review_revision.sql", "0269_private_copy_after_a_review.sql",
  "0271_private_copy_loose_ends.sql", "0272_private_copy_dig_check.sql", "0276_live_marks.sql",
  "0279_waiting_run_handover.sql"]);
const NAMES = /held_copy|held-copy|HeldCopy/u;
/** The only files outside the migration and the tests that may name the copy: since Start keeps a dig on it, the API's own module of it too. */
const ALLOWED = new Set([
  "packages/db/src/held-copy.ts",
  "apps/api/src/private-copy.ts",
  "packages/db/src/migration-forward0256.ts",
  "packages/db/src/migration-forward0262.ts",
  "packages/db/src/migration-forward0264.ts",
  "packages/db/src/migration-forward0265.ts",
  "packages/db/src/migration-forward0266.ts",
  "packages/db/src/migration-forward0269.ts",
  "packages/db/src/migration-forward0271.ts",
  "packages/db/src/migration-forward0272.ts",
  "packages/db/src/migration-forward-chain.ts",
  // The erasure login's witness, which counts and pins the copy's one Delete (erasure_held_copy, 0262) with 0247's and 0248's.
  "packages/db/src/account-erasure.ts",
  // The data export: the worker's reader of the person's own copies, and where the archive lists them, under the debate they belong to.
  "packages/db/src/data-export.ts",
  "apps/api/src/data-export/digs.ts",
  "packages/crypto/src/index.ts",
  // The runner's branch for a dig of a copy, which writes it through the runner's doors, and the composition that hands it its settings.
  "apps/runner/src/held-copy-dig.ts",
  "apps/runner/src/path-rewrite-composition.ts"
]);

async function sourceFiles(directory: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "generated" || entry.name === ".next" || entry.name === "dist") continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) found.push(...await sourceFiles(path));
    else if (/\.(?:ts|tsx|mjs|js|sql)$/u.test(entry.name)) found.push(path);
  }
  return found;
}

describe("0256: nothing outside the private copy's own doors reaches it", () => {
  it("no other migration names the schema, so no function of the public tree, its sweep, its counts or its reports can read it", async () => {
    const migrations = new URL("migrations/", ROOT);
    const naming: string[] = [];
    for (const name of (await readdir(migrations)).filter((file) => file.endsWith(".sql") && file !== STEP && !LATER_STEPS.has(file))) {
      if (NAMES.test(await readFile(new URL(name, migrations), "utf8"))) naming.push(name);
    }
    expect(naming).toEqual([]);
    // 0263 names it only to refuse: its one function reads no column of a copy but the dig's, the stray's and the reservation's run.
    const refusal = await readFile(new URL("0263_public_join_refuses_a_private_dig.sql", migrations), "utf8");
    const code = refusal.split("\n").filter((line) => !line.trimStart().startsWith("--")).join("\n");
    expect([...code.matchAll(/held_copy\.[a-z_]+(?: AS [a-z_]+ WHERE [a-z_]+\.[a-z_]+)?/gu)].map(([match]) => match)).toEqual([
      "held_copy.dig AS held WHERE held.dig_run_id", "held_copy.stray AS stray WHERE stray.run_id", "held_copy.reservation AS reserved WHERE reserved.run_id",
      "held_copy.dig", "held_copy.stray", "held_copy.reservation"]);
    // 0279 reads no table of the copy: it calls the copy's own system read of a dig (0269's), for its page's state and two yes-or-no facts, and hands out a code.
    const waiting = (await readFile(new URL("0279_waiting_run_handover.sql", migrations), "utf8")).split("\n").filter((line) => !line.trimStart().startsWith("--")).join("\n");
    expect([...waiting.matchAll(/held_copy\.[a-z_]+\([a-z_]+\)/gu)].map(([match]) => match)).toEqual(["held_copy.read_dig(p_run_id)", "held_copy.read_dig(uuid)"]);
    expect(waiting.match(/held_copy/gu)).toHaveLength(2);
    expect([...waiting.matchAll(/v_kept->>'([a-z_]+)'/gu)].map((match) => match[1])).toEqual(["deleted", "state", "state", "hidden_by_review"]);
  });

  it("0262's grants are its own doors' only: the API's five to the billing role, the runner's eight to the marker, the export's reader to the worker, the Delete to the erasure login", async () => {
    const sql = await readFile(new URL("migrations/0262_private_copy_way_out.sql", ROOT), "utf8");
    const statements = sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    const grants = [...statements.matchAll(/^GRANT EXECUTE ON FUNCTION ([a-z_.]+)\(.* TO ([a-z_]+);$/gmu)].map((match) => [match[1], match[2]]);
    expect(grants.filter(([, role]) => role === "debateai_billing_runtime").map(([name]) => name)).toEqual(["held_copy.reserve_dig", "held_copy.join_reserved",
      "held_copy.release_reservation", "held_copy.reopen_dig", "held_copy.read_own_page"]);
    expect(grants.filter(([, role]) => role === "debateai_rls_all_accounts").map(([name]) => name)).toEqual(["held_copy.record_end", "held_copy.read_round",
      "held_copy.read_reopened", "held_copy.note_trouble", "held_copy.is_copy_dig", "held_copy.join_bound", "held_copy.read_bound", "held_copy.clear_trouble"]);
    expect(grants.filter(([, role]) => role === "debateai_erasure_runtime").map(([name]) => name)).toEqual(["erasure_held_copy.prepare_copy_erasure"]);
    expect(grants.filter(([, role]) => role === "debateai_data_export_worker").map(([name]) => name)).toEqual(["held_copy.read_data_export_way_out"]);
    expect(grants).toHaveLength(15);
    expect([...statements.matchAll(/^GRANT USAGE[^\n]*$/gmu)].map(([line]) => line)).toEqual(["GRANT USAGE ON SCHEMA erasure_held_copy TO debateai_erasure_runtime;"]);
    expect(statements).not.toContain("current_setting");
    // Every API door asks for the person's own request first; the reservation and its join take the public tree's lock before the person's.
    for (const name of ["reserve_dig", "join_reserved", "release_reservation", "reopen_dig", "read_own_page"]) {
      const body = sql.slice(sql.indexOf(`CREATE OR REPLACE FUNCTION held_copy.${name}(`));
      expect(body.slice(0, body.indexOf("$$;")), name).toContain("rls.context_owner_ref() = p_owner_ref");
    }
    // The join, the API's and the runner's alike, is the one helper's, which takes the locks.
    for (const name of ["reserve_dig", "settle_reservation", "join_bound"]) {
      const body = sql.slice(sql.indexOf(`CREATE OR REPLACE FUNCTION held_copy.${name}(`));
      const text = body.slice(0, body.indexOf("$$;"));
      expect(text.indexOf("'identity:public-tree:'"), name).toBeGreaterThan(0);
      expect(text.indexOf("'identity:public-tree:'"), name).toBeLessThan(text.indexOf("'held_copy:page:'"));
    }
    for (const name of ["join_reserved", "join_bound"]) {
      const body = sql.slice(sql.indexOf(`CREATE OR REPLACE FUNCTION held_copy.${name}(`));
      expect(body.slice(0, body.indexOf("$$;")), name).toContain("held_copy.settle_reservation(");
    }
    // The Delete calls 0247's prepare and lock helper, unchanged, and writes no erasure of its own beyond 0247's marks of a debate's digs.
    const erase = sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION erasure_held_copy.prepare_copy_erasure("));
    const eraseBody = erase.slice(0, erase.indexOf("$$;"));
    expect(eraseBody).toContain("FROM erasure_digs.prepare_private_run_erasure_with_digs(p_run_id,p_user_id,p_owner_ref,p_session_id,p_grant_token_hash)");
    expect(eraseBody).toContain("erasure_digs.private_erasure_lock_digs(v_chain,v_digs,p_owner_ref)");
    expect(eraseBody).not.toMatch(/core\.(?:prepare|finalize|resume)_private_run_erasure|serve\.private_run_erasure_tombstone/u);
  });

  it("0264's grants are its own two reads' only, the billing role's, each asking for the person's own request and reading no text of a copy", async () => {
    const sql = await readFile(new URL("migrations/0264_private_copy_list.sql", ROOT), "utf8");
    const statements = sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    const grants = [...statements.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement);
    expect(grants).toEqual(["GRANT EXECUTE ON FUNCTION held_copy.list_own_copies(uuid) TO debateai_billing_runtime;",
      "GRANT EXECUTE ON FUNCTION held_copy.read_own_parent_refs(uuid,uuid) TO debateai_billing_runtime;"]);
    expect(statements).not.toContain("current_setting");
    for (const name of ["list_own_copies", "read_own_parent_refs"]) {
      const body = sql.slice(sql.indexOf(`CREATE OR REPLACE FUNCTION held_copy.${name}(`));
      const text = body.slice(0, body.indexOf("$$;"));
      expect(text, name).toContain("rls.context_owner_ref() = p_owner_ref");
      // No table that holds a copy's text or a sealed envelope, and no envelope column, is read.
      expect(text, name).not.toMatch(/held_copy\.(?:turn|line_update|answer|input|material|finished)\b|content_ciphertext|line_json|answers_json/u);
    }
  });

  it("0272's grant is its one read's only, the billing role's, asking for the person's own request, reading no text of a copy and writing nothing", async () => {
    const sql = await readFile(new URL("migrations/0272_private_copy_dig_check.sql", ROOT), "utf8");
    const statements = sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    expect([...statements.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement))
      .toEqual(["GRANT EXECUTE ON FUNCTION held_copy.check_dig(uuid,uuid,uuid,uuid,text) TO debateai_billing_runtime;"]);
    expect([...sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.]+)\(/gmu)].map((match) => match[1])).toEqual(["held_copy.check_dig"]);
    expect(statements).not.toMatch(/\bCREATE (?:TABLE|INDEX|TRIGGER|POLICY|VIEW)\b/u);
    expect(statements).not.toContain("current_setting");
    const body = sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION held_copy.check_dig("));
    const text = body.slice(0, body.indexOf("$$;"));
    expect(text).toContain("rls.context_owner_ref() = p_owner_ref");
    expect(text).toContain("LANGUAGE plpgsql STABLE SECURITY DEFINER");
    // Read only: no write, no lock, and no table that holds a copy's text or a sealed envelope.
    expect(text).not.toMatch(/\b(?:INSERT|UPDATE|DELETE)\b|advisory|FOR UPDATE/u);
    expect(text).not.toMatch(/held_copy\.(?:turn|line_update|answer|input|material|fresh_material|finished)\b|content_ciphertext|line_json|answers_json/u);
  });

  it("0276 reads a copy only for its owner's own two marks and their two helpers, by its owner, states and counts alone; the public page's mark and the sign-ins' read never name it", async () => {
    const sql = await readFile(new URL("migrations/0276_live_marks.sql", ROOT), "utf8");
    const bodies = new Map(sql.split(/^CREATE OR REPLACE FUNCTION /gmu).slice(1).map((part) => [part.slice(0, part.indexOf("(")), part.slice(0, part.indexOf("\n$$;"))]));
    expect([...bodies.keys()]).toEqual(["identity.live_page_mark", "identity.read_live_public_marks", "identity.live_private_things",
      "identity.live_private_page", "identity.read_live_own_marks", "identity.read_live_debate_marks", "identity.read_live_sessions"]);
    expect([...bodies].filter(([, body]) => NAMES.test(body)).map(([name]) => name)).toEqual(["identity.live_private_things", "identity.live_private_page",
      "identity.read_live_own_marks", "identity.read_live_debate_marks"]);
    const [things, page, list, debate] = ["live_private_things", "live_private_page", "read_live_own_marks", "read_live_debate_marks"]
      .map((name) => bodies.get(`identity.${name}`)!) as [string, string, string, string];
    const named = (body: string) => [...body.matchAll(/held_copy\.([a-z_]+)( AS|\()/gu)].map((match) => `${match[1]}${match[2] === "(" ? "()" : ""}`);
    // The helpers no login runs: every table by the person's own reference, and the copy's own functions for what a review did to it.
    expect(named(things)).toEqual(["dig", "copy", "stray", "reservation", "reservation"]);
    expect([...things.matchAll(/owner_ref = p_owner_ref/gu)]).toHaveLength(4);
    expect(named(page)).toEqual(["copy_running()", "person_page_facts()", "review_facts()", "hidden_digs()", "page_state()", "copy"]);
    expect(page).toContain("mine.owner_ref = p_owner_ref AND mine.publication_ref = p_publication_ref AND mine.deleted_at IS NULL");
    expect(named(list)).toEqual(["dig_end", "finished"]);
    expect(list).toContain("ending.owner_ref = asked.ref");
    expect(list).toContain("done.owner_ref = asked.ref");
    expect(list).toContain("identity.live_private_things(asked.ref)");
    expect(list).toContain("identity.live_private_page(asked.ref, page.publication_ref)");
    // The open debate's: its copy is found through the asking account's own dig, and everything else of the copy hangs on that one.
    expect(named(debate)).toEqual(["dig", "dig", "hidden_set()", "line_update", "answer", "reopen", "dig_end", "finished", "copy"]);
    expect(debate).toContain("held_copy.dig AS dig WHERE dig.dig_run_id = asked.run AND dig.owner_ref = asked.owner");
    expect(debate).toContain("held_copy.dig AS dig ON dig.copy_id = place.copy_id AND dig.owner_ref = asked.owner");
    expect(debate).toContain("held_copy.copy AS copy ON copy.copy_id = place.copy_id");
    // Of the two tables that hold a copy's text, how many rows and the newest number.
    expect(debate).toContain("SELECT pg_catalog.count(*) FROM held_copy.line_update AS line JOIN tree ON tree.run_id = line.run_id");
    expect(debate).toContain("SELECT pg_catalog.max(answer.answer_seq) FROM held_copy.answer AS answer WHERE answer.copy_id = copy.copy_id");
    for (const body of [things, page, list, debate]) expect(body).not.toMatch(/ciphertext|line_json|answers_json|copy\.\*|to_jsonb\((?:copy|dig|line|answer)\)/u);
  });

  it("0265's grants are its own doors' only: the API's four to the billing role inside the person's request, the runner's six to the marker; it restates only the copy's own functions and 0262's Delete", async () => {
    const sql = await readFile(new URL("migrations/0265_private_copy_closed_pages.sql", ROOT), "utf8");
    const statements = sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    const grants = [...statements.matchAll(/^GRANT EXECUTE ON FUNCTION ([a-z_.]+)\(.* TO ([a-z_]+);$/gmu)].map((match) => [match[1], match[2]]);
    expect(grants.filter(([, role]) => role === "debateai_billing_runtime").map(([name]) => name)).toEqual(["held_copy.record_fresh_material",
      "held_copy.read_own_copy_digs", "held_copy.read_own_newest_material", "held_copy.confirm_material"]);
    expect(grants.filter(([, role]) => role === "debateai_rls_all_accounts").map(([name]) => name)).toEqual(["held_copy.record_update_with_check",
      "held_copy.read_newest_material", "held_copy.close_dig", "held_copy.read_closed_owed", "held_copy.take_dig_hold", "held_copy.release_dig_hold"]);
    expect(grants).toHaveLength(10);
    // Its one revoke takes held_copy.take_down from the runner's login.
    expect([...statements.matchAll(/^REVOKE EXECUTE [^\n]+;$/gmu)].map(([line]) => line)).toEqual(["REVOKE EXECUTE ON FUNCTION held_copy.take_down(uuid) FROM debateai_rls_all_accounts;"]);
    expect(statements).not.toMatch(/^GRANT USAGE/mu);
    expect(statements).not.toContain("current_setting");
    for (const name of ["record_fresh_material", "read_own_copy_digs", "read_own_newest_material", "confirm_material"]) {
      const body = sql.slice(sql.indexOf(`CREATE OR REPLACE FUNCTION held_copy.${name}(`));
      expect(body.slice(0, body.indexOf("$$;")), name).toContain("rls.context_owner_ref() = p_owner_ref");
    }
    // The list's read names runs and pages only: no table that holds a copy's text is read.
    const list = sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION held_copy.read_own_copy_digs("));
    expect(list.slice(0, list.indexOf("$$;"))).not.toMatch(/held_copy\.(?:turn|line_update|answer|input|material|fresh_material|stray)\b|content_ciphertext/u);
    // Every function it writes is the copy's own, but 0262's Delete, restated in its own schema.
    expect([...sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.]+)\(/gmu)].map((match) => match[1]).filter((name) => !name!.startsWith("held_copy.")))
      .toEqual(["erasure_held_copy.prepare_copy_erasure"]);
    expect([...sql.matchAll(/^CREATE TABLE IF NOT EXISTS ([a-z_.]+) \(/gmu)].map((match) => match[1])).toEqual(["held_copy.fresh_material", "held_copy.dig_hold",
      "held_copy.material_check"]);
  });

  it("0266's grants are the API's two new doors only, inside the person's request; its one revoke takes 0256's five-argument record_material from the billing role; it restates only the copy's own functions", async () => {
    const sql = await readFile(new URL("migrations/0266_private_copy_review_revision.sql", ROOT), "utf8");
    const statements = sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    const grants = [...statements.matchAll(/^GRANT EXECUTE ON FUNCTION ([a-z_.]+)\(.* TO ([a-z_]+);$/gmu)].map((match) => [match[1], match[2]]);
    expect(grants).toEqual([["held_copy.read_own_text_revision", "debateai_billing_runtime"], ["held_copy.record_material", "debateai_billing_runtime"]]);
    expect([...statements.matchAll(/^REVOKE EXECUTE [^\n]+;$/gmu)].map(([line]) => line))
      .toEqual(["REVOKE EXECUTE ON FUNCTION held_copy.record_material(uuid,uuid,uuid,jsonb,bytea) FROM debateai_billing_runtime;"]);
    expect(statements).not.toMatch(/^GRANT USAGE/mu);
    expect(statements).not.toContain("current_setting");
    for (const name of ["read_own_text_revision", "record_material", "record_fresh_material", "confirm_material"]) {
      const body = sql.slice(sql.indexOf(`CREATE OR REPLACE FUNCTION held_copy.${name}(`));
      expect(body.slice(0, body.indexOf("$$;")), name).toContain("rls.context_owner_ref() = p_owner_ref");
    }
    expect([...sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.]+)\(/gmu)].map((match) => match[1])).toEqual(["held_copy.dig_material_reviewed",
      "held_copy.read_own_text_revision", "held_copy.record_material", "held_copy.record_fresh_material", "held_copy.confirm_material", "held_copy.close_dig"]);
    expect(statements).not.toMatch(/\bCREATE TABLE\b/u);
  });

  it("no module of the API, the runner, the website or the packages names it but its repository, its loader, the carrier list and the runner's own branch", async () => {
    const root = new URL(".", ROOT).pathname;
    const naming: string[] = [];
    for (const top of ["apps", "packages", "tools"]) {
      for (const file of await sourceFiles(join(root, top))) {
        const path = relative(root, file);
        if (!ALLOWED.has(path) && NAMES.test(await readFile(file, "utf8"))) naming.push(path);
      }
    }
    expect(naming).toEqual([]);
    // The public tree's own repositories and modules are among those that do not.
    for (const path of ["apps/api/src/public-tree.ts", "apps/runner/src/public-contribution.ts", "apps/runner/src/path-climb.ts",
      "packages/db/src/public-tree.ts", "packages/db/src/public-debates.ts", "packages/db/src/dig-check.ts"]) {
      expect(NAMES.test(await readFile(new URL(path, ROOT), "utf8")), path).toBe(false);
    }
  });

  it("its grants are its own doors' only, none to the erasure login, and its guard reads no setting", async () => {
    const sql = await readFile(new URL(`migrations/${STEP}`, ROOT), "utf8");
    const statements = sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    const grants = [...statements.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement);
    expect(grants.filter((grant) => grant.startsWith("GRANT USAGE"))).toEqual([
      "GRANT USAGE ON SCHEMA held_copy TO debateai_billing_runtime;",
      "GRANT USAGE ON SCHEMA held_copy TO debateai_rls_all_accounts;",
      "GRANT USAGE ON SCHEMA held_copy TO debateai_data_export_worker;"]);
    const executes = grants.filter((grant) => grant.startsWith("GRANT EXECUTE")).map((grant) => /FUNCTION (held_copy\.[a-z_]+)\(.* TO ([a-z_]+);$/u.exec(grant)!.slice(1));
    expect(executes.filter(([, role]) => role === "debateai_billing_runtime").map(([name]) => name)).toEqual([
      "held_copy.join_dig", "held_copy.record_picks", "held_copy.record_material", "held_copy.read_own_copy", "held_copy.delete_copy"]);
    expect(executes.filter(([, role]) => role === "debateai_data_export_worker").map(([name]) => name)).toEqual(["held_copy.read_data_export"]);
    expect(executes.filter(([, role]) => role === "debateai_rls_all_accounts")).toHaveLength(14);
    expect(executes.every(([, role]) => ["debateai_billing_runtime", "debateai_data_export_worker", "debateai_rls_all_accounts"].includes(role!))).toBe(true);
    expect(statements).not.toMatch(/^GRANT[^;]*debateai_erasure_runtime/mu);
    expect(statements).not.toContain("current_setting");
    // Every API door asks for the person's own request first; every reader of it answers null outside one.
    for (const name of ["join_dig", "record_picks", "record_material", "read_own_copy", "delete_copy"]) {
      const body = sql.slice(sql.indexOf(`CREATE OR REPLACE FUNCTION held_copy.${name}(`));
      expect(body.slice(0, body.indexOf("$$;")), name).toContain("rls.context_owner_ref() = p_owner_ref");
    }
    // join_dig takes the public tree's own lock (0147's join takes it too) before its own, so a public join of the same run waits and finds it.
    const join = sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION held_copy.join_dig("));
    const joinBody = join.slice(0, join.indexOf("$$;"));
    expect(joinBody).toContain("pg_catalog.hashtextextended('identity:public-tree:' || p_publication_ref::text, 0)");
    expect(joinBody.indexOf("'identity:public-tree:'")).toBeLessThan(joinBody.indexOf("'held_copy:page:'"));
    expect(await readFile(new URL("migrations/0147_public_tree.sql", ROOT), "utf8"))
      .toContain("pg_catalog.hashtextextended('identity:public-tree:' || p_publication_ref::text, 0)");
    // Only new objects: every function and table it creates is in its own schema, and it alters nothing but its own objects' owners.
    expect([...sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.]+)\(/gmu)].every((match) => match[1]!.startsWith("held_copy."))).toBe(true);
    expect([...sql.matchAll(/^CREATE TABLE IF NOT EXISTS ([a-z_.]+) \(/gmu)].map((match) => match[1])).toEqual(["held_copy.copy", "held_copy.dig",
      "held_copy.turn", "held_copy.line_update", "held_copy.answer", "held_copy.input", "held_copy.material", "held_copy.finished"]);
    expect([...statements.matchAll(/^\s*ALTER\b[^\n]*/gimu)]).toEqual([]);
  });
});
