#!/usr/bin/env python3
"""Root-owned private preview spending gate, v3: one provider, its reviewed model table, one pot
per Bucharest day. No retries.

The GO (schema v3, root-owned, bound by hash at activate) names one provider profile (`provider`)
and the reviewed models of that profile it switches on (`enabled_models`). The profile and its
model rows (prices, output bound, effort, JSON mode, sampling) live in the helper's code, so the GO's
helper_sha256 binds them: a price change is a reviewed code change, never a GO edit. A v2 GO (one
fixed model) is refused. A model the GO does not enable is refused before any reservation or key
read; each call reserves its own row's worst case ((request bytes + 2048) x input price + output
bound x output price, per million, at the profile's reservation prices for that moment, never
above the row's ceiling prices) and settles at the profile's prices for that row and moment (or
the provider's reported cost, the larger); its ledger entry records the model, its maker, the
reservation and settlement prices and the bound; and a reply naming any other model than that
entry's halts. No reviewed row may reserve more than its profile's per_call_cap_usd for a
full-size request (profile.max_request_bytes, at its ceiling prices), nor, for a final-writer request
(LG-B, callTier FINAL_WRITER, only under a GO that names max_final_writer_calls F), more than the
profile's final_writer_per_call_cap_usd for a full-size one (final_writer_max_request_bytes, reserved at
the row's final_writer_output_bound). activate refuses a GO whose in_flight_worst_case exceeds
daily_budget_usd: (max_concurrent_calls - F) x the largest enabled standard worst case + F x the
largest enabled final-writer worst case (F = 0 without the member: max_concurrent_calls x the
largest standard worst case, as before LG-B). The profile
API (the helper's DeepInfraProfile docstring lists it) is all the core calls, so a new provider
is one reviewed profile class.
Per-request prices, beside the token rule (plan 2026-10-30, task W1-1): a row that carries request_usd (Perplexity's
search) reserves, and is checked against its profile's per-call cap, at exactly that amount whatever the request's size
(reservation_for); its token prices and its profile's reservation and ceiling prices are all 0 (row_prices_ok), and
its profile's account() charges exactly that amount for a reply it fully understands. Everything else (the pot, the
call count, the slots, cool-offs, bookings, halts, /remaining) is the same for both kinds of row.

init creates fresh v3 state from a hash-bound GO; activate opens it on the reviewed Linux host
for open_days; serve is Root-operated Unix IPC and, with probe, the only reader of Root's
provider key; stop halts; status is read-only (and shows today's spend per model); probe (root
only) makes one tiny paid call to a reviewed model, enabled or not, through the same
reserve/settle/halt path, to measure it before the owner enables it. Before any phase, the helper's custody (root-owned,
writable by no one else) and, with a GO, its bound hash are checked; only then do those exact
bytes run.
Each call reserves its worst case under a short ledger lock, the lock is released for the one
fixed upstream HTTPS request, and the charge is then settled under the lock. Uncertainty,
missing usage, overrun, a provider error, another model or any failure after the
reservation halts every new call until Root re-activates (except the calls booked at their
reservation and the soft counts, both below; and after a halt where no money is in doubt, the
website's re-open, POST /reopen below, opens it too); calls already in flight finish and
settle. A halt is written before the ledger entry it explains, and serve start recovers every
call a crash interrupted (recover_interrupted: an answer it may have lost is counted, a call left
out is booked at its reservation, anything else halts). If a settlement or a halt cannot be written, the running server
reserves nothing more until it is restarted. A probe runs in its own process beside serve and
holds the probe lock while it runs: serve start refuses while it is held (PROBE_RUNNING), and a
probe entry left in flight once the lock is free (a probe that died or could not settle) halts
serve's next reservation (interrupted_probe).
The v2 and v1 state (other schemas, other folders) is never opened, and serve refuses the retired
socket names (v1's provider-budget.sock, v2's team-budget-v2.sock): v3 always serves on its own,
explicitly named socket.

IPC (one Unix socket, the same peer-uid allow-list for every path): POST /complete makes one
paid call; POST /remaining is read-only (shared lock, no file created or written, the key never
read) and answers what is left of today's pot and call count, the concurrency, the largest
enabled reservation and the enabled models, so the app can refuse a debate before it starts. It
reads the state at most once per REMAINING_MIN_SECONDS (answers in between reuse that read), so
peers asking in a loop cannot starve the exclusive lock that reservations and halts need.

The Owner's page (POST /state and POST /reopen; nothing is reserved on either, so no failure there halts or trips):
- POST /state, input exactly {"scope_id": s} (or that plus "details": true), for a peer the GO on disk allows (as /remaining), is read-only in the
  same way and read at most once per REMAINING_MIN_SECONDS (StateAnswers). It answers the state, its reason and times,
  window_open (as /remaining means it), today's counts, the newest halt events and website re-opens, the facts of the
  ledger entry the current halt names (halt_entry_facts: never an amount, a price or any reply text), root's re-open
  command, and whether this peer may re-open the gate now. No amount of money is in it.
- POST /reopen, input exactly {"scope_id": s, "halted_at": t, "reason": r}, re-opens a halted gate without root, only
  for a peer the GO on disk names in its optional reopen_peer_uids (a GO without it lets no one), only for a halt where
  no money is in doubt (REOPENABLE_REASONS: provider_unreachable, provider_no_credit, operator_stop,
  refused_or_lost_calls_limit), with no other kind of halt since the later of the last activate and the last website
  re-open, under the exact GO root last activated, inside the window root opened (it never moves it), at most
  WEB_REOPEN_DAY_LIMIT times a Bucharest day, on a server that still serves. reopen_refusal is the one judge, for both
  paths. A refusal reaches the caller as its own REOPEN_* code (REOPEN_REFUSALS); any other failure there is the opaque
  STOPPED. A re-open does to the state what activate does (reopen_gate), counts itself in web_reopens and reopens
  (which activate leaves as they are; status shows today_web_reopens and reopens) and writes one journal line. So a
  level 1 emergency stop (operator_stop) can be undone from the page on a gate whose GO allows it; a stopped service
  cannot.

Stopping and restarting serve: SIGTERM (systemctl stop) closes the socket at once, reserves
nothing more, lets the calls already in flight finish and settle (a reply that cannot be written
within DRAIN_REPLY_SECONDS counts as an answer not handed over, below), removes the socket file and exits 0.
If serve dies without
that (SIGKILL, a crash), the next serve start removes the left-over socket file only when it is
provably stale: a socket owned by root, in a root-owned folder no one else can write, that no
process is listening on (a connect is refused). Anything else at that path refuses serve start.

Provably unsent calls (by design): if the TCP connect or the TLS handshake fails before any request
byte is written, nothing billable reached the provider. That call's hold is released and only it
fails (PROVIDER_NOT_REACHED; it leaves no entry: no byte reached the vendor, so there is nothing it
could bill); the gate does not halt. UNSENT_HALT_STREAK such failures (and not-busy unbilled
errors, below) with no settled reply in between (kept in the control file, so a restart does not
reset them) halt with provider_unreachable. Only a settled reply or an activation resets the streak.
Calls in flight together count once (spec 2026-10-12 parallel calls section 3.4, owner ruling O8): when
the streak grows, the control file keeps that moment ('unsent_counted_at'); a later such failure
grows it again only if its call was not reserved before that moment (a call reserved earlier was
in flight with the counted one), so one network blip under many parallel calls counts once. A
settled reply also deletes 'unsent_counted_at'. Calls reserved one after another count one each.

Booked at the reservation (owner ruling 2026-10-12, "Book max cost, keep going"): when the vendor
connection fails or times out AFTER the request may have been sent (the transport raised an OSError,
e.g. the CALL_DEADLINE_SECONDS timeout, a reset or a TLS error, or an http.client.HTTPException, e.g.
the vendor closed the connection mid-reply), no reply was read, so the charge is unknown; but the
call's own reservation already prices its request bytes (+ 2048) and its row's whole output bound at
the reserve prices, so it bounds what the vendor can bill. The gate then books exactly that amount as
the call's charge: the entry becomes 'settled_reserved_max' (held_usd = reserved_usd, reason
'transport_failure', the error class and the elapsed time), the gate stays active, the day's spend,
pot and call count include it like any settled call, the caller sees PROVIDER_CHARGE_BOOKED_MAX, and
the journal line carries alert 'charge_booked_at_reservation'. status counts the day's bookings
(today_booked_max, today_booked_max_usd) and the halt watcher emails the owner once per new booking.
A booking neither grows nor resets the unsent streak and never cools or uncools a model (a cool-off
trial that is booked proves nothing: the next call may be the trial).
A vendor's server error (owner ruling 2026-10-15, after two GLM answers of HTTP 500 with no usage and no
model each halted the gate): a reply the profile's optional bookable_server_error accepts (DeepInfra:
HTTP 500 to 599 with none of the billing keys anywhere in the raw reply) is booked the same way, with
reason 'vendor_server_error', its HTTP status and the vendor facts an unbilled release keeps (Retry-After,
rate-limit header names, the short redacted error). The same reservation bounds whatever was billed.
A profile without that hook (Anthropic) books its server errors only as below.
An unreported charge (owner answer M3, 2026-10-15; rulings R1-R3, 2026-10-16): a paid reply whose usage or cost is
unreported (assess_reply's usage_or_cost_unreported) that the profile's optional bookable_unreported accepts, judged
on the RAW reply with its accounting and the call's reservation, is booked the same way, with reason
'charge_unreported', its HTTP status and its accounting (DeepInfra: a 2xx or 5xx whose counts cannot be priced, when no
cost it reports anywhere and none of the counts it does report price above the reservation; Anthropic: a message,
status 200, without usage or with unreadable input/output counts whose usage names no premium speed, tier, region,
server tool or cache write, and a 5xx that is no message and carries no billing key, content, model, token count,
speed, tier or region, its 504 timeout_error among them). Only a reply that names no model or this call's own model is
booked. M3 books a reply that carries NO usable bill, never one that carries evidence of a bigger one (fix round 1,
2026-10-16): a count written as a float or as numeric text, or a cost that is an object or a list, halts. A hook that
fails halts (accounting_failure).
A refused request without a bill: a 4xx reply that helper.refused_without_bill finds naming no billing key at any depth
(every 4xx but 401, 402, 403, 407 and 429) and that names no model or this call's own model is booked the same way,
with reason 'vendor_refused_request', its HTTP status and the vendor facts. The reservation bounds whatever it billed.
Everything else still halts exactly as before: any other failure while sending or
reading (a reply too large, a fault in the transport itself), a hook that fails on a reply, a 401, 402, 403, 407 or 429
without accountable usage (a key or billing problem root must see) and any 4xx that names a bill, a reply whose own
reported cost is above its reservation, any
usage member, speed, service tier, region, server tool, cache count or content block the profile cannot price, a
charge above the reservation (charge_overrun), a reply naming another model (with or without usable counts), a non-200
reply with accountable usage, a key, identity or configuration problem, a hold that cannot be released, and a
settlement or a halt that cannot be written.

The soft counts: three things the gate counts and carries on from, halting only when they pile up. Each lives in the
control file (a file written before a count existed reads it as 0), activate sets each streak and the day's count of
refused or lost calls back to 0, and status shows them.
- Refused or lost calls (REFUSED_OR_LOST_DAY_LIMIT): each booking of a refused request (above; the same request refused
  again that day is booked again and counted once: refused_before), and each serve start
  that found calls the gate's process lost with their call out (pending entries in flight: booked at their reservation,
  reason 'interrupted_before_reconciliation'; one start counts once however many it found), adds one to the Bucharest
  day's count ('refused_or_lost'); the third in a day halts (refused_or_lost_calls_limit). status: today_refused_or_lost.
- Answers not handed over (UNDELIVERED_HALT_STREAK): an answer that was priced and recorded but could not be written to
  its caller (record_undelivered), and a settled or booked entry left in flight at serve start, add one to the streak
  ('undelivered_streak') and to the day's count ('undelivered'), with a journal line naming the entry; five in a row
  with no delivered answer in between halt (ipc_or_delivery_failure). If even that count cannot be written, the handler
  halts as before. A delivered answer resets the streak (written only when this server may have left it above 0).
  status: undelivered_streak, today_undelivered (the halt watcher reads the latter).
- Replies priced from their counts alone (VENDOR_COST_UNREPORTED_HALT_STREAK): a settled reply whose accounting carries
  vendor_cost_unreported (a NanoGPT reply with every count and no cost of its own, charged at the list prices) grows
  'vendor_cost_unreported_streak'; a settled reply without the mark ends it; five in a row halt (vendor_cost_unreported).
  status: vendor_cost_unreported_streak, today_vendor_cost_unreported.
Answers kept for a later send of the same bytes (KeptAnswers): under a GO that sets keep_untaken_answers, an answer that
was settled normally (a 200 reply with its real charge on the record) for a request that carried "keepUntaken": true (the
app marks only a debate's calls so) and that could not be written to its caller is kept in this process's memory, in
plain text, for at most KEPT_ANSWER_SECONDS by the steady clock from the moment it was kept. It still counts as an answer
not handed over, exactly as above. A later /complete whose scope, SHA-256 of the exact body and model are the same is
answered with it (take_kept), before any slot, reservation, key read or vendor contact, at most once, and only while the
gate is active in its window under the activated GO: nothing is reserved, sent or added to the ledger, the pot or the
day's call count, because the first call's settlement already holds the one charge. A take whose own hand-over fails puts
the answer back with its first time. Nothing of a kept answer is ever written to disk, logged or shown: the journal and
status carry its entry id, its size and the day's counts (today_kept, today_kept_taken, today_kept_expired,
today_kept_dropped). At most KEPT_ANSWERS_MAX answers and KEPT_ANSWER_BYTES_MAX bytes are kept; past either the oldest
goes, an answer larger than the bound is not kept, and no call is ever refused because of them. A restart keeps none.
/remaining tells a request that asks ("keeps_untaken": true) whether this gate keeps answers, so the app sends the member
only to a gate that takes it.

Calls held back near the halt (held_back): no call of a caller can be the failure that halts the gate for never reaching its
vendor. The unsent streak counts failures one after another; failures of calls that were out together count once
(grow_unsent_streak). So calls out together add one at most, and:
- up to two below the last count before the halt (a streak of 0, 1 or 2) nothing is held back, and a gate has all its places;
- one below it (3) one call at a time may go: a call that was already out when the last failure was counted can add nothing
  and does not count here;
- at it (4) none goes. The gate then asks its vendor itself, with one trial call, CHECK_GAPS_SECONDS after that failure:
  answered, the streak is 0 again and calls go; never reached, that is the fifth failure one after another and the gate
  halts. Only this call of its own can bring the streak from 4 to 5: grow_unsent_streak never lets another do it. Sent,
  but busy or with no clear answer: the vendor was reached, so the streak is 0 too. Only a call that a stopping process or a
  full day's money kept from ending leaves the hold, and the next gap follows.
A vendor that takes calls and never answers halts no gate, by this road or another: such a call is in no streak and not in
the day's refused or lost calls. Each is booked at its full reservation (settled_reserved_max), the halt watcher sends a
notice as today_booked_max rises, and what ends it is the day: its pot, or its number of calls.
The same small call clears a count of one to three (clearable): otherwise a gate that nobody calls keeps it for days after its
vendor is back, and the site, which goes by the count, waits. CLEAR_GAPS_SECONDS after the last failure and after each such
call, only while no call of a caller is out. In 24 hours of one count that is 289 calls at most. A normal answer sets the
count to 0, as a caller's does. Anything else leaves the count, and the time of its last failure, as they are: this call is
never a failure of the streak. Nor does it halt the gate by an answer the gate cannot take (a refused key, another model, a
bill it cannot price: settle_clearing): that is booked at its hold or at the charge it named, no further one is sent for this
count, and the next call of a caller says the same aloud. A caller's call at three does not wait for it.
A held call is refused before anything is reserved, as CONCURRENCY_LIMIT_REACHED, a code every release of the app reads as a
busy gate (an unknown code it would read as the debate's money used up); 'turned_away' says company_not_reached. A gate with
fewer places than this keeps its own limit. A kept answer is handed out as always: it asks the vendor nothing.

The gate's own trial call (Trials, run_trial): a gate halted because its vendor could not be reached re-opens by itself
once one small call of its own is answered.
- Which halts. Only provider_unreachable, and only when every failure of its streak was a provably unsent call (the
  control file's 'unreached' record, all_unreached): an answered error that bills nothing counts toward the same streak,
  and a halt with one of those in it is the vendor answering oddly. The halt then gets a 'trial' record, bound to it by its
  halted_at. A halt without one (written before the record existed, or by code that does not know it) gets no trial. Nor
  does a halt on a day whose WEB_REOPEN_DAY_LIMIT website re-opens are used up: that one waits for a person.
- When. TRIAL_GAPS_SECONDS after the halt and after each trial, the last gap repeating: 98 trials at most in 24 hours. A
  halt within TRIAL_FLAP_SECONDS of the gate's last self re-open goes on from the gap that one had reached.
- trial_refusal is the one judge, asked under the exclusive lock before the trial is reserved and again before the gate is
  opened: still halted by that same halt, no halt of any other kind (an operator's stop, money) since the later of the last
  activate and the last website re-open, the GO root activated, inside root's window, on a server that serves.
- What it sends: the profile's probe body for the enabled model with the smallest hold (trial_request), a fixed text of
  this code, through the ordinary reserve/send/settle path (execute_request, trial=True), with its own deadline
  (TRIAL_DEADLINE_SECONDS) and its hold bounded by the output it asks for. One at a time: the reservation and the next
  trial's time are written together, before anything is sent, so neither a second process nor a restart sends another.
- What it counts toward: only the money. Its entry is marked ('trial': True, id prefix TRIAL_ENTRY_PREFIX) and stays in the
  day's open file; its charge is in the pot, and today_trials and today_trials_usd show it. It is in no count of calls,
  bookings, unbilled releases, spend per model or calls in flight, and cools no model. While the gate is halted it grows no
  streak; the one sent at the last count before the halt is that count's next failure when it never arrives (above).
- What its answer does. A normal answer (HTTP 200, this model, a price) re-opens the gate in the same write that settles
  it: active, the unsent streak 0, one record in 'self_reopens', one journal line. Not reached, refused unbilled or charge
  unknown: the gate stays shut and the next trial comes. An answer that would halt an active gate (a bill the gate cannot
  price, a refused key, another model) becomes the gate's halt, so the owner hears of it and no trial follows.
- An older gate keeps these members as they are and reads none of them: the gate it finds halted stays halted, and the one
  it finds active is active.

What the gate says when it turns a call away (TURNED_AWAY): beside its code, a refusal of /complete made before anything was
reserved carries 'turned_away', one of a closed list; for the day's pot it says whether this call was too large for what is
left, whether calls on their way hold the room, or whether the pot is used up. serve counts them per day in memory
(TurnedAway), and beside that when the day's own limit began to refuse (limit_refusals). /state tells these, the trials and how
much of the day's limit ended calls used (ended_share) to a request that asks ("details": true); any other request gets the
answer it always got, as an app reads it by an exact list of members.

The IPC handler halts (ipc_or_delivery_failure) for a failure after a reservation only when nothing else recorded the
call's outcome: never for a provably unsent call, a booking, or a call whose own settlement already wrote its halt
(OutcomeRecorded). A probe's entry left in flight still halts (interrupted_probe; at serve start, as before).

Unbilled refusals (owner ruling 5, 2026-10-10; per model since 2026-10-12): anything after the connect
stays uncertain and halts as before, with one exception: a reply the profile's unbilled_refusal
proves unbilled (DeepInfra: a 429 with an error and no usage, choices or estimated_cost anywhere;
Anthropic: its well-formed error answers 400, 404, 413, 429, 500 and 529) has its hold released
and stays on the record: its entry is kept as 'released_unbilled' with held_usd "0" and its HTTP
status, reason and time. Those entries never count toward the pot or max_paid_posts_per_day, and
there is no daily ceiling any more (the day's count is in status as today_unbilled_releases).
The profile's busy_refusal then picks one of two paths (review 2026-10-12):
- Busy (DeepInfra's 429; Anthropic's 429 rate_limit_error and 529 overloaded_error): the caller sees
  PROVIDER_REFUSED_UNBILLED. Owner direction 2026-10-11: it proves the vendor is reachable and costs
  nothing, so it never halts the gate and neither grows nor resets the unsent streak. Busy-ness is
  handled per model instead: COOL_OFF_AFTER_REFUSALS such refusals for one model with no settled
  reply of that model in between start a cool-off for that model only. While it runs, a new call
  for that model is refused before any reservation and without contacting the vendor, with
  MODEL_COOLING and retry_after seconds. The window starts at COOL_OFF_FIRST_SECONDS; when it ends,
  ONE call for that model goes through (the trial; others are still refused while it is in flight).
  If the trial is refused busy again the window doubles, up to COOL_OFF_MAX_SECONDS; a call that was
  already in flight when the cool-off began and comes back refused restarts the current window (never
  ending it sooner) without doubling it. A settled reply for that model ends its cool-off and its
  count. Other models are never affected. The cool-off state lives in the control file ('cooling',
  one record per model), written with the same atomic writes.
- Not busy (Anthropic's 400, 404, 413 and 500): the caller sees PROVIDER_ERROR_UNBILLED. As before gate
  v4 it grows the unsent streak (so UNSENT_HALT_STREAK of them, or of them and connect failures, with
  no settled reply in between halt with provider_unreachable) and never cools the model.
What bounds the unbilled refusals if a vendor billed them after all (none is ever a gate halt by
itself): while a model is cooling, at most one call for it per window reaches the vendor (the trial),
plus the calls already in flight when the cool-off began; when no model is cooling, nothing limits
the rate but the concurrency: at most max_concurrent_calls calls are in flight at once, and two busy
refusals of one model start its cool-off. Over a day nothing else bounds their count, and every one
stays on that day's record. The halt watcher (deploy/preview-gate/v2/gate_watch.py) emails the owner once
per gate per Bucharest day when today_unbilled_releases reaches its threshold (default 100), so the
owner can check the vendor's billing page; nothing is halted for it.
A probe (root, one deliberate call) is never refused for a cool-off, but its outcome counts.

Refusal codes the caller sees (PUBLIC_REFUSALS): the three pot codes, PROVIDER_NOT_REACHED,
PROVIDER_REFUSED_UNBILLED and PROVIDER_ERROR_UNBILLED (nothing billed, hold released; only the second
says the model is busy), MODEL_COOLING (nothing reserved or sent), PROVIDER_CHARGE_BOOKED_MAX (sent,
then the connection failed, the vendor answered a server error without a bill, its charge went unreported, or the
vendor refused the request without a bill; booked at the reservation; the gate stays active unless that booking was
the day's REFUSED_OR_LOST_DAY_LIMIT-th refused or lost call),
AUTHORITY_HALTED: the gate was already halted (or halted at that moment on an interrupted probe)
when this call was checked, before anything was reserved, and (side-by-side spec §9) MODEL_NOT_ALLOWED and
RESERVATION_MISMATCH: refused before any reservation: this model or this price is not served by this GO (during
an upload an older release's debate may still ask for a row or a price the new GO no longer carries; the app
reads either as that model sitting out, never as money). Every other refusal, among them every
failure after a reservation, is the opaque PREVIEW_TEST_AUTHORITY_STOPPED.

The day's record: one open file per Bucharest day (team-ledger-<day>.json) and, on a day with many calls, closed
parts beside it (team-ledger-<day>.part-<number>.json). Every reservation and every settlement reads and rewrites the
open file under the lock, so the open file must stay small: once it holds CLOSE_AFTER_ENTRIES finished calls, the next
reservation moves them into the day's next part (close_part) and the open file keeps their sums (its 'closed' member:
the entries, the held amount, the counts, the spend per model, the hash of the newest part). A part is written once and
never again; each names the one before it by the hash of its exact bytes. A call still on its way, an uncertain one and
a refused request always stay in the open file, which is where recovery, a halt and the refused-or-lost count read them.
The pot, the day's call count and every figure of status add the open file's entries to the closed sums, so they read
the same as when the day was one file, and a call's id is refused as a duplicate wherever its entry lies (ClosedIds). A
day that never reaches CLOSE_AFTER_ENTRIES finished calls is one file, byte for byte as before the parts. The open
file of a day with parts carries its own schema (DAY_PARTS_SCHEMA), so gate code from before the parts refuses that day
outright (LEDGER_INVALID) and never reads the open file as the whole day. The open file is refused past
DAY_LEDGER_RESERVE_BYTES (DAY_LEDGER_FULL), which only calls on their way or in doubt can fill.

Team total: one GO's daily_budget_usd is at most the per-GO cap, and activate (root, in a shell, so outside every unit's
sandbox) also adds the daily_budget_usd of the other provider gates' GO files (GATE_PATHS) and refuses when the sum is over
the team total. Both figures live only in the root-owned settings file CAPS_PATH on the server, never in this public
repository, and there is no default: read_caps refuses without that file (ROOT_CAPS_REQUIRED, ROOT_CAPS_INVALID), so no GO
loads. A caller sees the opaque refusal; the codes are for the operator. A GO's author cannot move a cap by editing the GO.

Probe fence: a probe refuses (PROBE_FENCE_REQUIRED) unless it runs inside the fenced transient
unit the README gives (check_probe_fence), so a bare run never reads the key without the network
allow-list or while another gate's folder or GO is visible.

Day boundary (by design): a call is charged to the Bucharest day on which it was reserved, even
when it settles after midnight. So the real upstream charges made within one calendar day can
exceed daily_budget_usd by up to the GO's in_flight_worst_case ((max_concurrent_calls - F) x the
largest enabled standard reservation, at most per_call_cap_usd each, + F x the largest enabled
final-writer reservation, at most final_writer_per_call_cap_usd each; F = max_final_writer_calls, 0
without it): calls reserved just before midnight are paid just after it, while
the new day's pot is already open. A probe runs beside serve, so for its one call up to
max_concurrent_calls + 1 calls may be in flight; the pot itself is still checked under the lock.
"""
import argparse
import collections
import fcntl
import hashlib
import http.client
import json
import math
import os
import re
import signal
import socket
import stat
import struct
import sys
import threading
import time
import types
from datetime import datetime, timedelta, timezone
from decimal import ROUND_CEILING, ROUND_FLOOR, Decimal
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from socketserver import ThreadingMixIn
from zoneinfo import ZoneInfo

sys.dont_write_bytecode = True
GO_SCHEMA = 'preview-provider-budget-go-v3'
CONTROL_SCHEMA = 'preview-provider-budget-control-v3'
DAY_SCHEMA = 'preview-provider-budget-day-v3'
RESERVATION_OVERHEAD_BYTES = 2048  # Bytes the provider may add around the request (the app reserves the same).
# Outer bounds on what a profile may declare as its own per-call cap and request size: typing guards, not limits the site
# runs at (each profile's own per-call cap, in the helper, is the real one). A unit test pins every reviewed row under it.
MAX_PROFILE_CALL_CAP_USD = Decimal('1.00')
MAX_PROFILE_REQUEST_BYTES = 1024 * 1024
MAX_PRICE_USD_PER_M = Decimal('10.00')  # A price above this is a typo, not a preview model.
MAX_OUTPUT_BOUND = 1048576
MODEL_ID_PATTERN = re.compile(r'([A-Za-z0-9][A-Za-z0-9._-]{0,63}/)?[A-Za-z0-9][A-Za-z0-9._-]{0,127}')
MAX_REMAINING_IPC_BYTES = 4096
REMAINING_MIN_SECONDS = 1.0  # /remaining reads the state at most this often (see RemainingAnswers).
TEAM_DAY_ZONE = 'Europe/Bucharest'
CONTROL_NAME = 'team-control.json'
LOCK_NAME = 'team.lock'
SERVE_LOCK_NAME = 'team-serve.lock'
CONTROL_BYTES = 1024 * 1024
MAX_HALT_EVENTS = 2048  # About 0.6 MiB at most, so a halt always fits the control file.
DAY_LEDGER_BYTES = 16 * 1024 * 1024
DAY_LEDGER_RESERVE_BYTES = 15 * 1024 * 1024  # Headroom so in-flight settlements always fit.
LOCK_TIMEOUT_SECONDS = 10
SLOT_WAIT_SECONDS = 60
# From acceptance, slot wait + reservation lock + upstream call share this deadline; after it a
# settlement lock wait and a fallback halt lock wait (2 x 10 s) and the reply still fit inside the
# app's own 1,260 s call deadline (preview-test.ts: PREVIEW_GLM_DEADLINE_MS), so the gate, not the
# app, decides a slow call (owner ruling 2026-10-12: 20 minutes, was 600 s). REPLY_TIMEOUT_SECONDS is
# the caller's IPC timeout (PREVIEW_GLM_DEADLINE_MS + 30 s): how long writing the reply may take.
CALL_DEADLINE_SECONDS = 1200
REPLY_TIMEOUT_SECONDS = 1290
DRAIN_REPLY_SECONDS = 30  # Once stopping (or tripped), a reply must be taken this fast or the gate halts.
STOP_SIGNALS = (signal.SIGTERM, signal.SIGINT)
SERVE_POLL_SECONDS = 0.5  # How often the accept loop checks for a stop (bounds the stop's first step).
# LG-B: a final writer's 1 MiB body travels JSON-escaped inside the message (a quote becomes 4 bytes there), so the
# message may be up to 3 MiB.
MAX_IPC_BYTES = 3 * 1024 * 1024
IPC_READ_TIMEOUT_SECONDS = 10  # Each header or body read on the 0666 socket.
# Connections beyond this are closed unread, without a thread. At least twice the calls at once and 32 more: at an
# upload two releases' runners each send up to max_concurrent_calls (the second half waits for a slot), and the
# website's reads and token counts need the rest. One connection is one thread, and a thread has at most four files
# open at a time: its own socket and either the vendor's socket and the resolver's, or the folder, the lock and one
# state file while it reads or writes the record (a token count takes no call slot, so any connection may hold a
# vendor socket). Four times this figure and 32 for the process itself stay under the 1,024 open files a service has
# by default; a unit test holds both sums.
MAX_IPC_CONNECTIONS = 240
# Provably unsent calls (PROVIDER_NOT_REACHED) and not-busy unbilled errors (PROVIDER_ERROR_UNBILLED)
# with no settled reply in between before the gate halts (provider_unreachable). A vendor's busy
# unbilled refusal (PROVIDER_REFUSED_UNBILLED) neither grows nor resets this count (2026-10-12).
# Failures of calls that were in flight together count once (grow_unsent_streak; 2026-10-12 section 3.4).
UNSENT_HALT_STREAK = 5
# The gate's own trial call after a halt where every counted failure was a provably unsent call (Trials): the wait before
# each trial, in seconds, the last one repeating. In 24 hours that is 98 trials at most. A halt within TRIAL_FLAP_SECONDS of
# the last self re-open goes on from the gap that one had reached.
TRIAL_GAPS_SECONDS = (120, 240, 480, 900)
TRIAL_FLAP_SECONDS = 3600
# The same call while calls are held back at the last count before the halt (held_back): the wait after that failure, and
# after each such call that settled nothing (its process died, or the day's money had no room), the last one repeating.
CHECK_GAPS_SECONDS = (30, 60, 120, 240, 480, 900)
# The same call at a count of one to three (clearable): the wait after the last failure, and after each such call.
CLEAR_GAPS_SECONDS = (60, 120, 240, 300)
CLEARS_FROM = 1  # The lowest count the gate clears by itself; /state says it, so a reader knows that this gate does.
TRIAL_DEADLINE_SECONDS = 120  # One trial's whole time at the vendor.
TRIAL_OUTPUT_BOUND = 1024  # The most output a trial asks for (a profile's probe body never asks for more), and its hold.
TRIAL_LOOK_SECONDS = 10.0  # serve looks at the state for a trial that is due at most this often.
TRIAL_KEYS = frozenset({'halted_at', 'step', 'asked', 'next_at', 'last_at', 'last_result'})
TRIAL_RESULTS = ('answered', 'not_reached', 'refused', 'charge_unknown', 'odd_answer', 'no_room')
MAX_SELF_REOPEN_RECORDS = 64  # The control file keeps this many of the newest self re-opens ('self_reopens').
# Replies priced from their counts alone because they carried no cost of their own (accounting member
# vendor_cost_unreported): this many in a row, with no reply in between that carried its own cost, halt the gate
# (vendor_cost_unreported). One such reply is a vendor's slip; a run of them means its figures are gone.
VENDOR_COST_UNREPORTED_HALT_STREAK = 5
# Answers that were priced and recorded but could not be handed to the caller: this many in a row, with no delivered
# answer in between, halt the gate (ipc_or_delivery_failure). Kept in the control file, as the unsent streak is.
UNDELIVERED_HALT_STREAK = 5
# Calls booked at their reservation because the vendor refused the request without a bill (vendor_refused_request),
# and serve starts that found calls the gate's process lost: the third of them in one Bucharest day halts the gate
# (refused_or_lost_calls_limit). Each still counts its full reservation in the day's pot.
# The same request refused again on the same day counts once: a caller that asks again gets the same refusal, and one
# refused request should not use up the day's count by itself.
REFUSED_OR_LOST_DAY_LIMIT = 3
# Answers kept for a later send of the same bytes (KeptAnswers): how long one is kept by the steady clock, and how many
# answers and bytes (of the replies as they would have been handed over) one gate keeps at most. Past either bound the
# oldest goes; a single answer larger than the byte bound is not kept.
KEPT_ANSWER_SECONDS = 3600
KEPT_ANSWERS_MAX = 64
KEPT_ANSWER_BYTES_MAX = 64 * 1024 * 1024
# How long the serve loop's sweep waits for the state lock to count the answers whose hour ended (a count, never a halt).
KEPT_COUNT_LOCK_SECONDS = 1.0
REFUSED_REQUEST_REASON = 'vendor_refused_request'
LOST_CALL_REASON = 'interrupted_before_reconciliation'
# Per-model cool-off (owner direction 2026-10-11): this many unbilled refusals for one model with no
# settled reply of that model in between (one app call + its 60 s resend) cool that model off.
COOL_OFF_AFTER_REFUSALS = 2
COOL_OFF_FIRST_SECONDS = 60  # The first window; each refused trial doubles it ...
COOL_OFF_MAX_SECONDS = 600  # ... up to ten minutes.
# The longest stored window a control file may hold (any whole number 0..this). A stored window above
# today's COOL_OFF_MAX_SECONDS is clamped to it when read (cooling_clamped), never refused, so a later,
# lower maximum can never make the state unreadable (CONTROL_INVALID would block stop and status too).
COOLING_RECORD_MAX_SECONDS = 600
# A GO's max_concurrent_calls is 1 to this. What bounds it is this process: every call in flight is a thread that
# takes the one lock twice, and MAX_IPC_CONNECTIONS above must hold two runners' calls. The vendor's own limit and
# the pot (CONCURRENCY_EXCEEDS_BUDGET) bound each gate's figure below it. Gate v2 kept its own bound of 8 in its own
# installed bytes (its GO binds them by hash); this code refuses every v2 GO.
MAX_CONCURRENT_CALLS = 100
# A GO's max_paid_posts_per_day is 1 to this. A day this long is about 200 MiB of closed parts, which a starting
# process reads once for their ids in about a second; a call costs the same work as on the day's first calls.
MAX_PAID_POSTS_PER_DAY = 200000
# A GO's daily_budget_usd as text: two decimals, at most three digits before the point. The figures that bound it are
# the owner's, on the server only (read_caps).
GO_BUDGET_PATTERN = re.compile(r'(0|[1-9][0-9]{0,2})\.[0-9]{2}')
STOPPED = 'PREVIEW_TEST_AUTHORITY_STOPPED'
# Codes the caller may see. PROVIDER_NOT_REACHED, PROVIDER_REFUSED_UNBILLED and PROVIDER_ERROR_UNBILLED
# mean this call's hold is already released and nothing was billed (not reached; the vendor was busy;
# the vendor answered with another error that bills nothing, e.g. Anthropic's 400/404/413/500), so the
# app may treat them as a transient failure; only PROVIDER_REFUSED_UNBILLED says the model is busy. MODEL_COOLING (with retry_after seconds): this model is cooling off
# after unbilled refusals; nothing was reserved or sent. AUTHORITY_HALTED: the gate is halted, found
# by the state check before anything was reserved (never after a reservation: every failure there
# stays the opaque STOPPED).
# PROVIDER_CHARGE_BOOKED_MAX (owner ruling 2026-10-12; owner answer M3): this call was sent and its charge cannot be
# known (the connection failed or timed out, a server error without a bill, an unreported charge, or a refused request
# without a bill); its full reservation is booked as its charge; the gate stays active (a refused request counts toward
# the day's REFUSED_OR_LOST_DAY_LIMIT).
# MODEL_NOT_ALLOWED and RESERVATION_MISMATCH (side-by-side spec §9, both raised in validate_request): refused before
# any reservation: this model or this price is not served by this GO; nothing was reserved or sent.
PUBLIC_REFUSALS = frozenset({'TEAM_DAILY_BUDGET_REACHED', 'DAILY_CALL_LIMIT_REACHED', 'CONCURRENCY_LIMIT_REACHED',
                             'PROVIDER_NOT_REACHED', 'PROVIDER_REFUSED_UNBILLED', 'PROVIDER_ERROR_UNBILLED',
                             'MODEL_COOLING', 'AUTHORITY_HALTED', 'PROVIDER_CHARGE_BOOKED_MAX',
                             'MODEL_NOT_ALLOWED', 'RESERVATION_MISMATCH'})
# Why a call was turned away before anything was reserved, by the refusal's own code: a closed list, told beside the code
# ('turned_away'). The day's pot has three (pot_refusal_why). A refusal not named here says nothing more than its code.
TURNED_AWAY_BY_CODE = types.MappingProxyType({
    'AUTHORITY_HALTED': 'gate_shut',
    # Not halted, and still not serving: the window ran out, the GO on disk is not the activated one, a restart is due, or
    # this server is stopping.
    'AUTHORITY_STOPPED': 'gate_not_open', 'AUTHORITY_EXPIRED': 'gate_not_open', 'SERVE_RESTART_REQUIRED': 'gate_not_open',
    'ROOT_GO_REQUIRED': 'gate_not_open', 'ROOT_GO_INVALID': 'gate_not_open',
    'ROOT_CAPS_REQUIRED': 'gate_not_open', 'ROOT_CAPS_INVALID': 'gate_not_open',
    'DAILY_CALL_LIMIT_REACHED': 'day_calls_used', 'CONCURRENCY_LIMIT_REACHED': 'all_places_taken',
    'MODEL_COOLING': 'model_resting', 'MODEL_NOT_ALLOWED': 'not_served', 'RESERVATION_MISMATCH': 'not_served'})
POT_TURNED_AWAY = ('day_money_used', 'day_money_held', 'day_money_too_little')
# Which of these are the day's own limit, for /state's limit_refusals: which limit, and whether the call would have been refused
# with no call still running too (False: it may fit again once those end). A running call stays in the day's count of calls.
DAY_LIMIT_TURNED_AWAY = {'day_money_used': ('DAY_BUDGET', True), 'day_money_too_little': ('DAY_BUDGET', True),
                         'day_money_held': ('DAY_BUDGET', False), 'day_calls_used': ('DAY_CALLS', True)}
COMPANY_NOT_REACHED = 'company_not_reached'  # Held back near the halt (held_back): its code is CONCURRENCY_LIMIT_REACHED.
TURNED_AWAY = tuple(sorted({*TURNED_AWAY_BY_CODE.values(), *POT_TURNED_AWAY, COMPANY_NOT_REACHED}))
GO_REQUIRED = frozenset({'schema', 'allow_paid_calls', 'bridge_sha256', 'helper_sha256', 'provider', 'enabled_models',
                         'scope_id', 'target_host', 'allowed_peer_uids', 'daily_budget_usd', 'max_paid_posts_per_day',
                         'max_concurrent_calls', 'open_days'})
GO_OPTIONAL = frozenset({'predecessor_ledger_sha256', 'max_final_writer_calls', 'reopen_peer_uids', 'keep_untaken_answers'})
DAY_PATTERN = re.compile(r'[0-9]{4}-[0-9]{2}-[0-9]{2}')
SOCKET_PATTERN = re.compile(r'/run/debateai-v3-preview/[a-z0-9-]+\.sock')
# v1's and v2's names: a client still configured for an older gate must never reach this one.
RETIRED_SOCKET_NAMES = frozenset({'provider-budget.sock', 'team-budget-v2.sock'})
STALE_PROBE_SECONDS = 2
CALL_ENTRY_PREFIX = 'preview-test:'
PROBE_ENTRY_PREFIX = 'preview-probe:'
TRIAL_ENTRY_PREFIX = 'preview-trial:'  # The gate's own trial call: no IPC operationId can produce it.
PROBE_LOCK_NAME = 'team-probe.lock'  # Held by a running probe; serve start and reservations check it.
PROBE_EXCERPT_CHARS = 80
# released_unbilled: a refusal the profile proved unbilled; its hold is released (held_usd "0") but
# the entry stays on the day's record (status counts them as today_unbilled_releases; never a halt).
# settled_reserved_max (owner ruling 2026-10-12): sent, then the vendor connection failed or timed out;
# booked at exactly its reservation (held_usd == reserved_usd), counted like a settled call, never a halt
# (status counts them as today_booked_max).
BOOKED_MAX = 'settled_reserved_max'
ENTRY_STATES = ('pending', 'settled', 'uncertain', 'released_unbilled', BOOKED_MAX)
# The day's record in parts (module docstring, "The day's record"). A call's entry is closed into a part only in one of
# these states, when it is no longer in flight and was not booked as a refused request (refused_before reads those).
CLOSABLE_STATES = ('settled', 'released_unbilled', BOOKED_MAX)
CLOSE_AFTER_ENTRIES = 256  # This many closable entries in the open file are closed into the day's next part.
DAY_PARTS_SCHEMA = 'preview-provider-budget-day-v4'  # The open file of a day that has closed parts.
DAY_PART_SCHEMA = 'preview-provider-budget-day-part-v1'  # One closed part.
CLOSED_MEMBERS = frozenset({'parts', 'entries', 'held_usd', 'unbilled_releases', 'booked_max', 'booked_max_usd',
                            'vendor_cost_unreported', 'by_model', 'last_sha256'})
CLOSED_IDS_DAYS_KEPT = 3  # Days whose closed ids one process keeps per gate: today, and the days calls in flight began on.
HALT_ENTRY_PARTS_READ = 2  # /state looks for a halt's entry in the open file, then in this many of the day's newest parts.
# What the transport raises when the connection fails or times out after the request may have been
# sent (socket timeouts, resets, TLS errors, a closed or cut reply). Only these are booked at the
# reservation; anything else after the reservation stays uncertain and halts.
BOOKABLE_TRANSPORT_FAILURES = (OSError, http.client.HTTPException)
# What one GO may ask for a day, and the daily total over every provider gate's pot, are the owner's and live only in this
# file on the server (this repository is public): read_caps, no default here. It sits beside the GOs, and no unit hides it.
CAPS_PATH = '/etc/debateai-v3-preview/provider-budget-caps-v1.json'
CAPS_OWNER_UID = 0  # The offline tests' seam, with CAPS_PATH; main() never changes either.
CAPS_SCHEMA = 'preview-provider-budget-caps-v1'
CAPS_MEMBERS = frozenset({'schema', 'max_go_budget_usd', 'team_total_budget_usd'})
CAPS_BYTES = 4 * 1024
CAPS_USD_PATTERN = re.compile(r'(0|[1-9][0-9]{0,4})\.[0-9]{2}')
TEAM_GO_BYTES = 64 * 1024
# Every provider gate on the preview host, by GO provider: (private folder, GO file). Reviewed:
# activate sums the other gates' GOs from here, and the probe fence checks every other gate's
# folder and GO is hidden. The units hide each gate's paths from the others.
GATE_PATHS = {
    'deepinfra': ('/var/lib/debateai-v3-preview/provider-deepinfra-authority-v3',
                  '/etc/debateai-v3-preview/provider-deepinfra-go-v3.json'),
    'anthropic': ('/var/lib/debateai-v3-preview/provider-anthropic-authority-v1',
                  '/etc/debateai-v3-preview/provider-anthropic-go-v1.json'),
    # Plan 2026-10-30, task W1-1: web search (deploy/preview-gate/v3/README-perplexity.md).
    'perplexity': ('/var/lib/debateai-v3-preview/provider-perplexity-authority-v1',
                   '/etc/debateai-v3-preview/provider-perplexity-go-v1.json'),
    'google': ('/var/lib/debateai-v3-preview/provider-google-authority-v1',
               '/etc/debateai-v3-preview/provider-google-go-v1.json'),
    # Amazon Bedrock, for OpenAI's GPT-6 Luna (deploy/preview-gate/v3/README-bedrock.md).
    'bedrock': ('/var/lib/debateai-v3-preview/provider-bedrock-authority-v1',
                '/etc/debateai-v3-preview/provider-bedrock-go-v1.json'),
    # NanoGPT, a second road to OpenAI's GPT-6 Luna (deploy/preview-gate/v3/README-nanogpt.md).
    'nanogpt': ('/var/lib/debateai-v3-preview/provider-nanogpt-authority-v1',
                '/etc/debateai-v3-preview/provider-nanogpt-go-v1.json'),
    # OpenAI's own API, for its GPT-6 Luna (deploy/preview-gate/v3/README-openai.md).
    'openai': ('/var/lib/debateai-v3-preview/provider-openai-authority-v1',
               '/etc/debateai-v3-preview/provider-openai-go-v1.json'),
}
# The retired gates' state (v1, v2) and v2's GO: hidden from every probe too.
RETIRED_GATE_PATHS = ('/var/lib/debateai-v3-preview/provider-test-authority',
                      '/var/lib/debateai-v3-preview/provider-team-authority-v2',
                      '/etc/debateai-v3-preview/provider-team-go-v2.json')
# The halt a refused key leaves (a profile's key_refused): the key is wrong, deleted, lacks a permission or has expired.
KEY_REFUSED_HALT = 'provider_key_refused'
# The halt a prepaid vendor's "no credit left" leaves (a profile's no_credit): only the owner can fix it, by adding credit.
NO_CREDIT_HALT = 'provider_no_credit'
# A refused call halts the gate; a profile may name why, through these optional hooks (judged on the RAW reply), each
# with the halt name it gives. The first hook that says True names the halt.
NAMED_REFUSAL_HALTS = (('key_refused', KEY_REFUSED_HALT), ('no_credit', NO_CREDIT_HALT))
PROBE_UNIT_PREFIX = 'debateai-preview-probe-'  # + provider + '.service': the probe's transient unit.
# TEST-NET-1 (RFC 5737): reserved for documentation, never routed. Inside the fence an empty
# datagram to it is refused at once; outside it leaves the process, which proves there is no fence.
FENCE_TEST_ADDRESS = ('192.0.2.1', 9)
# The website's re-open of a halted gate (POST /reopen, reopen_refusal): only after these halts, where no money is in
# doubt, and at most WEB_REOPEN_DAY_LIMIT times a Bucharest day. Every other halt waits for root's activate.
REOPENABLE_REASONS = frozenset({'provider_unreachable', 'provider_no_credit', 'operator_stop', 'refused_or_lost_calls_limit'})
UNREACHABLE_ONLY = frozenset({'provider_unreachable'})  # The one halt the gate's own trial call may end (trial_refusal).
WEB_REOPEN_DAY_LIMIT = 3
MAX_WEB_REOPEN_RECORDS = 64  # The control file keeps this many of the newest website re-opens ('reopens').
# The codes /reopen hands to its caller as they are, so the page can say why; any other failure there is the opaque STOPPED.
REOPEN_REFUSALS = frozenset({'REOPEN_NOT_OFFERED', 'REOPEN_NOT_HALTED', 'REOPEN_HALT_CHANGED', 'REOPEN_REASON_NOT_ALLOWED',
                             'REOPEN_GO_CHANGED', 'REOPEN_WINDOW_ENDED', 'REOPEN_DAY_LIMIT_REACHED',
                             'REOPEN_SERVER_STOPPING'})
STATE_HALTS_SHOWN = 20  # /state shows this many of the newest halt events ...
STATE_REOPENS_SHOWN = 10  # ... and of the newest website re-opens.
# /state's counts, each as status names it. Counts only: never an amount.
STATE_COUNTS = ('today_posts', 'max_paid_posts_per_day', 'today_booked_max', 'today_unbilled_releases', 'today_uncertain',
                'today_refused_or_lost', 'today_undelivered', 'undelivered_streak', 'today_vendor_cost_unreported',
                'vendor_cost_unreported_streak', 'unsent_streak', 'in_flight')
# What /state tells of the ledger entry the current halt names: these seven facts only (halt_entry_facts).
HALT_ENTRY_FACTS = ('model', 'entry_state', 'entry_reason', 'http_status', 'invalid_reason', 'elapsed_seconds',
                    'reserved_at')
CHECK_NAME_PATTERN = re.compile(r'[a-z][a-z0-9_]{0,63}')  # A reason or a failed check's name, as the gate writes them.


def sha_bytes(raw):
    return hashlib.sha256(raw).hexdigest()


def sha(path):
    return sha_bytes(Path(path).read_bytes())


class SafetyError(Exception):
    """A refusal with a fixed code. The gate hands this class to the helper it runs, so both raise it."""


BRIDGE_PATH = Path(__file__).resolve()
HELPER_PATH = BRIDGE_PATH.parent / 'preview_budget_helper.py'
BRIDGE_SHA256 = sha(BRIDGE_PATH)
helper = HELPER_SHA256 = None  # Set by load_helper, which main() runs before any phase.
_emit_lock = threading.Lock()


def _custody_ok(info, kind, owner_uid):
    if not kind(info.st_mode) or info.st_uid != owner_uid or info.st_mode & (stat.S_IWGRP | stat.S_IWOTH):
        raise SafetyError('HELPER_CUSTODY_INVALID')


def read_helper_in_custody(owner_uid=0):
    """The helper's bytes, read once from a checked descriptor. The gate's directory, the gate file
    and the helper must be owned by root (owner_uid), writable by no one else, and not symlinks."""
    try:
        dir_fd = os.open(HELPER_PATH.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    except OSError:
        raise SafetyError('HELPER_CUSTODY_INVALID') from None
    try:
        _custody_ok(os.fstat(dir_fd), stat.S_ISDIR, owner_uid)
        _custody_ok(os.stat(BRIDGE_PATH.name, dir_fd=dir_fd, follow_symlinks=False), stat.S_ISREG, owner_uid)
        with os.fdopen(os.open(HELPER_PATH.name, os.O_RDONLY | os.O_NOFOLLOW, dir_fd=dir_fd), 'rb') as stream:
            _custody_ok(os.fstat(stream.fileno()), stat.S_ISREG, owner_uid)
            return stream.read()
    except OSError:
        raise SafetyError('HELPER_CUSTODY_INVALID') from None
    finally:
        os.close(dir_fd)


def load_helper(expected_sha256=None, *, skip_custody_for_tests=False):
    """Run the helper once per process, from exactly the bytes that were checked.

    Custody comes first (read_helper_in_custody); with a GO in play the bytes must then match its
    helper_sha256 before any of them runs. skip_custody_for_tests is the offline tests' seam (they
    run as the developer, not root); main() never passes it.
    """
    global helper, HELPER_SHA256
    if helper is None:
        source = HELPER_PATH.read_bytes() if skip_custody_for_tests else read_helper_in_custody()
        digest = sha_bytes(source)
        if expected_sha256 is not None and digest != expected_sha256:
            raise SafetyError('ROOT_GO_INVALID')
        module = types.ModuleType('preview_budget_helper')
        module.__file__ = str(HELPER_PATH)
        module.SafetyError = SafetyError
        exec(compile(source, str(HELPER_PATH), 'exec'), module.__dict__)
        helper, HELPER_SHA256 = module, digest
    elif expected_sha256 is not None and HELPER_SHA256 != expected_sha256:
        raise SafetyError('ROOT_GO_INVALID')
    return helper


def go_helper_sha256(path):
    """Only the helper hash a GO binds, read before any helper code runs; load_go validates the rest."""
    try:
        go = json.loads(Path(path).read_bytes())
    except (OSError, ValueError, TypeError):
        raise SafetyError('ROOT_GO_REQUIRED') from None
    value = go.get('helper_sha256') if isinstance(go, dict) else None
    if not isinstance(value, str) or not re.fullmatch(r'[0-9a-f]{64}', value):
        raise SafetyError('ROOT_GO_INVALID')
    return value


def emit(value):
    line = json.dumps(value, ensure_ascii=False, default=str) + '\n'
    with _emit_lock:
        sys.stdout.write(line)
        sys.stdout.flush()


def log_event(value):
    """Best effort: the ledger is the record, so a broken log stream never costs a settled reply.
    If the reply cannot be delivered either, the IPC handler counts it (record_undelivered)."""
    try:
        emit(value)
    except Exception:  # noqa: BLE001 - logging only
        pass


def iso(moment):
    return moment.astimezone(timezone.utc).isoformat()


def current(now):
    moment = now()
    if not isinstance(moment, datetime) or moment.tzinfo is None:
        raise SafetyError('CLOCK_INVALID')
    return moment


def bucharest_day(moment):
    if moment.tzinfo is None:
        raise SafetyError('CLOCK_INVALID')
    return moment.astimezone(ZoneInfo(TEAM_DAY_ZONE)).date().isoformat()


def _int_in(value, low, high):
    return type(value) is int and low <= value <= high


def request_priced(row):
    """Whether a row is priced per request (its request_usd), not per token (plan 2026-10-30, task W1-1)."""
    return getattr(row, 'request_usd', None) is not None


def reservation_for(request_bytes, row, prices):
    """One call's hold: (request bytes + 2048) x input price + output bound x output price, per
    million tokens, at the given (input, output) prices. The app computes the same figure in nano-USD.
    A per-request row (request_priced) holds exactly its request_usd, whatever the size and prices."""
    if request_priced(row):
        return row.request_usd
    input_price, output_price = prices
    return (Decimal(request_bytes + RESERVATION_OVERHEAD_BYTES) * input_price
            + Decimal(row.output_bound) * output_price) / Decimal(1000000)


def cache_write_of(profile, body):
    """Whether an accepted request asks its provider for a prompt-cache write: the profile's optional
    cache_write_requested(body) (a profile without it never caches). Only an exact True counts."""
    asks = getattr(profile, 'cache_write_requested', None)
    return asks is not None and asks(body) is True


# Length guidance LG-B (L26, L29): the two kinds of request the app declares. No callTier key is STANDARD: every request
# before LG-B, and the probe's.
CALL_TIERS = ('STANDARD', 'FINAL_WRITER')


def request_tier(input):
    """The tier an app request declares (callTier), STANDARD when it names none; anything else refuses."""
    if isinstance(input, dict) and 'callTier' in input:
        if input['callTier'] not in CALL_TIERS:
            raise SafetyError('PREVIEW_CALL_TIER_INVALID')
        return input['callTier']
    return 'STANDARD'


def final_writer_tier_of(profile):
    """(largest request bytes, per-call cap) of the profile's final-writer tier, or None when it has none."""
    size = getattr(profile, 'final_writer_max_request_bytes', None)
    cap = getattr(profile, 'final_writer_per_call_cap_usd', None)
    return None if size is None or cap is None else (size, cap)


def final_writer_slots(go):
    """How many final-writer calls the GO lets through at once: its max_final_writer_calls, 0 without it (no tier)."""
    return go.get('max_final_writer_calls', 0)


def tier_limits(profile, tier):
    """(largest request bytes, per-call cap) of one tier."""
    if tier == 'STANDARD':
        return profile.max_request_bytes, profile.per_call_cap_usd
    limits = final_writer_tier_of(profile)
    if tier != 'FINAL_WRITER' or limits is None:
        raise SafetyError('PREVIEW_CALL_TIER_INVALID')
    return limits


def tier_row(profile, row, tier):
    """The row as a request of this tier is checked and reserved: a final writer's carries the row's own maximum as its
    output bound."""
    if tier == 'STANDARD':
        return row
    bound = getattr(row, 'final_writer_output_bound', None)
    if tier != 'FINAL_WRITER' or final_writer_tier_of(profile) is None or bound is None:
        raise SafetyError('PREVIEW_CALL_TIER_INVALID')
    return row._replace(output_bound=bound)


def worst_case_reservation(profile, row, tier='STANDARD'):
    """A full-size request of the tier at the highest prices the row can ever reserve at (ceiling_prices): one figure for
    the per-call cap, the activate check and /remaining, whatever the date."""
    return reservation_for(tier_limits(profile, tier)[0], tier_row(profile, row, tier), profile.ceiling_prices(row))


def _price_ok(value):
    return type(value) is Decimal and value.is_finite() and Decimal(0) < value <= MAX_PRICE_USD_PER_M


def prices_ok(prices):
    return isinstance(prices, tuple) and len(prices) == 2 and all(_price_ok(price) for price in prices)


def row_prices_ok(row, prices):
    """Token prices a row may reserve at. A token row: prices_ok. A per-request row (plan 2026-10-30, task W1-1): its own
    token prices and these prices are exactly Decimal 0, and its request_usd is a finite Decimal above 0 and at most
    MAX_PROFILE_CALL_CAP_USD (the profile's own per-call cap is checked by row_reviewed)."""
    if not request_priced(row):
        return prices_ok(prices)
    zero = (Decimal(0), Decimal(0))
    price = row.request_usd
    return (isinstance(prices, tuple) and len(prices) == 2 and all(type(value) is Decimal for value in prices)
            and prices == zero and (row.input_usd_per_m, row.output_usd_per_m) == zero
            and all(type(value) is Decimal for value in (row.input_usd_per_m, row.output_usd_per_m))
            and type(price) is Decimal and price.is_finite() and Decimal(0) < price <= MAX_PROFILE_CALL_CAP_USD)


def sampling_reviewed(profile, sampling):
    """None, or a non-empty tuple of (name, number) pairs: each name one of the profile's
    sampling_keys, named once, each number a finite int or float (never a bool)."""
    if sampling is None:
        return True
    keys = getattr(profile, 'sampling_keys', ())
    return (type(sampling) is tuple and len(sampling) >= 1
            and all(type(pair) is tuple and len(pair) == 2 and pair[0] in keys and type(pair[1]) in (int, float)
                    and math.isfinite(pair[1]) for pair in sampling)
            and len({pair[0] for pair in sampling}) == len(sampling))


def efforts_reviewed(profile, efforts):
    """Spec 2026-10-12 section 4.5: a non-empty tuple of distinct words from the profile's effort_words
    (None there is no effort member at all). Membership is checked first, so an unhashable item is refused, not raised."""
    words = getattr(profile, 'effort_words', ())
    return (type(efforts) is tuple and 1 <= len(efforts) <= len(words)
            and all(word is None or type(word) is str for word in efforts)
            and all(word in words for word in efforts) and len(set(efforts)) == len(efforts))


def effort_word(value):
    """Spec 2026-10-12 section 4.5: a level as the records name it, 'default' for no effort member (None)."""
    return 'default' if value is None else value


def row_reviewed(profile, model, row):
    """A row the gate will price with: positive ceiling prices under MAX_PRICE_USD_PER_M, a sane
    bound, a reviewed thinking-level menu (efforts_reviewed), a well-formed sampling (if any), a valid path, and a
    full-size request that reserves no more than the profile's per-call cap."""
    return bool(isinstance(model, str) and MODEL_ID_PATTERN.fullmatch(model) and '..' not in model
                and getattr(row, 'model', None) == model and isinstance(row.maker, str) and 1 <= len(row.maker) <= 64
                and row_prices_ok(row, profile.ceiling_prices(row)) and helper.path_valid(profile.path_for(row))
                and _int_in(row.output_bound, 1, MAX_OUTPUT_BOUND)
                and efforts_reviewed(profile, getattr(row, 'efforts', None))
                and type(row.json_object) is bool and sampling_reviewed(profile, getattr(row, 'sampling', None))
                and worst_case_reservation(profile, row) <= profile.per_call_cap_usd
                and final_writer_row_reviewed(profile, row))


def final_writer_row_reviewed(profile, row):
    """LG-B: a row without its own maximum, or on a profile without the tier, has no final-writer tier (it is refused for
    one). Otherwise its maximum is between its standard bound and MAX_OUTPUT_BOUND, and a full-size final-writer request
    reserves no more than the tier's cap."""
    bound = getattr(row, 'final_writer_output_bound', None)
    limits = final_writer_tier_of(profile)
    if bound is None or limits is None:
        return True
    return (_int_in(bound, row.output_bound, MAX_OUTPUT_BOUND)
            and worst_case_reservation(profile, row, 'FINAL_WRITER') <= limits[1])


def final_writer_profile_reviewed(profile):
    """LG-B: a profile's final-writer tier, when it has one: a cap above 0 and at most MAX_PROFILE_CALL_CAP_USD, and a
    request size from its standard size up to MAX_PROFILE_REQUEST_BYTES."""
    limits = final_writer_tier_of(profile)
    if limits is None:
        return True
    size, cap = limits
    return (type(cap) is Decimal and Decimal(0) < cap <= MAX_PROFILE_CALL_CAP_USD
            and _int_in(size, profile.max_request_bytes, MAX_PROFILE_REQUEST_BYTES))


def profile_of(provider):
    """The reviewed profile a GO names, or None. Its cap and size must be in bounds and every row
    of it must pass review."""
    profile = helper.PROFILES.get(provider) if isinstance(provider, str) else None
    try:
        reviewed = bool(
            profile is not None and getattr(profile, 'name', None) == provider and profile.rows
            and type(profile.per_call_cap_usd) is Decimal and Decimal(0) < profile.per_call_cap_usd <= MAX_PROFILE_CALL_CAP_USD
            and _int_in(profile.max_request_bytes, 1024, MAX_PROFILE_REQUEST_BYTES)
            and final_writer_profile_reviewed(profile)
            and all(row_reviewed(profile, m, r) for m, r in profile.rows.items()))
    except Exception:  # noqa: BLE001 - a profile that cannot even be checked is not reviewed
        reviewed = False
    return profile if reviewed else None


def enabled_models_valid(models, profile):
    return bool(profile is not None and isinstance(models, list) and models
                and all(isinstance(model, str) and model in profile.rows for model in models)
                and len(set(models)) == len(models))


def largest_reservation(profile, models):
    return max(worst_case_reservation(profile, profile.rows[model]) for model in models)


def largest_final_writer_reservation(profile, models):
    """LG-B: the largest full-size final-writer hold among these models (0 when none has the tier)."""
    worst = [worst_case_reservation(profile, profile.rows[model], 'FINAL_WRITER') for model in models
             if final_writer_tier_of(profile) is not None
             and getattr(profile.rows[model], 'final_writer_output_bound', None) is not None]
    return max(worst) if worst else Decimal(0)


def in_flight_worst_case(profile, models, max_concurrent, final_writer_calls):
    """What every call slot may hold at once: up to final_writer_calls of them at the largest final-writer worst case,
    the rest at the largest standard one. With no final-writer calls (every GO before LG-B): max_concurrent x the
    largest standard worst case, exactly as before."""
    standard = largest_reservation(profile, models)
    final_writer = min(final_writer_calls, max_concurrent)
    if final_writer == 0:
        return max_concurrent * standard
    return ((max_concurrent - final_writer) * standard
            + final_writer * max(standard, largest_final_writer_reservation(profile, models)))


def final_writer_models_valid(profile, models):
    """LG-B (fix round 1): a GO may name max_final_writer_calls only when its profile has the final-writer tier and every
    model it enables has its own maximum (final_writer_output_bound); otherwise no final writer could ever be served."""
    return final_writer_tier_of(profile) is not None and all(
        getattr(profile.rows[model], 'final_writer_output_bound', None) is not None for model in models)


def read_caps():
    """(the most one GO may ask for a day, the team's daily total), read fresh from CAPS_PATH.

    The custody a GO of another gate gets (other_gate_budget): a regular file (not a symlink: O_NOFOLLOW; NONBLOCK: a FIFO
    cannot hang it) owned by root that group and others cannot write, no larger than CAPS_BYTES. It must hold exactly
    CAPS_MEMBERS: this schema and two amounts as strings with two decimals, the per-GO cap at least one cent and at most the
    total. Absent: ROOT_CAPS_REQUIRED. Anything else: ROOT_CAPS_INVALID. There is no default, so a server without the file
    loads no GO at all; stop, status and halt need no GO, so they still work."""
    try:
        fd = os.open(CAPS_PATH, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except FileNotFoundError:
        raise SafetyError('ROOT_CAPS_REQUIRED') from None
    except OSError:
        raise SafetyError('ROOT_CAPS_INVALID') from None
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_uid != CAPS_OWNER_UID or info.st_mode & (stat.S_IWGRP | stat.S_IWOTH):
            raise SafetyError('ROOT_CAPS_INVALID')
        with os.fdopen(os.dup(fd), 'rb') as stream:
            raw = stream.read(CAPS_BYTES + 1)
        caps = json.loads(raw) if len(raw) <= CAPS_BYTES else None
    except SafetyError:
        raise
    except (OSError, ValueError, TypeError, RecursionError):
        raise SafetyError('ROOT_CAPS_INVALID') from None
    finally:
        os.close(fd)
    if not (isinstance(caps, dict) and set(caps) == CAPS_MEMBERS and caps['schema'] == CAPS_SCHEMA
            and all(isinstance(caps[name], str) and CAPS_USD_PATTERN.fullmatch(caps[name])
                    for name in ('max_go_budget_usd', 'team_total_budget_usd'))):
        raise SafetyError('ROOT_CAPS_INVALID')
    max_go, total = Decimal(caps['max_go_budget_usd']), Decimal(caps['team_total_budget_usd'])
    if not Decimal('0.01') <= max_go <= total:
        raise SafetyError('ROOT_CAPS_INVALID')
    return max_go, total


def reopen_peer_uids_valid(go):
    """The GO's optional reopen_peer_uids: the peers that may re-open this gate after a halt (POST /reopen). Absent, no
    peer may (every GO written before the member existed). Present: a non-empty list of distinct whole numbers, each also
    in allowed_peer_uids (valid_go checks that list first)."""
    if 'reopen_peer_uids' not in go:
        return True
    uids = go['reopen_peer_uids']
    return (isinstance(uids, list) and len(uids) >= 1
            and all(type(uid) is int and uid in go['allowed_peer_uids'] for uid in uids)
            and len(set(uids)) == len(uids))


def valid_go(go):
    if not isinstance(go, dict) or not GO_REQUIRED <= set(go) or not set(go) <= GO_REQUIRED | GO_OPTIONAL:
        return False
    budget, uids = go['daily_budget_usd'], go['allowed_peer_uids']
    predecessor = go.get('predecessor_ledger_sha256', '0' * 64)
    profile = profile_of(go['provider'])
    return bool(
        go['schema'] == GO_SCHEMA and go['allow_paid_calls'] is True
        and go['bridge_sha256'] == BRIDGE_SHA256 and go['helper_sha256'] == HELPER_SHA256
        and enabled_models_valid(go['enabled_models'], profile)
        and isinstance(go['scope_id'], str) and re.fullmatch(r'[a-z0-9][a-z0-9-]{0,95}', go['scope_id'])
        and isinstance(go['target_host'], str) and re.fullmatch(r'[A-Za-z0-9.-]{1,128}', go['target_host'])
        and isinstance(uids, list) and uids and all(type(uid) is int and uid >= 0 for uid in uids)
        and reopen_peer_uids_valid(go)
        and isinstance(budget, str) and GO_BUDGET_PATTERN.fullmatch(budget)
        and Decimal('0.01') <= Decimal(budget) <= read_caps()[0]
        and _int_in(go['max_paid_posts_per_day'], 1, MAX_PAID_POSTS_PER_DAY) and _int_in(go['max_concurrent_calls'], 1, MAX_CONCURRENT_CALLS)
        and ('max_final_writer_calls' not in go or (_int_in(go['max_final_writer_calls'], 1, go['max_concurrent_calls'])
                                                    and final_writer_models_valid(profile, go['enabled_models'])))
        and _int_in(go['open_days'], 1, 31)
        # The switch for answers kept for a later send of the same bytes: a GO without it keeps none.
        and ('keep_untaken_answers' not in go or type(go['keep_untaken_answers']) is bool)
        and isinstance(predecessor, str) and re.fullmatch(r'[0-9a-f]{64}', predecessor))


def keeps_untaken_answers(go):
    """Whether this GO switches on answers kept for a later send of the same bytes (off unless set to true)."""
    return go.get('keep_untaken_answers') is True


def load_go(path):
    """Returns the validated GO and the hash of the exact bytes that were validated."""
    try:
        raw = Path(path).read_bytes()
        go = json.loads(raw)
    except (OSError, ValueError, TypeError):
        raise SafetyError('ROOT_GO_REQUIRED') from None
    if not valid_go(go):
        raise SafetyError('ROOT_GO_INVALID')
    return go, sha_bytes(raw)


def read_go(path):
    return load_go(path)[0]


def limits_of(go):
    limits = {name: go[name] for name in ('daily_budget_usd', 'max_paid_posts_per_day', 'max_concurrent_calls', 'open_days')}
    # LG-B: only a GO that names it carries it, so older states read exactly as before.
    if 'max_final_writer_calls' in go:
        limits['max_final_writer_calls'] = go['max_final_writer_calls']
    return limits


def day_ledger_name(day):
    if not isinstance(day, str) or not DAY_PATTERN.fullmatch(day):
        raise SafetyError('LEDGER_DAY_INVALID')
    return 'team-ledger-' + day + '.json'


def part_name(day, number):
    """The file of one closed part of a day's record: parts are numbered from 1."""
    return day_ledger_name(day)[:-len('.json')] + '.part-%05d.json' % number


NO_CLOSED_PARTS = types.MappingProxyType({
    'parts': 0, 'entries': 0, 'held_usd': '0', 'unbilled_releases': 0, 'booked_max': 0, 'booked_max_usd': '0',
    'vendor_cost_unreported': 0, 'by_model': types.MappingProxyType({}), 'last_sha256': None})


def closed_of(ledger):
    """What the day's open file carries of its closed parts (its 'closed' member): how many parts and entries, their
    held amount, their counts and their spend per model, and the hash of the newest part. A day without parts: zeros."""
    return ledger.get('closed') or NO_CLOSED_PARTS


def _count(value):
    return type(value) is int and value >= 0


def _amount_text(value):
    return isinstance(value, str) and helper.decimal_amount(value) is not None


def closed_valid(closed):
    """The shape of an open file's 'closed' member (absent on a day without parts)."""
    if closed is None:
        return True
    if not isinstance(closed, dict) or set(closed) != CLOSED_MEMBERS:
        return False
    by_model = closed['by_model']
    return bool(
        _count(closed['parts']) and closed['parts'] >= 1 and _count(closed['entries']) and closed['entries'] >= 1
        and all(_count(closed[name]) and closed[name] <= closed['entries']
                for name in ('unbilled_releases', 'booked_max', 'vendor_cost_unreported'))
        and _amount_text(closed['held_usd']) and _amount_text(closed['booked_max_usd'])
        and isinstance(by_model, dict) and all(
            isinstance(model, str) and isinstance(row, dict) and set(row) == {'spend_usd', 'posts'}
            and _amount_text(row['spend_usd']) and _count(row['posts']) for model, row in by_model.items())
        and isinstance(closed['last_sha256'], str) and re.fullmatch(r'[0-9a-f]{64}', closed['last_sha256']))


def closable(entry_id, entry, in_flight):
    """Whether a call's entry may leave the open file for a closed part: its outcome is final (CLOSABLE_STATES; never a
    pending or an uncertain one, which recovery and a halt still read), its id is no longer in flight, it was not
    booked as a refused request (refused_before looks for those in the open file), and it is no trial (a part's sums count
    calls, and a trial is in none of them; a day has at most about a hundred)."""
    return (entry['state'] in CLOSABLE_STATES and entry_id not in in_flight
            and entry.get('reason') != REFUSED_REQUEST_REASON and not trial_entry(entry))


def read_part(dir_fd, day, number):
    """(the closed part's document, the hash of its exact bytes). A part that is missing, too large, of another day or
    number, or not a part at all: LEDGER_PART_INVALID."""
    try:
        fd = helper.secure_open(dir_fd, part_name(day, number), os.O_RDONLY)
        with os.fdopen(fd, 'rb') as stream:
            raw = stream.read(DAY_LEDGER_BYTES + 1)
        part = json.loads(raw) if len(raw) <= DAY_LEDGER_BYTES else None
    except (SafetyError, OSError, ValueError, RecursionError):
        raise SafetyError('LEDGER_PART_INVALID') from None
    if not (isinstance(part, dict) and part.get('schema') == DAY_PART_SCHEMA and part.get('day') == day
            and part.get('part') == number and isinstance(part.get('entries'), dict) and part['entries']):
        raise SafetyError('LEDGER_PART_INVALID')
    return part, sha_bytes(raw)


class ClosedIds:
    """In this process: the ids of the calls in each day's closed parts, so a call's id is refused as a duplicate
    (DUPLICATE_OPERATION) wherever its entry now lies, without reading the parts again for every call.

    The files are the record and this is only a copy of their ids: a process that has none for a day reads that day's
    parts once (of), checking each part against the hash the next one and the open file carry, and the count the open
    file carries. Later it reads only the parts closed since. A part the open file names is never written again, so
    reading one needs no lock. Kept for CLOSED_IDS_DAYS_KEPT days per gate folder.
    """

    def __init__(self):
        self._guard = threading.Lock()
        self._days = {}  # (gate folder, day) -> (parts, hash of the newest part, ids)
        self.reading_ahead = threading.Lock()  # One thread at a time reads a day's parts ahead (read_closed_ids_ahead).

    def known(self, private, day):
        with self._guard:
            return (str(private), day) in self._days

    def of(self, private, dir_fd, ledger):
        """The ids in the closed parts the given open file names, reading whatever parts this process has not read."""
        closed, key = closed_of(ledger), (str(private), ledger['day'])
        with self._guard:
            parts, newest, ids = self._days.get(key, (0, None, frozenset()))
        if parts > closed['parts'] or (parts == closed['parts'] and newest != closed['last_sha256']):
            parts, newest, ids = 0, None, frozenset()  # Not the record this copy was made from: read it all again.
        if parts < closed['parts']:
            ids = set(ids)
            for number in range(parts + 1, closed['parts'] + 1):
                part, part_sha = read_part(dir_fd, ledger['day'], number)
                if part.get('previous_sha256') != newest or not ids.isdisjoint(part['entries']):
                    raise SafetyError('LEDGER_PART_INVALID')
                ids.update(part['entries'])
                newest = part_sha
            if newest != closed['last_sha256'] or len(ids) != closed['entries']:
                raise SafetyError('LEDGER_PART_INVALID')
            self.keep(private, ledger['day'], closed['parts'], newest, ids)
        elif not self.known(private, ledger['day']):
            self.keep(private, ledger['day'], parts, newest, ids)
        return ids

    def keep(self, private, day, parts, newest, ids):
        with self._guard:
            self._days[(str(private), day)] = (parts, newest, frozenset(ids))
            mine = sorted(key for key in self._days if key[0] == str(private))
            for key in mine[:-CLOSED_IDS_DAYS_KEPT]:
                del self._days[key]


CLOSED_IDS = ClosedIds()


def read_closed_ids_ahead(private, now):
    """Before a reservation takes the lock: a process that has not yet read today's closed parts (a serve just started,
    a probe) reads them here, holding the lock only for the open file, so a long day's parts are never read while every
    other call waits. One thread reads; the calls that arrive meanwhile wait for it here, holding nothing, and then find
    the ids read. Nothing is read when this process already has today's ids. A failure here is left to the reservation
    itself, which reads under its lock whatever is still missing and refuses on a part it cannot trust."""
    try:
        day = bucharest_day(current(now))
        if CLOSED_IDS.known(private, day):
            return
        with CLOSED_IDS.reading_ahead:
            if CLOSED_IDS.known(private, day):
                return
            with TeamStore(private, shared=True) as store:
                ledger = store.ledger(day)
            dir_fd = helper.private_dir_fd(private)
            try:
                CLOSED_IDS.of(private, dir_fd, ledger)
            finally:
                os.close(dir_fd)
    except (SafetyError, OSError):
        pass


def close_part(store, control, ledger):
    """Under the lock, before a reservation: once the open file holds CLOSE_AFTER_ENTRIES closable entries, all of them
    move into the day's next closed part, and the open file keeps their sums (closed_of) beside the entries still
    open. True when a part was closed.

    The part is written first and the open file second. Until the open file names it, a part is not part of the
    record: dying between the two writes leaves every entry in the open file, and the next reservation writes that
    part again. A part the open file names is never written again. So every file the gate writes for a call stays
    about as small as on a day's first calls, however many calls the day has had.
    """
    in_flight = control['in_flight']
    closing = {entry_id: entry for entry_id, entry in ledger['entries'].items() if closable(entry_id, entry, in_flight)}
    if len(closing) < CLOSE_AFTER_ENTRIES:
        return False
    before, part = closed_of(ledger), {'entries': closing}
    data = helper.encode_json({'schema': DAY_PART_SCHEMA, 'day': ledger['day'], 'zone': TEAM_DAY_ZONE,
                               'part': before['parts'] + 1, 'previous_sha256': before['last_sha256'], 'entries': closing})
    if len(data) > DAY_LEDGER_BYTES:
        raise SafetyError('DAY_LEDGER_FULL')
    # The sums of the part alone (each function reads a document without closed parts as zeros), added to the day's.
    by_model = {model: (Decimal(row['spend_usd']), row['posts']) for model, row in before['by_model'].items()}
    for model, row in spend_by_model(part).items():
        spend, posts = by_model.get(model, (Decimal(0), 0))
        by_model[model] = (spend + Decimal(row['spend_usd']), posts + row['posts'])
    closed = {'parts': before['parts'] + 1, 'entries': before['entries'] + len(closing),
              'held_usd': format(Decimal(before['held_usd']) + day_spend(part), 'f'),
              'unbilled_releases': before['unbilled_releases'] + unbilled_releases(part),
              'booked_max': before['booked_max'] + booked_max(part)[0],
              'booked_max_usd': format(Decimal(before['booked_max_usd']) + booked_max(part)[1], 'f'),
              'vendor_cost_unreported': before['vendor_cost_unreported'] + sum(
                  1 for entry in closing.values() if vendor_cost_unreported(entry)),
              'by_model': {model: {'spend_usd': format(spend, 'f'), 'posts': posts}
                           for model, (spend, posts) in sorted(by_model.items())},
              'last_sha256': sha_bytes(data)}
    ids = CLOSED_IDS.of(store.private, store.dir_fd, ledger)  # Before anything is written: the parts so far are sound.
    helper.write_bytes(store.dir_fd, part_name(ledger['day'], closed['parts']), data)
    ledger.update(schema=DAY_PARTS_SCHEMA, closed=closed,
                  entries={entry_id: entry for entry_id, entry in ledger['entries'].items() if entry_id not in closing})
    store.save_ledger(ledger)
    CLOSED_IDS.keep(store.private, ledger['day'], closed['parts'], closed['last_sha256'], set(ids) | set(closing))
    return True


def trial_entry(entry):
    """Whether a ledger entry is the gate's own trial call (run_trial): in the day's money, in no count of calls."""
    return isinstance(entry, dict) and entry.get('trial') is True


def day_trials(ledger):
    """Today's trial calls that left an entry (one that never reached the vendor leaves none): (count, held amount)."""
    held = [helper.decimal_amount(entry['held_usd']) for entry in ledger['entries'].values() if trial_entry(entry)]
    return len(held), sum(held, Decimal(0))


def day_spend(ledger):
    """Held amounts of every entry reserved on this day: pending, settled, booked at the reservation and
    uncertain. A released_unbilled entry holds exactly 0 (its reservation stays recorded beside it); a
    settled_reserved_max entry holds exactly its reservation."""
    total = Decimal(closed_of(ledger)['held_usd'])
    for entry in ledger['entries'].values():
        held = helper.decimal_amount(entry.get('held_usd')) if isinstance(entry, dict) else None
        reserved = helper.decimal_amount(entry.get('reserved_usd')) if isinstance(entry, dict) else None
        if held is None or reserved is None or entry.get('state') not in ENTRY_STATES:
            raise SafetyError('LEDGER_ENTRY_INVALID')
        if entry['state'] == 'released_unbilled':
            if held != 0:
                raise SafetyError('LEDGER_ENTRY_INVALID')
        elif entry['state'] == BOOKED_MAX:
            if held != reserved:
                raise SafetyError('LEDGER_ENTRY_INVALID')
        elif entry['state'] != 'settled' and held < reserved:
            raise SafetyError('LEDGER_ENTRY_UNDER_RESERVED')
        total += held
    return total


def unbilled_releases(ledger):
    """Today's refusals released as unbilled (kept on the record at $0)."""
    return closed_of(ledger)['unbilled_releases'] + sum(
        1 for entry in ledger['entries'].values() if entry['state'] == 'released_unbilled' and not trial_entry(entry))


def booked_max(ledger):
    """Today's calls booked at their reservation (settled_reserved_max): (count, amount)."""
    booked = [entry for entry in ledger['entries'].values() if entry['state'] == BOOKED_MAX and not trial_entry(entry)]
    closed = closed_of(ledger)
    return closed['booked_max'] + len(booked), sum((helper.decimal_amount(entry['held_usd']) for entry in booked),
                                                   Decimal(closed['booked_max_usd']))


def paid_posts(ledger):
    """Today's calls that count toward max_paid_posts_per_day: every entry but the unbilled releases and the trials."""
    return closed_of(ledger)['entries'] + len(ledger['entries']) - unbilled_releases(ledger) - day_trials(ledger)[0]


def validate_control(control):
    # Only the shape of provider and enabled_models: a later code change that drops a row must never
    # make the state unreadable, or stop and status (the emergency switch) would refuse too. The
    # GO check, run before every paid call, is where rows are judged.
    in_flight = control.get('in_flight') if isinstance(control, dict) else None
    models = control.get('enabled_models') if isinstance(control, dict) else None
    if not (isinstance(control, dict) and control.get('schema') == CONTROL_SCHEMA
            and isinstance(control.get('provider'), str) and isinstance(models, list) and models
            and all(isinstance(model, str) for model in models)
            and control.get('state') in ('initialized', 'active', 'halted') and isinstance(control.get('limits'), dict)
            and isinstance(in_flight, dict) and all(isinstance(k, str) and isinstance(v, str) and DAY_PATTERN.fullmatch(v)
                                                    for k, v in in_flight.items())
            and cooling_valid(control.get('cooling', {}))):
        raise SafetyError('CONTROL_INVALID')
    return control


COOLING_KEYS = frozenset({'refusals', 'window_seconds', 'until_utc', 'trial'})


def _utc_text_valid(value):
    try:
        return datetime.fromisoformat(value).tzinfo is not None
    except (TypeError, ValueError):
        return False


def cooling_valid(cooling):
    """The per-model cool-off records: {model: {refusals, window_seconds, until_utc, trial}}. Only
    this gate writes them. A window is 0 (not cooling yet, and then there is no end time) or any
    whole number of seconds up to COOLING_RECORD_MAX_SECONDS, with a timezone-aware end time; a
    window above today's COOL_OFF_MAX_SECONDS is accepted here and clamped on read (cooling_clamped)."""
    return isinstance(cooling, dict) and all(
        isinstance(model, str) and isinstance(record, dict) and set(record) == COOLING_KEYS
        and _int_in(record['refusals'], 0, 2 ** 62)
        and _int_in(record['window_seconds'], 0, COOLING_RECORD_MAX_SECONDS)
        and (record['window_seconds'] == 0) == (record['until_utc'] is None)
        and (record['until_utc'] is None or _utc_text_valid(record['until_utc']))
        and (record['trial'] is None or isinstance(record['trial'], str))
        for model, record in cooling.items())


def cooling_clamped(control):
    """On read: every stored window above today's COOL_OFF_MAX_SECONDS is cut down to it (a later,
    lower maximum). The stored end time is kept: it was at most COOLING_RECORD_MAX_SECONDS ahead
    when written, so it runs out by itself, and the next refusal doubles from the clamped window."""
    for record in control.get('cooling', {}).values():
        record['window_seconds'] = min(record['window_seconds'], COOL_OFF_MAX_SECONDS)
    return control


def cooling_wait(control, model, moment):
    """Seconds until this model's cool-off lets a call through, or None when it may go now. When
    the window has ended, one call (the trial) goes through: while it is in flight the others wait."""
    record = control.get('cooling', {}).get(model)
    if record is None or record['until_utc'] is None:
        return None
    left = (datetime.fromisoformat(record['until_utc']) - moment).total_seconds()
    if left > 0:
        return min(COOL_OFF_MAX_SECONDS, max(1, int(-(-left // 1))))
    if record['trial'] is not None and record['trial'] in control['in_flight']:
        return COOL_OFF_FIRST_SECONDS  # The trial is still out; its answer decides.
    return None


def note_unbilled_refusal(control, model, entry_id, moment, retry_after=None):
    """One unbilled refusal for model: count it and, from COOL_OFF_AFTER_REFUSALS on, cool the model
    off. A refused trial doubles the window (up to COOL_OFF_MAX_SECONDS); a refusal of a call that was
    already in flight restarts the current window from now without doubling it. 2026-10-12: when the
    vendor named a Retry-After (whole seconds), the cool-off lasts max(window, retry_after), still never
    more than COOL_OFF_MAX_SECONDS; the stored window (what a refused trial doubles) stays the gate's own."""
    if not isinstance(model, str):
        return
    cooling = control.setdefault('cooling', {})
    record = cooling.get(model) or {'refusals': 0, 'window_seconds': 0, 'until_utc': None, 'trial': None}
    was_trial = record['trial'] == entry_id
    record['refusals'] += 1
    if was_trial:
        record['trial'] = None
    if record['refusals'] >= COOL_OFF_AFTER_REFUSALS:
        if record['window_seconds'] == 0:
            window = COOL_OFF_FIRST_SECONDS
        elif was_trial:
            window = min(COOL_OFF_MAX_SECONDS, record['window_seconds'] * 2)
        else:
            window = record['window_seconds']
        wait = window if not _int_in(retry_after, 0, 2 ** 31) else min(COOL_OFF_MAX_SECONDS, max(window, retry_after))
        until = moment + timedelta(seconds=wait)
        if record['until_utc'] is not None:
            until = max(until, datetime.fromisoformat(record['until_utc']))
        record.update(window_seconds=window, until_utc=iso(until))
    cooling[model] = record


def clear_cooling(control, model):
    """A settled reply for model: its cool-off and its count end."""
    if isinstance(model, str) and model in control.get('cooling', {}):
        del control['cooling'][model]


def clear_trial(control, model, entry_id):
    """A trial that was not reached proves nothing: the next call may be the trial."""
    record = control.get('cooling', {}).get(model) if isinstance(model, str) else None
    if record is not None and record['trial'] == entry_id:
        record['trial'] = None


def cooling_summary(control, moment):
    """status's view of every model's cool-off record (read-only)."""
    return {model: {**record, 'cooling_now': cooling_wait(control, model, moment) is not None}
            for model, record in sorted(control.get('cooling', {}).items())}


class TeamStore:
    """Owner-only state in the 0700 private directory: one control file plus one ledger per team day.

    A blocking lock with a short timeout guards every read-modify-write. It is never held
    while an upstream call runs.
    """

    def __init__(self, private, lock_timeout=None, shared=False, create=False):
        lock_timeout = LOCK_TIMEOUT_SECONDS if lock_timeout is None else lock_timeout
        self.private, self.lock_timeout, self.shared, self.create = Path(private), lock_timeout, shared, create
        self.dir_fd = self.lock_fd = None

    def __enter__(self):
        self.dir_fd = helper.private_dir_fd(self.private)
        try:
            if not self.create and not helper.file_exists(self.dir_fd, LOCK_NAME):
                raise SafetyError('STATE_MISSING')
            self.lock_fd = helper.secure_open(self.dir_fd, LOCK_NAME, os.O_RDONLY if self.shared else os.O_RDWR,
                                              create=self.create)
            helper.lock(self.lock_fd, fcntl.LOCK_SH if self.shared else fcntl.LOCK_EX, self.lock_timeout)
            return self
        except BaseException:
            self.__exit__()
            raise

    def __exit__(self, *_args):
        for name in ('lock_fd', 'dir_fd'):
            fd = getattr(self, name)
            if fd is not None:
                os.close(fd)
                setattr(self, name, None)

    def has_control(self):
        return helper.file_exists(self.dir_fd, CONTROL_NAME)

    def control(self):
        if not self.has_control():
            raise SafetyError('STATE_MISSING')
        return cooling_clamped(validate_control(helper.read_json(self.dir_fd, CONTROL_NAME, CONTROL_BYTES)))

    def save_control(self, control):
        helper.write_json(self.dir_fd, CONTROL_NAME, validate_control(control), CONTROL_BYTES)

    def ledger(self, day):
        name = day_ledger_name(day)
        if not helper.file_exists(self.dir_fd, name):
            return {'schema': DAY_SCHEMA, 'day': day, 'zone': TEAM_DAY_ZONE, 'entries': {}}
        ledger = helper.read_json(self.dir_fd, name, DAY_LEDGER_BYTES)
        # A day with closed parts carries its own schema, so gate code from before the parts refuses it (and with it
        # every call of that day) instead of reading the open file as the whole day.
        if not isinstance(ledger, dict) or ledger.get('day') != day or not isinstance(ledger.get('entries'), dict) \
                or ledger.get('schema') != (DAY_PARTS_SCHEMA if 'closed' in ledger else DAY_SCHEMA) \
                or 'closed' in ledger and (ledger['closed'] is None or not closed_valid(ledger['closed'])):
            raise SafetyError('LEDGER_INVALID')
        day_spend(ledger)
        return ledger

    def save_ledger(self, ledger, data=None):
        data = helper.encode_json(ledger) if data is None else data
        if len(data) > DAY_LEDGER_BYTES:
            raise SafetyError('DAY_LEDGER_FULL')
        helper.write_bytes(self.dir_fd, day_ledger_name(ledger['day']), data)


def _halt(control, reason, moment, entry_id=None, again=False):
    # The first reason stands while halted; every halt is also appended to the history, which
    # re-activation keeps. Past the bound only a count grows, so a halt never fails for room.
    # again: an answer to the gate's own trial call that would halt an active gate becomes the current halt.
    if again or control['state'] != 'halted':
        control.update(state='halted', reason=reason, halted_at=iso(moment))
    halts = control.setdefault('halts', [])
    if len(halts) < MAX_HALT_EVENTS:
        halts.append({'reason': reason, 'at': iso(moment), **({} if entry_id is None else {'entry_id': entry_id})})
    else:
        control['halts_dropped'] = control.get('halts_dropped', 0) + 1


def control_count(control, name):
    """A whole-number counter of the control file. A file written before the counter existed has none: that, or any
    other value, reads as 0."""
    value = control.get(name)
    return value if _int_in(value, 0, 2 ** 62) else 0


def day_count(control, name, day):
    """The count of a per-day record ({"day": <Bucharest day>, "count": n}) for this day: 0 when the record is missing,
    of another shape, or of another day (the count starts again each day)."""
    record = control.get(name)
    if isinstance(record, dict) and record.get('day') == day and _int_in(record.get('count'), 0, 2 ** 62):
        return record['count']
    return 0


def grow_day_count(control, name, day, by=1):
    """`by` more (one by default) on this day's count of a per-day record; returns the new count."""
    count = day_count(control, name, day) + by
    control[name] = {'day': day, 'count': count}
    return count


def web_reopens_today(control, day):
    """How many times the website re-opened this gate on this Bucharest day (the control file's web_reopens:
    {"day", "count"}). A file written before the website could re-open has none, and a record of another day counts 0
    (the count starts again each day). A record of any other shape counts as the day's limit reached: it can never let
    a re-open through."""
    if 'web_reopens' not in control:
        return 0
    record = control['web_reopens']
    if isinstance(record, dict) and set(record) == {'day', 'count'} and isinstance(record['day'], str) \
            and DAY_PATTERN.fullmatch(record['day']) and _int_in(record['count'], 0, 2 ** 62):
        return record['count'] if record['day'] == day else 0
    return WEB_REOPEN_DAY_LIMIT


def note_undelivered(control, day):
    """One answer priced and recorded that its caller did not get: the streak (reset by a delivered answer and by
    activate) and this day's count grow by one. Returns the new streak."""
    control['undelivered_streak'] = control_count(control, 'undelivered_streak') + 1
    grow_day_count(control, 'undelivered', day)
    return control['undelivered_streak']


def refused_before(ledger, entry_id, entry):
    """Whether this day's ledger already holds another call booked as a refused request with this entry's exact request
    (the same request_sha256). A caller that sends a refused request again gets the same refusal: each send is booked at
    its reservation, and the day's count of refused or lost calls grows once for that request."""
    request = entry.get('request_sha256')
    return isinstance(request, str) and any(
        other_id != entry_id and other.get('reason') == REFUSED_REQUEST_REASON and other.get('request_sha256') == request
        for other_id, other in ledger['entries'].items())


def vendor_cost_unreported(entry):
    """Whether a ledger entry is a settled reply priced from its counts alone (its accounting's vendor_cost_unreported)."""
    accounting = entry.get('accounting') if isinstance(entry, dict) else None
    return (entry.get('state') == 'settled' and not trial_entry(entry) and isinstance(accounting, dict)
            and accounting.get('vendor_cost_unreported') is True)


def spend_by_model(ledger):
    """Today's held amount and call count per model (every entry records its model). Unbilled
    releases (day_summary's today_unbilled_releases) and trials (today_trials_usd) are counted apart."""
    totals = {model: (Decimal(row['spend_usd']), row['posts']) for model, row in closed_of(ledger)['by_model'].items()}
    for entry in ledger['entries'].values():
        if entry['state'] == 'released_unbilled' or trial_entry(entry):
            continue
        model = entry.get('model') if isinstance(entry.get('model'), str) else 'unknown'
        spend, posts = totals.get(model, (Decimal(0), 0))
        totals[model] = (spend + helper.decimal_amount(entry['held_usd']), posts + 1)
    return {model: {'spend_usd': format(spend, 'f'), 'posts': posts} for model, (spend, posts) in sorted(totals.items())}


def window_open(control, moment):
    return control['state'] == 'active' and moment < datetime.fromisoformat(control['open_until_utc'])


def day_summary(control, ledger, moment):
    budget, spend = Decimal(control['limits']['daily_budget_usd']), day_spend(ledger)
    open_until = control.get('open_until_utc')
    return {'state': control['state'], 'reason': control['reason'], 'halted_at': control.get('halted_at'),
            'provider': control['provider'], 'enabled_models': control['enabled_models'],
            'unsent_streak': control.get('unsent_streak', 0), 'open_until_utc': open_until,
            'window_open': window_open(control, moment),
            'today': ledger['day'], 'daily_budget_usd': control['limits']['daily_budget_usd'],
            'today_spend_usd': format(spend, 'f'), 'remaining_today_usd': format(max(Decimal(0), budget - spend), 'f'),
            'today_posts': paid_posts(ledger), 'max_paid_posts_per_day': control['limits']['max_paid_posts_per_day'],
            'today_unbilled_releases': unbilled_releases(ledger), 'cooling': cooling_summary(control, moment),
            'today_booked_max': booked_max(ledger)[0], 'today_booked_max_usd': format(booked_max(ledger)[1], 'f'),
            # The soft counts: replies priced from their counts alone, answers not handed over, refused or lost calls.
            'vendor_cost_unreported_streak': control_count(control, 'vendor_cost_unreported_streak'),
            'today_vendor_cost_unreported': closed_of(ledger)['vendor_cost_unreported'] + sum(
                1 for entry in ledger['entries'].values() if vendor_cost_unreported(entry)),
            'undelivered_streak': control_count(control, 'undelivered_streak'),
            'today_undelivered': day_count(control, 'undelivered', ledger['day']),
            'today_refused_or_lost': day_count(control, 'refused_or_lost', ledger['day']),
            # Answers kept for a later send of the same bytes (KeptAnswers): counts only, never an answer's text.
            'today_kept': day_count(control, 'kept', ledger['day']),
            'today_kept_taken': day_count(control, 'kept_taken', ledger['day']),
            'today_kept_expired': day_count(control, 'kept_expired', ledger['day']),
            'today_kept_dropped': day_count(control, 'kept_dropped', ledger['day']),
            'in_flight': sum(1 for entry_id in control['in_flight'] if not entry_id.startswith(TRIAL_ENTRY_PREFIX)),
            'today_uncertain': sum(1 for entry in ledger['entries'].values() if entry['state'] == 'uncertain'),
            'today_by_model': spend_by_model(ledger),
            # The day's record: its closed parts (0 on a day with few calls); an uncertain entry is never closed.
            'today_closed_parts': closed_of(ledger)['parts'],
            'halts': control.get('halts', []), 'halts_dropped': control.get('halts_dropped', 0),
            # The website's re-opens (POST /reopen): today's count (the halt watcher reads it) and the kept records.
            'today_web_reopens': web_reopens_today(control, ledger['day']), 'reopens': control.get('reopens', []),
            # The gate's own trial calls: today's count, what they cost, where the current halt's stand, and the re-opens.
            'today_trials': day_count(control, 'trials', ledger['day']), 'today_trials_usd': format(day_trials(ledger)[1], 'f'),
            'trial_in_flight': any(entry_id.startswith(TRIAL_ENTRY_PREFIX) for entry_id in control['in_flight']),
            'holding_back': at_last_count(control), 'trial': waiting_trial(control, moment), 'self_reopens': self_reopens(control)}


def init_state(private, go_path, now=None):
    now = now or helper.utc_now
    go, go_sha = load_go(go_path)
    with TeamStore(private, create=True) as store:
        if store.has_control():
            raise SafetyError('STATE_ALREADY_EXISTS')
        control = {'schema': CONTROL_SCHEMA, 'scope_id': go['scope_id'], 'target_host': go['target_host'],
                   'provider': go['provider'], 'enabled_models': go['enabled_models'], 'state': 'initialized', 'reason': None, 'go_sha256': go_sha, 'limits': limits_of(go),
                   'predecessor_ledger_sha256': go.get('predecessor_ledger_sha256'),
                   'initialized_at': iso(current(now)), 'activated_at': None, 'active_host': None,
                   'open_until_utc': None, 'halted_at': None, 'activations': 0, 'in_flight': {},
                   'halts': [], 'halts_dropped': 0}
        store.save_control(control)
    return {'state': 'initialized', 'scope_id': go['scope_id'], 'target_host': go['target_host'],
            'provider': go['provider'], 'enabled_models': go['enabled_models'], 'go_sha256': go_sha, 'predecessor_ledger_sha256': control['predecessor_ledger_sha256']}


def other_gate_budget(path, provider, owner_uid=0):
    """The daily_budget_usd of another provider gate's GO file, for the team total.

    A missing file counts 0 (that gate is not installed). A file that exists must be a regular
    file (not a symlink: O_NOFOLLOW) owned by owner_uid (root) that group and others cannot
    write, holding a GO object with this schema, the expected provider and a valid
    daily_budget_usd; anything else refuses TEAM_TOTAL_UNVERIFIABLE. Only these three fields are
    judged: that gate's own activate checks the rest against its own code."""
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)  # NONBLOCK: a FIFO cannot hang it.
    except FileNotFoundError:
        return Decimal(0)
    except OSError:
        raise SafetyError('TEAM_TOTAL_UNVERIFIABLE') from None
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_uid != owner_uid or info.st_mode & (stat.S_IWGRP | stat.S_IWOTH):
            raise SafetyError('TEAM_TOTAL_UNVERIFIABLE')
        with os.fdopen(os.dup(fd), 'rb') as stream:
            raw = stream.read(TEAM_GO_BYTES + 1)
        go = json.loads(raw) if len(raw) <= TEAM_GO_BYTES else None
    except SafetyError:
        raise
    except (OSError, ValueError, TypeError, RecursionError):
        raise SafetyError('TEAM_TOTAL_UNVERIFIABLE') from None
    finally:
        os.close(fd)
    budget = go.get('daily_budget_usd') if isinstance(go, dict) else None
    if not (isinstance(go, dict) and go.get('schema') == GO_SCHEMA and go.get('provider') == provider
            and isinstance(budget, str) and GO_BUDGET_PATTERN.fullmatch(budget)
            and Decimal('0.01') <= Decimal(budget) <= read_caps()[0]):
        raise SafetyError('TEAM_TOTAL_UNVERIFIABLE')
    return Decimal(budget)


def team_total(go, gate_go_paths=None, owner_uid=0):
    """This GO's daily_budget_usd plus every other provider gate's (GATE_PATHS). gate_go_paths
    ({provider: GO path}) and owner_uid are the offline tests' seam; main() never passes them."""
    paths = {name: go_file for name, (_private, go_file) in GATE_PATHS.items()} if gate_go_paths is None else gate_go_paths
    total = Decimal(go['daily_budget_usd'])
    for provider, path in sorted(paths.items()):
        if provider != go['provider']:  # This provider's pot is the GO being activated.
            total += other_gate_budget(path, provider, owner_uid)
    return total


def activate(private, go_path, host=None, platform=None, now=None, gate_go_paths=None, owner_uid=0):
    now = now or helper.utc_now
    go, go_sha = load_go(go_path)
    host, platform = host or socket.gethostname(), platform or sys.platform
    if platform != 'linux' or host != go['target_host']:
        raise SafetyError('ACTIVATION_REFUSED')
    # Every slot holding the largest enabled worst case it may hold at once must still fit the day's pot (LG-B: the GO's
    # final-writer slots at the final-writer worst case).
    profile = profile_of(go['provider'])
    if in_flight_worst_case(profile, go['enabled_models'], go['max_concurrent_calls'], final_writer_slots(go)) \
            > Decimal(go['daily_budget_usd']):
        raise SafetyError('CONCURRENCY_EXCEEDS_BUDGET')
    # Root runs activate in a shell, outside the units that hide the gates' GOs from each other.
    if team_total(go, gate_go_paths, owner_uid) > read_caps()[1]:
        raise SafetyError('TEAM_TOTAL_BUDGET_EXCEEDED')
    with TeamStore(private) as store:
        control = store.control()
        if control['state'] not in ('initialized', 'halted') or control['scope_id'] != go['scope_id'] \
                or control['provider'] != go['provider']:
            raise SafetyError('ACTIVATION_REFUSED')
        moment = current(now)
        control.update(state='active', last_halt_reason=control['reason'], reason=None, go_sha256=go_sha,
                       enabled_models=go['enabled_models'],
                       limits=limits_of(go), target_host=go['target_host'], active_host=host,
                       activated_at=iso(moment), open_until_utc=iso(moment + timedelta(days=go['open_days'])),
                       activations=control['activations'] + 1, unsent_streak=0,
                       # Root has looked: the soft counts start again (today's undelivered count stays, for the record).
                       # The website's re-opens (web_reopens, reopens) stay as they are: root does not reset that limit.
                       vendor_cost_unreported_streak=0, undelivered_streak=0,
                       refused_or_lost={'day': bucharest_day(moment), 'count': 0})
        for name in ('trial', 'unreached', 'check'):
            control.pop(name, None)
        store.save_control(control)
        return day_summary(control, store.ledger(bucharest_day(moment)), moment)


def halt(private, reason, now=None, entry_id=None):
    now = now or helper.utc_now
    with TeamStore(private) as store:
        control = store.control()
        _halt(control, reason, current(now), entry_id)
        store.save_control(control)
        return {'state': control['state'], 'reason': control['reason'], 'halted_at': control['halted_at']}


def stop_authority(private, now=None):
    return halt(private, 'operator_stop', now)


def status(private, now=None):
    """Read-only: shared lock, no file is created or written."""
    now = now or helper.utc_now
    with TeamStore(private, shared=True) as store:
        control = store.control()
        moment = current(now)
        return day_summary(control, store.ledger(bucharest_day(moment)), moment)


def trial_row(row):
    """The row as a trial is checked and reserved: its hold prices the output the trial asks for (TRIAL_OUTPUT_BOUND at
    most), not the row's whole bound, so a trial whose charge stays unknown books little."""
    return row if request_priced(row) else row._replace(output_bound=min(TRIAL_OUTPUT_BOUND, row.output_bound))


def validate_request(input, go, probe=False, moment=None, trial=False):
    """The exact outgoing bytes, the reservation, the model row and the reservation prices of one
    request, or a refusal.

    Pure: no state, no key. The model is looked up first: a model that is not a reviewed row of the
    GO's profile, or (outside a probe) not in the GO's enabled_models, is refused here, so before
    any reservation or key read. Then the row's own request rules (effort, JSON mode, max_tokens
    bound) and the reservation at the profile's prices for this moment (never above the row's
    ceiling), which must equal the caller's to the digit.
    """
    profile = profile_of(go['provider'])
    if profile is None:
        raise SafetyError('ROOT_GO_INVALID')
    # keepUntaken: the app's mark of a debate's call, present only as true itself (KeptAnswers): such a call's answer
    # may be kept if it cannot be handed over. Every other request is exactly today's.
    if not isinstance(input, dict) \
            or set(input) - {'callTier', 'keepUntaken'} != {'scope_id', 'operationId', 'requestBody', 'requestSha256',
                                                             'reservedUsd'} \
            or 'keepUntaken' in input and input['keepUntaken'] is not True \
            or input['scope_id'] != go['scope_id'] or not isinstance(input['operationId'], str) \
            or not re.fullmatch(r'[A-Za-z0-9-]{1,96}', input['operationId']) or not isinstance(input['requestBody'], str) \
            or hashlib.sha256(input['requestBody'].encode()).hexdigest() != input['requestSha256']:
        raise SafetyError('REQUEST_SCOPE_INVALID')
    # Length guidance LG-B (controller ruling 5): the tier is the app's declaration; the gate cannot see the step. A
    # final-writer request needs a GO that names max_final_writer_calls; the probe never sends one.
    tier = request_tier(input)
    if tier == 'FINAL_WRITER' and (probe or trial or final_writer_slots(go) == 0):
        raise SafetyError('PREVIEW_CALL_TIER_INVALID')
    max_bytes, cap = tier_limits(profile, tier)
    if len(input['requestBody'].encode()) > max_bytes:
        raise SafetyError('REQUEST_SCOPE_INVALID')
    try:
        body = json.loads(input['requestBody'])
    except ValueError:
        raise SafetyError('REQUEST_INVALID') from None
    model = profile.requested_model(body)
    if not isinstance(model, str):
        raise SafetyError('REQUEST_PARAMETERS_INVALID')
    row = profile.rows.get(model)
    if row is None or not (probe or model in go['enabled_models']):
        raise SafetyError('MODEL_NOT_ALLOWED')
    checked = tier_row(profile, row, tier)  # The tier's own output bound (a final writer's: the row's own maximum).
    if trial:
        checked = trial_row(checked)
    if not profile.body_valid(body, checked):
        raise SafetyError('REQUEST_PARAMETERS_INVALID')
    raw = input['requestBody'].encode()
    # The exact bytes that will go upstream, fixed before any reservation: a body that cannot be
    # encoded (a lone UTF-16 surrogate) is refused here, never after the connection opens. The
    # reservation prices len(raw), so the bytes sent may never be longer than that.
    try:
        outgoing = profile.request_bytes(body)
    except (UnicodeError, ValueError, TypeError):
        raise SafetyError('REQUEST_INVALID') from None
    if not isinstance(outgoing, bytes) or len(outgoing) > len(raw):
        raise SafetyError('REQUEST_INVALID')
    # A request that asks for a cache write reserves at the profile's cache-write prices (never above the ceiling).
    moment = moment or helper.utc_now()
    prices = (profile.reservation_prices(row, moment, len(raw), cache_write=True) if cache_write_of(profile, body)
              else profile.reservation_prices(row, moment, len(raw)))
    ceiling = profile.ceiling_prices(row)
    if not row_prices_ok(row, prices) or prices[0] > ceiling[0] or prices[1] > ceiling[1] \
            or not helper.path_valid(profile.path_for(row)):
        raise SafetyError('REQUEST_INVALID')  # Cannot happen for a reviewed profile; checked anyway.
    reserved = reservation_for(len(raw), checked, prices)
    if reserved > cap:
        raise SafetyError('REQUEST_INVALID')  # Cannot happen for a reviewed row; checked anyway.
    if helper.decimal_amount(input['reservedUsd']) != reserved:
        raise SafetyError('RESERVATION_MISMATCH')
    return outgoing, reserved, checked, prices


def probe_running(store):
    """Whether a probe process holds the probe lock right now (a non-blocking try; never waits)."""
    if not helper.file_exists(store.dir_fd, PROBE_LOCK_NAME):
        return False
    fd = helper.secure_open(store.dir_fd, PROBE_LOCK_NAME, os.O_RDONLY)
    try:
        fcntl.flock(fd, fcntl.LOCK_SH | fcntl.LOCK_NB)
    except BlockingIOError:
        return True
    finally:
        os.close(fd)
    return False


def entry_id_of(go, input, probe=False, trial=False):
    # A probe's and a trial's entries have their own prefixes, which no IPC operationId can produce.
    prefix = PROBE_ENTRY_PREFIX if probe else TRIAL_ENTRY_PREFIX if trial else CALL_ENTRY_PREFIX
    return prefix + go['scope_id'] + ':' + input['operationId']


class ModelCooling(SafetyError):
    """MODEL_COOLING: this model is cooling off after unbilled refusals (note_unbilled_refusal).
    Nothing was reserved and the vendor was not contacted; retry_after is in whole seconds."""

    def __init__(self, retry_after):
        super().__init__('MODEL_COOLING')
        self.retry_after = retry_after


class TurnedAwayBecause(SafetyError):
    """A refusal whose code alone does not say why this call was turned away: `why`, one of TURNED_AWAY."""

    def __init__(self, code, why):
        super().__init__(code)
        self.why = why


def held_back(control, ledger):
    """Whether this call must wait because the vendor was not reached lately (module docstring): none at the last count
    before the halt, one at a time one below it. Under the lock, with the day's open ledger."""
    room = UNSENT_HALT_STREAK - 1 - control_count(control, 'unsent_streak')
    if room >= 2:
        return False
    counted = _moment_of(control.get('unsent_counted_at'))

    def may_still_count(entry_id, day):
        if entry_id.startswith(TRIAL_ENTRY_PREFIX):
            return False  # The gate's own call never adds to this count for a caller to wait on.
        entry = ledger['entries'].get(entry_id) if day == ledger['day'] else None
        reserved = _moment_of(entry.get('reserved_at')) if entry is not None else None
        return counted is None or reserved is None or reserved >= counted
    return sum(1 for entry_id, day in control['in_flight'].items() if may_still_count(entry_id, day)) >= room


def smallest_reservation(go, moment):
    """The least any ordinary call could hold now: the smallest hold of an empty request among the enabled models."""
    profile = profile_of(go['provider'])
    rows = [profile.rows[model] for model in go['enabled_models']]
    return min(reservation_for(0, row, profile.reservation_prices(row, moment, 0)) for row in rows)


def pot_refusal_why(ledger, reserved, budget, smallest):
    """Why a call holding `reserved` does not fit today's pot, judged with the holds of the calls on their way set aside
    (each settles at its real charge, usually far below its hold): day_money_held when it would fit beside what is
    settled, day_money_used when not even the smallest call would, day_money_too_little when only this call is too large."""
    pending = sum((helper.decimal_amount(entry['held_usd']) for entry in ledger['entries'].values()
                   if entry['state'] == 'pending'), Decimal(0))
    settled = day_spend(ledger) - pending
    if settled + reserved <= budget:
        return 'day_money_held'
    return 'day_money_used' if settled + smallest > budget else 'day_money_too_little'


def write_reservation(store, control, ledger, entry_id, go, input, reserved, row, prices, moment, peer_uid, marks):
    """Under the lock: the pending hold on the day's ledger, its id in flight, both durable before anything is sent. The
    entry records what the call was priced as: identity checks and settlement use it. marks: what else it says."""
    # The entry records the level the body carried ('default' for no member). validate_request accepted these exact
    # bytes for this GO's profile, so they parse.
    requested_effort = effort_word(helper.PROFILES[go['provider']].body_effort(json.loads(input['requestBody'])))
    ledger['entries'][entry_id] = {'state': 'pending', 'reserved_usd': str(reserved), 'held_usd': str(reserved),
                                   'reserved_at': iso(moment), 'request_sha256': input['requestSha256'],
                                   'provider': go['provider'], 'model': row.model, 'maker': row.maker,
                                   'reserve_input_usd_per_m': str(prices[0]), 'reserve_output_usd_per_m': str(prices[1]),
                                   'output_bound': row.output_bound,
                                   # A row priced per request records that price; a final writer's call its tier.
                                   **({'reserve_request_usd': str(row.request_usd)} if request_priced(row) else {}),
                                   **({'call_tier': 'FINAL_WRITER'} if request_tier(input) == 'FINAL_WRITER' else {}),
                                   'requested_effort': requested_effort, 'peer_uid': peer_uid, **marks}
    data = helper.encode_json(ledger)
    if len(data) > DAY_LEDGER_RESERVE_BYTES:
        raise SafetyError('DAY_LEDGER_FULL')
    # In-flight first: a crash before the ledger write leaves an id recovery drops as never dispatched.
    control['in_flight'][entry_id] = ledger['day']
    store.save_control(control)
    try:
        store.save_ledger(ledger, data)
    except BaseException:
        control['in_flight'].pop(entry_id, None)
        try:
            store.save_control(control)
        except BaseException:
            pass
        raise


def reserve_call(private, go, go_sha, input, reserved, row, host, peer_uid, now, probe=False, prices=None,
                 cache_write=False):
    """Lock, check state, today's team limits and the model's cool-off, durably write the pending
    hold, unlock. A halted gate refuses AUTHORITY_HALTED here, before anything is reserved. A call that
    asked for a cache write says so in its entry (cache_write_requested: '5m')."""
    prices = (row.input_usd_per_m, row.output_usd_per_m) if prices is None else prices
    read_closed_ids_ahead(private, now)
    with TeamStore(private) as store:
        control = store.control()
        if control['state'] == 'halted':
            raise SafetyError('AUTHORITY_HALTED')
        if control['state'] != 'active' or control['go_sha256'] != go_sha or control['active_host'] != host \
                or control['scope_id'] != go['scope_id']:
            raise SafetyError('AUTHORITY_STOPPED')
        moment = current(now)
        # A probe id still in flight while no probe holds the probe lock: that probe died or could
        # not settle, so its hold may be paid and unrecorded. Halt, as serve start does for a crash.
        # Nothing of this call is reserved yet, so it is told the gate is halted.
        probes = sorted(i for i in control['in_flight'] if i.startswith(PROBE_ENTRY_PREFIX))
        if probes and not probe_running(store):
            _halt(control, 'interrupted_probe', moment, probes[0])
            store.save_control(control)
            raise SafetyError('AUTHORITY_HALTED')
        if moment >= datetime.fromisoformat(control['open_until_utc']):
            _halt(control, 'open_window_expired', moment)
            store.save_control(control)
            raise SafetyError('AUTHORITY_EXPIRED')
        day = bucharest_day(moment)
        ledger = store.ledger(day)
        close_part(store, control, ledger)
        entry_id = entry_id_of(go, input, probe)
        if entry_id in ledger['entries'] or entry_id in control['in_flight'] \
                or entry_id in CLOSED_IDS.of(store.private, store.dir_fd, ledger):
            raise SafetyError('DUPLICATE_OPERATION')
        if paid_posts(ledger) >= go['max_paid_posts_per_day']:
            raise SafetyError('DAILY_CALL_LIMIT_REACHED')
        budget = Decimal(go['daily_budget_usd'])
        if day_spend(ledger) + reserved > budget:
            raise TurnedAwayBecause('TEAM_DAILY_BUDGET_REACHED',
                                    pot_refusal_why(ledger, reserved, budget, smallest_reservation(go, moment)))
        if held_back(control, ledger):
            raise TurnedAwayBecause('CONCURRENCY_LIMIT_REACHED', COMPANY_NOT_REACHED)
        # This model only: nothing is reserved and the vendor is not contacted. A probe (root, one
        # deliberate call) is never refused for it; when the window has ended, this call is the trial.
        if not probe:
            wait = cooling_wait(control, row.model, moment)
            if wait is not None:
                raise ModelCooling(wait)
            record = control.get('cooling', {}).get(row.model)
            if record is not None and record['until_utc'] is not None:
                record['trial'] = entry_id
        write_reservation(store, control, ledger, entry_id, go, input, reserved, row, prices, moment, peer_uid,
                          {**({'cache_write_requested': '5m'} if cache_write else {}), **({'probe': True} if probe else {})})
        return entry_id, day


def record_settlement(private, entry_id, day, changes, halt_reason, budget, now, open_again=None):
    """Lock, settle the entry on its reservation day (or halt), unlock.

    open_again (the gate's own trial call only: open_after_trial for its server) is asked once the answer is settled with
    nothing against it; it re-opens the gate (or clears the count it was sent for) in the control file, which is then
    written with the in-flight id cleared.

    Besides the given halt, it halts when the day's spend is above the pot (charge_overrun), when a booking of a refused
    request (one not already refused that day) brings the day's refused or lost calls to REFUSED_OR_LOST_DAY_LIMIT
    (refused_or_lost_calls_limit), and when a
    settled reply priced from its counts alone brings that streak to VENDOR_COST_UNREPORTED_HALT_STREAK
    (vendor_cost_unreported); the first that applies names the halt, which the returned outcome names too.

    A halt reaches the control file before the ledger entry it explains, and the in-flight id is
    cleared last: a process that dies between any two writes leaves the id in flight, and the
    next serve start recovers it (recover_interrupted).
    """
    with TeamStore(private) as store:
        control = store.control()
        moment = current(now)
        ledger = store.ledger(day)
        entry = ledger['entries'].get(entry_id)
        if entry is None or entry['state'] != 'pending':
            _halt(control, 'settlement_state_invalid', moment, entry_id)
            store.save_control(control)
            raise SafetyError('SETTLEMENT_STATE_INVALID')
        trial, clearing = trial_entry(entry), entry.get('clear_of') is not None
        odd = clearing and halt_reason is not None
        if odd:
            changes, halt_reason = settle_clearing(entry, changes), None
        entry.update(changes, reconciled_at=iso(moment))
        refused = unreported = 0
        if entry['state'] == 'settled' and not odd:
            control['last_answered_at'] = iso(moment)
        if trial:
            pass  # No streak, no count and no model's cool-off: a trial counts toward the money alone.
        elif entry['state'] == 'settled':
            control['unsent_streak'] = 0  # The provider answered with accountable usage.
            control.pop('unsent_counted_at', None)  # So the next failure starts a new streak (section 3.4).
            clear_cooling(control, entry.get('model'))  # And this model answered: its cool-off ends.
            # A reply priced from its counts alone grows its streak; a reply that carried its own cost ends it. A gate
            # whose replies never carry the mark keeps no member for it (a missing one reads as 0).
            if vendor_cost_unreported(entry):
                unreported = control['vendor_cost_unreported_streak'] = control_count(control, 'vendor_cost_unreported_streak') + 1
            elif 'vendor_cost_unreported_streak' in control:
                control['vendor_cost_unreported_streak'] = 0
        elif entry['state'] == BOOKED_MAX:
            # No answer: the streak and the model's cool-off stay as they are; a trial proves nothing.
            clear_trial(control, entry.get('model'), entry_id)
            if entry.get('reason') == REFUSED_REQUEST_REASON and not refused_before(ledger, entry_id, entry):
                refused = grow_day_count(control, 'refused_or_lost', bucharest_day(moment))
        if halt_reason is None and day_spend(ledger) > budget and not clearing:  # A caller's next call finds the pot used up.
            halt_reason = 'charge_overrun'
        if halt_reason is None and refused >= REFUSED_OR_LOST_DAY_LIMIT:
            halt_reason = 'refused_or_lost_calls_limit'
        if halt_reason is None and unreported >= VENDOR_COST_UNREPORTED_HALT_STREAK:
            halt_reason = 'vendor_cost_unreported'
        if trial:
            note_trial(control, entry, 'odd_answer' if odd or halt_reason is not None
                       else 'answered' if entry['state'] == 'settled' else 'charge_unknown', moment)
            if halt_reason is None and entry['state'] == BOOKED_MAX and sent_for_last_count(control, entry):
                clear_last_count(control)  # It was sent, so the vendor was reached (module docstring).
        if halt_reason is not None:
            _halt(control, halt_reason, moment, entry_id, again=trial)
            store.save_control(control)
        store.save_ledger(ledger)
        control['in_flight'].pop(entry_id, None)
        opened = (open_again(control, entry, moment) if trial and halt_reason is None and not odd and entry['state'] == 'settled'
                  and open_again is not None else None)  # 'reopened', 'count_cleared' or None.
        store.save_control(control)
        return {'authority': control['state'], 'day_held_usd': str(day_spend(ledger)),
                **({} if halt_reason is None else {'halt_reason': halt_reason}), **({opened: True} if opened else {}),
                **({'status': entry['state'], 'halt_reason': None, 'alert': 'clearing_call_odd_answer'} if odd else {})}


def settle_clearing(entry, changes):
    """How a clearing call is recorded whose answer would halt the gate for a caller's call: its charge as the vendor named it,
    or, when the vendor named none the gate can price, its whole hold."""
    if changes['state'] == 'settled':
        return changes
    return {**changes, 'state': BOOKED_MAX, 'held_usd': entry['reserved_usd']}


class CallNotSent(SafetyError):
    """This call failed before any request byte was written, and its hold was released. The IPC
    handler does not halt for it: nothing paid can have been lost."""


class ChargeBookedMax(SafetyError):
    """PROVIDER_CHARGE_BOOKED_MAX: this call was sent and its charge cannot be known (the vendor connection then
    failed or timed out, a server error without a bill, or, owner answer M3, an unreported charge; or the vendor refused
    the request without a bill), and its full reservation is booked as its charge (settled_reserved_max). The IPC
    handler does not halt for it: the booking, and any halt it brought, is already on the record."""


class OutcomeRecorded(SafetyError):
    """NEW_CHARGE_UNCERTAIN or SETTLED_INTO_HALT, raised only after this call's own settlement recorded its outcome, its
    halt included. The IPC handler writes no second halt for it: nothing about the call is left unrecorded. (A settlement
    that could not be written raises SETTLEMENT_FAILED instead, and that one still halts there.)"""


class _FailedAfterSend(Exception):
    """Internal: a call to book at its reservation. Either the transport raised one of
    BOOKABLE_TRANSPORT_FAILURES (error_class: its class name; reason transport_failure), or (owner ruling
    2026-10-15) the vendor answered a server error its profile's bookable_server_error found without any
    billing field (reason vendor_server_error, with the HTTP status and vendor_refusal_facts)."""

    def __init__(self, error_class=None, http_status=None, facts=None):
        super().__init__('failed_after_send')
        if error_class is not None:
            self.reason, self.details = 'transport_failure', {'error_class': error_class}
        else:
            self.reason = 'vendor_server_error'
            self.details = {'http_status': http_status if type(http_status) is int else None,
                            **(facts if isinstance(facts, dict) else no_vendor_facts())}


class UnbilledRefusal(Exception):
    """The provider answered with a refusal its profile proves unbilled (profile.unbilled_refusal):
    released by release_unbilled, which keeps the entry at $0. busy (profile.busy_refusal): the
    vendor said it is busy (cools the model off) rather than another error (grows the unsent streak)."""

    def __init__(self, status, busy, facts=None):
        super().__init__('unbilled_refusal')
        self.status = status if type(status) is int else None
        self.busy = busy is True
        self.facts = facts if isinstance(facts, dict) else no_vendor_facts()


def no_vendor_facts():
    return {'vendor_retry_after_seconds': None, 'vendor_rate_limit_headers': [], 'vendor_error': None}


def vendor_refusal_facts(response, kept, moment):
    """What an unbilled release keeps of the vendor's answer (2026-10-12), so the owner can tell an
    account rate limit from a busy model: its Retry-After as whole seconds (0..3600, else None), the
    names of its rate-limit headers (from the transport's vendor_headers; anything malformed is none),
    and its error's type, code and short, redacted message (helper.vendor_error_summary of the
    already-redacted answer). Never the request, never another header, never a rate-limit value."""
    try:
        kept = kept if isinstance(kept, dict) else {}
        names = kept.get('rate_limit_header_names')
        if not (isinstance(names, list) and all(isinstance(name, str) and helper.RATE_LIMIT_HEADER_NAME.fullmatch(name)
                                                for name in names)):
            names = []
        return {'vendor_retry_after_seconds': helper.retry_after_seconds(kept.get('retry_after'), moment),
                'vendor_rate_limit_headers': sorted(set(names))[:helper.MAX_RATE_LIMIT_HEADER_NAMES],
                'vendor_error': helper.vendor_error_summary(response)}
    except Exception:  # noqa: BLE001 - facts are a record only: a bad answer must never make the release uncertain
        return no_vendor_facts()


def all_unreached(control):
    """Whether every failure the unsent streak holds was a provably unsent call (the 'unreached' record grow_unsent_streak
    keeps). The record names the streak and the moment of its last failure, so one that older code left behind, or did not
    keep, never matches."""
    record = control.get('unreached')
    return (isinstance(record, dict) and _int_in(record.get('streak'), 1, 2 ** 62)
            and record['streak'] == control.get('unsent_streak') and record.get('at') == control.get('unsent_counted_at'))


def at_last_count(control):
    """An active gate one failure from the halt: every call is held back and the gate asks its vendor itself."""
    return control['state'] == 'active' and control_count(control, 'unsent_streak') >= UNSENT_HALT_STREAK - 1


def clearable(control):
    """An active gate that counts failures and is not yet at the last count before the halt."""
    return control['state'] == 'active' and CLEARS_FROM <= control_count(control, 'unsent_streak') < UNSENT_HALT_STREAK - 1


def sent_to_clear(control, entry):
    """Whether this trial was sent to clear the count the gate still stands at."""
    return clearable(control) and entry.get('clear_of') is not None and entry['clear_of'] == control.get('unsent_counted_at')


def sent_for_last_count(control, entry):
    """Whether this trial was sent for the count the gate still stands at."""
    return at_last_count(control) and entry.get('check_of') is not None \
        and entry['check_of'] == control.get('unsent_counted_at')


def clear_last_count(control):
    control['unsent_streak'] = 0
    for name in ('unsent_counted_at', 'unreached', 'check'):
        control.pop(name, None)


def grow_unsent_streak(control, entry, moment, unreached=False):
    """Grow the unsent streak for this released entry unless its call was in flight together with the
    last counted failure (spec 2026-10-12 parallel calls section 3.4, owner ruling O8): a call reserved
    BEFORE 'unsent_counted_at' was already in flight when that failure was counted, so the same blip
    is not counted twice. Full-precision times, compared as times (not text). Reserve and release
    each read the clock under the store lock, so a call reserved after a counted release is never
    earlier than it; an equal time (only a frozen test clock) counts, as before this rule (fail
    closed). Returns True when the streak grew; only then may the caller halt.

    unreached: this failure was a provably unsent call, not an answered error. The control file's 'unreached' record stands
    while every failure of the streak was one (all_unreached).

    A caller's call never brings the streak to UNSENT_HALT_STREAK: only the gate's own, sent for the count before it."""
    if not trial_entry(entry) and control.get('unsent_streak', 0) >= UNSENT_HALT_STREAK - 1:
        return False
    counted = control.get('unsent_counted_at')
    if counted is not None and datetime.fromisoformat(entry['reserved_at']) < datetime.fromisoformat(counted):
        return False
    pure = unreached and (control.get('unsent_streak', 0) == 0 or all_unreached(control))
    control['unsent_streak'] = control.get('unsent_streak', 0) + 1
    control['unsent_counted_at'] = iso(moment)
    if pure:
        control['unreached'] = {'streak': control['unsent_streak'], 'at': control['unsent_counted_at']}
    else:
        control.pop('unreached', None)
    return True


def release_unsent(private, entry_id, day, now):
    """Lock, count one provably unsent call (halting at UNSENT_HALT_STREAK with no settled reply in
    between), drop its pending hold from the day ledger, clear it from in flight, unlock. A cool-off
    trial that was not reached proves nothing about the model: the next call may be the trial.

    Write order as for a settlement: the control file (streak, and any halt) first, then the
    ledger, then in flight is cleared. Dying after the first write leaves a pending entry in flight
    (serve start books it at its reservation: the careful side); after the second, an in-flight id
    without an entry, which serve start drops as never dispatched.
    """
    with TeamStore(private) as store:
        control = store.control()
        moment = current(now)
        ledger = store.ledger(day)
        entry = ledger['entries'].get(entry_id)
        if entry is None or entry['state'] != 'pending' or control['in_flight'].get(entry_id) != day:
            raise SafetyError('SETTLEMENT_STATE_INVALID')
        if trial_entry(entry):
            # The gate's own trial call counts toward nothing, but for the one sent at the last count before the halt.
            grew = sent_for_last_count(control, entry) and grow_unsent_streak(control, entry, moment, unreached=True)
            note_trial(control, entry, 'not_reached', moment)
        else:
            grew = grow_unsent_streak(control, entry, moment, unreached=True)  # Calls in flight together count once (section 3.4).
        streak = control.get('unsent_streak', 0)
        clear_trial(control, entry.get('model'), entry_id)
        if grew and streak >= UNSENT_HALT_STREAK:
            _halt(control, 'provider_unreachable', moment, entry_id)
            start_trials(control, moment)
        store.save_control(control)
        del ledger['entries'][entry_id]
        store.save_ledger(ledger)
        control['in_flight'].pop(entry_id, None)
        store.save_control(control)
        return {'authority': control['state'], 'unsent_streak': streak}


def release_unbilled(private, entry_id, day, http_status, now, busy=True, facts=None):
    """Lock, release the hold of a refusal the profile proved unbilled, unlock.

    Unlike a provably unsent call, the entry stays on its reservation day's ledger: state
    'released_unbilled', held_usd "0", with the HTTP status, the reason, the time and the vendor's
    facts (vendor_refusal_facts: Retry-After seconds, rate-limit header names, error). There is no
    daily ceiling (status shows the day's count; the halt watcher emails once a day past a threshold).

    busy (the profile's busy_refusal: DeepInfra's 429, Anthropic's 429 and 529) never halts the gate
    (owner direction 2026-10-11: the vendor answered, and nothing was billed): it neither grows nor
    resets the unsent streak and counts toward its model's cool-off instead (note_unbilled_refusal).
    Not busy (Anthropic's 400, 404, 413 and 500; review 2026-10-12): as before gate v4, it grows the
    unsent streak (which only the gate's own trial call can bring to its halt: grow_unsent_streak)
    and never cools the model; a cool-off trial answered so proves nothing, so the next call may be
    the trial (as for a trial that was not reached).

    Write order as for a settlement: the control file (the model's cool-off, or the streak and any
    halt) first, then the ledger, then in flight is cleared. Dying after the first write leaves a pending entry in flight
    (serve start books it at its reservation: the careful side); after the second, a released_unbilled entry still in
    flight, which serve start drops (its record is complete and nothing was billed).
    """
    with TeamStore(private) as store:
        control = store.control()
        moment = current(now)
        ledger = store.ledger(day)
        entry = ledger['entries'].get(entry_id)
        if entry is None or entry['state'] != 'pending' or control['in_flight'].get(entry_id) != day:
            raise SafetyError('SETTLEMENT_STATE_INVALID')
        released = unbilled_releases(ledger) + 1
        facts = facts if isinstance(facts, dict) else no_vendor_facts()
        if trial_entry(entry):
            released -= 1  # The gate's own trial call: on the record, in no count, and it cools no model.
            note_trial(control, entry, 'refused', moment)
            if sent_for_last_count(control, entry):
                if busy:
                    clear_last_count(control)  # The vendor was reached: it says it is busy.
                elif grow_unsent_streak(control, entry, moment):
                    _halt(control, 'provider_unreachable', moment, entry_id)
        elif busy:
            note_unbilled_refusal(control, entry.get('model'), entry_id, moment, facts.get('vendor_retry_after_seconds'))
        else:
            grow_unsent_streak(control, entry, moment)  # Calls in flight together count once (section 3.4).
            clear_trial(control, entry.get('model'), entry_id)
        store.save_control(control)
        entry.update(state='released_unbilled', held_usd='0', reason='unbilled_refusal',
                     http_status=http_status if type(http_status) is int else None, released_at=iso(moment), **facts)
        store.save_ledger(ledger)
        control['in_flight'].pop(entry_id, None)
        store.save_control(control)
        record = control.get('cooling', {}).get(entry.get('model'), {})
        return {'authority': control['state'], 'unsent_streak': control.get('unsent_streak', 0),
                'unbilled_releases_today': released, 'model_cooling_until_utc': record.get('until_utc')}


# --- The gate's own trial call after a halt where its vendor could not be reached (module docstring). ---


def trial_gap(step):
    return TRIAL_GAPS_SECONDS[min(step, len(TRIAL_GAPS_SECONDS) - 1)]


def trial_record(control):
    """The current halt's trial record, or None: the gate is not halted, its halt got none, or the record is another halt's
    (left behind by code that does not know it) or of another shape."""
    record = control.get('trial')
    if control['state'] != 'halted' or not isinstance(record, dict) or set(record) != TRIAL_KEYS \
            or record['halted_at'] != control.get('halted_at') or not _int_in(record['step'], 0, 2 ** 31) \
            or not _int_in(record['asked'], 0, 2 ** 31) or _moment_of(record['next_at']) is None \
            or not (record['last_at'] is None or _moment_of(record['last_at']) is not None) \
            or not (record['last_result'] is None or record['last_result'] in TRIAL_RESULTS):
        return None
    return record


def waiting_trial(control, moment):
    """The current halt's trial record while the gate will still try by itself, as far as its own files say: None also once
    a halt of another kind came after (the Owner's stop too) or the window ran out. Whether the GO on disk is still the
    activated one, and whether a server runs, only /state's 'waiting' knows (trials_view)."""
    record = trial_record(control)
    open_until = _moment_of(control.get('open_until_utc'))
    if record is None or not halts_only(control, UNREACHABLE_ONLY) or open_until is None or moment >= open_until:
        return None
    return record


def self_reopens(control):
    """The well-formed records of the gate's self re-opens, oldest first."""
    records = control.get('self_reopens')
    return [record for record in records if isinstance(record, dict) and _moment_of(record.get('at')) is not None
            and _moment_of(record.get('halted_at')) is not None and _int_in(record.get('step'), 0, 2 ** 31)] \
        if isinstance(records, list) else []


def start_trials(control, moment):
    """At the halt itself: its trial record, when every failure of the streak was a provably unsent call and the day's
    website re-opens are not used up. The first trial is due after the first gap, or after the gap the last self re-open had
    reached when that was less than TRIAL_FLAP_SECONDS ago (a vendor that comes and goes)."""
    control.pop('trial', None)
    if not all_unreached(control) or web_reopens_today(control, bucharest_day(moment)) >= WEB_REOPEN_DAY_LIMIT:
        return
    last = self_reopens(control)[-1:]
    recent = last and timedelta(0) <= moment - _moment_of(last[0]['at']) < timedelta(seconds=TRIAL_FLAP_SECONDS)
    step = last[0]['step'] if recent else 0
    control['trial'] = {'halted_at': control['halted_at'], 'step': step, 'asked': 0,
                        'next_at': iso(moment + timedelta(seconds=trial_gap(step))), 'last_at': None, 'last_result': None}


def note_trial(control, entry, result, moment):
    """What came of a trial, on the record of the halt it was sent for (another halt's record is left alone)."""
    record = trial_record(control)
    if record is not None and entry.get('trial_of') == record['halted_at']:
        record.update(last_at=iso(moment), last_result=result)
    if sent_to_clear(control, entry) and check_record(control) is not None:
        control['check'].update(last_at=iso(moment), last_result=result)


def trial_due(control, moment):
    """Whether the gate's own next call is due and none is out: the current halt's next trial; at the last count before the
    halt, the call that settles it; below that, while no call at all is out, the one that clears the count. A time further
    ahead than the longest gap (the clock was set back) is due too."""
    if any(entry_id.startswith((TRIAL_ENTRY_PREFIX, PROBE_ENTRY_PREFIX)) for entry_id in control['in_flight']):
        return False
    record = trial_record(control)
    if record is not None:
        next_at, longest = _moment_of(record['next_at']), TRIAL_GAPS_SECONDS[-1]
    elif at_last_count(control) or clearable(control) and not control['in_flight']:
        next_at, longest = check_at(control, moment), check_gaps(control)[-1]
    else:
        return False
    if next_at is None:
        return False
    left = (next_at - moment).total_seconds()
    return left <= 0 or left > longest


def check_gaps(control):
    return CLEAR_GAPS_SECONDS if clearable(control) else CHECK_GAPS_SECONDS


def check_at(control, moment):
    """When the gate's own next call for the count it stands at is due; None after an answer to a clearing one that the gate
    could not take: the next call of a caller settles that count."""
    counted, asked = _moment_of(control.get('unsent_counted_at')), check_record(control)
    if asked is not None:
        return None if asked['last_result'] == 'odd_answer' else _moment_of(asked['next_at'])
    return counted + timedelta(seconds=check_gaps(control)[0]) if counted is not None else moment


def check_record(control):
    """The control file's 'check': the calls the gate sent for the count it stands at, or None before the first."""
    record = control.get('check')
    return record if (isinstance(record, dict) and set(record) == {'counted_at', 'step', 'next_at', 'last_at', 'last_result'}
                      and (record['last_at'] is None or _moment_of(record['last_at']) is not None)
                      and (record['last_result'] is None or record['last_result'] in TRIAL_RESULTS)
                      and record['counted_at'] == control.get('unsent_counted_at') and _int_in(record['step'], 1, 2 ** 31)
                      and _moment_of(record['next_at']) is not None) else None


def trial_refusal(control, on_disk, moment, slots, host, platform):
    """The one judge of the gate's own trial call, or None when it may go on: asked under the exclusive lock before the
    trial is reserved, and again before its answer opens the gate. on_disk: (GO, hash) as go_on_disk read it now."""
    if trial_record(control) is None and not at_last_count(control) and not clearable(control):
        return 'TRIAL_NOT_OFFERED'
    if control['state'] == 'halted' and not halts_only(control, UNREACHABLE_ONLY):
        return 'TRIAL_OTHER_HALT'
    if not go_is_activated(control, on_disk, host, platform):
        return 'TRIAL_GO_CHANGED'
    if not inside_window(control, moment, host):
        return 'TRIAL_WINDOW_ENDED'
    if slots is None or not slots_serving(control, slots):
        return 'TRIAL_SERVER_STOPPING'
    return None


def reserve_trial(private, go, go_sha, input, reserved, row, host, platform, now, prices, slots):
    """Lock, judge the trial (trial_refusal, trial_due), move the next one's time on and write the pending hold, unlock:
    whatever happens to this trial, no other is due before the next gap has passed. A trial must fit today's pot; when it does
    not, only its time moves on."""
    read_closed_ids_ahead(private, now)
    with TeamStore(private) as store:
        control, moment = store.control(), current(now)
        refusal = trial_refusal(control, (go, go_sha), moment, slots, host, platform)
        if refusal is not None:
            raise SafetyError(refusal)
        if not trial_due(control, moment):
            raise SafetyError('TRIAL_NOT_DUE')
        day = bucharest_day(moment)
        ledger, record, entry_id = store.ledger(day), trial_record(control), entry_id_of(go, input, trial=True)
        if record is not None:
            record['step'] += 1
            record['next_at'] = iso(moment + timedelta(seconds=trial_gap(record['step'])))
        else:
            asked = check_record(control)
            step = asked['step'] + 1 if asked is not None else 1
            counted = control['unsent_counted_at'] = control.get('unsent_counted_at') or iso(moment)
            gaps = check_gaps(control)
            control['check'] = {'counted_at': counted, 'step': step, 'next_at': iso(moment + timedelta(seconds=gaps[min(step, len(gaps) - 1)])),
                                'last_at': asked['last_at'] if asked is not None else None,
                                'last_result': asked['last_result'] if asked is not None else None}
        if day_spend(ledger) + reserved > Decimal(go['daily_budget_usd']):
            (record if record is not None else control['check']).update(last_at=iso(moment), last_result='no_room')
            store.save_control(control)
            raise SafetyError('TRIAL_NO_ROOM')
        if record is not None:
            record['asked'] += 1
        grow_day_count(control, 'trials', day)
        write_reservation(store, control, ledger, entry_id, go, input, reserved, row, prices, moment, 0,
                          {'trial': True, **({'trial_of': record['halted_at']} if record is not None
                                             else {'clear_of' if clearable(control) else 'check_of': control['unsent_counted_at']})})
        return entry_id, day


def open_after_trial(go_path, slots, host, platform):
    """What record_settlement asks once a trial was answered normally: clear the count it was sent for, or re-open
    the gate, when trial_refusal finds nothing against it now and the halt is the one the trial was sent for. The unsent streak starts again; the counts that are not
    about reaching the vendor (answers not handed over, refused or lost calls, replies without a cost) stay as they are, as
    nobody has looked at them."""
    def opened(control, entry, moment):
        if sent_for_last_count(control, entry) or sent_to_clear(control, entry):
            clear_last_count(control)
            return 'count_cleared'
        record = trial_record(control)
        if record is None or entry.get('trial_of') != record['halted_at'] \
                or trial_refusal(control, go_on_disk(go_path), moment, slots, host, platform) is not None:
            return None
        records = self_reopens(control) + [{'at': iso(moment), 'halted_at': control['halted_at'], 'step': record['step'],
                                            'asked': record['asked']}]
        control.update(state='active', last_halt_reason=control['reason'], reason=None, unsent_streak=0,
                       self_reopens=records[-MAX_SELF_REOPEN_RECORDS:])
        for name in ('trial', 'unreached', 'check'):
            control.pop(name, None)
        return 'reopened'
    return opened


def trial_request(go, control, moment):
    """The trial's envelope: the profile's probe body (a fixed text of the helper's own code) for the enabled model with the
    smallest hold, one that is not cooling off before one that is."""
    profile = profile_of(go['provider'])
    choices = []
    for model in go['enabled_models']:
        row = profile.rows[model]
        raw = json.dumps(profile.probe_body(row), ensure_ascii=False, separators=(',', ':'))
        size = len(raw.encode())
        held = reservation_for(size, trial_row(row), profile.reservation_prices(row, moment, size))
        choices.append((cooling_wait(control, model, moment) is not None, held, model, raw))
    _cooling, held, _model, raw = min(choices)
    return {'scope_id': go['scope_id'], 'operationId': 'trial-%x' % time.time_ns(), 'requestBody': raw,
            'requestSha256': sha_bytes(raw.encode()), 'reservedUsd': str(held)}


def run_trial(private, go_path, slots, *, dispatch=None, key_loader=None, host=None, platform=None, now=None):
    """One look for a trial that is due, and the trial itself when one is. Returns what came of it (TRIAL_RESULTS), or None
    when none was sent. The first read takes the shared lock only and nothing else; the judge decides under the exclusive one."""
    now = now or helper.utc_now
    host, platform = host or socket.gethostname(), platform or sys.platform
    with TeamStore(private, shared=True) as store:
        control, moment = store.control(), current(now)
    if not trial_due(control, moment):
        return None
    on_disk = go_on_disk(go_path)
    if on_disk is None or trial_refusal(control, on_disk, moment, slots, host, platform) is not None:
        return None
    outcome = {}
    try:
        execute_request(private, go_path, trial_request(on_disk[0], control, moment), peer_uid=0, slots=slots, dispatch=dispatch,
                        key_loader=key_loader, host=host, platform=platform, now=now, slot_wait=0, trial=True,
                        on_settled=outcome.update)
        if outcome.get('reopened'):
            log_event({'event': 'preview_provider_gate_reopened_itself', 'provider': on_disk[0]['provider'],
                       'reason': control['reason'], 'halted_at': control['halted_at'], 'trials_asked': control['trial']['asked'] + 1})
        return 'answered'
    except CallNotSent as unsent:
        return 'not_reached' if str(unsent) == 'PROVIDER_NOT_REACHED' else 'refused'
    except ChargeBookedMax:
        return 'charge_unknown'
    except OutcomeRecorded:
        return 'odd_answer'
    except SafetyError as refusal:
        return 'no_room' if str(refusal) == 'TRIAL_NO_ROOM' else None


class Trials:
    """serve's own trial calls: the accept loop asks at each poll (poll), and at most one thread at a time looks for a trial
    that is due and makes it, so the loop never waits. close waits for one that is out: it settles, and a server that is
    stopping opens nothing."""

    def __init__(self, look, slots, clock=time.monotonic, look_seconds=None):
        self.look, self.slots, self.clock = look, slots, clock
        self.look_seconds = TRIAL_LOOK_SECONDS if look_seconds is None else look_seconds
        self._at, self._thread = None, None

    def poll(self):
        if self.slots.tripped or self._thread is not None and self._thread.is_alive() \
                or self._at is not None and self.clock() - self._at < self.look_seconds:
            return
        self._at = self.clock()
        self._thread = threading.Thread(target=self._once, name='trial-call')
        self._thread.start()

    def _once(self):
        try:
            self.look()
        except Exception as error:  # noqa: BLE001 - a look that fails changes nothing; the next one comes
            log_event({'event': 'preview_provider_trial_look_failed', 'error_class': type(error).__name__})

    def close(self):
        if self._thread is not None:
            self._thread.join()


def settle_or_halt(private, entry_id, day, changes, halt_reason, budget, now, slots, open_again=None):
    try:
        return record_settlement(private, entry_id, day, changes, halt_reason, budget, now, open_again)
    except BaseException:
        # The pending hold stays in the ledger and in flight; serve start books it at its reservation.
        # This server reserves nothing more, even when the halt below cannot be written either.
        slots.trip()
        try:
            halt(private, 'settlement_failure', now=now, entry_id=entry_id)
        except BaseException:
            pass
        raise SafetyError('SETTLEMENT_FAILED') from None


def bounded_accounting(accounting):
    # Every stored amount stays short, so settlements always fit the day ledger's headroom.
    if any(isinstance(value, str) and len(value) > 64 for name, value in accounting.items() if name != 'cost_basis'):
        return {'usage_valid': False, 'oversized_accounting': True, 'guard_charge_usd': None}
    return accounting


class CallSlots:
    """One server's call slots, plus its trip: after a failed settlement or a failed halt this
    process reserves nothing more until it is restarted (restart recovery then deals with the
    interrupted entry: recover_interrupted). LG-B: final_writer_limit of the slots (the GO's max_final_writer_calls, 0: none) may hold a
    final-writer call at once."""

    def __init__(self, limit, final_writer_limit=0):
        self.limit = limit
        self.final_writer_limit = final_writer_limit
        self._semaphore = threading.BoundedSemaphore(limit)
        self._final_writer = threading.BoundedSemaphore(final_writer_limit) if final_writer_limit > 0 else None
        self.tripped = False

    def trip(self):
        self.tripped = True

    def acquire(self, wait):
        return self._semaphore.acquire(timeout=wait)

    def release(self):
        self._semaphore.release()

    def acquire_final_writer(self, wait):
        return self._final_writer is not None and self._final_writer.acquire(timeout=wait)

    def release_final_writer(self):
        self._final_writer.release()


def execute_request(private, go_path, input, *, peer_uid, slots, dispatch=None, key_loader=None, host=None,
                    platform=None, now=None, slot_wait=SLOT_WAIT_SECONDS, cancelled=None, on_reserved=None,
                    probe=False, on_settled=None, kept=None, on_taken=None, on_keepable=None, trial=False):
    """One paid call. probe is only ever passed by probe() (root, checked there): it allows a
    reviewed model the GO does not enable and root as the caller; everything else is the same.
    trial is only ever passed by run_trial (this server itself, no caller): the call is reserved by reserve_trial instead of
    reserve_call, has its own deadline, and a normal answer re-opens the gate (open_after_trial).

    kept (serve's KeptAnswers, under a GO that sets keep_untaken_answers): a request whose scope, exact bytes and model
    are those of a kept answer is answered with it (take_kept), and on_taken gets that answer, so the handler can put it
    back if its own hand-over fails. Otherwise, for a request marked keepUntaken whose reply settles normally,
    on_keepable gets the reply's key (scope, request SHA-256, model) before the reply is returned, so the handler can
    keep the reply if it cannot be written."""
    accepted = time.monotonic()
    now = now or helper.utc_now
    go, go_sha = load_go(go_path)
    profile = profile_of(go['provider'])
    outgoing, reserved, row, prices = validate_request(input, go, probe=probe, moment=current(now), trial=trial)
    # validate_request accepted these exact bytes, so they parse; its reservation already priced the write.
    cache_write = cache_write_of(profile, json.loads(input['requestBody']))
    host, platform = host or socket.gethostname(), platform or sys.platform
    if platform != 'linux' or host != go['target_host'] or type(peer_uid) is not int \
            or not (peer_uid in go['allowed_peer_uids'] or (probe or trial) and peer_uid == 0):
        raise SafetyError('EXECUTION_AUTHORITY_REFUSED')
    if slots.limit != go['max_concurrent_calls'] or getattr(slots, 'final_writer_limit', 0) != final_writer_slots(go):
        raise SafetyError('SERVE_RESTART_REQUIRED')
    keeping = kept is not None and not probe and keeps_untaken_answers(go)
    kept_key = (input['scope_id'], input['requestSha256'], row.model)
    if keeping and not slots.tripped:
        taken = take_kept(private, go, go_sha, kept, kept_key, host, now, input['operationId'])
        if taken is not None:
            if on_taken is not None:
                on_taken(taken)
            return dict(taken.reply, kept=True)
    # LG-B (fix round 1): a final writer first takes one of the GO's final-writer slots, waiting for it while it holds
    # nothing, and only then a general slot; either refusal is unbilled, like a full gate. No deadlock: only a final
    # writer ever waits on the final-writer slots, and it does so before it holds a general slot, so no holder of a
    # general slot ever waits on them (the one wait while holding something is a final writer's wait for a general
    # slot, which every holder frees without waiting on anything). And a waiting final writer never keeps a standard
    # call out of a general slot.
    final_writer_held = False
    if request_tier(input) == 'FINAL_WRITER':
        if not slots.acquire_final_writer(slot_wait):
            raise SafetyError('CONCURRENCY_LIMIT_REACHED')
        final_writer_held = True
    general_held = False
    try:
        general_held = slots.acquire(slot_wait)
    finally:
        if final_writer_held and not general_held:
            slots.release_final_writer()
    if not general_held:
        raise SafetyError('CONCURRENCY_LIMIT_REACHED')
    try:
        if cancelled is not None and cancelled():
            raise SafetyError('CALLER_CANCELED_BEFORE_DISPATCH')
        key = (key_loader or helper.read_key)(private)
        # A key of another shape (another provider's key put in this gate's folder) is never sent.
        key_pattern = getattr(profile, 'key_pattern', None)
        if key_pattern is not None and not (isinstance(key, str) and re.fullmatch(key_pattern, key)):
            raise SafetyError('KEY_SHAPE_INVALID')
        if slots.tripped:
            raise SafetyError('AUTHORITY_STOPPED')
        # The keyword only when it is True, as for the profile calls: every other call keeps its old shape.
        entry_id, day = (reserve_trial(private, go, go_sha, input, reserved, row, host, platform, now, prices, slots) if trial
                         else reserve_call(private, go, go_sha, input, reserved, row, host, peer_uid, now, probe, prices,
                                           **({'cache_write': True} if cache_write else {})))
        if on_reserved is not None:
            on_reserved(entry_id)
        budget, started = Decimal(go['daily_budget_usd']), time.monotonic()
        event = {'event': 'preview_provider_trial_call' if trial else 'preview_provider_paid_post',
                 'operation_id': input['operationId'], 'day': day}
        try:
            # The upstream timeout is what remains after the slot wait and the reservation lock.
            deadline = TRIAL_DEADLINE_SECONDS if trial else CALL_DEADLINE_SECONDS
            send = dispatch or helper.HttpsTransport(timeout=max(1.0, deadline - (time.monotonic() - accepted)),
                                                     profile=profile, path=profile.path_for(row))
            try:
                status, raw_response = send(outgoing, key)
            except helper.RequestNotSent:
                raise
            except BOOKABLE_TRANSPORT_FAILURES as failure:
                # Owner ruling 2026-10-12: sent, then the connection failed or timed out (no reply read).
                raise _FailedAfterSend(type(failure).__name__) from None
            raw_response = raw_response if isinstance(raw_response, dict) else {}
            # 2026-10-12: what the transport kept of the answer's headers (Retry-After, rate-limit header names).
            kept_headers = getattr(send, 'vendor_headers', None)
            # Owner ruling 5 (2026-10-10): a refusal the profile proves unbilled (DeepInfra: a 429
            # with an error and no usage, choices or cost anywhere) counts as not sent. It is judged
            # on the RAW reply: redaction drops whole subtrees (headers, secrets), which could hide a
            # billing field. A hook that fails lands in the uncertain branch below, as any doubt does.
            unbilled = profile.unbilled_refusal(status, raw_response)
            # Review 2026-10-12: only a busy refusal cools the model off; any other unbilled error
            # (Anthropic's 400/404/413/500) grows the unsent streak instead, as before gate v4.
            busy = bool(unbilled) and profile.busy_refusal(status, raw_response) is True
            response = helper.redact(raw_response, key, profile.redaction_patterns)
            if unbilled:
                raise UnbilledRefusal(status, busy, vendor_refusal_facts(response, kept_headers, current(now)))
            # Owner ruling 2026-10-15: a server error the profile finds without any billing field (DeepInfra's
            # 5xx, judged on the RAW reply as above) is booked at the reservation, as a connection that failed
            # after the send is. A profile without the hook (Anthropic) is unchanged; a hook that fails halts.
            bookable = getattr(profile, 'bookable_server_error', None)
            if bookable is not None and bookable(status, raw_response) is True:
                raise _FailedAfterSend(http_status=status, facts=vendor_refusal_facts(response, kept_headers, current(now)))
        except (helper.RequestNotSent, UnbilledRefusal) as unsent:
            try:
                # Unsent: no entry kept. Unbilled: kept at $0 on the record, and cools its model off.
                outcome = (release_unbilled(private, entry_id, day, unsent.status, now, unsent.busy, unsent.facts)
                           if isinstance(unsent, UnbilledRefusal) else release_unsent(private, entry_id, day, now))
            except BaseException:
                # The hold could not be released: treat it exactly like an uncertain call.
                outcome = settle_or_halt(private, entry_id, day, {
                    'state': 'uncertain', 'held_usd': str(reserved), 'reason': 'release_failure',
                    'elapsed_seconds': round(time.monotonic() - started, 6)}, 'uncertain_charge', budget, now, slots)
                log_event({**event, 'status': 'uncertain', **outcome})
                raise OutcomeRecorded('NEW_CHARGE_UNCERTAIN') from None
            refused = isinstance(unsent, UnbilledRefusal)
            log_event({**event, 'status': 'not_sent', 'reason': 'unbilled_refusal' if refused else 'not_reached',
                       **({'vendor_busy': unsent.busy, **unsent.facts} if refused else {}), **outcome})
            if not refused:
                raise CallNotSent('PROVIDER_NOT_REACHED') from None
            raise CallNotSent('PROVIDER_REFUSED_UNBILLED' if unsent.busy else 'PROVIDER_ERROR_UNBILLED') from None
        except _FailedAfterSend as failed:
            # The reservation bounds the bill: book it as the charge and keep the gate active (no halt reason).
            # A settlement that cannot be written still halts (settle_or_halt), as for any call.
            outcome = settle_or_halt(private, entry_id, day, {
                'state': BOOKED_MAX, 'held_usd': str(reserved), 'reason': failed.reason, **failed.details,
                'elapsed_seconds': round(time.monotonic() - started, 6)},
                None, budget, now, slots)
            log_event({**event, 'model': row.model, 'status': BOOKED_MAX, 'alert': 'charge_booked_at_reservation',
                       'booked_usd': str(reserved), 'reason': failed.reason, **failed.details, **outcome})
            raise ChargeBookedMax('PROVIDER_CHARGE_BOOKED_MAX') from None
        except BaseException as error:
            outcome = settle_or_halt(private, entry_id, day, {
                'state': 'uncertain', 'held_usd': str(reserved), 'reason': 'transport_failure',
                'error_class': type(error).__name__, 'elapsed_seconds': round(time.monotonic() - started, 6)},
                'uncertain_charge', budget, now, slots)
            log_event({**event, 'status': 'uncertain', **outcome})
            raise OutcomeRecorded('NEW_CHARGE_UNCERTAIN') from None
        elapsed = round(time.monotonic() - started, 6)
        try:
            changes, halt_reason, charge, reply = assess_reply(status, response, reserved, elapsed, profile, row,
                                                               current(now), cache_write=cache_write)
        except BaseException:
            # Paid but unaccountable: keep the full hold and stop, as for a transport failure.
            changes, halt_reason, charge, reply = ({'state': 'uncertain', 'held_usd': str(reserved),
                                                    'reason': 'accounting_failure', 'elapsed_seconds': elapsed},
                                                   'uncertain_charge', None, None)
        # Owner answer M3 (2026-10-15; OVERVIEW B-3; rulings R1-R3, 2026-10-16): a paid reply whose usage or cost is
        # unreported is booked at its reservation when the profile's optional bookable_unreported finds the reservation
        # bounds it (judged on the RAW reply, as above, with its accounting): settled_reserved_max, reason
        # charge_unreported, no halt. Anything that may bill above the list price still halts; a hook that fails halts.
        # Controller ruling (Task 4b review, 2026-10-16): only a reply that names no model or exactly this call's model
        # (read as for provider_error_or_model_identity: profile.reply_model) is booked; another model may bill above
        # this row's prices, so it keeps halting (uncertain_charge) as before M3.
        if halt_reason == 'uncertain_charge' and changes.get('reason') == 'usage_or_cost_unreported':
            unreported = getattr(profile, 'bookable_unreported', None)
            try:
                bookable = (unreported is not None and profile.reply_model(raw_response) in (None, row.model)
                            and unreported(status, raw_response, changes['accounting'], reserved) is True)
            except BaseException:
                bookable = False
                changes = {**changes, 'reason': 'accounting_failure'}
            if bookable:
                changes = {**changes, 'state': BOOKED_MAX, 'held_usd': str(reserved), 'reason': 'charge_unreported'}
                outcome = settle_or_halt(private, entry_id, day, changes, None, budget, now, slots)
                log_event({**event, 'model': row.model, 'status': BOOKED_MAX, 'alert': 'charge_booked_at_reservation',
                           'booked_usd': str(reserved), 'reason': 'charge_unreported', 'http_status': changes['http_status'],
                           'elapsed_seconds': elapsed, **outcome})
                if on_settled is not None:  # The probe still prints what it measured.
                    on_settled({'changes': changes, 'halt_reason': None, 'response': response, 'row': row, **outcome})
                raise ChargeBookedMax('PROVIDER_CHARGE_BOOKED_MAX')
        # A profile may say why the vendor refused the call (NAMED_REFUSAL_HALTS, judged on the RAW reply): the key itself
        # (Amazon Bedrock's, NanoGPT's and OpenAI's 401 and 403), or no credit left (NanoGPT's 402). The call halts exactly as
        # before; only the halt's name says what root must fix.
        if halt_reason == 'uncertain_charge':
            for hook_name, named in NAMED_REFUSAL_HALTS:
                hook = getattr(profile, hook_name, None)
                try:
                    if hook is not None and hook(status, raw_response) is True:
                        halt_reason = named
                        break
                except BaseException:
                    pass  # A hook that fails changes nothing: the halt keeps its name.
        # A refusal of the request itself that names no bill (helper.refused_without_bill, on the RAW reply: a 4xx other
        # than 401, 402, 403, 407 and 429) and no other model than this call's: booked at its reservation, which bounds
        # any bill, with reason vendor_refused_request, its HTTP status and the vendor's short facts; no halt reason, so
        # the gate carries on until record_settlement counts the day's third refused or lost call. A failure while
        # judging it keeps the halt.
        if halt_reason == 'uncertain_charge' and changes.get('reason') == 'usage_or_cost_unreported':
            try:
                refused = (helper.refused_without_bill(status, raw_response) is True
                           and profile.reply_model(raw_response) in (None, row.model))
                facts = vendor_refusal_facts(response, kept_headers, current(now)) if refused else None
            except BaseException:
                refused = False
            if refused:
                changes = {**changes, 'state': BOOKED_MAX, 'held_usd': str(reserved), 'reason': REFUSED_REQUEST_REASON,
                           **facts}
                outcome = settle_or_halt(private, entry_id, day, changes, None, budget, now, slots)
                log_event({**event, 'model': row.model, 'status': BOOKED_MAX, 'alert': 'charge_booked_at_reservation',
                           'booked_usd': str(reserved), 'reason': REFUSED_REQUEST_REASON,
                           'http_status': changes['http_status'], **facts, 'elapsed_seconds': elapsed, **outcome})
                if on_settled is not None:  # The probe still prints what it measured.
                    on_settled({'changes': changes, 'halt_reason': None, 'response': response, 'row': row, **outcome})
                raise ChargeBookedMax('PROVIDER_CHARGE_BOOKED_MAX')
        outcome = settle_or_halt(private, entry_id, day, changes, halt_reason, budget, now, slots,
                                 **({'open_again': open_after_trial(go_path, slots, host, platform)} if trial else {}))
        # The outcome names the halt record_settlement settled into, when one did (it overrides the one given here).
        log_event({**event, 'model': row.model, 'status': changes['state'], 'halt_reason': halt_reason,
                   'guard_charge_usd': charge, 'elapsed_seconds': elapsed, **outcome})
        if on_settled is not None:
            on_settled({'changes': changes, 'halt_reason': halt_reason, 'response': response, 'row': row, **outcome})
        if charge is None:
            raise OutcomeRecorded('NEW_CHARGE_UNCERTAIN')
        if halt_reason is not None:
            # Opaque to the caller (STOPPED): this call was reserved and sent. AUTHORITY_HALTED is
            # only ever the state check before a reservation.
            raise OutcomeRecorded('SETTLED_INTO_HALT')
        # Settled normally, with its real charge on the record: a debate's answer may be kept if it cannot be handed over.
        if keeping and input.get('keepUntaken') is True and on_keepable is not None:
            on_keepable(kept_key)
        return reply
    finally:
        slots.release()  # In reverse: the general slot, then the final-writer slot.
        if final_writer_held:
            slots.release_final_writer()


def bounded_model_name(value):
    """What a reply named as its model, kept short in the ledger (any other value is recorded as None)."""
    return value if isinstance(value, str) and len(value) <= 128 else None


def assess_reply(status, response, reserved, elapsed, profile, row, moment, cache_write=False):
    """Ledger changes, halt reason, guard charge and caller reply for one redacted provider reply.
    Settled at the profile's prices for this row and moment (recorded in the entry); the reply
    must name this call's own model, not just any reviewed or enabled one. Only a call that asked for
    a cache write is settled with cache_write=True (its reply's cache tokens are then understood)."""
    accounting = bounded_accounting(profile.account(response, row, moment, cache_write=True) if cache_write
                                    else profile.account(response, row, moment))
    charge = accounting.get('guard_charge_usd')
    named = profile.reply_model(response)
    changes = {'accounting': accounting, 'elapsed_seconds': elapsed, 'http_status': status if type(status) is int else None,
               'reply_model': bounded_model_name(named),
               'settle_input_usd_per_m': accounting.get('input_usd_per_m'),
               'settle_output_usd_per_m': accounting.get('output_usd_per_m')}
    if charge is None or accounting.get('usage_valid') is not True:
        # A reported cost alone is not usage: without valid token counts the charge is uncertain.
        # With both, the guard charge is the larger of the token list price and the reported cost.
        changes.update(state='uncertain', held_usd=str(reserved), reason='usage_or_cost_unreported')
        return changes, 'uncertain_charge', None, None
    amount = Decimal(charge)
    changes.update(state='settled', held_usd=str(amount), overrun_usd=str(max(Decimal(0), amount - reserved)))
    if amount > reserved:
        halt_reason = 'charge_overrun'
    elif status != 200 or named != row.model:
        halt_reason = 'provider_error_or_model_identity'
    else:
        halt_reason = None
    # ASCII escapes keep any lone surrogate in a provider reply encodable all the way to the caller.
    return changes, halt_reason, charge, {'status': status, 'body': json.dumps(response, ensure_ascii=True, default=str)}


NANO_USD = Decimal('0.000000001')  # /remaining's amounts: the app parses at most 9 decimals.


def nano_text(amount, rounding):
    """Plain decimal text with at most 9 decimals; only an amount with more is rounded (as told)."""
    if amount.as_tuple().exponent < -9:
        amount = amount.quantize(NANO_USD, rounding=rounding)
    return format(amount, 'f')


def remaining_input_valid(input):
    """{"scope_id": s}, with (V4 start step, Task 6) "daily_pot": true, with "keeps_untaken": true (KeptAnswers), or
    both; each of the two only as true itself."""
    if not isinstance(input, dict) or not isinstance(input.get('scope_id'), str):
        return False
    asks = set(input) - {'scope_id'}
    return asks <= {'daily_pot', 'keeps_untaken'} and all(input[name] is True for name in asks)


def slots_serving(control, slots):
    """Whether this server still reserves under the limits the state was activated with: it is not stopping or tripped,
    and its call slots are the activated ones (a concurrency change waits for a restart)."""
    limits = control['limits']
    return (not slots.tripped and slots.limit == limits['max_concurrent_calls']
            and getattr(slots, 'final_writer_limit', 0) == limits.get('max_final_writer_calls', 0))


def calls_open(control, moment, go_current, slots):
    """window_open of /remaining and /state: a call could be reserved right now, money and count apart. The state is
    active, the window has not run out, the GO on disk is the one activated (go_current), this server serves (slots_serving;
    no server given: yes), and no probe id is in flight: a probe that is running, or one left by a probe that died, makes
    the next reservation wait or halt (interrupted_probe), so no debate should start into that."""
    serving = slots is None or slots_serving(control, slots)
    serving = serving and not any(entry_id.startswith(PROBE_ENTRY_PREFIX) for entry_id in control['in_flight'])
    return bool(window_open(control, moment) and go_current and serving)


def remaining_snapshot(private, go_path, slots=None, now=None):
    """(scope_id, allowed peer uids, reply) for POST /remaining: what is left today, read-only
    (shared lock; no file is created or written; the key is never read). The uids are those of the
    GO on disk now (none if it does not load), as /complete re-checks them on every call.

    window_open says whether a call could be reserved right now apart from money and count: the
    state is active, the window has not run out, the GO on disk is the one activated, and this
    server has not stopped reserving (a stop, a trip, or a concurrency change awaiting restart).
    """
    now = now or helper.utc_now
    with TeamStore(private, shared=True) as store:
        control = store.control()
        moment = current(now)
        ledger = store.ledger(bucharest_day(moment))
    try:
        go, go_sha = load_go(go_path)
        go_current, allowed = go_sha == control['go_sha256'], frozenset(go['allowed_peer_uids'])
    except SafetyError:
        go, go_current, allowed = None, False, frozenset()
    limits = control['limits']
    budget, spend = Decimal(limits['daily_budget_usd']), day_spend(ledger)
    profile = profile_of(control['provider'])
    if profile is None or not all(model in profile.rows for model in control['enabled_models']):
        raise SafetyError('REMAINING_UNAVAILABLE')  # The state names a row this code no longer reviews.
    reply = {
            'state': control['state'], 'window_open': calls_open(control, moment, go_current, slots),
            # The app reads amounts as exact nano-USD (at most 9 decimals). A provider's reported cost
            # can carry more, so what is left is rounded DOWN and the largest hold UP: never in the
            # app's favour.
            'remaining_usd': nano_text(max(Decimal(0), budget - spend), ROUND_FLOOR),
            'remaining_calls': max(0, limits['max_paid_posts_per_day'] - paid_posts(ledger)),
            'max_concurrent_calls': limits['max_concurrent_calls'],
            'largest_reservation_usd': nano_text(largest_reservation(profile, control['enabled_models']), ROUND_CEILING),
            'enabled_models': list(control['enabled_models'])}
    # LG-B: only a state activated with a GO that names max_final_writer_calls answers its final-writer room.
    if limits.get('max_final_writer_calls', 0) > 0:
        reply['largest_final_writer_reservation_usd'] = nano_text(
            largest_final_writer_reservation(profile, control['enabled_models']), ROUND_CEILING)
        reply['final_writer_max_in_flight'] = limits['max_final_writer_calls']
    # V4 start step, Task 6: the day's pot, kept in the one read and answered only to a request that asks for it
    # (remaining_answer); rounded DOWN like what is left, never in the app's favour.
    reply['daily_pot_usd'] = nano_text(budget, ROUND_FLOOR)
    # Whether a debate's call may carry keepUntaken here: the GO on disk, the one activated, switches keeping on. Answered
    # only to a request that asks, so an older app reads today's reply.
    reply['keeps_untaken_answers'] = bool(go_current and keeps_untaken_answers(go))
    return control['scope_id'], allowed, reply


def remaining_answer(snapshot, input, uid):
    scope_id, allowed, reply = snapshot
    if uid is not None and uid not in allowed:
        raise SafetyError('IPC_REQUEST_REFUSED')
    if input['scope_id'] != scope_id:
        raise SafetyError('REMAINING_REQUEST_INVALID')
    # V4 start step, Task 6: a plain request gets today's reply, without the pot; the same for whether answers are kept.
    left_out = {name for name, asked in (('daily_pot_usd', 'daily_pot'), ('keeps_untaken_answers', 'keeps_untaken'))
                if input.get(asked) is not True}
    return {key: value for key, value in reply.items() if key not in left_out}


def remaining_report(private, go_path, input, slots=None, now=None, uid=None):
    """One /remaining answer for exactly {"scope_id": <this state's scope>}, or that plus "daily_pot": true and/or
    "keeps_untaken": true (and, with uid, a peer the GO on disk allows); anything else refuses."""
    if not remaining_input_valid(input):
        raise SafetyError('REMAINING_REQUEST_INVALID')
    return remaining_answer(remaining_snapshot(private, go_path, slots, now), input, uid)


class RemainingAnswers:
    """serve's /remaining: the state is read at most once per REMAINING_MIN_SECONDS, by one thread
    at a time, and every answer in between reuses that read (or its refusal). So a peer asking in a
    loop, even on every connection slot, cannot keep the shared lock held and starve the exclusive
    lock that reservations, settlements and halts need. The input is checked on every request."""

    def __init__(self, private, go_path, slots, min_seconds=None, clock=time.monotonic, now=None):
        self.private, self.go_path, self.slots, self.clock, self.now = private, go_path, slots, clock, now
        self.min_seconds = REMAINING_MIN_SECONDS if min_seconds is None else min_seconds
        self._lock, self._at, self._snapshot = threading.Lock(), None, None

    def __call__(self, input, uid=None):
        if not remaining_input_valid(input):
            raise SafetyError('REMAINING_REQUEST_INVALID')
        with self._lock:
            if self._at is None or self.clock() - self._at >= self.min_seconds:
                try:
                    self._snapshot = remaining_snapshot(self.private, self.go_path, self.slots, self.now)
                except SafetyError:
                    self._snapshot = None
                self._at = self.clock()
            snapshot = self._snapshot
        if snapshot is None:
            raise SafetyError('REMAINING_UNAVAILABLE')
        return remaining_answer(snapshot, input, uid)


def _moment_of(text):
    """The timezone-aware time an ISO text the gate wrote names, or None when it names none."""
    try:
        moment = datetime.fromisoformat(text)
    except (TypeError, ValueError):
        return None
    return moment if moment.tzinfo is not None else None


def _reason_in(reason, reasons):
    return isinstance(reason, str) and reason in reasons


def current_halt_index(control):
    """Where the halt that stopped this halted gate sits in its history: the first event with the control file's reason
    and halted_at (the event _halt appended when it turned the state to halted). None when the history is not a list or
    no event matches. Callers ask only about a halted state."""
    halts = control.get('halts')
    if not isinstance(halts, list):
        return None
    for index, event in enumerate(halts):
        if isinstance(event, dict) and event.get('reason') == control.get('reason') \
                and event.get('at') == control.get('halted_at'):
            return index
    return None


def last_web_reopen(control):
    """The time of the latest website re-open the control file keeps ('reopens'), or None."""
    records = control.get('reopens')
    times = [_moment_of(record.get('at')) for record in records if isinstance(record, dict)] \
        if isinstance(records, list) else []
    times = [moment for moment in times if moment is not None]
    return max(times) if times else None


def halts_reopenable(control):
    """Whether no money is in doubt in any halt a website re-open would clear (halts_only, REOPENABLE_REASONS)."""
    return halts_only(control, REOPENABLE_REASONS)


def halts_only(control, reasons):
    """Whether the current reason, and every event of the history recorded since the later of the last activate and the last
    website re-open, are among `reasons`. A later
    event may name a money halt although the first reason stands while halted (a call in flight settling over the pot).

    Judged by time (an event whose time cannot be read counts as recent), and also by place: every event from the current
    halt's own place in the history on (they were all written after it), so a clock stepped back cannot hide one. A history
    that is not a list, does not hold the current halt, holds anything but events, or dropped events (halts_dropped above
    0) refuses: it cannot show that nothing else happened."""
    dropped = control.get('halts_dropped', 0)
    if not _reason_in(control.get('reason'), reasons) or type(dropped) is not int or dropped != 0:
        return False
    start = current_halt_index(control)  # None also for a history that is not a list.
    if start is None:
        return False
    halts = control['halts']
    marks = [moment for moment in (_moment_of(control.get('activated_at')), last_web_reopen(control)) if moment is not None]
    since = max(marks) if marks else None
    for index, event in enumerate(halts):
        if not isinstance(event, dict):
            return False
        moment = _moment_of(event.get('at'))
        recent = index >= start or since is None or moment is None or moment >= since
        if recent and not _reason_in(event.get('reason'), reasons):
            return False
    return True


def go_is_activated(control, on_disk, host, platform):
    """Whether the GO on disk is the exact one root last activated with, for this state's scope, provider and host, and this is
    that host on Linux (the checks activate makes)."""
    go, go_sha = on_disk if on_disk is not None else (None, None)
    return go is not None and not (
        go_sha != control.get('go_sha256') or platform != 'linux' or host != go['target_host']
        or control.get('target_host') != go['target_host'] or control.get('scope_id') != go['scope_id']
        or control.get('provider') != go['provider'])


def inside_window(control, moment, host):
    """Whether the window root opened on this host has not run out."""
    open_until = _moment_of(control.get('open_until_utc'))
    return open_until is not None and moment < open_until and control.get('active_host') == host


def reopen_refusal(control, on_disk, peer_uid, moment, slots, host, platform, asked=None):
    """The one judge of a website re-open: the REOPEN_* code that refuses one from peer_uid now, or None when it is
    allowed. /state asks it under the shared lock, about the current halt (asked None), to say whether its page may offer
    the button; /reopen asks it under the exclusive lock, about the halt its caller means (asked: (halted_at, reason)),
    right before it writes. So the page and the gate never disagree. on_disk is (GO, hash) as go_on_disk read it now.

    In this order:
    - REOPEN_NOT_OFFERED: the GO on disk does not load, or does not name peer_uid in reopen_peer_uids.
    - REOPEN_NOT_HALTED: the state is not halted.
    - REOPEN_HALT_CHANGED: the caller's halt is not the current one (halted_at and reason, as text).
    - REOPEN_REASON_NOT_ALLOWED: money may be in doubt (halts_reopenable).
    - REOPEN_GO_CHANGED: the GO on disk is not the exact one root last activated with, or it names another scope,
      provider or host than the state, or this is not that host on Linux (the checks activate makes). So a gate in the
      middle of a redeploy is never re-opened from the web.
    - REOPEN_WINDOW_ENDED: the window root opened has run out (a re-open never extends it), or root never opened one here.
    - REOPEN_DAY_LIMIT_REACHED: WEB_REOPEN_DAY_LIMIT website re-opens already this Bucharest day (web_reopens_today).
    - REOPEN_SERVER_STOPPING: no running server, or it is stopping or tripped, or its call slots are not the activated
      ones (it awaits a restart): a re-open would serve no call.
    The team-total check of activate is not made: the GO is byte for byte the one root activated, and the other gates'
    GOs are hidden from this unit."""
    go = on_disk[0] if on_disk is not None else None
    if go is None or type(peer_uid) is not int or peer_uid not in go.get('reopen_peer_uids', ()):
        return 'REOPEN_NOT_OFFERED'
    if control['state'] != 'halted':
        return 'REOPEN_NOT_HALTED'
    if asked is not None and asked != (control.get('halted_at'), control.get('reason')):
        return 'REOPEN_HALT_CHANGED'
    if not halts_reopenable(control):
        return 'REOPEN_REASON_NOT_ALLOWED'
    if not go_is_activated(control, on_disk, host, platform):
        return 'REOPEN_GO_CHANGED'
    if not inside_window(control, moment, host):
        return 'REOPEN_WINDOW_ENDED'
    if web_reopens_today(control, bucharest_day(moment)) >= WEB_REOPEN_DAY_LIMIT:
        return 'REOPEN_DAY_LIMIT_REACHED'
    if slots is None or not slots_serving(control, slots):
        return 'REOPEN_SERVER_STOPPING'
    return None


def go_on_disk(go_path):
    """(GO, the hash of its bytes) as load_go reads it from disk now, or None when it does not load."""
    try:
        return load_go(go_path)
    except SafetyError:
        return None


def _check_name(value):
    return value if isinstance(value, str) and CHECK_NAME_PATTERN.fullmatch(value) else None


def halt_entry_facts(entry):
    """The seven facts /state tells of one ledger entry (HALT_ENTRY_FACTS), each of a fixed kind or None: the model, the
    entry's state and reason, the HTTP status (100 to 599), the name of the check its accounting failed, the seconds the
    call took (up to a day) and when it was reserved (as the gate writes times). Never an amount, a price, the reply's
    outline or any of its text. A value of any other kind is None, so one odd record never spoils the whole answer."""
    accounting = entry.get('accounting') if isinstance(entry.get('accounting'), dict) else {}
    model, status, elapsed = entry.get('model'), entry.get('http_status'), entry.get('elapsed_seconds')
    reserved_at = _moment_of(entry.get('reserved_at'))
    return {'model': model if isinstance(model, str) and MODEL_ID_PATTERN.fullmatch(model) else None,
            'entry_state': entry.get('state') if entry.get('state') in ENTRY_STATES else None,
            'entry_reason': _check_name(entry.get('reason')),
            'http_status': status if _int_in(status, 100, 599) else None,
            'invalid_reason': _check_name(accounting.get('invalid_reason')),
            'elapsed_seconds': elapsed if type(elapsed) in (int, float) and 0 <= elapsed <= 86400 else None,
            'reserved_at': iso(reserved_at) if reserved_at is not None else None}


def shown_events(records, with_entry=False):
    """The well-formed records of a list as /state shows them: a check-name reason, a readable time (written as the gate
    writes times) and, with_entry (halt events), the entry it names. Anything else is left out of what is shown (a halt
    still counts in halts_total)."""
    shown = []
    for record in records:
        moment = _moment_of(record.get('at')) if isinstance(record, dict) else None
        if moment is None or _check_name(record.get('reason')) is None:
            continue
        event = {'reason': record['reason'], 'at': iso(moment)}
        if with_entry and isinstance(record.get('entry_id'), str):
            event['entry_id'] = record['entry_id']
        shown.append(event)
    return shown


def halt_entry_of(control, read_ledger, read_closed=None):
    """halt_entry_facts of the entry the current halt names, or None. Only a halted gate whose current halt names an entry
    reads anything: the ledger of the halt's Bucharest day, then the one of the day before (an entry is on the ledger of
    the day its call was reserved), so at most two. A halt nearly always names an entry of the open file. The one that
    may not: an answer that was recorded and then could not be handed over, when another call's reservation closed a
    part between the two. read_closed (the day's ledger, the id) then finds it in the day's newest parts."""
    index = current_halt_index(control)
    entry_id = control['halts'][index].get('entry_id') if index is not None else None
    halted = _moment_of(control.get('halted_at'))
    if not isinstance(entry_id, str) or halted is None:
        return None
    day = halted.astimezone(ZoneInfo(TEAM_DAY_ZONE)).date()
    for name in (day.isoformat(), (day - timedelta(days=1)).isoformat()):
        ledger = read_ledger(name)
        entry = ledger['entries'].get(entry_id)
        if not isinstance(entry, dict) and read_closed is not None:
            entry = read_closed(ledger, entry_id)
        if isinstance(entry, dict):
            return halt_entry_facts(entry)
    return None


def newest_closed_entry(dir_fd, ledger, entry_id):
    """The entry with this id in the day's HALT_ENTRY_PARTS_READ newest closed parts, or None. Read-only, for /state: a
    part that cannot be read answers None here (a reservation is what refuses on it)."""
    parts = closed_of(ledger)['parts']
    for number in range(parts, max(0, parts - HALT_ENTRY_PARTS_READ), -1):
        try:
            entry = read_part(dir_fd, ledger['day'], number)[0]['entries'].get(entry_id)
        except SafetyError:
            return None
        if isinstance(entry, dict):
            return entry
    return None


def state_read(store, control, on_disk, moment, slots, host, platform, private, go_path):
    """One read of everything /state answers, from a store whose lock is held: (scope_id, the peers the GO on disk
    allows, the answer without its peer's own reopen block, {peer: its reopen block}). Every peer's block comes from
    reopen_refusal on this same read. Counts only, never an amount: the money figures of day_summary stay out."""
    today = bucharest_day(moment)
    ledgers = {today: store.ledger(today)}

    def read_ledger(day):
        if day not in ledgers:
            ledgers[day] = store.ledger(day)
        return ledgers[day]
    summary = day_summary(control, ledgers[today], moment)
    go, go_sha = on_disk if on_disk is not None else ({}, None)
    allowed = frozenset(go.get('allowed_peer_uids', ()))
    offered = frozenset(go.get('reopen_peer_uids', ()))
    used = web_reopens_today(control, today)
    blocks = {}
    for uid in sorted(allowed):
        refusal = reopen_refusal(control, on_disk, uid, moment, slots, host, platform)
        blocks[uid] = {'offered': uid in offered, 'allowed_now': refusal is None, 'refusal': refusal,
                       'used_today': used, 'day_limit': WEB_REOPEN_DAY_LIMIT}
    halts = control.get('halts') if isinstance(control.get('halts'), list) else []
    events = shown_events(halts, with_entry=True)
    reopens = shown_events(control.get('reopens') if isinstance(control.get('reopens'), list) else [])
    halted = control['state'] == 'halted'
    view = {'provider': control['provider'], 'state': control['state'], 'reason': control.get('reason'),
            'halted_at': control.get('halted_at') if halted else None,
            'activated_at': control.get('activated_at'), 'open_until_utc': control.get('open_until_utc'),
            'window_open': calls_open(control, moment, go_sha is not None and go_sha == control.get('go_sha256'), slots),
            'today': today, 'enabled_models': list(control['enabled_models']),
            'counts': {name: summary[name] for name in STATE_COUNTS},
            'halts': events[::-1][:STATE_HALTS_SHOWN], 'halts_total': len(halts) + control_count(control, 'halts_dropped'),
            'halt_entry': (halt_entry_of(control, read_ledger, lambda ledger, entry_id: newest_closed_entry(
                store.dir_fd, ledger, entry_id)) if halted else None),
            'reopen': None,  # This peer's own block (state_answer).
            'reopens': reopens[::-1][:STATE_REOPENS_SHOWN],
            'server_command': '/usr/bin/python3 -I %s activate --private %s --go %s' % (BRIDGE_PATH, private, go_path),
            # Only to a request that asks (state_answer).
            'trials': trials_view(control, on_disk, today, moment, slots, host, platform),
            'ended_share': ended_share(control, ledgers[today])}
    return control['scope_id'], allowed, view, blocks


def ended_share(control, ledger):
    """How much of the day's limit the ended calls used, in hundredths of a percent, 0 to 10000, rounded down: the larger of
    money and calls. A share, never an amount."""
    pending = [entry for entry in ledger['entries'].values() if entry['state'] == 'pending']
    money = day_spend(ledger) - sum((helper.decimal_amount(entry['held_usd']) for entry in pending), Decimal(0))
    calls = paid_posts(ledger) - sum(1 for entry in pending if not trial_entry(entry))
    return max(min(10000, int(used * 10000 / Decimal(limit))) for used, limit in
               ((money, control['limits']['daily_budget_usd']), (Decimal(calls), control['limits']['max_paid_posts_per_day'])))


def trials_view(control, on_disk, today, moment, slots, host, platform):
    """/state's 'trials': whether calls are held back while the gate asks its vendor itself (at_last_count); whether the gate
    tries its vendor by itself for the current halt, when next, how many it has sent for this halt and what the last one
    found; today's count, and its newest self re-opens. No amount. On an active gate that counts failures, when its own next
    call for that count is due (due and past while a caller's call is out) and what the last one found. clears_from: the
    lowest count this gate clears so. The times of the last failure it still counts and of the vendor's last normal answer."""
    record, counting = trial_record(control), clearable(control) or at_last_count(control)
    able = trial_refusal(control, on_disk, moment, slots, host, platform) is None
    waiting = record is not None and able
    check = check_record(control) if counting else None
    due = check_at(control, moment) if counting and able else None
    last = record or check or {'last_at': None, 'last_result': None}
    failed, answered = control.get('unsent_counted_at'), control.get('last_answered_at')
    return {'holding_back': at_last_count(control), 'waiting': waiting,
            'next_at': record['next_at'] if waiting else iso(due) if due is not None else None,
            'asked': record['asked'] if record is not None else 0,
            'last_at': last['last_at'], 'last_result': last['last_result'], 'clears_from': CLEARS_FROM,
            'last_failed_at': failed if control_count(control, 'unsent_streak') > 0 and _moment_of(failed) is not None else None,
            'last_answered_at': answered if _moment_of(answered) is not None else None,
            'today': day_count(control, 'trials', today),
            'reopened': [{'at': reopened['at'], 'halted_at': reopened['halted_at']}
                         for reopened in self_reopens(control)[::-1][:STATE_REOPENS_SHOWN]]}


def state_input_valid(input):
    """{"scope_id": s}, or that plus "details": true."""
    return (isinstance(input, dict) and set(input) - {'details'} == {'scope_id'} and isinstance(input['scope_id'], str)
            and ('details' not in input or input['details'] is True))


def state_snapshot(private, go_path, slots=None, now=None, host=None, platform=None):
    """state_read under the shared lock: no file is created or written, the key is never read. The GO is read from disk
    inside the lock, so the re-open judgement and the state it judges are one read."""
    now = now or helper.utc_now
    host, platform = host or socket.gethostname(), platform or sys.platform
    with TeamStore(private, shared=True) as store:
        control = store.control()
        moment = current(now)
        return state_read(store, control, go_on_disk(go_path), moment, slots, host, platform, private, go_path)


def state_answer(snapshot, input, uid, turned_away=None):
    """One peer's /state answer: only for a peer the GO on disk allows (as /remaining), and only for this state's scope. A
    request that asks also gets the trials, what this server turned away today (turned_away: its TurnedAway) and the share
    ended calls used; every other request gets the answer without them."""
    scope_id, allowed, view, blocks = snapshot
    if uid not in allowed:
        raise SafetyError('IPC_REQUEST_REFUSED')
    if input['scope_id'] != scope_id:
        raise SafetyError('STATE_REQUEST_INVALID')
    answer = {**view, 'reopen': dict(blocks[uid])}
    details = {name: answer.pop(name) for name in ('trials', 'ended_share')}
    if input.get('details') is True:
        away, limit = turned_away.view(view['today']) if turned_away is not None else (None, None)
        answer.update(details, turned_away=away, limit_refusals=limit)
    return answer


class StateAnswers:
    """serve's /state (read-only): the state is read at most once per REMAINING_MIN_SECONDS, by one thread at a time, and
    every answer in between reuses that read (or its refusal), exactly as RemainingAnswers does, so peers asking in a loop
    cannot starve the exclusive lock. The input and the peer are checked on every request. A re-open that was written
    (forget) makes the next request read again."""

    def __init__(self, private, go_path, slots, min_seconds=None, clock=time.monotonic, now=None, host=None,
                 platform=None, turned_away=None):
        self.private, self.go_path, self.slots, self.clock, self.now = private, go_path, slots, clock, now
        self.host, self.platform, self.turned_away = host, platform, turned_away
        self.min_seconds = REMAINING_MIN_SECONDS if min_seconds is None else min_seconds
        self._lock, self._at, self._snapshot = threading.Lock(), None, None

    def __call__(self, input, uid=None):
        if not state_input_valid(input):
            raise SafetyError('STATE_REQUEST_INVALID')
        with self._lock:
            if self._at is None or self.clock() - self._at >= self.min_seconds:
                try:
                    self._snapshot = state_snapshot(self.private, self.go_path, self.slots, self.now, self.host,
                                                    self.platform)
                except Exception:  # noqa: BLE001 - any failed read is the same refusal, reused like a good read
                    self._snapshot = None
                self._at = self.clock()
            snapshot = self._snapshot
        if snapshot is None:
            raise SafetyError('STATE_UNAVAILABLE')
        return state_answer(snapshot, input, uid, self.turned_away)

    def forget(self):
        with self._lock:
            self._at = None


def reopen_input_valid(input):
    """Exactly {"scope_id": s, "halted_at": t, "reason": r}, all three text."""
    return (isinstance(input, dict) and set(input) == {'scope_id', 'halted_at', 'reason'}
            and all(isinstance(value, str) for value in input.values()))


def reopen_gate(private, go_path, input, peer_uid, slots, now=None, host=None, platform=None):
    """POST /reopen: the website re-opens a halted gate, under the exclusive lock, when reopen_refusal finds nothing
    against it right before the write; otherwise its REOPEN_* code is raised and nothing is written.

    The write is what activate does to the state, and no more: active, last_halt_reason the reason, reason None, the
    unsent, undelivered and vendor-cost streaks and the day's refused-or-lost count back to 0. activated_at,
    open_until_utc, activations, the limits and the GO hash stay as they are (the window never moves, and the GO stays the
    one root activated). web_reopens grows by one, and one record ({"at", "reason", "halted_at", "peer_uid"}) is appended
    to reopens (the newest MAX_WEB_REOPEN_RECORDS kept). One journal line names the reason and the peer. Nothing here
    reads the key, reserves, or writes a ledger. Returns the /state answer for this peer, read after the write."""
    if not reopen_input_valid(input):
        raise SafetyError('REOPEN_REQUEST_INVALID')
    now = now or helper.utc_now
    host, platform = host or socket.gethostname(), platform or sys.platform
    with TeamStore(private) as store:
        control = store.control()
        moment = current(now)
        if input['scope_id'] != control.get('scope_id'):
            raise SafetyError('REOPEN_REQUEST_INVALID')
        on_disk = go_on_disk(go_path)
        refusal = reopen_refusal(control, on_disk, peer_uid, moment, slots, host, platform,
                                 (input['halted_at'], input['reason']))
        if refusal is not None:
            raise SafetyError(refusal)
        day, reason, halted_at = bucharest_day(moment), control['reason'], control['halted_at']
        records = control['reopens'] if isinstance(control.get('reopens'), list) else []
        count = web_reopens_today(control, day) + 1
        control.update(state='active', last_halt_reason=reason, reason=None, unsent_streak=0,
                       vendor_cost_unreported_streak=0, undelivered_streak=0, refused_or_lost={'day': day, 'count': 0},
                       web_reopens={'day': day, 'count': count},
                       reopens=(records + [{'at': iso(moment), 'reason': reason, 'halted_at': halted_at,
                                            'peer_uid': peer_uid}])[-MAX_WEB_REOPEN_RECORDS:])
        for name in ('trial', 'unreached', 'check'):
            control.pop(name, None)
        store.save_control(control)
        snapshot = state_read(store, store.control(), on_disk, moment, slots, host, platform, private, go_path)
    log_event({'event': 'preview_provider_gate_reopened', 'provider': control['provider'], 'reason': reason,
               'halted_at': halted_at, 'peer_uid': peer_uid, 'today_web_reopens': count})
    return state_answer(snapshot, {'scope_id': input['scope_id']}, peer_uid)


class ReopenAnswers:
    """serve's /reopen: one request at a time (a peer asking in a loop holds at most one exclusive-lock wait at once), each
    through reopen_gate. A re-open that was written makes the next /state read the state again."""

    def __init__(self, private, go_path, slots, state=None, now=None, host=None, platform=None):
        self.private, self.go_path, self.slots, self.state, self.now = private, go_path, slots, state, now
        self.host, self.platform = host, platform
        self._lock = threading.Lock()

    def __call__(self, input, uid=None):
        with self._lock:
            answer = reopen_gate(self.private, self.go_path, input, uid, self.slots, now=self.now, host=self.host,
                                 platform=self.platform)
        if self.state is not None:
            self.state.forget()
        return answer


def reopen_refusal_body(error):
    """/reopen's refusal: its own REOPEN_* code as it is, so the page can say why; anything else the opaque STOPPED."""
    code = str(error) if isinstance(error, SafetyError) and str(error) in REOPEN_REFUSALS else STOPPED
    return json.dumps({'error': code}).encode()


def probe_summary(observed, profile):
    """The probe's printout: no key (the reply was redacted with it) and no reply text beyond a
    short, single-line excerpt."""
    response, row, accounting = observed['response'], observed['row'], observed['changes'].get('accounting') or {}
    text = profile.reply_text(response)
    excerpt = re.sub(r'\s+', ' ', text)[:PROBE_EXCERPT_CHARS] if isinstance(text, str) else None
    # What was billed as output (completion, plus reasoning counted outside it), else completion.
    max_tokens = min(1024, row.output_bound)
    billed = accounting.get('billed_output_tokens')
    completion = billed if billed is not None else accounting.get('completion_tokens')
    # A per-request row (a search, W1-1) sends its probe body's settings, never a token limit or a thinking level.
    sent = ({name: value for name, value in profile.probe_body(row).items() if name != 'query'} if request_priced(row)
            else {'max_tokens': max_tokens, 'effort': effort_word(row.efforts[0]),  # The row's default (probe_body).
                  **({'sampling': dict(row.sampling)} if getattr(row, 'sampling', None) else {})})
    return {'status': 'probed', 'provider': profile.name, 'model': row.model, 'maker': row.maker,
            'sent': sent,
            # W1-1: how many results a search returned (None when its reply could not be read).
            **({'results': accounting.get('results')} if request_priced(row) else {}),
            # A model that bills past max_tokens would overrun its reservation in real use: do not enable it.
            'completion_within_max_tokens': completion <= max_tokens if type(completion) is int else None,
            'http_status': observed['changes'].get('http_status'),
            'model_echoed_exactly': observed['changes'].get('reply_model') == row.model,
            'reply_model': observed['changes'].get('reply_model'),
            'usage': {name: accounting.get(name) for name in ('prompt_tokens', 'completion_tokens', 'total_tokens',
                                                             'reasoning_tokens', 'billed_output_tokens', 'cached_tokens',
                                                             'usage_valid')}
                     # A profile whose accounting counts cache writes on their own (Amazon Bedrock) shows them too.
                     | ({'cache_write_tokens': accounting['cache_write_tokens']} if 'cache_write_tokens' in accounting else {}),
            'guard_charge_usd': accounting.get('guard_charge_usd'),
            'provider_estimated_cost_usd': accounting.get('provider_estimated_cost_usd'),
            'entry_state': observed['changes'].get('state'), 'halt_reason': observed['halt_reason'],
            'authority': observed.get('authority'), 'reply_excerpt': excerpt}


class FenceRequired(SafetyError):
    """PROBE_FENCE_REQUIRED, with the names of the fence checks that failed (`missing`)."""

    def __init__(self, missing):
        super().__init__('PROBE_FENCE_REQUIRED')
        self.missing = list(missing)


def probe_unit_name(provider):
    return PROBE_UNIT_PREFIX + provider + '.service'


def path_hidden(path):
    """Whether this process can see nothing of path: it is absent, or it is the mode-0000 node
    that systemd's InaccessiblePaths= mounts over it and it cannot be opened. A real folder or
    file, or a symlink, is visible."""
    try:
        info = os.stat(path, follow_symlinks=False)
    except (FileNotFoundError, PermissionError):
        return True  # Absent, or a folder above it cannot be searched.
    except OSError:
        return False  # Cannot even tell: not proved hidden.
    if stat.S_ISLNK(info.st_mode) or stat.S_IMODE(info.st_mode) != 0:
        return False
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except OSError:
        return True
    os.close(fd)
    return False  # Mode 0000 but still opened (a capability such as CAP_DAC_OVERRIDE is left).


def datagram_leaves():
    """Whether an empty UDP datagram to FENCE_TEST_ADDRESS (a documentation address that is never
    routed) leaves this process. Under IPAddressDeny=any it is refused at once (EPERM); any error
    means it did not leave."""
    sender = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sender.sendto(b'', FENCE_TEST_ADDRESS)
    except OSError:
        return False
    finally:
        sender.close()
    return True


def check_probe_fence(provider, *, proc_root='/proc', gate_paths=None, retired_paths=None, datagram=None):
    """Refuses (PROBE_FENCE_REQUIRED, naming what is missing) unless this process runs inside the
    probe fence the README gives for this provider. Generic: every provider's probe runs it.

    unit         /proc/self/cgroup names the transient unit debateai-preview-probe-<provider>.service
                 (systemd-run --unit=debateai-preview-probe-<provider>)
    privileges   /proc/self/status shows NoNewPrivs 1 and no effective or bounding capability
                 (NoNewPrivileges=yes, CapabilityBoundingSet= empty)
    other_gates  every other provider gate's private folder and GO (GATE_PATHS) and the retired
                 gates' state (RETIRED_GATE_PATHS) are hidden (InaccessiblePaths=)
    network      a datagram to an address outside the allow-list does not leave (IPAddressDeny=any)

    proc_root, gate_paths, retired_paths and datagram are the offline tests' seam; probe() and
    main() never pass them.
    """
    gate_paths = GATE_PATHS if gate_paths is None else gate_paths
    retired_paths = RETIRED_GATE_PATHS if retired_paths is None else retired_paths
    datagram = datagram_leaves if datagram is None else datagram
    missing = []
    try:
        cgroup = Path(proc_root, 'self', 'cgroup').read_text()
    except (OSError, UnicodeError):
        cgroup = ''
    units = set()
    for line in cgroup.splitlines():
        parts = line.split(':', 2)
        if len(parts) == 3 and parts[1] in ('', 'name=systemd'):
            units.add(parts[2].rstrip('/').rsplit('/', 1)[-1])
    if not isinstance(provider, str) or probe_unit_name(provider) not in units:
        missing.append('unit')
    try:
        fields = dict(line.split(':', 1) for line in Path(proc_root, 'self', 'status').read_text().splitlines()
                      if ':' in line)
        fields = {name.strip(): value.strip() for name, value in fields.items()}
        privileges = (fields.get('NoNewPrivs') == '1' and int(fields.get('CapEff', 'x'), 16) == 0
                      and int(fields.get('CapBnd', 'x'), 16) == 0)
    except (OSError, UnicodeError, ValueError):
        privileges = False
    if not privileges:
        missing.append('privileges')
    others = [path for name, pair in sorted(gate_paths.items()) if name != provider for path in pair]
    if not all(path_hidden(path) for path in [*others, *retired_paths]):
        missing.append('other_gates')
    if datagram():
        missing.append('network')
    if missing:
        raise FenceRequired(missing)


def probe(private, go_path, model, *, dispatch=None, key_loader=None, host=None, platform=None, uid=None, now=None,
          fence=None):
    """Root only, inside the probe fence (check_probe_fence; fence is the offline tests' seam): one
    tiny paid call ("Reply exactly: OK") to a reviewed model of the GO's provider,
    even one the GO does not enable yet, through the normal reserve/settle/halt path. It counts in
    today's pot and call count, and a non-200 reply or another model in the reply halts the gate
    like any call. Prints status, whether the reply named the exact model, usage and the charge."""
    go = read_go(go_path)
    host, platform = host or socket.gethostname(), platform or sys.platform
    uid = os.getuid() if uid is None else uid
    if platform != 'linux' or uid != 0 or host != go['target_host']:
        raise SafetyError('ROOT_PROBE_REFUSED')
    # Before the key is read or anything is reserved.
    (fence or (lambda provider: check_probe_fence(provider)))(go['provider'])
    profile = profile_of(go['provider'])
    row = profile.rows.get(model) if isinstance(model, str) else None
    if row is None:
        raise SafetyError('MODEL_NOT_REVIEWED')
    raw = json.dumps(profile.probe_body(row), ensure_ascii=False, separators=(',', ':'))
    prices = profile.reservation_prices(row, current(now or helper.utc_now), len(raw.encode()))
    request = {'scope_id': go['scope_id'], 'operationId': 'probe-%x' % time.time_ns(), 'requestBody': raw,
               'requestSha256': hashlib.sha256(raw.encode()).hexdigest(),
               'reservedUsd': str(reservation_for(len(raw.encode()), row, prices))}
    observed = {}
    # Held for the whole probe: serve start refuses while it is held (so a restart cannot turn the
    # probe's call into a recovery halt), and a probe id left in flight without it halts serve's
    # next reservation (a probe that died or could not settle).
    lock_fd = hold_probe_lock(private)
    try:
        execute_request(private, go_path, request, peer_uid=0,
                        slots=CallSlots(go['max_concurrent_calls'], final_writer_slots(go)),
                        dispatch=dispatch, key_loader=key_loader, host=host, platform=platform, now=now, probe=True,
                        on_settled=observed.update)
    except SafetyError:
        if not observed:
            raise  # Refused, not sent, or uncertain: the refusal code says which.
    finally:
        os.close(lock_fd)
    return probe_summary(observed, profile)


def hold_probe_lock(private):
    dir_fd = helper.private_dir_fd(private)
    try:
        fd = helper.secure_open(dir_fd, PROBE_LOCK_NAME, os.O_RDWR, create=True)
    finally:
        os.close(dir_fd)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        os.close(fd)
        raise SafetyError('PROBE_ALREADY_RUNNING') from None
    return fd


def recover_interrupted(private, now=None):
    """Serve start only (one server per state).

    Every id still in flight was interrupted. An id without an entry was never dispatched and is dropped, as is an id
    whose entry is already released_unbilled (release_unbilled wrote its model's cool-off and its $0 record before
    dying; nothing was billed). Any other entry, by its state:
    - settled or settled_reserved_max: its charge is on the record and only its answer may be lost. It counts as one
      answer not handed over (note_undelivered: the streak and today's count); at UNDELIVERED_HALT_STREAK the gate halts
      (ipc_or_delivery_failure).
    - pending: the gate's process died with the call out, so its charge is unknown, and its reservation bounds it. It is
      booked at its reservation (settled_reserved_max, reason interrupted_before_reconciliation). One serve start adds
      one to today's count of refused or lost calls however many it finds (one crash is one event; each still counts its
      full reservation); at REFUSED_OR_LOST_DAY_LIMIT the gate halts (refused_or_lost_calls_limit).
    - uncertain: its halt may be lost, so the gate halts (interrupted_after_settlement).
    The gate's own trial call counts toward none of these: a pending one is booked at its reservation, a recorded one is
    dropped, and the gate stays halted with its next trial due when the record says.
    A probe's entry halts whatever its state, as before: the probe ran in its own process, and a probe that died or could
    not settle must be looked at (a pending one becomes uncertain, interrupted_call_uncertain; any other state halts
    interrupted_after_settlement). An uncertain entry that no recorded halt names (on today's or an in-flight day's
    ledger) also halts. The control file (counts and halts) is written first, then the ledgers, then in flight is
    cleared, so dying here repeats the recovery (and its counts: the careful side).
    """
    now = now or helper.utc_now
    with TeamStore(private) as store:
        if probe_running(store):
            raise SafetyError('PROBE_RUNNING')  # Its call is live, not interrupted; systemd retries the start.
        control = store.control()
        moment, in_flight = current(now), control['in_flight']
        today = bucharest_day(moment)
        ledgers = {day: store.ledger(day) for day in sorted(set(in_flight.values()) | {today})}
        named = {event.get('entry_id') for event in control.get('halts', [])}
        interrupted = [(entry_id, day) for entry_id, day in sorted(in_flight.items()) if entry_id in ledgers[day]['entries']
                       and ledgers[day]['entries'][entry_id]['state'] != 'released_unbilled']
        unrecorded = [entry_id for ledger in ledgers.values() for entry_id, entry in sorted(ledger['entries'].items())
                      if entry['state'] == 'uncertain' and entry_id not in named and entry_id not in in_flight]
        if not in_flight and not unrecorded:
            return {'interrupted': 0, 'unrecorded_uncertain': 0}
        lost = []
        for entry_id, day in interrupted:
            state = ledgers[day]['entries'][entry_id]['state']
            if entry_id.startswith(PROBE_ENTRY_PREFIX):
                _halt(control, 'interrupted_call_uncertain' if state == 'pending' else 'interrupted_after_settlement',
                      moment, entry_id)
            elif entry_id.startswith(TRIAL_ENTRY_PREFIX) and state != 'uncertain':
                continue  # The gate's own trial call: its money is on the record (a pending one's below), and it counts nowhere.
            elif state == 'pending':
                lost.append(entry_id)
            elif state in ('settled', BOOKED_MAX):
                if note_undelivered(control, today) >= UNDELIVERED_HALT_STREAK:
                    _halt(control, 'ipc_or_delivery_failure', moment, entry_id)
            else:
                _halt(control, 'interrupted_after_settlement', moment, entry_id)
        if lost and grow_day_count(control, 'refused_or_lost', today) >= REFUSED_OR_LOST_DAY_LIMIT:
            _halt(control, 'refused_or_lost_calls_limit', moment, lost[0])
        for entry_id in unrecorded:
            _halt(control, 'uncertain_entry_unrecorded', moment, entry_id)
        if interrupted or unrecorded:
            store.save_control(control)
        touched = set()
        for entry_id, day in interrupted:
            entry = ledgers[day]['entries'][entry_id]
            if entry['state'] == 'pending':
                # A probe's stays uncertain (its halt is above); a call's is booked at exactly its reservation.
                booked = entry_id in lost or entry_id.startswith(TRIAL_ENTRY_PREFIX)
                entry.update(state=BOOKED_MAX if booked else 'uncertain', held_usd=entry['reserved_usd'],
                             reason=LOST_CALL_REASON, reconciled_at=iso(moment))
                touched.add(day)
        for day in sorted(touched):
            store.save_ledger(ledgers[day])
        control['in_flight'] = {}
        store.save_control(control)
        return {'interrupted': len(interrupted), 'unrecorded_uncertain': len(unrecorded)}


def hold_serve_lock(private):
    dir_fd = helper.private_dir_fd(private)
    try:
        fd = helper.secure_open(dir_fd, SERVE_LOCK_NAME, os.O_RDWR, create=True)
    finally:
        os.close(dir_fd)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        os.close(fd)
        raise SafetyError('SERVE_ALREADY_RUNNING') from None
    return fd


def linux_peer_uid(connection):
    return struct.unpack('3i', connection.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))[1]


def caller_canceled(connection):
    # Timeout-mode recv waits for readiness even with MSG_DONTWAIT. Check
    # cancellation in nonblocking mode, then restore the reply timeout.
    connection.setblocking(False)
    try:
        return connection.recv(1, socket.MSG_PEEK) == b''
    except (BlockingIOError, InterruptedError):
        return False
    except OSError:
        return True
    finally:
        connection.settimeout(REPLY_TIMEOUT_SECONDS)


def turned_away_of(error):
    """Why a call was turned away before anything was reserved, one of TURNED_AWAY, or None when the refusal says no more than
    its code."""
    if isinstance(error, TurnedAwayBecause):
        return error.why
    return TURNED_AWAY_BY_CODE.get(str(error)) if isinstance(error, SafetyError) else None


class TurnedAway:
    """How often this server turned calls away today, by reason, in its memory only: nothing is written for a refusal. A
    restart or a new Bucharest day starts it again, so the view says since when it counts. Beside it, the day's own limit:
    how many calls it refused, the newest one, and since when no call was taken after a refusal (took)."""

    def __init__(self, now=None):
        self.now = now or helper.utc_now
        self._lock, self._day, self._since, self._counts = threading.Lock(), None, None, {}
        self._start(current(self.now))

    def _start(self, moment):
        self._day, self._since, self._counts = bucharest_day(moment), iso(moment), {}
        self._limit = {'today': 0, 'since': None, 'last_at': None, 'why': None, 'without_running': None}

    def note(self, why):
        moment = current(self.now)
        with self._lock:
            if bucharest_day(moment) != self._day:
                self._start(moment)
            self._counts[why] = (self._counts.get(why, (0, None))[0] + 1, iso(moment))
            if why in DAY_LIMIT_TURNED_AWAY:
                limit, without_running = DAY_LIMIT_TURNED_AWAY[why]
                self._limit = {'today': self._limit['today'] + 1, 'since': self._limit['since'] or iso(moment),
                               'last_at': iso(moment), 'why': limit, 'without_running': without_running}

    def took(self):
        """The gate took a call: its limit is not refusing every call."""
        with self._lock:
            self._limit['since'] = None

    def view(self, today):
        """('turned_away', 'limit_refusals') as /state tells them."""
        with self._lock:
            if today != self._day:
                self._start(current(self.now))
            return ({'since': self._since, 'reasons': [{'why': why, 'count': count, 'last_at': at}
                                                       for why, (count, at) in sorted(self._counts.items())]}, dict(self._limit))


def refusal_body(error, why=None):
    """A refusal as its caller reads it: its code, a cool-off's wait, and (/complete only) why it was turned away."""
    code = str(error) if isinstance(error, SafetyError) and str(error) in PUBLIC_REFUSALS else STOPPED
    body = {'error': code}
    if code == 'MODEL_COOLING' and isinstance(error, ModelCooling) and _int_in(error.retry_after, 1, COOL_OFF_MAX_SECONDS):
        body['retry_after'] = error.retry_after
    if why is not None:
        body['turned_away'] = why
    return json.dumps(body).encode()


COUNT_DEADLINE_SECONDS = 15


def count_tokens(private, go_path, input, *, peer_uid, slots, dispatch=None, key_loader=None, host=None, platform=None):
    """R22 decision 28: Anthropic's token count for a call the app is about to make, close to the 100,000-token line. It is free,
    so nothing is reserved, charged, recorded or halted: a refusal or a failed count is the same fixed refusal, and the app falls
    back to its byte guard. Only a profile with a count_path offers it, only for an enabled model, only for a body that a call
    could also send, only the number comes back, and it runs under this gate's own key, as every call does."""
    go, _go_sha = load_go(go_path)
    profile = profile_of(go['provider'])
    count_path = getattr(profile, 'count_path', None)
    if count_path is None or not isinstance(input, dict) or set(input) != {'scope_id', 'requestBody'} \
            or input['scope_id'] != go['scope_id'] or not isinstance(input['requestBody'], str):
        raise SafetyError('COUNT_REFUSED')
    try:
        raw = input['requestBody'].encode()
        body = json.loads(raw)
    except (UnicodeError, ValueError):
        raise SafetyError('COUNT_REFUSED') from None
    row = profile.rows.get(body.get('model')) if isinstance(body, dict) and isinstance(body.get('model'), str) else None
    if len(raw) > profile.final_writer_max_request_bytes or row is None or row.model not in go['enabled_models'] \
            or not profile.count_body_valid(body, row):
        raise SafetyError('COUNT_REFUSED')
    host, platform = host or socket.gethostname(), platform or sys.platform
    if platform != 'linux' or host != go['target_host'] or type(peer_uid) is not int or peer_uid not in go['allowed_peer_uids']:
        raise SafetyError('EXECUTION_AUTHORITY_REFUSED')
    if slots.tripped:
        raise SafetyError('AUTHORITY_STOPPED')
    key = (key_loader or helper.read_key)(private)
    key_pattern = getattr(profile, 'key_pattern', None)
    if key_pattern is not None and not (isinstance(key, str) and re.fullmatch(key_pattern, key)):
        raise SafetyError('KEY_SHAPE_INVALID')
    send = dispatch or helper.HttpsTransport(timeout=COUNT_DEADLINE_SECONDS, profile=profile, path=count_path)
    status, reply = send(raw, key)
    tokens = reply.get('input_tokens') if isinstance(reply, dict) else None
    if status != 200 or type(tokens) is not int or tokens < 0:
        raise SafetyError('COUNT_UNAVAILABLE')
    return {'input_tokens': tokens}


def record_undelivered(private, entry_id, now=None, kept=False, dropped=0):
    """Lock, count one answer that was priced and recorded but could not be handed to its caller, unlock. Its charge is
    already on the record; only the answer is lost, so this alone never halts: the streak and today's count grow by one
    (note_undelivered), and at UNDELIVERED_HALT_STREAK in a row the gate halts (ipc_or_delivery_failure, naming the
    entry). One journal line names the entry. kept: the answer was kept for a later send of the same bytes (today's
    'kept' count grows too); dropped: how many kept answers keeping it pushed out (today's 'kept_dropped')."""
    now = now or helper.utc_now
    with TeamStore(private) as store:
        control = store.control()
        moment = current(now)
        day = bucharest_day(moment)
        streak = note_undelivered(control, day)
        if kept:
            grow_day_count(control, 'kept', day)
        if dropped:
            grow_day_count(control, 'kept_dropped', day, dropped)
        if streak >= UNDELIVERED_HALT_STREAK:
            _halt(control, 'ipc_or_delivery_failure', moment, entry_id)
        store.save_control(control)
    log_event({'event': 'preview_provider_answer_undelivered', 'entry_id': entry_id, 'undelivered_streak': streak,
               'today_undelivered': day_count(control, 'undelivered', day), 'authority': control['state'],
               **({'kept': True} if kept else {})})
    return streak


def reset_undelivered(private):
    """Lock, set the undelivered streak back to 0 (an answer was handed over), unlock. Writes only when it is above 0."""
    with TeamStore(private) as store:
        control = store.control()
        if control_count(control, 'undelivered_streak') != 0:
            control['undelivered_streak'] = 0
            store.save_control(control)


def stored_undelivered_streak(private):
    """The undelivered streak on disk (read-only: shared lock, nothing written)."""
    with TeamStore(private, shared=True) as store:
        return control_count(store.control(), 'undelivered_streak')


KeptAnswer = collections.namedtuple('KeptAnswer', 'key entry_id reply size kept_at kept_at_utc')


class KeptAnswers:
    """Answers kept for a later send of the same bytes, in this process's memory only (module docstring). One store per
    serve process (the serve lock allows one per state), one lock around every change, so an answer is handed out at
    most once even when two copies of a debate send the same bytes together: the first take removes it, the second finds
    nothing and is an ordinary call. Kept answers are in plain text here, never on disk; a restart keeps none. Each is
    kept for `seconds` by the steady clock from the moment it was first kept, a put-back never extends that, and at most
    `max_answers` answers and `max_bytes` bytes are held: past either the oldest goes. Only ever an entry id and a size
    of one leave this class for a log or a count."""

    def __init__(self, clock=time.monotonic, seconds=KEPT_ANSWER_SECONDS, max_answers=KEPT_ANSWERS_MAX,
                 max_bytes=KEPT_ANSWER_BYTES_MAX):
        self.clock, self.seconds, self.max_answers, self.max_bytes = clock, seconds, max_answers, max_bytes
        self._lock, self._items, self._bytes = threading.Lock(), [], 0  # Oldest first.

    def __len__(self):
        with self._lock:
            return len(self._items)

    @property
    def bytes(self):
        with self._lock:
            return self._bytes

    def _expired(self, item, moment):
        return moment - item.kept_at >= self.seconds

    def _insert(self, item):
        """Under the lock: place item by its first time, then drop the oldest past the bounds. Returns what was dropped."""
        at = len(self._items)
        while at > 0 and self._items[at - 1].kept_at > item.kept_at:
            at -= 1
        self._items.insert(at, item)
        self._bytes += item.size
        dropped = []
        while len(self._items) > self.max_answers or self._bytes > self.max_bytes:
            oldest = self._items.pop(0)
            self._bytes -= oldest.size
            dropped.append(oldest)
        return dropped

    def keep(self, key, entry_id, reply, size, kept_at_utc):
        """Keep one answer. Returns (kept, dropped): kept is False for an answer larger than the byte bound (it alone is
        dropped); dropped lists the answers that went to make room, the oldest first."""
        item = KeptAnswer(key, entry_id, reply, size, self.clock(), kept_at_utc)
        if size > self.max_bytes:
            return False, [item]
        with self._lock:
            dropped = self._insert(item)
        return not any(gone is item for gone in dropped), dropped

    def holds(self, key):
        """Whether an answer for key is kept and still inside its hour (no change)."""
        moment = self.clock()
        with self._lock:
            return any(item.key == key and not self._expired(item, moment) for item in self._items)

    def take(self, key):
        """Remove and return the oldest answer kept for key that is still inside its hour, or None."""
        moment = self.clock()
        with self._lock:
            for index, item in enumerate(self._items):
                if item.key == key and not self._expired(item, moment):
                    del self._items[index]
                    self._bytes -= item.size
                    return item
        return None

    def put_back(self, item):
        """A taken answer whose hand-over failed goes back with its first time. Returns (kept, dropped) as keep does; an
        answer whose hour has ended meanwhile is not put back (kept False, dropped empty: the sweep has nothing of it)."""
        with self._lock:
            if self._expired(item, self.clock()):
                return False, []
            dropped = self._insert(item)
        return not any(gone is item for gone in dropped), dropped

    def sweep(self):
        """Remove and return every answer whose hour has ended."""
        moment = self.clock()
        with self._lock:
            expired = [item for item in self._items if self._expired(item, moment)]
            if expired:
                self._items = [item for item in self._items if not self._expired(item, moment)]
                self._bytes = sum(item.size for item in self._items)
        return expired


def log_kept(event, item, **facts):
    """One journal line about a kept answer: its gate entry id and its size, never any of its text."""
    log_event({'event': event, 'entry_id': item.entry_id, 'bytes': item.size, **facts})


def count_kept(private, name, by, now=None, lock_timeout=None):
    """Best effort: `by` more on today's count `name` of kept answers. A count that cannot be written is left out, never a
    halt and never a refusal: the answers it counts are already handled."""
    now = now or helper.utc_now
    try:
        with TeamStore(private, lock_timeout=lock_timeout) as store:
            control = store.control()
            grow_day_count(control, name, bucharest_day(current(now)), by)
            store.save_control(control)
    except Exception:  # noqa: BLE001 - a count, never a reason to fail
        pass


def take_kept(private, go, go_sha, kept, key, host, now, operation_id):
    """The kept answer for key, removed under the state lock, or None. Only while the gate is active in its window under
    the GO it activated on this host: a halted, stopped or expired gate hands out nothing (the answer stays kept until
    its hour ends, so root's re-activation within it still lets it out). Nothing is reserved, sent, settled or added to
    the ledger, the pot or the day's call count: the first call's settlement holds the one charge.

    Who could take it. Only a peer the GO allows reaches /complete (the socket refuses every other uid before it reads a
    byte, by the kernel's own peer credentials: the API's and the runner's users), and it must send the exact bytes of
    the lost request: the gate hashes the body it receives (validate_request), so knowing the SHA-256 is not enough. Those
    bytes hold the call's own random fence and marker, so only a copy of the same debate re-reading that call's record in
    the database (sealed under the debate's own key) can send them again, or someone with root on this server, who can
    read this process's memory anyway."""
    if not kept.holds(key):
        return None
    with TeamStore(private) as store:
        control = store.control()
        moment = current(now)
        if control['state'] != 'active' or control['go_sha256'] != go_sha or control['active_host'] != host \
                or control['scope_id'] != go['scope_id'] or moment >= datetime.fromisoformat(control['open_until_utc']):
            return None
        item = kept.take(key)
        if item is None:
            return None
        grow_day_count(control, 'kept_taken', bucharest_day(moment))
        try:
            store.save_control(control)
        except Exception:  # noqa: BLE001 - the count is left out; the answer still goes to the one who asked
            pass
    log_kept('preview_provider_kept_answer_taken', item, operation_id=operation_id,
             age_seconds=round(kept.clock() - item.kept_at, 3))
    return item


def sweep_kept(private, kept, now=None):
    """The serve loop's sweep: every kept answer whose hour has ended goes, with one journal line each and today's
    'kept_expired' count (best effort, with a short lock wait, so the loop never waits long). Never raises."""
    try:
        expired = kept.sweep()
        for item in expired:
            log_kept('preview_provider_kept_answer_expired', item)
        if expired:
            count_kept(private, 'kept_expired', len(expired), now=now, lock_timeout=KEPT_COUNT_LOCK_SECONDS)
        return len(expired)
    except Exception:  # noqa: BLE001 - the loop must keep serving
        return 0


class Deliveries:
    """One server's handing over of answers. pending says the control file may hold an undelivered streak above 0 (set
    when a lost answer was counted, and at serve start when the stored streak is above 0), so a delivered answer writes
    the reset only then: no control-file write is added to every call. A reset that fails is tried again at the next
    delivered answer and never halts."""

    def __init__(self, private, now=None, pending=False):
        self.private, self.now, self.pending = private, now, pending
        self._lock = threading.Lock()

    def lost(self, entry_id, kept=False, dropped=0):
        """Count one answer the caller did not get (record_undelivered). False when the count could not be written."""
        try:
            record_undelivered(self.private, entry_id, now=self.now, kept=kept, dropped=dropped)
            counted = True
        except BaseException:  # noqa: BLE001 - the caller halts instead
            counted = False
        with self._lock:
            self.pending = True
        return counted

    def delivered(self):
        with self._lock:
            if not self.pending:
                return
            self.pending = False
        try:
            reset_undelivered(self.private)
        except BaseException:  # noqa: BLE001 - a failed reset is ignored, and tried again next time
            with self._lock:
                self.pending = True


def make_handler(private, allowed_uids, execute, slots, peer_uid_of=linux_peer_uid, now=None, remaining=None, count=None,
                 deliveries=None, state=None, reopen=None, kept=None, turned_away=None):
    """turned_away: serve's TurnedAway, told of every call refused before anything was reserved.
    kept: serve's KeptAnswers. With it, execute is also given on_taken and on_keepable (execute_request's), so a reply
    that settled normally for a debate's call and cannot be written is kept, and a taken answer whose own hand-over fails
    is put back with its first time."""
    deliveries = Deliveries(private, now) if deliveries is None else deliveries

    class Handler(BaseHTTPRequestHandler):
        timeout = IPC_READ_TIMEOUT_SECONDS  # An idle or slow client cannot hold a thread forever.

        def log_message(self, *_args):
            pass

        def reply(self, code, payload):
            if slots.tripped:
                # Stopping (or tripped): a reply must not hold the stop for the full reply timeout.
                self.connection.settimeout(DRAIN_REPLY_SECONDS)
            self.send_response(code)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        def stop_gate(self, entry_id):
            # A paid reply may be lost: keep the charge and stop. If even the halt cannot be
            # written, this server reserves nothing more until it is restarted.
            try:
                halt(private, 'ipc_or_delivery_failure', now=now, entry_id=entry_id)
            except BaseException:
                slots.trip()

        def lost_answer(self, entry_id, key=None, reply=None, size=0):
            # Priced and recorded, only not handed over: counted (UNDELIVERED_HALT_STREAK in a row halt). If even the
            # count cannot be written, halt as for any lost reply. A debate's answer (key) is kept first, in memory only.
            kept_it, dropped = False, []
            if key is not None and kept is not None:
                try:
                    kept_it, dropped = kept.keep(key, entry_id, reply, size, iso(current(now or helper.utc_now)))
                    if kept_it:
                        log_event({'event': 'preview_provider_kept_answer_kept', 'entry_id': entry_id, 'bytes': size})
                    for item in dropped:
                        log_kept('preview_provider_kept_answer_dropped', item,
                                 reason='too_large' if item.entry_id == entry_id and not kept_it else 'bound')
                except BaseException:  # noqa: BLE001 - not kept; the answer is counted as lost, as before
                    kept_it, dropped = False, []
            if not deliveries.lost(entry_id, kept=kept_it, dropped=len(dropped)):
                self.stop_gate(entry_id)

        def put_back(self, item):
            # A taken answer the caller did not get: back with its first time, counted nowhere twice (its loss was
            # counted when it was first kept). Nothing here can halt: no charge is in question.
            try:
                kept_it, dropped = kept.put_back(item)
                for gone in dropped:
                    log_kept('preview_provider_kept_answer_dropped', gone, reason='bound')
                if kept_it:
                    log_kept('preview_provider_kept_answer_put_back', item)
                elif not dropped:  # Its hour ended while it was being handed over.
                    log_kept('preview_provider_kept_answer_expired', item)
                    count_kept(private, 'kept_expired', 1, now=now)
                if dropped:
                    count_kept(private, 'kept_dropped', len(dropped), now=now)
            except BaseException:  # noqa: BLE001 - a put-back never fails the handler
                pass

        def answer_remaining(self):
            # Read-only: nothing is reserved, so a refused or lost reply needs no halt.
            try:
                uid = peer_uid_of(self.connection)
                length = int(self.headers.get('content-length', '0'))
                if remaining is None or uid not in allowed_uids or not 1 <= length <= MAX_REMAINING_IPC_BYTES:
                    raise SafetyError('IPC_REQUEST_REFUSED')
                encoded = json.dumps(remaining(json.loads(self.rfile.read(length)), uid), ensure_ascii=True).encode('ascii')
            except BaseException as error:  # noqa: BLE001 - every refusal is the same fixed body
                try:
                    self.reply(409, refusal_body(error))
                except BaseException:
                    pass
                return
            try:
                self.reply(200, encoded)
            except BaseException:
                pass

        def answer_count(self):
            # Free and unrecorded: nothing is reserved, so a refused or lost reply needs no halt.
            try:
                uid = peer_uid_of(self.connection)
                length = int(self.headers.get('content-length', '0'))
                if count is None or uid not in allowed_uids or not 1 <= length <= MAX_IPC_BYTES:
                    raise SafetyError('IPC_REQUEST_REFUSED')
                encoded = json.dumps(count(json.loads(self.rfile.read(length)), uid), ensure_ascii=True).encode('ascii')
            except BaseException as error:  # noqa: BLE001 - every refusal is the same fixed body
                try:
                    self.reply(409, refusal_body(error))
                except BaseException:
                    pass
                return
            try:
                self.reply(200, encoded)
            except BaseException:
                pass

        def answer_unreserved(self, answer, refusal_of):
            # /state and /reopen: nothing is reserved on either, so a refused or lost reply needs no halt and no trip.
            try:
                uid = peer_uid_of(self.connection)
                length = int(self.headers.get('content-length', '0'))
                if answer is None or uid not in allowed_uids or not 1 <= length <= MAX_REMAINING_IPC_BYTES:
                    raise SafetyError('IPC_REQUEST_REFUSED')
                encoded = json.dumps(answer(json.loads(self.rfile.read(length)), uid), ensure_ascii=True).encode('ascii')
            except BaseException as error:  # noqa: BLE001 - one fixed body per refusal
                try:
                    self.reply(409, refusal_of(error))
                except BaseException:
                    pass
                return
            try:
                self.reply(200, encoded)
            except BaseException:
                pass

        def do_POST(self):
            if self.path == '/remaining':
                self.answer_remaining()
                return
            if self.path == '/count':
                self.answer_count()
                return
            if self.path == '/state':
                self.answer_unreserved(state, refusal_body)
                return
            if self.path == '/reopen':
                self.answer_unreserved(reopen, reopen_refusal_body)
                return
            reserved, taken, keepable = [], [], []

            def on_reserved(entry_id):
                reserved.append(entry_id)
                if turned_away is not None:
                    turned_away.took()
            try:
                uid = peer_uid_of(self.connection)
                length = int(self.headers.get('content-length', '0'))
                if self.path != '/complete' or uid not in allowed_uids or not 1 <= length <= MAX_IPC_BYTES:
                    raise SafetyError('IPC_REQUEST_REFUSED')
                data = json.loads(self.rfile.read(length))
                if kept is None:
                    result = execute(data, uid, lambda: caller_canceled(self.connection), on_reserved)
                else:
                    result = execute(data, uid, lambda: caller_canceled(self.connection), on_reserved,
                                     on_taken=taken.append, on_keepable=keepable.append)
                encoded = json.dumps(result, ensure_ascii=True).encode('ascii')
            except BaseException as error:
                if reserved and not isinstance(error, (CallNotSent, ChargeBookedMax, OutcomeRecorded)):
                    # Once a hold exists, any other failure may lose a paid reply: halt, as for a lost reply.
                    # A provably unsent call released its hold already; nothing paid can be lost. A call
                    # booked at its reservation has no reply to lose and its charge is already recorded. A
                    # call whose own settlement recorded its outcome (and its halt) needs no second halt.
                    self.stop_gate(reserved[0])
                why = None if reserved else turned_away_of(error)
                if why is not None and turned_away is not None:
                    try:
                        turned_away.note(why)
                    except Exception:  # noqa: BLE001 - a count, never a reason to fail
                        pass
                try:
                    self.reply(409, refusal_body(error, why))
                except BaseException:
                    pass
                return
            try:
                self.reply(200, encoded)
            except BaseException:
                if taken:
                    self.put_back(taken[0])
                else:
                    self.lost_answer(reserved[0] if reserved else None, keepable[0] if keepable else None, result,
                                     len(encoded))
            else:
                deliveries.delivered()
    return Handler


class UnixThreadingServer(ThreadingMixIn, HTTPServer):
    """One thread per connection, at most max_connections at once. Every read has a timeout and
    every call a deadline, so server_close (which lets in-flight calls finish and settle) is bounded."""
    address_family = socket.AF_UNIX
    daemon_threads = False
    max_connections = MAX_IPC_CONNECTIONS
    # listen() backlog: socketserver's default (5) is below MAX_CONCURRENT_CALLS, and a full backlog
    # refuses a non-blocking Unix connect at once (EAGAIN) instead of queueing it.
    request_queue_size = MAX_IPC_CONNECTIONS

    def __init__(self, *args, allowed_uids=None, peer_uid_of=None, on_poll=None, **kwargs):
        self.connection_slots = threading.BoundedSemaphore(self.max_connections)
        # With allowed_uids, a peer outside them is closed before it gets a thread or a slot, so it
        # cannot hold connections (or a stop) open by sending headers slowly.
        self.allowed_uids, self.peer_uid_of = allowed_uids, peer_uid_of or linux_peer_uid
        # on_poll: run by the accept loop at each poll (every SERVE_POLL_SECONDS): serve's sweep of kept answers.
        self.on_poll = on_poll
        super().__init__(*args, **kwargs)

    def service_actions(self):
        if self.on_poll is not None:
            self.on_poll()

    def verify_request(self, request, client_address):
        if self.allowed_uids is None:
            return True
        try:
            return self.peer_uid_of(request) in self.allowed_uids
        except Exception:  # noqa: BLE001 - an unreadable peer is refused, never fatal to the loop
            return False

    def process_request(self, request, client_address):
        if not self.connection_slots.acquire(blocking=False):
            self.shutdown_request(request)
            return
        try:
            super().process_request(request, client_address)
        except BaseException:
            self.connection_slots.release()
            raise

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self.connection_slots.release()

    def server_bind(self):
        self.socket.bind(self.server_address)
        self.server_name = 'localhost'
        self.server_port = 0


def clear_stale_socket(socket_path, owner_uid=0, probe_seconds=None):
    """Before serve binds: True if a provably stale socket file was removed, False if the path was
    free. Anything else refuses, and the path is left exactly as it was.

    Stale means all of: the folder is a real folder (not a symlink) owned by owner_uid (root) that
    group and others cannot write, so no one but root can create, swap or remove what is in it;
    the entry is a socket (not a symlink, file or folder) owned by owner_uid with one link; and a
    connect to it is refused (ECONNREFUSED: no process is listening). A listener, a full backlog,
    a timeout or any other connect error refuses with IPC_SOCKET_IN_USE. The entry is unlinked
    relative to the checked folder only if it is still the same inode that was checked. Callers
    hold the serve lock, so no other serve on this state can race this.
    """
    probe_seconds = STALE_PROBE_SECONDS if probe_seconds is None else probe_seconds
    path = Path(socket_path)
    try:
        dir_fd = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    except OSError:
        raise SafetyError('ROOT_IPC_CUSTODY_REQUIRED') from None
    try:
        folder = os.fstat(dir_fd)
        if folder.st_uid != owner_uid or folder.st_mode & (stat.S_IWGRP | stat.S_IWOTH):
            raise SafetyError('ROOT_IPC_CUSTODY_REQUIRED')
        try:
            entry = os.stat(path.name, dir_fd=dir_fd, follow_symlinks=False)
        except FileNotFoundError:
            return False
        except OSError:
            raise SafetyError('ROOT_IPC_CUSTODY_REQUIRED') from None
        if not stat.S_ISSOCK(entry.st_mode) or entry.st_uid != owner_uid or entry.st_nlink != 1:
            raise SafetyError('ROOT_IPC_CUSTODY_REQUIRED')
        probe = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        try:
            probe.settimeout(probe_seconds)
            probe.connect(str(path))
        except ConnectionRefusedError:
            # Nothing listens: the file is what a killed server left behind. (On Linux, the only
            # platform serve runs on, a live listener with a full backlog answers EAGAIN instead,
            # which refuses below. A socket another root process has bound but not yet put into
            # listen also answers ECONNREFUSED; only root can do that in this folder.)
            pass
        except OSError:
            raise SafetyError('IPC_SOCKET_IN_USE') from None
        else:
            raise SafetyError('IPC_SOCKET_IN_USE')
        finally:
            probe.close()
        try:
            again = os.stat(path.name, dir_fd=dir_fd, follow_symlinks=False)
        except OSError:
            raise SafetyError('ROOT_IPC_CUSTODY_REQUIRED') from None
        if (again.st_dev, again.st_ino, again.st_mode, again.st_uid) != (entry.st_dev, entry.st_ino, entry.st_mode, entry.st_uid):
            raise SafetyError('ROOT_IPC_CUSTODY_REQUIRED')
        try:
            os.unlink(path.name, dir_fd=dir_fd)
        except OSError:
            raise SafetyError('ROOT_IPC_CUSTODY_REQUIRED') from None
        return True
    finally:
        os.close(dir_fd)


def socket_path_allowed(socket_path):
    text = str(socket_path)
    return bool(SOCKET_PATTERN.fullmatch(text)) and Path(text).name not in RETIRED_SOCKET_NAMES


def begin_stop(server, slots):
    """Stop: nothing more is reserved (the trip), and serve_forever returns. Calls already running
    finish and settle; server_close then waits for them."""
    slots.trip()
    server.shutdown()


def remove_own_socket(socket_path, bound):
    """Unlink the socket file only if it is still the one this server bound."""
    try:
        now = os.stat(socket_path, follow_symlinks=False)
    except OSError:
        return
    if (now.st_dev, now.st_ino) == bound:
        os.unlink(socket_path)


def serve(private, go_path, socket_path, platform=None, uid=None, host=None, owner_uid=0):
    go = read_go(go_path)
    platform = platform or sys.platform
    uid = os.getuid() if uid is None else uid
    host = host or socket.gethostname()
    if platform != 'linux' or uid != 0 or host != go['target_host'] or not socket_path_allowed(socket_path):
        raise SafetyError('ROOT_IPC_CUSTODY_REQUIRED')
    bucharest_day(helper.utc_now())  # Fail fast without the time zone database.
    serve_lock = hold_serve_lock(private)
    try:
        # Under the serve lock: no other serve on this state can be clearing or binding meanwhile.
        stale_removed = clear_stale_socket(socket_path, owner_uid=owner_uid)
        recovered = recover_interrupted(private)
        slots = CallSlots(go['max_concurrent_calls'], final_writer_slots(go))
        # A streak of answers not handed over survives a restart; the first answer delivered after it resets it.
        deliveries = Deliveries(private, pending=stored_undelivered_streak(private) > 0)

        # Answers kept for a later send of the same bytes: this process's memory only, so a restart keeps none.
        kept = KeptAnswers()

        def execute(data, uid, cancelled, on_reserved, on_taken=None, on_keepable=None):
            return execute_request(private, go_path, data, peer_uid=uid, slots=slots, cancelled=cancelled,
                                   on_reserved=on_reserved, kept=kept, on_taken=on_taken, on_keepable=on_keepable)
        # Stop signals are blocked before any thread exists, so every thread inherits the block and
        # this (main) thread takes them with sigwait: no Python signal handler runs at all. A stop
        # signal that came earlier ended the process the default way (the next start recovers).
        signal.pthread_sigmask(signal.SIG_BLOCK, STOP_SIGNALS)

        def count(data, uid):
            return count_tokens(private, go_path, data, peer_uid=uid, slots=slots)
        turned_away = TurnedAway()
        state = StateAnswers(private, go_path, slots, turned_away=turned_away)
        trials = Trials(lambda: run_trial(private, go_path, slots, host=host, platform=platform), slots)

        def on_poll():
            sweep_kept(private, kept)
            trials.poll()
        server = UnixThreadingServer(str(socket_path), make_handler(private, go['allowed_peer_uids'], execute, slots,
                                                                    count=count,
                                                                    deliveries=deliveries,
                                                                    state=state,
                                                                    reopen=ReopenAnswers(private, go_path, slots, state),
                                                                    kept=kept,
                                                                    turned_away=turned_away,
                                                                    remaining=RemainingAnswers(private, go_path, slots)),
                                     allowed_uids=frozenset(go['allowed_peer_uids']),
                                     on_poll=on_poll)
        info = os.stat(socket_path, follow_symlinks=False)
        bound, failure = (info.st_dev, info.st_ino), []

        def loop():
            try:
                server.serve_forever(poll_interval=SERVE_POLL_SECONDS)
            except BaseException as error:  # noqa: BLE001 - reported by the main thread
                failure.append(error)
                os.kill(os.getpid(), signal.SIGTERM)  # Wakes the sigwait below.
        runner = threading.Thread(target=loop, name='serve-loop')
        try:
            os.chmod(socket_path, 0o666)
            runner.start()
            emit({'status': 'serving', 'socket': str(socket_path), 'provider': go['provider'],
                  'enabled_models': go['enabled_models'], 'max_concurrent_calls': slots.limit,
                  'stale_socket_removed': stale_removed, 'interrupted_calls_found': recovered['interrupted'],
                  'unrecorded_uncertain_found': recovered['unrecorded_uncertain']})
            signal.sigwait(STOP_SIGNALS)
            begin_stop(server, slots)
            runner.join()
        finally:
            slots.trip()
            if runner.is_alive():  # Only if something above failed before the stop.
                server.shutdown()
                runner.join()
            # Closes the listening socket first, then waits for in-flight calls to finish and settle.
            server.server_close()
            trials.close()
            remove_own_socket(socket_path, bound)
        if failure:
            raise failure[0]
        log_event({'status': 'stopped', 'socket': str(socket_path)})
    finally:
        os.close(serve_lock)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('phase', choices=('init', 'activate', 'serve', 'stop', 'status', 'probe'))
    parser.add_argument('--private', type=Path, required=True)
    parser.add_argument('--go', type=Path)
    parser.add_argument('--socket', type=Path)  # serve only, and required there: no built-in name.
    parser.add_argument('--model')  # probe only, and required there.
    args = parser.parse_args(argv)
    try:
        uses_go = args.phase in ('init', 'activate', 'serve', 'probe')
        if uses_go and args.go is None:
            raise SafetyError('ROOT_GO_REQUIRED')
        # No helper code runs before its custody, and with a GO its bound hash, are checked.
        load_helper(go_helper_sha256(args.go) if uses_go else None)
        if args.phase == 'init':
            result = init_state(args.private, args.go)
        elif args.phase == 'activate':
            result = activate(args.private, args.go)
        elif args.phase == 'stop':
            result = stop_authority(args.private)
        elif args.phase == 'status':
            result = status(args.private)
        elif args.phase == 'probe':
            if args.model is None:
                raise SafetyError('MODEL_REQUIRED')
            result = probe(args.private, args.go, args.model)
        else:
            if args.socket is None:
                raise SafetyError('ROOT_SOCKET_REQUIRED')
            serve(args.private, args.go, args.socket)
            return 0
        emit(result)
        return 0
    except BaseException as error:
        refusal = {'status': 'refused', 'error_class': type(error).__name__}
        if isinstance(error, SafetyError):
            refusal['error'] = str(error)  # Fixed public codes only; never exception text from elsewhere.
        if isinstance(error, FenceRequired):
            refusal['missing'] = error.missing  # Fixed check names: which part of the fence is absent.
        emit(refusal)
        return 2


if __name__ == '__main__':
    raise SystemExit(main())
