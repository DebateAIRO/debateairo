# Preview release staging tool v1

## In plain words

Putting a new version on the v3 preview needs a handful of JSON files: a fingerprint of every
file in each release folder (the "source manifest"), a fingerprint of the built website (the
"UI build manifest"), the plan each service starts from (the "launch plan"), and the plan the
database check runs from (the "native plan"). The reviewed preview code in
`deploy/preview-auth-dev/v1` already knows how to make and check all of them, but it had no
command to run, so earlier releases were staged with throwaway scripts and hand-edited JSON.

`release-artifacts.mjs` is that command. It:

- only calls the reviewed functions (it adds no new way to hash, build or check anything);
- fills every changed field (revision, tree, fingerprints, operator digest, mail program path)
  from the files those functions produced, never from typing;
- runs the reviewed checks on each plan **before** writing it;
- never overwrites a file, and writes only new root-owned, read-only-for-others (0644) JSON files
  below `/opt/debateai-v3-preview/artifacts/<release>/`;
- reads only root-owned 0644 JSON files, so it can never read `ui.env`, `api.env` or a secret
  (those are 0640 or 0600 and it refuses them), and it refuses links;
- runs only as root on the Linux server, with Node v26.8.2, `umask 022`, and an emptied
  environment (`env -i`). On a Mac it refuses.

The website is built with a fixed list of public values (the site address, the Turnstile site key,
the model list, `NODE_ENV=production`) and the release key it is built for. They are the same
values the reviewed start-up check demands from `ui.env`, so the build and the running site cannot
disagree. `build-env` prints them with their sha256 so you can compare `ui.env` by hash, without
printing it.

The release key (`--release-key`, required on `build-env` and `ui-build`) is
`r<site version>-<first 12 hex of the release's git revision>`, for example r17-d50e33165a1b
(side-by-side spec §1). The website keeps the 12 hex from its build and refuses to serve under
another release's key, so `ui-build` refuses (`RELEASE_KEY_REFUSED`) a key whose 12 hex are not
the UI source manifest's revision. Each release's `ui-<label>.env` names the same key, and the
UI start-up check refuses any key but its launch plan's.

The model list is one of three reviewed lists, picked by name with `--models` (on `build-env` and
`ui-build`): `glm-only` (the default: GLM only), `multi-model` (Free: GLM and DeepSeek; Premium: GLM,
DeepSeek, MiMo and Qwen) or `all-models` (Free and Premium: GLM, DeepSeek, MiMo, Qwen and Haiku; the list
the preview runs, R18 and R19 were built with it). The list is baked into
the website when it is built, so changing it means a new build. Qwen stays in the two lists: they are only the fallback
below, and no settings version seats it any more ("Taking Qwen out of the live line-up"). The build writes the list it used
into `.next/preview-model-roster.json` (covered by the build manifest), and the UI start-up check
refuses unless `ui.env` names the same list. Which list belongs at which moment is in
`deploy/preview-gate/v3/README.md`, "One deploy session: from GLM only to all five AIs". Since the line-up became a
settings value (side-by-side spec §13 addition D24), the list only sets the new-debate page's fallback list (an older
API), its maximum depth (set = the preview's shallower ceiling) and the ask proxy's time limit: the AIs a debate uses come from its settings version, and the "AI providers" page
follows the API ("The providers page", in "Changing debate settings without an upload").

Only the values above are set. Three other public flags are read only at build time and are left
unset, which means their built-in defaults: `NEXT_PUBLIC_VERDICT_FIRST_UI` (verdict-first layout
off), `NEXT_PUBLIC_EVALUATOR_DEV_MENU_ENABLED` (off) and `NEXT_PUBLIC_API_BASE` (`/api`).
`ui.env` cannot carry them, so changing one is a source change, not a server setting.

Why a new folder and not `preview-auth-dev/v1`: every file in `preview-auth-dev/v1` is part of the
operator digest (the fingerprint the launchers, the native operator and the release guard compare).
Keeping this tool outside it means adding or fixing the tool never adds a file to that set (28
files since the hosted-billing release added `publish-register-v3.ts`, `egress-proxy.mjs` and
`debateai-preview-egress.service`). The digest itself still changes whenever any of those files
changes, as it does in this release.

What it does **not** do: package the release folders, stop or start anything, touch the database,
install `native-plan.json`, or pin a release. Those stay the operator steps below.

## Commands

Run as root on the server. Every command ends with one JSON line on stdout on success, or one
line `{"event":"PREVIEW_RELEASE_REFUSED","reason":…}` on stderr and exit 1. `ui-build` and
`source-manifest` also pass through the build's and git's own output before that line (paths, no
secrets). Every check of `--out` runs before the slow work. A file left half-written by a killed
run makes the next run refuse with `OUTPUT_EXISTS`: delete that one file by hand (no reader
accepts it). `launch-plan` and `native-plan` re-check the release folder byte for byte before
writing, so they take a few minutes each. `ui-build` refuses a folder that already has a build
(`.next`), so it can never rebuild the website a running service serves.

| Command | What it does |
|---|---|
| `source-manifest --repository <clean git clone> --root <release root> --role api\|ui\|runner --out <file>` | runs `generateSourceManifest` with uid 0 and writes it; prints `{path,sha256,bytes}` |
| `build-env --release-key <key> [--models glm-only\|multi-model\|all-models]` | prints the fixed public UI build values (for that model list, default `glm-only`, and that release key) and their sha256; reads no file |
| `ui-build --source <ui source manifest> --release-key <key> [--models glm-only\|multi-model\|all-models] --out <file>` | refuses a key of another revision (`RELEASE_KEY_REFUSED`), checks the UI root against its manifest, builds with the fixed values, that model list (default `glm-only`) and that release key, records the list in the build, re-checks that the build changed no inventoried source byte, checks the build, writes the build manifest |
| `verify --source <file> [--ui-build <file>]` | re-runs `verifySourceManifest` (and `verifyUiBuildManifest`) against the exact file bytes |
| `operator-digest --source <file>` | prints `operatorManifestSha256` (the shared function the launchers use) and the operator file count |
| `launch-plan --service api\|ui\|runner --slot A\|B --from <existing plan> --root <release root> --source-manifest <file> [--ui-build <file>] --native-attestation <file> --out <dir>/<service>-launch.json` | new launch plan: release fields from the manifests, the ports from the slot (A: website 3100, API 3101; B: 3200, 3201; never from `--from`), the env file `/etc/debateai-v3-preview/auth-dev-v1/<service>-<label>.env` of the release the root names (`--root` ends in `-<label>-<service>`), everything else from `--from`; for `--service runner` the API plan may be `--from` (identity from the runner OS account, `runner-<label>.env` custody); `validateLaunchPlan` before writing |
| `native-plan --operation apply-and-plan\|verify --from <existing native plan> --source-manifest <candidate api manifest> --out <file>` | new native plan for a candidate API root; `verify` carries the `approval` of `--from` over unchanged; the reviewed `validateNativePlan` before writing |
| `native-plan --operation plan --from <live verify plan> --source-manifest <candidate api manifest> [--checker glm\|deepseek --deepseek-enabled-on-gate yes] [--role-rotation on\|off] [--call-concurrency '<JSON object>'] [--debate-shape off\|'<JSON object>'] [--question-language '<JSON object>'] [--length-guidance '<JSON object>'] [--engine-version '<JSON object>'] [--line-up <file>] [--answer-seats '<JSON object>'] [--panel-scoring per-path\|per-argument] --out <file>` | register publication, step 1: the base is the publication the preview runs now (`approval.publication` of the live verify plan: its version and snapshot hash, never typed); no approval. The answer checker stays GLM unless `--checker deepseek` is given together with `--deepseek-enabled-on-gate yes` (your statement that the gate's GO switches DeepSeek on). Role rotation stays on unless `--role-rotation off` is given: the rotation row is then published disabled (the preview's rollback for rotation; a later plan without the flag switches it back on, and its delta shows that row changing). `--call-concurrency` sets the call-concurrency row as one JSON object; without it the current value is kept, or there is no row if the base has none (see "Publishing the call-concurrency row" below). `--hosted-billing '<JSON object>'` composes a HOSTED version with publish kit v3 from the owner's billing switch, ceilings and room-read budget (see "Hosted preview with NETOPIA sandbox billing" below); a plan from a hosted base needs it (`HOSTED_BILLING_REQUIRED`). `publish` carries the plan's choices; `verify` and `apply-and-plan` carry `--from`'s hosted inputs. `--debate-shape` sets the debate shape row. `off` publishes it disabled: the start values with `enabled: false`, so the API asks today's shape, and a runner on that version still finishes the debates admitted with the shape. A JSON object (the whole policy, with its kind) publishes that policy; the register's own parser checks it on the server before any row is built. Without the option the current row is kept, or there is none. `--question-language` sets the optional `questionLanguagePolicy` row (the policy without its `kind`; `deploy/vps/register/README.md`); `"fastCheck": null` in it switches the fast language check off. Before anything is sealed the kit asks the API's own question-language boot refusals while the debate shape is in force (a reserved prompt-frame token in the instruction, a fast-check model the preview gate does not list). Without the option the base's row is kept, or there is none (the code's start values). Length guidance (LG-C) is optional: `--length-guidance '<JSON object>'` carries the whole policy, with its `kind`; use `"$(tr -d '\n\r\t' < dialectical-engine/tools/preview-practice/length-policy-start.json)"` for the owners' start values (the preview practice's start file). Every option value must be one line: the tool refuses a value with any control character, a line break or a tab included (`ARGUMENTS_REFUSED` naming the flag; R22, 2 November 2026: the start files are written over many lines, so `cat` alone is refused). The policy is about 4-5 KB, inside the native plan's 32 KiB limit. There is no `off` word: a version without the row is the rollback. Left out, the base's length-guidance row is kept as it is, or none. Only `plan` takes the flag; `publish` carries the plan's choice. `--engine-version` sets the numbers of the `engineVersionPolicy` row: `"$(tr -d '\n\r\t' < dialectical-engine/tools/preview-practice/engine-policy-start.json)"` for the owners' start values. There is no `off` word: the kit refuses a version without the engine row in force (`engine-row-required`). The row needs the length row beside it, and the debate shape on. Left out, the base's engine row is kept as it is. Only `plan` takes the flag; `publish` carries the plan's choice. The line-up and the answer seats (side-by-side spec §13 addition D23) are optional too. `--line-up <file>` names a root-owned 0644 JSON file in the artifacts folder holding the plan member that `dialectical-engine/tools/preview-practice/check-thinking-levels.ts --print-line-up --settings <api.env>` prints (`{"lineUp":{…}}`), or the bare line-up (`free_model_ids`, `premium_model_ids`, `thinking_levels`); it seals the `previewLineUpPolicy` row. Left out, the base's line-up row is kept as it is, or none (the env's line-up). `--answer-seats '{"writer":"preview:…","checker":"preview:…"}'` (optional `storyteller` and `storyChecker`, which otherwise follow the writer and the checker) chooses the four answer seats from the reviewed preview refs; never beside `--checker` (one way to set the checker), never with the writer as its own checker, and never with the storyteller as its own story checker (a seat left out counts as the seat it follows: storyteller → writer, story checker → checker). Left out, the seats are today's. Only `plan` takes these two flags; `publish` carries the plan's choices. |
| `native-plan --operation publish --from <the plan above> --proposal <what the native operator printed for it> --source-manifest <same manifest> --out <file>` | step 2, after the owner reviewed the proposal: re-hashes every value the proposal shows and its `deltaSha256`, checks it belongs to that plan (release, operator digest, base), copies the approval from it, picks a fresh `publicationId`, and prints the approval it wrote |
| `native-plan --operation verify --from <the publish plan> --publication <what the native operator printed for publish> --source-manifest <manifest> --out <file>` | step 3: the verify plan for the NEW publication (same id, base and snapshot as the publish plan) |
| `launch-plan … --publication <what the native operator printed for publish>` | launch plans that carry the new publication instead of the old plan's; the `--native-attestation` proof must already name it |
| `database-ahead --older-source-manifest <old candidate api manifest> --newer-source-manifest <new candidate api manifest> --out <artifacts folder>/database-ahead-<older label>.json` | the database steps the newer release adds (each with both `n1` header lines) and its whole forward chain, for the older release's native verify (side-by-side spec §5); root installs it as `/etc/debateai-v3-preview/auth-dev-v1/database-ahead-<older label>.json` and pins it with `prestart.mjs accept-ahead`; no new step: `DATABASE_AHEAD_NOT_NEEDED`, nothing written |
| `site-inputs --operation report\|compose --from <the live settings version's verify plan> --site '<JSON object>' [--change '<input names>'] [--limits '<plan ids>'] [--out <artifacts folder>/site-inputs.json]` | the site's numbers for an upload (SB3): compares the owner's server file (`--site`, as one JSON object) with the hosted inputs of `--from`, input by input, plan by plan. `report` prints `{event,operation,lines,differing,limitPlans}` and takes neither list: each line says `SAME`, or `DIFFERENT` with the member and `higher`, `lower` or `changed` (or `NOTE` with advice); never an amount. `compose` needs `--out`; it writes the new version's hosted inputs there (the live ones, with exactly the inputs `--change` names taken from the file) and prints `{path,sha256,bytes,change,limits}`. It refuses, naming the inputs or plans in `fields`, unless `--change` is exactly the inputs that differ (`SITE_CHANGE_NOT_NAMED`, `SITE_CHANGE_NAMED_BUT_SAME`) and `--limits` exactly the plans whose limits change, up or down, for the people already on them (`SITE_LIMITS_NOT_NAMED`, `SITE_LIMITS_NAMED_BUT_SAME`). `billing` must be the same on both sides (`SITE_BILLING_SWITCH_DIFFERS`); both must list the same plans (`SITE_PLAN_LIST_DIFFERS`); a side that is not the six hosted inputs, or a mix the native operator's check refuses, is `SITE_INPUTS_REFUSED` |

## Operator sequence for one release

This follows the release runbook: steps 1-3 (package, build, fingerprints) need no downtime;
the native-plan steps belong to its steps 5b and 7 (downtime, owner yes).

**On the hosted preview (since 19 October 2026)** a whole release follows "A normal release on a hosted base" at the
end of this guide. It runs steps 2 to 5 below as they are, and replaces steps 6 and 7 and the publish sequence with
its hosted form. From the transition release T on, the server runs one unit per service per release: T follows
"Transition release T (one last drained upload)", and every release after it "Side-by-side release (from T+1)".

**0. Names for this release.** Open one root shell first (`sudo -i`) and keep it for every
step below. `LABEL` below is the example of the release built from dev 23402d10e: change it for
each release (lower-case letters, digits, dashes); everything else is derived. The `rel` function runs the tool from the candidate API release, so the tool
that stages a release is that release's own reviewed copy.

```sh
umask 022
LABEL=23402d10e-parti-v1
SLOT=A   # change: the release's slot (A: website 3100, API 3101; B: 3200, 3201)
ART=/opt/debateai-v3-preview/artifacts/auth-dev-$LABEL
R=/opt/debateai-v3-preview/releases
CAPI=$R/auth-dev-candidate-$LABEL-api; CUI=$R/auth-dev-candidate-$LABEL-ui; CRUN=$R/auth-dev-candidate-$LABEL-runner
rel() { /usr/bin/env -i PATH=/usr/local/bin:/usr/bin:/bin TZ=UTC /opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node "$CAPI/dialectical-engine/deploy/preview-release/v1/release-artifacts.mjs" "$@"; }
```

**1. Package** (runbook step 1, unchanged): the clean reference clone at `$ART/source-reference`,
six root-owned release folders `$R/auth-dev-{candidate,fallback}-$LABEL-{api,ui,runner}` exported
with `git archive`, dependencies installed offline with `pnpm install --frozen-lockfile`, and the
contract generated in each. The tool starts after that. When `pnpm-lock.yaml` changed since the live release, the
offline install first needs a store copy holding the new packages ("A normal release on a hosted base", A3).

**2. Source manifests** for all six folders (about 2 minutes each):

```sh
for KIND in candidate fallback; do for ROLE in api ui runner; do
  rel source-manifest --repository "$ART/source-reference" --root "$R/auth-dev-$KIND-$LABEL-$ROLE" --role "$ROLE" --out "$ART/$KIND-$ROLE-source.json" || break 2
done; done
```

Expect six lines `{"path":…,"sha256":…,"bytes":…}`.

**3. Check the public build values against `ui.env`, by hash only.** First the tool's values,
then the same keys from `ui.env` (this prints hashes, never the file):

Give `build-env` the same `--models` you will give `ui-build` in step 4 (none means `glm-only`). The preview's
`ui.env` names `all-models`.

`$KEY` is this release's key: `r<register version this release runs with>-<first 12 hex of its source revision>`
(set `REGV` to that register version; the source revision is read from the UI source manifest of step 2). Give the
same `--release-key "$KEY"` to `build-env` here and to both `ui-build`s in step 4.

```sh
REGV=17   # change: the register version this release runs with
KEY="r$REGV-$(jq -r .sourceRevision "$ART/candidate-ui-source.json" | cut -c1-12)"
rel build-env --release-key "$KEY"
for K in NODE_ENV PUBLIC_APP_URL NEXT_PUBLIC_PREVIEW_FREE_MODEL_IDS_JSON TURNSTILE_SITE_KEY; do printf '%s ' "$K"; sed -n "s/^$K=//p" /etc/debateai-v3-preview/auth-dev-v1/ui.env | tr -d '\n' | sha256sum | cut -d' ' -f1; done
```

Each hash must equal the `sha256` that `build-env` printed for that key. A hash starting
`e3b0c442` means the key is missing from `ui.env`: stop and ask. `RELEASE_KEY` is not in this loop: the shared
`ui.env` holds the live release's key, not the new one. Check instead that `build-env` printed `$KEY` as
`RELEASE_KEY`'s `value`; the release's own `ui-<label>.env` gets the same key when it is derived
(`release-env.mjs derive … --release-key "$KEY"`).

**4. Build the website** in the candidate and the fallback UI folders (about 10 minutes each).
The build log goes to a file; the last line is the result:

```sh
for KIND in candidate fallback; do
  rel ui-build --source "$ART/$KIND-ui-source.json" --release-key "$KEY" --out "$ART/$KIND-ui-build.json" > "$ART/$KIND-ui-build.log" 2>&1; echo "$KIND exit $?"; tail -n 1 "$ART/$KIND-ui-build.log"
done
```

**5. Re-check everything** (proves the build changed no inventoried source byte), then print the
operator digest:

```sh
for KIND in candidate fallback; do
  rel verify --source "$ART/$KIND-api-source.json"
  rel verify --source "$ART/$KIND-ui-source.json" --ui-build "$ART/$KIND-ui-build.json"
  rel verify --source "$ART/$KIND-runner-source.json"
done
rel operator-digest --source "$ART/candidate-api-source.json"
```

Expect six `PREVIEW_RELEASE_VERIFIED` lines, all with the same `sourceRevision`, and one digest
line. `operatorFileCount` is the number of files in `deploy/preview-auth-dev/v1` of this release.

**6. Native plan for applying the database step** (runbook step 5b: downtime, owner yes; `$S`
is the runbook's root-only archive folder from its step 4c):

```sh
NP=/etc/debateai-v3-preview/auth-dev-v1/native-plan.json
cp -a "$NP" "$S/native-plan.before.json"
rel native-plan --operation apply-and-plan --from "$S/native-plan.before.json" --source-manifest "$ART/candidate-api-source.json" --out "$ART/native-plan-apply-and-plan.json"
install -o root -g root -m 0644 "$ART/native-plan-apply-and-plan.json" "$NP.new" && mv "$NP.new" "$NP" && cmp "$ART/native-plan-apply-and-plan.json" "$NP"
```

Then run the native operator once as in runbook step 5c.

**7. Native plan for verify, first proof, launch plans, pin** (runbook step 7).

The verify plan keeps the old plan's `approval` unchanged. In verify mode the native operator
uses only `approval.runtimeObservedAt` and `approval.publication` (the live register receipt),
and `prestart.mjs pin` compares that publication with the launch plans, which carry the same
receipt over from the old plans.

```sh
rel native-plan --operation verify --from "$S/native-plan.before.json" --source-manifest "$ART/candidate-api-source.json" --out "$ART/native-plan-verify.json"
install -o root -g root -m 0644 "$ART/native-plan-verify.json" "$NP.new" && mv "$NP.new" "$NP" && cmp "$ART/native-plan-verify.json" "$NP"
cd "$CAPI/dialectical-engine" && /bin/sh -c 'exec 5<&0; p=$1; shift; printf %s "$p" 5<&- | "$@" 3<&0 0<&5 5<&-' sh '{"peerUrl":"postgresql://postgres@localhost/debateai?host=/run/debateai-v3-preview/postgresql&port=5434"}' /usr/sbin/runuser -u postgres -- /usr/bin/env -i PATH=/opt/debateai-toolchain/node-v26.8.2-linux-x64/bin:/usr/local/bin:/usr/bin:/bin LANG=C.UTF-8 LC_ALL=C.UTF-8 TZ=UTC /opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node "$CAPI/dialectical-engine/deploy/preview-auth-dev/v1/native-operator.mjs" --credential-fd 3 < /dev/null > "$ART/native-first-verify.json"; echo "exit $?"; cd /
```

The proof only has to be the right proof for the base plans: `prestart.mjs` makes a fresh one
before every start. With the lifecycle installed, the live plans are named in its lock. The two `jq` lines below are for
the old layout only (lock v1, one release under `.services`): lock v2 (from transition T on) keeps each release's plans
under `.releases.<label>.services`, and "Side-by-side release (from T+1)" reads them in SB1.

```sh
# old layout only (lock v1): on lock v2 these print null; use SB1's old-plans.txt instead
OLDA=$(jq -r .services.api.basePlan.path /etc/debateai-v3-preview/lifecycle/release-lock.json)
OLDU=$(jq -r .services.ui.basePlan.path /etc/debateai-v3-preview/lifecycle/release-lock.json)
rel launch-plan --service api --slot "$SLOT" --from "$OLDA" --root "$CAPI" --source-manifest "$ART/candidate-api-source.json" --native-attestation "$ART/native-first-verify.json" --out "$ART/api-launch.json"
rel launch-plan --service ui --slot "$SLOT" --from "$OLDU" --root "$CUI" --source-manifest "$ART/candidate-ui-source.json" --ui-build "$ART/candidate-ui-build.json" --native-attestation "$ART/native-first-verify.json" --out "$ART/ui-launch.json"
```

The runner (GAP-RUNNER): the server has no runner plan yet, so the first one is derived from the
API plan. `--service runner --from <the API plan>` copies the release fields as for the API and takes
`serviceUid`/`serviceGid` only from the `debateai-preview-runner` OS account (`getent passwd` and
`getent group`; refused if missing, root, nobody, a login shell, or a group whose gid differs), with
`environment` = `/etc/debateai-v3-preview/auth-dev-v1/runner-<label>.env` root:<runner gid> 0640. A UI plan as
`--from` refuses. Once the lifecycle lock names a runner plan, later releases use that plan instead
(`.services.runner.basePlan.path`), which keeps its own identity.

```sh
rel launch-plan --service runner --slot "$SLOT" --from "$OLDA" --root "$CRUN" --source-manifest "$ART/candidate-runner-source.json" --native-attestation "$ART/native-first-verify.json" --out "$ART/runner-launch.json"
```

Then `prestart.mjs pin --from "$ART/runner-launch.json"` and the runner unit, release drop-in and
`runner-<label>.env` as `deploy/preview-auth-dev/v1/README.md` "Runner start" says; the runner is started by hand.

`jq` must be installed (`command -v jq`); if it is missing, the variables come out empty and the
tool refuses. Without the lifecycle, set `OLDA` and `OLDU` to the live plans named in the newest
release drop-in instead. Fallback plans go in their own folder (the plan file name is fixed per
service), with `--root` and `--source-manifest` of the fallback folders.

The verify plan keeps the live register publication. Its `nodeRuntimeVersion` row therefore
still names the earlier source revision and operator digest; the native verify does not compare
that row, and a new publication is a separate, reviewed step. That step is "Publishing a new register version"
below; when the release changes the register, do it instead of this step 7.

Then pin and restart exactly as `deploy/preview-lifecycle/v1/README.md` "Pinning a NEW release"
says (`prestart.mjs pin --from "$ART/api-launch.json"`, the same for ui, regenerate both release
drop-ins, `daemon-reload`, restart api then ui).

## Releasing the debate-shape code (a new register version, even with the shape off)

**In plain words.** The debate-shape release changes two of the instructions the AIs are sent, so their
fingerprints in the settings (the register) change too. The new runner checks those fingerprints when it starts
and refuses a settings version that does not carry them (`REGISTER_PROMPT_CONTRACT_HASH_MISMATCH`). So this
release needs a **new register version** before it can run at all, **even with the debate shape switched off**.
With register 12 still pinned, the API would start and accept debates, but the runner would refuse to start, and
those debates would wait with nobody to run them.

**What the new version changes** (and nothing else):

- `judgeContractHash`: `e7f7e4b0e7066fb2b873c4435b2bd593a0a399f8de506604c35b92222fdb1365` becomes
  `aac534075f292189027590dcbde6256a9684f085814ad2ab2bb4cb4be9c22612`;
- `composerContractHash`: `4b141d3ab287366c4969f89e04649c5f1cc951d433206ffa0295527eba4df90f` becomes
  `879d2c5d0213832fe466537603e5171e53248cce41188473550616d2dd5b4a47` (the answer writer `serve.synthesizer.v4`
  with its answer-length variant `serve.synthesizer.length.v2`: since 2026-10-15 the writer says in natural words
  of the question's language that a provisional answer may still change, instead of translating "not yet settled"
  word for word. This branch's earlier value, `9a46af29…` (v3 with `serve.synthesizer.length.v1`), is history: a
  plan or progress line that names it was made from older code);
- `mapContractHash` is new: `25b4c106a9b5e444d19aee0a31b7fea95f377ee91fb1f9eef64c623938e59392` (read only
  beside a debate-shape row);
- `nodeRuntimeVersion` keeps its value with a new source reference, as at every publication.

**Length guidance (LG-C) moves three of these seals again.** A register version for this code carries
`judgeContractHash` `810d611a72cbf486d7027ca444e2181541a60c4843c42ebaed549eb4577bf1ee` (was `aac534075f292189027590dcbde6256a9684f085814ad2ab2bb4cb4be9c22612`),
`conformanceContractHash` `108f1b29fb3c4739568a083c806ef5abdb9289e8b621bc9d895d52e5fcad22f6` (was `660ec7cba5aa70bbd29e190580b7385802cd21bc6b212d11646b54c1d84ee22f`)
and `mapContractHash` `d46c0c12d8164c9b01db78ff64ab58515e8a2f98887d5a433c090b40dcd39b71` (was `25b4c106a9b5e444d19aee0a31b7fea95f377ee91fb1f9eef64c623938e59392`); the
composer seal is unchanged. It needs them whether or not it carries the `lengthGuidancePolicy` row (`--length-guidance`).
On the preview these seals arrived with R19 (register 17, 21 October 2026). Rolling the CODE back to R18 (the release
before them) needs the version published before them (on the preview: 16) in both `api.env` and `runner.env`: an R18
runner refuses a version with the new seals (`REGISTER_PROMPT_CONTRACT_HASH_MISMATCH`, the other way). On the preview
a re-pin is not enough. R19 also applied migrations 0121 and 0122, and R18 refuses that database: its native verify
knows only its own migration list. The way back is the cold copy taken just before them ("A normal release on a hosted
base", rbB), and it brings back register 16 with it. Never roll the code back while a debate admitted with the length
row runs: the older code refuses a receipt that carries `length`.

**R2a moves the engine seal.** A register version for this code carries `engineContractHash` `bb9e93c372bad372468b03f60eceebf92047889e247b8ccacfb8c949b9da9e7a` (was
`b98a45d5933d82205d5c6514082d4151bfb8f3f45b3677f6319794ae2a885e24`, R1d's seal over no contract). Nothing reads it
without an `engineVersionPolicy` row, so the runner boots either way.

**R2b moves the engine seal again.** A register version for this code carries `engineContractHash` `8298e1b36638369d2e1bd58111eec69d1c997f9475965ed183c8750491053473` (was `bb9e93c372bad372468b03f60eceebf92047889e247b8ccacfb8c949b9da9e7a`
after R2a, or `b98a45d5933d82205d5c6514082d4151bfb8f3f45b3677f6319794ae2a885e24` from a release before R2a): R2b appends the
comparing judges' prompt contract. Nothing reads it without an `engineVersionPolicy` row, so the runner boots either way.

**R3 moves the engine seal again.** A register version for this code carries `engineContractHash` `ba2f15d5d89b2f7b4c3168e2f7908f5d3130aa55fc4929ad0825b15028500a4d` (was `8298e1b36638369d2e1bd58111eec69d1c997f9475965ed183c8750491053473` after R2b): R3 appends the map's eight engine-2 contracts and the fixed-words position contracts. Nothing reads it without an `engineVersionPolicy` row, so the runner boots either way. A practice register saved with an engine row before this seal must be rebuilt: the runner refuses a stale seal at boot. Rebuild it by running the practice with `--register-next` (tools/preview-practice/README.md, "Optional flags"), which composes this code's next version, with this code's own seal, in the throwaway database.

**Content rule version 2 moves every prompt seal.** The frame now sends content rule version 2 (rule 4 reworded: the
human-dignity opening only where a position cannot be argued without breaking rule 1 or 2), and the rule's text is part of
every sealed fingerprint. A register version for this code carries `judgeContractHash`
`f8e966470ce67683982138e1d70e3ea0ff4114ff0abbb430d22655d1749050a9` (was `810d611a72cbf486d7027ca444e2181541a60c4843c42ebaed549eb4577bf1ee`),
`composerContractHash` `eb2d7499e4c679864ca7e7ca36281aed7dad134e97e13484db94b600443480b2` (was `6fb174d4d75ad1d39bf8246f741a7ab0ee60fc2b6d117aa228de83cfca29324d`),
`conformanceContractHash` `785861cf6da2b33f160664767f4a202399f0162f7bcaba3f2e6fa39a543ba105` (was `02e01cbfebf1eeb96e61eb9a56cdbccb7ca1f8fae32186ef7a8c72ab9834c2bd`),
`mapContractHash` `97017d87ae2d3187185362a8fb095c95761d9dff6e9650811c4f73802c809c0b` (was `d46c0c12d8164c9b01db78ff64ab58515e8a2f98887d5a433c090b40dcd39b71`)
and `engineContractHash` `18292cc89b1821554c8b8b0db97428caf3391c8f5f9f7b4de8fe713470916348` (was
`c22db360c077865f4acc938055053434442898f1d5151e0490f09faa19f55528`; the same step also seals `ask.clarify.v4`, V4's path steps and the writers
that speak about the question, grouped panel scoring's three `judge.panel.path` contracts, `dig.brief.v1`, the dig brief's call
(`26b31e4e3c3def487ee8ecc3f5341fa1b70dcaeb1125acfdc3d1713f977fede0` before it), and last what a dig gives back: `path-rewrite.writer.v4`
and `path-rewrite.checker.v4`, the main-answer update's four `answer-update.*.v1` writers and its check `answer-update-check.v1`, `report.story.v3` and `report.story-check.v3`
(`ffbc4ae204f15c86f419fca1dc9539e2334dc3af55c3c0dff0e637356f251587` before them), then `dig.brief.v2`, the dig brief's call with the note
for a dig of one path for each candidate (`2d20aa5ad44d66091c745a2ea90cfcfa903dff97439221391452c5f8c0892d21` before it), then `path.outcome.v2`,
`path-rewrite.writer.v5` and `path-rewrite.climb-writer.v1`, the writers of a path's answer so far, of a dig's rewrite and of a climb's rewrite,
whose answer form now says the rules code holds their reply to (`37e0b364cbd5d18b9d54a03dba66fe943bc262b512a9527943683ec4660a39f1` before them). The older release refuses a version with these seals and this one refuses a version without them
(`REGISTER_PROMPT_CONTRACT_HASH_MISMATCH`, `MAP_CONTRACT_HASH_MISMATCH`, `ENGINE_CONTRACT_HASH_MISMATCH`), so the release publishes its own
register version as any release that moves a seal does; a debate started on the older version finishes on the older release.

There is no `debateShapePolicy` row: leave out `--debate-shape`, so the shape stays off. Any other added or
changed row: stop and ask.

**The order.** It was written for the local-mode preview. On the hosted preview (since 19 October 2026) follow "A
normal release on a hosted base" at the end of this guide instead. It is the same order, with three changes:
- the plan and the practice carry `--hosted-billing "$HB_ON" --checker deepseek --deepseek-enabled-on-gate yes`
  (step 3's plan without `--hosted-billing` is refused there: `HOSTED_BILLING_REQUIRED`);
- a cold copy of the database comes before the migrations;
- the runner is started by hand.

1. **Practice first, with `--register-next`** (`tools/preview-practice/README.md`). Without it the practice
   debate stops at `REGISTER_PROMPT_CONTRACT_HASH_MISMATCH`. Its progress line must name exactly the rows above.
2. **Apply migrations 0117 and 0118** (after the mail language's 0116 if the preview does not have it yet) with the
   release's database step (step 6 above, `apply-and-plan`, then the native operator once). Without 0117 every debate page fails: the page asks for the debate's map, and
   the table it reads does not exist yet.
3. **Publish the new version from this code, without `--debate-shape`**: the plan, the owner's review of the
   delta, then the publish, as "Publishing a new register version on the preview" below describes. The plan
   keeps the checker and rotation choices of version 12.
4. **Wait until no debate is queued or running.** A debate in flight was started under the old fingerprints;
   the runner finds its earlier attempts by them, so a debate crossing the switch would ask the AIs again and
   pay twice.
5. **Restart the API and the runner together** on the new version: `REGISTER_VERSION` moves in both `api.env`
   and `runner.env`, and the launch plans carry the new publication. Start the website with the API or after
   it, never before. Never restart the API alone on version 12: it does not check the fingerprints, so it
   would accept debates the runner cannot start.

Rollback: before step 2's migrations nothing has changed, and the old release starts again as it was. Once they are
applied, the old code refuses the database, so the only way back is the cold copy taken just before them (R17's way;
on the hosted preview, rbB in "A normal release on a hosted base"). A version published after them goes with it.
Switching the shape on later is a separate publication (`--debate-shape`), after these steps.

## Grouped panel scoring (the panelScoringPolicy row)

The panel scores a path debate's arguments one call per argument and grading model, unless the debate's settings version
carries `panelScoringPolicy` with mode `PER_PATH`: then each path's root with its first round (and each later round) is scored
by ONE call per grading model, each argument still scored on its own (`apps/runner/src/panel-path-batch.ts`; the three grouped
prompts are in the engine seal). A version without the row, or with `PER_ARGUMENT`, is the panel of one call per argument.

- **Switching it on at an upload:** in SB3 set `PANEL='per-path'`. The plan then carries `panelScoring: "PER_PATH"` and the
  proposal's delta shows one added row, `panelScoringPolicy` `{"kind":"PANEL_SCORING_POLICY","mode":"PER_PATH"}`. Later plans
  that leave `PANEL` empty keep that row as it is.
- **The way back, with no upload:** an SV1 settings change with `PANEL='per-argument'` (SV1 to SV4 as for any settings
  change): the delta shows the row changing to `PER_ARGUMENT`; debates admitted after the activation are scored per argument,
  and the ones already running finish as their own version says.
- **Switching it on later, with no upload:** the same SV1 settings change with `PANEL='per-path'`, once the release that
  carries the grouped prompts is live. An upload that leaves `PANEL` empty on a base without the row keeps one call per argument.
- `--panel-scoring` is taken by `native-plan --operation plan` only; `publish` carries the plan's choice. Any other word is
  refused (`ARGUMENTS_REFUSED` naming the flag).

## Publishing a new register version on the preview (publish kit v2)

**When.** Whenever the release's code builds a register different from the version the preview runs:
a changed value (e.g. dev b75e4c294: `composerContractHash` moved to the answer-writer prompt v2, and
`countryPolicy` closed Tennessee) or a new key (e.g. `outboundMailPolicy`, which must also be added
to `PREVIEW_SOURCE_ROW_KEYS_V2` in `deploy/preview-auth-dev/v1/publish-register-v2.ts`).

**What changed from v1.** The v1 composer (`publish-register.ts`, unchanged but for S04's questionCheckPolicy and the mail limit's outboundMailPolicy, which the API reads at start-up) could make only one
publication: 67 source rows on a 65-row base, adding four fixed keys. It refuses the live 68-row
version. Kit v2 (`publish-register-v2.ts`) composes from the version the preview runs now. The
proposal it prints lists every added or changed row with its old and new value in full. A base row
the source no longer builds is refused, except `staffAccessPolicy` and `internalAllowancePolicy`,
which are carried over unchanged. `plan` and `publish` refuse a base that is not the newest sealed
version. Nothing sealed is edited: each publication is a new version.

**Why the approval cannot drift from the review.** The release tool recomputes every hash in the
proposal from the values it shows, plus `deltaSha256`, before copying the approval into the publish
plan. At `publish`, the native operator rebuilds the snapshot from the database and the release.
It refuses unless the base, the snapshot hash and the delta hash all equal the approved ones. A
proposal file edited after review therefore fails in one of two places:
- in the tool, if its hashes no longer match what it shows;
- in the operator, if its hashes no longer match what the code builds.

**The sequence.** It runs in one root shell with the names from step 0 above. The release must
already be staged up to step 5. Define `nat` once. It is the exact native-operator call of step 7,
writing its one output line to the file you name:

```sh
NP=/etc/debateai-v3-preview/auth-dev-v1/native-plan.json
nat() { ( cd "$CAPI/dialectical-engine" && /bin/sh -c 'exec 5<&0; p=$1; shift; printf %s "$p" 5<&- | "$@" 3<&0 0<&5 5<&-' sh '{"peerUrl":"postgresql://postgres@localhost/debateai?host=/run/debateai-v3-preview/postgresql&port=5434"}' /usr/sbin/runuser -u postgres -- /usr/bin/env -i PATH=/opt/debateai-toolchain/node-v26.8.2-linux-x64/bin:/usr/local/bin:/usr/bin:/bin LANG=C.UTF-8 LC_ALL=C.UTF-8 TZ=UTC /opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node "$CAPI/dialectical-engine/deploy/preview-auth-dev/v1/native-operator.mjs" --credential-fd 3 < /dev/null > "$1" ); echo "exit $?"; }
put() { install -o root -g root -m 0644 "$1" "$NP.new" && mv "$NP.new" "$NP" && cmp "$1" "$NP"; }
cp -a "$NP" "$S/native-plan.before.json"
```

`nat` prints `exit N` and itself always returns 0. So an `&&` after it never stops on a refusal: read the
printed line. In a script, test it: `OUT=$(nat …); [ "$OUT" = "exit 0" ] || { …; exit 1; }`.

1. **Plan** (read-only; the services can stay up). The base is the live publication:

   ```sh
   rel native-plan --operation plan --from "$S/native-plan.before.json" --source-manifest "$ART/candidate-api-source.json" --out "$ART/native-plan-plan.json"
   put "$ART/native-plan-plan.json" && nat "$ART/register-proposal.json"
   put "$S/native-plan.before.json"   # at once: a restart's prestart accepts only a verify plan
   jq '{baseRegisterVersion,addedKeys,changedKeys,deltaSha256}' "$ART/register-proposal.json"
   ```

   **On the hosted preview** (since 19 October 2026) that `plan` line is refused (`HOSTED_BILLING_REQUIRED`). The
   plan must carry the owner's hosted inputs with billing on and the live checker. H6's billing-off JSON would switch
   billing off:

   ```sh
   HB_ON="$(jq -c '.billing="on"' /etc/debateai-v3-preview/hosted-billing-v1.json)"
   rel native-plan --operation plan --from "$S/native-plan.before.json" --source-manifest "$ART/candidate-api-source.json" --checker deepseek --deepseek-enabled-on-gate yes --hosted-billing "$HB_ON" --out "$ART/native-plan-plan.json"
   ```

   `publish`, `verify` and `apply-and-plan` carry the hosted inputs over from their `--from`, and refuse
   `--hosted-billing`. A whole release on the hosted preview is in "A normal release on a hosted base".

2. **The owner reviews the delta.** Read every entry, old value against new:

   ```sh
   jq -r '.delta[] | "\(.change) \(.rowKey) (\(.reason))\n  old: \(.oldValueJsonText)\n  new: \(.newValueJsonText)"' "$ART/register-proposal.json"
   ```

   For dev b75e4c294 on the live v9, expect exactly three changed rows:
   - `composerContractHash`: `d96e7cc9…c866` becomes `340e11a6…8b70`;
   - `countryPolicy`: gains `us_states.TN`;
   - `nodeRuntimeVersion`: its source reference only.

   Anything else means stop and ask. The owner's yes names the printed `deltaSha256`; keep it as
   `YES=<that hash>`. Re-running `plan` gives a new time, so a new hash, and needs a new yes.

3. **Downtime, then publish.** Choose a moment when no debate is writing its answer: run the
   `unfinished` count of `deploy/vps/README.md` §"Upgrading to the answer-writer prompt v2 release"
   and wait for 0, because the answer writer's fingerprint keys the runner's earlier writer
   attempts. Then stop the API and the UI, exactly as the release runbook's downtime step does:

   ```sh
   rel native-plan --operation publish --from "$ART/native-plan-plan.json" --proposal "$ART/register-proposal.json" --approved-delta-sha256 "$YES" --source-manifest "$ART/candidate-api-source.json" --out "$ART/native-plan-publish.json"
   ```

   It refuses with `PROPOSAL_NOT_APPROVED` unless the proposal's `deltaSha256` is `$YES`, and it
   prints the approval it wrote. Then:

   ```sh
   put "$ART/native-plan-publish.json" && nat "$ART/register-published.json"
   V=$(jq -r .publication.registerVersion "$ART/register-published.json"); echo "new REGISTER_VERSION=$V"
   ```

   Re-running `nat` with the same publish plan after a crash replays the same version. It never
   makes a second one. Never make a second publish plan for a run that may have committed: a fresh
   `publicationId` meets the version already written and refuses.

   **If `nat` refuses here**, nothing was written:
   - put the verify plan back with `put "$S/native-plan.before.json"`;
   - start the old release unchanged;
   - read the refusal line.
   `PREVIEW_REGISTER_BASE_NOT_CURRENT: …` means a version newer than the plan's base exists: plan
   again (step 1) from the verify plan that names the newest publication. Kit v3 from the release that
   carries Phase 2 on refuses instead with `PREVIEW_REGISTER_BASE_NOT_ACTIVE: …` when the base is not the
   active settings version: plan again from the verify plan that names the active version ("Changing
   debate settings without an upload", SV0).

4. **Verify the new publication and make launch plans that carry it**, for the API, the website
   and the runner. The runner reads the register too (its call limits among other rows), so it
   needs its own plan with the new publication. `OLDR` is the runner plan the lifecycle lock names
   (as `OLDA` and `OLDU` in step 7). If the lock has no runner yet, `jq` prints `null` and the
   next line uses the API plan instead, as step 7 explains for the first runner plan.

   ```sh
   rel native-plan --operation verify --from "$ART/native-plan-publish.json" --publication "$ART/register-published.json" --source-manifest "$ART/candidate-api-source.json" --out "$ART/native-plan-verify.json"
   put "$ART/native-plan-verify.json" && nat "$ART/native-first-verify.json"
   rel launch-plan --service api --from "$OLDA" --root "$CAPI" --source-manifest "$ART/candidate-api-source.json" --native-attestation "$ART/native-first-verify.json" --publication "$ART/register-published.json" --out "$ART/api-launch.json"
   rel launch-plan --service ui --from "$OLDU" --root "$CUI" --source-manifest "$ART/candidate-ui-source.json" --ui-build "$ART/candidate-ui-build.json" --native-attestation "$ART/native-first-verify.json" --publication "$ART/register-published.json" --out "$ART/ui-launch.json"
   OLDR=$(jq -r .services.runner.basePlan.path /etc/debateai-v3-preview/lifecycle/release-lock.json); echo "$OLDR"
   if [ "$OLDR" = null ]; then OLDR=$OLDA; fi
   rel launch-plan --service runner --from "$OLDR" --root "$CRUN" --source-manifest "$ART/candidate-runner-source.json" --native-attestation "$ART/native-first-verify.json" --publication "$ART/register-published.json" --out "$ART/runner-launch.json"
   ```

> **From the release that carries Phase 2 on (side-by-side spec §13), steps 5 and 6 are not how a settings change
> reaches the preview.** A change of debate settings only (models, thinking levels, lengths, shape, per-debate
> budgets) is published and then ACTIVATED, with no `sed`, no re-pin and no restart: "Changing debate settings without
> an upload (settings activation)" below. An upload's own site version is set through Plan D's per-release env files
> (`release-env.mjs derive` writes `REGISTER_VERSION` and `RELEASE_KEY` into `<service>-<label>.env`, SB5), never by
> editing a live file. Kit v3 then composes from the active version, not the newest one.

5. **Point both environment files at the new version.** In `api.env` and in the runner's
   `runner.env` (`deploy/preview-auth-dev/v1/README.md` "runner.env recipe"), replace the
   `REGISTER_VERSION=` line with `$V`. Each launcher refuses to start unless that line equals
   its plan's publication. The edit does not print the files:

   ```sh
   sed -i "s/^REGISTER_VERSION=.*/REGISTER_VERSION=$V/" /etc/debateai-v3-preview/auth-dev-v1/api.env
   grep -c "^REGISTER_VERSION=$V\$" /etc/debateai-v3-preview/auth-dev-v1/api.env   # must print 1
   sed -i "s/^REGISTER_VERSION=.*/REGISTER_VERSION=$V/" /etc/debateai-v3-preview/auth-dev-v1/runner.env
   grep -c "^REGISTER_VERSION=$V\$" /etc/debateai-v3-preview/auth-dev-v1/runner.env   # must print 1
   ```

6. **Pin all three, then restart the API, the website, then the runner.** This follows
   `deploy/preview-lifecycle/v1/README.md` §"Pinning a NEW release", with the runner added: pin
   the three plans first, then regenerate the three release drop-ins from the finished lock,
   `daemon-reload`, and restart in that order. Each start's prestart re-verifies natively against
   the verify plan of step 4. The API and the runner each refuse to start if `REGISTER_VERSION`
   differs from their pinned publication. The `&&` chain stops at the first refusal, and it sets
   `PINNED=yes` only after every pin, drop-in and restart in it succeeded. The runner block below
   restarts the runner only when `PINNED` is `yes`. So no service restarts on a half-pinned lock:
   not the API, not the website, not the runner.

   ```sh
   PINNED=no
   L=/opt/debateai-v3-preview/operator/lifecycle-v1/dialectical-engine/deploy/preview-lifecycle/v1
   N=/opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node
   $N $L/prestart.mjs pin --from "$ART/api-launch.json" \
     && $N $L/prestart.mjs pin --from "$ART/ui-launch.json" \
     && $N $L/prestart.mjs pin --from "$ART/runner-launch.json" \
     && $N $L/prestart.mjs dropin --service api > /etc/systemd/system/debateai-preview-api.service.d/zzzzzzzzzz-lifecycle-release.conf \
     && $N $L/prestart.mjs dropin --service ui > /etc/systemd/system/debateai-preview-ui.service.d/zzzzzzzzzz-lifecycle-release.conf \
     && $N $L/prestart.mjs dropin --service runner > /etc/systemd/system/debateai-preview-runner.service.d/zzzzzzzzzz-lifecycle-release.conf \
     && systemctl daemon-reload \
     && systemctl restart debateai-preview-api \
     && systemctl restart debateai-preview-ui \
     && PINNED=yes \
     && echo "pinned; API and website restarted"
   ```

   Each `pin` prints one `PREVIEW_LIFECYCLE_RELEASE_PINNED` line naming the new register version.

   **Then the runner, only when every pin succeeded and no debate is running.** Paste the next
   lines in the same root shell, after the block above printed `pinned; API and website
   restarted`. If that block stopped early, `PINNED` is still `no` and the runner is left exactly
   as it was: step 5 already pointed `runner.env` at the new version, and a runner restarted
   without its new pin would refuse to start and stay down. Restarting the runner in the middle of a
   debate cuts that debate off; another copy may later pick it up again and pay for calls twice. So
   the next lines first count the debates the runner is working on right now (`CLAIMED`), and
   restart the runner only when that count is 0. If they print a number above 0, nothing is
   restarted: wait a few minutes and paste the same lines again. If the number stays above 0 for
   more than 30 minutes, stop and ask. The runner is never restarted automatically.

   The release runbook's downtime, which step 3 follows, stops the runner too, so here it is usually not running. A runner from
   before #177 even shows `failed` after that planned stop. These lines therefore restart a running runner, and
   start a stopped (`inactive` or `failed`) one. They used `try-restart` until 21 October 2026, and that left a
   stopped runner down. If the runner was stopped on purpose before this release, for another reason, do not
   paste them: its next start by hand uses the new version.

   ```sh
   ( set -euo pipefail
     [ "${PINNED:-}" = yes ] || { echo "RUNNER_NOT_DONE: the pin block above did not finish (PINNED is not yes)"; exit 1; }
     RUNNING=$(runuser -u postgres -- /usr/lib/postgresql/18/bin/psql --host=/run/debateai-v3-preview/postgresql --port=5434 -d debateai -XAtc "SELECT count(*) FROM core.work_item WHERE state = 'CLAIMED'"); echo "debates running now: $RUNNING"
     [ "$RUNNING" = 0 ] || { echo "RUNNER_NOT_DONE: a debate is running; wait and paste these lines again"; exit 1; }
     RS=$(systemctl is-active debateai-preview-runner || true); echo "runner before: $RS"
     case "$RS" in
       active) systemctl restart debateai-preview-runner ;;
       inactive|failed) systemctl start debateai-preview-runner ;;
       *) echo "RUNNER_NOT_DONE: the runner is $RS: look first"; exit 1 ;;
     esac
     sleep 20
     [ "$(systemctl is-active debateai-preview-runner || true)" = active ] || { echo "RUNNER_NOT_DONE: the runner is not active after its start: read its journal"; exit 1; }
     echo "runner started on the new version" )
   ```

**Publishing the call-concurrency row.** The register row `callConcurrencyPolicy` says how many AI
calls a debate may run at the same time (spec 2026-10-12, parallel calls; values and bounds in
`deploy/vps/register/README.md`, "The call-concurrency setting").

**Step 0, before anything else: redeploy BOTH spending gates.** With many calls on their way at
once, the old gate code counts one short network blip as many failures, and five of them halt the
gate (`provider_unreachable`). The new gate code counts calls that were on their way together once.
So, first, redeploy the DeepInfra gate and the Anthropic gate exactly as
`deploy/preview-gate/v3/README.md` §"Redeploy (2026-10-12): calls on their way together count once"
says (stop, install the gate files from this release, write the GO again, restart the gate's
service, `activate` with the owner's yes). The gate file in this release already holds the
thinking-levels gate changes from dev (#149): one redeploy covers both, and it is needed even if the
thinking-levels redeploy was done before, because the file's hash changed again. Then check both
gates against THIS release's gate files (in the candidate API folder `$CAPI` named in step 0 of
the operator sequence; the gate README installs the same two files from the same place). An old
gate file with its old GO would agree with each other, so each gate's two installed files and the
two hashes in its GO must all equal this release's files. GATES2 below checks this; run it as a
script (`set -euo pipefail` first, then the upload's names file, whose `$CAPI` is the candidate API
folder; `deploy/preview-auth-dev/v1/MAIN-SITE.md`, "How to run a server step"). Each gate's line must
say `gate code this release; state active`, and the last line `GATES2_DONE`:

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# GATES2: the DeepInfra and the Anthropic gates run this release's gate code (their two files, and the two hashes in each GO) and are active. Read-only.
NEW=$CAPI/dialectical-engine/packages/providers/ops
[ -f "$NEW/preview_budget_authority.py" ] && [ -f "$NEW/preview_budget_helper.py" ] || { echo "GATES2_NOT_DONE: this release's gate files are not in $NEW"; exit 1; }
NB=$(sha256sum "$NEW/preview_budget_authority.py" | cut -d' ' -f1); NH=$(sha256sum "$NEW/preview_budget_helper.py" | cut -d' ' -f1)
dg() { { sha256sum "$1" 2>/dev/null || true; } | cut -d' ' -f1; }
gv() { jq -r "$1 // empty" "$2" 2>/dev/null || true; }
NOT=''
for G in deepinfra:deepinfra-budget-v3:provider-deepinfra-authority-v3:provider-deepinfra-go-v3 anthropic:anthropic-budget-v1:provider-anthropic-authority-v1:provider-anthropic-go-v1; do
  IFS=: read -r NAME FOLDER STATE GOFILE <<<"$G"
  F=/opt/debateai-v3-preview/operator/$FOLDER; GO=/etc/debateai-v3-preview/$GOFILE.json
  if [ "$(dg "$F/preview_budget_authority.py")" = "$NB" ] && [ "$(dg "$F/preview_budget_helper.py")" = "$NH" ] && [ "$(gv .bridge_sha256 "$GO")" = "$NB" ] && [ "$(gv .helper_sha256 "$GO")" = "$NH" ]; then CODE='this release'; else CODE='NOT this release'; fi
  ST=$( { /usr/bin/python3 -I "$F/preview_budget_authority.py" status --private "/var/lib/debateai-v3-preview/$STATE" 2>/dev/null || true; } | jq -r '.state // empty' 2>/dev/null || true)
  echo "$NAME: gate code $CODE; state ${ST:-unread}"
  [ "$CODE" = 'this release' ] && [ "$ST" = active ] || NOT="$NOT $NAME"
done
[ -z "$NOT" ] || { echo "GATES2_NOT_DONE: not on this release's gate code, or not active:$NOT"; exit 1; }
echo GATES2_DONE
exit 0
```

Anything else means stop: do not publish the row until both gates run the new code.

Since R22 the gate code holds no money caps: every gate reads them from the root-only caps file
`/etc/debateai-v3-preview/provider-budget-caps-v1.json` (`deploy/preview-gate/v3/README.md`, "Money: DeepInfra's share of the
team total"), so that file must be on the server BEFORE any gate restarts on the R22 files. Old gate code ignores it, so
writing it first is safe. Without it the restarted gates refuse (`ROOT_CAPS_REQUIRED`) and every call stops.

Then add one option to step 1's `plan` command and follow the same steps 1 to 6: the plan carries the policy, the owner
sees `callConcurrencyPolicy` in the delta (`added` the first time, `changed` for a new value),
`publish` copies it from the plan. The runner is the only reader of this row, so do not skip
the runner's lines: step 4 makes its launch plan with the new publication, step 5 points
`runner.env` at the new version, and step 6 pins it and restarts it after the API and the
website. Until the runner restarts on the new version, it keeps the old limits. Give the
three values without the row kind, in single quotes, with no line break. The owner's start values:

```sh
rel native-plan --operation plan --from "$S/native-plan.before.json" --source-manifest "$ART/candidate-api-source.json" --call-concurrency '{"perDebate":12,"perModelPerDebate":3,"perModelPerRunner":{"default":50,"deepinfra":150,"anthropic":50}}' --out "$ART/native-plan-plan.json"
```

The tool refuses (`ARGUMENTS_REFUSED` naming `--call-concurrency`, nothing written) text that is
not one JSON object, a missing or extra key, a number outside its bounds or not whole, a vendor
name that is not lower case, runner limits without `default`, and the option on any operation but
`plan`. To turn parallel calls off later, publish again the same way with
`--call-concurrency '{"perDebate":1,"perModelPerDebate":1,"perModelPerRunner":{"default":1000}}'`.
A plan without the option keeps the current value: once a version holds the row, the kit copies it
unchanged from the version the plan is based on, and the delta does not list it. So a publication
made for another reason never needs the option, and never changes the setting.

**Rolling back.** This holds only for a release that applied no migration. Once a release's
`apply-and-plan` ran, the old code refuses the database, and the way back is the cold copy taken
before it ("A normal release on a hosted base", rbB). Without a migration: re-install the archived
`$S/native-plan.before.json`, set `REGISTER_VERSION` back to the old version, and re-pin the old
launch plans (re-pinning rewrites `pinnedAt`, so compare the lock with its copy without those
times). On the hosted base use rbB instead: after this lighter way back a published version sits above the live
one, so the next release's A0 refuses until the owner decides how to go on. The new version stays sealed, unused. Later
publications must then be based on that newest version, not on the one running after the
rollback, because `plan` and `publish` refuse a base with a newer version above it. So run the next
`plan` with `--from` set to the kept `$ART/native-plan-verify.json` of step 4, which names it. The
proposal's delta is then measured against that unused version, not against the running one: the
owner reviews it knowing that. A
fallback release built before kit v2 cannot verify on a base above 65 rows. Roll back to it only
together with its own old native plan.

**What only the server proves:**
- the operator run itself: peer identity, `refusePendingForwardSteps`, the real `publishGeneral`
  receipt and `verifyNativeState`;
- that the API boots on the new version;
- that the answer writer then records under `340e11a6…`.

The unit tests (`preview-register-publish-v2`, `preview-release-artifacts`) and the PostgreSQL 18
integration test (`tests/integration/preview-register-publish-v2.test.ts`: add keys, change a value,
replay, stale base, wrong delta) are source evidence only.

## Hosted preview with NETOPIA sandbox billing (owner rulings 2026-10-13)

**In plain words.** The preview runs in local mode today, and billing exists only in hosted mode. This
section switches the preview to hosted mode so the owner can test the paid plans on it: payments go to
NETOPIA's sandbox (test cards, no real money), invoices to a Quaderno sandbox account, and SmartBill
stays a dummy address that never resolves (`https://smartbill.invalid`; SmartBill has no sandbox, so a
Romanian purchase fails harmlessly and issues nothing). The spending gates, the team, the website and
the debates stay as they are. It is two register publications: first hosted with billing off and
NETOPIA's settings in place (the provider-only mode: only NETOPIA's notify route is served), then
billing on. The repository side (the tools and these steps) is ready; every step below runs on the
server, by the owner or whoever runs it. No tool and no agent reads a key: the owner types or copies
each key file. The owner approved documenting these steps here.

**Done once, on 19 October 2026.** The preview was switched on release R18 (`438b4fd91`, no new code):
register 15 is hosted with billing off, and register 16 has billing on. That first run corrected the
steps below where the server differed from what they said:
- the real Caddy file and how it is reloaded (H1, H4, rollback);
- Postfix's size limit (H1);
- a folder for this switch's outputs, when the release's own folder is already full (H1);
- a runner that reports `failed` after a planned stop (H6, rollback);
- the runner's prepare-only check, which cannot pass at that point (H6);
- one guard that did not stop its block (H6);
- the database login of H0.

A later switch can follow the steps as they now stand. A release after the switch follows "A normal release on a
hosted base" at the end of this guide.

What the repository adds for it (each in `deploy/preview-auth-dev/v1/README.md`):
- publish kit v3 (`publish-register-v3.ts`), chosen by `native-plan --hosted-billing '<JSON>'`;
- the environment rules for hosted mode (`environment.mjs`): sandbox-only billing values at fixed
  paths, the moved billing clock refused, the optional billing notice spool at one fixed folder (H9);
- the egress proxy (`egress-proxy.mjs`, unit template `debateai-preview-egress.service`): the API keeps
  its Internet denial and reaches only NETOPIA's and Quaderno's sandboxes, by host name;
- the templated-mail family in `mail-handoff.mjs`: billing and legal emails to the allow-listed
  recipients only.

**What hosted mode changes for the team.** Read these before the owner's yes.
- Every debate, the owner's included, counts against the owner's two site ceilings below, and, once
  billing is on, against the person's plan: an account without a paid plan runs on Free's month. Team
  debates are paid with sandbox plans bought with NETOPIA's test cards; team funding (the internal
  allowance) stays off at this step. It is off unless the owner's numbers file carries `teamFunding`, and
  MAIN-SITE.md 5.7b switches it on, later, at an upload.
- The country gate is on (register 12 already carries `countryPolicy`): sign-up and payment follow the
  visitor's address, and Tor and unknown addresses are refused.
- Every existing account sees the Terms and Privacy accept screen once, the next time it opens a
  signed-in page.
- Sign-up refuses the special-use email endings (`.test`, `.example`, `.invalid`, `.localhost`).
- Billing emails, and the owner's reports, go only to the addresses allowed in
  `/etc/debateai-v3-preview/auth-dev-v1/mail-recipient.json` while the mail plan is v1 or v2 `allow-list`
  (with v2 `open`, each goes to its own address: `deploy/preview-auth-dev/v1/MAIN-SITE.md` part 4). Buy only
  from accounts on those addresses, and give the owner-report file one of them.
- Moving the billing clock (`BILLING_STAGE_CLOCK_OFFSET_DAYS`) stays refused (the owner is still
  deciding), so a renewal cannot be tested on this host yet.

**Since R22, two more inputs, always required, and a new file on the server.** `billingPlans` and `abuseLimits` hold real
limits, so the code's rows are made up and a plan without them is refused (`PREVIEW_NATIVE_PLAN_REFUSED`). A hosted plan with
billing on and a credit of the code's made-up row refuses too (`hosted-billing-plans-made-up`).

**The owner's inputs.** Decide them before step H6. Amounts are micro-dollars: $1 is `1000000`. Since R22 they live only in a
root-owned file on the server, `/etc/debateai-v3-preview/hosted-billing-v1.json` (mode `0600`), never in this repository. It is
the JSON object the table below describes, with `billing` set to anything: the steps set it. Every `HB` line below reads it.
On the template layout an upload publishes a number from this file only where SB3's `NEWNUM` names it ("The site's
numbers" under SB3 of "Side-by-side release (from T+1)"); every other number stays the live version's.

| Input | Where it goes | Its value |
|---|---|---|
| Ceiling per debate | `perRunCeilingMicros` in `--hosted-billing` | your value, in the private file below |
| Ceiling per day, for the whole site | `dailyCeilingMicros` in `--hosted-billing` | your value, in the private file below |
| The room read's budget (`GET /v1/asks/room`) | `askRoomReads` in `--hosted-billing` | your value, in the private file below |
| The plans, with their real limits | `billingPlans` in `--hosted-billing` | the whole `billingPlans` value; see `deploy/vps/register/hosted-register.example.json` for its shape (the example's limits are made up) |
| The abuse limits | `abuseLimits` in `--hosted-billing` | the whole `abuseLimits` value; same shape as that example |
| NETOPIA sandbox POS signature, API key, public key | step H6, step H5 | from NETOPIA's sandbox admin |
| Quaderno sandbox account (its label) and API key | steps H3 and H7, step H5 | the label in `https://<label>.sandbox-quadernoapp.com/api` |
| SmartBill series | step H7 | `DBAI` (the dummy never receives it) |
| The owner-report address | step H5 | one of the allow-listed addresses |

The kit refuses a debate ceiling above the day's and, as a typing guard only, above $50 per debate or
$200 per day (`ARGUMENTS_REFUSED` naming `--hosted-billing`). The day must also hold one full debate
plus its story, and the plan refuses a smaller day
(`STORY_DAILY_CEILING_INSUFFICIENT`, from the API's own boot rule).

### H0. Server work this section only names

- **The API's database login.** `debateai_prod_api_runtime` must be a member of
  `debateai_billing_runtime` (migration 0093); measured missing on 2026-10-13. The production principal
  provisioner (`pnpm db:provision-principals`) cannot run on the preview as it is built. It needs a
  `debateai_prod_migrator` session with a bounded password and 19 database addresses in TLS form,
  while the preview reaches the database as the `postgres` peer only. It would also rotate every
  managed password. What was done instead, on 2026-10-14 with the owner's yes, is one grant as
  `postgres`, which changes no password:

  ```sh
  runuser -u postgres -- /usr/lib/postgresql/18/bin/psql --host=/run/debateai-v3-preview/postgresql --port=5434 -d debateai -XAtc "GRANT debateai_billing_runtime TO debateai_prod_api_runtime WITH ADMIN FALSE, INHERIT TRUE, SET TRUE"
  ```

  Then this prints `t` (it did on 2026-10-14 and 2026-10-19):

  ```sh
  runuser -u postgres -- /usr/lib/postgresql/18/bin/psql --host=/run/debateai-v3-preview/postgresql --port=5434 -d debateai -XAtc "SELECT pg_has_role('debateai_prod_api_runtime','debateai_billing_runtime','MEMBER')"
  ```

- **The billing tables** exist (migrations up to 0114, measured 2026-10-13). A release that adds a
  migration still needs its `apply-and-plan` first, as always.

### H1. Names and copies, in the release's root shell

H0 must be finished first, and the copies below must hold the current passwords (after any later
rotation, take them again). Use the root shell of step 0 (`LABEL`, `ART`, `CAPI`, `CUI`, `CRUN`, `rel`)
and the publish sequence's names (`NP`, `nat`, `put`).

The switch needs no new release. On 19 October 2026 it ran on the release the preview already ran
(R18): set `LABEL` to the running release's label (the lock's `api` plan path names it). Then give this
switch its own root-only archive folder `S`, so no older release's `native-plan.before.json` is
overwritten. H6's outputs go into their own folder `ART1`, as H7's go into `ART2`. A release that is
already running has its own `native-plan-plan.json`, `register-proposal.json` and `*-launch.json` in
`$ART`. The tool never overwrites a file, and the launch plans' names are fixed. `$ART` itself is kept
only for the source manifests and the UI build.

```sh
jq -r .services.api.basePlan.path /etc/debateai-v3-preview/lifecycle/release-lock.json   # names the running release's $ART
S=/root/preview-archive/hosted-$(date -u +%Y%m%dT%H%M%SZ); ( set -euo pipefail; [ ! -e "$S" ]; install -d -o root -g root -m 0700 "$S"; echo "archive $S" )
ART1="$ART-hosted-off"; ( set -euo pipefail; [ ! -e "$ART1" ]; install -d -o root -g root -m 0755 "$ART1"; echo "created $ART1" )
```

Then:

```sh
E=/etc/debateai-v3-preview/auth-dev-v1
B=/etc/debateai-v3-preview/billing
N=/opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node
L=/opt/debateai-v3-preview/operator/lifecycle-v1/dialectical-engine/deploy/preview-lifecycle/v1
AU=$(systemctl show -p User --value debateai-preview-api); AGRP=$(id -gn "$AU"); echo "the API runs as: $AU ($AGRP)"
```

`$AU` must be a named account, never empty and never `root`: stop otherwise.

**The preview's Caddy file is not `/etc/caddy/Caddyfile`.** That file is Caddy's unused stock example.
The unit's drop-in `/etc/systemd/system/caddy.service.d/20-protected-preview.conf` starts Caddy with
`/etc/debateai-v3-preview/public/Caddyfile` and reads `/etc/debateai-v3-preview/public/caddy.env` (the
basic-auth user and its bcrypt hash). Its global block says `admin off` and the drop-in empties
`ExecReload`, so Caddy cannot be reloaded, only restarted. Check this before H4:

```sh
systemctl cat caddy | grep -E '^(ExecStart|ExecReload|EnvironmentFile)='   # names /etc/debateai-v3-preview/public/Caddyfile and an empty ExecReload=
C=/etc/debateai-v3-preview/public/Caddyfile
```

Keep the state the rollback returns to (every file must be new, so a second run never overwrites one):

```sh
( set -euo pipefail
  for F in native-plan.before-hosted.json api.env.before-hosted runner.env.before-hosted release-lock.before-hosted.json Caddyfile.before-hosted postfix-main.cf.before-hosted; do [ ! -e "$S/$F" ]; done
  cp -a "$NP" "$S/native-plan.before-hosted.json"
  cp -a "$E/api.env" "$S/api.env.before-hosted"
  cp -a "$E/runner.env" "$S/runner.env.before-hosted"
  cp -a /etc/debateai-v3-preview/lifecycle/release-lock.json "$S/release-lock.before-hosted.json"
  cp -a "$C" "$S/Caddyfile.before-hosted"
  cp -a /etc/postfix/main.cf "$S/postfix-main.cf.before-hosted"
  echo "rollback state kept" )
```

Read-only checks (names and counts only, never a value):

```sh
grep -cE '^INTERNAL_ALLOWANCE_[A-Z_]+=' "$E/api.env"   # must print 0
grep -cE '^(GEOIP_COUNTRY_DB_PATH|TOR_EXIT_LIST_PATH|NETOPIA_[A-Z_]+|QUADERNO_[A-Z_]+|SMARTBILL_[A-Z_]+|OWNER_REPORT_EMAIL_PATH|BILLING_STAGE_CLOCK_OFFSET_DAYS)=' "$E/api.env"   # must print 0
grep -c '^TURNSTILE_SOCKET_PATH=/run/debateai-preview-turnstile/siteverify.sock$' "$E/api.env"   # must print 1
grep -c '^DEBATEAI_DEPLOYMENT_MODE=local$' "$E/api.env" "$E/runner.env"   # 1 for each file
systemctl show -p IPAddressAllow -p IPAddressDeny -p RestrictAddressFamilies -p ProtectSystem -p InaccessiblePaths debateai-preview-api
postconf -h message_size_limit   # 0 (no limit) or at least 12582912
```

The first must be 0: team funding stays off through this switch to hosted mode (it goes on only later, at an
upload, MAIN-SITE.md 5.7b, and never before the staff screens are on). (Since side-by-side §9 an API whose
staff settings differ from the database's funding selection still starts, with one
`api.funding.selection_differs` line in its journal.) The last line must show the API's Internet denial with loopback allowed (`IPAddressDeny`
`0.0.0.0/0 ::/0`, `IPAddressAllow` loopback), `AF_INET` among the families, and no
`InaccessiblePaths` entry covering `/var/lib/debateai-geoip` or `/etc/debateai-v3-preview/billing`.
The Postfix limit matters because a billing email may carry the Terms PDF: the hand-off admits up to
12 MiB, and Postfix's default (10240000 bytes) would bounce a message near the API's 8 MiB attachment
limit. The preview had that default on 19 October 2026. Raise it (a reload, no downtime; the copy of
`main.cf` above is the way back):

```sh
( set -euo pipefail
  CUR=$(postconf -h message_size_limit)
  if [ "$CUR" != 0 ] && [ "$CUR" -lt 12582912 ]; then postconf -e message_size_limit=12582912; systemctl reload postfix; fi
  NOW=$(postconf -h message_size_limit); [ "$NOW" = 0 ] || [ "$NOW" -ge 12582912 ]
  echo "postfix limit: $NOW" )
```

Anything else: stop and ask.

### H2. Country files

A hosted API opens DB-IP's country file and the Tor exit list at start. The hosted kit's refresh
writes them into `/var/lib/debateai-geoip` as its own user; on the preview it runs a root-owned copy
of the kit's script (`deploy/vps/README.md` §5 "Country data" says what each line means). If
`debateai-geoip-refresh.service` already exists on this server, stop and ask.

```sh
( set -euo pipefail
  K="$CAPI/dialectical-engine/deploy/vps"; G=/opt/debateai-v3-preview/operator/geoip-v1
  [ ! -e /etc/systemd/system/debateai-geoip-refresh.service ]
  getent passwd debateai-geoip >/dev/null || adduser --system --group --no-create-home --home /nonexistent debateai-geoip
  install -d -o root -g root -m 0755 "$G"
  install -o root -g root -m 0755 "$K/geoip-refresh.sh" "$G/geoip-refresh.sh"
  install -o root -g root -m 0644 "$K/systemd/debateai-geoip-refresh.service" "$K/systemd/debateai-geoip-refresh.timer" /etc/systemd/system/
  install -d -o root -g root -m 0755 /etc/systemd/system/debateai-geoip-refresh.service.d
  printf '[Service]\nExecStart=\nExecStart=%s/geoip-refresh.sh\n' "$G" > /etc/systemd/system/debateai-geoip-refresh.service.d/10-preview-path.conf
  systemctl daemon-reload
  systemctl start debateai-geoip-refresh.service
  systemctl enable --now debateai-geoip-refresh.timer
  echo "country data refresh installed" )
journalctl -u debateai-geoip-refresh.service -n 20 --no-pager | grep -E 'GEOIP_REFRESH_(OK|SKIPPED|REFUSED)'
ls -l /var/lib/debateai-geoip/
```

Expect `GEOIP_REFRESH_OK country-db` and `GEOIP_REFRESH_OK tor-list`, and both files 0644. Never
create either file by hand (the kit's section says why). After a release that changes
`geoip-refresh.sh`, install the new copy the same way.

### H3. The egress proxy

The API keeps `IPAddressDeny=any`. In hosted mode its launcher sends every https call through the
loopback proxy `127.0.0.1:3180`, which lets through only NETOPIA's two sandbox hosts and the owner's one
Quaderno sandbox account (`deploy/preview-auth-dev/v1/README.md` "Hosted egress"). systemd cannot allow a
host name, and these services change addresses, so the proxy decides by name and refuses any inside
address a name resolves to. It admits one Quaderno sandbox account only, the owner's: `QACCOUNT` is
its label, the part before `.sandbox-quadernoapp.com` in the account's API address (step H7 writes the
same account into `api.env`; keep `QACCOUNT` set in this shell). Install the one file, the unit and the
API's ordering drop-in:

```sh
read -r -p 'Quaderno sandbox account label: ' QACCOUNT
( set -euo pipefail
  SRC="$CAPI/dialectical-engine/deploy/preview-auth-dev/v1"; EG=/opt/debateai-v3-preview/operator/egress-v1
  ss -ltnH 'sport = :3180' | grep -q . && { echo "port 3180 is taken: stop"; exit 1; }
  install -d -o root -g root -m 0755 "$EG"
  install -o root -g root -m 0644 "$SRC/egress-proxy.mjs" "$EG/egress-proxy.mjs" && cmp "$SRC/egress-proxy.mjs" "$EG/egress-proxy.mjs"
  printf '%s\n' "$QACCOUNT" | grep -qxE '[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?'
  sed "s/@QUADERNO_ACCOUNT@/$QACCOUNT/" "$SRC/debateai-preview-egress.service" > /etc/systemd/system/debateai-preview-egress.service
  chmod 0644 /etc/systemd/system/debateai-preview-egress.service
  grep -q -- "--quaderno-account $QACCOUNT\$" /etc/systemd/system/debateai-preview-egress.service
  install -d -o root -g root -m 0755 /etc/systemd/system/debateai-preview-api.service.d
  printf '[Unit]\nWants=debateai-preview-egress.service\nAfter=debateai-preview-egress.service\n' > /etc/systemd/system/debateai-preview-api.service.d/60-hosted-egress.conf
  systemctl daemon-reload
  systemctl enable --now debateai-preview-egress.service
  systemctl is-active debateai-preview-egress.service
  echo "egress proxy installed" )
ss -ltnH 'sport = :3180'   # one line: 127.0.0.1:3180
```

Prove it from inside the same Internet denial the API has, as the API's user (one call to NETOPIA's
sandbox address, which charges nothing, and one to a host the proxy must refuse):

```sh
systemd-run --pipe --wait --collect --uid="$AU" --gid="$AGRP" -p IPAddressDeny=any -p IPAddressAllow=localhost "$N" -e "require('http').setGlobalProxyFromEnv({HTTPS_PROXY:'http://127.0.0.1:3180',NO_PROXY:'localhost,127.0.0.1,[::1]'});fetch('https://secure-sandbox.netopia-payments.com/',{signal:AbortSignal.timeout(15000)}).then(r=>console.log('netopia answered',r.status),()=>console.log('netopia FAILED')).then(()=>fetch('https://example.com/',{signal:AbortSignal.timeout(15000)})).then(r=>console.log('example answered: WRONG',r.status),()=>console.log('example refused: right'))"
journalctl -u debateai-preview-egress.service -n 5 --no-pager
```

Expect `netopia answered` (any HTTP status) and `example refused: right`, and in the proxy's journal
one `OPENED` line for `secure-sandbox.netopia-payments.com` and one `HOST_REFUSED` line for
`example.com`. Any other result: stop.

If an update of `egress-proxy.mjs` comes with a release, install it the same way and
`systemctl restart debateai-preview-egress.service`. Known gap: every loopback process can reach the
proxy (the runner too); the host list confines it to NETOPIA's sandbox and the one Quaderno sandbox
account.

### H4. Caddy: NETOPIA's notify message past the basic-auth gate

NETOPIA posts each payment message to `https://v3-preview.dezbatere.ro/api/v1/billing/netopia/notify`
(the website's `/api` proxy in front of the API's route). NETOPIA has no basic-auth password, so that
one POST must pass the gate; everything else stays behind it.

The preview's site block in `$C` (H1) is one `route` block, and Caddy runs its lines in order:
1. the wrong-host refusal;
2. the origin check;
3. `basic_auth`;
4. the headers;
5. the body limit;
6. `reverse_proxy`.

Add the notify matcher and its `handle` right after the line `respond @wrongHost "NOT_FOUND" 404`,
before the origin check and `basic_auth`. Its `reverse_proxy` is a copy of the site's own block, with
the same upstream and `header_up` lines (a missing edge line makes the website refuse the hop), plus the
site's 1 MB body limit. This is what was added on 19 October 2026:

```caddyfile
        @netopia_notify {
            method POST
            path /api/v1/billing/netopia/notify
        }
        handle @netopia_notify {
            request_body {
                max_size 1MB
            }
            reverse_proxy 127.0.0.1:3100 {
                header_up Host v3-preview.dezbatere.ro
                header_up X-Forwarded-For {remote_host}
                header_up X-Forwarded-Proto https
                header_up X-Debateai-Edge-Secret {file./etc/debateai-v3-preview/ui-edge.caddy.secret}
                header_up -Authorization
            }
        }
```

`reverse_proxy` ends the request, so nothing after this `handle` runs for that one POST. Every other
request goes on to the origin check and `basic_auth` exactly as before. The block sits before the
origin check, which guards browsers. A message from server to server normally carries no `Origin`
header, but if NETOPIA's ever does, payments must not start being refused. The message itself is
checked by the API (NETOPIA's signature), not by the gate.

Make the new file as a copy with the block inserted. The inserter refuses a file without that anchor
line, or one that already has the block. It prints only the added lines:

```sh
( set -euo pipefail; [ ! -e "$S/Caddyfile.hosted" ]
/usr/bin/python3 -I - "$C" "$S/Caddyfile.hosted" <<'PY'
import sys
src, dst = sys.argv[1], sys.argv[2]
text = open(src, encoding="utf-8").read()
anchor = '        respond @wrongHost "NOT_FOUND" 404\n'
if text.count(anchor) != 1 or '@netopia_notify' in text:
    sys.exit("anchor not found exactly once, or already edited: stop")
block = """        @netopia_notify {
            method POST
            path /api/v1/billing/netopia/notify
        }
        handle @netopia_notify {
            request_body {
                max_size 1MB
            }
            reverse_proxy 127.0.0.1:3100 {
                header_up Host v3-preview.dezbatere.ro
                header_up X-Forwarded-For {remote_host}
                header_up X-Forwarded-Proto https
                header_up X-Debateai-Edge-Secret {file./etc/debateai-v3-preview/ui-edge.caddy.secret}
                header_up -Authorization
            }
        }
"""
open(dst, "w", encoding="utf-8").write(text.replace(anchor, anchor + block))
PY
chmod 0644 "$S/Caddyfile.hosted"
diff "$C" "$S/Caddyfile.hosted" | grep '^[<>]' || true )
grep -A 6 '^        reverse_proxy' "$C"   # the live block: its upstream and header_up lines must equal the inserted ones
```

Expect 16 lines starting with `>` and none with `<`. If the live `reverse_proxy` block differs from
the inserted one, stop and edit the copy by hand so the two match.

Check the copy before it goes live. `caddy.env` holds a bcrypt hash (`$2a$…`), so load it the way
systemd does, with `systemd-run`. Never load it with the shell's `.`: the shell would read `$2` as a
variable and break the hash.

```sh
cad() { systemd-run --quiet --pipe --wait --collect -p EnvironmentFile=/etc/debateai-v3-preview/public/caddy.env /usr/bin/caddy "$@"; }
cad validate --config "$S/Caddyfile.hosted" --adapter caddyfile >/dev/null 2>&1 && echo "caddy validate: ok"
cad adapt --config "$S/Caddyfile.hosted" --adapter caddyfile 2>/dev/null | jq -r '[.apps.http.servers[].routes[] | select(.match[0].host[0]=="v3-preview.dezbatere.ro") | .handle[] | .. | objects | select(has("handler")) | .handler] | join(" > ")'
```

The second line prints the handlers' order (names only, no hash). On 19 October 2026 it printed
`subroute > subroute > static_response > subroute > request_body > reverse_proxy > static_response >
authentication > ...`: the notify's `request_body > reverse_proxy` come before `authentication`, the
password gate.

Put it in place. Caddy runs with `admin off`, so it is restarted, not reloaded, which takes about a
second:

```sh
( set -euo pipefail; install -o root -g root -m 0644 "$S/Caddyfile.hosted" "$C.new"; mv "$C.new" "$C"; cmp "$S/Caddyfile.hosted" "$C"; systemctl restart caddy; sleep 3; systemctl is-active caddy )
for M in GET POST; do printf '%s / ' "$M"; curl -s -o /dev/null -w '%{http_code}\n' -X "$M" https://v3-preview.dezbatere.ro/; done
printf 'GET notify '; curl -s -o /dev/null -w '%{http_code}\n' https://v3-preview.dezbatere.ro/api/v1/billing/netopia/notify
printf 'POST other '; curl -s -o /dev/null -w '%{http_code}\n' -X POST https://v3-preview.dezbatere.ro/api/v1/billing/netopia/notifyx
printf 'POST notify '; curl -s -o /dev/null -w '%{http_code}\n' -X POST -H 'Content-Type: application/json' --data '{}' https://v3-preview.dezbatere.ro/api/v1/billing/netopia/notify
```

The first four must print `401` (the gate). The last must NOT be `401`:
- `404` while the API is still in local mode (the route is not served; measured on 19 October 2026);
- `503` once it runs hosted with NETOPIA's settings. That is an unsigned message ("try again"), logged
  once as `billing.notice.unverified` with `NOTICE_HEADER_MISSING`.

Anything else: undo. The undo puts `$S/Caddyfile.before-hosted` back with the same `install`/`mv`
line, then runs `systemctl restart caddy`.

### H5. The key files (the owner, by hand; never printed, never on a command line)

One folder, owned by the API's user, `0700`; each secret one line, `0600`, written as the API's user;
NETOPIA's public-key file owned by root, `0644` (the API refuses one its own user could change). The
helper below reads one line from its input and refuses a file that exists:

```sh
( set -euo pipefail; [ ! -e "$B" ]; install -d -o "$AU" -g "$AGRP" -m 0700 "$B"; echo "created $B" )
put_secret() { runuser -u "$AU" -- /bin/sh -c 'umask 077; f=$1; [ ! -e "$f" ] || { echo "$f exists: stop" >&2; exit 1; }; IFS= read -r v && [ -n "$v" ] && printf "%s\n" "$v" > "$f.new" && mv -n "$f.new" "$f" && echo "saved $f"' sh "$1"; }
read -rs -p 'NETOPIA sandbox API key (hidden): ' V && echo && printf '%s\n' "$V" | put_secret "$B/netopia-api-key"; unset V
read -rs -p 'Quaderno sandbox API key (hidden): ' V && echo && printf '%s\n' "$V" | put_secret "$B/quaderno-api-key"; unset V
printf '%s\n' 'sandbox@example.invalid:not-a-token' | put_secret "$B/smartbill-credentials"
read -r -p 'Owner-report address (an allow-listed one): ' V && printf '%s\n' "$V" | put_secret "$B/owner-report-email"; unset V
```

NETOPIA's public key: copy the PEM block from NETOPIA's sandbox admin into a root-only file first
(for example `/root/netopia-sandbox-public.pem`), or use the key NETOPIA publishes in its shop plugins,
which the kit carries as `deploy/vps/netopia/published-ipn-key.pem` (check its fingerprint with
NETOPIA first, `deploy/vps/README.md` §14.2). Then:

```sh
P=/root/netopia-sandbox-public.pem
( set -euo pipefail; [ ! -e "$B/netopia-ipn-keys.pem" ]; install -o root -g root -m 0644 "$P" "$B/netopia-ipn-keys.pem"; echo "saved the public key" )
stat -c '%a %U %n' "$B" "$B"/*
```

Expect `700 <API user>` for the folder, `600 <API user>` for the four secrets and `644 root` for the
public key. To replace a key later, remove that one file first, then write it again.

### H6. Hosted, billing off: the provider-only version

This is "Publishing a new register version on the preview" above, steps 1 to 6, with the changes
below. Every file this publication writes goes into `$ART1` (H1), not `$ART`. In steps 1 to 6, read
`$ART1` wherever an output is written or read: the plan, the proposal, the publish and verify plans,
the proofs and the three launch plans. Keep `$ART` for the source manifests and the UI build.

**Step 1, the plan, carries the owner's inputs** (the preview's values below). The kit rebuilds the
answer checker and role rotation from the plan, never from the base. So if the live version runs the
DeepSeek checker or rotation off, add the same `--checker deepseek --deepseek-enabled-on-gate yes` or
`--role-rotation off` here (and in H7). Otherwise the delta shows those rows changing back. The last
release's own plan line shows which: on 19 October 2026 the preview ran the DeepSeek checker (R17's and
R18's plans), so both hosted plans carried it. The call-concurrency row is carried from the base as
always:

```sh
HB="$(jq -c '.billing="off"' /etc/debateai-v3-preview/hosted-billing-v1.json)"
rel native-plan --operation plan --from "$S/native-plan.before.json" --source-manifest "$ART/candidate-api-source.json" --checker deepseek --deepseek-enabled-on-gate yes --hosted-billing "$HB" --out "$ART1/native-plan-plan.json"
```

**Step 2, the owner's review.** Besides what the release itself changes, expect exactly:
- `storyCostEnvelopePolicy` added (the story's money row);
- `costEnvelopePolicy` changed, reason `owner-hosted-billing-input`: the two ceilings become the
  owner's values and `provisional_reason` names them as the preview's sandbox ceilings (`provisional`
  stays `true`); every other member (the band 9500 / 11500 / 1 among them) stays;
- `admissionPolicy` changed, reason `owner-hosted-billing-input`: `ask_room_reads` added, nothing else;
- `nodeRuntimeVersion`: its source reference only.

The proposal's composer is `preview-register-composer-v3`. `publish` (step 3) copies the inputs from
the plan; it refuses `--hosted-billing` itself. On 19 October 2026, on base 14, the delta held exactly
these four rows (`deltaSha256` `91b9bf14…a397`), and version 15 was published.

**Step 3, the downtime: a runner from before #177 reports `failed` when stopped.** The release
runbook's downtime also stops the runner. A runner built before #177 (R18 and older) exits 1 on that
planned stop, so `systemctl is-active debateai-preview-runner` prints `failed`, not `inactive`. The
owner then gets a "debateai-preview-runner failed" email from the alert unit. Both are harmless. Accept
`inactive` or `failed` as "stopped". Step 6's runner lines start a runner that is `inactive` or
`failed`, once `PINNED` is `yes` and no debate runs. (Until 21 October 2026 they used `try-restart`,
which restarts only a running unit, so a runner left `failed` stayed down.)

**Step 5 also switches the mode and adds the hosted settings.** In place of step 5's lines, with `V`
from step 3 (the POS signature is not a secret: NETOPIA prints it in its admin):

```sh
( set -euo pipefail
  [ -n "${V:-}" ]
  for F in "$E/api.env" "$E/runner.env"; do
    sed -i "s/^REGISTER_VERSION=.*/REGISTER_VERSION=$V/; s/^DEBATEAI_DEPLOYMENT_MODE=local\$/DEBATEAI_DEPLOYMENT_MODE=hosted/" "$F"
    [ "$(grep -c "^REGISTER_VERSION=$V\$" "$F")" = 1 ] && [ "$(grep -c '^DEBATEAI_DEPLOYMENT_MODE=hosted$' "$F")" = 1 ] || exit 1
  done
  printf '%s\n' 'GEOIP_COUNTRY_DB_PATH=/var/lib/debateai-geoip/dbip-country-lite.mmdb' 'TOR_EXIT_LIST_PATH=/var/lib/debateai-geoip/tor-exit-list.txt' \
    'NETOPIA_API_BASE_URL=https://secure-sandbox.netopia-payments.com' "NETOPIA_API_KEY_PATH=$B/netopia-api-key" "NETOPIA_IPN_KEYS_PATH=$B/netopia-ipn-keys.pem" >> "$E/api.env"
  echo "api.env and runner.env: version $V, hosted" )
[ "$(grep -c '^DEBATEAI_DEPLOYMENT_MODE=hosted$' "$E/api.env")" = 1 ] && [ "$(grep -c '^NETOPIA_POS_SIGNATURE=' "$E/api.env")" = 0 ] && read -r -p 'NETOPIA sandbox POS signature: ' POS && [ -n "$POS" ] && printf 'NETOPIA_POS_SIGNATURE=%s\n' "$POS" >> "$E/api.env"; unset POS
grep -oE '^[A-Z_][A-Z0-9_]*=' "$E/api.env" | sort | uniq -d   # must print nothing
```

The `|| exit 1` matters. Under `set -e`, a failed test in the middle of an `a && b` list does not
stop the block, so without it the block would print its last line even when an env file was not
switched.

Then run the two SAME checks of `deploy/preview-auth-dev/v1/README.md` "Operator checks before the
first start" (the preview configuration and team; the mode and register version): both must print
`SAME`. The launchers refuse anything outside the rules, with `PREVIEW_API_STARTUP_REFUSED` and nothing
more: a live NETOPIA base (unless the API file also carries the payments line `PREVIEW_LIVE_PAYMENTS=real-money`,
whose own rules refuse by name: `deploy/preview-auth-dev/v1/MAIN-SITE.md` part 7), a key file elsewhere, three of
NETOPIA's four settings, or the moved clock.

**Do not run the runner's prepare-only launcher here** (`launch-runner.mjs --plan`, no `--start`). It
refuses a database proof (native attestation) older than 180 seconds (`native-attestation.mjs`). The
launch plans carry the proof made in step 4, and building them takes longer than that, so the check
always prints `PREVIEW_RUNNER_PREPARATION_REFUSED` at this point. The running release's own plan
refuses too, for the same reason (measured 19 October 2026). The real start makes a fresh proof first
(prestart) and checks `runner.env` there, refusing a wrong one with `PREVIEW_RUNNER_STARTUP_REFUSED`. The start (and
the prepare-only check, from R22's follow-ups) also checks the runner login's database roles: from migration 0130 on,
exactly `debateai_rls_all_accounts` (0130's row security reads across accounts through it) and `debateai_runtime`, as
the production principals manifest's `runner-runtime` row says. R22's first start, on 2 November 2026, refused there
with the site down because the check still expected `debateai_runtime` alone (fixed in `6d0eb4362`).

Then step 6 (pin all three, restart the API and the website, then the runner when no debate is
running, as step 3's note says).

**Check the hosted start, provider-only:**

```sh
journalctl -u debateai-preview-api -n 100 --no-pager | grep -o '"deploymentMode":"[a-z]*"' | tail -n 1   # "deploymentMode":"hosted"
journalctl -u debateai-preview-runner -n 100 --no-pager | grep -o '"deploymentMode":"[a-z]*"' | tail -n 1   # "deploymentMode":"hosted"
printf 'POST notify '; curl -s -o /dev/null -w '%{http_code}\n' -X POST -H 'Content-Type: application/json' --data '{}' https://v3-preview.dezbatere.ro/api/v1/billing/netopia/notify   # 503
```

Then run the billing check as the API's user with the API's settings. It goes through the egress
proxy like the API (Node's proxy switch), except the notify probe, which goes to this site directly:

```sh
systemd-run --pipe --wait --collect --uid="$AU" --gid="$AGRP" --property=EnvironmentFile="$E/api.env" --setenv=NODE_USE_ENV_PROXY=1 --setenv=HTTPS_PROXY=http://127.0.0.1:3180 '--setenv=NO_PROXY=localhost,127.0.0.1,[::1],v3-preview.dezbatere.ro' --working-directory="$CAPI/dialectical-engine" "$N" --import tsx apps/api/src/billing/check-cli.ts
```

With billing off, the NETOPIA lines must be ticks: the settings, the key files, the key accepted and
the notify address. Until step H7, six lines show a cross; on 19 October 2026 the check ended with
"6 of 16 checks need attention":
- the Quaderno, SmartBill and owner lines, whose settings are missing;
- `BILLING_STAGE_LIVE_INVOICER_REFUSED` (it compares NETOPIA's sandbox with the Quaderno and SmartBill
  settings that H7 adds);
- the plans line (EUR and RON prices are placeholders on this host).

Start a short debate as usual: it must finish as it did in local mode.

### H7. Billing on

1. **The plan**, the same command with `"billing":"on"`. Every output of this second publication
   (plans, proposal, receipts, launch plans) goes into a new folder `$ART2`, because the tool never
   overwrites a file and the launch plans' names are fixed: in steps 1 to 6 read `$ART2` wherever an
   output is written or read, and keep `$ART` only for the source manifests and the UI build. Run the
   publish sequence's preamble again first (it archives the provider-only verify plan as
   `$S/native-plan.before.json`; H1's `native-plan.before-hosted.json` stays untouched). Keep this
   step's own way back too: the env files and the lock as they are with billing off. Give the plan
   H6's checker and rotation flags (`--checker deepseek --deepseek-enabled-on-gate yes` on 19 October
   2026).

   ```sh
   ART2="$ART-billing-on"; ( set -euo pipefail; [ ! -e "$ART2" ]; install -d -o root -g root -m 0755 "$ART2"; echo "created $ART2" )
   ( set -euo pipefail; for F in api.env.before-billing-on runner.env.before-billing-on release-lock.before-billing-on.json; do [ ! -e "$S/$F" ]; done
     cp -a "$E/api.env" "$S/api.env.before-billing-on"; cp -a "$E/runner.env" "$S/runner.env.before-billing-on"; cp -a /etc/debateai-v3-preview/lifecycle/release-lock.json "$S/release-lock.before-billing-on.json"; echo "billing-off state kept" )
   HB="$(jq -c '.billing="on"' /etc/debateai-v3-preview/hosted-billing-v1.json)"
   rel native-plan --operation plan --from "$S/native-plan.before.json" --source-manifest "$ART/candidate-api-source.json" --checker deepseek --deepseek-enabled-on-gate yes --hosted-billing "$HB" --out "$ART2/native-plan-plan.json"
   ```

   The owner's review expects `billingPolicy` changed (reason
   `owner-hosted-billing-input`: `enabled` becomes `true` and `"US"` joins `withdrawal_countries`, on
   this sandbox host only) and `nodeRuntimeVersion`'s source reference; with the same ceilings, nothing
   else. That is what the delta held on 19 October 2026 (`deltaSha256` `20967aed…c61c`), and version 16
   was published.

2. **Steps 3 and 4** unchanged. **Step 5:** `REGISTER_VERSION` in both files as step 5 says, and the
   rest of the billing settings in `api.env`:

   ```sh
   ( set -euo pipefail
     [ -n "${V:-}" ] && [ -n "${QACCOUNT:-}" ] || exit 1
     [ "$(grep -cE '^(QUADERNO_|SMARTBILL_|OWNER_REPORT_EMAIL_PATH=)' "$E/api.env" || true)" = 0 ]
     for F in "$E/api.env" "$E/runner.env"; do sed -i "s/^REGISTER_VERSION=.*/REGISTER_VERSION=$V/" "$F"; [ "$(grep -c "^REGISTER_VERSION=$V\$" "$F")" = 1 ]; done
     printf '%s\n' "QUADERNO_API_BASE_URL=https://$QACCOUNT.sandbox-quadernoapp.com/api" "QUADERNO_API_KEY_PATH=$B/quaderno-api-key" \
       'SMARTBILL_API_BASE_URL=https://smartbill.invalid' "SMARTBILL_CREDENTIALS_PATH=$B/smartbill-credentials" \
       'SMARTBILL_SERIES=DBAI' "OWNER_REPORT_EMAIL_PATH=$B/owner-report-email" >> "$E/api.env"
     echo "api.env and runner.env: version $V, billing settings added" )
   grep -oE '^[A-Z_][A-Z0-9_]*=' "$E/api.env" | sort | uniq -d   # must print nothing
   ```

   Without the `|| exit 1` on the first line, an empty `V` would not stop the block (the failed test
   sits in the middle of an `&&` list), and `sed` would write an empty `REGISTER_VERSION=`. A
   `QUADERNO_`/`SMARTBILL_` count of 0 makes `grep -c` exit 1, hence the `|| true` inside that test.
   `QACCOUNT` is H3's: set it again if this is a new shell.

3. **Step 6**, with H6's note on a runner that reports `failed` when stopped. Two minutes after the
   API's start, read its billing journal (the kit's §14.9 "Before step 1", for this unit):

   ```sh
   journalctl --no-pager -u debateai-preview-api _SYSTEMD_INVOCATION_ID="$(systemctl show --property=InvocationID --value debateai-preview-api)" | grep -E 'credentials_refused|notice\.unverified|status_failed|BILLING_[A-Z_]+_PENDING'
   ```

   Only `billing.notice.unverified` lines with `NOTICE_HEADER_MISSING` (one per check run, and one
   every 5 minutes from the notify alarm, H10) are expected; any other line: look it up in `deploy/vps/README.md` §14.8's journal table. Among all of
   that start's billing lines, `billing.card.purged` (the daily card cleanup) and
   `billing.tax_summary.queued` are normal too (both seen on 19 October 2026).

4. **The billing check** again (the command of H6). Every line must be a tick except the plans line
   ("…placeholders…": this host keeps the engine's own price list), as on the hosted kit's sandbox
   server (`deploy/vps/README.md` §14.9). On 19 October 2026 it ended "1 of 16 checks need attention",
   that plans line. The check reads Quaderno's key file but does not call Quaderno, so the first
   quote on the pricing page is the first proof that Quaderno's sandbox accepts the key.

### H8. The US test purchase

As in `deploy/vps/README.md` §14.9 step 1, without the clock move. On an account whose address is
allow-listed: open the pricing page, choose Plus, pick the United States as the country, answer the
"Do you live in …" question with yes, give a state, press **Subscribe and pay**, and on NETOPIA's
sandbox page pay with the test card 9900 0048 1022 5098 (any future expiry, CVV 111). Expect: back on
the site, the plan active within seconds; the confirmation (M1) and the receipt (M2) at that
allow-listed inbox. M1 attaches the Terms the account accepted when the archive holds that text: an
account that accepted Terms 1.0 (every account made since the launch texts went live) gets the file;
an account made before them gets M1 without a file, saying where the current Terms are online, and the
API's journal shows `billing.mail.attachment_missing` with `MAIL_TERMS_NOT_ARCHIVED` (expected, not a
fault); Settings shows the saved card; the invoice in Quaderno's
sandbox. Then, on a second allow-listed account (the first already has Plus), the 3-D Secure test card
9900 0091 8421 4768: write down how the bank's check looked. A Romanian buyer's purchase goes to the
dummy SmartBill and fails harmlessly: do not pay as one here. Renewals need the moved billing clock,
which stays refused. `mail-recipient.json` allows four addresses (stored as SHA-256 hashes). Two of
them are verification-forward aliases, and mail to those arrives in the forward target's inbox
(`verificationForwardTarget`, the one address the file holds in plain text). The allow-list holds while the
mail plan is v1 or v2 `allow-list`; with v2 `open` each mail goes to its own address
(`deploy/preview-auth-dev/v1/MAIN-SITE.md` part 4).

### H9. The billing notice spool (optional, from the release that carries PR #192)

NETOPIA sends the saved card only in its first message about a payment; the 5 copies it sends again
carry none. When the database cannot store that first message, the API can keep it on disk, sealed
with the records key, and store it later (at its next start and every 10 minutes; one still not
stored 14 days after it arrived is deleted unread). This is `deploy/vps/README.md` §14.5's spool, in the
preview's own folder `/var/lib/debateai-v3-preview/api/billing-notice-spool`: owned by the API's
user, `0700`, so the runner cannot read it, and outside the nightly backup (which copies only the
database). Without it the API works as before and writes one `billing.notice.spool_off` line at each
start.

The launcher admits `BILLING_NOTICE_SPOOL_PATH` only in hosted mode, only beside NETOPIA's four
settings, and only with exactly that folder; anything else stops the start with
`PREVIEW_API_STARTUP_REFUSED`. The API itself refuses to start when it cannot write the folder.

**On the template layout (since T) this section does not apply as written.** Its lines name the old layout's files
(`api.env`, the fixed `debateai-preview-api` unit), so they cannot switch the spool on or off on this server. Decide
before real payments whether they start with the spool; if they do, a rewrite of this section in H11's shape (the
template drop-in folder, the new release's own `api-<label>.env`) comes first, reviewed like any other step.

Do it during a release whose API carries PR #192 (NETOPIA's retry rules). Use that release's root
shell (step 0's `CAPI`) with H1's second block pasted again (`E`, `AU`, `AGRP`). Step 1 can run any
time before the release restarts the API (no downtime: `daemon-reload` changes nothing in a running
service). Step 2 goes just before that restart (with the `REGISTER_VERSION` lines of "Publishing a new
register version" step 5, when the release publishes one), and the restart switches the spool on.

1. **The folder and the API's write permission.** The API's unit lets it write only the folders it
   names, so a small drop-in adds this one:

   ```sh
   SP=/var/lib/debateai-v3-preview/api/billing-notice-spool
   ( set -euo pipefail
     [ -n "${AU:-}" ] && [ "$AU" != root ] && [ -n "${AGRP:-}" ] && [ -n "${CAPI:-}" ] || exit 1
     grep -q BILLING_NOTICE_SPOOL_PATH "$CAPI/dialectical-engine/packages/register/src/runtime-environment.ts"   # stops here when this release does not carry PR #192
     install -d -m 0700 -o "$AU" -g "$AGRP" "$SP"
     install -o root -g root -m 0644 "$CAPI/dialectical-engine/deploy/preview-auth-dev/v1/debateai-preview-api-notice-spool.conf" /etc/systemd/system/debateai-preview-api.service.d/zzzzzzzzzz-billing-notice-spool.conf
     systemctl daemon-reload
     echo "spool folder and write permission in place" )
   stat -c '%a %U %G %n' "$SP"
   systemctl show -p ReadWritePaths debateai-preview-api
   ```

   `stat` prints `700 <API user> <API group>`. `systemctl show` must list
   `-/var/lib/debateai-v3-preview/api/billing-notice-spool` among the API's other folders. If it does
   not, stop: with step 2's line the API would refuse to start.

2. **The setting**, just before the release's restart:

   ```sh
   ( set -euo pipefail
     [ -n "${SP:-}" ] && [ "$(grep -c '^DEBATEAI_DEPLOYMENT_MODE=hosted$' "$E/api.env")" = 1 ] && [ "$(grep -c '^NETOPIA_API_BASE_URL=' "$E/api.env")" = 1 ] || exit 1
     grep -q '^BILLING_NOTICE_SPOOL_PATH=' "$E/api.env" || printf '\nBILLING_NOTICE_SPOOL_PATH=%s\n' "$SP" >> "$E/api.env"
     echo "spool line in api.env" )
   grep -c '^BILLING_NOTICE_SPOOL_PATH=' "$E/api.env"   # must print 1
   grep -oE '^[A-Z_][A-Z0-9_]*=' "$E/api.env" | sort | uniq -d   # must print nothing
   ```

   The line starts on a new line and is added only once.

3. **A minute after the restart** (the API writes `billing.notice.spool_off` once it listens):

   ```sh
   systemctl is-active debateai-preview-api   # active
   journalctl --no-pager -u debateai-preview-api _SYSTEMD_INVOCATION_ID="$(systemctl show --property=InvocationID --value debateai-preview-api)" | grep -cE 'billing\.notice\.spool_(off|failed)|BILLING_NOTICE_SPOOL_REPLAY_FAILED'   # must print 0
   ```

   No `billing.notice.spool_off` line means the API started with the spool. A
   `billing.notice.spool_replay` line with `stored`/`kept`/`expired` is normal: it appears only when
   the folder held messages. `deploy/vps/README.md` §14.8's journal table explains the others.

**The way back** (no release needed): see how many messages wait in the folder, take the line out,
restart the API. Files left in the folder are stored when the spool is switched on again, if they
are less than 14 days old (older ones are then deleted unread).

```sh
E=/etc/debateai-v3-preview/auth-dev-v1; SP=/var/lib/debateai-v3-preview/api/billing-notice-spool
find "$SP" -type f | wc -l   # 0: nothing waits
sed -i '/^BILLING_NOTICE_SPOOL_PATH=/d' "$E/api.env"; grep -c '^BILLING_NOTICE_SPOOL_PATH=' "$E/api.env"   # 0
systemctl restart debateai-preview-api
```

Take the line out first, too, before going back to a release from before PR #192: its launcher
does not know the setting and refuses to start (`PREVIEW_API_STARTUP_REFUSED`). "Rolling back to
local mode" below already restores an `api.env` without it. The drop-in and the folder may stay.

### Rolling back to local mode on register 12

The heading keeps its old name. The register this returns to is the one the preview ran before H6:
14 on 19 October 2026, not 12.

**This undoes the hosted switch only, and only from the release that made it** (R18), on a database no later release
has changed. It is not the way back from a release on the hosted base: that is the release's own rbB ("A normal
release on a hosted base"). Since R19 (21 October 2026) it cannot run as written. R19 applied migrations 0121 and
0122, and the pre-hosted release R18 refuses that database. R19's runner, in turn, refuses register 14 (its prompt
seals). To go back to local mode while R19 is the live release, first run R19's rbB (only with the owner's yes that
everything written since R19's cold copy is lost). It restores that copy, taken before 0121 and 0122, and with it R18
on register 16, hosted. Then run this section. Once a later release is live, R19's names file and copy are stale: ask
the owner first.

Restores the files kept in H1 and the release pinned before H6, then restarts. The hosted versions
stay sealed and unused; the billing rows written in the sandbox stay in the database (local mode reads
none of them).

```sh
A0=$(jq -r .services.api.basePlan.path "$S/release-lock.before-hosted.json"); U0=$(jq -r .services.ui.basePlan.path "$S/release-lock.before-hosted.json"); R0=$(jq -r .services.runner.basePlan.path "$S/release-lock.before-hosted.json"); echo "$A0 $U0 $R0"
PINNED=no
put "$S/native-plan.before-hosted.json" \
  && cp -a "$S/api.env.before-hosted" "$E/api.env" \
  && cp -a "$S/runner.env.before-hosted" "$E/runner.env" \
  && $N $L/prestart.mjs pin --from "$A0" \
  && $N $L/prestart.mjs pin --from "$U0" \
  && $N $L/prestart.mjs pin --from "$R0" \
  && $N $L/prestart.mjs dropin --service api > /etc/systemd/system/debateai-preview-api.service.d/zzzzzzzzzz-lifecycle-release.conf \
  && $N $L/prestart.mjs dropin --service ui > /etc/systemd/system/debateai-preview-ui.service.d/zzzzzzzzzz-lifecycle-release.conf \
  && $N $L/prestart.mjs dropin --service runner > /etc/systemd/system/debateai-preview-runner.service.d/zzzzzzzzzz-lifecycle-release.conf \
  && systemctl daemon-reload \
  && systemctl restart debateai-preview-api \
  && systemctl restart debateai-preview-ui \
  && PINNED=yes \
  && echo "rolled back: local mode, the pre-hosted release and register version"
```

If `R0` prints `null`, the lock had no runner before: leave the runner pin and drop-in lines out.
Then run step 6's runner lines (only when `PINNED` is `yes` and no debate is running): they restart a
running runner, and start one left `inactive` or `failed` (H6's step 3 note). Then check that
`grep -c '^DEBATEAI_DEPLOYMENT_MODE=local$' "$E/api.env" "$E/runner.env"` prints 1 for each file.

The egress proxy, the Caddy exemption and Postfix's limit may stay: in local mode the API makes no
https call and answers the notify path `404`. To remove them:
- run `systemctl disable --now debateai-preview-egress.service` and delete `60-hosted-egress.conf`;
- put `$S/Caddyfile.before-hosted` back into `/etc/debateai-v3-preview/public/Caddyfile` and run
  `systemctl restart caddy` (Caddy runs with `admin off`, so there is no reload);
- for Postfix, put `$S/postfix-main.cf.before-hosted` back and run `systemctl reload postfix`.

**After a rollback, later publications still use kit v3.** The newest sealed version is a hosted one,
and kit v2 refuses it as a base (billing on, or the story money row it does not build). Plan from the
kept verify plan that names it, with `--hosted-billing` (`"billing":"off"` to stay off); the release
tool refuses a plan from a hosted base without it (`HOSTED_BILLING_REQUIRED`).

**What only the server proves:**
- the API and the runner booting hosted on the new versions;
- the egress proxy's real DNS and TLS path to NETOPIA's and Quaderno's sandboxes;
- the Caddy exemption;
- the billing check's ticks;
- the database login fix (H0);
- real mail delivery of a templated message through Postfix to an allow-listed inbox;
- the US purchase end to end.

On 19 October 2026 the boots, NETOPIA's path, the exemption, the ticks and the login were proven.
Quaderno's path, mail delivery and the purchase come with H8. The unit tests
(`preview-register-publish-v3`, `preview-release-artifacts`, `preview-auth-dev-environment`,
`preview-egress-proxy`, `preview-auth-dev-mail`) and the PostgreSQL 18 integration test
(`tests/integration/preview-register-publish-v3.test.ts`: provider-only then billing on, each version
passing the hosted API's boot-readiness check) are source evidence only.

### H10. The alarm on NETOPIA's notify address

Every 5 minutes the server knocks on its own notify address (the same unsigned message as the billing
check) and reports to Healthchecks.io, which emails the owner when the address stops answering or the
reports stop. The program and its units live outside the release tree (`/usr/local/lib/debateai-notify-alarm`),
so a release does not touch them and needs no step for them. Setup, the test site's Node drop-in and the
meaning of each email: `deploy/notify-alarm/README.md`. Each knock writes one harmless
`billing.notice.unverified` line with `NOTICE_HEADER_MISSING` in the API's journal.

### H11. The restore fence (from the release that carries NV-07)

This is the preview copy of `deploy/vps/README.md` §9's restore fence ("After any restore — before any API
starts"). A restore puts back the sessions and every other bearer of the copy's time, so a sign-out, a password
change or another revocation since then would be undone. The API keeps a token in two places: one row in the
database (`identity.restore_fence`, in every dump and copy) and one file,
`/var/lib/debateai-v3-preview/api/restore-fence/fence`, which nothing copies. When they disagree at a start, the API
revokes every long-lived bearer and holds the public library before it answers anything.

The folder `/var/lib/debateai-v3-preview/api/restore-fence` belongs to the API's user and is `0700`. It is outside
the nightly backup (`backup.mjs` copies only the database), outside the online backup (it copies only the key stores
its env keys name, `backup.mjs` `KEY_STORE_KEYS`, and `RESTORE_FENCE_PATH` is never one of them) and outside the cold
copy (only the PostgreSQL data and config folders). A hosted release carrying NV-07 refuses to start without the
setting (`RESTORE_FENCE_PATH_REQUIRED`) or without the folder (`RESTORE_FENCE_DIRECTORY_MISSING`). An older release
refuses the setting, because the launcher admits only the keys its own shape knows (`environment.mjs`
`narrowEnvironment`), and the launcher of a release that carries it admits only that one path. So the line goes only
into the file of a release that carries NV-07, and every later release inherits it through SB5's derive, which copies
the file byte for byte except the derived keys (`release-env.mjs` `deriveEnvironmentText`).

1. **The folder and the API's write permission (FENCEDIR).** This runs after the staging, because it reads the new
   release's folder (`CAPI`), and any time before SB12 (side by side) or DR6 (drained); `daemon-reload` changes nothing
   in a running instance. On the drained path it comes right after DR1, before SB5c and H11 step 2 (the order is in
   "Drained upload on the template layout"). It is a script like the others: save it and run it as MAIN-SITE.md says
   under "How to run a server step". It reads the release's names file for `AU`, `AGRP`, `CAPI`, `LABEL` and `OLABEL`:

   ```sh
   set -euo pipefail
   . /root/preview-archive/rNN-names.sh
   # FENCEDIR: the restore fence folder, 0700 to the API's user, and the template drop-in that lets the API write it. It makes no file in the folder.
   FD=/var/lib/debateai-v3-preview/api/restore-fence
   [ -n "${AU:-}" ] && [ "$AU" != root ] && [ -n "${AGRP:-}" ] && [ -n "${CAPI:-}" ] || { echo "FENCEDIR_NOT_DONE: AU, AGRP or CAPI is empty, or AU is root (this upload's names file first; nothing changed)"; exit 1; }
   grep -q RESTORE_FENCE_PATH "$CAPI/dialectical-engine/packages/register/src/runtime-environment.ts" || { echo "FENCEDIR_NOT_DONE: this release's API does not know RESTORE_FENCE_PATH (not staged yet, or a release before NV-07; nothing changed)"; exit 1; }
   [ -d /etc/systemd/system/debateai-preview-api@.service.d ] || { echo "FENCEDIR_NOT_DONE: the API's template drop-in folder is missing (this is not the template layout): ask"; exit 1; }
   [ ! -e "$FD/fence" ] || { echo "FENCEDIR_NOT_DONE: $FD/fence exists, so the fence is marked (a restore ran): leave it as it is, read H11 step 4 and ask; nothing changed"; exit 1; }
case "$(systemctl is-active "debateai-preview-api@$LABEL" || true)" in inactive|failed) ;; *) echo "FENCEDIR_NOT_DONE: the new API runs or still tries to start: on the drained path run DR6AGAIN first, then FENCEDIR again; side by side it comes before SB12 (nothing changed)"; exit 1;; esac
   install -d -m 0700 -o "$AU" -g "$AGRP" "$FD"
   install -o root -g root -m 0644 "$CAPI/dialectical-engine/deploy/preview-auth-dev/v1/debateai-preview-api-restore-fence.conf" /etc/systemd/system/debateai-preview-api@.service.d/zzzzzzzzzz-fence-restore.conf
   systemctl daemon-reload
   echo "fence folder and write permission in place"
   [ "$(stat -c '%a %U %G' "$FD")" = "700 $AU $AGRP" ] || { echo "FENCEDIR_NOT_DONE: $FD is not the API's 0700 folder: ask"; exit 1; }
   systemctl show -p ReadWritePaths "debateai-preview-api@$OLABEL" | grep -qF -- '-/var/lib/debateai-v3-preview/api/restore-fence' || { echo "FENCEDIR_NOT_DONE: the API's unit does not list the fence folder as a write path after the reload: ask"; exit 1; }
   echo FENCEDIR_DONE
   ```

   What to expect: `fence folder and write permission in place`, then `FENCEDIR_DONE`. Before its last line the script
   has checked that the folder is `700 <API user> <API group>` and that the API's unit lists
   `-/var/lib/debateai-v3-preview/api/restore-fence` as a write path. Do not create the file: an empty file is the
   restore marker. It refuses while the new API runs or still tries to start (after a refused start at DR6: DR6AGAIN
   first). A `FENCEDIR_NOT_DONE` before the `install` lines changed nothing; after them, ask. Running it again
   is safe: the folder and the drop-in are the same. The way back, before the new API starts: move the drop-in into `$S`
   and run `systemctl daemon-reload` (the empty folder may stay).

2. **The setting, in the new release's own api file.** Only for the first release that carries NV-07, once the
   release's env files exist and before its launch plans are made (the launch plans start the API from this file):
   side by side: after SB5, before SB10; drained: after DR1, before DR5 (DR1 derives the same
   `$E/api-$LABEL.env`, and DR5 writes `$ART/api-launch.json`). Missing it there would make the new API refuse with
   `RESTORE_FENCE_PATH_REQUIRED` at DR6, inside the downtime. It is in SB5b's shape:

   ```sh
   set -euo pipefail
   . /root/preview-archive/rNN-names.sh
   # H11 step 2: RESTORE_FENCE_PATH in the new release's own api file (the first release that carries NV-07; never an older release's file).
   FENCE=/var/lib/debateai-v3-preview/api/restore-fence/fence
   A=$E/api-$LABEL.env
   [ -f "$A" ] && [ "$(stat -c '%a %U' "$A")" = "640 root" ] || { echo "H11_NOT_DONE: $A is not root's 0640 file (SB5 or DR1 first)"; exit 1; }
   [ ! -e "$ART/api-launch.json" ] || { echo "H11_NOT_DONE: $ART/api-launch.json exists: SB10 or DR5 made the launch plans already (nothing changed): ask"; exit 1; }
   grep -q RESTORE_FENCE_PATH "$CAPI/dialectical-engine/packages/register/src/runtime-environment.ts" || { echo "H11_NOT_DONE: this release's API does not know RESTORE_FENCE_PATH (its launcher would refuse the line; nothing changed)"; exit 1; }
   [ "$(stat -c '%a %U %G' "${FENCE%/*}")" = "700 $AU $AGRP" ] || { echo "H11_NOT_DONE: ${FENCE%/*} is not the API's 0700 folder (step 1 first; nothing changed)"; exit 1; }
   [ "$(grep -c '^RESTORE_FENCE_PATH=' "$A" || true)" = 0 ] || { echo "H11_NOT_DONE: $A names RESTORE_FENCE_PATH already (derived from a release that carries it: this step is not needed; nothing changed)"; exit 1; }
   [ ! -e "$S/api-$LABEL.env.before-fence" ] || { echo "H11_NOT_DONE: $S/api-$LABEL.env.before-fence exists: step 2 ran for this release before (look first)"; exit 1; }
   cp -p "$A" "$S/api-$LABEL.env.before-fence"
   ( umask 077; awk 1 "$A" > "$A.new"; printf 'RESTORE_FENCE_PATH=%s\n' "$FENCE" >> "$A.new" )
   chown --reference="$A" "$A.new"
   chmod --reference="$A" "$A.new"
   mv "$A.new" "$A"
   [ "$(grep -c '^RESTORE_FENCE_PATH=' "$A")" = 1 ] && grep -qxF "RESTORE_FENCE_PATH=$FENCE" "$A" || { echo "H11_NOT_DONE: the line is not in $A exactly once (the file before is $S/api-$LABEL.env.before-fence): ask"; exit 1; }
   [ -z "$(grep -oE '^[A-Z_][A-Z0-9_]*=' "$A" | sort | uniq -d)" ] || { echo "H11_NOT_DONE: $A names a key twice (the file before is $S/api-$LABEL.env.before-fence): ask"; exit 1; }
   diff <(awk '!/^RESTORE_FENCE_PATH=/' "$S/api-$LABEL.env.before-fence") <(awk '!/^RESTORE_FENCE_PATH=/' "$A") >/dev/null && [ "$(stat -c '%a %U:%G' "$A")" = "$(stat -c '%a %U:%G' "$S/api-$LABEL.env.before-fence")" ] || { echo "H11_NOT_DONE: another line, the mode or the owner of $A changed (the file before is $S/api-$LABEL.env.before-fence): ask"; exit 1; }
   lc release-env.mjs same --labels "$OLABEL,$LABEL" --slots "$OSLOT,$SLOT" || { echo "H11_NOT_DONE: a SAME check is BAD (above; the file before is $S/api-$LABEL.env.before-fence)"; exit 1; }
   echo "api-$LABEL.env: RESTORE_FENCE_PATH=$FENCE"
   echo H11_DONE
   ```

   At the first NV-07 release, `lc` is still the old release's installed tools, which do not have
   `SAME_API_RESTORE_FENCE_PATH` yet. They pass it, and the script itself proves the line is there exactly once.

3. **After SB12 (or DR6) starts the new API**, run
   `journalctl -u "debateai-preview-api@$LABEL" -o cat --no-pager | grep -c '"event":"api.restore_fence","outcome":"INITIALISED"'`.
   It prints `1` for the first release that carries NV-07; later releases print `0` (an advance writes no line). A
   `"outcome":"RESTORE_REVOKED"` line at any start means the fence saw a restore or a lost file: go to step 4.

4. **After a restore.** The restore sources are rbB, rbB-T and rbD-B (their scripts revoke the restored sessions and
   mark the fence themselves), a nightly dump restored into the live database (the lifecycle guide's own block,
   `deploy/preview-lifecycle/v1/README.md` "Restore a nightly dump"), and SB7's online backup, a last resort with no
   in-repo restore procedure: whoever restores it by hand runs the lifecycle guide's block before any API starts, then
   this step.

   **rbD-B always sets the hold.** It marks the fence even when no API ran since DR3's copy, for example right after a
   DR4 failure. Everyone is signed out and the library is held with nothing to reconcile. That is expected and fails
   closed: the owner checks that nothing happened after the copy's time and releases the hold below.

   The read, in a root shell with the names file (or H1's `psqlq`):

   ```sh
   psqlq "SELECT to_regclass('identity.restore_fence') IS NOT NULL"   # f: the restored database predates NV-07, there is no hold; stop here
   psqlq "SELECT public_hold_since, last_revoked_at, last_revoked_counts FROM identity.restore_fence"
   ```

   An empty `public_hold_since` means there is no hold. With a hold, the owner reconciles before the release: re-apply
   what happened on the site after the copy's time, from records outside the restored database (unpublishes,
   erasures, staff disables, role rotations), then tell people to repeat any credential change made since (password,
   TOTP, recovery codes, a removed passkey or social link, a removed backup address). Then the owner gives a fresh yes
   in the live chat ("Yes, open the public library again after the restore of STAMP", with the copy's stamp), and the
   release runs:

   ```sh
   psqlq "SELECT identity.restore_fence_release_public_hold_v1('restore of STAMP reconciled')"   # must print t
   ```

   `f` means there was no hold to release. Only the **current** release picks the release up, at its
   next 60 s settle; a staged release picks it up when it becomes current. The read above then shows
   `public_hold_since` empty, and the library lists debates again.

## Before an upload: the Mac check (when the owner asks)

**In plain words.** One command on the Mac tries three things the server does during an upload, on the exact commit
about to be uploaded, the way the server does them. It was built after R22's upload (2 November 2026), which stopped
six times on faults no test had seen. It runs when the owner asks, and the owner's runbook asks for it on the day
before an upload with downtime (see below). No script of the recipes below checks that it ran. It never touches the
server, reads no secret and spends no money.

The command, run on the Mac from the `dialectical-engine/` folder of a checkout that holds the commit, with the
release's own `REV` (the 40-character commit SB1 takes) filled in:

```sh
REV='<the 40-character commit of this upload>'
node tools/upload-check/run.mjs --rev "$REV"
```

For an upload with downtime (the drained path), the owner's runbook asks for it before the upload (the day before, or
earlier on the upload day), on `REV` (`deploy/preview-auth-dev/v1/MAIN-SITE.md` part 1): there its `ALL PASSED` is a
step of the day, and a `NOT PASSED` is a reason to stop and ask before the upload.

It needs Node v26.8.2 and pnpm 11.20.0 exactly (anything else is refused, `UPLOAD_CHECK_RUNTIME_REFUSED`), the
internet for one package download, and port 5434 free. It first waits, up to an hour, until no other test run is going
and at least 40% of the Mac's memory is free, because this Mac has frozen under parallel heavy work. Everything it
makes goes into one temporary folder, apart from two files of a few bytes that a stopped check 3 can leave in the
Mac's own temporary folder (named in `tools/upload-check/README.md`). That folder is deleted at the end: when the run
finishes, on Ctrl-C, on a stop (`kill`) and when its terminal is closed. A folder that still cannot be deleted is named in one line that starts
`UPLOAD_CHECK_WORK_FOLDER_LEFT`. A forced kill (`kill -9`) cannot be caught and leaves the folder behind; when no upload
check is running, `find "${TMPDIR%/}" -maxdepth 1 -name 'upload-check-*' -print -exec rm -rf {} +` prints and deletes
every leftover.

**What each check covers.** Each one does one thing the way the server does it:

| Check | What it does | The 2 November fault it would have caught |
|---|---|---|
| 1. `tools-folder` | Builds the server's shared tools folder from the three `deploy/` folders alone, as they are at the commit (by `git archive`, so nothing else on the Mac can help), and loads every tool in it. Seven tools that always run from a release folder, where the packages are installed, are loaded in check 2 instead. | Fault 3: a tool that reached for a folder the shared tools folder does not have. |
| 2. `website-build` | Installs a release the way step A3 does (one online package download, then installs that must download nothing), then builds the website with the settings the release tool itself gives the build, compares the release folder with what it was just before the build, read as the server's source inventory reads it (each file's content and mode, each link, each `node_modules` folder by name; not inside `node_modules`, `apps/ui/.next` or the generated contract, and not the folders' modes, which only the server reads), and loads the seven release-folder tools there. A build that added, removed or changed such a file, or changed its mode (for example a rewritten `apps/ui/next-env.d.ts`), is refused here, as the release tool's A6 refuses it on the server. | Fault 2, but only while one of the owner's early allowances is in force (an early allowance lets a package version be used before it is 7 days old, which the package rule otherwise refuses). The report says how many are in force; with none, this check has nothing of that kind to catch. |
| 3. `start-checks` | Starts a throwaway database (PostgreSQL) shaped like the server's to the start checks: the same name, port and cluster name. It applies every database step (migration) of the commit and makes the production logins (their names and roles) with the product's own tool. Then it runs the API's and the runner's own start checks as those logins, not as the database's all-powerful administrator. | Fault 5: the runner's start check expected one database role, and row security gives its login two. |

- **A commit that is too old for a check** gets `not checked` for that check, with the reason. Check 2 says `not checked`
  for any commit from before the release tool shared its build settings (`uiBuildEnvironment`), R22's included.
- **`not checked` never counts as passed.**
- **Check 3 gives the API's logins the three recovery roles** (password reset, backup email, two-step-login recovery),
  as section 3 of the row-security release note (`docs/releases/2026-10-23-row-level-security.md`) says the server's
  deployment does, and its report says so in a line.
- **Its known gap:** on the server, the logins were made by hand, in step B4 of R22's own upload guide (outside this
  repository). So check 3 trusts the product's list of production logins to match the server's, and its report says
  that too.

**What none of the checks covers.** Faults 1, 4 and 6 of 2 November lived in the guide's own steps, on the server's own
folders, and the checker does not run the guide's steps or copy the server. It also does not test the AIs' answers, and
it leaves out the server-only checks that folders belong to root (the server's administrator account). The three
house rules in "A normal release on a hosted base" ("How each step runs") are there for those faults.

**How to read the result.** The report ends with `ALL PASSED` (exit code 0: the number a command hands back when it
ends), or `NOT PASSED` (1). Exit code 2 means the run could not happen at all (a wrong version, a busy Mac, an unknown
commit), with one line saying why. A `NOT PASSED` is a reason to bring the report to the owner before the upload.
`tools/upload-check/README.md` explains each line.

**The proof (2 November 2026).** The checker was run on three commits:

| Commit | What it is | Result |
|---|---|---|
| `f8d39fc26` | the code on the morning of 2 November | `NOT PASSED`: check 1 names the four tools that failed that day (fault 3), and check 3 says `runner login: refused` (fault 5) |
| `af7e457b5` | R22 as uploaded | `NOT PASSED` only because check 2 says `not checked` (too old); checks 1 and 3 pass |
| the checker's own branch tip | the code with the R22 fixes and the checker | `ALL PASSED`: all three checks pass, the website build included, with the early allowances in force that day listed |

## A normal release on a hosted base (since R19, 21 October 2026)

**Since the transition release T, this is the drained recipe of the old layout.** It ran on one fixed unit per
service, the release lock of schema v1 and one `native-plan.json`: R19 and the releases before it. T itself is
uploaded with it one last time, with the changes in "Transition release T (one last drained upload)" below; every
release after T follows "Side-by-side release (from T+1)", or, when its release check says `DRAINED_PATH`,
"Drained upload on the template layout". The scripts here are kept exactly as they ran: they name the fixed units,
`native-plan.json` and the v1 lock, and their `launch-plan` lines have no `--slot`, which today's release tool requires.

**In plain words.** Since 19 October 2026 the preview runs in hosted mode with NETOPIA sandbox billing on
(register 16, "Hosted preview with NETOPIA sandbox billing" above). So every release from then on is a release on a
hosted base. The sequences earlier in this guide were written while the preview ran in local mode, and on this host
three of their habits now go wrong:
- a register plan without the owner's hosted inputs is refused (`HOSTED_BILLING_REQUIRED`), and one with the
  billing-OFF inputs of H6 would switch billing off;
- a release that brings database steps (migrations) has no way back unless a cold copy of the database is taken just
  before them;
- `try-restart` leaves a stopped runner down.

R19 was the first release on the hosted base: dev `d50e33165`, migrations 0121 and 0122, register 17. It ran the order
below with one script per step. Every script worked the first time, and the site was down 11 minutes 38 seconds. This
section is that recipe, written so that any later release can follow it.

**How each step runs.**
- Each step below is one script. It starts with `set -euo pipefail` and reads the release's names file (step A1).
  Run each one on its own, as root, with `bash -s` (R19 sent each file over `ssh … 'sudo -n bash -s' < step.sh` and
  kept its output next to it). Replace `rNN` with the release's number (`r20`, `r21`, …) and fill in the few
  `<…>` values; everything else is derived.
- The last line says `<STEP>_DONE`, or `<STEP>_NOT_DONE: <why>`: then the script has exited 1 at the first surprise.
  After a `_NOT_DONE`, run nothing further: read "The way back" below and decide with the owner.
- Every guard is written `… || { echo "<STEP>_NOT_DONE: …"; exit 1; }`. A bare test inside an `a && b` list does
  not stop a script under `set -e` (R17's `cmp … && echo X` lines did not stop either).
- The scripts print no env value other than `REGISTER_VERSION`, `DEBATEAI_DEPLOYMENT_MODE` and `MAIL_SENDMAIL_PATH`.
- Long steps (A3, A4, A6, A7) run as MAIN-SITE.md's detached run ("How to run a server step"), like every downtime
  step: the step goes on by itself when the ssh window closes, and its log keeps what it printed. R19 ran them with
  `nohup … &`; do not do that any more: the node tools still end when the ssh window closes, and a half-done A3 or A6
  then refuses to run again on what it left.

**Three house rules (from R22's upload, 2 November 2026).** They hold for every recipe in this guide and for every new
upload guide. Each one answers a fault the Mac check ("Before an upload: the Mac check" above) cannot see, because it
lived in a guide's own step on the server's own folders. The blocks R22 stopped on already follow them; the rules are
for every step written from now on.
1. **An option's value goes on one line.** When a step hands a file's contents to a tool as an option's value, it takes
   the line breaks and tabs out first (`tr -d '\n\r\t' < <file>`, or `jq -c` for JSON). The release tools refuse any
   control character in a value. That was fault 1, which stopped R22 at its register plan (A8). The fixed form is in
   the `native-plan --operation plan` row of "Commands" and in SV1's `LG` and `SHAPE` lines.
2. **After starting a service, wait for its own sign that it is ready, with a time limit, before checking it; and read
   a check file the way it is written.** `active` from systemd (the server's service manager) only says the process
   started. Wait in a loop for the sign the service itself gives (its start line in the journal, its socket, its
   answer on its address), give up after a stated time, and stop the step with `_NOT_DONE` then; a hand-run step
   reads the check after the loop instead. When a tool writes
   several lines, read the one that holds the answer, not the whole file. That was fault 6, which stopped R22 at its
   Perplexity step. The fixed form is in steps 7 and 8 of `deploy/preview-gate/v3/README-perplexity.md` (a 30-second
   wait for the socket, and the probe's last line read with `tail -n 1`). B6's wait of up to 4 minutes for the API's
   start line follows the same rule.
3. **In an upload with downtime, no step relies on a folder or file that only a release's first start creates.** A step
   that runs before the first start (a check, a settings step) makes what it needs itself, the same way the start does
   (same owner, same permissions), or it moves after the start. That was fault 4, the settings check; the fixed form is
   item 4 of "The first upload with this change (T+1)", where the check now makes the release's
   `lifecycle-current-<label>` folder itself.

**The plan's inputs on this host never change** (the owner's, 14 and 19 October 2026). The hosted kit rebuilds
billing, the ceilings and the answer checker from the plan every time, never from the base:

```sh
HB_ON="$(jq -c '.billing="on"' /etc/debateai-v3-preview/hosted-billing-v1.json)"
```

- Every plan carries `--hosted-billing "$HB_ON" --checker deepseek --deepseek-enabled-on-gate yes`.
- Never H6's billing-OFF JSON: the delta would show `billingPolicy` switching billing off.
- Never without the checker flags: the delta would show the answer checker going back to GLM (`evaluatorRoleRef`,
  `storyCheckerRoleRef`).
- Leave out `--role-rotation` (rotation stays on), `--call-concurrency` (the row is carried from the base) and
  `--debate-shape`. Add `--length-guidance` only when the owner chose it for this release (R19 had none).

**The traps** (each one stopped, or nearly stopped, an earlier release):
- **`nat` always exits 0.** It prints `exit N` and returns 0 itself, so `put … && nat …` never stops on a refusal.
  Take its line and test it: `OUT=$(nat "$F"); [ "$OUT" = "exit 0" ] || { …; exit 1; }`.
- **A pin writes `pinnedAt`.** After a re-pin the lock is never byte-equal to its copy. Compare it without the pin
  times: `diff <(jq -S 'del(.services[].pinnedAt)' "$S/release-lock.before.json") <(jq -S 'del(.services[].pinnedAt)' "$LOCK")`.
- **The build roster is `all-models`**, the list in `ui.env` (Free and Premium list all five AIs, Haiku
  included). It is not `multi-model`, which hashes to `f6b1851e…`: the UI start-up check would refuse that build.
- **Skip the runner's prepare-only check** (`launch-runner.mjs --plan` without `--start`). It refuses a database
  proof older than 180 seconds, and the launch plans take longer than that to make. The real start makes a fresh
  proof.
- **With a migration pending, `verify`, `publish` and every start refuse.** So B3 comes before B4 and before any
  start. `plan` (A8) is not affected: it composes from the code and the sealed base (R19 planned with 0121 and 0122
  pending).
- **0122 must be in before the first start of R3+ code.** Every map read of R3+ code (R19 and later) joins
  `core.map_item_rests_on`, which 0122 makes: without it every debate page fails. In general, a release's
  migrations go in before its first start.
- Also: a runner from before #177 (R18 and older) reports `failed` after a planned stop and sends one false "runner
  failed" email. R19 and later exit 0 on a planned stop, so they show `inactive`. Accept both as "stopped".
- Also: the API writes `PREVIEW_API_STARTED` only after its launcher has re-hashed the release, a minute or more after
  `systemctl start`. Wait for it (B6 waits up to 4 minutes); do not read the journal at once.

**The order, and the way back from each point.**

| Step | What | The site | The way back from here |
|---|---|---|---|
| A0 | preflight (read-only) | up | nothing to undo |
| A1 | names file, archive `$S`, the copies the way back needs | up | nothing to undo |
| A2 | package: bundle, reference clone, six folders | up | nothing to undo |
| A3 | dependencies: a store copy with the new lockfile packages, then `downloaded 0` in all six | up | nothing to undo |
| A4-A7 | manifests, build values, two UI builds, verify and digest | up | nothing to undo |
| A8 | register plan and proposal (read-only) | up | the live verify plan is put back at once |
| A9 | the owner reads the delta; their yes names its `deltaSha256` | up | – |
| A10 | gate files: hash check | up | – |
| Practice | on the Mac, `--register-next` with the plan's flags | up | none (a throwaway database) |
| B0 | preflight again, right before the downtime | up | – |
| B1 | stop the runner, the backup timer, the website, the API | **down** | rbA: start the old release as it was |
| B2 | cold copy of the database cluster | down | rbA |
| B3 | migrations (`apply-and-plan`) | down | **only the cold copy: rbB** |
| B4 | publish with the owner's yes; verify plan, first proof, three launch plans | down | rbB |
| B5 | the two env edits | down | rbB |
| B6 | pin three; start the API, then the website (the downtime ends), then the backup timer | up | rbB |
| B7 | start the runner by hand | up | rbB |
| B8 | checks (read-only) | up | rbB |

- **Phase B needs the owner's yes, fresh in the live chat right before B1.** It names:
  - the downtime;
  - the cold copy;
  - the migrations by number;
  - the publish with the delta hash;
  - the switch to the new commit.

  R19's was: "Yes, upload R19 to the test site now: stop the services, take the cold copy of the database, apply
  migrations 0121 and 0122, publish register 17 with delta cde2b04a…, switch to d50e33165 and start everything again."
- **A release that adds no migration** skips B3 only (B3 then prints `B3_SKIPPED` and changes nothing). Keep B2: it
  takes seconds, and it keeps rbB possible after the publish.

### A0. Preflight (read-only)

```sh
set -euo pipefail
# A0: preflight. Reads only; runs before the names file exists.
E=/etc/debateai-v3-preview/auth-dev-v1; NP=$E/native-plan.json; LOCK=/etc/debateai-v3-preview/lifecycle/release-lock.json
psqlq() { runuser -u postgres -- /usr/lib/postgresql/18/bin/psql -h /run/debateai-v3-preview/postgresql -p 5434 -d debateai -XAt -c "$1"; }
gs() { /usr/bin/python3 -I "$1/preview_budget_authority.py" status --private "$2"; }
date -u
[ "$(psqlq "SELECT count(*) FROM core.work_item WHERE state IN ('READY', 'CLAIMED')")" = 0 ] || { echo "A0_NOT_DONE: a debate is queued or running"; exit 1; }
echo "ledger $(psqlq "SELECT count(*)||'|'||max(name) FROM public.debateai_schema_migration")"
V0=$(psqlq "SELECT register_version FROM register.register_version ORDER BY register_version DESC LIMIT 1") || { echo "A0_NOT_DONE: the database is unreadable"; exit 1; }; echo "register $V0"
for F in api.env runner.env; do [ "$(grep -c "^REGISTER_VERSION=$V0\$" "$E/$F")" = 1 ] && [ "$(grep -c '^DEBATEAI_DEPLOYMENT_MODE=hosted$' "$E/$F")" = 1 ] || { echo "A0_NOT_DONE: $F is not hosted on register $V0"; exit 1; }; done
[ "$(jq -r .operation "$NP")" = verify ] && [ "$(jq -r '.hostedBilling.billing // "none"' "$NP")" = on ] || { echo "A0_NOT_DONE: native-plan.json is not a billing-on verify plan"; exit 1; }
jq -r '.services | to_entries[] | "\(.key) \(.value.sourceRevision) v\(.value.publication.registerVersion) \(.value.basePlan.path)"' "$LOCK"
[ "$(jq -r '[.services[].publication.registerVersion] | unique | join(" ")' "$LOCK")" = "$V0" ] || { echo "A0_NOT_DONE: the lock's three plans are not all on register $V0"; exit 1; }
[ "$(psqlq "SELECT pg_has_role('debateai_prod_api_runtime','debateai_billing_runtime','MEMBER')")" = t ] || { echo "A0_NOT_DONE: the API's login is not a billing member (H0)"; exit 1; }
for P in /opt/debateai-v3-preview/operator/deepinfra-budget-v3:/var/lib/debateai-v3-preview/provider-deepinfra-authority-v3 /opt/debateai-v3-preview/operator/anthropic-budget-v1:/var/lib/debateai-v3-preview/provider-anthropic-authority-v1; do
  J=$(gs "${P%%:*}" "${P#*:}") || { echo "A0_NOT_DONE: a gate's status is unreadable"; exit 1; }; echo "$(basename "${P%%:*}") $(jq -c '{state,in_flight,today_spend_usd}' <<<"$J")"
  [ "$(jq -r .state <<<"$J")" = active ] && [ "$(jq -r .in_flight <<<"$J")" = 0 ] || { echo "A0_NOT_DONE: a gate is not active, or has a call in flight"; exit 1; }
done
for U in api ui runner provider-budget anthropic-budget postgresql hatchet hatchet-gateway turnstile egress; do systemctl show -p Id -p ActiveState -p NRestarts debateai-preview-$U | tr '\n' ' '; echo; done
AV=$(df --output=avail -BG / | tail -1 | tr -dc 0-9); echo "disk free ${AV} GB"
[ "$AV" -ge 15 ] || { echo "A0_NOT_DONE: less than 15 GB free (R19 used about 4 GB)"; exit 1; }
echo A0_DONE
```

R19 (21 October 2026): unfinished 0, ledger `139|0120_reply_measures.sql`, register 16, the lock's three
`…-billing-on` plans of R18, both gates active with nothing in flight, 35 GB free.

### A1. Names, the archive `$S` and the copies the way back needs

The old release is the one the lock names now: its folders, commit and plans are read from the lock, never typed.
`OSTORE` is the pnpm store the live release installed from. R19 made its own copy,
`/opt/debateai-v3-preview/artifacts/auth-dev-d50e33165-r19-v1/pnpm-store`. A release that made no copy installed
from the one before it.

```sh
set -euo pipefail
# A1: this release's names file, its archive folder S, and the copies the way back needs. Nothing live changes.
NN=rNN                                                    # this release's number, e.g. r20
REV='<the full 40-character dev commit>'                  # on the Mac: git fetch origin dev && git rev-parse refs/remotes/origin/dev
OSTORE='<the pnpm store the live release installed from>'
LOCK=/etc/debateai-v3-preview/lifecycle/release-lock.json; E=/etc/debateai-v3-preview/auth-dev-v1; NP=$E/native-plan.json
NAMES=/root/preview-archive/$NN-names.sh; SP=/root/preview-archive/$NN-S.txt
psqlq() { runuser -u postgres -- /usr/lib/postgresql/18/bin/psql -h /run/debateai-v3-preview/postgresql -p 5434 -d debateai -XAt -c "$1"; }
[ ! -e "$NAMES" ] && [ ! -e "$SP" ] || { echo "A1_NOT_DONE: $NAMES or $SP exists (look first)"; exit 1; }
printf '%s\n' "$NN" | grep -qxE 'r[0-9]+' && printf '%s\n' "$REV" | grep -qxE '[0-9a-f]{40}' || { echo "A1_NOT_DONE: NN or REV is not filled in"; exit 1; }
[ -d "$OSTORE/v11" ] || { echo "A1_NOT_DONE: OSTORE is not a pnpm store"; exit 1; }
OCAPI=$(jq -r .services.api.sourceRoot "$LOCK"); OCUI=$(jq -r .services.ui.sourceRoot "$LOCK"); OCRUN=$(jq -r .services.runner.sourceRoot "$LOCK")
OREV=$(jq -r .services.api.sourceRevision "$LOCK"); OLABEL=${OCAPI#/opt/debateai-v3-preview/releases/auth-dev-candidate-}; OLABEL=${OLABEL%-api}
OPLANS=$(dirname "$(jq -r .services.api.basePlan.path "$LOCK")")
[ "$OCUI" = "/opt/debateai-v3-preview/releases/auth-dev-candidate-$OLABEL-ui" ] && [ "$OCRUN" = "/opt/debateai-v3-preview/releases/auth-dev-candidate-$OLABEL-runner" ] && [ "$(jq -r '[.services[].sourceRevision] | unique | length' "$LOCK")" = 1 ] || { echo "A1_NOT_DONE: the lock's three services are not one release"; exit 1; }
for F in api ui runner; do [ "$(jq -r ".services.$F.basePlan.path" "$LOCK")" = "$OPLANS/$F-launch.json" ] || { echo "A1_NOT_DONE: the lock's $F plan is not in $OPLANS"; exit 1; }; done
[ "$(jq -r .operation "$NP")" = verify ] && [ "$(jq -r .sourceRevision "$NP")" = "$OREV" ] && [ "$REV" != "$OREV" ] || { echo "A1_NOT_DONE: native-plan.json is not the live release's verify plan, or REV is the live release"; exit 1; }
LABEL=${REV:0:9}-$NN-v1
[ ! -e "/opt/debateai-v3-preview/artifacts/auth-dev-$LABEL" ] && [ ! -e "/opt/debateai-v3-preview/releases/auth-dev-candidate-$LABEL-api" ] || { echo "A1_NOT_DONE: this release's artifacts folder or folders exist"; exit 1; }
[ -d "/opt/debateai-v3-preview/artifacts/auth-dev-$OLABEL/source-reference" ] || { echo "A1_NOT_DONE: the old release's reference clone is missing"; exit 1; }
S=/root/preview-archive/$NN-$(date -u +%Y%m%dT%H%M%SZ)
install -d -o root -g root -m 0700 "$S"
umask 077
printf '%s\n' "$S" > "$SP"
{ printf 'REV=%s\nLABEL=%s\nOREV=%s\nOLABEL=%s\nOCAPI=%s\nOCUI=%s\nOCRUN=%s\nOPLANS=%s\nOSTORE=%s\nS=$(cat %s)\n' "$REV" "$LABEL" "$OREV" "$OLABEL" "$OCAPI" "$OCUI" "$OCRUN" "$OPLANS" "$OSTORE" "$SP"
  cat <<'EOF'
umask 022
RELS=/opt/debateai-v3-preview/releases
R=$RELS
ART=/opt/debateai-v3-preview/artifacts/auth-dev-$LABEL
OART=/opt/debateai-v3-preview/artifacts/auth-dev-$OLABEL
CAPI=$RELS/auth-dev-candidate-$LABEL-api
CUI=$RELS/auth-dev-candidate-$LABEL-ui
CRUN=$RELS/auth-dev-candidate-$LABEL-runner
STORE=$ART/pnpm-store
N=/opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node
L=/opt/debateai-v3-preview/operator/lifecycle-v1/dialectical-engine/deploy/preview-lifecycle/v1
E=/etc/debateai-v3-preview/auth-dev-v1
NP=$E/native-plan.json
LOCK=/etc/debateai-v3-preview/lifecycle/release-lock.json
AU=$(systemctl show -p User --value debateai-preview-api); AGRP=$(id -gn "$AU")
HB_ON="$(jq -c '.billing="on"' /etc/debateai-v3-preview/hosted-billing-v1.json)"
GD=/opt/debateai-v3-preview/operator/deepinfra-budget-v3
PD=/var/lib/debateai-v3-preview/provider-deepinfra-authority-v3
GAN=/opt/debateai-v3-preview/operator/anthropic-budget-v1
PAN=/var/lib/debateai-v3-preview/provider-anthropic-authority-v1
rel() { /usr/bin/env -i PATH=/usr/local/bin:/usr/bin:/bin TZ=UTC /opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node "$CAPI/dialectical-engine/deploy/preview-release/v1/release-artifacts.mjs" "$@"; }
nat() { ( cd "$CAPI/dialectical-engine" && /bin/sh -c 'exec 5<&0; p=$1; shift; printf %s "$p" 5<&- | "$@" 3<&0 0<&5 5<&-' sh '{"peerUrl":"postgresql://postgres@localhost/debateai?host=/run/debateai-v3-preview/postgresql&port=5434"}' /usr/sbin/runuser -u postgres -- /usr/bin/env -i PATH=/opt/debateai-toolchain/node-v26.8.2-linux-x64/bin:/usr/local/bin:/usr/bin:/bin LANG=C.UTF-8 LC_ALL=C.UTF-8 TZ=UTC /opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node "$CAPI/dialectical-engine/deploy/preview-auth-dev/v1/native-operator.mjs" --credential-fd 3 < /dev/null > "$1" ); echo "exit $?"; }
put() { install -o root -g root -m 0644 "$1" "$NP.new" && mv "$NP.new" "$NP" && cmp "$1" "$NP"; }
psqlq() { runuser -u postgres -- /usr/lib/postgresql/18/bin/psql -h /run/debateai-v3-preview/postgresql -p 5434 -d debateai -XAt -c "$1"; }
pre() { /usr/bin/env -i PATH=/usr/sbin:/usr/bin:/sbin:/bin /opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node "$L/prestart.mjs" "$@"; }
gs() { /usr/bin/python3 -I "$1/preview_budget_authority.py" status --private "$2"; }
EOF
} > "$NAMES"
chmod 0600 "$NAMES" "$SP"
. "$NAMES"
umask 077
cp -p "$E/api.env" "$S/api.env.before"; cp -p "$E/runner.env" "$S/runner.env.before"; cp -p "$E/ui.env" "$S/ui.env.before"
chmod 0600 "$S/api.env.before" "$S/runner.env.before" "$S/ui.env.before"
cp -p "$LOCK" "$S/release-lock.before.json"
cp -a "$NP" "$S/native-plan.before.json"
jq -r '.services.api.basePlan.path, .services.ui.basePlan.path, .services.runner.basePlan.path' "$LOCK" > "$S/old-plans.txt"
( cd /etc/systemd/system && tar -czf "$S/systemd-before.tgz" debateai-preview-* )
psqlq "SELECT count(*)||'|'||max(name) FROM public.debateai_schema_migration" > "$S/ledger-before"
psqlq "SELECT register_version FROM register.register_version ORDER BY register_version DESC LIMIT 1" > "$S/register-before"
umask 022
cmp -s "$S/native-plan.before.json" "$NP" && cmp -s "$S/release-lock.before.json" "$LOCK" && cmp -s "$S/api.env.before" "$E/api.env" && cmp -s "$S/runner.env.before" "$E/runner.env" && cmp -s "$S/ui.env.before" "$E/ui.env" || { echo "A1_NOT_DONE: a copy differs from the live file"; exit 1; }
echo "S=$S ART=$ART old release $OLABEL, its plans in $OPLANS; ledger $(cat "$S/ledger-before"), register $(cat "$S/register-before")"
echo A1_DONE
```

Every later step starts with these two lines:

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
```

### A2. Package

On the Mac (changes no checkout): a bundle of dev since the live release, and its sha256. `OREV` is the live
release's commit. On the template layout (side by side and drained) read it from the names file SB1 wrote, in a root
shell on the server, and type it on the Mac: `sed -n 's/^OREV=//p' /root/preview-archive/rNN-names.sh` (rNN is this
upload's number). On the old layout it is the commit A0 printed for the lock's three plans. The bundle carries dev as
it is now; the server's A2 checks out exactly `REV` from it, so `REV` (the 40-character commit SB1 took) must be on dev
already.

```sh
OREV='<the live release commit: the OREV line of the names file>'
git fetch origin dev && git bundle create "$TMPDIR/rNN.bundle" refs/remotes/origin/dev "^$OREV" && git bundle verify "$TMPDIR/rNN.bundle" && shasum -a 256 "$TMPDIR/rNN.bundle"
```

Copy it to the server (R19: `/home/ubuntu/r19-d50e33165.bundle`), then:

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# A2: the bundle checked, the reference clone at REV, the new migrations listed, six release folders by git archive.
BUN='<the path of the bundle on the server>'; BSHA='<the sha256 the Mac printed>'
[ "$(sha256sum "$BUN" | cut -d' ' -f1)" = "$BSHA" ] || { echo "A2_NOT_DONE: the bundle is not the Mac's"; exit 1; }
[ ! -e "$ART" ] || { echo "A2_NOT_DONE: $ART exists"; exit 1; }
install -d -o root -g root -m 0755 "$ART"
git clone -q --no-checkout "$OART/source-reference" "$ART/source-reference"
git -C "$ART/source-reference" fetch -q "$BUN" refs/remotes/origin/dev
git -C "$ART/source-reference" checkout -q --detach "$REV"
[ "$(git -C "$ART/source-reference" rev-parse HEAD)" = "$REV" ] && [ -z "$(git -C "$ART/source-reference" status --porcelain --untracked-files=no)" ] || { echo "A2_NOT_DONE: the reference clone is not clean at REV"; exit 1; }
git -C "$ART/source-reference" merge-base --is-ancestor "$OREV" HEAD || { echo "A2_NOT_DONE: REV is not built on the live release"; exit 1; }
git -C "$ART/source-reference" diff --name-only --no-renames --diff-filter=A "$OREV" "$REV" -- 'dialectical-engine/migrations/[0-9]*.sql' | sed 's#.*/##' > "$S/new-migrations.txt"
echo "new migrations: $(tr '\n' ' ' < "$S/new-migrations.txt")"
echo "package files changed:"; git -C "$ART/source-reference" diff --name-only "$OREV" "$REV" -- '*package.json' dialectical-engine/pnpm-workspace.yaml dialectical-engine/pnpm-lock.yaml
echo "gate and lifecycle files changed (A10):"; git -C "$ART/source-reference" diff --name-only "$OREV" "$REV" -- dialectical-engine/deploy/preview-gate dialectical-engine/deploy/preview-lifecycle dialectical-engine/packages/providers/ops
# A10's gate files among them: every file under deploy/preview-gate except a guide (*.md) and the removed Amazon gate's own files, and the two gate files under packages/providers/ops.
echo "gate files changed (A10: piece 1 when any): $(git -C "$ART/source-reference" diff --name-only "$OREV" "$REV" -- dialectical-engine/deploy/preview-gate dialectical-engine/packages/providers/ops/preview_budget_authority.py dialectical-engine/packages/providers/ops/preview_budget_helper.py | grep -vE '\.md$|/bedrock_addresses\.py$|/debateai-preview-bedrock-[a-z-]+\.(service|timer)$|/50-bedrock-gate\.conf$' | tr '\n' ' ' || true)"
for KIND in candidate fallback; do for ROLE in api ui runner; do
  D=$RELS/auth-dev-$KIND-$LABEL-$ROLE
  [ ! -e "$D" ] || { echo "A2_NOT_DONE: $D exists"; exit 1; }
  install -d -o root -g root -m 0755 "$D"
  git -C "$ART/source-reference" archive --format=tar "$REV" | tar -x -C "$D" --no-same-owner
  chown -R root:root "$D"; find "$D" -type d -exec chmod go-w {} +; find "$D" -type f -exec chmod go-w {} +
done; done
echo A2_DONE
```

`$S/new-migrations.txt` decides B3: R19's held `0121_engine_verdict.sql` and `0122_engine_map_check.sql`. An empty
file means no B3.

If A2 stops after it made `$ART` (for example `the reference clone is not clean at REV`, or `REV is not built on the
live release` because the bundle was made from another `OREV`), `$ART` is left half made and the next run stops on
`$ART exists`. Move it aside into the upload's archive, never delete it, then make the bundle again on the Mac and run
A2 again: `mv "$ART" "$S/art-failed-$(date -u +%Y%m%dT%H%M%SZ)"` (in a root shell with the names file read). A stop on
one of the six release folders (`... exists`) needs the same for that folder: ask.

### A3. Dependencies: a store copy, then offline

When `pnpm-lock.yaml` changed since the live release (A2 lists it), the store the live release installed from lacks
the new packages, and the offline install fails. R17 (for `eld`) and R19 (five packages, `follow-redirects` 1.16.1
among them) solved it the same way:
1. copy that store, and never touch the original;
2. run ONE online install against the copy, in a separate fill folder (pnpm checks every new download against the
   lockfile's sha512);
3. install all six folders offline from the copy.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# A3: store copy, one online fill against the copy, then the six folders offline (downloaded 0), then generate:contract.
[ "$(df --output=avail -BG / | tail -1 | tr -dc 0-9)" -ge 15 ] || { echo "A3_NOT_DONE: less than 15 GB free"; exit 1; }
[ ! -e "$STORE" ] && [ ! -e "$ART/store-fill" ] || { echo "A3_NOT_DONE: this release's store or fill folder exists"; exit 1; }
O0=$(find "$OSTORE" -type f | wc -l)
cp -a "$OSTORE" "$STORE"
install -d -o root -g root -m 0755 "$ART/store-fill"
git -C "$ART/source-reference" archive --format=tar "$REV" dialectical-engine | tar -x -C "$ART/store-fill" --no-same-owner
( cd "$ART/store-fill/dialectical-engine" && umask 022 && /usr/bin/env -i PATH=/usr/local/bin:/usr/bin:/bin CI=true NEXT_TELEMETRY_DISABLED=1 TZ=UTC PNPM_CONFIG_STORE_DIR="$STORE" /usr/local/bin/node tools/source-map-hotfix.mjs install ) > "$ART/store-fill-install.log" 2>&1 || { echo "A3_NOT_DONE: the online fill failed (see $ART/store-fill-install.log)"; exit 1; }
echo "fill: $(grep -oE 'resolved [0-9]+, reused [0-9]+, downloaded [0-9]+, added [0-9]+, done' "$ART/store-fill-install.log" | tail -n 1)"
[ "$(find "$OSTORE" -type f | wc -l)" = "$O0" ] || { echo "A3_NOT_DONE: the old store changed"; exit 1; }
for D in "$RELS"/auth-dev-*-"$LABEL"-*; do
  G="$ART/$(basename "$D")"
  ( cd "$D/dialectical-engine" && umask 022 && /usr/bin/env -i PATH=/usr/local/bin:/usr/bin:/bin CI=true NEXT_TELEMETRY_DISABLED=1 TZ=UTC PNPM_CONFIG_OFFLINE=true PNPM_CONFIG_STORE_DIR="$STORE" /usr/local/bin/node tools/source-map-hotfix.mjs install ) > "$G-install.log" 2>&1 || { echo "A3_NOT_DONE: the offline install failed in $D"; exit 1; }
  [ "$(grep -oE 'downloaded [0-9]+, added [0-9]+, done' "$G-install.log" | tail -n 1 | cut -d, -f1)" = "downloaded 0" ] || { echo "A3_NOT_DONE: $D did not install with downloaded 0"; exit 1; }
  ( cd "$D/dialectical-engine" && umask 022 && /usr/bin/env -i PATH=/usr/local/bin:/usr/bin:/bin CI=true TZ=UTC /usr/local/bin/node tools/source-map-hotfix.mjs generate ) > "$G-generate.log" 2>&1 || { echo "A3_NOT_DONE: generate:contract failed in $D"; exit 1; }
  echo "$(basename "$D"): $(grep -oE 'resolved [0-9]+, reused [0-9]+, downloaded [0-9]+, added [0-9]+, done' "$G-install.log" | tail -n 1)"
done
[ "$(sha256sum "$RELS"/auth-dev-*-"$LABEL"-*/dialectical-engine/packages/contract/generated/openapi.json | cut -d' ' -f1 | sort -u | wc -l)" = 1 ] || { echo "A3_NOT_DONE: the six openapi.json differ"; exit 1; }
echo A3_DONE
```

- R19's fill printed `resolved 446, reused 441, downloaded 5`, and then all six printed `downloaded 0`.
- pnpm 11 keeps its index in one file, `v11/index.db`, and the server has no `sqlite3`. So name the new packages from
  the lockfile diff on the Mac.
- When the lockfile did not change, skip the copy and the fill. Install from `$OSTORE` directly: put `$OSTORE` for
  `$STORE` in the offline line, as R18 did. Such a release has no store of its own: the next upload's SB1 then takes
  the store this upload's names file names, and SB15 does not archive the release that holds it.

### A4-A7. Manifests, build values, UI builds, verify

These are steps 2 to 5 of "Operator sequence for one release" above, as four scripts that read the names file: A4 the
six source manifests, A5 the build values, A6 the two website builds, A7 the checks and the operator digest. Each
`--out` goes to `$ART`. One thing differs from that sequence: **the model list is `all-models`**, so `--models
all-models` goes to `build-env` and to both `ui-build`s. Both also take `--release-key "$KEY"`, where `KEY` is `r<the
register version this release will publish, one above A1's>-<first 12 hex of REV>`: the names file's `KEY` on the
template layout (SB1 writes it), else A5 and A6 work it out the same way. On the template layout (side by side and
drained) SB1b takes A5's place, so the order there is A4, SB1b, A6, A7. Run A4, A6 and A7 as detached runs (A6 takes
about 20 minutes).

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# A4: source manifests for the six release folders (step 2 of "Operator sequence for one release"). Nothing live changes.
for KIND in candidate fallback; do for ROLE in api ui runner; do
  [ ! -e "$ART/$KIND-$ROLE-source.json" ] || { echo "A4_NOT_DONE: $ART/$KIND-$ROLE-source.json exists (look first)"; exit 1; }
done; done
for KIND in candidate fallback; do for ROLE in api ui runner; do
  rel source-manifest --repository "$ART/source-reference" --root "$RELS/auth-dev-$KIND-$LABEL-$ROLE" --role "$ROLE" --out "$ART/$KIND-$ROLE-source.json" || { echo "A4_NOT_DONE: source-manifest refused for $KIND $ROLE (the line above)"; exit 1; }
done; done
echo A4_DONE
```

Expect six lines `{"path":…,"sha256":…,"bytes":…}`, then `A4_DONE`. A4 never writes over a manifest: after a stop,
move the manifests it did write (`$ART/*-source.json`) into `$S`, never delete them, then run A4 again.

On the old layout, the build values against the shared `ui.env` by hash (on the template layout, SB1b instead):

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# A5: the public build values of the all-models list against ui.env, by hash only.
[ ! -e "$S/build-env-all-models.json" ] || { echo "A5_NOT_DONE: an earlier build-env output exists"; exit 1; }
KEY="r$(( $(cat "$S/register-before") + 1 ))-${REV:0:12}"
rel build-env --models all-models --release-key "$KEY" > "$S/build-env-all-models.json"
for K in NODE_ENV PUBLIC_APP_URL NEXT_PUBLIC_PREVIEW_FREE_MODEL_IDS_JSON TURNSTILE_SITE_KEY; do
  T=$(jq -r --arg k "$K" '.values[$k].sha256' "$S/build-env-all-models.json"); U=$(sed -n "s/^$K=//p" "$E/ui.env" | tr -d '\n' | sha256sum | cut -d' ' -f1)
  echo "$K tool ${T:0:16} ui.env ${U:0:16}"; [ "$T" = "$U" ] || { echo "A5_NOT_DONE: $K differs from ui.env"; exit 1; }
done
# RELEASE_KEY: the new release's key, not the shared ui.env's (that is the live release's); its own ui-<label>.env gets it when derived.
[ "$(jq -r '.values.RELEASE_KEY.value' "$S/build-env-all-models.json")" = "$KEY" ] || { echo "A5_NOT_DONE: build-env did not print this release's key"; exit 1; }
echo A5_DONE
```

A6, the two builds. Each build's output goes into its own log in `$ART`; the script prints each build's exit code and
the log's last line:

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# A6: the website built in the candidate and the fallback folder (step 4 of "Operator sequence for one release"), with the all-models list and this release's key. Nothing live changes.
[ -n "${KEY:-}" ] || KEY="r$(( $(cat "$S/register-before") + 1 ))-${REV:0:12}"
for KIND in candidate fallback; do
  [ -s "$ART/$KIND-ui-source.json" ] || { echo "A6_NOT_DONE: $ART/$KIND-ui-source.json is missing (A4 first)"; exit 1; }
  [ ! -e "$ART/$KIND-ui-build.json" ] || { echo "A6_NOT_DONE: $ART/$KIND-ui-build.json exists (look first)"; exit 1; }
done
for KIND in candidate fallback; do
  RC=0; rel ui-build --source "$ART/$KIND-ui-source.json" --models all-models --release-key "$KEY" --out "$ART/$KIND-ui-build.json" > "$ART/$KIND-ui-build.log" 2>&1 || RC=$?
  echo "$KIND exit $RC"; tail -n 1 "$ART/$KIND-ui-build.log" | cut -c1-300
  [ "$RC" = 0 ] || { echo "A6_NOT_DONE: the $KIND website build failed (its log: $ART/$KIND-ui-build.log)"; exit 1; }
done
echo A6_DONE
```

Expect `candidate exit 0` and `fallback exit 0`, each with a `{"path":…}` line, then `A6_DONE`. After a stop, ask: the
release tool refuses to build again in a folder that holds a build (`UI_BUILD_EXISTS`).
`PREVIEW_SOURCE_INVENTORY_REFUSED` on the log's last line means the folder is no longer what A4 inventoried: a file
changed after A4, or the build itself added, removed or rewrote a file, or changed a mode, outside `apps/ui/.next`
(such as a rewritten `apps/ui/next-env.d.ts`). The Mac check's check 2 finds the second kind before the upload,
except a write inside a `node_modules` folder, which only the server reads file by file, and a folder (an empty one
too) that the build left writable by group or others: only the server reads folder modes
(`PREVIEW_SOURCE_CUSTODY_REFUSED`).

A7, everything checked again, the builds included, then the operator digest:

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# A7: the six folders and the two builds checked again (step 5 of "Operator sequence for one release"), then the operator digest. Nothing live changes.
for KIND in candidate fallback; do [ -s "$ART/$KIND-ui-build.json" ] || { echo "A7_NOT_DONE: $ART/$KIND-ui-build.json is missing (A6 first)"; exit 1; }; done
V=$ART/a7-verify.out
: > "$V"
for KIND in candidate fallback; do
  rel verify --source "$ART/$KIND-api-source.json" >> "$V" || { tail -n 3 "$V" | cut -c1-300; echo "A7_NOT_DONE: verify refused for $KIND api"; exit 1; }
  rel verify --source "$ART/$KIND-ui-source.json" --ui-build "$ART/$KIND-ui-build.json" >> "$V" || { tail -n 3 "$V" | cut -c1-300; echo "A7_NOT_DONE: verify refused for $KIND ui"; exit 1; }
  rel verify --source "$ART/$KIND-runner-source.json" >> "$V" || { tail -n 3 "$V" | cut -c1-300; echo "A7_NOT_DONE: verify refused for $KIND runner"; exit 1; }
done
cut -c1-400 "$V"
[ "$(grep -c PREVIEW_RELEASE_VERIFIED "$V")" = 6 ] && [ "$(grep -o '"sourceRevision":"[0-9a-f]*"' "$V" | sort -u | wc -l)" = 1 ] && grep -q "\"sourceRevision\":\"$REV\"" "$V" || { echo "A7_NOT_DONE: not six PREVIEW_RELEASE_VERIFIED lines naming REV"; exit 1; }
OD=$(rel operator-digest --source "$ART/candidate-api-source.json") || { echo "A7_NOT_DONE: operator-digest refused (the line above)"; exit 1; }
printf '%s\n' "$OD" | cut -c1-400
echo A7_DONE
```

What to expect: six `PREVIEW_RELEASE_VERIFIED` lines naming `REV`, the operator digest line, then `A7_DONE`.
- The digest changes whenever a file in `deploy/preview-auth-dev/v1` changed.
- `nativeSha256` changes with new migrations.
- On 21 October 2026 the live list hashed to `cd299616…1c27`.

### A8. The register plan and its proposal (read-only; the site stays up)

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# A8: the plan (billing-on inputs, the live checker), the native operator's proposal, the live verify plan put back at once.
[ "$(jq -r .billing <<<"$HB_ON")" = on ] || { echo "A8_NOT_DONE: HB_ON is not the billing-on JSON"; exit 1; }
cmp -s "$S/native-plan.before.json" "$NP" || { echo "A8_NOT_DONE: native-plan.json moved since A1"; exit 1; }
[ "$(psqlq "SELECT count(*) FROM core.work_item WHERE state IN ('READY', 'CLAIMED')")" = 0 ] || { echo "A8_NOT_DONE: a debate is queued or running"; exit 1; }
[ ! -e "$ART/native-plan-plan.json" ] && [ ! -e "$ART/register-proposal.json" ] || { echo "A8_NOT_DONE: an earlier plan or proposal exists (look first)"; exit 1; }
rel native-plan --operation plan --from "$S/native-plan.before.json" --source-manifest "$ART/candidate-api-source.json" --checker deepseek --deepseek-enabled-on-gate yes --hosted-billing "$HB_ON" --out "$ART/native-plan-plan.json" || { echo "A8_NOT_DONE: the release tool refused the plan"; exit 1; }
[ "$(jq -r .operation "$ART/native-plan-plan.json")" = plan ] && [ "$(jq -r '.hostedBilling.billing // "none"' "$ART/native-plan-plan.json")" = on ] || { echo "A8_NOT_DONE: the plan is not a billing-on plan"; exit 1; }
restore() { put "$S/native-plan.before.json" && echo VERIFY_PLAN_RESTORED; }
trap 'restore || echo "VERIFY_PLAN_NOT_RESTORED: put $S/native-plan.before.json back by hand"' EXIT
put "$ART/native-plan-plan.json" || { echo "A8_NOT_DONE: put of the plan failed"; exit 1; }
OUT=$(nat "$ART/register-proposal.json"); echo "nat: $OUT"
trap - EXIT
restore || { echo "A8_NOT_DONE: put $S/native-plan.before.json back by hand"; exit 1; }
[ "$OUT" = "exit 0" ] || { head -c 2000 "$ART/register-proposal.json"; echo; echo "A8_NOT_DONE: the native operator refused the plan"; exit 1; }
sha256sum "$ART/native-plan-plan.json" "$ART/register-proposal.json" > "$S/plan-proposal.sha256"
jq -c '{baseRegisterVersion,addedKeys,changedKeys,removedKeys,deltaSha256}' "$ART/register-proposal.json"
echo A8_DONE
```

`native-plan.json` holds the plan only while `nat` runs (R19: 53 seconds), and the trap puts the live verify plan back
on any exit. A restart's prestart accepts only a verify plan, which is why A8 refuses while a debate is queued or
running.

### A9. The owner reads the delta

Print every entry, old value against new, as step 2 of the publish sequence above does. Then check the rows the
hosted kit must leave alone:

```sh
jq -r '.delta[] | "\(.change) \(.rowKey) (\(.reason))\n  old: \(.oldValueJsonText)\n  new: \(.newValueJsonText)"' "$ART/register-proposal.json"
jq -r '["billingPolicy","costEnvelopePolicy","admissionPolicy","storyCostEnvelopePolicy","evaluatorRoleRef","storyCheckerRoleRef","answerRoleRotationPolicy","callConcurrencyPolicy","debateShapePolicy","lengthGuidancePolicy","engineVersionPolicy"] as $w | def resultonly: .rowKey == "debateShapePolicy" and .change == "changed" and ((.oldValueJsonText // "null" | fromjson) as $o | (.newValueJsonText | fromjson) as $n | ($o | type) == "object" and ($n | type) == "object" and ((($n | keys) - ($o | keys)) as $add | (($add - ["mapStepBounds"]) == ["endGameAttackers"] and ($n.endGameAttackers | type) == "object" and ($n | del(.endGameAttackers) | if ($o | has("mapStepBounds")) then . else del(.mapStepBounds) end) == $o) or ($add == ["endGame"] and $n.endGame == false and ($n | del(.endGame)) == $o))); ([.delta[] | select(resultonly)] | if length == 0 then empty else "debateShapePolicy: only the result policy added (this release'"'"'s code, or the owner'"'"'s results switch): no stop; ENDGAMEPOLICY reads it" end), ([.delta[] | select(.rowKey as $k | $w | index($k)) | select(resultonly | not) | .rowKey] | if length == 0 then "WATCH_LIST_ABSENT" else "STOP: " + join(" ") end)' "$ART/register-proposal.json"
```

- Expect exactly the rows this release's code moves, as the release's own notes list them, plus
  `nodeRuntimeVersion` (its source reference only).
- The second line must print `WATCH_LIST_ABSENT`. A row on that list is there only by an owner decision for this
  release (for example `lengthGuidancePolicy` with `--length-guidance`). Anything else: stop. One change of a watched
  row is never a stop, and it is the only one: the debate shape row gaining exactly the result policy (`endGameAttackers`,
  written by the code of the release that builds results; `mapStepBounds` may come beside it when the active row was
  written without it), or exactly the owner's `"endGame": false`. Then a line before it says `debateShapePolicy: only
  the result policy added …`, the row is left off the watch line, and ENDGAMEPOLICY (after SB3) reads it. The same row
  with anything else changed (the start step too, for example) stays on the watch line.
- R19's delta, on base 16:
  - added `engineContractHash`;
  - changed the judge, conformance, map and serve contract hashes;
  - changed `countryPolicy` (it gained the 24 closed payment regions);
  - changed `nodeRuntimeVersion`;
  - 73 rows; `deltaSha256` `cde2b04ad226cf25d2efb490d427dfb8c27ad9d443b6d7cee67f4367e2548a17`.
- The owner's yes names the printed `deltaSha256`. Re-running `plan` stamps a new time, so it makes a new hash and
  needs a new yes.

### A10. Gate files

Run GATES2 ("Publishing the call-concurrency row", Step 0 above). Both gates' lines must say
`gate code this release; state active`, and the last line `GATES2_DONE`. If A2 listed a changed gate file, stop: that
gate is redeployed first, as `deploy/preview-gate/v3/README.md` says, with the owner's yes. In R19 nothing had changed,
so there was nothing to install. GATES4 checks all five gates instead (DeepInfra, Anthropic, Perplexity, NanoGPT and
OpenAI: "The Amazon Bedrock gate: removed, and the steps every upload keeps"; on the upload that brings the OpenAI gate,
once that gate is installed).

**What a changed gate file is.** A gate file is any file under `deploy/preview-gate/` (v2 and v3: the gates' checks,
watchers, unit files, timers and drop-ins) except a guide (`*.md`) and the removed Amazon gate's own files
(`bedrock_addresses.py`, the `debateai-preview-bedrock-*` unit files and `50-bedrock-gate.conf`), and the two gate files
`packages/providers/ops/preview_budget_authority.py` and `preview_budget_helper.py` (each GO binds their hashes). A
lifecycle file is not one (SB4 reviews those: `LIFE=yes`). A2 prints them on its line "gate files changed (A10: piece 1
when any)"; that line, not the longer "gate and lifecycle files changed (A10)", decides piece 1. **On the upload that removes the Amazon route** the
removal itself changes, under `deploy/preview-gate`, only guides and the removed gate's files: the removed gate's own
guide, `README-nanogpt.md`, `README.md`, `bedrock_addresses.py`, the five `debateai-preview-bedrock-*` unit files and
`debateai-preview.target.d/50-bedrock-gate.conf`; and lifecycle files under `deploy/preview-lifecycle`. None of them is
a file the gates run. **On the upload that brings the OpenAI gate** ("The OpenAI gate: the upload that brings it") the
line is not empty: it lists the two gate files under `packages/providers/ops` (the OpenAI profile, and the OpenAI gate
in the gate program's table of gates), `deploy/preview-gate/v2/gate_watch.py` (the OpenAI gate's notices),
`preview_key.py`, `openai_addresses.py`, the OpenAI gate's own unit files and drop-in, and the older gates' unit files
(each now hides the OpenAI gate's folder and GO). So that upload has piece 1 (every installed gate takes the new gate
files) and README-openai.md's install step 3a (the older units again); GATES4 prints five `this release` lines once the
OpenAI gate is installed. When both changes come in one upload, the OpenAI gate's decides: piece 1 runs.

### The practice (on the Mac; owner rule: before every upload)

Follow `tools/preview-practice/README.md`, "Practising the hosted preview" and its steps S-0 to S-7. Practise on
exactly `REV`, with the live register exported from the server (S-1), and with the plan's own flags (`$D` and `$P`
as in S-5 and S-6). These lines run on the Mac, in S-6's second terminal: the hosted inputs come from S-3b's copy of
the server's file (`$P/hosted-billing.json`, which S-5's `scp` brought down with billing set to off), switched on here
as the server's plan has them.

First `formats`, then the debate (both must pass). Since the settings version carries the line-up, S-2's copy of the
settings has none, so `formats` needs the line-up as a file. The first line writes it from the export (the line-up row
of the export's newest version, the one S-2 reads, with its `kind` left out); it prints `LINE_UP_FILE_WRITTEN`, or
nothing when that version has no line-up row (then S-2 kept the lists in the settings: leave `--line-up` out). Then
S-6's `formats` command, with `--line-up "$P/line-up.json"` added:

```sh
jq -ce '.versions[-1].register_version as $v | [.rows[] | select(.register_version == $v and .row_key == "previewLineUpPolicy") | .value_json | fromjson | del(.kind)] | if length == 1 then {lineUp: .[0]} else empty end' "$P/register-export.json" > "$P/line-up.json" && echo LINE_UP_FILE_WRITTEN
PRACTICE_ACK=spends-real-money PRACTICE_DEEPINFRA_SOCKET="$D/deepinfra.sock" PRACTICE_ANTHROPIC_SOCKET="$D/anthropic.sock" node_modules/.bin/tsx tools/preview-practice/practice.ts formats --settings "$P/settings.env" --gate-status-deepinfra "$P/deepinfra-status.json" --gate-status-anthropic "$P/anthropic-status.json" --line-up "$P/line-up.json" --out "$P/formats-report"
```

Then, after S-3's fresh gate status and its copy down again (S-6 says so), the debate:

```sh
HB_ON="$(jq -c '.billing="on"' "$P/hosted-billing.json")"
PRACTICE_ACK=spends-real-money PRACTICE_DEEPINFRA_SOCKET="$D/deepinfra.sock" PRACTICE_ANTHROPIC_SOCKET="$D/anthropic.sock" node_modules/.bin/tsx tools/preview-practice/practice.ts debate --settings "$P/settings.env" --register-export "$P/register-export.json" --gate-status-deepinfra "$P/deepinfra-status.json" --gate-status-anthropic "$P/anthropic-status.json" --depth 1 --question en-nuclear --register-next --hosted-billing "$HB_ON" --checker deepseek --deepseek-enabled-on-gate yes --transcript --out "$P/debate-report"
```

- Add `--length-policy` if, and only if, the plan carries `--length-guidance`. Add `--shape-policy` if, and only if,
  the plan carries `--debate-shape` (the upload that switches the step before Start on: see SB2).
- **Pass bar** (the owner's):
  - a FAIL is a step that failed for good, or a debate left unfinished;
  - repaired slips, a story served with reservation, slow AIs and one unbilled "too busy" are warnings.
- **The match.** The changed rows the practice prints (and `register.codeNext` in `report.json`) must equal A8's
  `addedKeys` and `changedKeys`, except `nodeRuntimeVersion`: the server measures its source reference again. With
  `--shape-policy`, `debateShapePolicy` is among them on both sides.
- R19's practice: PASS_WITH_WARNINGS, 33 minutes, and the rows matched.

### B0. Preflight again, right before the downtime

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# B0: read-only. Nothing moved since phase A, everything staged is in place, nothing of phase B exists yet, and the
# way back is ready (old plans, old folders, drop-ins, the mail line, Hatchet allowed at the gateway).
REG0=$(cat "$S/register-before")
[ "$(psqlq "SELECT count(*) FROM core.work_item WHERE state IN ('READY', 'CLAIMED')")" = 0 ] || { echo "B0_NOT_DONE: a debate is queued or running"; exit 1; }
[ "$(psqlq "SELECT count(*)||'|'||max(name) FROM public.debateai_schema_migration")" = "$(cat "$S/ledger-before")" ] && [ "$(psqlq "SELECT register_version FROM register.register_version ORDER BY register_version DESC LIMIT 1")" = "$(cat "$S/register-before")" ] || { echo "B0_NOT_DONE: the ledger or the register moved since A1"; exit 1; }
cmp -s "$S/native-plan.before.json" "$NP" && cmp -s "$S/release-lock.before.json" "$LOCK" || { echo "B0_NOT_DONE: native-plan.json or the lock moved since A1"; exit 1; }
for F in api.env runner.env ui.env; do cmp -s "$S/$F.before" "$E/$F" || { echo "B0_NOT_DONE: $F moved since A1"; exit 1; }; done
sha256sum -c --quiet "$S/plan-proposal.sha256" || { echo "B0_NOT_DONE: the plan or the proposal changed since A8"; exit 1; }
for KIND in candidate fallback; do for ROLE in api ui runner; do [ -s "$ART/$KIND-$ROLE-source.json" ] && [ -d "$RELS/auth-dev-$KIND-$LABEL-$ROLE/dialectical-engine" ] || { echo "B0_NOT_DONE: $KIND $ROLE is not staged"; exit 1; }; done; [ -s "$ART/$KIND-ui-build.json" ] || { echo "B0_NOT_DONE: the $KIND UI build is missing"; exit 1; }; done
for F in native-plan-apply-and-plan.json native-plan-publish.json register-published.json native-plan-verify.json native-first-verify.json api-launch.json ui-launch.json runner-launch.json; do [ ! -e "$ART/$F" ] || { echo "B0_NOT_DONE: $F already exists (look first)"; exit 1; }; done
[ ! -e "$S/pg18-cold.sha256" ] || { echo "B0_NOT_DONE: a cold copy already exists in S (look first)"; exit 1; }
[ "$(sed -n 1p "$S/old-plans.txt")" = "$(jq -r .services.api.basePlan.path "$LOCK")" ] && [ "$(sed -n 2p "$S/old-plans.txt")" = "$(jq -r .services.ui.basePlan.path "$LOCK")" ] && [ "$(sed -n 3p "$S/old-plans.txt")" = "$(jq -r .services.runner.basePlan.path "$LOCK")" ] || { echo "B0_NOT_DONE: old-plans.txt is not the lock's three plans"; exit 1; }
for F in $(cat "$S/old-plans.txt"); do [ -s "$F" ] && [ "$(jq -r .publication.registerVersion "$F")" = "$REG0" ] || { echo "B0_NOT_DONE: the old plan $F is missing or not on $REG0"; exit 1; }; done
for D in "$OCAPI" "$OCUI" "$OCRUN"; do [ -d "$D/dialectical-engine" ] || { echo "B0_NOT_DONE: the old release's folder $D is missing"; exit 1; }; done
for U in api ui runner; do [ "$(grep -cF "$OLABEL" /etc/systemd/system/debateai-preview-$U.service.d/zzzzzzzzzz-lifecycle-release.conf || true)" -ge 1 ] || { echo "B0_NOT_DONE: the $U drop-in does not name the old release"; exit 1; }; done
[ "$(grep -c "^MAIL_SENDMAIL_PATH=$OCAPI/dialectical-engine/deploy/preview-auth-dev/v1/mail-handoff.mjs\$" "$E/api.env")" = 1 ] || { echo "B0_NOT_DONE: api.env's mail line does not name the old release once"; exit 1; }
CID=$(docker ps -q --no-trunc --filter label=com.docker.compose.project=debateai-v3-preview --filter label=com.docker.compose.service=hatchet-lite || true)
IP=$(docker inspect "$CID" --format '{{(index .NetworkSettings.Networks "debateai-v3-preview-internal").IPAddress}}' 2>/dev/null || true)
ALLOW=$(systemctl show -p IPAddressAllow --value debateai-preview-hatchet-gateway.service)
[ -n "$CID" ] && [ -n "$IP" ] && echo " $ALLOW " | grep -qF -e " $IP/32 " -e " $IP " || { echo "B0_NOT_DONE: Hatchet's address is unread or not in the gateway's IPAddressAllow (B2 could not start the gateway again)"; exit 1; }
[ "$(gs "$GD" "$PD" | jq -r .state)" = active ] && [ "$(gs "$GAN" "$PAN" | jq -r .state)" = active ] && [ "$(gs "$GD" "$PD" | jq -r .in_flight)" = 0 ] && [ "$(gs "$GAN" "$PAN" | jq -r .in_flight)" = 0 ] || { echo "B0_NOT_DONE: a gate is not active, or has a call in flight"; exit 1; }
echo "new migrations: $(tr '\n' ' ' < "$S/new-migrations.txt"); disk free $(df --output=avail -BG / | tail -1 | tr -dc 0-9) GB"
echo B0_DONE
```

### B1. The downtime starts: stop the runner, the backup timer, the website, the API

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# B1: DOWNTIME START. Guards first (nothing is stopped if one fails), then the four stops.
[ "$(psqlq "SELECT count(*) FROM core.work_item WHERE state IN ('READY', 'CLAIMED')")" = 0 ] || { echo "B1_NOT_DONE: a debate is queued or running (nothing was stopped)"; exit 1; }
cmp -s "$S/native-plan.before.json" "$NP" && cmp -s "$S/release-lock.before.json" "$LOCK" || { echo "B1_NOT_DONE: native-plan.json or the lock moved (nothing was stopped)"; exit 1; }
for F in api.env runner.env ui.env; do cmp -s "$S/$F.before" "$E/$F" || { echo "B1_NOT_DONE: $F moved (nothing was stopped)"; exit 1; }; done
[ "$(gs "$GD" "$PD" | jq -r .in_flight)" = 0 ] && [ "$(gs "$GAN" "$PAN" | jq -r .in_flight)" = 0 ] || { echo "B1_NOT_DONE: a gate has a call in flight (nothing was stopped)"; exit 1; }
date -u +%s >> "$S/downtime-start-epoch"; echo "DOWNTIME START $(date -u)"
for U in debateai-preview-runner debateai-preview-backup.timer debateai-preview-ui debateai-preview-api; do systemctl stop "$U" || { echo "B1_NOT_DONE: systemctl stop $U failed"; exit 1; }; done
RS=$(systemctl is-active debateai-preview-runner || true); echo "runner $RS"
case "$RS" in inactive|failed) ;; *) echo "B1_NOT_DONE: the runner is still $RS"; exit 1;; esac
for U in debateai-preview-ui debateai-preview-api debateai-preview-backup.timer; do [ "$(systemctl is-active "$U" || true)" = inactive ] || { echo "B1_NOT_DONE: $U is not inactive"; exit 1; }; done
[ "$(psqlq "SELECT count(*) FROM core.work_item WHERE state IN ('READY', 'CLAIMED')")" = 0 ] || { echo "B1_NOT_DONE: a debate was admitted during the stop (it would land in the cold copy): ask"; exit 1; }
C=x; for i in $(seq 1 15); do C=$(psqlq "SELECT count(*) FROM pg_stat_activity WHERE datname='debateai' AND backend_type='client backend' AND pid<>pg_backend_pid()"); [ "$C" = 0 ] && break; sleep 2; done
[ "$C" = 0 ] || { echo "B1_NOT_DONE: $C database client(s) still connected"; exit 1; }
echo B1_DONE
```

The runner of R18 and older prints `failed` here and sends one false "runner failed" email. That is the planned
stop.

### B2. The cold copy of the database cluster

This is R17's method (W2-02). After B3 this copy is the only way back.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# B2: stop the gateway, Hatchet, PostgreSQL; tar the data folder and its config into S; check; start them again.
PGP=/var/lib/postgresql/18; SOCK=/run/debateai-v3-preview/postgresql
LEDGER0=$(cat "$S/ledger-before"); REG0=$(cat "$S/register-before")
for U in runner ui api; do case "$(systemctl is-active debateai-preview-$U || true)" in inactive|failed) ;; *) echo "B2_NOT_DONE: $U is running (B1 first)"; exit 1;; esac; done
[ "$(psqlq "SELECT count(*) FROM pg_stat_activity WHERE datname='debateai' AND backend_type='client backend' AND pid<>pg_backend_pid()")" = 0 ] || { echo "B2_NOT_DONE: database clients connected"; exit 1; }
[ ! -e "$S/pg18-v3-preview-cold.tgz" ] && [ ! -e "$S/pg18-v3-preview-config.tgz" ] && [ ! -e "$S/pg18-cold.sha256" ] || { echo "B2_NOT_DONE: an earlier cold copy exists in S (look first)"; exit 1; }
[ "$(psqlq "SELECT count(*)||'|'||max(name) FROM public.debateai_schema_migration")" = "$LEDGER0" ] && [ "$(psqlq "SELECT register_version FROM register.register_version ORDER BY register_version DESC LIMIT 1")" = "$REG0" ] || { echo "B2_NOT_DONE: the ledger or the register moved since A1"; exit 1; }
SIZE=$(du -sm "$PGP/v3-preview" | cut -f1); AVAIL=$(df --output=avail -BM / | tail -1 | tr -dc 0-9)
[ "$AVAIL" -gt $((SIZE * 2 + 2048)) ] || { echo "B2_NOT_DONE: not enough free space for the copy"; exit 1; }
CID0=$(docker ps -q --no-trunc --filter label=com.docker.compose.project=debateai-v3-preview --filter label=com.docker.compose.service=hatchet-lite || true)
IP0=$(docker inspect "$CID0" --format '{{(index .NetworkSettings.Networks "debateai-v3-preview-internal").IPAddress}}' 2>/dev/null || true)
[ -n "$CID0" ] && [ -n "$IP0" ] || { echo "B2_NOT_DONE: the Hatchet container or its address is unread"; exit 1; }
systemctl stop debateai-preview-hatchet-gateway debateai-preview-hatchet debateai-preview-postgresql || { echo "B2_NOT_DONE: a stop failed (look at the three units first)"; exit 1; }
for U in postgresql hatchet hatchet-gateway; do [ "$(systemctl is-active debateai-preview-$U || true)" = inactive ] || { echo "B2_NOT_DONE: $U is not inactive (nothing copied)"; exit 1; }; done
umask 077
tar -C "$PGP" -czf "$S/pg18-v3-preview-cold.tgz" v3-preview || { echo "B2_NOT_DONE: the data tar failed; the database is STOPPED"; exit 1; }
tar -C /etc/debateai-v3-preview -czf "$S/pg18-v3-preview-config.tgz" postgresql || { echo "B2_NOT_DONE: the config tar failed; the database is STOPPED"; exit 1; }
sha256sum "$S/pg18-v3-preview-cold.tgz" "$S/pg18-v3-preview-config.tgz" > "$S/pg18-cold.sha256"
umask 022
sha256sum -c --quiet "$S/pg18-cold.sha256" || { echo "B2_NOT_DONE: the copy does not match its own sha256; the database is STOPPED"; exit 1; }
cat "$S/pg18-cold.sha256"
systemctl start debateai-preview-postgresql || { echo "B2_NOT_DONE: PostgreSQL did not start"; exit 1; }
for i in $(seq 1 30); do /usr/lib/postgresql/18/bin/pg_isready -q -h "$SOCK" -p 5434 && break; sleep 2; done
/usr/lib/postgresql/18/bin/pg_isready -h "$SOCK" -p 5434 || { echo "B2_NOT_DONE: PostgreSQL is not ready"; exit 1; }
[ "$(psqlq "SELECT count(*)||'|'||max(name) FROM public.debateai_schema_migration")" = "$LEDGER0" ] || { echo "B2_NOT_DONE: the ledger changed across the copy"; exit 1; }
systemctl start debateai-preview-hatchet || { echo "B2_NOT_DONE: Hatchet did not start"; exit 1; }
CID=; for i in $(seq 1 30); do CID=$(docker ps -q --no-trunc --filter label=com.docker.compose.project=debateai-v3-preview --filter label=com.docker.compose.service=hatchet-lite || true); [ -n "$CID" ] && break; sleep 2; done
IP=$(docker inspect "$CID" --format '{{(index .NetworkSettings.Networks "debateai-v3-preview-internal").IPAddress}}' || true)
[ "$CID" = "$CID0" ] && [ "$IP" = "$IP0" ] || { echo "B2_NOT_DONE: the Hatchet container or address changed; the gateway is NOT started: stop and ask"; exit 1; }
ALLOW=$(systemctl show -p IPAddressAllow --value debateai-preview-hatchet-gateway.service)
echo " $ALLOW " | grep -qF -e " $IP/32 " -e " $IP " || { echo "B2_NOT_DONE: Hatchet's address is not in the gateway's IPAddressAllow; the gateway is NOT started"; exit 1; }
W=$(/usr/bin/env -i PATH=/usr/local/bin:/usr/bin:/bin /usr/local/bin/node /opt/debateai-v3-preview/operator/gateway/gateway-route-witness.mjs check 2>&1) || { echo "B2_NOT_DONE: the gateway witness check refused (its output stays unprinted: it may name an address); the gateway is NOT started"; exit 1; }
grep -q PASS <<<"$W" || { echo "B2_NOT_DONE: the gateway witness did not say PASS (its output stays unprinted: it may name an address); the gateway is NOT started"; exit 1; }
systemctl start debateai-preview-hatchet-gateway.service || { echo "B2_NOT_DONE: the gateway did not start"; exit 1; }
for U in postgresql hatchet hatchet-gateway; do [ "$(systemctl is-active debateai-preview-$U || true)" = active ] || { echo "B2_NOT_DONE: $U is not active"; exit 1; }; done
echo B2_DONE
```

The witness runs `check` only, never `write`. R19's copy was 18 MB and took 8 seconds.

The witness's output is never printed, here or in any later step that runs it, because it may name an address: a step
prints only that it did not say `PASS`. Root reads the output by running the witness by hand:
`/usr/bin/env -i PATH=/usr/local/bin:/usr/bin:/bin /usr/local/bin/node
/opt/debateai-v3-preview/operator/gateway/gateway-route-witness.mjs check`.

### B3. The migrations

`apply-and-plan` takes `hostedBilling` from `--from`, the live verify plan, and it refuses `--hosted-billing`
(`ARGUMENTS_REFUSED`). It composes no proposal (only `plan` and `publish` compose a settings version): B4 publishes A8's
plan, which the owner approved.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# B3: apply this release's migrations (forward-only). From the native operator's start on, the way back is rbB.
LEDGER0=$(cat "$S/ledger-before"); REG0=$(cat "$S/register-before")
[ -s "$S/new-migrations.txt" ] || { echo "B3_SKIPPED: this release adds no migration"; exit 0; }
for U in runner ui api; do case "$(systemctl is-active debateai-preview-$U || true)" in inactive|failed) ;; *) echo "B3_NOT_DONE: $U is running"; exit 1;; esac; done
for U in postgresql hatchet hatchet-gateway; do [ "$(systemctl is-active debateai-preview-$U || true)" = active ] || { echo "B3_NOT_DONE: $U is not active (B2 not finished)"; exit 1; }; done
sha256sum -c --quiet "$S/pg18-cold.sha256" || { echo "B3_NOT_DONE: no checked cold copy in S (B2 first)"; exit 1; }
cmp -s "$S/native-plan.before.json" "$NP" || { echo "B3_NOT_DONE: native-plan.json is not the live verify plan"; exit 1; }
[ "$(psqlq "SELECT count(*)||'|'||max(name) FROM public.debateai_schema_migration")" = "$LEDGER0" ] && [ "$(psqlq "SELECT register_version FROM register.register_version ORDER BY register_version DESC LIMIT 1")" = "$REG0" ] || { echo "B3_NOT_DONE: the ledger or the register moved"; exit 1; }
[ ! -e "$ART/native-plan-apply-and-plan.json" ] && [ ! -e "$ART/native-apply-and-plan.json" ] || { echo "B3_NOT_DONE: earlier apply-and-plan files exist (look first)"; exit 1; }
rel native-plan --operation apply-and-plan --from "$S/native-plan.before.json" --source-manifest "$ART/candidate-api-source.json" --out "$ART/native-plan-apply-and-plan.json" || { echo "B3_NOT_DONE: the release tool refused the plan (nothing applied)"; exit 1; }
[ "$(jq -r .operation "$ART/native-plan-apply-and-plan.json")" = apply-and-plan ] && [ "$(jq -r .sourceRevision "$ART/native-plan-apply-and-plan.json")" = "$REV" ] && [ "$(jq -r '.hostedBilling.billing // "none"' "$ART/native-plan-apply-and-plan.json")" = on ] || { echo "B3_NOT_DONE: the plan is not this release's billing-on apply-and-plan (nothing applied)"; exit 1; }
restore() { put "$S/native-plan.before.json" && echo VERIFY_PLAN_RESTORED; }
trap 'restore || echo "VERIFY_PLAN_NOT_RESTORED: put $S/native-plan.before.json back by hand"' EXIT
put "$ART/native-plan-apply-and-plan.json" || { echo "B3_NOT_DONE: put failed (nothing applied)"; exit 1; }
OUT=$(nat "$ART/native-apply-and-plan.json"); echo "nat: $OUT"
trap - EXIT
restore || { echo "B3_NOT_DONE: put $S/native-plan.before.json back by hand"; exit 1; }
LEDGER=$(psqlq "SELECT count(*)||'|'||max(name) FROM public.debateai_schema_migration"); echo "ledger $LEDGER"
[ "$OUT" = "exit 0" ] || { head -c 1200 "$ART/native-apply-and-plan.json"; echo; echo "B3_NOT_DONE: the native operator refused (from here the way back is rbB)"; exit 1; }
for M in $(cat "$S/new-migrations.txt"); do [ "$(psqlq "SELECT count(*) FROM public.debateai_schema_migration WHERE name = '$M'")" = 1 ] || { echo "B3_NOT_DONE: $M is not in the ledger"; exit 1; }; done
[ "$LEDGER" = "$(( ${LEDGER0%%|*} + $(grep -c . "$S/new-migrations.txt") ))|$(LC_ALL=C sort "$S/new-migrations.txt" | tail -n 1)" ] || { echo "B3_NOT_DONE: the ledger is not the old one plus exactly this release's migrations"; exit 1; }
[ "$(psqlq "SELECT register_version FROM register.register_version ORDER BY register_version DESC LIMIT 1")" = "$REG0" ] || { echo "B3_NOT_DONE: the newest register moved"; exit 1; }
echo B3_DONE
```

R19: about 1.5 minutes. The ledger went from `139|0120_reply_measures.sql` to `141|0122_engine_map_check.sql`, and
four new tables appeared: `ledger.point_investigation`, `ledger.verdict_vote`, `core.map_item_rests_on` and
`core.map_answer_check`. A release can add a check of its own tables here.

### B4. Publish, the verify plan, the first proof, the three launch plans

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# B4: publish A8's plan with the owner's yes; then the verify plan for the new version, the first proof and the three
# launch plans from the lock's plans with --publication. No runner prepare-only check (its proof is valid 180 s).
YES='<the deltaSha256 the owner approved, in full>'
REG0=$(cat "$S/register-before"); VNEXT=$((REG0 + 1))
for U in runner ui api; do case "$(systemctl is-active debateai-preview-$U || true)" in inactive|failed) ;; *) echo "B4_NOT_DONE: $U is running"; exit 1;; esac; done
cmp -s "$S/native-plan.before.json" "$NP" || { echo "B4_NOT_DONE: native-plan.json is not the live verify plan"; exit 1; }
[ "$(psqlq "SELECT register_version FROM register.register_version ORDER BY register_version DESC LIMIT 1")" = "$REG0" ] || { echo "B4_NOT_DONE: the newest register is not $REG0"; exit 1; }
for M in $(cat "$S/new-migrations.txt"); do [ "$(psqlq "SELECT count(*) FROM public.debateai_schema_migration WHERE name = '$M'")" = 1 ] || { echo "B4_NOT_DONE: $M is not applied (B3 first)"; exit 1; }; done
sha256sum -c --quiet "$S/plan-proposal.sha256" || { echo "B4_NOT_DONE: the plan or the proposal changed since A8"; exit 1; }
[ "$(jq -r .deltaSha256 "$ART/register-proposal.json")" = "$YES" ] && [ "$(jq -r .baseRegisterVersion "$ART/register-proposal.json")" = "$REG0" ] || { echo "B4_NOT_DONE: the proposal is not the approved one"; exit 1; }
for F in native-plan-publish.json register-published.json native-plan-verify.json native-first-verify.json api-launch.json ui-launch.json runner-launch.json; do [ ! -e "$ART/$F" ] || { echo "B4_NOT_DONE: $F exists (look first)"; exit 1; }; done
OLDA=$(sed -n 1p "$S/old-plans.txt"); OLDU=$(sed -n 2p "$S/old-plans.txt"); OLDR=$(sed -n 3p "$S/old-plans.txt")
[ "$OLDA" = "$(jq -r .services.api.basePlan.path "$LOCK")" ] && [ "$OLDU" = "$(jq -r .services.ui.basePlan.path "$LOCK")" ] && [ "$OLDR" = "$(jq -r .services.runner.basePlan.path "$LOCK")" ] || { echo "B4_NOT_DONE: old-plans.txt is not the lock's three plans"; exit 1; }
DONE=no
cleanup() { [ "$DONE" = yes ] || { put "$S/native-plan.before.json" && echo "the old verify plan is back"; } || echo "the old verify plan is NOT back: put it by hand"; }
trap cleanup EXIT
rel native-plan --operation publish --from "$ART/native-plan-plan.json" --proposal "$ART/register-proposal.json" --approved-delta-sha256 "$YES" --source-manifest "$ART/candidate-api-source.json" --out "$ART/native-plan-publish.json" || { echo "B4_NOT_DONE: the release tool refused the publish plan (nothing published)"; exit 1; }
put "$ART/native-plan-publish.json" || { echo "B4_NOT_DONE: put of the publish plan failed (nothing published)"; exit 1; }
OUT=$(nat "$ART/register-published.json"); echo "nat: $OUT"
[ "$OUT" = "exit 0" ] || { head -c 800 "$ART/register-published.json"; echo; echo "B4_NOT_DONE: the publish was refused (PREVIEW_REGISTER_BASE_NOT_CURRENT needs a new plan and a new yes)"; exit 1; }
V=$(jq -r .publication.registerVersion "$ART/register-published.json"); echo "new REGISTER_VERSION=$V"
[ "$V" = "$VNEXT" ] && [ "$(psqlq "SELECT register_version FROM register.register_version ORDER BY register_version DESC LIMIT 1")" = "$V" ] || { echo "B4_NOT_DONE: the published version is not $VNEXT"; exit 1; }
printf '%s\n' "$V" > "$S/new-register-version"
echo "PUBLISHED_$V"
rel native-plan --operation verify --from "$ART/native-plan-publish.json" --publication "$ART/register-published.json" --source-manifest "$ART/candidate-api-source.json" --out "$ART/native-plan-verify.json" || { echo "B4_NOT_DONE: the release tool refused the verify plan (version $V IS published)"; exit 1; }
put "$ART/native-plan-verify.json" || { echo "B4_NOT_DONE: put of the verify plan failed (version $V IS published)"; exit 1; }
OUT=$(nat "$ART/native-first-verify.json"); echo "nat: $OUT"
[ "$OUT" = "exit 0" ] && [ "$(jq -r .publication.registerVersion "$ART/native-first-verify.json")" = "$V" ] || { echo "B4_NOT_DONE: the first proof was refused or does not name $V (version $V IS published)"; exit 1; }
rel launch-plan --service api --from "$OLDA" --root "$CAPI" --source-manifest "$ART/candidate-api-source.json" --native-attestation "$ART/native-first-verify.json" --publication "$ART/register-published.json" --out "$ART/api-launch.json" || { echo "B4_NOT_DONE: the API launch plan was refused"; exit 1; }
rel launch-plan --service ui --from "$OLDU" --root "$CUI" --source-manifest "$ART/candidate-ui-source.json" --ui-build "$ART/candidate-ui-build.json" --native-attestation "$ART/native-first-verify.json" --publication "$ART/register-published.json" --out "$ART/ui-launch.json" || { echo "B4_NOT_DONE: the website launch plan was refused"; exit 1; }
rel launch-plan --service runner --from "$OLDR" --root "$CRUN" --source-manifest "$ART/candidate-runner-source.json" --native-attestation "$ART/native-first-verify.json" --publication "$ART/register-published.json" --out "$ART/runner-launch.json" || { echo "B4_NOT_DONE: the runner launch plan was refused"; exit 1; }
for F in api ui runner; do [ "$(jq -r .publication.registerVersion "$ART/$F-launch.json")" = "$V" ] || { echo "B4_NOT_DONE: the $F launch plan does not carry $V"; exit 1; }; done
MX=$(jq -r '.. | objects | select(has("mailExecutable")) | .mailExecutable' "$ART/api-launch.json" | head -n 1); echo "mailExecutable $MX"
[ "$MX" = "$CAPI/dialectical-engine/deploy/preview-auth-dev/v1/mail-handoff.mjs" ] && [ -f "$MX" ] || { echo "B4_NOT_DONE: the API plan's mail program is not this release's"; exit 1; }
cmp -s "$ART/native-plan-verify.json" "$NP" || { echo "B4_NOT_DONE: native-plan.json is not version $V's verify plan"; exit 1; }
DONE=yes; trap - EXIT
echo B4_DONE
```

- **If B4 stops after `PUBLISHED_<V>`**, the new version stays published, and the trap has put the old verify plan
  back. There are two ways on:
  - forward, by hand, in a root shell after `. /root/preview-archive/rNN-names.sh`. Never publish a second time: a
    fresh `publicationId` meets the version already written and is refused.
    1. Set `V=$(cat "$S/new-register-version")`, and `OLDA`, `OLDU`, `OLDR` from `$S/old-plans.txt` (lines 1 to 3).
    2. Continue from the first B4 line whose output file is missing. The tool never overwrites a file, so a line
       whose `--out` exists refuses with `OUTPUT_EXISTS`.
    3. If `native-plan-verify.json` exists, start with `put "$ART/native-plan-verify.json"`. If
       `native-first-verify.json` is missing, run `nat` for it and check its `exit 0`.
    4. Finish with `cmp "$ART/native-plan-verify.json" "$NP"`: B5 and B6 need the new verify plan in place.
  - back: rbB.
- R19 published register 17 (publication `f783ddf7-…`) in about 6 minutes.

### B5. The two env edits

> **From the release that carries Phase 2 on (side-by-side spec §13), B5 to B7 are not how a settings change reaches
> the preview.** A change of debate settings only (models, thinking levels, lengths, shape, per-debate budgets) is
> published and then ACTIVATED, with no env edit, no re-pin and no restart: "Changing debate settings without an upload
> (settings activation)" below. An upload's own site version is set through Plan D's per-release env files
> (`release-env.mjs derive`, SB5 of "Side-by-side release (from T+1)"), never by editing a shared env file.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# B5: REGISTER_VERSION in api.env and runner.env; MAIL_SENDMAIL_PATH (api.env) to this release's mail program. Nothing else.
REG0=$(cat "$S/register-before"); V=$(cat "$S/new-register-version")
for U in runner ui api; do case "$(systemctl is-active debateai-preview-$U || true)" in inactive|failed) ;; *) echo "B5_NOT_DONE: $U is running"; exit 1;; esac; done
cmp -s "$ART/native-plan-verify.json" "$NP" || { echo "B5_NOT_DONE: native-plan.json is not version $V's verify plan (B4 first)"; exit 1; }
for F in api.env runner.env ui.env; do cmp -s "$S/$F.before" "$E/$F" || { echo "B5_NOT_DONE: $F differs from its copy before the edit"; exit 1; }; done
for F in api.env runner.env; do [ "$(grep -c "^REGISTER_VERSION=$REG0\$" "$E/$F")" = 1 ] && [ "$(grep -c '^REGISTER_VERSION=' "$E/$F")" = 1 ] || { echo "B5_NOT_DONE: REGISTER_VERSION is not $REG0 exactly once in $F"; exit 1; }; done
MX=$(jq -r '.. | objects | select(has("mailExecutable")) | .mailExecutable' "$ART/api-launch.json" | head -n 1)
[ "$MX" = "$CAPI/dialectical-engine/deploy/preview-auth-dev/v1/mail-handoff.mjs" ] && [ "$(grep -c "^MAIL_SENDMAIL_PATH=$OCAPI/dialectical-engine/deploy/preview-auth-dev/v1/mail-handoff.mjs\$" "$E/api.env")" = 1 ] && [ "$(grep -c '^MAIL_SENDMAIL_PATH=' "$E/api.env")" = 1 ] || { echo "B5_NOT_DONE: the mail line is not the old release's, once"; exit 1; }
[ "$(grep -F "$OLABEL" "$E/api.env" | grep -vc '^MAIL_SENDMAIL_PATH=' || true)" = 0 ] && [ "$(grep -cF "$OLABEL" "$E/runner.env" || true)" = 0 ] || { echo "B5_NOT_DONE: another env line names the old release"; exit 1; }
MA=$(stat -c '%a %U:%G' "$E/api.env"); MR=$(stat -c '%a %U:%G' "$E/runner.env")
sed -i "s/^REGISTER_VERSION=$REG0\$/REGISTER_VERSION=$V/" "$E/api.env" "$E/runner.env"
sed -i "s#^MAIL_SENDMAIL_PATH=$OCAPI/#MAIL_SENDMAIL_PATH=$CAPI/#" "$E/api.env"
for F in api.env runner.env; do [ "$(grep -c "^REGISTER_VERSION=$V\$" "$E/$F")" = 1 ] && [ "$(grep -c '^REGISTER_VERSION=' "$E/$F")" = 1 ] && [ "$(grep -c '^DEBATEAI_DEPLOYMENT_MODE=hosted$' "$E/$F")" = 1 ] || { echo "B5_NOT_DONE: $F is not version $V, hosted (way back: rbB)"; exit 1; }; done
[ "$(grep -c "^MAIL_SENDMAIL_PATH=$MX\$" "$E/api.env")" = 1 ] || { echo "B5_NOT_DONE: the mail line is not this release's (way back: rbB)"; exit 1; }
grep -E '^(REGISTER_VERSION|DEBATEAI_DEPLOYMENT_MODE|MAIL_SENDMAIL_PATH)=' "$E/api.env" "$E/runner.env"
diff <(grep -vE '^(REGISTER_VERSION|MAIL_SENDMAIL_PATH)=' "$S/api.env.before") <(grep -vE '^(REGISTER_VERSION|MAIL_SENDMAIL_PATH)=' "$E/api.env") >/dev/null && diff <(grep -vE '^REGISTER_VERSION=' "$S/runner.env.before") <(grep -vE '^REGISTER_VERSION=' "$E/runner.env") >/dev/null && cmp -s "$S/ui.env.before" "$E/ui.env" || { echo "B5_NOT_DONE: another line changed (way back: rbB)"; exit 1; }
[ -z "$(grep -oE '^[A-Z_][A-Z0-9_]*=' "$E/api.env" | sort | uniq -d)" ] && [ -z "$(grep -oE '^[A-Z_][A-Z0-9_]*=' "$E/runner.env" | sort | uniq -d)" ] || { echo "B5_NOT_DONE: a duplicate key"; exit 1; }
[ "$(stat -c '%a %U:%G' "$E/api.env")" = "$MA" ] && [ "$(stat -c '%a %U:%G' "$E/runner.env")" = "$MR" ] || { echo "B5_NOT_DONE: a mode or an owner changed"; exit 1; }
diff <(grep -E '^(PREVIEW_PROVIDER_TEST_CONFIG_JSON|PREVIEW_TEAM_USER_IDS_JSON)=' "$E/api.env") <(grep -E '^(PREVIEW_PROVIDER_TEST_CONFIG_JSON|PREVIEW_TEAM_USER_IDS_JSON)=' "$E/runner.env") >/dev/null && diff <(grep -E '^(DEBATEAI_DEPLOYMENT_MODE|REGISTER_VERSION)=' "$E/api.env" | sort) <(grep -E '^(DEBATEAI_DEPLOYMENT_MODE|REGISTER_VERSION)=' "$E/runner.env" | sort) >/dev/null || { echo "B5_NOT_DONE: a SAME check differs (config and team; mode and version)"; exit 1; }
echo B5_DONE
```

The hosted keys, the NETOPIA, Quaderno and SmartBill paths, the B-1 thinking table and Haiku's `slip_fix` line all
stay byte for byte: the `diff` lines prove it. The last two lines are the two SAME checks of
`deploy/preview-auth-dev/v1/README.md` "Operator checks before the first start".

### B6. Pin, then start the API, then the website (the downtime ends)

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# B6: pin the three plans, regenerate the three drop-ins, daemon-reload; start the API (wait for its start line naming
# REV), then the website (/login 200: the downtime ends), then the backup timer. Not the runner (B7).
V=$(cat "$S/new-register-version")
for U in runner ui api; do case "$(systemctl is-active debateai-preview-$U || true)" in inactive|failed) ;; *) echo "B6_NOT_DONE: $U is running"; exit 1;; esac; done
cmp -s "$ART/native-plan-verify.json" "$NP" && [ "$(psqlq "SELECT register_version FROM register.register_version ORDER BY register_version DESC LIMIT 1")" = "$V" ] || { echo "B6_NOT_DONE: B4 is not done"; exit 1; }
[ "$(grep -c "^REGISTER_VERSION=$V\$" "$E/api.env")" = 1 ] && [ "$(grep -c "^REGISTER_VERSION=$V\$" "$E/runner.env")" = 1 ] && [ "$(grep -c "^MAIL_SENDMAIL_PATH=$CAPI/" "$E/api.env")" = 1 ] || { echo "B6_NOT_DONE: B5 is not done"; exit 1; }
pin1() { local out; out=$(pre pin --from "$1") || { echo "$out"; return 1; }; echo "$out"; echo "$out" | grep -q '"event":"PREVIEW_LIFECYCLE_RELEASE_PINNED"' && echo "$out" | grep -q "\"sourceRevision\":\"$REV\"" && echo "$out" | grep -q "\"registerVersion\":\"$V\""; }
drop1() { local Dp=/etc/systemd/system/debateai-preview-$1.service.d/zzzzzzzzzz-lifecycle-release.conf; pre dropin --service "$1" > "$Dp.new" && chmod 0644 "$Dp.new" && mv "$Dp.new" "$Dp" && [ "$(grep -cF "$LABEL" "$Dp")" -ge 1 ] && [ "$(grep -cF "$OLABEL" "$Dp" || true)" = 0 ]; }
PINNED=no
pin1 "$ART/api-launch.json" && pin1 "$ART/ui-launch.json" && pin1 "$ART/runner-launch.json" && drop1 api && drop1 ui && drop1 runner && systemctl daemon-reload && PINNED=yes
[ "$PINNED" = yes ] || { echo "B6_NOT_DONE: a pin, a drop-in or daemon-reload did not finish; nothing was started (way back: rbB)"; exit 1; }
[ "$(jq -r --arg r "$REV" --arg v "$V" '[.services[] | select(.sourceRevision == $r and .publication.registerVersion == $v)] | length' "$LOCK")" = 3 ] || { echo "B6_NOT_DONE: the lock does not name this release on $V three times"; exit 1; }
T0=$(date +%s)
systemctl start debateai-preview-api || echo "systemctl start api returned non-zero"
for i in $(seq 1 80); do [ "$(journalctl -u debateai-preview-api --since "@$T0" -o cat --no-pager | grep -cE 'PREVIEW_API_STARTED|PREVIEW_API_STARTUP_REFUSED|PREVIEW_LIFECYCLE_PRESTART_REFUSED' || true)" -gt 0 ] && break; [ "$(systemctl is-active debateai-preview-api || true)" = failed ] && break; sleep 3; done
journalctl -u debateai-preview-api --since "@$T0" -o cat --no-pager | grep -E 'PREVIEW_LIFECYCLE_PRESTART_(READY|REFUSED)|PREVIEW_API_STARTED|PREVIEW_API_STARTUP_REFUSED' | cut -c1-300 || true
[ "$(journalctl -u debateai-preview-api --since "@$T0" -o cat --no-pager | grep -cE 'PREVIEW_API_STARTUP_REFUSED|PREVIEW_LIFECYCLE_PRESTART_REFUSED' || true)" = 0 ] || { echo "B6_NOT_DONE: the API refused to start; the website and the runner are left stopped"; exit 1; }
[ "$(journalctl -u debateai-preview-api --since "@$T0" -o cat --no-pager | grep 'PREVIEW_API_STARTED' | grep -c "\"sourceRevision\":\"$REV\"" || true)" -ge 1 ] && [ "$(systemctl is-active debateai-preview-api || true)" = active ] || { echo "B6_NOT_DONE: the API did not start on this release; the website and the runner are left stopped"; exit 1; }
systemctl start debateai-preview-ui || echo "systemctl start ui returned non-zero"
c=000; for i in $(seq 1 40); do c=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3100/login || true); [ "$c" = 200 ] && break; sleep 3; done
[ "$c" = 200 ] || { echo "B6_NOT_DONE: the website does not answer /login with 200; the runner is left stopped"; exit 1; }
echo "DOWNTIME END $(date -u) ($(( $(date +%s) - $(tail -n 1 "$S/downtime-start-epoch") )) s)"
systemctl start debateai-preview-backup.timer && [ "$(systemctl is-active debateai-preview-backup.timer || true)" = active ] || { echo "B6_NOT_DONE: the backup timer did not start (the API and the website are up)"; exit 1; }
echo B6_DONE
```

### B7. The runner, by hand

B1 stopped the runner, so it is started with `systemctl start`, never `try-restart` (which restarts only a running
unit and would leave it down). It starts only when nothing is claimable and both gates are active.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# B7: start this release's runner by hand. Refuses on any start-up, register, engine, capacity or login refusal line.
V=$(cat "$S/new-register-version")
case "$(systemctl is-active debateai-preview-runner || true)" in inactive|failed) ;; *) echo "B7_NOT_DONE: the runner is already running"; exit 1;; esac
[ "$(systemctl is-active debateai-preview-api || true)" = active ] && [ "$(systemctl is-active debateai-preview-ui || true)" = active ] || { echo "B7_NOT_DONE: the API or the website is not active (B6 first)"; exit 1; }
[ "$(jq -r .services.runner.sourceRevision "$LOCK")" = "$REV" ] && [ "$(jq -r .services.runner.publication.registerVersion "$LOCK")" = "$V" ] && [ "$(grep -c "^REGISTER_VERSION=$V\$" "$E/runner.env")" = 1 ] || { echo "B7_NOT_DONE: the runner's pin or runner.env is not this release on $V"; exit 1; }
[ "$(psqlq "SELECT count(*) FROM core.work_item WHERE run_id IS NOT NULL AND (state = 'READY' OR (state = 'CLAIMED' AND claim_deadline <= clock_timestamp()))")" = 0 ] || { echo "B7_NOT_DONE: something is claimable; the runner is not started (ask)"; exit 1; }
[ "$(gs "$GD" "$PD" | jq -r .state)" = active ] && [ "$(gs "$GAN" "$PAN" | jq -r .state)" = active ] || { echo "B7_NOT_DONE: a spending gate is not active; the runner is not started"; exit 1; }
T0=$(date +%s)
systemctl start debateai-preview-runner || echo "systemctl start runner returned non-zero"
for i in $(seq 1 80); do [ "$(journalctl -u debateai-preview-runner --since "@$T0" -o cat --no-pager | grep -cE 'PREVIEW_RUNNER_(STARTED|STARTUP_REFUSED|STOPPED_ON_FAILURE)|PREVIEW_LIFECYCLE_PRESTART_REFUSED' || true)" -gt 0 ] && break; sleep 3; done
[ "$(journalctl -u debateai-preview-runner --since "@$T0" -o cat --no-pager | grep 'PREVIEW_RUNNER_STARTED' | grep -c "\"sourceRevision\":\"$REV\"" || true)" -ge 1 ] || { echo "B7_NOT_DONE: no PREVIEW_RUNNER_STARTED naming REV"; exit 1; }
sleep 20
BADL=$(journalctl -u debateai-preview-runner --since "@$T0" -o cat --no-pager | grep -E 'GATE_CAPACITY_UNREAD|UNAUTHENTICATED|STARTUP_REFUSED|PRESTART_REFUSED|STOPPED_ON_FAILURE|_MISMATCH|_UNSEALED|ENGINE_REQUIRES|ENGINE_[A-Z_]*REFUSED|REGISTER_[A-Z_]*REFUSED' || true)
[ -z "$BADL" ] || { echo "$BADL" | cut -c1-300; echo "B7_NOT_DONE: a refusal, capacity or login line in the runner's journal (above)"; exit 1; }
[ "$(systemctl is-active debateai-preview-runner || true)" = active ] && [ "$(systemctl show -p NRestarts --value debateai-preview-runner)" = 0 ] || { echo "B7_NOT_DONE: the runner is not active with NRestarts 0 after 20 s"; exit 1; }
echo B7_DONE
```

R19's runner was back 2 minutes after the website. Debates cannot start until it runs, though the site is up.

### B8. The checks (read-only)

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# B8: read-only. Every check prints OK or BAD; the last line is the verdict.
V=$(cat "$S/new-register-version"); BAD=0
ok() { echo "OK   $1"; }; bad() { echo "BAD  $1"; BAD=$((BAD + 1)); }
for U in api runner; do M=$(journalctl --no-pager -o cat -u debateai-preview-$U _SYSTEMD_INVOCATION_ID="$(systemctl show -p InvocationID --value debateai-preview-$U)" | grep -o '"deploymentMode":"[a-z]*"' | sort -u || true); if [ "$M" = '"deploymentMode":"hosted"' ]; then ok "HOSTED_$U"; else bad "HOSTED_$U"; fi; done
for U in api ui runner provider-budget anthropic-budget postgresql hatchet hatchet-gateway turnstile egress; do if [ "$(systemctl is-active debateai-preview-$U || true)" = active ] && [ "$(systemctl show -p NRestarts --value debateai-preview-$U)" = 0 ]; then ok "ACTIVE_$U"; else bad "ACTIVE_$U"; fi; done
if [ "$(systemctl --failed --no-legend --plain | grep -c debateai || true)" = 0 ]; then ok NO_FAILED_DEBATEAI_UNIT; else bad NO_FAILED_DEBATEAI_UNIT; fi
if [ "$(systemctl is-active debateai-preview-backup.timer || true)" = active ]; then ok BACKUP_TIMER_ACTIVE; else bad BACKUP_TIMER_ACTIVE; fi
for F in api.env runner.env; do if [ "$(grep -c "^REGISTER_VERSION=$V\$" "$E/$F")" = 1 ] && [ "$(grep -c '^DEBATEAI_DEPLOYMENT_MODE=hosted$' "$E/$F")" = 1 ]; then ok "ENV_${V}_HOSTED_$F"; else bad "ENV_${V}_HOSTED_$F"; fi; done
for U in api runner; do if [ "$(ps -o args= -p "$(systemctl show -p MainPID --value debateai-preview-$U)" | grep -c "auth-dev-candidate-$LABEL-$U/" || true)" = 1 ]; then ok "RUNS_THIS_RELEASE_$U"; else bad "RUNS_THIS_RELEASE_$U"; fi; done
echo "ledger $(psqlq "SELECT count(*)||'|'||max(name) FROM public.debateai_schema_migration")"
if [ "$(psqlq "SELECT register_version FROM register.register_version ORDER BY register_version DESC LIMIT 1")" = "$V" ]; then ok "REGISTER_$V"; else bad "REGISTER_$V"; fi
if [ "$(jq -r --arg r "$REV" --arg v "$V" '[.services[] | select(.sourceRevision == $r and .publication.registerVersion == $v)] | length' "$LOCK")" = 3 ]; then ok LOCK_THREE_TIMES; else bad LOCK_THREE_TIMES; fi
if cmp -s "$ART/native-plan-verify.json" "$NP"; then ok NP_IS_THE_NEW_VERIFY_PLAN; else bad NP_IS_THE_NEW_VERIFY_PLAN; fi
if [ "$(gs "$GD" "$PD" | jq -r .state)" = active ] && [ "$(gs "$GAN" "$PAN" | jq -r .state)" = active ]; then ok BOTH_GATES_ACTIVE; else bad BOTH_GATES_ACTIVE; fi
NC=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' --data '{}' https://v3-preview.dezbatere.ro/api/v1/billing/netopia/notify || true)
if [ "$NC" = 503 ]; then ok NOTIFY_503; else bad "NOTIFY_503 (got $NC)"; fi
BC=$(systemd-run --quiet --pipe --wait --collect --uid="$AU" --gid="$AGRP" --property=EnvironmentFile="$E/api.env" --setenv=NODE_USE_ENV_PROXY=1 --setenv=HTTPS_PROXY=http://127.0.0.1:3180 '--setenv=NO_PROXY=localhost,127.0.0.1,[::1],v3-preview.dezbatere.ro' --working-directory="$CAPI/dialectical-engine" "$N" --import tsx apps/api/src/billing/check-cli.ts 2>&1 || true)
echo "$BC" | grep -vE 'DeprecationWarning|trace-deprecation' || true
if echo "$BC" | grep -q '^1 of 16 checks need attention\.$' && [ "$(echo "$BC" | grep -c '^✗' || true)" = 1 ] && echo "$BC" | grep '^✗' | grep -q placeholders; then ok BILLING_CHECK_15_OF_16; else bad BILLING_CHECK_15_OF_16; fi
journalctl --no-pager -u debateai-preview-api _SYSTEMD_INVOCATION_ID="$(systemctl show --property=InvocationID --value debateai-preview-api)" | grep -oE 'credentials_refused|notice\.unverified|status_failed|BILLING_[A-Z_]+_PENDING' | sort | uniq -c || echo "(no billing line)"
if [ "$BAD" = 0 ]; then echo B8_DONE; else echo "B8_NOT_DONE: $BAD check(s) BAD"; exit 1; fi
```

- The billing check asks NETOPIA's sandbox one status question about a made-up order, so nothing is charged. Its one
  cross is the plans line: this host keeps placeholder EUR and RON prices.
- In the billing journal only `billing.notice.unverified` lines (one per check run, and one every 5 minutes from the
  notify alarm, H10) are expected.
- Then add the release's own checks. R19 added two:
  - the 24 regions in register 17's `countryPolicy`, equal to the approved proposal's value;
  - the region decisions of R19's own code on that live row.
- Finally, the owner starts one short real debate on the site, and it must finish.

### The way back

**rbA: before B3 (no migration ran, nothing published, nothing pinned, no env edit).** It starts the old release
exactly as it was. Give it one word, `yes` or `no`, for the runner (`bash -s -- yes`). If B2 stopped half way, it
refuses: finish B2's restart part by hand first (PostgreSQL, Hatchet, the witness `check` must say `PASS`, then the
gateway).

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# rbA: start the old release as it was. Only before B3.
RUNNER=${1:-}
[ "$RUNNER" = yes ] || [ "$RUNNER" = no ] || { echo "RBA_NOT_DONE: say yes or no for the runner (bash -s -- yes)"; exit 1; }
for U in postgresql hatchet hatchet-gateway; do [ "$(systemctl is-active debateai-preview-$U || true)" = active ] || { echo "RBA_NOT_DONE: $U is not active (bring the database side back first)"; exit 1; }; done
[ "$(psqlq "SELECT count(*)||'|'||max(name) FROM public.debateai_schema_migration")" = "$(cat "$S/ledger-before")" ] || { echo "RBA_NOT_DONE: a migration ran: use rbB"; exit 1; }
[ "$(psqlq "SELECT register_version FROM register.register_version ORDER BY register_version DESC LIMIT 1")" = "$(cat "$S/register-before")" ] || { echo "RBA_NOT_DONE: a version was published: use rbB"; exit 1; }
cmp -s "$S/native-plan.before.json" "$NP" && cmp -s "$S/release-lock.before.json" "$LOCK" || { echo "RBA_NOT_DONE: native-plan.json or the lock moved: use rbB"; exit 1; }
for F in api.env runner.env ui.env; do cmp -s "$S/$F.before" "$E/$F" || { echo "RBA_NOT_DONE: $F moved: use rbB"; exit 1; }; done
for U in api ui runner; do [ "$(grep -cF "$OLABEL" /etc/systemd/system/debateai-preview-$U.service.d/zzzzzzzzzz-lifecycle-release.conf || true)" -ge 1 ] || { echo "RBA_NOT_DONE: the $U drop-in does not name the old release: use rbB"; exit 1; }; done
T0=$(date +%s)
systemctl start debateai-preview-api || echo "systemctl start api returned non-zero"
for i in $(seq 1 80); do [ "$(journalctl -u debateai-preview-api --since "@$T0" -o cat --no-pager | grep -cE 'PREVIEW_API_STARTED|PREVIEW_API_STARTUP_REFUSED|PREVIEW_LIFECYCLE_PRESTART_REFUSED' || true)" -gt 0 ] && break; sleep 3; done
[ "$(journalctl -u debateai-preview-api --since "@$T0" -o cat --no-pager | grep 'PREVIEW_API_STARTED' | grep -c "\"sourceRevision\":\"$OREV\"" || true)" -ge 1 ] || { echo "RBA_NOT_DONE: no PREVIEW_API_STARTED naming the old release"; exit 1; }
systemctl start debateai-preview-ui || echo "systemctl start ui returned non-zero"
c=000; for i in $(seq 1 40); do c=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3100/login || true); [ "$c" = 200 ] && break; sleep 3; done
[ "$c" = 200 ] || { echo "RBA_NOT_DONE: the website does not answer /login with 200"; exit 1; }
echo "DOWNTIME END (rbA) $(date -u)"
systemctl start debateai-preview-backup.timer || { echo "RBA_NOT_DONE: the backup timer did not start (the API and the website are up)"; exit 1; }
if [ "$RUNNER" = yes ]; then
  [ "$(psqlq "SELECT count(*) FROM core.work_item WHERE run_id IS NOT NULL AND (state = 'READY' OR (state = 'CLAIMED' AND claim_deadline <= clock_timestamp()))")" = 0 ] && [ "$(gs "$GD" "$PD" | jq -r .state)" = active ] && [ "$(gs "$GAN" "$PAN" | jq -r .state)" = active ] || { echo "RBA_NOT_DONE: something is claimable or a gate is not active; the runner is left stopped"; exit 1; }
  T1=$(date +%s); systemctl start debateai-preview-runner || echo "systemctl start runner returned non-zero"
  for i in $(seq 1 80); do [ "$(journalctl -u debateai-preview-runner --since "@$T1" -o cat --no-pager | grep -cE 'PREVIEW_RUNNER_(STARTED|STARTUP_REFUSED|STOPPED_ON_FAILURE)|PREVIEW_LIFECYCLE_PRESTART_REFUSED' || true)" -gt 0 ] && break; sleep 3; done
  [ "$(journalctl -u debateai-preview-runner --since "@$T1" -o cat --no-pager | grep 'PREVIEW_RUNNER_STARTED' | grep -c "\"sourceRevision\":\"$OREV\"" || true)" -ge 1 ] && [ "$(journalctl -u debateai-preview-runner --since "@$T1" -o cat --no-pager | grep -cE 'GATE_CAPACITY_UNREAD|UNAUTHENTICATED' || true)" = 0 ] || { echo "RBA_NOT_DONE: the old runner did not start cleanly"; exit 1; }
fi
echo RBA_DONE
```

**rbB: from B3 on, at any later point (also after B4 to B8).** Once a migration ran, the old code refuses the
database: its native verify knows only its own migration list. So a re-pin alone cannot work, and the way back is
the cold copy. rbB does the following, in order:
1. it stops everything;
2. it restores B2's cold copy (the current data folder is moved aside, never deleted: it holds secrets, and deleting
   it is the owner's call);
3. it puts back the old verify plan and the three env files from `$S`;
4. it re-pins the old release's three plans, which rebuilds the lock;
5. it writes the drop-ins, then starts the API, the website and the runner.

Right after the restored database answers, it revokes the restored sessions and marks the restore fence (H11) before
any API starts.

**Everything written to the database after B2 is lost with it**: the new version, the new tables, and anything
people did on the site since then. Sign-outs, password changes and other revocations since then would come back with
it, so the script revokes every restored session first. When the release it starts carries NV-07, the public library
stays empty until the owner releases the hold: H11 step 4.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# rbB: restore the cold copy and the old release. From B3 on.
TS=$(date -u +%Y%m%dT%H%M%SZ); PGP=/var/lib/postgresql/18; SOCK=/run/debateai-v3-preview/postgresql
LEDGER0=$(cat "$S/ledger-before"); REG0=$(cat "$S/register-before")
sha256sum -c --quiet "$S/pg18-cold.sha256" || { echo "RBB_NOT_DONE: the cold copy is missing or does not match its sha256 (nothing stopped)"; exit 1; }
for F in native-plan.before.json api.env.before runner.env.before ui.env.before release-lock.before.json old-plans.txt; do [ -s "$S/$F" ] || { echo "RBB_NOT_DONE: $S/$F is missing (nothing stopped)"; exit 1; }; done
OLDA=$(sed -n 1p "$S/old-plans.txt"); OLDU=$(sed -n 2p "$S/old-plans.txt"); OLDR=$(sed -n 3p "$S/old-plans.txt")
[ -s "$OLDA" ] && [ -s "$OLDU" ] && [ -s "$OLDR" ] && [ -d "$OCAPI/dialectical-engine" ] && [ -d "$OCUI/dialectical-engine" ] && [ -d "$OCRUN/dialectical-engine" ] || { echo "RBB_NOT_DONE: the old release's plans or folders are missing (nothing stopped)"; exit 1; }
CC="$S/rbB-config-check-$TS"; install -d -o root -g root -m 0700 "$CC"; tar -C "$CC" -xzf "$S/pg18-v3-preview-config.tgz"
diff -r "$CC/postgresql" /etc/debateai-v3-preview/postgresql >/dev/null || { echo "RBB_NOT_DONE: the live PostgreSQL config differs from the copy's (nothing stopped; look first)"; exit 1; }
MODE0=$(stat -c '%a %U:%G' "$PGP/v3-preview")
for U in debateai-preview-runner debateai-preview-backup.timer debateai-preview-ui debateai-preview-api; do systemctl stop "$U" || true; done
for U in runner ui api; do case "$(systemctl is-active debateai-preview-$U || true)" in inactive|failed) ;; *) echo "RBB_NOT_DONE: $U is still running"; exit 1;; esac; done
CID0=$(docker ps -q --no-trunc --filter label=com.docker.compose.project=debateai-v3-preview --filter label=com.docker.compose.service=hatchet-lite || true)
systemctl stop debateai-preview-hatchet-gateway debateai-preview-hatchet debateai-preview-postgresql || { echo "RBB_NOT_DONE: a stop failed (look first)"; exit 1; }
for U in postgresql hatchet hatchet-gateway; do [ "$(systemctl is-active debateai-preview-$U || true)" = inactive ] || { echo "RBB_NOT_DONE: $U is not inactive (nothing restored)"; exit 1; }; done
[ ! -e "$PGP/v3-preview.after-$TS" ] || { echo "RBB_NOT_DONE: $PGP/v3-preview.after-$TS exists"; exit 1; }
mv "$PGP/v3-preview" "$PGP/v3-preview.after-$TS" || { echo "RBB_NOT_DONE: the data folder could not be moved aside; the database is STOPPED"; exit 1; }
tar -C "$PGP" -xzf "$S/pg18-v3-preview-cold.tgz" || { echo "RBB_NOT_DONE: the restore failed; the old folder is $PGP/v3-preview.after-$TS; the database is STOPPED"; exit 1; }
[ "$(stat -c '%a %U:%G' "$PGP/v3-preview")" = "$MODE0" ] || { echo "RBB_NOT_DONE: the restored folder's mode or owner differs; the database is STOPPED"; exit 1; }
systemctl start debateai-preview-postgresql || { echo "RBB_NOT_DONE: PostgreSQL did not start on the restored folder"; exit 1; }
for i in $(seq 1 30); do /usr/lib/postgresql/18/bin/pg_isready -q -h "$SOCK" -p 5434 && break; sleep 2; done
[ "$(psqlq "SELECT count(*)||'|'||max(name) FROM public.debateai_schema_migration")" = "$LEDGER0" ] && [ "$(psqlq "SELECT register_version FROM register.register_version ORDER BY register_version DESC LIMIT 1")" = "$REG0" ] || { echo "RBB_NOT_DONE: the restored database is not ledger $LEDGER0, register $REG0"; exit 1; }
psqlq "UPDATE identity.session SET revoked_at = GREATEST(clock_timestamp(), created_at) WHERE revoked_at IS NULL" >/dev/null && psqlq "UPDATE staff.privilege_session SET revoked_at = GREATEST(clock_timestamp(), created_at) WHERE revoked_at IS NULL" >/dev/null || { echo "RBB_NOT_DONE: the restored sessions were not revoked; the database is up, the app services are stopped"; exit 1; }
FENCE=/var/lib/debateai-v3-preview/api/restore-fence/fence; FH=$(psqlq "SELECT to_regclass('identity.restore_fence') IS NOT NULL") || { echo "RBB_NOT_DONE: the restored database did not answer the fence question; the sessions are revoked, the app services are stopped"; exit 1; }
if [ -d "${FENCE%/*}" ]; then case "$FH" in t) install -m 0600 -o "$(stat -c %U "${FENCE%/*}")" -g "$(stat -c %G "${FENCE%/*}")" /dev/null "$FENCE" || { echo "RBB_NOT_DONE: the restore fence was not marked; the app services are stopped"; exit 1; } ;; f) if [ -e "$FENCE" ]; then mv "$FENCE" "$S/restore-fence.before-$TS" || { echo "RBB_NOT_DONE: the restore fence did not move aside; the app services are stopped"; exit 1; }; fi ;; *) echo "RBB_NOT_DONE: the fence answer was '$FH'; the sessions are revoked, the app services are stopped"; exit 1 ;; esac; fi
systemctl start debateai-preview-hatchet || { echo "RBB_NOT_DONE: Hatchet did not start"; exit 1; }
CID=; for i in $(seq 1 30); do CID=$(docker ps -q --no-trunc --filter label=com.docker.compose.project=debateai-v3-preview --filter label=com.docker.compose.service=hatchet-lite || true); [ -n "$CID" ] && break; sleep 2; done
IP=$(docker inspect "$CID" --format '{{(index .NetworkSettings.Networks "debateai-v3-preview-internal").IPAddress}}' || true)
[ -n "$CID" ] && { [ -z "$CID0" ] || [ "$CID" = "$CID0" ]; } || { echo "RBB_NOT_DONE: the Hatchet container is missing or changed; the gateway is NOT started: stop and ask"; exit 1; }
ALLOW=$(systemctl show -p IPAddressAllow --value debateai-preview-hatchet-gateway.service)
echo " $ALLOW " | grep -qF -e " $IP/32 " -e " $IP " || { echo "RBB_NOT_DONE: Hatchet's address is not in the gateway's IPAddressAllow; the gateway is NOT started"; exit 1; }
W=$(/usr/bin/env -i PATH=/usr/local/bin:/usr/bin:/bin /usr/local/bin/node /opt/debateai-v3-preview/operator/gateway/gateway-route-witness.mjs check 2>&1) && grep -q PASS <<<"$W" || { echo "RBB_NOT_DONE: the gateway witness did not say PASS (its output stays unprinted: it may name an address); the gateway is NOT started"; exit 1; }
systemctl start debateai-preview-hatchet-gateway.service || { echo "RBB_NOT_DONE: the gateway did not start"; exit 1; }
put "$S/native-plan.before.json" || { echo "RBB_NOT_DONE: the old verify plan could not be put back"; exit 1; }
for F in api.env runner.env ui.env; do M0=$(stat -c '%a %U:%G' "$E/$F"); cat "$S/$F.before" > "$E/$F"; cmp -s "$S/$F.before" "$E/$F" && [ "$(stat -c '%a %U:%G' "$E/$F")" = "$M0" ] || { echo "RBB_NOT_DONE: $F was not restored with its mode"; exit 1; }; done
pin1() { local out; out=$(pre pin --from "$1") || { echo "$out"; return 1; }; echo "$out"; echo "$out" | grep -q '"event":"PREVIEW_LIFECYCLE_RELEASE_PINNED"' && echo "$out" | grep -q "\"sourceRevision\":\"$OREV\"" && echo "$out" | grep -q "\"registerVersion\":\"$REG0\""; }
drop1() { local Dp=/etc/systemd/system/debateai-preview-$1.service.d/zzzzzzzzzz-lifecycle-release.conf; pre dropin --service "$1" > "$Dp.new" && chmod 0644 "$Dp.new" && mv "$Dp.new" "$Dp" && [ "$(grep -cF "$OLABEL" "$Dp")" -ge 1 ] && [ "$(grep -cF "$LABEL" "$Dp" || true)" = 0 ]; }
PINNED=no
pin1 "$OLDA" && pin1 "$OLDU" && pin1 "$OLDR" && drop1 api && drop1 ui && drop1 runner && systemctl daemon-reload && PINNED=yes
[ "$PINNED" = yes ] || { echo "RBB_NOT_DONE: the re-pin, a drop-in or daemon-reload did not finish; the app services are stopped"; exit 1; }
diff <(jq -S 'del(.services[].pinnedAt)' "$S/release-lock.before.json") <(jq -S 'del(.services[].pinnedAt)' "$LOCK") >/dev/null || { echo "RBB_NOT_DONE: the rebuilt lock differs from its copy beyond the pin times; the app services are stopped"; exit 1; }
T0=$(date +%s)
systemctl start debateai-preview-api || echo "systemctl start api returned non-zero"
for i in $(seq 1 80); do [ "$(journalctl -u debateai-preview-api --since "@$T0" -o cat --no-pager | grep -cE 'PREVIEW_API_STARTED|PREVIEW_API_STARTUP_REFUSED|PREVIEW_LIFECYCLE_PRESTART_REFUSED' || true)" -gt 0 ] && break; sleep 3; done
[ "$(journalctl -u debateai-preview-api --since "@$T0" -o cat --no-pager | grep 'PREVIEW_API_STARTED' | grep -c "\"sourceRevision\":\"$OREV\"" || true)" -ge 1 ] || { echo "RBB_NOT_DONE: no PREVIEW_API_STARTED naming the old release"; exit 1; }
systemctl start debateai-preview-ui || echo "systemctl start ui returned non-zero"
c=000; for i in $(seq 1 40); do c=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3100/login || true); [ "$c" = 200 ] && break; sleep 3; done
[ "$c" = 200 ] || { echo "RBB_NOT_DONE: the website does not answer /login with 200; the runner is left stopped"; exit 1; }
echo "DOWNTIME END (rbB) $(date -u)"
systemctl start debateai-preview-backup.timer || { echo "RBB_NOT_DONE: the backup timer did not start; the runner is left stopped"; exit 1; }
[ "$(psqlq "SELECT count(*) FROM core.work_item WHERE run_id IS NOT NULL AND (state = 'READY' OR (state = 'CLAIMED' AND claim_deadline <= clock_timestamp()))")" = 0 ] && [ "$(gs "$GD" "$PD" | jq -r .state)" = active ] && [ "$(gs "$GAN" "$PAN" | jq -r .state)" = active ] || { echo "RBB_NOT_DONE: something is claimable or a gate is not active; the runner is left stopped (ask)"; exit 1; }
T1=$(date +%s); systemctl start debateai-preview-runner || echo "systemctl start runner returned non-zero"
for i in $(seq 1 80); do [ "$(journalctl -u debateai-preview-runner --since "@$T1" -o cat --no-pager | grep -cE 'PREVIEW_RUNNER_(STARTED|STARTUP_REFUSED|STOPPED_ON_FAILURE)|PREVIEW_LIFECYCLE_PRESTART_REFUSED' || true)" -gt 0 ] && break; sleep 3; done
[ "$(journalctl -u debateai-preview-runner --since "@$T1" -o cat --no-pager | grep 'PREVIEW_RUNNER_STARTED' | grep -c "\"sourceRevision\":\"$OREV\"" || true)" -ge 1 ] && [ "$(journalctl -u debateai-preview-runner --since "@$T1" -o cat --no-pager | grep -cE 'GATE_CAPACITY_UNREAD|UNAUTHENTICATED' || true)" = 0 ] || { echo "RBB_NOT_DONE: the old runner did not start cleanly"; exit 1; }
echo "kept for the owner: $PGP/v3-preview.after-$TS (the database as the new release left it; it holds secrets)"
echo RBB_DONE
```

- **After rbB, the next plan** is made from the restored verify plan (`$S/native-plan.before.json`): its base is the
  version the cold copy brought back.
- **The new release's folders and `$ART`** stay where they are, unused. Keep the old release's folders and plans
  until the next release is live: rbB needs them.
- **Afterwards** (not part of the upload, with the owner's yes): move the practice's server copies (S-7) into `$S`.
  R19 also left `$ART/store-fill`; it is harmless and unused.

## Changing debate settings without an upload (settings activation)

**In plain words.** From the release that carries Phase 2 (side-by-side spec §13) on, a change to how debates run is no
longer an upload, and no longer a re-pin of `REGISTER_VERSION` with a restart. The owner publishes a new settings
version (a sealed register version, as always), the live release dry-boots it ("check"), and after the owner's fresh yes
one command makes it the active version. The next question asked uses it; nothing restarts, nothing stops, and every
debate already admitted finishes on the version it was admitted with. Going back is the same command with an older
version: a new activation row, never an edit.

**What can change this way (debate settings).** The models' role refs (the answer writer, the checker, the storyteller and
its checker); the thinking levels and the token bounds sealed in the register; the length guidance; the debate shape;
the question language settings; role rotation; the per-debate budgets (the per-debate ceiling of `costEnvelopePolicy`,
which travels in the plan's `HB` JSON as `perRunCeilingMicros`); the per-debate lane limits of `callConcurrencyPolicy`
(`perDebate`, `perModelPerDebate`); the line-up (`--line-up`, below); later, the prompts. The preview's site version
already carries the call-concurrency row, so the per-debate lane limits can change by activation.

**What cannot (site rules: an upload).** A settings-only change of a site rule (logins, rate limits, countries, plan
prices, the daily budget, funding) is refused and needs an upload. So are billing on or off, the room-read budget, the
band, the runner's per-model limit (`perModelPerRunner`), the provider set, and anything that would need an env change.
The check refuses such a version (`SETTINGS_SITE_MEMBER_DIFFERS`, `SETTINGS_NEEDS_ENV_CHANGE`) even when nothing else
changed: a site rule changes with a new site version in a new release (side by side, with its practice). The site's
numbers (plan prices and limits, the day's ceiling, the room-read budget, the abuse limits) change at that upload's
SB3, from the owner's file, where its `NEWNUM` names them.

**When.** Only on the template layout, once a release with Phase 2 is current (T+1 and later: `release-check.mjs status`
works, and `settings-version.mjs status` answers). Before that, a register change is a publication plus the re-pin of
"Publishing a new register version on the preview (publish kit v2)" or of the hosted-base recipe.

**What the kit checks.** Kit v3 composes from the ACTIVE settings version (`publish-register-base.ts`
`assertBaseIsActive`): the plan's base must be the pointer, or the current release's own site version while nothing was
ever activated. A version sealed above the base is no reason to refuse any more: a published candidate that was never
activated, or one activated and then rolled back, is not the version debates use. Any other base refuses, before
anything is written:
`PREVIEW_REGISTER_BASE_NOT_ACTIVE: the selected base is not the active settings version; plan again from the active version`.

**The order.**

| Step | What | The site | The way back |
|---|---|---|---|
| SV0 | names, the archive `$S`, the from-plan of the active version | up | nothing to undo |
| SV1 | the plan and its proposal (a moment of the verify plan swapped, then put back) | up | nothing to undo |
| – | the owner reads the delta and gives its `deltaSha256` | up | – |
| SV2 | publish; the verify plan of the new version kept for the next plan | up | nothing to undo (the version stays sealed, unused) |
| SV3 | the check: both dry-boot halves of the live release, the verdict | up | nothing to undo |
| – | **the owner's fresh yes, in the live chat**, naming the version and the verdict | up | – |
| SV4 | the activation | up | SV6 |
| SV5 | the checks after it (read-only) | up | SV6 |
| SV6 | going back: activate the version before (a new row) | up | – |

Each step is one script, run on its own as root with `bash -s`, `set -euo pipefail` first and the change's names file
second (SV0 makes it, `/root/preview-archive/settings-names.sh`; one settings change at a time). SV5 moves it into `$S`
when the change is done.

### SV0. Names, the archive and the from-plan

**Never activate while an upload is between its SB3 and its SB13** (or a drained upload between SB3 and DR6): the
upload's plan was made from the version active at SB3, and its switch stops (`SB13_NOT_DONE: settings were activated
since SB3`) rather than undo the activation; an activation that lands even after that read refuses the switch itself
(`--expect-active`, `SETTINGS_ACTIVE_VERSION_MOVED`). A drained upload checks it before DR2 too, before its downtime
starts. Finish or give up the upload first.

The plan must start from the active version. While the active version is the current release's own site version, the
from-plan is that release's verify plan (`native-plan-<label>.json`, copied into `$S`). After an activation of another
version, it is that version's verify plan, which SV2 keeps as
`/opt/debateai-v3-preview/artifacts/settings-v<version>/native-plan-verify.json` when it publishes the version. Beside
it sits the publish plan that made the version (`native-plan-publish.json`: the release's own in its artifacts folder,
or SV2's copy in `settings-v<version>`): it holds the choices a plan does not take from its base (the checker or the
answer seats, role rotation off), so a new plan keeps them unless the owner changes them.

```sh
set -euo pipefail
# SV0: this change's names file, its archive folder S, the copy of the live verify plan, the from-plan. Nothing live changes.
NAMES=/root/preview-archive/settings-names.sh
E=/etc/debateai-v3-preview/auth-dev-v1; LOCK=/etc/debateai-v3-preview/lifecycle/release-lock.json
L=/opt/debateai-v3-preview/operator/lifecycle-v1/dialectical-engine/deploy/preview-lifecycle/v1
lc() { /usr/bin/env -i PATH=/usr/sbin:/usr/bin:/sbin:/bin /opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node "$L/$1" "${@:2}"; }
[ ! -e "$NAMES" ] || { echo "SV0_NOT_DONE: $NAMES exists: another settings change is open (finish it, or move the file into its S)"; exit 1; }
ST=$(lc release-check.mjs status 2>&1) || { echo "$ST"; echo "SV0_NOT_DONE: release-check.mjs status refused: ask"; exit 1; }
LABEL=$(jq -r '[.releases[] | select(.state == "CURRENT") | .label] | if length == 1 then .[0] else "" end' <<<"$ST")
[ -n "$LABEL" ] || { echo "SV0_NOT_DONE: the release table does not name exactly one current release"; exit 1; }
KEY=$(jq -r --arg l "$LABEL" '.releases[$l].releaseKey' "$LOCK"); SITE=${KEY%%-*}; SITE=${SITE#r}
SS=$(lc settings-version.mjs status 2>&1) || { echo "$SS"; echo "SV0_NOT_DONE: settings-version.mjs status refused (this release has no settings operator?): ask"; exit 1; }
AV=$(sed -n 's/^DEBATEAI_SETTINGS_STATUS //p' <<<"$SS" | jq -r '.effectiveActive // empty')
printf '%s\n' "$AV" | grep -qxE '[1-9][0-9]*' || { echo "$SS"; echo "SV0_NOT_DONE: no active version read"; exit 1; }
NP=$E/native-plan-$LABEL.json
[ "$(jq -r .operation "$NP")" = verify ] || { echo "SV0_NOT_DONE: $NP is not the current release's verify plan: ask"; exit 1; }
if [ "$AV" = "$SITE" ]; then FROM=; CP=/opt/debateai-v3-preview/artifacts/auth-dev-$LABEL/native-plan-publish.json; else FROM=/opt/debateai-v3-preview/artifacts/settings-v$AV/native-plan-verify.json; CP=/opt/debateai-v3-preview/artifacts/settings-v$AV/native-plan-publish.json; fi
[ -z "$FROM" ] || [ "$(jq -r '.approval.publication.registerVersion' "$FROM")" = "$AV" ] || { echo "SV0_NOT_DONE: no kept verify plan names the active version $AV ($FROM): ask"; exit 1; }
[ "$(jq -r .approval.snapshotSha256 "$CP")" = "$(jq -r .approval.publication.snapshotSha256 "${FROM:-$NP}")" ] || { echo "SV0_NOT_DONE: the publish plan $CP did not make the active version $AV: ask"; exit 1; }
TS=$(date -u +%Y%m%dT%H%M%SZ); S=/root/preview-archive/settings-$TS
SART=/opt/debateai-v3-preview/artifacts/settings-$(printf '%s' "$TS" | tr 'TZ' 'tz')
install -d -o root -g root -m 0700 "$S"; install -d -o root -g root -m 0755 "$SART"
cp -a "$NP" "$S/native-plan.before.json"
[ -n "$FROM" ] || FROM=$S/native-plan.before.json
umask 077
{ printf 'LABEL=%s\nKEY=%s\nSITE=%s\nAV=%s\nS=%s\nSART=%s\nFROM=%s\nCP=%s\n' "$LABEL" "$KEY" "$SITE" "$AV" "$S" "$SART" "$FROM" "$CP"
  cat <<'EOF'
umask 022
E=/etc/debateai-v3-preview/auth-dev-v1
NP=$E/native-plan-$LABEL.json
CAPI=/opt/debateai-v3-preview/releases/auth-dev-candidate-$LABEL-api
ART=/opt/debateai-v3-preview/artifacts/auth-dev-$LABEL
L=/opt/debateai-v3-preview/operator/lifecycle-v1/dialectical-engine/deploy/preview-lifecycle/v1
HB_ON="$(jq -c '.billing="on"' /etc/debateai-v3-preview/hosted-billing-v1.json)"
rel() { /usr/bin/env -i PATH=/usr/local/bin:/usr/bin:/bin TZ=UTC /opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node "$CAPI/dialectical-engine/deploy/preview-release/v1/release-artifacts.mjs" "$@"; }
nat() { ( cd "$CAPI/dialectical-engine" && /bin/sh -c 'exec 5<&0; p=$1; shift; printf %s "$p" 5<&- | "$@" 3<&0 0<&5 5<&-' sh '{"peerUrl":"postgresql://postgres@localhost/debateai?host=/run/debateai-v3-preview/postgresql&port=5434"}' /usr/sbin/runuser -u postgres -- /usr/bin/env -i PATH=/opt/debateai-toolchain/node-v26.8.2-linux-x64/bin:/usr/local/bin:/usr/bin:/bin LANG=C.UTF-8 LC_ALL=C.UTF-8 TZ=UTC /opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node "$CAPI/dialectical-engine/deploy/preview-auth-dev/v1/native-operator.mjs" --credential-fd 3 < /dev/null > "$1" ); echo "exit $?"; }
put() { install -o root -g root -m 0644 "$1" "$NP.new" && mv "$NP.new" "$NP" && cmp "$1" "$NP"; }
psqlq() { runuser -u postgres -- /usr/lib/postgresql/18/bin/psql -h /run/debateai-v3-preview/postgresql -p 5434 -d debateai -XAt -c "$1"; }
lc() { /usr/bin/env -i PATH=/usr/sbin:/usr/bin:/sbin:/bin /opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node "$L/$1" "${@:2}"; }
EOF
} > "$NAMES"
chmod 0600 "$NAMES"
umask 022
echo "current release $LABEL ($KEY, site version $SITE); active version $AV; from-plan $FROM; its choices $CP; S=$S SART=$SART"
echo SV0_DONE
```

### SV1. The plan and its proposal

Fill in the owner's choices at the top; an empty choice keeps the base's row as it is. Three choices are not taken from
the base by the kit, so the script reads them from the active version's plans (SV0's `FROM` and `CP`): the hosted inputs
(`HB`, billing on), the checker or the answer seats (`DS` for the live DeepSeek checker, or `SEATS`), and role rotation
off (`ROT`). Left as read, a plan never switches the checker back to GLM, billing off, or rotation on by accident. `HB`
may change `perRunCeilingMicros` only; its `dailyCeilingMicros`, `askRoomReads` and `teamFunding` are site rules (the
script and the check refuse a change: team funding goes on, changes or goes off only at an upload, MAIN-SITE.md 5.7b). A per-debate ceiling changed here leaves the owner's file
(`/etc/debateai-v3-preview/hosted-billing-v1.json`) behind the live value: the next upload's SB3 says so, and its SB3c
writes the live value into the file. The JSON options have the shape the kit's section above gives (`--call-concurrency`,
`--length-guidance`, `--debate-shape`, `--answer-seats`); `--question-language` is added the same way. `SEATS` replaces
the DeepSeek checker (one way to set the checker): set `DS=''` with it. For a new line-up, make its file first ("The line-up file" below). The native operator reads only
this release's own plan file, so the plan is put in place for the one run and the verify plan goes back at once (a
restart in between would refuse: prestart accepts only a verify plan).

```sh
set -euo pipefail
. /root/preview-archive/settings-names.sh
# SV1: the plan (the active version as base, the live checker, billing-on inputs, the owner's choices) and its proposal.
HB=$(jq -c .hostedBilling "$FROM")                         # the active version's hosted inputs; only perRunCeilingMicros may change
DS=$(jq -r 'if .answerSeats == null and .checkerChoice.checker == "deepseek" then "yes" else empty end' "$CP")   # yes = the DeepSeek checker
SEATS=$(jq -c '.answerSeats // empty' "$CP")               # the answer seats JSON, or empty
ROT=$(jq -r '.roleRotation // empty' "$CP")                # off, or empty (rotation on)
LINEUP=''                                                  # a line-up file in $SART (see "The line-up file"), or empty
CC=''                                                      # call-concurrency JSON, or empty
LG=''                                                      # length-guidance JSON on one line (jq -c, or tr -d '\n\r\t' < a file), or empty
SHAPE=''                                                   # debate-shape JSON on one line (as LG), or off, or empty
PANEL=''                                                   # per-path or per-argument (grouped panel scoring; the way back), or empty
cmp -s "$S/native-plan.before.json" "$NP" || { echo "SV1_NOT_DONE: the live verify plan moved since SV0"; exit 1; }
[ "$(jq -cS '{billing,dailyCeilingMicros,askRoomReads,teamFunding}' <<<"$HB")" = "$(jq -cS '.hostedBilling | {billing,dailyCeilingMicros,askRoomReads,teamFunding}' "$FROM")" ] || { echo "SV1_NOT_DONE: HB changes a site rule (billing, the day's ceiling, the room-read budget or team funding): only perRunCeilingMicros may change"; exit 1; }
[ ! -e "$SART/native-plan-plan.json" ] && [ ! -e "$SART/register-proposal.json" ] || { echo "SV1_NOT_DONE: an earlier plan or proposal exists in $SART (look first)"; exit 1; }
rel native-plan --operation plan --from "$FROM" --source-manifest "$ART/candidate-api-source.json" ${DS:+--checker deepseek --deepseek-enabled-on-gate yes} ${SEATS:+--answer-seats "$SEATS"} ${ROT:+--role-rotation "$ROT"} ${PANEL:+--panel-scoring "$PANEL"} --hosted-billing "$HB" ${LINEUP:+--line-up "$LINEUP"} ${CC:+--call-concurrency "$CC"} ${LG:+--length-guidance "$LG"} ${SHAPE:+--debate-shape "$SHAPE"} --out "$SART/native-plan-plan.json" || { echo "SV1_NOT_DONE: the release tool refused the plan"; exit 1; }
put "$SART/native-plan-plan.json" || { put "$S/native-plan.before.json"; echo "SV1_NOT_DONE: put of the plan failed (the verify plan is back)"; exit 1; }
OUT=$(nat "$SART/register-proposal.json"); echo "nat: $OUT"
put "$S/native-plan.before.json" || { echo "SV1_NOT_DONE: PUT THE VERIFY PLAN BACK BY HAND: put \"$S/native-plan.before.json\""; exit 1; }
[ "$OUT" = "exit 0" ] || { head -c 2000 "$SART/register-proposal.json"; echo; echo "SV1_NOT_DONE: the native operator refused the plan (the line above; BASE_NOT_ACTIVE: run SV0 again)"; exit 1; }
[ "$(jq -r .baseRegisterVersion "$SART/register-proposal.json")" = "$AV" ] || { echo "SV1_NOT_DONE: the proposal is not based on the active version $AV"; exit 1; }
sha256sum "$SART/native-plan-plan.json" "$SART/register-proposal.json" > "$S/plan-proposal.sha256"
jq -r '.delta[] | "\(.change) \(.rowKey) (\(.reason))\n  old: \(.oldValueJsonText)\n  new: \(.newValueJsonText)"' "$SART/register-proposal.json"
jq -c '{baseRegisterVersion,addedKeys,changedKeys,deltaSha256}' "$SART/register-proposal.json"
echo SV1_DONE
```

The owner reads every delta entry, old value against new, and only the rows the change is about may differ
(`nodeRuntimeVersion`'s source reference aside). The yes names the printed `deltaSha256`: SV2's `YES`.

### SV2. Publish, and keep the new version's verify and publish plans

Publishing writes a new sealed version and nothing else: the running API and runner never read it until it is activated.
A re-run of `nat` with the same publish plan after a crash replays the same version; never make a second publish plan
for a run that may have committed.

```sh
set -euo pipefail
. /root/preview-archive/settings-names.sh
# SV2: publish SV1's plan with the owner's yes; the verify plan of the new version, kept for the next plan from it.
YES=''                                                     # the deltaSha256 the owner approved
printf '%s\n' "$YES" | grep -qxE '[0-9a-f]{64}' || { echo "SV2_NOT_DONE: YES is not the approved deltaSha256"; exit 1; }
sha256sum -c --quiet "$S/plan-proposal.sha256" || { echo "SV2_NOT_DONE: the plan or the proposal changed since SV1"; exit 1; }
cmp -s "$S/native-plan.before.json" "$NP" || { echo "SV2_NOT_DONE: the live verify plan moved since SV0"; exit 1; }
[ -e "$SART/native-plan-publish.json" ] || rel native-plan --operation publish --from "$SART/native-plan-plan.json" --proposal "$SART/register-proposal.json" --approved-delta-sha256 "$YES" --source-manifest "$ART/candidate-api-source.json" --out "$SART/native-plan-publish.json" || { echo "SV2_NOT_DONE: the release tool refused the publish plan (PROPOSAL_NOT_APPROVED: YES is not the proposal's hash)"; exit 1; }
put "$SART/native-plan-publish.json" || { put "$S/native-plan.before.json"; echo "SV2_NOT_DONE: put of the publish plan failed (the verify plan is back)"; exit 1; }
OUT=$(nat "$SART/register-published.json"); echo "nat: $OUT"
put "$S/native-plan.before.json" || { echo "SV2_NOT_DONE: PUT THE VERIFY PLAN BACK BY HAND: put \"$S/native-plan.before.json\""; exit 1; }
[ "$OUT" = "exit 0" ] || { head -c 2000 "$SART/register-published.json"; echo; echo "SV2_NOT_DONE: the native operator refused the publish (nothing was written unless the line above says otherwise): ask"; exit 1; }
V=$(jq -r .publication.registerVersion "$SART/register-published.json")
printf '%s\n' "$V" | grep -qxE '[1-9][0-9]*' || { echo "SV2_NOT_DONE: no published version read"; exit 1; }
VART=/opt/debateai-v3-preview/artifacts/settings-v$V
install -d -o root -g root -m 0755 "$VART" || { echo "SV2_NOT_DONE: the folder $VART could not be made (version $V IS published): ask"; exit 1; }
rel native-plan --operation verify --from "$SART/native-plan-publish.json" --publication "$SART/register-published.json" --source-manifest "$ART/candidate-api-source.json" --out "$VART/native-plan-verify.json" || { echo "SV2_NOT_DONE: the release tool refused the verify plan of $V"; exit 1; }
install -o root -g root -m 0644 "$SART/native-plan-publish.json" "$VART/native-plan-publish.json" || { echo "SV2_NOT_DONE: the publish plan was not kept in $VART (version $V IS published): run this line again"; exit 1; }
printf '%s\n' "$V" > "$S/new-register-version"
echo "published settings version $V (not active); its verify and publish plans: $VART"
echo SV2_DONE
```

### SV3. The check (the dry boot) and its verdict

`settings-version.mjs check <label> <version>` runs both halves of the live release against the version, each from the
release's own folder as its unit's user with its own env file (the runner half, then the API half; no AI call), keeps
both lines as a receipt (`/opt/debateai-v3-preview/artifacts/lifecycle-current-<label>/settings-check-<version>-<UTC>.json`)
and records the verdict. Exit 0 is PASS, 2 is FAIL (every code with one plain hint), 1 is refused (nothing recorded; a
half that could not run says why).

**Re-checking the active version can only record PASS.** The version new debates use now can be checked again on the
current release (for example after a gate or env change). When it passes, the PASS is recorded. When it fails, the FAIL
is not recorded (ruling R77): a FAIL there would stop every new debate at once. The check exits 1 with
`SETTINGS_VERDICT_ACTIVE_PAIR`, every code it found with its hint, and then the line
`DEBATEAI_SETTINGS_ACTIVE_PAIR NOT RECORDED: this is the active version: activate another passed version first, then re-check`.
Nothing is written and new debates keep running on that version. To act on the failure, activate another version the
release has passed first (its own site version always passes: SV6's script with that number, after the owner's fresh
yes), then check the old one again.

```sh
set -euo pipefail
. /root/preview-archive/settings-names.sh
# SV3: the check of the published version against the live release; PASS goes on to the owner's yes.
V=$(cat "$S/new-register-version")
RC=0; OUT=$(lc settings-version.mjs check "$LABEL" "$V" 2>&1) || RC=$?
printf '%s\n' "$OUT" > "$S/settings-check.json"
jq -r 'if .event == "PREVIEW_SETTINGS_CHECKED" then "verdict \(.verdict) for version \(.version) on \(.releaseKey) (receipt \(.receipt))", (.hints[] | "  \(.code): \(.hint)") else tostring end' <<<"$OUT" 2>/dev/null || echo "$OUT"
case "$RC" in
  0) ;;
  2) echo "SV3_NOT_DONE: FAIL (codes and hints above): the version cannot be activated; publish a corrected one (SV1)"; exit 1;;
  *) echo "SV3_NOT_DONE: the check refused (the line above); nothing was recorded: ask"; exit 1;;
esac
echo SV3_DONE
```

**The owner's fresh yes.** An activation changes what every new question uses, so it needs the owner's yes **fresh in
the live chat**, right before SV4, naming the version (`V`), the verdict PASS and what changes for new debates. A yes
given earlier, or for another version, is not enough.

### SV4. The activation

`settings-version.mjs activate <version> --by <owner> --reason "<why>"` first proves that each spending gate runs this
release's gate code (the gate-code fingerprint: each gate's two installed gate files and its GO record equal this
release's own copies, else `SETTINGS_GATE_HELPER_DIFFERS`, nothing asked), then reads both gates' read-only `/remaining`
as the release's API account (a gate answers only the accounts in its GO's `allowed_peer_uids`, the API and the runner,
never root) and hands the answers to the operator, which refuses unless every model, thinking level and answer ceiling the version can
seat is switched on at its gate (live condition 6). Both gates must answer: a gate that is down refuses
(`SETTINGS_GATE_UNANSWERED:<gate>`). Only then is the pointer moved, in one transaction with the release switch's lock.
`--by` is the owner's name as it should be recorded (letters, digits, space, `._@-`), `--reason` a short note.

```sh
set -euo pipefail
. /root/preview-archive/settings-names.sh
# SV4: the activation, after the owner's fresh yes in the live chat. Exit 0 = active (or already active).
BY=''                                                      # the owner's name, as recorded
WHY=''                                                     # why, in a few words (no line breaks)
V=$(cat "$S/new-register-version")
[ -n "$BY" ] && [ -n "$WHY" ] || { echo "SV4_NOT_DONE: BY or WHY is empty"; exit 1; }
RC=0; OUT=$(lc settings-version.mjs activate "$V" --by "$BY" --reason "$WHY" 2>&1) || RC=$?
printf '%s\n' "$OUT" | tee "$S/settings-activate.txt"
case "$RC" in
  0) ;;
  1) echo "SV4_NOT_DONE: refused: read the code above (a gate that is off or did not answer, a gate not on this release's code, the version's kind, or a refusal of the tool itself), fix that, then run SV4 again"; exit 1;;
  3) echo "SV4_NOT_DONE: SETTINGS_ACTIVATION_CONFLICT: the release or the pointer moved meanwhile (a switch?): read settings-version.mjs status, then ask"; exit 1;;
  4) echo "SV4_NOT_DONE: SETTINGS_VERSION_NOT_PASSED: the current release has not passed $V (run SV3)"; exit 1;;
  *) echo "SV4_NOT_DONE: refused (the line above): ask"; exit 1;;
esac
grep -qE "^(DEBATEAI_SETTINGS_ACTIVATED|SETTINGS_ACTIVATION_UNCHANGED) .*\"version\":\"$V\"" <<<"$OUT" || { echo "SV4_NOT_DONE: no activation receipt for $V"; exit 1; }
echo SV4_DONE
```

The receipt is the line `DEBATEAI_SETTINGS_ACTIVATED {"version":"<V>","previous":"<the version before>","releaseKey":…,"activationSeq":…}`
(or `SETTINGS_ACTIVATION_UNCHANGED {"version":"<V>"}` when `V` was active already).

### SV5. The checks after the activation (read-only)

A team member starts one short test debate on the site and gives its id (the last part of the debate page's address).
The API reads the pointer for each new question with at most a 1 s cache, so the debate is stamped `V`; the debates that
were already running keep the version they were admitted with.

```sh
set -euo pipefail
. /root/preview-archive/settings-names.sh
# SV5: read-only. The pointer is V, the team member's new test debate is stamped V; then this change's names file moves into S.
RID=''                                                     # the test debate's id
V=$(cat "$S/new-register-version")
printf '%s\n' "$RID" | grep -qxE '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' || { echo "SV5_NOT_DONE: RID is not a debate id"; exit 1; }
SS=$(lc settings-version.mjs status 2>&1) || { echo "$SS"; echo "SV5_NOT_DONE: settings-version.mjs status refused"; exit 1; }
echo "$SS"
[ "$(sed -n 's/^DEBATEAI_SETTINGS_STATUS //p' <<<"$SS" | jq -r .pointer)" = "$V" ] || { echo "SV5_NOT_DONE: the pointer is not $V"; exit 1; }
[ "$(psqlq "SELECT register_version FROM core.run WHERE run_id = '$RID'")" = "$V" ] || { echo "SV5_NOT_DONE: the test debate is not stamped $V (asked before the activation? ask a new one)"; exit 1; }
psqlq "SELECT r.register_version||' '||count(*) FROM core.run r JOIN core.work_item w ON w.run_id = r.run_id WHERE w.state IN ('READY', 'CLAIMED') GROUP BY r.register_version ORDER BY r.register_version" | sed 's/^/open debates on version: /'
mv /root/preview-archive/settings-names.sh "$S/settings-names.sh"
echo SV5_DONE
```

### SV6. Going back

Going back is an activation of the version that was active before (the `previous` of SV4's receipt): a new row, never an
edit. It is checked like any activation: the current release must have passed it (its own site version always passes),
the owner's fresh yes, and the live gate check (both gates must answer; only a release switch's revert or rollback
restores a version without asking the gates). Debates admitted on `V` finish on `V`.

```sh
set -euo pipefail
# SV6: activate the version before, after the owner's fresh yes in the live chat (a new row; nothing is edited).
L=/opt/debateai-v3-preview/operator/lifecycle-v1/dialectical-engine/deploy/preview-lifecycle/v1
lc() { /usr/bin/env -i PATH=/usr/sbin:/usr/bin:/sbin:/bin /opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node "$L/$1" "${@:2}"; }
OLDV=''                                                    # the version to go back to (SV4's "previous")
BY=''                                                      # the owner's name, as recorded
WHY=''                                                     # why, in a few words
printf '%s\n' "$OLDV" | grep -qxE '[1-9][0-9]*' && [ -n "$BY" ] && [ -n "$WHY" ] || { echo "SV6_NOT_DONE: OLDV, BY or WHY is not filled in"; exit 1; }
RC=0; OUT=$(lc settings-version.mjs activate "$OLDV" --by "$BY" --reason "$WHY" 2>&1) || RC=$?
echo "$OUT"
[ "$RC" = 0 ] || { echo "SV6_NOT_DONE: refused (exit $RC, the line above): ask"; exit 1; }
echo SV6_DONE
```

### The line-up file (`--line-up`)

The release tool reads a line-up only from a root-owned 0644 JSON file in the artifacts folder, named in lower case
(`<artifacts root>/<folder>/<name>.json`). To publish exactly the line-up the preview runs today (the first time, while
the API's env file still carries it), print it from that env file with the release's own checker, as root, with umask
022, straight into this change's `$SART`:

```sh
set -euo pipefail
. /root/preview-archive/settings-names.sh
# The line-up the API's env file carries, as the plan member {"lineUp":{…}}, into $SART/line-up.json (root 0644).
[ ! -e "$SART/line-up.json" ] || { echo "LINEUP_NOT_DONE: $SART/line-up.json exists (look first)"; exit 1; }
TMP=$SART/line-up.json.printing
( umask 022; cd "$CAPI/dialectical-engine" && /usr/bin/env -i PATH=/usr/bin:/bin /opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node --import ./node_modules/tsx/dist/loader.mjs tools/preview-practice/check-thinking-levels.ts --print-line-up --settings "$E/api-$LABEL.env" > "$TMP" ) || { echo "LINEUP_NOT_DONE: the checker refused the value (run it without the redirect to read why; $TMP is only a draft)"; exit 1; }
jq -e '.lineUp.free_model_ids and .lineUp.premium_model_ids' "$TMP" > /dev/null || { cat "$TMP"; echo "LINEUP_NOT_DONE: no line-up printed (the env file has only the gate part: the line-up lives in the settings version)"; exit 1; }
[ "$(stat -c '%U %a' "$TMP")" = "root 644" ] || { echo "LINEUP_NOT_DONE: the draft is not root 0644"; exit 1; }
mv "$TMP" "$SART/line-up.json"
echo "line-up file: $SART/line-up.json (SV1's LINEUP)"
```

To change the line-up, edit a copy of that file (a new name in `$SART`, lower case), try it with the practice first
(tools/preview-practice/README.md, "Trying a new line-up before an activation"), and give its path as SV1's `LINEUP`.

### What the server writes about settings versions

Content-free lines (codes, versions, ids), in each unit's journal (`journalctl -u 'debateai-preview-runner@*'`,
`journalctl -u 'debateai-preview-api@*'`) or on the operator's screen:

| Line | Where | What it means |
|---|---|---|
| `DEBATEAI_SETTINGS_CHECK {"half":…,"releaseKey":…,"version":…,"verdict":…,"codes":[…],…}` | each check half (kept in SV3's receipt) | one half's dry boot of the version: PASS, or FAIL with every refusal code |
| `DEBATEAI_SETTINGS_VERDICT {"releaseKey":…,"version":…,"verdict":…,"digest":…,"codes":[…]}` | the operator, after both halves | the verdict recorded for (release, version); the latest one for the pair decides |
| `DEBATEAI_SETTINGS_ACTIVATED {"version":…,"previous":…,"releaseKey":…,"activationSeq":…}` | SV4, SV6 | the activation receipt: new questions use `version` from now on |
| `DEBATEAI_SETTINGS_REFUSED {"command":…,"code":…,"codes":[…],"passed":[…]}` | any operator command | a refusal: the code, the gate codes, or the versions the release has passed |
| `DEBATEAI_RUNNER_SETTINGS {"releaseKey":…,"siteVersion":…,"loaded":[…],"unsupported":[…]}` | runner, once, right after its ready line | the settings versions the runner preloaded at boot (its open debates' and every version its release passed); `unsupported` lists a version it cannot run with its code |
| `{"kind":"DEBATEAI_RUNNER_SETTINGS_UNSUPPORTED","version":…,"code":…}` | runner, once per version | a settings version this release's code cannot run, and the check that refused it; should never happen after a PASS: report it |
| `{"kind":"DEBATEAI_RUNNER_SETTINGS_UNSUPPORTED","runId":…,"version":…,"code":…,"setAside":…}` | runner, once per debate | a debate on such a version stopped before any AI call; `setAside` true: it was set aside with its waiver (the asker reads the "update on our side" sentence and kept the allowance); false: nothing was written, the debate was no longer this runner's (another copy holds it, or it had already ended) (the line above comes first for the first such debate) |
| `{"kind":"DEBATEAI_ADMISSION_SETTINGS","code":"ADMISSION_SETTINGS_UNSUPPORTED","version":…,"cause":…}` | API, per version | the API cannot admit on the active version (`cause`: the loader's code): asks wait in line ("switching") or get the plain "try again in a minute"; report it |
| `{"kind":"DEBATEAI_ADMISSION_SETTINGS","code":"ADMISSION_SETTINGS_NOT_PASSED","version":…}` | API, per refused ask | an ask without a waiting line met a version this release has not passed (a switch or an activation in between): refused plainly, nothing written or charged; the person asks again |
| `{"kind":"DEBATEAI_ADMISSION_SETTINGS","code":"ADMISSION_ESTIMATOR_FALLBACK","version":…,"cause":…}` | API, once per version | the cost estimate for another debate's version could not be built; it was priced on the asking version's terms instead |
| `{"kind":"DEBATEAI_ADMISSION_SETTINGS","code":"ADMISSION_ACTIVE_VERSION_UNAVAILABLE","version":…,"reason":…}` | API, at most once a minute, and at its start when its release is current | new asks wait ("switching") because the current release has not passed the active version (`NOT_PASSED`) or cannot load it (`UNSUPPORTED`): activate a passed version ("Settings and uploads") |
| `{"kind":"DEBATEAI_ADMISSION_SETTINGS","code":"ADMISSION_ACTIVE_VERSION_UNCHECKED","version":…,"cause":…}` | API, once at its start when its release is current | the start-up look at the active version could not finish (`cause`: `UNTYPED`, most likely the database, or a code; `version` null when the pointer itself could not be read); the API starts anyway and the first ask looks again: nothing unless it repeats at every start |
| `{"kind":"DEBATEAI_ADMISSION_SETTINGS","code":"ADMISSION_VIEW_FALLBACK","version":…,"cause":…}` | API, once per version | a page read (signing in, the ask form) could not load a newly active version or read the pointer (`version` null), most likely the database: the page was answered with the settings it last showed (else the release's site version), never an error; the next read tries again. Repeated: check the database |
| `DEBATEAI_SETTINGS_ACTIVE_PAIR NOT RECORDED: …` | the operator, after a `SETTINGS_VERDICT_ACTIVE_PAIR` refusal | a check of the active version failed and its FAIL was not recorded (SV3): new debates still use that version |

**Two API processes.** Where more than one API process serves (hosted), each reads the pointer with its own 1 s cache, so
for about a second after an activation two processes may disagree on the active version. A page that talks to both in
that second may show the plain "the settings changed, please choose again" note (even twice); nothing is written or
charged.

### Running the operator commands by hand

`settings-version.mjs` is the way: it checks the release's files first, runs each half as its unit's user, and hands the
operator the gate answers and the release's line-up. Run `tools/settings-version/cli.ts` (`pnpm settings:verdict`,
`settings:activate`, `settings:status`) directly only to read a refusal more closely, as `postgres` through the server's
socket from the current release's API folder. Then `activate` needs `--seatable-env <file>` (the release's line-up and
target models, the file `settings-version.mjs` writes as `lifecycle-current-<label>/settings-activate-<UTC>-seatable-env.json`)
and one `--gate-remaining <gate>=<file>` per gate; without `--seatable-env` it refuses with a usage error, never a
silent skip.

### Settings and uploads

- **The switch (SB13, DR6) passes `--activate`.** From the first T+1 switch on there is always an active version. A new
  release passes only its own site version until someone checks another one with it, so a switch without `--activate`
  refuses `SETTINGS_VERSION_NOT_PASSED` before anything is written. The first T+1 switch, with nothing ever activated,
  activates the new release's own site version by itself (owner answer Q-S2). SB13 and DR6 therefore name
  `--activate "$ACT"`, `ACT` being the new release's own site version (the number in `KEY`): the upload's version
  becomes the active one in the switch's own transaction. To keep another version active instead, check it with the new
  release first (`settings-version.mjs check <new label> <version>`, after SB10 pinned it), and set `ACT` to it. The
  switch runs the live gate check before it writes anything whenever the version the switch activates differs from the
  active one (the new release's own site version included: it may carry a new line-up; ruling R80); both gates must
  answer, and they answer only the accounts their GO lists in `allowed_peer_uids` (the API and the runner): the tool asks
  as the new release's API account, never as root (R22, 2 November 2026: tools that asked as root were refused with
  `SETTINGS_GATE_LIVE_CHECK_FAILED`, `SETTINGS_GATE_UNANSWERED:<gate>`, until root was added to both GOs as a stopgap;
  the release guide R22's "After R22: root out of the two gates" takes it back out). SB13 and DR6 also pass the active version they read as `--expect-active`, so an activation that lands after
  their read refuses the switch (`SETTINGS_ACTIVE_VERSION_MOVED`, nothing written).
- **The way back activates by itself.** A rollback (WB2, and WB3's retry) keeps the active version when the target
  release has passed it (it activates nothing); else it activates the version that was active the last time the target
  was current, while the target still passes it; else the target's own site version: never a version it only checked
  and never ran (ruling R78). A switch that reverts by itself (`SWITCH_REVERTED`) puts back what was active before;
  after a switch between two releases on one site version it activates nothing. Neither asks the gates: putting back a
  known state must work while a gate is down.
- **If new debates wait ("switching") and do not start.** The API prints
  `{"kind":"DEBATEAI_ADMISSION_SETTINGS","code":"ADMISSION_ACTIVE_VERSION_UNAVAILABLE","version":…,"reason":…}` at most
  once a minute, and once at its start when its release is current: the current release has not passed the active
  version (`NOT_PASSED`), or this release's code cannot load it (`UNSUPPORTED`, for example after an env change and a
  restart). Nothing is lost: the asks wait in line, uncharged. To recover, activate a passed version:
  `lc settings-version.mjs status` names the versions the current release passed (its own site version always passes);
  run SV6's script with one of them after the owner's fresh yes. The waiting asks start within a minute.
- **An upload follows the active version.** SB1 records the active settings version (`$S/active-before`; a release
  without the settings operator: its own site version). SB3 plans from it, as SV1 does: from the old release's verify
  plan while that is its site version, else from the kept `settings-v<version>` plans, with the hosted inputs, the
  checker or answer seats and rotation read from them, so the new site version keeps every activated debate setting.
  A hosted input comes from the owner's file instead only where SB3's `NEWNUM` names it ("The site's numbers" under
  SB3). SB9 and DR5 publish only a proposal based on it.
- **Never activate while an upload is between SB3 and SB13** (or DR6). SB13 and DR6 (and DR2, before the drained
  path's downtime starts) read the active version again and stop, nothing changed, when it is not the one SB3 planned
  from: switching would undo that activation.

### The line-up, the thinking levels and the answer seats (side-by-side spec §13 addition)

**In plain words.** The line-up (which AIs debate on Free and on Premium), how hard each AI thinks (the thinking
levels) and the four answer seats are debate settings. From the first upload that carries the line-up row (T+1, below)
on, a change to any of them is an activation (SV0 to SV5), never an edit of `PREVIEW_PROVIDER_TEST_CONFIG_JSON` and
never a restart. Debates already running keep the line-up and the thinking levels they started with; going back is
SV6. Examples of what the owner can ask for this way:

- **"Take MiMo off Premium."** A new line-up file without MiMo in `premium_model_ids` (below), as SV1's `LINEUP`.
- **"DeepSeek low for pros & cons."** The same file with DeepSeek's `pros_cons` step at `low`; DeepSeek's usual level and
  its other steps stay as they are.
- **"Haiku in the writer seat."** SV1's `SEATS='{"writer":"preview:claude-haiku-5-5","checker":"preview:deepseek-v4-1-flash-1017"}'`
  with `DS=''` (`SEATS` replaces the DeepSeek checker). With role rotation on (the kit's default) each debate's writer
  and checker are picked from that debate's line-up and the seat is the stand-in; for Haiku to write every answer, set
  `ROT=off` as well.

**The two plan members.** SV1's choices reach the publish kit as two members of the plan (`native-operator.mjs`):
- `lineUp`: exactly `free_model_ids`, `premium_model_ids` and `thinking_levels` (the table, or `null` for every AI at
  its default), from `--line-up <file>`. It seals the `previewLineUpPolicy` row. Left out, the active version's row is
  kept as it is.
- `answerSeats`: `writer` and `checker`, optionally `storyteller` and `storyChecker` (which otherwise follow the writer
  and the checker), each a reviewed preview ref (`preview:fixture-a`, `preview:fixture-b`, `preview:deepseek-v4-1-flash-1017`,
  `preview:mimo-v2-6-pro`, `preview:claude-haiku-5-5`), from `--answer-seats '<JSON>'`. `preview:qwen-3-8-flash` is still
  a reviewed ref, for the debates recorded with it, but no seat may name it (`PREVIEW_REGISTER_SNAPSHOT_REFUSED:
  answer-seat-partner-served`; "Taking Qwen out of the live line-up"). `preview:deepseek-v4-1-flash` (DeepSeek's older
  build) is kept the same way, for the debates admitted with it (`answer-seat-replaced`). The
  same seat ref as writer and checker is refused (`answer-seats-writer-is-checker`), and so is a storyteller that is its
  own story checker, counting a seat left out as the seat it follows (storyteller → writer, story checker → checker):
  `{"writer":"preview:claude-haiku-5-5","checker":"preview:fixture-b","storyteller":"preview:fixture-b"}` is refused
  (`answer-seats-storyteller-is-story-checker`; ruling R28). Refs, not models: `preview:fixture-a` and
  `preview:fixture-b` are both GLM. Left out, the seats of the active version's publish plan are kept (SV1 reads them from `CP`).

**The thinking menus.** Only a word on an AI's reviewed menu is accepted: GLM `high`, `low`; DeepSeek `high`, `low`,
`none`; MiMo `default`, `none`; Claude Haiku `high`, `medium`, `low` (Qwen's menu, `default`, `low`, `medium`, `none`,
stays for the debates recorded with it). The step names are those of `deploy/preview-auth-dev/v1/README.md` ("The
optional `thinking_levels` table"). Any other word (`max`, `xhigh`, MiMo at `low`) is refused at SV1, and so is a list
with one maker only, an AI that is not a reviewed row, or Qwen in either list ("Taking Qwen out of the live line-up").
The release tool checks only the file's shape; the native operator's run then stops before anything is sealed and
prints the code (Ruling R72), for example `PREVIEW_THINKING_LEVELS_INVALID:level:XiaomiMiMo/MiMo-V2.6-Pro`,
`PREVIEW_LINE_UP_POLICY_INVALID:maker_rule`, `PREVIEW_LINE_UP_POLICY_INVALID:free_model_ids:unreviewed`,
`PREVIEW_LINE_UP_POLICY_INVALID:premium_model_ids:partner_served`, `PREVIEW_LINE_UP_POLICY_INVALID:free_model_ids:replaced`
(DeepSeek's older build) or, for the seats, `PREVIEW_REGISTER_SNAPSHOT_REFUSED: answer-seats-writer-is-checker` (or `…: answer-seats-storyteller-is-story-checker`). To see a line-up debate before publishing it, use the
practice's trial (tools/preview-practice/README.md, "Trying a new line-up before an activation"). A new word needs a
reviewed gate change first (new gate code, root's restart of the gate): an upload, not an activation.

**A model that is not switched on at its gate yet** (for example a model the gate's GO has never listed). Two steps,
in this order:
1. Root switches it on at its spending gate: its probe, then a new GO with the model added to `enabled_models`, then
   `stop` and `activate` (`deploy/preview-gate/v3/README.md`, "Switching on DeepSeek, MiMo and Qwen"; Claude Haiku:
   `README-anthropic.md`, install steps 5, 6 and 8 (its GO, `init` and `activate`, the probe) and "Switch it on" step 1;
   that section's step 2, the env rosters and a restart, is replaced from T+1 by this activation: a roster in the env now
   refuses the start). This stays root's step, and it comes first.
2. Then the activation: SV1 (the plan with the new line-up or seat), SV2 (publish), SV3 (the check), the owner's fresh
   yes, SV4 (activate). SV4 refuses while any model the version can seat is off at its gate.

Taking a model away goes the other way: first activate a version that no longer seats it, then (once the debates on the
older version have finished) take it out of `enabled_models`. A model that no declared target serves, or whose company has no
gate socket in the env, is refused by the check (`SETTINGS_NEEDS_ENV_CHANGE:TARGET:<model>`,
`SETTINGS_NEEDS_ENV_CHANGE:GATE_SOCKET:<provider>`): that is an upload. (The check's `SETTINGS_GATE_UNREVIEWED` concerns
an older sealed version whose code accepted a model or level the current code no longer reviews; a new plan with an
unreviewed AI already stops at SV1.)

**A new line-up file from the active one.** Once the active version carries the row (T+1 and later), its line-up is
read from the database into this change's `$SART`, as root 0644; before T+1, "The line-up file" above prints it from the
env file instead.

```sh
set -euo pipefail
. /root/preview-archive/settings-names.sh
# The active version's line-up row, as the plan member {"lineUp":{…}}, into $SART/line-up-now.json (root 0644).
[ ! -e "$SART/line-up-now.json" ] || { echo "LINEUP_NOT_DONE: $SART/line-up-now.json exists (look first)"; exit 1; }
ROW=$(psqlq "SELECT jsonb_build_object('lineUp', value_json - 'kind') FROM register.register_row WHERE register_version = $AV AND row_key = 'previewLineUpPolicy'")
[ -n "$ROW" ] || { echo "LINEUP_NOT_DONE: the active version $AV has no line-up row (before T+1: \"The line-up file\" above)"; exit 1; }
( umask 022; jq -c . <<<"$ROW" > "$SART/line-up-now.json" )
jq -r '.lineUp | "free: \(.free_model_ids | join(", "))\npremium: \(.premium_model_ids | join(", "))\nthinking table: \(if .thinking_levels == null then "none" else (.thinking_levels | keys | join(", ")) end)"' "$SART/line-up-now.json"
echo "the active line-up: $SART/line-up-now.json"
```

Then each change is a new file beside it (a new lower-case name in `$SART`, root 0644 under the names file's umask),
given as SV1's `LINEUP`, for example:

```sh
. /root/preview-archive/settings-names.sh
# "Take MiMo off Premium":
jq -c '.lineUp.premium_model_ids -= ["XiaomiMiMo/MiMo-V2.6-Pro"]' "$SART/line-up-now.json" > "$SART/line-up-no-mimo-premium.json"
# "DeepSeek low for pros & cons" (its level and other steps are kept):
jq -c '.lineUp.thinking_levels["deepseek-ai/DeepSeek-V4.1-Flash-1017"].steps.pros_cons = "low"' "$SART/line-up-now.json" > "$SART/line-up-deepseek-low.json"
```

The owner reads the change in SV1's delta as `previewLineUpPolicy` `changed`, with the old and the new value. A trial
debate first is optional (tools/preview-practice/README.md, "Trying a new line-up before an activation").

**What the env setting no longer does.** From T+1 on, `PREVIEW_PROVIDER_TEST_CONFIG_JSON` in each release's
`api-<label>.env` and `runner-<label>.env` carries only the gate part (`budget_socket`, `deployment`,
`requested_thinking_level`, `scope_id`, optional `anthropic_budget_socket`). Writing rosters or a `thinking_levels` table
back into it does not change the line-up: both processes refuse to start (`PREVIEW_LINE_UP_ENV_CONFLICT`; the
launchers print only `PREVIEW_API_STARTUP_REFUSED` / `PREVIEW_RUNNER_STARTUP_REFUSED`).

### Taking Qwen out of the live line-up

**In plain words.** DeepInfra does not run Qwen3.8-Flash itself: it passes those requests to a partner company it does
not name (`docs/legal/2026-11-24-partner-model-out.md`). From the release that carries that note on, the Privacy Policy,
the Terms and the Provider Register name no such company, and that release's code refuses every new settings version
that seats Qwen, in a list of AIs or in an answer seat. Its row stays, so debates already recorded with Qwen read and
show as before, and a debate admitted on an older version still finishes on it. So the order is fixed:

1. **First, with the release that runs now, an activation without Qwen** (the steps below). Nothing is uploaded. On the
   live server this is done (the dated note above says when and with which version); the steps stay here as the record
   of how, and for any server that still seats Qwen.
2. **Then the upload** that carries the new texts. QWENOUT (below) is what that upload runs first, before its SB1: it
   prints `QWENOUT_DONE` only when the active version seats no Qwen and no open debate runs on a version that does, so
   the texts are true from the moment the upload switches the site.
3. **Last, the gate**: Qwen out of the DeepInfra gate's `enabled_models`, once nothing can still call it. An ask checks
   only the models its line-up seats, so once no version seats Qwen, no ask sends it anything. A release from before
   that rule (its `apps/api/src/provider-discovery.ts` has no `probeModelIds`) checks every declared model at every ask, so it still checks Qwen
   at every ask, with the fixed check question and no one's text, until this step.

**If the order is wrong.** Nothing goes down and nothing is half-uploaded: the new code stops before anything is written
whenever the active version still seats Qwen. The practice (SB2, on the Mac) stops when it composes the next version,
and SB3 stops with `SB3_NOT_DONE: the native operator refused the plan`; the line the native operator printed just above
`nat: exit 1` names the cause, `PREVIEW_LINE_UP_POLICY_INVALID:free_model_ids:partner_served` (or `premium_model_ids`),
or `PREVIEW_REGISTER_SNAPSHOT_REFUSED: answer-seat-partner-served` for a seat. The site keeps running the old release. Set
SB3's files aside with SB3b, take Qwen out (the steps below), and start the upload again from SB1 (SB1 records the active
version; the new one must be the base). The new release's API and runner never refuse to start over it: they load an
older version that seats Qwen for the debates admitted on it, and its check (SV3) names such a version
`SETTINGS_GATE_PARTNER_SERVED:Qwen/Qwen3.8-Flash` (its hint says to take that AI out of the line-up and the seats), so
it is never activated on that release, by SV4 or by SV6 going back to it.

**The steps (with the release that runs now).**

1. SV0, as written.
2. "A new line-up file from the active one" above: `$SART/line-up-now.json`.
3. The file without Qwen, both lists, and its entry in the thinking table, which would seat nothing (a table that is
   left empty becomes `null`: a table may not be empty):

```sh
. /root/preview-archive/settings-names.sh
# Qwen3.8-Flash out of both lists of AIs and out of the thinking table.
jq -c '.lineUp.free_model_ids -= ["Qwen/Qwen3.8-Flash"] | .lineUp.premium_model_ids -= ["Qwen/Qwen3.8-Flash"] | .lineUp.thinking_levels |= (if . == null then null else (del(.["Qwen/Qwen3.8-Flash"]) | if . == {} then null else . end) end)' "$SART/line-up-now.json" > "$SART/line-up-no-qwen.json"
jq -r '.lineUp | "free: \(.free_model_ids | join(", "))\npremium: \(.premium_model_ids | join(", "))\nthinking table: \(if .thinking_levels == null then "none" else (.thinking_levels | keys | join(", ")) end)"' "$SART/line-up-no-qwen.json"
# The answer seats the next plan keeps (SV1 reads them from CP): none may be Qwen's ref.
jq -r '(.answerSeats // {}) | to_entries[] | select(.value == "preview:qwen-3-8-flash") | "seat \(.key) is Qwen: set SEATS in SV1 without it"' "$CP"
```

   Neither list may be left with one maker only: SV1 would stop with `PREVIEW_LINE_UP_POLICY_INVALID:maker_rule`. Then
   add another AI to that list in the file (for example DeepSeek). The jq line is the general recipe; a version that
   keeps Qwen's entry in the thinking table while neither list names Qwen is harmless as well: an entry seats nothing,
   and the kits, check-version and the activation's gate check all accept it (`tests/unit/partner-served-line-up.test.ts`).
   The activation on the live server kept that entry.
4. SV1 with `LINEUP="$SART/line-up-no-qwen.json"` (and `SEATS` without Qwen, if the last command printed a seat). The
   owner reads one changed row, `changed previewLineUpPolicy (…)`: its `old:` value names `Qwen/Qwen3.8-Flash` in the
   lists, its `new:` value does not, and everything else in it is the same; with new `SEATS`, the seat rows change too.
   No other row may differ (`nodeRuntimeVersion`'s source reference aside).
5. SV2, SV3 (it must print PASS), the owner's fresh yes in the live chat naming the version, PASS and "Qwen3.8-Flash
   leaves both lists for new debates", SV4, then SV5. SV5's last lines (`open debates on version: …`) show the debates
   still running on the version before: they keep Qwen until they finish.

**QWENOUT (read-only), right before the upload's SB1.** It reads the active version's lists and answer seats, then
SV5's open debates (a work item `READY` or `CLAIMED`) by the version they run on. A debate admitted before the
activation keeps its version, and with it Qwen, until it finishes; so does one continued in the old release. While one
is open on a version whose lists or answer seats name Qwen, QWENOUT stops: wait for those debates to finish, then run
QWENOUT again. A version an open debate runs on that has no line-up row is named too: ask.

A debate paused at the monthly limit is listed on its own line (`paused at the monthly limit, on version: …`) and does
not stop QWENOUT. Its work is parked, as the runners and the release's retirement read it
(`identity.run_work_is_parked`): no runner takes it until the person presses Continue. After the upload a Continue
moves it to the new release and, since that release never passes a version that seats Qwen, to the active version,
which has none. Before the switch, though, a Continue would run it on in the old release, on its own version, with Qwen.
So between QWENOUT and the switch (SB13), do not press Continue on a debate from before the activation; if one is
continued all the same, run QWENOUT again before the switch.

```sh
set -euo pipefail
# QWENOUT: read-only. Whether Qwen3.8-Flash can still be called: by the active settings version (its lists of AIs and its answer seats), or by an open debate on a version that seats it.
L=/opt/debateai-v3-preview/operator/lifecycle-v1/dialectical-engine/deploy/preview-lifecycle/v1
lc() { /usr/bin/env -i PATH=/usr/sbin:/usr/bin:/sbin:/bin /opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node "$L/$1" "${@:2}"; }
psqlq() { runuser -u postgres -- /usr/lib/postgresql/18/bin/psql -h /run/debateai-v3-preview/postgresql -p 5434 -d debateai -XAt -c "$1"; }
AV=$(lc settings-version.mjs status | sed -n 's/^DEBATEAI_SETTINGS_STATUS //p' | jq -er .effectiveActive)
printf '%s\n' "$AV" | grep -qxE '[1-9][0-9]*' || { echo "QWENOUT_NOT_DONE: no active version read"; exit 1; }
ROW=$(psqlq "SELECT value_json::text FROM register.register_row WHERE register_version = $AV AND row_key = 'previewLineUpPolicy'")
[ -n "$ROW" ] || { echo "QWENOUT_NOT_DONE: the active version $AV has no line-up row: ask"; exit 1; }
LISTED=$(jq -r '[.free_model_ids[], .premium_model_ids[]] | map(select(. == "Qwen/Qwen3.8-Flash")) | length' <<<"$ROW")
SEATED=$(psqlq "SELECT count(*) FROM register.register_row WHERE register_version = $AV AND row_key IN ('synthesizerRoleRef', 'evaluatorRoleRef', 'storytellerRoleRef', 'storyCheckerRoleRef') AND value_json->>'providerRef' = 'preview:qwen-3-8-flash'")
echo "active settings version $AV: Qwen in the lists $LISTED time(s), in the answer seats $SEATED time(s)"
[ "$LISTED" = 0 ] && [ "$SEATED" = 0 ] || { echo "QWENOUT_NOT_DONE: the active version still seats Qwen: take it out first (the steps above)"; exit 1; }
# SV5's open debates, by the version they run on: only the versions that name Qwen in a list or an answer seat, or have no line-up row.
QV="SELECT r.register_version||' '||count(DISTINCT r.run_id)||CASE WHEN bool_or(l.value_json IS NULL) THEN ' (no line-up row: ask)' ELSE '' END FROM core.run r JOIN core.work_item w ON w.run_id = r.run_id LEFT JOIN register.register_row l ON l.register_version = r.register_version AND l.row_key = 'previewLineUpPolicy' WHERE w.state IN ('READY', 'CLAIMED') AND (l.value_json IS NULL OR (l.value_json->'free_model_ids') ? 'Qwen/Qwen3.8-Flash' OR (l.value_json->'premium_model_ids') ? 'Qwen/Qwen3.8-Flash' OR EXISTS (SELECT 1 FROM register.register_row s WHERE s.register_version = r.register_version AND s.row_key IN ('synthesizerRoleRef', 'evaluatorRoleRef', 'storytellerRoleRef', 'storyCheckerRoleRef') AND s.value_json->>'providerRef' = 'preview:qwen-3-8-flash'))"
# A debate paused at the monthly limit has its work parked (the runners' and the retirement's own test): listed apart, it does not stop QWENOUT.
PAUSED=$(psqlq "$QV AND identity.run_work_is_parked(w.run_id, w.state, w.claim_deadline) GROUP BY r.register_version ORDER BY r.register_version")
[ -z "$PAUSED" ] || printf '%s\n' "$PAUSED" | sed 's/^/paused at the monthly limit, on version: /'
OPEN=$(psqlq "$QV AND NOT identity.run_work_is_parked(w.run_id, w.state, w.claim_deadline) GROUP BY r.register_version ORDER BY r.register_version")
[ -z "$OPEN" ] || { printf '%s\n' "$OPEN" | sed 's/^/open debates that can still call Qwen, on version: /'; echo "QWENOUT_NOT_DONE: debates on a version that seats Qwen are still open: wait for them to finish, then run QWENOUT again"; exit 1; }
echo "open debates on a version that seats Qwen: none"
echo QWENOUT_DONE
```

**Then the gate.** Once the upload's old release has retired (SB14) and SV5's query (`open debates on version: …`)
shows no open debate on a version from before the activation above, write the DeepInfra gate's GO again without Qwen:
`deploy/preview-gate/v3/README.md`, "Switching on DeepSeek, MiMo and Qwen", step 2, with
`enabled_models:["zai-org/GLM-5.3-Flash","deepseek-ai/DeepSeek-V4.1-Flash-1017","XiaomiMiMo/MiMo-V2.6-Pro"]` and everything
else the same, then `stop`, `activate` and the start check. From then on the gate itself refuses any Qwen call, and SV4
refuses any version that seats it (`SETTINGS_GATE_MODEL_DISABLED`).

**Bringing Qwen back** needs, in this order: DeepInfra's written answer naming the company that serves Qwen3.8-Flash,
where it processes, how long it keeps data, whether it may train on it, the transfer basis and a contact, checked and
recorded in a dated note under `docs/legal/`; that company's entry in the Register, filled from those facts, and the
Privacy Policy and the Terms naming it in a new version (a new recipient: Privacy Policy section 14 says people are told
before it receives anything); then the code, in an upload: the `partnerServed` mark off Qwen's row in
`packages/providers/src/preview-models.ts`, or a rule that seats a partner-served model only beside its checked entry,
with the set of partner-served models pinned in `tests/unit/partner-served-line-up.test.ts` changed with it; then the
gate's `enabled_models` and an activation with Qwen in a list. If DeepInfra instead runs Qwen on its own servers (no
"Partner" tag on its model page), the mark comes off in an upload and no new entry is needed.

### The first upload with this change (T+1)

**In plain words.** Once, in the first side-by-side upload (T+1, the release that brings Phase 2 and the line-up row,
owner answer Q-L1), the line-up moves out of the env setting into the settings version. On that day nothing changes for
debates: T+1's own site version carries exactly the line-up and thinking table T runs. T's own files are not touched,
so every way back (WB1, WB2) runs T as before, on its own env line-up. Four additions to "Side-by-side release (from
T+1)", in this order (on the drained path: the first two the same, the third right after DR1, the fourth after DR5 and
before DR6):

1. **Before SB3: today's line-up into the release's artifacts folder.** The new release's own checker prints the old
   release's env line-up as the plan member.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# T+1 only, before SB3: the old release's env line-up, as the plan member {"lineUp":{…}}, into $ART/line-up.json (root 0644).
[ ! -e "$ART/line-up.json" ] || { echo "LINEUP_NOT_DONE: $ART/line-up.json exists (look first)"; exit 1; }
cmp -s "$S/api-$OLABEL.env.before" "$E/api-$OLABEL.env" || { echo "LINEUP_NOT_DONE: api-$OLABEL.env moved since SB1"; exit 1; }
TMP=$ART/line-up.json.printing
( umask 022; cd "$CAPI/dialectical-engine" && /usr/bin/env -i PATH=/usr/bin:/bin /opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node --import ./node_modules/tsx/dist/loader.mjs tools/preview-practice/check-thinking-levels.ts --print-line-up --settings "$E/api-$OLABEL.env" > "$TMP" ) || { echo "LINEUP_NOT_DONE: the checker refused the value (run it without the redirect to read why; $TMP is only a draft)"; exit 1; }
jq -e '.lineUp.free_model_ids and .lineUp.premium_model_ids' "$TMP" > /dev/null || { cat "$TMP"; echo "LINEUP_NOT_DONE: no line-up printed (the old release's setting has only the gate part: this is not the first upload with the line-up row)"; exit 1; }
[ "$(stat -c '%U %a' "$TMP")" = "root 644" ] || { echo "LINEUP_NOT_DONE: the draft is not root 0644"; exit 1; }
mv "$TMP" "$ART/line-up.json"
jq -r '.lineUp | "free: \(.free_model_ids | join(", "))\npremium: \(.premium_model_ids | join(", "))\nthinking table: \(if .thinking_levels == null then "none" else (.thinking_levels | keys | join(", ")) end)"' "$ART/line-up.json"
echo "line-up file: $ART/line-up.json (SB3's LINEUP)"
```

2. **SB3 with `LINEUP="$ART/line-up.json"`.** T+1's site version is planned with that `lineUp`. The owner reads
   `previewLineUpPolicy` as `added` in the delta, with exactly the lists and the table printed above; SB6's yes names
   it ("the line-up moves into the settings version, unchanged"). Later uploads leave `LINEUP` empty: the row comes
   with the active version.
3. **Right after SB5: the new release's two env files in the sockets-only form.** SB5's `derive` copied the old
   release's `PREVIEW_PROVIDER_TEST_CONFIG_JSON` byte for byte, line-up included; beside a site version that carries the
   row it would refuse the start (`PREVIEW_LINE_UP_ENV_CONFLICT`, owner answer Q-L2). This keeps only its gate part, in
   `api-$LABEL.env` and `runner-$LABEL.env` alike, and prints no value. The old release's files stay as they are (SB5's
   SAME check compares only the gate sockets and the scope across the two releases, so it still holds). `ui-$LABEL.env`
   keeps its model list: the website's start-up check accepts the sockets-only API setting beside any reviewed list.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# T+1 only, right after SB5: PREVIEW_PROVIDER_TEST_CONFIG_JSON of api- and runner-<LABEL>.env keeps only its gate part. No value is printed.
K=PREVIEW_PROVIDER_TEST_CONFIG_JSON
for SVC in api runner; do [ "$(grep -c "^$K=" "$E/$SVC-$LABEL.env")" = 1 ] || { echo "SOCKETS_NOT_DONE: $K is not in $SVC-$LABEL.env exactly once"; exit 1; }; done
[ "$(sed -n "s/^$K=//p" "$E/api-$LABEL.env")" = "$(sed -n "s/^$K=//p" "$E/runner-$LABEL.env")" ] || { echo "SOCKETS_NOT_DONE: the API's and the runner's values differ (SB5's SAME check stops that): ask"; exit 1; }
G=$(sed -n "s/^$K=//p" "$E/api-$LABEL.env" | jq -ce '{budget_socket, deployment, requested_thinking_level, scope_id} + (if has("anthropic_budget_socket") then {anthropic_budget_socket} else {} end) | select(all(.[]; type == "string" and length > 0))') || { echo "SOCKETS_NOT_DONE: the value has no complete gate part: ask"; exit 1; }
for SVC in api runner; do
  F=$E/$SVC-$LABEL.env; D=$S/$SVC-$LABEL.env.derived
  [ -e "$D" ] || { cp -p "$F" "$D"; chmod 0600 "$D"; }
  MODE=$(stat -c '%a %U:%G' "$F")
  cp -p "$F" "$F.sockets"
  G="$G" awk -v k="$K" 'index($0, k "=") == 1 { print k "=" ENVIRON["G"]; next } { print }' "$F" > "$F.sockets"
  diff <(grep -v "^$K=" "$D") <(grep -v "^$K=" "$F.sockets") > /dev/null || { echo "SOCKETS_NOT_DONE: another line of $SVC-$LABEL.env would change ($F.sockets is only a draft)"; exit 1; }
  [ "$(stat -c '%a %U:%G' "$F.sockets")" = "$MODE" ] || { echo "SOCKETS_NOT_DONE: the draft's mode or owner differs ($F.sockets)"; exit 1; }
  mv "$F.sockets" "$F"
done
[ "$(sed -n "s/^$K=//p" "$E/api-$LABEL.env")" = "$G" ] && [ "$(sed -n "s/^$K=//p" "$E/runner-$LABEL.env")" = "$G" ] || { echo "SOCKETS_NOT_DONE: a file does not carry the gate part (the copies before: $S/*-$LABEL.env.derived)"; exit 1; }
[ "$(jq -cS '{budget_socket, anthropic_budget_socket, scope_id}' <<<"$G")" = "$(sed -n "s/^$K=//p" "$E/api-$OLABEL.env" | jq -cS '{budget_socket, anthropic_budget_socket, scope_id}')" ] || { echo "SOCKETS_NOT_DONE: the gate part differs from the old release's: ask"; exit 1; }
for SVC in api runner; do
  C=$( cd "$CAPI/dialectical-engine" && /usr/bin/env -i PATH=/usr/bin:/bin /opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node --import ./node_modules/tsx/dist/loader.mjs tools/preview-practice/check-thinking-levels.ts --settings "$E/$SVC-$LABEL.env" 2>&1 ) || { echo "$C"; echo "SOCKETS_NOT_DONE: the checker refused $SVC-$LABEL.env"; exit 1; }
  grep -q 'No line-up in this setting' <<<"$C" || { echo "SOCKETS_NOT_DONE: $SVC-$LABEL.env is not in the sockets-only form"; exit 1; }
done
echo "api-$LABEL.env and runner-$LABEL.env: sockets-only (the line-up lives in the settings version)"
```

4. **After SB10 (the new release is pinned) and before SB11: the check of T+1's own site version.** Both halves of the
   new release dry-boot it, each with its own env file and its own declared targets, so every model the version can
   seat is served by both processes' targets and has its gate socket (and so its company is on the providers page, which
   lists what the API reaches). A version without the row beside the sockets-only setting fails here
   (`PREVIEW_LINE_UP_REQUIRED`: SB3 ran without `LINEUP`); so does a model no target serves. On FAIL nothing has started:
   WB1 (drained path: rbD-B), then a corrected upload.

   **This is also the dry check of the stricter "run ceiling covers one call" rule (rulings R79, R81; owner,
   2026-10-23).** `settings-version.mjs check <label> <site version>` (the block below, before the switch) asks of every
   version, the site's own included, whether one debate's arguing ceiling pays for the first call of each preview
   line-up (free and premium), and fails `RUN_CEILING_BELOW_ONE_CALL` if not. The services' boot does not ask this of the
   site version yet. If the check passes, the boot is made just as strict in the upload after T+1 (a follow-up code
   change, not part of this upload). If it fails with that code, nothing has started: stop and ask the owner before WB1 or anything else.

   **The check makes the new release's `lifecycle-current-<label>` folder** (root, 0755) when the release has never
   started, the way prestart does: a drained upload checks before the first start (R22, 2 November 2026: older tools
   refused `LIFECYCLE_WRITE_REFUSED` here). `CURRENT_DIRECTORY_REFUSED`: it could not make it; nothing ran.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# T+1 only, after SB10, before SB11: both halves of the new release dry-boot its own site version (no AI call).
V=$(cat "$S/new-register-version")
RC=0; OUT=$(lc settings-version.mjs check "$LABEL" "$V" 2>&1) || RC=$?
printf '%s\n' "$OUT" > "$S/settings-check-site-$V.json"
jq -r 'if .event == "PREVIEW_SETTINGS_CHECKED" then "verdict \(.verdict) for version \(.version) on \(.releaseKey) (receipt \(.receipt))", (.hints[] | "  \(.code): \(.hint)") else tostring end' <<<"$OUT" 2>/dev/null || echo "$OUT"
[ "$RC" = 0 ] || { echo "SITECHECK_NOT_DONE: not PASS (exit $RC, the lines above): stop; WB1 takes the new release away (drained path: rbD-B)"; exit 1; }
echo "the new release passes its own site version $V"
```

### The providers page

- **It follows the API by itself.** The "AI providers" legal page (`/providers`) names the companies the API's declared
  targets (`PROVIDER_DISCOVERY_TARGETS_JSON`) reach, read from the API at request time (`GET /v1/public/ai-providers`),
  companies only, no models. Today: DeepInfra and Anthropic. When the API does not answer, the page shows its last good
  answer, however old; if it never had one, every company of the reviewed catalogue: it never hides one.
- **A line-up or model change never needs a website upload.** Activations change no page; nor does a new model of a
  company the page already names.
- **Adding a company is an upload**, never an activation: its code, a reviewed spending gate, its targets in the env,
  and its legal facts checked by a person into the catalogue (`apps/ui/lib/legal/pages.ts`). The page lists it from that
  release on: the switch hands the website and the API to the new release together, before its runner takes a debate.
  The page itself needs no edit for this: it lists the company by itself, from the new release's declared targets, once
  that release is current, and its intro keeps saying "This list is kept up to date automatically. It always shows the
  companies we currently send data to." (owner, 2026-10-23).
- **A new AI company: tell people first, and note it in the Register (only an upload that adds one).** The Privacy
  Policy (its sections 14 and 5) makes two promises the owner keeps (2026-10-23), so before that upload's switch:
  1. **Privacy Policy §14: tell people before.** Before a new recipient starts receiving data, people are told by email
     and in the product, and given time to object. So the owner tells the users which company is added and what it will
     receive, by email and in the product, and the switch (SB13; on the drained path, the downtime at DR2) waits until
     the notice has gone out and that time has passed. There is no tool for this in the release kit: the owner sends the
     notice.
  2. **Privacy Policy §5: note the change in the Register.** The Register is the `/providers` page; its facts are the
     reviewed catalogue in `apps/ui/lib/legal/pages.ts` (one entry per company, listed in `REVIEWED_PROVIDER_COMPANIES`,
     its host in `PROVIDER_COMPANY_HOSTS` in `packages/providers/src/provider-companies.ts`). The upload's code adds the
     company's row there, with its facts checked by a person and its `checkedOn` date (the page shows it as "Last
     checked"); `docs/missions/provider-register/FILL-IN.md` lists the fields. The Register has no version number or
     change list of its own today, so that dated row is the note; a version line or change list on the page would be a
     separate change, the owner's call.

  No legal text changes for this step, and no Privacy Policy version. The yes before the switch names both (SB6; the
  drained path's yes before DR2). An upload that adds no new company skips this step: so does every activation (a
  line-up or model change) and a new model of a company the page already names.
- **A company listed before it receives anything.** A company is added when it starts receiving data. An upload can
  list a company on the page while no line-up seats any of its models: its gate is installed, and no debate uses it
  (as the upload that brought the Amazon gate did, before that gate was removed). When only the owner's
  and the team's accounts exist at such an upload, it owes no §14 notice: the company receives nothing at it. Its yes
  says so instead (that no notice is owed, and why), and the company's dated Register row is in the release as above.
  The notice is then owed before the activation that first seats one of its models, when any account outside the team
  exists by then, and that activation waits until the time to object has passed. When accounts outside the team exist
  already at such an upload, ask before its yes. An account outside the team is an account of anyone other than the
  owner and the team: the owner's own test sign-ups (MAIN-SITE.md 4.3) do not count; a friend's or NETOPIA's tester's
  do. When unsure, ask.
- **A company leaves the targets one release later.** The page shows only what the API it is served by can reach, but
  after a switch the old release's runner keeps finishing its own debates for up to 6 hours, still sending text to the
  companies it used. So take a company's targets out only in an upload after the release that stopped using it (by an
  activation or an upload), never in that same upload; otherwise the page would drop the company while it may still
  receive text. The tools hold the first half of the order: a release without the company's targets refuses a settings
  version that still seats one of its models (the check names `SETTINGS_NEEDS_ENV_CHANGE:TARGET:<model>`).
- **The website build's model list** (`ui-build --models`, `NEXT_PUBLIC_PREVIEW_FREE_MODEL_IDS_JSON`) now only sets the
  new-debate page's fallback list (shown when an older API sends no line-up with the room read), the new-debate page's
  maximum depth (a build with the flag set offers the preview's shallower ceiling) and the ask proxy's time limit for the
  preview's ask (1,260 s); the providers page no longer reads it. The UI start-up check still demands that
  `ui.env` and the build name the same list.

## The Amazon Bedrock gate: removed, and the steps every upload keeps

**Removed.** From the release that carries this change on, the app has no route to Amazon Bedrock: OpenAI's GPT-6
Luna reaches the site through NanoGPT, and from the upload that brings the OpenAI gate through OpenAI itself ("The NanoGPT
gate: the upload that brings it" and "The OpenAI gate: the upload that brings it", below). Amazon never served
the model to the site's account, so no debate ever called the Amazon gate, and no settings version could seat Amazon's
Luna once the app marked it as not served to us. The code no longer knows the Amazon gate's socket
(`bedrock_budget_socket`), Luna's Amazon address (`preview:gpt-6-luna`, model `us.openai.gpt-6-luna`) or the gate's
name: the new API and runner refuse to start while their files name the socket or the address
(`PREVIEW_PROVIDER_TEST_CONFIGURATION_INVALID`, `PROVIDER_DISCOVERY_TARGET_SET_MISMATCH`). A register version sealed
before still lists the address among its providers; the new code needs no address for it. This release's tools
(`deploy/preview-lifecycle/v1/common.mjs`) no longer list the Amazon gate either. So the pieces of the upload that
brought the gate that installed it and switched it on are never run again, and nothing in these
guides installs, keys, probes or switches on the Amazon gate. The gate itself is taken off the server after the upload
that carries this change ("Taking the Amazon gate off the server", below).

**In plain words.** The steps below are the ones every upload keeps from that upload. They ask only for the other
gates (DeepInfra, Anthropic, Perplexity and NanoGPT, and the OpenAI gate from the upload that brings it on). Two of them change the files of the new release only: LUNAROW the
practice's copy of the settings on the Mac, BEDROCK_ENV the new release's `api-<LABEL>.env` and `runner-<LABEL>.env`.
The old release's files stay as they are: the running code still needs Luna's Amazon address while its register
version lists it, and refuses to start without it (`PROVIDER_DISCOVERY_TARGET_SET_MISMATCH`), so taking it out of the
running release's files would stop that release at its next start.

In the order the upload meets them:

| When | What | Its check |
|---|---|---|
| before SB2, on the Mac | NanoGPT's Luna address last in the practice's copy of `settings.env`, Amazon's taken out | LUNAROW |
| after SB2 (in any case after SB1), before SB3, only when A2 listed a changed gate file | piece 1: every installed gate on this release's gate code (on the upload that brings the OpenAI gate, before SB2: "The OpenAI gate: the upload that brings it") | GATESBEFORE first, then GATES4 |
| SB4 | the gate files reviewed (`GRR`) and the changed operator files reviewed (`LIFE=yes`) | SB4 |
| right after the env files (SB5; on the drained path, DR1) | piece 3: the new release's two files without the Amazon socket and address, with NanoGPT's | BEDROCK_ENV (then RETIRED_ENV, next section, and OPENAI_ENV on the upload that brings the OpenAI gate) |
| right before the owner's yes (SB6; on the drained path, the yes before DR2) | everything the switch and the new services will ask of the gates, and no sealed version that seats Amazon's Luna | GATEREADY, then GATELIVE, then AMAZONROWS (then REMOVALSCHECK, next section) |
| once the old release is retired (right after DR6 on the drained path; SB14's receipt side by side), on the owner's yes, once | the Amazon gate taken off the server ("Taking the Amazon gate off the server") | AMAZON_OFF_UNITS, then AMAZON_OFF_FOLDERS |

From the upload that removes the retired steps' settings on, two more steps sit among these: RETIRED_ENV right after
BEDROCK_ENV, and REMOVALSCHECK right after AMAZONROWS, last before the yes ("The retired steps' settings and the older
grading", after this section). On the upload that brings the OpenAI gate, OPENAI_ENV comes right after RETIRED_ENV ("The
OpenAI gate: the upload that brings it").

Piece 1 restarts gates and runs `activate`, so it never runs inside an upload's window from SB3 to the end of the
switch (SB13; on the drained path, DR6), where only the brakes may run (`deploy/preview-auth-dev/v1/MAIN-SITE.md`,
"The order rules"). The Amazon removal changes no gate file (the gate program keeps its Amazon profile byte for byte,
so no gate is redeployed for this change): it adds to A2's gate-file line only guides, the removed gate's files and
lifecycle files, none of them a file the gates run (A10, "What a changed gate file is"). An upload that carries it and
nothing else has no piece 1. The upload that brings the OpenAI gate changes the gate files, so it has piece 1 ("The
OpenAI gate: the upload that brings it").

**Before SB2, on the Mac: NanoGPT's Luna address in the practice's settings (LUNAROW).** S-2 copies `settings.env`
from the shared `runner.env` and `api.env`, which no release has read since the transition (each release reads its own
`<service>-<label>.env`); S-2 rewrites the two values that differ (the version and the line-up part), and the copy
lists six model addresses. Whether it names the web search socket (`perplexity_budget_socket`) is read in the copy
itself: the start step's Plus run of SB2 runs only when the practice's own `settings.env` names it. The practice runs
this code's next register, which lists eight references (seven models: GLM under two references, Luna once, through
NanoGPT), so it stops with
`PROVIDER_DISCOVERY_TARGET_SET_MISMATCH` before the debate starts (nothing is spent). LUNAROW adds NanoGPT's row for
Luna, printed by this commit's own code (the row BEDROCK_ENV keeps on the server), to the copy in `$P` only, and takes
Amazon's row out when the copy holds it; the server's files do not change. The copy then holds seven addresses: the
register's eighth reference, DeepSeek's -1017 build, is a later reference of its provider, and S-2's copy, taken from
the shared files, has none for it. `formats` accepts that (it parses the list, and a later reference may be missing),
and so do the runner's start check and the practice's debate mode (the API's discovery resolver lets a later
reference miss too). DS1017ROW then adds the -1017 row to the practice's copy, so the practice runs on the addresses the
server's files hold. That block is in "A newer build of a seated model: the
upload that brings it (DeepSeek's -1017)", under "The practice (DS1017ROW, on the Mac)". It is safe to run right after
LUNAROW, the same way and in the same terminal, and twice: it puts the row right after the older build's, so NanoGPT's
row for Luna stays last, and the copy then holds eight addresses. Only its block is needed, not that upload's
`--line-up` file. Save the block on the Mac, outside the
project folder (`rm -f ~/luna-row.sh; nano ~/luna-row.sh`, paste, Ctrl-O, Enter, Ctrl-X). Run it in S-6's second
terminal, where you set `P` to S-5's folder (S-5's own terminal is busy with its `ssh -N`): after S-5's `scp`, and
before S-6's `formats`. Run `bash ~/luna-row.sh <the full path of the dialectical-engine folder> "$P/settings.env"`.

```bash
#!/usr/bin/env bash
# LUNAROW: NanoGPT's model address for Luna, printed by this commit's own code, added last to the practice's copy of settings.env on the Mac, and Amazon's taken out. Nothing on the server changes; no value is printed.
set -euo pipefail
REPO=$(cd "${1:?usage: bash luna-row.sh <the dialectical-engine folder> <the settings.env of the practice>}" && pwd)
F=${2:?usage: bash luna-row.sh <the dialectical-engine folder> <the settings.env of the practice>}
KC=PREVIEW_PROVIDER_TEST_CONFIG_JSON; KT=PROVIDER_DISCOVERY_TARGETS_JSON
nd() { echo "LUNAROW_NOT_DONE: $1"; exit 1; }
[ -f "$F" ] || nd "$F is not a file (S-5 copies settings.env into the folder P)"
[ "$(grep -c "^$KT=" "$F" || true)" = 1 ] || nd "$KT is not in $F exactly once: ask"
ROW=$(zsh -lic "cd '$REPO' && node --import ./node_modules/tsx/dist/loader.mjs --input-type=module -e 'import { previewTargetJsonRow } from \"./packages/providers/src/preview-models.ts\"; console.log(JSON.stringify(previewTargetJsonRow(\"preview:gpt-6-luna-nanogpt\")));'" | tail -n 1) || nd "this commit's code did not print NanoGPT's row for Luna (are the packages installed?)"
[ "$(jq -r '[.provider_ref, .model] | join(" ")' <<<"$ROW" 2>/dev/null || true)" = "preview:gpt-6-luna-nanogpt openai/gpt-6-luna" ] || nd "the row the code printed is not NanoGPT's row for Luna: ask"
T=$(sed -n "s/^$KT=//p" "$F" | jq -ce --argjson row "$ROW" 'map(select(.provider_ref != "preview:gpt-6-luna")) as $all | ($all | map(select(.provider_ref == "preview:gpt-6-luna-openai"))) as $own | select($own == [] or $all[-1:] == $own) | ($all | map(select(.provider_ref != "preview:gpt-6-luna-openai"))) | (if any(.[]; .provider_ref == $row.provider_ref) then . else . + [$row] end) | select(.[-1:] == [$row]) | . + $own') || nd "$F holds another row for Luna, or NanoGPT's row for Luna is not last: ask"
[ -e "$F.before-luna" ] || cp -p "$F" "$F.before-luna"
cp -p "$F" "$F.luna"
T="$T" awk -v kt="$KT" 'index($0, kt "=") == 1 { print kt "=" ENVIRON["T"]; next } { print }' "$F" > "$F.luna"
# The configuration line is left out of the comparison too: OPENAIROW, run after this block, adds the OpenAI socket there.
diff <(grep -v -e "^$KC=" -e "^$KT=" "$F.before-luna") <(grep -v -e "^$KC=" -e "^$KT=" "$F.luna") > /dev/null || nd "another line of $F would change ($F.luna is only a draft): ask"
mv "$F.luna" "$F"
N=$(sed -n "s/^$KT=//p" "$F" | jq 'length'); W=$(sed -n "s/^$KT=//p" "$F" | jq -r 'if [map(select(.provider_ref != "preview:gpt-6-luna-openai")) | .[-1:][].provider_ref] == ["preview:gpt-6-luna-nanogpt"] and all(.[]; .provider_ref != "preview:gpt-6-luna") then "last, the Amazon row out" else "NOT last" end')
echo "settings.env: $N model addresses, NanoGPT's row for Luna $W"
echo LUNAROW_DONE
```

What to expect: `settings.env: 7 model addresses, NanoGPT's row for Luna last, the Amazon row out`, then `LUNAROW_DONE`
(OpenAI's row, which OPENAIROW adds after DS1017ROW on the upload that brings the OpenAI gate, may follow NanoGPT's:
"The OpenAI gate: the upload that brings it"). A
second run changes nothing; the copy before is `$P/settings.env.before-luna`. Then the practice runs as before. Its line
`practising on this code's next version` lists the rows the next version changes and adds; they must match SB3's delta
(the hosted-base recipe's "match"). Luna itself sits out of the practice debate unless the line-up seats it through
NanoGPT. A new S-2 copy (for a second practice), or S-5's `scp` run again, brings the server's six-row `settings.env`
back: run LUNAROW, then DS1017ROW, again after it.

**At the start of the quiet hour, before piece 1: GATESBEFORE.** Piece 1 restarts the older gates, so first it
reads, without changing anything, what each gate's own start checks would say at that restart (the address checks of
its units, and the DeepInfra gate's model list), its service, its `state`, its halt reason and its calls in flight, and
when its address check last ran. A gate whose start check refuses would not come back after its restart; a gate that
halted by itself needs its reason read before anyone opens it again.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# GATESBEFORE: before piece 1, each older gate's own start checks as its service runs them, its service, state, halt reason and calls in flight. Read-only; prints no amount.
ck() { local R; R=$( { /usr/bin/python3 -I "$@" 2>/dev/null || true; } | tail -n 1); [ -n "$R" ] || { echo unread; return 0; }; jq -r 'if .status == "ok" then "ok" else "refused \(.error // .status)" end' <<<"$R" 2>/dev/null || echo unread; }
NOT=''
for G in deepinfra:deepinfra-budget-v3:provider-deepinfra-authority-v3:provider-budget:gate-addresses anthropic:anthropic-budget-v1:provider-anthropic-authority-v1:anthropic-budget:anthropic-addresses perplexity:perplexity-budget-v1:provider-perplexity-authority-v1:perplexity-budget:perplexity-addresses; do
  IFS=: read -r NAME FOLDER STATE UNIT TIMER <<<"$G"
  F=/opt/debateai-v3-preview/operator/$FOLDER
  case "$NAME" in
    deepinfra) C1=$(ck "$F/deepinfra_addresses.py" check --dropin /etc/systemd/system/debateai-preview-provider-budget.service.d/50-deepinfra-addresses.conf); C2=$(ck "$F/deepinfra_models.py" check --go /etc/debateai-v3-preview/provider-deepinfra-go-v3.json);;
    anthropic) C1=$(ck "$F/anthropic_addresses.py" check); C2=ok;;
    perplexity) C1=$(ck "$F/perplexity_addresses.py" check --dropin /etc/systemd/system/debateai-preview-perplexity-budget.service.d/50-perplexity-addresses.conf); C2=ok;;
  esac
  if [ "$C1" = ok ] && [ "$C2" = ok ]; then CK=ok; else CK="$C1, $C2"; fi
  J=$(gs "$F" "/var/lib/debateai-v3-preview/$STATE" 2>/dev/null || true); [ -n "$J" ] || J='{}'
  ST=$(jq -r '.state // "unread"' <<<"$J" 2>/dev/null || echo unread); RS=$(jq -r '.reason // "none"' <<<"$J" 2>/dev/null || echo unread); IF=$(jq -r '.in_flight // "unread"' <<<"$J" 2>/dev/null || echo unread)
  SA=$(systemctl show -p ActiveState --value "debateai-preview-$UNIT"); SN=$(systemctl show -p NRestarts --value "debateai-preview-$UNIT"); TL=$(systemctl show -p LastTriggerUSec --value "debateai-preview-$TIMER.timer")
  echo "$NAME: start checks $CK; state $ST; in flight $IF; reason $RS; service $SA, restarts $SN; address check last ran ${TL:-never}"
  [ "$CK" = ok ] && [ "$ST" = active ] && [ "$IF" = 0 ] && [ "$SA" = active ] || NOT="$NOT $NAME"
done
[ -z "$NOT" ] || { echo "GATESBEFORE_NOT_DONE: not ready for piece 1:$NOT (the lines above): repair that gate first with its own steps and the owner's yes (deploy/preview-gate/v3/README.md, Daily operations: Re-open after a halt, DeepInfra moved, A start refused with MODEL_NOT_LISTED; README-anthropic.md and README-perplexity.md, Daily operations), or ask"; exit 1; }
echo GATESBEFORE_DONE
exit 0
```

What to expect: three lines `<gate>: start checks ok; state active; in flight 0; reason none; service active, ...`,
then `GATESBEFORE_DONE`. Nothing has changed. A calls-in-flight count above 0 means a debate runs: wait for a quieter
moment and run it again. Any other gate named on the last line: no piece 1 yet.

**Piece 1, before SB3 (after SB2; on the upload that brings the OpenAI gate before SB2, before that gate's install and
the practice: "The OpenAI gate: the upload that brings it"), only when A2 listed a changed gate file (its line "gate files changed (A10: piece 1 when any)":
A10, "What a changed gate file is"; always on the upload that brings the OpenAI gate): every installed gate on this
release's gate code.** It needs the owner's yes and a quiet hour: each gate's `status` shows `in_flight` 0. Open one root shell
(`sudo -i`) and keep it for the whole piece. Paste each block into it in turn: a later block reads a value, such as
`R`, that an earlier block set. (These blocks are not scripts of MAIN-SITE.md's form.) For the DeepInfra, Anthropic,
Perplexity and NanoGPT gates, and the OpenAI gate once it is installed (not on the upload that brings it: it is
installed there on this release's code already), one after the other: `deploy/preview-gate/v3/README.md`, "Redeploy (2026-10-12)", steps 1
to 6, each with its own folder, GO, service and README:

| Gate | `G` | `GO` | `P` (its state folder, for `stop`, `status` and `activate`) | service | install step 1 of |
|---|---|---|---|---|---|
| DeepInfra | `/opt/debateai-v3-preview/operator/deepinfra-budget-v3` | `/etc/debateai-v3-preview/provider-deepinfra-go-v3.json` | `/var/lib/debateai-v3-preview/provider-deepinfra-authority-v3` | `debateai-preview-provider-budget.service` | `README.md` |
| Anthropic | `/opt/debateai-v3-preview/operator/anthropic-budget-v1` | `/etc/debateai-v3-preview/provider-anthropic-go-v1.json` | `/var/lib/debateai-v3-preview/provider-anthropic-authority-v1` | `debateai-preview-anthropic-budget.service` | `README-anthropic.md` |
| Perplexity | `/opt/debateai-v3-preview/operator/perplexity-budget-v1` | `/etc/debateai-v3-preview/provider-perplexity-go-v1.json` | `/var/lib/debateai-v3-preview/provider-perplexity-authority-v1` | `debateai-preview-perplexity-budget.service` | `README-perplexity.md` |
| NanoGPT | `/opt/debateai-v3-preview/operator/nanogpt-budget-v1` | `/etc/debateai-v3-preview/provider-nanogpt-go-v1.json` | `/var/lib/debateai-v3-preview/provider-nanogpt-authority-v1` | `debateai-preview-nanogpt-budget.service` | `README-nanogpt.md` |
| OpenAI | `/opt/debateai-v3-preview/operator/openai-budget-v1` | `/etc/debateai-v3-preview/provider-openai-go-v1.json` | `/var/lib/debateai-v3-preview/provider-openai-authority-v1` | `debateai-preview-openai-budget.service` | `README-openai.md` |

After a closed window in the middle of a gate's redeploy, set `G`, `GO` and `P` again from this table before any
command of that gate.

Step 3 installs the gate files and `gate_watch.py` with install step 1 of the gate's own README. Its `R` is this
upload's release folder: `. /root/preview-archive/rNN-names.sh; R=$CAPI/dialectical-engine` (in that order: the names
file sets an `R` of its own), and its `R ok` line must print. Step 4 writes the GO again changing only its two hashes
(`ONLY_HASHES_CHANGED`). Step 6's `activate`: its own output must show `"provider": "<this gate>"`, `"state":
"active"` and `"window_open": true`; a line with `"status": "refused"` means stop, whatever `status` shows afterwards.

**On the upload that switches the step before Start on**, the Anthropic gate does steps 1 to 3 of that section, then
`README-anthropic.md`'s "V4 start step (2026-11): four calls at once and this release's gate code": its step 2 in
place of step 4 (the GO written again with its two hashes and `max_concurrent_calls` 4, nothing else; its last line
must show `["claude-haiku-5-5"]`, `4` and `1`), and its step 3 in place of steps 5 and 6 (the restart and `activate`,
with the same pass sign as step 6). Before the upload, POTS ("The step before Start, switched on in the upload")
said whether four calls fit the Anthropic gate's pot. When it said `no` and the owner chose two calls at once, the
Anthropic gate does step 4 of that section (the two hashes only) in place of `README-anthropic.md`'s step 2, then its
step 3.

Piece 1 changes no limit, except the Anthropic gate's calls at once (2 to 4) on the upload that switches the step on.
The running release's runner keeps the number of calls at once it read from each gate at its own start (2 for the
Anthropic gate, which is safe): do not restart it for this. The running API reads the gate's number for each question,
so from then on until DR2 it sets aside a little more of a question's room at once; nothing refuses for it. The gate
README's paragraph right after its step 6 ("Restart the runner only after BOTH gates are `active`") does not apply here:
a runner reads each gate only at its own start, and piece 1 changes nothing it read. The new release's runner reads
every gate at its start (SB11; on the drained path, DR6).

Then GATES4, run as a script (`set -euo pipefail` first, as MAIN-SITE.md says under "How to run a server step"). It
only reads, so it may run on every upload, piece 1 or not:

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# GATES4: each spending gate of this upload (DeepInfra, Anthropic, Perplexity, NanoGPT and OpenAI) runs this release's gate code (its two files, and the two hashes in its GO) and is active. Read-only.
NEW=$CAPI/dialectical-engine/packages/providers/ops
[ -f "$NEW/preview_budget_authority.py" ] && [ -f "$NEW/preview_budget_helper.py" ] || { echo "GATES4_NOT_DONE: this release's gate files are not in $NEW (SB1 and A2 first)"; exit 1; }
NB=$(sha256sum "$NEW/preview_budget_authority.py" | cut -d' ' -f1); NH=$(sha256sum "$NEW/preview_budget_helper.py" | cut -d' ' -f1)
dg() { { sha256sum "$1" 2>/dev/null || true; } | cut -d' ' -f1; }
gv() { jq -r "$1 // empty" "$2" 2>/dev/null || true; }
DROPS=/etc/systemd/system/debateai-preview.target.d
NOT=''
for G in deepinfra:deepinfra-budget-v3:provider-deepinfra-authority-v3:provider-deepinfra-go-v3 anthropic:anthropic-budget-v1:provider-anthropic-authority-v1:provider-anthropic-go-v1 perplexity:perplexity-budget-v1:provider-perplexity-authority-v1:provider-perplexity-go-v1 nanogpt:nanogpt-budget-v1:provider-nanogpt-authority-v1:provider-nanogpt-go-v1 openai:openai-budget-v1:provider-openai-authority-v1:provider-openai-go-v1; do
  IFS=: read -r NAME FOLDER STATE GOFILE <<<"$G"
  case "$NAME" in nanogpt|openai) [ -e "$DROPS/50-$NAME-gate.conf" ] || { echo "$NAME: skipped by its own switch (its boot drop-in is not in place)"; continue; };; esac
  F=/opt/debateai-v3-preview/operator/$FOLDER; GO=/etc/debateai-v3-preview/$GOFILE.json
  if [ "$(dg "$F/preview_budget_authority.py")" = "$NB" ] && [ "$(dg "$F/preview_budget_helper.py")" = "$NH" ] && [ "$(gv .bridge_sha256 "$GO")" = "$NB" ] && [ "$(gv .helper_sha256 "$GO")" = "$NH" ]; then CODE='this release'; else CODE='NOT this release'; fi
  ST=$( { /usr/bin/python3 -I "$F/preview_budget_authority.py" status --private "/var/lib/debateai-v3-preview/$STATE" 2>/dev/null || true; } | jq -r '.state // empty' 2>/dev/null || true)
  echo "$NAME: gate code $CODE; state ${ST:-unread}"
  [ "$CODE" = 'this release' ] && [ "$ST" = active ] || NOT="$NOT $NAME"
done
[ -z "$NOT" ] || { echo "GATES4_NOT_DONE: not on this release's gate code, or not active:$NOT"; exit 1; }
echo GATES4_DONE
exit 0
```

What to expect: five lines `<gate>: gate code this release; state active` (deepinfra, anthropic, perplexity, nanogpt,
openai), then `GATES4_DONE`. A gate with a switch of its own whose boot drop-in is not in place prints `<gate>: skipped by
its own switch (its boot drop-in is not in place)` instead (below). `GATES4_NOT_DONE` names the gates that are not there yet: `NOT this release` means that gate's
redeploy (piece 1) is not finished; a state other than `active` (or `unread`: the folder or the state folder is
missing) means that gate's `activate` (piece 1, step 6). Go on to SB3 only after `GATES4_DONE`.

**A gate with a switch of its own** (the NanoGPT and OpenAI gates) may be left out while its boot drop-in
(`/etc/systemd/system/debateai-preview.target.d/50-<gate>-gate.conf`) is not in place: after its "Switch it on" was
undone (NANOGPT_OFF, OPENAI_OFF), or before it was done. GATES4, GATEREADY and GATELIVE then print `<gate>: skipped by its
own switch (its boot drop-in is not in place)` and ask nothing more of it. This release's tools leave out such a gate
when it is not usable (not `active`, or not on this release's gate code) and then ask whether the settings version in
force seats one of its AIs:
- the release check, `GATES_ACTIVE`: `the others active; skipped by its own switch (boot drop-in out): <gate>: <state>;
  version <v> seats none of their AIs` passes; `...; version <v> needs them: SETTINGS_GATE_UNANSWERED:<gate>` is a miss,
  and so is `...; pin <label> first, so the check can read whether the version in force seats their AIs`;
- a settings activation: a line `{"event":"PREVIEW_SETTINGS_GATES_SKIPPED","gates":[…],"why":…}` before the settings
  operator's line, when the operator took the version; a version that seats one of its AIs is refused
  (`SETTINGS_GATE_UNANSWERED:<gate>`);
- the switch (forward and `--finish`): `gatesSkipped` in its result, no `GATE_<GATE>` step after the write, and the
  version it leaves in force checked live first: one that seats such a gate's AI is refused before anything is written
  (`SETTINGS_GATE_LIVE_CHECK_FAILED`, codes `SETTINGS_GATE_UNANSWERED:<gate>`). A rollback stays strict: every gate
  `active`. So before a rollback, run such a gate's `activate` (a gate with no key cannot spend anything).
A gate whose boot drop-in is in place is checked fully, as every other gate is.

**At SB4.** SB4 runs the running release's tools. After a piece 1 the gates' folders and GOs differ from what the last
switch recorded, so `GATE_ROWS_N1` prints `changed since the switch: review <sha256>`: the owner reviews the gate files
(GATES4 said they are this release's) and gives that digest as `GRR`. `LIFECYCLE_FILES` prints `changed: …` when this
release changed the shared operator folder: on the upload that carries this change, the files are
`deploy/preview-lifecycle/v1/common.mjs` (the tools' list of gates no longer holds the Amazon gate), `alert.mjs` (the
Amazon gate's notices are gone; a notice of it says `NOTICE_OF_A_REMOVED_GATE`), `runner-after-restart.mjs` (the restart
check no longer holds the runner on it, and accepts an older runner's one capacity line for it), `settings-version.mjs`
(one hint's words), the lifecycle `README.md` (the restart steps name the Amazon gate only while its unit is installed),
and any lifecycle file the release changed for another reason (from the release before this change: `release-env.mjs`,
for the private copies' line): the owner reviews those changes and sets `LIFE=yes`. From SB10's swap on (SWAP on the drained path), the release check, a settings
activation and the switch no longer ask for the Amazon gate.

**Piece 3, right after the env files are written (SB5, or DR1 on the drained path): no Amazon socket and no Amazon
address in the new release's files, NanoGPT's in them (BEDROCK_ENV).** In `api-$LABEL.env` and `runner-$LABEL.env`
alike. SB5 (or DR1) copies them from the old release's files, which name the Amazon gate's socket and Luna's Amazon
address; the new code refuses both at its start. BEDROCK_ENV takes out `bedrock_budget_socket`, Luna's Amazon address
(`preview:gpt-6-luna`) and `bedrock` from `cache_member_gates` (the whole member when nothing else is left in it, since
the code refuses an empty list), and keeps `nanogpt_budget_socket` and NanoGPT's row for Luna last (it adds them when a
file lacks them). The old release's files stay as they are (see "In plain words", above). NanoGPT's row is printed by
the new release's own code, so it is exactly the reviewed row; no value is typed by hand and none is printed here. Each
run takes its own copy of each file first (`$S/<service>-$LABEL.env.before-bedrock`, and on a later run that name with
the time added) and checks that only its two lines differ from that copy, and that those two lines, read back, are the
ones it meant to write. A failed write (a full disk, for example) ends `BEDROCK_ENV_NOT_DONE` with the file as it was. On the drained path it runs after FENCEDIR,
SB5c and H11 step 2, which add their own lines to the api file ("Drained upload on the template layout", "The order
before the yes").

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# BEDROCK_ENV: the Amazon gate's socket, Luna's Amazon address and the Amazon gate in cache_member_gates taken out of api- and runner-<LABEL>.env, nanogpt_budget_socket and NanoGPT's row for Luna kept last. Nothing else changes; no value is printed.
KC=PREVIEW_PROVIDER_TEST_CONFIG_JSON; KT=PROVIDER_DISCOVERY_TARGETS_JSON; NSOCK=/run/debateai-v3-preview/nanogpt-budget-v1.sock; TS=$(date -u +%Y%m%dT%H%M%SZ)
ROW=$( cd "$CAPI/dialectical-engine" && /usr/bin/env -i PATH=/usr/bin:/bin /opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node --import ./node_modules/tsx/dist/loader.mjs --input-type=module -e 'import { previewTargetJsonRow } from "./packages/providers/src/preview-models.ts"; console.log(JSON.stringify(previewTargetJsonRow("preview:gpt-6-luna-nanogpt")));' ) || { echo "BEDROCK_ENV_NOT_DONE: the new release's code did not print NanoGPT's row for Luna"; exit 1; }
[ "$(jq -r '[.provider_ref, .model] | join(" ")' <<<"$ROW")" = "preview:gpt-6-luna-nanogpt openai/gpt-6-luna" ] || { echo "BEDROCK_ENV_NOT_DONE: the row is not NanoGPT's row for Luna"; exit 1; }
for SVC in api runner; do
  F=$E/$SVC-$LABEL.env; D=$S/$SVC-$LABEL.env.before-bedrock; [ ! -e "$D" ] || D=$D-$TS
  for K in $KC $KT; do [ "$(grep -c "^$K=" "$F")" = 1 ] || { echo "BEDROCK_ENV_NOT_DONE: $K is not in $SVC-$LABEL.env exactly once"; exit 1; }; done
  [ ! -e "$D" ] || { echo "BEDROCK_ENV_NOT_DONE: $D exists (run it again a second later)"; exit 1; }
  cp -p "$F" "$D" && cmp -s "$F" "$D" || { echo "BEDROCK_ENV_NOT_DONE: the copy $D could not be made ($SVC-$LABEL.env did not change): ask"; exit 1; }
  MODE=$(stat -c '%a %U:%G' "$F") || { echo "BEDROCK_ENV_NOT_DONE: the mode and owner of $SVC-$LABEL.env could not be read (it did not change): ask"; exit 1; }
  C=$(sed -n "s/^$KC=//p" "$F" | jq -ce --arg n "$NSOCK" 'del(.bedrock_budget_socket) | if has("cache_member_gates") then .cache_member_gates -= ["bedrock"] | if .cache_member_gates == [] then del(.cache_member_gates) else . end else . end | if has("nanogpt_budget_socket") then . else . + {nanogpt_budget_socket: $n} end | select(.nanogpt_budget_socket == $n)') || { echo "BEDROCK_ENV_NOT_DONE: $SVC-$LABEL.env names another NanoGPT socket: ask"; exit 1; }
  T=$(sed -n "s/^$KT=//p" "$F" | jq -ce --argjson row "$ROW" 'map(select(.provider_ref != "preview:gpt-6-luna")) as $all | ($all | map(select(.provider_ref == "preview:gpt-6-luna-openai"))) as $own | select($own == [] or $all[-1:] == $own) | ($all | map(select(.provider_ref != "preview:gpt-6-luna-openai"))) | (if any(.[]; .provider_ref == $row.provider_ref) then . else . + [$row] end) | select(.[-1:] == [$row]) | . + $own') || { echo "BEDROCK_ENV_NOT_DONE: $SVC-$LABEL.env holds another row for Luna, or NanoGPT's row for Luna is not last: ask"; exit 1; }
  cp -p "$F" "$F.bedrock" || { echo "BEDROCK_ENV_NOT_DONE: the draft $F.bedrock could not be made ($SVC-$LABEL.env did not change): ask"; exit 1; }
  C="$C" T="$T" awk -v kc="$KC" -v kt="$KT" 'index($0, kc "=") == 1 { print kc "=" ENVIRON["C"]; next } index($0, kt "=") == 1 { print kt "=" ENVIRON["T"]; next } { print }' "$F" > "$F.bedrock" || { echo "BEDROCK_ENV_NOT_DONE: the draft could not be written ($F.bedrock is only a draft; $SVC-$LABEL.env did not change): ask"; exit 1; }
  diff <(grep -v -e "^$KC=" -e "^$KT=" "$D") <(grep -v -e "^$KC=" -e "^$KT=" "$F.bedrock") > /dev/null || { echo "BEDROCK_ENV_NOT_DONE: another line of $SVC-$LABEL.env would change ($F.bedrock is only a draft)"; exit 1; }
  # The two lines it changes, read back from the draft, are exactly the ones meant, and no line came or went.
  [ "$(sed -n "s/^$KC=//p" "$F.bedrock")" = "$C" ] && [ "$(sed -n "s/^$KT=//p" "$F.bedrock")" = "$T" ] && [ "$(grep -c '' "$F.bedrock")" = "$(grep -c '' "$D")" ] || { echo "BEDROCK_ENV_NOT_DONE: the draft's two lines are not the ones meant ($F.bedrock is only a draft; $SVC-$LABEL.env did not change): ask"; exit 1; }
  [ "$(stat -c '%a %U:%G' "$F.bedrock")" = "$MODE" ] || { echo "BEDROCK_ENV_NOT_DONE: the draft's mode or owner differs ($F.bedrock)"; exit 1; }
  mv "$F.bedrock" "$F" || { echo "BEDROCK_ENV_NOT_DONE: the draft could not take the place of $SVC-$LABEL.env (it is as before; the draft is $F.bedrock): ask"; exit 1; }
  echo "$SVC-$LABEL.env: $(sed -n "s/^$KT=//p" "$F" | jq 'length') model addresses, the Amazon socket $(sed -n "s/^$KC=//p" "$F" | jq -r 'if has("bedrock_budget_socket") or ((.cache_member_gates // []) | index("bedrock")) != null then "STILL THERE" else "out" end'), Luna's Amazon address $(sed -n "s/^$KT=//p" "$F" | jq -r 'if any(.[]; .provider_ref == "preview:gpt-6-luna") then "STILL THERE" else "out" end'), the NanoGPT socket $(sed -n "s/^$KC=//p" "$F" | jq -r 'if .nanogpt_budget_socket then "named" else "MISSING" end')"
done
[ "$(sed -n "s/^$KC=//p" "$E/api-$LABEL.env")" = "$(sed -n "s/^$KC=//p" "$E/runner-$LABEL.env")" ] && [ "$(sed -n "s/^$KT=//p" "$E/api-$LABEL.env" | jq -cS .)" = "$(sed -n "s/^$KT=//p" "$E/runner-$LABEL.env" | jq -cS .)" ] || { echo "BEDROCK_ENV_NOT_DONE: the API's and the runner's two lines differ (the copies before: $S/*-$LABEL.env.before-bedrock)"; exit 1; }
echo BEDROCK_ENV_DONE
```

What to expect: each of the two lines says `8 model addresses, the Amazon socket out, Luna's Amazon address out, the
NanoGPT socket named` on today's server (a file that already holds OpenAI's row keeps it after NanoGPT's, and one address
more), whose files hold DeepSeek's -1017 row ("A newer build of a seated model: the
upload that brings it"; 7 on a server whose files do not hold it yet), then `BEDROCK_ENV_DONE`. Run it once; a second run changes nothing in the files and keeps one more copy. After a
`BEDROCK_ENV_NOT_DONE`, ask; never put a kept copy back by hand: a copy taken before a later step's line would take
that line out again.

**Right before the owner's yes (SB6; on the drained path, the yes before DR2): GATEREADY.** It only reads. It asks
what the switch (SB13 or DR6) and the new runner and API will ask at their start, while the site is still up, so a
missing piece stops the upload before the downtime instead of at DR6, after the migrations.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# GATEREADY: before the downtime, what the switch and the new runner and API will ask of the gates and of the two env files. Read-only; prints no value.
NEW=$CAPI/dialectical-engine/packages/providers/ops; NSOCK=/run/debateai-v3-preview/nanogpt-budget-v1.sock; OSOCK=/run/debateai-v3-preview/openai-budget-v1.sock
KC=PREVIEW_PROVIDER_TEST_CONFIG_JSON; KT=PROVIDER_DISCOVERY_TARGETS_JSON
[ -f "$NEW/preview_budget_authority.py" ] && [ -f "$NEW/preview_budget_helper.py" ] || { echo "GATEREADY_NOT_DONE: this release's gate files are not in $NEW: ask"; exit 1; }
NB=$(sha256sum "$NEW/preview_budget_authority.py" | cut -d' ' -f1); NH=$(sha256sum "$NEW/preview_budget_helper.py" | cut -d' ' -f1)
dg() { { sha256sum "$1" 2>/dev/null || true; } | cut -d' ' -f1; }
gv() { jq -r "$1 // empty" "$2" 2>/dev/null || true; }
DROPS=/etc/systemd/system/debateai-preview.target.d
MISS=''; miss() { echo "MISSING ($1): $2"; case "$MISS," in *", $1,"*) ;; *) MISS="$MISS, $1";; esac; }
for G in deepinfra:deepinfra-budget-v3:provider-deepinfra-authority-v3:provider-deepinfra-go-v3:1 anthropic:anthropic-budget-v1:provider-anthropic-authority-v1:provider-anthropic-go-v1:1 perplexity:perplexity-budget-v1:provider-perplexity-authority-v1:provider-perplexity-go-v1:1 nanogpt:nanogpt-budget-v1:provider-nanogpt-authority-v1:provider-nanogpt-go-v1:1 openai:openai-budget-v1:provider-openai-authority-v1:provider-openai-go-v1:openai; do
  IFS=: read -r NAME FOLDER STATE GOFILE PIECE <<<"$G"
  case "$PIECE" in [0-9]*) PIECE="piece $PIECE";; esac
  case "$NAME" in nanogpt|openai) [ -e "$DROPS/50-$NAME-gate.conf" ] || { echo "$NAME gate: skipped by its own switch (its boot drop-in is not in place)"; continue; };; esac
  F=/opt/debateai-v3-preview/operator/$FOLDER; GO=/etc/debateai-v3-preview/$GOFILE.json
  if [ "$(dg "$F/preview_budget_authority.py")" = "$NB" ] && [ "$(dg "$F/preview_budget_helper.py")" = "$NH" ] && [ "$(gv .bridge_sha256 "$GO")" = "$NB" ] && [ "$(gv .helper_sha256 "$GO")" = "$NH" ]; then CODE='this release'; else CODE='NOT this release'; fi
  SJ=$(/usr/bin/python3 -I "$F/preview_budget_authority.py" status --private "/var/lib/debateai-v3-preview/$STATE" 2>/dev/null || true)
  ST=$(jq -r '.state // empty' <<<"$SJ" 2>/dev/null || true); WO=$(jq -r 'if type == "object" and has("window_open") then (.window_open | tostring) else empty end' <<<"$SJ" 2>/dev/null || true)
  echo "$NAME gate: code $CODE; state ${ST:-unread}; window open ${WO:-unread}"
  [ "$CODE" = 'this release' ] || miss "$PIECE" "the $NAME gate does not run this release's gate code"
  [ "$ST" = active ] && [ "$WO" = true ] || miss "$PIECE" "the $NAME gate is not active with its window open (its status says why)"
done
[ ! -e "$DROPS/50-nanogpt-gate.conf" ] || [ "$(systemctl is-active debateai-preview-nanogpt-budget || true)" = active ] || miss "piece 1" "the NanoGPT gate's service is not running"
[ ! -e "$DROPS/50-openai-gate.conf" ] || [ "$(systemctl is-active debateai-preview-openai-budget || true)" = active ] || miss openai "the OpenAI gate's service is not running"
for SVC in api runner; do
  EF=$E/$SVC-$LABEL.env
  if [ ! -f "$EF" ]; then miss "piece 3" "$SVC-$LABEL.env does not exist yet (DR1 or SB5 first, then BEDROCK_ENV)"; continue; fi
  if [ "$(grep -c "^$KT=" "$EF" || true)" != 1 ] || [ "$(grep -c "^$KC=" "$EF" || true)" != 1 ]; then miss ask "$SVC-$LABEL.env does not hold its two lines $KT and $KC exactly once each"; continue; fi
  T=$(sed -n "s/^$KT=//p" "$EF")
  N=$(jq 'length' <<<"$T" 2>/dev/null || echo unread)
  L=$(jq -r 'if any(.[]; .provider_ref == "preview:gpt-6-luna") then "STILL THERE" else "out" end' <<<"$T" 2>/dev/null || echo unread)
  K=$(sed -n "s/^$KC=//p" "$EF" | jq -r 'if has("bedrock_budget_socket") or ((.cache_member_gates // []) | index("bedrock")) != null then "STILL THERE" else "out" end' 2>/dev/null || echo unread)
  NL=$(jq -r 'if any(.[]; .provider_ref == "preview:gpt-6-luna-nanogpt") then "there" else "MISSING" end' <<<"$T" 2>/dev/null || echo unread)
  NK=$(sed -n "s/^$KC=//p" "$EF" | jq -r --arg s "$NSOCK" 'if .nanogpt_budget_socket == $s then "named" elif has("nanogpt_budget_socket") then "OTHER" else "MISSING" end' 2>/dev/null || echo unread)
  OL=$(jq -r 'if (.[-1:][0].provider_ref // "") == "preview:gpt-6-luna-openai" then "there" elif any(.[]; .provider_ref == "preview:gpt-6-luna-openai") then "NOT LAST" else "MISSING" end' <<<"$T" 2>/dev/null || echo unread)
  OSK=$(sed -n "s/^$KC=//p" "$EF" | jq -r --arg s "$OSOCK" 'if .openai_budget_socket == $s then "named" elif has("openai_budget_socket") then "OTHER" else "MISSING" end' 2>/dev/null || echo unread)
  CHK=$(cd "$CAPI/dialectical-engine" && /usr/bin/env -i PATH=/usr/bin:/bin T="$T" /opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node --import ./node_modules/tsx/dist/loader.mjs --input-type=module -e 'import { PREVIEW_REVIEWED_PROVIDER_REFS, previewModelRowForRef } from "./packages/providers/src/preview-models.ts"; import { assertDeploymentProviderTargets, assertPricedProviderTargets, parseProviderDiscoveryTargets } from "./packages/providers/src/index.ts"; import { assertPreviewTargetSet } from "./packages/providers/src/preview-test.ts"; const configured = PREVIEW_REVIEWED_PROVIDER_REFS.map((providerRef) => ({ providerRef, maker: previewModelRowForRef(providerRef).maker, adapterKind: previewModelRowForRef(providerRef).adapterKind })); try { const targets = parseProviderDiscoveryTargets(process.env.T, configured); assertDeploymentProviderTargets(targets, { mode: "hosted", nodeEnv: "production" }); assertPricedProviderTargets(targets, "hosted"); assertPreviewTargetSet(targets); console.log(`accepted ${targets.length}`); } catch (error) { console.log(`refused ${error instanceof Error ? error.message : "UNREAD"}`); }' 2>/dev/null) || CHK='not run'
  # The configuration line read by this release's own reader, as its API and runner read it at their start.
  CCHK=$(cd "$CAPI/dialectical-engine" && /usr/bin/env -i PATH=/usr/bin:/bin C="$(sed -n "s/^$KC=//p" "$EF")" /opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node --import ./node_modules/tsx/dist/loader.mjs --input-type=module -e 'import { parsePreviewEnvironmentConfig } from "./packages/providers/src/preview-line-up.ts"; import { parsePreviewProviderTestConfig } from "./packages/providers/src/preview-test.ts"; try { const parsed = parsePreviewEnvironmentConfig(process.env.C); if (parsed === undefined) throw new TypeError("PREVIEW_PROVIDER_TEST_CONFIGURATION_MISSING"); if (parsed.envLineUp !== null) parsePreviewProviderTestConfig(process.env.C); console.log("accepted"); } catch (error) { console.log(`refused ${error instanceof Error ? error.message : "UNREAD"}`); }' 2>/dev/null) || CCHK='not run'
  echo "$SVC-$LABEL.env: $N model addresses; Luna's Amazon address $L; the Amazon socket $K; NanoGPT's Luna address $NL; the NanoGPT socket $NK; OpenAI's Luna address $OL; the OpenAI socket $OSK; this release's start check of the addresses: $CHK; of the configuration: $CCHK"
  if [ "$L" != out ] || [ "$K" != out ] || [ "$NL" != there ] || [ "$NK" != named ]; then miss "piece 3" "$SVC-$LABEL.env still names the Amazon gate, or lacks NanoGPT's Luna address or socket (BEDROCK_ENV)"
  else
    case "$CHK" in "accepted "*) ;; *) miss ask "the new $SVC would refuse these addresses at its start ($CHK)";; esac
    [ "$CCHK" = accepted ] || miss ask "the new $SVC would refuse its configuration line at its start ($CCHK)"
  fi
  [ ! -e "$DROPS/50-openai-gate.conf" ] || { [ "$OL" = there ] && [ "$OSK" = named ]; } || miss openai "$SVC-$LABEL.env lacks OpenAI's Luna address (last) or its socket, or names another OpenAI socket (OPENAI_ENV)"
done
if [ -f "$E/api-$LABEL.env" ] && [ -f "$E/runner-$LABEL.env" ]; then
  [ "$(sed -n "s/^$KC=//p" "$E/api-$LABEL.env")" = "$(sed -n "s/^$KC=//p" "$E/runner-$LABEL.env")" ] && [ "$(sed -n "s/^$KT=//p" "$E/api-$LABEL.env" | jq -cS . 2>/dev/null || true)" = "$(sed -n "s/^$KT=//p" "$E/runner-$LABEL.env" | jq -cS . 2>/dev/null || true)" ] || miss ask "the API's and the runner's files differ in these two lines"
fi
[ -z "$MISS" ] || { echo "GATEREADY_NOT_DONE: not ready for the downtime: ${MISS#, } (the MISSING lines above); nothing changed and the site is up: no yes, no downtime"; exit 1; }
echo GATEREADY_DONE
exit 0
```

What to expect: five gate lines `<gate> gate: code this release; state active; window open true`, two lines
`<service>-<LABEL>.env: 9 model addresses; Luna's Amazon address out; the Amazon socket out; NanoGPT's Luna address
there; the NanoGPT socket named; OpenAI's Luna address there; the OpenAI socket named; this release's start check of the
addresses: accepted 9; of the configuration: accepted`,
then `GATEREADY_DONE` (8 and
`accepted 8` on a server whose files do not hold DeepSeek's -1017 row yet: "A newer build of a seated model: the upload
that brings it"). On
`GATEREADY_NOT_DONE` the last line names what is missing, and each `MISSING` line above it says which gate or file.
Nothing has changed and the site is up. GATEREADY runs inside the window from SB3 to the switch, where piece 1 never
runs, so what you may do depends on the name:
- `piece 3` (BEDROCK_ENV not run, or not done): run BEDROCK_ENV, then GATEREADY again.
- `openai`: the OpenAI gate's own steps ("The OpenAI gate: the upload that brings it", "When GATEREADY names
  `openai`").
- `piece 1` (a gate not on this release's code, not `active` with its window open, or the NanoGPT gate's service not
  running): no yes and no downtime. Do not redeploy, restart or `activate` a gate now: stop and ask. A gate that halted
  by itself, for example, needs its halt reason read before anyone opens it again. "The way back" below says what
  stopping here means. One exception, which changes no gate: `MISSING (piece 1): the NanoGPT gate's service is not
  running` after a reboot (`systemctl show -p Result,NRestarts debateai-preview-nanogpt-budget` shows `success` and
  `0`): run `systemctl start debateai-preview-nanogpt-budget`, then GATEREADY again; any other case, stop and ask.
- `ask` (anything else, for example a model address or a configuration line the new code would refuse at its start,
  with the code's own refusal in brackets): no yes; stop and ask.

Then GATELIVE and AMAZONROWS (below), then REMOVALSCHECK ("The retired steps' settings and the older grading", after
this section). Give the yes only after `GATEREADY_DONE`, `GATELIVE_DONE`, `AMAZONROWS_DONE` and `REMOVALSCHECK_DONE`.

**What GATEREADY checks, and what only DR5 and DR6 can show.** Before DR5 every `lc` command runs the running release's
tools. So GATEREADY asks the same questions as this release's tools, with plain commands and with this release's own
code: each gate's two files and its GO's two hashes against this release's (the switch's
`SETTINGS_GATE_HELPER_DIFFERS`), each gate's `state` from its own `status` (the switch's `SWITCH_PRECONDITION_FAILED`
naming `gates`, and `GATE_FILES_UNREADABLE` when a folder or GO is missing), and the runner's own start check of the
model addresses, run by this release's code (`PROVIDER_DISCOVERY_TARGET_SET_MISMATCH` and the reviewed rows). It asks
for the Perplexity gate too, which this release's tools do not list. Three things it cannot check; DR5 and DR6 do:
- The register version DR5 publishes is the one the new services compare the addresses with. GATEREADY compares them
  with the eight references (seven models) this code publishes, which SB3's delta showed.
- The switch's live check asks each gate, as the new API's user, which models it serves. It needs the new release
  pinned (DR5) and its tools in place. GATELIVE (below) asks the running gates the same way before the downtime, but it
  cannot check the models against the new version, which is published only at DR5.
- The new runner and API start only at DR6.

**Right after GATEREADY: GATELIVE.** GATEREADY reads files and each gate's state on disk; it never asks a running gate.
GATELIVE does, the way the new API will: each gate's service is active and its socket is there, and a read-only
`/remaining` question, asked as the API's user with the scope of the new api file, gets an answer. It uses the new
release's own reader (`readRemaining` of `deploy/preview-lifecycle/v1/settings-version.mjs` in `$CAPI`), and it asks
every gate the new api file names: the DeepInfra and Anthropic gates always, the Perplexity, NanoGPT and OpenAI gates
when the file names their sockets. It prints for each gate its state, whether its window is open, its calls at once and how
many models it switches on; never an amount.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# GATELIVE: each spending gate asked as the new API will ask it: its service, its socket, and a read-only /remaining as the API's user with the new api file's scope. Read-only; prints no amount.
A=$E/api-$LABEL.env; SV=$CAPI/dialectical-engine/deploy/preview-lifecycle/v1/settings-version.mjs
[ -f "$A" ] || { echo "GATELIVE_NOT_DONE: $A does not exist (DR1 or SB5 first)"; exit 1; }
[ -f "$SV" ] || { echo "GATELIVE_NOT_DONE: $SV is missing (the new release is not staged): ask"; exit 1; }
[ "$(grep -c '^PREVIEW_PROVIDER_TEST_CONFIG_JSON=' "$A" || true)" = 1 ] || { echo "GATELIVE_NOT_DONE: api-$LABEL.env does not hold its configuration line exactly once: ask"; exit 1; }
AUID=$(id -u "$AU" 2>/dev/null || true); AGID=$(id -g "$AU" 2>/dev/null || true)
printf '%s\n' "$AUID $AGID" | grep -qxE '[1-9][0-9]* [1-9][0-9]*' || { echo "GATELIVE_NOT_DONE: the API's user is root or unread: ask"; exit 1; }
CFG=$(sed -n 's/^PREVIEW_PROVIDER_TEST_CONFIG_JSON=//p' "$A")
OUT=$(cd / && /usr/bin/env -i PATH=/usr/bin:/bin SV="$SV" CFG="$CFG" AUID="$AUID" AGID="$AGID" /opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node --input-type=module -e 'const { pathToFileURL } = await import("node:url"); const { gateSockets, readRemaining } = await import(pathToFileURL(process.env.SV).href); const gates = ["deepinfra", "anthropic", "perplexity", "nanogpt", "openai"].map((name) => ({ name })); const { scopeId, sockets } = gateSockets(process.env.CFG, gates); const identity = { uid: Number(process.env.AUID), gid: Number(process.env.AGID) }; for (const { name } of gates) { const socket = sockets[name]; if (socket === undefined) { console.log(`${name} - -`); continue; } let answer = null; try { answer = JSON.parse(await readRemaining({ socket, scopeId, identity }) ?? "null"); } catch { answer = null; } console.log(answer === null || typeof answer !== "object" ? `${name} ${socket} unanswered` : `${name} ${socket} ${answer.state} ${answer.window_open} ${answer.max_concurrent_calls} ${Array.isArray(answer.enabled_models) ? answer.enabled_models.length : "unread"}`); }' 2>&1) || { echo "$OUT" | cut -c1-300; echo "GATELIVE_NOT_DONE: the reader could not run (the line above): ask"; exit 1; }
[ "$(grep -cE '^(deepinfra|anthropic|perplexity|nanogpt|openai) ' <<<"$OUT" || true)" = 5 ] || { echo "$OUT" | cut -c1-300; echo "GATELIVE_NOT_DONE: the reader did not answer for the five gates (the lines above): ask"; exit 1; }
NOT=''
while read -r NAME SOCKET ST WO CC NM; do
  case "$NAME" in deepinfra) UNIT=provider-budget;; anthropic|perplexity|nanogpt|openai) UNIT=$NAME-budget;; *) continue;; esac
  case "$NAME" in nanogpt|openai) [ -e "/etc/systemd/system/debateai-preview.target.d/50-$NAME-gate.conf" ] || { echo "$NAME: skipped by its own switch (its boot drop-in is not in place)"; continue; };; esac
  if [ "$SOCKET" = - ]; then
    echo "$NAME: not named in api-$LABEL.env (not asked)"
    case "$NAME" in deepinfra|anthropic) NOT="$NOT $NAME";; esac
    continue
  fi
  SA=$(systemctl is-active "debateai-preview-$UNIT" || true); if [ -S "$SOCKET" ]; then SK=there; else SK=MISSING; fi
  if [ "$ST" = unanswered ]; then echo "$NAME: service $SA; socket $SK; asked as the API: no answer"; NOT="$NOT $NAME"; continue; fi
  echo "$NAME: service $SA; socket $SK; asked as the API: state $ST; window open $WO; calls at once $CC; models $NM"
  [ "$SA" = active ] && [ "$SK" = there ] && [ "$ST" = active ] && [ "$WO" = true ] || NOT="$NOT $NAME"
done <<<"$OUT"
[ -z "$NOT" ] || { echo "GATELIVE_NOT_DONE: not ready as the new API will ask:$NOT (the lines above); nothing changed and the site is up: no yes; ask"; exit 1; }
echo GATELIVE_DONE
exit 0
```

What to expect: one line per gate the new api file names, `<gate>: service active; socket there; asked as the API:
state active; window open true; calls at once <n>; models <k>`, then `GATELIVE_DONE`. On the upload that switches the
step before Start on, the Anthropic line says `calls at once 4` (piece 1); otherwise the gates' own numbers. A gate
whose `activate` went wrong in piece 1 answers `window open false`, or no answer: no yes; stop and ask. Do not
redeploy, restart or `activate` a gate now.

**AMAZONROWS: no sealed version seats or plans Amazon's Luna** (read-only, before the yes, after GATEREADY and
GATELIVE, and before REMOVALSCHECK). The new code no longer knows Amazon's Luna (`preview:gpt-6-luna`, model `us.openai.gpt-6-luna`). It accepts
a sealed register version that lists it only in `configuredProviderSet` and `providerFamilyMap` (it seats nothing there).
A sealed version that names it in any other row (its line-up policy, a role, a seat or a thinking-table entry) would
not load in the new code: the site's settings version and the base are refused at SB3 already, but a debate or a retry
pinned to such a version would fail. On 15 December 2026 the live server was read once, read-only: only those two row
keys name it, each in 26 sealed versions (24 to 49). This check says it is still so. It runs in a read-only transaction
and changes nothing.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# AMAZONROWS: read-only. Every sealed register row whose value names Amazon's Luna (its reference or its model), by version and row key; only configuredProviderSet and providerFamilyMap rows may. Prints versions and row keys only.
Q="START TRANSACTION READ ONLY; SELECT 'row ' || register_version || ' ' || row_key FROM register.register_row WHERE value_json::text LIKE '%us.openai.gpt-6-luna%' OR value_json::text LIKE '%\"preview:gpt-6-luna\"%' ORDER BY register_version, row_key; COMMIT;"
OUT=$(psqlq "$Q" 2>&1) || { printf '%s\n' "$OUT" | cut -c1-200; echo "AMAZONROWS_NOT_DONE: the register could not be read (above): ask"; exit 1; }
# Every line that starts with 'row ' counts; one that is not exactly a version and one of the two keys is another row.
ROWS=$(grep '^row ' <<<"$OUT" || true)
N=$(grep -c . <<<"$ROWS" || true)
[ "$N" -ge 1 ] || { echo "AMAZONROWS_NOT_DONE: no sealed row names Amazon's Luna at all: the read did not find what the running release's versions hold: ask"; exit 1; }
OTHER=$(grep -vxE 'row [0-9]+ (configuredProviderSet|providerFamilyMap)' <<<"$ROWS" | grep . || true)
echo "sealed rows that name Amazon's Luna: $N, in versions $(sed -n 's/^row \([0-9]*\) .*/\1/p' <<<"$ROWS" | LC_ALL=C sort -un | sed -n '1p;$p' | tr '\n' ' ' | sed 's/ $//; s/ / to /')"
echo "row keys: $(sed 's/^row [0-9]* //' <<<"$ROWS" | LC_ALL=C sort | uniq -c | awk '{ print $2 " (" $1 ")" }' | tr '\n' ' ')"
if [ -n "$OTHER" ]; then
  printf '%s\n' "$OTHER" | sed 's/^row \([^ ]*\) /names Amazon'"'"'s Luna: version \1, row key /'
  F=$(sed -n '1s/^row \([^ ]*\) \(.*\)$/version \1, row key \2/p' <<<"$OTHER"); echo "AMAZONROWS_NOT_DONE: $F names Amazon's Luna outside configuredProviderSet and providerFamilyMap (all such rows above): no yes; ask"; exit 1
fi
echo "only configuredProviderSet and providerFamilyMap rows name Amazon's Luna"
echo AMAZONROWS_DONE
exit 0
```

What to expect: on 15 December `sealed rows that name Amazon's Luna: 52, in versions 24 to 49`, `row keys:
configuredProviderSet (26) providerFamilyMap (26)`. The number grows by two with each settings version the old release
seals before the upload, so a larger number is expected; only the two row keys matter. Then the `only
configuredProviderSet and providerFamilyMap rows` line and `AMAZONROWS_DONE`. On `AMAZONROWS_NOT_DONE` naming a version and a row key: no yes. Nothing changed and the site is
up. The code then needs a narrow tolerance for that version before this upload (ask); the lines above name every such
row.

**The way back.** Nothing of this change is undone on the server by a way back:
- **The upload stops before the downtime** (a `_NOT_DONE` before DR2, or no yes). The running release keeps serving with
  its own files, which still name the Amazon gate's socket and address; the Amazon gate is still installed.
- **rbD-A (before DR4)** and **rbD-B (from DR4 on)**: the old release starts from its own env files, which BEDROCK_ENV
  never touched, so it starts as before. rbD-B does not put the shared operator folder back: the tools in place are this
  release's, which do not list the Amazon gate. They ask the old release's gates that remain, so its settings
  activations work as before when the upload ran no piece 1; after a piece 1 (the upload that brings the OpenAI gate
  runs one) they are refused (`SETTINGS_GATE_HELPER_DIFFERS`) until the next upload of this code, as after any piece 1.
  That is why the Amazon gate stays on the server until the old release is retired: a way
  back starts the old runner with a file that names its socket.

### Taking the Amazon gate off the server

On the owner's yes, once, after the upload that carries this change, and in this order:

1. **Before the upload: nothing.** Neither the running release's files nor the active settings version change. No
   settings version can seat Amazon's Luna since the app marked it as not served to us, and the running release needs
   its files as they are: its register version lists Luna's Amazon address, and its code refuses to start without it.
2. **During the upload:** LUNAROW before the practice (SB2), BEDROCK_ENV right after SB5 (on the drained path, after
   DR1 and the steps that add lines), then GATEREADY, GATELIVE and AMAZONROWS before the yes, as above (and, from the
   upload that removes the retired steps' settings on, RETIRED_ENV right after BEDROCK_ENV and REMOVALSCHECK right after
   AMAZONROWS, last before the yes, and on the upload that brings the OpenAI gate, OPENAI_ENV right after RETIRED_ENV).
   The new release
   starts without the Amazon gate; the Amazon gate stays installed and running, unused.
3. **Wait until the old release is retired.** On the drained path (the one MAIN-SITE.md part 2 prescribes for this
   upload) that is right after DR6, which marks the old release RETIRED: a later rbD-B still starts the old runner with
   its own file, which names the Amazon socket, but rbD-B asks only for its start line, and that runner starts without
   the Amazon gate (one `GATE_CAPACITY_UNREAD` line for it, and one call at a time for a gate no line-up seats).
   Side by side, wait for SB14's receipt: until then the old runner drains, and SB14b, after a reboot in that time,
   refuses any `GATE_CAPACITY_UNREAD` line, so the Amazon gate must still answer then.
4. **Stop the gate and move its units away: AMAZON_OFF_UNITS** (as root, at a quiet moment, run as a script). First
   the gate's own brake; a refused `stop` ends the step with nothing else changed. Then its two timers disabled and
   its three services stopped, the unit files, its address drop-in folder and its boot drop-in (when there is one)
   moved into the archive folder `/root/preview-archive/amazon-gate-off` (never deleted), systemd's view read again,
   and the failed state cleared for the Amazon units alone (never for the whole server: the health watch and RESTART_UP
   read the others' failed state). It is safe to run twice: what is already moved, stopped or disabled is passed over.
5. **Move the gate's folders into the same archive folder: AMAZON_OFF_FOLDERS** (as root, run as a script, in any
   shell). It finds the archive folder itself and refuses, moving nothing, when the folder is not there (AMAZON_OFF_UNITS
   not run) or when an Amazon unit is still installed. It moves the gate's program folder, its state folder (the key
   file and the gate's records), its GO, and the state folders of its two watchers, including the real folder of the
   address check, which systemd keeps under `/var/lib/private` and links from `/var/lib` (that unit runs as a
   throwaway user). Each keeps its path in its name in the archive. It is safe to run twice.
6. **At AWS (the owner, in the AWS console):** delete the Bedrock API key in IAM, so that the copy in the archive is
   worth nothing, and remove the budget alert set up for it.

Steps 4 and 5 are safe for the other gates: the gate program counts a missing Amazon GO as nothing in the team total,
the other gates' units hide these paths with a `-` (a path that is not there is fine), and this release's tools no
longer list the Amazon gate. GATES4 and MAIN-SITE.md's GATESTATE never read it.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# AMAZON_OFF_UNITS: step 4 of "Taking the Amazon gate off the server": the Amazon gate's brake, its timers disabled and services stopped, its unit files and drop-ins moved into the archive folder, systemd's view read again, the failed state cleared for the Amazon units alone. Safe to run twice; prints no amount and no key.
A=/root/preview-archive/amazon-gate-off; UD=/etc/systemd/system
G=/opt/debateai-v3-preview/operator/bedrock-budget-v1; P=/var/lib/debateai-v3-preview/provider-bedrock-authority-v1
loaded() { [ "$(systemctl show -p LoadState --value "$1" 2>/dev/null || true)" = loaded ]; }
[ ! -L "$A" ] || { echo "AMAZON_OFF_UNITS_NOT_DONE: $A is a link: ask"; exit 1; }
install -d -o root -g root -m 0700 "$A" || { echo "AMAZON_OFF_UNITS_NOT_DONE: the archive folder $A could not be made"; exit 1; }
[ -d "$A" ] || { echo "AMAZON_OFF_UNITS_NOT_DONE: $A is not a folder: ask"; exit 1; }
if [ -f "$G/preview_budget_authority.py" ] && [ -d "$P" ]; then
  OUT=$(/usr/bin/python3 -I "$G/preview_budget_authority.py" stop --private "$P" 2>&1 | tail -n 1) || { echo "the gate's stop: $(printf '%s' "$OUT" | cut -c1-200)"; echo "AMAZON_OFF_UNITS_NOT_DONE: the gate's stop was refused (above); nothing else changed: ask"; exit 1; }
  case "$OUT" in *'"refused"'*) echo "the gate's stop: $(printf '%s' "$OUT" | cut -c1-200)"; echo "AMAZON_OFF_UNITS_NOT_DONE: the gate's stop was refused (above); nothing else changed: ask"; exit 1;; esac
  echo "the gate's stop: $(printf '%s' "$OUT" | jq -r '"state \(.state // "unread")"' 2>/dev/null || echo answered)"
else
  echo "the gate's program or state folder is not in place any more (AMAZON_OFF_FOLDERS ran): no stop"
fi
for T in debateai-preview-bedrock-halt-watch.timer debateai-preview-bedrock-addresses.timer; do
  if loaded "$T"; then systemctl disable --now "$T" || { echo "AMAZON_OFF_UNITS_NOT_DONE: $T could not be disabled and stopped: ask"; exit 1; }; fi
done
for U in debateai-preview-bedrock-budget.service debateai-preview-bedrock-halt-watch.service debateai-preview-bedrock-addresses.service; do
  if loaded "$U"; then systemctl stop "$U" || { echo "AMAZON_OFF_UNITS_NOT_DONE: $U could not be stopped: ask"; exit 1; }; fi
done
for N in debateai-preview-bedrock-budget.service debateai-preview-bedrock-halt-watch.service debateai-preview-bedrock-addresses.service debateai-preview-bedrock-halt-watch.timer debateai-preview-bedrock-addresses.timer debateai-preview-bedrock-budget.service.d debateai-preview.target.d/50-bedrock-gate.conf; do
  [ -e "$UD/$N" ] || [ -L "$UD/$N" ] || continue
  [ ! -e "$A/${N##*/}" ] || { echo "AMAZON_OFF_UNITS_NOT_DONE: $A/${N##*/} is already in the archive while $UD/$N is back: ask"; exit 1; }
  mv "$UD/$N" "$A/" || { echo "AMAZON_OFF_UNITS_NOT_DONE: $UD/$N could not be moved: ask"; exit 1; }
  echo "moved into the archive: $N"
done
systemctl daemon-reload || { echo "AMAZON_OFF_UNITS_NOT_DONE: systemctl daemon-reload failed: ask"; exit 1; }
# Only the Amazon units' failed state is cleared; a pattern no loaded unit matches is not an error.
systemctl reset-failed 'debateai-preview-bedrock-*' 2>/dev/null || true
LEFT=$(systemctl list-unit-files 'debateai-preview-bedrock-*' --no-legend 2>/dev/null | grep -c . || true)
RUN=$(systemctl list-units 'debateai-preview-bedrock-*' --state=active,activating --no-legend 2>/dev/null | grep -c . || true)
echo "Amazon units still installed: $LEFT; still running: $RUN"
[ "$LEFT" = 0 ] && [ "$RUN" = 0 ] || { echo "AMAZON_OFF_UNITS_NOT_DONE: an Amazon unit is still installed or running (above): ask"; exit 1; }
echo AMAZON_OFF_UNITS_DONE
exit 0
```

What to expect: the stop's line `the gate's stop: state halted`, one `moved into the archive:` line for each unit file and
drop-in that was there, `Amazon units still installed: 0; still running: 0`, then `AMAZON_OFF_UNITS_DONE`. A second run
prints no `moved` line. Any `_NOT_DONE`: stop and ask.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# AMAZON_OFF_FOLDERS: step 5 of "Taking the Amazon gate off the server": the gate's program folder, state folder (its key file and records), GO and its watchers' state folders moved into the archive folder AMAZON_OFF_UNITS made. Refuses, moving nothing, before AMAZON_OFF_UNITS. Safe to run twice in any shell; prints no amount and no key.
A=/root/preview-archive/amazon-gate-off
[ -n "$A" ] && [ -d "$A" ] && [ ! -L "$A" ] || { echo "AMAZON_OFF_FOLDERS_NOT_DONE: the archive folder $A is not there: run AMAZON_OFF_UNITS first (nothing moved)"; exit 1; }
LEFT=$(systemctl list-unit-files 'debateai-preview-bedrock-*' --no-legend 2>/dev/null | grep -c . || true)
[ "$LEFT" = 0 ] || { echo "AMAZON_OFF_FOLDERS_NOT_DONE: an Amazon unit is still installed: run AMAZON_OFF_UNITS first (nothing moved)"; exit 1; }
chmod 0700 "$A"
for F in /opt/debateai-v3-preview/operator/bedrock-budget-v1 /var/lib/debateai-v3-preview/provider-bedrock-authority-v1 /etc/debateai-v3-preview/provider-bedrock-go-v1.json /var/lib/debateai-preview-bedrock-addresses /var/lib/private/debateai-preview-bedrock-addresses /var/lib/debateai-preview-bedrock-halt-watch /var/lib/private/debateai-preview-bedrock-halt-watch; do
  [ -e "$F" ] || [ -L "$F" ] || continue
  D=$A/$(printf '%s' "${F#/}" | tr / _)
  [ ! -e "$D" ] && [ ! -L "$D" ] || { echo "AMAZON_OFF_FOLDERS_NOT_DONE: $D is already in the archive while $F is back: ask"; exit 1; }
  mv "$F" "$D" || { echo "AMAZON_OFF_FOLDERS_NOT_DONE: $F could not be moved: ask"; exit 1; }
  echo "moved into the archive: $F"
done
for F in /opt/debateai-v3-preview/operator/bedrock-budget-v1 /var/lib/debateai-v3-preview/provider-bedrock-authority-v1 /etc/debateai-v3-preview/provider-bedrock-go-v1.json /var/lib/debateai-preview-bedrock-addresses /var/lib/private/debateai-preview-bedrock-addresses /var/lib/debateai-preview-bedrock-halt-watch /var/lib/private/debateai-preview-bedrock-halt-watch; do
  [ ! -e "$F" ] && [ ! -L "$F" ] || { echo "AMAZON_OFF_FOLDERS_NOT_DONE: $F is still there: ask"; exit 1; }
done
echo "the archive holds: $(ls "$A" | grep -c .) entries"
echo AMAZON_OFF_FOLDERS_DONE
exit 0
```

What to expect: one `moved into the archive:` line for each folder or file that was there (the address check's link and
its real folder are two lines), `the archive holds: <n> entries`, then `AMAZON_OFF_FOLDERS_DONE`. A second run prints no
`moved` line. Any `_NOT_DONE`: stop and ask.

**If an Amazon unit fails before step 4.** Until AMAZON_OFF_UNITS, the Amazon gate's halt watcher and address check
still run. Their e-mails are silent now: this release's `alert.mjs` no longer knows the Amazon gate's notices, so the
notice unit prints `NOTICE_OF_A_REMOVED_GATE` (as root) and mails nothing. But the source unit, for example
`debateai-preview-bedrock-addresses.service` after an address mismatch, stays `failed`. The health watch then mails once
about that unit and stays "announced", so a later real failure of another unit sends no new e-mail until every check
passes again. So when `systemctl list-units --failed` names an Amazon unit, do one of two things on the owner's yes:
`systemctl reset-failed <that unit>`, or steps 4 and 5 now. Doing them early is safe on the drained path once DR6 is
done, and side by side once the old release is retired: the new release never names the Amazon gate, and an old runner
that still names its socket starts without it (RESTART_BACK, RESTART_UP and `runner-after-restart.mjs` accept its one
`GATE_CAPACITY_UNREAD` line for the Amazon gate). Before that point, `systemctl reset-failed <that unit>` is the way.

## The retired steps' settings and the older grading: RETIRED_ENV and REMOVALSCHECK

**In plain words.** Two steps of a debate were retired long ago: the old composer and the old conformance check. Their
work is done by the answer writer and the answer checker, which have their own settings rows. From the release that
removes the retired steps' settings on, the runner no longer knows their six limit lines: `COMPOSER_MAX_ATTEMPTS`,
`COMPOSER_TOKEN_CEILING`, `COMPOSER_DEADLINE_MS`, `CONFORMANCE_MAX_ATTEMPTS`, `CONFORMANCE_TOKEN_CEILING` and
`CONFORMANCE_DEADLINE_MS` (tries, words and time). The runner's launcher refuses to start on any line its release does
not know. It refuses with `PREVIEW_ENVIRONMENT_REFUSED`, which its journal shows as a bare
`PREVIEW_RUNNER_STARTUP_REFUSED`, without the line's name. DR1 (SB5 side by side) copies the new runner file from the
old release's, which holds the six lines. So RETIRED_ENV takes them out of the new release's `runner-<LABEL>.env`, and
of nothing else:
- The old release's `runner-<OLD>.env` keeps them. Its runner requires all six, and every way back starts it from that
  file.
- The two lines `COMPOSER_CONTRACT_HASH` and `CONFORMANCE_CONTRACT_HASH` stay. They name the live writer's and checker's
  seals, and the new runner still requires them. RETIRED_ENV checks that each is there once, and leaves it as it is.
- The API and website files never held the six lines.
- On a later upload the old release's file no longer holds them: RETIRED_ENV says so and changes nothing.

The settings version the upload publishes changes one row for this (see "The expected changed rows", SB3): in
`acceptanceOrganCostBounds` the retired steps' two entries leave and the judge's entry stays, with the same numbers.

The older grading (the first version of the debate engine) is removed from the code in the upload after the one that
removed the retired steps' settings. REMOVALSCHECK reads, before the yes, what both removals need. It only reads, so it
runs the same on both uploads. On the first, its engine part asked for what the live site already had (on 15 December
2026 the active settings version, 48, had both rows, and no debate of the older grading was waiting or running), so it
passed; on the second, it is the guard that upload needs.

In the order the upload meets them:

| When | What | Its check |
|---|---|---|
| right after BEDROCK_ENV (SB5; on the drained path, after DR1 and the steps that add lines) | the six retired lines out of the new release's runner file | RETIRED_ENV |
| right after AMAZONROWS, last before the owner's yes (SB6; on the drained path, the yes before DR2) | the new runner file's key names against the new runner's own key list; the engine row and the length row of the settings version new debates use; no debate of the older grading waiting or running | REMOVALSCHECK |

**RETIRED_ENV, right after BEDROCK_ENV.** Same form as BEDROCK_ENV. First it checks, changing nothing: the names file
names a new release that is not the old one; the new runner file is there, and the new runner is not running; the old
release's runner file is still byte for byte SB1's copy; no retired key and no contract hash key is in the file twice;
each contract hash key is in it once. Then it keeps a copy (`$S/runner-$LABEL.env.before-retired`, and on a later run
that name with the time added), writes a draft beside the file with the same owner and mode, and checks the draft: it was written without an error,
it is byte for byte the copy without its retired lines (read back and compared with a second reader, `awk`), no retired
line is left, exactly the retired lines are fewer, the two contract hash lines are unchanged, and the mode and owner are
the same. Only then does the draft take the file's place, and the file is compared once more. Any failed write (a full
disk, for example) ends `RETIRED_ENV_NOT_DONE` with the file as it was. When the file holds no retired line, it changes nothing and keeps no copy.
On the drained path RETIRED_ENV runs after BEDROCK_ENV, so after FENCEDIR, SB5c and H11 step 2 too ("The order before
the yes").

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# RETIRED_ENV: the six limit lines of the two retired steps (COMPOSER_* and CONFORMANCE_*: tries, words, time) taken out of the NEW release's runner-<LABEL>.env only; the old release's file is never touched, the two contract hash lines stay. Safe to run twice; no value is printed.
RE='^(COMPOSER|CONFORMANCE)_(MAX_ATTEMPTS|TOKEN_CEILING|DEADLINE_MS)='; TS=$(date -u +%Y%m%dT%H%M%SZ)
[ -n "${LABEL:-}" ] && [ -n "${OLABEL:-}" ] && [ -n "${E:-}" ] && [ -n "${S:-}" ] || { echo "RETIRED_ENV_NOT_DONE: the names file did not set LABEL, OLABEL, E and S (nothing changed): ask"; exit 1; }
F=$E/runner-$LABEL.env; O=$E/runner-$OLABEL.env
[ "$LABEL" != "$OLABEL" ] || { echo "RETIRED_ENV_NOT_DONE: LABEL names the old release (the names file is wrong; nothing changed): ask"; exit 1; }
[ -f "$F" ] && [ ! -L "$F" ] || { echo "RETIRED_ENV_NOT_DONE: runner-$LABEL.env does not exist, or is a link (DR1, or SB5, first; nothing changed)"; exit 1; }
case "$(systemctl is-active "debateai-preview-runner@$LABEL" || true)" in inactive|failed) ;; *) echo "RETIRED_ENV_NOT_DONE: the new runner runs or still tries to start (on the drained path: DR6AGAIN first, then RETIRED_ENV again; nothing changed)"; exit 1;; esac
cmp -s "$S/runner-$OLABEL.env.before" "$O" || { echo "RETIRED_ENV_NOT_DONE: runner-$OLABEL.env is not SB1's copy, or the copy is missing (the way back starts the old release from it; nothing changed): ask"; exit 1; }
for K in COMPOSER_MAX_ATTEMPTS COMPOSER_TOKEN_CEILING COMPOSER_DEADLINE_MS CONFORMANCE_MAX_ATTEMPTS CONFORMANCE_TOKEN_CEILING CONFORMANCE_DEADLINE_MS COMPOSER_CONTRACT_HASH CONFORMANCE_CONTRACT_HASH; do
  N=$(grep -c "^$K=" "$F" || true); [ "$N" -le 1 ] || { echo "RETIRED_ENV_NOT_DONE: $K is in runner-$LABEL.env $N times (nothing changed): ask"; exit 1; }
done
for K in COMPOSER_CONTRACT_HASH CONFORMANCE_CONTRACT_HASH; do [ "$(grep -c "^$K=" "$F" || true)" = 1 ] || { echo "RETIRED_ENV_NOT_DONE: $K is not in runner-$LABEL.env (it stays, and the new runner requires it; nothing changed): ask"; exit 1; }; done
OUT=$(grep -cE "$RE" "$F" || true)
if [ "$OUT" = 0 ]; then
  echo "runner-$LABEL.env: no retired line in it, nothing to take out (nothing changed)"
else
  D=$S/runner-$LABEL.env.before-retired; [ ! -e "$D" ] || D=$D-$TS
  [ ! -e "$D" ] || { echo "RETIRED_ENV_NOT_DONE: $D exists (run it again a second later; nothing changed)"; exit 1; }
  cp -p "$F" "$D" && cmp -s "$F" "$D" || { echo "RETIRED_ENV_NOT_DONE: the copy $D could not be made (the file did not change): ask"; exit 1; }
  MODE=$(stat -c '%a %U:%G' "$F") || { echo "RETIRED_ENV_NOT_DONE: the file's mode and owner could not be read (the file did not change): ask"; exit 1; }
  cp -p "$F" "$F.retired" || { echo "RETIRED_ENV_NOT_DONE: the draft $F.retired could not be made (the file did not change): ask"; exit 1; }
  grep -vE "$RE" "$D" > "$F.retired" || { echo "RETIRED_ENV_NOT_DONE: the draft could not be written ($F.retired is only a draft; the file did not change): ask"; exit 1; }
  # The draft, read back, must be the copy without its retired lines byte for byte, as a second reader (awk) makes it.
  cmp -s <(awk -v re="$RE" '$0 !~ re' "$D") "$F.retired" || { echo "RETIRED_ENV_NOT_DONE: the draft is not the file without its retired lines ($F.retired is only a draft; the file did not change): ask"; exit 1; }
  [ "$(grep -cE "$RE" "$F.retired" || true)" = 0 ] || { echo "RETIRED_ENV_NOT_DONE: the draft still holds a retired line ($F.retired is only a draft; the file did not change): ask"; exit 1; }
  [ "$(( $(grep -c '' "$D") - $(grep -c '' "$F.retired") ))" = "$OUT" ] || { echo "RETIRED_ENV_NOT_DONE: another line of runner-$LABEL.env would change ($F.retired is only a draft; the file did not change): ask"; exit 1; }
  for K in COMPOSER_CONTRACT_HASH CONFORMANCE_CONTRACT_HASH; do [ "$(grep -c "^$K=" "$F.retired" || true)" = 1 ] && cmp -s <(grep "^$K=" "$D") <(grep "^$K=" "$F.retired") || { echo "RETIRED_ENV_NOT_DONE: $K would change ($F.retired is only a draft; the file did not change): ask"; exit 1; }; done
  [ "$(stat -c '%a %U:%G' "$F.retired")" = "$MODE" ] || { echo "RETIRED_ENV_NOT_DONE: the draft's mode or owner differs ($F.retired is only a draft; the file did not change): ask"; exit 1; }
  mv "$F.retired" "$F" || { echo "RETIRED_ENV_NOT_DONE: the draft could not take the file's place (runner-$LABEL.env is as before; the draft is $F.retired): ask"; exit 1; }
  cmp -s <(awk -v re="$RE" '$0 !~ re' "$D") "$F" || { echo "RETIRED_ENV_NOT_DONE: runner-$LABEL.env is not the copy without its retired lines (the copy before is $D): ask"; exit 1; }
fi
LEFT=$(grep -cE "$RE" "$F" || true)
[ "$LEFT" = 0 ] || { echo "RETIRED_ENV_NOT_DONE: runner-$LABEL.env still holds $LEFT retired line(s): ask"; exit 1; }
cmp -s "$S/runner-$OLABEL.env.before" "$O" || { echo "RETIRED_ENV_NOT_DONE: runner-$OLABEL.env is not SB1's copy any more: ask"; exit 1; }
echo "runner-$LABEL.env: $OUT retired line(s) taken out now, $LEFT left, the two contract hash lines kept; runner-$OLABEL.env: as SB1 copied it"
echo RETIRED_ENV_DONE
exit 0
```

What to expect on the upload that removes the retired steps' settings: `runner-<LABEL>.env: 6 retired line(s) taken out
now, 0 left, the two contract hash lines kept; runner-<OLD>.env: as SB1 copied it`, then `RETIRED_ENV_DONE`. A second
run prints `no retired line in it, nothing to take out (nothing changed)`, then `0 retired line(s) taken out now, 0
left …` and `RETIRED_ENV_DONE`. After `RETIRED_ENV_NOT_DONE`: ask. Never put a kept copy back by hand: a copy taken
before a later step's line would take that line out again.

**REMOVALSCHECK, right after AMAZONROWS, last before the yes** (read-only). It has two parts and one `_DONE` line.
- **The runner file's keys.** It gives the key names of the new `runner-<LABEL>.env`, never a value, to the new
  runner's own key list (`RUNNER_ENVIRONMENT_KEYS` in the staged runner folder `$CRUN`): the list its launcher refuses
  by at DR6 (SB11 side by side). It prints the keys that release does not know, the keys it requires that are missing,
  the keys named twice, and how many lines are not of the form `KEY=value` (a comment, a line with no key, an empty value).
  The launcher also refuses a few values this check does not read, for example one with a carriage return, a backtick
  or `$(`: DR1 never writes such a value. It does not run the runner's prepare-only launcher: its database proof lives
  only 180 seconds.
- **The engine part.** With the names file's `psqlq`, in one read-only transaction: the settings version new debates use
  (`activev`, as PRECHECK reads it) has an engine row in force (`engineVersionPolicy` there, and its `enabled` not
  `false`) and a length row (`lengthGuidancePolicy`); no debate whose receipt has no engine member (the older grading)
  has a work item waiting or running (`READY` or `CLAIMED`). How many such debates failed, and how many are done, is
  printed for the record and decides nothing. On 15 December 2026 the live site was read once: 6 such debates, 2 done
  and 4 failed, none open; version 48 had both rows. Those are what was seen that day, not numbers to match.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# REMOVALSCHECK: read-only, right after AMAZONROWS, last before the owner's yes. The new runner-<LABEL>.env's key names held to the new runner's own key list (its launcher's rule); the settings version new debates use has its engine row in force and its length row; no debate of the older grading waits or runs. Prints key names, a version number and counts; never a value.
[ -n "${LABEL:-}" ] && [ -n "${OLABEL:-}" ] && [ -n "${E:-}" ] && [ -n "${CRUN:-}" ] || { echo "REMOVALSCHECK_NOT_DONE: the names file did not set LABEL, OLABEL, E and CRUN: ask"; exit 1; }
RF=$E/runner-$LABEL.env; RD=$CRUN/dialectical-engine
BAD=''; bad() { echo "BAD ($1): $2"; case " $BAD " in *" $1 "*) ;; *) BAD="$BAD $1";; esac; }
[ "$LABEL" != "$OLABEL" ] || { echo "REMOVALSCHECK_NOT_DONE: LABEL names the old release (the names file is wrong): ask"; exit 1; }
[ -f "$RF" ] && [ ! -L "$RF" ] || { echo "REMOVALSCHECK_NOT_DONE: runner-$LABEL.env does not exist, or is a link (DR1, or SB5, first)"; exit 1; }
[ -f "$RD/packages/register/src/runtime-environment.ts" ] && [ -f "$RD/node_modules/tsx/dist/loader.mjs" ] || { echo "REMOVALSCHECK_NOT_DONE: the new runner's folder $CRUN is not staged: ask"; exit 1; }
# The runner file's keys: the names only go to the new runner's code, which answers with names only.
NAMES=$(grep -oE '^[A-Z][A-Z0-9_]*=' "$RF" | tr -d '=' || true)
ODD=$(grep -cvE '^$|^[A-Z][A-Z0-9_]*=.' "$RF" || true)
TWICE=$(printf '%s\n' "$NAMES" | grep . | LC_ALL=C sort | uniq -d | tr '\n' ' ' | sed 's/ $//' || true)
J=$(cd "$RD" && printf '%s\n' "$NAMES" | /usr/bin/env -i PATH=/usr/bin:/bin TSX_DISABLE_CACHE=1 /opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node --import ./node_modules/tsx/dist/loader.mjs --input-type=module -e 'import { readFileSync } from "node:fs"; import { RUNNER_ENVIRONMENT_KEYS as R } from "./packages/register/src/runtime-environment.ts"; const have = readFileSync(0, "utf8").split("\n").filter(Boolean); const known = new Set([...R.required, ...R.optional]); console.log(JSON.stringify({ unknown: [...new Set(have.filter((n) => !known.has(n)))], missing: R.required.filter((n) => !have.includes(n)) }));' 2>&1) || { printf '%s\n' "$J" | head -n 3 | cut -c1-200; echo "REMOVALSCHECK_NOT_DONE: the new runner's code did not read its key list (above): ask"; exit 1; }
JL=$(grep '^{' <<<"$J" | tail -n 1 || true)
U=$(jq -er '.unknown | join(" ")' <<<"$JL" 2>/dev/null) && M=$(jq -er '.missing | join(" ")' <<<"$JL" 2>/dev/null) || { echo "REMOVALSCHECK_NOT_DONE: the new runner's code gave no key list: ask"; exit 1; }
echo "runner-$LABEL.env: $(grep -c . <<<"$NAMES" || true) keys; keys this release does not know: ${U:-none}; keys it requires that are missing: ${M:-none}; keys named twice: ${TWICE:-none}; lines not of the form KEY=value: $ODD"
RET=$(printf '%s\n' $U | grep -xE '(COMPOSER|CONFORMANCE)_(MAX_ATTEMPTS|TOKEN_CEILING|DEADLINE_MS)' | tr '\n' ' ' | sed 's/ $//' || true)
OTHER=$(printf '%s\n' $U | grep . | grep -vxE '(COMPOSER|CONFORMANCE)_(MAX_ATTEMPTS|TOKEN_CEILING|DEADLINE_MS)' | tr '\n' ' ' | sed 's/ $//' || true)
[ -z "$RET" ] || bad retired-lines "runner-$LABEL.env still holds retired lines ($RET): run RETIRED_ENV, then REMOVALSCHECK again"
[ -z "$OTHER" ] || bad env-keys "runner-$LABEL.env names keys this release does not know ($OTHER): its launcher would refuse the start: ask"
[ -z "$M" ] || bad env-keys "runner-$LABEL.env lacks keys this release requires ($M): ask"
[ -z "$TWICE" ] && [ "$ODD" = 0 ] || bad env-keys "runner-$LABEL.env names a key twice, or holds a line not of the form KEY=value: ask"
# The engine part: one read-only transaction; version numbers and counts only.
AV=$(activev 2>/dev/null || true)
printf '%s\n' "$AV" | grep -qxE '[1-9][0-9]*' || { echo "REMOVALSCHECK_NOT_DONE: the settings version new debates use is unread (settings-version.mjs status): ask"; exit 1; }
Q="START TRANSACTION READ ONLY; SELECT 'engine ' || count(*) || ' ' || coalesce(min(value_json ->> 'enabled'), 'unset') FROM register.register_row WHERE register_version = $AV AND row_key = 'engineVersionPolicy'; SELECT 'length ' || count(*) FROM register.register_row WHERE register_version = $AV AND row_key = 'lengthGuidancePolicy'; SELECT 'older ' || count(*) || ' ' || count(*) FILTER (WHERE EXISTS (SELECT 1 FROM core.work_item w WHERE w.run_id = r.run_id AND w.state IN ('READY', 'CLAIMED'))) || ' ' || count(*) FILTER (WHERE EXISTS (SELECT 1 FROM core.work_item w WHERE w.run_id = r.run_id AND w.state = 'FAILED')) || ' ' || count(*) FILTER (WHERE EXISTS (SELECT 1 FROM core.work_item w WHERE w.run_id = r.run_id AND w.state = 'DONE')) FROM core.run r WHERE NOT (r.envelope_basis ? 'engine'); COMMIT;"
OUT=$(psqlq "$Q" 2>&1) || { printf '%s\n' "$OUT" | head -n 3 | cut -c1-200; echo "REMOVALSCHECK_NOT_DONE: the register or the debates could not be read (above): ask"; exit 1; }
EL=$(grep -xE 'engine [01] [a-z]+' <<<"$OUT" || true); LL=$(grep -xE 'length [01]' <<<"$OUT" || true); OL=$(grep -xE 'older [0-9]+ [0-9]+ [0-9]+ [0-9]+' <<<"$OUT" || true)
[ "$(grep -c . <<<"$EL" || true)" = 1 ] && [ "$(grep -c . <<<"$LL" || true)" = 1 ] && [ "$(grep -c . <<<"$OL" || true)" = 1 ] || { printf '%s\n' "$OUT" | head -n 5 | cut -c1-200; echo "REMOVALSCHECK_NOT_DONE: the answer is not the three lines this check reads (above): ask"; exit 1; }
read -r _ EN EE <<<"$EL"; read -r _ LN <<<"$LL"; read -r _ OT OO OF OD <<<"$OL"
if [ "$EN" = 0 ]; then ER=MISSING; elif [ "$EE" = unset ] || [ "$EE" = true ]; then ER='in force'; elif [ "$EE" = false ]; then ER='switched off (enabled false)'; else ER='NOT in force'; fi
if [ "$LN" = 1 ]; then LR=there; else LR=MISSING; fi
echo "settings version new debates use: $AV; its engine row: $ER; its length row: $LR"
echo "debates of the older grading (no engine member in their receipt): $OT; waiting or running: $OO; failed: $OF and done: $OD (for the record only)"
[ "$ER" = 'in force' ] || bad engine "version $AV has no engine row in force: ask"
[ "$LR" = there ] || bad engine "version $AV has no length row: ask"
[ "$OO" = 0 ] || bad older-debates "$OO debate(s) of the older grading wait or run: ask"
[ -z "$BAD" ] || { echo "REMOVALSCHECK_NOT_DONE:$BAD (the BAD lines above say what to do); this check changed nothing: no yes"; exit 1; }
echo REMOVALSCHECK_DONE
exit 0
```

What to expect: `runner-<LABEL>.env: <n> keys; keys this release does not know: none; keys it requires that are missing:
none; keys named twice: none; lines not of the form KEY=value: 0`; `settings version new debates use: <V>; its engine
row: in force; its length row: there`; the line of the older grading's debates (on 15 December: `6; waiting or running:
0; failed: 4 and done: 2`); then `REMOVALSCHECK_DONE`. On `REMOVALSCHECK_NOT_DONE` its `BAD` lines say what to do:
- `BAD (retired-lines)`: RETIRED_ENV did not run, or did not finish. Run RETIRED_ENV, then REMOVALSCHECK again.
- `BAD (env-keys)`, `BAD (engine)`, `BAD (older-debates)`, or any `_NOT_DONE` without a `BAD` line: no yes; stop and
  ask. Nothing changed and the site is up.

**If RETIRED_ENV was skipped.** REMOVALSCHECK names the retired lines before the yes (`BAD (retired-lines)`), so no yes
is given until RETIRED_ENV ran. If both were skipped:
- **On the drained path**, DR6 starts the new runner first, and its launcher refuses: DR6 stops with `DR6_NOT_DONE: no
  PREVIEW_RUNNER_STARTED …`, and the runner's journal shows a bare `PREVIEW_RUNNER_STARTUP_REFUSED`. The site is down
  since DR2; the API and the website have not started; the switch has not written. The repair, each as a detached run:
  DR6AGAIN (it stops the new units and clears their count of starts; it changes no env file), then RETIRED_ENV (it
  refuses while the new runner runs or still tries to start), then REMOVALSCHECK, which must end `REMOVALSCHECK_DONE`,
  then DR6. A launch plan holds the runner file's path, owner and mode, not its lines, and RETIRED_ENV keeps the owner
  and the mode, so DR6 can use the file after it. If RETIRED_ENV says `no retired line in it`, or REMOVALSCHECK names
  anything else: ask; the way back is rbD-B. MAIN-SITE.md's stage table (part 2, beside DR6) has the same row.
- **Side by side**, SB11 stops with `SB11_NOT_DONE: no PREVIEW_RUNNER_STARTED naming …` while the old release serves.
  Stop and ask.

**The way back.** Nothing of RETIRED_ENV is undone by a way back, and nothing needs to be: the old release's runner
file was never touched (RETIRED_ENV and PRECHECK both hold it to SB1's copy), and rbD-A and rbD-B start the old runner
from it. AGAINSAME with `ENVAGAIN=yes` moves the new files and their `.before-retired` copies into `$S`; the second
attempt runs RETIRED_ENV again after BEDROCK_ENV.

## The NanoGPT gate: the upload that brings it

**In plain words.** From this release on the site can also reach OpenAI's GPT-6 Luna through NanoGPT, a company that
sells access to many AI models through one prepaid account, with its own spending gate
(`deploy/preview-gate/v3/README-nanogpt.md`). Its upload was brought in beside the Amazon gate, which has since been
removed ("The Amazon Bedrock gate: removed, and the steps every upload keeps", above): Luna reaches the site through
NanoGPT only, and a line-up seats `openai/gpt-6-luna`. The steps every upload keeps (LUNAROW, GATES4, BEDROCK_ENV,
GATEREADY, GATELIVE) carry the NanoGPT gate as one of the gates: LUNAROW and BEDROCK_ENV keep NanoGPT's row for Luna
last but OpenAI's (and BEDROCK_ENV its socket), and GATES4, GATEREADY and GATELIVE read the NanoGPT gate beside the
others. From the upload that brings the OpenAI gate, no new settings version seats Luna through NanoGPT ("The OpenAI
gate: the upload that brings it").
`MISSING (piece 1): the NanoGPT gate's service is not running` after a reboot is the one exception GATEREADY names.

- **A later upload** whose A2 lists a changed gate file redeploys the NanoGPT gate too, with every other installed gate,
  before the practice ("Every gate on this release's gate code", in the next section).

**What NanoGPT receives, and the notice.** NanoGPT LLC (United States) receives the questions of debates that seat Luna
through NanoGPT, and passes them to a company it does not name (README-nanogpt.md, "In plain words"). From the release
that makes Luna a reader of web pages, it also receives, for every debate that searches the web, the question, the
path's answer and the page texts Luna re-reads: Luna reads from the server's list of model addresses, not from the
line-up, so it reads as soon as its key is in, before any line-up seats it (README-nanogpt.md, "Luna reads web pages
before it debates"). It receives nothing before the key. What the Privacy Policy in force asks before a new recipient
receives anything (its section on changes: the texts that name NanoGPT on the live site, and the notice and its time
to object when that section asks for them) is done before the key goes in. The key never goes in from SB3 to the
switch; on the upload day it may follow once SB13b passed, when the release that just became current carries those
texts.

**The way back.** The NanoGPT gate can stay, stopped (its own `stop`). An older release's files never named its socket
or its row, so it is simply not asked.

## The OpenAI gate: the upload that brings it

**In plain words.** From this release on the site reaches OpenAI's GPT-6 Luna at OpenAI itself, through a spending gate
of its own (`deploy/preview-gate/v3/README-openai.md`), in place of NanoGPT. The release's code lets no new settings
version seat Luna through NanoGPT (`PREVIEW_LINE_UP_POLICY_INVALID:<list>:not_served_to_us`, and
`answer-seat-not-served-to-us` for a seat), so the settings version this upload publishes seats OpenAI's Luna
(`gpt-6-luna`) where the active one seats NanoGPT's (`openai/gpt-6-luna`). Everything OpenAI needs is done inside the
upload, before SB3 and the switch: its gate installed, its key, its GO, its probe, its watchers, Luna's OpenAI address
in the practice's copy and in the new release's two files, and the line-up. Right after the switch and the owner's test
debate, the owner takes the NanoGPT gate out of use ("Taking the NanoGPT gate out of use", below). When OpenAI's probe
cannot pass on the upload day, the upload goes on without Luna ("If OpenAI's probe fails", below).

In the order the upload meets them:

| When | What | Its check |
|---|---|---|
| after A7, before SB2 (a quiet hour, the owner's yes) | piece 1: every installed gate on this release's gate code ("Every gate on this release's gate code", in the -1017 section), then README-openai.md's install step 3a (the eight older units again, so that they hide the OpenAI gate's folder and GO) | each gate's `activate`; step 3a's lines |
| right after that, before the OpenAI gate's watchers start | ALERTLIVE: this release's `alert.mjs` in the live tools folder, so that the OpenAI gate's e-mails go out before SB10's swap | ALERTLIVE |
| right after that, before SB2 | the OpenAI gate, in README-openai.md's order ("Switch it on", steps 2 and 3): its install steps 1 to 3, 5, 6 and 7 (the folder, the addresses, the state folder, the GO, `init` and `activate`, the units, the boot drop-in and the watchers), then step 0 (the account), the owner's key (step 4) and, right after it, the probe twice (step 8) | the probe's fields; GATES4: five `this release` lines |
| before SB2, on the server | LINEUPOPENAI: the active line-up with OpenAI's Luna in place of NanoGPT's, as `$ART/line-up.json` | LINEUPOPENAI |
| before SB2, on the Mac | OPENAIROW, after LUNAROW and DS1017ROW: OpenAI's Luna address last in the practice's `settings.env`; then the practice with `--line-up` | OPENAIROW; the practice's verdict |
| SB3 | `LINEUP="$ART/line-up.json"` | SB3; the owner reads the delta |
| SB4 | the gate files reviewed (`GRR`) and the changed lifecycle files reviewed (`LIFE=yes`) | SB4 |
| right after the env files (SB5; on the drained path, DR1), after BEDROCK_ENV and RETIRED_ENV | OPENAI_ENV: `openai_budget_socket` and Luna's OpenAI address in the new release's api and runner files | OPENAI_ENV |
| right before the owner's yes (SB6; on the drained path, the yes before DR2) | PRECHECK, then GATEREADY (it reads the OpenAI gate and its two lines in the files), GATELIVE (it asks the OpenAI gate as the new API will), AMAZONROWS and REMOVALSCHECK, each to its `_DONE` line | PRECHECK, GATEREADY, GATELIVE, AMAZONROWS, REMOVALSCHECK |
| right after the switch and the owner's test debate | NanoGPT out of use, by the owner | NANOGPT_OFF; later the key at NanoGPT |

None of it runs from SB3 to the switch except OPENAI_ENV, which changes only the new release's own files. Piece 1 and the
OpenAI gate's install restart gates and run `activate`, so they come before the practice, never later.

**Why this order.** The new settings version must seat `gpt-6-luna`: this release's check of a version flags NanoGPT's
`openai/gpt-6-luna` (`SETTINGS_GATE_NOT_SERVED_TO_US`), and a practice that takes the live line-up as it is is refused
until the line-up seats OpenAI's Luna (LINEUPOPENAI's file). And every check of the new version (the practice, the
switch's live check, STEPCHECK, a later SV3) asks the OpenAI gate for its pot and models (`GATE_POT_UNANSWERED:openai`
when it does not answer). So the OpenAI gate, with its GO, `activate`, key and probe, comes before all of them.

**The database step of this change.** Step 0273 (`migrations/0273_gate_reopen_openai.sql`, `n1: drained`) adds the
OpenAI gate to the Team page's list of gates the website may re-open; it amends step 0209. It runs with this release's
other steps at DR4 on the drained path, as A2 lists it; nothing is done by hand for it.

**What OpenAI receives, and the notice.** OpenAI receives the questions of debates that seat Luna through OpenAI, with
`store` false on every request (README-openai.md, "In plain words"). Before the switch it receives only the team's own
calls: the probe and the practice. People's questions reach it from the switch on, with the new release, whose texts
must name OpenAI as a recipient (a separate change). What the Privacy Policy in force asks before a new recipient
receives anything (its section on changes: the notice and its time to object, when owed) is done before the upload day.

**At SB4.** `LIFECYCLE_FILES` names, for this change, `deploy/preview-lifecycle/v1/common.mjs` (the tools' list of gates
holds the OpenAI gate), `alert.mjs` (its halt, unbilled, booked, address and re-open e-mails), `runner-after-restart.mjs`
(a gate with its own switch) and the lifecycle `README.md` (the restart steps read it): the owner reviews them for
`LIFE=yes`. From SB10's swap on, the release check, a settings activation and the switch ask that the OpenAI gate is
installed, runs this release's gate code and is `active` (`SETTINGS_GATE_HELPER_DIFFERS:openai` otherwise).

**The e-mails before the swap (ALERTLIVE, on the server, before the OpenAI gate's watchers start).** The gates' watchers
and the notice unit mail through the live tools folder (`/opt/debateai-v3-preview/operator/lifecycle-v1`), which stays
the running release's until SB10's swap (SWAP on the drained path), and the running release's `alert.mjs` refuses every
`openai-*` notice. A watcher records a halt as announced before it queues the e-mail, so a refused one is never sent
again. So before README-openai.md's install step 7 starts the OpenAI gate's watchers, ALERTLIVE puts this release's
`alert.mjs` into the live tools folder, keeps the one before beside it under a dated name, and checks that the live
folder's own tools still load beside it and that it takes the OpenAI gate's notices and the other gates' as before.
This release's `alert.mjs` needs nothing new from the live folder: it imports the same names from `common.mjs` and
`custody.mjs` as the running release's does, and reads only settings those already have. On a refusal it puts the one
before back. SWAP later replaces the whole folder with this release's, the dated copy moving with the old folder into
`$S`. From then on, the removed Amazon gate's notices are refused (`NOTICE_OF_A_REMOVED_GATE`), as after the swap.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# ALERTLIVE: this release's alert.mjs (the OpenAI gate's e-mails) in the live tools folder, the one before kept beside it under a dated name; the live folder's tools load beside it and it takes every gate's notices. Nothing else changes.
OP=/opt/debateai-v3-preview/operator/lifecycle-v1/dialectical-engine/deploy/preview-lifecycle/v1; NEW=$CAPI/dialectical-engine/deploy/preview-lifecycle/v1/alert.mjs
NODE=/opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node; TS=$(date -u +%Y%m%dT%H%M%SZ)
[ -f "$OP/alert.mjs" ] && [ -f "$NEW" ] || { echo "ALERTLIVE_NOT_DONE: $OP/alert.mjs or this release's $NEW is missing (A2 to A7 first): ask"; exit 1; }
KEPT=''
if cmp -s "$NEW" "$OP/alert.mjs"; then echo "the live alert.mjs is this release's already"
else
  KEPT=$OP/alert.mjs.before-openai-$TS
  cp -p "$OP/alert.mjs" "$KEPT" || { echo "ALERTLIVE_NOT_DONE: the live alert.mjs could not be kept (nothing changed)"; exit 1; }
  install -o root -g root -m 0644 "$NEW" "$OP/.alert.mjs.new" && mv "$OP/.alert.mjs.new" "$OP/alert.mjs" || { echo "ALERTLIVE_NOT_DONE: the new alert.mjs did not move into place (the one before is $KEPT): ask"; exit 1; }
  echo "alert.mjs: this release's in the live tools folder (the one before: $KEPT)"
fi
OUT=$(cd / && /usr/bin/env -i PATH=/usr/bin:/bin OP="$OP" "$NODE" --input-type=module -e 'const a = await import(`${process.env.OP}/alert.mjs`); await import(`${process.env.OP}/runner-after-restart.mjs`); await import(`${process.env.OP}/health-watch.mjs`); for (const n of ["openai-halted-provider_key_refused", "openai-unbilled-1_2026_12_16", "openai-addresses-mismatch", "nanogpt-halted-provider_no_credit", "gate-halted-provider_unreachable", "anthropic-booked-1_2026_12_16"]) console.log(`${n}: ${a.parseAlertArgs(["--notice", n]) === null ? "REFUSED" : "taken"}`);' 2>&1) || OUT="the live tools did not load: $(printf '%s' "$OUT" | head -n 3 | cut -c1-200)"
printf '%s\n' "$OUT"
if [ "$(grep -c ': taken$' <<<"$OUT" || true)" != 6 ]; then
  [ -z "$KEPT" ] || cp -p "$KEPT" "$OP/alert.mjs"
  echo "ALERTLIVE_NOT_DONE: the live tools do not take this release's alert.mjs (above); the one before is back in place: ask"; exit 1
fi
echo ALERTLIVE_DONE
```

What to expect: the line naming the kept copy, six lines `<notice>: taken`, then `ALERTLIVE_DONE`. A second run says the
live file is this release's already. On the way back before SWAP the running release keeps working with this file
(its tools load it), and SWAP is not needed for it.

**The line-up (LINEUPOPENAI, on the server, before SB2).** It reads the active settings version's line-up and writes it
again with OpenAI's Luna in place of NanoGPT's, in both lists and in the thinking table, as `$ART/line-up.json` (root
0644; it holds no figure) for SB3's `LINEUP` and for the practice. When the active line-up does not seat NanoGPT's Luna,
it writes nothing and SB3's `LINEUP` stays as the other steps of this upload say. With `WITHOUT_LUNA='yes'` at its top
(only when OpenAI's probe failed: "If OpenAI's probe fails") it takes NanoGPT's Luna out instead, and seats no Luna. Either
way it checks the new line-up with this release's own rules (the two makers in each list, nothing not served to us, a
known thinking level), as SB3's publish will, and that each list keeps two models or more (the step before Start needs
two). It refuses when `$ART/line-up.json` exists already: when another step of this upload wrote it too (LINEUP1017),
ask. An answer seat on NanoGPT's Luna is refused at SB3 (`answer-seat-not-served-to-us`): ask.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# LINEUPOPENAI: the active settings version's line-up with OpenAI's Luna (gpt-6-luna) in place of NanoGPT's (openai/gpt-6-luna), in both lists and the thinking table, as $ART/line-up.json (root 0644) for SB3's LINEUP. Nothing live changes.
WITHOUT_LUNA=''                                           # leave empty; 'yes' only when OpenAI's probe failed: Luna taken out, no Luna seated
OLDM=openai/gpt-6-luna; NEWM=gpt-6-luna
case "$WITHOUT_LUNA" in ''|yes) ;; *) echo "LINEUPOPENAI_NOT_DONE: WITHOUT_LUNA is neither empty nor yes"; exit 1;; esac
[ -d "$ART" ] && [ -s "$S/active-before" ] || { echo "LINEUPOPENAI_NOT_DONE: SB1 and A2 first"; exit 1; }
[ ! -e "$ART/line-up.json" ] || { echo "LINEUPOPENAI_NOT_DONE: $ART/line-up.json exists (look first)"; exit 1; }
AV=$(cat "$S/active-before")
ROW=$(psqlq "SELECT jsonb_build_object('lineUp', value_json - 'kind') FROM register.register_row WHERE register_version = $AV AND row_key = 'previewLineUpPolicy'") || { echo "LINEUPOPENAI_NOT_DONE: the database is unreadable"; exit 1; }
[ -n "$ROW" ] || { echo "LINEUPOPENAI_NOT_DONE: the active version $AV has no line-up row: ask"; exit 1; }
if [ "$WITHOUT_LUNA" = yes ]; then
  NEW=$(jq -c --arg o "$OLDM" --arg n "$NEWM" 'def out: map(select(. != $o and . != $n)); .lineUp.free_model_ids |= out | .lineUp.premium_model_ids |= out | .lineUp.thinking_levels |= (if . == null then null else with_entries(select(.key != $o and .key != $n)) end)' <<<"$ROW") || { echo "LINEUPOPENAI_NOT_DONE: the line-up row does not read: ask"; exit 1; }
else
  NEW=$(jq -c --arg o "$OLDM" --arg n "$NEWM" 'def swap: map(if . == $o then $n else . end); .lineUp.free_model_ids |= swap | .lineUp.premium_model_ids |= swap | .lineUp.thinking_levels |= (if . == null then null else with_entries(if .key == $o then .key = $n else . end) end)' <<<"$ROW") || { echo "LINEUPOPENAI_NOT_DONE: the line-up row does not read: ask"; exit 1; }
fi
jq -e --arg o "$OLDM" '[.lineUp.free_model_ids[], .lineUp.premium_model_ids[], ((.lineUp.thinking_levels // {}) | keys[])] | index($o) == null' <<<"$NEW" > /dev/null || { echo "LINEUPOPENAI_NOT_DONE: NanoGPT's Luna is still named: ask"; exit 1; }
jq -e '[.lineUp.free_model_ids, .lineUp.premium_model_ids] | all(length == (unique | length))' <<<"$NEW" > /dev/null || { echo "LINEUPOPENAI_NOT_DONE: a list would name OpenAI's Luna twice: ask"; exit 1; }
jq -e '[.lineUp.free_model_ids, .lineUp.premium_model_ids] | all(length >= 2)' <<<"$NEW" > /dev/null || { echo "LINEUPOPENAI_NOT_DONE: a list would hold fewer than two models (the step before Start needs two): ask"; exit 1; }
RULES=$(cd "$CAPI/dialectical-engine" && /usr/bin/env -i PATH=/usr/bin:/bin L="$NEW" /opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node --import ./node_modules/tsx/dist/loader.mjs --input-type=module -e 'import { assertPreviewLineUpSeatable, parsePreviewLineUp } from "./packages/providers/src/preview-line-up.ts"; try { assertPreviewLineUpSeatable(parsePreviewLineUp(JSON.parse(process.env.L).lineUp)); console.log("accepted"); } catch (error) { console.log(`refused ${error instanceof Error ? error.message : "UNREAD"}`); }' 2>/dev/null) || RULES='not run'
[ "$RULES" = accepted ] || { echo "LINEUPOPENAI_NOT_DONE: this release's line-up rules: $RULES (nothing written): ask"; exit 1; }
if [ "$(jq -cS . <<<"$NEW")" = "$(jq -cS . <<<"$ROW")" ]; then
  echo "the active line-up does not seat NanoGPT's Luna: nothing written (this release's line-up rules: $RULES)"
else
  ( umask 022; printf '%s\n' "$NEW" > "$ART/line-up.json" )
  echo "line-up file: $ART/line-up.json (SB3's LINEUP; this release's line-up rules: $RULES)"
fi
jq -r '.lineUp | "free: \(.free_model_ids | join(", "))\npremium: \(.premium_model_ids | join(", "))\nthinking table: \(if .thinking_levels == null then "none" else (.thinking_levels | keys | join(", ")) end)"' <<<"$NEW"
echo LINEUPOPENAI_DONE
```

What to expect: the line naming the file, the two lists and the thinking table with `gpt-6-luna` where
`openai/gpt-6-luna` was, then `LINEUPOPENAI_DONE`. Then SB3 with `LINEUP="$ART/line-up.json"`, and the same file, copied
down as `$P/line-up.json`, for the practice (`--line-up "$P/line-up.json"` to `formats` and to the debate, as the -1017
section's practice does).

**The practice (OPENAIROW, on the Mac).** After LUNAROW and DS1017ROW the practice's copy holds eight addresses; a
practice whose line-up seats OpenAI's Luna needs its address too, or it is refused at its start, and its configuration
line must name the OpenAI gate's socket (`PRACTICE_GATE_NOT_IN_SETTINGS` otherwise: S-2's copy of the shared files
names none). OPENAIROW adds OpenAI's Luna address, printed by this commit's own code, last, right after NanoGPT's, and
`openai_budget_socket`, to the copy in `$P` only; the copy then holds nine addresses and the socket, the same as the new
release's files after OPENAI_ENV. Save the block on the Mac, outside the
project folder (`rm -f ~/openai-row.sh; nano ~/openai-row.sh`, paste, Ctrl-O, Enter, Ctrl-X), and run it as LUNAROW
runs, in S-6's second terminal, after DS1017ROW: `bash ~/openai-row.sh <the full path of the dialectical-engine folder>
"$P/settings.env"`. The practice reaches the OpenAI gate through the relay's `--openai-gate`
(`tools/preview-practice/README.md`, "The gates a run uses").

```bash
#!/usr/bin/env bash
# OPENAIROW: OpenAI's model address for Luna, printed by this commit's own code, added last (right after NanoGPT's), and the OpenAI gate's socket, to the practice's copy of settings.env on the Mac. Nothing on the server changes; no value is printed.
set -euo pipefail
REPO=$(cd "${1:?usage: bash openai-row.sh <the dialectical-engine folder> <the settings.env of the practice>}" && pwd)
F=${2:?usage: bash openai-row.sh <the dialectical-engine folder> <the settings.env of the practice>}
KC=PREVIEW_PROVIDER_TEST_CONFIG_JSON; KT=PROVIDER_DISCOVERY_TARGETS_JSON; OSOCK=/run/debateai-v3-preview/openai-budget-v1.sock
nd() { echo "OPENAIROW_NOT_DONE: $1"; exit 1; }
[ -f "$F" ] || nd "$F is not a file (S-5 copies settings.env into the folder P)"
for K in $KC $KT; do [ "$(grep -c "^$K=" "$F" || true)" = 1 ] || nd "$K is not in $F exactly once: ask"; done
ROW=$(zsh -lic "cd '$REPO' && node --import ./node_modules/tsx/dist/loader.mjs --input-type=module -e 'import { previewTargetJsonRow } from \"./packages/providers/src/preview-models.ts\"; console.log(JSON.stringify(previewTargetJsonRow(\"preview:gpt-6-luna-openai\")));'" | tail -n 1) || nd "this commit's code did not print OpenAI's row for Luna (are the packages installed?)"
[ "$(jq -r '[.provider_ref, .model] | join(" ")' <<<"$ROW" 2>/dev/null || true)" = "preview:gpt-6-luna-openai gpt-6-luna" ] || nd "the row the code printed is not OpenAI's row for Luna: ask"
T=$(sed -n "s/^$KT=//p" "$F" | jq -ce --argjson row "$ROW" 'if any(.[]; .provider_ref == $row.provider_ref) then . else . + [$row] end | select(.[-2:] == [{provider_ref: "preview:gpt-6-luna-nanogpt"}, $row] or (.[-1:] == [$row] and (.[-2:-1][0].provider_ref == "preview:gpt-6-luna-nanogpt")))') || nd "$F holds OpenAI's row elsewhere than last, or NanoGPT's row is not right before it (LUNAROW first): ask"
C=$(sed -n "s/^$KC=//p" "$F" | jq -ce --arg s "$OSOCK" 'if has("openai_budget_socket") then . else . + {openai_budget_socket: $s} end | select(.openai_budget_socket == $s)') || nd "$F names another OpenAI socket: ask"
[ -e "$F.before-openai" ] || cp -p "$F" "$F.before-openai"
cp -p "$F" "$F.openai"
C="$C" T="$T" awk -v kc="$KC" -v kt="$KT" 'index($0, kc "=") == 1 { print kc "=" ENVIRON["C"]; next } index($0, kt "=") == 1 { print kt "=" ENVIRON["T"]; next } { print }' "$F" > "$F.openai"
diff <(grep -v -e "^$KC=" -e "^$KT=" "$F.before-openai") <(grep -v -e "^$KC=" -e "^$KT=" "$F.openai") > /dev/null || nd "another line of $F would change ($F.openai is only a draft): ask"
mv "$F.openai" "$F"
echo "settings.env: $(sed -n "s/^$KT=//p" "$F" | jq 'length') model addresses, OpenAI's row for Luna last, the OpenAI socket $(sed -n "s/^$KC=//p" "$F" | jq -r 'if .openai_budget_socket then "named" else "MISSING" end')"
echo OPENAIROW_DONE
```

What to expect: `settings.env: 9 model addresses, OpenAI's row for Luna last, the OpenAI socket named` (8 addresses when
DS1017ROW was not run), then
`OPENAIROW_DONE`. A second run changes nothing; the copy before is `$P/settings.env.before-openai`.

**The new release's files (OPENAI_ENV), right after RETIRED_ENV.** In `api-$LABEL.env` and `runner-$LABEL.env` alike:
`openai_budget_socket` (`/run/debateai-v3-preview/openai-budget-v1.sock`) in the configuration line, and Luna's OpenAI
address, printed by the new release's own code, last, right after NanoGPT's. The old release's files do not change: the
running code knows neither. Each run keeps its own copy of each file first (`$S/<service>-$LABEL.env.before-openai`, and
on a later run that name with the time added) and checks that only its two lines differ from that copy, and that those
two lines, read back, are the ones it meant to write. A failed write (a full disk, for example) ends
`OPENAI_ENV_NOT_DONE` with the file as it was. After SB10's launch plans it changes nothing. It needs NanoGPT's row from
BEDROCK_ENV. On the drained path it runs right after BEDROCK_ENV and RETIRED_ENV, after DR1 and the steps that add
lines.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# OPENAI_ENV: openai_budget_socket and Luna's OpenAI address (preview:gpt-6-luna-openai, last, right after NanoGPT's) in api- and runner-<LABEL>.env. Nothing else changes; no value is printed.
KC=PREVIEW_PROVIDER_TEST_CONFIG_JSON; KT=PROVIDER_DISCOVERY_TARGETS_JSON; OSOCK=/run/debateai-v3-preview/openai-budget-v1.sock; TS=$(date -u +%Y%m%dT%H%M%SZ)
[ ! -e "$ART/api-launch.json" ] || { echo "OPENAI_ENV_NOT_DONE: $ART/api-launch.json exists: SB10 made the launch plans already (nothing changed): ask"; exit 1; }
ROW=$( cd "$CAPI/dialectical-engine" && /usr/bin/env -i PATH=/usr/bin:/bin /opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node --import ./node_modules/tsx/dist/loader.mjs --input-type=module -e 'import { previewTargetJsonRow } from "./packages/providers/src/preview-models.ts"; console.log(JSON.stringify(previewTargetJsonRow("preview:gpt-6-luna-openai")));' ) || { echo "OPENAI_ENV_NOT_DONE: the new release's code did not print OpenAI's row for Luna"; exit 1; }
[ "$(jq -r '[.provider_ref, .model] | join(" ")' <<<"$ROW")" = "preview:gpt-6-luna-openai gpt-6-luna" ] || { echo "OPENAI_ENV_NOT_DONE: the row is not OpenAI's row for Luna"; exit 1; }
for SVC in api runner; do
  F=$E/$SVC-$LABEL.env; D=$S/$SVC-$LABEL.env.before-openai; [ ! -e "$D" ] || D=$D-$TS
  for K in $KC $KT; do [ "$(grep -c "^$K=" "$F")" = 1 ] || { echo "OPENAI_ENV_NOT_DONE: $K is not in $SVC-$LABEL.env exactly once"; exit 1; }; done
  [ ! -e "$D" ] || { echo "OPENAI_ENV_NOT_DONE: $D exists (run it again a second later)"; exit 1; }
  cp -p "$F" "$D" && cmp -s "$F" "$D" || { echo "OPENAI_ENV_NOT_DONE: the copy $D could not be made ($SVC-$LABEL.env did not change): ask"; exit 1; }
  MODE=$(stat -c '%a %U:%G' "$F") || { echo "OPENAI_ENV_NOT_DONE: the mode and owner of $SVC-$LABEL.env could not be read (it did not change): ask"; exit 1; }
  C=$(sed -n "s/^$KC=//p" "$F" | jq -ce --arg s "$OSOCK" 'if has("openai_budget_socket") then . else . + {openai_budget_socket: $s} end | select(.openai_budget_socket == $s)') || { echo "OPENAI_ENV_NOT_DONE: $SVC-$LABEL.env names another OpenAI socket: ask"; exit 1; }
  T=$(sed -n "s/^$KT=//p" "$F" | jq -ce --argjson row "$ROW" 'if any(.[]; .provider_ref == $row.provider_ref) then . else . + [$row] end | select(.[-1:] == [$row] and (.[-2:-1][0].provider_ref == "preview:gpt-6-luna-nanogpt"))') || { echo "OPENAI_ENV_NOT_DONE: $SVC-$LABEL.env holds OpenAI's row elsewhere than last, or NanoGPT's row is not right before it (BEDROCK_ENV first): ask"; exit 1; }
  cp -p "$F" "$F.openai" || { echo "OPENAI_ENV_NOT_DONE: the draft $F.openai could not be made ($SVC-$LABEL.env did not change): ask"; exit 1; }
  C="$C" T="$T" awk -v kc="$KC" -v kt="$KT" 'index($0, kc "=") == 1 { print kc "=" ENVIRON["C"]; next } index($0, kt "=") == 1 { print kt "=" ENVIRON["T"]; next } { print }' "$F" > "$F.openai" || { echo "OPENAI_ENV_NOT_DONE: the draft could not be written ($F.openai is only a draft; $SVC-$LABEL.env did not change): ask"; exit 1; }
  diff <(grep -v -e "^$KC=" -e "^$KT=" "$D") <(grep -v -e "^$KC=" -e "^$KT=" "$F.openai") > /dev/null || { echo "OPENAI_ENV_NOT_DONE: another line of $SVC-$LABEL.env would change ($F.openai is only a draft)"; exit 1; }
  # The two lines it changes, read back from the draft, are exactly the ones meant, and no line came or went.
  [ "$(sed -n "s/^$KC=//p" "$F.openai")" = "$C" ] && [ "$(sed -n "s/^$KT=//p" "$F.openai")" = "$T" ] && [ "$(grep -c '' "$F.openai")" = "$(grep -c '' "$D")" ] || { echo "OPENAI_ENV_NOT_DONE: the draft's two lines are not the ones meant ($F.openai is only a draft; $SVC-$LABEL.env did not change): ask"; exit 1; }
  [ "$(stat -c '%a %U:%G' "$F.openai")" = "$MODE" ] || { echo "OPENAI_ENV_NOT_DONE: the draft's mode or owner differs ($F.openai)"; exit 1; }
  mv "$F.openai" "$F" || { echo "OPENAI_ENV_NOT_DONE: the draft could not take the place of $SVC-$LABEL.env (it is as before; the draft is $F.openai): ask"; exit 1; }
  echo "$SVC-$LABEL.env: $(sed -n "s/^$KT=//p" "$F" | jq 'length') model addresses, OpenAI's row for Luna last, the OpenAI socket $(sed -n "s/^$KC=//p" "$F" | jq -r 'if .openai_budget_socket then "named" else "MISSING" end')"
done
[ "$(sed -n "s/^$KC=//p" "$E/api-$LABEL.env")" = "$(sed -n "s/^$KC=//p" "$E/runner-$LABEL.env")" ] && [ "$(sed -n "s/^$KT=//p" "$E/api-$LABEL.env" | jq -cS .)" = "$(sed -n "s/^$KT=//p" "$E/runner-$LABEL.env" | jq -cS .)" ] || { echo "OPENAI_ENV_NOT_DONE: the API's and the runner's two lines differ (the copies before: $S/*-$LABEL.env.before-openai)"; exit 1; }
echo OPENAI_ENV_DONE
```

What to expect: each of the two lines says `9 model addresses, OpenAI's row for Luna last, the OpenAI socket named`
(8 on a server whose files do not hold DeepSeek's -1017 row), then `OPENAI_ENV_DONE`. A second run changes nothing in
the files and keeps one more copy. Never put a kept copy back by hand.

**If OpenAI's probe fails.** When the probe (README-openai.md, install step 8) cannot pass on the upload day, the upload
goes on without Luna, and Luna comes later, with a settings version of its own once the probe passes:
1. **OPENAI_OFF** (the owner, as root): it stops the OpenAI gate, stops and disables its two watchers, and moves its boot
   drop-in `debateai-preview.target.d/50-openai-gate.conf` and its key file `api-key.txt` into the archive folder
   `/root/preview-archive/openai-off` (moved, never deleted; the key command has no way to take a key out). Then, at
   platform.openai.com, the owner deletes the key (README-openai.md, "A new key", says where). With its drop-in out and no
   settings version seating `gpt-6-luna`, the release check, a settings activation and the switch leave the OpenAI gate
   out ("A gate with a switch of its own", in the Amazon section), and GATES4, GATEREADY and GATELIVE do too. A rollback
   still asks every gate to be `active`: before one, run the OpenAI gate's `activate` (with no key it cannot spend).
2. **LINEUPOPENAI with `WITHOUT_LUNA='yes'`**: `$ART/line-up.json` is the active line-up with NanoGPT's Luna taken out of
   both lists and the thinking table, and no Luna seated. The step checks it with this release's rules: each list keeps
   two makers (`previewRostersHonourMakerRule`, read by `parsePreviewLineUp`) and two models or more. SB3 and the
   practice take that file, as above.
3. **Skip OPENAIROW and OPENAI_ENV**: without Luna, the practice's copy and the new release's files need no OpenAI address
   (it is an address added later, which a list may lack). GATEREADY asks for OpenAI's two lines only while its boot
   drop-in is in place.
4. **Later, for Luna**: the gate's "Switch it on" again (its drop-in, its watchers, a new key, the probe), then a new
   settings version seating `gpt-6-luna` (SV1 to SV5); its files then need Luna's OpenAI address and socket, which come
   with the next upload's OPENAI_ENV.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# OPENAI_OFF: when OpenAI's probe cannot pass: the OpenAI gate stopped, its two watchers stopped and disabled, its boot drop-in and its key file moved into the archive folder, systemd's view read again. Its service, folders and GO stay. Safe to run twice; prints no amount and no key.
A=/root/preview-archive/openai-off; UD=/etc/systemd/system
G=/opt/debateai-v3-preview/operator/openai-budget-v1; P=/var/lib/debateai-v3-preview/provider-openai-authority-v1
[ ! -L "$A" ] || { echo "OPENAI_OFF_NOT_DONE: $A is a link: ask"; exit 1; }
install -d -o root -g root -m 0700 "$A" || { echo "OPENAI_OFF_NOT_DONE: the archive folder $A could not be made"; exit 1; }
OUT=$(/usr/bin/python3 -I "$G/preview_budget_authority.py" stop --private "$P" 2>&1 | tail -n 1) || { echo "the gate's stop: $(printf '%s' "$OUT" | cut -c1-200)"; echo "OPENAI_OFF_NOT_DONE: the gate's stop was refused (above); nothing else changed: ask"; exit 1; }
case "$OUT" in *'"refused"'*) echo "the gate's stop: $(printf '%s' "$OUT" | cut -c1-200)"; echo "OPENAI_OFF_NOT_DONE: the gate's stop was refused (above); nothing else changed: ask"; exit 1;; esac
echo "the gate's stop: $(printf '%s' "$OUT" | jq -r '"state \(.state // "unread")"' 2>/dev/null || echo answered)"
for T in debateai-preview-openai-halt-watch.timer debateai-preview-openai-addresses.timer; do
  systemctl disable --now "$T" || { echo "OPENAI_OFF_NOT_DONE: $T could not be disabled and stopped: ask"; exit 1; }
done
N=debateai-preview.target.d/50-openai-gate.conf
if [ -e "$UD/$N" ] || [ -L "$UD/$N" ]; then
  [ ! -e "$A/${N##*/}" ] || { echo "OPENAI_OFF_NOT_DONE: $A/${N##*/} is already in the archive while $UD/$N is back: ask"; exit 1; }
  mv "$UD/$N" "$A/" || { echo "OPENAI_OFF_NOT_DONE: $UD/$N could not be moved: ask"; exit 1; }
  echo "moved into the archive: $N"
else echo "the boot drop-in is not in place (moved before)"; fi
if [ -e "$P/api-key.txt" ]; then
  [ ! -e "$A/api-key.txt" ] || { echo "OPENAI_OFF_NOT_DONE: $A/api-key.txt is already in the archive while a key file is back in the gate's folder: ask"; exit 1; }
  mv "$P/api-key.txt" "$A/api-key.txt" || { echo "OPENAI_OFF_NOT_DONE: the key file could not be moved: ask"; exit 1; }
  echo "moved into the archive: the gate's key file"
else echo "the gate's folder holds no key file"; fi
systemctl daemon-reload || { echo "OPENAI_OFF_NOT_DONE: systemctl daemon-reload failed: ask"; exit 1; }
W=$(systemctl show -p Wants --value debateai-preview.target 2>/dev/null | tr ' ' '\n' | grep -c '^debateai-preview-openai-' || true)
ST=$( { /usr/bin/python3 -I "$G/preview_budget_authority.py" status --private "$P" 2>/dev/null || true; } | jq -r '.state // "unread"' 2>/dev/null || echo unread)
echo "the boot target still wants OpenAI units: $W; the gate's state: $ST; a key file in the gate's folder: $([ -e "$P/api-key.txt" ] && echo yes || echo no)"
[ "$W" = 0 ] && [ "$ST" = halted ] && [ ! -e "$P/api-key.txt" ] || { echo "OPENAI_OFF_NOT_DONE: the boot still wants an OpenAI unit, the gate is not halted, or a key file is still there (above): ask"; exit 1; }
echo OPENAI_OFF_DONE
```

What to expect: `the gate's stop: state halted`, the two `moved into the archive` lines, `the boot target still wants
OpenAI units: 0; the gate's state: halted; a key file in the gate's folder: no`, then `OPENAI_OFF_DONE`.

**When GATEREADY names `openai`.** GATEREADY runs inside the window from SB3 to the switch, where a gate is never
installed, redeployed, restarted or activated. So:
- a line about `api-<LABEL>.env` or `runner-<LABEL>.env` (OpenAI's address or socket): run OPENAI_ENV, then GATEREADY
  again;
- `MISSING (openai): the OpenAI gate's service is not running` after a reboot (`systemctl show -p Result,NRestarts
  debateai-preview-openai-budget` shows `success` and `0`): run `systemctl start debateai-preview-openai-budget`, then
  GATEREADY again;
- anything else about the OpenAI gate (its code, its state, its window): no yes and no downtime; stop and ask.

**The way back.** The OpenAI gate can stay, `active` or stopped (its own `stop`). An older release's files never name
its socket or its row, so it is simply not asked. After piece 1 the gates keep this release's code, so the release
before's settings activations are refused until the next upload of this code (`SETTINGS_GATE_HELPER_DIFFERS`), as after
any piece 1. A way back seats NanoGPT's Luna again (the old release's settings version): do not run NANOGPT_OFF then, or
run that gate's `activate` again.

### Taking the NanoGPT gate out of use

After the upload that brings the OpenAI gate. The owner runs this, once, right after the switch and the owner's test
debate: that upload is drained, so no debate runs across the switch, and no settings version the switch leaves in force
seats NanoGPT's Luna. Work of an older version taken up later goes on without her: a debate continued later is claimed
again, and at every claim the runner asks each of its AIs first, finds her gate halted (`AUTHORITY_HALTED`, read as the gate
being unavailable) and drops her seat or gives it to its runner-up (`CLAIM_PANEL_REVISED`, `apps/runner/src/index.ts`);
during a run a halted gate makes every AI behind it sit out (`apps/runner/src/run-sit-out.ts`); and a story tried again
later asks the run's own AIs and the backups of other makers (`apps/runner/src/late-work.ts`). A halted gate refuses
before anything is set aside, so none of that costs anything. Never inside an upload.

1. **The gate's brake and its boot switch: NANOGPT_OFF** (as root, a detached run is not needed). It stops the NanoGPT
   gate (its `stop`: the emergency off, level 1), stops and disables its two watchers (otherwise its halt watcher would
   e-mail about the stop every day), moves its boot drop-in `debateai-preview.target.d/50-nanogpt-gate.conf` into the
   archive folder `/root/preview-archive/nanogpt-off` (moved, never deleted), and makes systemd read its files again.
   The gate's service, its folders, its GO and its key file stay as they are.
2. **Later, at NanoGPT (the owner, in a browser):** delete the API key in the NanoGPT account, so that the copy on the
   server is worth nothing. Leave the account's credit as it is, or ask NanoGPT what happens to it.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# NANOGPT_OFF: the NanoGPT gate stopped (its emergency off), its two watchers stopped and disabled, its boot drop-in moved into the archive folder, systemd's view read again. Its service, folders, GO and key file stay. Safe to run twice; prints no amount and no key.
A=/root/preview-archive/nanogpt-off; UD=/etc/systemd/system
G=/opt/debateai-v3-preview/operator/nanogpt-budget-v1; P=/var/lib/debateai-v3-preview/provider-nanogpt-authority-v1
[ ! -L "$A" ] || { echo "NANOGPT_OFF_NOT_DONE: $A is a link: ask"; exit 1; }
install -d -o root -g root -m 0700 "$A" || { echo "NANOGPT_OFF_NOT_DONE: the archive folder $A could not be made"; exit 1; }
OUT=$(/usr/bin/python3 -I "$G/preview_budget_authority.py" stop --private "$P" 2>&1 | tail -n 1) || { echo "the gate's stop: $(printf '%s' "$OUT" | cut -c1-200)"; echo "NANOGPT_OFF_NOT_DONE: the gate's stop was refused (above); nothing else changed: ask"; exit 1; }
case "$OUT" in *'"refused"'*) echo "the gate's stop: $(printf '%s' "$OUT" | cut -c1-200)"; echo "NANOGPT_OFF_NOT_DONE: the gate's stop was refused (above); nothing else changed: ask"; exit 1;; esac
echo "the gate's stop: $(printf '%s' "$OUT" | jq -r '"state \(.state // "unread")"' 2>/dev/null || echo answered)"
for T in debateai-preview-nanogpt-halt-watch.timer debateai-preview-nanogpt-addresses.timer; do
  systemctl disable --now "$T" || { echo "NANOGPT_OFF_NOT_DONE: $T could not be disabled and stopped: ask"; exit 1; }
done
N=debateai-preview.target.d/50-nanogpt-gate.conf
if [ -e "$UD/$N" ] || [ -L "$UD/$N" ]; then
  [ ! -e "$A/${N##*/}" ] || { echo "NANOGPT_OFF_NOT_DONE: $A/${N##*/} is already in the archive while $UD/$N is back: ask"; exit 1; }
  mv "$UD/$N" "$A/" || { echo "NANOGPT_OFF_NOT_DONE: $UD/$N could not be moved: ask"; exit 1; }
  echo "moved into the archive: $N"
else echo "the boot drop-in is not in place (moved before)"; fi
systemctl daemon-reload || { echo "NANOGPT_OFF_NOT_DONE: systemctl daemon-reload failed: ask"; exit 1; }
W=$(systemctl show -p Wants --value debateai-preview.target 2>/dev/null | tr ' ' '\n' | grep -c '^debateai-preview-nanogpt-' || true)
ST=$( { /usr/bin/python3 -I "$G/preview_budget_authority.py" status --private "$P" 2>/dev/null || true; } | jq -r '.state // "unread"' 2>/dev/null || echo unread)
echo "the boot target still wants NanoGPT units: $W; the gate's state: $ST"
[ "$W" = 0 ] && [ "$ST" = halted ] || { echo "NANOGPT_OFF_NOT_DONE: the boot still wants a NanoGPT unit, or the gate is not halted (above): ask"; exit 1; }
echo NANOGPT_OFF_DONE
```

What to expect: `the gate's stop: state halted`, `moved into the archive: …50-nanogpt-gate.conf`, `the boot target still
wants NanoGPT units: 0; the gate's state: halted`, then `NANOGPT_OFF_DONE`. To undo it: move the file back from the
archive folder, `systemctl daemon-reload`, enable and start the two timers, then the gate's `activate`
(README-nanogpt.md, "Re-open after a halt").

**What the stop means for the tools.** From NANOGPT_OFF on, the NanoGPT gate's boot drop-in is out and no settings
version in force seats its model, so the tools leave it out ("A gate with a switch of its own", in the Amazon section):
the release check (`skipped by its own switch (boot drop-in out): nanogpt: halted; version <v> seats none of their AIs`),
a settings activation and the next upload's switch; GATES4, GATEREADY, GATELIVE and `gatesok` (PWOFF1, OPENCHECK) too.
A rollback still asks every gate to be `active`: before one, run the NanoGPT gate's `activate` (no version seats it, so it
takes no call). A settings version that seats NanoGPT's Luna again is refused
(`SETTINGS_GATE_UNANSWERED:nanogpt`, and this release's line-up rules refuse it anyway). Its address and socket stay in the
release's files: the register still lists its reference.

## A newer build of a seated model: the upload that brings it (DeepSeek's -1017)

**In plain words.** DeepInfra serves DeepSeek-V4.1-Flash in a newer build, `deepseek-ai/DeepSeek-V4.1-Flash-1017`: the
same maker, the same list prices, the same thinking menu. From this release on the app seats only the newer build. The
older row is marked replaced: no new settings version may seat it (`PREVIEW_LINE_UP_POLICY_INVALID:<list>:replaced` at
SB3 or SV1, `answer-seat-replaced` for a seat, `SETTINGS_GATE_REPLACED` at a check), while a debate admitted on a
version that seats it still finishes. The checker that plans call `deepseek` (`--checker deepseek`) is now the newer
build (`preview:deepseek-v4-1-flash-1017`), and DeepSeek reads web pages only as the newer build. The website's build
list (`all-models`) names the newer build too.

So the upload that first carries this code moves DeepSeek in five places, and none of them happens by itself: the
DeepInfra gate (it must switch the newer build on), the practice's copy of the settings, the line-up SB3 publishes, the
new release's api and runner files (the newer build's model address), and the new release's ui file (the build list).
A version that seats the newer build without its address in the files is refused by the check
(`SETTINGS_NEEDS_ENV_CHANGE:TARGET:deepseek-ai/DeepSeek-V4.1-Flash-1017`), so the switch could not activate it. A
website whose ui file names the old build list does not start (`PREVIEW_UI_STARTUP_REFUSED`).

In the order the upload meets them:

| When | What | Its check |
|---|---|---|
| after A7, before SB2 | every installed gate on this release's gate code ("Every gate on this release's gate code", below) | each gate's `activate`, then GATES4 |
| right after that, before SB2 | the newer build switched on at the DeepInfra gate: its probe, then DS1017_GO | the probe's fields; DS1017_GO; the gate's start check |
| before SB2, on the server | LINEUP1017: the active line-up with the newer build in place of the older one, as `$ART/line-up.json` | LINEUP1017 |
| before SB2, on the Mac | DS1017ROW: the newer build's address in the practice's `settings.env`; then the practice with `--line-up` | DS1017ROW; the practice's verdict |
| SB1b | the website's build list differs from the old release's ui file: recorded, not a stop | SB1b |
| SB3 | `LINEUP="$ART/line-up.json"` | SB3; the owner reads the delta |
| right after SB5 (on the drained path, DR1) | DS1017_ENV: the address in the new release's api and runner files; UILIST: the build list in its ui file | DS1017_ENV, UILIST |
| right before the owner's yes | GATEREADY prints `9 model addresses` and `accepted 9` | GATEREADY |
| after SB14, on the owner's yes | the older build out of the DeepInfra GO, once no open debate can call it | the gate's start check |

None of it runs from SB3 to the switch except DS1017_ENV and UILIST, which change only the new release's own files.

**Every gate on this release's gate code.** Each gate's GO binds the hashes of the two gate files
(`packages/providers/ops/preview_budget_authority.py` and `preview_budget_helper.py`). When A2 lists a changed gate file
(its line "gate and lifecycle files changed (A10)"), every installed gate takes the new files before the practice: the
practice, the release check, a settings activation and the switch ask the gates with this release's code
(`SETTINGS_GATE_HELPER_DIFFERS:<gate>` otherwise), and the newer build is a row of the new helper only. This is
`deploy/preview-gate/v3/README.md`, "Redeploy (2026-10-12)", steps 1 to 6, once for each gate, at a quiet hour (each
gate's `status` shows `in_flight` 0), with the owner's yes. Read GATESBEFORE first (the three older gates), and the
NanoGPT and OpenAI gates' `status` (the OpenAI gate's once it is installed).

| Gate | `G` | `GO` | `P` | service | install step 1 of |
|---|---|---|---|---|---|
| DeepInfra | `/opt/debateai-v3-preview/operator/deepinfra-budget-v3` | `/etc/debateai-v3-preview/provider-deepinfra-go-v3.json` | `/var/lib/debateai-v3-preview/provider-deepinfra-authority-v3` | `debateai-preview-provider-budget.service` | `README.md` |
| Anthropic | `/opt/debateai-v3-preview/operator/anthropic-budget-v1` | `/etc/debateai-v3-preview/provider-anthropic-go-v1.json` | `/var/lib/debateai-v3-preview/provider-anthropic-authority-v1` | `debateai-preview-anthropic-budget.service` | `README-anthropic.md` |
| Perplexity | `/opt/debateai-v3-preview/operator/perplexity-budget-v1` | `/etc/debateai-v3-preview/provider-perplexity-go-v1.json` | `/var/lib/debateai-v3-preview/provider-perplexity-authority-v1` | `debateai-preview-perplexity-budget.service` | `README-perplexity.md` |
| NanoGPT | `/opt/debateai-v3-preview/operator/nanogpt-budget-v1` | `/etc/debateai-v3-preview/provider-nanogpt-go-v1.json` | `/var/lib/debateai-v3-preview/provider-nanogpt-authority-v1` | `debateai-preview-nanogpt-budget.service` | `README-nanogpt.md` |
| OpenAI | `/opt/debateai-v3-preview/operator/openai-budget-v1` | `/etc/debateai-v3-preview/provider-openai-go-v1.json` | `/var/lib/debateai-v3-preview/provider-openai-authority-v1` | `debateai-preview-openai-budget.service` | `README-openai.md` |

Step 3's `R` is this upload's release folder (`. /root/preview-archive/rNN-names.sh; R=$CAPI/dialectical-engine`), and
its `R ok` line must print. Step 4 changes only the GO's two hashes (`ONLY_HASHES_CHANGED`): the Anthropic gate keeps
its calls at once, and no limit changes. Step 6's `activate` must show `"provider": "<this gate>"`, `"state":
"active"` and `"window_open": true`. A NanoGPT gate with no key is redeployed the same way; its `activate` opens its
window for another 31 days, and so is an OpenAI gate. Re-install the units (README-nanogpt.md, install step 3a;
README-openai.md, install step 3a, which also re-installs the NanoGPT gate's two units) only when A2 also lists
a changed unit file of an installed gate under `deploy/preview-gate/v3/systemd` (the removed Amazon gate's files are none). Then GATES4 ("The Amazon Bedrock gate: removed, and the
steps every upload keeps") must print five lines `gate code this release; state active` and `GATES4_DONE`. From the first redeploy
until the switch, the running release's own settings activations are refused (`SETTINGS_GATE_HELPER_DIFFERS`): nobody
activates settings in that time. The running release keeps serving on the new code: the change only adds a row.

**The newer build at the DeepInfra gate.** First its probe: `deploy/preview-gate/v3/README.md`, "Switching on DeepSeek,
MiMo and Qwen", step 1, whose command already names `--model deepseek-ai/DeepSeek-V4.1-Flash-1017`; every field must
show its "Good" value. Then DS1017_GO writes the GO again with the newer build added to `enabled_models`, right after
the older one, and nothing else changed (never install step 4's `jq -n`, which writes a first-install GO), then `stop`
and `activate`. The older build stays switched on for the debates admitted on a version that seats it. Then that
section's start check, the last command of its step 2 (`deepinfra_models.py check`), must print `"status": "ok"`.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# DS1017_GO: the DeepInfra gate's GO with DeepSeek's newer build added to enabled_models, right after the older one, nothing else changed; then stop and activate. Prints no figure.
GO=/etc/debateai-v3-preview/provider-deepinfra-go-v3.json; NEWM=deepseek-ai/DeepSeek-V4.1-Flash-1017; OLDM=deepseek-ai/DeepSeek-V4.1-Flash
NH=$(sha256sum "$CAPI/dialectical-engine/packages/providers/ops/preview_budget_helper.py" | cut -d' ' -f1)
[ "$(jq -r '.helper_sha256 // empty' "$GO")" = "$NH" ] || { echo "DS1017_GO_NOT_DONE: the DeepInfra gate does not run this release's gate code yet (\"Every gate on this release's gate code\" first; nothing changed)"; exit 1; }
if jq -e --arg m "$NEWM" '.enabled_models | index($m) != null' "$GO" > /dev/null; then
  echo "the GO switches the newer build on already (nothing written)"
else
  B=$S/provider-deepinfra-go-v3.before-ds1017.json; N=$S/provider-deepinfra-go-v3.ds1017.json
  [ ! -e "$B" ] && [ ! -e "$N" ] || { echo "DS1017_GO_NOT_DONE: $B or $N exists (look first; nothing changed)"; exit 1; }
  cp -p "$GO" "$B"
  jq --arg m "$NEWM" --arg o "$OLDM" '.enabled_models |= (index($o) as $i | if $i == null then . + [$m] else .[0:$i + 1] + [$m] + .[$i + 1:] end)' "$B" > "$N"
  [ "$(jq -cS 'del(.enabled_models)' "$B")" = "$(jq -cS 'del(.enabled_models)' "$N")" ] && [ "$(jq -c --arg m "$NEWM" '.enabled_models - [$m]' "$N")" = "$(jq -c '.enabled_models' "$B")" ] || { echo "DS1017_GO_NOT_DONE: the new GO would change more than the one model (nothing changed; the draft is $N): ask"; exit 1; }
  cp -p "$GO" "$GO.new" && cat "$N" > "$GO.new" && mv "$GO.new" "$GO"
  cmp -s "$N" "$GO" || { echo "DS1017_GO_NOT_DONE: the new GO is not in place: compare $GO with $B; ask"; exit 1; }
fi
/usr/bin/python3 -I "$GD/preview_budget_authority.py" stop --private "$PD" > /dev/null || { echo "DS1017_GO_NOT_DONE: the gate's stop refused: ask"; exit 1; }
A=$(/usr/bin/python3 -I "$GD/preview_budget_authority.py" activate --private "$PD" --go "$GO") || { echo "DS1017_GO_NOT_DONE: activate refused (the gate is stopped: read its status, then ask)"; exit 1; }
[ "$(jq -r '"\(.state) \(.window_open)"' <<<"$A")" = 'active true' ] || { echo "DS1017_GO_NOT_DONE: the gate is not active with its window open after activate (the gate is stopped: read its status, then ask)"; exit 1; }
echo "deepinfra gate: active, window open; switched-on models $(jq -r '.enabled_models | join(", ")' "$GO")"
echo DS1017_GO_DONE
```

To go back before SB3: put `$S/provider-deepinfra-go-v3.before-ds1017.json` back the same way (a copy of the live GO,
its content replaced, moved into place), then `stop` and `activate`.

**The line-up SB3 publishes (LINEUP1017).** SB3 carries the active version's line-up into the new version and checks it
again, so a line-up that seats the older build stops SB3 with `PREVIEW_LINE_UP_POLICY_INVALID:<list>:replaced`. LINEUP1017
reads the active version's line-up row (as "A new line-up file from the active one" does) and writes it, with the newer
build in place of the older one in both lists and in the thinking table, as `$ART/line-up.json`: SB3's `LINEUP`. It
only reads the database. When the active line-up does not seat the older build, it writes nothing and says to leave
`LINEUP` empty.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# LINEUP1017: the active settings version's line-up with DeepSeek's newer build in place of the older one (both lists and the thinking table), as $ART/line-up.json (root 0644) for SB3's LINEUP. Nothing live changes.
OLDM=deepseek-ai/DeepSeek-V4.1-Flash; NEWM=deepseek-ai/DeepSeek-V4.1-Flash-1017
[ -d "$ART" ] && [ -s "$S/active-before" ] || { echo "LINEUP1017_NOT_DONE: SB1 and A2 first"; exit 1; }
[ ! -e "$ART/line-up.json" ] || { echo "LINEUP1017_NOT_DONE: $ART/line-up.json exists (look first)"; exit 1; }
AV=$(cat "$S/active-before")
ROW=$(psqlq "SELECT jsonb_build_object('lineUp', value_json - 'kind') FROM register.register_row WHERE register_version = $AV AND row_key = 'previewLineUpPolicy'") || { echo "LINEUP1017_NOT_DONE: the database is unreadable"; exit 1; }
[ -n "$ROW" ] || { echo "LINEUP1017_NOT_DONE: the active version $AV has no line-up row: ask"; exit 1; }
NEW=$(jq -c --arg o "$OLDM" --arg n "$NEWM" 'def swap: map(if . == $o then $n else . end); .lineUp.free_model_ids |= swap | .lineUp.premium_model_ids |= swap | .lineUp.thinking_levels |= (if . == null then null else with_entries(if .key == $o then .key = $n else . end) end)' <<<"$ROW") || { echo "LINEUP1017_NOT_DONE: the line-up row does not read: ask"; exit 1; }
jq -e --arg o "$OLDM" '[.lineUp.free_model_ids[], .lineUp.premium_model_ids[], ((.lineUp.thinking_levels // {}) | keys[])] | index($o) == null' <<<"$NEW" > /dev/null || { echo "LINEUP1017_NOT_DONE: the older build is still named: ask"; exit 1; }
if [ "$(jq -cS . <<<"$NEW")" = "$(jq -cS . <<<"$ROW")" ]; then
  echo "the active line-up does not seat the older build: leave SB3's LINEUP empty (nothing written)"
else
  ( umask 022; printf '%s\n' "$NEW" > "$ART/line-up.json" )
  echo "line-up file: $ART/line-up.json (SB3's LINEUP)"
fi
jq -r '.lineUp | "free: \(.free_model_ids | join(", "))\npremium: \(.premium_model_ids | join(", "))\nthinking table: \(if .thinking_levels == null then "none" else (.thinking_levels | keys | join(", ")) end)"' <<<"$NEW"
echo LINEUP1017_DONE
```

The answer seats: SB3 reads them from the active version's publish plan (`CP`). A checker chosen as `deepseek`
(`checkerChoice`) becomes the newer build by itself. Seats named one by one (`answerSeats`) that name
`preview:deepseek-v4-1-flash` stop SB3 with `answer-seat-replaced`: then ask, before SB3.

**SB8 and SB10 over versions that seat the older build.** The old release's verify plan (SB8's `--from`) is based on
the version below its site version, and the new release's verify plan (SB10, and every start after it) on the version
active at SB3; on this upload both seat the older build. Neither plan carries a line-up or a checker choice, and neither
operation makes a settings version, so the native operator composes nothing for them: `apply-and-plan` applies the
migrations and prints `preview-auth-dev-native-applied-v1`, `verify` proves the published version and the database. Only
`plan` and `publish` compose, and they keep refusing the older build. The first build of this code composed for every
operation: its SB8 applied the migrations and then stopped, and its first proof stopped, both with
`PREVIEW_NATIVE_OPERATION_REFUSED` (the carried line-up's `PREVIEW_LINE_UP_POLICY_INVALID:free_model_ids:replaced`, which
that build did not print). Such a release can never start; the upload goes on with a build that has this rule.

**The practice (DS1017ROW, on the Mac).** S-2's copy of the settings lists the server's addresses, without the newer
build. Run DS1017ROW the way LUNAROW runs (save it as `~/ds1017-row.sh`; run `bash ~/ds1017-row.sh <the full path of
the dialectical-engine folder> "$P/settings.env"` in S-6's second terminal, after S-5's `scp` and after LUNAROW), copy
`$ART/line-up.json` down beside it as `$P/line-up.json` (it holds no figure), and give `--line-up "$P/line-up.json"` to
`formats` and to the debate, in place of the export's line-up. The changed rows the practice prints then match SB3's.

```bash
#!/usr/bin/env bash
# DS1017ROW: DeepSeek's newer build's model address, printed by this commit's own code, added right after the older build's row in the practice's copy of settings.env on the Mac. Nothing on the server changes; no value is printed.
set -euo pipefail
REPO=$(cd "${1:?usage: bash ds1017-row.sh <the dialectical-engine folder> <the settings.env of the practice>}" && pwd)
F=${2:?usage: bash ds1017-row.sh <the dialectical-engine folder> <the settings.env of the practice>}
KC=PREVIEW_PROVIDER_TEST_CONFIG_JSON; KT=PROVIDER_DISCOVERY_TARGETS_JSON
nd() { echo "DS1017ROW_NOT_DONE: $1"; exit 1; }
[ -f "$F" ] || nd "$F is not a file (S-5 copies settings.env into the folder P)"
[ "$(grep -c "^$KT=" "$F" || true)" = 1 ] || nd "$KT is not in $F exactly once: ask"
ROW=$(zsh -lic "cd '$REPO' && node --import ./node_modules/tsx/dist/loader.mjs --input-type=module -e 'import { previewTargetJsonRow } from \"./packages/providers/src/preview-models.ts\"; console.log(JSON.stringify(previewTargetJsonRow(\"preview:deepseek-v4-1-flash-1017\")));'" | tail -n 1) || nd "this commit's code did not print the newer build's row (are the packages installed?)"
[ "$(jq -r '[.provider_ref, .model] | join(" ")' <<<"$ROW" 2>/dev/null || true)" = "preview:deepseek-v4-1-flash-1017 deepseek-ai/DeepSeek-V4.1-Flash-1017" ] || nd "the row the code printed is not the newer build's: ask"
T=$(sed -n "s/^$KT=//p" "$F" | jq -ce --argjson row "$ROW" 'if any(.[]; .provider_ref == $row.provider_ref) then . else ([.[].provider_ref] | index("preview:deepseek-v4-1-flash")) as $i | if $i == null then . else .[0:$i + 1] + [$row] + .[$i + 1:] end end | select(([.[].provider_ref] | index($row.provider_ref)) as $j | $j != null and $j > 0 and .[$j - 1].provider_ref == "preview:deepseek-v4-1-flash")') || nd "$F holds no row for the older build, or the newer build's row is not right after it: ask"
[ -e "$F.before-ds1017" ] || cp -p "$F" "$F.before-ds1017"
cp -p "$F" "$F.ds1017"
T="$T" awk -v kt="$KT" 'index($0, kt "=") == 1 { print kt "=" ENVIRON["T"]; next } { print }' "$F" > "$F.ds1017"
# The configuration line is left out of the comparison too: OPENAIROW, run after this block, adds the OpenAI socket there.
diff <(grep -v -e "^$KC=" -e "^$KT=" "$F.before-ds1017") <(grep -v -e "^$KC=" -e "^$KT=" "$F.ds1017") > /dev/null || nd "another line of $F would change ($F.ds1017 is only a draft): ask"
mv "$F.ds1017" "$F"
echo "settings.env: $(sed -n "s/^$KT=//p" "$F" | jq 'length') model addresses, the newer build's right after the older one"
echo DS1017ROW_DONE
```

**The new release's files (DS1017_ENV, UILIST), right after SB5.** DS1017_ENV adds the newer build's model address,
printed by the new release's own code, to `api-$LABEL.env` and `runner-$LABEL.env`, right after the older build's row
(NanoGPT's row for Luna stays last, as BEDROCK_ENV keeps it). The older build's address stays: the old release's debates
still call it. The old release's files do not change. Each run keeps a copy of each file first and checks that only
that line differs.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# DS1017_ENV: DeepSeek's newer build's model address (preview:deepseek-v4-1-flash-1017) in api- and runner-<LABEL>.env, right after the older build's row. Nothing else changes; no value is printed.
KT=PROVIDER_DISCOVERY_TARGETS_JSON; TS=$(date -u +%Y%m%dT%H%M%SZ)
[ ! -e "$ART/api-launch.json" ] || { echo "DS1017_ENV_NOT_DONE: $ART/api-launch.json exists: SB10 made the launch plans already (nothing changed): ask"; exit 1; }
ROW=$( cd "$CAPI/dialectical-engine" && /usr/bin/env -i PATH=/usr/bin:/bin /opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node --import ./node_modules/tsx/dist/loader.mjs --input-type=module -e 'import { previewTargetJsonRow } from "./packages/providers/src/preview-models.ts"; console.log(JSON.stringify(previewTargetJsonRow("preview:deepseek-v4-1-flash-1017")));' ) || { echo "DS1017_ENV_NOT_DONE: the release's code did not print the newer build's row"; exit 1; }
[ "$(jq -r '[.provider_ref, .model] | join(" ")' <<<"$ROW")" = "preview:deepseek-v4-1-flash-1017 deepseek-ai/DeepSeek-V4.1-Flash-1017" ] || { echo "DS1017_ENV_NOT_DONE: the row is not the newer build's"; exit 1; }
for SVC in api runner; do
  F=$E/$SVC-$LABEL.env; D=$S/$SVC-$LABEL.env.before-ds1017; [ ! -e "$D" ] || D=$D-$TS
  [ "$(grep -c "^$KT=" "$F")" = 1 ] || { echo "DS1017_ENV_NOT_DONE: $KT is not in $SVC-$LABEL.env exactly once"; exit 1; }
  [ ! -e "$D" ] || { echo "DS1017_ENV_NOT_DONE: $D exists (run it again a second later)"; exit 1; }
  cp -p "$F" "$D"
  MODE=$(stat -c '%a %U:%G' "$F")
  T=$(sed -n "s/^$KT=//p" "$F" | jq -ce --argjson row "$ROW" 'if any(.[]; .provider_ref == $row.provider_ref) then . else ([.[].provider_ref] | index("preview:deepseek-v4-1-flash")) as $i | if $i == null then . else .[0:$i + 1] + [$row] + .[$i + 1:] end end | select(([.[].provider_ref] | index($row.provider_ref)) as $j | $j != null and $j > 0 and .[$j - 1].provider_ref == "preview:deepseek-v4-1-flash")') || { echo "DS1017_ENV_NOT_DONE: $SVC-$LABEL.env holds no row for the older build, or the newer build's row is not right after it: ask"; exit 1; }
  cp -p "$F" "$F.ds1017"
  T="$T" awk -v kt="$KT" 'index($0, kt "=") == 1 { print kt "=" ENVIRON["T"]; next } { print }' "$F" > "$F.ds1017"
  diff <(grep -v "^$KT=" "$D") <(grep -v "^$KT=" "$F.ds1017") > /dev/null || { echo "DS1017_ENV_NOT_DONE: another line of $SVC-$LABEL.env would change ($F.ds1017 is only a draft)"; exit 1; }
  [ "$(stat -c '%a %U:%G' "$F.ds1017")" = "$MODE" ] || { echo "DS1017_ENV_NOT_DONE: the draft's mode or owner differs ($F.ds1017)"; exit 1; }
  mv "$F.ds1017" "$F"
  echo "$SVC-$LABEL.env: $(sed -n "s/^$KT=//p" "$F" | jq 'length') model addresses, the newer build's right after the older one"
done
[ "$(sed -n "s/^$KT=//p" "$E/api-$LABEL.env" | jq -cS .)" = "$(sed -n "s/^$KT=//p" "$E/runner-$LABEL.env" | jq -cS .)" ] || { echo "DS1017_ENV_NOT_DONE: the API's and the runner's addresses differ (the copies before: $S/*-$LABEL.env.before-ds1017)"; exit 1; }
echo DS1017_ENV_DONE
```

What to expect: each of the two lines says `9 model addresses, the newer build's right after the older one`, then
`DS1017_ENV_DONE`. A second run changes nothing in the files and keeps one more copy. Never put a kept copy back by
hand: a copy taken before a later step's line would take that line out again.

UILIST writes the website's build list (the value SB1b's `build-env` printed for `NEXT_PUBLIC_PREVIEW_FREE_MODEL_IDS_JSON`)
into `ui-$LABEL.env`, which SB5 copied with the old release's list. Run it whenever SB1b printed that the list
differs (SB1b then left `$S/ui-model-list-changed`); it changes that one line and nothing else, and checks the result by
the same hash SB1b compares. It runs before SB10, whose launch plans start the website from this file.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# UILIST: the website's build list (NEXT_PUBLIC_PREVIEW_FREE_MODEL_IDS_JSON) in the new release's own ui file, as SB1b's build-env printed it. Only that line changes.
K=NEXT_PUBLIC_PREVIEW_FREE_MODEL_IDS_JSON; U=$E/ui-$LABEL.env; BE=$S/build-env-all-models.json
[ -s "$BE" ] || { echo "UILIST_NOT_DONE: $BE is missing (SB1b first)"; exit 1; }
[ -f "$U" ] && [ "$(stat -c '%a %U' "$U")" = "640 root" ] || { echo "UILIST_NOT_DONE: $U is not root's 0640 file (SB5 first)"; exit 1; }
[ ! -e "$ART/ui-launch.json" ] || { echo "UILIST_NOT_DONE: $ART/ui-launch.json exists: SB10 made the launch plans already (nothing changed): ask"; exit 1; }
[ "$(grep -c "^$K=" "$U")" = 1 ] || { echo "UILIST_NOT_DONE: $K is not in $U exactly once: ask"; exit 1; }
V=$(jq -r --arg k "$K" '.values[$k].value' "$BE"); H=$(jq -r --arg k "$K" '.values[$k].sha256' "$BE")
[ "$(printf '%s' "$V" | sha256sum | cut -d' ' -f1)" = "$H" ] || { echo "UILIST_NOT_DONE: $BE does not read (its list and its hash disagree): ask"; exit 1; }
if [ "$(sed -n "s/^$K=//p" "$U")" = "$V" ]; then
  echo "ui-$LABEL.env: the build list is this release's already (nothing written)"
else
  [ ! -e "$S/ui-$LABEL.env.before-list" ] || { echo "UILIST_NOT_DONE: $S/ui-$LABEL.env.before-list exists: UILIST ran for this release before (look first)"; exit 1; }
  cp -p "$U" "$S/ui-$LABEL.env.before-list"
  cp -p "$U" "$U.new"
  V="$V" awk -v k="$K" 'index($0, k "=") == 1 { print k "=" ENVIRON["V"]; next } { print }' "$S/ui-$LABEL.env.before-list" > "$U.new"
  diff <(grep -v "^$K=" "$S/ui-$LABEL.env.before-list") <(grep -v "^$K=" "$U.new") > /dev/null && [ "$(stat -c '%a %U' "$U.new")" = "640 root" ] || { echo "UILIST_NOT_DONE: another line, the mode or the owner would change ($U.new is only a draft): ask"; exit 1; }
  mv "$U.new" "$U"
fi
[ "$(sed -n "s/^$K=//p" "$U" | tr -d '\n' | sha256sum | cut -d' ' -f1)" = "$H" ] || { echo "UILIST_NOT_DONE: the line in $U is not the build list (the file before is $S/ui-$LABEL.env.before-list): ask"; exit 1; }
lc release-env.mjs same --labels "$OLABEL,$LABEL" --slots "$OSLOT,$SLOT" || { echo "UILIST_NOT_DONE: a SAME check is BAD (above; the file before is $S/ui-$LABEL.env.before-list)"; exit 1; }
echo "ui-$LABEL.env: the build list is this release's"
echo UILIST_DONE
```

**What the owner reads at SB3.** The delta changes `previewLineUpPolicy` (the older build's id replaced by the newer
one, nothing else), `configuredProviderSet` (the register lists the newer build's reference beside the older one), and,
when the checker is DeepSeek, `evaluatorRoleRef` and `storyCheckerRoleRef` (the checker moves to the newer build). Those
two are on A9's watch list, so its second line prints them after `STOP:`: on this upload that is the owner's decision,
named in the yes, not a fault. Compare the rows with the practice's line `practising on this code's next version`.

**Later: the older build out of the gate.** Once SB14 wrote the old release's receipt and SV5's query shows no open
debate on a version that seats the older build, the DeepInfra GO without it (the gate README's step 2, the model taken
out of `enabled_models`), on the owner's yes. Its row stays in the code and in the gate's table, for the records.

**The way back.** WB2 makes the old release current again with its own settings version, which seats the older build;
the gate still switches both on, so its debates run. A new version that seats the older build cannot be made any more;
to undo the move after the old release retired, the next upload carries the change it needs.

## The step before Start, switched on in the upload

**In plain words.** From this release the site can run a short step before a debate starts: several AIs write lists of
paths worth looking into, Claude Haiku merges them into the card "What we'll look into", and the person picks how many
paths to follow ("How wide") before "Start investigating". The step is one member, `startStep`, of the debate shape
row of the settings version. It is switched on in the upload when that is the owner's choice: the member then goes
into the upload's own register version (SB3), and the step is on from DR6. Without the member, the release runs as
before, with no step.

In the order the upload meets them:

| When | What | Its check |
|---|---|---|
| before the upload (the day before, or earlier on the upload day), after SB1 and the staging | SHAPEON: the row with the start step, made from the active row and this release's own start values | `SHAPEON_DONE` |
| before the upload, after the staging | POTS: whether four Anthropic calls at once fit its daily pot, and the room left for the NanoGPT pot | `POTS_DONE` |
| before the upload, the practice (SB2) | the debate with the row, then the step itself on Free (and on a paid plan when web search is named) | `PRACTICE_VERDICT PASS` |
| the upload day, piece 1 | the Anthropic gate at four calls at once (`README-anthropic.md`, "V4 start step (2026-11): four calls at once and this release's gate code", steps 2 and 3) | its last line shows `4` and `1` |
| SB3 | `STARTSTEP=yes`: the row in the plan, the delta checked | `debate shape: only the start step added` |
| right after DR6 | STEPCHECK: the row in force, then the settings check of the active version | `STEPCHECK_DONE` |
| after SB13b | STEPPROOF: the team member's test debate went through the step | `STEPPROOF_DONE` |

**What must hold first.** The active settings version (the one SB1 recorded) must have a debate shape row that is on
(`enabled` not written, or `true`) and has no `startStep` yet; an engine row in force; a length row; no scorecard row;
and a line-up row whose Free list and paid list each hold two models or more, with Luna in neither and in no answer
seat. SHAPEON reads all of it again and stops on any of these, with nothing written:
- the debate shape row is absent or off: switching the debate shape itself on is a bigger change: ask;
- no engine row in force: this release runs no debate on such a version, and the settings check fails it
  (`ENGINE_ROW_REQUIRED`); every version from 20 on has the row in force: ask;
- a list with one model: the step would be off for that plan (`...:ONE_MAKER`); a line-up activation on an earlier day
  fixes it: ask;
- a scorecard row, or Luna seated: ask.

### SHAPEON. The row with the start step (before the upload)

After SB1 and the staging (A2 to A7 and SB1b), before the practice. It reads the active version's debate shape row,
adds this release's own start values for `startStep` (printed by the release's code, never typed), and writes two
one-line files into `$S`: `shape-base.json` (the row as it is, for the step's way back) and `shape-on.json` (the row
with the start step, for SB3 and the practice). It proves that the new row is the old one plus `startStep` and nothing
else, that the release's own parser accepts it, and that SB3's plan will stay under the release tool's size cap. It
puts a copy for the practice into `/home/ubuntu/practice/shape-on.json` (S-5's `scp` brings it to the Mac; S-7 removes
it). The site does not change. The row holds product sizes only, no secret.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# SHAPEON: the step before Start's debate shape row, one line: the active version's row plus this release's own start values, proven to add only startStep. The site does not change.
NODE=/opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node
AV=$(cat "$S/active-before"); OSITE=${OKEY%%-*}; OSITE=${OSITE#r}
[ "$(activev)" = "$AV" ] || { echo "SHAPEON_NOT_DONE: the active settings version is not $AV, the one SB1 read: ask"; exit 1; }
[ ! -e "$S/shape-on.json" ] && [ ! -e "$S/shape-base.json" ] || { echo "SHAPEON_NOT_DONE: $S/shape-on.json or $S/shape-base.json exists (look first)"; exit 1; }
[ -f "$CAPI/dialectical-engine/packages/register/src/debate-shape-policy.ts" ] || { echo "SHAPEON_NOT_DONE: this release is not staged in $CAPI (A2 to A7 first)"; exit 1; }
psqlq "SELECT 1" > /dev/null || { echo "SHAPEON_NOT_DONE: the database is unreadable: ask"; exit 1; }
if [ "$AV" = "$OSITE" ]; then FROM=$S/native-plan.before.json; CP=$OART/native-plan-publish.json; else FROM=/opt/debateai-v3-preview/artifacts/settings-v$AV/native-plan-verify.json; CP=/opt/debateai-v3-preview/artifacts/settings-v$AV/native-plan-publish.json; fi
[ -s "$FROM" ] && [ -s "$CP" ] || { echo "SHAPEON_NOT_DONE: no kept verify and publish plan of the active version $AV: ask"; exit 1; }
row() { psqlq "SELECT value_json::text FROM register.register_row WHERE register_version = $AV AND row_key = '$1'"; }
has() { if [ -n "$1" ]; then echo present; else echo absent; fi; }
BASE=$(row debateShapePolicy); ENG=$(row engineVersionPolicy); LEN=$(row lengthGuidancePolicy); LU=$(row previewLineUpPolicy); CARD=$(row modelScorecard)
echo "rows of version $AV: debateShapePolicy $(has "$BASE"), engineVersionPolicy $(has "$ENG"), lengthGuidancePolicy $(has "$LEN"), previewLineUpPolicy $(has "$LU"), modelScorecard $(has "$CARD")"
NOT=''
[ -n "$BASE" ] && jq -e '(has("enabled") | not) or .enabled == true' <<<"$BASE" > /dev/null || NOT="$NOT the debate shape row is absent or off;"
[ -z "$BASE" ] || jq -e 'has("startStep") | not' <<<"$BASE" > /dev/null || NOT="$NOT the debate shape row carries startStep already;"
[ -n "$ENG" ] && jq -e '.enabled != false' <<<"$ENG" > /dev/null || NOT="$NOT no engine row in force (ENGINE_ROW_REQUIRED);"
[ -n "$LEN" ] || NOT="$NOT no length row;"
[ -z "$CARD" ] || NOT="$NOT a scorecard row;"
[ -n "$LU" ] && jq -e '[.free_model_ids, .premium_model_ids] | all(type == "array" and (unique | length) >= 2)' <<<"$LU" > /dev/null || NOT="$NOT a list with fewer than two models, or no line-up row (ONE_MAKER);"
[ "$(psqlq "SELECT count(*) FROM register.register_row WHERE register_version = $AV AND value_json::text LIKE '%gpt-6-luna%'")" = 0 ] && jq -e '[(.answerSeats // {}) | .. | strings | select(test("luna"))] | length == 0' "$CP" > /dev/null || NOT="$NOT Luna is in a row of the version or in an answer seat;"
[ -z "$NOT" ] || { echo "SHAPEON_NOT_DONE:$NOT nothing was written: ask"; exit 1; }
SV=$(cd "$CAPI/dialectical-engine" && /usr/bin/env -i PATH=/usr/bin:/bin "$NODE" --import ./node_modules/tsx/dist/loader.mjs --input-type=module -e 'import { debateShapeStartStepStartValues } from "./packages/register/src/debate-shape-policy.ts"; console.log(JSON.stringify(debateShapeStartStepStartValues()));' 2>/dev/null) || { echo "SHAPEON_NOT_DONE: this release's code did not print the start values: ask"; exit 1; }
jq -e '.widths.free and .widths.plus and .widths.pro and .widths.max and .widths.premium' <<<"$SV" > /dev/null || { echo "SHAPEON_NOT_DONE: the start values the code printed are not the step's: ask"; exit 1; }
jq -c . <<<"$BASE" > "$S/shape-base.json.new"
jq -c --argjson s "$SV" '. + {startStep: $s}' "$S/shape-base.json.new" > "$S/shape-on.json.new"
[ "$(wc -l < "$S/shape-base.json.new")" -eq 1 ] && [ "$(wc -l < "$S/shape-on.json.new")" -eq 1 ] || { echo "SHAPEON_NOT_DONE: a row is not one line (the drafts are $S/shape-*.json.new): ask"; exit 1; }
[ "$(jq -cS 'del(.startStep)' "$S/shape-on.json.new")" = "$(jq -cS . "$S/shape-base.json.new")" ] && [ "$(jq -cS .startStep "$S/shape-on.json.new")" = "$(jq -cS . <<<"$SV")" ] || { echo "SHAPEON_NOT_DONE: the new row is not the active row plus the start values (the drafts are $S/shape-*.json.new): ask"; exit 1; }
PARSE=$(cd "$CAPI/dialectical-engine" && /usr/bin/env -i PATH=/usr/bin:/bin T="$(cat "$S/shape-on.json.new")" "$NODE" --import ./node_modules/tsx/dist/loader.mjs --input-type=module -e 'import { parseDebateShapePolicy } from "./packages/register/src/debate-shape-policy.ts"; try { const policy = parseDebateShapePolicy(JSON.parse(process.env.T)); console.log(policy.startStep === undefined ? "refused NO_START_STEP" : "accepted"); } catch (error) { console.log(`refused ${error instanceof Error ? error.message : "UNREAD"}`); }' 2>/dev/null) || PARSE='not run'
[ "$PARSE" = accepted ] || { echo "SHAPEON_NOT_DONE: the release's own parser: $PARSE (the drafts are $S/shape-*.json.new): ask"; exit 1; }
B0=$(wc -c < "$S/shape-base.json.new"); B1=$(wc -c < "$S/shape-on.json.new"); BF=$(wc -c < "$FROM")
[ $((BF + B1 + 1024)) -lt 32768 ] || { echo "SHAPEON_NOT_DONE: SB3's plan would come near the release tool's cap of 32768 bytes (its base plan $BF bytes, this row $B1 bytes): ask"; exit 1; }
mv "$S/shape-base.json.new" "$S/shape-base.json"
mv "$S/shape-on.json.new" "$S/shape-on.json"
install -d -o ubuntu -g ubuntu -m 0700 /home/ubuntu/practice
install -o ubuntu -g ubuntu -m 0600 "$S/shape-on.json" /home/ubuntu/practice/shape-on.json
echo "shape row: base $B0 bytes, with the start step $B1 bytes; only startStep added; the release's parser: accepted; the practice's copy: /home/ubuntu/practice/shape-on.json"
echo SHAPEON_DONE
```

What to expect: the line naming the five rows (`present` four times, then `modelScorecard absent`), the `shape row:`
line, then `SHAPEON_DONE`. `SHAPEON_NOT_DONE` before the drafts were written changed nothing; one after them leaves
only the drafts `$S/shape-*.json.new`, which are not used. Never use the practice guide's Step 4 file for this
(`practice-start-step.ts`): it starts from the export's newest version, not the active one, gives the premium plan the
Plus row's sizes, and writes several lines.

**A second practice.** S-7 removes the practice folder, and SHAPEON does not run twice. So before S-5 of a second
practice (after S-3 made the folder again), put SHAPEON's row back into it, in a root shell:

```sh
. /root/preview-archive/rNN-names.sh
install -d -o ubuntu -g ubuntu -m 0700 /home/ubuntu/practice
install -o ubuntu -g ubuntu -m 0600 "$S/shape-on.json" /home/ubuntu/practice/shape-on.json
```

### POTS. Do four Anthropic calls fit, and how much room the NanoGPT pot has (before the upload)

After the staging. It only reads. It runs this release's own gate code from the staged folder (the gate files of
`$CAPI/dialectical-engine/packages/providers/ops`, root's and written by no one else, which the gate's code checks
before it runs), with `python3 -I -B` so it leaves no file behind. It prints the Anthropic gate's calls at once and
final writers from its GO now (`2` and `1` before piece 1); whether four calls at once, one of them a final writer,
fit that gate's daily pot (what `activate` checks; `no` would make piece 1's `activate` refuse
`CONCURRENCY_EXCEEDS_BUDGET`); and the smallest NanoGPT pot `activate` accepts for each number of calls at once the
owner may choose (README-nanogpt.md, install step 5, prints the whole range again for the chosen number), with the room
the other pots leave for it under the team total; and the same two for the OpenAI gate (README-openai.md, install step
5), its room counting the NanoGPT pot as it is now. Amounts are on your screen only, never pasted.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# POTS: before the upload, with this release's gate code: do four Anthropic calls at once fit its daily pot, and the smallest NanoGPT pot for each number of calls at once beside the room left for it. Read-only; amounts on the screen only.
OPS=$CAPI/dialectical-engine/packages/providers/ops; GO=/etc/debateai-v3-preview/provider-anthropic-go-v1.json
[ -f "$OPS/preview_budget_authority.py" ] && [ -f "$OPS/preview_budget_helper.py" ] || { echo "POTS_NOT_DONE: this release's gate files are not in $OPS (the staging first)"; exit 1; }
[ -r "$GO" ] && [ -r /etc/debateai-v3-preview/provider-budget-caps-v1.json ] || { echo "POTS_NOT_DONE: the Anthropic GO or the caps file cannot be read: ask"; exit 1; }
echo "Anthropic GO now: $(jq -c '{provider, max_concurrent_calls, max_final_writer_calls}' "$GO")"
/usr/bin/python3 -I -B - "$OPS" "$GO" <<'PY' || { echo "POTS_NOT_DONE: the gate code could not answer (the line above; ROOT_CAPS_REQUIRED: no caps file; HELPER_CUSTODY_INVALID: the staged gate files are not root's alone): ask"; exit 1; }
import json, sys
from decimal import ROUND_CEILING, Decimal
sys.path.insert(0, sys.argv[1])
import preview_budget_authority as gate
gate.load_helper()
go = json.load(open(sys.argv[2], encoding='utf-8'))
if go.get('provider') != 'anthropic':
    raise SystemExit('WRONG_GO')
fits = gate.in_flight_worst_case(gate.profile_of('anthropic'), go['enabled_models'], 4, gate.final_writer_slots(go)) <= Decimal(go['daily_budget_usd'])
most, total = gate.read_caps()
others = {name: gate.other_gate_budget(path, name, gate.CAPS_OWNER_UID) for name, (_state, path) in sorted(gate.GATE_PATHS.items()) if name != 'nanogpt'}
largest = min(most, total - sum(others.values()))
print('on your screen only, never pasted:')
print('\n'.join(f'  {name}: pot {pot}' for name, pot in others.items()))
print(f'  caps file: team total {total}, one GO at most {most}')
print(f'  the room the other pots leave for the NanoGPT pot: {largest}')
nano = [gate.in_flight_worst_case(gate.profile_of('nanogpt'), ['openai/gpt-6-luna'], calls, 1).quantize(Decimal('0.01'), ROUND_CEILING) for calls in range(1, gate.MAX_CONCURRENT_CALLS + 1)]
print('  the smallest NanoGPT pot activate accepts, for 1 to %d calls at once: %s' % (len(nano), ', '.join(str(pot) for pot in nano)))
beside = {name: gate.other_gate_budget(path, name, gate.CAPS_OWNER_UID) for name, (_state, path) in sorted(gate.GATE_PATHS.items()) if name != 'openai'}
print(f'  the room the other pots leave for the OpenAI pot: {min(most, total - sum(beside.values()))}')
luna = [gate.in_flight_worst_case(gate.profile_of('openai'), ['gpt-6-luna'], calls, 1).quantize(Decimal('0.01'), ROUND_CEILING) for calls in range(1, gate.MAX_CONCURRENT_CALLS + 1)]
print('  the smallest OpenAI pot activate accepts, for 1 to %d calls at once: %s' % (len(luna), ', '.join(str(pot) for pot in luna)))
print(f"four calls at once fit the Anthropic pot: {'yes' if fits else 'no'}")
PY
echo POTS_DONE
```

What to expect: the Anthropic GO line, the lines for your screen, `four calls at once fit the Anthropic pot: yes`, then
`POTS_DONE`. With `no`, the owner chooses before piece 1: raise the Anthropic pot (`deploy/preview-gate/v3/README.md`,
"Change the daily budget or another limit", figures typed on the server only), then run POTS again (a raised pot
leaves less room for the NanoGPT pot); or go with two calls at once (the step then works, more slowly). With two calls,
piece 1 does `README.md`'s "Redeploy (2026-10-12)" step 4 (the two hashes only) in place of `README-anthropic.md`'s
step 2, then `README-anthropic.md`'s step 3: the GO must still get this release's two hashes, or `activate` refuses.
When the NanoGPT pot is larger than the room left for it, the owner decides which pot is lowered, before piece 1
(a pot of the removed Amazon gate counts until its GO is moved away: "Taking the Amazon gate off the server"). A Python
error instead of these lines: ask.

**What POTS does not answer.** For the Anthropic gate, POTS weighs one thing against its daily pot: what that gate
may hold at once for four calls in flight (its own `activate` rule), with no debate in it; for the NanoGPT gate it gives
the smallest pots `activate` accepts. STEPCHECK's settings check asks more: for every plan the step is on, one debate
at the widest choice that plan offers (a question at depth 1 and at depth 2, and a dig, at depth 1 on Free and at
depth 2 on a paid plan; How wide at its widest; web search on a paid plan when the site has the search gate) must fit
the daily pot of every gate it needs, its own calls and those holds together (`apps/api/src/settings-check.ts`:
`gatePotCases`, `gatePotCaseNeeds`, `checkGatePotsFitOneDebate`; the holds are `previewGateEstimateNanoUsd` in
`apps/api/src/preview-budget-estimate.ts`). So POTS can say `yes` while STEPCHECK names
`GATE_POT_BELOW_ONE_DEBATE:<gate>:<plan>:dig:d2:p<paths>:web`, a paid plan's dig at its widest How wide. No step before
the downtime asks STEPCHECK's question: the check reads the new settings version through the new release, so the
version must be published and the release pinned, and on the drained path both happen only at DR5, inside the
downtime. POTS and that check weigh money only. A gate's daily number of calls is `max_paid_posts_per_day` in its GO
file, which the gate takes in at `activate` and shows in its `status` beside `today_posts`. The API weighs it when
someone asks, against the calls left today that the gate's `/remaining` answers, and the gate itself refuses every
call past it (`DAILY_CALL_LIMIT_REACHED`).

### STEPCHECK. The step is in force (right after DR6)

First after `DR6_DONE` (or `DR6TAIL_DONE`), before AFTERDR6. It reads the facts of the version the new release made
active (its own site version): the debate shape row carries the step and is on, the engine row is in force, the two
lists (printed as counts, and whether Luna is seated), and that migration 0158 (the pre-Start charge writer the step
needs) is in the ledger. Then it runs the settings check of that version (SV3's command, SV3's print): the check asks
each gate a case needs, so it says whether the step can run on every plan and one widest debate fits each gate's daily
pot. That check writes a record: on a pass it records a PASS for the active version and keeps a receipt, as SV3 does;
on a failure of the active version it records nothing (`SETTINGS_VERDICT_ACTIVE_PAIR`).

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# STEPCHECK: right after DR6: the step before Start is in the active row and can run: the row's facts, then the settings check of the active version.
ST=$(lc release-check.mjs status 2>&1) || { echo "$ST"; echo "STEPCHECK_NOT_DONE: release-check.mjs status refused, or its bad list names a draining runner stopped with open work (run its next command, then this step again)"; exit 1; }
[ "$(jq -r --arg l "$LABEL" '.releases[] | select(.label == $l) | .state' <<<"$ST")" = CURRENT ] || { echo "STEPCHECK_NOT_DONE: $LABEL is not the current release (DR6 first): ask"; exit 1; }
ACT=${KEY%%-*}; ACT=${ACT#r}
psqlq "SELECT 1" > /dev/null || { echo "STEPCHECK_NOT_DONE: the database is unreadable: ask"; exit 1; }
[ "$(activev)" = "$ACT" ] || { echo "STEPCHECK_NOT_DONE: the active settings version is not this release's own ($ACT): ask"; exit 1; }
row() { psqlq "SELECT value_json::text FROM register.register_row WHERE register_version = $ACT AND row_key = '$1'"; }
SH=$(row debateShapePolicy); ENG=$(row engineVersionPolicy); LU=$(row previewLineUpPolicy)
SON=$( [ -n "$SH" ] && jq -r 'if has("startStep") and ((has("enabled") | not) or .enabled == true) then "on" else "NOT on" end' <<<"$SH" || echo absent)
EON=$( [ -n "$ENG" ] && jq -r 'if .enabled != false then "in force" else "off" end' <<<"$ENG" || echo absent)
ROS=$( [ -n "$LU" ] && jq -r '"Free \(.free_model_ids | unique | length) models, paid \(.premium_model_ids | unique | length) models, " + (if ([.free_model_ids[], .premium_model_ids[]] | any(test("luna"))) then "Luna seated" else "no Luna" end)' <<<"$LU" || echo "no line-up row")
M158=$(psqlq "SELECT count(*) FROM public.debateai_schema_migration WHERE name LIKE '0158%'")
echo "version $ACT: the step's row $SON; the engine row $EON; $ROS; migration 0158 in the ledger: $M158"
[ "$SON" = on ] && [ "$EON" = "in force" ] && [ "$M158" = 1 ] || { echo "STEPCHECK_NOT_DONE: the step is not in force in version $ACT (the line above): the site works without it; nothing to undo: ask"; exit 1; }
RC=0; OUT=$(lc settings-version.mjs check "$LABEL" "$ACT" 2>&1) || RC=$?
grep '^{' <<<"$OUT" | jq -r 'if .event == "PREVIEW_SETTINGS_CHECKED" then "verdict \(.verdict) for version \(.version) on \(.releaseKey) (receipt \(.receipt))", (.hints[] | "  \(.code): \(.hint)"), (.warnings[]? | "  note \(.code): \(.hint)") elif .reason then "refused \(.reason)", (.fields.hints[]? | "  \(.code): \(.hint)") else tostring end' 2>/dev/null || echo "$OUT"
case "$RC" in
  0) echo "the step can run on every plan, and one widest debate fits each gate's daily pot";;
  1) if grep -q '"reason":"SETTINGS_VERDICT_ACTIVE_PAIR"' <<<"$OUT"; then echo "STEPCHECK_NOT_DONE: the step is in the row but the check names the codes above: the site works without the step where they say; nothing to undo: ask"; exit 1; fi; echo "STEPCHECK_NOT_DONE: the check refused (the line above): ask"; exit 1;;
  *) echo "STEPCHECK_NOT_DONE: the check ended with exit $RC (the lines above): ask"; exit 1;;
esac
echo STEPCHECK_DONE
```

What to expect: `version <n>: the step's row on; the engine row in force; Free <k> models, paid <m> models, no Luna;
migration 0158 in the ledger: 1` (`Luna seated` in place of `no Luna` once a line-up seats Luna, as from the upload that
brings the OpenAI gate: it is printed, not checked), then `verdict PASS ...`, `the step can run on every plan, ...`, and
`STEPCHECK_DONE`. A `STEPCHECK_NOT_DONE` that names `START_STEP_UNREACHABLE` means the upload is done and the site
runs this release without the step for the plans named: a designed state, nothing to undo. The fix is a settings
activation on a later day (the engine row, or a line-up with two makers), never during an upload. A code
`GATE_POT_BELOW_ONE_DEBATE` or `GATE_POT_UNANSWERED`: ask. The first names the gate and the choice that does not fit
(`<gate>:<plan>:<question or dig>:d<depth>:p<paths>`, with `:web` when it searches), and the hint under it gives the
two ways out, both the owner's decision after the upload: raise that gate's pot, or narrow How wide for that plan. POTS
could not have seen it ("What POTS does not answer", above).

### STEPPROOF. The test debate went through the step (after SB13b)

Read-only. Fill in `RID`, the id of the team member's test debate (the last part of its page's address). It reads
that debate's settings version and release key (this release's own), and the start paths it recorded:
`MENU` means its paths came from the step's menu.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# STEPPROOF: read-only. The team member's test debate went through the step before Start: its start paths came from the menu, on this release and its own site version.
RID=''                                                    # the test debate's id
printf '%s\n' "$RID" | grep -qxE '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' || { echo "STEPPROOF_NOT_DONE: RID is not a debate id"; exit 1; }
ACT=${KEY%%-*}; ACT=${ACT#r}
RUN=$(psqlq "SELECT register_version||' '||release_key FROM core.run WHERE run_id = '$RID'" || echo unread)
[ "$RUN" = "$ACT $KEY" ] || { echo "STEPPROOF_NOT_DONE: the test debate is not on version $ACT and $KEY (${RUN:-no such debate}): ask"; exit 1; }
SP=$(psqlq "SELECT source||' width '||width||' paths '||path_count FROM core.start_path_set WHERE run_id = '$RID'" || echo unread)
echo "start paths: ${SP:-none}"
case "$SP" in MENU*) ;; *) echo "STEPPROOF_NOT_DONE: the test debate did not go through the step (${SP:-no start paths}): ask"; exit 1;; esac
echo STEPPROOF_DONE
```

What to expect: `start paths: MENU width <w> paths <n>`, then `STEPPROOF_DONE`. `RUN_BUILT` means the debate was
built without the menu: ask.

### The step's own way back

If the step is on but goes wrong on the site (the lists never come, or the card shows errors), it goes off again by
a new settings version with the row as it was before this upload, without touching the release:
"Changing debate settings without an upload", SV0, then SV1 with
`SHAPE="$(cat '<this upload's S folder>/shape-base.json')"` (SHAPEON's copy, one line), then the owner reads the delta
(only `debateShapePolicy` loses `startStep`), SV2, SV3, the owner's fresh yes, SV4, and SV5 with a test debate (no card
"What we'll look into"). Never `SHAPE=off`: it publishes the start values with `enabled` false and switches the whole
debate shape off. SV6 back to the version before the upload is not a way either: the new release has not passed that
version. The Anthropic gate's four calls at once may stay (they harm nothing), or go back with `README-anthropic.md`'s
way back.


## The result policy in the upload's own settings version

**In plain words.** From this release, when a person asks for a thing (a recipe, a plan), the main answer is that thing
itself. This guide calls it the result. Before a person sees it, other AIs look for faults in it: the testers.
It is on only under a settings version whose debate shape row carries the result policy, the member `endGameAttackers`
(how many testers, per plan). The release's code writes it into every settings
version it publishes, with its own start values (Free 0, Plus 2, Pro 3, Max 3, Premium 3): nobody types it. So
SB3's proposal shows `debateShapePolicy` among `changedKeys` with `endGameAttackers` added, on the first upload with
this release (and on every later one whose active version still lacks it); SB3's watched-row line and A9's watch
line say so (see "The watched rows, in words" under SB3). A version sealed before this release is never changed:
under it, results stay off, and every debate is as before. Results come on for new asks at the switch (SB13; on the
drained path, DR6), when the upload's own version becomes the active one. The settings check (`check-version`) says
`END_GAME_OFF_UNDER_THIS_VERSION` on a `DEBATEAI_SETTINGS_WARNING` line for a version with no result policy: a note,
never a failure.

**The owner's own choices, kept by every publish.**
- **Results off, and kept off:** the member `"endGame": false` in the debate shape row. Under it no debate builds a
  result, whatever the testers say (they are kept for later); the price, the start, the receipt and the runner are as
  before this release. A publish never takes it out, and never adds the start values beside it. Set it with SV1's
  `SHAPE` ("Changing debate settings without an upload"): the whole row as the active version has it, plus
  `"endGame": false`. Taking the member out again (the row without it) switches results back on. The settings check
  then says `END_GAME_OFF_BY_OWNER_SETTING`: a note, never a failure. Only `false` is accepted.
- **Other tester counts:** `endGameAttackers` with each plan's own number (0 to 3), set the same way. A publish keeps them.
  Under 0 testers a result is still built and checked, only not tested: to switch results off, use
  `"endGame": false`.

**What switching results off does, and does not do.** It stops only new ones: a debate started after the switch gets an
ordinary answer. A debate that has a result keeps it, and a dig on it still writes the whole answer again and is
priced for that, whichever way the switch stands. A question that waited in line during the change keeps the side it
was asked on.

| When | What | Its check |
|---|---|---|
| after SB3, before SB4 | ENDGAMEPOLICY: what the upload's version does with results: on (this release's values or the owner's counts), off by the owner's setting, or no debate shape in force | `ENDGAMEPOLICY_DONE` |

### ENDGAMEPOLICY. The result policy in the upload's version (after SB3)

It only reads: SB3's proposal, the active version's row, and this release's own start values (printed by the
release's code, never typed). The site does not change.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# ENDGAMEPOLICY: what the upload's own settings version does with results: on (this release's start values, printed by its code, or the owner's own counts), off by the owner's setting, or no debate shape in force. The site does not change.
NODE=/opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node
AV=$(cat "$S/active-before")
[ -s "$ART/register-proposal.json" ] || { echo "ENDGAMEPOLICY_NOT_DONE: no proposal $ART/register-proposal.json (SB3 first)"; exit 1; }
RV=$(cd "$CAPI/dialectical-engine" && /usr/bin/env -i PATH=/usr/bin:/bin "$NODE" --import ./node_modules/tsx/dist/loader.mjs --input-type=module -e 'import { END_GAME_ATTACKERS_START } from "./packages/register/src/debate-shape-policy.ts"; console.log(JSON.stringify(END_GAME_ATTACKERS_START));' 2>/dev/null) || { echo "ENDGAMEPOLICY_NOT_DONE: this release's code did not print the result policy: ask"; exit 1; }
jq -e 'keys == ["free","max","plus","premium","pro"] and all(.[]; type == "number")' <<<"$RV" > /dev/null || { echo "ENDGAMEPOLICY_NOT_DONE: the values the code printed are not the result policy's: ask"; exit 1; }
NEW=$(jq -c '[.delta[] | select(.rowKey == "debateShapePolicy")][0].newValueJsonText // empty' "$ART/register-proposal.json") || { echo "ENDGAMEPOLICY_NOT_DONE: the proposal $ART/register-proposal.json is unreadable: ask"; exit 1; }
if [ -n "$NEW" ]; then ROW=$(jq -r . <<<"$NEW") || { echo "ENDGAMEPOLICY_NOT_DONE: the proposal's debate shape row is unreadable: ask"; exit 1; }; FROMWHERE=proposal; else ROW=$(psqlq "SELECT value_json::text FROM register.register_row WHERE register_version = $AV AND row_key = 'debateShapePolicy'") || { echo "ENDGAMEPOLICY_NOT_DONE: the active version $AV's debate shape row could not be read (the database did not answer): run this step again; if it fails again, ask"; exit 1; }; FROMWHERE="version $AV, carried"; fi
if [ -z "$ROW" ] || ! jq -e '(has("enabled") | not) or .enabled == true' <<<"$ROW" > /dev/null 2>&1; then echo "results: off under the upload's version (no debate shape in force; from the $FROMWHERE)"; echo ENDGAMEPOLICY_DONE; exit 0; fi
if jq -e '.endGame == false' <<<"$ROW" > /dev/null 2>&1; then echo "results: off by the owner's setting under the upload's version (kept by every publish; from the $FROMWHERE)"; echo ENDGAMEPOLICY_DONE; exit 0; fi
RT=$(jq -cS '.endGameAttackers // empty' <<<"$ROW" 2>/dev/null) || { echo "ENDGAMEPOLICY_NOT_DONE: the upload's debate shape row (from the $FROMWHERE) is unreadable: ask"; exit 1; }
[ -n "$RT" ] || { echo "ENDGAMEPOLICY_NOT_DONE: the upload's debate shape row (from the $FROMWHERE) carries no result policy, and no owner's setting switches results off: ask"; exit 1; }
jq -e 'keys == ["free","max","plus","premium","pro"] and all(.[]; type == "number" and . >= 0 and . <= 3)' <<<"$RT" > /dev/null || { echo "ENDGAMEPOLICY_NOT_DONE: the upload's debate shape row (from the $FROMWHERE) names testers that are not one count per plan from 0 to 3: ask"; exit 1; }
if [ "$RT" = "$(jq -cS . <<<"$RV")" ]; then WHOSE="this release's start values"; else WHOSE="the owner's own counts"; fi
echo "results: on under the upload's version from the switch (SB13 or DR6; testers per plan $(jq -r '[.free, .plus, .pro, .max, .premium] | "Free \(.[0]), Plus \(.[1]), Pro \(.[2]), Max \(.[3]), Premium \(.[4])"' <<<"$RT"), $WHOSE; from the $FROMWHERE)"
echo ENDGAMEPOLICY_DONE
```

What to expect: `results: on under the upload's version from the switch …`, then `ENDGAMEPOLICY_DONE`. `results: off …`
(no debate shape in force, or off by the owner's setting) is no stop either. `ENDGAMEPOLICY_NOT_DONE` changed nothing:
run again after a database line; otherwise ask.

**Its way back.** Results go off again with the owner's setting (`"endGame": false`, above), in a settings change
without an upload. A way back to the release before has an order of its own: no new questions first, then WBCOUNT, then
WB2 ("Side-by-side release", the way back).

### Before the first upload with results: the languages

Until the translations are put in, the new lines on the pages stand in English in the 34 other languages. The upload
does not happen in that state. Before the upload begins, both must be true:

- the translations are in the release;
- the owner has read the Romanian lines.

### What people see after the switch

- **A dig on a debate with a result** writes the whole answer again. A dig on any other debate changes its answer as
  before.
- **A dig that found no answer on any of its paths** changes nothing: the answer before it stays. The AI calls that
  answered are charged. On a person's own debate the team does not see such a dig under "Failed steps": nothing failed
  on our side.
- **When the AIs of one company are all that can be reached,** the page says so before Start, and the finished debate
  says that no AI from another company checked it. A result is still tested: by that company's own AIs, its other
  models first, then the one that wrote it, asked afresh.
- **A page that was open before the switch** does not know the new answers. It cannot read a debate that has one, and
  keeps what it last showed until the page is loaded again. It says so itself: "The site was updated. Please reload the
  page." Nothing is lost.
- **A dig that waits while this first upload happens** ends as before: no debate has a result yet. After a way back and
  a second switch there is one exception, `MAIN_ANSWER_COPY_OUTDATED` in the table below.

**After the team corrects a public page or takes something off it.** Its answer, and every answer a later dig writes
there, is plain text. A dig that had failed before the change is not tried again, and nothing is written from the old
page. While the team hides a page, the new tries of its digs wait, and they do not hold up the digs of other pages.
A public page that somebody has open keeps the old text until it reads itself again (it does when a dig on it meets the
change) or is loaded again. The public report page must be loaded again.

### What the team can meet: the codes

The first two are under "Failed steps" on the Team page, and the third may be. The others are lines of the runner's log or the API's.

| Code | What it means | What to do |
|---|---|---|
| `MAIN_ANSWER_PAGE_REVIEWED` | The team changed the public page after this dig copied it, so no answer is written from the old copy. | Nothing. |
| `MAIN_ANSWER_COPY_OUTDATED` | The debate has a result, and the release before made this dig's copy of the page, without it. This dig writes no new answer; the answer before it stays. | Nothing. A new dig works. |
| `MAIN_ANSWER_INPUT_EMPTY` | A dig found nothing to write the answer from: see "found no answer on any of its paths" above. It is kept with the dig and is no log line of its own: it stands inside other lines, and for a dig on a public page it may stand under "Failed steps". | Nothing, unless `DIG_RESULT_NEEDS_A_PERSON` names it: then ask. |
| `PUBLIC_DIG_PAGE_REVIEWED` | A dig stopped because the team changed its page. | Nothing. |
| `END_GAME_PART_UNREAD` | A stored result, or its notes, could not be opened or read. The line names the debate and the part, never the text. | Ask, with the line. |
| `DIG_MATERIAL_TOO_LARGE` | A long page's copy was too large for a dig, so the dig was given the page's plain text. | Nothing. |
| `DIG_MATERIAL_STILL_TOO_LARGE` | Even the plain text was too large, so the dig may not get its copy of the page. | Ask, with the line. |
| `INVESTIGATION_REPORT_INPUT_UNREAD` | What a report is written from could not be read, most often because the database did not answer. The report is tried again by itself after 5 minutes, then after longer and longer waits of up to 2 hours, for 24 hours. Then it is given up, and one email goes to the team. | Nothing in the first day. After the email: "Try again" on the Team page gives it one more day. |
| `INVESTIGATION_REPORT_END_GAME_UNREAD` with `NUMBER_EVICTED` | The report was written without the result, because a number in the answer was withdrawn and the page does not show the result either. | Nothing. Without that second code, or with another one: ask, with the line. |

## Transition release T (one last drained upload)

**In plain words.** R19 has no fences: a restarted R19 runner would pick up a newer release's debates and could mark
them failed. So the first fenced release, **T**, goes up the old way one last time: a quiet moment, everything stopped,
a cold copy of the database. In the same downtime the server's layout changes once (side-by-side spec, "The
transition"):
- the API, the website and the runner become template units, one instance per release
  (`debateai-preview-<service>@<label>.service`), each with its own env file (`<service>-<label>.env`), its own
  native plan (`native-plan-<label>.json`) and its own entry in a release lock of schema v2;
- the release table (migration 0123) gets T as its first current release;
- Caddy gets two website slots (A = 3100/3101, B = 3200/3201) with health checks, and a loopback readiness listener on
  127.0.0.1:3090;
- PostgreSQL's `max_connections` goes from 200 to 320 (a restart, inside the cold-copy window).

From T+1 on, every upload follows "Side-by-side release (from T+1)" below.

**T's commit must contain D5** (each release's own native plan `native-plan-<label>.json`, `release-artifacts.mjs
database-ahead` and `prestart.mjs accept-ahead`): the scripts below use them. It does: the side-by-side integration branch
carries D5, so a dev commit taken after that branch was merged has it.

**Going back from T is never side by side** (spec §11). R19 cannot run beside a newer database, so the way back from
T's migrations on is rbB-T: the cold copy, which loses every debate and payment since TB2. That is why T carries no
product change: a problem in T is fixed forward.

**How each step runs.** Exactly as in "A normal release on a hosted base" above: one script per step, run on its own as
root with `bash -s`, `set -euo pipefail` first and the names file second (TA0 and TA1 make it), every guard written
`… || { echo "<STEP>_NOT_DONE: …"; exit 1; }`, the last line `<STEP>_DONE`, and nothing more after a `_NOT_DONE`
(read the way back and decide with the owner). The scripts print no env value other than `REGISTER_VERSION`,
`RELEASE_KEY`, `DEBATEAI_DEPLOYMENT_MODE`, `MAIL_SENDMAIL_PATH`, `PAYMENT_MARKS_AVAILABLE` and `NETOPIA_LOGO_ID` (not
secret) and ports. Every trap of that section still holds:
- `nat` always exits 0: its line is captured and tested (`OUT=$(nat "$F"); [ "$OUT" = "exit 0" ] || …`), never chained;
- a pin writes `pinnedAt`, so a lock is compared without the pin times, or not re-pinned at all;
- the build roster is `all-models`;
- no runner prepare-only check (its proof is valid 180 seconds);
- a release's migrations go in before its first start (verify, publish and every start refuse while one is pending);
- every plan carries the hosted inputs (`--hosted-billing "$HB_ON" --checker deepseek --deepseek-enabled-on-gate yes`).

And four more, new with T:
- **One native plan per release.** A release's native operator reads only its own
  `/etc/debateai-v3-preview/auth-dev-v1/native-plan-<label>.json` (D5). R19's `native-plan.json` is never touched by T,
  so no step swaps a live verify plan and no step has to put one back.
- **Nothing starts before the release table names it.** prestart refuses every start of a release that the release
  table does not call STAGED or CURRENT (a runner also DRAINING). A hosted API with no current release treats itself as
  draining (its streams end, no loops, asks wait). So TB6 records T as current (`release-switch.mjs seed`) before T's
  API starts. From then on the team unlock and the creator also pick the current release's API through the release
  table and lock v2: both need the table readable and the current release pinned.
- **Caddy is restarted, never reloaded** (`admin off`, and its drop-in empties `ExecReload`), and `caddy.env` (a bcrypt
  hash) is loaded with `systemd-run`, never with the shell's `.`.
- **Two copies of the lifecycle tools.** Until TB5 the installed operator folder
  (`/opt/debateai-v3-preview/operator/lifecycle-v1`, `lc`) is R19's, which has none of the new tools, so the scripts
  before TB5 run T's own copy from its checked API folder (`tl`). TB5 replaces the installed folder with T's.

**The order, and the way back from each point.**

| Step | What | The site | The way back from here |
|---|---|---|---|
| TA0 | preflight and captures (read-only, plus one harmless timer probe) | up | nothing to undo |
| TA1 | names file, archive `$S`, the copies the way back needs, TA0's captures moved into `$S/preflight` | up | nothing to undo |
| TA2–TA7 | A2–A7 of the hosted-base recipe (package, dependencies, manifests, two builds with `--models all-models --release-key "$KEY"`, verify) | up | nothing to undo |
| TA8 | register plan and proposal, in T's own native-plan file | up | nothing to undo (R19's file untouched) |
| TA9 | the owner reads the delta (A9) | up | – |
| TA10 | gate files (A10) | up | – |
| TA-units | the API and website templates rendered from R19's live units, into `$S/templates` | up | nothing to undo |
| TA-caddy | the two-slot Caddyfile, into `$S`, checked, not installed | up | nothing to undo |
| TA-env | T's three env files derived from R19's live files | up | nothing to undo (the live files untouched) |
| TA-op | T's operator folder built beside the installed one, compared with T's checked API folder | up | nothing to undo (unused until TB5) |
| Practice | on the Mac (owner rule) | up | none |
| TB0 | preflight again, right before the downtime | up | – |
| TB0g | only when TA10 listed a gate file: the gate redeploy, right after TB0 at the same quiet moment | up | the gate's own (rbA-T and rbB-T keep the new gate: see TB0g) |
| TB1 | stop R19's runner, backup timer, website, API (the drain guard also counts waiting debates) | **down** | rbA-T |
| TB2 | cold copy; `max_connections` 320 | down | rbA-T |
| TB3 | migrations, with T's own native plan | down | **only the cold copy: rbB-T** |
| TB4 | publish; verify plan, first proof, three launch plans for slot A | down | rbB-T |
| TB5 | the one-time layout: operator folder, R19's fixed units aside, template units, target | down | rbB-T |
| TB6 | lock v2 and three pins, instance drop-ins, unit checks, T seeded current, API then website (the downtime ends) | up | rbB-T |
| TB7 | Caddy with two slots (about one second) | up | TB7 puts the old Caddyfile back by itself; then rbB-T if needed |
| TB8 | T's runner, by hand | up | rbB-T |
| TB9 | checks (read-only) | up | rbB-T |
| TB10 | on the Mac: the PR that makes `tests/n1-baseline.json` name T | up | – (T+1 needs it) |

**The owner's yes, fresh in the live chat right before TB0g (or TB1 when TA10 listed no gate file)** (TB0g to TB9 run
on it). It names:
- the downtime;
- the cold copy;
- `max_connections` 320 (a PostgreSQL restart);
- the gate redeploy, when TA10 listed a gate file;
- the migrations by number;
- the publish of register V with its delta hash;
- the one-time layout change (template units, lock v2, the release table with T as current, Caddy with two slots);
- the switch to T's commit, with its release key.

For example: "Yes, upload T (r20) to the test site now: stop the services, take the cold copy, set max_connections to
320, redeploy both gates with T's gate file, apply migrations 0123 to 0125, publish register 18 with delta 1a2b…, change
the layout once (template units, lock v2, the release table with T current, Caddy with two slots), switch to
`<commit>` as `r18-<12 hex>` and start everything again."

### TA0. Preflight and captures

R19's A0, plus the server facts the transition depends on, saved into a root-only folder that TA1 moves into `$S`. The
only change it makes besides that folder: one transient timer that would run `/bin/true` in 2099, stopped at once (it
shows whether systemd writes a persistent timer's stamp when the timer starts; the stamp file it leaves is harmless).

```sh
set -euo pipefail
# TA0: preflight for T. Reads only, writes only its own capture folder P (TA1 moves it into S), plus one stopped probe timer.
NN=rNN                                                    # T's number, e.g. r20
E=/etc/debateai-v3-preview/auth-dev-v1; ONP=$E/native-plan.json; LOCK=/etc/debateai-v3-preview/lifecycle/release-lock.json
C=/etc/debateai-v3-preview/public/Caddyfile; EDGE=/etc/debateai-v3-preview/ui-edge.caddy.secret; P=/root/preview-archive/$NN-preflight
psqlq() { runuser -u postgres -- /usr/lib/postgresql/18/bin/psql -h /run/debateai-v3-preview/postgresql -p 5434 -d debateai -XAt -c "$1"; }
gs() { /usr/bin/python3 -I "$1/preview_budget_authority.py" status --private "$2"; }
printf '%s\n' "$NN" | grep -qxE 'r[0-9]+' || { echo "TA0_NOT_DONE: NN is not filled in"; exit 1; }
[ ! -e "$P" ] || { echo "TA0_NOT_DONE: $P exists (look first)"; exit 1; }
date -u
[ "$(psqlq "SELECT count(*) FROM core.work_item WHERE state IN ('READY', 'CLAIMED')")" = 0 ] || { echo "TA0_NOT_DONE: a debate is queued or running"; exit 1; }
echo "waiting debates (core.run_waiting_v): $(psqlq "SELECT count(*) FROM core.run_waiting_v")"
echo "ledger $(psqlq "SELECT count(*)||'|'||max(name) FROM public.debateai_schema_migration")"
V0=$(psqlq "SELECT register_version FROM register.register_version ORDER BY register_version DESC LIMIT 1") || { echo "TA0_NOT_DONE: the database is unreadable"; exit 1; }; echo "register $V0"
for F in api.env runner.env; do [ "$(grep -c "^REGISTER_VERSION=$V0\$" "$E/$F")" = 1 ] && [ "$(grep -c '^DEBATEAI_DEPLOYMENT_MODE=hosted$' "$E/$F")" = 1 ] || { echo "TA0_NOT_DONE: $F is not hosted on register $V0"; exit 1; }; done
[ "$(jq -r .operation "$ONP")" = verify ] && [ "$(jq -r '.hostedBilling.billing // "none"' "$ONP")" = on ] || { echo "TA0_NOT_DONE: native-plan.json is not a billing-on verify plan"; exit 1; }
[ "$(jq -r '.schema // "none"' "$LOCK")" != preview-lifecycle-release-lock-v2 ] || { echo "TA0_NOT_DONE: the lock is already v2: T is done (use the side-by-side section)"; exit 1; }
jq -r '.services | to_entries[] | "\(.key) \(.value.sourceRevision) v\(.value.publication.registerVersion) \(.value.basePlan.path)"' "$LOCK"
[ "$(jq -r '[.services[].publication.registerVersion] | unique | join(" ")' "$LOCK")" = "$V0" ] || { echo "TA0_NOT_DONE: the lock's three plans are not all on register $V0"; exit 1; }
for SVC in api ui runner; do jq -r ".services.$SVC.sourceRoot" "$LOCK" | grep -qxE "/opt/debateai-v3-preview/releases/auth-dev-candidate-[a-z0-9-]+-$SVC" || { echo "TA0_NOT_DONE: the lock's $SVC folder does not end in -$SVC (launch-plan cannot read its label)"; exit 1; }; done
[ "$(psqlq "SELECT pg_has_role('debateai_prod_api_runtime','debateai_billing_runtime','MEMBER')")" = t ] || { echo "TA0_NOT_DONE: the API's login is not a billing member (H0)"; exit 1; }
for G in /opt/debateai-v3-preview/operator/deepinfra-budget-v3:/var/lib/debateai-v3-preview/provider-deepinfra-authority-v3 /opt/debateai-v3-preview/operator/anthropic-budget-v1:/var/lib/debateai-v3-preview/provider-anthropic-authority-v1; do
  J=$(gs "${G%%:*}" "${G#*:}") || { echo "TA0_NOT_DONE: a gate's status is unreadable"; exit 1; }; echo "$(basename "${G%%:*}") $(jq -c '{state,in_flight,today_spend_usd}' <<<"$J")"
  [ "$(jq -r .state <<<"$J")" = active ] && [ "$(jq -r .in_flight <<<"$J")" = 0 ] || { echo "TA0_NOT_DONE: a gate is not active, or has a call in flight"; exit 1; }
done
for U in api ui runner provider-budget anthropic-budget postgresql hatchet hatchet-gateway turnstile egress; do systemctl show -p Id -p ActiveState -p NRestarts debateai-preview-$U | tr '\n' ' '; echo; done
AV=$(df --output=avail -BG / | tail -1 | tr -dc 0-9); echo "disk free ${AV} GB"
[ "$AV" -ge 15 ] || { echo "TA0_NOT_DONE: less than 15 GB free"; exit 1; }
# The transition's own facts.
SV=$(systemctl --version | head -n 1 | awk '{print $2}'); echo "systemd $SV, $(/usr/bin/caddy version | head -n 1), $(curl --version | head -n 1 | cut -d' ' -f1-2)"
[ "$SV" -ge 254 ] || { echo "TA0_NOT_DONE: systemd is older than 254 (RestartMode=direct, MemoryPeak): ask"; exit 1; }
TSU=$(systemctl show -p TimeoutStopUSec --value debateai-preview-api); echo "API TimeoutStopUSec $TSU"
case "$TSU" in 3[0-9]s|[4-9][0-9]s|1min*|2min*) ;; *) echo "TA0_NOT_DONE: the API's stop timeout leaves no room for the 25 s stop recorder: ask"; exit 1;; esac
for K in api:REGISTER_VERSION api:API_PORT api:MAIL_SENDMAIL_PATH runner:REGISTER_VERSION runner:RUNNER_WORKER_ID runner:HATCHET_WORKER_NAME ui:PORT ui:DIALECTICAL_API_BASE; do
  [ "$(grep -c "^${K#*:}=" "$E/${K%%:*}.env")" = 1 ] || { echo "TA0_NOT_DONE: ${K%%:*}.env does not hold ${K#*:} exactly once (release-env.mjs derive changes it in place)"; exit 1; }
done
diff <(grep -E '^(PREVIEW_PROVIDER_TEST_CONFIG_JSON|PREVIEW_TEAM_USER_IDS_JSON)=' "$E/api.env") <(grep -E '^(PREVIEW_PROVIDER_TEST_CONFIG_JSON|PREVIEW_TEAM_USER_IDS_JSON)=' "$E/runner.env") >/dev/null || { echo "TA0_NOT_DONE: api.env and runner.env differ in the preview configuration or the team (SAME_API_RUNNER)"; exit 1; }
[ "$(systemctl cat debateai-preview-ui | grep -v '^[[:space:]]*#' | grep -c 'auth-dev-v1/api\.env' || true)" = 0 ] || { echo "TA0_NOT_DONE: the website unit names api.env (the template would keep it): ask"; exit 1; }
HARD=$(grep -rlE '^(Requires|BindsTo|Requisite|PartOf|Upholds)=.*debateai-preview-(api|ui|runner)\.service' /etc/systemd/system 2>/dev/null | grep -vE '^/etc/systemd/system/debateai-preview-(api|ui|runner)\.service(\.d/.*)?$' || true)
[ -z "$HARD" ] || { echo "$HARD"; echo "TA0_NOT_DONE: another unit hard-depends on a fixed unit (above): ask"; exit 1; }
[ "$(stat -c '%a %U' "$C")" = "644 root" ] || { echo "TA0_NOT_DONE: the Caddyfile is not root-owned 0644"; exit 1; }
case "$(stat -c '%a %U' "$EDGE")" in "600 root"|"640 root") ;; *) echo "TA0_NOT_DONE: the edge secret is not root-owned 0600 or 0640"; exit 1;; esac
[ "$(stat -c '%a %U:%G' /root/preview-archive)" = "700 root:root" ] || { echo "TA0_NOT_DONE: /root/preview-archive is not root-only 0700 (the receipt and every copy live there)"; exit 1; }
[ -z "$(ss -ltnH '( sport = :3090 or sport = :3200 or sport = :3201 )')" ] || { echo "TA0_NOT_DONE: something listens on 3090, 3200 or 3201"; exit 1; }
# The boot target's drop-in folder is shared: the Anthropic gate's 50-anthropic-gate.conf lives there (README-anthropic.md,
# "Switch it on"). Only the switch's own file must not exist yet; the folder and the gate's file stay as they are.
[ ! -e /etc/systemd/system/debateai-preview.target.d/60-current-release.conf ] || { echo "TA0_NOT_DONE: debateai-preview.target.d/60-current-release.conf exists already (look first)"; exit 1; }
# The switch's writer (release-switch.mjs, ensureDirectory) writes that file only into a root-owned 0755 folder that is no link.
[ "$(stat -c '%F %U %a' /etc/systemd/system/debateai-preview.target.d)" = "directory root 755" ] && [ "$(realpath /etc/systemd/system/debateai-preview.target.d)" = /etc/systemd/system/debateai-preview.target.d ] || { echo "TA0_NOT_DONE: the boot target's drop-in folder is not root 0755 (the switch's writer refuses it): ask"; exit 1; }
CF=$(psqlq "SHOW config_file") || { echo "TA0_NOT_DONE: SHOW config_file is unreadable (nothing written yet)"; exit 1; }
case "$CF" in /etc/debateai-v3-preview/postgresql/*) ;; *) echo "TA0_NOT_DONE: the PostgreSQL config is not under /etc/debateai-v3-preview/postgresql (the cold copy would not hold it): ask"; exit 1;; esac
[ "$(psqlq "SHOW max_connections")" = 200 ] && [ "$(psqlq "SELECT sourcefile FROM pg_settings WHERE name = 'max_connections'")" = "$CF" ] && [ "$(grep -cE '^[[:space:]]*max_connections[[:space:]]*=' "$CF")" = 1 ] && [ "$(grep -cE '^max_connections = 200([^0-9]|$)' "$CF")" = 1 ] || { echo "TA0_NOT_DONE: max_connections is not set by exactly one line 'max_connections = 200' of $CF (TB2 changes that one line): ask"; exit 1; }
install -d -o root -g root -m 0700 "$P"
umask 077
for SVC in api ui runner; do systemctl cat "debateai-preview-$SVC.service" > "$P/$SVC.cat"; systemctl show "debateai-preview-$SVC.service" > "$P/$SVC.show"; done
cp -p "$C" "$P/Caddyfile.live"
printf '%s\n' "$CF" > "$P/pg-config-file"
echo "max_connections $(psqlq "SHOW max_connections"), reserved $(psqlq "SELECT current_setting('superuser_reserved_connections')||'+'||coalesce(current_setting('reserved_connections', true), '0')"), config $CF" | tee "$P/pg-limits"
echo "role connection limits:"; psqlq "SELECT rolname||' '||rolconnlimit FROM pg_roles WHERE rolname LIKE 'debateai%' ORDER BY 1" | tee "$P/pg-role-limits"
echo "connections in use, by login:"; psqlq "SELECT coalesce(usename, '(none)')||' '||count(*) FROM pg_stat_activity WHERE backend_type = 'client backend' GROUP BY usename ORDER BY 1" | tee "$P/pg-connections"
echo "databases of this cluster:"; psqlq "SELECT datname FROM pg_database WHERE NOT datistemplate ORDER BY 1" | tee "$P/pg-databases"
if grep -qx hatchet "$P/pg-databases"; then echo "HATCHET_DATABASE_IN_THIS_CLUSTER yes"; else echo "HATCHET_DATABASE_IN_THIS_CLUSTER no"; fi
if grep -qx hatchet "$P/pg-databases"; then if runuser -u postgres -- /usr/lib/postgresql/18/bin/psql -h /run/debateai-v3-preview/postgresql -p 5434 -d hatchet -XAt -c 'SELECT 1' >/dev/null 2>&1; then echo "HATCHET_DATABASE_ADMIN_CONNECT yes"; else echo "HATCHET_DATABASE_ADMIN_CONNECT no"; fi; fi
for U in api:2147483648 ui:1073741824 runner:3221225472; do
  MP=$(systemctl show -p MemoryPeak --value "debateai-preview-${U%%:*}"); echo "${U%%:*} MemoryPeak $MP (new cap ${U#*:})" | tee -a "$P/memory"
  case "$MP" in ''|*[!0-9]*) ;; *) [ "$MP" -lt "${U#*:}" ] || { echo "TA0_NOT_DONE: the ${U%%:*}'s memory peak reaches its new MemoryMax: ask"; exit 1; };; esac
done
grep '^MemAvailable:' /proc/meminfo | tee -a "$P/memory"
echo "files under /etc/systemd/system naming a fixed unit:"; { grep -rlE 'debateai-preview-(api|ui|runner)\.service' /etc/systemd/system 2>/dev/null || true; } | sort | tee "$P/fixed-unit-mentions"
echo "links to a fixed unit:"; find /etc/systemd/system -path '*.wants/*' \( -name debateai-preview-api.service -o -name debateai-preview-ui.service -o -name debateai-preview-runner.service \) | sort | tee "$P/fixed-unit-links"
# A baseline: R19's three live units pass systemd-analyze verify (TB5 and TB6 verify T's units the same way).
systemd-analyze verify /etc/systemd/system/debateai-preview-api.service /etc/systemd/system/debateai-preview-ui.service /etc/systemd/system/debateai-preview-runner.service > "$P/verify-r19.txt" 2>&1 || { cut -c1-300 "$P/verify-r19.txt"; echo "TA0_NOT_DONE: systemd-analyze verify refuses R19's own live units (above), so TB6's verify of T's instances could not pass either: ask"; exit 1; }
echo "systemd-analyze verify of R19's three units: OK"
# The default migration reader (release-check.mjs, release-artifacts.mjs) reads a migration only when every folder from
# it up to its release folder is root's, not group- or world-writable and no link: read that path in R19's API folder.
RAPI=$(jq -r .services.api.sourceRoot "$LOCK")
[ "$(realpath "$RAPI")" = "$RAPI" ] || { echo "TA0_NOT_DONE: R19's API folder is reached through a link (the migration reader refuses that): ask"; exit 1; }
# The boot target: TB5 replaces the file with T's copy (no fixed API or website). A line of the live file that R19's own
# copy does not have (a Wants= added by hand) would be lost there: ask first. The drop-ins in debateai-preview.target.d stay.
LT=/etc/systemd/system/debateai-preview.target; RT=$RAPI/dialectical-engine/deploy/preview-lifecycle/v1/systemd/debateai-preview.target
[ -f "$LT" ] && [ -f "$RT" ] || { echo "TA0_NOT_DONE: the live debateai-preview.target or R19's copy of it is missing: ask ($P exists: move it aside)"; exit 1; }
unitlines() { grep -vE '^[[:space:]]*(#|$)' "$1" | LC_ALL=C sort -u; }
XT=$(LC_ALL=C comm -13 <(unitlines "$RT") <(unitlines "$LT"))
[ -z "$XT" ] || { echo "$XT"; echo "TA0_NOT_DONE: the live debateai-preview.target has a line R19's copy does not (above); TB5 replaces the file with T's and would lose it: ask ($P exists: move it aside)"; exit 1; }
echo "lines of R19's boot target the live one lacks (T's copy has them, except the fixed API and website): $(LC_ALL=C comm -23 <(unitlines "$RT") <(unitlines "$LT") | tr '\n' ';')"
cp -p "$LT" "$P/debateai-preview.target.live"
echo "boot target drop-ins (they stay): $(find /etc/systemd/system/debateai-preview.target.d -maxdepth 1 -name '*.conf' -printf '%f ' 2>/dev/null || true)" | tee "$P/target-dropins"
RM=$(find "$RAPI/dialectical-engine/migrations" -maxdepth 1 -type f -name '*.sql' | LC_ALL=C sort | tail -n 1)
[ -n "$RM" ] || { echo "TA0_NOT_DONE: no migration file in R19's API folder"; exit 1; }
D=$(dirname "$RM"); while :; do SM=$(stat -c '%F %U %a' "$D"); echo "reader path: $D $SM" | tee -a "$P/reader-path"; case "$SM" in "directory root "*) ;; *) echo "TA0_NOT_DONE: $D is not a root-owned folder (the migration reader refuses it): ask"; exit 1;; esac; [ $(( 8#${SM##* } & 8#022 )) = 0 ] || { echo "TA0_NOT_DONE: $D is group- or world-writable (the migration reader refuses it): ask"; exit 1; }; [ "$D" = "$RAPI" ] && break; [ "$D" != / ] || { echo "TA0_NOT_DONE: the migration is not inside R19's API folder: ask"; exit 1; }; D=$(dirname "$D"); done
[ "$(stat -c '%F %U %a %h' "$RM")" = "regular file root 644 1" ] || { echo "TA0_NOT_DONE: $RM is not a root-owned 0644 file with one link: ask"; exit 1; }
# D5's chain child (release-artifacts.mjs database-ahead, from T+1's SB5) runs as nobody, from the verified release
# folder, through that folder's own tsx loader: nobody must run node with it and read the folder.
getent passwd nobody >/dev/null || { echo "TA0_NOT_DONE: there is no nobody account (the database-ahead child runs as nobody): ask"; exit 1; }
NB=$(cd "$RAPI/dialectical-engine" && runuser -u nobody -- /usr/bin/env -i PATH=/opt/debateai-toolchain/node-v26.8.2-linux-x64/bin:/usr/bin:/bin TSX_DISABLE_CACHE=1 TSX_TSCONFIG_PATH="$RAPI/dialectical-engine/tsconfig.json" /opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node --import "$RAPI/dialectical-engine/node_modules/tsx/dist/loader.mjs" --input-type=module -e "process.stdout.write('ok')" 2>&1 || true)
[ "$NB" = ok ] || { echo "$NB" | cut -c1-300; echo "TA0_NOT_DONE: nobody cannot run node with a release folder's own tsx loader (above): ask"; exit 1; }
UR=$(cd / && runuser -u nobody -- /usr/bin/find "$RAPI/dialectical-engine/packages/db/src" "$RAPI/dialectical-engine/migrations" "$RAPI/dialectical-engine/tsconfig.json" ! -readable -print 2>&1 | head -n 5 || true)
[ -z "$UR" ] || { echo "$UR"; echo "TA0_NOT_DONE: nobody cannot read part of a release folder (above): ask"; exit 1; }
echo "nobody runs a release folder's tsx loader and reads its database code: OK"
# Facts the retirement tools rely on (Linux only).
JX=0; JO=$(journalctl -u debateai-preview-alert@ta0-probe-none.service --since=-1min -q -o cat --no-pager) || JX=$?
echo "journalctl -q for a unit with no entries: exit $JX, ${#JO} bytes"
[ "$JX" = 0 ] && [ -z "$JO" ] || { echo "TA0_NOT_DONE: journalctl -q does not exit 0 with no output for a unit with no entries (the retirement receipt relies on it): ask"; exit 1; }
SX=0; SL=$(systemctl show -p LoadState --value debateai-preview-ta0-probe-none.timer) || SX=$?
echo "systemctl show of a unit that does not exist: LoadState=$SL, exit $SX"
echo "PID 1's 'deactivated successfully' line for the backup service: $(journalctl -u debateai-preview-backup.service MESSAGE_ID=7ad2d189f7e94e70a38c781354912448 -n 1 -o json --output-fields=MESSAGE_ID,UNIT,INVOCATION_ID,_PID -q --no-pager | jq -c '{pid: ._PID, unit: .UNIT, invocation: (.INVOCATION_ID | type == "string")}' || true)"
echo "start lines in the API's current invocation: $(journalctl -u debateai-preview-api _SYSTEMD_INVOCATION_ID="$(systemctl show -p InvocationID --value debateai-preview-api)" -o cat -q --no-pager | grep -c '^PREVIEW_API_STARTED ' || true)"
echo "alert units seen in the journal: $(journalctl -F _SYSTEMD_UNIT 2>/dev/null | grep -c '^debateai-preview-alert@' || true)"
PU=debateai-ta0-probe-$(date -u +%Y%m%d%H%M%S)
systemd-run --quiet --unit="$PU" --on-calendar='2099-01-01 00:00:00 UTC' --timer-property=Persistent=true /bin/true
sleep 2
if [ -e "/var/lib/systemd/timers/stamp-$PU.timer" ]; then echo "STAMP_AT_START yes" | tee "$P/timer-stamp"; else echo "STAMP_AT_START no" | tee "$P/timer-stamp"; fi
systemctl stop "$PU.timer" || true
echo TA0_DONE
```

How to read what it printed:
- `waiting debates` must be 0 at TB1; a number now only tells you to pick another quiet hour.
- `HATCHET_DATABASE_IN_THIS_CLUSTER no` means Hatchet's database lives outside this cluster: the online backup of later
  uploads (SB7) would not hold it. Tell the owner.
- `HATCHET_DATABASE_ADMIN_CONNECT no` means the postgres administrator may not connect to Hatchet's database (its
  `pg_hba.conf` line names only `postgres,debateai`), so SB7's online backup would stop with `DUMP_FAILED` (R21 did).
  Nothing to do for T; tell the owner: SB4 and SB7 refuse until that line also names `hatchet` ("What R21 needed",
  under SB7).
- The role limits, the connections in use and the memory lines are the numbers the connection budget (320, at least
  120 free during a switch) and the caps (runner 3G, API 2G, website 1G) were set from: show them to the owner.
- The two lists under `/etc/systemd/system` name every file and link that still mentions a fixed unit. TB5 moves the
  links aside with the units; an `After=` or `Wants=` of a unit that is gone is harmless (the hard dependencies were
  refused above).
- `boot target drop-ins (they stay)` lists what already lives in `debateai-preview.target.d` (on the live preview the
  Anthropic gate's `50-anthropic-gate.conf`). T adds only `60-current-release.conf` there (TB6's seed); TB5 replaces only
  the file `debateai-preview.target`, and rbB-T moves only those two of T's back out.
- PID 1's line must show `pid` `"1"`, the backup unit and `invocation` `true` (the receipt's journal evidence); the start
  line count must be at least 1 (the switch reads start lines the same way). If either is missing, tell the owner
  before TB1.
- `reader path` lists owner and mode of every folder from a migration up to R19's API folder: the staging makes every
  release folder the same way, so a newer release's migrations will be readable by the release check and the
  database-ahead tool. The `nobody` line proves the database-ahead child can run there (it never runs as root).
- `STAMP_AT_START yes`: a reboot that skips a backstop time still fires it at the next boot. `no`: that catch-up is not
  proven on this systemd; after a reboot during a drain, run `systemctl start debateai-preview-runner-retire@<label>.service`
  by hand once the backstop time has passed (`release-check.mjs status` shows which release drains). Either way, after
  a reboot during a drain no runner runs until SB14b starts them.

### TA1. Names, the archive `$S` and the copies the way back needs

A1's names file, plus T's own names: its release key, its slot (A), its per-release native plan, the tool wrappers and
the edge helpers. `AU` and `AGRP` are written in as values: after TB5 the fixed API unit they were read from is gone.

```sh
set -euo pipefail
# TA1: T's names file, its archive folder S, the copies the way back needs, and TA0's captures moved into S/preflight.
NN=rNN                                                    # T's number, the same as in TA0
REV='<the full 40-character dev commit>'                  # on the Mac: git fetch origin dev && git rev-parse refs/remotes/origin/dev
OSTORE='<the pnpm store the live release installed from>'
LOCK=/etc/debateai-v3-preview/lifecycle/release-lock.json; E=/etc/debateai-v3-preview/auth-dev-v1; ONP=$E/native-plan.json
NAMES=/root/preview-archive/$NN-names.sh; SP=/root/preview-archive/$NN-S.txt; P=/root/preview-archive/$NN-preflight
psqlq() { runuser -u postgres -- /usr/lib/postgresql/18/bin/psql -h /run/debateai-v3-preview/postgresql -p 5434 -d debateai -XAt -c "$1"; }
[ ! -e "$NAMES" ] && [ ! -e "$SP" ] || { echo "TA1_NOT_DONE: $NAMES or $SP exists (look first)"; exit 1; }
[ -s "$P/api.show" ] && [ -s "$P/ui.show" ] && [ -s "$P/runner.show" ] && [ -s "$P/Caddyfile.live" ] && [ -s "$P/pg-config-file" ] && [ -s "$P/debateai-preview.target.live" ] || { echo "TA1_NOT_DONE: TA0's captures are missing (TA0 first)"; exit 1; }
printf '%s\n' "$NN" | grep -qxE 'r[0-9]+' && printf '%s\n' "$REV" | grep -qxE '[0-9a-f]{40}' || { echo "TA1_NOT_DONE: NN or REV is not filled in"; exit 1; }
[ -d "$OSTORE/v11" ] || { echo "TA1_NOT_DONE: OSTORE is not a pnpm store"; exit 1; }
[ "$(jq -r '.schema // "none"' "$LOCK")" != preview-lifecycle-release-lock-v2 ] || { echo "TA1_NOT_DONE: the lock is already v2: T is done"; exit 1; }
OCAPI=$(jq -r .services.api.sourceRoot "$LOCK"); OCUI=$(jq -r .services.ui.sourceRoot "$LOCK"); OCRUN=$(jq -r .services.runner.sourceRoot "$LOCK")
OREV=$(jq -r .services.api.sourceRevision "$LOCK"); OLABEL=${OCAPI#/opt/debateai-v3-preview/releases/auth-dev-candidate-}; OLABEL=${OLABEL%-api}
OPLANS=$(dirname "$(jq -r .services.api.basePlan.path "$LOCK")")
[ "$OCUI" = "/opt/debateai-v3-preview/releases/auth-dev-candidate-$OLABEL-ui" ] && [ "$OCRUN" = "/opt/debateai-v3-preview/releases/auth-dev-candidate-$OLABEL-runner" ] && [ "$(jq -r '[.services[].sourceRevision] | unique | length' "$LOCK")" = 1 ] || { echo "TA1_NOT_DONE: the lock's three services are not one release"; exit 1; }
for F in api ui runner; do [ "$(jq -r ".services.$F.basePlan.path" "$LOCK")" = "$OPLANS/$F-launch.json" ] || { echo "TA1_NOT_DONE: the lock's $F plan is not in $OPLANS"; exit 1; }; done
[ "$(jq -r .operation "$ONP")" = verify ] && [ "$(jq -r .sourceRevision "$ONP")" = "$OREV" ] && [ "$REV" != "$OREV" ] || { echo "TA1_NOT_DONE: native-plan.json is not the live release's verify plan, or REV is the live release"; exit 1; }
LABEL=${REV:0:9}-$NN-v1
printf '%s\n' "$LABEL" | grep -qxE '[a-z0-9][a-z0-9-]{0,62}[a-z0-9]' || { echo "TA1_NOT_DONE: $LABEL is not a release label of at most 64 characters"; exit 1; }
REG0=$(psqlq "SELECT register_version FROM register.register_version ORDER BY register_version DESC LIMIT 1") || { echo "TA1_NOT_DONE: the database is unreadable"; exit 1; }
KEY="r$((REG0 + 1))-${REV:0:12}"
printf '%s\n' "$KEY" | grep -qxE 'r[1-9][0-9]*-[0-9a-f]{12}' || { echo "TA1_NOT_DONE: $KEY is not a release key"; exit 1; }
AU=$(systemctl show -p User --value debateai-preview-api)
[ -n "$AU" ] && [ "$AU" != root ] || { echo "TA1_NOT_DONE: the API's user is empty or root"; exit 1; }
AGRP=$(id -gn "$AU")
[ ! -e "/opt/debateai-v3-preview/artifacts/auth-dev-$LABEL" ] && [ ! -e "/opt/debateai-v3-preview/releases/auth-dev-candidate-$LABEL-api" ] || { echo "TA1_NOT_DONE: this release's artifacts folder or folders exist"; exit 1; }
for F in "native-plan-$LABEL.json" "api-$LABEL.env" "ui-$LABEL.env" "runner-$LABEL.env"; do [ ! -e "$E/$F" ] || { echo "TA1_NOT_DONE: $E/$F exists (look first)"; exit 1; }; done
[ -d "/opt/debateai-v3-preview/artifacts/auth-dev-$OLABEL/source-reference" ] || { echo "TA1_NOT_DONE: the old release's reference clone is missing"; exit 1; }
S=/root/preview-archive/$NN-$(date -u +%Y%m%dT%H%M%SZ)
install -d -o root -g root -m 0700 "$S"
umask 077
printf '%s\n' "$S" > "$SP"
{ printf 'REV=%s\nLABEL=%s\nKEY=%s\nSLOT=A\nUIP=3100\nAPIP=3101\nOREV=%s\nOLABEL=%s\nOCAPI=%s\nOCUI=%s\nOCRUN=%s\nOPLANS=%s\nOSTORE=%s\nAU=%s\nAGRP=%s\nS=$(cat %s)\n' "$REV" "$LABEL" "$KEY" "$OREV" "$OLABEL" "$OCAPI" "$OCUI" "$OCRUN" "$OPLANS" "$OSTORE" "$AU" "$AGRP" "$SP"
  cat <<'EOF'
umask 022
RELS=/opt/debateai-v3-preview/releases
R=$RELS
ART=/opt/debateai-v3-preview/artifacts/auth-dev-$LABEL
OART=/opt/debateai-v3-preview/artifacts/auth-dev-$OLABEL
CAPI=$RELS/auth-dev-candidate-$LABEL-api
CUI=$RELS/auth-dev-candidate-$LABEL-ui
CRUN=$RELS/auth-dev-candidate-$LABEL-runner
STORE=$ART/pnpm-store
N=/opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node
L=/opt/debateai-v3-preview/operator/lifecycle-v1/dialectical-engine/deploy/preview-lifecycle/v1
TL=$CAPI/dialectical-engine/deploy/preview-lifecycle/v1
E=/etc/debateai-v3-preview/auth-dev-v1
NP=$E/native-plan-$LABEL.json
ONP=$E/native-plan.json
LOCK=/etc/debateai-v3-preview/lifecycle/release-lock.json
C=/etc/debateai-v3-preview/public/Caddyfile
EDGE=/etc/debateai-v3-preview/ui-edge.caddy.secret
HB_ON="$(jq -c '.billing="on"' /etc/debateai-v3-preview/hosted-billing-v1.json)"
GD=/opt/debateai-v3-preview/operator/deepinfra-budget-v3
PD=/var/lib/debateai-v3-preview/provider-deepinfra-authority-v3
GAN=/opt/debateai-v3-preview/operator/anthropic-budget-v1
PAN=/var/lib/debateai-v3-preview/provider-anthropic-authority-v1
rel() { /usr/bin/env -i PATH=/usr/local/bin:/usr/bin:/bin TZ=UTC /opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node "$CAPI/dialectical-engine/deploy/preview-release/v1/release-artifacts.mjs" "$@"; }
nat() { ( cd "$CAPI/dialectical-engine" && /bin/sh -c 'exec 5<&0; p=$1; shift; printf %s "$p" 5<&- | "$@" 3<&0 0<&5 5<&-' sh '{"peerUrl":"postgresql://postgres@localhost/debateai?host=/run/debateai-v3-preview/postgresql&port=5434"}' /usr/sbin/runuser -u postgres -- /usr/bin/env -i PATH=/opt/debateai-toolchain/node-v26.8.2-linux-x64/bin:/usr/local/bin:/usr/bin:/bin LANG=C.UTF-8 LC_ALL=C.UTF-8 TZ=UTC /opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node "$CAPI/dialectical-engine/deploy/preview-auth-dev/v1/native-operator.mjs" --credential-fd 3 < /dev/null > "$1" ); echo "exit $?"; }
put() { install -o root -g root -m 0644 "$1" "$NP.new" && mv "$NP.new" "$NP" && cmp "$1" "$NP"; }
psqlq() { runuser -u postgres -- /usr/lib/postgresql/18/bin/psql -h /run/debateai-v3-preview/postgresql -p 5434 -d debateai -XAt -c "$1"; }
pre() { /usr/bin/env -i PATH=/usr/sbin:/usr/bin:/sbin:/bin /opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node "$L/prestart.mjs" "$@"; }
lc() { /usr/bin/env -i PATH=/usr/sbin:/usr/bin:/sbin:/bin /opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node "$L/$1" "${@:2}"; }
tl() { /usr/bin/env -i PATH=/usr/sbin:/usr/bin:/sbin:/bin /opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node "$TL/$1" "${@:2}"; }
cslots() { /usr/bin/env -i PATH=/usr/local/bin:/usr/bin:/bin TZ=UTC /opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node "$CAPI/dialectical-engine/deploy/preview-release/v1/caddy-slots.mjs" "$@"; }
cad() { systemd-run --quiet --pipe --wait --collect -p EnvironmentFile=/etc/debateai-v3-preview/public/caddy.env /usr/bin/caddy "$@"; }
readyz() { curl -s -m 5 -w '\n%{http_code}' "http://127.0.0.1:$1/readyz" || true; }
edgekey() { { curl -s -m 15 -o /dev/null -D - http://127.0.0.1:3090/readyz || true; } | tr -d '\r' | awk 'NR == 1 { s = $2 } tolower($1) == "x-debateai-release:" { k = $2 } END { print (s == "" ? "000" : s) " " (k == "" ? "none" : k) }'; }
gs() { /usr/bin/python3 -I "$1/preview_budget_authority.py" status --private "$2"; }
EOF
} > "$NAMES"
chmod 0600 "$NAMES" "$SP"
. "$NAMES"
umask 077
cp -p "$E/api.env" "$S/api.env.before"; cp -p "$E/runner.env" "$S/runner.env.before"; cp -p "$E/ui.env" "$S/ui.env.before"
chmod 0600 "$S/api.env.before" "$S/runner.env.before" "$S/ui.env.before"
cp -p "$LOCK" "$S/release-lock.before.json"
cp -a "$ONP" "$S/native-plan.before.json"
jq -r '.services.api.basePlan.path, .services.ui.basePlan.path, .services.runner.basePlan.path' "$LOCK" > "$S/old-plans.txt"
# The debateai-preview-* glob does not match debateai-preview.target: the boot target and its drop-in folder (the gate's) are named.
( cd /etc/systemd/system && tar -czf "$S/systemd-before.tgz" debateai-preview-* debateai-preview.target debateai-preview.target.d ) || { echo "TA1_NOT_DONE: the copy of the systemd files failed (the boot target or its drop-in folder is missing?): ask (the names file and S exist: move them aside before running TA1 again)"; exit 1; }
psqlq "SELECT count(*)||'|'||max(name) FROM public.debateai_schema_migration" > "$S/ledger-before"
psqlq "SELECT register_version FROM register.register_version ORDER BY register_version DESC LIMIT 1" > "$S/register-before"
mv "$P" "$S/preflight"
umask 022
cmp -s "$S/native-plan.before.json" "$ONP" && cmp -s "$S/release-lock.before.json" "$LOCK" && cmp -s "$S/api.env.before" "$E/api.env" && cmp -s "$S/runner.env.before" "$E/runner.env" && cmp -s "$S/ui.env.before" "$E/ui.env" || { echo "TA1_NOT_DONE: a copy differs from the live file"; exit 1; }
echo "S=$S ART=$ART; T is $LABEL, key $KEY, slot A; the old release is $OLABEL, its plans in $OPLANS; ledger $(cat "$S/ledger-before"), register $(cat "$S/register-before")"
echo TA1_DONE
```

### TA2–TA7. Package, dependencies, manifests, builds, verify

A2, A3 and A4–A7 of "A normal release on a hosted base", unchanged: their scripts read this names file. A5 and A6 take
`KEY` from the names file (it is the same `r<register + 1>-<12 hex of REV>` A5 computes). A7 must print six
`PREVIEW_RELEASE_VERIFIED` lines naming `REV`. A2 lists the new migrations (T brings 0123 and the other database steps
of the side-by-side build) and the changed gate and lifecycle files (TA10, TB5).

### TA8. The register plan and its proposal, in T's own native-plan file

`native-plan.json` stays R19's verify plan: T's native operator reads `native-plan-$LABEL.json` only, so the plan goes
there, and nothing has to be stopped or put back while `nat` runs.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# TA8: the plan (billing-on inputs, the live checker) and the native operator's proposal, in T's own native-plan file.
REG0=$(cat "$S/register-before")
[ "$(jq -r .billing <<<"$HB_ON")" = on ] || { echo "TA8_NOT_DONE: HB_ON is not the billing-on JSON"; exit 1; }
cmp -s "$S/native-plan.before.json" "$ONP" || { echo "TA8_NOT_DONE: the live native-plan.json moved since TA1"; exit 1; }
[ ! -e "$NP" ] || { echo "TA8_NOT_DONE: $NP exists (look first)"; exit 1; }
[ ! -e "$ART/native-plan-plan.json" ] && [ ! -e "$ART/register-proposal.json" ] || { echo "TA8_NOT_DONE: an earlier plan or proposal exists (look first)"; exit 1; }
rel native-plan --operation plan --from "$S/native-plan.before.json" --source-manifest "$ART/candidate-api-source.json" --checker deepseek --deepseek-enabled-on-gate yes --hosted-billing "$HB_ON" --out "$ART/native-plan-plan.json" || { echo "TA8_NOT_DONE: the release tool refused the plan"; exit 1; }
[ "$(jq -r .operation "$ART/native-plan-plan.json")" = plan ] && [ "$(jq -r '.hostedBilling.billing // "none"' "$ART/native-plan-plan.json")" = on ] && [ "$(jq -r .sourceRoot "$ART/native-plan-plan.json")" = "$CAPI" ] || { echo "TA8_NOT_DONE: the plan is not T's billing-on plan"; exit 1; }
put "$ART/native-plan-plan.json" || { echo "TA8_NOT_DONE: put of the plan failed"; exit 1; }
OUT=$(nat "$ART/register-proposal.json"); echo "nat: $OUT"
[ "$OUT" = "exit 0" ] || { head -c 2000 "$ART/register-proposal.json"; echo; echo "TA8_NOT_DONE: the native operator refused the plan"; exit 1; }
cmp -s "$S/native-plan.before.json" "$ONP" || { echo "TA8_NOT_DONE: the live native-plan.json moved"; exit 1; }
[ "$(jq -r .baseRegisterVersion "$ART/register-proposal.json")" = "$REG0" ] || { echo "TA8_NOT_DONE: the proposal is not based on register $REG0"; exit 1; }
sha256sum "$ART/native-plan-plan.json" "$ART/register-proposal.json" > "$S/plan-proposal.sha256"
jq -c '{baseRegisterVersion,addedKeys,changedKeys,removedKeys,deltaSha256}' "$ART/register-proposal.json"
echo TA8_DONE
```

### TA9. The owner reads the delta

A9, unchanged. The owner's yes before TB1 names the printed `deltaSha256`.

### TA10. Gate files

A10, unchanged. If A2 listed a changed gate file (T carries B13's change of `preview_budget_authority.py`: the gate
names two more refusals, so its file hash changes and each gate's GO is written again at install), the gate is
redeployed right before the downtime, as TB0g (after TB0, at the same quiet moment, so the downtime does not hold it).
R19 reads the two new refusals exactly as it reads a stop today, so the new gate is safe for R19 and for rbA-T.

### TA-units. The API and website templates

`unit-templates.mjs render` copies R19's live units (as TA0 captured them) into the template files, changing only the
env file path to the instance's own file (`…/<service>-%i.env`), on every line that names it (`EnvironmentFile=` and
any other, such as `ReadOnlyPaths=`), and leaving out the base unit's `[Install]`, the old `50-lifecycle.conf` (the
repo's `@.service.d/50-lifecycle.conf` replaces it) and the old release drop-in (each instance gets its own). It refuses
any line that still names something of one release: another service's env file, port 3100 or 3101,
`lifecycle-current`, a fixed unit name (except the website's own lines on the fixed API: see the note below), or an
instance specifier. The script then makes the same two changes to each
live file itself (the path, and the base unit's `[Install]` left out) and requires the result to equal the template
byte for byte. The owner reads the file list and the changed lines it prints.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# TA-units: the API and website templates rendered from R19's live units into S/templates. Nothing is installed (TB5 does).
UD=/etc/systemd/system
noinst() { awk '{ t = $0; sub(/^[ \t\r]+/, "", t); sub(/[ \t\r]+$/, "", t) } t ~ /^\[/ { inst = (t == "[Install]") } !inst'; }
for SVC in api ui; do [ ! -e "$S/templates/$SVC" ] || { echo "TA_UNITS_NOT_DONE: $S/templates/$SVC exists (look first)"; exit 1; }; done
for SVC in api ui; do cmp -s <(systemctl cat "debateai-preview-$SVC.service") "$S/preflight/$SVC.cat" || { echo "TA_UNITS_NOT_DONE: the live $SVC unit changed since TA0: ask"; exit 1; }; done
# systemctl show prints EnvironmentFiles, BindPaths, BindReadOnlyPaths, TemporaryFileSystem and DeviceAllow once per entry
# (unit-templates.mjs reads them as lists). Any other property TB6's compare reads, printed twice, would stop TB6 inside
# the downtime: it stops here instead. ONE is that list (the guide test holds it to unit-templates.mjs).
ONE='Id LoadState User Group SupplementaryGroups ProtectSystem ProtectHome PrivateTmp PrivateDevices ProtectProc ProcSubset NoNewPrivileges RestrictAddressFamilies IPAddressAllow IPAddressDeny ReadWritePaths ReadOnlyPaths InaccessiblePaths CapabilityBoundingSet AmbientCapabilities SystemCallFilter SystemCallArchitectures RestrictNamespaces RestrictSUIDSGID LockPersonality MemoryDenyWriteExecute UMask LimitNOFILE LimitCORE TasksMax Environment UnsetEnvironment PassEnvironment KillMode TimeoutStopUSec Restart RestartUSec StartLimitBurst StartLimitIntervalUSec ProtectKernelTunables ProtectKernelModules ProtectKernelLogs ProtectControlGroups ProtectClock ProtectHostname RestrictRealtime StateDirectory RuntimeDirectory PrivateNetwork PrivateUsers DevicePolicy RestrictFileSystems NoExecPaths ExecPaths SocketBindAllow SocketBindDeny LogsDirectory'
for SVC in api ui; do
  echo "$SVC.show, one line per entry: $(for K in EnvironmentFiles BindPaths BindReadOnlyPaths TemporaryFileSystem DeviceAllow; do printf '%s %s, ' "$K" "$(grep -c "^$K=" "$S/preflight/$SVC.show" || true)"; done)"
  DUP=$(cut -d= -f1 "$S/preflight/$SVC.show" | LC_ALL=C sort | uniq -d | grep -xF -f <(tr ' ' '\n' <<<"$ONE") || true)
  [ -z "$DUP" ] || { echo "$DUP"; echo "TA_UNITS_NOT_DONE: $SVC.show holds a one-value property twice (above): TB6's compare would refuse it: ask"; exit 1; }
done
install -d -o root -g root -m 0700 "$S/templates" "$S/templates/api" "$S/templates/ui"
for SVC in api ui; do
  RT=$(tl unit-templates.mjs render --service "$SVC" --cat "$S/preflight/$SVC.cat" --out "$S/templates/$SVC" 2>&1) || { echo "$RT"; echo "TA_UNITS_NOT_DONE: the $SVC template was refused (the line above names the file and line): ask"; exit 1; }
  echo "$RT"
done
for SVC in api ui; do
  T=$S/templates/$SVC
  echo "== $SVC: the live drop-ins left out:"
  for F in "$UD/debateai-preview-$SVC.service.d"/*.conf; do [ -e "$F" ] || continue; [ -e "$T/debateai-preview-$SVC@.service.d/$(basename "$F")" ] || basename "$F"; done
  echo "== $SVC: the changed lines (the env file path on every line that names it, and the base unit's [Install] left out):"
  OTHER=0
  for F in "$T/debateai-preview-$SVC@.service" "$T/debateai-preview-$SVC@.service.d"/*.conf; do
    [ -e "$F" ] || continue
    case "$F" in *.conf) SRC=$UD/debateai-preview-$SVC.service.d/$(basename "$F"); CUT=cat;; *) SRC=$UD/debateai-preview-$SVC.service; CUT=noinst;; esac
    diff "$SRC" "$F" | grep -E '^[<>]' || true
    cmp -s <(sed "s#$E/$SVC.env#$E/$SVC-%i.env#g" "$SRC" | "$CUT") "$F" || { echo "   $(basename "$F") differs beyond the env path and the [Install] section"; OTHER=$((OTHER + 1)); }
  done
  [ "$OTHER" = 0 ] || { echo "TA_UNITS_NOT_DONE: $OTHER file(s) of the $SVC template differ from the live files beyond render's two changes: ask"; exit 1; }
done
echo TA_UNITS_DONE
```

Note (R20, 2026-10-22): the live website unit carried `After=debateai-preview-api.service` and
`Requires=debateai-preview-api.service`. The older tool refused them as a fixed unit name, and the owner approved
rendering from a copy without those two lines. The tool now leaves such a website line out itself (an `After=`,
`Requires=`, `Wants=` or `BindsTo=` line whose only value is the fixed API), because the repo's
`debateai-preview-ui@.service.d/50-lifecycle.conf` binds each website to its own release's API. The script's
byte-for-byte check above still counts those left-out lines as a difference, so on a live website unit that has them it
stops with `TA_UNITS_NOT_DONE`: the owner reads the two lines in the printed diff and decides, as on R20.

Expect two `PREVIEW_UNIT_TEMPLATE_RENDERED` lines, each listing `debateai-preview-<service>@.service` and the copied
drop-ins (for the API: the hosted egress drop-in, the old nine-z drop-in and, from H9, the billing notice spool
drop-in), then for each service its left-out drop-ins (`50-lifecycle.conf`, `zzzzzzzzzz-lifecycle-release.conf`), every
line naming `…/<service>.env` (the `EnvironmentFile=` lines, and others such as `ReadOnlyPaths=`) going to
`…/<service>-%i.env`, and the base unit's `[Install]` lines left out. A line `… differs beyond the env path and the
[Install] section` stops the step.

### TA-caddy. The two-slot Caddyfile

`caddy-slots.mjs transform` writes the changed copy into `$S` (never the live file): every
`reverse_proxy 127.0.0.1:3100 {` (the notify handle's and the main route's) becomes a two-slot proxy importing the
shared health rules, the main route's block starts with `respond /readyz 404` (the public route never answers readiness:
every request it proxies carries the edge secret), and the loopback listener 127.0.0.1:3090 is appended (GET `/readyz`
only, everything else 404). The handler order check leaves out that one `/readyz` route and checks it on its own.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# TA-caddy: the two-slot Caddyfile in S, validated and read back through caddy adapt. The live file and Caddy are not touched.
[ ! -e "$S/Caddyfile.two-slot" ] || { echo "TA_CADDY_NOT_DONE: $S/Caddyfile.two-slot exists (a refused run's file stays: move it aside first)"; exit 1; }
cmp -s "$C" "$S/preflight/Caddyfile.live" || { echo "TA_CADDY_NOT_DONE: the live Caddyfile changed since TA0: ask"; exit 1; }
TR=$(cslots transform --in "$C" --out "$S/Caddyfile.two-slot" 2>&1) || { echo "$TR"; echo "TA_CADDY_NOT_DONE: the transform refused (reason above)"; exit 1; }
echo "$TR"
[ "$(jq -r '[.event, .edgeListener] | map(tostring) | join(" ")' <<<"$TR")" = "PREVIEW_CADDY_TWO_SLOTS 3090" ] || { echo "TA_CADDY_NOT_DONE: the transform did not report the two slots"; exit 1; }
cad validate --config "$S/Caddyfile.two-slot" --adapter caddyfile >/dev/null 2>&1 || { echo "TA_CADDY_NOT_DONE: Caddy's validation refused the two-slot file (an older Caddy without health_passes or health_fails?): ask"; exit 1; }
order() { cad adapt --config "$1" --adapter caddyfile 2>/dev/null | jq -r 'walk(if type == "object" and has("routes") then .routes |= map(select([.match[]?.path[]?] != ["/readyz"])) else . end) | [.apps.http.servers[].routes[] | select(.match[0].host[0]=="v3-preview.dezbatere.ro") | .handle[] | .. | objects | select(has("handler")) | .handler] | join(" > ")'; }
O1=$(order "$C"); O2=$(order "$S/Caddyfile.two-slot")
echo "handlers, live:     $O1"; echo "handlers, two slots: $O2"
[ -n "$O2" ] && [ "$O1" = "$O2" ] || { echo "TA_CADDY_NOT_DONE: the main route's handler order changed: ask"; exit 1; }
AD=$(cad adapt --config "$S/Caddyfile.two-slot" --adapter caddyfile 2>/dev/null)
UP=$(jq -r '[.. | objects | select(.handler? == "reverse_proxy") | [.upstreams[]?.dial] | map(tostring) | join(" ")] | unique | join(",")' <<<"$AD")
RW=$(jq -r '[.. | objects | select(.handler? == "rewrite") | .uri] | unique | join(",")' <<<"$AD")
HC=$(jq -r '[.. | objects | select(has("health_checks")) | .health_checks.active | "\(.uri) passes \(.passes) fails \(.fails) secret \((.headers // {} | keys | map(ascii_downcase) | index("x-debateai-edge-secret")) != null)"] | unique | join(",")' <<<"$AD")
LI=$(jq -r '[.apps.http.servers[] | .listen[]? | select(test(":3090$"))] | join(",")' <<<"$AD")
PR=$(jq -r '[.apps.http.servers[].routes[] | select(.match[0].host[0]=="v3-preview.dezbatere.ro") | .. | objects | select(has("handle") and [.match[]?.path[]?] == ["/readyz"]) | [.handle[] | "\(.handler) \(.status_code)"] | join(",")] | join(";")' <<<"$AD")
echo "upstreams: $UP; listener rewrite: $RW; health check: $HC; listener: $LI; public /readyz: $PR"
[ "$UP" = "127.0.0.1:3100 127.0.0.1:3200" ] || { echo "TA_CADDY_NOT_DONE: the proxies' upstreams are not the two slots' websites"; exit 1; }
[ "$RW" = "/readyz?" ] || { echo "TA_CADDY_NOT_DONE: the listener's rewrite is not /readyz? (the bare ? clears the query): ask"; exit 1; }
[ "$HC" = "/readyz passes 1 fails 2 secret false" ] || { echo "TA_CADDY_NOT_DONE: the health check is not /readyz, 1 pass, 2 fails, with no edge secret header: ask"; exit 1; }
[ "$LI" = "127.0.0.1:3090" ] || { echo "TA_CADDY_NOT_DONE: the readiness listener is not 127.0.0.1:3090 only: ask"; exit 1; }
[ "$PR" = "static_response 404" ] || { echo "TA_CADDY_NOT_DONE: the public route does not refuse /readyz with exactly one 404 of its own: ask"; exit 1; }
echo TA_CADDY_DONE
```

The adapted configuration holds the basic-auth hash: the script keeps it in a variable and prints only handler names,
addresses and the health-check fields. The health check carries no secret (NV-55: the website answers its readiness
to any peer), so there is nothing for `{file.…}` to fill in there. The main proxy's `header_up` still reads the file,
and whether Caddy fills it in can only be seen with Caddy running: TB7 checks it, and puts the old file back if not.

### TA-env. T's three env files

`release-env.mjs derive` copies each live file into `<service>-$LABEL.env` and changes only the values one release owns:
the site version and release key, slot A's ports, the runner's worker id and worker name, and the API's mail helper in
T's own folder. Every other line stays byte for byte, so T uses the same gates, scope, team and secrets.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# TA-env: api-, ui- and runner-<LABEL>.env derived from R19's live files for slot A and T's key. The live files are not touched.
VK=${KEY#r}; VK=${VK%%-*}
for SVC in api ui runner; do [ ! -e "$E/$SVC-$LABEL.env" ] || { echo "TA_ENV_NOT_DONE: $E/$SVC-$LABEL.env exists (a WRITE_VERIFY_FAILED file stays: move it aside first)"; exit 1; }; done
for SVC in api ui runner; do cmp -s "$S/$SVC.env.before" "$E/$SVC.env" || { echo "TA_ENV_NOT_DONE: the live $SVC.env moved since TA1"; exit 1; }; done
for SVC in api ui runner; do
  W=$(tl release-env.mjs derive --service "$SVC" --from "$E/$SVC.env" --label "$LABEL" --slot "$SLOT" --release-key "$KEY" 2>&1) || { echo "$W"; echo "TA_ENV_NOT_DONE: derive refused the $SVC file (reason above)"; exit 1; }
  echo "$W"
  [ "$(jq -r '[.event, .label, .releaseKey] | map(tostring) | join(" ")' <<<"$W")" = "PREVIEW_RELEASE_ENV_WRITTEN $LABEL $KEY" ] || { echo "TA_ENV_NOT_DONE: the $SVC file is not T's"; exit 1; }
  [ "$(stat -c '%a %U:%G' "$E/$SVC-$LABEL.env")" = "$(stat -c '%a %U:%G' "$E/$SVC.env")" ] || { echo "TA_ENV_NOT_DONE: the $SVC file's mode or owner differs from the live file's"; exit 1; }
  [ "$(grep -c "^RELEASE_KEY=$KEY\$" "$E/$SVC-$LABEL.env")" = 1 ] || { echo "TA_ENV_NOT_DONE: the $SVC file does not name $KEY once"; exit 1; }
done
for SVC in api runner; do [ "$(grep -c "^REGISTER_VERSION=$VK\$" "$E/$SVC-$LABEL.env")" = 1 ] && [ "$(grep -c '^DEBATEAI_DEPLOYMENT_MODE=hosted$' "$E/$SVC-$LABEL.env")" = 1 ] || { echo "TA_ENV_NOT_DONE: the $SVC file is not hosted on version $VK"; exit 1; }; done
[ "$(grep -c "^MAIL_SENDMAIL_PATH=$CAPI/dialectical-engine/deploy/preview-auth-dev/v1/mail-handoff.mjs\$" "$E/api-$LABEL.env")" = 1 ] || { echo "TA_ENV_NOT_DONE: the API file's mail helper is not T's"; exit 1; }
tl release-env.mjs same --labels "$LABEL" --slots "$SLOT" || { echo "TA_ENV_NOT_DONE: a SAME check of T's files is BAD (above)"; exit 1; }
for SVC in api ui runner; do cmp -s "$S/$SVC.env.before" "$E/$SVC.env" || { echo "TA_ENV_NOT_DONE: the live $SVC.env changed"; exit 1; }; done
grep -E '^(REGISTER_VERSION|RELEASE_KEY|DEBATEAI_DEPLOYMENT_MODE|MAIL_SENDMAIL_PATH|API_PORT|PORT)=' "$E/api-$LABEL.env" "$E/runner-$LABEL.env" "$E/ui-$LABEL.env"
echo TA_ENV_DONE
```

Each `derive` line lists the keys it changed: for the API `REGISTER_VERSION`, `RELEASE_KEY` and `MAIL_SENDMAIL_PATH`
(`API_PORT` stays 3101: slot A is today's port), for the runner `REGISTER_VERSION`, `RELEASE_KEY`, `RUNNER_WORKER_ID` and
`HATCHET_WORKER_NAME`, for the website `RELEASE_KEY`.

### TA-op. T's operator folder, beside the installed one

The three deploy folders of T's reference clone, unpacked into `/opt/debateai-v3-preview/operator/lifecycle-v1.<label>`
and compared byte for byte with T's checked API folder, outside the downtime. Nothing uses that folder until TB5 swaps
it in (TB5 compares it once more first); the installed folder stays R19's.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# TA-op: T's operator folder built beside the installed one and compared with T's checked API folder. Nothing is installed (TB5 swaps it in).
NEWOP=/opt/debateai-v3-preview/operator/lifecycle-v1.$LABEL
[ ! -e "$NEWOP" ] || { echo "TA_OP_NOT_DONE: $NEWOP exists (a refused run's folder stays: move it aside first)"; exit 1; }
[ -d "$CAPI/dialectical-engine/deploy/preview-lifecycle" ] && [ -d "$ART/source-reference" ] || { echo "TA_OP_NOT_DONE: T's checked API folder or its reference clone is missing (TA2-TA7 first)"; exit 1; }
install -d -o root -g root -m 0755 "$NEWOP"
git -C "$ART/source-reference" archive --format=tar "$REV" dialectical-engine/deploy/preview-lifecycle dialectical-engine/deploy/preview-auth-dev dialectical-engine/deploy/preview-release | tar -x -C "$NEWOP" --no-same-owner || { echo "TA_OP_NOT_DONE: the deploy folders did not unpack into $NEWOP (it stays for a look; nothing installed)"; exit 1; }
chown -R root:root "$NEWOP"; find "$NEWOP" -type d -exec chmod 0755 {} +; find "$NEWOP" -type f -exec chmod 0644 {} +
for D in preview-lifecycle preview-auth-dev preview-release; do diff -r "$NEWOP/dialectical-engine/deploy/$D" "$CAPI/dialectical-engine/deploy/$D" >/dev/null || { echo "TA_OP_NOT_DONE: the new operator folder's $D differs from T's checked API folder ($NEWOP stays for a look; nothing installed)"; exit 1; }; done
[ -f "$NEWOP/dialectical-engine/deploy/preview-lifecycle/v1/release-switch.mjs" ] && [ -f "$NEWOP/dialectical-engine/deploy/preview-lifecycle/v1/prestart.mjs" ] || { echo "TA_OP_NOT_DONE: the new operator folder lacks T's tools"; exit 1; }
echo "T's operator folder: $NEWOP ($(find "$NEWOP" -type f | wc -l) files, equal to T's checked API folder); the installed one is still R19's"
echo TA_OP_DONE
```

### The practice (on the Mac; owner rule: before every upload)

As "The practice" of the hosted-base recipe, on exactly `REV`, at a quiet hour. Its changed rows must equal TA8's
`addedKeys` and `changedKeys` (except `nodeRuntimeVersion`).

### TB0. Preflight again, right before the downtime

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# TB0: read-only. Nothing moved since phase A, T's staged pieces are in place, nothing of phase B exists yet, the way back is ready.
REG0=$(cat "$S/register-before"); CF=$(cat "$S/preflight/pg-config-file")
[ "$(psqlq "SELECT count(*) FROM core.work_item WHERE state IN ('READY', 'CLAIMED')")" = 0 ] || { echo "TB0_NOT_DONE: a debate is queued or running"; exit 1; }
[ "$(psqlq "SELECT count(*) FROM core.run_waiting_v")" = 0 ] || { echo "TB0_NOT_DONE: a debate is waiting in line: pick another moment, or ask"; exit 1; }
[ "$(psqlq "SELECT count(*)||'|'||max(name) FROM public.debateai_schema_migration")" = "$(cat "$S/ledger-before")" ] && [ "$(psqlq "SELECT register_version FROM register.register_version ORDER BY register_version DESC LIMIT 1")" = "$REG0" ] || { echo "TB0_NOT_DONE: the ledger or the register moved since TA1"; exit 1; }
cmp -s "$S/native-plan.before.json" "$ONP" && cmp -s "$S/release-lock.before.json" "$LOCK" || { echo "TB0_NOT_DONE: native-plan.json or the lock moved since TA1"; exit 1; }
for F in api.env runner.env ui.env; do cmp -s "$S/$F.before" "$E/$F" || { echo "TB0_NOT_DONE: $F moved since TA1"; exit 1; }; done
sha256sum -c --quiet "$S/plan-proposal.sha256" && cmp -s "$ART/native-plan-plan.json" "$NP" || { echo "TB0_NOT_DONE: the plan, the proposal or T's native-plan file changed since TA8"; exit 1; }
for KIND in candidate fallback; do for ROLE in api ui runner; do [ -s "$ART/$KIND-$ROLE-source.json" ] && [ -d "$RELS/auth-dev-$KIND-$LABEL-$ROLE/dialectical-engine" ] || { echo "TB0_NOT_DONE: $KIND $ROLE is not staged"; exit 1; }; done; [ -s "$ART/$KIND-ui-build.json" ] || { echo "TB0_NOT_DONE: the $KIND website build is missing"; exit 1; }; done
for F in native-plan-apply-and-plan.json native-plan-publish.json register-published.json native-plan-verify.json native-first-verify.json api-launch.json ui-launch.json runner-launch.json; do [ ! -e "$ART/$F" ] || { echo "TB0_NOT_DONE: $F already exists (look first)"; exit 1; }; done
[ ! -e "$S/pg18-cold.sha256" ] && [ ! -e "$S/operator-lifecycle-v1.before" ] && [ ! -e "$S/systemd-T.list" ] && [ ! -e "$S/release-lock.v1.json" ] || { echo "TB0_NOT_DONE: a file of phase B exists in S (look first)"; exit 1; }
[ ! -e /etc/systemd/system/debateai-preview-api@.service ] && [ ! -e /etc/systemd/system/debateai-preview-runner@.service ] && [ ! -e /etc/systemd/system/debateai-preview.target.d/60-current-release.conf ] || { echo "TB0_NOT_DONE: a template unit or the switch's boot target drop-in is installed already (look first)"; exit 1; }
cmp -s /etc/systemd/system/debateai-preview.target "$S/preflight/debateai-preview.target.live" || { echo "TB0_NOT_DONE: the live debateai-preview.target changed since TA0 (TB5 replaces it): ask"; exit 1; }
[ "$(sed -n 1p "$S/old-plans.txt")" = "$(jq -r .services.api.basePlan.path "$LOCK")" ] && [ "$(sed -n 2p "$S/old-plans.txt")" = "$(jq -r .services.ui.basePlan.path "$LOCK")" ] && [ "$(sed -n 3p "$S/old-plans.txt")" = "$(jq -r .services.runner.basePlan.path "$LOCK")" ] || { echo "TB0_NOT_DONE: old-plans.txt is not the lock's three plans"; exit 1; }
for F in $(cat "$S/old-plans.txt"); do [ -s "$F" ] && [ "$(jq -r .publication.registerVersion "$F")" = "$REG0" ] || { echo "TB0_NOT_DONE: the old plan $F is missing or not on $REG0"; exit 1; }; done
for D in "$OCAPI" "$OCUI" "$OCRUN"; do [ -d "$D/dialectical-engine" ] || { echo "TB0_NOT_DONE: the old release's folder $D is missing"; exit 1; }; done
for U in api ui runner; do [ "$(grep -cF "$OLABEL" /etc/systemd/system/debateai-preview-$U.service.d/zzzzzzzzzz-lifecycle-release.conf || true)" -ge 1 ] || { echo "TB0_NOT_DONE: the $U drop-in does not name the old release"; exit 1; }; done
for U in api ui runner; do cmp -s <(systemctl cat "debateai-preview-$U.service") "$S/preflight/$U.cat" || { echo "TB0_NOT_DONE: the live $U unit changed since TA0"; exit 1; }; done
[ -s "$S/templates/api/debateai-preview-api@.service" ] && [ -s "$S/templates/ui/debateai-preview-ui@.service" ] && [ -s "$S/Caddyfile.two-slot" ] || { echo "TB0_NOT_DONE: TA-units or TA-caddy is not done"; exit 1; }
cmp -s "$C" "$S/preflight/Caddyfile.live" || { echo "TB0_NOT_DONE: the live Caddyfile changed since TA0"; exit 1; }
for SVC in api ui runner; do [ "$(grep -c "^RELEASE_KEY=$KEY\$" "$E/$SVC-$LABEL.env")" = 1 ] || { echo "TB0_NOT_DONE: $SVC-$LABEL.env is missing or not T's (TA-env first)"; exit 1; }; done
[ ! -e "$L/release-check.mjs" ] || { echo "TB0_NOT_DONE: the installed operator folder already has the new tools (look first)"; exit 1; }
NEWOP=/opt/debateai-v3-preview/operator/lifecycle-v1.$LABEL
for D in preview-lifecycle preview-auth-dev preview-release; do diff -r "$NEWOP/dialectical-engine/deploy/$D" "$CAPI/dialectical-engine/deploy/$D" >/dev/null || { echo "TB0_NOT_DONE: T's operator folder ($NEWOP, TA-op) is missing or its $D differs from T's checked API folder"; exit 1; }; done
[ "$(grep -cE '^max_connections = 200([^0-9]|$)' "$CF")" = 1 ] || { echo "TB0_NOT_DONE: $CF no longer holds the one max_connections = 200 line"; exit 1; }
[ -z "$(ss -ltnH '( sport = :3090 or sport = :3200 or sport = :3201 )')" ] || { echo "TB0_NOT_DONE: something listens on 3090, 3200 or 3201"; exit 1; }
CID=$(docker ps -q --no-trunc --filter label=com.docker.compose.project=debateai-v3-preview --filter label=com.docker.compose.service=hatchet-lite || true)
IP=$(docker inspect "$CID" --format '{{(index .NetworkSettings.Networks "debateai-v3-preview-internal").IPAddress}}' 2>/dev/null || true)
ALLOW=$(systemctl show -p IPAddressAllow --value debateai-preview-hatchet-gateway.service)
[ -n "$CID" ] && [ -n "$IP" ] && echo " $ALLOW " | grep -qF -e " $IP/32 " -e " $IP " || { echo "TB0_NOT_DONE: Hatchet's address is unread or not in the gateway's IPAddressAllow"; exit 1; }
[ "$(gs "$GD" "$PD" | jq -r .state)" = active ] && [ "$(gs "$GAN" "$PAN" | jq -r .state)" = active ] && [ "$(gs "$GD" "$PD" | jq -r .in_flight)" = 0 ] && [ "$(gs "$GAN" "$PAN" | jq -r .in_flight)" = 0 ] || { echo "TB0_NOT_DONE: a gate is not active, or has a call in flight"; exit 1; }
echo "new migrations: $(tr '\n' ' ' < "$S/new-migrations.txt"); disk free $(df --output=avail -BG / | tail -1 | tr -dc 0-9) GB"
echo TB0_DONE
```

### TB0g. The gate redeploy (only when TA10 listed a gate file)

Right after TB0, at the same quiet moment (nothing queued, running or waiting), before the downtime starts: follow
`deploy/preview-gate/v3/README.md`, "Redeploy (2026-10-12): calls on their way together count once", steps 1 to 6, for
both gates (the DeepInfra gate, then the Anthropic gate with its README's names), with the gate files of T's reference
clone and the owner's yes for T (it names the gate redeploy). Each gate's GO changes only its two hashes. R19 reads the
two new refusals as it reads a stop today, so R19 keeps serving meanwhile; a debate someone starts in those minutes makes
TB1 refuse (wait for it, or ask). Both gates must be `active` again before TB1 (TB8's runner reads each gate's capacity
once, at its start). Its way back is that section's own; rbA-T and rbB-T leave the new gate files in place.

### TB1. The downtime starts

B1's four stops of R19's fixed units. The drain guard also counts waiting debates: T's API would wake a waiting R19
debate onto a release name nobody serves.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# TB1: DOWNTIME START. Guards first (nothing is stopped if one fails), then R19's runner, backup timer, website and API.
[ "$(psqlq "SELECT count(*) FROM core.work_item WHERE state IN ('READY', 'CLAIMED')")" = 0 ] || { echo "TB1_NOT_DONE: a debate is queued or running (nothing was stopped)"; exit 1; }
[ "$(psqlq "SELECT count(*) FROM core.run_waiting_v")" = 0 ] || { echo "TB1_NOT_DONE: a debate is waiting in line (nothing was stopped): ask"; exit 1; }
cmp -s "$S/native-plan.before.json" "$ONP" && cmp -s "$S/release-lock.before.json" "$LOCK" || { echo "TB1_NOT_DONE: native-plan.json or the lock moved (nothing was stopped)"; exit 1; }
for F in api.env runner.env ui.env; do cmp -s "$S/$F.before" "$E/$F" || { echo "TB1_NOT_DONE: $F moved (nothing was stopped)"; exit 1; }; done
[ "$(gs "$GD" "$PD" | jq -r .in_flight)" = 0 ] && [ "$(gs "$GAN" "$PAN" | jq -r .in_flight)" = 0 ] || { echo "TB1_NOT_DONE: a gate has a call in flight (nothing was stopped)"; exit 1; }
[ "$(gs "$GD" "$PD" | jq -r .state)" = active ] && [ "$(gs "$GAN" "$PAN" | jq -r .state)" = active ] || { echo "TB1_NOT_DONE: a gate is not active (TB0g not finished?; nothing was stopped)"; exit 1; }
date -u +%s >> "$S/downtime-start-epoch"; echo "DOWNTIME START $(date -u)"
systemctl stop debateai-preview-runner || { echo "TB1_NOT_DONE: systemctl stop of R19's runner failed"; exit 1; }
for U in debateai-preview-backup.timer debateai-preview-ui debateai-preview-api; do systemctl stop "$U" || { echo "TB1_NOT_DONE: systemctl stop $U failed"; exit 1; }; done
RS=$(systemctl is-active debateai-preview-runner || true); echo "runner $RS"
case "$RS" in inactive|failed) ;; *) echo "TB1_NOT_DONE: the runner is still $RS"; exit 1;; esac
for U in debateai-preview-ui debateai-preview-api debateai-preview-backup.timer; do [ "$(systemctl is-active "$U" || true)" = inactive ] || { echo "TB1_NOT_DONE: $U is not inactive"; exit 1; }; done
[ "$(psqlq "SELECT count(*) FROM core.work_item WHERE state IN ('READY', 'CLAIMED')")" = 0 ] || { echo "TB1_NOT_DONE: a debate was admitted during the stop (it would land in the cold copy): ask"; exit 1; }
[ "$(psqlq "SELECT count(*) FROM core.run_waiting_v")" = 0 ] || { echo "TB1_NOT_DONE: a debate entered the waiting line during the stop: ask"; exit 1; }
CC=x; for i in $(seq 1 15); do CC=$(psqlq "SELECT count(*) FROM pg_stat_activity WHERE datname='debateai' AND backend_type='client backend' AND pid<>pg_backend_pid()"); [ "$CC" = 0 ] && break; sleep 2; done
[ "$CC" = 0 ] || { echo "TB1_NOT_DONE: $CC database client(s) still connected"; exit 1; }
echo TB1_DONE
```

### TB2. The cold copy, and `max_connections` 320

B2, with one more change inside the window: after the copy and before PostgreSQL starts again, the one
`max_connections = 200` line of its configuration (TA0 found exactly one, in the file PostgreSQL reads) becomes 320. If
PostgreSQL does not come back with 320, the copy's line is put back and PostgreSQL starts again on 200.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# TB2: stop the gateway, Hatchet, PostgreSQL; tar the data folder and its config into S; max_connections 320; start them again.
PGP=/var/lib/postgresql/18; SOCK=/run/debateai-v3-preview/postgresql
LEDGER0=$(cat "$S/ledger-before"); REG0=$(cat "$S/register-before"); CF=$(cat "$S/preflight/pg-config-file")
for U in runner ui api; do case "$(systemctl is-active debateai-preview-$U || true)" in inactive|failed) ;; *) echo "TB2_NOT_DONE: $U is running (TB1 first)"; exit 1;; esac; done
[ "$(psqlq "SELECT count(*) FROM pg_stat_activity WHERE datname='debateai' AND backend_type='client backend' AND pid<>pg_backend_pid()")" = 0 ] || { echo "TB2_NOT_DONE: database clients connected"; exit 1; }
[ ! -e "$S/pg18-v3-preview-cold.tgz" ] && [ ! -e "$S/pg18-v3-preview-config.tgz" ] && [ ! -e "$S/pg18-cold.sha256" ] && [ ! -e "$S/postgresql.conf.before-320" ] || { echo "TB2_NOT_DONE: an earlier cold copy exists in S (look first)"; exit 1; }
[ "$(psqlq "SELECT count(*)||'|'||max(name) FROM public.debateai_schema_migration")" = "$LEDGER0" ] && [ "$(psqlq "SELECT register_version FROM register.register_version ORDER BY register_version DESC LIMIT 1")" = "$REG0" ] || { echo "TB2_NOT_DONE: the ledger or the register moved since TA1"; exit 1; }
[ "$(grep -cE '^[[:space:]]*max_connections[[:space:]]*=' "$CF")" = 1 ] && [ "$(grep -cE '^max_connections = 200([^0-9]|$)' "$CF")" = 1 ] || { echo "TB2_NOT_DONE: $CF does not hold exactly one max_connections = 200 line (nothing stopped)"; exit 1; }
SIZE=$(du -sm "$PGP/v3-preview" | cut -f1); AVAIL=$(df --output=avail -BM / | tail -1 | tr -dc 0-9)
[ "$AVAIL" -gt $((SIZE * 2 + 2048)) ] || { echo "TB2_NOT_DONE: not enough free space for the copy"; exit 1; }
CID0=$(docker ps -q --no-trunc --filter label=com.docker.compose.project=debateai-v3-preview --filter label=com.docker.compose.service=hatchet-lite || true)
IP0=$(docker inspect "$CID0" --format '{{(index .NetworkSettings.Networks "debateai-v3-preview-internal").IPAddress}}' 2>/dev/null || true)
[ -n "$CID0" ] && [ -n "$IP0" ] || { echo "TB2_NOT_DONE: the Hatchet container or its address is unread"; exit 1; }
systemctl stop debateai-preview-hatchet-gateway debateai-preview-hatchet debateai-preview-postgresql || { echo "TB2_NOT_DONE: a stop failed (look at the three units first)"; exit 1; }
for U in postgresql hatchet hatchet-gateway; do [ "$(systemctl is-active debateai-preview-$U || true)" = inactive ] || { echo "TB2_NOT_DONE: $U is not inactive (nothing copied)"; exit 1; }; done
umask 077
tar -C "$PGP" -czf "$S/pg18-v3-preview-cold.tgz" v3-preview || { echo "TB2_NOT_DONE: the data tar failed; the database is STOPPED"; exit 1; }
tar -C /etc/debateai-v3-preview -czf "$S/pg18-v3-preview-config.tgz" postgresql || { echo "TB2_NOT_DONE: the config tar failed; the database is STOPPED"; exit 1; }
sha256sum "$S/pg18-v3-preview-cold.tgz" "$S/pg18-v3-preview-config.tgz" > "$S/pg18-cold.sha256"
cp -p "$CF" "$S/postgresql.conf.before-320" || { echo "TB2_NOT_DONE: the copy of $CF failed (nothing edited); the database is STOPPED (start it: systemctl start debateai-preview-postgresql, then B2's restart part by hand)"; exit 1; }
umask 022
sha256sum -c --quiet "$S/pg18-cold.sha256" || { echo "TB2_NOT_DONE: the copy does not match its own sha256; the database is STOPPED"; exit 1; }
cat "$S/pg18-cold.sha256"
sed -i -E 's/^max_connections = 200([^0-9]|$)/max_connections = 320\1/' "$CF" || { if cmp -s "$S/postgresql.conf.before-320" "$CF"; then W="unchanged"; else W="CHANGED (its copy is $S/postgresql.conf.before-320)"; fi; echo "TB2_NOT_DONE: the max_connections edit failed; $CF is $W; the database is STOPPED (start it: systemctl start debateai-preview-postgresql, then B2's restart part by hand)"; exit 1; }
[ "$(grep -cE '^[[:space:]]*max_connections[[:space:]]*=' "$CF")" = 1 ] && [ "$(grep -cE '^max_connections = 320([^0-9]|$)' "$CF")" = 1 ] && diff <(grep -vE '^max_connections = ' "$S/postgresql.conf.before-320") <(grep -vE '^max_connections = ' "$CF") >/dev/null || { cp -p "$S/postgresql.conf.before-320" "$CF"; echo "TB2_NOT_DONE: the edit was not exactly the one line; the config is back as it was; the database is STOPPED (start it: systemctl start debateai-preview-postgresql, then B2's restart part by hand)"; exit 1; }
back200() { systemctl stop debateai-preview-postgresql || true; cp -p "$S/postgresql.conf.before-320" "$CF"; systemctl start debateai-preview-postgresql || true; for i in $(seq 1 30); do /usr/lib/postgresql/18/bin/pg_isready -q -h "$SOCK" -p 5434 && break; sleep 2; done; echo "TB2_NOT_DONE: $1; the config is back at 200 and PostgreSQL was started on it; Hatchet and the gateway are NOT started (B2's restart part by hand, then rbA-T, or ask)"; exit 1; }
systemctl start debateai-preview-postgresql || back200 "PostgreSQL did not start with max_connections 320"
for i in $(seq 1 30); do /usr/lib/postgresql/18/bin/pg_isready -q -h "$SOCK" -p 5434 && break; sleep 2; done
/usr/lib/postgresql/18/bin/pg_isready -h "$SOCK" -p 5434 || back200 "PostgreSQL is not ready with max_connections 320"
[ "$(psqlq "SHOW max_connections")" = 320 ] || back200 "SHOW max_connections is not 320"
[ "$(psqlq "SELECT count(*)||'|'||max(name) FROM public.debateai_schema_migration")" = "$LEDGER0" ] || { echo "TB2_NOT_DONE: the ledger changed across the copy"; exit 1; }
systemctl start debateai-preview-hatchet || { echo "TB2_NOT_DONE: Hatchet did not start"; exit 1; }
CID=; for i in $(seq 1 30); do CID=$(docker ps -q --no-trunc --filter label=com.docker.compose.project=debateai-v3-preview --filter label=com.docker.compose.service=hatchet-lite || true); [ -n "$CID" ] && break; sleep 2; done
IP=$(docker inspect "$CID" --format '{{(index .NetworkSettings.Networks "debateai-v3-preview-internal").IPAddress}}' || true)
[ "$CID" = "$CID0" ] && [ "$IP" = "$IP0" ] || { echo "TB2_NOT_DONE: the Hatchet container or address changed; the gateway is NOT started: stop and ask"; exit 1; }
ALLOW=$(systemctl show -p IPAddressAllow --value debateai-preview-hatchet-gateway.service)
echo " $ALLOW " | grep -qF -e " $IP/32 " -e " $IP " || { echo "TB2_NOT_DONE: Hatchet's address is not in the gateway's IPAddressAllow; the gateway is NOT started"; exit 1; }
W=$(/usr/bin/env -i PATH=/usr/local/bin:/usr/bin:/bin /usr/local/bin/node /opt/debateai-v3-preview/operator/gateway/gateway-route-witness.mjs check 2>&1) || { echo "TB2_NOT_DONE: the gateway witness check refused (its output stays unprinted: it may name an address); the gateway is NOT started"; exit 1; }
grep -q PASS <<<"$W" || { echo "TB2_NOT_DONE: the gateway witness did not say PASS (its output stays unprinted: it may name an address); the gateway is NOT started"; exit 1; }
systemctl start debateai-preview-hatchet-gateway.service || { echo "TB2_NOT_DONE: the gateway did not start"; exit 1; }
for U in postgresql hatchet hatchet-gateway; do [ "$(systemctl is-active debateai-preview-$U || true)" = active ] || { echo "TB2_NOT_DONE: $U is not active"; exit 1; }; done
echo "max_connections $(psqlq "SHOW max_connections")"
echo TB2_DONE
```

The config tar holds the line at 200: rbA-T keeps 320 (harmless for R19), rbB-T restores the config with the data.

### TB3. The migrations, with T's own native plan

`apply-and-plan` takes `hostedBilling` from `--from` (R19's verify plan, copied in TA1) and refuses `--hosted-billing`;
its own proposal is discarded (TB4 publishes TA8's plan). `put` writes T's own file; R19's `native-plan.json` is never
touched.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# TB3: apply T's migrations (forward-only) through T's own native-plan file. From the native operator's start on, the way back is rbB-T.
LEDGER0=$(cat "$S/ledger-before"); REG0=$(cat "$S/register-before")
[ -s "$S/new-migrations.txt" ] || { echo "TB3_NOT_DONE: T adds no migration (it must bring 0123): ask"; exit 1; }
for U in runner ui api; do case "$(systemctl is-active debateai-preview-$U || true)" in inactive|failed) ;; *) echo "TB3_NOT_DONE: $U is running"; exit 1;; esac; done
for U in postgresql hatchet hatchet-gateway; do [ "$(systemctl is-active debateai-preview-$U || true)" = active ] || { echo "TB3_NOT_DONE: $U is not active (TB2 not finished)"; exit 1; }; done
sha256sum -c --quiet "$S/pg18-cold.sha256" && [ "$(psqlq "SHOW max_connections")" = 320 ] || { echo "TB3_NOT_DONE: no checked cold copy in S, or max_connections is not 320 (TB2 first)"; exit 1; }
cmp -s "$S/native-plan.before.json" "$ONP" && cmp -s "$ART/native-plan-plan.json" "$NP" || { echo "TB3_NOT_DONE: native-plan.json moved, or T's native-plan file is not TA8's plan"; exit 1; }
[ "$(psqlq "SELECT count(*)||'|'||max(name) FROM public.debateai_schema_migration")" = "$LEDGER0" ] && [ "$(psqlq "SELECT register_version FROM register.register_version ORDER BY register_version DESC LIMIT 1")" = "$REG0" ] || { echo "TB3_NOT_DONE: the ledger or the register moved"; exit 1; }
[ ! -e "$ART/native-plan-apply-and-plan.json" ] && [ ! -e "$ART/native-apply-and-plan.json" ] || { echo "TB3_NOT_DONE: earlier apply-and-plan files exist (look first)"; exit 1; }
rel native-plan --operation apply-and-plan --from "$S/native-plan.before.json" --source-manifest "$ART/candidate-api-source.json" --out "$ART/native-plan-apply-and-plan.json" || { echo "TB3_NOT_DONE: the release tool refused the plan (nothing applied)"; exit 1; }
[ "$(jq -r .operation "$ART/native-plan-apply-and-plan.json")" = apply-and-plan ] && [ "$(jq -r .sourceRevision "$ART/native-plan-apply-and-plan.json")" = "$REV" ] && [ "$(jq -r '.hostedBilling.billing // "none"' "$ART/native-plan-apply-and-plan.json")" = on ] || { echo "TB3_NOT_DONE: the plan is not T's billing-on apply-and-plan (nothing applied)"; exit 1; }
put "$ART/native-plan-apply-and-plan.json" || { echo "TB3_NOT_DONE: put failed (nothing applied)"; exit 1; }
OUT=$(nat "$ART/native-apply-and-plan.json"); echo "nat: $OUT"
LEDGER=$(psqlq "SELECT count(*)||'|'||max(name) FROM public.debateai_schema_migration"); echo "ledger $LEDGER"
[ "$OUT" = "exit 0" ] || { head -c 1200 "$ART/native-apply-and-plan.json"; echo; echo "TB3_NOT_DONE: the native operator refused (from here the way back is rbB-T)"; exit 1; }
for M in $(cat "$S/new-migrations.txt"); do [ "$(psqlq "SELECT count(*) FROM public.debateai_schema_migration WHERE name = '$M'")" = 1 ] || { echo "TB3_NOT_DONE: $M is not in the ledger"; exit 1; }; done
[ "$LEDGER" = "$(( ${LEDGER0%%|*} + $(grep -c . "$S/new-migrations.txt") ))|$(LC_ALL=C sort "$S/new-migrations.txt" | tail -n 1)" ] || { echo "TB3_NOT_DONE: the ledger is not the old one plus exactly T's migrations"; exit 1; }
[ "$(psqlq "SELECT count(*) FROM core.read_current_release()")" = 0 ] || { echo "TB3_NOT_DONE: the release table is missing, or already names a current release"; exit 1; }
[ "$(psqlq "SELECT register_version FROM register.register_version ORDER BY register_version DESC LIMIT 1")" = "$REG0" ] && cmp -s "$S/native-plan.before.json" "$ONP" || { echo "TB3_NOT_DONE: the newest register or native-plan.json moved"; exit 1; }
echo TB3_DONE
```

### TB4. Publish, the verify plan, the first proof, the three launch plans

B4 on T's own native-plan file. The published version must be the one T's release key names (`r<V>-…`): every env file
and every launch plan was made for it. The three launch plans take slot A (`--slot "$SLOT"`): ports 3100 and 3101, and
each service's own `<service>-$LABEL.env`.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# TB4: publish TA8's plan with the owner's yes; the verify plan for the new version, the first proof and the three launch
# plans for slot A from R19's plans with --publication. No runner prepare-only check.
YES='<the deltaSha256 the owner approved, in full>'
REG0=$(cat "$S/register-before"); VNEXT=$((REG0 + 1)); VK=${KEY#r}; VK=${VK%%-*}
[ "$VK" = "$VNEXT" ] || { echo "TB4_NOT_DONE: $KEY does not name version $VNEXT"; exit 1; }
for U in runner ui api; do case "$(systemctl is-active debateai-preview-$U || true)" in inactive|failed) ;; *) echo "TB4_NOT_DONE: $U is running"; exit 1;; esac; done
cmp -s "$S/native-plan.before.json" "$ONP" && cmp -s "$ART/native-plan-apply-and-plan.json" "$NP" || { echo "TB4_NOT_DONE: native-plan.json moved, or T's native-plan file is not TB3's"; exit 1; }
[ "$(psqlq "SELECT register_version FROM register.register_version ORDER BY register_version DESC LIMIT 1")" = "$REG0" ] || { echo "TB4_NOT_DONE: the newest register is not $REG0"; exit 1; }
for M in $(cat "$S/new-migrations.txt"); do [ "$(psqlq "SELECT count(*) FROM public.debateai_schema_migration WHERE name = '$M'")" = 1 ] || { echo "TB4_NOT_DONE: $M is not applied (TB3 first)"; exit 1; }; done
sha256sum -c --quiet "$S/plan-proposal.sha256" || { echo "TB4_NOT_DONE: the plan or the proposal changed since TA8"; exit 1; }
[ "$(jq -r .deltaSha256 "$ART/register-proposal.json")" = "$YES" ] && [ "$(jq -r .baseRegisterVersion "$ART/register-proposal.json")" = "$REG0" ] || { echo "TB4_NOT_DONE: the proposal is not the approved one"; exit 1; }
for F in native-plan-publish.json register-published.json native-plan-verify.json native-first-verify.json api-launch.json ui-launch.json runner-launch.json; do [ ! -e "$ART/$F" ] || { echo "TB4_NOT_DONE: $F exists (look first)"; exit 1; }; done
OLDA=$(sed -n 1p "$S/old-plans.txt"); OLDU=$(sed -n 2p "$S/old-plans.txt"); OLDR=$(sed -n 3p "$S/old-plans.txt")
[ "$OLDA" = "$(jq -r .services.api.basePlan.path "$LOCK")" ] && [ "$OLDU" = "$(jq -r .services.ui.basePlan.path "$LOCK")" ] && [ "$OLDR" = "$(jq -r .services.runner.basePlan.path "$LOCK")" ] || { echo "TB4_NOT_DONE: old-plans.txt is not the lock's three plans"; exit 1; }
rel native-plan --operation publish --from "$ART/native-plan-plan.json" --proposal "$ART/register-proposal.json" --approved-delta-sha256 "$YES" --source-manifest "$ART/candidate-api-source.json" --out "$ART/native-plan-publish.json" || { echo "TB4_NOT_DONE: the release tool refused the publish plan (nothing published)"; exit 1; }
put "$ART/native-plan-publish.json" || { echo "TB4_NOT_DONE: put of the publish plan failed (nothing published)"; exit 1; }
OUT=$(nat "$ART/register-published.json"); echo "nat: $OUT"
[ "$OUT" = "exit 0" ] || { head -c 800 "$ART/register-published.json"; echo; echo "TB4_NOT_DONE: the publish was refused (PREVIEW_REGISTER_BASE_NOT_CURRENT needs a new plan and a new yes)"; exit 1; }
V=$(jq -r .publication.registerVersion "$ART/register-published.json"); echo "new REGISTER_VERSION=$V"
[ "$V" = "$VNEXT" ] && [ "$V" = "$VK" ] && [ "$(psqlq "SELECT register_version FROM register.register_version ORDER BY register_version DESC LIMIT 1")" = "$V" ] || { echo "TB4_NOT_DONE: the published version is not the one $KEY names"; exit 1; }
printf '%s\n' "$V" > "$S/new-register-version"
echo "PUBLISHED_$V"
rel native-plan --operation verify --from "$ART/native-plan-publish.json" --publication "$ART/register-published.json" --source-manifest "$ART/candidate-api-source.json" --out "$ART/native-plan-verify.json" || { echo "TB4_NOT_DONE: the release tool refused the verify plan (version $V IS published)"; exit 1; }
put "$ART/native-plan-verify.json" || { echo "TB4_NOT_DONE: put of the verify plan failed (version $V IS published)"; exit 1; }
OUT=$(nat "$ART/native-first-verify.json"); echo "nat: $OUT"
[ "$OUT" = "exit 0" ] && [ "$(jq -r .publication.registerVersion "$ART/native-first-verify.json")" = "$V" ] || { echo "TB4_NOT_DONE: the first proof was refused or does not name $V (version $V IS published)"; exit 1; }
rel launch-plan --service api --slot "$SLOT" --from "$OLDA" --root "$CAPI" --source-manifest "$ART/candidate-api-source.json" --native-attestation "$ART/native-first-verify.json" --publication "$ART/register-published.json" --out "$ART/api-launch.json" || { echo "TB4_NOT_DONE: the API launch plan was refused"; exit 1; }
rel launch-plan --service ui --slot "$SLOT" --from "$OLDU" --root "$CUI" --source-manifest "$ART/candidate-ui-source.json" --ui-build "$ART/candidate-ui-build.json" --native-attestation "$ART/native-first-verify.json" --publication "$ART/register-published.json" --out "$ART/ui-launch.json" || { echo "TB4_NOT_DONE: the website launch plan was refused"; exit 1; }
rel launch-plan --service runner --slot "$SLOT" --from "$OLDR" --root "$CRUN" --source-manifest "$ART/candidate-runner-source.json" --native-attestation "$ART/native-first-verify.json" --publication "$ART/register-published.json" --out "$ART/runner-launch.json" || { echo "TB4_NOT_DONE: the runner launch plan was refused"; exit 1; }
for SVC in api ui runner; do [ "$(jq -r '[.publication.registerVersion, .uiPort, .apiPort, .environment.path] | map(tostring) | join(" ")' "$ART/$SVC-launch.json")" = "$V $UIP $APIP $E/$SVC-$LABEL.env" ] || { echo "TB4_NOT_DONE: the $SVC launch plan is not version $V, slot $SLOT, $SVC-$LABEL.env"; exit 1; }; done
MX=$(jq -r '.. | objects | select(has("mailExecutable")) | .mailExecutable' "$ART/api-launch.json" | head -n 1); echo "mailExecutable $MX"
[ "$MX" = "$CAPI/dialectical-engine/deploy/preview-auth-dev/v1/mail-handoff.mjs" ] && [ -f "$MX" ] && [ "$(grep -c "^MAIL_SENDMAIL_PATH=$MX\$" "$E/api-$LABEL.env")" = 1 ] || { echo "TB4_NOT_DONE: the API plan's mail program is not T's, or api-$LABEL.env names another"; exit 1; }
cmp -s "$ART/native-plan-verify.json" "$NP" && cmp -s "$S/native-plan.before.json" "$ONP" || { echo "TB4_NOT_DONE: T's native-plan file is not version $V's verify plan, or native-plan.json moved"; exit 1; }
echo TB4_DONE
```

If TB4 stops after `PUBLISHED_<V>`, the version stays published. Forward by hand, as B4's note says (never publish a
second time; continue from the first line whose `--out` is missing, with `V=$(cat "$S/new-register-version")` and
`OLDA`, `OLDU`, `OLDR` from `$S/old-plans.txt`; finish with `cmp "$ART/native-plan-verify.json" "$NP"`), or back:
rbB-T.

### TB5. The one-time layout

The installed operator folder becomes T's (TA-op built it beside the installed one from the three deploy folders of T's
reference clone; TB5 compares it byte for byte with T's checked API folder once more and swaps it in), R19's fixed units and their drop-in folders move into `$S/systemd-old/`, and the template
units, the retire units, the team unlock (it no longer orders itself after a fixed API) and the target (no fixed API or
website) are installed. Every file put aside is listed in `$S/systemd-old.txt` and every installed name in
`$S/systemd-T.list`: rbB-T reads both. Nothing starts.

The three app instances are checked in TB6, once their release drop-ins exist: an instance loads only with its drop-in
(the runner template has no `ExecStart=`), and an older template drop-in sets `Restart=no`, which only the instance's
release drop-in (it sorts last) sets back, exactly as on R19's units. So `systemd-analyze verify` and
`unit-templates.mjs compare` run there.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# TB5: the one-time layout. Operator folder, R19's fixed units aside, template units, retire units, team unlock, target; reload.
UD=/etc/systemd/system; OP=/opt/debateai-v3-preview/operator/lifecycle-v1; NEWOP=/opt/debateai-v3-preview/operator/lifecycle-v1.$LABEL
for U in runner ui api; do case "$(systemctl is-active debateai-preview-$U || true)" in inactive|failed) ;; *) echo "TB5_NOT_DONE: R19's $U is running"; exit 1;; esac; done
cmp -s "$ART/native-plan-verify.json" "$NP" && [ -s "$ART/api-launch.json" ] && [ -s "$ART/ui-launch.json" ] && [ -s "$ART/runner-launch.json" ] || { echo "TB5_NOT_DONE: TB4 is not done"; exit 1; }
[ ! -e "$S/operator-lifecycle-v1.before" ] && [ ! -e "$S/systemd-old" ] && [ ! -e "$S/systemd-T.list" ] || { echo "TB5_NOT_DONE: TB5 ran before (look first)"; exit 1; }
[ -d "$NEWOP/dialectical-engine/deploy" ] || { echo "TB5_NOT_DONE: T's operator folder $NEWOP is missing (TA-op builds it, outside the downtime)"; exit 1; }
for N in debateai-preview-api@.service debateai-preview-ui@.service debateai-preview-runner@.service debateai-preview-api@.service.d debateai-preview-ui@.service.d debateai-preview.target.d/60-current-release.conf; do [ ! -e "$UD/$N" ] || { echo "TB5_NOT_DONE: $UD/$N exists (look first)"; exit 1; }; done
[ -s "$S/templates/api/debateai-preview-api@.service" ] && [ -s "$S/templates/ui/debateai-preview-ui@.service" ] || { echo "TB5_NOT_DONE: the rendered templates are missing (TA-units)"; exit 1; }
for D in preview-lifecycle preview-auth-dev preview-release; do diff -r "$NEWOP/dialectical-engine/deploy/$D" "$CAPI/dialectical-engine/deploy/$D" >/dev/null || { echo "TB5_NOT_DONE: T's operator folder's $D differs from T's checked API folder since TA-op (nothing installed; $NEWOP stays for a look)"; exit 1; }; done
mv "$OP" "$S/operator-lifecycle-v1.before" || { echo "TB5_NOT_DONE: R19's operator folder did not move aside (nothing installed; T's folder stays in $NEWOP)"; exit 1; }
mv "$NEWOP" "$OP" || { echo "TB5_NOT_DONE: T's operator folder did not move in: NO operator folder is installed (R19's is $S/operator-lifecycle-v1.before, T's is $NEWOP): move R19's back by hand, then ask"; exit 1; }
[ -f "$L/release-switch.mjs" ] && [ -f "$L/prestart.mjs" ] || { echo "TB5_NOT_DONE: the installed operator folder is not T's (way back: rbB-T)"; exit 1; }
umask 077
install -d -o root -g root -m 0700 "$S/systemd-old" "$S/systemd-old-wants"
printf '' > "$S/systemd-old.txt"; printf '' > "$S/systemd-T.list"
for N in debateai-preview-api.service debateai-preview-api.service.d debateai-preview-ui.service debateai-preview-ui.service.d debateai-preview-runner.service debateai-preview-runner.service.d; do
  if [ -e "$UD/$N" ] || [ -L "$UD/$N" ]; then mv "$UD/$N" "$S/systemd-old/$N" || { echo "TB5_NOT_DONE: $N did not move aside; the operator folder is T's and the files in $S/systemd-old.txt are aside (way back: rbB-T)"; exit 1; }; printf '%s\n' "$N" >> "$S/systemd-old.txt"; fi
done
( cd "$UD" && find . -path './*.wants/*' \( -name debateai-preview-api.service -o -name debateai-preview-ui.service -o -name debateai-preview-runner.service \) | sed 's#^\./##' ) > "$S/systemd-old-wants.txt"
while read -r F; do install -d -o root -g root -m 0700 "$S/systemd-old-wants/$(dirname "$F")"; mv "$UD/$F" "$S/systemd-old-wants/$F" || { echo "TB5_NOT_DONE: the link $F did not move aside (R19's unit files are aside, and the links listed before it in $S/systemd-old-wants.txt): ask"; exit 1; }; done < "$S/systemd-old-wants.txt"
umask 022
inst() { if [ -e "$UD/$2" ] || [ -L "$UD/$2" ]; then mv "$UD/$2" "$S/systemd-old/$2" || return 1; printf '%s\n' "$2" >> "$S/systemd-old.txt" || return 1; fi; install -o root -g root -m 0644 "$1" "$UD/$2" && printf '%s\n' "$2" >> "$S/systemd-T.list"; }
DEP=$OP/dialectical-engine/deploy; LSD=$DEP/preview-lifecycle/v1/systemd
inst "$DEP/preview-auth-dev/v1/debateai-preview-runner@.service" debateai-preview-runner@.service || { echo "TB5_NOT_DONE: the runner template did not install (way back: rbB-T)"; exit 1; }
for SVC in api ui; do
  inst "$S/templates/$SVC/debateai-preview-$SVC@.service" "debateai-preview-$SVC@.service" || { echo "TB5_NOT_DONE: the $SVC template did not install (way back: rbB-T)"; exit 1; }
  install -d -o root -g root -m 0755 "$UD/debateai-preview-$SVC@.service.d"; printf '%s\n' "debateai-preview-$SVC@.service.d" >> "$S/systemd-T.list"
  for F in "$S/templates/$SVC/debateai-preview-$SVC@.service.d"/*.conf; do [ -e "$F" ] || continue; install -o root -g root -m 0644 "$F" "$UD/debateai-preview-$SVC@.service.d/"; done
  install -o root -g root -m 0644 "$LSD/debateai-preview-$SVC@.service.d/50-lifecycle.conf" "$UD/debateai-preview-$SVC@.service.d/50-lifecycle.conf"
done
for N in debateai-preview-runner-retire@.service debateai-preview-runner-retire@.timer debateai-preview-runner-retire-check@.service debateai-preview-runner-retire-check@.timer debateai-preview-team-unlock.service debateai-preview.target; do inst "$LSD/$N" "$N" || { echo "TB5_NOT_DONE: $N did not install (way back: rbB-T)"; exit 1; }; done
systemctl daemon-reload || { echo "TB5_NOT_DONE: systemctl daemon-reload failed: the template units are in place but systemd has not read them; nothing runs (way back: rbB-T)"; exit 1; }
echo "put aside: $(tr '\n' ' ' < "$S/systemd-old.txt") $(tr '\n' ' ' < "$S/systemd-old-wants.txt")"
echo "installed: $(tr '\n' ' ' < "$S/systemd-T.list")"
for SVC in api ui; do systemctl show -p FragmentPath -p LoadState "debateai-preview-$SVC@$LABEL.service" | tr '\n' ' '; echo; done
LX=0; LS=$(systemctl show -p LoadState --value "debateai-preview-runner-retire@$LABEL.timer") || LX=$?
echo "T's backstop timer with no time written yet: LoadState=$LS (systemctl show exit $LX)"
[ "$LX" = 0 ] || { echo "TB5_NOT_DONE: systemctl show refuses a timer it cannot load (the retirement tools read timers that way): ask"; exit 1; }
systemd-analyze verify "$UD/debateai-preview-runner-retire@$LABEL.service" "$UD/debateai-preview-runner-retire-check@$LABEL.service" "$UD/debateai-preview.target" > "$S/verify-tb5.txt" 2>&1 || { cut -c1-300 "$S/verify-tb5.txt"; echo "TB5_NOT_DONE: systemd-analyze verify found an error (above; way back: rbB-T)"; exit 1; }
echo TB5_DONE
```

The website instance's `FragmentPath` is `/etc/systemd/system/debateai-preview-ui@.service`; the backstop timer reads
`LoadState=bad-setting` (or `error`) until a switch writes its time, with exit 0.

### TB6. Lock v2, the pins, the instance drop-ins, T current; the API, then the website

The v1 lock moves into `$S` (prestart refuses a v1 lock on disk), the three pins create lock v2 with one release
(label `$LABEL`, key `$KEY`, slot A), and each instance gets its release drop-in. Then the checks TB5 could not do, then
`release-switch.mjs seed` records T as the release table's first current release (and writes the boot target's
drop-in) before anything of T starts. The downtime ends when the website answers `/login` on 3100: Caddy still has the
single-slot file.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# TB6: lock v2 and three pins, the instance drop-ins, reload, the unit checks, T seeded current, then the API (its start
# line naming REV and KEY), the website (/login 200 on 3100: the downtime ends) and the backup timer. Not the runner (TB8).
UD=/etc/systemd/system; V=$(cat "$S/new-register-version")
[ -s "$S/systemd-T.list" ] && [ -f "$UD/debateai-preview-api@.service" ] && [ -f "$L/release-switch.mjs" ] || { echo "TB6_NOT_DONE: TB5 is not done"; exit 1; }
cmp -s "$ART/native-plan-verify.json" "$NP" && [ "$(psqlq "SELECT register_version FROM register.register_version ORDER BY register_version DESC LIMIT 1")" = "$V" ] || { echo "TB6_NOT_DONE: TB4 is not done"; exit 1; }
cmp -s "$S/release-lock.before.json" "$LOCK" && [ ! -e "$S/release-lock.v1.json" ] || { echo "TB6_NOT_DONE: the lock is not R19's v1 lock, or TB6 ran before (look first)"; exit 1; }
for SVC in api ui runner; do [ "$(grep -c "^RELEASE_KEY=$KEY\$" "$E/$SVC-$LABEL.env")" = 1 ] || { echo "TB6_NOT_DONE: $SVC-$LABEL.env does not name $KEY"; exit 1; }; done
for SVC in api runner; do [ "$(grep -c "^REGISTER_VERSION=$V\$" "$E/$SVC-$LABEL.env")" = 1 ] || { echo "TB6_NOT_DONE: $SVC-$LABEL.env is not on version $V"; exit 1; }; done
mv "$LOCK" "$S/release-lock.v1.json"
for SVC in api ui runner; do
  PLAN=$ART/$SVC-launch.json
  PIN=$(pre pin --from "$PLAN" 2>&1) || { echo "$PIN"; echo "TB6_NOT_DONE: the pin of $SVC was refused; nothing was started (way back: rbB-T)"; exit 1; }
  echo "$PIN"
  [ "$(jq -r '[.event, .label, .slot, .releaseKey, .sourceRevision, .registerVersion] | map(tostring) | join(" ")' <<<"$PIN")" = "PREVIEW_LIFECYCLE_RELEASE_PINNED $LABEL $SLOT $KEY $REV $V" ] || { echo "TB6_NOT_DONE: the $SVC pin is not T on slot $SLOT with $KEY; nothing was started (way back: rbB-T)"; exit 1; }
done
[ "$(jq -r --arg l "$LABEL" '[.schema, (.releases | keys | join(",")), .releases[$l].releaseKey, .releases[$l].slot, (.releases[$l].services | keys | join(","))] | map(tostring) | join(" ")' "$LOCK")" = "preview-lifecycle-release-lock-v2 $LABEL $KEY $SLOT api,runner,ui" ] || { echo "TB6_NOT_DONE: the lock is not v2 with T alone; nothing was started (way back: rbB-T)"; exit 1; }
for SVC in api ui runner; do
  DD=$UD/debateai-preview-$SVC@$LABEL.service.d
  [ -d "$DD" ] || { install -d -o root -g root -m 0755 "$DD"; printf '%s\n' "debateai-preview-$SVC@$LABEL.service.d" >> "$S/systemd-T.list"; }
  pre dropin --service "$SVC" --label "$LABEL" > "$DD/zzzzzzzzzz-lifecycle-release.conf.new" || { echo "TB6_NOT_DONE: the $SVC drop-in was refused; nothing was started (way back: rbB-T)"; exit 1; }
  chmod 0644 "$DD/zzzzzzzzzz-lifecycle-release.conf.new"; mv "$DD/zzzzzzzzzz-lifecycle-release.conf.new" "$DD/zzzzzzzzzz-lifecycle-release.conf"
  [ "$(grep -c -- "--label $LABEL" "$DD/zzzzzzzzzz-lifecycle-release.conf")" -ge 1 ] || { echo "TB6_NOT_DONE: the $SVC drop-in does not name T; nothing was started (way back: rbB-T)"; exit 1; }
done
# The seed writes only this one file into the shared folder (the gate's 50-anthropic-gate.conf stays): list the file, never the folder.
printf '%s\n' debateai-preview.target.d/60-current-release.conf >> "$S/systemd-T.list"
systemctl daemon-reload
for SVC in api ui runner; do systemd-analyze verify "$UD/debateai-preview-$SVC@$LABEL.service" > "$S/verify-$SVC.txt" 2>&1 || { cut -c1-300 "$S/verify-$SVC.txt"; echo "TB6_NOT_DONE: systemd-analyze verify found an error in the $SVC instance (above); nothing was started (way back: rbB-T)"; exit 1; }; done
for SVC in api ui; do
  CMP=$(lc unit-templates.mjs compare --service "$SVC" --label "$LABEL" --before "$S/preflight/$SVC.show" 2>&1) || { echo "$CMP"; echo "TB6_NOT_DONE: the $SVC instance's effective settings differ from R19's unit (the differs list above); nothing was started (way back: rbB-T)"; exit 1; }
  echo "$CMP"
done
systemctl show -p FragmentPath -p DropInPaths -p MemoryMax "debateai-preview-runner@$LABEL.service" | tr '\n' ' '; echo
SEED=$(lc release-switch.mjs seed --label "$LABEL" 2>&1) || { echo "$SEED"; echo "TB6_NOT_DONE: the seed was refused, or its boot target drop-in failed (bad: TARGET); nothing was started (way back: rbB-T)"; exit 1; }
echo "$SEED"
[ "$(jq -r '[.event, .label, .releaseKey, (.bad | length)] | map(tostring) | join(" ")' <<<"$SEED")" = "PREVIEW_RELEASE_SEEDED $LABEL $KEY 0" ] || { echo "TB6_NOT_DONE: T is not the seeded current release; nothing was started (way back: rbB-T)"; exit 1; }
grep -qxF "Wants=debateai-preview-api@$LABEL.service debateai-preview-ui@$LABEL.service" "$UD/debateai-preview.target.d/60-current-release.conf" || { echo "TB6_NOT_DONE: the boot target does not name T's pair; nothing was started (way back: rbB-T)"; exit 1; }
systemctl daemon-reload
T0=$(date +%s)
systemctl start "debateai-preview-api@$LABEL" || echo "systemctl start of T's API returned non-zero"
for i in $(seq 1 80); do [ "$(journalctl -u "debateai-preview-api@$LABEL" --since "@$T0" -o cat --no-pager | grep -cE 'PREVIEW_API_STARTED|PREVIEW_API_STARTUP_REFUSED|PREVIEW_LIFECYCLE_PRESTART_REFUSED' || true)" -gt 0 ] && break; [ "$(systemctl is-active "debateai-preview-api@$LABEL" || true)" = failed ] && break; sleep 3; done
journalctl -u "debateai-preview-api@$LABEL" --since "@$T0" -o cat --no-pager | grep -E 'PREVIEW_LIFECYCLE_PRESTART_(READY|REFUSED)|PREVIEW_API_STARTED|PREVIEW_API_STARTUP_REFUSED' | cut -c1-300 || true
[ "$(journalctl -u "debateai-preview-api@$LABEL" --since "@$T0" -o cat --no-pager | grep -cE 'PREVIEW_API_STARTUP_REFUSED|PREVIEW_LIFECYCLE_PRESTART_REFUSED' || true)" = 0 ] || { echo "TB6_NOT_DONE: T's API refused to start; the website and the runner are left stopped (way back: rbB-T)"; exit 1; }
[ "$(journalctl -u "debateai-preview-api@$LABEL" --since "@$T0" -o cat --no-pager | grep 'PREVIEW_API_STARTED' | grep "\"sourceRevision\":\"$REV\"" | grep -c "\"releaseKey\":\"$KEY\"" || true)" -ge 1 ] && [ "$(systemctl is-active "debateai-preview-api@$LABEL" || true)" = active ] || { echo "TB6_NOT_DONE: T's API did not start on REV with $KEY; the website and the runner are left stopped (way back: rbB-T)"; exit 1; }
systemctl start "debateai-preview-ui@$LABEL" || echo "systemctl start of T's website returned non-zero"
c=000; for i in $(seq 1 40); do c=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$UIP/login" || true); [ "$c" = 200 ] && break; sleep 3; done
[ "$c" = 200 ] || { echo "TB6_NOT_DONE: T's website does not answer /login with 200; the runner is left stopped (way back: rbB-T)"; exit 1; }
echo "DOWNTIME END $(date -u) ($(( $(date +%s) - $(tail -n 1 "$S/downtime-start-epoch") )) s)"
systemctl start debateai-preview-backup.timer && [ "$(systemctl is-active debateai-preview-backup.timer || true)" = active ] || { echo "TB6_NOT_DONE: the backup timer did not start (the API and the website are up)"; exit 1; }
RZ=$(readyz "$UIP"); echo "T's website /readyz (Host 127.0.0.1:$UIP, as Caddy's health check asks it, with no secret): ${RZ##*$'\n'} $(jq -c '{releaseKey, reasons}' <<<"${RZ%$'\n'*}" 2>/dev/null || echo '(no JSON)')"
[ "${RZ##*$'\n'}" = 200 ] && [ "$(jq -r .releaseKey <<<"${RZ%$'\n'*}" 2>/dev/null)" = "$KEY" ] || { echo "TB6_NOT_DONE: T's website /readyz is not 200 for $KEY (the site is up on slot A; do not run TB7): ask"; exit 1; }
echo TB6_DONE
```

Note from R20 (2026-10-22): TB6 stopped inside the downtime with `differs: ["RestrictFileSystems"]` for both the API
and the website. The settings were the same; only the printing differed: the full `systemctl show` saved at TA0 leaves
an empty setting out, while `systemctl show -p` prints an empty deny list as a bare `~`. The owner approved resuming
with a copy of the TA0 capture that had a `RestrictFileSystems=~` line added, and the compare then said SAME. The tool
now reads a bare `~` as empty (for RestrictFileSystems, RestrictAddressFamilies and SystemCallFilter), so this stop
should not come back; a `~` followed by names is still a real list and is still compared.

From TB6 on, the team unlock and the creator read the current release's API from the release table and lock v2.

### TB7. Caddy with two slots

Caddy runs with `admin off`: the new file goes in with a restart (about one second), never a reload. On any miss the
old file goes back and Caddy restarts again: the site keeps running T on slot A, and side by side is not ready.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# TB7: the two-slot Caddyfile in place, restart; then the edge, the public site, the notify POST and the listener's 404s.
T0=$(date +%s)
[ "$(systemctl is-active "debateai-preview-api@$LABEL" || true)" = active ] && [ "$(systemctl is-active "debateai-preview-ui@$LABEL" || true)" = active ] || { echo "TB7_NOT_DONE: T's API or website is not active (TB6 first; nothing changed)"; exit 1; }
RZ=$(readyz "$UIP"); [ "${RZ##*$'\n'}" = 200 ] && [ "$(jq -r .releaseKey <<<"${RZ%$'\n'*}" 2>/dev/null)" = "$KEY" ] || { echo "TB7_NOT_DONE: T's website /readyz is not 200 for $KEY (nothing changed)"; exit 1; }
cmp -s "$C" "$S/preflight/Caddyfile.live" || { echo "TB7_NOT_DONE: the live Caddyfile changed since TA0 (nothing changed): ask"; exit 1; }
[ -s "$S/Caddyfile.two-slot" ] && [ ! -e "$S/Caddyfile.before-two-slot" ] || { echo "TB7_NOT_DONE: the two-slot file is missing, or TB7 ran before (look first)"; exit 1; }
cad validate --config "$S/Caddyfile.two-slot" --adapter caddyfile >/dev/null 2>&1 || { echo "TB7_NOT_DONE: Caddy's validation refused the two-slot file (nothing changed)"; exit 1; }
cp -p "$C" "$S/Caddyfile.before-two-slot"
back() { R="is back"; install -o root -g root -m 0644 "$S/Caddyfile.before-two-slot" "$C.new" && mv "$C.new" "$C" && cmp -s "$S/Caddyfile.before-two-slot" "$C" || R="did NOT go back (the live file may still be the two-slot one)"; systemctl restart caddy || true; CA=$(systemctl is-active caddy || true); echo "TB7_NOT_DONE: $1; the old Caddyfile $R; after its restart Caddy is $CA (active: the site runs T on slot A and side by side is not ready; anything else: the site is DOWN, look at caddy now) (ask)"; exit 1; }
install -o root -g root -m 0644 "$S/Caddyfile.two-slot" "$C.new"
mv "$C.new" "$C"
systemctl restart caddy || back "caddy did not restart on the two-slot file"
cmp -s "$S/Caddyfile.two-slot" "$C" || back "the two-slot file is not the live file"
[ "$(systemctl is-active caddy || true)" = active ] || back "caddy is not active on the two-slot file"
EK="000 none"; for i in $(seq 1 30); do EK=$(edgekey); [ "$EK" = "200 $KEY" ] && break; sleep 1; done
echo "edge 127.0.0.1:3090/readyz: $EK"
[ "$EK" = "200 $KEY" ] || back "the edge did not answer 200 with x-debateai-release $KEY within 30 s (no slot healthy)"
PC=$(curl -s -o /dev/null -m 15 -w '%{http_code}' https://v3-preview.dezbatere.ro/ || true); echo "public / without the password: $PC"
[ "$PC" = 401 ] || back "the public site does not answer 401 without the password (got $PC)"
RP=$(curl -s -o /dev/null -m 15 -w '%{http_code}' https://v3-preview.dezbatere.ro/readyz || true); echo "public /readyz without the password: $RP"
[ "$RP" = 404 ] || back "the public route does not refuse /readyz with its own 404 before the password (got $RP)"
NC=$(curl -s -o /dev/null -m 15 -w '%{http_code}' -X POST -H 'Content-Type: application/json' --data '{}' https://v3-preview.dezbatere.ro/api/v1/billing/netopia/notify || true); echo "notify POST: $NC"
[ "$NC" = 503 ] || back "NETOPIA's notify POST does not reach T's API (got $NC, expected 503)"
for PTH in / /login /livez /readyz/; do XC=$(curl -s -o /dev/null -m 15 -w '%{http_code}' "http://127.0.0.1:3090$PTH" || true); echo "listener GET $PTH: $XC"; [ "$XC" = 404 ] || back "the listener answered GET $PTH with $XC, not 404"; done
XC=$(curl -s -o /dev/null -m 15 -w '%{http_code}' -X POST http://127.0.0.1:3090/readyz || true); echo "listener POST /readyz: $XC"
[ "$XC" = 404 ] || back "the listener answered POST /readyz with $XC, not 404"
XC=$(curl -s -o /dev/null -m 15 -w '%{http_code}' --path-as-is http://127.0.0.1:3090/readyz/../api || true); echo "listener GET /readyz/../api: $XC"
[ "$XC" = 404 ] || back "the listener answered /readyz/../api with $XC, not 404"
XC=$(curl -s -o /dev/null -m 15 -w '%{http_code}' 'http://127.0.0.1:3090/readyz?probe=1' || true); echo "listener GET /readyz with a query: $XC"
[ "$XC" = 200 ] || back "the listener did not answer /readyz with a query string (the rewrite clears it) with 200"
echo "Caddy restarted with two slots, checked $(( $(date +%s) - T0 )) s after this step began"
echo TB7_DONE
```

### TB8. T's runner, by hand

B7 on T's instance. Nothing older than T can be claimed (TB1 drained R19), so T's runner re-sends nothing at its start.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# TB8: start T's runner by hand. Refuses on any start-up, register, engine, capacity or login refusal line.
V=$(cat "$S/new-register-version"); RU=debateai-preview-runner@$LABEL
case "$(systemctl is-active "$RU" || true)" in inactive|failed) ;; *) echo "TB8_NOT_DONE: T's runner is already running"; exit 1;; esac
[ "$(systemctl is-active "debateai-preview-api@$LABEL" || true)" = active ] && [ "$(systemctl is-active "debateai-preview-ui@$LABEL" || true)" = active ] || { echo "TB8_NOT_DONE: T's API or website is not active (TB6 first)"; exit 1; }
[ "$(jq -r --arg l "$LABEL" '.releases[$l].services.runner.sourceRevision' "$LOCK")" = "$REV" ] && [ "$(jq -r --arg l "$LABEL" '.releases[$l].services.runner.publication.registerVersion' "$LOCK")" = "$V" ] || { echo "TB8_NOT_DONE: the runner's pin is not T on $V"; exit 1; }
[ "$(grep -c "^REGISTER_VERSION=$V\$" "$E/runner-$LABEL.env")" = 1 ] && [ "$(grep -c "^RELEASE_KEY=$KEY\$" "$E/runner-$LABEL.env")" = 1 ] || { echo "TB8_NOT_DONE: runner-$LABEL.env is not T's on $V"; exit 1; }
[ "$(psqlq "SELECT count(*) FROM core.work_item WHERE run_id IS NOT NULL AND (state = 'READY' OR (state = 'CLAIMED' AND claim_deadline <= clock_timestamp()))")" = 0 ] || { echo "TB8_NOT_DONE: something is claimable; the runner is not started (ask)"; exit 1; }
[ "$(gs "$GD" "$PD" | jq -r .state)" = active ] && [ "$(gs "$GAN" "$PAN" | jq -r .state)" = active ] || { echo "TB8_NOT_DONE: a spending gate is not active (TB0g?); the runner is not started"; exit 1; }
T0=$(date +%s)
systemctl start "$RU" || echo "systemctl start of T's runner returned non-zero"
for i in $(seq 1 80); do [ "$(journalctl -u "$RU" --since "@$T0" -o cat --no-pager | grep -cE 'PREVIEW_RUNNER_(STARTED|STARTUP_REFUSED|STOPPED_ON_FAILURE)|PREVIEW_LIFECYCLE_PRESTART_REFUSED' || true)" -gt 0 ] && break; sleep 3; done
STL=$(journalctl -u "$RU" --since "@$T0" -o cat --no-pager | grep '^PREVIEW_RUNNER_STARTED ' | grep "\"sourceRevision\":\"$REV\"" | grep "\"releaseKey\":\"$KEY\"" | head -n 1 || true)
[ -n "$STL" ] || { echo "TB8_NOT_DONE: no PREVIEW_RUNNER_STARTED naming REV and $KEY"; exit 1; }
echo "startupDispatched: $(grep -o '"startupDispatched":[0-9]*' <<<"$STL" | cut -d: -f2)"
sleep 20
BADL=$(journalctl -u "$RU" --since "@$T0" -o cat --no-pager | grep -E 'GATE_CAPACITY_UNREAD|UNAUTHENTICATED|STARTUP_REFUSED|PRESTART_REFUSED|STOPPED_ON_FAILURE|_MISMATCH|_UNSEALED|ENGINE_REQUIRES|ENGINE_[A-Z_]*REFUSED|REGISTER_[A-Z_]*REFUSED' || true)
[ -z "$BADL" ] || { echo "$BADL" | cut -c1-300; echo "TB8_NOT_DONE: a refusal, capacity or login line in the runner's journal (above)"; exit 1; }
[ "$(systemctl is-active "$RU" || true)" = active ] && [ "$(systemctl show -p NRestarts --value "$RU")" = 0 ] || { echo "TB8_NOT_DONE: the runner is not active with NRestarts 0 after 20 s"; exit 1; }
echo TB8_DONE
```

### TB9. The checks (read-only)

B8's checks on T's instances, plus the release table, the memory caps, the boot target and the edge.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# TB9: read-only. Every check prints OK or BAD; the last line is the verdict.
V=$(cat "$S/new-register-version"); BAD=0
ok() { echo "OK   $1"; }; bad() { echo "BAD  $1"; BAD=$((BAD + 1)); }
for SVC in api runner; do M=$(journalctl --no-pager -o cat -u "debateai-preview-$SVC@$LABEL" _SYSTEMD_INVOCATION_ID="$(systemctl show -p InvocationID --value "debateai-preview-$SVC@$LABEL")" | grep -o '"deploymentMode":"[a-z]*"' | sort -u || true); if [ "$M" = '"deploymentMode":"hosted"' ]; then ok "HOSTED_$SVC"; else bad "HOSTED_$SVC"; fi; done
for U in "api@$LABEL" "ui@$LABEL" "runner@$LABEL" provider-budget anthropic-budget postgresql hatchet hatchet-gateway turnstile egress; do if [ "$(systemctl is-active "debateai-preview-$U" || true)" = active ] && [ "$(systemctl show -p NRestarts --value "debateai-preview-$U")" = 0 ]; then ok "ACTIVE_$U"; else bad "ACTIVE_$U"; fi; done
if [ "$(systemctl --failed --no-legend --plain | grep -c debateai || true)" = 0 ]; then ok NO_FAILED_DEBATEAI_UNIT; else bad NO_FAILED_DEBATEAI_UNIT; fi
if [ "$(systemctl is-active debateai-preview-backup.timer || true)" = active ]; then ok BACKUP_TIMER_ACTIVE; else bad BACKUP_TIMER_ACTIVE; fi
for SVC in api runner; do if [ "$(grep -c "^REGISTER_VERSION=$V\$" "$E/$SVC-$LABEL.env")" = 1 ] && [ "$(grep -c '^DEBATEAI_DEPLOYMENT_MODE=hosted$' "$E/$SVC-$LABEL.env")" = 1 ] && [ "$(grep -c "^RELEASE_KEY=$KEY\$" "$E/$SVC-$LABEL.env")" = 1 ]; then ok "ENV_${V}_HOSTED_$SVC"; else bad "ENV_${V}_HOSTED_$SVC"; fi; done
for SVC in api runner; do if [ "$(ps -o args= -p "$(systemctl show -p MainPID --value "debateai-preview-$SVC@$LABEL")" | grep -c "auth-dev-candidate-$LABEL-$SVC/" || true)" = 1 ]; then ok "RUNS_THIS_RELEASE_$SVC"; else bad "RUNS_THIS_RELEASE_$SVC"; fi; done
echo "ledger $(psqlq "SELECT count(*)||'|'||max(name) FROM public.debateai_schema_migration"), max_connections $(psqlq "SHOW max_connections")"
if [ "$(psqlq "SELECT register_version FROM register.register_version ORDER BY register_version DESC LIMIT 1")" = "$V" ]; then ok "REGISTER_$V"; else bad "REGISTER_$V"; fi
if [ "$(psqlq "SHOW max_connections")" = 320 ]; then ok MAX_CONNECTIONS_320; else bad MAX_CONNECTIONS_320; fi
if [ "$(jq -r --arg l "$LABEL" --arg r "$REV" --arg v "$V" '[.schema, (.releases | keys | join(",")), ([.releases[$l].services[] | select(.sourceRevision == $r and .publication.registerVersion == $v)] | length)] | map(tostring) | join(" ")' "$LOCK")" = "preview-lifecycle-release-lock-v2 $LABEL 3" ]; then ok LOCK_V2_T_THREE_TIMES; else bad LOCK_V2_T_THREE_TIMES; fi
if cmp -s "$ART/native-plan-verify.json" "$NP" && cmp -s "$S/native-plan.before.json" "$ONP"; then ok NATIVE_PLANS; else bad NATIVE_PLANS; fi
ST=$(lc release-check.mjs status 2>&1 || true)
if [ "$(jq -r --arg l "$LABEL" '[.releases[] | select(.label == $l and .state == "CURRENT" and .slot == "A" and .units.api == "active" and .units.ui == "active" and .units.runner == "active")] | length' <<<"$ST" 2>/dev/null)" = 1 ]; then ok STATUS_T_CURRENT; else bad STATUS_T_CURRENT; fi
for U in runner:3221225472 api:2147483648 ui:1073741824; do if [ "$(systemctl show -p MemoryMax --value "debateai-preview-${U%%:*}@$LABEL")" = "${U#*:}" ]; then ok "MEMORYMAX_${U%%:*}"; else bad "MEMORYMAX_${U%%:*}"; fi; done
if grep -qxF "Wants=debateai-preview-api@$LABEL.service debateai-preview-ui@$LABEL.service" /etc/systemd/system/debateai-preview.target.d/60-current-release.conf; then ok TARGET_NAMES_T; else bad TARGET_NAMES_T; fi
if [ "$(edgekey)" = "200 $KEY" ]; then ok EDGE_T; else bad EDGE_T; fi
if [ "$(gs "$GD" "$PD" | jq -r .state)" = active ] && [ "$(gs "$GAN" "$PAN" | jq -r .state)" = active ]; then ok BOTH_GATES_ACTIVE; else bad BOTH_GATES_ACTIVE; fi
NC=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' --data '{}' https://v3-preview.dezbatere.ro/api/v1/billing/netopia/notify || true)
if [ "$NC" = 503 ]; then ok NOTIFY_503; else bad "NOTIFY_503 (got $NC)"; fi
BC=$(systemd-run --quiet --pipe --wait --collect --uid="$AU" --gid="$AGRP" --property=EnvironmentFile="$E/api-$LABEL.env" --setenv=NODE_USE_ENV_PROXY=1 --setenv=HTTPS_PROXY=http://127.0.0.1:3180 '--setenv=NO_PROXY=localhost,127.0.0.1,[::1],v3-preview.dezbatere.ro' --working-directory="$CAPI/dialectical-engine" "$N" --import tsx apps/api/src/billing/check-cli.ts 2>&1 || true)
echo "$BC" | grep -vE 'DeprecationWarning|trace-deprecation' || true
if echo "$BC" | grep -q '^1 of 16 checks need attention\.$' && [ "$(echo "$BC" | grep -c '^✗' || true)" = 1 ] && echo "$BC" | grep '^✗' | grep -q placeholders; then ok BILLING_CHECK_15_OF_16; else bad BILLING_CHECK_15_OF_16; fi
[ "$BAD" = 0 ] || { echo "TB9_NOT_DONE: $BAD check(s) BAD"; exit 1; }
echo TB9_DONE
```

Then the release's own checks, and the owner starts one short real debate on the site: it must finish, on T's runner.

### TB10. The N-1 baseline names the live release (on the Mac)

After TB9 the live release is `REV` (`LABEL`, in the names file). The N-1 compatibility job
(`.github/workflows/n1-compatibility.yml`) runs the database suites of the commit `tests/n1-baseline.json` names against
every later schema, so that file must name `REV` before the next upload: the next upload's SB4 (`N1_BASELINE`) refuses
until a `REV` that contains this change. On the Mac, in the repository checkout, with the owner's yes for the PR (the
standing order: latest dev first, push, PR to dev, fix CI, merge), fill in the three values and run:

```sh
NN=rNN; REV='<the 40-character commit of T, the release that is now live>'; LABEL='<its label, from the names file>'
git fetch origin dev && git switch -c "chore/n1-baseline-$NN" origin/dev
jq --arg c "$REV" --arg r "$LABEL" '.commit = $c | .reason = $r | .knownRed = []' dialectical-engine/tests/n1-baseline.json > "$TMPDIR/n1-baseline.json" && mv "$TMPDIR/n1-baseline.json" dialectical-engine/tests/n1-baseline.json
[ "$(node dialectical-engine/tools/n1-baseline.mjs commit)" = "$REV" ] && git diff --stat && git add dialectical-engine/tests/n1-baseline.json && git commit -m "chore(n1): the N-1 baseline names $LABEL ($NN)"
git push -u origin "chore/n1-baseline-$NN" && gh pr create --base dev --title "chore(n1): the N-1 baseline names $LABEL" --body "tests/n1-baseline.json names $REV, the release live on the test site, so the N-1 compatibility job checks that commit's database suites on every later schema."
```

The diff must change exactly the two lines `commit` and `reason`, and empty `knownRed` (the previous release's own stale
tests; `setAside` stays). Once CI is green, merge it (the job itself runs on this PR: it checks `REV`'s suites against
dev's schema). The job, `old-code-on-new-schema`, is not a required check, so read it yourself before merging. If it
names a `setAside` entry as STALE (a test set aside for tables that `REV` now holds itself), delete that entry in
this PR. If it is red only on a test of `REV` that is red on `REV`'s own schema too (run that file at `REV`
without `DEBATEAI_TEST_SCHEMA_FROM` to tell), fix the test on dev in this PR and add its full name to `knownRed` with
the reason; a test that tests the migration chain itself goes to `setAside` instead (tools/n1-baseline.mjs). Never list
a failure that only the schema migrated ahead causes: that is the incompatibility the job exists to catch.

### The way back from T

**rbA-T: before TB3** (no migration ran, nothing published, the layout unchanged). R19's rbA on T's names: it starts R19
exactly as it was. `max_connections` stays 320 and a redeployed gate stays (both harmless for R19); T's per-release
files stay where they are, unused. Give it `yes` or `no` for the runner (`bash -s -- yes`). If TB2 stopped half way,
finish B2's restart part by hand first (PostgreSQL, Hatchet, the witness `check` must say `PASS`, then the gateway).

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# rbA-T: start R19 as it was. Only before TB3.
RUNNER=${1:-}
[ "$RUNNER" = yes ] || [ "$RUNNER" = no ] || { echo "RBA_T_NOT_DONE: say yes or no for the runner (bash -s -- yes)"; exit 1; }
for U in postgresql hatchet hatchet-gateway; do [ "$(systemctl is-active debateai-preview-$U || true)" = active ] || { echo "RBA_T_NOT_DONE: $U is not active (bring the database side back first)"; exit 1; }; done
[ "$(psqlq "SELECT count(*)||'|'||max(name) FROM public.debateai_schema_migration")" = "$(cat "$S/ledger-before")" ] || { echo "RBA_T_NOT_DONE: a migration ran: use rbB-T"; exit 1; }
[ "$(psqlq "SELECT register_version FROM register.register_version ORDER BY register_version DESC LIMIT 1")" = "$(cat "$S/register-before")" ] || { echo "RBA_T_NOT_DONE: a version was published: use rbB-T"; exit 1; }
cmp -s "$S/native-plan.before.json" "$ONP" && cmp -s "$S/release-lock.before.json" "$LOCK" || { echo "RBA_T_NOT_DONE: native-plan.json or the lock moved: use rbB-T"; exit 1; }
[ ! -e "$S/systemd-T.list" ] && [ ! -e "$S/operator-lifecycle-v1.before" ] || { echo "RBA_T_NOT_DONE: TB5 changed the layout: use rbB-T"; exit 1; }
for F in api.env runner.env ui.env; do cmp -s "$S/$F.before" "$E/$F" || { echo "RBA_T_NOT_DONE: $F moved: ask"; exit 1; }; done
for U in api ui runner; do [ "$(grep -cF "$OLABEL" /etc/systemd/system/debateai-preview-$U.service.d/zzzzzzzzzz-lifecycle-release.conf || true)" -ge 1 ] || { echo "RBA_T_NOT_DONE: the $U drop-in does not name R19: use rbB-T"; exit 1; }; done
T0=$(date +%s)
systemctl start debateai-preview-api || echo "systemctl start api returned non-zero"
for i in $(seq 1 80); do [ "$(journalctl -u debateai-preview-api --since "@$T0" -o cat --no-pager | grep -cE 'PREVIEW_API_STARTED|PREVIEW_API_STARTUP_REFUSED|PREVIEW_LIFECYCLE_PRESTART_REFUSED' || true)" -gt 0 ] && break; sleep 3; done
[ "$(journalctl -u debateai-preview-api --since "@$T0" -o cat --no-pager | grep 'PREVIEW_API_STARTED' | grep -c "\"sourceRevision\":\"$OREV\"" || true)" -ge 1 ] || { echo "RBA_T_NOT_DONE: no PREVIEW_API_STARTED naming R19"; exit 1; }
systemctl start debateai-preview-ui || echo "systemctl start ui returned non-zero"
c=000; for i in $(seq 1 40); do c=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3100/login || true); [ "$c" = 200 ] && break; sleep 3; done
[ "$c" = 200 ] || { echo "RBA_T_NOT_DONE: the website does not answer /login with 200"; exit 1; }
echo "DOWNTIME END (rbA-T) $(date -u)"
systemctl start debateai-preview-backup.timer || { echo "RBA_T_NOT_DONE: the backup timer did not start (the API and the website are up)"; exit 1; }
if [ "$RUNNER" = yes ]; then
  [ "$(psqlq "SELECT count(*) FROM core.work_item WHERE run_id IS NOT NULL AND (state = 'READY' OR (state = 'CLAIMED' AND claim_deadline <= clock_timestamp()))")" = 0 ] && [ "$(gs "$GD" "$PD" | jq -r .state)" = active ] && [ "$(gs "$GAN" "$PAN" | jq -r .state)" = active ] || { echo "RBA_T_NOT_DONE: something is claimable or a gate is not active; the runner is left stopped"; exit 1; }
  T1=$(date +%s); systemctl start debateai-preview-runner || echo "systemctl start runner returned non-zero"
  for i in $(seq 1 80); do [ "$(journalctl -u debateai-preview-runner --since "@$T1" -o cat --no-pager | grep -cE 'PREVIEW_RUNNER_(STARTED|STARTUP_REFUSED|STOPPED_ON_FAILURE)|PREVIEW_LIFECYCLE_PRESTART_REFUSED' || true)" -gt 0 ] && break; sleep 3; done
  [ "$(journalctl -u debateai-preview-runner --since "@$T1" -o cat --no-pager | grep 'PREVIEW_RUNNER_STARTED' | grep -c "\"sourceRevision\":\"$OREV\"" || true)" -ge 1 ] && [ "$(journalctl -u debateai-preview-runner --since "@$T1" -o cat --no-pager | grep -cE 'GATE_CAPACITY_UNREAD|UNAUTHENTICATED' || true)" = 0 ] || { echo "RBA_T_NOT_DONE: R19's runner did not start cleanly"; exit 1; }
fi
echo RBA_T_DONE
```

**rbB-T: from TB3 on, at any later point.** It works out which of TB5, TB6 and TB7 ran and undoes only those, in this
order:
1. T's website and API stop (the downtime starts again); T's runner stops only once no work is READY or CLAIMED (a
   busy runner is never stopped: after 10 minutes it gives up and asks);
2. the old Caddyfile goes back (when TB7 installed the new one) and Caddy restarts;
3. T's units, instance drop-ins and target move into `$S/systemd-T/` (of the shared `debateai-preview.target.d` only
   T's `60-current-release.conf`: the Anthropic gate's `50-anthropic-gate.conf` stays), and R19's units, drop-in folders
   and links come back from `$S/systemd-old/` (when TB5 ran);
4. R19's operator folder comes back (T's moves to `$S/operator-lifecycle-v1.T`) and the v1 lock comes back (lock v2
   moves to `$S/release-lock.v2-T.json`);
5. the cold copy's data **and** config folders come back (the current ones are moved aside as
   `….after-<stamp>`, never deleted), so `max_connections` is 200 again; it revokes the restored sessions and marks
   the restore fence (H11) before any API starts;
6. R19's API, website, backup timer and runner start.

**Everything written to the database after TB2 is lost with it**: T's version, the release table, and anything people
did on the site since. Sign-outs, password changes and other revocations since then would come back with it, so the
script revokes every restored session first. When the release it starts carries NV-07, the public library stays empty
until the owner releases the hold: H11 step 4. Nothing is deleted. If rbB-T stops half way, read the line it printed: everything before it is
done, nothing after it is; finish with the owner.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# rbB-T: from TB3 on. Stop T (its runner only with no open work), put back what TB7, TB5 and TB6 changed, restore the cold
# copy's data and config folders, start R19. Nothing is deleted: what T used moves into S.
TS=$(date -u +%Y%m%dT%H%M%SZ); PGP=/var/lib/postgresql/18; PGC=/etc/debateai-v3-preview/postgresql; SOCK=/run/debateai-v3-preview/postgresql
UD=/etc/systemd/system; OP=/opt/debateai-v3-preview/operator/lifecycle-v1
LEDGER0=$(cat "$S/ledger-before"); REG0=$(cat "$S/register-before")
sha256sum -c --quiet "$S/pg18-cold.sha256" || { echo "RBB_T_NOT_DONE: the cold copy is missing or does not match its sha256 (nothing stopped)"; exit 1; }
for F in api.env.before runner.env.before ui.env.before release-lock.before.json native-plan.before.json old-plans.txt; do [ -s "$S/$F" ] || { echo "RBB_T_NOT_DONE: $S/$F is missing (nothing stopped)"; exit 1; }; done
for F in $(cat "$S/old-plans.txt"); do [ -s "$F" ] || { echo "RBB_T_NOT_DONE: the old plan $F is missing (nothing stopped)"; exit 1; }; done
for D in "$OCAPI" "$OCUI" "$OCRUN"; do [ -d "$D/dialectical-engine" ] || { echo "RBB_T_NOT_DONE: R19's folder $D is missing (nothing stopped)"; exit 1; }; done
cmp -s "$S/native-plan.before.json" "$ONP" || { echo "RBB_T_NOT_DONE: native-plan.json moved (nothing stopped): ask"; exit 1; }
for F in api.env runner.env ui.env; do cmp -s "$S/$F.before" "$E/$F" || { echo "RBB_T_NOT_DONE: the live $F moved (nothing stopped): ask"; exit 1; }; done
CC=$S/rbB-config-check-$TS; install -d -o root -g root -m 0700 "$CC"; tar -C "$CC" -xzf "$S/pg18-v3-preview-config.tgz"
CD=$(diff -r "$CC/postgresql" "$PGC" | grep -vE '^(diff -r |[0-9]+(,[0-9]+)?[acd][0-9]+(,[0-9]+)?$|---$)' || true)
[ -z "$CD" ] || [ "$(printf '%s\n' "$CD" | grep -vcE '^[<>] max_connections = (200|320)([^0-9]|$)' || true)" = 0 ] || { echo "RBB_T_NOT_DONE: the live PostgreSQL config differs from the copy's by more than max_connections (nothing stopped; look first)"; exit 1; }
if [ -e "$S/systemd-old.txt" ]; then while read -r NM; do [ -e "$S/systemd-old/$NM" ] || [ -L "$S/systemd-old/$NM" ] || { echo "RBB_T_NOT_DONE: $S/systemd-old/$NM is missing (nothing stopped)"; exit 1; }; done < "$S/systemd-old.txt"; fi
MODE0=$(stat -c '%a %U:%G' "$PGP/v3-preview"); CMODE0=$(stat -c '%a %U:%G' "$PGC")
date -u +%s >> "$S/downtime-start-epoch"; echo "DOWNTIME START (rbB-T) $(date -u)"
systemctl stop "debateai-preview-ui@$LABEL" "debateai-preview-api@$LABEL" debateai-preview-backup.timer || true
for U in "debateai-preview-ui@$LABEL" "debateai-preview-api@$LABEL"; do case "$(systemctl is-active "$U" || true)" in inactive|failed) ;; *) echo "RBB_T_NOT_DONE: $U is still running"; exit 1;; esac; done
case "$(systemctl is-active "debateai-preview-runner@$LABEL" || true)" in
  inactive|failed) ;;
  *) OW=x; for i in $(seq 1 120); do OW=$(psqlq "SELECT count(*) FROM core.work_item WHERE state IN ('READY', 'CLAIMED')"); [ "$OW" = 0 ] && break; sleep 5; done
     [ "$OW" = 0 ] || { echo "RBB_T_NOT_DONE: T's runner still holds $OW open item(s) after 10 minutes; the site is DOWN, nothing else changed: ask (run rbB-T again once they finish; a busy runner is never stopped)"; exit 1; }
     systemctl stop "debateai-preview-runner@$LABEL" || true;;
esac
case "$(systemctl is-active "debateai-preview-runner@$LABEL" || true)" in inactive|failed) ;; *) echo "RBB_T_NOT_DONE: T's runner is still running"; exit 1;; esac
if [ -e "$S/Caddyfile.before-two-slot" ] && ! cmp -s "$S/Caddyfile.before-two-slot" "$C"; then
  install -o root -g root -m 0644 "$S/Caddyfile.before-two-slot" "$C.new" && mv "$C.new" "$C" || { echo "RBB_T_NOT_DONE: the old Caddyfile did not go in (T's two-slot file is still live; the app services are stopped): ask"; exit 1; }
  cmp -s "$S/Caddyfile.before-two-slot" "$C" && systemctl restart caddy || { echo "RBB_T_NOT_DONE: the old Caddyfile did not go back, or Caddy did not restart on it"; exit 1; }
fi
if [ -e "$S/systemd-T.list" ]; then
  # T's boot target drop-in is one file of the shared debateai-preview.target.d (the gate's drop-in stays in place).
  install -d -o root -g root -m 0700 "$S/systemd-T" "$S/systemd-T/debateai-preview.target.d"
  while read -r NM; do if [ -e "$UD/$NM" ] || [ -L "$UD/$NM" ]; then mv "$UD/$NM" "$S/systemd-T/$NM" || { echo "RBB_T_NOT_DONE: T's $NM did not move into $S/systemd-T (the names before it in $S/systemd-T.list are there, R19's units are still in $S/systemd-old; the app services are stopped): ask"; exit 1; }; fi; done < "$S/systemd-T.list"
  while read -r NM; do mv "$S/systemd-old/$NM" "$UD/$NM" || { echo "RBB_T_NOT_DONE: R19's $NM did not come back from $S/systemd-old (T's units are in $S/systemd-T, the names before it in $S/systemd-old.txt are back; the app services are stopped): ask"; exit 1; }; done < "$S/systemd-old.txt"
  # TB5 lists the links only after the unit files moved: a TB5 that stopped before that moved no link.
  if [ -e "$S/systemd-old-wants.txt" ]; then
    while read -r F; do mv "$S/systemd-old-wants/$F" "$UD/$F" || { echo "RBB_T_NOT_DONE: the link $F did not come back from $S/systemd-old-wants (R19's units are back, the links before it in $S/systemd-old-wants.txt too; the app services are stopped): ask"; exit 1; }; done < "$S/systemd-old-wants.txt"
  fi
fi
if [ -e "$S/operator-lifecycle-v1.before" ]; then
  mv "$OP" "$S/operator-lifecycle-v1.T" || { echo "RBB_T_NOT_DONE: T's operator folder did not move to $S/operator-lifecycle-v1.T (R19's units are back; R19's operator folder is still $S/operator-lifecycle-v1.before): ask"; exit 1; }
  mv "$S/operator-lifecycle-v1.before" "$OP" || { echo "RBB_T_NOT_DONE: R19's operator folder did not come back: NO operator folder is installed (R19's is $S/operator-lifecycle-v1.before, T's $S/operator-lifecycle-v1.T): ask"; exit 1; }
fi
if [ -e "$S/release-lock.v1.json" ]; then
  if [ -e "$LOCK" ]; then mv "$LOCK" "$S/release-lock.v2-T.json" || { echo "RBB_T_NOT_DONE: lock v2 did not move to $S/release-lock.v2-T.json (R19's units and operator folder are back): ask"; exit 1; }; fi
  mv "$S/release-lock.v1.json" "$LOCK" || { echo "RBB_T_NOT_DONE: R19's v1 lock did not come back: NO lock is installed (R19's is $S/release-lock.v1.json, T's $S/release-lock.v2-T.json): ask"; exit 1; }
fi
cmp -s "$S/release-lock.before.json" "$LOCK" || { echo "RBB_T_NOT_DONE: the lock is not R19's v1 lock; the app services are stopped"; exit 1; }
systemctl daemon-reload
for U in api ui runner; do [ "$(grep -cF "$OLABEL" "$UD/debateai-preview-$U.service.d/zzzzzzzzzz-lifecycle-release.conf" || true)" -ge 1 ] || { echo "RBB_T_NOT_DONE: R19's $U unit is not back; the app services are stopped"; exit 1; }; done
CID0=$(docker ps -q --no-trunc --filter label=com.docker.compose.project=debateai-v3-preview --filter label=com.docker.compose.service=hatchet-lite || true)
systemctl stop debateai-preview-hatchet-gateway debateai-preview-hatchet debateai-preview-postgresql || { echo "RBB_T_NOT_DONE: a stop failed (look first)"; exit 1; }
for U in postgresql hatchet hatchet-gateway; do [ "$(systemctl is-active debateai-preview-$U || true)" = inactive ] || { echo "RBB_T_NOT_DONE: $U is not inactive (nothing restored)"; exit 1; }; done
[ ! -e "$PGP/v3-preview.after-$TS" ] && [ ! -e "$PGC.after-$TS" ] || { echo "RBB_T_NOT_DONE: a folder named after-$TS exists"; exit 1; }
mv "$PGP/v3-preview" "$PGP/v3-preview.after-$TS" || { echo "RBB_T_NOT_DONE: the data folder could not be moved aside; the database is STOPPED"; exit 1; }
tar -C "$PGP" -xzf "$S/pg18-v3-preview-cold.tgz" || { echo "RBB_T_NOT_DONE: the data restore failed; the old folder is $PGP/v3-preview.after-$TS; the database is STOPPED"; exit 1; }
mv "$PGC" "$PGC.after-$TS" || { echo "RBB_T_NOT_DONE: the config folder could not be moved aside; the database is STOPPED"; exit 1; }
tar -C /etc/debateai-v3-preview -xzf "$S/pg18-v3-preview-config.tgz" || { echo "RBB_T_NOT_DONE: the config restore failed; the old folder is $PGC.after-$TS; the database is STOPPED"; exit 1; }
[ "$(stat -c '%a %U:%G' "$PGP/v3-preview")" = "$MODE0" ] && [ "$(stat -c '%a %U:%G' "$PGC")" = "$CMODE0" ] || { echo "RBB_T_NOT_DONE: a restored folder's mode or owner differs; the database is STOPPED"; exit 1; }
systemctl start debateai-preview-postgresql || { echo "RBB_T_NOT_DONE: PostgreSQL did not start on the restored folders"; exit 1; }
for i in $(seq 1 30); do /usr/lib/postgresql/18/bin/pg_isready -q -h "$SOCK" -p 5434 && break; sleep 2; done
[ "$(psqlq "SELECT count(*)||'|'||max(name) FROM public.debateai_schema_migration")" = "$LEDGER0" ] && [ "$(psqlq "SELECT register_version FROM register.register_version ORDER BY register_version DESC LIMIT 1")" = "$REG0" ] && [ "$(psqlq "SHOW max_connections")" = 200 ] || { echo "RBB_T_NOT_DONE: the restored database is not ledger $LEDGER0, register $REG0, 200 connections"; exit 1; }
psqlq "UPDATE identity.session SET revoked_at = GREATEST(clock_timestamp(), created_at) WHERE revoked_at IS NULL" >/dev/null && psqlq "UPDATE staff.privilege_session SET revoked_at = GREATEST(clock_timestamp(), created_at) WHERE revoked_at IS NULL" >/dev/null || { echo "RBB_T_NOT_DONE: the restored sessions were not revoked; the database is up, the app services are stopped"; exit 1; }
FENCE=/var/lib/debateai-v3-preview/api/restore-fence/fence; FH=$(psqlq "SELECT to_regclass('identity.restore_fence') IS NOT NULL") || { echo "RBB_T_NOT_DONE: the restored database did not answer the fence question; the sessions are revoked, the app services are stopped"; exit 1; }
if [ -d "${FENCE%/*}" ]; then case "$FH" in t) install -m 0600 -o "$(stat -c %U "${FENCE%/*}")" -g "$(stat -c %G "${FENCE%/*}")" /dev/null "$FENCE" || { echo "RBB_T_NOT_DONE: the restore fence was not marked; the app services are stopped"; exit 1; } ;; f) if [ -e "$FENCE" ]; then mv "$FENCE" "$S/restore-fence.before-$TS" || { echo "RBB_T_NOT_DONE: the restore fence did not move aside; the app services are stopped"; exit 1; }; fi ;; *) echo "RBB_T_NOT_DONE: the fence answer was '$FH'; the sessions are revoked, the app services are stopped"; exit 1 ;; esac; fi
systemctl start debateai-preview-hatchet || { echo "RBB_T_NOT_DONE: Hatchet did not start"; exit 1; }
CID=; for i in $(seq 1 30); do CID=$(docker ps -q --no-trunc --filter label=com.docker.compose.project=debateai-v3-preview --filter label=com.docker.compose.service=hatchet-lite || true); [ -n "$CID" ] && break; sleep 2; done
IP=$(docker inspect "$CID" --format '{{(index .NetworkSettings.Networks "debateai-v3-preview-internal").IPAddress}}' || true)
[ -n "$CID" ] && { [ -z "$CID0" ] || [ "$CID" = "$CID0" ]; } || { echo "RBB_T_NOT_DONE: the Hatchet container is missing or changed; the gateway is NOT started: stop and ask"; exit 1; }
ALLOW=$(systemctl show -p IPAddressAllow --value debateai-preview-hatchet-gateway.service)
echo " $ALLOW " | grep -qF -e " $IP/32 " -e " $IP " || { echo "RBB_T_NOT_DONE: Hatchet's address is not in the gateway's IPAddressAllow; the gateway is NOT started"; exit 1; }
W=$(/usr/bin/env -i PATH=/usr/local/bin:/usr/bin:/bin /usr/local/bin/node /opt/debateai-v3-preview/operator/gateway/gateway-route-witness.mjs check 2>&1) && grep -q PASS <<<"$W" || { echo "RBB_T_NOT_DONE: the gateway witness did not say PASS (its output stays unprinted: it may name an address); the gateway is NOT started"; exit 1; }
systemctl start debateai-preview-hatchet-gateway.service || { echo "RBB_T_NOT_DONE: the gateway did not start"; exit 1; }
T0=$(date +%s)
systemctl start debateai-preview-api || echo "systemctl start api returned non-zero"
for i in $(seq 1 80); do [ "$(journalctl -u debateai-preview-api --since "@$T0" -o cat --no-pager | grep -cE 'PREVIEW_API_STARTED|PREVIEW_API_STARTUP_REFUSED|PREVIEW_LIFECYCLE_PRESTART_REFUSED' || true)" -gt 0 ] && break; sleep 3; done
[ "$(journalctl -u debateai-preview-api --since "@$T0" -o cat --no-pager | grep 'PREVIEW_API_STARTED' | grep -c "\"sourceRevision\":\"$OREV\"" || true)" -ge 1 ] || { echo "RBB_T_NOT_DONE: no PREVIEW_API_STARTED naming R19"; exit 1; }
systemctl start debateai-preview-ui || echo "systemctl start ui returned non-zero"
c=000; for i in $(seq 1 40); do c=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3100/login || true); [ "$c" = 200 ] && break; sleep 3; done
[ "$c" = 200 ] || { echo "RBB_T_NOT_DONE: the website does not answer /login with 200; the runner is left stopped"; exit 1; }
echo "DOWNTIME END (rbB-T) $(date -u)"
systemctl start debateai-preview-backup.timer || { echo "RBB_T_NOT_DONE: the backup timer did not start; the runner is left stopped"; exit 1; }
[ "$(psqlq "SELECT count(*) FROM core.work_item WHERE run_id IS NOT NULL AND (state = 'READY' OR (state = 'CLAIMED' AND claim_deadline <= clock_timestamp()))")" = 0 ] && [ "$(gs "$GD" "$PD" | jq -r .state)" = active ] && [ "$(gs "$GAN" "$PAN" | jq -r .state)" = active ] || { echo "RBB_T_NOT_DONE: something is claimable or a gate is not active; the runner is left stopped (ask)"; exit 1; }
T1=$(date +%s); systemctl start debateai-preview-runner || echo "systemctl start runner returned non-zero"
for i in $(seq 1 80); do [ "$(journalctl -u debateai-preview-runner --since "@$T1" -o cat --no-pager | grep -cE 'PREVIEW_RUNNER_(STARTED|STARTUP_REFUSED|STOPPED_ON_FAILURE)|PREVIEW_LIFECYCLE_PRESTART_REFUSED' || true)" -gt 0 ] && break; sleep 3; done
[ "$(journalctl -u debateai-preview-runner --since "@$T1" -o cat --no-pager | grep 'PREVIEW_RUNNER_STARTED' | grep -c "\"sourceRevision\":\"$OREV\"" || true)" -ge 1 ] && [ "$(journalctl -u debateai-preview-runner --since "@$T1" -o cat --no-pager | grep -cE 'GATE_CAPACITY_UNREAD|UNAUTHENTICATED' || true)" = 0 ] || { echo "RBB_T_NOT_DONE: R19's runner did not start cleanly"; exit 1; }
echo "kept for the owner: $PGP/v3-preview.after-$TS and $PGC.after-$TS (the database as T left it; they hold secrets), $S/systemd-T, $S/operator-lifecycle-v1.T, $S/release-lock.v2-T.json"
echo RBB_T_DONE
```

After rbB-T the next plan is made from `$S/native-plan.before.json` again, and the next upload is a transition again (T
fixed forward, with a new number).

## Side-by-side release (from T+1)

**In plain words.** From T+1 on, an upload stops nothing that is running. The new release (`LABEL`) starts next to the
current one (`OLABEL`), in the other slot, with its own units, env files, native plan and lock entry. The migrations go
in while the old release keeps serving (each one is `-- n1: expand`, and the old release proves the database "one release
ahead" against a list root pins for it). Then one command switches the site: the new pair takes the traffic, the old
website and API stop, and the old runner finishes its own debates and retires by itself (side-by-side spec §4, §6, §12).
Going back is the same switch in the other direction ("The way back, side by side" below). A release whose release
check says `DRAINED_PATH` (a migration that is not `n1: expand`) takes "Drained upload on the template layout" instead.

**How each step runs.** As in the transition: one script per step, `set -euo pipefail`, the names file (SB1 makes it),
`<STEP>_NOT_DONE` guards, `<STEP>_DONE` last, no env value printed except `REGISTER_VERSION`, `RELEASE_KEY`,
`DEBATEAI_DEPLOYMENT_MODE`, `MAIL_SENDMAIL_PATH`, `PAYMENT_MARKS_AVAILABLE` and `NETOPIA_LOGO_ID` (not secret) and
ports. The traps of the transition hold, and so do the three house rules of "A normal release on a hosted base"
(one-line option values, a service's own ready sign, nothing that only a first start creates). Two more:
- **One switch command at a time.** Each `release-switch.mjs` command takes
  `/etc/debateai-v3-preview/lifecycle/release-switch.lock`; another one meanwhile refuses `RELEASE_SWITCH_BUSY`. A lock
  left by an ssh drop names its path and how to clear it (WB4).
- **The old release's tools are the installed ones.** `lc` runs the shared operator folder. SB4 says whether the new
  release changed it (`LIFECYCLE_FILES`); only then, after the owner reviewed the change, SB10 swaps the folder.

**The database-ahead pieces (D5).** When the new release adds migrations, the old release must still be able to
(re)start beside the newer database: `release-artifacts.mjs database-ahead` writes the list of the new steps and the new
release's whole forward chain (schema `preview-database-ahead-v1`, `steps` 1 to 64, `newerChain` 1 to 4,096, at most
2,162,688 bytes) as `$ART/database-ahead-$OLABEL.json`; root installs it as
`/etc/debateai-v3-preview/auth-dev-v1/database-ahead-$OLABEL.json` and pins it on the old release with
`prestart.mjs accept-ahead`, before the migrations. The new release is pinned only later (SB10), so accept-ahead holds
the file to the new release's own source manifest it names (root-owned, the sha256 the file names, an API manifest of
the new label and revision listing each step's bytes); SB8 checks the same before it runs. From then on the old
release's prestart verifies with `--database-ahead` and its proof names the file.

**The order, and the way back from each point.**

| Step | What | The site | The way back from here |
|---|---|---|---|
| SB1 | names file (the old release read from the release table), archive `$S`, copies | up | nothing to undo |
| A2–A7, SB1b | staging, as in the hosted-base recipe; SB1b instead of A5 | up | nothing to undo |
| SB2 | the practice (owner rule), at a quiet hour | up | none |
| SB3 | register plan and proposal, in the new release's own native-plan file; the site's numbers are the live ones, or the owner's file's where `NEWNUM` names them | up | nothing to undo (SB3b sets the plan aside) |
| SB3b | only to run SB3 again: its plan, proposal and numbers record moved into `$S` | up | nothing to undo |
| SB3c | only when the owner's numbers file must take numbers back from a settings version | up | the file before is in `$S` |
| SB4 | the release check (read-only) | up | nothing to undo |
| SB5 | the three env files; the database-ahead file | up | nothing to undo (unused files) |
| SB5b | only when the payment marks list changes: the list in the new release's ui file | up | nothing to undo (an unused file; the one before is in `$S`) |
| SB5c | only the first upload with NV-03 (or after going back to a release without it): the UI-to-API proof in the new release's api and ui files | up | nothing to undo (unused files; the ones before are in `$S`) |
| SB5d | only when NETOPIA's logo id is first set or changes (or after going back to a release without it): the line in the new release's ui file | up | nothing to undo (an unused file; the one before is in `$S`) |
| SB5e | only at an upload that names `teamFunding` in SB3's `NEWNUM` (team funding on, other limits, off): team funding's eight lines in the new release's api file, or none | up | nothing to undo (an unused file; the one before is in `$S`) |
| SB6 | the owner's fresh yes | up | – |
| MT1, PM2, MT2 | only the first upload that lists the marks: Caddy's rule (see "Payment marks: the files and Caddy's rule") | up (one Caddy restart, about a second) | PM2 puts the old Caddyfile back itself |
| SB7 | the online backup | up | nothing to undo |
| SB8 | the database-ahead pin, then the migrations (the old release keeps serving) | up | the old release serves on; WB1 once SB10 staged the new one |
| SB9 | publish | up | WB1 (the version stays published, unused) |
| SB10 | verify plan, first proof, launch plans, pins, instance drop-ins, stage (and the operator folder swap, when reviewed) | up | WB1 (and the folder moved back) |
| SB11 | the new runner | up | WB1 |
| SB12 | the new API and website, not ready | up | WB1 |
| SB13 | the switch | up | WB2 |
| SB13b | the team member's test debate runs on the new release (read-only) | up | WB2 |
| LOGOCHECK | only in an upload whose SB5d ran: NETOPIA's logo on the new release (read-only) | up | – |
| SB13c | on the Mac: the PR that makes `tests/n1-baseline.json` name the new release | up | – (the next upload needs it) |
| SB14 | later: the old release retired; its receipt | up | WB2 (its runner restarts in database-ahead mode) |
| SB14b | only after a reboot or a runner crash during the drain: the runners start again | up | – |
| SB15 | later, on the owner's yes: the release before the old one, archived | up | move its folders back |
| CLEARLOOK, CLEAR1 | later, when the disk is short, on the owner's yes: one archive folder, or the seven folders of one unused label, deleted for good (SB15b) | up | none: NOTHING is kept |

After SB8 the online backup is a last resort only (spec §11): going back is the switch the other way, never a restore.

**While MAIN-SITE.md's 6b is open** (`PREVIEW_ASKS_OPEN_TO=everyone-with-listed-buyers` in the API and runner files:
the site open before real payments, and only the accounts on the team line may buy; the same holds for its 8.1b, the
same value with real payments). SB5's `derive` copies the value
and the team line, which is then the list of buyers, into the new release's files byte for byte, and its SAME checks
hold both releases to the same value (`SAME_PREVIEW_ASKS_OPEN_TO`) and the same list (`SAME_PREVIEW_TEAM_USER_IDS_JSON`).
Never change the list (MAIN-SITE.md's BUYERS) from SB3 to the end of the upload. The value can be set only when every
release that may run, or be gone back to, carries it: an older API refuses it at start (`PREVIEW_ASKS_OPEN_TO_INVALID`)
and lets any signed-in account buy on NETOPIA's sandbox. So 6b opens only after the upload that brings it is over
and you have decided not to go back to the release before (WB2 is still possible after SB14), and before any way
back to a release older than that one (WB2 included) come MAIN-SITE.md's PWON, then ASKS_CLOSE. After SB13b, edit
the first line of MAIN-SITE.md's names file, then run its OPENCHECK. The Team page's list of approved buyers
(MAIN-SITE.md 6b.3, on a release that carries it) is in the database, so both releases read the same one and nothing
is copied. Removing an account there works at any time; adding one waits from SB3 until the upload is over, and before
a WB2 to a release older than the one that carries the list, the security alert of every change made with the tools
unlocked that day must have arrived (MAIN-SITE.md 5.6): that release does not know the alert, and once current again it
would drop one still waiting to go out.

**The upload that first carries the partner rule** (`docs/legal/2026-11-24-partner-model-out.md`): before its SB1,
QWENOUT ("Taking Qwen out of the live line-up") must print `QWENOUT_DONE`. While the active version seats Qwen, its SB2
and SB3 stop anyway, with the site unchanged; while an open debate can still call Qwen, nothing else stops the upload,
and its texts would go live untrue.

**The legal texts' day.** An upload that carries a new version of the Terms of Service or the Privacy Policy gives it
the upload day as its effective day. Every upload is built from `origin/dev` (SB1's `REV`), and dev changes only through
a pull request, so the day reaches the upload this way, on the Mac, before SB1:

1. A branch from `origin/dev`.
2. From `dialectical-engine/`, with the upload day, the dry run, then the real run:

```sh
pnpm run legal:redate --date YYYY-MM-DD --dry-run   # every line it would change; nothing is written
pnpm run legal:redate --date YYYY-MM-DD             # sets the day everywhere, regenerates, archives, runs legal:release-check
```

3. Commit what it wrote, open a pull request into dev, and merge it.
4. Only then SB1: its `REV` is that merge.

What the command dates, and what it leaves. It reads the release the site runs from `tests/n1-baseline.json` (the commit
it names). A document whose current version has an archive copy in that commit is released: the command leaves it at the
day it has, and prints `<document>: released, keeps <day>`. Every other document takes the new day: in every language,
the day in the eyebrow and in the version line; in English, and in each translation that follows the current English
text, the same day wherever else the text gives it. Then the archive copies of its current version are removed, the
modules and the manifest are regenerated, each translation that followed the English text is recorded again as
following it, the archive step copies the current texts, and `legal:release-check` runs last. So when only one document
has a new version (Privacy Policy 1.2 beside a released Terms 1.1), only that one takes the upload day, and the other
keeps its own. A document that already carries the day given changes nothing, released or not, and the command prints
`<document>: from <day> to <day>; translations recorded again: none` for it, the same day twice. When no document
changes, it prints `no text to re-date to <day>: nothing to change` and still runs `legal:release-check`.

What it refuses, before it writes anything: a day not written `YYYY-MM-DD`; a day before today (Romanian time); a day
not after the day the document's previous version took effect; a day when both documents are released and carry another
day (a released text keeps its day, so a change to it needs a new version number); any change while a translation of
either document, in a language the release offers, follows an older English text (the archive step would keep that
untranslated text under the current number for good, so translate it and record it first); an English version line it
cannot read (`**Version N.M · Effective <day> <Month> <year> · …`); a draft whose eyebrow or version line does not carry
its current day in the command's words; a `tests/n1-baseline.json` that names no commit; a folder outside a git clone;
and a clone that does not hold the commit `tests/n1-baseline.json` names (fetch it first). That file names a new release
only once the pull request after its upload (SB13c) is merged, so until then the command does not see that release:
after an upload, do not re-date the version that upload carried.

A day before the upload would read as a change made retroactive, which the Terms promise never to do. So if the switch
(SB13) happens on a later day than the one set, run the command again with the new day, through the same four steps,
before SB1. When the note of the change asks for the owner's answer on when a version takes effect (for Terms 1.1:
`docs/legal/2026-11-24-partner-model-out.md`, "Terms section 14 and this change"), that answer is recorded in the note
before SB1, and the day given to the command follows it.

What else checks the day. `legal:release-check` does not: it passes with any day the command accepts. On the
side-by-side path nothing else does either, so this step is the check. On the drained path PRECHECK reads both English
texts of the new release by the same rule, with the live release read on the server: a text whose current version has an
archive copy in `OREV`'s commit (the live release, from the release lock, read in the reference clone A2 made) must keep
the day it has in that commit; any other text must carry today (Bucharest). A text that does not stops PRECHECK with
`legal-date`. The main-site runbook (`deploy/preview-auth-dev/v1/MAIN-SITE.md`) follows the same rule in both places it
checks the day: 1.8 step 3, in the preparation, and 2.1 step 1, on the upload day before the downtime.

### SB1. Names, the archive `$S` and the copies the way back needs

The old release is the release table's CURRENT one, read through `release-check.mjs status`, never typed; the new
release takes the other slot. `KEY` is `r<newest register + 1>-<first 12 hex of REV>`.

```sh
set -euo pipefail
# SB1: this release's names file, its archive folder S and the copies the way back needs. Nothing live changes.
NN=rNN                                                    # this release's number, e.g. r21
REV='<the full 40-character dev commit>'                  # on the Mac: git fetch origin dev && git rev-parse refs/remotes/origin/dev
LOCK=/etc/debateai-v3-preview/lifecycle/release-lock.json; E=/etc/debateai-v3-preview/auth-dev-v1
L=/opt/debateai-v3-preview/operator/lifecycle-v1/dialectical-engine/deploy/preview-lifecycle/v1
NAMES=/root/preview-archive/$NN-names.sh; SP=/root/preview-archive/$NN-S.txt
psqlq() { runuser -u postgres -- /usr/lib/postgresql/18/bin/psql -h /run/debateai-v3-preview/postgresql -p 5434 -d debateai -XAt -c "$1"; }
lc() { /usr/bin/env -i PATH=/usr/sbin:/usr/bin:/sbin:/bin /opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node "$L/$1" "${@:2}"; }
[ ! -e "$NAMES" ] && [ ! -e "$SP" ] || { echo "SB1_NOT_DONE: $NAMES or $SP exists (look first)"; exit 1; }
printf '%s\n' "$NN" | grep -qxE 'r[0-9]+' && printf '%s\n' "$REV" | grep -qxE '[0-9a-f]{40}' || { echo "SB1_NOT_DONE: NN or REV is not filled in"; exit 1; }
[ "$(jq -r '.schema // "none"' "$LOCK")" = preview-lifecycle-release-lock-v2 ] || { echo "SB1_NOT_DONE: the lock is not v2: the transition (T) comes first"; exit 1; }
ST=$(lc release-check.mjs status 2>&1) || { echo "$ST"; echo "SB1_NOT_DONE: release-check.mjs status refused, or its bad list names a draining runner stopped with open work (above: run its next command, then this step again)"; exit 1; }
jq -r '.releases[] | "\(.label) \(.releaseKey) slot \(.slot) \(.state) units \(.units.api)/\(.units.ui)/\(.units.runner) open work \(.openWork)"' <<<"$ST"
OLABEL=$(jq -r '[.releases[] | select(.state == "CURRENT") | .label] | if length == 1 then .[0] else "" end' <<<"$ST")
[ -n "$OLABEL" ] || { echo "SB1_NOT_DONE: the release table does not name exactly one current release"; exit 1; }
OSLOT=$(jq -r --arg o "$OLABEL" '.releases[] | select(.label == $o) | .slot' <<<"$ST")
case "$OSLOT" in A) SLOT=B; UIP=3200; APIP=3201; OUIP=3100;; B) SLOT=A; UIP=3100; APIP=3101; OUIP=3200;; *) echo "SB1_NOT_DONE: the old release's slot is unread"; exit 1;; esac
OKEY=$(jq -r --arg o "$OLABEL" '.releases[$o].releaseKey' "$LOCK"); OREV=$(jq -r --arg o "$OLABEL" '.releases[$o].services.api.sourceRevision' "$LOCK")
OCAPI=$(jq -r --arg o "$OLABEL" '.releases[$o].services.api.sourceRoot' "$LOCK"); OCUI=$(jq -r --arg o "$OLABEL" '.releases[$o].services.ui.sourceRoot' "$LOCK"); OCRUN=$(jq -r --arg o "$OLABEL" '.releases[$o].services.runner.sourceRoot' "$LOCK")
[ "$OCAPI" = "/opt/debateai-v3-preview/releases/auth-dev-candidate-$OLABEL-api" ] && [ "$OCUI" = "/opt/debateai-v3-preview/releases/auth-dev-candidate-$OLABEL-ui" ] && [ "$OCRUN" = "/opt/debateai-v3-preview/releases/auth-dev-candidate-$OLABEL-runner" ] || { echo "SB1_NOT_DONE: the old release's three folders are not its own"; exit 1; }
OPLANS=$(dirname "$(jq -r --arg o "$OLABEL" '.releases[$o].services.api.basePlan.path' "$LOCK")")
for F in api ui runner; do [ "$(jq -r --arg o "$OLABEL" --arg f "$F" '.releases[$o].services[$f].basePlan.path' "$LOCK")" = "$OPLANS/$F-launch.json" ] || { echo "SB1_NOT_DONE: the old release's $F plan is not in $OPLANS"; exit 1; }; done
ONP=$E/native-plan-$OLABEL.json
[ "$(jq -r .operation "$ONP")" = verify ] && [ "$(jq -r .sourceRevision "$ONP")" = "$OREV" ] && [ "$REV" != "$OREV" ] || { echo "SB1_NOT_DONE: $ONP is not the old release's verify plan, or REV is the old release"; exit 1; }
# OSTORE, the pnpm store A3 starts from: the old release's own copy (A3 makes one), else the store its own upload's names file names.
OSTORE=/opt/debateai-v3-preview/artifacts/auth-dev-$OLABEL/pnpm-store
if [ ! -d "$OSTORE/v11" ]; then ONAMES=$(grep -lx "LABEL=$OLABEL" /root/preview-archive/r*-names.sh 2>/dev/null | head -n 1 || true); OSTORE=$( [ -n "$ONAMES" ] && sed -n 's/^OSTORE=//p' "$ONAMES" || true); fi
[ -n "$OSTORE" ] && [ -d "$OSTORE/v11" ] || { echo "SB1_NOT_DONE: no pnpm store to start from: $OLABEL has none of its own, and the one its upload's names file names (${OSTORE:-none}) is gone (its release archived?): ask"; exit 1; }
echo "pnpm store for A3: $OSTORE"
LABEL=${REV:0:9}-$NN-v1
printf '%s\n' "$LABEL" | grep -qxE '[a-z0-9][a-z0-9-]{0,62}[a-z0-9]' || { echo "SB1_NOT_DONE: $LABEL is not a release label of at most 64 characters"; exit 1; }
REG0=$(psqlq "SELECT register_version FROM register.register_version ORDER BY register_version DESC LIMIT 1") || { echo "SB1_NOT_DONE: the database is unreadable"; exit 1; }
KEY="r$((REG0 + 1))-${REV:0:12}"
printf '%s\n' "$KEY" | grep -qxE 'r[1-9][0-9]*-[0-9a-f]{12}' || { echo "SB1_NOT_DONE: $KEY is not a release key"; exit 1; }
AU=$(systemctl show -p User --value "debateai-preview-api@$OLABEL")
[ -n "$AU" ] && [ "$AU" != root ] || { echo "SB1_NOT_DONE: the API's user is empty or root"; exit 1; }
AGRP=$(id -gn "$AU")
[ ! -e "/opt/debateai-v3-preview/artifacts/auth-dev-$LABEL" ] && [ ! -e "/opt/debateai-v3-preview/releases/auth-dev-candidate-$LABEL-api" ] || { echo "SB1_NOT_DONE: this release's artifacts folder or folders exist"; exit 1; }
for F in "native-plan-$LABEL.json" "api-$LABEL.env" "ui-$LABEL.env" "runner-$LABEL.env" "database-ahead-$OLABEL.json"; do [ ! -e "$E/$F" ] || { echo "SB1_NOT_DONE: $E/$F exists (look first)"; exit 1; }; done
[ -d "/opt/debateai-v3-preview/artifacts/auth-dev-$OLABEL/source-reference" ] || { echo "SB1_NOT_DONE: the old release's reference clone is missing"; exit 1; }
S=/root/preview-archive/$NN-$(date -u +%Y%m%dT%H%M%SZ)
install -d -o root -g root -m 0700 "$S"
umask 077
printf '%s\n' "$S" > "$SP"
{ printf 'REV=%s\nLABEL=%s\nKEY=%s\nSLOT=%s\nUIP=%s\nAPIP=%s\nOREV=%s\nOLABEL=%s\nOKEY=%s\nOSLOT=%s\nOUIP=%s\nOCAPI=%s\nOCUI=%s\nOCRUN=%s\nOPLANS=%s\nOSTORE=%s\nAU=%s\nAGRP=%s\nS=$(cat %s)\n' "$REV" "$LABEL" "$KEY" "$SLOT" "$UIP" "$APIP" "$OREV" "$OLABEL" "$OKEY" "$OSLOT" "$OUIP" "$OCAPI" "$OCUI" "$OCRUN" "$OPLANS" "$OSTORE" "$AU" "$AGRP" "$SP"
  cat <<'EOF'
umask 022
RELS=/opt/debateai-v3-preview/releases
R=$RELS
ART=/opt/debateai-v3-preview/artifacts/auth-dev-$LABEL
OART=/opt/debateai-v3-preview/artifacts/auth-dev-$OLABEL
CAPI=$RELS/auth-dev-candidate-$LABEL-api
CUI=$RELS/auth-dev-candidate-$LABEL-ui
CRUN=$RELS/auth-dev-candidate-$LABEL-runner
STORE=$ART/pnpm-store
N=/opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node
L=/opt/debateai-v3-preview/operator/lifecycle-v1/dialectical-engine/deploy/preview-lifecycle/v1
E=/etc/debateai-v3-preview/auth-dev-v1
NP=$E/native-plan-$LABEL.json
ONP=$E/native-plan-$OLABEL.json
LOCK=/etc/debateai-v3-preview/lifecycle/release-lock.json
C=/etc/debateai-v3-preview/public/Caddyfile
EDGE=/etc/debateai-v3-preview/ui-edge.caddy.secret
HB_ON="$(jq -c '.billing="on"' /etc/debateai-v3-preview/hosted-billing-v1.json 2>/dev/null || true)"
GD=/opt/debateai-v3-preview/operator/deepinfra-budget-v3
PD=/var/lib/debateai-v3-preview/provider-deepinfra-authority-v3
GAN=/opt/debateai-v3-preview/operator/anthropic-budget-v1
PAN=/var/lib/debateai-v3-preview/provider-anthropic-authority-v1
rel() { /usr/bin/env -i PATH=/usr/local/bin:/usr/bin:/bin TZ=UTC /opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node "$CAPI/dialectical-engine/deploy/preview-release/v1/release-artifacts.mjs" "$@"; }
nat() { ( cd "$CAPI/dialectical-engine" && /bin/sh -c 'exec 5<&0; p=$1; shift; printf %s "$p" 5<&- | "$@" 3<&0 0<&5 5<&-' sh '{"peerUrl":"postgresql://postgres@localhost/debateai?host=/run/debateai-v3-preview/postgresql&port=5434"}' /usr/sbin/runuser -u postgres -- /usr/bin/env -i PATH=/opt/debateai-toolchain/node-v26.8.2-linux-x64/bin:/usr/local/bin:/usr/bin:/bin LANG=C.UTF-8 LC_ALL=C.UTF-8 TZ=UTC /opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node "$CAPI/dialectical-engine/deploy/preview-auth-dev/v1/native-operator.mjs" --credential-fd 3 < /dev/null > "$1" ); echo "exit $?"; }
put() { install -o root -g root -m 0644 "$1" "$NP.new" && mv "$NP.new" "$NP" && cmp "$1" "$NP"; }
psqlq() { runuser -u postgres -- /usr/lib/postgresql/18/bin/psql -h /run/debateai-v3-preview/postgresql -p 5434 -d debateai -XAt -c "$1"; }
pre() { /usr/bin/env -i PATH=/usr/sbin:/usr/bin:/sbin:/bin /opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node "$L/prestart.mjs" "$@"; }
lc() { /usr/bin/env -i PATH=/usr/sbin:/usr/bin:/sbin:/bin /opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node "$L/$1" "${@:2}"; }
cslots() { /usr/bin/env -i PATH=/usr/local/bin:/usr/bin:/bin TZ=UTC /opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node "$CAPI/dialectical-engine/deploy/preview-release/v1/caddy-slots.mjs" "$@"; }
cad() { systemd-run --quiet --pipe --wait --collect -p EnvironmentFile=/etc/debateai-v3-preview/public/caddy.env /usr/bin/caddy "$@"; }
readyz() { curl -s -m 5 -w '\n%{http_code}' "http://127.0.0.1:$1/readyz" || true; }
edgekey() { { curl -s -m 15 -o /dev/null -D - http://127.0.0.1:3090/readyz || true; } | tr -d '\r' | awk 'NR == 1 { s = $2 } tolower($1) == "x-debateai-release:" { k = $2 } END { print (s == "" ? "000" : s) " " (k == "" ? "none" : k) }'; }
gs() { /usr/bin/python3 -I "$1/preview_budget_authority.py" status --private "$2"; }
activev() { local o=${OKEY%%-*}; if [ -f "$L/settings-version.mjs" ] && [ -f "$OCAPI/dialectical-engine/tools/settings-version/cli.ts" ]; then lc settings-version.mjs status | sed -n 's/^DEBATEAI_SETTINGS_STATUS //p' | jq -er .effectiveActive; else printf '%s\n' "${o#r}"; fi; }
EOF
} > "$NAMES"
chmod 0600 "$NAMES" "$SP"
. "$NAMES"
umask 077
for SVC in api ui runner; do cp -p "$E/$SVC-$OLABEL.env" "$S/$SVC-$OLABEL.env.before"; chmod 0600 "$S/$SVC-$OLABEL.env.before"; done
cp -p "$LOCK" "$S/release-lock.before.json"
cp -a "$ONP" "$S/native-plan.before.json"
jq -r --arg o "$OLABEL" '.releases[$o].services.api.basePlan.path, .releases[$o].services.ui.basePlan.path, .releases[$o].services.runner.basePlan.path' "$LOCK" > "$S/old-plans.txt"
( cd /etc/systemd/system && tar -czf "$S/systemd-before.tgz" debateai-preview-* debateai-preview.target debateai-preview.target.d ) || { echo "SB1_NOT_DONE: the copy of the systemd files failed (the boot target or its drop-in is missing?): ask"; exit 1; }
psqlq "SELECT count(*)||'|'||max(name) FROM public.debateai_schema_migration" > "$S/ledger-before"
psqlq "SELECT register_version FROM register.register_version ORDER BY register_version DESC LIMIT 1" > "$S/register-before"
activev > "$S/active-before" || { echo "SB1_NOT_DONE: settings-version.mjs status refused (the active settings version is unread): ask"; exit 1; }
grep -qxE '[1-9][0-9]*' "$S/active-before" || { echo "SB1_NOT_DONE: no active settings version read"; exit 1; }
umask 022
cmp -s "$S/native-plan.before.json" "$ONP" && cmp -s "$S/release-lock.before.json" "$LOCK" || { echo "SB1_NOT_DONE: a copy differs from the live file"; exit 1; }
for SVC in api ui runner; do cmp -s "$S/$SVC-$OLABEL.env.before" "$E/$SVC-$OLABEL.env" || { echo "SB1_NOT_DONE: the copy of $SVC-$OLABEL.env differs"; exit 1; }; done
echo "S=$S ART=$ART; new release $LABEL, key $KEY, slot $SLOT; old release $OLABEL ($OKEY, slot $OSLOT); ledger $(cat "$S/ledger-before"), register $(cat "$S/register-before"), active settings $(cat "$S/active-before")"
echo SB1_DONE
```

Then stage the new release with A2, A3 and A4–A7 of "A normal release on a hosted base" (their scripts read this names
file): the bundle since `OREV`, the reference clone, six folders, the store, six manifests, two builds with
`--models all-models --release-key "$KEY"` (`KEY` from this names file), and six `PREVIEW_RELEASE_VERIFIED` lines. One
exception: A5 compares the build values with the shared `ui.env`, which is no longer any live release's file. Run SB1b
instead of A5, so the order is A2, A3, A4, SB1b, A6, A7.

SB1 finds `OSTORE`, the pnpm store A3 copies, by itself, and prints it (`pnpm store for A3: …`): the old release's own
copy (`/opt/debateai-v3-preview/artifacts/auth-dev-<OLABEL>/pnpm-store`, which its A3 made), else the store named on
the `OSTORE=` line of the names file of the old release's own upload (a release staged without its own copy installed
from that one). A store goes away only with its release's folders, when SB15 archives that release. So SB4 never
names for archiving the release whose folder holds `OSTORE` (until the switch, this upload may be undone and staged
again from the old release, from the same store), and SB15 refuses to archive a release whose folder holds the store
the next upload starts from.

### SB1b. The build values, against the old release's own `ui-<label>.env`

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# SB1b: A5 on the template layout: the public build values of the all-models list, for the name the old release answers as, against ui-<OLABEL>.env, by hash only.
[ ! -e "$S/build-env-all-models.json" ] && [ ! -e "$S/ui-model-list-changed" ] || { echo "SB1B_NOT_DONE: an earlier build-env output exists"; exit 1; }
ORIGIN=$(sed -n 's/^PUBLIC_APP_URL=//p' "$E/ui-$OLABEL.env")
[ -n "$ORIGIN" ] || { echo "SB1B_NOT_DONE: ui-$OLABEL.env names no PUBLIC_APP_URL"; exit 1; }
rel build-env --models all-models --release-key "$KEY" --origin "$ORIGIN" > "$S/build-env-all-models.json"
for K in NODE_ENV PUBLIC_APP_URL NEXT_PUBLIC_PREVIEW_FREE_MODEL_IDS_JSON TURNSTILE_SITE_KEY; do
  T=$(jq -r --arg k "$K" '.values[$k].sha256' "$S/build-env-all-models.json"); U=$(sed -n "s/^$K=//p" "$E/ui-$OLABEL.env" | tr -d '\n' | sha256sum | cut -d' ' -f1)
  echo "$K tool ${T:0:16} ui-$OLABEL.env ${U:0:16}"
  [ "$T" = "$U" ] && continue
  # The build list alone may differ: this release's code names other models. UILIST then writes it into ui-<LABEL>.env after SB5.
  [ "$K" = NEXT_PUBLIC_PREVIEW_FREE_MODEL_IDS_JSON ] || { echo "SB1B_NOT_DONE: $K differs from ui-$OLABEL.env"; exit 1; }
  printf '%s\n' "$K" > "$S/ui-model-list-changed"
  echo "$K: this release's build list differs from the old release's: UILIST writes it into ui-$LABEL.env after SB5"
done
[ "$(jq -r '.values.RELEASE_KEY.value' "$S/build-env-all-models.json")" = "$KEY" ] || { echo "SB1B_NOT_DONE: build-env did not print this release's key"; exit 1; }
echo SB1B_DONE
```

SB1b compares the values for the name the old release answers as (its `PUBLIC_APP_URL`, given to `build-env` as
`--origin`): on dezbatere.ro its address and its Turnstile key, on the test name the test name's. Every value must be
the same, except the build list (`NEXT_PUBLIC_PREVIEW_FREE_MODEL_IDS_JSON`) when this release's code names other models
than the old release's (for example DeepSeek's newer build): SB1b then says so and leaves `$S/ui-model-list-changed`,
and UILIST writes the new list into the new release's ui file right after SB5 ("A newer build of a seated model: the
upload that brings it"). Without it the new website would not start.

### SB2. The practice (on the Mac; owner rule: before every upload)

As "The practice" of the hosted-base recipe, on exactly `REV`, with the live register exported from the server, at a
quiet hour (it shares the gates' slots and daily pots with users, and counts toward the cap of 16 debates; on the
upload day itself it spends from the same day's pots as the team member's test debate after the switch, and POTS and
the gates' own refusals then say whether room is left). Its steps
are the practice guide's S-0 to S-7, S-3b included (`tools/preview-practice/README.md`): S-3b copies the server's
hosted billing into the practice folder, and S-5's `scp` brings it to `$P` on the Mac, where these lines run (in S-6's
second terminal). `formats` first, with the line-up file, as the hosted-base recipe shows; then the debate:

```sh
HB_ON="$(jq -c '.billing="on"' "$P/hosted-billing.json")"
PRACTICE_ACK=spends-real-money PRACTICE_DEEPINFRA_SOCKET="$D/deepinfra.sock" PRACTICE_ANTHROPIC_SOCKET="$D/anthropic.sock" node_modules/.bin/tsx tools/preview-practice/practice.ts debate --settings "$P/settings.env" --register-export "$P/register-export.json" --gate-status-deepinfra "$P/deepinfra-status.json" --gate-status-anthropic "$P/anthropic-status.json" --depth 1 --question en-nuclear --register-next --hosted-billing "$HB_ON" --checker deepseek --deepseek-enabled-on-gate yes --transcript --out "$P/debate-report"
```

**On the upload that switches the step before Start on** (SB3's `STARTSTEP=yes`), the practice runs with the very row
SB3 will publish: SHAPEON's `$S/shape-on.json`, which SHAPEON also put into the practice folder, so S-5's `scp`
brought it to `$P/shape-on.json` ("The step before Start, switched on in the upload"). Never the practice guide's
Step 4 file (`start-step-shape.json`): that one is for the throwaway register only. Three runs, each after S-3's fresh
gate status and its copy down again. First the debate above with the row added, so its changed rows match SB3's delta,
`debateShapePolicy` among them:

```sh
PRACTICE_ACK=spends-real-money PRACTICE_DEEPINFRA_SOCKET="$D/deepinfra.sock" PRACTICE_ANTHROPIC_SOCKET="$D/anthropic.sock" node_modules/.bin/tsx tools/preview-practice/practice.ts debate --settings "$P/settings.env" --register-export "$P/register-export.json" --gate-status-deepinfra "$P/deepinfra-status.json" --gate-status-anthropic "$P/anthropic-status.json" --depth 1 --question en-nuclear --register-next --hosted-billing "$HB_ON" --checker deepseek --deepseek-enabled-on-gate yes --shape-policy "$P/shape-on.json" --transcript --out "$P/debate-report"
```

Then the step itself on Free, 3 paths, no dig (the calls before Start go through the real DeepInfra and Anthropic
gates: the lists, the merge, the combine):

```sh
PRACTICE_ACK=spends-real-money PRACTICE_DEEPINFRA_SOCKET="$D/deepinfra.sock" PRACTICE_ANTHROPIC_SOCKET="$D/anthropic.sock" node_modules/.bin/tsx tools/preview-practice/practice.ts debate --settings "$P/settings.env" --register-export "$P/register-export.json" --gate-status-deepinfra "$P/deepinfra-status.json" --gate-status-anthropic "$P/anthropic-status.json" --register-next --hosted-billing "$HB_ON" --checker deepseek --deepseek-enabled-on-gate yes --shape-policy "$P/shape-on.json" --question ro --start-step free:3 --digs 0 --out "$P/start-month"
```

Then, only when the practice's own `settings.env` names the web search socket (`grep -c perplexity_budget_socket
"$P/settings.env"` prints 1) and the relay runs with its third socket (S-4, S-5), the paid plan at 5 paths, which
searches the web:

```sh
PRACTICE_ACK=spends-real-money PRACTICE_DEEPINFRA_SOCKET="$D/deepinfra.sock" PRACTICE_ANTHROPIC_SOCKET="$D/anthropic.sock" PRACTICE_PERPLEXITY_SOCKET="$D/perplexity.sock" node_modules/.bin/tsx tools/preview-practice/practice.ts debate --settings "$P/settings.env" --register-export "$P/register-export.json" --gate-status-deepinfra "$P/deepinfra-status.json" --gate-status-anthropic "$P/anthropic-status.json" --gate-status-perplexity "$P/perplexity-status.json" --register-next --hosted-billing "$HB_ON" --checker deepseek --deepseek-enabled-on-gate yes --shape-policy "$P/shape-on.json" --question ro --start-step premium:5 --digs 0 --out "$P/start-month"
```

Each must end with `PRACTICE_VERDICT PASS` (or `PASS_WITH_WARNINGS`, as the pass bar says). The start-step runs also
write their month lines (`PRE_START`, `DEBATE`) to `$P/start-month/start-month.jsonl`: read them on your screen, never
paste them (they hold amounts). Before piece 1 the Anthropic gate still allows two calls at once, so these runs can
be slower; they are not refused for it. A refusal before the first call (for example
`PRACTICE_START_STEP_NOT_IN_FORCE`) spends nothing: ask.

The pass bar and the row match are the hosted-base recipe's. LUNAROW keeps NanoGPT's row for Luna last in
`$P/settings.env` (and takes Amazon's out) first, or the practice stops with `PROVIDER_DISCOVERY_TARGET_SET_MISMATCH`;
piece 1, when a gate file changed, comes after SB2 and before SB3 ("The Amazon Bedrock gate: removed, and the steps
every upload keeps").

### SB3. The register plan and its proposal, in the new release's own native-plan file

The old release's verify plan (`native-plan-$OLABEL.json`, copied in SB1) is only read: nothing is swapped, so this
step needs no "nothing running" guard.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# SB3: the plan (billing-on inputs, the live checker) and the native operator's proposal, in the new release's own native-plan file.
LINEUP=''                                                 # "$ART/line-up.json" when LINEUP1017 wrote it (a seated model moved to its newer build), or on the first upload with the line-up row (T+1); else empty
NEWNUM=''                                                 # the numbers this upload takes from hosted-billing-v1.json, on purpose: any of perRunCeilingMicros dailyCeilingMicros askRoomReads billingPlans abuseLimits teamFunding, one space between; empty = the live numbers stay
LIMITS=''                                                 # only with billingPlans in NEWNUM: the plans whose limits change, up or down (read "What a change does to the people who already have a plan" below first), e.g. 'PLUS PRO'; else empty
STARTSTEP=''                                              # yes: this upload switches the step before Start on (SHAPEON ran first); else empty
PANEL=''                                                  # per-path: this upload switches grouped panel scoring on (see "Grouped panel scoring"); per-argument: back to one call per argument; empty: the base's row kept, or none
REG0=$(cat "$S/register-before"); AV=$(cat "$S/active-before"); OSITE=${OKEY%%-*}; OSITE=${OSITE#r}
[ "$(jq -r .billing <<<"$HB_ON")" = on ] || { echo "SB3_NOT_DONE: HB_ON is not the billing-on JSON (hosted-billing-v1.json does not read as JSON: put its last good copy back)"; exit 1; }
cmp -s "$S/native-plan.before.json" "$ONP" || { echo "SB3_NOT_DONE: the old release's verify plan moved since SB1"; exit 1; }
[ ! -e "$NP" ] || { echo "SB3_NOT_DONE: $NP exists (look first)"; exit 1; }
[ ! -e "$ART/native-plan-plan.json" ] && [ ! -e "$ART/register-proposal.json" ] && [ ! -e "$ART/site-inputs.json" ] || { echo "SB3_NOT_DONE: an earlier plan, proposal or numbers record exists (look first; SB3b sets them aside)"; exit 1; }
case "$STARTSTEP" in '') [ ! -e "$S/shape-on.json" ] || { echo "SB3_NOT_DONE: SHAPEON's row exists but STARTSTEP is empty: set STARTSTEP=yes, or move $S/shape-on.json aside first"; exit 1; }; SHAPE='';; yes) [ -s "$S/shape-on.json" ] && [ "$(wc -l < "$S/shape-on.json")" -eq 1 ] || { echo "SB3_NOT_DONE: STARTSTEP is yes but $S/shape-on.json is not SHAPEON's one-line row (SHAPEON first)"; exit 1; }; SHAPE=$(cat "$S/shape-on.json");; *) echo "SB3_NOT_DONE: STARTSTEP is yes or empty"; exit 1;; esac
# The base is the active settings version (kit v3): the old release's own verify plan while that is its site version,
# else the verify plan SV2 kept for the activated version; the choices a plan does not carry from its base come with it.
if [ "$AV" = "$OSITE" ]; then FROM=$S/native-plan.before.json; CP=$OART/native-plan-publish.json; else FROM=/opt/debateai-v3-preview/artifacts/settings-v$AV/native-plan-verify.json; CP=/opt/debateai-v3-preview/artifacts/settings-v$AV/native-plan-publish.json; fi
[ "$(jq -r .approval.publication.registerVersion "$FROM")" = "$AV" ] && [ "$(jq -r .approval.snapshotSha256 "$CP")" = "$(jq -r .approval.publication.snapshotSha256 "$FROM")" ] || { echo "SB3_NOT_DONE: no kept verify and publish plan names the active settings version $AV ($FROM): ask"; exit 1; }
# The numbers: the live version's, with exactly the inputs NEWNUM names taken from the file. Each line names an input, a
# plan and a member and says SAME, or DIFFERENT with higher or lower; no amount is printed. Nothing is written on a stop.
# Who holds a plan named in LIMITS: any open subscription whose history names it (a scheduled change counts for both plans).
if [ -n "$LIMITS" ]; then
  HOLD=$(psqlq "SELECT DISTINCT e.plan_id FROM billing.subscription_event e JOIN billing.subscription_latest_v s ON s.subscription_id = e.subscription_id WHERE s.kind NOT IN ('ENDED','WITHDRAWN','ERASURE_STOPPED')") || { echo "SB3_NOT_DONE: the open subscriptions could not be read (nothing was written): ask"; exit 1; }
  for P in $LIMITS; do if [ "$P" = FREE ]; then echo "FREE: HELD by everyone without a paid plan"; elif grep -qxF "$P" <<<"$HOLD"; then echo "$P: HELD by at least one open subscription"; else echo "$P: nobody holds it now"; fi; done
fi
TOOL=$CAPI/dialectical-engine/deploy/preview-release/v1/release-artifacts.mjs
[ -f "$TOOL" ] || { echo "SB3_NOT_DONE: $TOOL is missing: the new release is not staged (A2 to A7 first)"; exit 1; }
if grep -qF "'site-inputs':" "$TOOL"; then
  SI=$(rel site-inputs --operation report --from "$FROM" --site "$HB_ON") || { echo "SB3_NOT_DONE: the numbers could not be compared (the reason line above; nothing was written). SITE_INPUTS_REFUSED with --site: hosted-billing-v1.json does not have the six inputs (and, if it has teamFunding, that is no object). SITE_PLAN_LIST_DIFFERS: it lists other plans than the live version. INPUT_REFUSED, FROM_PLAN_INVALID or NATIVE_APPROVAL_REQUIRED: the live version's plan $FROM is not readable as a published hosted verify plan. Ask"; exit 1; }
  jq -r '.lines[]' <<<"$SI"
  rel site-inputs --operation compose --from "$FROM" --site "$HB_ON" ${NEWNUM:+--change "$NEWNUM"} ${LIMITS:+--limits "$LIMITS"} --out "$ART/site-inputs.json" > /dev/null || { echo "SB3_NOT_DONE: the numbers are not as NEWNUM and LIMITS name them (the reason line above names the inputs or plans; nothing was written). ARGUMENTS_REFUSED with --change or --limits: that list is misspelled (exact names, one space between, none twice). SITE_CHANGE_NOT_NAMED: the file differs from the live numbers there: name the input in NEWNUM to publish the file's value, or keep the live value with SB3c. SITE_CHANGE_NAMED_BUT_SAME: take it out of NEWNUM. SITE_LIMITS_NOT_NAMED: that plan's limits change, up or down, for the people already on it: read what that does to them under this step first, then name the plan in LIMITS. SITE_LIMITS_NAMED_BUT_SAME: take it out of LIMITS. SITE_INPUTS_REFUSED: the mix is not allowed (a per-debate ceiling above the day's). SITE_BILLING_SWITCH_DIFFERS, FROM_PLAN_INVALID or anything else: ask"; exit 1; }
  HB=$(jq -c .hostedBilling "$ART/site-inputs.json") && NAMED=$(jq -c .change "$ART/site-inputs.json") && jq -r --argjson seen "$(jq -c .lines <<<"$SI")" '(.lines - $seen)[]' "$ART/site-inputs.json" || { echo "SB3_NOT_DONE: $ART/site-inputs.json is unreadable (SB3b sets it aside): ask"; exit 1; }
else
  # A release older than the site-inputs command cannot publish changed numbers: the file must be the live numbers, whole.
  HB=$(jq -c .hostedBilling "$FROM"); NAMED='[]'
  [ -z "$NEWNUM$LIMITS" ] && [ "$(jq -cS 'def norm: if type == "number" then . + 0 elif type == "array" then map(norm) elif type == "object" then map_values(norm) else . end; norm' <<<"$HB")" = "$(jq -cS 'def norm: if type == "number" then . + 0 elif type == "array" then map(norm) elif type == "object" then map_values(norm) else . end; norm' <<<"$HB_ON")" ] || { echo "SB3_NOT_DONE: this release's tool has no site-inputs command, so this upload cannot publish changed numbers, and hosted-billing-v1.json must be the live numbers: empty NEWNUM and LIMITS, and SB3c to put the live numbers back in the file (or upload a newer commit)"; exit 1; }
fi
SEATS=$(jq -c '.answerSeats // empty' "$CP"); ROT=$(jq -r '.roleRotation // empty' "$CP"); DS=$(jq -r 'if .answerSeats == null and .checkerChoice.checker == "deepseek" then "yes" else empty end' "$CP")
echo "active settings version $AV; numbers taken from the file: ${NEWNUM:-none}; plans named in LIMITS: ${LIMITS:-none}; checker $([ -n "$DS" ] && echo deepseek || echo "${SEATS:-glm}"); rotation ${ROT:-on}"
rel native-plan --operation plan --from "$FROM" --source-manifest "$ART/candidate-api-source.json" ${SHAPE:+--debate-shape "$SHAPE"} ${DS:+--checker deepseek --deepseek-enabled-on-gate yes} ${SEATS:+--answer-seats "$SEATS"} ${ROT:+--role-rotation "$ROT"} ${PANEL:+--panel-scoring "$PANEL"} --hosted-billing "$HB" ${LINEUP:+--line-up "$LINEUP"} --out "$ART/native-plan-plan.json" || { echo "SB3_NOT_DONE: the release tool refused the plan"; exit 1; }
[ "$(jq -r .operation "$ART/native-plan-plan.json")" = plan ] && [ "$(jq -r '.hostedBilling.billing // "none"' "$ART/native-plan-plan.json")" = on ] && [ "$(jq -r .sourceRoot "$ART/native-plan-plan.json")" = "$CAPI" ] || { echo "SB3_NOT_DONE: the plan is not this release's billing-on plan"; exit 1; }
put "$ART/native-plan-plan.json" || { echo "SB3_NOT_DONE: put of the plan failed"; exit 1; }
OUT=$(nat "$ART/register-proposal.json"); echo "nat: $OUT"
[ "$OUT" = "exit 0" ] || { head -c 2000 "$ART/register-proposal.json"; echo; echo "SB3_NOT_DONE: the native operator refused the plan (PREVIEW_LINE_UP_POLICY_INVALID:<list>:partner_served or answer-seat-partner-served: the active settings version still seats Qwen; the site is unchanged: SB3b, then Taking Qwen out of the live line-up, then this upload again from SB1; PREVIEW_REGISTER_BASE_NOT_ACTIVE: settings were activated since SB1; with numbers named in NEWNUM also: the file's plans or limits are not lawful ones, for example a price that is not whole cents or a day share above the week's: check the file, then SB3b): ask"; exit 1; }
[ "$(jq -r .baseRegisterVersion "$ART/register-proposal.json")" = "$AV" ] && cmp -s "$S/native-plan.before.json" "$ONP" || { echo "SB3_NOT_DONE: the proposal is not based on the active settings version $AV, or the old plan moved"; exit 1; }
# The proposal is made from the database's own rows. Member by member, the numbers it changes there must be exactly
# the inputs NEWNUM names: no more (the plan's numbers were not the database's) and no fewer (a change did not take).
jq -e --argjson n "$NAMED" 'def pair(k): ([.delta[] | select(.rowKey == k)][0]) as $d | if $d == null then null else [($d.oldValueJsonText // "null" | fromjson), ($d.newValueJsonText | fromjson)] end; def moved(k; f): pair(k) as $v | ($v != null and (($v[0] | f) != ($v[1] | f))); {perRunCeilingMicros: moved("costEnvelopePolicy"; .per_run_ceiling_micros?), dailyCeilingMicros: moved("costEnvelopePolicy"; .daily_ceiling_micros?), askRoomReads: moved("admissionPolicy"; .ask_room_reads?), billingPlans: moved("billingPlans"; .), abuseLimits: moved("abuseLimits"; .), teamFunding: ([.delta[] | select(.reason == "owner-team-funding-input" and (.rowKey | IN("productRolePolicy", "staffAccessPolicy", "internalAllowancePolicy")))] | length > 0)} | [to_entries[] | select(.value) | .key] | sort == ($n | sort)' "$ART/register-proposal.json" > /dev/null || { echo "SB3_NOT_DONE: the numbers the proposal changes are not exactly the inputs NEWNUM names ($NAMED): the live plan's numbers are not the database's, or a named change did not take: ask (SB3b sets this plan aside)"; exit 1; }
if [ -n "$SHAPE" ]; then jq -e --argjson s "$(jq -c .startStep <<<"$SHAPE")" '[.delta[] | select(.rowKey == "debateShapePolicy")] | length == 1 and (.[0] | (.oldValueJsonText | fromjson) as $o | (.newValueJsonText | fromjson) as $n | ($n | del(.startStep) | del(.endGameAttackers) | if ($o | has("mapStepBounds")) then . else del(.mapStepBounds) end) == ($o | del(.endGameAttackers)) and $n.startStep == $s)' "$ART/register-proposal.json" > /dev/null || { echo "SB3_NOT_DONE: the debate shape row changes more than the start step: ask (SB3b sets this plan aside)"; exit 1; }; echo "debate shape: only the start step added"; fi
# Every changed row of A9's watch list, in words: member names and counts only, never a value.
jq -r '["billingPolicy","costEnvelopePolicy","admissionPolicy","storyCostEnvelopePolicy","evaluatorRoleRef","storyCheckerRoleRef","answerRoleRotationPolicy","callConcurrencyPolicy","debateShapePolicy","lengthGuidancePolicy","engineVersionPolicy"] as $w | .delta[] | select(.rowKey as $k | $w | index($k)) | (.oldValueJsonText // "null" | fromjson) as $o | (.newValueJsonText // "null" | fromjson) as $n | "watched row \(.rowKey) (\(.change)): " + (if ($o | type) == "object" and ($n | type) == "object" then "members added [" + ((($n | keys) - ($o | keys)) | join(",")) + "], removed [" + ((($o | keys) - ($n | keys)) | join(",")) + "], changed [" + ([$o | keys[] | select(. as $k | ($n | has($k)) and $n[$k] != $o[$k])] | map(. as $k | if ($o[$k] | type) == "array" and ($n[$k] | type) == "array" then "\($k): +\(($n[$k] - $o[$k]) | length) -\(($o[$k] - $n[$k]) | length)" else $k end) | join(", ")) + "]" else "the whole value" end)' "$ART/register-proposal.json" || { echo "SB3_NOT_DONE: the watched rows could not be read from the proposal: ask (SB3b sets this plan aside)"; exit 1; }
sha256sum "$ART/native-plan-plan.json" "$ART/register-proposal.json" > "$S/plan-proposal.sha256"
jq -c '{baseRegisterVersion,addedKeys,changedKeys,removedKeys,deltaSha256}' "$ART/register-proposal.json"
echo SB3_DONE
```

**The base is the active settings version (side-by-side spec §13).** SB1 recorded it in `$S/active-before`. While it
is the old release's own site version, the plan starts from the old release's verify plan, as before; after an
activation of another version, from that version's kept plans (`/opt/debateai-v3-preview/artifacts/settings-v<version>/`,
SV2 of "Changing debate settings without an upload"). The hosted inputs, the checker or the answer seats and role
rotation are read from the same plans (a plan does not take them from its base), so the upload's site version keeps
every activated debate setting. `LINEUP` stays empty, except in two uploads: the first
upload with the line-up row (T+1) sets it to the file its first step printed ("The first upload with this change
(T+1)" in "Changing debate settings without an upload"), and an upload whose code no longer lets a seated model be
seated (a newer build replaces it) sets it to the file LINEUP1017 wrote ("A newer build of a seated model: the upload
that brings it"). Otherwise the line-up row comes with the active version.

**The step before Start (`STARTSTEP`).** Empty on most uploads. On the upload that switches the step before Start on
(the owner's choice), set it to `yes` after SHAPEON ("The step before Start, switched on in the upload") wrote
`$S/shape-on.json` (SB3 refuses to run with `STARTSTEP` empty while that file exists: set it to `yes`, or move the file
aside when the step stays off): SB3 then hands that one-line row to the plan (`--debate-shape`), and after the proposal
it checks that the debate shape row in the delta gains the start step and nothing else, printing `debate shape: only the
start step added` (otherwise `SB3_NOT_DONE`, and SB3b sets the plan aside). What the owner then reads: the delta line
lists `debateShapePolicy` among `changedKeys`; A9's first line prints its old value against its new one; and A9's watch
line names it. On this upload that row is the owner's decision, not a stop.

**The watched rows, in words.** Before its last lines SB3 prints one line for each changed row of A9's watch list:
`watched row <name> (<change>): members added […], removed […], changed […]`, with member names and counts only. A
release's own code may move a watched row too, and these lines say how. On the upload from the release of 2 November
2026 to this code, expect three lines and no other:
- `watched row admissionPolicy (changed)`: members added only (the request budgets of this release's new pages),
  `removed []`, and `changed []` unless `NEWNUM` names `askRoomReads`;
- `watched row billingPolicy (changed): members added [], removed [], changed [withdrawal_countries: +7 -0]`: the
  14-day withdrawal right now covers seven more countries the site serves; nothing else in the row moves;
- `watched row debateShapePolicy (changed): members added [startStep], removed [], changed []`: the owner's choice.

A9's watch line then prints `STOP: admissionPolicy billingPolicy debateShapePolicy`. Those three, changed in exactly
that way, were expected on that upload (from the release of 2 November). On any upload, a row on the watch line that
this paragraph or the owner's own choices do not name, a `removed` member, or a `changed` member other than the ones
named is a stop: SB3b sets the plan aside; ask.

On the upload from r48 (commit `8fedd114b`) to the code that removes the retired steps' settings, that code moves no
watched row (read from both commits' code on 15 December 2026; its changed rows are in "The expected changed rows",
below). The OpenAI gate's change in the same upload moves none either (read from the code that brings it on 16 December
2026), and `previewLineUpPolicy`, which that upload's `LINEUP` changes, is not on the watch list. Another change in the
same upload that moves a watched row names it here, with how it changes. A `watched
row` line then comes only from such a change or from the owner's own choices (`NEWNUM`, `LIMITS`, `STARTSTEP`). With
none of them, SB3 prints no such line and A9's watch line is `WATCH_LIST_ABSENT`.

On the first upload with the release that builds results (the thing a person asked for), its own code moves one
watched row: `watched row debateShapePolicy (changed): members added [endGameAttackers], removed [], changed []` (with
`mapStepBounds` among the added members when the active row was written without it, and `startStep` too when
`STARTSTEP` is `yes`). That is the result policy ("The result policy in the upload's own settings version"). A9's watch
line takes that change alone, or the owner's `"endGame": false` alone, as no stop: it prints `debateShapePolicy: only
the result policy added …` before it and leaves the row off. Any other change of that row stays a stop, as above.
After SB3, run ENDGAMEPOLICY from that section before SB4: it says whether results come on, stay off by the owner's
setting, or stop the upload.

**The expected changed rows.** The practice (SB2) prints the rows the next version changes and adds, in its line
`practising on this code's next version`. SB3's `changedKeys` and `addedKeys` must be the same rows, plus
`nodeRuntimeVersion` among the changed ones (its source reference only), plus the rows of the owner's own choices on
that upload (`NEWNUM`, `LIMITS`, `STARTSTEP`, `LINEUP`).
- On the upload from the release of 2 November 2026: changed `admissionPolicy`, `billingPolicy`,
  `configuredProviderSet`, `costEstimateStartPolicy`, `countryPolicy`, `debateShapePolicy`, `engineContractHash`,
  `providerFamilyMap`, `serveContractHash`, `taxAuthorities`; added `outboundMailPolicy`.
- On the upload from the release that ran on 15 December 2026 (r48, commit `8fedd114b`) to the code that removes the
  retired steps' settings and brings the OpenAI gate: changed `acceptanceOrganCostBounds` (the retired steps' two
  entries, `COMPOSER` and `CONFORMANCE`, leave; the judge's entry, `JUDGE`, stays with the same numbers),
  `configuredProviderSet` and `providerFamilyMap` (Amazon's Luna leaves both, and OpenAI's Luna,
  `preview:gpt-6-luna-openai`, comes into both), `engineContractHash` and `serveContractHash` (new seals); added none.
  With LINEUPOPENAI's file in `LINEUP`, which that upload needs, `previewLineUpPolicy` changes too (OpenAI's Luna in
  place of NanoGPT's, or no Luna after "If OpenAI's probe fails"), and no other row. None of these is on A9's watch
  list, so with `NEWNUM`, `LIMITS` and `STARTSTEP` empty the watch line is `WATCH_LIST_ABSENT`.
  These come from the publish kit's own rows, built by both commits' code on 15 December 2026, and again on 16 December
  2026 by r48's code and the code that brings the OpenAI gate, with and without a line-up. A later commit that
  moves a row adds that row.

**The site's numbers (`NEWNUM`, `LIMITS`).** The numbers live in the owner's file on the server,
`/etc/debateai-v3-preview/hosted-billing-v1.json`: the per-debate ceiling, the day's ceiling, the room-read budget, the
plans (prices and limits) and the abuse limits. The live settings version holds the numbers the site runs on. SB3
compares the two, input by input, and prints one line each: `SAME`, or `DIFFERENT` with what moved (`higher`, `lower`,
`changed`). It never prints an amount, so the output can be pasted anywhere.

- **Nothing changes (most uploads).** Leave `NEWNUM` and `LIMITS` empty. Every line must say `SAME`. The new version gets
  the live numbers.
- **A number changes on purpose.** Edit a copy of the file, check the copy, put it in place ("Editing the owner's file"
  below), then name each changed input in `NEWNUM`, for example `NEWNUM='billingPlans'` or
  `NEWNUM='dailyCeilingMicros abuseLimits'`. The new version gets the file's value for the named inputs and the live
  value for every other one. Do this before SB2: the practice runs with the file's numbers, so the file must already
  hold what SB3 will publish. **If the file changes after SB2, by hand or by SB3c, run SB2 again before SB3**: the
  practice is the only start of the new code on those numbers before the real one, and on the drained path the real
  one is DR6, with the site down.
- **The list must match what differs.** An input that differs and is not named stops the step
  (`SITE_CHANGE_NOT_NAMED`): a number is never published by accident, and never left out without a word. An input that
  is named and does not differ stops it too (`SITE_CHANGE_NAMED_BUT_SAME`). Nothing was written; fix the list or the
  file and run SB3 again.
- **The file is behind the live numbers.** This happens after a per-debate ceiling was changed by activation (SV1): the
  file still holds the old value, and SB3 says `DIFFERENT perRunCeilingMicros`. Do not name it (that would publish the
  old value again). Run SB3c with `KEEP='perRunCeilingMicros'`: it writes the live value into the file. Best before
  SB2, for the same reason as above.
- **Billing on or off never changes here.** Both sides must say on.
- **Team funding (`teamFunding`).** The file may hold a seventh input, `teamFunding`: the limits of the quotas the
  Owner may give team members (MAIN-SITE.md 5.7b). Its presence is what switches team funding on. With it missing on
  both sides, SB3 prints no line for it. Named in `NEWNUM` it stands for the proposal's three rows
  `productRolePolicy`, `staffAccessPolicy` and `internalAllowancePolicy`, each shown with the reason
  `owner-team-funding-input`: the file has it and the live version not (on), both have it with other limits (changed),
  or the live version has it and the file not (off). The proposal must then change at least one of the three for that
  reason, and none of them otherwise. Every upload that names it runs SB5e too, so that the new release's api file
  says the same as the version it starts on.

**What a change does to the people who already have a plan.** The lines say it per plan. Read this before naming a
plan's prices or limits; the tool cannot know who holds which plan.

*Prices* (`prices` lines, and `currency_by_country`):
- A subscriber's renewals keep charging the price recorded for that subscriber when they bought (Terms section 12),
  after a rise and after a cut alike. No command moves an existing subscriber to a new price yet; that needs its own
  tool, with the 30 days' notice the Terms promise.
- A first purchase is charged, and then renewed, at the price the person was shown. Shown before the switch and paid
  after it: still the old price.
- **An upgrade shown before the switch and paid after it.** The person pays the amount they were shown. What the plan
  is renewed at depends on the release that showed it. A release that saves an upgrade's monthly price with its quote
  renews at that price. An older release does not: the plan is then renewed at the new price, after the short renewal
  notice instead of the Terms' 30 days. So **an upload whose old release is such an older one must not change a
  plan's prices**: no `prices` line may print. That includes the first upload that carries the fix, because the
  quotes still open at the switch were made by the old release. The old release saves that price when this line,
  run with the upload's names file, prints 1 or more; a 0, or an error, means an older one:
  `grep -c monthlyQuoteIdOf "$OCAPI/dialectical-engine/apps/api/src/billing/upgrade.ts"`.
- A plan change by an existing subscriber uses the new list. After a rise, a move to a lower plan is recorded at that
  plan's new price, which can be more than they pay today. The page shows the amount, but a downgrade panel left open
  across the switch still shows the old one. After a cut, an upgrade is
  refused while the higher plan's new price is not above what the person pays today.
- A subscription keeps the currency it was bought in.

*Limits* (`limits` lines: the month's credit, the day and week caps, the finish room, the closing reserve, Free's fixed
gauges). Each person's month keeps the numbers it started with. A paid month starts at the first payment and at each
renewal date; a Free month starts on the account's own day of the month. The numbers below are made up.
- **A lower limit** reaches each person when their own next month starts, never before. A day cap of 11 that this
  upload makes 5: someone whose month began before the switch keeps 11 until that month ends. No day already used is
  counted again, nobody is stopped in a month they already started, and no running debate pauses. Someone who buys the
  plan after the switch has 5 from their first day.
- **A higher limit** reaches everyone on the plan at the switch. The days before it keep the number they had.
- **A higher limit cannot be taken back inside a month.** After a way back (WB2), or a later upload that publishes the
  lower number again, everyone whose month saw the higher number keeps it until their own next month starts. A wrongly
  high number therefore stays for those people for up to about a month.
- **A cap added or taken away.** A day or week cap added where the plan had none is a lower limit: it starts with each
  person's own next month, and its line says `lower`. One taken away is a higher limit, and its line says `higher`.
- **A refund** on cancelling or withdrawing is measured against the credit the person's month had on that day: the one
  it started with, or a higher one published since. A credit lowered later never makes a refund smaller; a raised one
  makes it larger for everyone already on the plan (the same use is a smaller share of a larger credit).
- **The closing reserve.** A raised reserve does not make new questions stop earlier in a month already started. Final
  answers are paid from the site's reserve of the day, so in such a month a final answer may take the month past its
  credit by the difference. A lower reserve reaches everyone at once.
- **Free's fixed gauges, and any member the tool does not read,** are read from the live version for everyone: they
  reach everybody at the switch. Their lines say `changed`, as the closing reserve's does: the tool gives these no up
  or down, and every such line ends "at the switch".
- **Someone who changed plan this month** has a month credit stored at that moment. It stays as it is until their next
  month, after a raise too.
- **Accounts that exist at the switch**, the owner's and test accounts included, keep their numbers like everyone
  else: after an upload that lowers a limit they still have the larger one until their own next month, at most about
  31 days.
- **During a side-by-side switch**, a debate still running on the old release is measured by the same rule when that
  release carries it. A release from before the rule measures the debates it still finishes against its own numbers.
- **The Terms ask two things the product does not do by itself.** Section 12 promises notice before limits get
  tighter, and section 14 lists lower limits among the changes people accept at their next sign-in. The product sends
  no notice and has no acceptance step for limits.

So: **a plan whose limits change, up or down, is named in `LIMITS`.** The step
stops (`SITE_LIMITS_NOT_NAMED`) until the plan is named there, for example `LIMITS='PLUS'`. Each `limits` line ends with
when each kind of change on it reaches the people already on the plan. Naming a plan whose limit goes **lower**, or
whose line says `changed`, is the owner's statement that the people on that plan were told first (Terms section 12),
or that nobody holds it; a paid plan named only because the smallest paid reserve moved is one of these. Naming a plan
whose limit goes **higher** is the owner's statement that the number was checked twice, because it cannot be taken
back for a month. A plan with both needs both statements. For
each plan named there SB3 prints `HELD` or `nobody holds it now`, read from the subscriptions that are open (test
purchases count; Free is held by everyone without a paid plan). The reading errs to one side only: `HELD` is printed
when an open subscription names the plan anywhere in its history, so also for a plan someone was on earlier and
has since left, or is only scheduled to move to; `nobody holds it now` means no open subscription ever named it. It is
a reading at SB3: people can still buy until the switch (on the drained path, until DR2), so a `nobody` that matters
is read again right before the yes. It prints no count, and it does not stop the step: the decision stays the
owner's.
`LIMITS` must name exactly those plans (`SITE_LIMITS_NAMED_BUT_SAME` otherwise). The closing reserve works across
plans: every paid plan's closing is admitted against the smallest paid reserve, so when that smallest one moves, every
paid plan must be named.

Raising the Plus credit alone lowers the size the pricing page shows for the other plans ("N times Plus"); the tool
prints a line for each.

*The site-wide numbers.* The day's ceiling, the room-read budget and the abuse limits reach everyone at the switch. A
lower day's ceiling makes everyone wait until the next day (UTC) once it is reached, people with credit left included.
The per-debate ceiling follows each debate: debates asked after the switch get the new one, debates already admitted
keep theirs. `cancel_links_per_day` in the abuse limits bounds the cancel page that works without signing in, which the
Terms promise: keep it comfortably above what one person needs.

A `NOTE` line is advice, not a stop: a plan whose credit is no longer above the plan before it (an upgrade would add
nothing), or a plan whose smallest window fell below the per-debate ceiling (one debate may use more than a day of
it).

**Editing the owner's file.** A file that no longer reads as JSON makes every step print jq's error instead of its
numbers, so never edit it in place. Copy it, edit the copy, check the copy, and only then put it in place (root, one
line at a time; the first line prints `COPY_READS` when the copy is JSON with the six inputs, and `teamFunding` as an
object or not at all):

```sh
cp -p /etc/debateai-v3-preview/hosted-billing-v1.json /root/hosted-billing-v1.edit.json    # then edit /root/hosted-billing-v1.edit.json
jq -e 'type == "object" and (keys - ["teamFunding"] | join(",")) == "abuseLimits,askRoomReads,billing,billingPlans,dailyCeilingMicros,perRunCeilingMicros" and ((has("teamFunding") | not) or (.teamFunding | type) == "object")' /root/hosted-billing-v1.edit.json > /dev/null && echo COPY_READS
cp -p /etc/debateai-v3-preview/hosted-billing-v1.json "/root/preview-archive/hosted-billing-v1.before-edit-$(date -u +%Y%m%dT%H%M%SZ).json"
install -o root -g root -m 0600 /root/hosted-billing-v1.edit.json /etc/debateai-v3-preview/hosted-billing-v1.json.new && mv /etc/debateai-v3-preview/hosted-billing-v1.json.new /etc/debateai-v3-preview/hosted-billing-v1.json
```

SB3 keeps a record of what was compared and named in `$ART/site-inputs.json`. After the proposal is made it checks the
proposal itself, which comes from the database's own rows: the numbers that change there (each ceiling, the room-read
budget, the plans, the abuse limits, team funding's three rows) must be exactly the inputs `NEWNUM` names. So the delta the owner approves
carries no number change nobody named, and no named change is missing from it.

**A release older than this step.** When the new release's own tool has no `site-inputs` command, SB3 cannot publish
changed numbers. It then needs `NEWNUM` and `LIMITS` empty and the file equal to the live numbers, whole; SB3c makes
the file equal.

The owner reads the delta as A9 says; the yes in SB6 names its `deltaSha256`. With `NEWNUM` not empty, use this line
instead of A9's first one: it prints every row as A9 does, but for the four number rows and team funding's allowance
row only the names of the members that differ, never a value (SB3's lines above say which way each moved). It may be used for every upload: A9's own
line prints the ceilings row whole whenever the new code moves another member of it. A9's watch list then names `costEnvelopePolicy`
(a ceiling) or `admissionPolicy` (the room-read budget) when `NEWNUM` names them: that is the owner decision A9 asks for.

```sh
jq -r '["abuseLimits","admissionPolicy","billingPlans","costEnvelopePolicy","internalAllowancePolicy"] as $own | .delta[] | "\(.change) \(.rowKey) (\(.reason))" + (if (.rowKey as $k | $own | index($k)) then "\n  members that differ (values not printed): " + ((.oldValueJsonText // "{}" | fromjson) as $o | (.newValueJsonText | fromjson) as $n | [$o + $n | keys[] | select($o[.] != $n[.])] | join(" ")) else "\n  old: \(.oldValueJsonText)\n  new: \(.newValueJsonText)" end)' "$ART/register-proposal.json"
```

Gate files: A10's check. A changed
gate file follows spec §9's rule for gate rows: a change that only widens (adds a model, raises a bound) is deployed
before the practice (SB2), on every installed gate at once ("Every gate on this release's gate code", in "A newer build
of a seated model: the upload that brings it"); one that narrows waits until the old release has retired.

### SB3b. SB3 once more (its plan, proposal and numbers record set aside)

Only before SB6's yes, and never after SB8 or SB9 (on the drained path: before the yes before DR2, and never after
DR4 or DR5): nothing may have been applied or published from this plan. Use it
when SB3 stopped after it wrote a file, or when the numbers to publish changed after SB3. The files move into `$S`;
nothing is deleted. Then run SB3 again; its new proposal has a new `deltaSha256`. After SB8 or SB9 it stops and says
ask, also when SB9 itself refused and asked for a new plan: what was applied or published is read first, by hand.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# SB3b: SB3's plan, proposal and numbers record moved into S, so SB3 can run again. Nothing live changes.
for F in native-plan-apply-and-plan.json native-apply-and-plan.json native-plan-publish.json register-published.json; do [ ! -e "$ART/$F" ] || { echo "SB3B_NOT_DONE: $ART/$F exists: SB8 or SB9 ran from this plan already: ask"; exit 1; }; done
[ ! -e "$NP" ] || cmp -s "$ART/native-plan-plan.json" "$NP" || { echo "SB3B_NOT_DONE: $NP is not SB3's plan (look first)"; exit 1; }
D=$S/sb3-$(date -u +%Y%m%dT%H%M%SZ)
[ ! -e "$D" ] || { echo "SB3B_NOT_DONE: $D exists (this step ran a second ago: look first)"; exit 1; }
install -d -o root -g root -m 0700 "$D"
for F in "$NP" "$ART/native-plan-plan.json" "$ART/register-proposal.json" "$ART/site-inputs.json" "$S/plan-proposal.sha256"; do [ ! -e "$F" ] || mv "$F" "$D/" || { echo "SB3B_NOT_DONE: $F did not move into $D (look first)"; exit 1; }; done
echo "set aside in $D: $(ls "$D" | tr '\n' ' ')"
echo SB3B_DONE
```

### SB3c. Numbers written back into the owner's file (prints no value)

The owner's file is never changed by an upload, so it can drift from the live numbers. This step writes the inputs
named in `KEEP` into the file, from the live settings version (or from an older version's kept verify plan, `SRC`).
The file as it was goes into `$S` first. Use it:
- to keep a live number the file is behind on (`SITE_CHANGE_NOT_NAMED` for an input that was not meant to change);
- to undo an edit of the file (best before SB2: the practice runs with the file's numbers). It needs a file that still
  reads as JSON; one that does not is put back from its copy by hand ("Editing the owner's file" under SB3);
- as the first half of the way back from published numbers, once the old release is gone ("The way back, side by
  side": the numbers);
- with `KEEP='teamFunding'`: the live version's team funding limits go into the file, or, when the live version has
  none, `teamFunding` is taken out of the file.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# SB3c: the inputs KEEP names, written into hosted-billing-v1.json from the live version's plan (or from SRC). The file before goes into S.
KEEP=''                                                   # the inputs to write: any of perRunCeilingMicros dailyCeilingMicros askRoomReads billingPlans abuseLimits teamFunding, one space between
SRC=''                                                    # empty = the live settings version; else the kept verify plan of the version whose numbers come back: the path that upload's own record names, jq -r .from.path <its artifacts folder>/site-inputs.json
F=/etc/debateai-v3-preview/hosted-billing-v1.json
printf '%s\n' "$KEEP" | grep -qxE '(perRunCeilingMicros|dailyCeilingMicros|askRoomReads|billingPlans|abuseLimits|teamFunding)( (perRunCeilingMicros|dailyCeilingMicros|askRoomReads|billingPlans|abuseLimits|teamFunding))*' || { echo "SB3C_NOT_DONE: KEEP is not input names with one space between"; exit 1; }
[ ! -L "$F" ] && [ "$(stat -c '%a %U %h' "$F")" = "600 root 1" ] || { echo "SB3C_NOT_DONE: $F is not root's own 0600 file: ask"; exit 1; }
if [ -z "$SRC" ]; then AV=$(cat "$S/active-before"); OSITE=${OKEY%%-*}; OSITE=${OSITE#r}; if [ "$AV" = "$OSITE" ]; then SRC=$S/native-plan.before.json; else SRC=/opt/debateai-v3-preview/artifacts/settings-v$AV/native-plan-verify.json; fi
  [ "$(jq -r .approval.publication.registerVersion "$SRC")" = "$AV" ] && [ "$(activev)" = "$AV" ] || { echo "SB3C_NOT_DONE: $SRC is not the plan of the live settings version (settings were activated since SB1?): ask"; exit 1; }
fi
[ "$(jq -r '.operation + " " + (.hostedBilling | keys - ["teamFunding"] | join(","))' "$SRC")" = "verify abuseLimits,askRoomReads,billing,billingPlans,dailyCeilingMicros,perRunCeilingMicros" ] || { echo "SB3C_NOT_DONE: $SRC is not a verify plan with the six hosted inputs (and teamFunding, or not)"; exit 1; }
umask 077
TS=$(date -u +%Y%m%dT%H%M%SZ); B=$S/hosted-billing.before-sb3c-$TS.json; N=$S/hosted-billing.new-sb3c-$TS.json
[ ! -e "$B" ] && [ ! -e "$N" ] || { echo "SB3C_NOT_DONE: $B or $N exists (this step ran a second ago: look first; nothing changed)"; exit 1; }
cp -p "$F" "$B" && cmp -s "$F" "$B" || { echo "SB3C_NOT_DONE: the copy of the file failed (nothing changed)"; exit 1; }
jq -s --arg keep "$KEEP" '.[0] as $file | .[1].hostedBilling as $n | reduce ($keep | split(" ")[]) as $k ($file; if ($n | has($k)) then .[$k] = $n[$k] else del(.[$k]) end)' "$F" "$SRC" > "$N" || { echo "SB3C_NOT_DONE: the new file could not be made (nothing changed; its draft is $N)"; exit 1; }
[ "$(jq -r 'keys - ["teamFunding"] | join(",")' "$N")" = "abuseLimits,askRoomReads,billing,billingPlans,dailyCeilingMicros,perRunCeilingMicros" ] || { echo "SB3C_NOT_DONE: the file does not have exactly the six inputs, and teamFunding or not (nothing changed; its draft is $N): ask"; exit 1; }
install -o root -g root -m 0600 "$N" "$F.new" && mv "$F.new" "$F" && cmp -s "$N" "$F" || { echo "SB3C_NOT_DONE: the new file is not in place: compare $F with $B"; exit 1; }
umask 022
for K in perRunCeilingMicros dailyCeilingMicros askRoomReads billingPlans abuseLimits; do
  if [ "$(jq -cS --arg k "$K" 'def norm: if type == "number" then . + 0 elif type == "array" then map(norm) elif type == "object" then map_values(norm) else . end; .hostedBilling[$k] | norm' "$SRC")" = "$(jq -cS --arg k "$K" 'def norm: if type == "number" then . + 0 elif type == "array" then map(norm) elif type == "object" then map_values(norm) else . end; .[$k] | norm' "$F")" ]; then echo "SAME $K"; else echo "DIFFERENT $K"; fi
done
if [ "$(jq -r '.hostedBilling | has("teamFunding")' "$SRC")/$(jq -r 'has("teamFunding")' "$F")" != false/false ]; then if [ "$(jq -cS 'def norm: if type == "number" then . + 0 elif type == "array" then map(norm) elif type == "object" then map_values(norm) else . end; .hostedBilling.teamFunding | norm' "$SRC")" = "$(jq -cS 'def norm: if type == "number" then . + 0 elif type == "array" then map(norm) elif type == "object" then map_values(norm) else . end; .teamFunding | norm' "$F")" ]; then echo "SAME teamFunding"; else echo "DIFFERENT teamFunding"; fi; fi
echo "written from settings version $(jq -r .approval.publication.registerVersion "$SRC") ($SRC). The file before: $B; the file now: $N (both hold numbers: root only). The names file reads the file each time a step starts."
echo SB3C_DONE
```

Each input in `KEEP` must now say `SAME`. An input that still says `DIFFERENT` is one the file keeps as its own: name
it in SB3's `NEWNUM` to publish it, or write it back here too. `teamFunding` has a line only when the file or the
version has it: with `KEEP='teamFunding'` and no team funding in the version, no line means it is out of the file.

### SB4. The release check (read-only)

Run ENDGAMEPOLICY ("The result policy in the upload's own settings version") first, right after SB3, if it has not run.

`release-check.mjs check` gives the verdict: `SIDE_BY_SIDE` (every check passes), `DRAINED_PATH` (a new migration lacks
`-- n1: expand` or `-- n1: keeps-verifier`) or `NOT_READY` (anything else). It checks, by name: `N1_HEADERS`,
`N1_BASELINE` (the new release's own `tests/n1-baseline.json`, read from its checked folder, names the live release's
commit: the N-1 job then ran the live code on the new schema), `CURRENT_PINNED`, `PREVIOUS_RETIRED`, `GATES_ACTIVE`, `GATE_ROWS_N1`, `CONNECTIONS` (320, at least 120 free), `DISK`
(15 GB), `MEMORY` (4 GiB available), `HATCHET`, `NO_MAINTENANCE`, `SLOT_FREE`, `LIFECYCLE_FILES`, `SETTINGS` (the
switch's settings step, read-only: before SB10 pins the new release it only names the active version; SB13's
`--activate` makes the new release's own site version active).

`N1_BASELINE` fails with `set the N-1 baseline first` when the PR of the last upload's N-1 step (TB10 after T, SB13c
after a side-by-side upload) is not in `REV`: merge it into dev, take a `REV` after it, and start again from SB1.

Two checks may need the owner first, and then a second run with their answer filled in at the top:
- `GATE_ROWS_N1` fails with `no snapshot of the switch: review <sha256>` (the first upload after T: T was seeded, never
  switched to) or `changed since the switch: review <sha256>`. The owner checks the gate files (GATES2, A10's check, and
  GATES4) and gives the printed digest as `GRR`.
- `LIFECYCLE_FILES` fails with `changed: <files>` when the new release changed the shared operator folder
  (`deploy/preview-lifecycle`, `deploy/preview-auth-dev`, `deploy/preview-release`). The owner reviews those files; with
  `LIFE=yes` the check passes (`changed (reviewed)`) and SB10 swaps the folder.

**Room in the release lock.** Before the release check, SB4 reads the release lock (it changes nothing). The lock holds
at most `MAX_RELEASES` releases, the number this release's own `prestart.mjs` sets (the release before, the current
one, the next, and one being archived). When it is full and does not hold this release yet, this release's pin would
be refused (`RELEASE_LOCK_INVALID`): at SB10, or at DR5 on the drained path, with the site down. SB4 then stops
there, before the release check runs, with `SB4_NOT_DONE: the release lock is full …: archive <label> first with SB15
…`, naming the retired release pinned longest ago. Run SB15 with that label as `PREV`, on the owner's yes (the site
stays up), then SB4 again. It never names the old release (`OLABEL`, the way back), a release whose folder the
Turnstile relay's unit runs its program from or has as its working folder (SB15), or the release whose folder holds
the pnpm store this upload's A3 started from (`OSTORE`, SB1): if this upload is undone and staged again from
`OLABEL`, that staging starts from the same store. When no release is left to name, its line says so: ask.

**`DISK`** reads the free space on `/` and wants 15 GB. SB4 runs after the staging, which takes about 4 GB (A3 wants 15
GB free before it), so the disk needs about 19 GB free before SB1. SB15 frees nothing: it only moves a release into the
archive. When the disk is short, CLEARLOOK and CLEAR1 (SB15b) say which archive folders and given-up stagings may go,
and delete them, one name per run, on the owner's yes; then SB4 again. They never take this upload's own release, or
what its lock copy pins, while the upload may still be taken back.

**`NO_MAINTENANCE`** says which of two things it found. `maintenance pending` is MT1's flag ("Infrastructure
maintenance"); the switch refuses while it is there. `reboot required` is Ubuntu's own flag `/run/reboot-required`: a
system update is installed that takes effect only after a restart. The release check is the only step that reads that
flag: no other step of the upload reads it, and neither does the switch (SB13 and DR6 read only MT1's flag), so every
step runs the same with it. On the side-by-side path it alone makes the verdict `NOT_READY`; on the drained path it is
named with the other BAD checks. Whether to go on with the upload with the restart still owed, or to restart the
server first and begin the upload again from SB3, is the owner's decision:
- **To go on**, run SB4 again with `REBOOT='later'` at its top. That run prints `NO_MAINTENANCE: reboot required is
  not counted …` and then ends as it would without the flag: `SB4_DONE` on the side-by-side path (then SB5), the
  expected `DRAINED_PATH` line on the drained path. `REBOOT='later'` passes only the restart flag: `maintenance
  pending`, alone or with it, still stops.
- **To restart first**: the lifecycle guide's "Restarting the server" (`deploy/preview-lifecycle/v1/README.md`), on
  the owner's yes: RESTART_LOOK reads whether now is a safe time, RESTART_GO restarts, RESTART_UP starts by hand what
  the boot does not start and proves the state before. The restart stops the API and restarts the gates, so it is no
  brake, and the order rules of `deploy/preview-auth-dev/v1/MAIN-SITE.md` keep it out of an upload from SB3 to the
  end of DR6 (or SB13). SB4 comes after SB3: to restart first, leave this upload before it changes anything live
  (before SB8, or DR2 on the drained path), restart at a quiet time, and begin the upload again from SB3 (SB3b sets
  SB3's plan aside; ask first). After it, what comes back by itself and what must
  be started by hand is the lifecycle guide's "Boot sequence" (`deploy/preview-lifecycle/v1/README.md`): no runner starts by itself,
  during a drain SB14b starts the runners again. SB4 then runs again in its place, after SB3.

Whether the system's daily upgrade (the timer PRECHECK reads) also restarts the server by itself is its
unattended-upgrades setting `Unattended-Upgrade::Automatic-Reboot`, which these guides do not set:
`apt-config shell AR Unattended-Upgrade::Automatic-Reboot` (read-only) prints `AR='true'` when it is on, and nothing
or `AR='false'` when it is off. When it is on, the server may restart on its own after a daily upgrade while the
restart is owed: ask before going on. SB4's last line carries a sentence on the restart only when every other BAD
check is one that waits for `GRR` or `LIFE`; with any other BAD check too, that check stops the upload first.

On the drained path SB4 always ends with `SB4_NOT_DONE: DRAINED_PATH`, and its last line says whether any other check
is BAD too. The first run, without `GRR` and `LIFE`, usually names `GATE_ROWS_N1` and `LIFECYCLE_FILES` as well. The
second run, with both filled in, must end with `SB4_NOT_DONE: DRAINED_PATH (expected on a drained upload): no other
check is BAD`: that is the one expected stop of the day. Any other name on that line: stop and ask. When the other
name is `NO_MAINTENANCE` and its detail is `reboot required`, the line ends with a sentence that says so in place of
`anything else: stop and ask`, and the paragraph above holds: the owner decides. On the side-by-side path a
`NOT_READY` line names its BAD checks the same way.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# SB4: the release check. SIDE_BY_SIDE goes on, and so does NOT_READY whose only BAD check is the restart flag, with REBOOT='later'; DRAINED_PATH and every other NOT_READY stop here.
GRR=''                                                    # the digest GATE_ROWS_N1 printed, once the owner reviewed those gate files; else empty
LIFE=''                                                   # yes, once the owner reviewed the LIFECYCLE_FILES change; else empty
REBOOT=''                                                 # later, once the owner chose to go on with the restart a system update still wants; else empty
HC=$(psqlq "SELECT count(*) FROM pg_database WHERE datname = 'hatchet'") || { echo "SB4_NOT_DONE: the database is unreadable"; exit 1; }
if [ "$HC" = 1 ]; then runuser -u postgres -- /usr/lib/postgresql/18/bin/psql -h /run/debateai-v3-preview/postgresql -p 5434 -d hatchet -XAt -c 'SELECT 1' >/dev/null || { echo "SB4_NOT_DONE: the postgres administrator cannot connect to the hatchet database (the error above), so SB7's online backup would stop with DUMP_FAILED. The fix R21 needed: in pg_hba.conf, 'local postgres,debateai postgres peer map=preview_root' becomes 'local postgres,debateai,hatchet postgres peer map=preview_root', checked with pg_hba_file_rules, then SELECT pg_reload_conf() (a server change: the owner's yes first): ask"; exit 1; }; fi
# Room in the release lock for this release's pin (SB10, or DR5 on the drained path). Read-only; when it is full, the retired release SB15 may archive first.
MX=$(sed -n 's/^const MAX_RELEASES = \([1-9][0-9]*\);.*$/\1/p' "$CAPI/dialectical-engine/deploy/preview-lifecycle/v1/prestart.mjs")
[ -n "$MX" ] || { echo "SB4_NOT_DONE: this release's prestart.mjs does not say how many releases the lock holds (MAX_RELEASES): ask"; exit 1; }
NL=$(jq -r '.releases | length' "$LOCK")
ST=$(lc release-check.mjs status 2>&1) || { echo "$ST"; echo "SB4_NOT_DONE: release-check.mjs status refused, or its bad list names a draining runner stopped with open work (run its next command, then this step again)"; exit 1; }
if [ "$(jq -r --arg l "$LABEL" '.releases | has($l)' "$LOCK")" = false ] && [ "$NL" -ge "$MX" ]; then
  RP=$(systemctl show -p ExecStart --value debateai-preview-turnstile | tr ' ;' '\n\n' | grep -m1 'siteverify-relay\.mjs' | sed -e 's/^argv\[\]=//' -e 's/^path=//' || true); RR=''; if [ -n "$RP" ]; then RR=$(readlink -f "$RP" 2>/dev/null || true); fi
  [ -n "$RR" ] || { echo "SB4_NOT_DONE: the release lock is full ($NL of $MX releases), and the Turnstile relay's program path is unread, so no release can be named for SB15: ask"; exit 1; }
  RW=$(systemctl show -p WorkingDirectory --value debateai-preview-turnstile || true); RW=${RW#!}; if [ -n "$RW" ]; then RW=$(readlink -f "$RW" 2>/dev/null || true); fi
  # The release folders the relay's program and its working folder lie in: those releases stay.
  RF=''; for RX in "$RR" "$RW"; do case "$RX" in /opt/debateai-v3-preview/releases/*) RX=${RX#/opt/debateai-v3-preview/releases/}; RF="$RF ${RX%%/*}";; esac; done
  # The release whose folder holds the store this upload's A3 started from: a staging again from OLABEL starts from it too.
  SH=${OSTORE#/opt/debateai-v3-preview/artifacts/auth-dev-}; SH=${SH%%/*}
  PREV=$(jq -r --arg o "$OLABEL" --arg rf "$RF" --arg sh "$SH" --argjson st "$ST" '[.releases | to_entries[] | {l: .key, at: ([.value.services[].pinnedAt] | min)} | select(.l != $o and .l != $sh) | select(.l as $l | any($st.releases[]; .label == $l and .state == "RETIRED")) | select(.l as $l | $rf | contains($l) | not)] | sort_by(.at) | .[0].l // ""' "$LOCK") || { echo "SB4_NOT_DONE: the release lock is full ($NL of $MX releases), and the lock or the release table could not be read: ask"; exit 1; }
  [ -n "$PREV" ] || { echo "SB4_NOT_DONE: the release lock is full ($NL of $MX releases), so this release's pin would be refused, and no retired release can be archived: the old release is the way back, and the Turnstile relay's and the package store's releases stay: ask"; exit 1; }
  echo "SB4_NOT_DONE: the release lock is full ($NL of $MX releases), so this release's pin would be refused (RELEASE_LOCK_INVALID): archive $PREV first with SB15 (PREV='$PREV', on the owner's yes; the site stays up), then run SB4 again"; exit 1
fi
echo "release lock: $NL of $MX releases, room for $LABEL"
RC=0; OUT=$(lc release-check.mjs check --label "$LABEL" --older-manifest "$OART/candidate-api-source.json" --newer-manifest "$ART/candidate-api-source.json" ${GRR:+--gate-rows-reviewed "$GRR"} ${LIFE:+--lifecycle-reviewed} 2>&1) || RC=$?
printf '%s\n' "$OUT" > "$S/release-check.json"
jq -r 'if .event == "PREVIEW_RELEASE_CHECK" then ((.checks[] | "\(if .ok then "OK " else "BAD" end) \(.name): \(.detail)"), "verdict \(.verdict)") else tostring end' <<<"$OUT" 2>/dev/null || echo "$OUT"
[ "$RC" != 1 ] || { echo "SB4_NOT_DONE: the release check refused (the line above): ask"; exit 1; }
jq -r '.checks[] | select(.name == "LIFECYCLE_FILES") | .detail' <<<"$OUT" > "$S/lifecycle-files.txt"
# NO_MAINTENANCE with Ubuntu's restart flag alone: with REBOOT=later the owner goes on with the restart owed, so it is not counted.
NM=$(jq -r '.checks[] | select(.name == "NO_MAINTENANCE" and (.ok | not)) | .detail' <<<"$OUT")
SKIP=''; if [ "$NM" = 'reboot required' ] && [ "$REBOOT" = later ]; then SKIP=NO_MAINTENANCE; echo "NO_MAINTENANCE: reboot required is not counted (REBOOT=later: the owner goes on with the restart still owed)"; fi
OTHER=$(jq -r --arg skip "$SKIP" '[.checks[] | select(.ok | not) | .name | select(. != "N1_HEADERS" and . != $skip)] | join(" ")' <<<"$OUT")
# What the stop line says after the BAD checks. The sentence on the restart comes only when every other BAD check waits for GRR or LIFE, so a real stop never reads as a choice; with it, the line no longer says to stop and ask.
WAIT='on the first run GATE_ROWS_N1 and LIFECYCLE_FILES wait for GRR and LIFE (above); anything else: stop and ask'
if [ "$NM" = 'reboot required' ] && [ -z "$SKIP" ] && [ -z "$(tr ' ' '\n' <<<"$OTHER" | grep -vxE 'NO_MAINTENANCE|GATE_ROWS_N1|LIFECYCLE_FILES' || true)" ]; then
  WAIT="reboot required only says a system update still wants a restart, and nothing else in the upload reads it: going on, or restarting first, is the owner's decision; to go on, run SB4 again with REBOOT='later'"
  [ "$OTHER" = NO_MAINTENANCE ] || WAIT="on the first run GATE_ROWS_N1 and LIFECYCLE_FILES wait for GRR and LIFE (above); NO_MAINTENANCE: $WAIT"
fi
case "$(jq -r .verdict <<<"$OUT")" in
  SIDE_BY_SIDE) ;;
  DRAINED_PATH) if [ -z "$OTHER" ]; then echo "SB4_NOT_DONE: DRAINED_PATH (expected on a drained upload): no other check is BAD${SKIP:+ but NO_MAINTENANCE (reboot required), not counted (REBOOT=later)}: use \"Drained upload on the template layout\""; exit 1; fi
    echo "SB4_NOT_DONE: DRAINED_PATH, and BAD too: $OTHER: $WAIT"; exit 1;;
  NOT_READY) [ -z "$OTHER" ] || { echo "SB4_NOT_DONE: NOT_READY, BAD: $OTHER: $WAIT"; exit 1; };;
  *) echo "SB4_NOT_DONE: the release check gave no verdict (the lines above): ask"; exit 1;;
esac
echo SB4_DONE
```

### SB5. The three env files, and the database-ahead file

`release-env.mjs derive` copies each of the old release's files into `<service>-$LABEL.env`, changing only the values
one release owns (version and key, the new slot's ports, the runner's worker id and name, the API's mail helper). The
SAME checks then hold the two releases to the same gates, scope, mode, workflow and team, and to different keys,
worker ids and ports (`--slots` in the order of `--labels`). The first release that carries NV-07 also needs H11 step 2
after this step and before SB10.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# SB5: api-, ui- and runner-<LABEL>.env from the old release's files, the SAME checks of both releases, and (only with new
# migrations) the database-ahead file the old release will be pinned to in SB8.
VK=${KEY#r}; VK=${VK%%-*}
for SVC in api ui runner; do [ ! -e "$E/$SVC-$LABEL.env" ] || { echo "SB5_NOT_DONE: $E/$SVC-$LABEL.env exists (a WRITE_VERIFY_FAILED file stays: move it aside first)"; exit 1; }; done
for SVC in api ui runner; do cmp -s "$S/$SVC-$OLABEL.env.before" "$E/$SVC-$OLABEL.env" || { echo "SB5_NOT_DONE: $SVC-$OLABEL.env moved since SB1"; exit 1; }; done
for SVC in api ui runner; do
  W=$(lc release-env.mjs derive --service "$SVC" --from "$E/$SVC-$OLABEL.env" --label "$LABEL" --slot "$SLOT" --release-key "$KEY" 2>&1) || { echo "$W"; echo "SB5_NOT_DONE: derive refused the $SVC file (reason above)"; exit 1; }
  echo "$W"
  [ "$(jq -r '[.event, .label, .releaseKey] | map(tostring) | join(" ")' <<<"$W")" = "PREVIEW_RELEASE_ENV_WRITTEN $LABEL $KEY" ] || { echo "SB5_NOT_DONE: the $SVC file is not this release's"; exit 1; }
done
for SVC in api runner; do [ "$(grep -c "^REGISTER_VERSION=$VK\$" "$E/$SVC-$LABEL.env")" = 1 ] || { echo "SB5_NOT_DONE: $SVC-$LABEL.env is not on version $VK"; exit 1; }; done
lc release-env.mjs same --labels "$OLABEL,$LABEL" --slots "$OSLOT,$SLOT" || { echo "SB5_NOT_DONE: a SAME check is BAD (above)"; exit 1; }
if [ -s "$S/new-migrations.txt" ]; then
  [ ! -e "$ART/database-ahead-$OLABEL.json" ] || { echo "SB5_NOT_DONE: $ART/database-ahead-$OLABEL.json exists (look first)"; exit 1; }
  rel database-ahead --older-source-manifest "$OART/candidate-api-source.json" --newer-source-manifest "$ART/candidate-api-source.json" --out "$ART/database-ahead-$OLABEL.json" || { echo "SB5_NOT_DONE: the release tool refused the database-ahead file (MIGRATION_NOT_N1_EXPAND names the steps: drained path)"; exit 1; }
  [ "$(jq -r '[.schema, .olderLabel, .newerLabel] | map(tostring) | join(" ")' "$ART/database-ahead-$OLABEL.json")" = "preview-database-ahead-v1 $OLABEL $LABEL" ] || { echo "SB5_NOT_DONE: the database-ahead file is not the old release's, for this one"; exit 1; }
  [ "$(jq -r '.steps[].name' "$ART/database-ahead-$OLABEL.json")" = "$(LC_ALL=C sort "$S/new-migrations.txt")" ] || { echo "SB5_NOT_DONE: the database-ahead file's steps are not this release's new migrations"; exit 1; }
  echo "database-ahead: $(jq -r '.steps | length' "$ART/database-ahead-$OLABEL.json") step(s), chain of $(jq -r '.newerChain | length' "$ART/database-ahead-$OLABEL.json")"
fi
grep -E '^(REGISTER_VERSION|RELEASE_KEY|API_PORT|PORT)=' "$E/api-$LABEL.env" "$E/runner-$LABEL.env" "$E/ui-$LABEL.env"
echo SB5_DONE
```

### SB5b. The payment marks list, in the new release's ui file (only when the list changes)

The website shows the payment marks its setting `PAYMENT_MARKS_AVAILABLE` names: `netopia`, `visa` and `mastercard`,
joined by commas (`deploy/vps/README.md` §14.7; NETOPIA's mark always comes first on the page, whatever the order
here). Each release has its own `ui-<label>.env`, derived from the old release's file in SB5, so once a release's file
holds the line every later release carries it: SB5b runs only when the list changes, the first time in the first upload
whose code has these steps (T+1 at the earliest; "Payment marks: the files and Caddy's rule" below has the order). It
is also needed in the first upload after going back to a release whose ui file has no line: the next upload derives its
file from that one, so without SB5b the marks would vanish at its switch, with no error. A release before T+1 refuses
the name (its website starter lets through only the settings it lists, and stops with `PREVIEW_UI_STARTUP_REFUSED`), so
the line never goes into an older release's file; that matters on the way back too, which starts the old release from
its own file as it is.

PM1 comes first: every listed mark's file must be in `/etc/debateai-v3-preview/public/payment-marks/` (a listed mark
without its file shows a broken image). An empty value is refused by the test site's settings reader (every
`<name>=` line needs a value): to show no marks, leave the line out and skip this step. With NETOPIA's logo id set
(SB5d), the website draws none of these marks: skip this step. SB5b runs after SB5 and before
SB10, whose launch plans start the website from this file; it stops once `ui-launch.json` exists. At T+1 `lc` is still
T's installed tools, whose SAME checks do not know the list yet, so the script checks the list's form itself: one to
three of the names, lower-case, no spaces, each once.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# SB5b: PAYMENT_MARKS_AVAILABLE in the new release's own ui file (only when the list changes; never a release before T+1).
MARKS='<the list PM1 printed, e.g. visa,mastercard>'
PMD=/etc/debateai-v3-preview/public/payment-marks
U=$E/ui-$LABEL.env
printf '%s\n' "$MARKS" | grep -qxE '(netopia|visa|mastercard)(,(netopia|visa|mastercard)){0,2}' || { echo "SB5B_NOT_DONE: MARKS is not one to three of netopia, visa, mastercard joined by commas (lower-case, no spaces; for no marks, skip this step)"; exit 1; }
[ -z "$(tr ',' '\n' <<<"$MARKS" | sort | uniq -d)" ] || { echo "SB5B_NOT_DONE: MARKS names a mark twice"; exit 1; }
for M in ${MARKS//,/ }; do [ -f "$PMD/$M.svg" ] || { echo "SB5B_NOT_DONE: $PMD/$M.svg is missing (PM1 first; nothing changed)"; exit 1; }; done
[ -f "$U" ] && [ "$(stat -c '%a %U' "$U")" = "640 root" ] || { echo "SB5B_NOT_DONE: $U is not root's 0640 file (SB5 first)"; exit 1; }
[ ! -e "$ART/ui-launch.json" ] || { echo "SB5B_NOT_DONE: $ART/ui-launch.json exists: SB10 made the launch plans already (nothing changed): ask"; exit 1; }
grep -q "'PAYMENT_MARKS_AVAILABLE'" "$CUI/dialectical-engine/deploy/preview-auth-dev/v1/environment.mjs" || { echo "SB5B_NOT_DONE: this release's website does not know PAYMENT_MARKS_AVAILABLE (a release before T+1 would refuse to start; nothing changed)"; exit 1; }
[ ! -e "$S/ui-$LABEL.env.before-marks" ] || { echo "SB5B_NOT_DONE: $S/ui-$LABEL.env.before-marks exists: SB5b ran for this release before (look first)"; exit 1; }
cp -p "$U" "$S/ui-$LABEL.env.before-marks"
( umask 077; awk '!/^PAYMENT_MARKS_AVAILABLE=/' "$U" > "$U.new"; printf 'PAYMENT_MARKS_AVAILABLE=%s\n' "$MARKS" >> "$U.new" )
chown --reference="$U" "$U.new"
chmod --reference="$U" "$U.new"
mv "$U.new" "$U"
[ "$(grep -c '^PAYMENT_MARKS_AVAILABLE=' "$U")" = 1 ] && grep -qxF "PAYMENT_MARKS_AVAILABLE=$MARKS" "$U" || { echo "SB5B_NOT_DONE: the line is not in $U exactly once (the file before is $S/ui-$LABEL.env.before-marks): ask"; exit 1; }
diff <(awk '!/^PAYMENT_MARKS_AVAILABLE=/' "$S/ui-$LABEL.env.before-marks") <(awk '!/^PAYMENT_MARKS_AVAILABLE=/' "$U") >/dev/null && [ "$(stat -c '%a %U:%G' "$U")" = "$(stat -c '%a %U:%G' "$S/ui-$LABEL.env.before-marks")" ] || { echo "SB5B_NOT_DONE: another line, the mode or the owner of $U changed (the file before is $S/ui-$LABEL.env.before-marks): ask"; exit 1; }
lc release-env.mjs same --labels "$OLABEL,$LABEL" --slots "$OSLOT,$SLOT" || { echo "SB5B_NOT_DONE: a SAME check is BAD (above; the file before is $S/ui-$LABEL.env.before-marks)"; exit 1; }
echo "ui-$LABEL.env: PAYMENT_MARKS_AVAILABLE=$MARKS"
echo SB5B_DONE
```

### SB5c. The UI-to-API proof, in the new release's api and ui files

The API trusts a forwarded client address, and the edge country, only from a loopback peer that carries the
UI-to-API proof (NV-03): the same bytes in two files, the API's copy read through `UI_API_PROOF_PATH` and the
website's through `DIALECTICAL_UI_API_PROOF_PATH`. After this code, the hosted preview API refuses to start without
its line, the website (which trusts Caddy) refuses to start without its own, and a pair with one line only, or with
copies that differ, is never ready (`UI_API_PROOF_REFUSED`), so the switch refuses it.

Each release reads its own `api-<label>.env` and `ui-<label>.env`, derived from the old release's files in SB5, so
once a release's files hold the lines every later release carries them: SB5c runs in the first upload whose code has
NV-03, and again in the first upload after going back to a release whose files lack the lines. A release before NV-03
refuses both names (its starters let through only the settings they list), so the lines never go into `api.env`,
`ui.env` or an older release's file: a refused file would stop that release at its next start, its way back
included. SB5c runs after SB5 and before SB10, whose launch plans start the release from these files; it stops once
either launch plan exists.

The two copies live in their own folder, `/etc/debateai-v3-preview/ui-api-proof/` (`$PRF`; the names file's `PD` is
the DeepInfra authority folder): `ui.secret`, `0400` to the website's user, and `api/proof.secret`, `0600` to the
API's user in a `0700` folder of its own. The script makes them only when neither exists, under temporary names. If
it stops while making them (`openssl` failed), the temporary `$PRF/ui.secret.new` or `$PRF/api/proof.secret.new` is
left behind and noclobber refuses the next run: remove both by hand before running SB5c again. The website's user
comes from the old release's instance, because TB5 moved the fixed units aside; `$AU` and `$AGRP` are the names
file's (SB1).

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# SB5c: the UI-to-API proof (NV-03): its two copies, then one line in each of the new release's own api and ui files (never a release before NV-03).
PRF=/etc/debateai-v3-preview/ui-api-proof
A=$E/api-$LABEL.env
U=$E/ui-$LABEL.env
UU=$(systemctl show -p User --value "debateai-preview-ui@$OLABEL")
[ -n "$AU" ] && [ "$AU" != root ] && [ -n "$AGRP" ] && [ -n "$UU" ] && [ "$UU" != root ] && [ "$AU" != "$UU" ] || { echo "SB5C_NOT_DONE: the API's or the website's user is empty, root, or the same user (nothing changed): ask"; exit 1; }
UGRP=$(id -gn "$UU")
[ -f "$A" ] && [ "$(stat -c '%a %U' "$A")" = "640 root" ] && [ -f "$U" ] && [ "$(stat -c '%a %U' "$U")" = "640 root" ] || { echo "SB5C_NOT_DONE: $A or $U is not root's 0640 file (SB5 first)"; exit 1; }
[ ! -e "$ART/api-launch.json" ] && [ ! -e "$ART/ui-launch.json" ] || { echo "SB5C_NOT_DONE: a launch plan exists in $ART: SB10 made the launch plans already (nothing changed): ask"; exit 1; }
grep -q "'DIALECTICAL_UI_API_PROOF_PATH'" "$CUI/dialectical-engine/deploy/preview-auth-dev/v1/environment.mjs" || { echo "SB5C_NOT_DONE: this release's website does not know DIALECTICAL_UI_API_PROOF_PATH (a release before NV-03 would refuse to start; nothing changed)"; exit 1; }
grep -q 'UI_API_PROOF_PATH: z\.' "$CAPI/dialectical-engine/packages/register/src/runtime-environment.ts" || { echo "SB5C_NOT_DONE: this release's API does not know UI_API_PROOF_PATH (a release before NV-03 would refuse to start; nothing changed)"; exit 1; }
[ ! -e "$S/api-$LABEL.env.before-proof" ] && [ ! -e "$S/ui-$LABEL.env.before-proof" ] || { echo "SB5C_NOT_DONE: a .before-proof file exists in $S: SB5c ran for this release before (look first)"; exit 1; }
! systemctl show -p InaccessiblePaths -p TemporaryFileSystem "debateai-preview-api@$OLABEL" "debateai-preview-ui@$OLABEL" | tr ' =' '\n\n' | sed 's/^-//; s/:.*$//' | grep -qxE '/|/etc|/etc/debateai-v3-preview|/etc/debateai-v3-preview/ui-api-proof(/.*)?' || { echo "SB5C_NOT_DONE: a unit of this layout hides $PRF (nothing changed): ask"; exit 1; }
if [ ! -e "$PRF/ui.secret" ] && [ ! -e "$PRF/api/proof.secret" ]; then
install -d -m 0755 -o root -g root "$PRF"
install -d -m 0700 -o "$AU" -g "$AGRP" "$PRF/api"
( set -C; umask 0277 && openssl rand -base64 32 | tr '+/' '-_' | tr -d '=' > "$PRF/ui.secret.new" )
chown "$UU:$UGRP" "$PRF/ui.secret.new"
install -m 0600 -o "$AU" -g "$AGRP" "$PRF/ui.secret.new" "$PRF/api/proof.secret.new"
mv "$PRF/api/proof.secret.new" "$PRF/api/proof.secret"
mv "$PRF/ui.secret.new" "$PRF/ui.secret"
fi
[ "$(stat -c '%a %U' "$PRF/ui.secret")" = "400 $UU" ] && [ "$(stat -c '%a %U' "$PRF/api/proof.secret")" = "600 $AU" ] && [ "$(stat -c '%a %U' "$PRF/api")" = "700 $AU" ] || { echo "SB5C_NOT_DONE: a proof copy is missing, or it or its folder has the wrong mode or owner: ask"; exit 1; }
cmp -s "$PRF/ui.secret" "$PRF/api/proof.secret" || { echo "SB5C_NOT_DONE: the two proof copies differ or one is missing: ask"; exit 1; }
[ "$(wc -c < "$PRF/ui.secret")" -ge 43 ] || { echo "SB5C_NOT_DONE: the proof is too short (openssl failed?): ask"; exit 1; }
cp -p "$A" "$S/api-$LABEL.env.before-proof"
cp -p "$U" "$S/ui-$LABEL.env.before-proof"
F=$A
( umask 077; awk '!/^UI_API_PROOF_PATH=/' "$F" > "$F.new"; printf 'UI_API_PROOF_PATH=%s\n' "$PRF/api/proof.secret" >> "$F.new" )
chown --reference="$F" "$F.new"
chmod --reference="$F" "$F.new"
mv "$F.new" "$F"
F=$U
( umask 077; awk '!/^DIALECTICAL_UI_API_PROOF_PATH=/' "$F" > "$F.new"; printf 'DIALECTICAL_UI_API_PROOF_PATH=%s\n' "$PRF/ui.secret" >> "$F.new" )
chown --reference="$F" "$F.new"
chmod --reference="$F" "$F.new"
mv "$F.new" "$F"
[ "$(grep -c '^UI_API_PROOF_PATH=' "$A")" = 1 ] && grep -qxF "UI_API_PROOF_PATH=$PRF/api/proof.secret" "$A" || { echo "SB5C_NOT_DONE: the line is not in $A exactly once (the file before is $S/api-$LABEL.env.before-proof): ask"; exit 1; }
[ "$(grep -c '^DIALECTICAL_UI_API_PROOF_PATH=' "$U")" = 1 ] && grep -qxF "DIALECTICAL_UI_API_PROOF_PATH=$PRF/ui.secret" "$U" || { echo "SB5C_NOT_DONE: the line is not in $U exactly once (the file before is $S/ui-$LABEL.env.before-proof): ask"; exit 1; }
diff <(awk '!/^UI_API_PROOF_PATH=/' "$S/api-$LABEL.env.before-proof") <(awk '!/^UI_API_PROOF_PATH=/' "$A") >/dev/null && [ "$(stat -c '%a %U:%G' "$A")" = "$(stat -c '%a %U:%G' "$S/api-$LABEL.env.before-proof")" ] || { echo "SB5C_NOT_DONE: another line, the mode or the owner of $A changed (the file before is $S/api-$LABEL.env.before-proof): ask"; exit 1; }
diff <(awk '!/^DIALECTICAL_UI_API_PROOF_PATH=/' "$S/ui-$LABEL.env.before-proof") <(awk '!/^DIALECTICAL_UI_API_PROOF_PATH=/' "$U") >/dev/null && [ "$(stat -c '%a %U:%G' "$U")" = "$(stat -c '%a %U:%G' "$S/ui-$LABEL.env.before-proof")" ] || { echo "SB5C_NOT_DONE: another line, the mode or the owner of $U changed (the file before is $S/ui-$LABEL.env.before-proof): ask"; exit 1; }
lc release-env.mjs same --labels "$OLABEL,$LABEL" --slots "$OSLOT,$SLOT" || { echo "SB5C_NOT_DONE: a SAME check is BAD (above; the files before are in $S)"; exit 1; }
echo "api-$LABEL.env and ui-$LABEL.env: the UI-to-API proof lines"
echo SB5C_DONE
```

### SB5d. NETOPIA's logo id, in the new release's ui file (only when it is first set or changes)

NETOPIA asks for its logo on the site. The website shows NETOPIA's hosted picture when its setting `NETOPIA_LOGO_ID`
holds the shop id NETOPIA shows you (1 to 12 digits; it is public, since it ends up in the page as part of the picture's
address, `https://mny.ro/np-black-0.svg?id=<id>`; the dark theme shows NETOPIA's version for a dark background,
`np-white-0.svg`, with the same id). The visitor's browser loads the picture from NETOPIA's server, and
the website's content policy lets images come from `https://mny.ro` and from no other outside host, so nothing is
copied to the server and Caddy does not change. The picture already holds the Visa and Mastercard marks, so while the
line is there the website draws none of the files of "Payment marks: the files and Caddy's rule": skip PM1, SB5b, MT1,
PM2 and MT2. It shows only while billing is on, in the full footer and on the checkout's card step; the one-line footer
never shows it.

Each release derives its `ui-<label>.env` from the old release's file (SB5, or DR1 on the drained path), so once a
release's file holds the line every later release carries it. SB5d runs the first time, when the id changes, and in the
first upload after going back to a release whose ui file has no line. A release before this code refuses the name (its
website starter lets through only the settings it lists, and stops with `PREVIEW_UI_STARTUP_REFUSED`), so the line
never goes into `ui.env` or an older release's file; that matters on the way back too, which starts the old release
from its own file as it is. A website of this code refuses to start on an id of another form, and its journal then
says `PREVIEW_UI_STARTUP_REFUSED NETOPIA_LOGO_ID_INVALID`. SB5d runs after SB5 (or DR1) and before SB10 (or DR5),
whose launch plans start the website from this file; it stops once `ui-launch.json` exists. `lc` is still the old
release's tools here, whose SAME checks may not know the id yet, so the script checks its form itself. After the
switch, LOGOCHECK (after SB13b) reads that the site shows the logo.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# SB5d: NETOPIA_LOGO_ID in the new release's own ui file (only when it is first set or changes; never a release before this code).
ID='<the shop id NETOPIA shows you, digits only>'
U=$E/ui-$LABEL.env
printf '%s\n' "$ID" | grep -qxE '[0-9]{1,12}' || { echo "SB5D_NOT_DONE: ID is not 1 to 12 digits (nothing changed)"; exit 1; }
[ -f "$U" ] && [ "$(stat -c '%a %U' "$U")" = "640 root" ] || { echo "SB5D_NOT_DONE: $U is not root's 0640 file (SB5 or DR1 first)"; exit 1; }
[ ! -e "$ART/ui-launch.json" ] || { echo "SB5D_NOT_DONE: $ART/ui-launch.json exists: the launch plans are made already (nothing changed): ask"; exit 1; }
grep -q "'NETOPIA_LOGO_ID'" "$CUI/dialectical-engine/deploy/preview-auth-dev/v1/environment.mjs" || { echo "SB5D_NOT_DONE: this release's website does not know NETOPIA_LOGO_ID (a release before this code would refuse to start; nothing changed)"; exit 1; }
[ ! -e "$S/ui-$LABEL.env.before-logo" ] || { echo "SB5D_NOT_DONE: $S/ui-$LABEL.env.before-logo exists: SB5d ran for this release before (look first)"; exit 1; }
cp -p "$U" "$S/ui-$LABEL.env.before-logo"
( umask 077; awk '!/^NETOPIA_LOGO_ID=/' "$U" > "$U.new"; printf 'NETOPIA_LOGO_ID=%s\n' "$ID" >> "$U.new" )
chown --reference="$U" "$U.new"
chmod --reference="$U" "$U.new"
mv "$U.new" "$U"
[ "$(grep -c '^NETOPIA_LOGO_ID=' "$U")" = 1 ] && grep -qxF "NETOPIA_LOGO_ID=$ID" "$U" || { echo "SB5D_NOT_DONE: the line is not in $U exactly once (the file before is $S/ui-$LABEL.env.before-logo): ask"; exit 1; }
diff <(awk '!/^NETOPIA_LOGO_ID=/' "$S/ui-$LABEL.env.before-logo") <(awk '!/^NETOPIA_LOGO_ID=/' "$U") >/dev/null && [ "$(stat -c '%a %U:%G' "$U")" = "$(stat -c '%a %U:%G' "$S/ui-$LABEL.env.before-logo")" ] || { echo "SB5D_NOT_DONE: another line, the mode or the owner of $U changed (the file before is $S/ui-$LABEL.env.before-logo): ask"; exit 1; }
lc release-env.mjs same --labels "$OLABEL,$LABEL" --slots "$OSLOT,$SLOT" || { echo "SB5D_NOT_DONE: a SAME check is BAD (above; the file before is $S/ui-$LABEL.env.before-logo)"; exit 1; }
echo "ui-$LABEL.env: NETOPIA_LOGO_ID=$ID"
echo SB5D_DONE
```

### SB5e. Team funding's lines, in the new release's api file (only at an upload that turns team funding on, changes its limits, or turns it off)

Team funding is three rows of a settings version (MAIN-SITE.md 5.7b): the product roles, the staff policy and the
allowance policy. The API reads the first two in the variant its own api file names: funded when the file holds the
eight `INTERNAL_ALLOWANCE_` lines, unfunded when it holds none. So a version with team funding on, started without the
lines, refuses to start, and so do the lines with a version without team funding. The journal then shows the stage,
`{"event":"api.boot.failed","stage":"product-role-policy"}` (or `"staff-activation"`), and on the next line
`PREVIEW_API_STARTUP_REFUSED` alone: the code behind it, `PRODUCT_ROLE_POLICY_INVALID` (or
`STAFF_ACCESS_POLICY_VARIANT_MISMATCH`), is not printed. SB5e makes the new release's own `api-$LABEL.env` say what
the plan SB3 made for this release says: when the plan's `hostedBilling` has `teamFunding`, the eight lines
`rel team-funding-env` prints for it, each once, in place of any older `INTERNAL_ALLOWANCE_` line; when it has none, no
such line at all. The plan is the source, not the owner's numbers file, so the lines always equal what SB9 publishes.
Team funding needs the staff screens: with `teamFunding` the step refuses unless the file holds
`STAFF_ACCESS_POLICY_VERSION=2` exactly once. A file that is already right is left as it is.

Each release derives its api file from the old release's (SB5, or DR1 on the drained path), so once a release's file
holds the lines every later release carries them. SB5e is needed at an upload that names `teamFunding` in SB3's
`NEWNUM` (on, other limits, off); on any other upload it says the file is right already. The old release keeps its
own file and its own version and is not touched, so the way back to it (WB2) still starts. SB5e runs after SB5 (or
DR1) and before SB10 (or DR5), whose launch plans start the API from this file; it stops once `api-launch.json`
exists. A copy of the file before goes into `$S`. It prints the lines' names and their count, never a value.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# SB5e: team funding's eight lines in the new release's own api file, as SB3's plan for this release says: the lines when the plan has teamFunding, none when it has not. A file already right is left as it is.
A=$E/api-$LABEL.env
P=$ART/native-plan-plan.json
[ -f "$A" ] && [ "$(stat -c '%a %U' "$A")" = "640 root" ] || { echo "SB5E_NOT_DONE: $A is not root's 0640 file (SB5 or DR1 first)"; exit 1; }
[ ! -e "$ART/api-launch.json" ] || { echo "SB5E_NOT_DONE: $ART/api-launch.json exists: the launch plans are made already (nothing changed): ask"; exit 1; }
[ -f "$P" ] && sha256sum -c --quiet "$S/plan-proposal.sha256" || { echo "SB5E_NOT_DONE: SB3's plan is missing, or it or its proposal changed since SB3 (nothing changed): ask"; exit 1; }
HB=$(jq -c .hostedBilling "$P") && TF=$(jq -r '.hostedBilling | has("teamFunding")' "$P") || { echo "SB5E_NOT_DONE: SB3's plan does not read (nothing changed): ask"; exit 1; }
WANT=''
if [ "$TF" = true ]; then
  [ "$(grep -c '^STAFF_ACCESS_POLICY_VERSION=' "$A" || true)" = 1 ] && grep -qx 'STAFF_ACCESS_POLICY_VERSION=2' "$A" || { echo "SB5E_NOT_DONE: $A does not hold STAFF_ACCESS_POLICY_VERSION=2 exactly once: team funding needs the staff screens on (nothing changed): ask"; exit 1; }
  W=$(rel team-funding-env --site "$HB") || { echo "SB5E_NOT_DONE: the release tool refused the plan's teamFunding (the reason line above; nothing changed): ask"; exit 1; }
  WANT=$(jq -r '.lines[]' <<<"$W") || { echo "SB5E_NOT_DONE: the release tool's answer does not read (nothing changed): ask"; exit 1; }
  [ "$(grep -c '^INTERNAL_ALLOWANCE_[A-Z_]*=' <<<"$WANT" || true)" = 8 ] && [ "$(grep -c '' <<<"$WANT")" = 8 ] && [ -z "$(cut -d= -f1 <<<"$WANT" | LC_ALL=C sort | uniq -d)" ] || { echo "SB5E_NOT_DONE: the release tool did not give eight different INTERNAL_ALLOWANCE_ lines (nothing changed): ask"; exit 1; }
fi
if [ "$(LC_ALL=C sort <<<"$(grep '^INTERNAL_ALLOWANCE_' "$A" || true)")" = "$(LC_ALL=C sort <<<"$WANT")" ]; then echo "api-$LABEL.env: team funding's lines are as the plan says already ($(grep -c '^INTERNAL_ALLOWANCE_' "$A" || true) lines); nothing changed"; echo SB5E_DONE; exit 0; fi
[ -z "$(tail -c1 "$A")" ] || { echo "SB5E_NOT_DONE: $A does not end in a newline (nothing changed): ask"; exit 1; }
K=$S/api-$LABEL.env.before-funding-$(date -u +%Y%m%dT%H%M%SZ)
[ ! -e "$K" ] || { echo "SB5E_NOT_DONE: $K exists (this step ran a second ago: look first; nothing changed)"; exit 1; }
cp -p "$A" "$K"
( umask 077; awk '!/^INTERNAL_ALLOWANCE_/' "$A" > "$A.new"; [ -z "$WANT" ] || printf '%s\n' "$WANT" >> "$A.new" )
chown --reference="$A" "$A.new"
chmod --reference="$A" "$A.new"
mv "$A.new" "$A"
N=$(grep -c '^INTERNAL_ALLOWANCE_' "$A" || true)
[ "$N" = "$(grep -c . <<<"$WANT" || true)" ] && [ "$(LC_ALL=C sort <<<"$(grep '^INTERNAL_ALLOWANCE_' "$A" || true)")" = "$(LC_ALL=C sort <<<"$WANT")" ] || { echo "SB5E_NOT_DONE: the team funding lines in $A are not the plan's, each once (the file before is $K): ask"; exit 1; }
diff <(awk '!/^INTERNAL_ALLOWANCE_/' "$K") <(awk '!/^INTERNAL_ALLOWANCE_/' "$A") >/dev/null && [ "$(stat -c '%a %U:%G' "$A")" = "$(stat -c '%a %U:%G' "$K")" ] || { echo "SB5E_NOT_DONE: another line, the mode or the owner of $A changed (the file before is $K): ask"; exit 1; }
lc release-env.mjs same --labels "$OLABEL,$LABEL" --slots "$OSLOT,$SLOT" || { echo "SB5E_NOT_DONE: a SAME check is BAD (above; the file before is $K)"; exit 1; }
echo "api-$LABEL.env: $N team funding line(s): $(grep -o '^INTERNAL_ALLOWANCE_[A-Z_]*' "$A" | tr '\n' ' ' || true)(the file before is $K)"
echo SB5E_DONE
```

Expect the line naming the file and its team funding lines (eight names with team funding on, none with it off), then
`SB5E_DONE`. With team funding on, the database's funding choice comes after the switch, by hand: MAIN-SITE.md 5.7b,
FUNDCHOICE.

### SB6. The owner's fresh yes

Right before SB7, fresh in the live chat; SB7 to SB13 run on it. It names:
- side by side (no downtime, nothing running is stopped but the old website and API after the switch);
- the online backup;
- the migrations by number (or "no migrations");
- the publish of register V with its delta hash;
- only when SB3's `NEWNUM` is not empty: the inputs it names; and, with plans in `LIMITS`, those plans, and for each
  one whose limit goes lower or is said to have changed either that nobody holds it or the date the people on it were
  told, and for each one whose limit goes higher that the number was checked twice;
- the new commit and its release key;
- the switch;
- only when this upload adds a new AI company: that the Privacy Policy §14 notice went out (by email and in the
  product, on which date) and its time to object has passed, and that the company's dated Register row (§5) is in this
  release ("The providers page");
- only when this upload lists a company that no line-up seats yet: that no
  §14 notice is owed now, and why, and that its dated Register row is in this release ("The providers page", "A
  company listed before it receives anything"; when someone outside the team already has an account, ask before this
  yes);
- the Caddy payment-marks rule (PM2), when this upload adds it.

For example: "Yes, upload r21 to the test site side by side: take the online backup, apply migrations 0126 and 0127,
publish register 19 with delta 3c4d…, start `<commit>` as `r19-<12 hex>` in slot B and switch to it."

### SB7. The online backup

Every database of the preview cluster, the roles and the key stores the old release's API and runner files name, each
checked, while everything keeps running. The key stores are live: GNU tar refuses a file that changed while it was read
(`KEYS_FAILED`); then run SB7 again with a new folder name in `OB` (the first folder keeps what it wrote). Before it
writes anything, SB7 checks (as SB4 did) that the postgres administrator can connect to Hatchet's database.

**What R21 needed (23 October 2026).** The first side-by-side upload stopped twice here; each fix was made on the
server with the owner's yes:
1. The dump of `hatchet` failed (`DUMP_FAILED`): the postgres administrator was not allowed on that database, because
   line 2 of the cluster's `pg_hba.conf` named only `postgres,debateai`. The line became
   `local postgres,debateai,hatchet postgres peer map=preview_root`, checked with `pg_hba_file_rules`, then
   `SELECT pg_reload_conf()` (no restart). SB4 and SB7 now refuse, before anything is written, until this is so.
2. The check of `online-postgres.dump` failed (`VERIFY_FAILED`): the built-in `postgres` database holds nothing, so its
   archive lists no entry, which the tool read as a broken file. R21 added a comment on that database's `public` schema
   (`COMMENT ON SCHEMA public …`) so the dump had one entry. The tool now accepts a whole archive with no entry for that
   one database (`listingValid` in `backup.mjs`: the full header, naming `postgres`, in the custom format), so later
   uploads need no comment; the comment stays, it harms nothing. Every other database must still list an entry.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# SB7: the online backup (pg_dump of every database, pg_dumpall --globals-only, the key stores, sha256 sums). Nothing stops.
HC=$(psqlq "SELECT count(*) FROM pg_database WHERE datname = 'hatchet'") || { echo "SB7_NOT_DONE: the database is unreadable"; exit 1; }
if [ "$HC" = 1 ]; then runuser -u postgres -- /usr/lib/postgresql/18/bin/psql -h /run/debateai-v3-preview/postgresql -p 5434 -d hatchet -XAt -c 'SELECT 1' >/dev/null || { echo "SB7_NOT_DONE: the postgres administrator cannot connect to the hatchet database (the error above), so SB7's online backup would stop with DUMP_FAILED. The fix R21 needed: in pg_hba.conf, 'local postgres,debateai postgres peer map=preview_root' becomes 'local postgres,debateai,hatchet postgres peer map=preview_root', checked with pg_hba_file_rules, then SELECT pg_reload_conf() (a server change: the owner's yes first): ask"; exit 1; }; fi
OB=$S/online                                              # after KEYS_FAILED: a NEW name, e.g. $S/online-2
[ ! -e "$OB" ] || { echo "SB7_NOT_DONE: $OB exists (after KEYS_FAILED give OB a new name)"; exit 1; }
install -d -o root -g root -m 0700 "$OB"
BK=$(lc backup.mjs --online "$OB" --env "$E/api-$OLABEL.env" --env "$E/runner-$OLABEL.env" 2>&1) || { echo "$BK"; echo "SB7_NOT_DONE: the online backup failed (KEYS_FAILED: run SB7 again with a new OB)"; exit 1; }
jq -c '{event, databases, keys, files: [.files[] | {name, bytes}]}' <<<"$BK"
[ "$(jq -r .event <<<"$BK")" = PREVIEW_ONLINE_BACKUP_OK ] || { echo "SB7_NOT_DONE: the backup did not report OK"; exit 1; }
( cd "$OB" && sha256sum -c --quiet online.sha256 ) || { echo "SB7_NOT_DONE: the backup's files do not match its sums"; exit 1; }
if [ "$(jq -r '.databases | index("hatchet") != null' <<<"$BK")" = true ]; then echo "Hatchet's database is in the backup"; else echo "Hatchet's database is NOT in the backup (TA0 said where it lives)"; fi
printf '%s\n' "$OB" > "$S/online-backup-folder"
echo SB7_DONE
```

### SB8. The database-ahead pin, then the migrations

The old release keeps serving throughout. First its database-ahead file is installed and pinned on it (so any restart
of the old release from now on verifies in database-ahead mode), then `apply-and-plan` runs through the new release's own
native-plan file. A release without new migrations skips this step (`SB8_SKIPPED`). The ledger must then be the old one
plus exactly the database-ahead file's steps it did not hold yet: after an upload that applied a step and was rolled
back, a fix release that keeps that step adds only its own new ones (the kept step is already in the ledger).

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# SB8: pin the database-ahead file on the old release, then apply this release's migrations while the old one serves.
LEDGER0=$(cat "$S/ledger-before"); REG0=$(cat "$S/register-before")
OB=$(cat "$S/online-backup-folder")
( cd "$OB" && sha256sum -c --quiet online.sha256 ) || { echo "SB8_NOT_DONE: no checked online backup (SB7 first)"; exit 1; }
[ -s "$S/new-migrations.txt" ] || { echo "SB8_SKIPPED: this release adds no migration"; exit 0; }
ST=$(lc release-check.mjs status 2>&1) || { echo "$ST"; echo "SB8_NOT_DONE: release-check.mjs status refused, or its bad list names a draining runner stopped with open work (run its next command, then this step again)"; exit 1; }
[ "$(jq -r --arg o "$OLABEL" '.releases[] | select(.label == $o) | "\(.state) \(.units.api) \(.units.ui)"' <<<"$ST")" = "CURRENT active active" ] || { echo "SB8_NOT_DONE: the old release is not current with its API and website up"; exit 1; }
cmp -s "$S/native-plan.before.json" "$ONP" && cmp -s "$ART/native-plan-plan.json" "$NP" || { echo "SB8_NOT_DONE: the old verify plan moved, or this release's native-plan file is not SB3's plan"; exit 1; }
[ "$(psqlq "SELECT count(*)||'|'||max(name) FROM public.debateai_schema_migration")" = "$LEDGER0" ] && [ "$(psqlq "SELECT register_version FROM register.register_version ORDER BY register_version DESC LIMIT 1")" = "$REG0" ] || { echo "SB8_NOT_DONE: the ledger or the register moved since SB1"; exit 1; }
[ -s "$ART/database-ahead-$OLABEL.json" ] && [ ! -e "$E/database-ahead-$OLABEL.json" ] || { echo "SB8_NOT_DONE: the database-ahead file is missing (SB5), or already installed (look first)"; exit 1; }
[ ! -e "$ART/native-plan-apply-and-plan.json" ] && [ ! -e "$ART/native-apply-and-plan.json" ] || { echo "SB8_NOT_DONE: earlier apply-and-plan files exist (look first)"; exit 1; }
install -o root -g root -m 0644 "$ART/database-ahead-$OLABEL.json" "$E/database-ahead-$OLABEL.json"
cmp -s "$ART/database-ahead-$OLABEL.json" "$E/database-ahead-$OLABEL.json" || { echo "SB8_NOT_DONE: the installed database-ahead file differs"; exit 1; }
DA=$E/database-ahead-$OLABEL.json; NM=$ART/candidate-api-source.json
[ "$(jq -r '[.olderLabel, .olderSourceRevision, .newerLabel, .newerSourceRevision, .newerSourceManifest.path] | map(tostring) | join(" ")' "$DA")" = "$OLABEL $OREV $LABEL $REV $NM" ] || { echo "SB8_NOT_DONE: the database-ahead file does not name the old release at OREV and this release's manifest at REV (nothing applied)"; exit 1; }
[ "$(jq -r .newerSourceManifest.sha256 "$DA")" = "$(sha256sum "$NM" | cut -d' ' -f1)" ] && [ "$(stat -c '%U %a %h' "$NM")" = "root 644 1" ] || { echo "SB8_NOT_DONE: this release's manifest is not the root-owned 0644 file with the sha256 the database-ahead file names (accept-ahead would refuse; nothing applied)"; exit 1; }
[ "$(jq -r '[.role, .sourceRoot, .sourceRevision, .uid] | map(tostring) | join(" ")' "$NM")" = "api $CAPI $REV 0" ] || { echo "SB8_NOT_DONE: the manifest is not this release's root-owned API manifest at REV (nothing applied)"; exit 1; }
for M in $(jq -r '.steps[] | "\(.name)=\(.sha256)"' "$DA"); do [ "$(jq -r --arg p "dialectical-engine/migrations/${M%%=*}" '[.files[] | select(.path == $p) | .sha256] | join(" ")' "$NM")" = "${M#*=}" ] || { echo "SB8_NOT_DONE: the manifest does not list ${M%%=*} with the bytes the database-ahead file names (nothing applied)"; exit 1; }; done
AH=$(pre accept-ahead --label "$OLABEL" --from "$E/database-ahead-$OLABEL.json" 2>&1) || { echo "$AH"; echo "SB8_NOT_DONE: the pin was refused (nothing applied)"; exit 1; }
echo "$AH"
[ "$(jq -r '[.event, .label, .newerLabel] | map(tostring) | join(" ")' <<<"$AH")" = "PREVIEW_LIFECYCLE_DATABASE_AHEAD_PINNED $OLABEL $LABEL" ] && [ "$(jq -r --arg o "$OLABEL" '.releases[$o].databaseAhead.newerLabel' "$LOCK")" = "$LABEL" ] || { echo "SB8_NOT_DONE: the lock does not pin the database-ahead file on the old release (nothing applied)"; exit 1; }
# The steps the ledger must gain: the database-ahead file's steps it does not hold yet. A step an aborted earlier upload
# already applied, and this fix release keeps, is in the ledger and in the file alike (final fix wave A1).
NEWSTEPS=$(for M in $(jq -r '.steps[].name' "$DA"); do [ "$(psqlq "SELECT count(*) FROM public.debateai_schema_migration WHERE name = '$M'")" = 1 ] || echo "$M"; done)
echo "steps the ledger gains: $(printf '%s ' $NEWSTEPS)"
rel native-plan --operation apply-and-plan --from "$S/native-plan.before.json" --source-manifest "$ART/candidate-api-source.json" --out "$ART/native-plan-apply-and-plan.json" || { echo "SB8_NOT_DONE: the release tool refused the plan (nothing applied)"; exit 1; }
[ "$(jq -r .operation "$ART/native-plan-apply-and-plan.json")" = apply-and-plan ] && [ "$(jq -r .sourceRevision "$ART/native-plan-apply-and-plan.json")" = "$REV" ] && [ "$(jq -r '.hostedBilling.billing // "none"' "$ART/native-plan-apply-and-plan.json")" = on ] || { echo "SB8_NOT_DONE: the plan is not this release's billing-on apply-and-plan (nothing applied)"; exit 1; }
put "$ART/native-plan-apply-and-plan.json" || { echo "SB8_NOT_DONE: put failed (nothing applied)"; exit 1; }
OUT=$(nat "$ART/native-apply-and-plan.json"); echo "nat: $OUT"
LEDGER=$(psqlq "SELECT count(*)||'|'||max(name) FROM public.debateai_schema_migration"); echo "ledger $LEDGER"
[ "$OUT" = "exit 0" ] || { head -c 1200 "$ART/native-apply-and-plan.json"; echo; echo "SB8_NOT_DONE: the native operator refused (the old release still serves; ask)"; exit 1; }
for M in $(cat "$S/new-migrations.txt"); do [ "$(psqlq "SELECT count(*) FROM public.debateai_schema_migration WHERE name = '$M'")" = 1 ] || { echo "SB8_NOT_DONE: $M is not in the ledger"; exit 1; }; done
TOP=$( { printf '%s\n' "${LEDGER0#*|}"; jq -r '.steps[].name' "$DA"; } | LC_ALL=C sort | tail -n 1)
[ "$LEDGER" = "$(( ${LEDGER0%%|*} + $(printf '%s\n' "$NEWSTEPS" | grep -c . || true) ))|$TOP" ] || { echo "SB8_NOT_DONE: the ledger is not the old one plus exactly the database-ahead file's steps it did not hold yet"; exit 1; }
[ "$(psqlq "SELECT register_version FROM register.register_version ORDER BY register_version DESC LIMIT 1")" = "$REG0" ] && cmp -s "$S/native-plan.before.json" "$ONP" || { echo "SB8_NOT_DONE: the newest register or the old verify plan moved"; exit 1; }
[ "$(edgekey)" = "200 $OKEY" ] || { echo "SB8_NOT_DONE: the site does not answer from the old release any more: ask"; exit 1; }
echo SB8_DONE
```

### SB9. Publish

The running releases ignore the new version: each reads its own at its start. The version must be the one the new
release's key names.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# SB9: publish SB3's plan with the owner's yes. The old release keeps serving on its own version.
YES='<the deltaSha256 the owner approved, in full>'
REG0=$(cat "$S/register-before"); AV=$(cat "$S/active-before"); VNEXT=$((REG0 + 1)); VK=${KEY#r}; VK=${VK%%-*}
[ "$VK" = "$VNEXT" ] || { echo "SB9_NOT_DONE: $KEY does not name version $VNEXT"; exit 1; }
[ "$(psqlq "SELECT register_version FROM register.register_version ORDER BY register_version DESC LIMIT 1")" = "$REG0" ] || { echo "SB9_NOT_DONE: the newest register is not $REG0"; exit 1; }
for M in $(cat "$S/new-migrations.txt"); do [ "$(psqlq "SELECT count(*) FROM public.debateai_schema_migration WHERE name = '$M'")" = 1 ] || { echo "SB9_NOT_DONE: $M is not applied (SB8 first)"; exit 1; }; done
sha256sum -c --quiet "$S/plan-proposal.sha256" || { echo "SB9_NOT_DONE: the plan or the proposal changed since SB3"; exit 1; }
[ "$(jq -r .deltaSha256 "$ART/register-proposal.json")" = "$YES" ] && [ "$(jq -r .baseRegisterVersion "$ART/register-proposal.json")" = "$AV" ] || { echo "SB9_NOT_DONE: the proposal is not the approved one, or not based on the active settings version $AV"; exit 1; }
[ ! -e "$ART/native-plan-publish.json" ] && [ ! -e "$ART/register-published.json" ] || { echo "SB9_NOT_DONE: an earlier publish file exists (look first)"; exit 1; }
rel native-plan --operation publish --from "$ART/native-plan-plan.json" --proposal "$ART/register-proposal.json" --approved-delta-sha256 "$YES" --source-manifest "$ART/candidate-api-source.json" --out "$ART/native-plan-publish.json" || { echo "SB9_NOT_DONE: the release tool refused the publish plan (nothing published)"; exit 1; }
put "$ART/native-plan-publish.json" || { echo "SB9_NOT_DONE: put of the publish plan failed (nothing published)"; exit 1; }
OUT=$(nat "$ART/register-published.json"); echo "nat: $OUT"
[ "$OUT" = "exit 0" ] || { head -c 800 "$ART/register-published.json"; echo; echo "SB9_NOT_DONE: the publish was refused (PREVIEW_REGISTER_BASE_NOT_ACTIVE: settings were activated since SB3; PREVIEW_REGISTER_BASE_NOT_CURRENT: no release yet; each needs a new plan and a new yes)"; exit 1; }
V=$(jq -r .publication.registerVersion "$ART/register-published.json"); echo "new REGISTER_VERSION=$V"
[ "$V" = "$VK" ] && [ "$(psqlq "SELECT register_version FROM register.register_version ORDER BY register_version DESC LIMIT 1")" = "$V" ] || { echo "SB9_NOT_DONE: the published version is not the one $KEY names"; exit 1; }
printf '%s\n' "$V" > "$S/new-register-version"
echo "PUBLISHED_$V"
cmp -s "$S/native-plan.before.json" "$ONP" || { echo "SB9_NOT_DONE: the old verify plan moved"; exit 1; }
echo SB9_DONE
```

### SB10. Verify plan, first proof, launch plans, pins, instance drop-ins, stage

The three launch plans take the new slot. Each pin adds the new release's entry and leaves the old release's entry
byte for byte (no re-pin, so no new `pinnedAt`). `release-switch.mjs stage` records the new release STAGED: prestart
starts nothing of it before that. When SB4's `LIFECYCLE_FILES` said `changed (reviewed)`, the shared operator folder is
swapped first, so the pins, drop-ins and the stage are written by the tools the new release was reviewed with (the old
release uses them too from then on; its folder moves to `$S/operator-lifecycle-v1.before`). When the new release's ui
file names payment marks, SB10 first checks that Caddy serves them (PM2 ran), and stops otherwise with nothing changed.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# SB10: the verify plan and first proof, three launch plans for the new slot, the operator folder swap (only when reviewed),
# three pins (added beside the old release), the instance drop-ins, reload, the unit checks, stage. Nothing starts.
UD=/etc/systemd/system; OP=/opt/debateai-v3-preview/operator/lifecycle-v1; NEWOP=/opt/debateai-v3-preview/operator/lifecycle-v1.$LABEL
V=$(cat "$S/new-register-version")
cmp -s "$ART/native-plan-publish.json" "$NP" && [ "$(psqlq "SELECT register_version FROM register.register_version ORDER BY register_version DESC LIMIT 1")" = "$V" ] || { echo "SB10_NOT_DONE: SB9 is not done"; exit 1; }
for F in native-plan-verify.json native-first-verify.json api-launch.json ui-launch.json runner-launch.json; do [ ! -e "$ART/$F" ] || { echo "SB10_NOT_DONE: $F exists (look first)"; exit 1; }; done
if grep -q '^PAYMENT_MARKS_AVAILABLE=' "$E/ui-$LABEL.env"; then grep -qF '@paymentMarks path /payment-marks/netopia.svg /payment-marks/visa.svg /payment-marks/mastercard.svg' "$C" || { echo "SB10_NOT_DONE: ui-$LABEL.env names payment marks but Caddy does not serve them (PM2 first, or put $S/ui-$LABEL.env.before-marks back); nothing changed"; exit 1; }; fi
OLDA=$(sed -n 1p "$S/old-plans.txt"); OLDU=$(sed -n 2p "$S/old-plans.txt"); OLDR=$(sed -n 3p "$S/old-plans.txt")
[ "$OLDA" = "$(jq -r --arg o "$OLABEL" '.releases[$o].services.api.basePlan.path' "$LOCK")" ] && [ "$OLDU" = "$(jq -r --arg o "$OLABEL" '.releases[$o].services.ui.basePlan.path' "$LOCK")" ] && [ "$OLDR" = "$(jq -r --arg o "$OLABEL" '.releases[$o].services.runner.basePlan.path' "$LOCK")" ] || { echo "SB10_NOT_DONE: old-plans.txt is not the old release's three plans"; exit 1; }
rel native-plan --operation verify --from "$ART/native-plan-publish.json" --publication "$ART/register-published.json" --source-manifest "$ART/candidate-api-source.json" --out "$ART/native-plan-verify.json" || { echo "SB10_NOT_DONE: the release tool refused the verify plan"; exit 1; }
put "$ART/native-plan-verify.json" || { echo "SB10_NOT_DONE: put of the verify plan failed"; exit 1; }
OUT=$(nat "$ART/native-first-verify.json"); echo "nat: $OUT"
[ "$OUT" = "exit 0" ] && [ "$(jq -r .publication.registerVersion "$ART/native-first-verify.json")" = "$V" ] || { echo "SB10_NOT_DONE: the first proof was refused or does not name $V"; exit 1; }
rel launch-plan --service api --slot "$SLOT" --from "$OLDA" --root "$CAPI" --source-manifest "$ART/candidate-api-source.json" --native-attestation "$ART/native-first-verify.json" --publication "$ART/register-published.json" --out "$ART/api-launch.json" || { echo "SB10_NOT_DONE: the API launch plan was refused"; exit 1; }
rel launch-plan --service ui --slot "$SLOT" --from "$OLDU" --root "$CUI" --source-manifest "$ART/candidate-ui-source.json" --ui-build "$ART/candidate-ui-build.json" --native-attestation "$ART/native-first-verify.json" --publication "$ART/register-published.json" --out "$ART/ui-launch.json" || { echo "SB10_NOT_DONE: the website launch plan was refused"; exit 1; }
rel launch-plan --service runner --slot "$SLOT" --from "$OLDR" --root "$CRUN" --source-manifest "$ART/candidate-runner-source.json" --native-attestation "$ART/native-first-verify.json" --publication "$ART/register-published.json" --out "$ART/runner-launch.json" || { echo "SB10_NOT_DONE: the runner launch plan was refused"; exit 1; }
for SVC in api ui runner; do [ "$(jq -r '[.publication.registerVersion, .uiPort, .apiPort, .environment.path] | map(tostring) | join(" ")' "$ART/$SVC-launch.json")" = "$V $UIP $APIP $E/$SVC-$LABEL.env" ] || { echo "SB10_NOT_DONE: the $SVC launch plan is not version $V, slot $SLOT, $SVC-$LABEL.env"; exit 1; }; done
MX=$(jq -r '.. | objects | select(has("mailExecutable")) | .mailExecutable' "$ART/api-launch.json" | head -n 1)
[ "$MX" = "$CAPI/dialectical-engine/deploy/preview-auth-dev/v1/mail-handoff.mjs" ] && [ "$(grep -c "^MAIL_SENDMAIL_PATH=$MX\$" "$E/api-$LABEL.env")" = 1 ] || { echo "SB10_NOT_DONE: the API plan's mail program is not this release's, or api-$LABEL.env names another"; exit 1; }
if grep -q '^changed' "$S/lifecycle-files.txt"; then
  [ ! -e "$S/operator-lifecycle-v1.before" ] && [ ! -e "$NEWOP" ] || { echo "SB10_NOT_DONE: an earlier operator folder swap exists (look first)"; exit 1; }
  install -d -o root -g root -m 0755 "$NEWOP"
  git -C "$ART/source-reference" archive --format=tar "$REV" dialectical-engine/deploy/preview-lifecycle dialectical-engine/deploy/preview-auth-dev dialectical-engine/deploy/preview-release | tar -x -C "$NEWOP" --no-same-owner
  chown -R root:root "$NEWOP"; find "$NEWOP" -type d -exec chmod 0755 {} +; find "$NEWOP" -type f -exec chmod 0644 {} +
  for D in preview-lifecycle preview-auth-dev preview-release; do diff -r "$NEWOP/dialectical-engine/deploy/$D" "$CAPI/dialectical-engine/deploy/$D" >/dev/null || { echo "SB10_NOT_DONE: the new operator folder's $D differs from this release's checked API folder ($NEWOP stays for a look)"; exit 1; }; done
  mv "$OP" "$S/operator-lifecycle-v1.before"
  mv "$NEWOP" "$OP"
  echo "OPERATOR_FOLDER_SWAPPED (the old one is $S/operator-lifecycle-v1.before)"
fi
OLDENTRY=$(jq -cS --arg o "$OLABEL" '.releases[$o]' "$LOCK")
for SVC in api ui runner; do
  PLAN=$ART/$SVC-launch.json
  PIN=$(pre pin --from "$PLAN" 2>&1) || { echo "$PIN"; echo "SB10_NOT_DONE: the pin of $SVC was refused (way back: WB1 is not needed yet; ask)"; exit 1; }
  echo "$PIN"
  [ "$(jq -r '[.event, .label, .slot, .releaseKey, .sourceRevision, .registerVersion] | map(tostring) | join(" ")' <<<"$PIN")" = "PREVIEW_LIFECYCLE_RELEASE_PINNED $LABEL $SLOT $KEY $REV $V" ] || { echo "SB10_NOT_DONE: the $SVC pin is not this release on slot $SLOT with $KEY"; exit 1; }
done
[ "$(jq -cS --arg o "$OLABEL" '.releases[$o]' "$LOCK")" = "$OLDENTRY" ] || { echo "SB10_NOT_DONE: a pin changed the old release's lock entry: ask"; exit 1; }
[ "$(jq -r --arg l "$LABEL" '[.releases[$l].releaseKey, .releases[$l].slot, (.releases[$l].services | keys | join(","))] | map(tostring) | join(" ")' "$LOCK")" = "$KEY $SLOT api,runner,ui" ] || { echo "SB10_NOT_DONE: the lock does not pin this release's three services"; exit 1; }
for SVC in api ui runner; do
  DD=$UD/debateai-preview-$SVC@$LABEL.service.d
  install -d -o root -g root -m 0755 "$DD"
  pre dropin --service "$SVC" --label "$LABEL" > "$DD/zzzzzzzzzz-lifecycle-release.conf.new" || { echo "SB10_NOT_DONE: the $SVC drop-in was refused"; exit 1; }
  chmod 0644 "$DD/zzzzzzzzzz-lifecycle-release.conf.new"; mv "$DD/zzzzzzzzzz-lifecycle-release.conf.new" "$DD/zzzzzzzzzz-lifecycle-release.conf"
  [ "$(grep -c -- "--label $LABEL" "$DD/zzzzzzzzzz-lifecycle-release.conf")" -ge 1 ] || { echo "SB10_NOT_DONE: the $SVC drop-in does not name this release"; exit 1; }
done
systemctl daemon-reload
for SVC in api ui runner; do systemd-analyze verify "$UD/debateai-preview-$SVC@$LABEL.service" > "$S/verify-$SVC.txt" 2>&1 || { cut -c1-300 "$S/verify-$SVC.txt"; echo "SB10_NOT_DONE: systemd-analyze verify found an error in the $SVC instance (above)"; exit 1; }; done
SG=$(lc release-switch.mjs stage --label "$LABEL" 2>&1) || { echo "$SG"; echo "SB10_NOT_DONE: the stage was refused (reason above)"; exit 1; }
echo "$SG"
[ "$(jq -r '[.event, .label, .releaseKey] | map(tostring) | join(" ")' <<<"$SG")" = "PREVIEW_RELEASE_STAGED $LABEL $KEY" ] || { echo "SB10_NOT_DONE: the release table does not name this release STAGED"; exit 1; }
cmp -s "$ART/native-plan-verify.json" "$NP" && cmp -s "$S/native-plan.before.json" "$ONP" || { echo "SB10_NOT_DONE: a native-plan file moved"; exit 1; }
echo SB10_DONE
```

### SB11. The new runner

It starts beside the old runner. Its start line must name the new key, and it re-sends nothing (no work carries its
key yet). The old release's work stays the old runner's (fences).

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# SB11: start the new release's runner by hand. Refuses on any start-up, register, engine, capacity or login refusal line.
V=$(cat "$S/new-register-version"); RU=debateai-preview-runner@$LABEL
case "$(systemctl is-active "$RU" || true)" in inactive|failed) ;; *) echo "SB11_NOT_DONE: the new runner is already running"; exit 1;; esac
ST=$(lc release-check.mjs status 2>&1) || { echo "$ST"; echo "SB11_NOT_DONE: release-check.mjs status refused, or its bad list names a draining runner stopped with open work (run its next command, then this step again)"; exit 1; }
[ "$(jq -r --arg l "$LABEL" '.releases[] | select(.label == $l) | .state' <<<"$ST")" = STAGED ] && [ "$(jq -r --arg o "$OLABEL" '.releases[] | select(.label == $o) | .state' <<<"$ST")" = CURRENT ] || { echo "SB11_NOT_DONE: this release is not STAGED, or the old one is not CURRENT"; exit 1; }
[ "$(grep -c "^REGISTER_VERSION=$V\$" "$E/runner-$LABEL.env")" = 1 ] && [ "$(grep -c "^RELEASE_KEY=$KEY\$" "$E/runner-$LABEL.env")" = 1 ] || { echo "SB11_NOT_DONE: runner-$LABEL.env is not this release's on $V"; exit 1; }
[ "$(gs "$GD" "$PD" | jq -r .state)" = active ] && [ "$(gs "$GAN" "$PAN" | jq -r .state)" = active ] || { echo "SB11_NOT_DONE: a spending gate is not active; the runner is not started"; exit 1; }
T0=$(date +%s)
systemctl start "$RU" || echo "systemctl start of the new runner returned non-zero"
for i in $(seq 1 80); do [ "$(journalctl -u "$RU" --since "@$T0" -o cat --no-pager | grep -cE 'PREVIEW_RUNNER_(STARTED|STARTUP_REFUSED|STOPPED_ON_FAILURE)|PREVIEW_LIFECYCLE_PRESTART_REFUSED' || true)" -gt 0 ] && break; sleep 3; done
STL=$(journalctl -u "$RU" --since "@$T0" -o cat --no-pager | grep '^PREVIEW_RUNNER_STARTED ' | grep "\"releaseKey\":\"$KEY\"" | head -n 1 || true)
[ -n "$STL" ] || { echo "SB11_NOT_DONE: no PREVIEW_RUNNER_STARTED naming $KEY"; exit 1; }
grep -q '"startupDispatched":0[,}]' <<<"$STL" || { echo "SB11_NOT_DONE: the new runner re-sent work at its start (startupDispatched is not 0): ask"; exit 1; }
sleep 20
BADL=$(journalctl -u "$RU" --since "@$T0" -o cat --no-pager | grep -E 'GATE_CAPACITY_UNREAD|UNAUTHENTICATED|STARTUP_REFUSED|PRESTART_REFUSED|STOPPED_ON_FAILURE|_MISMATCH|_UNSEALED|ENGINE_REQUIRES|ENGINE_[A-Z_]*REFUSED|REGISTER_[A-Z_]*REFUSED' || true)
[ -z "$BADL" ] || { echo "$BADL" | cut -c1-300; echo "SB11_NOT_DONE: a refusal, capacity or login line in the new runner's journal (above)"; exit 1; }
[ "$(systemctl is-active "$RU" || true)" = active ] && [ "$(systemctl show -p NRestarts --value "$RU")" = 0 ] || { echo "SB11_NOT_DONE: the new runner is not active with NRestarts 0 after 20 s"; exit 1; }
echo SB11_DONE
```

### SB12. The new API and website, in the spare slot

Both start and stay not-ready: the new website's own `/readyz` (asked directly) answers 503 with
the new key and only `NOT_CURRENT`, and the site keeps answering from the old release.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# SB12: start the new API (its start line naming REV and KEY), then the new website; both stay not-ready until the switch.
[ "$(systemctl is-active "debateai-preview-runner@$LABEL" || true)" = active ] || { echo "SB12_NOT_DONE: the new runner is not active (SB11 first)"; exit 1; }
for SVC in api ui; do case "$(systemctl is-active "debateai-preview-$SVC@$LABEL" || true)" in inactive|failed) ;; *) echo "SB12_NOT_DONE: the new $SVC already runs"; exit 1;; esac; done
[ "$(edgekey)" = "200 $OKEY" ] || { echo "SB12_NOT_DONE: the site does not answer from the old release"; exit 1; }
T0=$(date +%s)
systemctl start "debateai-preview-api@$LABEL" || echo "systemctl start of the new API returned non-zero"
for i in $(seq 1 80); do [ "$(journalctl -u "debateai-preview-api@$LABEL" --since "@$T0" -o cat --no-pager | grep -cE 'PREVIEW_API_STARTED|PREVIEW_API_STARTUP_REFUSED|PREVIEW_LIFECYCLE_PRESTART_REFUSED' || true)" -gt 0 ] && break; [ "$(systemctl is-active "debateai-preview-api@$LABEL" || true)" = failed ] && break; sleep 3; done
[ "$(journalctl -u "debateai-preview-api@$LABEL" --since "@$T0" -o cat --no-pager | grep 'PREVIEW_API_STARTED' | grep "\"sourceRevision\":\"$REV\"" | grep -c "\"releaseKey\":\"$KEY\"" || true)" -ge 1 ] && [ "$(systemctl is-active "debateai-preview-api@$LABEL" || true)" = active ] || { journalctl -u "debateai-preview-api@$LABEL" --since "@$T0" -o cat --no-pager | grep -E 'PRESTART_REFUSED|STARTUP_REFUSED' | cut -c1-300 || true; echo "SB12_NOT_DONE: the new API did not start on REV with $KEY (WB1 takes it away)"; exit 1; }
systemctl start "debateai-preview-ui@$LABEL" || echo "systemctl start of the new website returned non-zero"
RC=000; RB=''; for i in $(seq 1 60); do RZ=$(readyz "$UIP"); RC=${RZ##*$'\n'}; RB=${RZ%$'\n'*}; [ "$RC" = 503 ] && [ "$(jq -c '[.releaseKey, .reasons]' <<<"$RB" 2>/dev/null)" = "[\"$KEY\",[\"NOT_CURRENT\"]]" ] && break; sleep 2; done
echo "new website /readyz on $UIP: $RC $(jq -c '{releaseKey, reasons}' <<<"$RB" 2>/dev/null || echo '(no JSON)')"
[ "$RC" = 503 ] && [ "$(jq -c '[.releaseKey, .reasons]' <<<"$RB" 2>/dev/null)" = "[\"$KEY\",[\"NOT_CURRENT\"]]" ] || { echo "SB12_NOT_DONE: the new website is not up and waiting with only NOT_CURRENT (WB1 takes it away)"; exit 1; }
[ "$(edgekey)" = "200 $OKEY" ] || { echo "SB12_NOT_DONE: the site no longer answers from the old release: ask"; exit 1; }
echo SB12_DONE
```

### SB13. The switch

`release-switch.mjs switch` checks everything first (the new release STAGED with its three units up, its runner's start
line on its key with nothing re-sent, its website waiting, the edge on the old key, both gates active, no maintenance
flag). Then one database write makes the new release current (take traffic from the database clock + 8 s: the old API's
5 s stale read bound, the 2 s take-out time (two failed checks 1 s apart) and 1 s more), the edge must show the new key
three times in a row, one more take-out time passes, and only then the old website and API stop. While the edge does not show the new key yet, the new
website's own `/readyz` is read too: a reason that waiting cannot clear (anything but `BOOTING`, `NOT_CURRENT` or
`BEFORE_TAKE_TRAFFIC_FROM`) switches back at once, `SWITCH_REVERTED` with reason `WEBSITE_NOT_READY` and the website's
reasons, instead of after the whole 30 seconds.
It arms the old release's backstop (switch + 27,000 s, an absolute UTC time) and points the boot target at the new pair.
The old runner is never stopped: it finishes its debates and retires by itself.

**The settings step (side-by-side spec §13).** The same database write passes the settings pointer the tool saw and
activates `--activate <v>` in the same transaction. A new release has passed only its own site version (until a
`settings-version.mjs check` passes another one with it), and from the first T+1 switch on there is always an active
version, so without `--activate` the switch would refuse `SETTINGS_VERSION_NOT_PASSED` (naming what the new release
passed) before anything is written. The script names `ACT`, the new release's own site version (the number in `KEY`):
the upload's own version becomes active with the switch. The first T+1 switch, with nothing ever activated, would
activate it even without the argument (owner answer Q-S2). Set `ACT` to another version only on the owner's word, after
`settings-version.mjs check "$LABEL" <version>` passed it (SB10 must have pinned the new release first). Whenever the
version the switch activates differs from the active one (the upload's own site version too: SB3's `LINEUP` can give it
a new line-up), the switch first runs the live gate check of an activation (both gates must answer; ruling R80).
Before the switch, the script reads the active version again: it must still be the one SB3 planned from
(`$S/active-before`, the proposal's base), else it stops with nothing changed, since activating `ACT` would undo the
activation made meanwhile. It hands that version to the switch as `--expect-active "$AVN"`: an activation landing after
this read still refuses the switch (`SETTINGS_ACTIVE_VERSION_MOVED`) before anything is written. "Changing debate
settings without an upload" has the whole settings flow.

What a visitor sees during the switch is watched by the operator, with the owner's own password, from the Mac. Before
SB13, in a second terminal, the owner puts the site's user and password in a private netrc file with an editor (one
line `machine v3-preview.dezbatere.ro login <user> password <password>`; never on a command line):

```sh
NRC="$HOME/.config/debateai-preview.netrc"; install -d -m 0700 "$(dirname "$NRC")"; [ -e "$NRC" ] || install -m 0600 /dev/null "$NRC"; ${EDITOR:-nano} "$NRC"
```

then starts this loop, which prints nothing while every answer is 200, and stops it with Ctrl-C after SB13:

```sh
NRC="$HOME/.config/debateai-preview.netrc"; echo "watching /login from $(date -u +%H:%M:%S)"; while :; do c=$(curl -s --netrc-file "$NRC" -o /dev/null -m 15 -w '%{http_code}' https://v3-preview.dezbatere.ro/login || true); [ "$c" = 200 ] || echo "$(date -u +%H:%M:%S) $c"; sleep 0.5; done
```

Any line it printed during the switch is an error a visitor saw: tell the owner.

**On an open site** (no site password: MAIN-SITE.md 6b or 8.1b, after PWOFF2) the watcher needs no password and no
netrc file, and nothing is typed: the same loop with the main name and without `--netrc-file`,
`echo "watching /login from $(date -u +%H:%M:%S)"; while :; do c=$(curl -s -o /dev/null -m 15 -w '%{http_code}' https://dezbatere.ro/login || true); [ "$c" = 200 ] || echo "$(date -u +%H:%M:%S) $c"; sleep 0.5; done`.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# SB13: the switch. Exit 0 = done with nothing bad; 2 = done, but a check after the write failed (read bad); 1 = refused.
[ ! -e /etc/debateai-v3-preview/lifecycle/maintenance-pending ] || { echo "SB13_NOT_DONE: infrastructure maintenance is pending (nothing changed)"; exit 1; }
AVN=$(activev) || { echo "SB13_NOT_DONE: settings-version.mjs status refused (nothing changed): ask"; exit 1; }
[ "$AVN" = "$(cat "$S/active-before")" ] && [ "$AVN" = "$(jq -r .baseRegisterVersion "$ART/register-proposal.json")" ] || { echo "SB13_NOT_DONE: settings were activated since SB3 (active $AVN; nothing changed): ask"; exit 1; }
ACT=${KEY%%-*}; ACT=${ACT#r}                              # the settings version the switch activates: this release's own site version
SC=0; SW=$(lc release-switch.mjs switch --to "$LABEL" --from "$OLABEL" --activate "$ACT" --expect-active "$AVN" 2>&1) || SC=$?
echo "$SW"
printf '%s\n' "$SW" > "$S/switch.json"
case "$SC" in
  0) ;;
  2) echo "SB13_NOT_DONE: the switch is done, but a check after it failed: read bad above (BACKSTOP or TARGET: WB4's switch --finish)"; exit 1;;
  *) echo "SB13_NOT_DONE: the switch refused or reverted (reason above): read \"The way back, side by side\""; exit 1;;
esac
[ "$(jq -r '[.event, .toKey, .fromKey, (.bad | length), .edgeFailures] | map(tostring) | join(" ")' <<<"$SW")" = "PREVIEW_RELEASE_SWITCHED $KEY $OKEY 0 0" ] || { echo "SB13_NOT_DONE: the switch line is not this switch with nothing bad"; exit 1; }
echo "backstop for $OLABEL at $(jq -r .backstopAt <<<"$SW")"
ST=$(lc release-check.mjs status 2>&1) || { echo "$ST"; echo "SB13_NOT_DONE: release-check.mjs status refused, or its bad list names a draining runner stopped with open work (run its next command, then this step again)"; exit 1; }
jq -r '.releases[] | "\(.label) \(.state) units \(.units.api)/\(.units.ui)/\(.units.runner) open work \(.openWork)"' <<<"$ST"
[ "$(jq -r --arg l "$LABEL" '.releases[] | select(.label == $l) | .state' <<<"$ST")" = CURRENT ] || { echo "SB13_NOT_DONE: the release table does not name this release current"; exit 1; }
case "$(jq -r --arg o "$OLABEL" '.releases[] | select(.label == $o) | "\(.state) \(.units.api) \(.units.ui)"' <<<"$ST")" in "DRAINING inactive inactive"|"RETIRED inactive inactive") ;; *) echo "SB13_NOT_DONE: the old release is not draining with its pair stopped"; exit 1;; esac
[ "$(edgekey)" = "200 $KEY" ] || { echo "SB13_NOT_DONE: the edge does not answer from this release"; exit 1; }
grep -qxF "Wants=debateai-preview-api@$LABEL.service debateai-preview-ui@$LABEL.service" /etc/systemd/system/debateai-preview.target.d/60-current-release.conf || { echo "SB13_NOT_DONE: the boot target does not name this release's pair"; exit 1; }
echo SB13_DONE
```

Then a team member starts one short test debate on the site, and SB13b checks that it runs on the new release.

### SB13b. The team member's test debate runs on the new release

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# SB13b: read-only. The newest debate is stamped with the new key and its work is claimed or done (only runner@LABEL can).
NEWEST=$(psqlq "SELECT r.release_key||'|'||coalesce((SELECT w.state FROM core.work_item w WHERE w.run_id = r.run_id ORDER BY w.created_at_seq DESC LIMIT 1), 'none') FROM core.run r ORDER BY r.created_at_seq DESC LIMIT 1")
echo "newest debate: $NEWEST"
[ "${NEWEST%%|*}" = "$KEY" ] || { echo "SB13B_NOT_DONE: the newest debate is not stamped $KEY (is it the test debate?): ask"; exit 1; }
case "${NEWEST#*|}" in CLAIMED|DONE) ;; FAILED) echo "SB13B_NOT_DONE: the test debate FAILED: ask"; exit 1;; *) echo "SB13B_NOT_DONE: it is not running yet (${NEWEST#*|}): run SB13b again in a minute"; exit 1;; esac
[ "$(journalctl -u "debateai-preview-runner@$LABEL" _SYSTEMD_INVOCATION_ID="$(systemctl show -p InvocationID --value "debateai-preview-runner@$LABEL")" -o cat --no-pager | grep '^PREVIEW_RUNNER_STARTED ' | grep -c "\"releaseKey\":\"$KEY\"" || true)" -ge 1 ] || { echo "SB13B_NOT_DONE: the new runner's journal does not name $KEY"; exit 1; }
if [ "$(systemctl is-active "debateai-preview-runner@$OLABEL" || true)" = active ]; then
  [ "$(journalctl -u "debateai-preview-runner@$OLABEL" _SYSTEMD_INVOCATION_ID="$(systemctl show -p InvocationID --value "debateai-preview-runner@$OLABEL")" -o cat --no-pager | grep '^PREVIEW_RUNNER_STARTED ' | grep -c "\"releaseKey\":\"$OKEY\"" || true)" -ge 1 ] || { echo "SB13B_NOT_DONE: the old runner's journal does not name $OKEY"; exit 1; }
  echo "the old runner still finishes its debates"
else echo "the old runner has stopped (retired, or check SB14)"; fi
[ "$(gs "$GD" "$PD" | jq -r .state)" = active ] && [ "$(gs "$GAN" "$PAN" | jq -r .state)" = active ] || { echo "SB13B_NOT_DONE: a spending gate is not active"; exit 1; }
echo SB13B_DONE
```

### LOGOCHECK. NETOPIA's logo on the new release (read-only)

Only in an upload whose SB5d ran, right after SB13b (on the drained path too). It changes nothing. It reads the new
website directly on its own port (`$UIP`: no site password, and with no session cookie the home page is the landing
page) and checks that the line from SB5d is in the release's ui file, that the page's content policy lets the logo
load, and, while billing is on (the home page links `/pricing` only then), that the home page shows NETOPIA's two
pictures exactly once each (the light theme's `np-black-0.svg` and the dark theme's `np-white-0.svg`, the same shop id)
and none of the old mark files. With billing off it says so and does not stop: the logo shows by itself once billing is
on. Last, it asks NETOPIA's server for both pictures and prints the headers that matter of each answer: each must be a
200 with an SVG, with no cookie and no redirect (the Privacy Policy and the Cookie Policy assume neither). Re-run it now
and then: NETOPIA can change the pictures at any time.

Then look by eye, with the site password, in a private window: the home page's footer in the light and the dark theme
(blue wordmarks on a white chip in the light theme, white wordmarks with no chip in the dark theme; a click opens
netopia-payments.com in a new tab), a legal page, a phone width, and the
checkout's card step (sign in, pick a plan, look at the logo under the button, and do not press the button).

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# LOGOCHECK: read-only. NETOPIA's logo on the new release: the ui file's line, the page's policy, the home page, NETOPIA's answer.
ID='<the shop id you gave SB5d>'
LOGO="https://mny.ro/np-black-0.svg?id=$ID"
DARK=${LOGO/np-black-0/np-white-0}
printf '%s\n' "$ID" | grep -qxE '[0-9]{1,12}' || { echo "LOGOCHECK_NOT_DONE: ID is not 1 to 12 digits"; exit 1; }
grep -qxF "NETOPIA_LOGO_ID=$ID" "$E/ui-$LABEL.env" || { echo "LOGOCHECK_NOT_DONE: ui-$LABEL.env does not hold the line NETOPIA_LOGO_ID=$ID (SB5d)"; exit 1; }
P=$(curl -s -m 15 -o /dev/null -D - "http://127.0.0.1:$UIP/" | tr -d '\r' | grep -i '^content-security-policy:' || true)
grep -qF "img-src 'self' data: https://mny.ro;" <<<"$P" || { echo "LOGOCHECK_NOT_DONE: the home page's policy does not let the logo load: ask"; exit 1; }
H=$(curl -s -m 15 "http://127.0.0.1:$UIP/" || true)
if grep -qF 'href="/pricing"' <<<"$H"; then
  [ "$(grep -oF "src=\"$LOGO\"" <<<"$H" | grep -c .)" = 1 ] && [ "$(grep -oF "src=\"$DARK\"" <<<"$H" | grep -c .)" = 1 ] || { echo "LOGOCHECK_NOT_DONE: billing is on but the home page does not show the logo exactly once in each theme's picture: ask"; exit 1; }
  ! grep -qF 'src="/payment-marks/' <<<"$H" || { echo "LOGOCHECK_NOT_DONE: the home page still draws the old mark files: ask"; exit 1; }
  echo "home page: billing on, NETOPIA's logo once for the light theme and once for the dark"
else
  echo "home page: billing is off, so no logo (it shows by itself once billing is on)"
fi
for A in "$LOGO" "$DARK"; do
  echo "NETOPIA's answer for $A:"
  R=$(curl -sI -m 15 "$A" | tr -d '\r' | tr 'A-Z' 'a-z' || true)
  grep -E '^(http/|content-type:|content-length:|cache-control:|set-cookie:|location:)' <<<"$R" || true
  grep -qE '^http/[0-9.]+ 200' <<<"$R" && grep -qx 'content-type: image/svg+xml' <<<"$R" || { echo "LOGOCHECK_NOT_DONE: NETOPIA's server did not answer 200 with an SVG for $A: ask"; exit 1; }
  ! grep -qE '^(set-cookie|location):' <<<"$R" || { echo "LOGOCHECK_NOT_DONE: NETOPIA's server set a cookie or redirected for $A (the Privacy Policy and the Cookie Policy assume neither): ask"; exit 1; }
done
echo LOGOCHECK_DONE
```

### SB13c. The N-1 baseline names the live release (on the Mac)

After SB13b the live release is `REV` (`LABEL`, in the names file). The N-1 compatibility job
(`.github/workflows/n1-compatibility.yml`) runs the database suites of the commit `tests/n1-baseline.json` names against
every later schema, so that file must name `REV` before the next upload: the next upload's SB4 (`N1_BASELINE`) refuses
until a `REV` that contains this change. On the Mac, in the repository checkout, with the owner's yes for the PR (the
standing order: latest dev first, push, PR to dev, fix CI, merge), fill in the three values and run:

```sh
NN=rNN; REV='<the 40-character commit of the release that is now live>'; LABEL='<its label, from the names file>'
git fetch origin dev && git switch -c "chore/n1-baseline-$NN" origin/dev
jq --arg c "$REV" --arg r "$LABEL" '.commit = $c | .reason = $r | .knownRed = []' dialectical-engine/tests/n1-baseline.json > "$TMPDIR/n1-baseline.json" && mv "$TMPDIR/n1-baseline.json" dialectical-engine/tests/n1-baseline.json
[ "$(node dialectical-engine/tools/n1-baseline.mjs commit)" = "$REV" ] && git diff --stat && git add dialectical-engine/tests/n1-baseline.json && git commit -m "chore(n1): the N-1 baseline names $LABEL ($NN)"
git push -u origin "chore/n1-baseline-$NN" && gh pr create --base dev --title "chore(n1): the N-1 baseline names $LABEL" --body "tests/n1-baseline.json names $REV, the release live on the test site, so the N-1 compatibility job checks that commit's database suites on every later schema."
```

The diff must change exactly the two lines `commit` and `reason`, and empty `knownRed` (the previous release's own stale
tests; `setAside` stays). Once CI is green, merge it (the job itself runs on this PR: it checks `REV`'s suites against
dev's schema). The job, `old-code-on-new-schema`, is not a required check, so read it yourself before merging. If it
names a `setAside` entry as STALE (a test set aside for tables that `REV` now holds itself), delete that entry in
this PR. If it is red only on a test of `REV` that is red on `REV`'s own schema too (run that file at `REV`
without `DEBATEAI_TEST_SCHEMA_FROM` to tell), fix the test on dev in this PR and add its full name to `knownRed` with
the reason; a test that tests the migration chain itself goes to `setAside` instead (tools/n1-baseline.mjs). Never list
a failure that only the schema migrated ahead causes: that is the incompatibility the job exists to catch.

### SB14. Later: the old release retired, and its receipt

The old runner retires by itself once its pair is stopped, none of its work is READY or CLAIMED and no debate task or
model call runs (exit 0, no email). At the latest, 7.5 hours after the switch the backstop asks it to retire, and 25 minutes after that
root stops it and emails the owner. Run SB14 now and then; it writes the receipt once the release is RETIRED.

The backstop never cuts a model call. It stops new claims and calls, waits up to 20 minutes for the calls in flight, and
sets the debates still open aside (no quota use). If a model call still runs after that, the runner prints
`RUNNER_BACKSTOP_CALL_IN_FLIGHT` (with `calls`, how many) and does not retire by itself: ending its process would cut
the call and halt the spending gate both releases share. Root's forced stop ends it 25 minutes after the backstop's
request, re-opens a gate the stop halted, and emails the owner. Nothing to do by hand.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# SB14: read the release table; once the old release is RETIRED, write its retirement receipt (a new root-only file).
ST=$(lc release-check.mjs status 2>&1) || { echo "$ST"; echo "SB14_NOT_DONE: release-check.mjs status refused, or its bad list names a draining runner stopped with open work (run its next command, then this step again)"; exit 1; }
jq -r '.releases[] | "\(.label) \(.state) retire requested \(.retireRequested) runner \(.units.runner) open work \(.openWork)"' <<<"$ST"
OS=$(jq -r --arg o "$OLABEL" '.releases[] | select(.label == $o) | .state' <<<"$ST")
[ "$OS" = RETIRED ] || { echo "SB14_NOT_DONE: $OLABEL is still $OS: run SB14 again later"; exit 1; }
[ ! -e "$S/retirement-receipt.json" ] || { echo "SB14_NOT_DONE: the receipt exists already"; exit 1; }
RCP=$(lc release-check.mjs receipt --label "$OLABEL" --out "$S/retirement-receipt.json" 2>&1) || { echo "$RCP"; echo "SB14_NOT_DONE: no receipt (reason above): ask"; exit 1; }
echo "$RCP"
jq -c '{label, retiredReason, evidence: .runner.evidence, alertRunsSinceSwitch}' "$S/retirement-receipt.json"
echo SB14_DONE
```

A refusal names what is missing: `RECEIPT_RUNNER_NOT_CLEAN` (the runner did not end cleanly), `RECEIPT_RETIRED_LINES_MISSING`
(no retirement lines), `RECEIPT_ALERT_SENT` (a failure email for that runner since the switch). `retiredReason` is
`RUNNER_RETIRED` for a runner that retired by itself.

### SB14b. After a reboot or a runner crash during a drain

**In plain words.** No runner starts by itself: a runner instance has no `[Install]` section, and the boot target starts
only the current release's website and API. So after a server restart (or when a runner crashed) during a drain, the
draining release's runner is down: its claimed work is never handed out again, its backstop finds no runner to ask, and
25 minutes later root only emails "stranded". The current release's runner is down too after a restart, so new debates
wait. `release-check.mjs status` says so: its `bad` list names each draining release whose runner is stopped while it
still has open work, with the command that starts it (`next`), and it exits 2; the stranded email names the same command.

SB14b, with the latest upload's names file (the current release is `LABEL`, the draining one `OLABEL`): both spending
gates must be active (a gate a crash left halted is re-opened first, its README's "Re-open after a halt", with the
owner's yes), then the draining release's runner starts, then the current one's. The draining runner starts in
database-ahead mode when the database is newer (its prestart, from its lock pin), finishes or sets aside its own debates
(with no quota use) and retires by itself, as it would have without the restart. A release that is neither current nor
draining is left as it is. Nothing is stopped.

When the restart comes after the backstop's time (7.5 hours after the switch), the request to retire already stands: the
draining runner prints `RETIRE_REQUEST_STANDING` (with `openWork`) as it starts, claims nothing, sets its open debates
aside at its first check about a minute later (no quota use) and retires. A draining runner whose journal says
`RUNNER_BACKSTOP_CALL_IN_FLIGHT` did not crash: the backstop set its debates aside while a model call was still running,
so it waits on purpose (see SB14). Root's forced stop ends it 25 minutes after the backstop's request; SB14b leaves it
running ("already running").

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# SB14B: after a reboot or a runner crash during a drain. Both gates active, then the draining release's runner, then the current one's.
SX=0; ST=$(lc release-check.mjs status 2>&1) || SX=$?
[ "$SX" = 0 ] || [ "$SX" = 2 ] || { echo "$ST"; echo "SB14B_NOT_DONE: release-check.mjs status refused"; exit 1; }
jq -r '.releases[] | "\(.label) \(.state) runner \(.units.runner) open work \(.openWork)"' <<<"$ST"
jq -r '.bad[] | "BAD \(.code) \(.label): \(.next)"' <<<"$ST"
[ "$(jq -r --arg l "$LABEL" '.releases[] | select(.label == $l) | .state' <<<"$ST")" = CURRENT ] || { echo "SB14B_NOT_DONE: $LABEL is not the current release (use the latest upload's names file): ask"; exit 1; }
[ "$(gs "$GD" "$PD" | jq -r .state)" = active ] && [ "$(gs "$GAN" "$PAN" | jq -r .state)" = active ] || { echo "SB14B_NOT_DONE: a spending gate is not active (re-open it first, with the owner's yes); no runner was started"; exit 1; }
for RL in "$OLABEL" "$LABEL"; do
  RU=debateai-preview-runner@$RL
  RS=$(jq -r --arg r "$RL" '.releases[] | select(.label == $r) | .state' <<<"$ST")
  case "$RS" in CURRENT|DRAINING) ;; *) echo "$RL is ${RS:-not pinned}: its runner is left as it is"; continue;; esac
  case "$(systemctl is-active "$RU" || true)" in inactive|failed) ;; *) echo "$RU is already running"; continue;; esac
  T0=$(date +%s)
  systemctl start "$RU" || echo "systemctl start $RU returned non-zero"
  for i in $(seq 1 80); do [ "$(journalctl -u "$RU" --since "@$T0" -o cat --no-pager | grep -cE 'PREVIEW_RUNNER_(STARTED|STARTUP_REFUSED|STOPPED_ON_FAILURE|RETIRED)|PREVIEW_LIFECYCLE_PRESTART_REFUSED' || true)" -gt 0 ] && break; sleep 3; done
  BADL=$(journalctl -u "$RU" --since "@$T0" -o cat --no-pager | grep -E 'GATE_CAPACITY_UNREAD|UNAUTHENTICATED|STARTUP_REFUSED|PRESTART_REFUSED|STOPPED_ON_FAILURE' || true)
  [ -z "$BADL" ] || { echo "$BADL" | cut -c1-300; echo "SB14B_NOT_DONE: $RU refused to start (above): ask"; exit 1; }
  echo "$RU: $(journalctl -u "$RU" --since "@$T0" -o cat --no-pager | grep -oE '^PREVIEW_RUNNER_(STARTED|RETIRED)' | tr '\n' ' ')"
done
SX=0; ST=$(lc release-check.mjs status 2>&1) || SX=$?
[ "$SX" = 0 ] || { echo "$ST"; echo "SB14B_NOT_DONE: release-check.mjs status still names a stopped draining runner, or refused (above): ask"; exit 1; }
echo SB14B_DONE
```

A draining runner with nothing left to do prints `PREVIEW_RUNNER_RETIRED` at once and stops (its stop recorder writes
RETIRED); one with open work prints `PREVIEW_RUNNER_STARTED` and keeps running until it retires. Then SB14 as usual.

### SB15. Later, on the owner's yes: the archive

`release-archive.mjs archive` moves a RETIRED release's folders, `/etc` files and unit drop-ins into two root-only
archive folders (one rename each, never a copy, never a delete) and unpins it. Archive the release **before** the old
one: keep `OLABEL` itself until the next release is live, because it is the way back (WB2). After the first upload
following T there is none in the lock yet (R19 was never in lock v2; its folders stay until the owner decides).

Never archive the release whose folder the Turnstile relay's unit runs its program from, or has as its working
folder: the relay would not start again. Before the yes for SB15, read the program path and the working folder the
unit names (`systemctl show -p ExecStart --value debateai-preview-turnstile` and
`systemctl show -p WorkingDirectory --value debateai-preview-turnstile`, each resolved with `readlink -f`) and compare
them with `PREV`'s folders (every folder under `/opt/debateai-v3-preview/releases/` whose name holds `PREV`); when
either lies inside one of them, ask. SB4's room check leaves both out when it names a release. Moving the relay out of
the release folders is a reviewed step of its own, on another day. SB15 itself refuses a
release whose artifacts folder holds the pnpm store the next upload's SB1 starts from: that is the case when the
latest upload made no store of its own (A3) and installed from `PREV`'s.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# SB15: archive a retired release (owner's yes). Nothing is deleted.
PREV='<the label SB4 named, or else the release that was current before OLABEL>'
printf '%s\n' "$PREV" | grep -qxE '[a-z0-9][a-z0-9-]{0,62}[a-z0-9]' && [ "$PREV" != "$OLABEL" ] && [ "$PREV" != "$LABEL" ] || { echo "SB15_NOT_DONE: PREV is not filled in, or is the old or the new release"; exit 1; }
ST=$(lc release-check.mjs status 2>&1) || { echo "$ST"; echo "SB15_NOT_DONE: release-check.mjs status refused, or its bad list names a draining runner stopped with open work (run its next command, then this step again)"; exit 1; }
[ "$(jq -r --arg p "$PREV" '.releases[] | select(.label == $p) | .state' <<<"$ST")" = RETIRED ] || { echo "SB15_NOT_DONE: $PREV is not a RETIRED release of the lock"; exit 1; }
[ -d "$STORE/v11" ] || case "$OSTORE" in "/opt/debateai-v3-preview/artifacts/auth-dev-$PREV/"*) echo "SB15_NOT_DONE: $LABEL has no pnpm store of its own and installed from the one in $PREV's folder ($OSTORE), which the next upload's SB1 starts from: $PREV stays (nothing changed): ask"; exit 1;; esac
AR=$(lc release-archive.mjs archive --label "$PREV" 2>&1) || { echo "$AR"; echo "SB15_NOT_DONE: the archive refused (DAEMON_RELOAD_FAILED: the label is already unpinned; run systemctl daemon-reload by hand)"; exit 1; }
echo "$AR"
[ "$(jq -r '[.event, .label] | map(tostring) | join(" ")' <<<"$AR")" = "PREVIEW_RELEASE_ARCHIVED $PREV" ] && [ "$(jq -r --arg p "$PREV" '.releases | has($p)' "$LOCK")" = false ] || { echo "SB15_NOT_DONE: $PREV is not archived and unpinned"; exit 1; }
echo SB15_DONE
```

To undo an archive, move its folders back from the two paths the line names (`to`, `configTo`) and pin its three plans
again.

SB15 frees no room: the archive keeps every release it moved there (about 4.5 GB each) until CLEAR1 deletes it for
good, one at a time, on the owner's yes (SB15b, next).

### SB15b. When the disk is short: old folders deleted for good (CLEARLOOK, CLEAR1)

**Why.** Nothing else in these guides deletes a release. SB15 moves one into
`/opt/debateai-v3-preview/archive/<label>-<UTC time>` at every upload, and a staging given up before it was pinned (an
upload left before SB10, or before DR5 on the drained path) stays where A2 made it: six folders under
`/opt/debateai-v3-preview/releases` (`auth-dev-candidate-<label>-api`, `-runner` and `-ui`, and the same three with
`fallback`) and `/opt/debateai-v3-preview/artifacts/auth-dev-<label>`. The release check wants 15 GB free on `/` when SB4
runs (`DISK`), after the staging, and a staging takes about 4 GB. So before SB1 the disk needs about 19 GB free. When it
has less, these two steps make room.

- **CLEARLOOK** only reads. It lists every entry under the archive, and every label under `releases` and `artifacts`
  that the release lock does not pin, one line each: what deleting it would free, everything that may still need it,
  and a last word, `may be cleared` or `KEEP: <reasons>`. Its first line says how much is free and what the release
  check needs. It takes a few minutes: it reads every file of those folders, every running process and every link on
  the root disk.
- **CLEAR1** deletes ONE name that CLEARLOOK printed: one archive folder, or the seven folders of one unused label.
  NOTHING of it is kept, and it cannot be undone. One name per run, on purpose: each deletion is its own decision, with
  the owner's yes for that name.

**What CLEARLOOK reads for each name** (CLEAR1 reads the same again, for its one name, right before it deletes):
- what deleting it frees, in MB. A file that has another name (a hard link) outside the folders stays, so it is not
  counted: two releases that installed from one pnpm store share their files, and each frees less alone than both
  together;
- whether the release lock pins it, and whether it is the current release or the one before it (the way back);
- what the release table holds for its commit: `unknown`, or the states found. Only `RETIRED`, or `unknown`, may go;
- how many systemd unit files, drop-ins and enabled instances name it (in their text or their name), and how many
  units that are not inactive carry it in their name;
- how many paths of running processes lie in it: a program, a working folder, an argument, an open file or a mapped
  file;
- how many symbolic links outside it, on the root disk or under `/run`, point into it. A pnpm store's record of the
  projects it installed (`<store>/v11/projects/<id>`) is counted apart and keeps nothing: nothing runs from it, and a
  record that points nowhere is harmless;
- whether the Turnstile relay runs from it: its program or its working folder, read as SB4 reads them. The relay runs
  from `releases/auth-dev-candidate-4d98f597a-fiveai-v1-api`, so the label `4d98f597a-fiveai-v1` stays: without it
  sign-up stops. Moving the relay out of the release folders is a reviewed step of its own. An unread relay keeps
  every name;
- whether its numbers record (`site-inputs.json`, SB3) names a change of numbers. The first half of the way back from
  published numbers, SB3c, reads the plan that record names, so the folder that holds it stays; the line names that
  upload's label;
- whether the newest upload's lock copy (`$S/release-lock.before.json`, the lock rbD-B puts back) pins it, and whether
  it is the newest upload's own release while that is not the current one (that upload may still be under way). These
  two keep it only until the owner declares the newest upload over: no way back will be taken any more. CLEAR1 then
  takes `OVER='yes'`;
- whether it holds the pnpm store the next staging starts from (SB1: the store this names file names, and the one the
  current release's own upload names);
- that its folders are real folders, with no link on the way to them, nothing of another file system inside, and no
  mount point on them or inside them (read from the mount table: `rm` tells another disk only by its device number, and
  a bind mount from the same disk has the same one, so `rm` would go through it and delete what it shows); for a label,
  exactly its seven folders, and no other entry under `releases` or `artifacts` naming it.

Both steps read the newest upload's names file (fill in its `rNN`), and stop when another upload's archive folder is
newer. CLEARLOOK runs at any time. CLEAR1 runs with the owner's yes for its one name, and refuses, with nothing
deleted, while an upload is under way as the other steps tell it: a release staged or draining, the maintenance flag,
or a detached step still running. Before SB10 (or DR5 on the drained path) none of these shows, so CLEAR1 also runs
in an upload's preparation, or when SB4 stops on `DISK`: that upload's own release, and every release its lock copy
pins, stay until the owner declares that upload over (`OVER='yes'`), so `OVER` stays empty while an upload is being
prepared. Run both steps the ordinary way, not detached: a detached CLEAR1 sees its own unit as a detached step still
running, and refuses.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# CLEARLOOK: every archive folder, and every label under releases and artifacts that the release lock does not pin, with what deleting it would free and what may still need it, then may be cleared or KEEP. Read-only: nothing is moved or deleted.
OVER=''                                                   # the look never takes an upload as declared over, whatever the shell that runs it holds: only CLEAR1's own OVER line does
# The clear-out's facts (the same lines in CLEARLOOK and CLEAR1). A name is held to one strict pattern before any path is made from it, and CLEAR1 reads every fact again, for its one name, right before it deletes.
export LC_ALL=C; shopt -s nullglob dotglob
O=/opt/debateai-v3-preview; PA=/root/preview-archive; MF=/etc/debateai-v3-preview/lifecycle/maintenance-pending; PROC=/proc; UD='/etc/systemd/system /run/systemd/system /run/systemd/transient /usr/lib/systemd/system'; WALK='/ /run'; MI=/proc/self/mountinfo
# An archive folder's name is a release label, a dash and the UTC second SB15 archived it; a label is what SB1 makes. Both are lower-case letters, digits and dashes only.
LRE='^[a-z0-9][a-z0-9-]{0,70}[a-z0-9]$'; ARE='^[a-z0-9][a-z0-9-]{0,70}[a-z0-9]-[0-9]{8}T[0-9]{6}Z$'; SRE='^[0-9]+ [0-9]+$'
# The folders a name stands for, one per line: the archive folder, or a label's six release folders and its artifacts folder. Nothing for any other name.
cpaths() { local K V; case "$1" in ''|*[!a-zA-Z0-9-]*) return 0;; esac; if [[ $1 =~ $ARE ]]; then printf '%s\n' "$O/archive/$1"; elif [[ $1 =~ $LRE ]]; then for K in candidate fallback; do for V in api runner ui; do printf '%s\n' "$O/releases/auth-dev-$K-$1-$V"; done; done; printf '%s\n' "$O/artifacts/auth-dev-$1"; fi; }
# Whether a path is one of a name's folders, or lies in one.
cin() { local P; while IFS= read -r P; do if [ -n "$P" ]; then case "$1" in "$P"|"$P"/*) return 0;; esac; fi; done <<<"$(cpaths "$2")"; return 1; }
# Whether a link's target has one of a name's folders as a part of its path: any way into a folder, relative or not, names it.
cpoints() { local P; while IFS= read -r P; do if [ -n "$P" ]; then case "/$1/" in *"/${P##*/}/"*) return 0;; esac; fi; done <<<"$(cpaths "$2")"; return 1; }
# How many lines on stdin name a path in one of a name's folders, anywhere in the line (an argument may carry it after an = sign).
ccount() { awk -v l="$(cpaths "$1" | tr '\n' ' ')" 'BEGIN { n = split(l, p, " ") } { for (i = 1; i <= n; i++) if (index($0, p[i] "/") || substr($0, length($0) - length(p[i]) + 1) == p[i]) { c++; break } } END { print c + 0 }'; }
# What deleting the folders frees, in MB, then how many entries in them lie on another file system. A file with another name (a hard link) outside the folders stays, so it is not counted; no link is followed.
csize() { "$N" -e 'const fs = require("fs"); let dev = null, blocks = 0n, other = 0; const shared = new Map(), todo = []; for (const p of process.argv.slice(1)) { const s = fs.lstatSync(p, { bigint: true }); if (dev === null) dev = s.dev; todo.push([p, s]); } while (todo.length > 0) { const [p, s] = todo.pop(); if (s.dev !== dev) { other++; continue; } if (!s.isDirectory() && s.nlink > 1n) { const e = shared.get(s.ino); if (e) e.seen++; else shared.set(s.ino, { seen: 1n, all: s.nlink, blocks: s.blocks }); } else blocks += s.blocks; if (s.isDirectory()) for (const n of fs.readdirSync(p)) { const c = p + "/" + n; todo.push([c, fs.lstatSync(c, { bigint: true })]); } } for (const e of shared.values()) if (e.seen === e.all) blocks += e.blocks; console.log(String((blocks * 512n + 524288n) / 1048576n) + " " + other);' "$@"; }
# Every path the running processes use: program, working folder, arguments, open files and mapped files. Each link is read by its own readlink: given several paths, this server's readlink stops at the first it cannot read (a file closed meanwhile, a program that is gone) and says nothing of the rest, where GNU's reads on.
ppaths() { local p l; for p in "$PROC"/[0-9]*; do if [ -d "$p" ]; then for l in "$p/exe" "$p/cwd" "$p"/fd/*; do readlink "$l" 2>/dev/null || true; done; tr '\0' '\n' 2>/dev/null < "$p/cmdline" || true; awk '$6 ~ /^\// { print $6 }' "$p/maps" 2>/dev/null || true; fi; done; }
# The symbolic links on the root disk and under /run whose target names one of the names given, in one search: the link, a tab, its target.
clinks() { local n m=$#; [ "$m" -gt 0 ] || return 0; for n in "$@"; do set -- "$@" -o -lname "*$n*"; done; shift "$m"; shift; { find $WALK -xdev -type l \( "$@" \) -print 2>/dev/null || true; } | while IFS= read -r n; do printf '%s\t%s\n' "$n" "$(readlink "$n" 2>/dev/null || true)"; done; }
# How many unit files, drop-ins and enabled-instance links name it, in their text or their name, and how many units that are not inactive carry it in their name.
cunits() { local n=0 U; for U in $UD; do if [ -d "$U" ]; then n=$(( n + $( { grep -rlF -e "$1" "$U" 2>/dev/null || true; } | wc -l) + $( { find "$U" -name "*$1*" 2>/dev/null || true; } | wc -l) )); fi; done; n=$(( n + $( { systemctl list-units --all --plain --no-legend 2>/dev/null || true; } | awk -v x="$1" '$3 != "inactive" && index($1, x) { c++ } END { print c + 0 }') )); echo "$n"; }
# The facts every name is judged on, read once: this names file is the newest upload's; the current release and the one before it; the lock, and the newest upload's lock copy; the release table; the pnpm stores a staging starts from; the Turnstile relay's folders; the running processes' paths.
cfacts() {
  local F X
  for F in "$PA"/r*-S.txt; do X=$(head -n 1 "$F" 2>/dev/null || true); if [ "${X##*-}" \> "${S##*-}" ]; then echo "$1_NOT_DONE: ${F##*/} names a newer upload's archive folder: fill in that upload's rNN; nothing changed"; exit 1; fi; done
  CUR=$(jq -r '[.releases[] | select(.state == "CURRENT") | .label] | if length == 1 then .[0] else "" end' <<<"$ST")
  [ -n "$CUR" ] || { echo "$1_NOT_DONE: the release table names no one current release: ask; nothing changed"; exit 1; }
  PIN=$(jq -r '.releases | keys[]' "$LOCK") || { echo "$1_NOT_DONE: the release lock is unread: ask; nothing changed"; exit 1; }
  LCOPY=$(jq -r '.releases | keys[]' "$S/release-lock.before.json") || { echo "$1_NOT_DONE: the newest upload's lock copy ($S/release-lock.before.json) is unread: ask; nothing changed"; exit 1; }
  # The release before the current one: this upload's old release while its own release is the current one; and, by commit, the release that took the traffic last before the current one.
  BEFL=''; if [ "$LABEL" = "$CUR" ]; then BEFL=$OLABEL; fi
  RT=$(psqlq "SELECT release_key||' '||coalesce(state, 'none')||' '||coalesce(to_char(take_traffic_from AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISS'), '-') FROM core.release_state_v ORDER BY 1" 2>/dev/null) || RT=unread
  CURC=$(awk '$2 == "CURRENT" { print substr($1, index($1, "-") + 1, 9) }' <<<"$RT"); BEFC=$(awk '$2 != "CURRENT" && $3 != "-" { print $3, substr($1, index($1, "-") + 1, 9) }' <<<"$RT" | sort | tail -n 1 | cut -d ' ' -f 2)
  # The pnpm stores the next staging starts from (SB1): the one this names file names, and the one the current release's own upload names.
  STORES=$OSTORE; for F in "$PA"/r*-names.sh; do if grep -qx "LABEL=$CUR" "$F" 2>/dev/null; then STORES="$STORES"$'\n'"$(sed -n 's/^OSTORE=//p' "$F")"; fi; done
  # The Turnstile relay's program and working folder, read as SB4 reads them. An empty path is never resolved: this server's readlink answers the folder it runs in for one, which would read as a relay that runs elsewhere.
  RP=$(systemctl show -p ExecStart --value debateai-preview-turnstile | tr ' ;' '\n\n' | grep -m1 'siteverify-relay\.mjs' | sed -e 's/^argv\[\]=//' -e 's/^path=//' || true); RR=''; if [ -n "$RP" ]; then RR=$(readlink -f "$RP" 2>/dev/null || true); fi
  RW=$(systemctl show -p WorkingDirectory --value debateai-preview-turnstile || true); RW=${RW#!}; if [ -n "$RW" ]; then RW=$(readlink -f "$RW" 2>/dev/null || true); fi
  PP=$(ppaths | sort -u)
}
# One name judged, on one line: its facts, then "may be cleared" or "KEEP: <reasons>". CV says which (ok or keep), and CZ what it frees in MB. The newest upload's lock copy, and its own release while not current, keep a name only until the owner declares that upload over (OVER=yes).
cjudge() {
  local NM=$1 LB CM P X K='' W='' NF=0 NE=0 SZ=unread OT=0 RS U PR=0 LI=0 LR=0 RY=no CH=no LC=no PN=no KIND='archive folder'
  LB=$NM; if [[ $NM =~ $ARE ]]; then LB=${NM%-*}; else KIND='unused label'; fi
  CM=''; if [[ $LB =~ ^[0-9a-f]{9}- ]]; then CM=${LB:0:9}; fi
  # The folders: real folders, with no link on the way; an archive folder directly under the archive, a label exactly its seven (or what a cut-off CLEAR1 left of them, once its record says it started).
  set --
  while IFS= read -r P; do if [ -n "$P" ]; then NF=$((NF + 1)); if [ -d "$P" ] && [ ! -L "$P" ] && [ "$(cd -P -- "$P" 2>/dev/null && pwd -P)" = "$P" ]; then NE=$((NE + 1)); set -- "$@" "$P"; elif [ -e "$P" ] || [ -L "$P" ]; then K="$K; ${P#"$O"/} is a link, or no real folder"; fi; fi; done <<<"$(cpaths "$NM")"
  if [ "$NF" = 1 ]; then
    [ "$NE" = 1 ] || K="$K; no real folder directly under the archive"
  elif [ "$NF" = 7 ]; then
    if [ "$NE" != 7 ] && ! awk -v n="$NM" '$2 == n && $3 == "started:" { f = 1 } END { exit !f }' "$PA/clear-out.log" 2>/dev/null; then K="$K; $NE of its 7 folders are there"; fi
    [ "$NE" -gt 0 ] || K="$K; none of its folders is there"
    X=''; for P in "$O"/releases/*"$LB"* "$O"/artifacts/*"$LB"*; do if ! cin "$P" "$NM"; then X="$X ${P#"$O"/}"; fi; done
    [ -z "$X" ] || K="$K; other entries name it:$X"
  else
    K="$K; not a name CLEAR1 takes"
  fi
  if [ "$NE" -gt 0 ]; then X=$(csize "$@" 2>/dev/null || true); if [[ $X =~ $SRE ]]; then SZ=${X% *}; OT=${X#* }; fi; else SZ=0; fi
  [ "$SZ" != unread ] || K="$K; what it frees is unread"
  [ "$OT" = 0 ] || K="$K; $OT entries in it lie on another file system"
  # Mount points on one of its folders or inside one, from the mount table. rm and the count above tell another disk only by its device number, and a bind mount from the same disk has the same one: rm would go through it and delete what it shows, which lives elsewhere.
  X=unread; if [ -r "$MI" ]; then X=$(awk -v l="$(cpaths "$NM" | tr '\n' ' ')" 'BEGIN { n = split(l, p, " ") } { for (i = 1; i <= n; i++) if ($5 == p[i] || index($5, p[i] "/") == 1) { c++; break } } END { print c + 0 }' "$MI" 2>/dev/null || echo unread); fi
  case "$X" in 0) ;; [1-9]*) K="$K; $X mount points on it or in it (the deletion would go through them)";; *) K="$K; the mount table is unread";; esac
  if grep -qxF -e "$LB" <<<"$PIN"; then PN=yes; K="$K; pinned in the release lock"; fi
  if [ "$LB" = "$CUR" ] || { [ -n "$CM" ] && [ "$CM" = "$CURC" ]; }; then K="$K; the current release"; fi
  if [ "$LB" = "$BEFL" ] || { [ -n "$CM" ] && [ "$CM" = "$BEFC" ]; }; then K="$K; the release before the current one (the way back)"; fi
  if [ "$RT" = unread ]; then RS=unread; K="$K; the release table is unread"
  elif [ -z "$CM" ]; then RS=unread; K="$K; its label names no commit, so the release table cannot be read for it"
  else
    RS=$(awk -v c="$CM" 'substr($1, index($1, "-") + 1, 9) == c { print $2 }' <<<"$RT" | sort -u | tr '\n' ' '); RS=${RS% }; RS=${RS:-unknown}
    case " $RS " in *" STAGED "*|*" CURRENT "*|*" DRAINING "*|*" none "*) K="$K; the release table holds its commit as $RS";; esac
  fi
  U=$(cunits "$LB"); if [ "$NM" != "$LB" ]; then U=$(( U + $(cunits "$NM") )); fi
  [ "$U" = 0 ] || K="$K; systemd names it ($U unit files, drop-ins, enabled instances or units not inactive)"
  if [ "$NE" -gt 0 ]; then PR=$(ccount "$NM" <<<"$PP"); fi
  [ "$PR" = 0 ] || K="$K; running processes use it ($PR paths)"
  while IFS=$'\t' read -r P X; do if [ -n "$P" ] && ! cin "$P" "$NM" && cpoints "$X" "$NM"; then case "$P" in */pnpm-store/v[0-9]*/projects/*) LR=$((LR + 1));; *) LI=$((LI + 1));; esac; fi; done <<<"$LK"
  [ "$LI" = 0 ] || K="$K; $LI links outside it point into it"
  if [ -z "$RR" ]; then RY=unread; K="$K; the Turnstile relay's program path is unread"
  elif cin "$RR" "$NM" || { [ -n "$RW" ] && cin "$RW" "$NM"; }; then RY=yes; K="$K; the Turnstile relay runs from it (sign-up needs it)"; fi
  for P in "$@"; do for X in "$P"/site-inputs.json "$P"/*/site-inputs.json; do if [ -f "$X" ] && ! jq -e '(.change // []) | length == 0' "$X" > /dev/null 2>&1; then CH=yes; fi; done; done
  [ "$CH" = no ] || K="$K; its numbers record names a change of numbers: SB3c, the first half of the way back from them, reads the plan that record names (upload $LB)"
  while IFS= read -r X; do if [ -n "$X" ] && cin "$X" "$NM"; then K="$K; it holds the pnpm store the next staging starts from"; fi; done <<<"$STORES"
  if grep -qxF -e "$LB" <<<"$LCOPY"; then LC=yes; W="$W; the newest upload's lock copy pins it (rbD-B would put that lock back)"; fi
  if [ "$LB" = "$LABEL" ] && [ "$LABEL" != "$CUR" ]; then W="$W; the newest upload's own release, not current (that upload may be under way)"; fi
  K=${K#; }; W=${W#; }; CZ=$SZ
  if [ -n "$K" ]; then CV=keep; X="KEEP: $K${W:+; $W}"
  elif [ -n "$W" ] && [ "${OVER:-}" != yes ]; then CV=keep; X="KEEP: $W (until the owner declares the newest upload over: OVER=yes in CLEAR1)"
  else CV=ok; X='may be cleared'; [ -z "$W" ] || X='may be cleared (the owner declared the newest upload over)'; fi
  P=''; [ "$NF" = 1 ] || P="folders $NE of 7; "
  echo "$KIND $NM: ${P}frees $SZ MB; pinned $PN; release table $RS; systemd names it $U; process paths in it $PR; links into it $LI (pnpm store records $LR); the Turnstile relay runs from it $RY; a change of numbers recorded $CH; the newest upload's lock copy names it $LC; $X"
}
ST=$(lc release-check.mjs status 2>&1) || { echo "$ST"; echo "CLEARLOOK_NOT_DONE: release-check.mjs status refused, or its bad list names a draining runner stopped with open work (run its next command, then this step again)"; exit 1; }
cfacts CLEARLOOK
# The names: every entry directly under the archive, and every label with folders under releases or artifacts that the release lock does not pin.
RRE='^auth-dev-(candidate|fallback)-(.+)-(api|runner|ui)$'
AN=$(for P in "$O"/archive/*; do printf '%s\n' "${P##*/}"; done)
LN=$( { for P in "$O"/releases/*; do if [[ ${P##*/} =~ $RRE ]]; then printf '%s\n' "${BASH_REMATCH[2]}"; fi; done; for P in "$O"/artifacts/auth-dev-*; do printf '%s\n' "${P##*/auth-dev-}"; done; } | sort -u | grep -vxF -e "$PIN" || true)
set --; while IFS= read -r X; do if [[ $X =~ $ARE ]] || [[ $X =~ $LRE ]]; then set -- "$@" "$X"; fi; done <<<"$AN"$'\n'"$LN"
LK=$(clinks "$@")
FREE=$(df -Pk / | awk 'NR == 2 { print $4 }'); NEED=$(sed -n 's/^export const MIN_DISK_FREE_BYTES = \([0-9e.]*\),.*$/\1/p' "$L/release-check.mjs" 2>/dev/null || true)
echo "free on /: $(awk -v k="${FREE:-0}" 'BEGIN { printf "%.1f", k * 1024 / 1e9 }') GB; the release check (DISK, at SB4, after the staging) needs $(awk -v b="${NEED:-x}" 'BEGIN { if (b ~ /^[0-9.e]+$/) printf "%.1f", b / 1e9; else printf "unread" }') GB; a staging takes about 4 GB"
echo "the current release: $CUR; the one before it: ${BEFL:-unread (the release of the newest upload is not the current one)}; pinned in the release lock (not listed below): $(tr '\n' ' ' <<<"$PIN")"
echo "the newest upload: ${S##*/}, its own release $LABEL ($([ "$LABEL" = "$CUR" ] && echo current || echo 'not current')); its lock copy pins: $(tr '\n' ' ' <<<"$LCOPY")"
echo "the Turnstile relay runs from: ${RR:-unread} (working folder ${RW:-none})"
echo "an upload under way: releases staged or draining $(jq '[.releases[] | select(.state == "STAGED" or .state == "DRAINING")] | length' <<<"$ST"); the maintenance flag $([ -e "$MF" ] && echo yes || echo no); a detached step running $([ -z "$(systemctl list-units 'ms-step-*' --no-legend --state=active,activating,deactivating)" ] && echo no || echo yes) (CLEAR1 refuses while any of these is there)"
NOK=0; TOK=0
while IFS= read -r X; do if [ -z "$X" ]; then continue; elif [[ $X =~ $ARE ]]; then cjudge "$X"; if [ "$CV" = ok ]; then NOK=$((NOK + 1)); TOK=$((TOK + CZ)); fi; else echo "archive entry $(printf '%q' "$X"): not an archive folder's name (CLEAR1 does not take it); KEEP: ask"; fi; done <<<"$AN"
while IFS= read -r X; do if [ -z "$X" ]; then continue; elif [[ $X =~ $LRE ]]; then cjudge "$X"; if [ "$CV" = ok ]; then NOK=$((NOK + 1)); TOK=$((TOK + CZ)); fi; else echo "label $(printf '%q' "$X") under releases or artifacts: not a release label (CLEAR1 does not take it); KEEP: ask"; fi; done <<<"$LN"
echo "may be cleared: $NOK names, $TOK MB in all (each counted alone; names that share files free more together)"
echo CLEARLOOK_DONE
```

Expect the free-space line, the current release and the one before it, the pinned releases, the newest upload and what
its lock copy pins, the relay's folder, the line on an upload under way, then one line per name, the sum, and
`CLEARLOOK_DONE`. A name's line ends `may be cleared`, or `KEEP:` and every reason. A read-only look on the server on
26 November 2026 (before these steps) found ten archive folders of about 4.5 GB each, the unused labels
`6bc78eff1-r23-v1` and `47bc87fd1-r24-v1` (stagings given up before they were pinned) and the October release
`ca61cbe00-r21-v1` (on the old layout), nothing linking into the archive from outside it, no numbers record with a
change, and the relay running from `4d98f597a-fiveai-v1`; upload r34's lock copy still pinned `3226cf2ae-r30-v1`, which
was archived that day. So CLEARLOOK is expected to keep `4d98f597a-fiveai-v1` (the relay) and the archive folder of
`3226cf2ae-r30-v1` (until the owner declares upload r34 over), and to say the others may be cleared, unless it finds
more. A `KEEP` it gives for any other reason: ask before anything else.

**CLEAR1.** Fill in `NAME` with one name exactly as CLEARLOOK printed it (the archive folder's whole name, with its
time, or the label), `YES` with the same name again once the owner said yes to deleting it, and `OVER='yes'` only when
the owner has declared the newest upload over. It refuses, with nothing deleted, while an upload is under way (a release
staged or draining, the maintenance flag, a detached step running); when `NAME` is empty, holds a slash, a dot, a glob,
a space or a line break, or is neither an archive folder's name nor a label; when `YES` is not the same name; when a
folder is a link, has a link on the way to it, or is not where the name says (directly under the archive, or a label's
seven folders under `releases` and `artifacts`); and when CLEARLOOK's line for the name, read again now, does not end
`may be cleared`. Then it prints each folder it deletes with its size, says that NOTHING is kept, and writes a first line
to the root-only record `/root/preview-archive/clear-out.log` (the time, the name, `started`, the MB it expects to free).
It deletes each folder with `rm -rf --one-file-system --preserve-root=all`, which removes a link inside as a link and
never what it points to, does not go into another disk, and refuses `/`; a bind mount from the same disk would not stop
it, which is why a name with a mount point on it or inside it is never cleared. It reads the free space before and after,
and writes a second line (the time, the name, `deleted` or `not wholly deleted`, the MB freed). So each run adds two
lines: the first lets a run cut off half way take what is left of a label's folders.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# CLEAR1: deletes ONE archive folder, or the seven folders of ONE unused label, that CLEARLOOK said may be cleared, on the owner's yes. NOTHING is kept: it cannot be undone.
NAME=''                                                   # one name exactly as CLEARLOOK printed it: an archive folder's whole name, or an unused label
YES=''                                                    # the same name again, typed once the owner said yes to deleting it
OVER=''                                                   # yes, only once the owner declared the newest upload over (no way back will be taken any more); else empty
# The clear-out's facts (the same lines in CLEARLOOK and CLEAR1). A name is held to one strict pattern before any path is made from it, and CLEAR1 reads every fact again, for its one name, right before it deletes.
export LC_ALL=C; shopt -s nullglob dotglob
O=/opt/debateai-v3-preview; PA=/root/preview-archive; MF=/etc/debateai-v3-preview/lifecycle/maintenance-pending; PROC=/proc; UD='/etc/systemd/system /run/systemd/system /run/systemd/transient /usr/lib/systemd/system'; WALK='/ /run'; MI=/proc/self/mountinfo
# An archive folder's name is a release label, a dash and the UTC second SB15 archived it; a label is what SB1 makes. Both are lower-case letters, digits and dashes only.
LRE='^[a-z0-9][a-z0-9-]{0,70}[a-z0-9]$'; ARE='^[a-z0-9][a-z0-9-]{0,70}[a-z0-9]-[0-9]{8}T[0-9]{6}Z$'; SRE='^[0-9]+ [0-9]+$'
# The folders a name stands for, one per line: the archive folder, or a label's six release folders and its artifacts folder. Nothing for any other name.
cpaths() { local K V; case "$1" in ''|*[!a-zA-Z0-9-]*) return 0;; esac; if [[ $1 =~ $ARE ]]; then printf '%s\n' "$O/archive/$1"; elif [[ $1 =~ $LRE ]]; then for K in candidate fallback; do for V in api runner ui; do printf '%s\n' "$O/releases/auth-dev-$K-$1-$V"; done; done; printf '%s\n' "$O/artifacts/auth-dev-$1"; fi; }
# Whether a path is one of a name's folders, or lies in one.
cin() { local P; while IFS= read -r P; do if [ -n "$P" ]; then case "$1" in "$P"|"$P"/*) return 0;; esac; fi; done <<<"$(cpaths "$2")"; return 1; }
# Whether a link's target has one of a name's folders as a part of its path: any way into a folder, relative or not, names it.
cpoints() { local P; while IFS= read -r P; do if [ -n "$P" ]; then case "/$1/" in *"/${P##*/}/"*) return 0;; esac; fi; done <<<"$(cpaths "$2")"; return 1; }
# How many lines on stdin name a path in one of a name's folders, anywhere in the line (an argument may carry it after an = sign).
ccount() { awk -v l="$(cpaths "$1" | tr '\n' ' ')" 'BEGIN { n = split(l, p, " ") } { for (i = 1; i <= n; i++) if (index($0, p[i] "/") || substr($0, length($0) - length(p[i]) + 1) == p[i]) { c++; break } } END { print c + 0 }'; }
# What deleting the folders frees, in MB, then how many entries in them lie on another file system. A file with another name (a hard link) outside the folders stays, so it is not counted; no link is followed.
csize() { "$N" -e 'const fs = require("fs"); let dev = null, blocks = 0n, other = 0; const shared = new Map(), todo = []; for (const p of process.argv.slice(1)) { const s = fs.lstatSync(p, { bigint: true }); if (dev === null) dev = s.dev; todo.push([p, s]); } while (todo.length > 0) { const [p, s] = todo.pop(); if (s.dev !== dev) { other++; continue; } if (!s.isDirectory() && s.nlink > 1n) { const e = shared.get(s.ino); if (e) e.seen++; else shared.set(s.ino, { seen: 1n, all: s.nlink, blocks: s.blocks }); } else blocks += s.blocks; if (s.isDirectory()) for (const n of fs.readdirSync(p)) { const c = p + "/" + n; todo.push([c, fs.lstatSync(c, { bigint: true })]); } } for (const e of shared.values()) if (e.seen === e.all) blocks += e.blocks; console.log(String((blocks * 512n + 524288n) / 1048576n) + " " + other);' "$@"; }
# Every path the running processes use: program, working folder, arguments, open files and mapped files. Each link is read by its own readlink: given several paths, this server's readlink stops at the first it cannot read (a file closed meanwhile, a program that is gone) and says nothing of the rest, where GNU's reads on.
ppaths() { local p l; for p in "$PROC"/[0-9]*; do if [ -d "$p" ]; then for l in "$p/exe" "$p/cwd" "$p"/fd/*; do readlink "$l" 2>/dev/null || true; done; tr '\0' '\n' 2>/dev/null < "$p/cmdline" || true; awk '$6 ~ /^\// { print $6 }' "$p/maps" 2>/dev/null || true; fi; done; }
# The symbolic links on the root disk and under /run whose target names one of the names given, in one search: the link, a tab, its target.
clinks() { local n m=$#; [ "$m" -gt 0 ] || return 0; for n in "$@"; do set -- "$@" -o -lname "*$n*"; done; shift "$m"; shift; { find $WALK -xdev -type l \( "$@" \) -print 2>/dev/null || true; } | while IFS= read -r n; do printf '%s\t%s\n' "$n" "$(readlink "$n" 2>/dev/null || true)"; done; }
# How many unit files, drop-ins and enabled-instance links name it, in their text or their name, and how many units that are not inactive carry it in their name.
cunits() { local n=0 U; for U in $UD; do if [ -d "$U" ]; then n=$(( n + $( { grep -rlF -e "$1" "$U" 2>/dev/null || true; } | wc -l) + $( { find "$U" -name "*$1*" 2>/dev/null || true; } | wc -l) )); fi; done; n=$(( n + $( { systemctl list-units --all --plain --no-legend 2>/dev/null || true; } | awk -v x="$1" '$3 != "inactive" && index($1, x) { c++ } END { print c + 0 }') )); echo "$n"; }
# The facts every name is judged on, read once: this names file is the newest upload's; the current release and the one before it; the lock, and the newest upload's lock copy; the release table; the pnpm stores a staging starts from; the Turnstile relay's folders; the running processes' paths.
cfacts() {
  local F X
  for F in "$PA"/r*-S.txt; do X=$(head -n 1 "$F" 2>/dev/null || true); if [ "${X##*-}" \> "${S##*-}" ]; then echo "$1_NOT_DONE: ${F##*/} names a newer upload's archive folder: fill in that upload's rNN; nothing changed"; exit 1; fi; done
  CUR=$(jq -r '[.releases[] | select(.state == "CURRENT") | .label] | if length == 1 then .[0] else "" end' <<<"$ST")
  [ -n "$CUR" ] || { echo "$1_NOT_DONE: the release table names no one current release: ask; nothing changed"; exit 1; }
  PIN=$(jq -r '.releases | keys[]' "$LOCK") || { echo "$1_NOT_DONE: the release lock is unread: ask; nothing changed"; exit 1; }
  LCOPY=$(jq -r '.releases | keys[]' "$S/release-lock.before.json") || { echo "$1_NOT_DONE: the newest upload's lock copy ($S/release-lock.before.json) is unread: ask; nothing changed"; exit 1; }
  # The release before the current one: this upload's old release while its own release is the current one; and, by commit, the release that took the traffic last before the current one.
  BEFL=''; if [ "$LABEL" = "$CUR" ]; then BEFL=$OLABEL; fi
  RT=$(psqlq "SELECT release_key||' '||coalesce(state, 'none')||' '||coalesce(to_char(take_traffic_from AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISS'), '-') FROM core.release_state_v ORDER BY 1" 2>/dev/null) || RT=unread
  CURC=$(awk '$2 == "CURRENT" { print substr($1, index($1, "-") + 1, 9) }' <<<"$RT"); BEFC=$(awk '$2 != "CURRENT" && $3 != "-" { print $3, substr($1, index($1, "-") + 1, 9) }' <<<"$RT" | sort | tail -n 1 | cut -d ' ' -f 2)
  # The pnpm stores the next staging starts from (SB1): the one this names file names, and the one the current release's own upload names.
  STORES=$OSTORE; for F in "$PA"/r*-names.sh; do if grep -qx "LABEL=$CUR" "$F" 2>/dev/null; then STORES="$STORES"$'\n'"$(sed -n 's/^OSTORE=//p' "$F")"; fi; done
  # The Turnstile relay's program and working folder, read as SB4 reads them. An empty path is never resolved: this server's readlink answers the folder it runs in for one, which would read as a relay that runs elsewhere.
  RP=$(systemctl show -p ExecStart --value debateai-preview-turnstile | tr ' ;' '\n\n' | grep -m1 'siteverify-relay\.mjs' | sed -e 's/^argv\[\]=//' -e 's/^path=//' || true); RR=''; if [ -n "$RP" ]; then RR=$(readlink -f "$RP" 2>/dev/null || true); fi
  RW=$(systemctl show -p WorkingDirectory --value debateai-preview-turnstile || true); RW=${RW#!}; if [ -n "$RW" ]; then RW=$(readlink -f "$RW" 2>/dev/null || true); fi
  PP=$(ppaths | sort -u)
}
# One name judged, on one line: its facts, then "may be cleared" or "KEEP: <reasons>". CV says which (ok or keep), and CZ what it frees in MB. The newest upload's lock copy, and its own release while not current, keep a name only until the owner declares that upload over (OVER=yes).
cjudge() {
  local NM=$1 LB CM P X K='' W='' NF=0 NE=0 SZ=unread OT=0 RS U PR=0 LI=0 LR=0 RY=no CH=no LC=no PN=no KIND='archive folder'
  LB=$NM; if [[ $NM =~ $ARE ]]; then LB=${NM%-*}; else KIND='unused label'; fi
  CM=''; if [[ $LB =~ ^[0-9a-f]{9}- ]]; then CM=${LB:0:9}; fi
  # The folders: real folders, with no link on the way; an archive folder directly under the archive, a label exactly its seven (or what a cut-off CLEAR1 left of them, once its record says it started).
  set --
  while IFS= read -r P; do if [ -n "$P" ]; then NF=$((NF + 1)); if [ -d "$P" ] && [ ! -L "$P" ] && [ "$(cd -P -- "$P" 2>/dev/null && pwd -P)" = "$P" ]; then NE=$((NE + 1)); set -- "$@" "$P"; elif [ -e "$P" ] || [ -L "$P" ]; then K="$K; ${P#"$O"/} is a link, or no real folder"; fi; fi; done <<<"$(cpaths "$NM")"
  if [ "$NF" = 1 ]; then
    [ "$NE" = 1 ] || K="$K; no real folder directly under the archive"
  elif [ "$NF" = 7 ]; then
    if [ "$NE" != 7 ] && ! awk -v n="$NM" '$2 == n && $3 == "started:" { f = 1 } END { exit !f }' "$PA/clear-out.log" 2>/dev/null; then K="$K; $NE of its 7 folders are there"; fi
    [ "$NE" -gt 0 ] || K="$K; none of its folders is there"
    X=''; for P in "$O"/releases/*"$LB"* "$O"/artifacts/*"$LB"*; do if ! cin "$P" "$NM"; then X="$X ${P#"$O"/}"; fi; done
    [ -z "$X" ] || K="$K; other entries name it:$X"
  else
    K="$K; not a name CLEAR1 takes"
  fi
  if [ "$NE" -gt 0 ]; then X=$(csize "$@" 2>/dev/null || true); if [[ $X =~ $SRE ]]; then SZ=${X% *}; OT=${X#* }; fi; else SZ=0; fi
  [ "$SZ" != unread ] || K="$K; what it frees is unread"
  [ "$OT" = 0 ] || K="$K; $OT entries in it lie on another file system"
  # Mount points on one of its folders or inside one, from the mount table. rm and the count above tell another disk only by its device number, and a bind mount from the same disk has the same one: rm would go through it and delete what it shows, which lives elsewhere.
  X=unread; if [ -r "$MI" ]; then X=$(awk -v l="$(cpaths "$NM" | tr '\n' ' ')" 'BEGIN { n = split(l, p, " ") } { for (i = 1; i <= n; i++) if ($5 == p[i] || index($5, p[i] "/") == 1) { c++; break } } END { print c + 0 }' "$MI" 2>/dev/null || echo unread); fi
  case "$X" in 0) ;; [1-9]*) K="$K; $X mount points on it or in it (the deletion would go through them)";; *) K="$K; the mount table is unread";; esac
  if grep -qxF -e "$LB" <<<"$PIN"; then PN=yes; K="$K; pinned in the release lock"; fi
  if [ "$LB" = "$CUR" ] || { [ -n "$CM" ] && [ "$CM" = "$CURC" ]; }; then K="$K; the current release"; fi
  if [ "$LB" = "$BEFL" ] || { [ -n "$CM" ] && [ "$CM" = "$BEFC" ]; }; then K="$K; the release before the current one (the way back)"; fi
  if [ "$RT" = unread ]; then RS=unread; K="$K; the release table is unread"
  elif [ -z "$CM" ]; then RS=unread; K="$K; its label names no commit, so the release table cannot be read for it"
  else
    RS=$(awk -v c="$CM" 'substr($1, index($1, "-") + 1, 9) == c { print $2 }' <<<"$RT" | sort -u | tr '\n' ' '); RS=${RS% }; RS=${RS:-unknown}
    case " $RS " in *" STAGED "*|*" CURRENT "*|*" DRAINING "*|*" none "*) K="$K; the release table holds its commit as $RS";; esac
  fi
  U=$(cunits "$LB"); if [ "$NM" != "$LB" ]; then U=$(( U + $(cunits "$NM") )); fi
  [ "$U" = 0 ] || K="$K; systemd names it ($U unit files, drop-ins, enabled instances or units not inactive)"
  if [ "$NE" -gt 0 ]; then PR=$(ccount "$NM" <<<"$PP"); fi
  [ "$PR" = 0 ] || K="$K; running processes use it ($PR paths)"
  while IFS=$'\t' read -r P X; do if [ -n "$P" ] && ! cin "$P" "$NM" && cpoints "$X" "$NM"; then case "$P" in */pnpm-store/v[0-9]*/projects/*) LR=$((LR + 1));; *) LI=$((LI + 1));; esac; fi; done <<<"$LK"
  [ "$LI" = 0 ] || K="$K; $LI links outside it point into it"
  if [ -z "$RR" ]; then RY=unread; K="$K; the Turnstile relay's program path is unread"
  elif cin "$RR" "$NM" || { [ -n "$RW" ] && cin "$RW" "$NM"; }; then RY=yes; K="$K; the Turnstile relay runs from it (sign-up needs it)"; fi
  for P in "$@"; do for X in "$P"/site-inputs.json "$P"/*/site-inputs.json; do if [ -f "$X" ] && ! jq -e '(.change // []) | length == 0' "$X" > /dev/null 2>&1; then CH=yes; fi; done; done
  [ "$CH" = no ] || K="$K; its numbers record names a change of numbers: SB3c, the first half of the way back from them, reads the plan that record names (upload $LB)"
  while IFS= read -r X; do if [ -n "$X" ] && cin "$X" "$NM"; then K="$K; it holds the pnpm store the next staging starts from"; fi; done <<<"$STORES"
  if grep -qxF -e "$LB" <<<"$LCOPY"; then LC=yes; W="$W; the newest upload's lock copy pins it (rbD-B would put that lock back)"; fi
  if [ "$LB" = "$LABEL" ] && [ "$LABEL" != "$CUR" ]; then W="$W; the newest upload's own release, not current (that upload may be under way)"; fi
  K=${K#; }; W=${W#; }; CZ=$SZ
  if [ -n "$K" ]; then CV=keep; X="KEEP: $K${W:+; $W}"
  elif [ -n "$W" ] && [ "${OVER:-}" != yes ]; then CV=keep; X="KEEP: $W (until the owner declares the newest upload over: OVER=yes in CLEAR1)"
  else CV=ok; X='may be cleared'; [ -z "$W" ] || X='may be cleared (the owner declared the newest upload over)'; fi
  P=''; [ "$NF" = 1 ] || P="folders $NE of 7; "
  echo "$KIND $NM: ${P}frees $SZ MB; pinned $PN; release table $RS; systemd names it $U; process paths in it $PR; links into it $LI (pnpm store records $LR); the Turnstile relay runs from it $RY; a change of numbers recorded $CH; the newest upload's lock copy names it $LC; $X"
}
ST=$(lc release-check.mjs status 2>&1) || { echo "$ST"; echo "CLEAR1_NOT_DONE: release-check.mjs status refused, or its bad list names a draining runner stopped with open work (run its next command, then this step again)"; exit 1; }
# No upload under way, as the other steps tell it: no release staged or draining (the names file's guard in MAIN-SITE.md), no maintenance flag, no detached step running.
[ "$(jq '[.releases[] | select(.state == "STAGED" or .state == "DRAINING")] | length' <<<"$ST")" = 0 ] || { echo "CLEAR1_NOT_DONE: a release is staged or draining (an upload is under way): wait until it is over; nothing deleted"; exit 1; }
[ ! -e "$MF" ] || { echo "CLEAR1_NOT_DONE: the maintenance flag is there (a restart of the server, or other maintenance, is under way): wait until it is over; nothing deleted"; exit 1; }
[ -z "$(systemctl list-units 'ms-step-*' --no-legend --state=active,activating,deactivating)" ] || { echo "CLEAR1_NOT_DONE: a detached step still runs (read its log first); nothing deleted"; exit 1; }
# The name: one, exactly as CLEARLOOK printed it, never a path, and the owner's yes for it.
[ -n "$NAME" ] || { echo "CLEAR1_NOT_DONE: NAME is empty: fill in one name as CLEARLOOK printed it; nothing deleted"; exit 1; }
case "$NAME" in */*) echo "CLEAR1_NOT_DONE: NAME holds a slash: it is a name, never a path; nothing deleted"; exit 1;; esac
case "$NAME" in *[!a-zA-Z0-9-]*) echo "CLEAR1_NOT_DONE: NAME holds a character no name has (a name is letters, digits and dashes: never . or .., a glob, a space or a line break); nothing deleted"; exit 1;; esac
if [[ $NAME =~ $ARE ]] || [[ $NAME =~ $LRE ]]; then :; else echo "CLEAR1_NOT_DONE: NAME is neither an archive folder's name nor a release label; nothing deleted"; exit 1; fi
[ "$YES" = "$NAME" ] || { echo "CLEAR1_NOT_DONE: YES is not the same name again (the owner's yes for this one name); nothing deleted"; exit 1; }
case "$OVER" in ''|yes) ;; *) echo "CLEAR1_NOT_DONE: OVER is yes or empty; nothing deleted"; exit 1;; esac
# The three roots are real folders, with no link on the way to them.
for X in "$O" "$O/archive" "$O/releases" "$O/artifacts"; do [ -d "$X" ] && [ ! -L "$X" ] && [ "$(cd -P -- "$X" && pwd -P)" = "$X" ] || { echo "CLEAR1_NOT_DONE: $X is not a real folder (a link on the way to it?): ask; nothing deleted"; exit 1; }; done
cfacts CLEAR1
LK=$(clinks "$NAME")
cjudge "$NAME"
[ "$CV" = ok ] || { echo "CLEAR1_NOT_DONE: $NAME may not be cleared now (the line above says why); nothing deleted"; exit 1; }
# What goes: each folder, with its size as it stands, then the free space before.
set --; while IFS= read -r X; do if [ -n "$X" ] && [ -d "$X" ] && [ ! -L "$X" ]; then set -- "$@" "$X"; echo "to delete: ${X#"$O"/}, $(du -sm "$X" 2>/dev/null | cut -f 1) MB as it stands"; fi; done <<<"$(cpaths "$NAME")"
[ "$#" -gt 0 ] || { echo "CLEAR1_NOT_DONE: none of the folders of $NAME is there; nothing deleted"; exit 1; }
F0=$(df -Pk / | awk 'NR == 2 { print $4 }')
echo "NOTHING of $NAME is kept, and this cannot be undone; it frees about $CZ MB"
{ ( umask 077; printf '%s %s started: about %s MB to free\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$NAME" "$CZ" >> "$PA/clear-out.log" ) && chmod 0600 "$PA/clear-out.log"; } || { echo "CLEAR1_NOT_DONE: the record $PA/clear-out.log could not be written: ask; nothing deleted"; exit 1; }
# One rm per folder, each checked against the three roots first: rm removes a link inside as a link, never what it points to, does not go into another disk, and refuses /. It tells a disk only by its device number, so a bind mount from the same disk would not stop it: cjudge keeps every name with a mount point on it or in it.
GONE=yes
for X in "$@"; do
  case "$X" in "$O"/archive/?*|"$O"/releases/auth-dev-?*|"$O"/artifacts/auth-dev-?*) ;; *) echo "CLEAR1_NOT_DONE: $X lies outside the archive, releases and artifacts: nothing more deleted: ask"; exit 1;; esac
  rm -rf --one-file-system --preserve-root=all -- "$X" || GONE=no
  if [ -e "$X" ] || [ -L "$X" ]; then GONE=no; fi
done
F1=$(df -Pk / | awk 'NR == 2 { print $4 }'); MB=$(( (${F1:-0} - ${F0:-0}) / 1024 ))
( umask 077; printf '%s %s %s: %s MB freed\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$NAME" "$([ "$GONE" = yes ] && echo deleted || echo 'not wholly deleted')" "$MB" >> "$PA/clear-out.log" ) || true
[ "$GONE" = yes ] || { echo "CLEAR1_NOT_DONE: $NAME is not wholly deleted ($MB MB freed; what was removed is not kept, and the rest is still there): run CLEARLOOK, then CLEAR1 again with the same name for what is left; if it stops again: ask"; exit 1; }
echo "deleted for good: $NAME; $MB MB freed; free on / now $(awk -v k="$F1" 'BEGIN { printf "%.1f", k * 1024 / 1e9 }') GB (before: $(awk -v k="$F0" 'BEGIN { printf "%.1f", k * 1024 / 1e9 }') GB); two lines added to $PA/clear-out.log (started, then deleted)"
echo CLEAR1_DONE
```

Expect CLEARLOOK's line for the name again (ending `may be cleared`), one `to delete:` line per folder, the `NOTHING of
<name> is kept` line, then `deleted for good: <name>; <n> MB freed; free on / now …` and `CLEAR1_DONE`. Then run
CLEARLOOK again before the next name: its first line says whether the disk has room now. If the window is lost while
CLEAR1 deletes, the folders are partly gone: run CLEARLOOK, then CLEAR1 again with the same name. Its record's
`started` line lets it take what is left of a label's seven folders.

### The way back, side by side

Going back is the same switch in the other direction (spec §11): no restore, and the site keeps answering. But after SB13
everyone without the site password is shut out from the first step until the newer release has finished its debates.
That takes hours: the wait in step 3 below, and then, at the latest, 7.5 hours after WB2 the newer release is asked to
stop and 25 minutes after that it is stopped. Which script depends on where the upload stopped:

| Where it stopped | The way back |
|---|---|
| before SB10's stage | nothing of the new release runs: stop here. Migrations already applied stay (each is expand-only, and the old release runs beside them with its database-ahead pin). |
| SB10 (staged) to SB12, or SB13 refused before its write (`SWITCH_PRECONDITION_FAILED`, `RELEASE_SWITCH_CONFLICT`) | WB1: the new release goes away |
| after SB13 (the new release is current) | no new questions first (PWON, then ASKS_CLOSE), then WBCOUNT (no debate still running that the old release may not read), then WB2: the old release serves again; then open again. The order is below |
| SB13 said `SWITCH_REVERTED` | read the new website's `/readyz` reasons (with reason `WEBSITE_NOT_READY` the line names them in `websiteReasons`), fix, then WB3 (retry) |
| SB13 said `SWITCH_OUTCOME_UNKNOWN`, or `bad` names `BACKSTOP` or `TARGET` | WB4 (finish) |
| SB13 said `SWITCH_REVERT_FAILED` or `SWITCH_REVERT_UNCONFIRMED` | stop and ask: read `release-check.mjs status` first |

**After SB13, in this order.** PWON, ASKS_CLOSE, ASKS_OPEN, PWOFF1 and PWOFF2 are steps of
`deploy/preview-auth-dev/v1/MAIN-SITE.md` (parts 8.4, 6.3, 6.1 and 8); the others are below.

1. **PWON: the site password is on.** It works at any time, during an upload too. From here strangers cannot ask, and
   the team asks nothing until step 5 is done. If the site already asks for the password, PWON still closes the NETOPIA
   review window (MAIN-SITE.md 5.8) if it is open, and sets the copies kept by an earlier opening aside; the password
   itself stays as it is. Write down whether the review window was open.
2. **ASKS_CLOSE: only the team can start debates.** Skip it if questions were never opened to others. It ends the
   questions of people outside the team that still wait in line: they are shown as "not started". First make the first
   line of MAIN-SITE.md's names file name this upload's names file. While the old release still finishes its own
   debates, ASKS_CLOSE refuses with `NAMES_NOT_DONE: a release is staged or draining` and changes nothing. Then the
   password alone holds: go on to step 3, and tell everyone who knows the password to ask nothing. There is one case
   where you must wait until ASKS_CLOSE has run: the old release is older than the one that brought MAIN-SITE.md's
   part 6b (`PREVIEW_ASKS_OPEN_TO`). SB14 says when the old release is `RETIRED`.
3. **WBCOUNT, until no debate is still running that the old release may not read.** It also prints how many questions wait
   in line. That number does not stop you. If the line is short and gets shorter, wait a few minutes and run WBCOUNT
   again. Otherwise go on: a question can wait for weeks, until its person's month starts again, and when the new release
   cannot start debates, nothing in the line starts at all. What can happen: a question in line starts by itself, whatever
   the password, and it can be one for a thing. If one that the old release cannot read starts while WB2 runs, that
   release refuses every new question until the debate ends (seven hours at most; nothing is lost). So run WBCOUNT again
   just before step 4: then only the minutes WB2 takes are left.
4. **WB2: the old release serves again.**
5. **Open again,** as it was before step 1. First make the first line of MAIN-SITE.md's names file name the old release's
   names file. The steps below refuse until the new release has finished its debates and is `RETIRED`; the site stays
   behind the password until then.
   - **Look first, if step 2 closed questions.** In a root shell:
     `. /root/preview-archive/rNN-names.sh; grep -c '^PREVIEW_ASKS_OPEN_TO=' "$E/api-$OLABEL.env" "$E/runner-$OLABEL.env"`
     (this upload's names file). It prints one line for each of the old release's two files. Both end in 1: questions
     are open there already, because step 2 changed only the new release's files. Then skip ASKS_OPEN, and do not run
     ASKS_CLOSE, although ASKS_OPEN's refusal (`already open: ASKS_CLOSE first`) names it: it would close questions
     again and end the ones other people have in line. Both end in 0: ASKS_OPEN. Anything else: ask.
   - If the password was off: PWOFF1, the edit by hand and PWOFF2.
   - If the review window was open and the password stays on: REVIEW_OPEN (5.8).
   - If step 2 closed questions and this same new release serves again later, its own two files still say closed. Look at
     them the same way:
     `. /root/preview-archive/rNN-names.sh; grep -c '^PREVIEW_ASKS_OPEN_TO=' "$E/api-$LABEL.env" "$E/runner-$LABEL.env"`.
     If both end in 0, run ASKS_OPEN, with the first line of MAIN-SITE.md's names file naming this upload's names file.

**What people see while the release before is live.** That release does not know the new answers:
- **The debate's own page** shows the headline, the short summary and the paths, each with its one line, and no "carry on".
  The thing itself (the recipe, the plan) is not shown there until the new release serves again; "Read the whole answer"
  opens the longer story of the debate. Only when there is no summary, or when a dig has written the answer again, does
  the whole text stand there, as plain paragraphs, one for each line.
- **The public page** shows the summary too, and the whole text under "Read the whole answer".
- An answer about health, law or money is shown without the advice line.
- A report of a debate argued by the AIs of one company may read as a report that could not be written, because that
  release does not know the new grey mark on its points.
- A question for a thing that still waits in line then starts there as an ordinary debate. The wish is dropped without a
  word, because that release cannot read it, and it does not come back.

The rest is back when the new release serves again: nothing stored is lost.

**The settings each way back activates (side-by-side spec §11, §13).** Nothing to do by hand, and no gate is asked:
putting back a known state must work while a gate is down. WB2's rollback keeps the active version when the old release
has passed it (it activates nothing); else it activates the version that was active the last time the old release was
current, while the old release still passes it; else the old release's own site version: never a version it only checked
and never ran (ruling R78). WB3's retry is the same rollback command towards the new release, in the same order (after
`SWITCH_REVERTED` that is the version its switch activated). A switch
that reverts by itself (`SWITCH_REVERTED`) puts back the version that was active before it; between two releases on one
site version it activates nothing. WB1 and WB4 activate nothing (WB4 never writes the switch). Afterwards
`lc settings-version.mjs status` prints the pointer.

**The numbers (SB3's `NEWNUM`).** After a drained upload there is no WB2: see "The numbers on the drained path" in
"Drained upload on the template layout". A way back that makes the old release current again (WB2) also brings the
numbers before back, and nothing is typed: the plans, the day's ceiling, the room-read budget and the abuse limits are sealed
in the old release's own site version, and the per-debate ceiling comes with the settings version WB2 activates.
Purchases made while the new numbers were live keep the price they were bought at. **When the upload had raised a
plan's limits, WB2 does not take the raise back from the people whose month saw it**: they keep the higher number
until their own next month starts, as "What a change does to the people who already have a plan" (under SB3) says; a
month that starts after WB2 has the old number. When the upload had lowered a limit, WB2 brings the higher number back
for everyone at once. Both hold only when the old release carries that rule. An old release from before it measures
everyone against its own numbers at once, a lowering included; the owner's yes for WB2 names which of the two it is.
The old release carries the rule when this line, run with the upload's names file, prints 1 or more; a 0, or an
error, means an older one: `grep -c createBillingPlansInForce "$OCAPI/dialectical-engine/apps/api/src/main.ts"`.
Once the old release
is archived (SB15) there is no switch back: put the numbers before into the owner's file with SB3c (`KEEP` = the inputs that
upload named; `SRC` = the plan that upload compared with, which its record names:
`jq -r .from.path <its artifacts folder>/site-inputs.json`), then publish them with the next upload, named in its
`NEWNUM` like any other change, and with the plans in `LIMITS` whose limits change. The owner's file itself is
never changed by an upload or by a way back; only the owner and SB3c write it.

If SB10 swapped the operator folder, moving it back (`mv /opt/debateai-v3-preview/operator/lifecycle-v1
"$S/operator-lifecycle-v1.<new label>"`, then `mv "$S/operator-lifecycle-v1.before" /opt/debateai-v3-preview/operator/lifecycle-v1`)
is the owner's call after WB1 or WB2: the old release ran with the new tools since SB10. After SB8 the online backup is a
last resort only.

**WB1: before the switch.** `rollback --before-switch` stops the new release's runner, website and API (the one runner
it may stop: it refuses while the new release holds open work) and records it RETIRED (`NOT_SWITCHED`); it never switches.
A release staged again while it still drains (a rollback given up half way) goes back to DRAINING instead, its runner
untouched and its backstop armed again.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# WB1: the new release goes away before the switch. Nothing user-facing changes.
ST=$(lc release-check.mjs status 2>&1) || { echo "$ST"; echo "WB1_NOT_DONE: release-check.mjs status refused, or its bad list names a draining runner stopped with open work (run its next command, then this step again)"; exit 1; }
[ "$(jq -r --arg o "$OLABEL" '.releases[] | select(.label == $o) | .state' <<<"$ST")" = CURRENT ] || { echo "WB1_NOT_DONE: $OLABEL is not current: the switch happened (WB2)"; exit 1; }
[ "$(jq -r --arg l "$LABEL" '.releases[] | select(.label == $l) | .state' <<<"$ST")" = STAGED ] || { echo "WB1_NOT_DONE: $LABEL is not STAGED (before SB10's stage nothing runs: stop here)"; exit 1; }
RB=$(lc release-switch.mjs rollback --before-switch --label "$LABEL" 2>&1) || { echo "$RB"; echo "WB1_NOT_DONE: the rollback refused (openWork: the new release already holds work: ask)"; exit 1; }
echo "$RB"
[ "$(jq -r '[.event, .beforeSwitch, (.bad | length)] | map(tostring) | join(" ")' <<<"$RB")" = "PREVIEW_RELEASE_ROLLED_BACK true 0" ] || { echo "WB1_NOT_DONE: the rollback did not finish cleanly (bad above)"; exit 1; }
echo "outcome $(jq -r .outcome <<<"$RB")"
[ "$(edgekey)" = "200 $OKEY" ] || { echo "WB1_NOT_DONE: the site does not answer from the old release: ask"; exit 1; }
echo WB1_DONE
```

**WBCOUNT: before WB2, no debate is still running that the old release may not read.** From the release that builds results
(the thing a person asked for: a recipe, a plan), a debate that builds one carries a new cost record that the release
before cannot read. After WB2 the new runner keeps finishing the debates it already started, but the old API is the
current one, and before every new question it reads every unfinished debate's cost record: while one such debate is
unfinished, the old API refuses **every new question on the site** ("not available right now, try again in a minute")
until that debate ends. Nothing is lost (that debate finishes and shows its answer; asking again later works), but no
one can start a debate meanwhile. So before WB2 this step counts those debates. This release's own code prints which
cost records are new to it (`FORMULAS_NEW_TO_THIS_RELEASE`; every one of them is counted), and the old release's own code
which debates its estimate holds. It also counts every unfinished debate argued by the AIs of one company, because a
release from before those debates cannot read their cost record either; when the old release already knows them, that
wait is not needed. And it prints how many questions wait in line, from the database's own list, which both releases
share: that number is a note and stops nothing (step 3 above). It only reads. A debate stops when 60 minutes pass without
a finished AI call, and none runs longer than seven hours. With no such debate left: WB2. Otherwise wait and run it again;
do not go back while one is running.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# WBCOUNT: before WB2, no unfinished debate builds a result or is one company's (the release before may not read its cost record, so its API would refuse every new question until it ends). Questions in line are a note alone. It only reads.
NODE=/opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node
F=$(cd "$CAPI/dialectical-engine" && /usr/bin/env -i PATH=/usr/bin:/bin "$NODE" --import ./node_modules/tsx/dist/loader.mjs --input-type=module -e 'import { FORMULAS_NEW_TO_THIS_RELEASE as names } from "./packages/register/src/debate-shape-v2.ts"; if (names.length === 0 || !names.every((name) => /^[A-Za-z0-9.-]+$/u.test(name))) process.exit(3); console.log(names.map((name) => "\u0027" + name + "\u0027").join(", "));' 2>/dev/null) || { echo "WBCOUNT_NOT_DONE: this release's code did not print the names of its new cost records: ask"; exit 1; }
HELD=$(cd "$OCAPI/dialectical-engine" && /usr/bin/env -i PATH=/usr/bin:/bin "$NODE" --import ./node_modules/tsx/dist/loader.mjs --input-type=module -e 'import { PREVIEW_UNFINISHED_RUNS_SQL as q } from "./apps/api/src/preview-budget-estimate.ts"; const held = q.replace(/\s+ORDER BY late_try\s+LIMIT \d+\s*$/u, ""); if (held === q || !held.includes("$1::boolean") || !held.includes("$2::integer")) process.exit(3); console.log(held.replaceAll("$1::boolean", "true").replaceAll("$2::integer", "3600").replace(/\s+/gu, " "));' 2>/dev/null) || { echo "WBCOUNT_NOT_DONE: the release before's code did not print which debates its estimate holds: ask"; exit 1; }
W=$(psqlq "SELECT count(*) FROM core.run_waiting_v") || { echo "WBCOUNT_NOT_DONE: the database did not answer: run this step again; if it fails again, ask"; exit 1; }
N=$(psqlq "SELECT count(*) FROM ($HELD) AS held WHERE held.envelope_basis->>'formula_version' IN ($F) OR held.envelope_basis->'one_company' = 'true'::jsonb") || { echo "WBCOUNT_NOT_DONE: the database did not answer: run this step again; if it fails again, ask"; exit 1; }
[[ $W =~ ^[0-9]+$ && $N =~ ^[0-9]+$ ]] || { echo "WBCOUNT_NOT_DONE: a count is unreadable ($W, $N): ask"; exit 1; }
echo "questions waiting in line: $W"
echo "debates that the release before may not read and are still running: $N"
[ "$N" = 0 ] || { echo "WBCOUNT_NOT_DONE: $N debate(s) that the release before may not read are still running: wait and run this step again (none runs longer than seven hours); do not go back while one is running. Gone back anyway: every new question is refused until they end; nothing is lost"; exit 1; }
[ "$W" = 0 ] || echo "note: $W question(s) wait in line; one may start by itself while WB2 runs. If the old release cannot read it, every new question is refused until that debate ends; nothing is lost"
echo WBCOUNT_DONE
```

The `3600` is the release before's own story window (`PREVIEW_STORY_HOLD_WINDOW_SECONDS` in its
`apps/api/src/preview-budget-estimate.ts`, which its estimate passes as `$2`). If WB2 already ran while such a debate was
unfinished: nothing to undo; new questions start again by themselves once it ends (this step, run then, prints 0).

**WB2: after the switch.** `rollback --to <old> --from <new>` turns off the old release's stale backstop and check
timers, stages it again, starts its runner first (in database-ahead mode, from its lock pin), then its API and its
website (503 with only `NOT_CURRENT`), and switches with the roles reversed. The new runner keeps finishing the debates
it already started (O1); it retires by itself like any old release. From the release that builds results, do
"After SB13, in this order" first: while a debate that builds a result is unfinished, the old API cannot read its cost
record and refuses every new question until it ends.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# WB2: the old release serves again, by the switch the other way. Exit 0 or 2 (read bad), 1 = refused.
SX=0; ST=$(lc release-check.mjs status 2>&1) || SX=$?
[ "$SX" = 0 ] || { [ "$SX" = 2 ] && [ "$(jq -r '[.bad[].label] | unique | join(" ")' <<<"$ST" 2>/dev/null)" = "$OLABEL" ]; } || { echo "$ST"; echo "WB2_NOT_DONE: release-check.mjs status refused, or its bad list names another release than $OLABEL (whose runner the rollback starts first)"; exit 1; }
[ "$(jq -r --arg l "$LABEL" '.releases[] | select(.label == $l) | .state' <<<"$ST")" = CURRENT ] || { echo "WB2_NOT_DONE: $LABEL is not current (before the switch: WB1)"; exit 1; }
RC=0; RB=$(lc release-switch.mjs rollback --to "$OLABEL" --from "$LABEL" 2>&1) || RC=$?
echo "$RB"
[ "$RC" != 1 ] || { echo "WB2_NOT_DONE: the rollback refused (reason above; ROLLBACK_*_NOT_STARTED names the old unit that did not come up): ask"; exit 1; }
[ "$RC" = 0 ] || { echo "WB2_NOT_DONE: the switch back is done, but a check after it failed: read bad above"; exit 1; }
[ "$(jq -r '[.event, .toKey] | map(tostring) | join(" ")' <<<"$RB")" = "PREVIEW_RELEASE_ROLLED_BACK $OKEY" ] && [ "$(edgekey)" = "200 $OKEY" ] || { echo "WB2_NOT_DONE: the site does not answer from the old release"; exit 1; }
echo "started again: $(jq -r '.started | join(" ")' <<<"$RB")"
echo WB2_DONE
```

**WB3: after `SWITCH_REVERTED`.** The edge never showed the new release (or the new website said it would not become
ready), so the tool switched back by itself: the old
release serves, the new one is DRAINING with its three units still running (nothing was stopped) and its backstop armed.
First read why the new website was not ready (the `reasons` WB3 prints), fix that, then WB3 retries: the database switches
only to a STAGED release, so the retry is `rollback --to <new> --from <old>`, which disarms that backstop, stages the new
release again and switches. To give up instead, stop the new website and API (`systemctl stop debateai-preview-ui@<label>
debateai-preview-api@<label>`): its runner finishes what it admitted and retires by itself.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# WB3: after SWITCH_REVERTED, once the reason is fixed: the switch again, through the rollback command (it stages the new release again).
RZ=$(readyz "$UIP"); echo "new website /readyz on $UIP: ${RZ##*$'\n'} $(jq -c '{releaseKey, reasons}' <<<"${RZ%$'\n'*}" 2>/dev/null || echo '(no JSON)')"
SX=0; ST=$(lc release-check.mjs status 2>&1) || SX=$?
[ "$SX" = 0 ] || { [ "$SX" = 2 ] && [ "$(jq -r '[.bad[].label] | unique | join(" ")' <<<"$ST" 2>/dev/null)" = "$LABEL" ]; } || { echo "$ST"; echo "WB3_NOT_DONE: release-check.mjs status refused, or its bad list names another release than $LABEL (whose runner the rollback starts first)"; exit 1; }
[ "$(jq -r --arg o "$OLABEL" '.releases[] | select(.label == $o) | .state' <<<"$ST")" = CURRENT ] && [ "$(jq -r --arg l "$LABEL" '.releases[] | select(.label == $l) | .state' <<<"$ST")" = DRAINING ] || { echo "WB3_NOT_DONE: this is not the state SWITCH_REVERTED leaves (old CURRENT, new DRAINING): ask"; exit 1; }
RC=0; RB=$(lc release-switch.mjs rollback --to "$LABEL" --from "$OLABEL" 2>&1) || RC=$?
echo "$RB"
[ "$RC" = 0 ] || { echo "WB3_NOT_DONE: the retry did not finish cleanly (reason or bad above)"; exit 1; }
[ "$(edgekey)" = "200 $KEY" ] || { echo "WB3_NOT_DONE: the edge does not answer from the new release"; exit 1; }
echo WB3_DONE
```

**WB4: when the switch's outcome is unknown, or its last steps failed.** `SWITCH_OUTCOME_UNKNOWN` means the database
write may have landed but the command did not get to its end (a lost ssh session, say); `bad` naming `BACKSTOP` or
`TARGET` means a step after the write failed. If the release table names the new release current, `switch --finish`
runs the steps after the write again (each one repeats safely: edge, the old pair's stop and its record, the backstop,
the boot target, the checks); it never writes the switch itself. If the table still names the old release current, the
write did not land: read the refusal and run SB13 again. After DR6's drained switch, run WB4 with `bash -s -- drained`:
it passes `--old-pair-stopped` to `switch --finish` (the old runner was stopped on purpose there too, as the refusal's
`next` says).

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# WB4: finish a switch whose database write landed. Never writes the switch itself. After DR6: bash -s -- drained.
DRAINED=${1:-}
[ -z "$DRAINED" ] || [ "$DRAINED" = drained ] || { echo "WB4_NOT_DONE: the one argument is drained (after DR6's switch), or none"; exit 1; }
ST=$(lc release-check.mjs status 2>&1) || { echo "$ST"; echo "WB4_NOT_DONE: release-check.mjs status refused, or its bad list names a draining runner stopped with open work (run its next command, then this step again)"; exit 1; }
[ "$(jq -r --arg l "$LABEL" '.releases[] | select(.label == $l) | .state' <<<"$ST")" = CURRENT ] || { echo "WB4_NOT_DONE: the release table does not name $LABEL current: the write did not land (run SB13, or DR6's switch, again after reading its refusal)"; exit 1; }
RC=0; FN=$(lc release-switch.mjs switch --finish --to "$LABEL" --from "$OLABEL" ${DRAINED:+--old-pair-stopped} 2>&1) || RC=$?
echo "$FN"
[ "$RC" = 0 ] || { echo "WB4_NOT_DONE: the finish did not end cleanly (FINISH_EDGE_UNCONFIRMED: nothing was stopped; bad: read it): ask"; exit 1; }
[ "$(jq -r '[.event, .toKey, (.bad | length)] | map(tostring) | join(" ")' <<<"$FN")" = "PREVIEW_RELEASE_SWITCH_FINISHED $KEY 0" ] && [ "$(edgekey)" = "200 $KEY" ] || { echo "WB4_NOT_DONE: the switch is not finished on $KEY"; exit 1; }
[ -z "$DRAINED" ] || echo "drained switch finished: now run DR6's lines from release-retire.mjs mark-retired on"
echo WB4_DONE
```

A `release-switch.mjs` command that refuses `RELEASE_SWITCH_BUSY` with `holderAlive` false left its lock behind (an ssh
drop). When no switch runs (`pgrep -f '[r]elease-switch.mjs'` prints nothing), move the lock aside and run the command
again. The brackets keep the pattern from matching the shell that runs the line itself (run through `bash -c` or ssh,
that shell's own command line holds the plain name, so a plain `pgrep -f release-switch.mjs` always finds a process and
the lock would never move):

```sh
pgrep -f '[r]elease-switch.mjs' || mv /etc/debateai-v3-preview/lifecycle/release-switch.lock "/root/preview-archive/release-switch.lock.stale-$(date -u +%Y%m%dT%H%M%SZ)"
```

### Drained upload on the template layout

**When.** SB4 said `DRAINED_PATH`: a new migration lacks `-- n1: expand` or `-- n1: keeps-verifier`, so the old release
could not run beside the new database (spec §5's escape hatch). Then the upload goes the old way once more, on the
template layout: a quiet moment, the old release stopped with nothing open, a cold copy, the migrations, and a switch
with the old pair already stopped. SB1 to SB4 stand as they are (the names, the staging, the practice, the plan); SB5's
database-ahead file is not made. To change the payment marks on this path, run SB5b right after DR1. To add the
UI-to-API proof on this path, run SB5c right after DR1. To set or change NETOPIA's logo id on this path, run SB5d
right after DR1. To turn team funding on or off, or change its limits, on this path, run SB5e right after DR1. The first time the marks are listed, MT1, PM2 and MT2 ("Payment marks: the files and Caddy's rule")
go after DR1 and SB5b, before DR2. Run BEDROCK_ENV (piece 3) right after DR1 too, and GATEREADY right before the yes
before DR2 ("The Amazon Bedrock gate: removed, and the steps every upload keeps", which also says what runs between SB2
and SB3, and at SB4). Run RETIRED_ENV right after BEDROCK_ENV, and REMOVALSCHECK last before the yes ("The retired
steps' settings and the older grading"); "The order before the yes", below, gives the whole order. On the upload
that brings the OpenAI gate, its section says what runs before SB2 (piece 1 with README-openai.md's install step 3a,
ALERTLIVE, the OpenAI gate's install, key and probe, LINEUPOPENAI, and OPENAIROW in the practice), and adds two steps:
OPENAI_ENV right after RETIRED_ENV, and NANOGPT_OFF right after the switch and the owner's test debate ("The OpenAI
gate: the upload that brings it").

**The order before the yes.** The new API refuses to start without `UI_API_PROOF_PATH` and `RESTORE_FENCE_PATH` in
`api-<LABEL>.env`, and the new website without `DIALECTICAL_UI_API_PROOF_PATH` in `ui-<LABEL>.env`. So on the first
upload that carries them, right after DR1 and in this order: FENCEDIR (H11 step 1: the fence folder and its drop-in),
SB5c (the proof copies and lines), H11 step 2 (the fence line); then BEDROCK_ENV, RETIRED_ENV, OPENAI_ENV (on the upload that brings the OpenAI gate), SB5d (when NETOPIA's logo id is first set or changes), SB5e (when SB3's `NEWNUM` names `teamFunding`) and
MAIN-SITE.md's UNFINISHED. BEDROCK_ENV, RETIRED_ENV and OPENAI_ENV each compare
their file with the copy they take when they run, so they come after the three that add lines. Last, in this order and
right before the yes, so that what they read is fresh: PRECHECK (below), GATEREADY, GATELIVE, AMAZONROWS and
REMOVALSCHECK ("The Amazon Bedrock gate: removed, and the steps every upload keeps", and "The retired steps' settings
and the older grading"). Each one must end with its `_DONE` line before the next. After the switch, AFTERDR6 reads
H11 step 3's `INITIALISED` line.

**How the downtime steps run.** DR2 to DR6, SWAP, the repair blocks below (DBBACK, DR4AGAIN, DR5RESUME, LATELINES,
DR6AGAIN, DR6TAIL), rbD-A and rbD-B run as MAIN-SITE.md's detached run ("How to run a server step"): the step goes on
by itself when the ssh window closes, and everything it prints stays in its log. After a lost window, reconnect, become
root, and read the log: the step went on by itself. Never paste a downtime step a second time without reading its log
first. Which repair block fits which stop is in the table below and under each step; a stop that none of them names
is "stop and ask".

**The owner's yes, fresh in the live chat right before DR2.** It names the downtime, the cold copy, the migrations by
number (and which one is not expand-only), the publish with its delta hash, and the new commit with its release key.
It comes after `PRECHECK_DONE`, `GATEREADY_DONE`, `GATELIVE_DONE`, `AMAZONROWS_DONE` and `REMOVALSCHECK_DONE`, and
says so. On the upload that switches the step before Start on, it also names the debate shape row in the delta (the
start step added, nothing else), the Anthropic gate's four calls at once, and MAIN-SITE.md's count of unfinished
sign-ups. On the upload that brings the OpenAI gate, it also names whether Luna comes through OpenAI (its probe passed)
or the upload goes on without Luna ("If OpenAI's probe fails"), and the notice to OpenAI as a new recipient as that
section says.
When this upload adds the Caddy payment-marks rule, the yes before DR2 names PM2 too, and comes before MT1.
When this upload adds a new AI company, the yes before DR2 also names the Privacy Policy §14 notice and the dated
Register row (§5), as in SB6. When it only lists a company that no line-up seats yet, the yes before DR2 says instead that no notice is owed, and why, and comes after the same five lines, `PRECHECK_DONE`, `GATEREADY_DONE`, `GATELIVE_DONE`, `AMAZONROWS_DONE` and `REMOVALSCHECK_DONE`. When
someone outside the team already has an account then, ask before that yes ("The providers page").
When SB3's `NEWNUM` is not empty, the yes before DR2 names the inputs it names; and, with plans in `LIMITS`, those
plans, and for each one whose limit goes lower or is said to have changed either that nobody holds it or the date the
people on it were told, and for each one whose limit goes higher that the number was checked twice, as in SB6. On this path SB3b (SB3
once more) is for before that yes, and never after DR4 or DR5.

| Step | What | The site | The way back from here | The repair when it stops |
|---|---|---|---|---|
| DR1 | the three env files | up | nothing to undo | – |
| FENCEDIR, SB5c, H11 step 2 | only the first upload that carries them: the fence folder and drop-in, the proof copies, the proof and fence lines | up | nothing to undo (unused files; the ones before are in `$S`) | – |
| MT1, PM2, MT2 | only the first upload that lists the marks: Caddy's rule (see "Payment marks: the files and Caddy's rule") | up (one Caddy restart, about a second) | PM2 puts the old Caddyfile back itself | – |
| PRECHECK | read-only: what the new release, the migrations and the way back need | up | nothing changes | – |
| DR2 | wait for nothing open or waiting; stop the old website and API, then the old runner (nothing open) and the backup timer | **down** | rbD-A | – |
| DR3 | cold copy | down | rbD-A | DBBACK |
| DR4 | migrations | down | **only the cold copy: rbD-B** | DR4AGAIN (only the cases DR4 names) |
| SWAP | only when SB4 said `changed (reviewed)`: the operator tools folder | down | rbD-B | SWAP again |
| DR5 | publish, verify plan, first proof, launch plans, pins, drop-ins, stage | down | rbD-B | DR5RESUME |
| DR6 | the new runner, API and website; the switch with the old pair stopped; the old release marked retired (the downtime ends) | up | rbD-B | DR6AGAIN first, then LATELINES, FENCEDIR, or RETIRED_ENV and REMOVALSCHECK, as MAIN-SITE.md's stage table names them, then DR6; after the switch wrote: WB4 with `drained`, then DR6TAIL |
| AFTERDR6 | read-only: the state after the switch | up | – | – |
| AGAINSAME | only for a second attempt with the same names file, after rbD-A or rbD-B | up | nothing to undo (files move into `$S`) | – |

**Once real payments are on** (`PREVIEW_LIVE_PAYMENTS` in the API file: `deploy/preview-auth-dev/v1/MAIN-SITE.md` part
7), two more rules hold. While they are on, keep the site password on from DR2 until SB13b has passed, so nobody can
pay while the upload may still be undone: if the site is open, put the password back before the upload starts
(MAIN-SITE.md PWON, 8.4). And if real payments were on at any time since DR3, even if they are closed again now, run
MAIN-SITE.md's LIVEAFTER (7.12) before you choose rbD-B: rbD-B puts back DR3's cold copy, so it would lose every real
payment, NETOPIA notice, invoice and credit note written since then, while the cards stay charged and the documents
stay issued. If LIVEAFTER does not end with `LIVEAFTER_DONE`, never run rbD-B: fix forward, and ask.

**While MAIN-SITE.md's 6b is open** (`PREVIEW_ASKS_OPEN_TO=everyone-with-listed-buyers`: the site open before real
payments, buying only for the accounts on the team line; or its 8.1b, the same value with real payments), DR1's
`derive` copies the value and the team line into the new release's files, and its SAME checks hold both releases to
the same value and the same list; never change the list (MAIN-SITE.md's BUYERS, and additions on its Team page's
list) from SB3 on. Run MAIN-SITE.md's PWON before DR2: the
site is down from DR2 to DR6 anyway, and rbD-B would lose everything strangers write after DR3. rbD-B to a release
older than the one that brought 6b needs MAIN-SITE.md's ASKS_CLOSE first (an older API refuses the value, and lets any
signed-in account buy on NETOPIA's sandbox). After SB13b, edit the first line of MAIN-SITE.md's names file, run its
PWOFF1, the hand edit and PWOFF2 again, then its OPENCHECK.

**While publishing is on** (MAIN-SITE.md 5.9: `PUBLICATION_ENABLED=true` and the corpus key's, the key store's and
the clean-up login's lines in the API file), DR1's `derive` copies the four lines into the new release's file
unchanged, PRECHECK prints `publication state A`, and the new API's first start at DR6 uses the same key, store and
login. No SAME check compares these lines: never change them during an upload (MAIN-SITE.md's PUBON and PUBOFF run
only outside one). This path has no online backup (SB7), and the cold copy and the nightly backup hold the database
only: run MAIN-SITE.md's PUBBACKUP in the preparation, before SB1, so the keys of the debates published since its last
run are in a backup. rbD-B puts back DR3's database only: what went public, was hidden or came down since then is lost
from it while the key store keeps its files, and the restore fence holds the public library until the owner releases
it (H11 step 4). Ask before rbD-B when anything went public since DR3 (MAIN-SITE.md 5.9a).

#### DR1. The three env files

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# DR1: api-, ui- and runner-<LABEL>.env from the old release's files, and the SAME checks of both releases. No database-ahead file.
for SVC in api ui runner; do [ ! -e "$E/$SVC-$LABEL.env" ] || { echo "DR1_NOT_DONE: $E/$SVC-$LABEL.env exists (look first)"; exit 1; }; done
for SVC in api ui runner; do
  W=$(lc release-env.mjs derive --service "$SVC" --from "$E/$SVC-$OLABEL.env" --label "$LABEL" --slot "$SLOT" --release-key "$KEY" 2>&1) || { echo "$W"; echo "DR1_NOT_DONE: derive refused the $SVC file (reason above)"; exit 1; }
  echo "$W"
  [ "$(jq -r '[.event, .label, .releaseKey] | map(tostring) | join(" ")' <<<"$W")" = "PREVIEW_RELEASE_ENV_WRITTEN $LABEL $KEY" ] || { echo "DR1_NOT_DONE: the $SVC file is not this release's"; exit 1; }
done
lc release-env.mjs same --labels "$OLABEL,$LABEL" --slots "$OSLOT,$SLOT" || { echo "DR1_NOT_DONE: a SAME check is BAD (above)"; exit 1; }
echo DR1_DONE
```

The first release that carries NV-07 also needs H11 step 2 after this step and before DR5. On the first upload that
carries the proof and the fence, the order after DR1 is FENCEDIR (H11 step 1), SB5c, H11 step 2, then BEDROCK_ENV,
RETIRED_ENV, OPENAI_ENV on the upload that brings the OpenAI gate, and SB5d when this upload needs it, then PRECHECK, GATEREADY, GATELIVE, AMAZONROWS and REMOVALSCHECK ("The
order before the yes", above).

#### PRECHECK. Everything that can be read with the site up, right before the yes

It only reads, and it runs right before GATEREADY, GATELIVE, AMAZONROWS and REMOVALSCHECK, after every step that writes the new release's env
files. It asks, with the site still up, what DR2 to DR6 and the way back will need: the three new env files (root's
`0640`, no key twice) and the old release's files as SB1 copied them; the UI-to-API proof lines and copies (SB5c); the
fence line, folder and drop-in (FENCEDIR, H11 step 2), read for the upload it is: on the first upload with the fence
(the old release's api file has no `RESTORE_FENCE_PATH` line) the folder FENCEDIR made, still empty; on every later
upload the old API's own fence file in it (a plain `0600` file of the API's user, not empty) and the database's fence
row (a token, no public hold, moved on in the last three minutes while the old API runs); that no key store or key file
folder sits at or above the fence folder (the new API refuses that, `restore-fence-path`); the publication settings'
state (`A` with `PUBLICATION_ENABLED=true`, once MAIN-SITE.md 5.9 switched publishing on and DR1 copied its four
lines; `C` without both path lines, before it: nothing new can refuse; `B`, both paths without the true line, as MAIN-SITE.md's PUBOFF
leaves the file once a debate was public: stop, the corpus key, the store and the cleanup login need a reviewed check
first); the database folder (no link
in or around it, no extra tablespace) and the free space DR3 needs; migration 0178, read from the ledger: while it is
not there, the four functions it asks about (the three that must share the ledger's owner, and the one whose owner must
be a superuser) and that no schema `erasure_reconcile` exists; once it is there, that the schema `erasure_reconcile`
exists, that it and the two functions 0178 made in it with the ledger's owner keep that owner (the runner checks 0178's
recorded evidence again at DR4), and that the fence's settle function keeps a superuser owner; that none of the API's,
the runner's and the scheduler's logins has a connection limit
(other logins, such as Hatchet's, the migrator's and the staff readiness writer's, have theirs on purpose and are not
read); that no session has sat idle in a transaction for a minute; that the Terms and the Privacy Policy of this release
carry the right effective day (today, Bucharest, for a version the live release does not carry yet; the day it has in
the live release for one it does, the rule `legal:redate` follows); that Caddy serves the payment marks when the new ui
file names them (DR5's own test); that SB3's plan, proposal, ledger, register and active settings version are still the
ones SB3 read; and that the release lock still has room for DR5's pin (SB4's room check, read again). It prints names,
counts, `same`, `DIFFERENT` and states, never a value or a path of a key.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# PRECHECK: read-only, right before GATEREADY, GATELIVE, AMAZONROWS, REMOVALSCHECK and the yes before DR2. What the new release, the migrations and the way back need, read with the site up. Prints names, counts and states; no value.
A=$E/api-$LABEL.env; U=$E/ui-$LABEL.env; PRF=/etc/debateai-v3-preview/ui-api-proof; FENCE=/var/lib/debateai-v3-preview/api/restore-fence/fence; PGP=/var/lib/postgresql/18
for SVC in api ui runner; do [ -f "$E/$SVC-$LABEL.env" ] || { echo "PRECHECK_NOT_DONE: $SVC-$LABEL.env does not exist (DR1 first)"; exit 1; }; done
BAD=''; bad() { echo "BAD ($1): $2"; case " $BAD " in *" $1 "*) ;; *) BAD="$BAD $1";; esac; }
# The env files.
for F in "$A" "$U" "$E/runner-$LABEL.env"; do [ "$(stat -c '%a %U' "$F")" = "640 root" ] || bad env-files "${F##*/} is not root's 0640 file"; [ -z "$(grep -oE '^[A-Z_][A-Z0-9_]*=' "$F" | sort | uniq -d)" ] || bad env-files "${F##*/} names a key twice"; done
for SVC in api ui runner; do cmp -s "$S/$SVC-$OLABEL.env.before" "$E/$SVC-$OLABEL.env" || bad env-files "$SVC-$OLABEL.env moved since SB1 (the way back starts the old release from it)"; done
echo "env files: read"
# The UI-to-API proof (SB5c).
UU=$(systemctl show -p User --value "debateai-preview-ui@$OLABEL")
[ "$(grep -c '^UI_API_PROOF_PATH=' "$A" || true)" = 1 ] && grep -qxF "UI_API_PROOF_PATH=$PRF/api/proof.secret" "$A" || bad proof "api-$LABEL.env does not hold UI_API_PROOF_PATH exactly once (SB5c)"
[ "$(grep -c '^DIALECTICAL_UI_API_PROOF_PATH=' "$U" || true)" = 1 ] && grep -qxF "DIALECTICAL_UI_API_PROOF_PATH=$PRF/ui.secret" "$U" || bad proof "ui-$LABEL.env does not hold DIALECTICAL_UI_API_PROOF_PATH exactly once (SB5c)"
[ -n "$UU" ] && [ "$(stat -c '%a %U' "$PRF/ui.secret" 2>/dev/null || true)" = "400 $UU" ] && [ "$(stat -c '%a %U' "$PRF/api/proof.secret" 2>/dev/null || true)" = "600 $AU" ] && [ "$(stat -c '%a %U' "$PRF/api" 2>/dev/null || true)" = "700 $AU" ] && cmp -s "$PRF/ui.secret" "$PRF/api/proof.secret" || bad proof "a proof copy is missing, the two differ, or a copy or its folder has the wrong mode or owner (SB5c)"
echo "proof: read"
# The restore fence (FENCEDIR, H11 step 2), and no key store or key file folder at or above its folder. The old
# release's api file says which upload this is. Without a RESTORE_FENCE_PATH line it is the first upload with the fence:
# FENCEDIR made the folder and left it empty. With one, the old API runs with the fence: its own 0600 file sits in the
# folder (a token it rewrites every minute, in step with the database's row), and FENCEDIR and H11 step 2 do not run
# again. Never empty, delete or rewrite that file to make this check pass: an empty file is the restore mark and a
# missing one does not match the row, so the new API would sign everyone out and hold the public library at its first
# start (RESTORE_REVOKED), and a file not the API's own 0600 file stops it (RESTORE_FENCE_FILE_INSECURE).
if grep -q '^RESTORE_FENCE_PATH=' "$E/api-$OLABEL.env"; then FOLD=yes; FH11='DR1 copies it from the old api file: ask'; FDIR='ask: FENCEDIR runs only before the first upload with the fence'; else FOLD=no; FH11='H11 step 2'; FDIR='FENCEDIR'; fi
echo "fence: the old release's api file names RESTORE_FENCE_PATH: $FOLD ($([ "$FOLD" = yes ] && echo 'a later upload: the old API keeps the fence file' || echo 'the first upload with the fence: the folder is empty'))"
[ "$(grep -c '^RESTORE_FENCE_PATH=' "$A" || true)" = 1 ] && grep -qxF "RESTORE_FENCE_PATH=$FENCE" "$A" || bad fence "api-$LABEL.env does not hold RESTORE_FENCE_PATH exactly once ($FH11)"
if [ "$FOLD" = no ]; then
  [ "$(stat -c '%a %U %G' "${FENCE%/*}" 2>/dev/null || true)" = "700 $AU $AGRP" ] && [ ! -e "$FENCE" ] || bad fence "the fence folder is not the API's empty 0700 folder (FENCEDIR)"
else
  [ "$(stat -c '%a %U %G' "${FENCE%/*}" 2>/dev/null || true)" = "700 $AU $AGRP" ] && [ -f "$FENCE" ] && [ "$(stat -c '%a %U' "$FENCE" 2>/dev/null || true)" = "600 $AU" ] && [ -s "$FENCE" ] || bad fence "the fence folder is not the API's 0700 folder, or the fence file in it is missing, empty, not a plain file, or not the API's 0600 file: leave it as it is and ask"
  OAPI=$(systemctl is-active "debateai-preview-api@$OLABEL" 2>/dev/null || true)
  FROW=$(psqlq "SELECT CASE WHEN fence_token IS NULL THEN 'no' ELSE 'yes' END||' '||CASE WHEN public_hold_since IS NULL THEN 'no' ELSE 'yes' END||' '||CASE WHEN now() - interval '3 minutes' < advanced_at THEN 'yes' ELSE 'no' END FROM identity.restore_fence WHERE singleton" || echo unread)
  read -r FTOK FHOLD FMOVED <<<"$FROW"
  echo "fence row: token ${FTOK:-unread}; public hold ${FHOLD:-unread}; moved on in the last three minutes ${FMOVED:-unread}; the old API ${OAPI:-unread}"
  [ "$OAPI" = active ] && [ "${FTOK:-} ${FHOLD:-} ${FMOVED:-}" = 'yes no yes' ] || bad fence "the old API is not running, or the database's fence row holds no token, holds the public library, or has not moved on in three minutes (H11 step 4 reads a hold): ask"
fi
cmp -s "$CAPI/dialectical-engine/deploy/preview-auth-dev/v1/debateai-preview-api-restore-fence.conf" /etc/systemd/system/debateai-preview-api@.service.d/zzzzzzzzzz-fence-restore.conf && systemctl show -p ReadWritePaths "debateai-preview-api@$OLABEL" | grep -qF -- "-${FENCE%/*}" || bad fence "the fence drop-in is not this release's, or the API's unit does not list the folder ($FDIR)"
NO=0
for K in USER_DEK_STORE_PATH PUBLICATION_KEY_STORE_PATH AUDIT_KEY_STORE_PATH DATA_EXPORT_STORE_PATH BILLING_NOTICE_SPOOL_PATH; do V=$(sed -n "s/^$K=//p" "$A"); [ -n "$V" ] || continue; case "${FENCE%/*}/" in "${V%/}"/*) echo "OVERLAP $K"; NO=$((NO + 1));; esac; done
for K in KEK_PATH BLIND_INDEX_KEY_PATH AUDIT_SOURCE_IP_SALT_PATH SUPPORT_KEK_PATH RECORDS_KEY_PATH CORPUS_KEK_PATH CONTENT_BLIND_INDEX_KEY_PATH KEK_PREVIOUS_PATH CORPUS_KEK_PREVIOUS_PATH SUPPORT_KEK_PREVIOUS_PATH NETOPIA_API_KEY_PATH NETOPIA_IPN_KEYS_PATH QUADERNO_API_KEY_PATH SMARTBILL_CREDENTIALS_PATH OWNER_REPORT_EMAIL_PATH; do V=$(sed -n "s/^$K=//p" "$A"); [ -n "$V" ] || continue; KD=$(dirname "$V"); case "${FENCE%/*}/" in "${KD%/}"/*) echo "OVERLAP $K"; NO=$((NO + 1));; esac; done
echo "key places at or above the fence folder: $NO"
[ "$NO" = 0 ] || bad key-places "a key store or a key file's folder is the fence folder or above it (the OVERLAP lines): a reviewed move first"
# Publication: A, B or C.
PE=$(grep -c '^PUBLICATION_ENABLED=true$' "$A" || true); PK=$(grep -c '^CORPUS_KEK_PATH=' "$A" || true); PS=$(grep -c '^PUBLICATION_KEY_STORE_PATH=' "$A" || true); PC=$(grep -c '^PUBLICATION_CLEANUP_DATABASE_URL=' "$A" || true)
if [ "$PE" = 1 ]; then PSTATE=A; elif [ "$PK" -ge 1 ] && [ "$PS" -ge 1 ]; then PSTATE=B; else PSTATE=C; fi
echo "publication state $PSTATE (lines: PUBLICATION_ENABLED=true $PE, CORPUS_KEK_PATH $PK, PUBLICATION_KEY_STORE_PATH $PS, PUBLICATION_CLEANUP_DATABASE_URL $PC)"
[ "$PSTATE" != B ] || bad publication "state B: the corpus key, the publication store and the cleanup login would start for the first time at DR6: a reviewed check first"
# The database folder and the space DR3 needs.
NL=$(find "$PGP/v3-preview" -type l | grep -c . || true); NT=$(psqlq "SELECT count(*) FROM pg_tablespace WHERE spcname NOT IN ('pg_default','pg_global')" || echo unread)
SIZE=$(du -sm "$PGP/v3-preview" 2>/dev/null | cut -f1 || true); AVAIL=$(df --output=avail -BM / | tail -1 | tr -dc 0-9)
[ -n "$SIZE" ] || { bad space "the data folder's size is unread"; SIZE=0; }
echo "data folder: $SIZE MB, links in it $NL, extra tablespaces $NT; free $AVAIL MB"
[ ! -L "$PGP/v3-preview" ] && ! findmnt -n "$PGP/v3-preview" > /dev/null && [ "$NL" = 0 ] && [ "$NT" = 0 ] || bad data-folder "the data folder is a link or a mount point, holds a link, or the cluster has another tablespace: DR3's copy would miss it"
[ "$AVAIL" -gt $((SIZE * 2 + 2048)) ] || bad space "not enough free space for DR3's copy"
# The database: migration 0178 (read from the ledger), the logins' connection limits, open transactions. While 0178 is
# not in the ledger, DR4 runs it, and it asks once: three functions that share the ledger's owner, one whose owner is a
# superuser, and no schema erasure_reconcile before it makes one. Once 0178 is in the ledger it never asks that again;
# the runner instead compares 0178's recorded evidence at every migrate (DR4 too), which names the schema
# erasure_reconcile, its owner and the functions in it. So after it, the schema must be there, it and the two functions
# 0178 made in it under the ledger's owner keep that owner, and the fence's settle, which 0178 gave a superuser owner
# because a detected restore revokes staff sessions and closes recoveries, keeps one.
M178=$(psqlq "SELECT count(*) FROM public.debateai_schema_migration WHERE name = '0178_security_fixes_run3.sql'" || echo unread)
echo "migration 0178 in the ledger: $([ "$M178" = 0 ] && echo no || { [ "$M178" = 1 ] && echo yes || echo unread; })"
if [ "$M178" = 0 ]; then
  OWN=$(psqlq "SELECT p.oid::regprocedure||' '||CASE WHEN p.proowner = (SELECT relowner FROM pg_class WHERE oid = 'public.debateai_schema_migration'::regclass) THEN 'same' ELSE 'DIFFERENT' END FROM pg_proc p WHERE p.oid IN (to_regprocedure('core.claim_run_key_provision_cleanup(integer)'), to_regprocedure('core.prepare_private_run_erasure(uuid,uuid,uuid,uuid,text)'), to_regprocedure('core.private_erasure_run_chain(uuid)')) ORDER BY 1" || echo unread)
  echo "$OWN" | sed 's/^/owner against the ledger owner: /'
  [ "$(grep -c ' same$' <<<"$OWN" || true)" = 3 ] || bad database-roles "a function 0178 checks is missing, or its owner is not the ledger's owner"
  [ "$(psqlq "SELECT coalesce((SELECT r.rolsuper FROM pg_proc p JOIN pg_roles r ON r.oid = p.proowner WHERE p.oid = to_regprocedure('identity.authenticate_session_t9(text,text,timestamptz,timestamptz)'))::text, 'missing')" || true)" = true ] || bad database-roles "identity.authenticate_session_t9's owner is not a superuser (0178 refuses RESTORE_FENCE_OWNER_NOT_SUPERUSER)"
  [ "$(psqlq "SELECT to_regnamespace('erasure_reconcile') IS NULL" || true)" = t ] || bad database-roles "a schema erasure_reconcile exists already (0178 makes it)"
elif [ "$M178" = 1 ]; then
  [ "$(psqlq "SELECT to_regnamespace('erasure_reconcile') IS NOT NULL" || true)" = t ] || bad database-roles "0178 is in the ledger and the schema erasure_reconcile is missing (0178's recorded evidence names it; every migrate, DR4 too, checks it again)"
  OWN=$(psqlq "SELECT o FROM (SELECT 'schema erasure_reconcile '||CASE WHEN n.nspowner = (SELECT relowner FROM pg_class WHERE oid = 'public.debateai_schema_migration'::regclass) THEN 'same' ELSE 'DIFFERENT' END FROM pg_namespace n WHERE n.oid = to_regnamespace('erasure_reconcile') UNION ALL SELECT p.oid::regprocedure||' '||CASE WHEN p.proowner = (SELECT relowner FROM pg_class WHERE oid = 'public.debateai_schema_migration'::regclass) THEN 'same' ELSE 'DIFFERENT' END FROM pg_proc p WHERE p.oid IN (to_regprocedure('erasure_reconcile.claim_run_key_provision_cleanup(integer)'), to_regprocedure('erasure_reconcile.prepare_private_run_erasure(uuid,uuid,uuid,uuid,text)'))) AS x(o) ORDER BY 1" || echo unread)
  echo "$OWN" | sed 's/^/owner against the ledger owner: /'
  [ "$(grep -c ' same$' <<<"$OWN" || true)" = 3 ] || bad database-roles "the schema erasure_reconcile or a function 0178 made in it is missing, or its owner is not the ledger's owner (0178's recorded evidence names that owner; DR4 checks it again)"
  [ "$(psqlq "SELECT coalesce((SELECT r.rolsuper FROM pg_proc p JOIN pg_roles r ON r.oid = p.proowner WHERE p.oid = to_regprocedure('identity.restore_fence_settle_v1(text,text)'))::text, 'missing')" || true)" = true ] || bad database-roles "identity.restore_fence_settle_v1's owner is not a superuser (a detected restore could not revoke staff sessions or close recoveries)"
else
  bad database-roles "the ledger's row for 0178 is unread"
fi
CL=$(psqlq "SELECT coalesce(string_agg(rolname, ' ' ORDER BY rolname), '') FROM pg_roles WHERE rolcanlogin AND rolconnlimit <> -1 AND (rolname LIKE 'debateai_prod_api%' OR rolname LIKE 'debateai_prod_runner%' OR rolname LIKE 'debateai_prod_scheduler%')" || echo unread)
echo "connection limits of the API, runner and scheduler logins: ${CL:-no limit set}"
[ -z "$CL" ] || bad database-roles "these API, runner or scheduler logins have a connection limit: $CL"
IT=$(psqlq "SELECT count(*)||' '||coalesce(string_agg(DISTINCT coalesce(application_name, ''), ','), '') FROM pg_stat_activity WHERE datname = 'debateai' AND state LIKE 'idle in transaction%' AND state_change < now() - interval '1 minute'" || echo unread)
echo "sessions idle in a transaction for a minute or more: $IT"
[ "${IT%% *}" = 0 ] || bad open-transactions "a session sits in an open transaction: close it (DR4 would wait on it)"
# The legal texts' day, by legal:redate's rule. A text whose current version is in the live release (an archive copy of
# that version in OREV's commit, read in the reference clone) keeps the day it has there; any other text takes today.
DAY=$(LC_ALL=C TZ=Europe/Bucharest date +'%-d %B %Y'); LM=$CUI/dialectical-engine/packages/legal-manifest/src/manifest.json
for KT in TERMS:terms-of-service PRIVACY:privacy-policy; do
  K=${KT%%:*}; T=${KT#*:}; TX=$CUI/dialectical-engine/apps/ui/legal/en/$T.md
  V=$(sed -n 's/^\*\*Version \([0-9][0-9.]*\) · Effective .*/\1/p' "$TX" | head -n 1 || true)
  PS=$(jq -r --arg k "$K" --arg v "$V" '(.archive[$k] // {})[][] | select(.version == $v) | .path' "$LM") || { bad legal-date "the new release's legal manifest is unread"; PS=''; }
  IN=no; for P in $PS; do if git -C "$ART/source-reference" cat-file -e "$OREV:dialectical-engine/$P" 2>/dev/null; then IN=yes; fi; done
  if [ "$IN" = yes ]; then
    WANT=$(git -C "$ART/source-reference" show "$OREV:dialectical-engine/apps/ui/legal/en/$T.md" 2>/dev/null | sed -n "s/^\*\*Version $V · Effective \([0-9]\{1,2\} [A-Z][a-z]* [0-9]\{4\}\) · .*/\1/p" | head -n 1 || true)
    echo "legal day: $T ${V:-unread}, in the live release, keeps ${WANT:-unread}"
    [ -n "$WANT" ] && grep -qF "Effective $WANT " "$TX" || bad legal-date "the $T text ${V:-unread} is in the live release, and this release does not keep the day it has there (${WANT:-unread})"
  else
    echo "legal day: $T ${V:-unread}, new in this release, takes $DAY"
    grep -qF "Effective $DAY " "$TX" || bad legal-date "the $T text ${V:-unread} is new in this release and does not carry today's day ($DAY): it must be re-dated before SB1 (The legal texts' day)"
  fi
done
# The payment marks (DR5's own test).
if grep -q '^PAYMENT_MARKS_AVAILABLE=' "$E/ui-$LABEL.env"; then grep -qF '@paymentMarks path /payment-marks/netopia.svg /payment-marks/visa.svg /payment-marks/mastercard.svg' "$C" || bad payment-marks "ui-$LABEL.env names payment marks but Caddy does not serve them: DR5 would stop"; fi
# SB3's plan, the database and the settings as SB1 and SB3 read them; no earlier cold copy.
sha256sum -c --quiet "$S/plan-proposal.sha256" && cmp -s "$ART/native-plan-plan.json" "$NP" && cmp -s "$S/native-plan.before.json" "$ONP" || bad plan "SB3's plan or proposal changed, it is not in this release's native-plan file, or the old verify plan moved"
[ "$(psqlq "SELECT count(*)||'|'||max(name) FROM public.debateai_schema_migration")" = "$(cat "$S/ledger-before")" ] && [ "$(psqlq "SELECT register_version FROM register.register_version ORDER BY register_version DESC LIMIT 1")" = "$(cat "$S/register-before")" ] || bad plan "the ledger or the register moved since SB1"
AP=$(activev 2>/dev/null || true)
[ "$AP" = "$(cat "$S/active-before")" ] && [ "$AP" = "$(jq -r .baseRegisterVersion "$ART/register-proposal.json")" ] || bad settings "settings were activated since SB3, or the active version is unread"
[ ! -e "$S/pg18-cold.sha256" ] || bad earlier-attempt "an earlier cold copy is in S (AGAINSAME first)"
# Room in the release lock for DR5's pin, as SB4 reads it.
RMX=$(sed -n 's/^const MAX_RELEASES = \([1-9][0-9]*\);.*$/\1/p' "$CAPI/dialectical-engine/deploy/preview-lifecycle/v1/prestart.mjs"); RLN=$(jq -r '.releases | length' "$LOCK")
echo "release lock: $RLN of ${RMX:-unread} releases"
[ -n "$RMX" ] && { [ "$(jq -r --arg l "$LABEL" '.releases | has($l)' "$LOCK")" = true ] || [ "$RLN" -lt "$RMX" ]; } || bad release-lock "the release lock has no room for this release's pin at DR5: SB4 names the retired release SB15 may archive first"
# When the system's own daily upgrade next runs (read only; the yes is not given within the hour before it).
UP=$(systemctl list-timers apt-daily-upgrade.timer --no-legend 2>/dev/null | awk 'NR == 1 { print $1, $2, $3, $4 }' || true)
echo "the system's daily upgrade next runs: ${UP:-not scheduled}"
[ -z "$BAD" ] || { echo "PRECHECK_NOT_DONE:$BAD (the BAD lines above); nothing changed and the site is up: no yes; ask"; exit 1; }
echo PRECHECK_DONE
```

What to expect: the read lines above; the `fence:` line, which says which upload it read (`no`: the first upload with
the fence, its folder still empty; `yes`: a later upload, where the old API keeps its fence file), and on a later upload
`fence row: token yes; public hold no; moved on in the last three minutes yes; the old API active`; `key places at or
above the fence folder: 0`; `publication state A` (publishing on, MAIN-SITE.md 5.9) or `C` (before it); `migration 0178
in the ledger: no` with three `owner against the ledger owner: core.… same` lines, or `yes` with three such lines for
`erasure_reconcile.claim_run_key_provision_cleanup(integer)`, `erasure_reconcile.prepare_private_run_erasure(…)` and
`schema erasure_reconcile`; `connection limits of the API, runner and scheduler logins: no limit set`; `sessions idle in
a transaction for a minute or more: 0`; the time the system's daily upgrade next runs; and then `PRECHECK_DONE`. Do not
give the yes within an hour before that upgrade time: an upgrade during the downtime can restart Docker or the database
under DR3 to DR6 (DR2 also refuses to start while one runs). On `PRECHECK_NOT_DONE` the last line names each subject
that is not ready, and a `BAD (<subject>)` line above it says what. Nothing has changed and the site is up: give no yes.
`proof` and `payment-marks` name the step that makes them (SB5c, PM2). `fence` does too on the first upload with the
fence (FENCEDIR or H11 step 2); before the launch plans exist those steps can still run. On a later upload neither runs
(FENCEDIR refuses a folder with the fence file in it, and H11 step 2 a file that has the line already), so a `fence`
line there means stop and ask: a missing, empty or foreign fence file, or a fence row that holds the library or has
stopped moving, would make the new API sign everyone out and hold the public library at its first start, or refuse to
start. Never empty, delete or rewrite the fence file to make PRECHECK pass: an empty file is the restore mark, and a
missing one reads as a restore. `database-roles` on a database 0178 has not reached means DR4 would refuse it; once
0178 is in the ledger, a missing schema `erasure_reconcile` or a changed owner means DR4's check of 0178's recorded
evidence would refuse: stop and ask either way. `legal-date` means a text with a new version
does not carry the upload day, or a text the live release already carries does not keep its day there: stop, a new
day needs a new commit ("The legal texts' day", before SB1). The `legal day:` lines say how each text was read.
`open-transactions` names the program that holds the transaction: close it, then PRECHECK again. `release-lock`: run SB4
again (with the lock full it stops before the release check and names the retired release to archive), then SB15 with
that label on the owner's yes, then PRECHECK again. Every other subject: stop and ask; it is a reviewed step before any
upload.

#### DR2. The downtime starts: nothing open, the old release stopped

The old website and API stop first (no new debate can be admitted), then the old runner, but only once none of its work
is READY or CLAIMED: it is the drained path's one planned runner stop, with nothing to do. The settings guard of DR6
runs here too, before the downtime starts: when settings were activated since SB3, DR2 stops with nothing stopped (a new
plan from SB3 and a new yes), instead of DR6 stopping later with the site down.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# DR2: DOWNTIME START. Guards first, then the old website and API, the old runner (zero open work) and the backup timer.
[ "$(psqlq "SELECT count(*) FROM core.work_item WHERE state IN ('READY', 'CLAIMED')")" = 0 ] || { echo "DR2_NOT_DONE: a debate is queued or running (nothing was stopped)"; exit 1; }
[ "$(psqlq "SELECT count(*) FROM core.run_waiting_v")" = 0 ] || { echo "DR2_NOT_DONE: a debate is waiting in line (nothing was stopped): ask"; exit 1; }
[ "$(gs "$GD" "$PD" | jq -r .in_flight)" = 0 ] && [ "$(gs "$GAN" "$PAN" | jq -r .in_flight)" = 0 ] || { echo "DR2_NOT_DONE: a gate has a call in flight (nothing was stopped)"; exit 1; }
[ "$(lc release-check.mjs status | jq -r --arg o "$OLABEL" '.releases[] | select(.label == $o) | .state')" = CURRENT ] || { echo "DR2_NOT_DONE: the old release is not current (nothing was stopped)"; exit 1; }
[ ! -e "$S/pg18-cold.sha256" ] || { echo "DR2_NOT_DONE: an earlier cold copy exists in S (nothing was stopped): AGAINSAME first"; exit 1; }
! pgrep -f '[/]usr/bin/unattended-upgrade' > /dev/null || { echo "DR2_NOT_DONE: an unattended upgrade of the system runs now (nothing was stopped): wait until it has finished, then DR2 again"; exit 1; }
AVN=$(activev) || { echo "DR2_NOT_DONE: settings-version.mjs status refused (nothing was stopped): ask"; exit 1; }
[ "$AVN" = "$(cat "$S/active-before")" ] && [ "$AVN" = "$(jq -r .baseRegisterVersion "$ART/register-proposal.json")" ] || { echo "DR2_NOT_DONE: settings were activated since SB3 (active $AVN; nothing was stopped): a new plan from SB3 and a new yes"; exit 1; }
date -u +%s >> "$S/downtime-start-epoch"; echo "DOWNTIME START $(date -u)"
systemctl stop "debateai-preview-ui@$OLABEL" "debateai-preview-api@$OLABEL" debateai-preview-backup.timer || { echo "DR2_NOT_DONE: the stop of the old pair failed"; exit 1; }
for U in "debateai-preview-ui@$OLABEL" "debateai-preview-api@$OLABEL" debateai-preview-backup.timer; do case "$(systemctl is-active "$U" || true)" in inactive|failed) ;; *) echo "DR2_NOT_DONE: $U is still running"; exit 1;; esac; done
[ "$(psqlq "SELECT count(*) FROM core.work_item WHERE state IN ('READY', 'CLAIMED')")" = 0 ] && [ "$(psqlq "SELECT count(*) FROM core.run_waiting_v")" = 0 ] || { echo "DR2_NOT_DONE: a debate was admitted during the stop; the old runner keeps running: ask (rbD-A starts the pair again)"; exit 1; }
systemctl stop "debateai-preview-runner@$OLABEL" || { echo "DR2_NOT_DONE: the stop of the old runner failed"; exit 1; }
case "$(systemctl is-active "debateai-preview-runner@$OLABEL" || true)" in inactive|failed) ;; *) echo "DR2_NOT_DONE: the old runner is still running"; exit 1;; esac
CC=x; for i in $(seq 1 15); do CC=$(psqlq "SELECT count(*) FROM pg_stat_activity WHERE datname='debateai' AND backend_type='client backend' AND pid<>pg_backend_pid()"); [ "$CC" = 0 ] && break; sleep 2; done
[ "$CC" = 0 ] || { echo "DR2_NOT_DONE: $CC database client(s) still connected"; exit 1; }
echo DR2_DONE
```

If DR2 stops with `a debate was admitted during the stop`, the old website and API are stopped and the old runner
keeps running, on purpose: never restart or stop the old runner by hand. rbD-A starts the old website and API again
and sees that the old runner never stopped.

#### DR3. The cold copy

B2 on the template layout (`max_connections` is already 320 since T). Before its stop it records the two folders'
mode and owner in `$S/pg18-modes`, which rbD-B reads. Every stop after its `systemctl stop` line leaves the database
side stopped or partly up, and says so: then DBBACK (below), never DR3 again before DBBACK has run.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# DR3: stop the gateway, Hatchet, PostgreSQL; tar the data folder and its config into S; check; start them again.
PGP=/var/lib/postgresql/18; SOCK=/run/debateai-v3-preview/postgresql
LEDGER0=$(cat "$S/ledger-before"); REG0=$(cat "$S/register-before")
for U in "runner@$OLABEL" "ui@$OLABEL" "api@$OLABEL" "runner@$LABEL" "ui@$LABEL" "api@$LABEL"; do case "$(systemctl is-active "debateai-preview-$U" || true)" in inactive|failed) ;; *) echo "DR3_NOT_DONE: $U is running (DR2 first)"; exit 1;; esac; done
[ "$(psqlq "SELECT count(*) FROM pg_stat_activity WHERE datname='debateai' AND backend_type='client backend' AND pid<>pg_backend_pid()")" = 0 ] || { echo "DR3_NOT_DONE: database clients connected"; exit 1; }
[ ! -e "$S/pg18-v3-preview-cold.tgz" ] && [ ! -e "$S/pg18-v3-preview-config.tgz" ] && [ ! -e "$S/pg18-cold.sha256" ] || { echo "DR3_NOT_DONE: an earlier cold copy exists in S: never go on to DR4 with an earlier copy. After a DR3 of this downtime that stopped: DBBACK; before a second attempt: AGAINSAME (look first)"; exit 1; }
[ "$(psqlq "SELECT count(*)||'|'||max(name) FROM public.debateai_schema_migration")" = "$LEDGER0" ] && [ "$(psqlq "SELECT register_version FROM register.register_version ORDER BY register_version DESC LIMIT 1")" = "$REG0" ] || { echo "DR3_NOT_DONE: the ledger or the register moved since SB1"; exit 1; }
SIZE=$(du -sm "$PGP/v3-preview" 2>/dev/null | cut -f1 || true); AVAIL=$(df --output=avail -BM / | tail -1 | tr -dc 0-9)
[ -n "$SIZE" ] || { echo "DR3_NOT_DONE: the data folder's size is unread (nothing was stopped): run DR3 again; then ask"; exit 1; }
[ "$AVAIL" -gt $((SIZE * 2 + 2048)) ] || { echo "DR3_NOT_DONE: not enough free space for the copy"; exit 1; }
CID0=$(docker ps -q --no-trunc --filter label=com.docker.compose.project=debateai-v3-preview --filter label=com.docker.compose.service=hatchet-lite || true)
IP0=$(docker inspect "$CID0" --format '{{(index .NetworkSettings.Networks "debateai-v3-preview-internal").IPAddress}}' 2>/dev/null || true)
[ -n "$CID0" ] && [ -n "$IP0" ] || { echo "DR3_NOT_DONE: the Hatchet container or its address is unread"; exit 1; }
M1=$(stat -c '%a %U:%G' "$PGP/v3-preview") && M2=$(stat -c '%a %U:%G' /etc/debateai-v3-preview/postgresql) && printf '%s\n%s\n' "$M1" "$M2" > "$S/pg18-modes" && [ "$(grep -cxE '[0-7]{3,4} [a-z_][a-z0-9_-]*:[a-z_][a-z0-9_-]*' "$S/pg18-modes")" = 2 ] || { echo "DR3_NOT_DONE: the two folders' modes could not be recorded (nothing was stopped)"; exit 1; }
systemctl stop debateai-preview-hatchet-gateway debateai-preview-hatchet debateai-preview-postgresql || { echo "DR3_NOT_DONE: a stop failed (look at the three units first); the database side is STOPPED or partly up: DBBACK"; exit 1; }
for U in postgresql hatchet hatchet-gateway; do [ "$(systemctl is-active debateai-preview-$U || true)" = inactive ] || { echo "DR3_NOT_DONE: $U is not inactive (nothing copied); the database side is STOPPED or partly up: DBBACK"; exit 1; }; done
umask 077
tar -C "$PGP" -czf "$S/pg18-v3-preview-cold.tgz" v3-preview || { echo "DR3_NOT_DONE: the data tar failed; the database is STOPPED: DBBACK"; exit 1; }
tar -C /etc/debateai-v3-preview -czf "$S/pg18-v3-preview-config.tgz" postgresql || { echo "DR3_NOT_DONE: the config tar failed; the database is STOPPED: DBBACK"; exit 1; }
sha256sum "$S/pg18-v3-preview-cold.tgz" "$S/pg18-v3-preview-config.tgz" > "$S/pg18-cold.sha256" || { echo "DR3_NOT_DONE: the copy's sha256 was not written; the database is STOPPED: DBBACK"; exit 1; }
umask 022
sha256sum -c --quiet "$S/pg18-cold.sha256" || { echo "DR3_NOT_DONE: the copy does not match its own sha256; the database is STOPPED: DBBACK"; exit 1; }
systemctl start debateai-preview-postgresql || { echo "DR3_NOT_DONE: PostgreSQL did not start; the database side is STOPPED or partly up: DBBACK"; exit 1; }
for i in $(seq 1 30); do /usr/lib/postgresql/18/bin/pg_isready -q -h "$SOCK" -p 5434 && break; sleep 2; done
/usr/lib/postgresql/18/bin/pg_isready -h "$SOCK" -p 5434 || { echo "DR3_NOT_DONE: PostgreSQL is not ready; the database side is STOPPED or partly up: DBBACK"; exit 1; }
[ "$(psqlq "SELECT count(*)||'|'||max(name) FROM public.debateai_schema_migration")" = "$LEDGER0" ] || { echo "DR3_NOT_DONE: the ledger changed across the copy; the database side is STOPPED or partly up: DBBACK"; exit 1; }
systemctl start debateai-preview-hatchet || { echo "DR3_NOT_DONE: Hatchet did not start; the database side is STOPPED or partly up: DBBACK"; exit 1; }
CID=; for i in $(seq 1 30); do CID=$(docker ps -q --no-trunc --filter label=com.docker.compose.project=debateai-v3-preview --filter label=com.docker.compose.service=hatchet-lite || true); [ -n "$CID" ] && break; sleep 2; done
IP=$(docker inspect "$CID" --format '{{(index .NetworkSettings.Networks "debateai-v3-preview-internal").IPAddress}}' || true)
[ "$CID" = "$CID0" ] && [ "$IP" = "$IP0" ] || { echo "DR3_NOT_DONE: the Hatchet container or address changed; the gateway is NOT started; the database side is STOPPED or partly up: DBBACK"; exit 1; }
ALLOW=$(systemctl show -p IPAddressAllow --value debateai-preview-hatchet-gateway.service)
echo " $ALLOW " | grep -qF -e " $IP/32 " -e " $IP " || { echo "DR3_NOT_DONE: Hatchet's address is not in the gateway's IPAddressAllow; the gateway is NOT started; the database side is STOPPED or partly up: DBBACK"; exit 1; }
W=$(/usr/bin/env -i PATH=/usr/local/bin:/usr/bin:/bin /usr/local/bin/node /opt/debateai-v3-preview/operator/gateway/gateway-route-witness.mjs check 2>&1) && grep -q PASS <<<"$W" || { echo "DR3_NOT_DONE: the gateway witness did not say PASS (its output stays unprinted: it may name an address); the gateway is NOT started; the database side is STOPPED or partly up: DBBACK"; exit 1; }
systemctl start debateai-preview-hatchet-gateway.service || { echo "DR3_NOT_DONE: the gateway did not start; the database side is STOPPED or partly up: DBBACK"; exit 1; }
for U in postgresql hatchet hatchet-gateway; do [ "$(systemctl is-active debateai-preview-$U || true)" = active ] || { echo "DR3_NOT_DONE: $U is not active; the database side is STOPPED or partly up: DBBACK"; exit 1; }; done
echo DR3_DONE
```

#### DBBACK. The database side back after DR3 stopped

Only after DR3 stopped with a line that says the database side is STOPPED or partly up. The site is down and stays
down. DBBACK first looks at the cold copy. When it is complete and matches its own sha256, it stays where it is (DR4
and rbD-B need exactly those files), and DR3 must never run again in this downtime. When it is not, its files move into
`$S/cold-partial-<time>/` (nothing is deleted), so DR3 can run again. Then it starts PostgreSQL, Hatchet and the
gateway, each only when it is not running, with DR3's own lines. DR3's comparison with the container it read before
its stop is gone with DR3's shell, so DBBACK reads the container now and relies on the gateway's allow list and the
witness's `PASS`, as rbD-B does. The app services stay stopped.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# DBBACK: after DR3 stopped past its stop: the checked cold copy kept, a partial one moved aside; PostgreSQL, Hatchet and the gateway started again with DR3's own lines. The app services stay stopped.
PGP=/var/lib/postgresql/18; SOCK=/run/debateai-v3-preview/postgresql; TS=$(date -u +%Y%m%dT%H%M%SZ)
LEDGER0=$(cat "$S/ledger-before")
for U in "runner@$OLABEL" "ui@$OLABEL" "api@$OLABEL" "runner@$LABEL" "ui@$LABEL" "api@$LABEL"; do case "$(systemctl is-active "debateai-preview-$U" || true)" in inactive|failed) ;; *) echo "DBBACK_NOT_DONE: $U is running (this block is only for a stopped DR3): ask"; exit 1;; esac; done
for U in postgresql hatchet hatchet-gateway; do echo "before: $U $(systemctl is-active debateai-preview-$U || true)"; done
if [ -e "$S/pg18-cold.sha256" ] && sha256sum -c --quiet "$S/pg18-cold.sha256"; then
  echo "cold copy: complete and checked (keep it; never run DR3 again)"
else
  P=$S/cold-partial-$TS
  [ ! -e "$P" ] || { echo "DBBACK_NOT_DONE: $P exists (run it again a second later)"; exit 1; }
  NF=0; for F in pg18-v3-preview-cold.tgz pg18-v3-preview-config.tgz pg18-cold.sha256; do [ ! -e "$S/$F" ] || NF=$((NF + 1)); done
  if [ "$NF" = 0 ]; then echo "cold copy: no copy yet (DR3 may run again)"; else
    install -d -o root -g root -m 0700 "$P"
    for F in pg18-v3-preview-cold.tgz pg18-v3-preview-config.tgz pg18-cold.sha256; do if [ -e "$S/$F" ]; then mv "$S/$F" "$P/" || { echo "DBBACK_NOT_DONE: $S/$F did not move into $P (nothing was started): ask"; exit 1; }; fi; done
    echo "cold copy: partial, moved into $P (DR3 may run again)"
  fi
fi
if [ "$(systemctl is-active debateai-preview-postgresql || true)" != active ]; then systemctl start debateai-preview-postgresql || { echo "DBBACK_NOT_DONE: PostgreSQL did not start: ask"; exit 1; }; fi
for i in $(seq 1 30); do /usr/lib/postgresql/18/bin/pg_isready -q -h "$SOCK" -p 5434 && break; sleep 2; done
/usr/lib/postgresql/18/bin/pg_isready -h "$SOCK" -p 5434 || { echo "DBBACK_NOT_DONE: PostgreSQL is not ready: ask"; exit 1; }
[ "$(psqlq "SELECT count(*)||'|'||max(name) FROM public.debateai_schema_migration")" = "$LEDGER0" ] || { echo "DBBACK_NOT_DONE: the ledger is not SB1's: ask"; exit 1; }
if [ "$(systemctl is-active debateai-preview-hatchet || true)" != active ]; then systemctl start debateai-preview-hatchet || { echo "DBBACK_NOT_DONE: Hatchet did not start: ask"; exit 1; }; fi
CID=; for i in $(seq 1 30); do CID=$(docker ps -q --no-trunc --filter label=com.docker.compose.project=debateai-v3-preview --filter label=com.docker.compose.service=hatchet-lite || true); [ -n "$CID" ] && break; sleep 2; done
IP=$(docker inspect "$CID" --format '{{(index .NetworkSettings.Networks "debateai-v3-preview-internal").IPAddress}}' 2>/dev/null || true)
[ -n "$CID" ] && [ -n "$IP" ] || { echo "DBBACK_NOT_DONE: the Hatchet container or its address is unread; the gateway is NOT started: ask"; exit 1; }
ALLOW=$(systemctl show -p IPAddressAllow --value debateai-preview-hatchet-gateway.service)
echo " $ALLOW " | grep -qF -e " $IP/32 " -e " $IP " || { echo "DBBACK_NOT_DONE: Hatchet's address is not in the gateway's IPAddressAllow; the gateway is NOT started: ask"; exit 1; }
if [ "$(systemctl is-active debateai-preview-hatchet-gateway || true)" != active ]; then
  W=$(/usr/bin/env -i PATH=/usr/local/bin:/usr/bin:/bin /usr/local/bin/node /opt/debateai-v3-preview/operator/gateway/gateway-route-witness.mjs check 2>&1) && grep -q PASS <<<"$W" || { echo "DBBACK_NOT_DONE: the gateway witness did not say PASS (its output stays unprinted: it may name an address); the gateway is NOT started: ask"; exit 1; }
  systemctl start debateai-preview-hatchet-gateway.service || { echo "DBBACK_NOT_DONE: the gateway did not start: ask"; exit 1; }
fi
for U in postgresql hatchet hatchet-gateway; do [ "$(systemctl is-active debateai-preview-$U || true)" = active ] || { echo "DBBACK_NOT_DONE: $U is not active: ask"; exit 1; }; done
echo "the database side is up; the site is still DOWN (the app services are stopped)"
echo DBBACK_DONE
```

What to expect: one `cold copy:` line, then the last two lines. Then the owner chooses. With `complete and checked`: DR4
(go on), or rbD-A (back; the copy stays unused). With `partial, moved` or `no copy yet`: DR3 again, or rbD-A. A
`DBBACK_NOT_DONE` leaves the site down: ask.

#### DR4. The migrations

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# DR4: apply this release's migrations through its own native-plan file. From the native operator's start on, the way back is rbD-B.
LEDGER0=$(cat "$S/ledger-before"); REG0=$(cat "$S/register-before")
for U in "runner@$OLABEL" "ui@$OLABEL" "api@$OLABEL"; do case "$(systemctl is-active "debateai-preview-$U" || true)" in inactive|failed) ;; *) echo "DR4_NOT_DONE: $U is running"; exit 1;; esac; done
for U in postgresql hatchet hatchet-gateway; do [ "$(systemctl is-active debateai-preview-$U || true)" = active ] || { echo "DR4_NOT_DONE: $U is not active (DR3 not finished: DBBACK); nothing applied"; exit 1; }; done
sha256sum -c --quiet "$S/pg18-cold.sha256" || { echo "DR4_NOT_DONE: no checked cold copy in S (DR3 first)"; exit 1; }
[ "$(stat -c %Y "$S/pg18-cold.sha256")" -ge "$(tail -n 1 "$S/downtime-start-epoch")" ] || { echo "DR4_NOT_DONE: the cold copy in S is from an earlier downtime: ask"; exit 1; }
cmp -s "$S/native-plan.before.json" "$ONP" && cmp -s "$ART/native-plan-plan.json" "$NP" || { echo "DR4_NOT_DONE: the old verify plan moved, or this release's native-plan file is not SB3's plan (after a DR4 that ran: read its ledger line, then DR4AGAIN or rbD-B as DR4 said)"; exit 1; }
[ "$(psqlq "SELECT count(*)||'|'||max(name) FROM public.debateai_schema_migration")" = "$LEDGER0" ] && [ "$(psqlq "SELECT register_version FROM register.register_version ORDER BY register_version DESC LIMIT 1")" = "$REG0" ] || { echo "DR4_NOT_DONE: the ledger or the register moved"; exit 1; }
[ ! -e "$ART/native-plan-apply-and-plan.json" ] && [ ! -e "$ART/native-apply-and-plan.json" ] || { echo "DR4_NOT_DONE: earlier apply-and-plan files exist (look first)"; exit 1; }
[ "$(psqlq "SELECT count(*) FROM pg_stat_activity WHERE datname='debateai' AND state LIKE 'idle in transaction%'")" = 0 ] || { echo "DR4_NOT_DONE: a database session is idle in a transaction: close it, then DR4 again; nothing applied"; exit 1; }
rel native-plan --operation apply-and-plan --from "$S/native-plan.before.json" --source-manifest "$ART/candidate-api-source.json" --out "$ART/native-plan-apply-and-plan.json" || { echo "DR4_NOT_DONE: the release tool refused the plan (nothing applied)"; exit 1; }
[ "$(jq -r .operation "$ART/native-plan-apply-and-plan.json")" = apply-and-plan ] && [ "$(jq -r .sourceRevision "$ART/native-plan-apply-and-plan.json")" = "$REV" ] && [ "$(jq -r '.hostedBilling.billing // "none"' "$ART/native-plan-apply-and-plan.json")" = on ] || { echo "DR4_NOT_DONE: the plan is not this release's billing-on apply-and-plan (nothing applied): ask"; exit 1; }
put "$ART/native-plan-apply-and-plan.json" || { echo "DR4_NOT_DONE: put failed (nothing applied)"; exit 1; }
OUT=$(nat "$ART/native-apply-and-plan.json"); echo "nat: $OUT"
LEDGER=$(psqlq "SELECT count(*)||'|'||max(name) FROM public.debateai_schema_migration"); echo "ledger $LEDGER"
[ "$OUT" = "exit 0" ] || { head -c 1200 "$ART/native-apply-and-plan.json"; echo; echo "DR4_NOT_DONE: the native operator refused. Read the ledger line above against SB1's ($LEDGER0): equal = nothing applied (rbD-A, or DR4AGAIN); between = it stopped at the next name in new-migrations.txt (DR4AGAIN only after [MIGRATION_LOCK_RETRY] lines or a lost window, else rbD-B); the old count plus all of new-migrations.txt with its newest name = all applied, only the check after them refused: ask"; exit 1; }
[ "$LEDGER" = "$(( ${LEDGER0%%|*} + $(grep -c . "$S/new-migrations.txt") ))|$(LC_ALL=C sort "$S/new-migrations.txt" | tail -n 1)" ] || { echo "DR4_NOT_DONE: the ledger is not the old one plus exactly this release's migrations"; exit 1; }
echo DR4_DONE
```

**When DR4 stops.** Each migration is committed on its own, so the `ledger` line DR4 prints just before its stop
tells how far it got (count `|` newest name), against SB1's ledger that the stop line names:
- **Equal to SB1's: nothing was applied.** rbD-A goes back cheaply (no restore), or DR4AGAIN tries once more.
- **Between: it stopped at the next name of `$S/new-migrations.txt`.** When the log shows `[MIGRATION_LOCK_RETRY]
  <step> try n/5` lines (another session held a lock) or the run was cut off, DR4AGAIN goes on from that step. Any other
  stop there is a step that failed on the live data: rbD-B, and ask (the code is corrected before another attempt).
- **SB1's count plus every name, the newest last: all were applied, only the check after them refused** (the plan's
  base read back). Ask before anything else.
PostgreSQL's own log on this server does not hold the failing statement: the reason is in the step's own log (what the
operator printed) and in the PostgreSQL unit's journal (`journalctl -u debateai-preview-postgresql --since "-15 min"
-o cat --no-pager | tail -n 40`). DR4 itself never runs twice: its guards refuse a second run.

#### DR4AGAIN. The migrations once more, from where they stopped

Only in the cases above. It runs the same native-operator call again with the plan DR4 put in place, which continues
at the next step that is not in the ledger yet. It checks first that nothing runs, that the database side is up, that
the cold copy is this downtime's and checked, that the release's native-plan file is still DR4's plan, and that the
ledger is SB1's plus the first names of `$S/new-migrations.txt` in order and nothing else. DR4's plan file stays where
it is (DR5 compares it); only DR4's output file moves into `$S`.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# DR4AGAIN: the migrations once more after a lock wait, a cut-off run, or a stop before any step was recorded: the same nat call with DR4's plan. From here the way back is rbD-B.
LEDGER0=$(cat "$S/ledger-before"); REG0=$(cat "$S/register-before"); TS=$(date -u +%Y%m%dT%H%M%SZ)
for U in "runner@$OLABEL" "ui@$OLABEL" "api@$OLABEL" "runner@$LABEL" "ui@$LABEL" "api@$LABEL"; do case "$(systemctl is-active "debateai-preview-$U" || true)" in inactive|failed) ;; *) echo "DR4AGAIN_NOT_DONE: $U is running: ask"; exit 1;; esac; done
for U in postgresql hatchet hatchet-gateway; do [ "$(systemctl is-active debateai-preview-$U || true)" = active ] || { echo "DR4AGAIN_NOT_DONE: $U is not active (DBBACK first); nothing applied"; exit 1; }; done
sha256sum -c --quiet "$S/pg18-cold.sha256" && [ "$(stat -c %Y "$S/pg18-cold.sha256")" -ge "$(tail -n 1 "$S/downtime-start-epoch")" ] || { echo "DR4AGAIN_NOT_DONE: no checked cold copy of this downtime in S: ask"; exit 1; }
[ -s "$ART/native-plan-apply-and-plan.json" ] && cmp -s "$ART/native-plan-apply-and-plan.json" "$NP" && cmp -s "$S/native-plan.before.json" "$ONP" || { echo "DR4AGAIN_NOT_DONE: this release's native-plan file is not DR4's plan, or the old verify plan moved: ask"; exit 1; }
[ "$(psqlq "SELECT register_version FROM register.register_version ORDER BY register_version DESC LIMIT 1")" = "$REG0" ] || { echo "DR4AGAIN_NOT_DONE: the register moved: ask"; exit 1; }
K=0; for M in $(LC_ALL=C sort "$S/new-migrations.txt"); do [ "$(psqlq "SELECT count(*) FROM public.debateai_schema_migration WHERE name = '$M'")" = 1 ] || break; K=$((K + 1)); done
TOPK=$( { printf '%s\n' "${LEDGER0#*|}"; LC_ALL=C sort "$S/new-migrations.txt" | awk -v k="$K" 'NR <= k'; } | LC_ALL=C sort | tail -n 1)
[ "$(psqlq "SELECT count(*)||'|'||max(name) FROM public.debateai_schema_migration")" = "$(( ${LEDGER0%%|*} + K ))|$TOPK" ] || { echo "DR4AGAIN_NOT_DONE: the ledger is not SB1's plus the first $K of this release's migrations in order: ask (rbD-B)"; exit 1; }
echo "ledger before: SB1's plus the first $K of $(grep -c . "$S/new-migrations.txt") new migrations"
[ "$K" -lt "$(grep -c . "$S/new-migrations.txt")" ] || { echo "DR4AGAIN_NOT_DONE: every step is applied already, so only the check after them refused (as DR4 says): ask"; exit 1; }
[ "$(psqlq "SELECT count(*) FROM pg_stat_activity WHERE datname='debateai' AND state LIKE 'idle in transaction%'")" = 0 ] || { echo "DR4AGAIN_NOT_DONE: a database session is idle in a transaction: close it first; nothing applied"; exit 1; }
if [ -e "$ART/native-apply-and-plan.json" ]; then mv "$ART/native-apply-and-plan.json" "$S/native-apply-and-plan.try-$TS.json" || { echo "DR4AGAIN_NOT_DONE: DR4's output did not move into S: ask"; exit 1; }; fi
OUT=$(nat "$ART/native-apply-and-plan.json"); echo "nat: $OUT"
LEDGER=$(psqlq "SELECT count(*)||'|'||max(name) FROM public.debateai_schema_migration"); echo "ledger $LEDGER"
[ "$OUT" = "exit 0" ] || { head -c 1200 "$ART/native-apply-and-plan.json"; echo; echo "DR4AGAIN_NOT_DONE: the native operator refused again: read the ledger line above as under DR4; ask (the way back is rbD-B)"; exit 1; }
[ "$LEDGER" = "$(( ${LEDGER0%%|*} + $(grep -c . "$S/new-migrations.txt") ))|$(LC_ALL=C sort "$S/new-migrations.txt" | tail -n 1)" ] || { echo "DR4AGAIN_NOT_DONE: the ledger is not the old one plus exactly this release's migrations: ask"; exit 1; }
echo DR4AGAIN_DONE
```

What to expect: `ledger before: ...`, `nat: exit 0`, the `ledger` line with the full count, then `DR4AGAIN_DONE`; then
SWAP. It may run more than once (each run moves the previous output into `$S`); stop and ask after a second refusal.

#### SWAP. The operator tools folder becomes this release's

Only on an upload whose SB4 said `LIFECYCLE_FILES` `changed (reviewed)`; otherwise it prints `no tools change in this
release` and ends. These are SB10's own swap lines, as a step of their own between DR4 and DR5: from here on `lc` and
`pre` run this release's tools, so DR5's pins, drop-ins and stage are written by the tools the owner reviewed. The old
folder moves to `$S/operator-lifecycle-v1.before`; nothing is deleted. Running it again is safe: when the installed
folder already is this release's (for example after rbD-B, which leaves the tools in place), it says so, names where
the old tools are, and changes nothing.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# SWAP: between DR4 and DR5, only when SB4 said changed (reviewed): the shared operator tools folder becomes this release's. The old one moves into S; nothing is deleted.
OP=/opt/debateai-v3-preview/operator/lifecycle-v1; NEWOP=/opt/debateai-v3-preview/operator/lifecycle-v1.$LABEL; LEDGER0=$(cat "$S/ledger-before")
for U in "runner@$OLABEL" "ui@$OLABEL" "api@$OLABEL" "runner@$LABEL" "ui@$LABEL" "api@$LABEL"; do case "$(systemctl is-active "debateai-preview-$U" || true)" in inactive|failed) ;; *) echo "SWAP_NOT_DONE: $U is running: ask"; exit 1;; esac; done
cmp -s "$ART/native-plan-apply-and-plan.json" "$NP" && [ "$(psqlq "SELECT count(*)||'|'||max(name) FROM public.debateai_schema_migration")" = "$(( ${LEDGER0%%|*} + $(grep -c . "$S/new-migrations.txt") ))|$(LC_ALL=C sort "$S/new-migrations.txt" | tail -n 1)" ] || { echo "SWAP_NOT_DONE: DR4 is not done (the ledger is not the old one plus this release's migrations): read DR4's log"; exit 1; }
[ -s "$S/lifecycle-files.txt" ] || { echo "SWAP_NOT_DONE: $S/lifecycle-files.txt is missing (SB4 first): ask"; exit 1; }
if ! grep -q '^changed' "$S/lifecycle-files.txt"; then echo "no tools change in this release (SB4's LIFECYCLE_FILES)"; echo SWAP_DONE; exit 0; fi
SAME=yes; for D in preview-lifecycle preview-auth-dev preview-release; do diff -r -q "$OP/dialectical-engine/deploy/$D" "$CAPI/dialectical-engine/deploy/$D" > /dev/null 2>&1 || SAME=no; done
if [ "$SAME" = yes ]; then echo "OPERATOR_FOLDER_ALREADY_THIS_RELEASE (the tools before: $([ -e "$S/operator-lifecycle-v1.before" ] && echo "$S/operator-lifecycle-v1.before" || echo "not in this upload's S"))"; echo SWAP_DONE; exit 0; fi
[ ! -e "$S/operator-lifecycle-v1.before" ] && [ ! -e "$NEWOP" ] || { echo "SWAP_NOT_DONE: an earlier operator folder swap exists, or $NEWOP is left from a stopped SWAP (look first; a partial $NEWOP moves into $S, then SWAP again)"; exit 1; }
install -d -o root -g root -m 0755 "$NEWOP"
git -C "$ART/source-reference" archive --format=tar "$REV" dialectical-engine/deploy/preview-lifecycle dialectical-engine/deploy/preview-auth-dev dialectical-engine/deploy/preview-release | tar -x -C "$NEWOP" --no-same-owner || { echo "SWAP_NOT_DONE: the new tools folder was not built ($NEWOP is a partial copy; nothing was swapped): move $NEWOP into $S, then SWAP again"; exit 1; }
chown -R root:root "$NEWOP" || { echo "SWAP_NOT_DONE: the new tools folder was not built ($NEWOP is a partial copy; nothing was swapped): move $NEWOP into $S, then SWAP again"; exit 1; }
find "$NEWOP" -type d -exec chmod 0755 {} + && find "$NEWOP" -type f -exec chmod 0644 {} + || { echo "SWAP_NOT_DONE: the new tools folder was not built ($NEWOP is a partial copy; nothing was swapped): move $NEWOP into $S, then SWAP again"; exit 1; }
for D in preview-lifecycle preview-auth-dev preview-release; do diff -r "$NEWOP/dialectical-engine/deploy/$D" "$CAPI/dialectical-engine/deploy/$D" >/dev/null || { echo "SWAP_NOT_DONE: the new operator folder's $D differs from this release's checked API folder ($NEWOP stays for a look; nothing was swapped): ask"; exit 1; }; done
mv "$OP" "$S/operator-lifecycle-v1.before" || { echo "SWAP_NOT_DONE: the old tools folder did not move (nothing was swapped): ask"; exit 1; }
mv "$NEWOP" "$OP" || { echo "SWAP_NOT_DONE: the new tools folder did not move into place, so no tools folder is installed now (the old one is $S/operator-lifecycle-v1.before): ask"; exit 1; }
echo "OPERATOR_FOLDER_SWAPPED (the old one is $S/operator-lifecycle-v1.before)"
for D in preview-lifecycle preview-auth-dev preview-release; do diff -r -q "$OP/dialectical-engine/deploy/$D" "$CAPI/dialectical-engine/deploy/$D" > /dev/null || { echo "SWAP_NOT_DONE: the installed folder's $D differs from this release's after the swap: ask"; exit 1; }; done
echo SWAP_DONE
```

What to expect: `OPERATOR_FOLDER_SWAPPED (...)` (or `no tools change in this release`, or
`OPERATOR_FOLDER_ALREADY_THIS_RELEASE`), then `SWAP_DONE`. The way back from here is rbD-B, which leaves these tools in
place ("The Amazon Bedrock gate: removed, and the steps every upload keeps", "The way back", says what that means).

#### DR5. Publish, verify plan, first proof, launch plans, pins, drop-ins, stage

SB9 and SB10 in one step, on a stopped site. The operator folder swap of SB10 applies here too, when SB4 said
`changed (reviewed)`: that is SWAP, above, and DR5 stops with nothing changed when the installed folder is not this
release's. DR5 also stops with nothing changed when DR4 is not done (the ledger is not SB1's plus this release's
migrations). As in SB10, DR5 first checks that Caddy serves the payment marks when the new release's ui file names
them, and stops otherwise with nothing changed. When DR5 stops after it started writing, DR5RESUME (below) says
whether anything was published and goes on, or says why not. A pin refused with `RELEASE_LOCK_INVALID` (and nothing
pinned) means the lock was full after all (SB4 and PRECHECK read its room): run SB4 again. With the lock full it stops
before the release check, changes nothing and names the retired release to archive; if it goes past the room check
instead (it then runs the release check again and rewrites its two files in `$S`), stop and ask. Then SB15 with that
label, on the owner's yes, with the site still down; then DR5RESUME.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# DR5: publish with the owner's yes, the verify plan and first proof, three launch plans for the new slot, three pins, the
# instance drop-ins, reload, stage. Nothing starts.
YES='<the deltaSha256 the owner approved, in full>'
UD=/etc/systemd/system; REG0=$(cat "$S/register-before"); LEDGER0=$(cat "$S/ledger-before"); VK=${KEY#r}; VK=${VK%%-*}
[ "$VK" = "$((REG0 + 1))" ] || { echo "DR5_NOT_DONE: $KEY does not name version $((REG0 + 1))"; exit 1; }
cmp -s "$ART/native-plan-apply-and-plan.json" "$NP" || { echo "DR5_NOT_DONE: DR4 is not done"; exit 1; }
[ "$(psqlq "SELECT count(*)||'|'||max(name) FROM public.debateai_schema_migration")" = "$(( ${LEDGER0%%|*} + $(grep -c . "$S/new-migrations.txt") ))|$(LC_ALL=C sort "$S/new-migrations.txt" | tail -n 1)" ] || { echo "DR5_NOT_DONE: DR4 is not done (the ledger is not the old one plus this release's migrations): read DR4's log"; exit 1; }
if grep -q '^changed' "$S/lifecycle-files.txt"; then for D in preview-lifecycle preview-auth-dev preview-release; do diff -r -q "/opt/debateai-v3-preview/operator/lifecycle-v1/dialectical-engine/deploy/$D" "$CAPI/dialectical-engine/deploy/$D" > /dev/null || { echo "DR5_NOT_DONE: the operator folder is not this release's (SWAP first; nothing changed)"; exit 1; }; done; fi
sha256sum -c --quiet "$S/plan-proposal.sha256" && [ "$(jq -r .deltaSha256 "$ART/register-proposal.json")" = "$YES" ] && [ "$(jq -r .baseRegisterVersion "$ART/register-proposal.json")" = "$(cat "$S/active-before")" ] || { echo "DR5_NOT_DONE: the proposal is not the approved one, or not based on the active settings version"; exit 1; }
for F in native-plan-publish.json register-published.json native-plan-verify.json native-first-verify.json api-launch.json ui-launch.json runner-launch.json; do [ ! -e "$ART/$F" ] || { echo "DR5_NOT_DONE: $F exists: DR5 ran before (DR5RESUME, or look first)"; exit 1; }; done
if grep -q '^PAYMENT_MARKS_AVAILABLE=' "$E/ui-$LABEL.env"; then grep -qF '@paymentMarks path /payment-marks/netopia.svg /payment-marks/visa.svg /payment-marks/mastercard.svg' "$C" || { echo "DR5_NOT_DONE: ui-$LABEL.env names payment marks but Caddy does not serve them (PM2 first, or put $S/ui-$LABEL.env.before-marks back); nothing changed"; exit 1; }; fi
OLDA=$(sed -n 1p "$S/old-plans.txt"); OLDU=$(sed -n 2p "$S/old-plans.txt"); OLDR=$(sed -n 3p "$S/old-plans.txt")
rel native-plan --operation publish --from "$ART/native-plan-plan.json" --proposal "$ART/register-proposal.json" --approved-delta-sha256 "$YES" --source-manifest "$ART/candidate-api-source.json" --out "$ART/native-plan-publish.json" || { echo "DR5_NOT_DONE: the release tool refused the publish plan (nothing published)"; exit 1; }
put "$ART/native-plan-publish.json" || { echo "DR5_NOT_DONE: put of the publish plan failed (nothing published)"; exit 1; }
OUT=$(nat "$ART/register-published.json"); echo "nat: $OUT"
[ "$OUT" = "exit 0" ] || { head -c 800 "$ART/register-published.json" || true; echo; NEWEST=$(psqlq "SELECT register_version FROM register.register_version ORDER BY register_version DESC LIMIT 1" || echo unread); if [ "$NEWEST" = "$REG0" ]; then echo "DR5_NOT_DONE: the publish was refused (the operator's line above says why); nothing was published (the newest register is still $REG0): ask (the way back is rbD-B)"; else echo "DR5_NOT_DONE: the operator refused, and the newest register is $NEWEST: something WAS published: ask (rbD-B)"; fi; exit 1; }
V=$(jq -r .publication.registerVersion "$ART/register-published.json"); echo "new REGISTER_VERSION=$V"
[ "$V" = "$VK" ] || { echo "DR5_NOT_DONE: the published version is not the one $KEY names"; exit 1; }
printf '%s\n' "$V" > "$S/new-register-version"
echo "PUBLISHED_$V"
rel native-plan --operation verify --from "$ART/native-plan-publish.json" --publication "$ART/register-published.json" --source-manifest "$ART/candidate-api-source.json" --out "$ART/native-plan-verify.json" || { echo "DR5_NOT_DONE: the release tool refused the verify plan (version $V IS published): ask; once the cause is fixed, DR5RESUME goes on from here"; exit 1; }
put "$ART/native-plan-verify.json" || { echo "DR5_NOT_DONE: put of the verify plan failed (version $V IS published): DR5RESUME"; exit 1; }
OUT=$(nat "$ART/native-first-verify.json"); echo "nat: $OUT"
[ "$OUT" = "exit 0" ] || { echo "DR5_NOT_DONE: the first proof was refused (version $V IS published): ask; once the cause is fixed, DR5RESUME goes on from here"; exit 1; }
rel launch-plan --service api --slot "$SLOT" --from "$OLDA" --root "$CAPI" --source-manifest "$ART/candidate-api-source.json" --native-attestation "$ART/native-first-verify.json" --publication "$ART/register-published.json" --out "$ART/api-launch.json" || { echo "DR5_NOT_DONE: the API launch plan was refused"; exit 1; }
rel launch-plan --service ui --slot "$SLOT" --from "$OLDU" --root "$CUI" --source-manifest "$ART/candidate-ui-source.json" --ui-build "$ART/candidate-ui-build.json" --native-attestation "$ART/native-first-verify.json" --publication "$ART/register-published.json" --out "$ART/ui-launch.json" || { echo "DR5_NOT_DONE: the website launch plan was refused"; exit 1; }
rel launch-plan --service runner --slot "$SLOT" --from "$OLDR" --root "$CRUN" --source-manifest "$ART/candidate-runner-source.json" --native-attestation "$ART/native-first-verify.json" --publication "$ART/register-published.json" --out "$ART/runner-launch.json" || { echo "DR5_NOT_DONE: the runner launch plan was refused"; exit 1; }
OLDENTRY=$(jq -cS --arg o "$OLABEL" '.releases[$o]' "$LOCK")
for SVC in api ui runner; do
  PLAN=$ART/$SVC-launch.json
  PIN=$(pre pin --from "$PLAN" 2>&1) || { echo "$PIN"; echo "DR5_NOT_DONE: the pin of $SVC was refused"; exit 1; }
  [ "$(jq -r '[.event, .label, .slot, .releaseKey] | map(tostring) | join(" ")' <<<"$PIN")" = "PREVIEW_LIFECYCLE_RELEASE_PINNED $LABEL $SLOT $KEY" ] || { echo "DR5_NOT_DONE: the $SVC pin is not this release on slot $SLOT"; exit 1; }
done
[ "$(jq -cS --arg o "$OLABEL" '.releases[$o]' "$LOCK")" = "$OLDENTRY" ] || { echo "DR5_NOT_DONE: a pin changed the old release's lock entry: ask"; exit 1; }
for SVC in api ui runner; do
  DD=$UD/debateai-preview-$SVC@$LABEL.service.d
  install -d -o root -g root -m 0755 "$DD"
  pre dropin --service "$SVC" --label "$LABEL" > "$DD/zzzzzzzzzz-lifecycle-release.conf.new" || { echo "DR5_NOT_DONE: the $SVC drop-in was refused"; exit 1; }
  chmod 0644 "$DD/zzzzzzzzzz-lifecycle-release.conf.new"; mv "$DD/zzzzzzzzzz-lifecycle-release.conf.new" "$DD/zzzzzzzzzz-lifecycle-release.conf"
done
systemctl daemon-reload
SG=$(lc release-switch.mjs stage --label "$LABEL" 2>&1) || { echo "$SG"; echo "DR5_NOT_DONE: the stage was refused"; exit 1; }
echo "$SG"
echo DR5_DONE
```

#### DR5RESUME. DR5 again, or on from where it stopped

After a DR5 that stopped, or that was cut off, with the site still down. Read DR5's log first: a refused publish, a
version that is not the one the key names, or a refused launch plan, pin or stage is "ask" (the way back is rbD-B).
DR5RESUME looks at the database and the lock and takes one of two ways, or stops:
- **Nothing was published** (the newest register is still SB1's, and the operator wrote no publish answer): DR5's
  publish plan moves into `$S/dr5-try-<time>/`, DR4's plan goes back into the release's native-plan file, and it says
  `nothing was published: run DR5 again`. Then run DR5 again, with the same `YES`.
- **The version was published, and no pin was written yet**: the files DR5 wrote after the publish move into
  `$S/dr5-try-<time>/`, and DR5's own lines run again from the verify plan on: the first proof, the three launch plans,
  the pins, the drop-ins, the reload and the stage.
- **Anything else** (a pin was written already, or the newest register is neither): it stops and changes nothing: ask.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# DR5RESUME: after DR5 stopped. Nothing published: its publish plan moves aside and DR4's plan goes back, then DR5 again. Published and nothing pinned: DR5's own lines from the verify plan on. Anything else: ask.
UD=/etc/systemd/system; REG0=$(cat "$S/register-before"); LEDGER0=$(cat "$S/ledger-before"); VK=${KEY#r}; VK=${VK%%-*}; DT=$S/dr5-try-$(date -u +%Y%m%dT%H%M%SZ)
for U in "runner@$OLABEL" "ui@$OLABEL" "api@$OLABEL" "runner@$LABEL" "ui@$LABEL" "api@$LABEL"; do case "$(systemctl is-active "debateai-preview-$U" || true)" in inactive|failed) ;; *) echo "DR5RESUME_NOT_DONE: $U is running: ask"; exit 1;; esac; done
[ "$(psqlq "SELECT count(*)||'|'||max(name) FROM public.debateai_schema_migration")" = "$(( ${LEDGER0%%|*} + $(grep -c . "$S/new-migrations.txt") ))|$(LC_ALL=C sort "$S/new-migrations.txt" | tail -n 1)" ] || { echo "DR5RESUME_NOT_DONE: DR4 is not done (the ledger is not the old one plus this release's migrations): read DR4's log"; exit 1; }
if grep -q '^changed' "$S/lifecycle-files.txt"; then for D in preview-lifecycle preview-auth-dev preview-release; do diff -r -q "/opt/debateai-v3-preview/operator/lifecycle-v1/dialectical-engine/deploy/$D" "$CAPI/dialectical-engine/deploy/$D" > /dev/null || { echo "DR5RESUME_NOT_DONE: the operator folder is not this release's (SWAP first; nothing changed)"; exit 1; }; done; fi
[ "$(jq -r --arg l "$LABEL" '.releases | has($l)' "$LOCK")" = false ] || { echo "DR5RESUME_NOT_DONE: the lock pins $LABEL already (a pin ran; nothing changed): ask (the way back is rbD-B)"; exit 1; }
[ -s "$ART/native-plan-apply-and-plan.json" ] && [ -s "$ART/native-plan-publish.json" ] || { echo "DR5RESUME_NOT_DONE: DR4's plan or DR5's publish plan is missing (DR5 never got to its publish: run DR5 again; nothing changed)"; exit 1; }
[ ! -e "$DT" ] || { echo "DR5RESUME_NOT_DONE: $DT exists (run it again a second later)"; exit 1; }
NEWEST=$(psqlq "SELECT register_version FROM register.register_version ORDER BY register_version DESC LIMIT 1")
if [ "$NEWEST" = "$REG0" ]; then
  [ ! -e "$ART/register-published.json" ] || { echo "DR5RESUME_NOT_DONE: the operator answered the publish ($ART/register-published.json) and nothing was published: read that answer; ask (the way back is rbD-B)"; exit 1; }
  for F in native-plan-verify.json native-first-verify.json api-launch.json ui-launch.json runner-launch.json; do [ ! -e "$ART/$F" ] || { echo "DR5RESUME_NOT_DONE: $F exists although nothing was published: ask"; exit 1; }; done
  install -d -o root -g root -m 0700 "$DT"
  mv "$ART/native-plan-publish.json" "$DT/" || { echo "DR5RESUME_NOT_DONE: the publish plan did not move into $DT: ask"; exit 1; }
  put "$ART/native-plan-apply-and-plan.json" || { echo "DR5RESUME_NOT_DONE: put of DR4's plan failed: ask"; exit 1; }
  echo "nothing was published (the newest register is $REG0; DR5's publish plan is in $DT): run DR5 again"
  echo DR5RESUME_DONE
  exit 0
fi
[ "$NEWEST" = "$VK" ] && [ "$(jq -r .publication.registerVersion "$ART/register-published.json" 2>/dev/null || true)" = "$VK" ] || { echo "DR5RESUME_NOT_DONE: the newest register is $NEWEST, not $REG0, or not $VK with DR5's publish answer: ask (the way back is rbD-B)"; exit 1; }
V=$VK
if [ -e "$S/new-register-version" ]; then [ "$(cat "$S/new-register-version")" = "$V" ] || { echo "DR5RESUME_NOT_DONE: $S/new-register-version does not name $V: ask"; exit 1; }; else printf '%s\n' "$V" > "$S/new-register-version"; fi
echo "PUBLISHED_$V (by DR5); going on from the verify plan"
install -d -o root -g root -m 0700 "$DT"
for F in native-plan-verify.json native-first-verify.json api-launch.json ui-launch.json runner-launch.json; do if [ -e "$ART/$F" ]; then mv "$ART/$F" "$DT/" || { echo "DR5RESUME_NOT_DONE: $F did not move into $DT: ask"; exit 1; }; fi; done
if grep -q '^PAYMENT_MARKS_AVAILABLE=' "$E/ui-$LABEL.env"; then grep -qF '@paymentMarks path /payment-marks/netopia.svg /payment-marks/visa.svg /payment-marks/mastercard.svg' "$C" || { echo "DR5RESUME_NOT_DONE: ui-$LABEL.env names payment marks but Caddy does not serve them: ask"; exit 1; }; fi
OLDA=$(sed -n 1p "$S/old-plans.txt"); OLDU=$(sed -n 2p "$S/old-plans.txt"); OLDR=$(sed -n 3p "$S/old-plans.txt")
rel native-plan --operation verify --from "$ART/native-plan-publish.json" --publication "$ART/register-published.json" --source-manifest "$ART/candidate-api-source.json" --out "$ART/native-plan-verify.json" || { echo "DR5RESUME_NOT_DONE: the release tool refused the verify plan (version $V IS published): ask"; exit 1; }
put "$ART/native-plan-verify.json" || { echo "DR5RESUME_NOT_DONE: put of the verify plan failed (version $V IS published): ask"; exit 1; }
OUT=$(nat "$ART/native-first-verify.json"); echo "nat: $OUT"
[ "$OUT" = "exit 0" ] || { echo "DR5RESUME_NOT_DONE: the first proof was refused (version $V IS published): ask"; exit 1; }
rel launch-plan --service api --slot "$SLOT" --from "$OLDA" --root "$CAPI" --source-manifest "$ART/candidate-api-source.json" --native-attestation "$ART/native-first-verify.json" --publication "$ART/register-published.json" --out "$ART/api-launch.json" || { echo "DR5RESUME_NOT_DONE: the API launch plan was refused: ask"; exit 1; }
rel launch-plan --service ui --slot "$SLOT" --from "$OLDU" --root "$CUI" --source-manifest "$ART/candidate-ui-source.json" --ui-build "$ART/candidate-ui-build.json" --native-attestation "$ART/native-first-verify.json" --publication "$ART/register-published.json" --out "$ART/ui-launch.json" || { echo "DR5RESUME_NOT_DONE: the website launch plan was refused: ask"; exit 1; }
rel launch-plan --service runner --slot "$SLOT" --from "$OLDR" --root "$CRUN" --source-manifest "$ART/candidate-runner-source.json" --native-attestation "$ART/native-first-verify.json" --publication "$ART/register-published.json" --out "$ART/runner-launch.json" || { echo "DR5RESUME_NOT_DONE: the runner launch plan was refused: ask"; exit 1; }
OLDENTRY=$(jq -cS --arg o "$OLABEL" '.releases[$o]' "$LOCK")
for SVC in api ui runner; do
  PLAN=$ART/$SVC-launch.json
  PIN=$(pre pin --from "$PLAN" 2>&1) || { echo "$PIN"; echo "DR5RESUME_NOT_DONE: the pin of $SVC was refused: ask"; exit 1; }
  [ "$(jq -r '[.event, .label, .slot, .releaseKey] | map(tostring) | join(" ")' <<<"$PIN")" = "PREVIEW_LIFECYCLE_RELEASE_PINNED $LABEL $SLOT $KEY" ] || { echo "DR5RESUME_NOT_DONE: the $SVC pin is not this release on slot $SLOT: ask"; exit 1; }
done
[ "$(jq -cS --arg o "$OLABEL" '.releases[$o]' "$LOCK")" = "$OLDENTRY" ] || { echo "DR5RESUME_NOT_DONE: a pin changed the old release's lock entry: ask"; exit 1; }
for SVC in api ui runner; do
  DD=$UD/debateai-preview-$SVC@$LABEL.service.d
  install -d -o root -g root -m 0755 "$DD"
  pre dropin --service "$SVC" --label "$LABEL" > "$DD/zzzzzzzzzz-lifecycle-release.conf.new" || { echo "DR5RESUME_NOT_DONE: the $SVC drop-in was refused: ask"; exit 1; }
  chmod 0644 "$DD/zzzzzzzzzz-lifecycle-release.conf.new"; mv "$DD/zzzzzzzzzz-lifecycle-release.conf.new" "$DD/zzzzzzzzzz-lifecycle-release.conf"
done
systemctl daemon-reload
SG=$(lc release-switch.mjs stage --label "$LABEL" 2>&1) || { echo "$SG"; echo "DR5RESUME_NOT_DONE: the stage was refused: ask"; exit 1; }
echo "$SG"
echo DR5RESUME_DONE
```

What to expect: either `nothing was published ...: run DR5 again` and `DR5RESUME_DONE` (then DR5), or the stage line and
`DR5RESUME_DONE` (then DR6). The `dr5-try-<time>` folder keeps what the stopped run wrote, for a look later.

#### DR6. The new release starts; the switch with the old pair stopped; the old release retired

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# DR6: the new runner, API and website (not ready), then the switch with --old-pair-stopped, then the old release marked
# RETIRED (DRAINED: its runner was stopped with nothing open). The downtime ends when the edge answers from the new release.
for SVC in runner api ui; do case "$(systemctl is-active "debateai-preview-$SVC@$LABEL" || true)" in inactive|failed) ;; *) echo "DR6_NOT_DONE: the new $SVC already runs"; exit 1;; esac; done
T0=$(date +%s)
systemctl start "debateai-preview-runner@$LABEL" || echo "systemctl start of the new runner returned non-zero"
for i in $(seq 1 80); do [ "$(journalctl -u "debateai-preview-runner@$LABEL" --since "@$T0" -o cat --no-pager | grep -cE 'PREVIEW_RUNNER_(STARTED|STARTUP_REFUSED|STOPPED_ON_FAILURE)|PREVIEW_LIFECYCLE_PRESTART_REFUSED' || true)" -gt 0 ] && break; sleep 3; done
[ "$(journalctl -u "debateai-preview-runner@$LABEL" --since "@$T0" -o cat --no-pager | grep '^PREVIEW_RUNNER_STARTED ' | grep "\"releaseKey\":\"$KEY\"" | grep -c '"startupDispatched":0[,}]' || true)" -ge 1 ] || { journalctl -u "debateai-preview-runner@$LABEL" --since "@$T0" -o cat --no-pager | grep -E 'STARTUP_REFUSED|PRESTART_REFUSED|STOPPED_ON_FAILURE' | cut -c1-300 || true; echo "DR6_NOT_DONE: no PREVIEW_RUNNER_STARTED naming $KEY with nothing re-sent (the lines above; MAIN-SITE.md's stage table): DR6AGAIN first, then fix the cause, then DR6; else the way back is rbD-B"; exit 1; }
GU=$(journalctl -u "debateai-preview-runner@$LABEL" --since "@$T0" -o cat --no-pager | grep -o 'GATE_CAPACITY_UNREAD","gate":"[a-z]*"' | sed 's/.*"gate":"//; s/"$//' | sort -u | tr '\n' ' ' || true)
echo "gates the new runner could not read at its start: ${GU:-none}"
T1=$(date +%s)
systemctl start "debateai-preview-api@$LABEL" || echo "systemctl start of the new API returned non-zero"
for i in $(seq 1 80); do [ "$(journalctl -u "debateai-preview-api@$LABEL" --since "@$T1" -o cat --no-pager | grep -cE 'PREVIEW_API_STARTED|PREVIEW_API_STARTUP_REFUSED|PREVIEW_LIFECYCLE_PRESTART_REFUSED' || true)" -gt 0 ] && break; [ "$(systemctl is-active "debateai-preview-api@$LABEL" || true)" = failed ] && break; sleep 3; done
[ "$(journalctl -u "debateai-preview-api@$LABEL" --since "@$T1" -o cat --no-pager | grep 'PREVIEW_API_STARTED' | grep -c "\"releaseKey\":\"$KEY\"" || true)" -ge 1 ] || { journalctl -u "debateai-preview-api@$LABEL" --since "@$T1" -o cat --no-pager | grep -E 'PRESTART_REFUSED|STARTUP_REFUSED|api.boot.failed|PREVIEW_MAIL_' | cut -c1-300 || true; echo "DR6_NOT_DONE: the new API did not start on $KEY (the lines above; MAIN-SITE.md's stage table): DR6AGAIN first, then the fix (LATELINES, FENCEDIR, or as the table says), then DR6; else the way back is rbD-B"; exit 1; }
systemctl start "debateai-preview-ui@$LABEL" || echo "systemctl start of the new website returned non-zero"
RC=000; RB=''; for i in $(seq 1 60); do RZ=$(readyz "$UIP"); RC=${RZ##*$'\n'}; RB=${RZ%$'\n'*}; [ "$RC" = 503 ] && [ "$(jq -c '[.releaseKey, .reasons]' <<<"$RB" 2>/dev/null)" = "[\"$KEY\",[\"NOT_CURRENT\"]]" ] && break; sleep 2; done
echo "new website /readyz on $UIP: $RC $(jq -c '{releaseKey, reasons}' <<<"$RB" 2>/dev/null || echo '(no JSON)')"
[ "$RC" = 503 ] || { journalctl -u "debateai-preview-ui@$LABEL" --since "@$T1" -o cat --no-pager | grep -E 'PRESTART_REFUSED|STARTUP_REFUSED' | cut -c1-300 || true; echo "DR6_NOT_DONE: the new website is not up and waiting (the lines above; MAIN-SITE.md's stage table): DR6AGAIN first, then fix the cause, then DR6; else the way back is rbD-B"; exit 1; }
AVN=$(activev) || { echo "DR6_NOT_DONE: settings-version.mjs status refused (nothing changed): ask"; exit 1; }
[ "$AVN" = "$(cat "$S/active-before")" ] && [ "$AVN" = "$(jq -r .baseRegisterVersion "$ART/register-proposal.json")" ] || { echo "DR6_NOT_DONE: settings were activated since SB3 (active $AVN): the site is DOWN since DR2 and nothing was switched; ask now: the way back is rbD-B (DR4's migrations ran)"; exit 1; }
ACT=${KEY%%-*}; ACT=${ACT#r}                              # the settings version the switch activates: this release's own site version (SB13)
SC=0; SW=$(lc release-switch.mjs switch --to "$LABEL" --from "$OLABEL" --old-pair-stopped --activate "$ACT" --expect-active "$AVN" 2>&1) || SC=$?
echo "$SW"
case "$SC" in
  0) ;;
  2) echo "DR6_NOT_DONE: the switch is done, but a check after it failed: bad $(jq -c .bad <<<"$SW" 2>/dev/null || echo '(unread)') (BACKSTOP or TARGET: WB4 with bash -s -- drained, then DR6TAIL; anything else: ask)"; exit 1;;
  *) echo "DR6_NOT_DONE: the switch refused (reason above; after SWITCH_OUTCOME_UNKNOWN: WB4 with bash -s -- drained, then DR6TAIL; a refusal before its write: DR6AGAIN, then fix what it names, then DR6 again, and ask when it names a gate; otherwise the way back is rbD-B)"; exit 1;;
esac
[ "$(jq -r '[.event, .toKey, .fromKey, (.bad | length)] | map(tostring) | join(" ")' <<<"$SW")" = "PREVIEW_RELEASE_SWITCHED $KEY $OKEY 0" ] || { echo "DR6_NOT_DONE: the switch line is not this switch with nothing in bad: ask (the switch wrote: WB4 with bash -s -- drained, then DR6TAIL)"; exit 1; }
MR=$(lc release-retire.mjs mark-retired --label "$OLABEL" 2>&1) || { echo "$MR"; echo "DR6_NOT_DONE: the old release could not be marked retired (reason above): ask; the rest of this step is DR6TAIL"; exit 1; }
echo "$MR"
[ "$(edgekey)" = "200 $KEY" ] || { echo "DR6_NOT_DONE: the edge does not answer from the new release: ask; the rest of this step is DR6TAIL"; exit 1; }
echo "DOWNTIME END $(date -u) ($(( $(date +%s) - $(tail -n 1 "$S/downtime-start-epoch") )) s)"
systemctl start debateai-preview-backup.timer || { echo "DR6_NOT_DONE: the backup timer did not start (the site is up)"; exit 1; }
echo DR6_DONE
```

Right after `DR6_DONE`: on the upload that switches the step before Start on, STEPCHECK ("The step before Start,
switched on in the upload"); then AFTERDR6 (below). Then a team member signs in to the site (the site password is on and
the asks are closed) and starts one short test debate; on the upload that switches the step on, it goes through the
step: Next, the card "What we'll look into" with its paths, "Start investigating", and the 5-second Undo left to pass.
The team member gives the debate's id (the last part of its page's address). Then SB13b (the team member's test debate),
LOGOCHECK when this upload ran SB5d, and, later, SB15 as usual. On the upload that switches the step on, STEPPROOF comes
right after SB13b, with that id. The old release has no retirement receipt (it never retired by itself); its `RETIRED`
row says `DRAINED`.

Later, on the Mac: SB13c, so that the next upload's SB4 finds the N-1 baseline on this release. Its N-1 job is
expected to be red while this upload's drained steps are new; the job's own "How to read a red run" line says why.
Root may still be on the DeepInfra and Anthropic GOs' lists of allowed accounts (a stopgap from R22's upload). From
this upload on the tools ask the gates as the API's user, so root comes off on a later day, one gate at a time, with
that gate's "Change the daily budget or another limit" steps (`deploy/preview-gate/v3/README.md`; one value, the
list), never between SB3 and DR6.

**When DR6 stops.** Read why first, without changing anything: the three new units' journals (the line below), and the
stage each refusal names, in MAIN-SITE.md's stage table (part 2, beside DR6). The repair then depends on where it
stopped:
- **A start was refused, before the switch** (the release table still names the old release current): DR6AGAIN
  first. After a refused start the new API and website keep trying to start by themselves for about two minutes;
  DR6AGAIN stops them and clears their count of starts. Then fix the cause the table names (LATELINES for a missing
  proof or fence line; FENCEDIR for the fence folder; RETIRED_ENV, then REMOVALSCHECK, for the retired steps' lines in
  the new runner file), then DR6 again. A cause the table does not name: ask; the way
  back is rbD-B.
- **The switch refused before its write** (its line names why): DR6AGAIN, then fix what it names, then DR6 again. When
  it names a gate, ask: a gate's `activate` is not a brake.
- **The switch wrote, but its outcome is unknown or `bad` names `BACKSTOP` or `TARGET`**: the switch accepts the old
  runner stopped only on this path (`--old-pair-stopped`). Read WB4's first two lines (which release is current); then
  run WB4 with `bash -s -- drained`: its finish passes the same flag, so the stopped old runner is expected there too.
  Then DR6TAIL (below), which runs DR6's lines from `release-retire.mjs mark-retired` on.
- **A lost ssh window during DR6**: DR6 went on by itself (the detached run): read its log. When the log ends without
  DR6's own last line, read the release table (WB4's first two lines): the new release current means WB4 with
  `drained`, then DR6TAIL; the old release current means DR6AGAIN, or rbD-B.

```sh
. /root/preview-archive/rNN-names.sh; for SV in runner api ui; do echo "== $SV"; journalctl -u "debateai-preview-$SV@$LABEL" -n 80 -o cat --no-pager | grep -E 'STARTUP_REFUSED|PRESTART_REFUSED|PREVIEW_MAIL_MODE|api.boot.failed|STOPPED_ON_FAILURE' | cut -c1-300; done
```

A `release-switch.mjs` command that refuses `RELEASE_SWITCH_BUSY` with `holderAlive` false left its lock behind: the
stale lock line under WB4 moves it aside.

#### DR6TAIL. DR6's last lines, after WB4 finished a drained switch

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# DR6TAIL: DR6's lines after the switch, once WB4 with drained finished it: the old release marked RETIRED, the edge, the end of the downtime, the backup timer.
ST=$(lc release-check.mjs status 2>&1) || { echo "$ST"; echo "DR6TAIL_NOT_DONE: release-check.mjs status refused, or its bad list names a draining runner stopped with open work (run its next command, then this step again)"; exit 1; }
[ "$(jq -r --arg l "$LABEL" '.releases[] | select(.label == $l) | .state' <<<"$ST")" = CURRENT ] || { echo "DR6TAIL_NOT_DONE: the release table does not name $LABEL current (WB4 with bash -s -- drained first): ask"; exit 1; }
OS=$(jq -r --arg o "$OLABEL" '.releases[] | select(.label == $o) | .state' <<<"$ST")
if [ "$OS" = RETIRED ]; then echo "$OLABEL is RETIRED already"; else
  MR=$(lc release-retire.mjs mark-retired --label "$OLABEL" 2>&1) || { echo "$MR"; echo "DR6TAIL_NOT_DONE: the old release could not be marked retired (reason above): ask"; exit 1; }
  echo "$MR"
fi
[ "$(edgekey)" = "200 $KEY" ] || { echo "DR6TAIL_NOT_DONE: the edge does not answer from the new release: ask"; exit 1; }
echo "DOWNTIME END $(date -u) ($(( $(date +%s) - $(tail -n 1 "$S/downtime-start-epoch") )) s)"
systemctl start debateai-preview-backup.timer || { echo "DR6TAIL_NOT_DONE: the backup timer did not start (the site is up): ask"; exit 1; }
echo DR6TAIL_DONE
```

What to expect: the retire line (or `RETIRED already`), `DOWNTIME END ...`, then `DR6TAIL_DONE`. Then as after
`DR6_DONE`: STEPCHECK on the upload that switches the step on, then AFTERDR6.

#### AFTERDR6. The state after the switch (read-only)

Right after `DR6_DONE` (or `DR6TAIL_DONE`), and after STEPCHECK on the upload that switches the step on. It changes
nothing. It reads the restore fence's first-start line (H11 step 3: `1` on the first release that carries it), the
backup timer (a switch finished through WB4 leaves it off until DR6TAIL), the old release `RETIRED`, the boot target
naming the new pair, and the new runner: active, no restart, and no start-up, login or refusal line in its journal.
The gates it could not read at its start are printed, not a stop: such a gate runs one call at a time in that runner
until its next restart.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# AFTERDR6: read-only, after DR6 (or DR6TAIL): the restore fence initialised, the backup timer, the old release RETIRED, the boot target on the new pair, the new runner's start.
RU=debateai-preview-runner@$LABEL
ST=$(lc release-check.mjs status 2>&1) || { echo "$ST"; echo "AFTERDR6_NOT_DONE: release-check.mjs status refused, or its bad list names a draining runner stopped with open work (run its next command, then this step again)"; exit 1; }
[ "$(jq -r --arg l "$LABEL" '.releases[] | select(.label == $l) | .state' <<<"$ST")" = CURRENT ] || { echo "AFTERDR6_NOT_DONE: $LABEL is not the current release: ask"; exit 1; }
BAD=''
T0=$(tail -n 1 "$S/downtime-start-epoch")
NI=$(journalctl -u "debateai-preview-api@$LABEL" --since "@$T0" -o cat --no-pager | grep -c '"event":"api.restore_fence","outcome":"INITIALISED"' || true); NR=$(journalctl -u "debateai-preview-api@$LABEL" --since "@$T0" -o cat --no-pager | grep -c '"event":"api.restore_fence","outcome":"RESTORE_REVOKED"' || true)
echo "restore fence: INITIALISED $NI, RESTORE_REVOKED $NR"
if [ -e "$S/api-$LABEL.env.before-fence" ] && [ "$NI" != 1 ]; then BAD="$BAD restore-fence"; fi
[ "$NR" = 0 ] || BAD="$BAD restore-fence"
TM=$(systemctl is-active debateai-preview-backup.timer || true); echo "backup timer: $TM"
[ "$TM" = active ] || BAD="$BAD backup-timer"
OS=$(jq -r --arg o "$OLABEL" '.releases[] | select(.label == $o) | .state' <<<"$ST"); echo "old release: $OS"
[ "$OS" = RETIRED ] || BAD="$BAD old-release"
if grep -qxF "Wants=debateai-preview-api@$LABEL.service debateai-preview-ui@$LABEL.service" /etc/systemd/system/debateai-preview.target.d/60-current-release.conf; then echo "boot target: the new pair"; else echo "boot target: NOT the new pair"; BAD="$BAD boot-target"; fi
RS=$(systemctl is-active "$RU" || true); RN=$(systemctl show -p NRestarts --value "$RU")
RJ=$(journalctl -u "$RU" _SYSTEMD_INVOCATION_ID="$(systemctl show -p InvocationID --value "$RU")" -o cat --no-pager || true)
GU=$(grep -o 'GATE_CAPACITY_UNREAD","gate":"[a-z]*"' <<<"$RJ" | sed 's/.*"gate":"//; s/"$//' | sort -u | tr '\n' ' ' || true)
echo "runner: $RS, restarts $RN; gates it could not read at its start: ${GU:-none}"
[ "$RS" = active ] && [ "$RN" = 0 ] || BAD="$BAD runner"
BADL=$(grep -E 'UNAUTHENTICATED|STARTUP_REFUSED|PRESTART_REFUSED|STOPPED_ON_FAILURE|_MISMATCH|_UNSEALED|ENGINE_REQUIRES|ENGINE_[A-Z_]*REFUSED|REGISTER_[A-Z_]*REFUSED' <<<"$RJ" || true)
[ -z "$BADL" ] || { echo "$BADL" | cut -c1-300; BAD="$BAD runner-journal"; }
[ -z "$BAD" ] || { echo "AFTERDR6_NOT_DONE:$BAD (the lines above; the site is up): ask"; exit 1; }
echo AFTERDR6_DONE
```

What to expect: `restore fence: INITIALISED 1, RESTORE_REVOKED 0` (on a later release `INITIALISED 0`), `backup timer:
active`, `old release: RETIRED`, `boot target: the new pair`, `runner: active, restarts 0; gates it could not read at
its start: none`, then `AFTERDR6_DONE`. `backup-timer` after a switch finished through WB4 means DR6TAIL was not run.
A `RESTORE_REVOKED` line means the fence saw a restore or a lost file: H11 step 4. A gate the runner could not read is
restarted into the runner later, when no debate runs and with the owner's yes ("Restart the runner only after ..." in
the gate README). Everything else: ask; the site stays up.

#### LATELINES. The proof or fence line, after DR5

Only when DR6's new API or website refused for a missing proof or fence line (MAIN-SITE.md's stage table names
`ui-api-proof` or `restore-fence-path`) and the switch did not write. PRECHECK makes this rare: it proves the lines
before the yes. After DR5 the launch plans exist, so SB5c and H11 step 2 refuse to run; a launch plan holds the env
file's path, owner and mode, not its lines, so a line can still go in. LATELINES adds each missing line once, with
SB5c's and H11 step 2's own lines, keeps the file before as `$S/<file>.before-lateline-<time>`, leaves a line that is
there as it is, and makes no proof copy (a missing or differing copy: ask). Run DR6AGAIN before it: it refuses while
the new API or website still runs or tries to start. Then DR6 again.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# LATELINES: after DR5, when DR6's new API or website refused for the proof or fence line: each missing line added once to the new release's own file (the file before kept in S). The switch has not written; nothing starts here.
A=$E/api-$LABEL.env; U=$E/ui-$LABEL.env; PRF=/etc/debateai-v3-preview/ui-api-proof; FENCE=/var/lib/debateai-v3-preview/api/restore-fence/fence; TS=$(date -u +%Y%m%dT%H%M%SZ)
ST=$(lc release-check.mjs status 2>&1) || { echo "$ST"; echo "LATELINES_NOT_DONE: release-check.mjs status refused, or its bad list names a draining runner stopped with open work (run its next command, then this step again)"; exit 1; }
[ "$(jq -r --arg o "$OLABEL" '.releases[] | select(.label == $o) | .state' <<<"$ST")" = CURRENT ] && [ "$(jq -r --arg l "$LABEL" '.releases[] | select(.label == $l) | .state' <<<"$ST")" = STAGED ] || { echo "LATELINES_NOT_DONE: $OLABEL is not CURRENT or $LABEL is not STAGED (after a switch that wrote: WB4 with bash -s -- drained, then DR6TAIL): ask"; exit 1; }
for SVC in api ui; do case "$(systemctl is-active "debateai-preview-$SVC@$LABEL" || true)" in inactive|failed) ;; *) echo "LATELINES_NOT_DONE: the new $SVC runs or still tries to start: run DR6AGAIN first, then LATELINES again"; exit 1;; esac; done
[ -s "$ART/api-launch.json" ] && [ -s "$ART/ui-launch.json" ] || { echo "LATELINES_NOT_DONE: the launch plans are missing (DR5 is not done: DR5RESUME)"; exit 1; }
grep -q "'DIALECTICAL_UI_API_PROOF_PATH'" "$CUI/dialectical-engine/deploy/preview-auth-dev/v1/environment.mjs" && grep -q 'UI_API_PROOF_PATH: z\.' "$CAPI/dialectical-engine/packages/register/src/runtime-environment.ts" && grep -q RESTORE_FENCE_PATH "$CAPI/dialectical-engine/packages/register/src/runtime-environment.ts" || { echo "LATELINES_NOT_DONE: this release does not know the proof or fence settings: ask"; exit 1; }
UU=$(systemctl show -p User --value "debateai-preview-ui@$OLABEL")
[ -n "$UU" ] && [ "$(stat -c '%a %U' "$PRF/ui.secret" 2>/dev/null || true)" = "400 $UU" ] && [ "$(stat -c '%a %U' "$PRF/api/proof.secret" 2>/dev/null || true)" = "600 $AU" ] && cmp -s "$PRF/ui.secret" "$PRF/api/proof.secret" || { echo "LATELINES_NOT_DONE: a proof copy is missing, the two differ, or a copy has the wrong owner (this step adds lines only; nothing changed): ask"; exit 1; }
[ "$(stat -c '%a %U %G' "${FENCE%/*}" 2>/dev/null || true)" = "700 $AU $AGRP" ] || { echo "LATELINES_NOT_DONE: the fence folder is not the API's 0700 folder (FENCEDIR first; nothing changed)"; exit 1; }
addline() {
  local F=$1 K=$2 V=$3 B
  B=$S/${1##*/}.before-lateline-$K-$TS
  if [ "$(grep -c "^$K=" "$F" || true)" = 1 ] && grep -qxF "$K=$V" "$F"; then echo "${F##*/}: $K there already"; return 0; fi
  [ "$(grep -c "^$K=" "$F" || true)" = 0 ] || { echo "LATELINES_NOT_DONE: ${F##*/} names $K with another value: ask"; exit 1; }
  [ ! -e "$B" ] || { echo "LATELINES_NOT_DONE: $B exists (run it again a second later)"; exit 1; }
  cp -p "$F" "$B"
  ( umask 077; awk 1 "$F" > "$F.new"; printf '%s=%s\n' "$K" "$V" >> "$F.new" )
  chown --reference="$F" "$F.new"
  chmod --reference="$F" "$F.new"
  mv "$F.new" "$F"
  [ "$(grep -c "^$K=" "$F")" = 1 ] && grep -qxF "$K=$V" "$F" && diff <(grep -v "^$K=" "$B") <(grep -v "^$K=" "$F") > /dev/null && [ "$(stat -c '%a %U:%G' "$F")" = "$(stat -c '%a %U:%G' "$B")" ] || { echo "LATELINES_NOT_DONE: ${F##*/} is not the file before plus the one line (the file before is $B): ask"; exit 1; }
  echo "${F##*/}: $K added (the file before is $B)"
}
addline "$A" UI_API_PROOF_PATH "$PRF/api/proof.secret"
addline "$U" DIALECTICAL_UI_API_PROOF_PATH "$PRF/ui.secret"
addline "$A" RESTORE_FENCE_PATH "$FENCE"
lc release-env.mjs same --labels "$LABEL" --slots "$SLOT" || { echo "LATELINES_NOT_DONE: a SAME check is BAD (above; the files before are in S): ask"; exit 1; }
echo LATELINES_DONE
```

What to expect: one line per setting (`there already` or `added`), the SAME checks, then `LATELINES_DONE`. Then
DR6.

#### DR6AGAIN. DR6 made runnable again, before the switch wrote

DR6 refuses to run while any of the new runner, API and website runs. After a refused start the new API and website try
to start again by themselves (every 30 seconds), and systemd refuses a fifth start of a unit within 15 minutes. So after
a stopped DR6 whose switch did not write, DR6AGAIN runs first: it stops the new website and API, stops the new runner
only when nothing is open (as rbD-B does), and clears systemd's count of failed starts for the three. Then the cause is
fixed (LATELINES, FENCEDIR, or RETIRED_ENV and REMOVALSCHECK when MAIN-SITE.md's stage table names them), then DR6
runs again. It refuses when the
release table names the new release current: then the switch wrote, and the way on is WB4 with `drained`, then DR6TAIL,
never DR6 again.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# DR6AGAIN: after DR6 stopped before its switch wrote: the new website and API stopped, the new runner too when nothing is open, their start counts cleared, so DR6 can run again. The old release stays CURRENT; the site stays down.
ST=$(lc release-check.mjs status 2>&1) || { echo "$ST"; echo "DR6AGAIN_NOT_DONE: release-check.mjs status refused, or its bad list names a draining runner stopped with open work (run its next command, then this step again)"; exit 1; }
[ "$(jq -r --arg o "$OLABEL" '.releases[] | select(.label == $o) | .state' <<<"$ST")" = CURRENT ] && [ "$(jq -r --arg l "$LABEL" '.releases[] | select(.label == $l) | .state' <<<"$ST")" = STAGED ] || { echo "DR6AGAIN_NOT_DONE: $OLABEL is not CURRENT or $LABEL is not STAGED: when the switch wrote, WB4 with bash -s -- drained, then DR6TAIL (never DR6 again); otherwise ask"; exit 1; }
systemctl stop "debateai-preview-ui@$LABEL" "debateai-preview-api@$LABEL" || true
case "$(systemctl is-active "debateai-preview-runner@$LABEL" || true)" in
  inactive|failed) ;;
  *) OW=x; for i in $(seq 1 120); do OW=$(psqlq "SELECT count(*) FROM core.work_item WHERE state IN ('READY', 'CLAIMED')"); [ "$OW" = 0 ] && break; sleep 5; done
     [ "$OW" = 0 ] || { echo "DR6AGAIN_NOT_DONE: the new runner still holds $OW open item(s) after 10 minutes (a busy runner is never stopped): ask"; exit 1; }
     systemctl stop "debateai-preview-runner@$LABEL" || true;;
esac
for U in runner api ui; do case "$(systemctl is-active "debateai-preview-$U@$LABEL" || true)" in inactive|failed) ;; *) echo "DR6AGAIN_NOT_DONE: the new $U is still running: ask"; exit 1;; esac; done
systemctl reset-failed "debateai-preview-runner@$LABEL" "debateai-preview-api@$LABEL" "debateai-preview-ui@$LABEL" || true
for U in runner api ui; do echo "$U@$LABEL: $(systemctl show -p ActiveState --value "debateai-preview-$U@$LABEL"), restarts $(systemctl show -p NRestarts --value "debateai-preview-$U@$LABEL")"; done
echo "now fix the cause (LATELINES, FENCEDIR, or RETIRED_ENV then REMOVALSCHECK, as the stage table names them), then run DR6 again (the old release stays CURRENT; the site stays down)"
echo DR6AGAIN_DONE
```

What to expect: three lines `<unit>: inactive, restarts 0` (or `failed`), the line that says what comes next, then
`DR6AGAIN_DONE`. Then the fix, when there is one, and DR6.

#### The ways back from the drained path

After any way back, run GATES4 ("The Amazon Bedrock gate: removed, and the steps every upload keeps"): it reads all five gates' code
and state, while the ways back themselves read only the DeepInfra and Anthropic gates before they start the old runner.

**rbD-A: before DR4** (no migration ran). The old release is still CURRENT and untouched: start it again. A
database-side unit that is not active (DR3 stopped half way) needs DBBACK first. When DR2 stopped after the old website
and API were stopped but before the old runner (`a debate was admitted during the stop`), rbD-A starts the website and
API and leaves the runner as it is: it never stopped.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# rbD-A: start the old release again. Only before DR4.
for U in postgresql hatchet hatchet-gateway; do [ "$(systemctl is-active debateai-preview-$U || true)" = active ] || { echo "RBD_A_NOT_DONE: $U is not active (DBBACK first)"; exit 1; }; done
[ "$(psqlq "SELECT count(*)||'|'||max(name) FROM public.debateai_schema_migration")" = "$(cat "$S/ledger-before")" ] || { echo "RBD_A_NOT_DONE: a migration ran: use rbD-B"; exit 1; }
if [ "$(systemctl is-active "debateai-preview-api@$OLABEL" || true)" = active ]; then echo "the old API is running already (DR2 stopped before it stopped it): not started again"; else
  T0=$(date +%s)
  systemctl start "debateai-preview-api@$OLABEL" || echo "systemctl start of the old API returned non-zero"
  for i in $(seq 1 80); do [ "$(journalctl -u "debateai-preview-api@$OLABEL" --since "@$T0" -o cat --no-pager | grep -cE 'PREVIEW_API_STARTED|PREVIEW_API_STARTUP_REFUSED|PREVIEW_LIFECYCLE_PRESTART_REFUSED' || true)" -gt 0 ] && break; sleep 3; done
  [ "$(journalctl -u "debateai-preview-api@$OLABEL" --since "@$T0" -o cat --no-pager | grep 'PREVIEW_API_STARTED' | grep -c "\"releaseKey\":\"$OKEY\"" || true)" -ge 1 ] || { echo "RBD_A_NOT_DONE: the old API did not start on $OKEY"; exit 1; }
fi
systemctl start "debateai-preview-ui@$OLABEL" || echo "systemctl start of the old website returned non-zero"
EK=x; for i in $(seq 1 40); do EK=$(edgekey); [ "$EK" = "200 $OKEY" ] && break; sleep 3; done
[ "$EK" = "200 $OKEY" ] || { echo "RBD_A_NOT_DONE: the edge does not answer from the old release"; exit 1; }
echo "DOWNTIME END (rbD-A) $(date -u)"
systemctl start debateai-preview-backup.timer || { echo "RBD_A_NOT_DONE: the backup timer did not start"; exit 1; }
if [ "$(systemctl is-active "debateai-preview-runner@$OLABEL" || true)" = active ]; then echo "the old runner never stopped (DR2 stopped before its runner step): nothing to start"; echo RBD_A_DONE; exit 0; fi
[ "$(gs "$GD" "$PD" | jq -r .state)" = active ] && [ "$(gs "$GAN" "$PAN" | jq -r .state)" = active ] || { echo "RBD_A_NOT_DONE: a gate is not active; the old runner is left stopped"; exit 1; }
T1=$(date +%s); systemctl start "debateai-preview-runner@$OLABEL" || echo "systemctl start of the old runner returned non-zero"
for i in $(seq 1 80); do [ "$(journalctl -u "debateai-preview-runner@$OLABEL" --since "@$T1" -o cat --no-pager | grep -cE 'PREVIEW_RUNNER_(STARTED|STARTUP_REFUSED|STOPPED_ON_FAILURE)|PREVIEW_LIFECYCLE_PRESTART_REFUSED' || true)" -gt 0 ] && break; sleep 3; done
[ "$(journalctl -u "debateai-preview-runner@$OLABEL" --since "@$T1" -o cat --no-pager | grep '^PREVIEW_RUNNER_STARTED ' | grep -c "\"releaseKey\":\"$OKEY\"" || true)" -ge 1 ] || { echo "RBD_A_NOT_DONE: the old runner did not start cleanly"; exit 1; }
echo RBD_A_DONE
```

**The numbers on the drained path (SB3's `NEWNUM`).** DR6 marks the old release retired, so there is no switch back to
it (no WB2) once the upload is done. Numbers published by a drained upload come back in one of two ways only: rbD-B,
which puts back DR3's cold copy and with it the old numbers, and loses everything written since DR3 (sign-ups, debates,
payments); or SB3c (`KEEP` = the inputs the upload named; `SRC` = the plan it compared with, which its record names:
`jq -r .from.path <that upload's artifacts folder>/site-inputs.json`) and then the next upload, with those inputs
named in its `NEWNUM`. The second way loses nothing and takes one more upload. The folder is the one of the upload
that published the numbers, not `$ART` of a later upload's names file: SB3c's last line names the settings version it
wrote from, which must be the one before the change. For a plan's limits the two ways differ. rbD-B brings the old
numbers back for everyone at once: the record of the switch goes with the copy. The second way is an upload like any
other, so a limit it lowers again reaches each person from their own next month, and the people whose month saw the
higher number keep it until then.

**rbD-B: from DR4 on.** The new release stops (its runner only with nothing open), the cold copy's data and config
folders come back (the current ones moved aside, never deleted), the lock goes back to its copy from SB1 (the new
release's entry leaves it; the old one's is byte for byte the same), the new release's instance drop-ins move into
`$S/systemd-new-<time>/`, the old release's retire timers are turned off (the switch armed them; mark-retired may not
have run) and the boot target's drop-in goes back to SB1's copy (the switch pointed it at the new pair; the current one
moves into `$S`), and the old release starts again. Right after the restored database answers, it revokes the restored
sessions and marks the restore fence (H11) before any API starts. Everything written to the database after DR3 is lost
with it. Sign-outs, password changes and other revocations since then would come back with it, so the script revokes
every restored session first. When the release it starts carries NV-07, the public library stays empty until the owner
releases the hold: H11 step 4. It reads the two database folders' mode and owner from `$S/pg18-modes`, which DR3 wrote
before its copy, so it compares the restored folders with their modes before the downtime.

**If real payments were on at any time since DR3** (`deploy/preview-auth-dev/v1/MAIN-SITE.md` part 7), run its
LIVEAFTER (7.12) first, and never run rbD-B unless it ends with `LIVEAFTER_DONE`.

**If rbD-B stopped**: ask. After an rbD-B that ended with `RBD_B_DONE`, run GATES4 (above). rbD-B leaves the operator
tools folder as SWAP made it.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# rbD-B: from DR4 on. Stop the new release, restore DR3's cold copy (data and config), the lock of SB1, start the old release.
TS=$(date -u +%Y%m%dT%H%M%SZ); PGP=/var/lib/postgresql/18; PGC=/etc/debateai-v3-preview/postgresql; SOCK=/run/debateai-v3-preview/postgresql; UD=/etc/systemd/system
LEDGER0=$(cat "$S/ledger-before"); REG0=$(cat "$S/register-before")
sha256sum -c --quiet "$S/pg18-cold.sha256" && [ -s "$S/release-lock.before.json" ] || { echo "RBD_B_NOT_DONE: the cold copy or the lock copy is missing (nothing stopped)"; exit 1; }
if [ -s "$S/pg18-modes" ]; then MODE0=$(sed -n 1p "$S/pg18-modes"); CMODE0=$(sed -n 2p "$S/pg18-modes"); else MODE0=$(stat -c '%a %U:%G' "$PGP/v3-preview"); CMODE0=$(stat -c '%a %U:%G' "$PGC"); fi
systemctl stop "debateai-preview-ui@$LABEL" "debateai-preview-api@$LABEL" debateai-preview-backup.timer || true
case "$(systemctl is-active "debateai-preview-runner@$LABEL" || true)" in
  inactive|failed) ;;
  *) OW=x; for i in $(seq 1 120); do OW=$(psqlq "SELECT count(*) FROM core.work_item WHERE state IN ('READY', 'CLAIMED')"); [ "$OW" = 0 ] && break; sleep 5; done
     [ "$OW" = 0 ] || { echo "RBD_B_NOT_DONE: the new runner still holds $OW open item(s) after 10 minutes; the site is DOWN: ask (a busy runner is never stopped)"; exit 1; }
     systemctl stop "debateai-preview-runner@$LABEL" || true;;
esac
for U in "runner@$LABEL" "ui@$LABEL" "api@$LABEL" "runner@$OLABEL" "ui@$OLABEL" "api@$OLABEL"; do case "$(systemctl is-active "debateai-preview-$U" || true)" in inactive|failed) ;; *) echo "RBD_B_NOT_DONE: $U is still running"; exit 1;; esac; done
for TM in "debateai-preview-runner-retire@$OLABEL.timer" "debateai-preview-runner-retire-check@$OLABEL.timer"; do if [ "$(systemctl show -p LoadState --value "$TM")" = loaded ]; then systemctl disable --now "$TM" || { echo "RBD_B_NOT_DONE: systemctl disable --now $TM failed; the new release is stopped, nothing restored yet"; exit 1; }; fi; done
TG=$UD/debateai-preview.target.d/60-current-release.conf; TGC=$S/rbD-target-$TS
install -d -o root -g root -m 0700 "$TGC"
tar -C "$TGC" -xzf "$S/systemd-before.tgz" debateai-preview.target.d/60-current-release.conf || { echo "RBD_B_NOT_DONE: SB1's copy of the boot target drop-in is missing; the new release is stopped, nothing restored yet"; exit 1; }
grep -qxF "Wants=debateai-preview-api@$OLABEL.service debateai-preview-ui@$OLABEL.service" "$TGC/debateai-preview.target.d/60-current-release.conf" || { echo "RBD_B_NOT_DONE: SB1's copy of the boot target drop-in does not name the old pair; nothing restored yet: ask"; exit 1; }
if ! cmp -s "$TGC/debateai-preview.target.d/60-current-release.conf" "$TG"; then
  if [ -e "$TG" ]; then mv "$TG" "$S/60-current-release.conf.after-$TS" || { echo "RBD_B_NOT_DONE: the boot target drop-in did not move aside; nothing restored yet"; exit 1; }; fi
  install -o root -g root -m 0644 "$TGC/debateai-preview.target.d/60-current-release.conf" "$TG" || { echo "RBD_B_NOT_DONE: SB1's boot target drop-in did not go back (the switch's one is $S/60-current-release.conf.after-$TS)"; exit 1; }
fi
install -d -o root -g root -m 0700 "$S/systemd-new-$TS"
for SVC in api ui runner; do if [ -e "$UD/debateai-preview-$SVC@$LABEL.service.d" ]; then mv "$UD/debateai-preview-$SVC@$LABEL.service.d" "$S/systemd-new-$TS/"; fi; done
mv "$LOCK" "$S/release-lock.after-$TS.json"; cp -p "$S/release-lock.before.json" "$LOCK"
cmp -s "$S/release-lock.before.json" "$LOCK" || { echo "RBD_B_NOT_DONE: the lock did not go back to its copy"; exit 1; }
systemctl daemon-reload
CID0=$(docker ps -q --no-trunc --filter label=com.docker.compose.project=debateai-v3-preview --filter label=com.docker.compose.service=hatchet-lite || true)
systemctl stop debateai-preview-hatchet-gateway debateai-preview-hatchet debateai-preview-postgresql || { echo "RBD_B_NOT_DONE: a stop failed (look first)"; exit 1; }
mv "$PGP/v3-preview" "$PGP/v3-preview.after-$TS" || { echo "RBD_B_NOT_DONE: the data folder could not be moved aside; the database is STOPPED"; exit 1; }
tar -C "$PGP" -xzf "$S/pg18-v3-preview-cold.tgz" || { echo "RBD_B_NOT_DONE: the data restore failed; the database is STOPPED"; exit 1; }
mv "$PGC" "$PGC.after-$TS" || { echo "RBD_B_NOT_DONE: the config folder could not be moved aside; the database is STOPPED"; exit 1; }
tar -C /etc/debateai-v3-preview -xzf "$S/pg18-v3-preview-config.tgz" || { echo "RBD_B_NOT_DONE: the config restore failed; the database is STOPPED"; exit 1; }
[ "$(stat -c '%a %U:%G' "$PGP/v3-preview")" = "$MODE0" ] && [ "$(stat -c '%a %U:%G' "$PGC")" = "$CMODE0" ] || { echo "RBD_B_NOT_DONE: a restored folder's mode or owner differs; the database is STOPPED"; exit 1; }
systemctl start debateai-preview-postgresql || { echo "RBD_B_NOT_DONE: PostgreSQL did not start on the restored folders"; exit 1; }
for i in $(seq 1 30); do /usr/lib/postgresql/18/bin/pg_isready -q -h "$SOCK" -p 5434 && break; sleep 2; done
[ "$(psqlq "SELECT count(*)||'|'||max(name) FROM public.debateai_schema_migration")" = "$LEDGER0" ] && [ "$(psqlq "SELECT register_version FROM register.register_version ORDER BY register_version DESC LIMIT 1")" = "$REG0" ] || { echo "RBD_B_NOT_DONE: the restored database is not ledger $LEDGER0, register $REG0"; exit 1; }
psqlq "UPDATE identity.session SET revoked_at = GREATEST(clock_timestamp(), created_at) WHERE revoked_at IS NULL" >/dev/null && psqlq "UPDATE staff.privilege_session SET revoked_at = GREATEST(clock_timestamp(), created_at) WHERE revoked_at IS NULL" >/dev/null || { echo "RBD_B_NOT_DONE: the restored sessions were not revoked; the database is up, the app services are stopped"; exit 1; }
FENCE=/var/lib/debateai-v3-preview/api/restore-fence/fence; FH=$(psqlq "SELECT to_regclass('identity.restore_fence') IS NOT NULL") || { echo "RBD_B_NOT_DONE: the restored database did not answer the fence question; the sessions are revoked, the app services are stopped"; exit 1; }
if [ -d "${FENCE%/*}" ]; then case "$FH" in t) install -m 0600 -o "$(stat -c %U "${FENCE%/*}")" -g "$(stat -c %G "${FENCE%/*}")" /dev/null "$FENCE" || { echo "RBD_B_NOT_DONE: the restore fence was not marked; the app services are stopped"; exit 1; } ;; f) if [ -e "$FENCE" ]; then mv "$FENCE" "$S/restore-fence.before-$TS" || { echo "RBD_B_NOT_DONE: the restore fence did not move aside; the app services are stopped"; exit 1; }; fi ;; *) echo "RBD_B_NOT_DONE: the fence answer was '$FH'; the sessions are revoked, the app services are stopped"; exit 1 ;; esac; fi
systemctl start debateai-preview-hatchet || { echo "RBD_B_NOT_DONE: Hatchet did not start"; exit 1; }
CID=; for i in $(seq 1 30); do CID=$(docker ps -q --no-trunc --filter label=com.docker.compose.project=debateai-v3-preview --filter label=com.docker.compose.service=hatchet-lite || true); [ -n "$CID" ] && break; sleep 2; done
[ -n "$CID" ] && { [ -z "$CID0" ] || [ "$CID" = "$CID0" ]; } || { echo "RBD_B_NOT_DONE: the Hatchet container is missing or changed; the gateway is NOT started: stop and ask"; exit 1; }
W=$(/usr/bin/env -i PATH=/usr/local/bin:/usr/bin:/bin /usr/local/bin/node /opt/debateai-v3-preview/operator/gateway/gateway-route-witness.mjs check 2>&1) && grep -q PASS <<<"$W" || { echo "RBD_B_NOT_DONE: the gateway witness did not say PASS (its output stays unprinted: it may name an address); the gateway is NOT started"; exit 1; }
systemctl start debateai-preview-hatchet-gateway.service || { echo "RBD_B_NOT_DONE: the gateway did not start"; exit 1; }
T0=$(date +%s)
systemctl start "debateai-preview-api@$OLABEL" || echo "systemctl start of the old API returned non-zero"
for i in $(seq 1 80); do [ "$(journalctl -u "debateai-preview-api@$OLABEL" --since "@$T0" -o cat --no-pager | grep -cE 'PREVIEW_API_STARTED|PREVIEW_API_STARTUP_REFUSED|PREVIEW_LIFECYCLE_PRESTART_REFUSED' || true)" -gt 0 ] && break; sleep 3; done
[ "$(journalctl -u "debateai-preview-api@$OLABEL" --since "@$T0" -o cat --no-pager | grep 'PREVIEW_API_STARTED' | grep -c "\"releaseKey\":\"$OKEY\"" || true)" -ge 1 ] || { echo "RBD_B_NOT_DONE: the old API did not start on $OKEY"; exit 1; }
systemctl start "debateai-preview-ui@$OLABEL" || echo "systemctl start of the old website returned non-zero"
EK=x; for i in $(seq 1 40); do EK=$(edgekey); [ "$EK" = "200 $OKEY" ] && break; sleep 3; done
[ "$EK" = "200 $OKEY" ] || { echo "RBD_B_NOT_DONE: the edge does not answer from the old release"; exit 1; }
echo "DOWNTIME END (rbD-B) $(date -u)"
systemctl start debateai-preview-backup.timer || { echo "RBD_B_NOT_DONE: the backup timer did not start"; exit 1; }
[ "$(gs "$GD" "$PD" | jq -r .state)" = active ] && [ "$(gs "$GAN" "$PAN" | jq -r .state)" = active ] || { echo "RBD_B_NOT_DONE: a gate is not active; the old runner is left stopped (ask)"; exit 1; }
T1=$(date +%s); systemctl start "debateai-preview-runner@$OLABEL" || echo "systemctl start of the old runner returned non-zero"
for i in $(seq 1 80); do [ "$(journalctl -u "debateai-preview-runner@$OLABEL" --since "@$T1" -o cat --no-pager | grep -cE 'PREVIEW_RUNNER_(STARTED|STARTUP_REFUSED|STOPPED_ON_FAILURE)|PREVIEW_LIFECYCLE_PRESTART_REFUSED' || true)" -gt 0 ] && break; sleep 3; done
[ "$(journalctl -u "debateai-preview-runner@$OLABEL" --since "@$T1" -o cat --no-pager | grep '^PREVIEW_RUNNER_STARTED ' | grep -c "\"releaseKey\":\"$OKEY\"" || true)" -ge 1 ] || { echo "RBD_B_NOT_DONE: the old runner did not start cleanly"; exit 1; }
echo "kept for the owner: $PGP/v3-preview.after-$TS and $PGC.after-$TS (they hold secrets), $S/systemd-new-$TS, $S/release-lock.after-$TS.json (and $S/60-current-release.conf.after-$TS when the switch had run)"
echo RBD_B_DONE
```

#### AGAINSAME. A second attempt with the same names file

After rbD-A or rbD-B, when the owner chooses to try the same upload again with the same names file and the same `REV`
(nothing in the commit changed). The site is up. What the first attempt left would stop the second inside its
downtime: DR2, DR3, DR4 and DR5 each refuse to find an earlier file. AGAINSAME moves those files into
`$S/attempt-<time>/` (nothing is deleted): the cold copy and its sha256, `pg18-modes`, `new-register-version`, the
`systemd-new-<time>` folders rbD-B made, DR4's two files and DR5's seven. It checks SB3's plan and proposal against
their sha256 and puts the plan back into the release's native-plan file, where DR4 expects it. With `ENVAGAIN=yes` it
also moves the three new env files and every copy their steps kept (`<file>.before-...`), so the env files are made
again: DR1, then FENCEDIR, SB5c, H11 step 2, BEDROCK_ENV, RETIRED_ENV, OPENAI_ENV and SB5d as this upload needs them. Leave `ENVAGAIN` empty
when the env files are fine: PRECHECK reads them again anyway. Its guards come first: the old release current and the
new one not in the release table, the lock as SB1 copied it, the ledger and the register as SB1 read them, nothing of
the new release running and none of its drop-in folders in place, the old website and API up, and room for a second
cold copy.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# AGAINSAME: before a second attempt with the same names file, after rbD-A or rbD-B, with the site up: what the first attempt left moves into S/attempt-<time>, and SB3's plan goes back in place. Nothing is deleted.
ENVAGAIN=''                                               # yes: the three new env files are made again too (DR1, FENCEDIR, SB5c, H11 step 2, BEDROCK_ENV, RETIRED_ENV, OPENAI_ENV, SB5d); else empty
UD=/etc/systemd/system; PGP=/var/lib/postgresql/18; D=$S/attempt-$(date -u +%Y%m%dT%H%M%SZ)
LEDGER0=$(cat "$S/ledger-before"); REG0=$(cat "$S/register-before")
case "$ENVAGAIN" in ''|yes) ;; *) echo "AGAINSAME_NOT_DONE: ENVAGAIN is yes or empty"; exit 1;; esac
ST=$(lc release-check.mjs status 2>&1) || { echo "$ST"; echo "AGAINSAME_NOT_DONE: release-check.mjs status refused, or its bad list names a draining runner stopped with open work (run its next command, then this step again)"; exit 1; }
[ "$(jq -r --arg o "$OLABEL" '.releases[] | select(.label == $o) | .state' <<<"$ST")" = CURRENT ] && [ "$(jq -r --arg l "$LABEL" '[.releases[] | select(.label == $l)] | length' <<<"$ST")" = 0 ] || { echo "AGAINSAME_NOT_DONE: the old release is not CURRENT, or the release table names $LABEL (rbD-A or rbD-B first): ask"; exit 1; }
cmp -s "$S/release-lock.before.json" "$LOCK" || { echo "AGAINSAME_NOT_DONE: the lock is not SB1's copy: ask"; exit 1; }
[ "$(psqlq "SELECT count(*)||'|'||max(name) FROM public.debateai_schema_migration")" = "$LEDGER0" ] && [ "$(psqlq "SELECT register_version FROM register.register_version ORDER BY register_version DESC LIMIT 1")" = "$REG0" ] || { echo "AGAINSAME_NOT_DONE: the ledger or the register is not SB1's (after DR4 only rbD-B brings them back): ask"; exit 1; }
for U in runner ui api; do case "$(systemctl is-active "debateai-preview-$U@$LABEL" || true)" in inactive|failed) ;; *) echo "AGAINSAME_NOT_DONE: the new $U runs: ask"; exit 1;; esac; done
for SVC in api ui runner; do [ ! -e "$UD/debateai-preview-$SVC@$LABEL.service.d" ] || { echo "AGAINSAME_NOT_DONE: the new release's $SVC drop-in folder is in place (rbD-B moves it): ask"; exit 1; }; done
for U in ui api; do [ "$(systemctl is-active "debateai-preview-$U@$OLABEL" || true)" = active ] || { echo "AGAINSAME_NOT_DONE: the old $U is not running (the site is not up): ask"; exit 1; }; done
sha256sum -c --quiet "$S/plan-proposal.sha256" || { echo "AGAINSAME_NOT_DONE: SB3's plan or proposal changed: SB3b, then SB3 again, then a new yes: ask"; exit 1; }
SIZE=$(du -sm "$PGP/v3-preview" 2>/dev/null | cut -f1 || true); AVAIL=$(df --output=avail -BM / | tail -1 | tr -dc 0-9)
[ -n "$SIZE" ] || { echo "AGAINSAME_NOT_DONE: the data folder's size is unread (nothing moved): run it again; then ask"; exit 1; }
[ "$AVAIL" -gt $((SIZE * 2 + 2048)) ] || { echo "AGAINSAME_NOT_DONE: not enough free space for a second cold copy (nothing moved): ask"; exit 1; }
[ ! -e "$D" ] || { echo "AGAINSAME_NOT_DONE: $D exists (run it again a second later)"; exit 1; }
install -d -o root -g root -m 0700 "$D"
for F in pg18-v3-preview-cold.tgz pg18-v3-preview-config.tgz pg18-cold.sha256 pg18-modes new-register-version; do if [ -e "$S/$F" ]; then mv "$S/$F" "$D/" || { echo "AGAINSAME_NOT_DONE: $S/$F did not move into $D: ask"; exit 1; }; fi; done
for F in "$S"/systemd-new*; do if [ -e "$F" ]; then mv "$F" "$D/" || { echo "AGAINSAME_NOT_DONE: $F did not move into $D: ask"; exit 1; }; fi; done
for F in native-plan-apply-and-plan.json native-apply-and-plan.json native-plan-publish.json register-published.json native-plan-verify.json native-first-verify.json api-launch.json ui-launch.json runner-launch.json; do if [ -e "$ART/$F" ]; then mv "$ART/$F" "$D/" || { echo "AGAINSAME_NOT_DONE: $ART/$F did not move into $D: ask"; exit 1; }; fi; done
if [ "$ENVAGAIN" = yes ]; then
  for SVC in api ui runner; do if [ -e "$E/$SVC-$LABEL.env" ]; then mv "$E/$SVC-$LABEL.env" "$D/" || { echo "AGAINSAME_NOT_DONE: $SVC-$LABEL.env did not move into $D: ask"; exit 1; }; fi; done
  for F in "$S"/*-"$LABEL".env.before-*; do if [ -e "$F" ]; then mv "$F" "$D/" || { echo "AGAINSAME_NOT_DONE: $F did not move into $D: ask"; exit 1; }; fi; done
fi
put "$ART/native-plan-plan.json" || { echo "AGAINSAME_NOT_DONE: put of SB3's plan failed (the first attempt's files are in $D): ask"; exit 1; }
cmp -s "$ART/native-plan-plan.json" "$NP" || { echo "AGAINSAME_NOT_DONE: this release's native-plan file is not SB3's plan: ask"; exit 1; }
echo "the first attempt's files: $D; SB3's plan is in place; env files $([ "$ENVAGAIN" = yes ] && echo "moved too: DR1 next" || echo kept)"
echo "then: PRECHECK, GATEREADY, GATELIVE, AMAZONROWS, REMOVALSCHECK, a new yes, DR2"
echo AGAINSAME_DONE
```

What to expect: the line naming the folder, the line naming what comes next, then `AGAINSAME_DONE`. The yes before
DR2 is given again, fresh, after `PRECHECK_DONE`, `GATEREADY_DONE`, `GATELIVE_DONE`, `AMAZONROWS_DONE` and
`REMOVALSCHECK_DONE`. SWAP of the second attempt
says `OPERATOR_FOLDER_ALREADY_THIS_RELEASE` when rbD-B left this release's tools in place: never skip SWAP by hand.

**A second attempt with a new number** (a new SB1, for example with a fixed commit) needs no AGAINSAME: it has its own
`$S`. The first attempt's `$S` keeps its cold copy and, when its SWAP ran, `operator-lifecycle-v1.before` (the tools
before that swap); the new attempt's SWAP compares the installed tools with its own release and swaps only when they
differ. A3's 15 GB rule reads the free space before the staging, and the first attempt's copies count.

### Infrastructure maintenance

PostgreSQL, Hatchet, Caddy and the gates' software are shared by both releases, so maintenance on them is planned only
while no release drains (spec §4): a restart would cut a draining runner's calls. `release-check.mjs maintenance` must
pass first; the flag `/etc/debateai-v3-preview/lifecycle/maintenance-pending` then exists while the work is planned and
done (no switch or rollback starts, and the release check says `NO_MAINTENANCE` BAD), and moves into `$S` after. The
maintenance itself follows its own reviewed steps. Both scripts read the names file of the release that is current now,
or, for PM2 inside them, the uploading release's (see "Payment marks: the files and Caddy's rule").

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# MT1: no release drains, then the maintenance flag. Nothing else changes.
MF=/etc/debateai-v3-preview/lifecycle/maintenance-pending
[ ! -e "$MF" ] || { echo "MT1_NOT_DONE: the maintenance flag exists already (look first)"; exit 1; }
MA=$(lc release-check.mjs maintenance 2>&1) || { echo "$MA"; echo "MT1_NOT_DONE: a release is draining (named above): plan the maintenance once it has retired"; exit 1; }
echo "$MA"
install -o root -g root -m 0600 /dev/null "$MF"
echo "MAINTENANCE_PENDING since $(date -u)"
echo MT1_DONE
```

After the maintenance:

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# MT2: the maintenance is over: the flag moves into S, and the release table is read once.
MF=/etc/debateai-v3-preview/lifecycle/maintenance-pending
[ -e "$MF" ] || { echo "MT2_NOT_DONE: there is no maintenance flag"; exit 1; }
mv "$MF" "$S/maintenance-pending.done-$(date -u +%Y%m%dT%H%M%SZ)"
ST=$(lc release-check.mjs status 2>&1) || { echo "$ST"; echo "MT2_NOT_DONE: release-check.mjs status refused, or its bad list names a draining runner stopped with open work (run its next command, then this step again; the flag is already moved)"; exit 1; }
jq -r '.releases[] | "\(.label) \(.state) units \(.units.api)/\(.units.ui)/\(.units.runner)"' <<<"$ST"
echo MT2_DONE
```

### Payment marks: the files and Caddy's rule

**NETOPIA's hosted logo replaces these files.** When the new release's ui file has `NETOPIA_LOGO_ID` (SB5d), the
footer and the checkout show NETOPIA's own picture, loaded by the visitor's browser from NETOPIA's server; it already
holds the Visa and Mastercard marks, and the website then draws none of the three files. With it, PM1, SB5b, MT1, PM2
and MT2 are not needed. The three files and the steps below stay for a site without the logo id.

**In plain words.** The website's footer and checkout show the NETOPIA, Visa and Mastercard marks at
`/payment-marks/netopia.svg`, `/payment-marks/visa.svg` and `/payment-marks/mastercard.svg` (`deploy/vps/README.md`
§14.7). Their official files are never in the repository or a release folder: the repository is public, the brands'
terms forbid redistributing their artwork, and a release folder must equal git exactly. Root keeps them in
`/etc/debateai-v3-preview/public/payment-marks/` (a root-owned 0755 folder, each file root-owned 0644), outside every
release, and Caddy serves exactly those three names from there, behind the test-site password. The website shows the
marks its setting `PAYMENT_MARKS_AVAILABLE` names, in its release's own ui file. Three steps:
- PM1 copies the files in. It runs any time after SB1, and again whenever a file changes (for example when NETOPIA's
  logo arrives). It never removes a file. Once PM2's rule is in, Caddy serves a new file at once, with no restart.
- PM2 adds Caddy's rule, once, inside a maintenance window (MT1 before it, MT2 after it), on the owner's yes.
- SB5b ("Side-by-side release" above) writes the list into the new release's ui file. The website reads it when it
  starts, so the footer changes with the switch.

**The first time (the first upload whose code has these steps, T+1 at the earliest).** PM1 (any time after SB1) → SB5b →
SB6 (the owner's yes names PM2) → MT1, PM2, MT2 → SB7 … SB13 (on the drained path: DR1, SB5b, then MT1, PM2, MT2, then
DR2). All of them run with that upload's names file (SB1's): its `cslots` is that release's own tool, which knows
`add-payment-marks` (T's does not; MT1 and MT2 only need its `lc` and `$S`). T's website never shows the marks; the new
release's shows them from the switch on. **Later**, the rule stays: a change of the list is PM1 and SB5b only, in the
next upload. SB5b is needed again after going back to a release whose ui file has no line (the next upload derives its
file from that one, so the marks would vanish at its switch, with no error).

#### PM1. The files

From the Mac, copy the official files with `scp` into a folder of your own on the server (for example
`payment-marks-in` in your home folder there). The files on the Mac are in `DebateAIRO/docs/business/payment-marks/`
(never in the repository). Only `netopia.svg`, `visa.svg` and `mastercard.svg` are read; PM1 stops on a file that is
not a plain SVG of at most 512 KiB, or that holds a script, a `javascript:` link, a `foreignObject` or an `on…=`
handler. It prints the list of the marks now in the folder: that is the value for SB5b. Run it with the names file of
the newest release (its `$S` keeps every file PM1 replaces).

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# PM1: the payment marks' files into root's own folder outside every release. Caddy, the releases and their env files are not touched.
IN='<the folder you copied the files to>'
PMD=/etc/debateai-v3-preview/public/payment-marks
[ -d "$IN" ] || { echo "PM1_NOT_DONE: IN is not the folder you copied the files to"; exit 1; }
FOUND=''
for M in netopia visa mastercard; do
  F=$IN/$M.svg
  if [ ! -e "$F" ] && [ ! -L "$F" ]; then continue; fi
  [ "$(stat -c '%F %h' "$F")" = "regular file 1" ] || { echo "PM1_NOT_DONE: $F is not a regular file with one link"; exit 1; }
  [ "$(stat -c '%s' "$F")" -le 524288 ] || { echo "PM1_NOT_DONE: $F is larger than 512 KiB"; exit 1; }
  grep -q '<svg' <(head -c 2048 "$F") || { echo "PM1_NOT_DONE: $F has no <svg in its first 2048 bytes"; exit 1; }
  if grep -qiE '<script|javascript:|<foreignObject|[[:space:]]on[a-z]+[[:space:]]*=' "$F"; then echo "PM1_NOT_DONE: $F holds a script, a javascript: link, a foreignObject or an on...= handler (ask for a clean file)"; exit 1; fi
  FOUND="$FOUND $M"
done
[ -n "$FOUND" ] || { echo "PM1_NOT_DONE: none of netopia.svg, visa.svg, mastercard.svg is in $IN"; exit 1; }
if [ ! -e "$PMD" ] && [ ! -L "$PMD" ]; then install -d -m 0755 -o root -g root "$PMD"; fi
[ "$(stat -c '%F %U %G %a' "$PMD")" = "directory root root 755" ] && [ "$(realpath "$PMD")" = "$PMD" ] || { echo "PM1_NOT_DONE: $PMD is not root's own 0755 folder (look first)"; exit 1; }
TS=$(date -u +%Y%m%dT%H%M%SZ)
for M in $FOUND; do
  F=$IN/$M.svg; T=$PMD/$M.svg
  if [ -e "$T" ] && cmp -s "$F" "$T"; then echo "$M.svg: unchanged ($(stat -c '%s' "$T") bytes, sha256 $(sha256sum "$T" | cut -c1-16))"; continue; fi
  if [ -e "$T" ]; then cp -p "$T" "$S/payment-mark-$M.svg.before-$TS"; echo "$M.svg: the one it replaces is in $S/payment-mark-$M.svg.before-$TS"; fi
  install -o root -g root -m 0644 "$F" "$T.new"
  mv "$T.new" "$T"
  cmp -s "$F" "$T" || { echo "PM1_NOT_DONE: $T is not the copied file: ask"; exit 1; }
  echo "$M.svg: copied ($(stat -c '%s' "$T") bytes, sha256 $(sha256sum "$T" | cut -c1-16))"
done
LIST=''
for M in netopia visa mastercard; do if [ -f "$PMD/$M.svg" ]; then LIST=${LIST:+$LIST,}$M; fi; done
echo "the marks in $PMD, the value for SB5b: $LIST"
echo PM1_DONE
```

#### PM2. Caddy's rule (once)

The first time only, between MT1 and MT2, after the owner's fresh yes names it (SB6). `caddy-slots.mjs
add-payment-marks` writes a copy of the live two-slot file into `$S` with only the marks rule added: the three names,
from root's folder, right before the public route's main proxy (after the readiness refusal and the password). As in
TB7, the new file goes in with a restart (about one second), never a reload; on any miss the old file goes back and
Caddy restarts again: the site runs on as before, without the rule. PM2 first checks the site answers 200, and keeps
its copy of the live file before the tool reads it; it installs nothing if the live file changed meanwhile.

```sh
set -euo pipefail
. /root/preview-archive/rNN-names.sh
# PM2: Caddy's payment-marks rule in place, inside the maintenance window, restart; then the edge, the password and /readyz.
T0=$(date +%s)
PMD=/etc/debateai-v3-preview/public/payment-marks
PMJ='["/payment-marks/netopia.svg","/payment-marks/visa.svg","/payment-marks/mastercard.svg"]'
[ -e /etc/debateai-v3-preview/lifecycle/maintenance-pending ] || { echo "PM2_NOT_DONE: there is no maintenance flag (MT1 first; nothing changed)"; exit 1; }
grep -q 'add-payment-marks' "$CAPI/dialectical-engine/deploy/preview-release/v1/caddy-slots.mjs" || { echo "PM2_NOT_DONE: this names file's caddy-slots.mjs has no add-payment-marks: use the names file of a release from T+1 on (nothing changed)"; exit 1; }
EK=$(edgekey); echo "edge 127.0.0.1:3090/readyz before PM2: $EK"
[ "${EK%% *}" = 200 ] || { echo "PM2_NOT_DONE: the site is not healthy before PM2 (the edge answered $EK, not 200; nothing changed): ask"; exit 1; }
[ "$(stat -c '%F %U %G %a' "$PMD")" = "directory root root 755" ] && [ "$(realpath "$PMD")" = "$PMD" ] || { echo "PM2_NOT_DONE: $PMD is not root's own 0755 folder (PM1 first; nothing changed)"; exit 1; }
[ ! -e "$S/Caddyfile.payment-marks" ] && [ ! -e "$S/Caddyfile.before-payment-marks" ] || { echo "PM2_NOT_DONE: $S/Caddyfile.payment-marks or $S/Caddyfile.before-payment-marks exists (PM2 ran before, or a refused run's file stays: look first)"; exit 1; }
[ "$(stat -c '%a %U' "$C")" = "644 root" ] || { echo "PM2_NOT_DONE: the Caddyfile is not root-owned 0644 (nothing changed)"; exit 1; }
cp -p "$C" "$S/Caddyfile.before-payment-marks"
TR=$(cslots add-payment-marks --in "$C" --out "$S/Caddyfile.payment-marks" 2>&1) || { echo "$TR"; echo "PM2_NOT_DONE: the tool refused (reason above; CADDY_ALREADY_PAYMENT_MARKS: the live file mentions payment-marks already, look at it first; nothing changed)"; exit 1; }
echo "$TR"
[ "$(jq -r '[.event, .folder, (.files | join(","))] | map(tostring) | join(" ")' <<<"$TR")" = "PREVIEW_CADDY_PAYMENT_MARKS $PMD netopia.svg,visa.svg,mastercard.svg" ] || { echo "PM2_NOT_DONE: the tool did not report the marks rule for $PMD (nothing changed)"; exit 1; }
cad validate --config "$S/Caddyfile.payment-marks" --adapter caddyfile >/dev/null 2>&1 || { echo "PM2_NOT_DONE: Caddy's validation refused the new file (nothing changed): ask"; exit 1; }
order() { cad adapt --config "$1" --adapter caddyfile 2>/dev/null | jq -r --argjson m "$PMJ" 'walk(if type == "object" and has("routes") then .routes |= map(select([.match[]?.path[]?] != $m)) else . end) | [.apps.http.servers[].routes[] | select(.match[0].host[0]=="v3-preview.dezbatere.ro") | .handle[] | .. | objects | select(has("handler")) | .handler] | join(" > ")'; }
O1=$(order "$C"); O2=$(order "$S/Caddyfile.payment-marks")
echo "handlers, live:       $O1"; echo "handlers, with marks: $O2 (the marks route left out)"
[ -n "$O2" ] && [ "$O1" = "$O2" ] || { echo "PM2_NOT_DONE: the main route's handler order changed beyond the marks route (nothing changed): ask"; exit 1; }
AD=$(cad adapt --config "$S/Caddyfile.payment-marks" --adapter caddyfile 2>/dev/null)
FS=$(jq -r '[.. | objects | select(.handler? == "file_server")] | length' <<<"$AD")
VR=$(jq -r '[.. | objects | select(.handler? == "vars" and has("root")) | .root] | unique | join(",")' <<<"$AD")
MR=$(jq -r --argjson m "$PMJ" '[.. | objects | select(has("routes")) | .routes[]? | [.match[]?.path[]?] | select(any(.[]; startswith("/payment-marks")))] == [$m]' <<<"$AD")
echo "file servers: $FS; roots: $VR; one route for exactly the three marks: $MR"
[ "$FS" = 1 ] || { echo "PM2_NOT_DONE: the new file has $FS file servers, not exactly one (nothing changed): ask"; exit 1; }
[ "$VR" = "$PMD" ] || { echo "PM2_NOT_DONE: the new file serves files from $VR, not only $PMD (nothing changed): ask"; exit 1; }
[ "$MR" = true ] || { echo "PM2_NOT_DONE: not exactly one route matches exactly the three marks' paths (nothing changed): ask"; exit 1; }
back() { R="is back"; install -o root -g root -m 0644 "$S/Caddyfile.before-payment-marks" "$C.new" && mv "$C.new" "$C" && cmp -s "$S/Caddyfile.before-payment-marks" "$C" || R="did NOT go back (the live file may still be the one with the marks rule)"; systemctl restart caddy || true; CA=$(systemctl is-active caddy || true); echo "PM2_NOT_DONE: $1; the old Caddyfile $R; after its restart Caddy is $CA (active: the site runs as before, without the marks rule; anything else: the site is DOWN, look at caddy now) (ask)"; exit 1; }
cmp -s "$C" "$S/Caddyfile.before-payment-marks" || { echo "PM2_NOT_DONE: the live Caddyfile changed during PM2 (nothing changed): ask"; exit 1; }
install -o root -g root -m 0644 "$S/Caddyfile.payment-marks" "$C.new"
mv "$C.new" "$C"
systemctl restart caddy || back "caddy did not restart on the new file"
cmp -s "$S/Caddyfile.payment-marks" "$C" || back "the new file is not the live file"
[ "$(systemctl is-active caddy || true)" = active ] || back "caddy is not active on the new file"
EK="000 none"; for i in $(seq 1 30); do EK=$(edgekey); [ "${EK%% *}" = 200 ] && [ "${EK#* }" != none ] && break; sleep 1; done
echo "edge 127.0.0.1:3090/readyz: $EK"
[ "${EK%% *}" = 200 ] && [ "${EK#* }" != none ] || back "the edge did not answer 200 with a release key within 30 s"
PC=$(curl -s -o /dev/null -m 15 -w '%{http_code}' https://v3-preview.dezbatere.ro/ || true); echo "public / without the password: $PC"
[ "$PC" = 401 ] || back "the public site does not answer 401 without the password (got $PC)"
VC=$(curl -s -o /dev/null -m 15 -w '%{http_code}' https://v3-preview.dezbatere.ro/payment-marks/visa.svg || true); echo "public /payment-marks/visa.svg without the password: $VC"
[ "$VC" = 401 ] || back "the marks are not behind the password (visa.svg without it answered $VC, not 401)"
RP=$(curl -s -o /dev/null -m 15 -w '%{http_code}' https://v3-preview.dezbatere.ro/readyz || true); echo "public /readyz without the password: $RP"
[ "$RP" = 404 ] || back "the public route does not refuse /readyz with its own 404 before the password (got $RP)"
echo "Caddy restarted with the payment-marks rule, checked $(( $(date +%s) - T0 )) s after this step began"
echo PM2_DONE
```

If PM2 stops, do not go on to SB7 (or DR2) with the list in place: run PM2 again once the cause is fixed (a stopped
run leaves its copies `$S/Caddyfile.before-payment-marks` and `$S/Caddyfile.payment-marks`: move them aside first), or
put `$S/ui-$LABEL.env.before-marks` back as `ui-$LABEL.env`. SB10 and DR5 refuse to go on while the ui file names marks
that Caddy does not serve.

Then MT2. In the browser, with the test-site password, open `https://v3-preview.dezbatere.ro/payment-marks/visa.svg`:
the mark shows (one PM1 copied in). If it does not show, stop here, before SB7 (or DR2), and ask.
`https://v3-preview.dezbatere.ro/payment-marks/amex.svg` answers 404 from the website: any other path under
`/payment-marks/` goes on to the website as before. The footer shows the marks only from the switch to a release whose
ui file names them (SB5b).
