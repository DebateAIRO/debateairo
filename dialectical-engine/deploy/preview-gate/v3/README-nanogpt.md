# Preview spending gate: NanoGPT (OpenAI's GPT-6 Luna)

## In plain words

This is one more spending gate, beside the DeepInfra, Anthropic and Perplexity ones. It is the road
to OpenAI's GPT-6 Luna: NanoGPT (nano-gpt.com) sells access to many AI models through one account, Luna among them.
The site once had an Amazon Bedrock gate for the same model; Amazon refused OpenAI's models for the site's AWS account,
so that route was removed from the app and its gate is taken off the server (`deploy/preview-release/v1/README.md`,
"Taking the Amazon gate off the server"). It is the same program as the other gates (same code, same rules), started with NanoGPT's settings. It is the
only program on the server that holds the NanoGPT key.

**OpenAI's own gate takes Luna over.** The upload that brings the OpenAI gate (README-openai.md) seats Luna at OpenAI
itself in its settings version, and a new settings version can no longer seat Luna through NanoGPT. That upload is a
drained one, so no debate on an older version runs at its switch: right after the switch and the owner's test debate,
this gate is taken out of use (`deploy/preview-release/v1/README.md`, "Taking the NanoGPT gate out of use"). Work an
older version left, retried or continued later, goes on without NanoGPT's Luna: her seat sits out or another AI takes it.
Until then this gate takes this release's gate code and units like every gate that is on. Once it is taken out of use it is
left exactly as it is: none of the redeploy's steps, because the last one would switch it on again.

How a call works: the website (API) and the runner ask the gate for each Luna call through a local socket file. The
gate sets aside the most the call can cost from today's NanoGPT pot, makes the call, records what it really cost, and
answers. If anything about a call is unclear, the gate stops ("halts") until root opens it again with `activate`.

Each gate has its own key, pot, records, socket and service. The other gates keep theirs. Two things change for them at
this upload: they get this release's gate code ("New code for every gate"), and their units are re-installed so that
they hide the NanoGPT key folder (install step 3a, BEFORE the NanoGPT key is put in).

**Where the text goes.** NanoGPT LLC, a company in the United States, receives each question. It does not run Luna
itself: it passes the question on to another company, which it does not name, and the answer does not say which one.
NanoGPT has an "EU only" setting, but it cannot serve GPT models, so there is no road to Luna that stays in Europe here.
The Privacy Policy's NanoGPT entry rests on this paragraph.

**Nothing is kept, as far as NanoGPT can promise it.** The key is set to "ZDR only" in NanoGPT's account (ZDR means
zero data retention). With it, NanoGPT sends a question only to a company that declares it keeps no questions and no
answers, and refuses the call when it finds none. NanoGPT calls this "best effort": it relies on what that company
declares and cannot look inside it. Install step 0 shows how to see the setting.

**NanoGPT is paid in advance.** The account holds credit; every call takes a little of it. When the credit is gone,
NanoGPT refuses every call until more is added. The gate then stops with its own reason, `provider_no_credit`, and the
e-mail says to add credit first ("Add credit").

## The model

One reviewed model:

| Model id | Maker | Longest answer allowed (tokens) | Thinking levels (first = the app's default) | JSON mode |
|---|---|---|---|---|
| `openai/gpt-6-luna` | OpenAI | 32,768 (a final writer: 128,000) | "high", "medium", "low", "none" | not allowed |

- **The request.** The model, the answer limit (`max_completion_tokens`;
  it bounds the visible answer and the thinking together), a thinking level from the menu (`reasoning_effort`) and the
  messages (plain text). Anything else is refused before anything is set aside: tools, streaming, a temperature, a
  service tier, a caching setting, `store`, JSON mode. NanoGPT accepted exactly this request in real calls.
- **The prices are in the code, not here.** NanoGPT's list prices are the gate's row
  (`packages/providers/ops/preview_budget_helper.py`, `NanoGptProfile`), the app's row
  (`packages/providers/src/preview-models.ts`) and their shared test file
  (`tests/unit/fixtures/preview-model-rows-nanogpt.json`). A price change is a reviewed change of all three, never an
  edit of the GO.
- **Two price steps.** A very long question (above 272,000 tokens) costs more per token; the whole request is then at
  the dearer step. A standard call can never be that long (its 256 KiB limit is below the step). A final writer's 1 MiB
  request can.
- **The cache saves questions without being asked.** NanoGPT may save a question so that a later question that starts
  the same way is cheaper to read. Saving costs a little more than the plain price. A real call showed it: a long
  question, sent once, was saved almost whole at the saving price. So every call **sets aside** its whole question at
  the saving price of its step, plus the longest answer allowed: no call can cost more than it set aside. After the call
  the gate **charges** what NanoGPT really counted: plain tokens, saved tokens and re-read tokens each at their own
  price, and the answer (thinking included).
- **The gate checks its own sum against NanoGPT's.** Every NanoGPT answer also says what the call cost. The gate
  charges its own sum at the list prices and keeps NanoGPT's figure beside it in the record. If NanoGPT's figure is
  higher than the gate's sum (by more than a billionth of a dollar, which is rounding), the prices in the code are out
  of date and a call could cost more than it set aside: the gate halts. If NanoGPT's figure is lower, the gate still
  charges its own sum. In all five real answers the two agreed.
- **An answer without NanoGPT's figure is charged the gate's sum, not a halt.** A real answer once came with every
  count and neither `usage.cost` nor `usage.currency`. Such an answer, when the gate understands every count in it, is
  charged the gate's own sum at the list prices and reaches the app as usual. If it carries a cost elsewhere (NanoGPT's
  pricing note), that figure is checked against the sum as above. With no cost anywhere, the record marks it
  (`vendor_cost_unreported` in its `accounting`, and `provider_estimated_cost_usd` empty). Five such answers in a row,
  with no answer carrying NanoGPT's own cost in between, halt the gate (`vendor_cost_unreported`): NanoGPT's figures
  are then gone, and only the account's cost list can show whether the prices in the code still hold.
- **What the gate cannot price stops the gate.** A count it does not know, a web-search or citation count, an audio
  count, a cost without a currency in US dollars, a currency without a cost, a service tier other than "default", two
  copies of one count that disagree (NanoGPT reports some counts twice; when a copy is missing, the other one counts), a
  reply that names another model than `openai/gpt-6-luna`: the full amount set aside stays counted and the gate halts.
  The record keeps the reply's outline (field names only, never its text) and the name of the check that failed.

## Decisions you should know about

- **Tried against NanoGPT before the gate was written.** Seven real calls (2026-11-28) showed the request NanoGPT
  accepts, the model name its answer carries (`openai/gpt-6-luna`, the same as the row), every count it reports, how a
  saved and a re-read question are reported, NanoGPT's own cost for each answer, and two refusals. The tests use those
  answers. The probe (install step 8) still shows the same things on the server, through the gate.
- **The key goes in right before the first probe, never inside an upload.** Once the key is in, Luna reads the web
  pages of every debate that searches the web ("Switch it on", "Luna reads web pages before it debates"), so the first
  real NanoGPT call should be the owner's probe (step 8), made while no debate runs, with the halt watcher on so that a
  halt e-mails the owner. So step 4 waits for "Switch it on": after what the Privacy Policy in force asks before a new
  recipient receives anything, and after the halt watcher and the address timer run, right before the probe. Never from
  an upload's SB3 to its switch; on the upload day itself it may follow once SB13b passed. Each call also takes credit,
  so the credit (install step 0) waits for that sitting too.
- **No credit halts, and says so.** HTTP 402 means the account's credit is too low for the call. NanoGPT charges
  nothing for it, but nothing passes until the owner adds credit. The gate halts with the reason `provider_no_credit`,
  and the halt e-mail says in plain words to add credit at NanoGPT first, then re-open the gate ("Add credit"). The
  call's set-aside amount stays counted that day, as for every halt.
- **A refused key halts, and says so.** HTTP 401 or 403 means the key is wrong or was deleted. The gate halts with the
  reason `provider_key_refused`, and the halt e-mail says to put a new key in before re-opening ("A new key").
- **A refused request is charged its maximum; the third in a day halts.** HTTP 400 and 404 mean the request or the
  model id is not accepted (two real refusals looked like this). Such an answer, or any other refusal in the 400s but 401, 402,
  403, 407 and 429, with no token count, cost or answer anywhere in it and no other model's name, is charged the most
  the call could cost (`settled_reserved_max`, reason `vendor_refused_request`, with its `http_status` and NanoGPT's
  short error text in `vendor_error`). That call alone fails (`PROVIDER_CHARGE_BOOKED_MAX`) and the gate keeps working.
  The same request refused again that day is charged again and counted once. The third such request in one Bucharest
  day, counted together with the calls a restart found lost, halts the gate
  (`refused_or_lost_calls_limit`): the same request is likely being refused again and again, and root must look. A
  refusal that does name a bill or another model halts at once (`uncertain_charge`).
- **An answer the app did not take is counted, not a halt.** Once the gate has charged and recorded an answer, losing
  it on the way to the app no longer halts the gate, and a restart that finds calls the gate lost no longer halts it
  either: README.md, "One odd answer is not a halt".
- **Busy answers bill nothing and never halt.** HTTP 429 (too many requests), 503 (service unavailable) and 529
  (overloaded), each with NanoGPT's error text and no token count: the call is released, nothing is charged, the day's
  record keeps a $0 `released_unbilled` entry, and that call alone fails with `PROVIDER_REFUSED_UNBILLED`. After 2 of
  them in a row Luna sits out for a while (`MODEL_COOLING`), as the other gates' models do. With "ZDR only", a moment
  when no company that keeps nothing can take the call may look like this too.
- **A slow or cut-off answer is booked at its maximum, never a halt**, as on the other gates (README.md, "Slow or
  cut-off answers").
- **The key.** A NanoGPT API key starts with `sk-nano-` and goes on with a long code of letters a-f, digits and dashes.
  The gate and the key command refuse anything else: a management key (`sk-nano-mgmt-...`, which can make and delete
  keys), and NanoGPT's older key form without `sk-nano-`. It works like the other gates' keys: one secret in a root-only
  file.
- **NanoGPT hides key-like text from the model.** "API key masking" is on in the account (every answer says so): before
  the model reads a question, NanoGPT swaps anything that looks like an API key for a placeholder, and puts it back in
  the answer. It changes nothing for the gate or its money. Leave it on.
- **Calls at the same time: the owner's figure, typed on the server.** Sixteen calls sent at the same moment were all
  answered. `activate` checks that the calls in flight, each setting aside the most it may hold, fit in the pot.
- **Network: one listed address, IPv4 only.** NanoGPT publishes no address range, so the gate may reach exactly the
  addresses `api.nano-gpt.com` had at install, as the DeepInfra and Perplexity gates do. On 2026-11-28 that was one
  IPv4 address and no IPv6 address. An hourly check e-mails the owner when the address changes ("Addresses"). Every
  connection checks the host's certificate, and the key is sent nowhere else.
- **Each gate sees only its own key.** Every gate's unit hides the other gates' private folders and GO files, and each
  watcher hides every key it does not need.

## Names

| What | Where |
|---|---|
| Gate folder (code, root-owned, read-only) | `/opt/debateai-v3-preview/operator/nanogpt-budget-v1/` |
| Key command folder (shared by all providers) | `/opt/debateai-v3-preview/operator/preview-key-v1/` |
| Private state (key, records; root only, `700`) | `/var/lib/debateai-v3-preview/provider-nanogpt-authority-v1/` |
| GO (the owner's limits) | `/etc/debateai-v3-preview/provider-nanogpt-go-v1.json` |
| Address list (drop-in) | `/etc/systemd/system/debateai-preview-nanogpt-budget.service.d/50-nanogpt-addresses.conf` |
| Socket (the app's `nanogpt_budget_socket`) | `/run/debateai-v3-preview/nanogpt-budget-v1.sock` |
| Gate unit | `debateai-preview-nanogpt-budget.service` |
| Halt watcher | `debateai-preview-nanogpt-halt-watch.service` and `debateai-preview-nanogpt-halt-watch.timer` (every minute) |
| Address watcher | `debateai-preview-nanogpt-addresses.service` and `debateai-preview-nanogpt-addresses.timer` (hourly) |
| Start at boot | the drop-in `debateai-preview.target.d/50-nanogpt-gate.conf` |

## New code for every gate

The gate code is shared, and each GO binds the hashes of its gate's two code files. This release changes both files
(the NanoGPT profile, the NanoGPT folder in the table of gates, and the halt name for no credit). So at this upload
**every older gate that is installed** (DeepInfra, Anthropic and Perplexity) gets
the new files and a GO with the two new hashes, then `activate`, each with the owner's yes: README.md "Redeploy
(2026-10-12)" steps 1-6, each with its own folder, GO and service. Order: those first, then this gate's `init` and
`activate` (step 6). An older gate's code does not know this gate's pot, so its `activate` would not count it in the team
total. In the upload, all of this runs after SB2 and before SB3, never from SB3 to the switch, where only the brakes may
run.

The release tools now count this gate among the server's gates. From this upload on, a release check and a settings
activation ask that this gate too is installed, runs this release's gate code and is `active`. That needs install steps
1 to 3, 3a, 5, 6 and 7 below. It does not need the key, the credit or the probe: a gate with no key is `active` and
simply cannot make a call.

## Install (operator, as root: `sudo -i`, in this order)

At the upload that brings this gate: steps 1 to 3, 3a, 5, 6 and 7. On its own day ("Switch it on"): steps 0, 4 and 8.

**0. In the NanoGPT account (the OWNER, in a browser), before the key (step 4).** The upload does not need it.
1. Add credit to the account. NanoGPT is paid in advance: put on enough for the days ahead, and look at the balance now
   and then. The gate's pot does not top it up; it only limits what the site may spend in a day.
2. Create one API key (not a management key). In the key's settings, switch on "ZDR only". On the API keys page, the
   key's row then shows a "ZDR only" badge: check that it does. Keep the key in the password manager; do not paste it
   anywhere else.
3. Leave "EU only" off: it cannot serve GPT models, so every Luna call would fail. Leave "API key masking" on.
4. Check that the account's e-mail address is one somebody reads.

**1. Gate folder.** Set `R` to the reviewed release's `dialectical-engine` folder on the server. The upload's names
file names it (fill in `rNN`, the upload's number; the names file sets an `R` of its own, so set this one after it).
Type these blocks in one root shell, in order: a later block reads `R`. The second command must print `R ok`.

```sh
. /root/preview-archive/rNN-names.sh; R=$CAPI/dialectical-engine
test -f "$R/deploy/preview-gate/v3/nanogpt_addresses.py" && echo 'R ok'
```

```sh
( set -eu; test -d "$R/deploy/preview-gate/v3"
G=/opt/debateai-v3-preview/operator/nanogpt-budget-v1
K=/opt/debateai-v3-preview/operator/preview-key-v1
install -d -o root -g root -m 0755 $G $K
install -o root -g root -m 0644 $R/packages/providers/ops/preview_budget_authority.py $R/packages/providers/ops/preview_budget_helper.py $R/deploy/preview-gate/v3/nanogpt_addresses.py $R/deploy/preview-gate/v2/gate_watch.py $R/deploy/preview-gate/v3/README-nanogpt.md $G/
install -o root -g root -m 0644 $R/deploy/preview-gate/v3/preview_key.py $K/
sha256sum $G/*.py $K/preview_key.py
namei -l $G/preview_budget_authority.py $K/preview_key.py )
```

`namei` must show `root root` on every line, with no `w` for group or others. The hashes must equal `sha256sum` of the
same files in a trusted checkout of the reviewed commit. The key command is the shared one: this release's copy knows
`install nanogpt`. The other gates' folders get this release's `gate_watch.py` with their new gate code ("New code for
every gate"); their halt watchers work with either copy.

**2. Addresses.** Look at today's DNS answer, then write the drop-in from it (the script refuses an address that is not
a public IPv4 one):

```sh
getent ahostsv4 api.nano-gpt.com
install -d -o root -g root -m 0755 /etc/systemd/system/debateai-preview-nanogpt-budget.service.d
/usr/bin/python3 -I /opt/debateai-v3-preview/operator/nanogpt-budget-v1/nanogpt_addresses.py render > /root/preview-archive/50-nanogpt-addresses.conf
install -o root -g root -m 0644 /root/preview-archive/50-nanogpt-addresses.conf /etc/systemd/system/debateai-preview-nanogpt-budget.service.d/50-nanogpt-addresses.conf
/usr/bin/python3 -I /opt/debateai-v3-preview/operator/nanogpt-budget-v1/nanogpt_addresses.py check --dropin /etc/systemd/system/debateai-preview-nanogpt-budget.service.d/50-nanogpt-addresses.conf
```

The check must print `"status": "ok"` with `"new": []`. Every address in the drop-in must be one `getent` showed.

**3. Private state folder.** The second command must print `700 root:root`.

```sh
install -d -o root -g root -m 0700 /var/lib/debateai-v3-preview/provider-nanogpt-authority-v1
stat -c '%a %U:%G' /var/lib/debateai-v3-preview/provider-nanogpt-authority-v1
```

**3a. Re-install the six older gate units from this release, BEFORE the NanoGPT key goes in.** This release's
DeepInfra, Anthropic and Perplexity units and their halt watchers hide the NanoGPT key folder and GO file. The units
installed today do not. So they are replaced first, systemd re-reads them, the gates restart, and the hiding is checked
as live. Only then does step 4 put the NanoGPT key on the server.

First read what changes (this only reads):

```sh
( D=$R/deploy/preview-gate/v3/systemd; for U in debateai-preview-provider-budget.service debateai-preview-gate-halt-watch.service debateai-preview-anthropic-budget.service debateai-preview-anthropic-halt-watch.service debateai-preview-perplexity-budget.service debateai-preview-perplexity-halt-watch.service; do echo "== $U"; diff "/etc/systemd/system/$U" "$D/$U" || true; done )
```

Each unit should show three lines and nothing else: the `== <unit>` line, a diff address line such as `72a73` (one
line added after that line number), then the one added line:
`> InaccessiblePaths=-/var/lib/debateai-v3-preview/provider-nanogpt-authority-v1 -/etc/debateai-v3-preview/provider-nanogpt-go-v1.json`.
Any other difference: stop and ask before the install below, which would overwrite it (the unit on the server was
changed by hand, for example the Anthropic unit's address list, which it carries inline, or it came from an older
release).

```sh
( set -eu; test -d "$R/deploy/preview-gate/v3"; S=$R/deploy/preview-gate/v3/systemd
install -o root -g root -m 0644 $S/debateai-preview-provider-budget.service $S/debateai-preview-gate-halt-watch.service $S/debateai-preview-anthropic-budget.service $S/debateai-preview-anthropic-halt-watch.service $S/debateai-preview-perplexity-budget.service $S/debateai-preview-perplexity-halt-watch.service /etc/systemd/system/
systemctl daemon-reload
systemctl restart debateai-preview-provider-budget.service debateai-preview-anthropic-budget.service debateai-preview-perplexity-budget.service
systemctl is-active debateai-preview-provider-budget.service debateai-preview-anthropic-budget.service debateai-preview-perplexity-budget.service )
for U in provider-budget gate-halt-watch anthropic-budget anthropic-halt-watch perplexity-budget perplexity-halt-watch; do systemctl show -p InaccessiblePaths debateai-preview-$U.service | grep -c 'provider-nanogpt-authority-v1.*provider-nanogpt-go-v1.json'; done
```

What to expect: `active` three times, then `1` six times (each unit's hidden paths name the NanoGPT folder and GO). If
a line shows `0`, stop: do not install the NanoGPT key. Fewer than three `active` lines is a stop too: a gate did not
start, the part in brackets ended before its `active` lines, and the six `1` lines print all the same. Read that
gate's journal and repair it as README.md "Redeploy (2026-10-12)" step 5 says (with `systemctl reset-failed` before the
restart). (Restart when nobody is using the site: calls in flight finish first.) In the upload this step comes right
after "New code for every gate", which restarted the same gates. Its restart is their second one. That is harmless:
they stay `active`.

**4. The NanoGPT key. The OWNER runs this, at the server's terminal (an agent never does).** Not at the upload: on the
day of the probe, right before step 8, after "Switch it on" steps 1 and 2, and only when the `probeModelIds` line of
"Switch it on" step 3 printed 1 or more. First check, as step 3a did at the upload, that the six older gate units
still hide this gate's folder and GO. This only reads. It must print `1` six times; if a line shows `0`, stop: do not
put the key in.

```sh
for U in provider-budget gate-halt-watch anthropic-budget anthropic-halt-watch perplexity-budget perplexity-halt-watch; do systemctl show -p InaccessiblePaths debateai-preview-$U.service | grep -c 'provider-nanogpt-authority-v1.*provider-nanogpt-go-v1.json'; done
```

Then the key. The command asks for it with a hidden prompt: paste it and press Enter; nothing shows while you paste.
It never takes the key from the command line, a pipe or the environment, and it never prints it.

```sh
/usr/bin/python3 -I /opt/debateai-v3-preview/operator/preview-key-v1/preview_key.py install nanogpt
```

What to expect: one line with `"status": "installed"`, `"mode": "600"`, `"owner": "0:0"` and `"links": 1`. It refuses
`KEY_SHAPE_INVALID` for anything that is not a NanoGPT API key (`sk-nano-...`; a management key is refused too),
`KEY_USED_BY_OTHER_PROVIDER` for another gate's key, and `FOLDER_NOT_SAFE` when step 3 was not done. Nothing is written
then.

**5. The GO (the owner's limits; it holds no secret).** The caps file must already be on this server (README.md,
"Money: DeepInfra's share of the team total").

| Field | Value | Why |
|---|---|---|
| `schema` | `preview-provider-budget-go-v3` | The gate's GO format. |
| `provider` | `"nanogpt"` | This gate's provider. |
| `enabled_models` | `["openai/gpt-6-luna"]` | The one reviewed model. No debate seats it until "Switch it on", and no ask checks it before then. |
| `scope_id` | `preview-deepinfra-v3-20261010` | The SAME `scope_id` as the app's preview configuration: the app asks every gate with its one `scope_id`. |
| `target_host` | `vps-a156d797` | The server's host name, as in the other GOs. The gate refuses to run anywhere else. |
| `allowed_peer_uids` | `[994, 992]` | The API (994) and the runner (992), as for the other gates. |
| `daily_budget_usd` | the owner's figure, with exactly two decimals and at most three digits before the point | NanoGPT's share of the team total. `activate` refuses if all gates' GO files add up to more than the team total. |
| `max_paid_posts_per_day` | the owner's figure, a whole number from 1 to 200000, with no comma or space | A second fuse. |
| `max_concurrent_calls` | the owner's figure, a whole number from 1 to 100 | How many Luna calls may run at once through NanoGPT (README.md, "More calls at once, and the day's record in parts", says how to choose it). |
| `max_final_writer_calls` | `1` | Luna may be seated as a final writer (a request of up to 1 MiB, an answer of up to 128,000 tokens); one such call at a time. |
| `open_days` | `31` | The maximum. After that the gate halts by itself at its next call, and you run `activate` again. While no call reaches it (no key yet), its `state` stays `active` with `window_open` false: then `stop`, then `activate`. |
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
/usr/bin/python3 -I -B - /opt/debateai-v3-preview/operator/nanogpt-budget-v1 "$CALLS_AT_ONCE" <<'PY'
import sys
from decimal import ROUND_CEILING, Decimal
sys.path.insert(0, sys.argv[1])
import preview_budget_authority as gate
gate.load_helper()
smallest = gate.in_flight_worst_case(gate.profile_of("nanogpt"), ["openai/gpt-6-luna"], int(sys.argv[2]), 1).quantize(Decimal("0.01"), ROUND_CEILING)
most, total = gate.read_caps()
others = {name: gate.other_gate_budget(go, name, gate.CAPS_OWNER_UID) for name, (_state, go) in sorted(gate.GATE_PATHS.items()) if name != "nanogpt"}
largest = min(most, total - sum(others.values()))
print("\n".join(f"{name}: pot {pot}" for name, pot in others.items()))
print(f"caps file: team total {total}, one GO at most {most}")
print(f"the NanoGPT pot activate accepts: from {smallest} to {largest}" if smallest <= largest else f"NO ROOM: the NanoGPT pot must be at least {smallest}, and only {largest} is left: lower another gate's pot first")
PY
```

A gate that is not installed shows pot `0`. Choose the daily pot inside the printed range. `NO ROOM`: first lower
another gate's pot, as README.md "Change the daily budget or another limit" shows (the same steps for every gate, each
with its own GO and folder: a new GO, then `stop` and `activate`), or choose fewer calls at once. A lowered gate has a
smallest pot of its own (below it, its `activate` refuses `CONCURRENCY_EXCEEDS_BUDGET` and that gate stays halted), and
a pot lowered below what that gate has already spent today leaves it no room until midnight. Then run this block again.
A Python error instead of these lines (for example `ROOT_CAPS_REQUIRED`: no caps file): stop and ask.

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
G=/opt/debateai-v3-preview/operator/nanogpt-budget-v1
BR=$(sha256sum $G/preview_budget_authority.py | cut -d' ' -f1); HE=$(sha256sum $G/preview_budget_helper.py | cut -d' ' -f1)
DAILY_BUDGET=<the owner's figure>; DAILY_CALLS=<the owner's figure>; CALLS_AT_ONCE=<the owner's figure>
umask 077
jq -n --arg b "$BR" --arg h "$HE" --arg d "$DAILY_BUDGET" --argjson c "$DAILY_CALLS" --argjson n "$CALLS_AT_ONCE" '{schema:"preview-provider-budget-go-v3",allow_paid_calls:true,bridge_sha256:$b,helper_sha256:$h,provider:"nanogpt",enabled_models:["openai/gpt-6-luna"],scope_id:"preview-deepinfra-v3-20261010",target_host:"vps-a156d797",allowed_peer_uids:[994,992],daily_budget_usd:$d,max_paid_posts_per_day:$c,max_concurrent_calls:$n,max_final_writer_calls:1,open_days:31}' > /root/preview-archive/provider-nanogpt-go-v1.json.new
if jq -e '.provider=="nanogpt" and (.daily_budget_usd|type=="string") and (.max_paid_posts_per_day|type=="number") and (.max_concurrent_calls|type=="number")' /root/preview-archive/provider-nanogpt-go-v1.json.new >/dev/null 2>&1; then mv /root/preview-archive/provider-nanogpt-go-v1.json.new /root/preview-archive/provider-nanogpt-go-v1.json && install -o root -g root -m 0600 /root/preview-archive/provider-nanogpt-go-v1.json /etc/debateai-v3-preview/provider-nanogpt-go-v1.json && jq -c . /etc/debateai-v3-preview/provider-nanogpt-go-v1.json; else echo 'GO_NOT_WRITTEN: the GO did not come out whole (type the three figures again: the calls whole numbers with no comma or space); nothing was installed'; false; fi
```

**6. init, then activate.** Only after the older gates run this release's code ("New code for every gate").

```sh
P=/var/lib/debateai-v3-preview/provider-nanogpt-authority-v1; GO=/etc/debateai-v3-preview/provider-nanogpt-go-v1.json; A=/opt/debateai-v3-preview/operator/nanogpt-budget-v1/preview_budget_authority.py
/usr/bin/python3 -I $A init --private $P --go $GO
/usr/bin/python3 -I $A activate --private $P --go $GO
```

What to expect: `init` prints `"state": "initialized"` and `"provider": "nanogpt"`; `activate` prints
`"provider": "nanogpt"`, `"state": "active"`, `"window_open": true` and `daily_budget_usd` the figure you wrote (on
your screen only, never pasted). A refusal is one line with `"status": "refused"` and a code, for example
`ROOT_CAPS_REQUIRED` or `ROOT_CAPS_INVALID` (the caps file), `ROOT_GO_INVALID` (a GO field or a file hash; also a pot
not written with exactly two decimals, or above the per-GO cap), `ROOT_GO_REQUIRED` (no GO file: step 5's GO block did
not install one; run it again), `CONCURRENCY_EXCEEDS_BUDGET` (the pot cannot carry that many calls in flight: it is
below the range step 5's first block printed), `HELPER_CUSTODY_INVALID`, `ACTIVATION_REFUSED` (for example a
`target_host` that is not this server's name), or `TEAM_TOTAL_BUDGET_EXCEEDED` (all pots together are above the team
total: lower another gate's pot first, as step 5 says). A refused `init` writes nothing. After any refusal, fix what it
names and run both lines again (when `init` had passed, the second `init` prints `STATE_ALREADY_EXISTS`, and the
`activate` line under it still runs).

**7. Install the units and start the gate.** The boot drop-in comes later ("Switch it on").

```sh
( set -eu; test -d "$R/deploy/preview-gate/v3"; S=$R/deploy/preview-gate/v3/systemd
install -o root -g root -m 0644 $S/debateai-preview-nanogpt-budget.service $S/debateai-preview-nanogpt-halt-watch.service $S/debateai-preview-nanogpt-halt-watch.timer $S/debateai-preview-nanogpt-addresses.service $S/debateai-preview-nanogpt-addresses.timer /etc/systemd/system/
systemctl daemon-reload )
systemd-analyze verify /etc/systemd/system/debateai-preview-nanogpt-budget.service
systemctl show -p ExecStart,ExecStartPre,RestrictAddressFamilies debateai-preview-nanogpt-budget
systemctl start debateai-preview-nanogpt-budget
systemctl is-active debateai-preview-nanogpt-budget
journalctl -u debateai-preview-nanogpt-budget -n 4 -o cat
stat -c '%a %U:%G %F' /run/debateai-v3-preview/nanogpt-budget-v1.sock
```

What to expect:
- `verify` prints nothing about this unit.
- `RestrictAddressFamilies` shows `AF_UNIX AF_INET` (no IPv6).
- `active`. The journal shows the address check's `"status": "ok"`, then `"status": "serving"` with
  `"provider": "nanogpt"` and `"max_concurrent_calls"` the owner's figure.
- The socket is `666 root:root socket`. Anyone may connect, but the gate answers only uids 994 and 992.

**Until "Switch it on".** Nothing starts this gate at boot: its unit has no `[Install]`, and the boot drop-in comes at
"Switch it on". After a reboot, start it by hand (`systemctl start debateai-preview-nanogpt-budget`) when you need it;
meanwhile its `state` on disk stays `active`, and no ask calls it: no line-up seats Luna through NanoGPT before "Switch
it on", whose step 2 starts the gate at boot. Its 31 days run from step 6's `activate`: while no call reaches it,
`window_open` turns `false` after them; then `stop`, then `activate`.

**8. Probe (one paid call, a small fraction of a cent). It must pass before Luna through NanoGPT is switched on.**
Probe when nobody is using the site. The command runs the probe inside its own fence, as the other gates' probes do:
its own unit name, the service's network allow-list, no root powers, and every other gate's folder and GO hidden. Copy
it whole: the probe checks its fence and refuses without it (`PROBE_FENCE_REQUIRED`, with `missing` naming what is
absent; nothing is read or spent).

```sh
P=/var/lib/debateai-v3-preview/provider-nanogpt-authority-v1; GO=/etc/debateai-v3-preview/provider-nanogpt-go-v1.json; A=/opt/debateai-v3-preview/operator/nanogpt-budget-v1/preview_budget_authority.py
systemd-run --quiet --wait --pipe --collect --unit=debateai-preview-probe-nanogpt -p IPAddressDeny=any -p IPAddressAllow=127.0.0.53/32 $(sed -n 's#^IPAddressAllow=#-p IPAddressAllow=#p' /etc/systemd/system/debateai-preview-nanogpt-budget.service.d/50-nanogpt-addresses.conf) -p 'RestrictAddressFamilies=AF_UNIX AF_INET' -p ProtectSystem=strict -p ReadWritePaths=$P -p ProtectHome=yes -p PrivateTmp=yes -p PrivateDevices=yes -p NoNewPrivileges=yes -p CapabilityBoundingSet= -p LimitCORE=0 -p UMask=0077 -p 'InaccessiblePaths=-/var/lib/debateai-v3-preview/provider-deepinfra-authority-v3 -/etc/debateai-v3-preview/provider-deepinfra-go-v3.json -/var/lib/debateai-v3-preview/provider-anthropic-authority-v1 -/etc/debateai-v3-preview/provider-anthropic-go-v1.json -/var/lib/debateai-v3-preview/provider-perplexity-authority-v1 -/etc/debateai-v3-preview/provider-perplexity-go-v1.json -/var/lib/debateai-v3-preview/provider-google-authority-v1 -/etc/debateai-v3-preview/provider-google-go-v1.json -/var/lib/debateai-v3-preview/provider-bedrock-authority-v1 -/etc/debateai-v3-preview/provider-bedrock-go-v1.json -/var/lib/debateai-v3-preview/provider-openai-authority-v1 -/etc/debateai-v3-preview/provider-openai-go-v1.json -/var/lib/debateai-v3-preview/provider-team-authority-v2 -/etc/debateai-v3-preview/provider-team-go-v2.json -/var/lib/debateai-v3-preview/provider-test-authority -/etc/debateai-v3-preview/api.env -/etc/debateai-v3-preview/api -/etc/debateai-v3-preview/runner -/root' /usr/bin/python3 -I $A probe --private $P --go $GO --model openai/gpt-6-luna
```

It sends some padding lines and then "Reply exactly: OK", with an answer limit of 1,024 tokens and the thinking level
"high", through the normal set-aside, charge and halt path. The padding makes the question long enough for the cache to
save it, so the probe also shows how a saved question is reported.

**Run it twice, a minute or two apart.** The first run should show a cache write, the second a cache read of the same
question.

If it prints `"status": "refused"` instead of a result, the probe did not pass:
- `PROBE_FENCE_REQUIRED`: the command was not copied whole. Nothing was read or spent.
- `PROVIDER_REFUSED_UNBILLED`: NanoGPT was busy (429, 503 or 529). Nothing was charged. Probe again later.
- `PROVIDER_NOT_REACHED`: the connection failed before anything was sent. Check step 2's addresses, then probe again.
- `AUTHORITY_HALTED`: the gate was already halted, so nothing was set aside and NanoGPT was not contacted. Re-open the
  gate first ("Daily operations"), then probe again.

How to read the one line it prints when the call went through:

| Field | Good | If not |
|---|---|---|
| `http_status` | `200` | NanoGPT refused the request (401 or 403: the key is not accepted; 402: no credit; 400: a setting it does not accept); `reply_excerpt` usually says why. After a 401, 402 or 403 the gate halted; a 400 was charged its maximum (`entry_state` `settled_reserved_max`) and counts toward the day's three. Do not switch the model on. |
| `model_echoed_exactly` | `true` | The answer named the model another way (`reply_model` shows how). The gate halted. Do not switch it on; send `reply_model` to the reviewers. |
| `usage.usage_valid` | `true` | NanoGPT's counts or cost had something this gate does not know, or its cost was above the gate's sum. The gate halted. Send the line and the journal lines to the reviewers ("Re-open after a halt", item 4, says where the record names the check). |
| `usage.cache_write_tokens`, `usage.cached_tokens` | first run: `cache_write_tokens` above 0; second run: `cached_tokens` (the re-read part) above 0 | Both 0 on both runs: not a halt, but tell the reviewers. |
| `guard_charge_usd`, `provider_estimated_cost_usd` | a small fraction of a cent each, NanoGPT's figure equal to the gate's or a hair below | What the call was charged in the pot, and NanoGPT's own figure for it. `provider_estimated_cost_usd` empty: the answer came without NanoGPT's figure and was charged the gate's sum (not a halt); tell the reviewers. |
| `completion_within_max_tokens` | `true` | NanoGPT billed more answer than the limit allowed. In real use a call could cost more than it set aside. Do not switch it on. |
| `reply_excerpt` | `OK` (or close) | Not a halt. A thinking model may spend its tokens on thinking and answer little. |
| `authority` | `active` | `halted`: read the line, then re-open with `activate` ("Re-open after a halt") once you know why. |

The day after the probe, compare `today_spend_usd` of that day (`status`, below) with the costs the NanoGPT account
lists for the same calls. They should agree to the cent. If NanoGPT shows more, tell the reviewers before Luna through
NanoGPT is switched on for users.

## Switch it on

When (the release guide's NanoGPT section): any day after the upload, the upload day included once SB13b passed;
never from an upload's SB3 to its switch. Do the steps in this order. Luna joins the debates through NanoGPT only at the
last step (6), and only after all of these: the step-8 probe has passed twice (each field shows its "Good" value),
**and** the Privacy Policy and the Terms on the live site name NanoGPT (the AI providers page lists it by itself, as soon
as the server's settings name its address), **and** what the Privacy Policy in force asks before a new recipient
receives anything is done: its section on changes says whether a notice by e-mail and in the product goes out first,
and how long people then have to object. Where it asks for one, an account outside the team is an account of anyone
other than the owner and the team. The owner's own test sign-ups do not count; a friend's or NETOPIA's tester's do.
When unsure, ask.

**Luna reads web pages before it debates.** Luna is also one of the two AIs that re-read a debate's best web pages
(with DeepSeek; GLM reads when Luna cannot). It is taken from the server's list of model addresses, not from the
line-up, so it starts reading pages, with the question and the path's answer, as soon as this gate answers its calls:
from step 3 (the key) on, not from step 6. So everything the paragraph above asks for (the live texts naming
NanoGPT, and the notice and its time to object where the Privacy Policy in force asks for them) is done before step 3,
and step 3 runs while no debate is running: if a probe fails, stop the gate ("Emergency off") before any debate starts.
Until the gate answers, GLM reads in Luna's place: a call that reaches a gate with no key is refused before anything is
set aside, and the gate does not halt.

**1. The notice, when it is owed.** When the Privacy Policy in force asks for a notice before a new recipient receives
anything, and any account outside the team exists, the notice goes out first, and every step below waits until its time
to object has passed. Otherwise go on to step 2.

**2. The gate running, start at boot, and the two watchers.** This needs no key. First set `R`, as install step 1
does, but from the newest upload's names file (fill in `rNN`, that upload's number). Type both blocks in one root shell,
in order: the second block reads `R`. The second command must print `R ok`.

```sh
. /root/preview-archive/rNN-names.sh; R=$CAPI/dialectical-engine
test -f "$R/deploy/preview-gate/v3/systemd/debateai-preview.target.d/50-nanogpt-gate.conf" && echo 'R ok'
```

The gate itself first: after a reboot since the install nothing started it. Each watcher run by hand should print
`"status": "ok"`.

```sh
systemctl start debateai-preview-nanogpt-budget; systemctl is-active debateai-preview-nanogpt-budget
( set -eu; test -f "$R/deploy/preview-gate/v3/systemd/debateai-preview.target.d/50-nanogpt-gate.conf"
install -d -o root -g root -m 0755 /etc/systemd/system/debateai-preview.target.d
install -o root -g root -m 0644 $R/deploy/preview-gate/v3/systemd/debateai-preview.target.d/50-nanogpt-gate.conf /etc/systemd/system/debateai-preview.target.d/
systemctl daemon-reload )
systemctl show -p Wants debateai-preview.target | grep -c debateai-preview-nanogpt-budget
systemctl start debateai-preview-nanogpt-halt-watch.timer debateai-preview-nanogpt-addresses.timer
systemctl start debateai-preview-nanogpt-halt-watch.service; journalctl -u debateai-preview-nanogpt-halt-watch -n 2 -o cat
systemctl start debateai-preview-nanogpt-addresses.service; journalctl -u debateai-preview-nanogpt-addresses -n 2 -o cat
```

What to expect: `active`; then `1`, which says the boot drop-in is in place (the site's target now starts this gate
and its two watchers at boot); then the two watchers' `"status": "ok"`. A `0` there, or a line `R: unbound variable`:
the drop-in is not in place. Set `R` with the first block, then run the second block again.

**3. The credit, the key and the probe, at a quiet hour, in one sitting.** First `status` (Daily operations): if
`window_open` is `false` (more than 31 days since the upload's `activate`), run this gate's `stop` ("Emergency off",
level 1), then its `activate` ("Re-open after a halt", step 8). Then install step 0 in the NanoGPT account, if it is not
done yet. Then, before the key: the key goes in only when the current release's `apps/api/src/provider-discovery.ts`
contains `probeModelIds`, that is, when this line, with the newest upload's names file, prints 1 or more (after a way
back, put `$OCAPI` in place of `$CAPI`). A 0, or an error, means a release from before the rule that an ask checks only
its line-up's models, which would send Luna a paid check at every ask once the key is in: keep the key out, and stop
here.

```sh
. /root/preview-archive/rNN-names.sh; grep -c probeModelIds "$CAPI/dialectical-engine/apps/api/src/provider-discovery.ts"
```

Then install step 4 (the key), and right after it install step 8 (the probe, twice). Every field must show its "Good"
value. The day after, compare the probe day's spend with the NanoGPT account (the end of step 8).

**4. The runner.** It reads each gate's number of calls at once only at its start, and runs a gate it could not read
one call at a time (`GATE_CAPACITY_UNREAD`). If the gate was not running when the current release's runner last
started (after a reboot, for example), its journal shows that line for this gate:

```sh
U='debateai-preview-runner@<the current release label>'; journalctl -o cat --no-pager _SYSTEMD_INVOCATION_ID="$(systemctl show -p InvocationID --value "$U")" | grep GATE_CAPACITY_UNREAD | grep -c nanogpt
```

A count above 0: restart that runner when no debate is running (`systemctl restart "$U"`), before the line-up
activation (step 6).

**5. The app's two settings (they come with the upload).** The release guide's NanoGPT section
(`deploy/preview-release/v1/README.md`) adds them to the new release's files:
- the API's and the runner's preview configuration carries `nanogpt_budget_socket` with the value
  `/run/debateai-v3-preview/nanogpt-budget-v1.sock`;
- their list of model addresses (`PROVIDER_DISCOVERY_TARGETS_JSON`) carries Luna's NanoGPT row
  (`preview:gpt-6-luna-nanogpt`).

**6. The line-up, by a settings activation** (no upload, no restart): a new line-up file with `openai/gpt-6-luna`
added to `free_model_ids` and `premium_model_ids` (the owner's choice). This is the only Luna a line-up may seat: the
app has no row for Amazon's (`us.openai.gpt-6-luna`; the refusal is `PREVIEW_LINE_UP_POLICY_INVALID:<list>:unreviewed`),
so never add that one. Then the plan, the publish, the check, the
owner's fresh yes and the activation (`deploy/preview-release/v1/README.md`, "The line-up, the thinking levels and the
answer seats", part "A model that is not switched on at its gate yet": step 1 there is this gate's work above, step 2
is the activation). The activation refuses while this gate does not switch Luna on, and while any gate runs other gate
code than the release's. Luna's thinking menu is `high`, `medium`, `low`, `none`. With the step before Start on, the
settings check (the release guide's SV3) also weighs one widest debate against this gate's daily pot: a pot too small
for it fails the check with `GATE_POT_BELOW_ONE_DEBATE:nanogpt:...`, and a gate that does not answer the pot question
gives `GATE_POT_UNANSWERED:nanogpt`.

To take Luna out again: first an activation with a line-up without it, then (once the debates on the older version
have finished) a GO without it.

## Daily operations

**How much did we spend today? Is the gate open?** This only reads. Look at `today_spend_usd`, `remaining_today_usd`,
`today_unbilled_releases`, `today_booked_max`, `cooling`, `state`, `reason`, `halts` and `window_open`, and at the
counts that halt only when they pile up: `vendor_cost_unreported_streak` and `today_vendor_cost_unreported` (answers
without NanoGPT's figure; five in a row halt), `today_refused_or_lost` (refused requests and lost calls today; the
third halts) and `undelivered_streak` and `today_undelivered` (answers the app did not take; five in a row halt).

```sh
/usr/bin/python3 -I /opt/debateai-v3-preview/operator/nanogpt-budget-v1/preview_budget_authority.py status --private /var/lib/debateai-v3-preview/provider-nanogpt-authority-v1
```

**Re-open after a halt (or after the 31 days).**
1. Read `reason` and `halts` in `status` first.
2. If the reason is `provider_no_credit`, the credit ran out: do "Add credit" below first, or the gate halts again on
   the next call.
3. If the reason is `provider_key_refused`, NanoGPT refused the key (401 or 403): do "A new key" below first.
4. If a call was uncertain (`uncertain_charge`, `interrupted_call_uncertain`), look at the costs the NanoGPT account
   lists at that time before re-opening. Its full set-aside amount stays counted in that day's pot. If the reason is
   `provider_error_or_model_identity`, the entry's `http_status` and `reply_model` in that day's record say which: an
   error answer, or another model name. For an answer the gate could not price, the entry's
   `accounting.invalid_reason` names the check and `accounting.reply_shape` outlines the answer (field names and kinds
   only). `cost_above_list_price` means NanoGPT charged more than the prices in the code: the code's prices need a
   reviewed change before the gate is opened again.
5. If the reason is `vendor_cost_unreported`, five answers in a row came without NanoGPT's own figure. Compare the
   costs the NanoGPT account lists for them with what the gate charged (the entries marked `vendor_cost_unreported`).
   If NanoGPT charged more, the code's prices need a reviewed change first.
6. If the reason is `refused_or_lost_calls_limit`, three calls today were refused without a bill or lost by the gate
   at a restart, each charged its full set-aside amount. Their entries say which: reason `vendor_refused_request`, with
   `http_status` and `vendor_error` (what NanoGPT said was wrong with the request), or
   `interrupted_before_reconciliation` (a restart found the call out). Find out why NanoGPT refuses before re-opening:
   the same request will be refused again.
7. If the reason is `ipc_or_delivery_failure`, five answers in a row could not be handed to the app (each is charged
   and recorded): check that the API and the runner run, then re-open.
8. Then run this (owner's yes). No restart is needed.

```sh
/usr/bin/python3 -I /opt/debateai-v3-preview/operator/nanogpt-budget-v1/preview_budget_authority.py activate --private /var/lib/debateai-v3-preview/provider-nanogpt-authority-v1 --go /etc/debateai-v3-preview/provider-nanogpt-go-v1.json
```

**From the Team page.** On a gate whose GO names the API in `reopen_peer_uids`, the Owner may re-open these four
halts from the Gates tab instead, with a passkey touch: `provider_unreachable`, `provider_no_credit` (after "Add
credit"), `operator_stop` and `refused_or_lost_calls_limit`. Do the checks above first, as for `activate`. The page
offers its button only when the gate allows it (README.md, "Re-open from the Team page: installing this change": at
most three times a Bucharest day, never when a halt of another kind came after the last `activate` or website
re-open, never after the 31 days, never while the GO on disk is not the one last activated). For every other halt the
page shows the reason and the command above. `status` shows the website's re-opens as `today_web_reopens` and
`reopens`.

**Add credit.** When the halt e-mail says `provider_no_credit`, or the balance is low:
1. In the NanoGPT account, add credit.
2. If the gate halted, re-open it ("Re-open after a halt", step 8, or the Team page where its GO allows it). Nothing
   else changes: the key stays.

**The halt watcher.** Every minute it asks this gate for `status` (read-only). Once per halt it queues one e-mail to the
owner with the reason code and this gate's own re-open command; for `provider_no_credit` and `provider_key_refused` the
e-mail says what to do first. It also e-mails once a day about many unbilled refusals (the threshold is
`--unbilled-alert-at 100` in `debateai-preview-nanogpt-halt-watch.service`), and once each time `today_booked_max` goes
up.

**Emergency off.** Level 1 is instant (no new paid call starts; re-open with `activate`). Level 2 stops the service (up
to about 22 minutes, while calls in flight finish). Level 1 can be undone from the Team page on a gate whose GO names
the API in `reopen_peer_uids`: a `stop` is one of the halts the page may re-open. Level 2 cannot be undone from the
page: only root starts the service again. So if the website itself may be in the wrong hands, use level 2.

```sh
/usr/bin/python3 -I /opt/debateai-v3-preview/operator/nanogpt-budget-v1/preview_budget_authority.py stop --private /var/lib/debateai-v3-preview/provider-nanogpt-authority-v1
```

```sh
systemctl stop debateai-preview-nanogpt-budget
```

**Change the daily budget or another limit.** Write the new GO by changing only that value in the current GO (as
README.md "Change the daily budget or another limit" shows, with its `cmp` check; re-running install step 5's `jq -n`
would also reset every value changed since the install), same `scope_id`, then `stop` and `activate`. If
`max_concurrent_calls` or `max_final_writer_calls` changed, also restart the service: calls refuse with
`SERVE_RESTART_REQUIRED` until you do.

**A new key (when NanoGPT refuses the key, or it may have leaked).**
1. In the NanoGPT account, create a new API key with "ZDR only" on (install step 0, item 2), and check its badge.
2. On the server, the owner types it at the hidden prompt. The gate reads the key file on every call, so no restart is
   needed.
3. Run the probe once (install step 8). `http_status` 200 says the new key works.
4. Only then delete the old key in the NanoGPT account.

```sh
/usr/bin/python3 -I /opt/debateai-v3-preview/operator/preview-key-v1/preview_key.py install nanogpt --replace
```

If the gate has already halted on a refused key (`provider_key_refused`): step 1, step 2, then "Re-open after a halt"
(the probe refuses while the gate is halted), then the probe of step 3.

## Addresses

The gate's allow-list is the drop-in `50-nanogpt-addresses.conf`: the IPv4 addresses `api.nano-gpt.com` had when it was
written. The gate checks before every start, and the address watcher every hour, that every address the host has today
is in the list.

**The address check e-mailed, or a start refused with `NANOGPT_ADDRESSES_CHANGED`.** `api.nano-gpt.com` now gives an
address that is not in the list, so Luna calls through NanoGPT fail as not sent (nothing is spent). Look at the journal
line, then add today's answer and restart:

```sh
journalctl -u debateai-preview-nanogpt-addresses -n 5 -o cat
/usr/bin/python3 -I /opt/debateai-v3-preview/operator/nanogpt-budget-v1/nanogpt_addresses.py update --dropin /etc/systemd/system/debateai-preview-nanogpt-budget.service.d/50-nanogpt-addresses.conf && systemctl restart debateai-preview-nanogpt-budget
```

`update` adds today's answer and never drops an address that is listed. To see whether the installed list still equals
today's answer (nothing printed means equal):

```sh
/usr/bin/python3 -I /opt/debateai-v3-preview/operator/nanogpt-budget-v1/nanogpt_addresses.py render | diff - /etc/systemd/system/debateai-preview-nanogpt-budget.service.d/50-nanogpt-addresses.conf
```

## What only the server can prove

The request and answer shapes were tried against NanoGPT from a developer machine (seven calls), but never through the
gate on the server. Only the server shows:

- `systemd-analyze verify` passes for the new units.
- `getent ahostsv4 api.nano-gpt.com` gives only addresses in the drop-in, and a real call goes through the fence over
  IPv4.
- The probe: that NanoGPT accepts the request and the key through the gate; the exact model name in the answer; the
  token counts and NanoGPT's own cost, the cache counts included (any field the gate does not know halts); and the
  charge against the costs the NanoGPT account lists the day after.
- That "ZDR only" lets Luna calls through: if no company that keeps nothing can take them, every call fails, and the
  probe shows how.
- The API (uid 994) can ask `/remaining` on the new socket; any other account is closed at once.
- The halt e-mail arrives once per halt, with this gate's own re-open command.
- While no line-up seats Luna through NanoGPT, no ask reaches this gate (`status` keeps `halts` as it was and
  `today_spend_usd` at 0 until the probe).
