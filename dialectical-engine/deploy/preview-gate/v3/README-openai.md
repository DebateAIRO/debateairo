# Preview spending gate: OpenAI (GPT-6 Luna, at OpenAI itself)

## In plain words

This is one more spending gate, beside the DeepInfra, Anthropic, Perplexity and NanoGPT ones. It is the road to OpenAI's
GPT-6 Luna at OpenAI itself: the site has its own account on platform.openai.com and calls OpenAI's API directly, with
no company in between. It is the same program as the other gates (same code, same rules), started with OpenAI's
settings. It is the only program on the server that holds the OpenAI key.

**It takes Luna over from NanoGPT.** Until now Luna was reached through NanoGPT, which passes each question on to a
company it does not name. At the upload that brings this gate, the new settings version seats OpenAI's Luna
(`gpt-6-luna`) in place of NanoGPT's (`openai/gpt-6-luna`). That upload is a drained one, so right after its switch and
the owner's test debate the NanoGPT gate is taken out of use (`deploy/preview-release/v1/README.md`, "Taking the NanoGPT
gate out of use"); work an older version left, retried or continued later, goes on without NanoGPT's Luna. Until then
both gates run side by side; each keeps its own key, pot and records.

How a call works: the website (API) and the runner ask the gate for each Luna call through a local socket file. The
gate sets aside the most the call can cost from today's OpenAI pot, makes the call, records what it really cost, and
answers. If anything about a call is unclear, the gate stops ("halts") until root opens it again with `activate`.

Each gate has its own key, pot, records, socket and service. The other gates keep theirs. Two things change for them at
this upload: they get this release's gate code ("New code for every gate"), and their units are re-installed so that
they hide the OpenAI key folder (install step 3a, BEFORE the OpenAI key is put in).

**Where the text goes.** OpenAI receives each question and runs Luna itself. Every request tells OpenAI not to store
it (`store: false`). OpenAI still keeps the text of API calls for up to 30 days to check for abuse, then deletes it,
unless the law makes it keep it longer. The account's data settings (install step 0) keep everything else off: no
sharing of questions and answers with OpenAI to improve its models, and no stored logs beyond what each call asks for.

**A debate never waits for Luna.** While Luna cools off, while this gate is halted, and while it is not installed at
all, a debate goes on with the other AIs, as long as the settings version's answer-role rotation is on (the role
rotation row of the settings version).

**OpenAI is paid from the account's credit, by the month.** When the month's credit is used up, or a spend limit is
reached, OpenAI refuses each call without charging for it. That is not a halt here: Luna rests, the other AIs go on,
and Luna comes back by itself once there is credit again ("Monthly credit"). The owner hears of it by e-mail.

## The model

One reviewed model:

| Model id | Maker | Longest answer allowed (tokens) | Thinking levels (first = the app's default) | JSON mode |
|---|---|---|---|---|
| `gpt-6-luna` | OpenAI | 32,768 (a final writer: 128,000) | "high", "medium", "low", "none" | not allowed |

- **The request.** The model, the answer limit (`max_completion_tokens`; it bounds the visible answer and the thinking
  together), a thinking level from the menu (`reasoning_effort`), the messages (plain text), and two members every
  request must carry with exactly these values: `store: false` and `service_tier: "default"`. Left out, each would
  follow a setting of the OpenAI project: `store` could keep the text at OpenAI, and `service_tier` could run the call
  at a dearer tier. A request without either, or with another value, is refused before anything is set aside. The one
  caching member allowed is OpenAI's explicit cache mode, as on the NanoGPT gate. Anything else is refused: tools,
  streaming, a temperature, `n`, JSON mode.
- **The prices are in the code, not here.** OpenAI's published list prices are the gate's row
  (`packages/providers/ops/preview_budget_helper.py`, `OpenAiProfile`), the app's row
  (`packages/providers/src/preview-models.ts`) and their shared test file
  (`tests/unit/fixtures/preview-model-rows-openai.json`). A price change is a reviewed change of all three, never an
  edit of the GO. They are the same prices as the NanoGPT row's for the same model.
- **Two price steps.** A very long question (above 272,000 tokens) costs more per token; the whole request is then at
  the dearer step. A standard call can never be that long (its 256 KiB limit is below the step). A final writer's 1 MiB
  request can.
- **The cache saves questions without being asked.** OpenAI may save a question so that a later question that starts
  the same way is cheaper to read. Saving costs a little more than the plain price. So every call **sets aside** its
  whole question at the saving price of its step, plus the longest answer allowed: no call can cost more than it set
  aside. After the call the gate **charges** what OpenAI counted: plain tokens, saved tokens and re-read tokens each at
  their own price, and the answer (thinking included).
- **OpenAI states no cost, so the gate's own sum is the charge.** An OpenAI answer carries its token counts but no
  amount of money. The gate charges its own sum at the list prices and records no vendor figure
  (`provider_estimated_cost_usd` stays empty). That is normal here and never adds up to a halt. The day after the probe,
  and now and then after, compare the gate's spend with the usage OpenAI lists for the same days.
- **What the gate cannot price stops the gate.** A count it does not know, an audio, image or prediction count, a cost
  member anywhere in the answer (OpenAI sends none, so one would be new), a service tier other than "default" in the
  answer (the tier the call really ran at), or a reply that names another model than `gpt-6-luna` (a build's date after
  it aside): the full amount set
  aside stays counted and the gate halts. The record keeps the reply's outline (field names only, never its text) and
  the name of the check that failed.

## Decisions you should know about

- **Written from OpenAI's API reference, not from real calls.** The request, the answer's counts and the refusals were
  read in OpenAI's reference and its error-code page (15 December 2026); the tests use answers written from them. The
  probe (install step 8) is the first real call, through the gate on the server: it shows the model name OpenAI's answer
  carries, every count, and how a saved and a re-read question are reported. The name may be `gpt-6-luna`, or the same id
  with a build's date after it (`gpt-6-luna-2026-12-01`): that is the same model at the same price. If OpenAI names the
  model any other way, the gate halts on the probe and Luna is not switched on.
- **No credit and spend limits never halt.** HTTP 429 with OpenAI's codes for an empty or used-up credit or a reached
  spend limit (`insufficient_quota`, `credit_balance_exhausted`, `organization_spend_limit_exceeded`,
  `project_spend_limit_exceeded`, `api_key_spend_limit_exceeded`, `organization_usage_limit_exceeded`) bills nothing.
  The credit comes back each month, so the gate treats it as a busy answer: the call is released, nothing is charged,
  the day's record keeps a $0 `released_unbilled` entry with the HTTP status and OpenAI's error type and code
  (`vendor_error`), and that call alone fails with `PROVIDER_REFUSED_UNBILLED`. After 2 of them in a row Luna sits out
  for a while (`MODEL_COOLING`), up to ten minutes between tries. No count of these ever halts the gate, however long
  the credit stays empty. The halt watcher e-mails once a day when they pile up ("The halt watcher"), and that e-mail
  says where to look.
- **Busy answers bill nothing and never halt.** HTTP 429 `rate_limit_exceeded`, 503 (`slow_down` among them) and 529,
  each with OpenAI's error text and no token count: exactly as above.
- **A refused key halts, and says so.** HTTP 401 or 403 means the key is wrong, was deleted, lacks the permission to
  make model requests, or OpenAI refuses the server's country or region (a 403 with
  `unsupported_country_region_territory`). The gate halts with the reason `provider_key_refused`, and the halt e-mail
  says to put a new key in before re-opening ("A new key"). For the country case a new key does not help: ask.
- **A refused request is charged its maximum; the third in a day halts.** HTTP 400 and 404 mean the request or the
  model id is not accepted. Such an answer, or any other refusal in the 400s but 401, 402, 403, 407 and 429, with no
  token count, cost or answer anywhere in it and no other model's name, is charged the most the call could cost
  (`settled_reserved_max`, reason `vendor_refused_request`, with its `http_status` and OpenAI's short error text in
  `vendor_error`). That call alone fails (`PROVIDER_CHARGE_BOOKED_MAX`) and the gate keeps working. The third such
  request in one Bucharest day, counted together with the calls a restart found lost, halts the gate
  (`refused_or_lost_calls_limit`). A refusal that does name a bill or another model halts at once (`uncertain_charge`).
- **An answer the app did not take is counted, not a halt**, and **a slow or cut-off answer is booked at its maximum,
  never a halt**, as on the other gates (README.md, "One odd answer is not a halt" and "Slow or cut-off answers").
- **The key.** An OpenAI project key starts with `sk-proj-`, a service-account key with `sk-svcacct-`; both go on with
  a long code of letters, digits, `-` and `_`. The gate and the key command take only these two. They refuse an admin
  key (`sk-admin-...`, which manages the whole organization) and OpenAI's older plain key (`sk-` and the code alone).
  Every `sk-` code in an answer is blanked before anything is kept.
- **Calls at the same time: the owner's figure, typed on the server.** `activate` checks that the calls in flight, each
  setting aside the most it may hold, fit in the pot. OpenAI's own rate limits for the account are on its Limits page.
- **Network: listed addresses, IPv4 only.** OpenAI publishes no address range for its API, so the gate may reach exactly
  the addresses `api.openai.com` had at install, as the NanoGPT gate does. On 2026-12-15 that was two IPv4 addresses,
  the same from three resolvers. An hourly check e-mails the owner when they change ("Addresses"). Every connection
  checks the host's certificate, and the key is sent nowhere else.
- **Each gate sees only its own key.** Every gate's unit hides the other gates' private folders and GO files, and each
  watcher hides every key it does not need.

## Names

| What | Where |
|---|---|
| Gate folder (code, root-owned, read-only) | `/opt/debateai-v3-preview/operator/openai-budget-v1/` |
| Key command folder (shared by all providers) | `/opt/debateai-v3-preview/operator/preview-key-v1/` |
| Private state (key, records; root only, `700`) | `/var/lib/debateai-v3-preview/provider-openai-authority-v1/` |
| GO (the owner's limits) | `/etc/debateai-v3-preview/provider-openai-go-v1.json` |
| Address list (drop-in) | `/etc/systemd/system/debateai-preview-openai-budget.service.d/50-openai-addresses.conf` |
| Socket (the app's `openai_budget_socket`) | `/run/debateai-v3-preview/openai-budget-v1.sock` |
| Gate unit | `debateai-preview-openai-budget.service` |
| Halt watcher | `debateai-preview-openai-halt-watch.service` and `debateai-preview-openai-halt-watch.timer` (every minute) |
| Address watcher | `debateai-preview-openai-addresses.service` and `debateai-preview-openai-addresses.timer` (hourly) |
| Start at boot | the drop-in `debateai-preview.target.d/50-openai-gate.conf` |

## New code for every gate

The gate code is shared, and each GO binds the hashes of its gate's two code files. This release changes both files
(the OpenAI profile, the OpenAI folder in the table of gates, and OpenAI's key shapes kept out of the DeepInfra gate).
So at this upload **every older gate that is installed** (DeepInfra, Anthropic, Perplexity and NanoGPT) gets the new
files and a GO with the two new hashes, then `activate`, each with the owner's yes: README.md "Redeploy (2026-10-12)"
steps 1-6, each with its own folder, GO and service (the release guide's piece 1). Order: those first, then this gate's
`init` and `activate` (step 6). An older gate's code does not know this gate's pot, so its `activate` would not count it
in the team total.

The release tools count this gate among the server's gates, with a switch of its own, as NanoGPT's. While its boot
drop-in is not in place and the settings version in question seats none of its AIs, the release check (GATES_ACTIVE),
the switch and a settings activation leave it out when it is not installed, not on this release's gate code or not
`active`, and name it (`skipped by its own switch`, `gatesSkipped`, `PREVIEW_SETTINGS_GATES_SKIPPED`); a restart asks
the owner instead of stopping. A version that seats `gpt-6-luna` still needs this gate installed, on this release's
gate code and `active` (`SETTINGS_GATE_UNANSWERED:openai` otherwise), and so does any check once the boot drop-in is in
place. A rollback leaves the gate off in the same way, unless the version it goes back to seats one of its AIs.

## Install (operator, as root: `sudo -i`, in this order)

All of it at the upload that brings this gate, in the order of the release guide's section "The OpenAI gate: the upload
that brings it": steps 0 to 8, the key and the probe included, before SB2, so before the practice, before the settings
check of the new version (SV3) and before the switch. Every check of the new version asks this gate what it serves
(`GATE_POT_UNANSWERED:openai` when it does not answer), and the new version seats OpenAI's Luna. Before the switch only
the team's own calls reach OpenAI: the probe and the practice. The release that runs has no OpenAI row.

**0. In the OpenAI account (the OWNER, in a browser, at platform.openai.com), before the key (step 4).**
1. A project of its own for the site: Settings, Projects, create a project used for nothing else. Its key, its limits
   and its usage then belong to the site alone.
2. In that project, create the key: API keys, "Create new secret key", owned by a service account or by you, with
   permissions **Restricted**, and give it only the permission to make model requests (Chat Completions) on this
   project; every other permission stays None. Keep the key in the password manager; do not paste it anywhere else.
3. Data controls (Settings, the organization's and the project's own): leave **sharing of inputs and outputs** with
   OpenAI **Disabled**, and leave API call logging at **"Enabled per call"** or Disabled (the gate's requests never ask
   for a stored log: `store: false`). Never use "Claim free tokens" or any offer of free tokens for sharing: it pays
   for sending the site's traffic to OpenAI, which would train its models on it.
4. Limits (Settings, the project, Limits): set a monthly spend limit for the project, as a second guard behind the
   gate's own pot. Look at the project's rate limits for `gpt-6-luna` there too.
5. Billing (Settings, Billing): put credit on the account (or see that there is some) and check the monthly budget.
   The gate's pot does not top it up; it only limits what the site may spend in a day.
6. Check that the account's e-mail address is one somebody reads.

**1. Gate folder.** Set `R` to the reviewed release's `dialectical-engine` folder on the server. The upload's names
file names it (fill in `rNN`, the upload's number; the names file sets an `R` of its own, so set this one after it).
Type these blocks in one root shell, in order: a later block reads `R`. The second command must print `R ok`.

```sh
. /root/preview-archive/rNN-names.sh; R=$CAPI/dialectical-engine
test -f "$R/deploy/preview-gate/v3/openai_addresses.py" && echo 'R ok'
```

```sh
( set -eu; test -d "$R/deploy/preview-gate/v3"
G=/opt/debateai-v3-preview/operator/openai-budget-v1
K=/opt/debateai-v3-preview/operator/preview-key-v1
install -d -o root -g root -m 0755 $G $K
install -o root -g root -m 0644 $R/packages/providers/ops/preview_budget_authority.py $R/packages/providers/ops/preview_budget_helper.py $R/deploy/preview-gate/v3/openai_addresses.py $R/deploy/preview-gate/v2/gate_watch.py $R/deploy/preview-gate/v3/README-openai.md $G/
install -o root -g root -m 0644 $R/deploy/preview-gate/v3/preview_key.py $K/
sha256sum $G/*.py $K/preview_key.py
namei -l $G/preview_budget_authority.py $K/preview_key.py )
```

`namei` must show `root root` on every line, with no `w` for group or others. The hashes must equal `sha256sum` of the
same files in a trusted checkout of the reviewed commit. The key command is the shared one: this release's copy knows
`install openai`. The other gates' folders get this release's `gate_watch.py` with their new gate code ("New code for
every gate"); their halt watchers work with either copy.

**2. Addresses.** Look at today's DNS answer, then write the drop-in from it (the script refuses an address that is not
a public IPv4 one):

```sh
getent ahostsv4 api.openai.com
install -d -o root -g root -m 0755 /etc/systemd/system/debateai-preview-openai-budget.service.d
/usr/bin/python3 -I /opt/debateai-v3-preview/operator/openai-budget-v1/openai_addresses.py render > /root/preview-archive/50-openai-addresses.conf
install -o root -g root -m 0644 /root/preview-archive/50-openai-addresses.conf /etc/systemd/system/debateai-preview-openai-budget.service.d/50-openai-addresses.conf
/usr/bin/python3 -I /opt/debateai-v3-preview/operator/openai-budget-v1/openai_addresses.py check --dropin /etc/systemd/system/debateai-preview-openai-budget.service.d/50-openai-addresses.conf
```

The check must print `"status": "ok"` with `"new": []`. Every address in the drop-in must be one `getent` showed.

**3. Private state folder.** The second command must print `700 root:root`.

```sh
install -d -o root -g root -m 0700 /var/lib/debateai-v3-preview/provider-openai-authority-v1
stat -c '%a %U:%G' /var/lib/debateai-v3-preview/provider-openai-authority-v1
```

**3a. Re-install the eight older gate units from this release, BEFORE the OpenAI key goes in.** This release's
DeepInfra, Anthropic, Perplexity and NanoGPT units and their halt watchers hide the OpenAI key folder and GO file. The
units installed today do not. So they are replaced first, systemd re-reads them, the gates restart, and the hiding is
checked as live. Only then does step 4 put the OpenAI key on the server.

First read what changes (this only reads):

```sh
( D=$R/deploy/preview-gate/v3/systemd; for U in debateai-preview-provider-budget.service debateai-preview-gate-halt-watch.service debateai-preview-anthropic-budget.service debateai-preview-anthropic-halt-watch.service debateai-preview-perplexity-budget.service debateai-preview-perplexity-halt-watch.service debateai-preview-nanogpt-budget.service debateai-preview-nanogpt-halt-watch.service; do echo "== $U"; diff "/etc/systemd/system/$U" "$D/$U" || true; done )
```

Each unit should show three lines and nothing else: the `== <unit>` line, a diff address line such as `73a74` (one
line added after that line number), then the one added line:
`> InaccessiblePaths=-/var/lib/debateai-v3-preview/provider-openai-authority-v1 -/etc/debateai-v3-preview/provider-openai-go-v1.json`.
Any other difference: stop and ask before the install below, which would overwrite it (the unit on the server was
changed by hand, for example the Anthropic unit's address list, which it carries inline, or it came from an older
release).

```sh
( set -eu; test -d "$R/deploy/preview-gate/v3"; S=$R/deploy/preview-gate/v3/systemd
install -o root -g root -m 0644 $S/debateai-preview-provider-budget.service $S/debateai-preview-gate-halt-watch.service $S/debateai-preview-anthropic-budget.service $S/debateai-preview-anthropic-halt-watch.service $S/debateai-preview-perplexity-budget.service $S/debateai-preview-perplexity-halt-watch.service $S/debateai-preview-nanogpt-budget.service $S/debateai-preview-nanogpt-halt-watch.service /etc/systemd/system/
systemctl daemon-reload
systemctl restart debateai-preview-provider-budget.service debateai-preview-anthropic-budget.service debateai-preview-perplexity-budget.service debateai-preview-nanogpt-budget.service
systemctl is-active debateai-preview-provider-budget.service debateai-preview-anthropic-budget.service debateai-preview-perplexity-budget.service debateai-preview-nanogpt-budget.service )
for U in provider-budget gate-halt-watch anthropic-budget anthropic-halt-watch perplexity-budget perplexity-halt-watch nanogpt-budget nanogpt-halt-watch; do systemctl show -p InaccessiblePaths debateai-preview-$U.service | grep -c 'provider-openai-authority-v1.*provider-openai-go-v1.json'; done
```

This restarts the service of a gate that is switched off too (NanoGPT's, after NANOGPT_OFF). It does not open that gate:
`active` here is the service, and the gate itself stays `halted` until its own `activate`, which is not part of this
step.

What to expect: `active` four times, then `1` eight times (each unit's hidden paths name the OpenAI folder and GO). If a
line shows `0`, stop: do not install the OpenAI key. Fewer than four `active` lines is a stop too: a gate did not start,
the part in brackets ended before its `active` lines, and the eight `1` lines print all the same. Read that gate's
journal and repair it as README.md "Redeploy (2026-10-12)" step 5 says (with `systemctl reset-failed` before the
restart). (Restart when nobody is using the site: calls in flight finish first.) In the upload this step comes right
after "New code for every gate", which restarted the same gates. Its restart is their second one. That is harmless:
they stay `active`.

**4. The OpenAI key. The OWNER runs this, at the server's terminal (an agent never does).** At the upload, after steps
1 to 3a, right before the probe (step 8). First check, as step 3a did, that the eight older gate units still hide this
gate's folder and GO. This only reads. It must print `1` eight times; if a line shows `0`, stop: do not put the key in.

```sh
for U in provider-budget gate-halt-watch anthropic-budget anthropic-halt-watch perplexity-budget perplexity-halt-watch nanogpt-budget nanogpt-halt-watch; do systemctl show -p InaccessiblePaths debateai-preview-$U.service | grep -c 'provider-openai-authority-v1.*provider-openai-go-v1.json'; done
```

Then the key. The command asks for it with a hidden prompt: paste it and press Enter; nothing shows while you paste.
It never takes the key from the command line, a pipe or the environment, and it never prints it.

```sh
/usr/bin/python3 -I /opt/debateai-v3-preview/operator/preview-key-v1/preview_key.py install openai
```

What to expect: one line with `"status": "installed"`, `"mode": "600"`, `"owner": "0:0"` and `"links": 1`. It refuses
`KEY_SHAPE_INVALID` for anything that is not an OpenAI project or service-account key (`sk-proj-...` or
`sk-svcacct-...`; an admin key `sk-admin-...` and the older plain `sk-...` key are refused too),
`KEY_USED_BY_OTHER_PROVIDER` for another gate's key, and `FOLDER_NOT_SAFE` when step 3 was not done. Nothing is written
then.

**5. The GO (the owner's limits; it holds no secret).** The caps file must already be on this server (README.md,
"Money: DeepInfra's share of the team total").

| Field | Value | Why |
|---|---|---|
| `schema` | `preview-provider-budget-go-v3` | The gate's GO format. |
| `provider` | `"openai"` | This gate's provider. |
| `enabled_models` | `["gpt-6-luna"]` | The one reviewed model. No debate seats it until the new settings version is active. |
| `scope_id` | `preview-deepinfra-v3-20261010` | The SAME `scope_id` as the app's preview configuration: the app asks every gate with its one `scope_id`. |
| `target_host` | `vps-a156d797` | The server's host name, as in the other GOs. The gate refuses to run anywhere else. |
| `allowed_peer_uids` | `[994, 992]` | The API (994) and the runner (992), as for the other gates. |
| `daily_budget_usd` | the owner's figure, with exactly two decimals and at most three digits before the point | OpenAI's share of the team total. `activate` refuses if all gates' GO files add up to more than the team total. While NanoGPT still runs, its pot counts too: lower it first if there is no room. |
| `max_paid_posts_per_day` | the owner's figure, a whole number from 1 to 200000, with no comma or space | A second fuse. |
| `max_concurrent_calls` | the owner's figure, a whole number from 1 to 100 | How many Luna calls may run at once through OpenAI (README.md, "More calls at once, and the day's record in parts", says how to choose it), and no more than the project's rate limits carry. |
| `max_final_writer_calls` | `1` | Luna may be seated as a final writer (a request of up to 1 MiB, an answer of up to 128,000 tokens); one such call at a time. |
| `open_days` | `31` | The maximum. After that the gate halts by itself at its next call, and you run `activate` again. While no call reaches it, its `state` stays `active` with `window_open` false: then `stop`, then `activate`. |
| `reopen_peer_uids` | left out here; `[994]` later, only with the owner's yes (README.md, "Re-open from the Team page: installing this change") | Optional. Who may re-open this gate from the Team page after a halt where no money is in doubt: the API (994) only, never the runner (992). Left out, no one may, and the page shows the re-open command instead of a button. |

First see which pot fits (after step 1, with the caps file in place). Type the owner's number of calls at once after
`CALLS_AT_ONCE=`. This only reads. It prints amounts on your screen only: never paste them into a chat, an issue or a
pull request. It prints each other gate's pot, the caps file's two figures, and the range of pots `activate` accepts for
this gate: from the smallest pot that carries that many calls in flight, one of them a final writer (below it,
`activate` refuses `CONCURRENCY_EXCEEDS_BUDGET`), to what the other pots leave under the team total (above it,
`activate` refuses `TEAM_TOTAL_BUDGET_EXCEEDED`), at most the per-GO cap (above it, `init` refuses `ROOT_GO_INVALID`).
`-B` keeps Python from writing a compiled copy into the gate's folder.

```sh
CALLS_AT_ONCE=<the owner's figure>
/usr/bin/python3 -I -B - /opt/debateai-v3-preview/operator/openai-budget-v1 "$CALLS_AT_ONCE" <<'PY'
import sys
from decimal import ROUND_CEILING, Decimal
sys.path.insert(0, sys.argv[1])
import preview_budget_authority as gate
gate.load_helper()
smallest = gate.in_flight_worst_case(gate.profile_of("openai"), ["gpt-6-luna"], int(sys.argv[2]), 1).quantize(Decimal("0.01"), ROUND_CEILING)
most, total = gate.read_caps()
others = {name: gate.other_gate_budget(go, name, gate.CAPS_OWNER_UID) for name, (_state, go) in sorted(gate.GATE_PATHS.items()) if name != "openai"}
largest = min(most, total - sum(others.values()))
print("\n".join(f"{name}: pot {pot}" for name, pot in others.items()))
print(f"caps file: team total {total}, one GO at most {most}")
print(f"the OpenAI pot activate accepts: from {smallest} to {largest}" if smallest <= largest else f"NO ROOM: the OpenAI pot must be at least {smallest}, and only {largest} is left: lower another gate's pot first")
PY
```

A gate that is not installed shows pot `0`. Choose the daily pot inside the printed range. `NO ROOM`: first lower
another gate's pot (NanoGPT's is the one this gate takes over from), as README.md "Change the daily budget or another
limit" shows (the same steps for every gate, each with its own GO and folder: a new GO, then `stop` and `activate`), or
choose fewer calls at once. A lowered gate has a smallest pot of its own (below it, its `activate` refuses
`CONCURRENCY_EXCEEDS_BUDGET` and that gate stays halted), and a pot lowered below what that gate has already spent today
leaves it no room until midnight. Then run this block again. A Python error instead of these lines (for example
`ROOT_CAPS_REQUIRED`: no caps file): stop and ask.

Before the GO is written, check the GO's three fixed words against the DeepInfra gate's GO. This only reads and
prints no amount. The table's `scope_id` and `target_host` must equal that GO's, and its list of allowed accounts,
root left out, must be the table's pair:

```sh
jq -r '"scope_id: " + (if .scope_id == "preview-deepinfra-v3-20261010" then "SAME" else "DIFFERENT" end), "target_host: " + (if .target_host == "vps-a156d797" then "SAME" else "DIFFERENT" end), "allowed_peer_uids without root: " + (if ([.allowed_peer_uids[] | select(. != 0)] | sort) == [992, 994] then "SAME" else "DIFFERENT" end)' /etc/debateai-v3-preview/provider-deepinfra-go-v3.json
```

What to expect: three lines, each ending `SAME`. A `DIFFERENT`: stop before step 6 and ask. `init` writes the scope
into this gate's state for good, and a gate whose scope or accounts differ from the app's answers the app with a
refusal while every check on the day still passes.

Then the GO. The three figures are typed here only. The block writes the GO under a temporary name first and installs
it only when it is whole JSON with this gate's provider and the three figures in place; otherwise it prints
`GO_NOT_WRITTEN: ...` and installs nothing. On success the last line prints the GO with the figures: on your screen
only, never pasted.

```sh
G=/opt/debateai-v3-preview/operator/openai-budget-v1
BR=$(sha256sum $G/preview_budget_authority.py | cut -d' ' -f1); HE=$(sha256sum $G/preview_budget_helper.py | cut -d' ' -f1)
DAILY_BUDGET=<the owner's figure>; DAILY_CALLS=<the owner's figure>; CALLS_AT_ONCE=<the owner's figure>
umask 077
jq -n --arg b "$BR" --arg h "$HE" --arg d "$DAILY_BUDGET" --argjson c "$DAILY_CALLS" --argjson n "$CALLS_AT_ONCE" '{schema:"preview-provider-budget-go-v3",allow_paid_calls:true,bridge_sha256:$b,helper_sha256:$h,provider:"openai",enabled_models:["gpt-6-luna"],scope_id:"preview-deepinfra-v3-20261010",target_host:"vps-a156d797",allowed_peer_uids:[994,992],daily_budget_usd:$d,max_paid_posts_per_day:$c,max_concurrent_calls:$n,max_final_writer_calls:1,open_days:31}' > /root/preview-archive/provider-openai-go-v1.json.new
if jq -e '.provider=="openai" and (.daily_budget_usd|type=="string") and (.max_paid_posts_per_day|type=="number") and (.max_concurrent_calls|type=="number")' /root/preview-archive/provider-openai-go-v1.json.new >/dev/null 2>&1; then mv /root/preview-archive/provider-openai-go-v1.json.new /root/preview-archive/provider-openai-go-v1.json && install -o root -g root -m 0600 /root/preview-archive/provider-openai-go-v1.json /etc/debateai-v3-preview/provider-openai-go-v1.json && jq -c . /etc/debateai-v3-preview/provider-openai-go-v1.json; else echo 'GO_NOT_WRITTEN: the GO did not come out whole (type the three figures again: the calls whole numbers with no comma or space); nothing was installed'; false; fi
```

**6. init, then activate.** Only after the older gates run this release's code ("New code for every gate").

```sh
P=/var/lib/debateai-v3-preview/provider-openai-authority-v1; GO=/etc/debateai-v3-preview/provider-openai-go-v1.json; A=/opt/debateai-v3-preview/operator/openai-budget-v1/preview_budget_authority.py
/usr/bin/python3 -I $A init --private $P --go $GO
/usr/bin/python3 -I $A activate --private $P --go $GO
```

What to expect: `init` prints `"state": "initialized"` and `"provider": "openai"`; `activate` prints
`"provider": "openai"`, `"state": "active"`, `"window_open": true` and `daily_budget_usd` the figure you wrote (on your
screen only, never pasted). A refusal is one line with `"status": "refused"` and a code, for example
`ROOT_CAPS_REQUIRED` or `ROOT_CAPS_INVALID` (the caps file), `ROOT_GO_INVALID` (a GO field or a file hash; also a pot
not written with exactly two decimals, or above the per-GO cap), `ROOT_GO_REQUIRED` (no GO file: step 5's GO block did
not install one; run it again), `CONCURRENCY_EXCEEDS_BUDGET` (the pot cannot carry that many calls in flight: it is
below the range step 5's first block printed), `HELPER_CUSTODY_INVALID`, `ACTIVATION_REFUSED` (for example a
`target_host` that is not this server's name), or `TEAM_TOTAL_BUDGET_EXCEEDED` (all pots together are above the team
total: lower another gate's pot first, as step 5 says). A refused `init` writes nothing. After any refusal, fix what it
names and run both lines again (when `init` had passed, the second `init` prints `STATE_ALREADY_EXISTS`, and the
`activate` line under it still runs).

**7. Install the units, start the gate and its two watchers, and start it at boot.**

```sh
( set -eu; test -d "$R/deploy/preview-gate/v3"; S=$R/deploy/preview-gate/v3/systemd
install -o root -g root -m 0644 $S/debateai-preview-openai-budget.service $S/debateai-preview-openai-halt-watch.service $S/debateai-preview-openai-halt-watch.timer $S/debateai-preview-openai-addresses.service $S/debateai-preview-openai-addresses.timer /etc/systemd/system/
systemctl daemon-reload )
systemd-analyze verify /etc/systemd/system/debateai-preview-openai-budget.service
systemctl show -p ExecStart,ExecStartPre,RestrictAddressFamilies debateai-preview-openai-budget
systemctl start debateai-preview-openai-budget
systemctl is-active debateai-preview-openai-budget
journalctl -u debateai-preview-openai-budget -n 4 -o cat
stat -c '%a %U:%G %F' /run/debateai-v3-preview/openai-budget-v1.sock
```

What to expect:
- `verify` prints nothing about this unit.
- `RestrictAddressFamilies` shows `AF_UNIX AF_INET` (no IPv6).
- `active`. The journal shows the address check's `"status": "ok"`, then `"status": "serving"` with
  `"provider": "openai"` and `"max_concurrent_calls"` the owner's figure.
- The socket is `666 root:root socket`. Anyone may connect, but the gate answers only uids 994 and 992.

Then the boot drop-in and the two watchers. Each watcher run by hand should print `"status": "ok"`. Before they start,
run ALERTLIVE (the release guide's "The OpenAI gate: the upload that brings it"): until the upload's swap the e-mails go
through the running release's `alert.mjs`, which refuses this gate's notices, and a refused halt e-mail is never sent
again.

```sh
( set -eu; test -f "$R/deploy/preview-gate/v3/systemd/debateai-preview.target.d/50-openai-gate.conf"
install -d -o root -g root -m 0755 /etc/systemd/system/debateai-preview.target.d
install -o root -g root -m 0644 $R/deploy/preview-gate/v3/systemd/debateai-preview.target.d/50-openai-gate.conf /etc/systemd/system/debateai-preview.target.d/
systemctl daemon-reload )
systemctl show -p Wants debateai-preview.target | grep -c debateai-preview-openai-budget
systemctl start debateai-preview-openai-halt-watch.timer debateai-preview-openai-addresses.timer
systemctl start debateai-preview-openai-halt-watch.service; journalctl -u debateai-preview-openai-halt-watch -n 2 -o cat
systemctl start debateai-preview-openai-addresses.service; journalctl -u debateai-preview-openai-addresses -n 2 -o cat
```

What to expect: `1`, which says the boot drop-in is in place (the site's target now starts this gate and its two
watchers at boot); then the two watchers' `"status": "ok"`. A `0` there, or a line `R: unbound variable`: the drop-in
is not in place. Set `R` with step 1's first block, then run this block again.

**8. Probe (one paid call, a small fraction of a cent). It must pass before the new settings version seats Luna through
OpenAI.** Probe when nobody is using the site, after step 4 (the key). The command runs the probe inside its own fence,
as the other gates' probes do: its own unit name, the service's network allow-list, no root powers, and every other
gate's folder and GO hidden. Copy it whole: the probe checks its fence and refuses without it (`PROBE_FENCE_REQUIRED`,
with `missing` naming what is absent; nothing is read or spent).

```sh
P=/var/lib/debateai-v3-preview/provider-openai-authority-v1; GO=/etc/debateai-v3-preview/provider-openai-go-v1.json; A=/opt/debateai-v3-preview/operator/openai-budget-v1/preview_budget_authority.py
systemd-run --quiet --wait --pipe --collect --unit=debateai-preview-probe-openai -p IPAddressDeny=any -p IPAddressAllow=127.0.0.53/32 $(sed -n 's#^IPAddressAllow=#-p IPAddressAllow=#p' /etc/systemd/system/debateai-preview-openai-budget.service.d/50-openai-addresses.conf) -p 'RestrictAddressFamilies=AF_UNIX AF_INET' -p ProtectSystem=strict -p ReadWritePaths=$P -p ProtectHome=yes -p PrivateTmp=yes -p PrivateDevices=yes -p NoNewPrivileges=yes -p CapabilityBoundingSet= -p LimitCORE=0 -p UMask=0077 -p 'InaccessiblePaths=-/var/lib/debateai-v3-preview/provider-deepinfra-authority-v3 -/etc/debateai-v3-preview/provider-deepinfra-go-v3.json -/var/lib/debateai-v3-preview/provider-anthropic-authority-v1 -/etc/debateai-v3-preview/provider-anthropic-go-v1.json -/var/lib/debateai-v3-preview/provider-perplexity-authority-v1 -/etc/debateai-v3-preview/provider-perplexity-go-v1.json -/var/lib/debateai-v3-preview/provider-google-authority-v1 -/etc/debateai-v3-preview/provider-google-go-v1.json -/var/lib/debateai-v3-preview/provider-bedrock-authority-v1 -/etc/debateai-v3-preview/provider-bedrock-go-v1.json -/var/lib/debateai-v3-preview/provider-nanogpt-authority-v1 -/etc/debateai-v3-preview/provider-nanogpt-go-v1.json -/var/lib/debateai-v3-preview/provider-team-authority-v2 -/etc/debateai-v3-preview/provider-team-go-v2.json -/var/lib/debateai-v3-preview/provider-test-authority -/etc/debateai-v3-preview/api.env -/etc/debateai-v3-preview/api -/etc/debateai-v3-preview/runner -/root' /usr/bin/python3 -I $A probe --private $P --go $GO --model gpt-6-luna
```

It sends some padding lines and then "Reply exactly: OK", with an answer limit of 1,024 tokens, the thinking level
"high", `store: false` and `service_tier: "default"`, through the normal set-aside, charge and halt path. The padding
makes the question long enough for the cache to save it, so the probe also shows how a saved question is reported.

**Run it twice, a minute or two apart.** The first run should show a cache write, the second a cache read of the same
question.

If the probe cannot pass on the upload day, the upload goes on without Luna: the release guide's "If OpenAI's probe
fails" (in "The OpenAI gate: the upload that brings it").

If it prints `"status": "refused"` instead of a result, the probe did not pass:
- `PROBE_FENCE_REQUIRED`: the command was not copied whole. Nothing was read or spent.
- `PROVIDER_REFUSED_UNBILLED`: OpenAI refused the call without charging for it (429, 503 or 529). Nothing was
  charged. Read the day's record ("Monthly credit" shows how): `insufficient_quota` or a spend-limit code means no
  credit or a reached limit (fix it in the account first); `rate_limit_exceeded` means busy. Probe again later.
- `PROVIDER_NOT_REACHED`: the connection failed before anything was sent. Check step 2's addresses, then probe again.
- `AUTHORITY_HALTED`: the gate was already halted, so nothing was set aside and OpenAI was not contacted. Re-open the
  gate first ("Daily operations"), then probe again.

How to read the one line it prints when the call went through:

| Field | Good | If not |
|---|---|---|
| `http_status` | `200` | OpenAI refused the request (401 or 403: the key, its permission, or the server's country; 400: a setting it does not accept); `reply_excerpt` usually says why. After a 401 or 403 the gate halted; a 400 was charged its maximum (`entry_state` `settled_reserved_max`) and counts toward the day's three. Do not switch the model on. |
| `model_echoed_exactly` | `true` (also when OpenAI wrote a build's date after the id) | The answer named the model another way (`reply_model` shows how). The gate halted. Do not switch it on; send `reply_model` to the reviewers. |
| `usage.usage_valid` | `true` | OpenAI's counts had something this gate does not know (a new count, a cost, another service tier). The gate halted. Send the line and the journal lines to the reviewers ("Re-open after a halt", item 3, says where the record names the check). |
| `usage.cache_write_tokens`, `usage.cached_tokens` | first run: `cache_write_tokens` above 0 or both 0; second run: `cached_tokens` (the re-read part) above 0 | Both 0 on both runs: not a halt, but tell the reviewers. |
| `guard_charge_usd` | a small fraction of a cent | What the call was charged in the pot. `provider_estimated_cost_usd` is always empty here: OpenAI states no cost. |
| `completion_within_max_tokens` | `true` | OpenAI billed more answer than the limit allowed. In real use a call could cost more than it set aside. Do not switch it on. |
| `reply_excerpt` | `OK` (or close) | Not a halt. A thinking model may spend its tokens on thinking and answer little. |
| `authority` | `active` | `halted`: read the line, then re-open with `activate` ("Re-open after a halt") once you know why. |

The day after the probe, compare `today_spend_usd` of that day (`status`, below) with the usage the OpenAI project
lists for the same calls (platform.openai.com, Usage, this project). They should agree to the cent. If OpenAI shows
more, tell the reviewers.

## Switch it on

Luna through OpenAI joins the debates only with the new settings version of the upload that brings this gate: its
line-up names `gpt-6-luna` in place of NanoGPT's `openai/gpt-6-luna`. The release guide's section "The OpenAI gate: the
upload that brings it" has the exact order; in short:

**1. The notice, when it is owed.** Whatever the Privacy Policy in force asks before a new recipient receives anything
is done before the upload day. People's questions reach OpenAI only from the switch on, with the new release, whose
texts must name OpenAI as a recipient (a separate change); before the switch only the probe and the practice do.

**2. The gate running, start at boot, and the two watchers.** Install steps 1 to 3, 3a, 5, 6 and 7: the gate `active`,
its boot drop-in in place and its two watchers running, before the key.

**3. The credit, the key and the probe, at a quiet hour, in one sitting.** Install step 0 in the OpenAI account, if it
is not done yet; then install step 4 (the key), and right after it install step 8 (the probe, twice). Every field must
show its "Good" value. If a probe fails, stop the gate ("Emergency off") and ask; on the upload day, the release guide's
"If OpenAI's probe fails" says how the upload goes on without Luna. The day
after, compare the probe day's spend with the OpenAI project's usage (the end of step 8).

**4. The runner.** It reads each gate's number of calls at once only at its start, and runs a gate it could not read
one call at a time (`GATE_CAPACITY_UNREAD`). The new release's runner starts after this gate runs, so it reads it. If
the gate was not running when the current release's runner last started (after a reboot, for example), its journal
shows that line for this gate:

```sh
U='debateai-preview-runner@<the current release label>'; journalctl -o cat --no-pager _SYSTEMD_INVOCATION_ID="$(systemctl show -p InvocationID --value "$U")" | grep GATE_CAPACITY_UNREAD | grep -c openai
```

A count above 0: restart that runner when no debate is running (`systemctl restart "$U"`).

**5. The app's two settings (they come with the upload).** The release guide's OpenAI section adds them to the new
release's files (OPENAI_ENV, right after RETIRED_ENV; and both to the practice's copy, OPENAIROW):
- the API's and the runner's preview configuration carries `openai_budget_socket` with the value
  `/run/debateai-v3-preview/openai-budget-v1.sock`;
- their list of model addresses (`PROVIDER_DISCOVERY_TARGETS_JSON`) carries Luna's OpenAI row
  (`preview:gpt-6-luna-openai`), last.

**6. The line-up, in the upload's settings version.** The new version's line-up names `gpt-6-luna` in
`free_model_ids` and `premium_model_ids` (in the lists where NanoGPT's Luna was) and no longer NanoGPT's `openai/gpt-6-luna`, which a new
version may not seat any more. Luna's thinking menu is `high`, `medium`, `low`, `none`. The settings check (the release
guide's SV3) asks this gate what it serves and weighs one widest debate against this gate's daily pot: a pot too small
for it fails the check with `GATE_POT_BELOW_ONE_DEBATE:openai:...`, and a gate that does not answer gives
`GATE_POT_UNANSWERED:openai`. So this gate is installed, `active` and probed before SV3.

Right after the switch and the owner's test debate, the NanoGPT gate is taken out of use (the release guide's "Taking
the NanoGPT gate out of use"): the upload is a drained one, so no debate on an older version is running.

To take Luna through OpenAI out again: first an activation with a line-up without it, then (once the debates on the
older version have finished) a GO without it.

## Daily operations

**How much did we spend today? Is the gate open?** This only reads. Look at `today_spend_usd`, `remaining_today_usd`,
`today_unbilled_releases`, `today_booked_max`, `cooling`, `state`, `reason`, `halts` and `window_open`, and at the
counts that halt only when they pile up: `today_refused_or_lost` (refused requests and lost calls today; the third
halts) and `undelivered_streak` and `today_undelivered` (answers the app did not take; five in a row halt).

```sh
/usr/bin/python3 -I /opt/debateai-v3-preview/operator/openai-budget-v1/preview_budget_authority.py status --private /var/lib/debateai-v3-preview/provider-openai-authority-v1
```

**Re-open after a halt (or after the 31 days).**
1. Read `reason` and `halts` in `status` first.
2. If the reason is `provider_key_refused`, OpenAI refused the key (401 or 403): do "A new key" below first. If the
   entry's `vendor_error` code is `unsupported_country_region_territory`, OpenAI refuses the server's country or
   region: a new key does not help; ask.
3. If a call was uncertain (`uncertain_charge`, `interrupted_call_uncertain`), look at the usage the OpenAI project
   lists at that time before re-opening. Its full set-aside amount stays counted in that day's pot. If the reason is
   `provider_error_or_model_identity`, the entry's `http_status` and `reply_model` in that day's record say which: an
   error answer, or another model name. For an answer the gate could not price, the entry's
   `accounting.invalid_reason` names the check and `accounting.reply_shape` outlines the answer (field names and kinds
   only). `service_tier` means the call ran at another tier than "default"; `usage_unknown_field` means a count or a
   cost member the gate does not know: the code needs a reviewed change before the gate is opened again.
4. If the reason is `refused_or_lost_calls_limit`, three calls today were refused without a bill or lost by the gate
   at a restart, each charged its full set-aside amount. Their entries say which: reason `vendor_refused_request`, with
   `http_status` and `vendor_error` (what OpenAI said was wrong with the request), or
   `interrupted_before_reconciliation` (a restart found the call out). Find out why OpenAI refuses before re-opening:
   the same request will be refused again.
5. If the reason is `ipc_or_delivery_failure`, five answers in a row could not be handed to the app (each is charged
   and recorded): check that the API and the runner run, then re-open.
6. Then run this (owner's yes). No restart is needed.

```sh
/usr/bin/python3 -I /opt/debateai-v3-preview/operator/openai-budget-v1/preview_budget_authority.py activate --private /var/lib/debateai-v3-preview/provider-openai-authority-v1 --go /etc/debateai-v3-preview/provider-openai-go-v1.json
```

**From the Team page.** On a gate whose GO names the API in `reopen_peer_uids`, the Owner may re-open these halts from
the Gates tab instead, with a passkey touch: `provider_unreachable`, `operator_stop` and `refused_or_lost_calls_limit`.
Do the checks above first, as for `activate`. The page offers its button only when the gate allows it (README.md,
"Re-open from the Team page: installing this change": at most three times a Bucharest day, never when a halt of another
kind came after the last `activate` or website re-open, never after the 31 days, never while the GO on disk is not the
one last activated). For every other halt the page shows the reason and the command above. `status` shows the website's
re-opens as `today_web_reopens` and `reopens`.

**Monthly credit.** OpenAI's credit and spend limits do not halt the gate. When they run out, every Luna call is refused
without a charge, Luna rests (`cooling` in `status`) and the other AIs debate; Luna comes back by itself with the first
call after there is credit again. What to do:
1. See whether it is the credit: the day's record keeps OpenAI's error code of each such refusal. This only reads and
   prints no amount (the day is today's Bucharest date, as `status` shows it in `today`):

```sh
D=$(/usr/bin/python3 -I /opt/debateai-v3-preview/operator/openai-budget-v1/preview_budget_authority.py status --private /var/lib/debateai-v3-preview/provider-openai-authority-v1 | jq -r .today)
cat /var/lib/debateai-v3-preview/provider-openai-authority-v1/team-ledger-$D*.json | jq -r '.entries[] | select(.state == "released_unbilled") | "\(.http_status) \(.vendor_error.code)"' | sort | uniq -c
```

   Each line is a count, the HTTP status and OpenAI's code (the day's closed parts included). `insufficient_quota`,
   `credit_balance_exhausted`, or a code that ends in `_spend_limit_exceeded` or `_usage_limit_exceeded`: no credit or
   a limit; `rate_limit_exceeded`, `slow_down` or `null`: OpenAI was busy, nothing to do.
2. In the account (platform.openai.com): Settings, Billing shows the credit balance and the monthly budget; Settings,
   the site's project, Limits shows the project's monthly spend limit. Add credit or raise the limit there, if the owner
   wants Luna back before the next month.
3. Nothing to re-open: the gate is `active` all along. Within about ten minutes of the credit's return, the next trial
   call goes through and Luna is back.

**The halt watcher.** Every minute it asks this gate for `status` (read-only). Once per halt it queues one e-mail to the
owner with the reason code and this gate's own re-open command; for `provider_key_refused` the e-mail says to put a new
key in first. It also e-mails once a day when the day's unbilled refusals reach `--unbilled-alert-at 20` (in
`debateai-preview-openai-halt-watch.service`; lower than the other gates' 100, because a month without credit gives
only about six tries an hour), saying that the month's credit may be used up or a spend limit reached and where to
look, and at most once an hour when `today_booked_max` went up.

**Emergency off.** Level 1 is instant (no new paid call starts; re-open with `activate`). Level 2 stops the service (up
to about 22 minutes, while calls in flight finish). Level 1 can be undone from the Team page on a gate whose GO names
the API in `reopen_peer_uids`: a `stop` is one of the halts the page may re-open. Level 2 cannot be undone from the
page: only root starts the service again. So if the website itself may be in the wrong hands, use level 2.

```sh
/usr/bin/python3 -I /opt/debateai-v3-preview/operator/openai-budget-v1/preview_budget_authority.py stop --private /var/lib/debateai-v3-preview/provider-openai-authority-v1
```

```sh
systemctl stop debateai-preview-openai-budget
```

**Change the daily budget or another limit.** Write the new GO by changing only that value in the current GO (as
README.md "Change the daily budget or another limit" shows, with its `cmp` check; re-running install step 5's `jq -n`
would also reset every value changed since the install), same `scope_id`, then `stop` and `activate`. If
`max_concurrent_calls` or `max_final_writer_calls` changed, also restart the service: calls refuse with
`SERVE_RESTART_REQUIRED` until you do.

**A new key (when OpenAI refuses the key, or it may have leaked).**
1. In the OpenAI account, in the site's own project, create a new key as install step 0 item 2 says (restricted, only
   the permission to make model requests).
2. On the server, the owner types it at the hidden prompt. The gate reads the key file on every call, so no restart is
   needed.
3. Run the probe once (install step 8). `http_status` 200 says the new key works.
4. Only then revoke the old key in the OpenAI account (API keys, the old key, Revoke).

```sh
/usr/bin/python3 -I /opt/debateai-v3-preview/operator/preview-key-v1/preview_key.py install openai --replace
```

If the gate has already halted on a refused key (`provider_key_refused`): step 1, step 2, then "Re-open after a halt"
(the probe refuses while the gate is halted), then the probe of step 3.

## Addresses

The gate's allow-list is the drop-in `50-openai-addresses.conf`: the IPv4 addresses `api.openai.com` had when it was
written. The gate checks before every start, and the address watcher every hour, that every address the host has today
is in the list.

**The address check e-mailed, or a start refused with `OPENAI_ADDRESSES_CHANGED`.** `api.openai.com` now gives an
address that is not in the list, so Luna calls through OpenAI fail as not sent (nothing is spent). Look at the journal
line, then add today's answer and restart:

```sh
journalctl -u debateai-preview-openai-addresses -n 5 -o cat
/usr/bin/python3 -I /opt/debateai-v3-preview/operator/openai-budget-v1/openai_addresses.py update --dropin /etc/systemd/system/debateai-preview-openai-budget.service.d/50-openai-addresses.conf && systemctl restart debateai-preview-openai-budget
```

`update` adds today's answer and never drops an address that is listed. To see whether the installed list still equals
today's answer (nothing printed means equal):

```sh
/usr/bin/python3 -I /opt/debateai-v3-preview/operator/openai-budget-v1/openai_addresses.py render | diff - /etc/systemd/system/debateai-preview-openai-budget.service.d/50-openai-addresses.conf
```

## What only the server can prove

The request and answer shapes come from OpenAI's reference; no call was made to OpenAI while the gate was written. Only
the server shows:

- `systemd-analyze verify` passes for the new units.
- `getent ahostsv4 api.openai.com` gives only addresses in the drop-in, and a real call goes through the fence over
  IPv4.
- The probe: that OpenAI accepts the request (with `store` and `service_tier`) and the key through the gate; the exact
  model name in the answer; the token counts, the cache counts included (any field the gate does not know halts); and
  the charge against the usage the OpenAI project lists the day after.
- That the restricted key's one permission is enough for a model request.
- The API (uid 994) can ask `/remaining` on the new socket; any other account is closed at once.
- The halt e-mail arrives once per halt, with this gate's own re-open command.
- A month's credit running out: Luna rests and comes back without a halt, and the unbilled e-mail arrives.
