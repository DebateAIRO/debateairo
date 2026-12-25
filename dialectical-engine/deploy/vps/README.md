# DebateAI VPS deployment baseline

Everything in `deploy/vps/` plus `deploy/postgres/` is the hosted deployment ruled in **R2**
(mission `2026-09-01-security-hardening`, PLAN §8 Task C3). It is configuration, units, scripts
and this runbook. It has **never been booted** — read §10 before treating any line here as
observed behaviour.

Before an upgrade to a release with the new answers (the end game), read "Before the first upload with results" in the release
guide, `deploy/preview-release/v1/README.md`.

Audit corrections folded in: `L2-F3` (backups must carry custody, secrets escrowed separately),
`L5-F6` (database-level settings, never per-role), `L5-F7` (native Postgres, TLS material named),
`L5-F8` (globals, `core.run`, chain verification), `L5-F11` (never log statements or parameters),
`L7-F2` (dedicated Hatchet role), `L7-F3` (no seeded admin credentials), `L7-F7`
(`ProtectProc=invisible`).

Refreshed by Task 14 (2026-09-25) for everything ruled since: the support chat and the
observation agent, the support KEK in escrow (`DL2-F5`), CONNECT for the support roles (`DL5-F7`),
the support CLIs' URL shapes (`DL7-F6`), unwired principals provisioned expired (V-20), the custody
group (V-19), master-key rotation (V-3), the hosted deployment and its vendors (V-9, V-30) and the
cost envelopes (V-28). §10 lists what is still NOT true of this kit.

**The settings publication commands of this guide are removed.** `pnpm register:publish-hosted` and
`pnpm hosted:publish-provider-set` sealed settings for a server whose programs hold the AI companies' keys
themselves (the credential files of §11). Every live call now goes through a gate (a small program per AI company,
on the server, that holds the key), and the live site publishes its settings with publish kit v3
(`deploy/preview-release/v1/README.md`). Both commands and their code are gone, so a server set up from this guide
can no longer seal a settings version. Every step below that ran one of them is kept as a record only: its command
line is commented out, and its prose says the command is removed. The files in `deploy/vps/register/` stay as the
reference for the shape of each settings row.

---

## 1. Topology

One machine. Exactly one process listens on a public interface.

```text
        internet
           |  443 (and 80, redirect only)
       [ Caddy ]                      automatic TLS, HSTS preload, 1MB body cap
           |  127.0.0.1:481 (slot A) or 127.0.0.1:482 (slot B), whichever is ready
       [ debateai-ui@<label> ]        Next front door, custom server.mjs
           |  127.0.0.1:491 (slot A) or 127.0.0.1:492 (slot B), its own release's API
       [ debateai-api@<label> ]       Fastify
           |                   \
   unix socket                   127.0.0.1:7077 (gRPC, TLS)
           |                             |
 [ postgresql.service ]           [ hatchet-lite ]      the only container
   native, apt postgresql-18        loopback-published
           |                             |
           +------ unix socket ----------+
                                         |
                                 [ debateai-runner@<label> ]  -> maker CLIs (outbound only)
```

- **Nothing but Caddy binds a public address.** The API is `127.0.0.1:491`, the UI is
  `127.0.0.1:481` (slot A; slot B's are `127.0.0.1:492` and `127.0.0.1:482`), Caddy's own check
  site is `127.0.0.1:3090` (§6), Hatchet publishes `127.0.0.1:8888` and `127.0.0.1:7077`,
  PostgreSQL listens on `127.0.0.1, ::1` and its unix socket.
- **Only the website and API units can bind the slot ports.** They are below 1024. Both units hold
  `CAP_NET_BIND_SERVICE`, limited to their own two ports (`SocketBindAllow=`), and no other unit of
  this kit holds it (NV-55). No unprivileged process can bind them. §2 checks that the limit is
  enforced and that no program on the box carries the capability as a file capability; §10 names
  what stays outside this rule.
- **Releases run side by side (side-by-side spec §10).** Each release lives in its own root-owned
  folder `/opt/debateai/releases/<label>/` and runs as its own instances
  `debateai-api@<label>.service`, `debateai-ui@<label>.service` and
  `debateai-runner@<label>.service`. During an upgrade the older release's runner keeps finishing
  its own debates while the newer release serves; §5 "Side-by-side upgrades" is the order. The
  operator checkout `/opt/debateai/dialectical-engine` holds the tools root runs (backups, the
  country data refresh, the billing setup, the restore drill, the release tool); no application
  unit runs from it.
- **PostgreSQL is native, not a container.** With a bridge-networked database the host's client
  address is the docker gateway (172.x), which would force a plaintext `host` rule for the whole
  subnet and make the `hostssl`-only `pg_hba` dishonest (audit L5-F7).
- **Docker publishes bypass `ufw`** through the `DOCKER` iptables chain. Every publish is bound to
  `127.0.0.1`, but on some engines that alone does not keep other hosts out. A neighbour on the
  provider's network could send packets for `127.0.0.1` to this host's MAC address, or route to
  the container's own bridge address, and either would reach Hatchet.
  `debateai-ingress-guard.service` (§5) therefore drops, before Docker sees them, every packet that
  does not arrive on `lo` and is either for `127.0.0.0/8` or TCP to Hatchet's two ports (7077,
  8888), whatever the installed Docker version (NV-56).
- **V-9(a) and (b), ruled 2026-09-22:** native PostgreSQL on this host (above), and no Hatchet
  dashboard exposed in production. The dashboard on 8888 is published on loopback only — the
  architecture test pins every compose publish to `127.0.0.1` — and nothing in the `Caddyfile`
  proxies to it. It is reachable **only through an SSH tunnel** from your own computer
  (`ssh -L 8888:127.0.0.1:8888` to this host). It is not part of normal operation.
- The observation agent (§12) has a unit here but is **not enabled**: it has only ever run on
  macOS.

### Boot order

`postgresql.service` -> `debateai-hatchet.service` -> `debateai-api@<label>.service` ->
`debateai-ui@<label>.service`, and `debateai-runner@<label>.service` after Hatchet. Only the
current release's instances are enabled, so only they start at boot. `debateai-backup.timer` is
independent and needs only `postgresql.service`, as would `debateai-observation-agent.service`
once it is enabled (§12). The units encode this with `After=` and `Wants=`: Hatchet is wanted,
never required, so restarting it never stops a release's API or a draining runner mid-call
(side-by-side spec §4). The API and runner still require PostgreSQL, and each website is bound to
its own release's API (`BindsTo=`). `debateai-ingress-guard.service` runs before Docker itself,
and Hatchet does not start without it.

**One API serves at a time.** The support chat's counts live in the API process's memory only
(message and session limits, pauses and the daily model-call count): a restart clears them and two
serving APIs would count separately. During an upgrade the newer release's API starts in the spare
slot but stays not-ready, and the switch is break-before-make: the older pair stops taking
requests first, the newer pair takes them a few seconds later, and Caddy holds any request in
between (§6). The older pair is then stopped. Keep it that way (go-live checklist line 4).

---

## 2. Host preparation

```sh
# Firewall. Docker's published ports are NOT filtered by this — see §1; the ingress guard (§5) drops off-host traffic to 127.0.0.0/8 and to Hatchet's ports.
ufw default deny incoming
ufw default allow outgoing
ufw allow 22,80,443/tcp
ufw enable

# Unattended security updates, with a reboot window (kernel updates otherwise never land).
apt install unattended-upgrades
dpkg-reconfigure -plow unattended-upgrades
#   Unattended-Upgrade::Automatic-Reboot "true";
#   Unattended-Upgrade::Automatic-Reboot-Time "04:30";

# SSH: key-only, no root login, no password auth.
#   PermitRootLogin no / PasswordAuthentication no / KbdInteractiveAuthentication no
apt install fail2ban

# Clock. TOTP verification fails on a drifting clock.
apt install chrony && timedatectl set-ntp true

# Swap OFF, or encrypted: key material must never page to disk in the clear.
swapoff -a

apt install postgresql-18 caddy docker.io docker-compose-v2 age rclone postfix
# No program may carry CAP_NET_BIND_SERVICE as a file capability (NV-55): both lines print nothing (see "No file capability" below).
command -v getcap >/dev/null || echo GETCAP_MISSING
getcap -r / 2>/dev/null | grep -i cap_net_bind_service
```

Before the first enable in §5, check that this host has the raw table:
`iptables -w -t raw -S PREROUTING` must print the chain, not an error. Some container-based VPS
products (LXC, OpenVZ) do not offer it, and there the ingress guard fails, so Docker never
starts. To check the `multiport` and `comment` matches too, run the two `iptables … -C` checks of
`debateai-hatchet.service`'s `ExecStartPre=` lines by hand before the guard has run: exit 1
("Bad rule") means the table and both matches are there, exit 2 ("Couldn't load match") means a
match is missing (NV-56).

**systemd 254 or later.** The API unit uses `RestartMode=direct`, so a crash restart of a
release's API does not stop its website (the website is bound to its API, §1). An older systemd
ignores the line with a warning, and then every API crash leaves that release's website stopped
until it is started by hand. Check before the first install (the first line it prints names the
version):

```sh
systemctl --version
```

**The BPF framework, and a probe of the port limit (NV-55).** The version line's feature list must
also contain `+BPF_FRAMEWORK`. The website and API units hold `CAP_NET_BIND_SERVICE` limited to
their own two slot ports with `SocketBindAllow=` and `SocketBindDeny=` (§5), and systemd enforces
those lines only through its BPF framework: without it, it accepts them and ignores them. The probe
below needs `/usr/bin/python3` (Ubuntu Server has it; a minimal Debian may not, so install
`python3-minimal` first there). Run it:

```sh
systemctl --version | grep -q -- '+BPF_FRAMEWORK' || echo BPF_FRAMEWORK_MISSING
P() { systemd-run --quiet --wait --pipe --collect -p User=nobody -p NoNewPrivileges=yes -p CapabilityBoundingSet=CAP_NET_BIND_SERVICE -p AmbientCapabilities=CAP_NET_BIND_SERVICE -p SocketBindAllow=tcp:483 -p SocketBindDeny=tcp:1-1023 -p SocketBindDeny=udp:1-1023 /usr/bin/python3 -c "import socket; socket.socket().bind(('127.0.0.1', $1)); print('bound', $1)"; }
P 483; P 484
```

- `P 483` must print `bound 483`: the grant works.
- `P 484` must fail with `PermissionError`: the limit is enforced. The probe sends no traffic, and
  nothing in the kit uses 483 or 484.
- If the first line prints `BPF_FRAMEWORK_MISSING`, or `P 484` binds, stop and ask before going on.
- Repeat the block after every systemd upgrade.

**No file capability (NV-55).** The two lines after `apt install` in the first block must print
nothing. `GETCAP_MISSING` means `getcap` is not installed: `apt install libcap2-bin`, then run both
lines again. If the second line lists `/usr/bin/caddy`, first confirm that
`systemctl show -p AmbientCapabilities caddy` names `cap_net_bind_service` (Caddy's own unit grants
it), then run `setcap -r /usr/bin/caddy && systemctl restart caddy`, and check again after every
`apt upgrade` that touches caddy. Any other line: stop and ask (lines under `/var/lib/docker/` are
files only root can reach).

**The reserved ports (NV-55).** The slot ports (§1) stay reserved only while
`net.ipv4.ip_unprivileged_port_start` is above them. Install the kit's pin from the operator
checkout and load it:

```sh
install -m 0644 /opt/debateai/dialectical-engine/deploy/vps/sysctl.d/99-zz-debateai-reserved-ports.conf /etc/sysctl.d/ && sysctl -p /etc/sysctl.d/99-zz-debateai-reserved-ports.conf
```

It must print `net.ipv4.ip_unprivileged_port_start = 1024`. After the first reboot,
`sysctl net.ipv4.ip_unprivileged_port_start` must print the same, and `release.mjs check` reads it
at every release (`SLOT_FREE`, §5). The file's name sorts after Debian and Ubuntu's
`99-sysctl.conf`, so a line there cannot lower it at boot.

Create the three service users, the custody group and the runtime trees:

```sh
for service in api ui runner; do
  adduser --system --group --no-create-home --home /nonexistent "debateai-$service"
done
adduser --system --group --no-create-home --home /nonexistent debateai-geoip
adduser debateai-api postdrop     # postfix maildrop is setgid; NoNewPrivileges neuters setgid
groupadd --system debateai-custody
usermod -a -G debateai-custody debateai-api
usermod -a -G debateai-custody debateai-runner
install -d -m 0755 -o root -g root /var/lib/debateai /var/lib/debateai/api
install -d -m 0700 -o debateai-api -g debateai-api \
  /var/lib/debateai/api/publication-keys /var/lib/debateai/api/audit-keys
install -d -m 0700 -o debateai-api -g debateai-api /var/lib/debateai/data-exports
install -d -m 0700 -o debateai-api -g debateai-api /var/lib/debateai/api/restore-fence
install -d -m 2750 -o debateai-api -g debateai-custody /var/lib/debateai/api/user-deks
```

The user-DEK store is the one tree two principals read, so it is the one tree that gets the
custody group (V-19, below). The other two are written and read by `debateai-api` alone and stay
`0700`.

The two directories above them are created explicitly and left `0755 root:root`. The runner has
to traverse both to reach the store, they hold nothing secret at their own level, and a tree that
exists only as a by-product of creating its leaves has a mode nobody chose.

The setgid bit on the store is load-bearing: without it, a record the API creates takes the API's
own primary group and the runner is locked out again.

Both units also declare `SupplementaryGroups=debateai-custody`. Each sets `User=` and `Group=`
explicitly, and systemd then does not consult the group database for that user's other groups, so
`usermod -a -G` alone would leave the process outside the group. Group membership is read at
process start: restart both units after either change.

---

## 3. `/etc/debateai` layout

| Path | Mode | Owner | Holds |
|---|---|---|---|
| `/etc/debateai` | `0755` | `root:root` | the tree below (traversable; nothing secret at this level) |
| `/etc/debateai/api.env` | `0640` | `root:debateai-api` | API `EnvironmentFile`: written by root, read by systemd as root and by the API's own group; no service user can change it (NV-52) |
| `/etc/debateai/ui.env` | `0640` | `root:debateai-ui` | UI `EnvironmentFile`: written by root, read by systemd as root and by the UI's own group; no service user can change it (NV-52) |
| `/etc/debateai/runner.env` | `0640` | `root:debateai-runner` | runner `EnvironmentFile`: written by root, read by systemd as root and by the runner's own group; no service user can change it (NV-52) |
| `/etc/debateai/observation-agent.env` | `0600` | `debateai-observer` | observation agent `EnvironmentFile` (§12; the unit is not enabled) |
| `/etc/debateai/hatchet.env` | `0600` | `root:root` | container `env_file`: `DATABASE_URL`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `SERVER_ENCRYPTION_*`; `debateai-hatchet.service` checks the admin pair before every start (§5) |
| `/etc/debateai/hatchet.pgpass` | `0600` | `root:root` | the `debateai_prod_hatchet` role's password, read once by `bootstrap.sql` (§4) |
| `/etc/debateai/api/` | `0700` | `debateai-api` | `kek.bin`, `corpus-kek.bin`, `blind-index-key.bin`, `audit-source-ip-salt.bin`, `support-kek.bin` (the support chat's master key — the file name is checked and must be exactly this), `records-key.bin` (the records key, §9) |
| `/etc/debateai/api/providers/` | `0700` | `debateai-api` | the API's own copy of each vendor credential (V-9, §11) |
| `/etc/debateai/api/billing/` | `0700` | `debateai-api` | billing's key files, written only by the guided setup (§14.2): `netopia-api-key`, `quaderno-api-key`, `smartbill-credentials` and `owner-report-email` (`0600`, `debateai-api`), and NETOPIA's public key `netopia-ipn-keys.pem` (`0644`, owned by root). The setup refuses (`BILLING_SETUP_UNSAFE_FOLDER`) unless `/etc/debateai/api`, and this folder if it exists, are real folders, not links, owned by `debateai-api` |
| `/etc/debateai/runner/` | `0700` | `debateai-runner` | `kek.bin` (the runner's own copy of the same bytes — a master-key rotation must replace this file too, §3 "Changing a master key") |
| `/etc/debateai/runner/providers/` | `0700` | `debateai-runner` | the runner's own copy of each vendor credential (V-9, §11) |
| `/etc/debateai/api-previous/`, `/etc/debateai/runner-previous/` | `0700` | `debateai-api`, `debateai-runner` | the previous master keys, **only during a changeover** (§3 "Changing a master key"); absent in the steady state |
| `/etc/debateai/observation-agent/` | `0700` | `debateai-observer` | `targets.d/` (the production targets catalog, none ships yet) and the optional `hatchet-token` (§12) |
| `/etc/debateai/postgres-tls/` | `0700` | `postgres` | `server.crt`, `server.key`, `ca.crt` |
| `/etc/debateai/hatchet-tls/` | `0755` | `root:root` | `server.crt`, `server.key` (`0640 root:docker`), `ca.crt` |
| `/etc/debateai/ui-edge.secret` | `0400` | `debateai-ui` | the C2b edge secret, the UI's copy |
| `/etc/debateai/ui-edge.caddy.secret` | `0640` | `root:caddy` | the same bytes, Caddy's copy (the `Caddyfile` reads this one) |
| `/etc/debateai/ui-api-proof.secret` | `0400` | `debateai-ui` | the UI-to-API proof (NV-03), the UI's copy |
| `/etc/debateai/api/ui-api-proof.secret` | `0600` | `debateai-api` | the same bytes, the API's copy |
| `/etc/debateai/payment-marks/` | `0755` | `root:root` | `netopia.svg`, `visa.svg`, `mastercard.svg` (each `0644`, owned by root): the official payment marks Caddy serves at `/payment-marks/<name>.svg` (§6, §14.7); never in the repository or a release folder |
| `/etc/debateai/backup.conf` | `0600` | `root:root` | age **public** keys and paths — see `backup.conf.example` |
| `/run/debateai/support-config/` | `0700` | `root:root` | `operator.json`, the JIT support-config operator credential the provisioner publishes (§4, §13). Under `/run`, so it does not survive a reboot |
| `/run/debateai/support-data/` | `0700` | `root:root` | `api-support.json`, the support data credential `support:status` and `support:shred` read (§13), written for the length of an operator session |
| `/var/lib/debateai` | `0755` | `root:root` | the tree below (traversable; nothing secret at this level) |
| `/var/lib/debateai/api` | `0755` | `root:root` | the tree below (traversable; nothing secret at this level) |
| `/var/lib/debateai/api/user-deks` | `2750` | `debateai-api:debateai-custody` | user-DEK store — the one tree the runner also reads (V-19) |
| `/var/lib/debateai/api/publication-keys` | `0700` | `debateai-api` | publication-key store |
| `/var/lib/debateai/api/audit-keys` | `0700` | `debateai-api` | audit-key store |
| `/var/lib/debateai/data-exports` | `0700` | `debateai-api` | transient encrypted exports; excluded from backups |
| `/var/lib/debateai/api/billing-notice-spool` | `0700` | `debateai-api` | optional (§14.5): NETOPIA messages the database could not store, sealed, kept at most 14 days; not in the backups |
| `/var/lib/debateai/api/restore-fence` | `0700` | `debateai-api` | the restore fence (`fence`, 0600, written by the API every minute; NV-07): **never** in a backup, never restored, never copied to another host |
| `/var/lib/debateai-geoip` | `0755` | `debateai-geoip` | the DB-IP Lite country file and the Tor exit list (public data, `0644`), written only by `debateai-geoip-refresh.service` (§5 "Country data") |

`/etc/default/caddy` carries `DEBATEAI_PUBLIC_HOSTNAME` and `DEBATEAI_ACME_EMAIL`.

The three base `EnvironmentFile`s are root's, like the per-release overlays (§5). systemd reads
them as root, and the units' root hooks (`ExecStartPre=+`, `ExecStopPost=+`) run with what they
set, so a service user who could edit its own file could reach root (NV-52). Install them once,
as root, from `/opt/debateai/dialectical-engine`, then fill in each placeholder with `sudoedit`:

```sh
for service in api ui runner; do test -e "/etc/debateai/$service.env" || install -m 0640 -o root -g "debateai-$service" "deploy/vps/env/$service.env.example" "/etc/debateai/$service.env"; done
```

A host that installed them under the older rule (`0600`, owned by the service user) replaces
each once with a new root-owned copy, renamed over the old file. A `chown` in place would leave
any file handle the service user already holds open for writing. The line prints
`640 root:debateai-<service> <path>` for each file, then fails if any file is not root's `0640`,
or if any file still sets a loader or Node start-up variable. That content was writable by the
service user until now, so read every file through once with `sudoedit`:

```sh
for service in api ui runner; do install -m 0640 -o root -g "debateai-$service" "/etc/debateai/$service.env" "/etc/debateai/.$service.env.nv52" && mv -f "/etc/debateai/.$service.env.nv52" "/etc/debateai/$service.env"; done && stat -c '%a %U:%G %n' /etc/debateai/api.env /etc/debateai/ui.env /etc/debateai/runner.env && test "$(stat -c '%U:%a' /etc/debateai/api.env /etc/debateai/ui.env /etc/debateai/runner.env | sort -u)" = root:640 && ! grep -nE '^[[:space:]]*(export[[:space:]]+)?(LD_[A-Z_]+|GLIBC_TUNABLES|GCONV_PATH|LOCPATH|NODE_OPTIONS|NODE_PATH)[[:space:]]*=' /etc/debateai/api.env /etc/debateai/ui.env /etc/debateai/runner.env
```

### The database principals each file names

Every URL below goes over the unix socket (`?host=/var/run/postgresql`), so the password is the
only secret in it. The passwords are the ones handed to `pnpm db:provision-principals` (§4); the
observation agent's is set separately (§12).

| `EnvironmentFile` key | Principal (P3-01) | Role | Purpose |
|---|---|---|---|
| `api.env` `DATABASE_URL` | `api-runtime` | `debateai_prod_api_runtime` | the API's product runtime: signed-in requests, each seeing only its own account's rows |
| `api.env` `CONTENT_PROVISION_DATABASE_URL` | `api-content-provision` | `debateai_prod_api_content_provision` | run content keys, server-side ask admission |
| `api.env` `SUPPORT_DATABASE_URL` | `api-support` | `debateai_prod_api_support` | **the support database principal**: the support chat's data plane, and the ONLY database the master-key rotation opens (it alone may rewrite the two support key columns) |
| `api.env` `AUTHORIZATION_DATABASE_URL` | `api-authorization` | `debateai_prod_api_authorization` | step-up session rotation |
| `api.env` `API_SYSTEM_DATABASE_URL` | `api-system` | `debateai_prod_api_system` | cross-account work outside a request (D29): the API's background jobs, boot checks and room-decision pool, and the owner's billing commands (among them the resume command `pnpm billing:renewal-resume`), the dispute command `pnpm billing:dispute`, the withdrawal command `pnpm billing:withdraw`, the tax summary `pnpm billing:tax-summary` (read-only), the e-Factura status command `pnpm billing:efactura-status` and the invoice command `pnpm billing:invoice`, all run as the API with this URL from the same file |
| `api.env` `API_AUTHORIZATION_SYSTEM_DATABASE_URL` | `api-authorization-system` | `debateai_prod_api_authorization_system` | cross-account work outside a request (D29) on the authorization pool |
| `api.env` `PUBLICATION_CLEANUP_DATABASE_URL` | `api-publication-cleanup` | `debateai_prod_api_publication_cleanup` | publication-key cleanup |
| `api.env` `ERASURE_DATABASE_URL` | `api-erasure` | `debateai_prod_api_erasure` | account and private-run erasure |
| `api.env` `DATA_EXPORT_DATABASE_URL` | `api-data-export` | `debateai_prod_api_data_export` | the data-export worker: claim, snapshot read, complete, fail, sweep — never a request route (V-25) |
| `runner.env` `DATABASE_URL` | `runner-runtime` | `debateai_prod_runner_runtime` | the runner, and its two read-only reports, run as the runner: the disclosure report `pnpm ops:serve-disclosure` (§11, "One answer's record") the cost read-out `pnpm ops:cost-readout` (§11, "Where the money went") and the collided quotes `pnpm ops:collided-quotes` (§11, "Which two texts collided") |
| `observation-agent.env` `OBSERVATION_DATABASE_URL` | `observation-agent` | `debateai_observation_agent` | the observation agent (§12); reads the threshold policy, cannot write it |
| `observation-threshold-operator.env` `OBSERVATION_THRESHOLD_OPERATOR_DATABASE_URL` | `observation-threshold-operator` | `debateai_observation_threshold_operator` | `oactl thresholds apply` only — the one principal that may write the threshold policy (§12, `DL7-F9`) |

### The key-file contract

Every `*_PATH` key is a **raw 32-byte file** — not hex, not base64. Every line that creates a
secret in this runbook begins with `test ! -e`: on a second paste the file already exists and the
line does nothing, because replacing a live master key replaces the only key every stored record
is wrapped under. A key that must really change goes through §3 "Changing a master key". (One
exception, the UI-to-API proof below: its `W` line writes under a temporary name with noclobber
(`set -C`), and its own guard line runs it only when neither copy exists.)

```sh
install -d -m 0700 -o debateai-api -g debateai-api /etc/debateai/api
test ! -e /etc/debateai/api/kek.bin && (umask 0177 && head -c 32 /dev/urandom > /etc/debateai/api/kek.bin) && chown debateai-api:debateai-api /etc/debateai/api/kek.bin
```

- `@debateai/crypto` refuses a hex or base64 file (65 / 45 bytes) with an opaque `KEK_UNRESOLVED`.
- It requires **mode exactly `0600`** and reads the file **as the service user**. A root-owned
  `0600` key file is unreadable by the service — `EnvironmentFile` semantics (read by root, handed
  over) do **not** carry over to key files.
- Directories are `0700`, owned by the same service user.
- The six secrets must be pairwise distinct: the API refuses at boot with
  `SECRET_DOMAIN_MUST_BE_SEPARATE` if two paths resolve to the same bytes or the same inode, and
  with `SUPPORT_KEK_PATH_MUST_BE_SEPARATE` if the support KEK is one of the other four, and with
  `RECORDS_KEY_PATH_MUST_BE_SEPARATE` if the records key path names any other key file.

The other five are made the same way. Each is its own 32 random bytes:

```sh
test ! -e /etc/debateai/api/corpus-kek.bin && (umask 0177 && head -c 32 /dev/urandom > /etc/debateai/api/corpus-kek.bin) && chown debateai-api:debateai-api /etc/debateai/api/corpus-kek.bin
test ! -e /etc/debateai/api/blind-index-key.bin && (umask 0177 && head -c 32 /dev/urandom > /etc/debateai/api/blind-index-key.bin) && chown debateai-api:debateai-api /etc/debateai/api/blind-index-key.bin
test ! -e /etc/debateai/api/audit-source-ip-salt.bin && (umask 0177 && head -c 32 /dev/urandom > /etc/debateai/api/audit-source-ip-salt.bin) && chown debateai-api:debateai-api /etc/debateai/api/audit-source-ip-salt.bin
test ! -e /etc/debateai/api/support-kek.bin && (umask 0177 && head -c 32 /dev/urandom > /etc/debateai/api/support-kek.bin) && chown debateai-api:debateai-api /etc/debateai/api/support-kek.bin
test ! -e /etc/debateai/api/records-key.bin && (umask 0177 && head -c 32 /dev/urandom > /etc/debateai/api/records-key.bin) && chown debateai-api:debateai-api /etc/debateai/api/records-key.bin
```

The runner's own copy of the user-DEK KEK is the SAME 32 bytes as `/etc/debateai/api/kek.bin`,
in a file its own user owns:

```sh
install -d -m 0700 -o debateai-runner -g debateai-runner /etc/debateai/runner
test ! -e /etc/debateai/runner/kek.bin && install -m 0600 -o debateai-runner -g debateai-runner /etc/debateai/api/kek.bin /etc/debateai/runner/kek.bin
```

The edge secret is text, not a key. It exists twice: the UI's copy, which the UI refuses unless
no group or other bit is set (`0400 debateai-ui`), and Caddy's copy, `0640 root:caddy` under its
own name, because Caddy runs as `caddy` and could not read the UI's:

```sh
test ! -e /etc/debateai/ui-edge.secret && (umask 0277 && openssl rand -base64 32 | tr '+/' '-_' | tr -d '=' > /etc/debateai/ui-edge.secret) && chown debateai-ui:debateai-ui /etc/debateai/ui-edge.secret
test ! -e /etc/debateai/ui-edge.caddy.secret && install -m 0640 -o root -g caddy /etc/debateai/ui-edge.secret /etc/debateai/ui-edge.caddy.secret
```

At least 43 base64url characters. Caddy sends its copy as `X-Debateai-Edge-Secret`; the UI
compares it with its own using `timingSafeEqual` and only then believes `X-Forwarded-For`. The two
files must hold the same bytes: to change the secret, remove both and paste the block again, then
restart the current release's website (`systemctl restart debateai-ui@$label`, §5 "The current release") and
restart Caddy (§6).

The UI-to-API proof (NV-03) is text too, and it also exists twice: the UI's copy (`0400 debateai-ui`)
and the API's copy (`0600 debateai-api`, in the `0700` API key folder), the same bytes. The API trusts a
loopback peer's `X-Forwarded-For`, and the edge country, only from a request that carries this proof;
any other local process that opens the API port is just itself. The hosted API refuses to start without
its copy (`UI_API_PROOF_REQUIRED`), and the website, which trusts Caddy, refuses to start without its own
(`DIALECTICAL_UI_API_PROOF_REQUIRED`). A pair whose copies differ, or where only one side holds one, never
turns ready: its website's `/readyz` says `UI_API_PROOF_REFUSED`, so Caddy never routes to it and the
release tool refuses to switch to it. The proof must differ from the edge secret, which Caddy's group can
read (`DIALECTICAL_UI_API_PROOF_REUSES_EDGE_SECRET`). The block writes both copies under temporary names,
moves them into place, then compares them and checks their length:

```sh
W() { ( set -C; umask 0277 && openssl rand -base64 32 | tr '+/' '-_' | tr -d '=' > /etc/debateai/ui-api-proof.secret.new ) && chown debateai-ui:debateai-ui /etc/debateai/ui-api-proof.secret.new && install -m 0600 -o debateai-api -g debateai-api /etc/debateai/ui-api-proof.secret.new /etc/debateai/api/ui-api-proof.secret.new && mv /etc/debateai/api/ui-api-proof.secret.new /etc/debateai/api/ui-api-proof.secret && mv /etc/debateai/ui-api-proof.secret.new /etc/debateai/ui-api-proof.secret; }
test -e /etc/debateai/ui-api-proof.secret || test -e /etc/debateai/api/ui-api-proof.secret || W
cmp -s /etc/debateai/ui-api-proof.secret /etc/debateai/api/ui-api-proof.secret || echo UI_API_PROOF_COPIES_DIFFER
test "$(wc -c < /etc/debateai/ui-api-proof.secret)" -ge 43 || echo UI_API_PROOF_TOO_SHORT
```

`W` runs only when neither copy exists, and noclobber (`set -C`) refuses a temporary file an earlier run
left behind: a run that stopped half-way leaves `/etc/debateai/ui-api-proof.secret.new` or
`/etc/debateai/api/ui-api-proof.secret.new`, so remove both before running `W` again.
`UI_API_PROOF_COPIES_DIFFER` means the two files are not the same bytes (or one is missing): remove both
and paste the block again. `UI_API_PROOF_TOO_SHORT` means `openssl` failed (the line runs without
`pipefail`): both copies are then empty and both services refuse to start; remove both files and paste
the block again. Like the edge secret, the proof is not escrowed: no stored data depends on it, so a lost
copy is replaced by removing the other one and pasting the block again.

A host whose `/etc/debateai/api.env` was installed before this release adds the API's line by hand, with
`sudoedit /etc/debateai/api.env` (the file is `0640 root:debateai-api`, §3 above): the line is
`UI_API_PROOF_PATH=/etc/debateai/api/ui-api-proof.secret`, as `env/api.env.example` has it. Without it the
hosted API refuses to start (`UI_API_PROOF_REQUIRED`). A host that installs `api.env` from the example after
this release gets the line from the example. This is the precedent of §5 "Upgrading an existing host (paid
plans Part 1a)", step 2 (`RECORDS_KEY_PATH`). The website's line, `DIALECTICAL_UI_API_PROOF_PATH`, is in the
`debateai-ui@.service` unit itself, and the kit installs units only at the first release (§5): a host whose
units predate this release reinstalls that unit,
`install -m 0644 deploy/vps/systemd/debateai-ui@.service /etc/systemd/system/`, then runs
`systemctl daemon-reload`, as for the ingress guard (§5). Without it the new website refuses to start
(`DIALECTICAL_UI_API_PROOF_REQUIRED`).

To change the proof, prefer doing it right before a release: run `W`, the `cmp` line and the length line,
then stage and switch the release as usual. The new pair reads the new bytes at its start, while the old
pair keeps the old bytes in memory until it stops, so nothing goes down. Until that switch, a crash restart
of either half of the old pair would read the new bytes while the other half holds the old ones: its
website then reports `UI_API_PROOF_REFUSED` and Caddy takes it out until the switch, so keep that window
short. Without a release, run `W` and both checks, then, in a maintenance window, restart the current
release's API and website together (`systemctl restart debateai-api@$label debateai-ui@$label`, with the
current label). The website is bound to its API (`BindsTo=`), so this is a short outage of the only
healthy slot.

### Custody and the three service users — the custody group (V-19, ruled 2026-09-22)

One OS user per service is right for almost everything: the UI cannot read `api.env`, and the
runner cannot read the blind-index key, the audit key store or the audit source-IP salt.

It did **not** work for one thing. With `CONTENT_ENCRYPTION_ENABLED=true` the runner reads the
**same** user-DEK store the API writes (`apps/runner/src/main.ts:51`, measured at this commit).
`FileUserDekStore.load`
required mode **exactly `0600`**, so only the file's owner could read it — two OS users could not
share that store, and a POSIX ACL does not help because the ACL mask surfaces in the group bits
and the exact-`0600` check then fails.

The KEK is worked around by giving the runner its own `0600` copy of the same bytes — a copy an
operator must keep in step by hand, which is why a master-key rotation replaces the runner's file
as well as the API's (§3 "Changing a master key"). The DEK store
cannot be: the API writes it continuously and a copy would go stale. V ruled the custody group,
keeping three users, because running one user would hand the runner — the process that talks to
third-party model CLIs — the identity key material it must never touch.

Both units now read `DEBATEAI_CUSTODY_GROUP` from their `EnvironmentFile` and hand it to
`@debateai/crypto` at start-up. It is **opt-in**: with the setting absent
the contract is exactly what it was — `0600` file owned by the calling uid, one link, exact size,
inside a `0700` directory owned by the same uid. With it set, one second shape is also accepted:

| | Accepted without the setting | Also accepted with the setting |
|---|---|---|
| key file / wrapped-key record | `0600`, owned by the caller | `0640`, group = the custody group |
| its directory | `0700`, owned by the caller | `0750`, group = the custody group |

Nothing else relaxes. Any world bit, any group-write bit, any execute bit, a group that is not
the named one, a symlink, a second hard link or a wrong size is refused exactly as before. The
group grants **read**, never write: only the tree's owner (`debateai-api`) can replace a record,
and the runner unit's `ReadOnlyPaths` pins that from the other side too.

Set the same value in both `api.env` and `runner.env`. A decimal gid is accepted in place of the
name, which is what a host without a POSIX group database should use. A name that the host cannot
resolve refuses at boot with `CUSTODY_GROUP_UNRESOLVED` rather than quietly falling back.

The store follows its own root: `@debateai/crypto` writes the group modes only into a store root
that already carries the custody group, so the publication-key and audit-key trees keep the
single-owner modes with the same setting on. Check the tree after provisioning:

```sh
stat -c '%a %U %G %n' /var/lib/debateai/api/user-deks
stat -c '%a %U %G %n' /var/lib/debateai/data-exports
stat -c '%a %U %G %n' /var/lib/debateai/api/restore-fence
find /var/lib/debateai/api/user-deks ! -group debateai-custody -print
find /var/lib/debateai/api/user-deks -type d ! -perm 2750 -print -o -type f ! -perm 0640 -print
```

The `find` printing nothing is the pass. If the API wrote records before the group existed, they
are `0600` in `0700` directories and the runner cannot read them; re-set the tree once, with the
API stopped, before go-live or while no debate runs and no release is draining (`$label` is the
current release, §5 "The current release"):

```sh
systemctl stop debateai-api@$label debateai-runner@$label
chgrp -R debateai-custody /var/lib/debateai/api/user-deks
find /var/lib/debateai/api/user-deks -type d -exec chmod 2750 {} +
find /var/lib/debateai/api/user-deks -type f -exec chmod 0640 {} +
systemctl start debateai-api@$label debateai-runner@$label
```

### Changing a master key (V-3)

Three master keys wrap stored keys: `KEK_PATH` (the per-user DEKs),
`CORPUS_KEK_PATH` (the publication keys) and `SUPPORT_KEK_PATH` (the support
session and case keys, which live in Postgres). One command rotates all three.
It re-wraps keys and **never re-encrypts content**: a master key wraps data keys
only, so once a user's DEK is re-wrapped every debate under it opens exactly as
before, untouched.

**Only while one release runs.** A draining older runner (§5 "Side-by-side upgrades") would keep
only the old key and could not open a record the rotation re-wraps, so rotate only when no release
is draining: after the older release has retired (`release.mjs status`, §5), never during an
upgrade. `$label` below is the current release (§5 "The current release").

**The order below is the whole procedure.** Do not reorder it. Every step
depends on the one before it, and two orders that look equivalent are not: a
rotation run before the restart re-wraps records the still-running services then
write again under the old key, and a restart done before the previous key is
named makes every existing record unreadable until the rotation catches up.

A service holds its keys as a RING: the current key, plus the previous one while
a `*_KEK_PREVIOUS_PATH` is set. It tries the current key first and then the
previous one, and it always WRITES under the current key — so from the restart
onward the changeover only shrinks. The previous path is absent in the steady
state and that is the normal shape of these files.

#### Step 1 — place the new key, keep the old one

The user-DEK KEK exists as two files: the API's and the runner's own `0600`
copy of the same bytes. Both are replaced, and each service gets a previous-key
file **its own user can open** — the runner cannot read anything under
`/etc/debateai/api-previous`, which is `0700 debateai-api`.

The block is one `&&` chain that begins by refusing to run twice. A second paste
must never overwrite `api-previous/kek.bin`: that file is the only remaining
copy of the key every stored record is still wrapped under, and losing it loses
every private debate. Run as root:

```sh
test ! -e /etc/debateai/api-previous/kek.bin \
  && test ! -e /etc/debateai/runner-previous/kek.bin \
  && install -d -m 0700 -o debateai-api -g debateai-api /etc/debateai/api-previous \
  && install -d -m 0700 -o debateai-runner -g debateai-runner /etc/debateai/runner-previous \
  && cp -a /etc/debateai/api/kek.bin /etc/debateai/api-previous/kek.bin \
  && cp -a /etc/debateai/runner/kek.bin /etc/debateai/runner-previous/kek.bin \
  && (umask 0177 && head -c 32 /dev/urandom > /etc/debateai/api/kek.bin.new) \
  && install -m 0600 -o debateai-runner -g debateai-runner /etc/debateai/api/kek.bin.new /etc/debateai/runner/kek.bin.new \
  && chown debateai-api:debateai-api /etc/debateai/api/kek.bin.new \
  && mv /etc/debateai/api/kek.bin.new /etc/debateai/api/kek.bin \
  && mv /etc/debateai/runner/kek.bin.new /etc/debateai/runner/kek.bin
```

If the chain stops at the first `test`, a changeover is already in progress:
finish or retire that one (last step) before starting another. Nothing has been
written when it stops there.

**Between this step and step 3 the new key is on disk and no unit knows about
the old one yet.** A unit that restarts in that window — `Restart=on-failure`
after a crash, or an operator restarting something else — comes up holding the
NEW key alone, and every existing record is unreadable to it until steps 2 and 3
are done. Nothing is lost (the previous key is on disk, named in step 2), but it
is an outage while it lasts, so keep the window short and, after step 3, check
that both units are running and reading records again before going on.

The corpus and support KEKs have no runner copy — only the API and the rotation
command ever open them — so their previous copies live beside the API's. The
support KEK's file name is checked: it must be exactly `support-kek.bin`
wherever it lives. Rotate whichever of the two you are rotating, as root:

```sh
test ! -e /etc/debateai/api-previous/corpus-kek.bin \
  && cp -a /etc/debateai/api/corpus-kek.bin /etc/debateai/api-previous/corpus-kek.bin \
  && (umask 0177 && head -c 32 /dev/urandom > /etc/debateai/api/corpus-kek.bin.new) \
  && chown debateai-api:debateai-api /etc/debateai/api/corpus-kek.bin.new \
  && mv /etc/debateai/api/corpus-kek.bin.new /etc/debateai/api/corpus-kek.bin
```

```sh
test ! -e /etc/debateai/api-previous/support-kek.bin \
  && cp -a /etc/debateai/api/support-kek.bin /etc/debateai/api-previous/support-kek.bin \
  && (umask 0177 && head -c 32 /dev/urandom > /etc/debateai/api/support-kek.bin.new) \
  && chown debateai-api:debateai-api /etc/debateai/api/support-kek.bin.new \
  && mv /etc/debateai/api/support-kek.bin.new /etc/debateai/api/support-kek.bin
```

#### Step 2 — name the previous keys in both `EnvironmentFile`s

In `/etc/debateai/api.env`, add the line for each key being rotated:
`KEK_PREVIOUS_PATH=/etc/debateai/api-previous/kek.bin`,
`CORPUS_KEK_PREVIOUS_PATH=/etc/debateai/api-previous/corpus-kek.bin`,
`SUPPORT_KEK_PREVIOUS_PATH=/etc/debateai/api-previous/support-kek.bin`.

In `/etc/debateai/runner.env`, add
`KEK_PREVIOUS_PATH=/etc/debateai/runner-previous/kek.bin` — the runner's own
copy, not the API's. The runner has no corpus or support key, and its strict
shape carries no setting for one.

A previous path that resolves to the same bytes as the current key is refused at
start-up with `KEK_RING_NOT_A_CHANGEOVER`: every record would look
already-current whichever key really wrapped it, so a verification pass over it
would mean nothing.

#### Step 3 — restart both services

They now hold both keys, and every new record they write is wrapped under the
new one. Nothing is unreadable during this window, which is what makes the
rotation an ordinary maintenance task rather than an outage. A runner restart stops a busy runner,
so restart with `unfinished` at 0 (§5 "The current release"):

```sh
systemctl restart debateai-api@$label debateai-runner@$label
```

#### Step 4 — run the rotation

`sudo -u` does not read the unit's `EnvironmentFile`, so the command needs it loaded explicitly.
`systemd-run` does that without ever putting a secret on a command line or in the process list:

```sh
systemd-run --pipe --wait --collect \
  --uid=debateai-api --gid=debateai-api \
  --property=SupplementaryGroups=debateai-custody \
  --property=EnvironmentFile=/etc/debateai/api.env \
  --working-directory=/opt/debateai/dialectical-engine \
  /usr/bin/pnpm exec tsx apps/runner/src/rotate-kek-cli.ts
```

The command opens exactly one database — `SUPPORT_DATABASE_URL`, to re-wrap the two support key
columns — and refuses unless that connection really is the `debateai_support` principal. It never
opens the runtime pool and never needs the runtime credential.

The report goes to stdout, which `--pipe` puts on your terminal; `systemd-run` also records it in
the journal under the transient unit. It contains counts, key **ids** (not keys) and the record
ids of anything it could not open — user and session UUIDs, the same identifiers that are already
directory names in the store. It contains no key material. Keep it until the retirement step is
done: on a failure it is the list of records to investigate.

The support half connects as `debateai_support`, which is the only principal
granted `UPDATE` on those two columns.

The command prints one line per store, prefixed with the key id it rotated **to** — so a swapped
current and previous is visible rather than inferred — and five counts: re-wrapped, already
current, tombstones skipped, declined by a concurrent change (a shred that landed mid-rotation
wins, correctly), and unreadable. Each line ends with how many records verified under the
**current key alone**. The run ends with `KEYS_ROTATE_KEK_OK` or `KEYS_ROTATE_KEK_FAILED`.

A store the command did not cover is named too. `declined by configuration` means this deployment
does not have that store — publication was never enabled — and does not fail the run. `NOT COVERED`
means the store exists and the command could not rotate it, and always does.

It is idempotent and resumable: a record already under the current key is skipped, so an
interrupted run is finished by running it again.

#### Step 5 — confirm the pass covered everything

`KEYS_ROTATE_KEK_OK` is necessary and not sufficient on its own. Each file
store's report ends with a `verified` count, taken from a SECOND listing of the
store after the re-wrap pass — so a record written while the pass ran is seen,
verified and, if it is still under the old key, named and the run failed. Check
that the count the report printed for `user-deks` equals the number of user
directories in the store:

```sh
find /var/lib/debateai/api/user-deks/users -mindepth 1 -maxdepth 1 -type d | wc -l
```

And, where publication is enabled, for `publication-keys`:

```sh
find /var/lib/debateai/api/publication-keys/publications -mindepth 1 -maxdepth 1 -type d | wc -l
```

Equal counts, `0 unreadable` and no `NOT COVERED` line is the pass. A count
LOWER than the directory count means the command was pointed at a store it did
not fully see — the wrong path, or a record directory it refused — and the old
key must not be retired.

**This count check is what closes the last window, so do not skip it.** The
second listing is taken at a moment in time: a record that lands AFTER it — a
registration completing while the report is being printed — is written under the
new key by a service that restarted in step 3, so it is not a danger, but it
does make the store hold one more record than the pass verified. That shows up
here as a count mismatch, never as a failed run. Re-run the rotation (it is
idempotent) and compare again; retire the old key only from a run whose numbers
match.

#### Step 6 — retire the previous key

**Only after a clean `KEYS_ROTATE_KEK_OK` and a matching count.** On
`KEYS_ROTATE_KEK_FAILED` the output names every record that opened under no key, each with the
typed code that refused it, and names any store the command could **not** cover — a store it never
opened is never a clean store;
keep the previous key in place, investigate those records, and run it again.

Once the pass is clean, remove every `*_KEK_PREVIOUS_PATH` line from `api.env`
and `runner.env`, restart both units (with `unfinished` at 0, §5 "The current release") so neither
process holds the old key any more, and only then destroy the old key files. Their absence is the
normal steady state, and the shred is what makes the rotation meaningful:

```sh
systemctl restart debateai-api@$label debateai-runner@$label
```

The shred is refused by a machine check unless neither `EnvironmentFile` still names a previous
key — a service restarted with a previous path pointing at a shredded file does not start:

```sh
! grep -q '_KEK_PREVIOUS_PATH=' /etc/debateai/api.env /etc/debateai/runner.env && shred -u /etc/debateai/api-previous/kek.bin /etc/debateai/runner-previous/kek.bin
```

Shred the corpus and support previous keys too if you rotated them, the same way, then remove
the two directories:

```sh
rmdir /etc/debateai/api-previous /etc/debateai/runner-previous
```

`rmdir` refusing means a previous key is still there: read what is in the
directory before deleting anything.

Run the whole procedure in a maintenance window. Every support row it writes re-runs a
consistency check that briefly serialises support writes, so a rotation and a
busy support hour should not overlap.

The next nightly backup sees the escrowed keys' digest change and writes a new escrow envelope
(§9). Run a restore drill after a rotation so the new envelope is proven to open the backup.

#### Rehearsing the rotation — before go-live, and before the first live rotation

The go-live checklist (line 7) requires the whole procedure above rehearsed end to end on a
throwaway copy. Two parts, in this order.

**1. The automated rehearsal, on the commit you are deploying.** It builds a populated custody
tree in a temporary directory, rotates it, proves every record still opens and that the old key
alone opens nothing; the second file runs the support half against a real database it starts
itself. Run from the checkout of that commit on any machine — no production key is involved:

```sh
pnpm exec vitest run tests/unit/rotate-kek.test.ts tests/integration/support-kek-rotation-database.test.ts
```

**2. The procedure itself, on a throwaway host.** Build a second machine from this kit with its
own, freshly generated keys (never a copy of the live ones), create an account and one private
debate so the user-DEK store and the support tables hold records, then run Steps 1 to 6 above
exactly as written. Record, in the rehearsal log: the commit, the `verified` count against the
`find … | wc -l` count of Step 5, the key id the report printed as current, and the date the old
key was shredded. Destroy the throwaway host afterwards.

---

## 4. PostgreSQL

```sh
install -m 0644 deploy/postgres/postgresql.hardening.conf \
  /etc/postgresql/18/main/conf.d/hardening.conf
install -m 0640 -o postgres -g postgres deploy/postgres/pg_hba.conf.template \
  /etc/postgresql/18/main/pg_hba.conf
install -m 0640 -o postgres -g postgres deploy/postgres/pg_ident.conf.template \
  /etc/postgresql/18/main/pg_ident.conf
install -d -m 0700 -o postgres -g postgres /etc/debateai/postgres-tls
# server.crt SAN must include IP:127.0.0.1 and IP:::1; server.key is 0600 postgres:postgres
systemctl restart postgresql
```

What the two config files pin, and why:

- `listen_addresses = '127.0.0.1, ::1'` plus the unix socket. Never `'*'`.
- `ssl = on` with named cert/key/CA and a **TLSv1.3** floor. Loopback TCP is TLS-only; the
  services themselves use the socket.
- `password_encryption = scram-sha-256` **in the config file**, not only on a command line, so it
  survives a restart and matches what the principal provisioner's drift check expects.
- `log_connections = on`, `log_disconnections = on`, and **`log_statement = 'none'` permanently**
  with `log_min_error_statement = 'panic'` and `log_parameter_max_length* = 0`. Provisioning sends
  the nineteen service passwords as bind parameters and the dev tooling as `format()`-built SQL;
  with statement logging on, `/var/log/postgresql` would hold every one of them (audit L5-F11).
  **Never raise `log_statement` on this cluster**, including "just for one debugging session".
- `pg_hba.conf`: `local` + `scram-sha-256` for the migrator and all twenty-one service LOGIN
  principals (the nineteen the provisioner manages, the observation agent and its threshold
  operator), `peer` for the
  `postgres` OS user (that is how backups run), `hostssl` on `127.0.0.1/32` and `::1/128`, and
  `host all all 0.0.0.0/0 reject` + `::/0 reject` **last**. First match wins, so order is
  load-bearing. `hatchet` is reachable only by `debateai_prod_hatchet` (audit L7-F2).
- **No line for the staff readiness writer, and no ident map.** The auth DB batch step creates
  `debateai_staff_readiness_writer` (no password, may only publish and withdraw the staff alert
  readiness row). Only the private preview's team-unlock helper uses it, and the preview admits
  it by peer from one dedicated no-login OS user (`debateai-readiness`) with lines it writes
  itself (`deploy/preview-lifecycle/v1/README.md` step 7). This VPS has no such helper, so its
  `pg_hba.conf` names that login nowhere (it exists but cannot log in) and `pg_ident.conf` is
  installed with **no maps at all**. Nothing to create here: no `debateai-readiness` user, no
  readiness line. Never map `root` to any role: peer only sees a uid, and a process running as
  uid 0 that reaches the socket (for example a root process in the Hatchet container, which
  bind-mounts `/var/run/postgresql`) would count as root. Nor may such a process run as another
  uid that peer would map: a process running as the host `postgres` uid counts as `postgres`. So
  the Hatchet container must never start as that uid (the check in bring-up step 1 below), and it
  runs without `CAP_SETUID`/`CAP_SETGID` and with no new privileges, so it cannot change to it
  (`compose.prod.yaml`, NV-57). To confirm on the VPS, this must print `0` and `0`:

  ```sh
  sudo -u postgres psql -XAt -c "SELECT count(*) FROM pg_hba_file_rules WHERE 'debateai_staff_readiness_writer' = ANY(user_name)" -c "SELECT count(*) FROM pg_ident_file_mappings"
  ```
- So there are exactly **two ways in**, and every client URL must say which: the unix socket
  (`@localhost/debateai?host=/var/run/postgresql`, what every service uses), or TLS on loopback
  (`@127.0.0.1/debateai?sslmode=verify-full&sslrootcert=/etc/debateai/postgres-tls/ca.crt`). A
  URL with neither is plaintext TCP and is rejected by the last two lines (`DL7-F6`). The server
  certificate lists IP addresses only (`IP:127.0.0.1`, `IP:::1`), so the TLS shape names
  `127.0.0.1`, never `localhost` — `verify-full` checks the name against the certificate. The
  principal provisioner also requires every credential URL's host to equal the host of
  `MIGRATION_DATABASE_URL`, so a host that runs its ceremony over the socket writes every
  credential URL with `localhost`.

### Bring-up order

Run every block below as root, from `/opt/debateai/dialectical-engine`.

**1. Roles and databases**, once, before any migration. The Hatchet role's password is read from
its file, so it never appears in this document or your shell history. The file is generated only
if it does not exist yet, because `bootstrap.sql` creates the role once and a second paste must
not leave a password on disk that the role does not have. The password reaches `psql` on its
standard input, as a `\set` line the shell's builtin `printf` writes ahead of the SQL file — never
as an argument, so it is not in a process listing or your shell history, nor in the sudo log while
sudoers' `log_input` stays off (the Debian and Ubuntu default). The line starts with `test -r`
because standard input cannot fail loudly the way `-f` did: run from the wrong directory, psql
would get only the `\set` line and exit 0 having created nothing.

```sh
test -e /etc/debateai/hatchet.pgpass || (umask 0177 && openssl rand -hex 32 > /etc/debateai/hatchet.pgpass)
test -r deploy/postgres/bootstrap.sql && { printf '\\set hatchet_password %s\n' "$(cat /etc/debateai/hatchet.pgpass)"; cat deploy/postgres/bootstrap.sql; } | sudo -u postgres psql -v ON_ERROR_STOP=1
```

Then write the Hatchet container's `DATABASE_URL` with that same password, so the role and the
container agree. The password goes from the file to the new file through the shell's builtin
`printf` — never onto a command line, a process listing or your terminal — and the line does
nothing if `hatchet.env` already exists:

```sh
test ! -e /etc/debateai/hatchet.env && (umask 0177 && printf 'DATABASE_URL=postgresql://debateai_prod_hatchet:%s@localhost/hatchet?host=/var/run/postgresql\n' "$(cat /etc/debateai/hatchet.pgpass)" > /etc/debateai/hatchet.env)
```

The container reaches the socket through its bind mount (`compose.prod.yaml`), read-only: it can
connect, but cannot create, rename or remove anything in that directory. It runs without
`CAP_SETUID` and `CAP_SETGID` and with no new privileges, so it cannot change to the host
`postgres` user's uid, and it must never start as that uid either: the uid the image runs as must
differ from `id -u postgres` on this host (the check below; NV-57). Hatchet's dashboard login
comes next, generated, like `DATABASE_URL`, from random bytes and appended only if the file names
neither key yet: a random address under `localhost.invalid` and 24 random bytes in base64url. The
values go into the file through the builtin `printf` and are never printed. Before every start,
`debateai-hatchet.service` refuses a `hatchet.env` whose admin pair is missing, duplicated, the
image's documented seeded login, or shorter than 20 characters (audit L7-F3, NV-51).
`SERVER_ENCRYPTION_*` are added with an editor, each as one plain `KEY=value` line. The start
check refuses a quote, backtick or backslash on any non-comment line, except in a whole
`KEY="value"` or `KEY='value'` line with nothing after the closing quote
(`HATCHET_ENV_TEXT_INVALID`). `0600 root:root` stays.

```sh
test -e /etc/debateai/hatchet.env && ! grep -Eq '^[[:space:]]*(export[[:space:]]+)?ADMIN_(EMAIL|PASSWORD)[[:space:]]*=' /etc/debateai/hatchet.env && printf 'ADMIN_EMAIL=debateai-hatchet-%s@localhost.invalid\nADMIN_PASSWORD=%s\n' "$(openssl rand -hex 6)" "$(openssl rand -base64 24 | tr '+/' '-_')" >> /etc/debateai/hatchet.env
```

Hatchet's self-sign-up and tenant-creation switches are not set by this kit. No file in this
repository confirms their names for the pinned image (the audit's candidates,
`SERVER_ALLOW_SIGNUP` and `SERVER_ALLOW_CREATE_TENANT`, are unverified). Before go-live, check the
pinned image's configuration reference. If both exist, add each as `=false` to `hatchet.env` and
restart `debateai-hatchet`. With `SERVER_AUTH_SET_EMAIL_VERIFIED` on, a self-registered user is
verified at once. After Hatchet's first start, sign in once through the SSH tunnel (§1) with the
generated pair (read it with `sudoedit /etc/debateai/hatchet.env`). If the sign-in is refused,
regenerate the pair: delete both `ADMIN_` lines with `sudoedit`, run the line above again, and
`systemctl restart debateai-hatchet`.

After Hatchet's first start (§5 "The first release"), and after every change to its compose file
or image, check that no process in the container runs as the host `postgres` uid; the line prints
`postgres uid not used` or fails:

```sh
p=$(id -u postgres) && u=$(docker top debateai-prod-hatchet-lite-1 -eo pid,uid | awk 'NR > 1 { print $2 }') && test -n "$u" && ! printf '%s\n' "$u" | grep -qx "$p" && echo 'postgres uid not used'
```

**Rotating the Hatchet password — required once if this host ran the older step 1.** An earlier
version of step 1 passed the password as `-v hatchet_password=...` on psql's command line, where
`ps` and the sudo log could read it: treat it as exposed. The generator and the `hatchet.env` line
above both do nothing while their file exists, so move both files aside first, generate a new
password, and give it to the role through the same standard-input channel:

```sh
mv /etc/debateai/hatchet.pgpass /etc/debateai/hatchet.pgpass.old && mv /etc/debateai/hatchet.env /etc/debateai/hatchet.env.old
test -e /etc/debateai/hatchet.pgpass || (umask 0177 && openssl rand -hex 32 > /etc/debateai/hatchet.pgpass)
{ printf '\\set hatchet_password %s\n' "$(cat /etc/debateai/hatchet.pgpass)"; printf '%s\n' "ALTER ROLE debateai_prod_hatchet PASSWORD :'hatchet_password';"; } | sudo -u postgres psql -v ON_ERROR_STOP=1
```

Then run the `hatchet.env` line above again (the `DATABASE_URL` line, **not** the admin-pair
line), copy Hatchet's own keys (`ADMIN_EMAIL`, `ADMIN_PASSWORD`, `SERVER_ENCRYPTION_*`) from
`hatchet.env.old` into the new file unchanged with an editor, delete both `.old` files, and
`systemctl restart debateai-hatchet.service`. A second pair makes the start check refuse
(`HATCHET_ENV_ADMIN_EMAIL_DUPLICATE`). If the start check refuses the copied pair instead (one
chosen under an older step 1 may be short, or hold `$`, a quote or a space), delete both `ADMIN_`
lines with an editor, run the admin-pair line above once, and restart again.

**2. Open the migrator for fifteen minutes.** Its password is NULL between ceremonies, and the
provisioner refuses an admin whose credential is not bounded (manifest invariant
`NO_LONG_LIVED_SUPERUSER_CREDENTIAL`). Generate a password of URL-safe characters first — the
output of `openssl rand -hex 32` — and type it at both prompts; `\password` sends only its SCRAM
verifier to the server:

```sh
sudo -u postgres psql -v ON_ERROR_STOP=1 -d debateai -c "ALTER ROLE debateai_prod_migrator VALID UNTIL '$(date -u -d '+15 minutes' '+%Y-%m-%d %H:%M:%S+00')'"
sudo -u postgres psql -d debateai -c '\password debateai_prod_migrator'
```

Then give the same password to this shell, silently. The URL raises the migrator's statement
timeout for its own sessions only — migration `0040` is one transaction and will not finish under
the database's 30 s cap:

```sh
read -rs MIGRATOR_PASSWORD && export MIGRATION_DATABASE_URL="postgresql://debateai_prod_migrator:${MIGRATOR_PASSWORD}@localhost/debateai?host=/var/run/postgresql&options=-c%20statement_timeout%3D0"
```

Every block in this runbook that asks a question is ONE line, ending the block: a terminal that
pastes line by line would otherwise hand the next pasted line to the prompt as its answer.

**3. Schema, then hardening** (hardening after migrate: it grants CONNECT to roles the
migrations create):

```sh
pnpm db:migrate
sudo -u postgres psql -v ON_ERROR_STOP=1 -f deploy/postgres/hardening.sql
```

**4. The nineteen managed service principals.** The provisioner reads one exact JSON envelope on
standard input — its format is `docs/missions/2026-08-17-accounts-privacy-security/P3-02-production-database-principal-provisioning.md`
§ "Input contract" — and publishes the JIT support-config operator's credential to the file
named on its command line. Write the envelope to `/run/debateai/principals.json` (`0600`, root):
one entry per principal, each a fresh `openssl rand -hex 32` password in a URL of the form
`postgresql://ROLE:PASSWORD@localhost/debateai`, the support-config operator's with
`?host=/var/run/postgresql` added so the support CLIs can reach the socket (§13). Copy each
service's password into the matching `EnvironmentFile` URL (§3 "The database principals each file
names") before the envelope is destroyed:

```sh
install -d -m 0700 /run/debateai/support-config
pnpm db:provision-principals --support-config-credential-file /run/debateai/support-config/operator.json < /run/debateai/principals.json && shred -u /run/debateai/principals.json
```

It prints `PRODUCTION_DATABASE_PRINCIPALS_READY=19` and nothing secret, and only then is the
envelope destroyed. If it refuses, the envelope stays in `/run/debateai` (memory only, `0600`) so
the run can be corrected and repeated; destroy it by hand once you are done.

**Six of the nineteen are provisioned expired (V-20).** `evaluator-worker`, `evaluator-api`,
`evaluator-reader`, `obs-writer`, `obs-listener` and `obs-watchdog` have no shipped component
that connects as them (every connection purpose in the manifest is `REQUIRED_NOT_WIRED`). The
provisioner gives them `VALID UNTIL '-infinity'`: the role exists with its verifier and every
login is refused. Their passwords are still required in the envelope; nothing ever uses them. The
day one is wired, its manifest binding changes and the next provisioning run makes it usable.

**4b. Publish the settings register (Task 14b): removed, kept as a record** (see the notice at the top of this
guide). It ran still inside the migrator window, because the publish command connected as the migrator
through the `MIGRATION_DATABASE_URL` exported in step 2.
What the command does, what the file holds and every refusal code are in §11 "Publishing the
settings register on this host"; read it first. Put the kit's example into custody (a `0600` file
in a `0700` directory, both root's; an existing file is never overwritten):

```sh
install -d -m 0700 -o root -g root /etc/debateai/register
test ! -e /etc/debateai/register/hosted-register.json && install -m 0600 -o root -g root deploy/vps/register/hosted-register.example.json /etc/debateai/register/hosted-register.json
```

The example carries no `countryPolicy` member, so the version you publish from it has no country
gate; §5 "Country data" says what must hold before you add one.

Edit `/etc/debateai/register/hosted-register.json` as §11 says (the real vendors and their
vetting, `providerTargets` equal to `runner.env`'s `PROVIDER_DISCOVERY_TARGETS_JSON`), then
validate it without writing anything, then publish:

```sh
# Removed, see the notice at the top of this guide: pnpm register:publish-hosted --dry-run --file /etc/debateai/register/hosted-register.json
```

```sh
# Removed, see the notice at the top of this guide: pnpm register:publish-hosted --file /etc/debateai/register/hosted-register.json
```

Copy the printed `REGISTER_VERSION=` line into both `api.env` and `runner.env`: these are the base
files, and the first release's overlays carry the same number (§5 "The first release", and
§5 "A new register version is a new release"). A
`HOSTED_REGISTER_NOT_BOOT_READY` line instead means the version was sealed but a start-up reader
refused it: pin nothing, read the refusal code, correct the file and publish again (a new
version; the refused one stays sealed and unused).

**5. Close the migrator:**

```sh
sudo -u postgres psql -v ON_ERROR_STOP=1 -d debateai -c 'ALTER ROLE debateai_prod_migrator PASSWORD NULL'
unset MIGRATOR_PASSWORD MIGRATION_DATABASE_URL
```

`hardening.sql` sets `search_path` and `statement_timeout` **at DATABASE level, never per role**:
the provisioner clears role settings with `ALTER ROLE ... RESET ALL` and refuses a managed
principal that carries any (`PRODUCTION_DATABASE_PRINCIPAL_DRIFT`, audit L5-F6). The migrator
raises its own ceiling per session through `options=-c statement_timeout=0` in the URL above.

`hardening.sql` re-opens CONNECT by name after closing it to PUBLIC. The list is the thirteen
capability roles the managed principals inherit through — the support data plane
(`debateai_support`) and the support-config operator among them (`DL5-F7`: without them the API
boots and then refuses every support request), and billing's role `debateai_billing_runtime`
(migration 0093) — plus the roles the migrations mint themselves. The
baseline test checks that list against the P3-01 manifest.

---

## 5. Application units

The three application units are templates, one instance per release (side-by-side spec §10):
`debateai-api@<label>`, `debateai-ui@<label>` and `debateai-runner@<label>`, where the label names
the release's folder `/opt/debateai/releases/<label>/`. Each instance reads the shared base file
(`/etc/debateai/api.env`, `ui.env`, `runner.env`) and then the release's own overlay in
`/etc/debateai/releases/<label>/` (`env/releases/*.env.example`): the release key, the site
version, the slot's ports and the runner's worker identity. The later file wins. Only the current
release's instances are enabled, so only they start at boot.

Before each start, root's release tool checks that the release may start, and after each API and
runner stop it writes down what it saw (`ExecStartPre=` and `ExecStopPost=`, running
`deploy/vps/release.mjs` from the operator checkout). The same tool has the commands this section
names (`check`, `stage`, `switch`, `rollback`, `retire-request`, `retire-check`, `mark-retired`, `status`); it runs
the preview's own release tools with this server's units, slots and database, and reads each
release's key and slot from its own overlay (`/etc/debateai/releases/<label>/api.env`). Run it as
root: `release.mjs <command>` below is short for
`/usr/bin/env -i PATH=/usr/sbin:/usr/bin:/sbin:/bin /usr/bin/node /opt/debateai/dialectical-engine/deploy/vps/release.mjs <command>`.
It prints one line: exit 0 done, 2 done but a later step (or the check's verdict) needs a look, 1 refused.

The operator checkout serves every release (its `release.mjs`, `backup.sh`, `restore-drill.sh` and the billing
tools), so move the operator checkout forward (`git -C /opt/debateai/dialectical-engine checkout` of a fetched
commit) only to the reviewed commit of the current release, and only while no release is draining.

### The current release (`$label`)

`$label` in any command of this runbook is the current release's label. The current release is
the one whose API instance is enabled; this sets `label` in your shell and prints it, and does
nothing if there is not exactly one:

```sh
set -- /etc/systemd/system/multi-user.target.wants/debateai-api@*.service && test "$#" -eq 1 && test -e "$1" && label=${1##*/debateai-api@} && label=${label%.service} && echo "current release: $label"
```

A changed base file reaches the current release at its next restart:
`systemctl restart debateai-api@$label` (and `debateai-ui@$label`). A runner restart is a stop:
restart `debateai-runner@$label` only while no release is draining and `unfinished`, the open work
of every release, is 0:

```sh
sudo -u postgres psql -d debateai -c "SELECT count(*) AS unfinished FROM core.work_item WHERE state IN ('READY', 'CLAIMED')"
```

An instance whose start the release tool refuses, or that fails 20 times within 10 minutes, stays
failed (`systemctl --failed` lists it); the unit's start limit keeps a refused start from retrying
every 5 seconds for ever. Once that limit is hit, systemd refuses even a start by hand until the
10 minutes have passed, so clear the count first, then start it:
`systemctl reset-failed debateai-<service>@<label>`, then `systemctl start debateai-<service>@<label>`.

**A new register version is a new release.** `REGISTER_VERSION` and `RELEASE_KEY` are per release: each release's overlays (`/etc/debateai/releases/<label>/api.env` and `runner.env`) are read after the base files and win, and the release key carries the register version (`r<version>-…`), so a running release never changes version. Writing a new `REGISTER_VERSION` into the base files and restarting `@$label` therefore changes nothing, and a release's overlays are written once and never edited. So wherever this runbook says to pin a new version ("copy the printed `REGISTER_VERSION=` line into both `api.env` and `runner.env`", "pin it in both `EnvironmentFile`s") and then restart the API and the runner, do a side-by-side upgrade instead (below): a new label and a new key on the same commit, the key's number being the version to pin. Its steps 3 and 9 to 12 are that pin and that restart (the overlays name the version; stage, start, switch); when the version is already published, skip step 8, and step 7 has nothing to apply.

The base files' own `REGISTER_VERSION` is read by no service (the overlay wins) but by the operator
commands that load a base file alone (`systemd-run … --property=EnvironmentFile=/etc/debateai/api.env`,
§11, §14). After each switch set it in both base files to the current release's version, so those
commands read the version the site runs.

### The first release

Install Hatchet's compose file first ("Side-by-side upgrades" below, "Hatchet's compose file").
Then prepare the first release's folder and its overlays exactly as steps 1 to 3 of "Side-by-side
upgrades" below say, with slot A (`ui=481 api=491`), run `label=$new` in your shell, and record
it in the release table as staged, so its instances may start: `release.mjs stage --label $label`.
Then install the units and start the first release:

```sh
install -m 0644 deploy/vps/systemd/*.service deploy/vps/systemd/*.timer /etc/systemd/system/
systemctl daemon-reload
systemctl start debateai-geoip-refresh.service
test -n "$label" && systemctl enable --now debateai-hatchet debateai-api@$label debateai-ui@$label debateai-runner@$label \
  debateai-backup.timer debateai-geoip-refresh.timer debateai-ingress-guard.service
```

Then make it the current release: `release.mjs switch --to $label` (the first release has no older
release, so no `--from`). The switch waits until Caddy sends traffic to the new pair, so it comes
after the start, never before; it then enables the release's three instances. If it exits 2, read
its `bad` and run it again: a release the table already names current repeats only what follows.

The enable line is Hatchet's first start: then run the uid check in §4 bring-up step 1, which
must print `postgres uid not used` (NV-57).

`debateai-observation-agent.service` is installed by the first line and deliberately **not**
enabled by the fourth (§12). The first line also installs the root timers each release's
retirement uses (`debateai-runner-retire@.timer`, `debateai-runner-retire-check@.timer`); they
name no time of their own and are armed only by the release tool.

`debateai-ingress-guard.service` is enabled here once, and Docker then requires it at every boot
(NV-56). Check it with `iptables -t raw -S PREROUTING`, which must list the
`debateai-loopback-guard` and `debateai-hatchet-ports-guard` rules; `ufw status verbose` must show
`deny (routed)`. If a firewall tool ever removes them, put both back with the lines below. This is
not `systemctl restart debateai-ingress-guard`, which also restarts Docker and the Hatchet
container, and not `systemctl start` on the active unit, which does nothing. If a start of
`debateai-hatchet` was refused meanwhile, run `systemctl restart debateai-hatchet`.

```sh
/usr/sbin/iptables -w -t raw -C PREROUTING ! -i lo -d 127.0.0.0/8 -m comment --comment debateai-loopback-guard -j DROP 2>/dev/null || /usr/sbin/iptables -w -t raw -I PREROUTING 1 ! -i lo -d 127.0.0.0/8 -m comment --comment debateai-loopback-guard -j DROP
/usr/sbin/iptables -w -t raw -C PREROUTING ! -i lo -p tcp -m multiport --dports 7077,8888 -m comment --comment debateai-hatchet-ports-guard -j DROP 2>/dev/null || /usr/sbin/iptables -w -t raw -I PREROUTING 1 ! -i lo -p tcp -m multiport --dports 7077,8888 -m comment --comment debateai-hatchet-ports-guard -j DROP
iptables -t raw -S PREROUTING
```

No upgrade section is needed for this guard: the kit has never been booted (top of this file). A
host that installed the units before it existed runs
`install -m 0644 deploy/vps/systemd/debateai-ingress-guard.service deploy/vps/systemd/debateai-hatchet.service /etc/systemd/system/`,
then `systemctl daemon-reload`, `systemctl enable --now debateai-ingress-guard.service` and,
while no release is draining, `systemctl restart debateai-hatchet`.

Before the first start, the register version named by `REGISTER_VERSION` must exist on this
database and carry every row a hosted deployment requires (§11 "Publishing the settings register
on this host"). The API and runner refuse to start without them.

Like the ingress guard's note above, for the restore fence: a host whose kit was installed before
NV-07 needs, before the first start of a release that carries it, the same three things §14.5 adds
for the spool, in §14.5's order. First the folder,
`install -d -m 0700 -o debateai-api -g debateai-api /var/lib/debateai/api/restore-fence`,
and its `stat` line (§3). Then the updated unit,
`install -m 0644 deploy/vps/systemd/debateai-api@.service /etc/systemd/system/`, then
`systemctl daemon-reload`, and `systemctl show -p ReadWritePaths debateai-api@$label` lists
`-/var/lib/debateai/api/restore-fence`. Then the setting,
`grep -q '^RESTORE_FENCE_PATH=' /etc/debateai/api.env || printf '\nRESTORE_FENCE_PATH=%s\n' /var/lib/debateai/api/restore-fence/fence >> /etc/debateai/api.env`,
and `grep -c '^RESTORE_FENCE_PATH=' /etc/debateai/api.env` prints `1`. Never create the file: an
empty file is the restore marker (§9 "After any restore"). An older release sharing `api.env`
ignores the line, because the API reads only its own shape's keys from the environment. The kit has
never booted (top of this file), so today this is only a note.

Floor shared by the three application units: `NoNewPrivileges=true`, `ProtectSystem=strict`,
`ProtectHome=true`, `PrivateTmp=true`, `ProtectProc=invisible` + `ProcSubset=pid` (so the
recipient address on the sendmail argv is not readable by other local uids — audit L7-F7),
`CapabilityBoundingSet=` (empty for the runner; the API and the website have
`CAP_NET_BIND_SERVICE` only, as an ambient capability limited to their own two slot ports by
`SocketBindAllow=` and `SocketBindDeny=`, NV-55), `UMask=0077`,
`RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6`,
`SystemCallFilter=@system-service`, `TimeoutStopSec=30`, `Restart=on-failure`. Two releases run at
once during a drain, so each instance has its own memory ceiling, the preview's values:
`MemoryMax=2G` for the API, `1G` for the website, `3G` for the runner.
`MemoryDenyWriteExecute` is deliberately **not** set: it breaks the V8 JIT. `Restart=on-failure`
is safe with two releases: a restarted API or runner starts again on its own release, from its own
folder ("database ahead" start mode, side-by-side spec §4).

`ReadWritePaths` is exactly what each service writes — the API's four custody stores and the
optional billing notice spool (§14.5; its leading `-` lets the API start while that folder does not exist) and the
restore fence folder (§9 "After any restore"; also with a leading `-`, and a release that carries NV-07 refuses to
start without the folder), nothing for
the UI, and `ReadOnlyPaths` on the DEK store for the runner (it only ever *loads* run content keys;
`ContentCipher.provisionRun` runs on the API's content-provision path).

The API and runner units set `NODE_EXTRA_CA_CERTS=/etc/debateai/hatchet-tls/ca.crt` so the Hatchet
gRPC TLS chain verifies. The UI unit sets `DIALECTICAL_UI_TRUSTED_PROXIES=127.0.0.1,::1`,
`DIALECTICAL_UI_EDGE_SECRET_PATH=/etc/debateai/ui-edge.secret` and
`DIALECTICAL_UI_API_PROOF_PATH=/etc/debateai/ui-api-proof.secret` (NV-03); the API reads `UI_API_PROOF_PATH`
from `api.env`.

### Side-by-side upgrades

First, before any step: what comes first for the end game, the owner's written yes too, is in the release guide
(`deploy/preview-release/v1/README.md`), "Before the first upload with results".

In short: the new release gets its own folder and its own instances, starts beside the running
one, and takes the site over in one break-before-make switch. The older release's runner keeps
finishing the debates it started, on its own code, and then retires by itself. Every debate
finishes on the release it started on (side-by-side spec O1).

The rules, whatever the release:

- **A release folder is root's and is never edited in place.** Nothing in an upgrade changes code
  under a running release: the new code goes into a new folder, and a folder leaves only by a
  move into `/opt/debateai/archive/` (step 14), never a delete.
- **Never `systemctl stop` a busy `debateai-runner@`.** An older runner stops by itself when its
  last debate ends. If it is still running 7.5 hours after the switch, the backstop asks it to
  retire (`RETIRE_REQUESTED`): it lets its calls settle (up to 20 minutes), sets its open debates
  aside and exits. It never cuts a model call: one still running after the 20 minutes makes it
  print `RUNNER_BACKSTOP_CALL_IN_FLIGHT` and stay up. Only if it still runs 25 minutes after that
  request does root's check stop it (and disable its instance, so it does not start again at boot).
  That check is the only planned stop of a runner that may still have work.
- **One release drains at a time.** The release check refuses a new upgrade while an older
  release is still draining, and refuses infrastructure maintenance (PostgreSQL, Hatchet, Caddy)
  then too.
- **A pending reboot waits for the upgrade, and the other way round.** The automatic security
  reboot (§2: `Automatic-Reboot "true"`, at 04:30) leaves `/run/reboot-required` until it runs;
  while that file exists the release check answers `NOT_READY` (`NO_MAINTENANCE: reboot required`).
  Upgrade after the reboot, or reboot by hand first while no release drains. A reboot that comes
  during a drain is safe on this server: the draining release's runner instance stays enabled until
  it retires, so it starts again at boot and finishes its debates (from its own folder, database
  ahead), and its backstop timer is persistent (a time the reboot skipped fires at boot).
- **A release whose migrations are not all additive** (each step marked `n1: expand`) cannot go
  side by side; the release check says so (`DRAINED_PATH`), and that release needs a drained
  upgrade ("A drained upgrade" below): every debate finished, the older release stopped, then the
  migrations and the switch with the older pair already stopped.

- **When questions or digs wait in line, the switch has rules of its own.** The new release starts them
  at its first looks at the line, on the AIs they were admitted with and without asking those AIs first:
  - **Before the switch, check that every gate answers**, and do not switch while one restarts. A waiting
    question started while its AIs are silent can fail instead of waiting.
  - **In the same upload, do not rename a gate, take a gate's address off the server, or move a model to
    another gate** while anything waits. What waits names its gates as they were.
  - Removing an AI or a choice closes the waiting digs that need it. Count what waits before and after:
    `SELECT count(*) FROM core.run_waiting_v`.
  - **After the switch, look for `api.wait.handed_over`** in the new API's log. `api.wait.readmitted`
    should appear only for a question too few of whose AIs are still offered, for a question from someone
    without an account, and, while a scorecard picks the AIs, for every waiting question.
  - **After going back, leave the new release's runner running until its debates end**: what it started is
    its own. A dig pressed on the new release that still waits is asked again by the older one as a new
    debate, without its link.

**Hatchet's compose file, once.** It is installed from a reviewed release (the operator checkout
at that commit) to `/etc/debateai/hatchet/compose.prod.yaml`, with the start check
`debateai-hatchet.service` runs before every start (`/etc/debateai/hatchet/check-env.mjs`, NV-51),
outside every release and the operator checkout, because Hatchet is shared by every release and
updating code must never change what it runs. Neither line replaces a file that is there:

```sh
test ! -e /etc/debateai/hatchet/compose.prod.yaml && install -D -m 0644 deploy/vps/compose.prod.yaml /etc/debateai/hatchet/compose.prod.yaml
test ! -e /etc/debateai/hatchet/check-env.mjs && install -D -m 0644 deploy/vps/hatchet-check-env.mjs /etc/debateai/hatchet/check-env.mjs
```

To change either file later, install its reviewed new copy over it while no release is draining
and `systemctl restart debateai-hatchet`. The compose project keeps its fixed name (`debateai-prod`),
so the container and its config volume carry on. After that restart, run the uid check in §4
bring-up step 1 again (NV-57).

Run every block as root. `$label` is the current release (above); the new release's names are
set in step 1.

**1. The release folder.** Name the new release: its label (lowercase letters, digits and dashes,
for example `d50e33165-r20-v1`) and its release key, `r` + the register version it will publish
(the next one) + `-` + the first 12 hex of its commit. The line checks both, refuses a label
already in use, and forgets both names when it refuses; every later block checks them again
before it touches a path:

```sh
read -r new && read -r key && printf '%s\n' "$new" | grep -Eqx '[a-z0-9]([a-z0-9-]{0,70}[a-z0-9])?' && printf '%s\n' "$key" | grep -Eqx 'r[1-9][0-9]*-[0-9a-f]{12}' && test "$new" != "$label" && test ! -e "/opt/debateai/releases/$new" && echo "new release: $new ($key)" || unset new key
```

Then fetch the reviewed commit into the operator checkout (a fetch changes no file there) and
export it into the new folder with `git archive`, root-owned, files `0644` and folders `0755`:

```sh
git -C /opt/debateai/dialectical-engine fetch origin
printf '%s\n' "$new" | grep -Eqx '[a-z0-9]([a-z0-9-]{0,70}[a-z0-9])?' && printf '%s\n' "$key" | grep -Eqx 'r[1-9][0-9]*-[0-9a-f]{12}' && test ! -e "/opt/debateai/releases/$new" && git -C /opt/debateai/dialectical-engine cat-file -e "${key##*-}^{commit}" && install -d -m 0755 -o root -g root /opt/debateai/releases "/opt/debateai/releases/$new" "/opt/debateai/releases/$new/dialectical-engine" && git -c tar.umask=0022 -C /opt/debateai/dialectical-engine archive --format=tar "${key##*-}" | tar -x --no-same-owner -C "/opt/debateai/releases/$new/dialectical-engine" && echo "exported: /opt/debateai/releases/$new"
```

**2. Dependencies, offline.** Fill root's package store for this lockfile (the only step that
downloads), then install the folder from the store with the network off, and build what the
release needs (the contract and the website; the website build stamps `RELEASE_KEY`). The build
line first runs the legal release check (`pnpm run legal:release-check`, §14.7): while the Terms
of Service or the Privacy Policy is not up to date in every language the release offers, or the
archive lacks a current text of one of them, it lists what is missing and the build does not run. That is fixed in the
repository and a new commit reviewed, never on this server:

```sh
printf '%s\n' "$new" | grep -Eqx '[a-z0-9]([a-z0-9-]{0,70}[a-z0-9])?' && pnpm --dir "/opt/debateai/releases/$new/dialectical-engine" fetch
printf '%s\n' "$new" | grep -Eqx '[a-z0-9]([a-z0-9-]{0,70}[a-z0-9])?' && pnpm --dir "/opt/debateai/releases/$new/dialectical-engine" install --frozen-lockfile --offline
printf '%s\n' "$new" | grep -Eqx '[a-z0-9]([a-z0-9-]{0,70}[a-z0-9])?' && printf '%s\n' "$key" | grep -Eqx 'r[1-9][0-9]*-[0-9a-f]{12}' && pnpm --dir "/opt/debateai/releases/$new/dialectical-engine" run legal:release-check && RELEASE_KEY="$key" pnpm --dir "/opt/debateai/releases/$new/dialectical-engine" run build
```

**3. The three overlay files.** The new release takes the slot the current one does not use:
website `482` and API `492` when the current release's website is on `481`, otherwise `481`
and `491`. This picks it:

```sh
printf '%s\n' "$label" | grep -Eqx '[a-z0-9]([a-z0-9-]{0,70}[a-z0-9])?' && if grep -qx 'PORT=481' "/etc/debateai/releases/$label/ui.env"; then ui=482 api=492; else ui=481 api=491; fi && echo "new slot: website $ui, API $api"
```

Then write the overlays (`0640`, root-owned, read by each service's group), once; the block
refuses a release that already has them:

```sh
printf '%s\n' "$new" | grep -Eqx '[a-z0-9]([a-z0-9-]{0,70}[a-z0-9])?' && printf '%s\n' "$key" | grep -Eqx 'r[1-9][0-9]*-[0-9a-f]{12}' && test -n "$ui" && test -n "$api" && test ! -e "/etc/debateai/releases/$new" && \
  install -d -m 0755 -o root -g root /etc/debateai/releases "/etc/debateai/releases/$new" && v=${key#r} && v=${v%%-*} && \
  (umask 0137 && printf 'REGISTER_VERSION=%s\nRELEASE_KEY=%s\nAPI_PORT=%s\n' "$v" "$key" "$api" > "/etc/debateai/releases/$new/api.env" && \
  printf 'REGISTER_VERSION=%s\nRELEASE_KEY=%s\nRUNNER_WORKER_ID=debateai-prod-runner-%s\nHATCHET_WORKER_NAME=debateai-prod-runner-%s\n' "$v" "$key" "$key" "$key" > "/etc/debateai/releases/$new/runner.env" && \
  printf 'RELEASE_KEY=%s\nPORT=%s\nDIALECTICAL_API_BASE=http://127.0.0.1:%s\n' "$key" "$ui" "$api" > "/etc/debateai/releases/$new/ui.env") && \
  chgrp debateai-api "/etc/debateai/releases/$new/api.env" && chgrp debateai-runner "/etc/debateai/releases/$new/runner.env" && \
  chgrp debateai-ui "/etc/debateai/releases/$new/ui.env" && ls -l "/etc/debateai/releases/$new"
```

The three files have exactly the shape of `env/releases/*.env.example`: one `KEY=value` per line
and no comment line. `release.mjs` reads the API overlay with the release tools' strict env reader,
which refuses a comment, an empty value or a quote; systemd reads all three after the base file,
and the later file wins.

| Overlay | Owner and mode | Over the base file | What it holds |
|---|---|---|---|
| `/etc/debateai/releases/<label>/api.env` | `0640 root:debateai-api` | `/etc/debateai/api.env` | `REGISTER_VERSION` (the number in the key), `RELEASE_KEY`, `API_PORT` |
| `/etc/debateai/releases/<label>/runner.env` | `0640 root:debateai-runner` | `/etc/debateai/runner.env` | `REGISTER_VERSION`, `RELEASE_KEY`, `RUNNER_WORKER_ID` and `HATCHET_WORKER_NAME` (the base names followed by the key: two runners never share a worker identity) |
| `/etc/debateai/releases/<label>/ui.env` | `0640 root:debateai-ui` | `/etc/debateai/ui.env` | `RELEASE_KEY`, `PORT`, `DIALECTICAL_API_BASE` (its own slot's API) |

The examples show slot A; slot B uses `API_PORT=492`, `PORT=482` and
`DIALECTICAL_API_BASE=http://127.0.0.1:492`. Nothing in them is secret: every credential and path
stays in the base files, shared by both releases. Root writes them once, before the release first
starts, and never edits them while that release runs.

**4. The release check** (read-only): `release.mjs check --label $new`. It compares the new
release's folder with the current one's and answers whether every migration is additive, whether the previous older release has
retired, whether there is enough connection, disk and memory headroom, whether Hatchet is healthy
and whether any infrastructure maintenance is pending. It also checks that the spare slot is free
(`SLOT_FREE`) and that the slot ports are still reserved (NV-55, §2). Any no: stop here; nothing
has changed.

**5. The owner's fresh yes** in the live chat, covering steps 6 to 12.

**6. The online backup**: §9 "The online backup before side-by-side migrations". The nightly
`backup.sh` is not a substitute: it runs once a day.

**7. Migrations**, inside the migrator window of §4 (step 2 opens it), from the new release's
folder. The older release keeps serving throughout; each step is a quick transaction with a lock
timeout:

```sh
printf '%s\n' "$new" | grep -Eqx '[a-z0-9]([a-z0-9-]{0,70}[a-z0-9])?' && pnpm --dir "/opt/debateai/releases/$new/dialectical-engine" db:migrate
printf '%s\n' "$new" | grep -Eqx '[a-z0-9]([a-z0-9-]{0,70}[a-z0-9])?' && sudo -u postgres psql -v ON_ERROR_STOP=1 -f "/opt/debateai/releases/$new/dialectical-engine/deploy/postgres/hardening.sql"
```

**8. Publish the new register version: removed, kept as a record** (see the notice at the top of this guide). It ran
still inside the window, from the new release's folder (§11 "Publishing the settings register on this host"):

```sh
# Removed, see the notice at the top of this guide: printf '%s\n' "$new" | grep -Eqx '[a-z0-9]([a-z0-9-]{0,70}[a-z0-9])?' && pnpm --dir "/opt/debateai/releases/$new/dialectical-engine" register:publish-hosted --file /etc/debateai/register/hosted-register.json
```

The printed `REGISTER_VERSION=` must be the number in the new release key; the overlays already
carry it, so nothing is pinned in the base files before the switch (step 12). If it is another number, stop: start nothing,
and name the release again (a new label and key, step 1). Then close the window (§4 step 5).
Running processes ignore the new version: each reads its own at start.

**9. Stage it**: `release.mjs stage --label $new` records the
new release as staged, so its instances may start.

**10. Start the new runner**, then check that its ready line names the new key:

```sh
printf '%s\n' "$new" | grep -Eqx '[a-z0-9]([a-z0-9-]{0,70}[a-z0-9])?' && systemctl start debateai-runner@$new
printf '%s\n' "$new" | grep -Eqx '[a-z0-9]([a-z0-9-]{0,70}[a-z0-9])?' && journalctl -u debateai-runner@$new -o cat --no-pager | grep DEBATEAI_RUNNER_READY
```

**11. Start the new API and website** in the spare slot. They come up but stay not-ready
(`NOT_CURRENT`): Caddy keeps sending everything to the current pair.

```sh
printf '%s\n' "$new" | grep -Eqx '[a-z0-9]([a-z0-9-]{0,70}[a-z0-9])?' && systemctl start debateai-api@$new debateai-ui@$new
test -n "$api" && curl -s "http://127.0.0.1:$api/readyz"
```

**12. The switch**: `release.mjs switch --to $new --from $label`. In one database transaction it marks the new release current, with a "take traffic from"
time a few seconds ahead, and the older release draining, so the older pair turns not-ready at
once and the new pair a few seconds later. It waits until Caddy sends traffic to the new pair
(asked through `127.0.0.1:3090`, §6), stops the older API and website and records that, enables
the new release's three instances and disables the older API and website (the older runner stays
enabled until it retires), and arms the older release's backstop for 7.5 hours later. Then run
the "current release" line above again: `$label` is now the new release, then set
`REGISTER_VERSION` in both base files to the new version (§5 "A new register version is a new release").

**13. Retirement and the receipt.** The older runner finishes its debates and retires by itself:
it exits 0, root records the release `RETIRED` and disables its runner, and the backstop timer is
turned off. The backstop (`RETIRE_REQUESTED`) and the 25-minute check run only if it is still
running 7.5 hours after the switch. `release.mjs status` shows each release's state, units and
open work: the older release `RETIRED`, with its three instances stopped, is the receipt of the upgrade.

**14. The archive**, later and on the owner's yes: move the retired release's folder and overlays
aside. `release.mjs status` must name it `RETIRED` first. Name it (the line refuses the current
release, a release with a running unit, and a release whose backstop or check timer is still
active or enabled: a timer that fires after the move would run against an overlay that is gone;
it forgets a name it refuses):

```sh
read -r old && printf '%s\n' "$old" | grep -Eqx '[a-z0-9]([a-z0-9-]{0,70}[a-z0-9])?' && test "$old" != "$label" && ! systemctl is-active --quiet debateai-api@$old debateai-ui@$old debateai-runner@$old && ! systemctl is-active --quiet debateai-runner-retire@$old.timer debateai-runner-retire-check@$old.timer && ! systemctl is-enabled --quiet debateai-runner-retire@$old.timer debateai-runner-retire-check@$old.timer && echo "to archive: $old" || unset old
```

```sh
printf '%s\n' "$old" | grep -Eqx '[a-z0-9]([a-z0-9-]{0,70}[a-z0-9])?' && printf '%s\n' "$label" | grep -Eqx '[a-z0-9]([a-z0-9-]{0,70}[a-z0-9])?' && test "$old" != "$label" && install -d -m 0700 -o root -g root /opt/debateai/archive /opt/debateai/archive/etc && test ! -e "/opt/debateai/archive/$old" && test ! -e "/opt/debateai/archive/etc/$old" && mv /opt/debateai/releases/$old /opt/debateai/archive/ && mv /etc/debateai/releases/$old /opt/debateai/archive/etc/
```

**Going back.** Before the switch: `release.mjs rollback --before-switch --label $new` stops the
new runner (it has no debate yet), API and website and records the new release retired, so the next
release check does not wait for it; nothing user-facing changed. After the switch:
`release.mjs rollback --to <older label> --from $label` runs the same switch in the other direction. It starts the older runner
again first if it has retired, starts the older pair in the spare slot if it was stopped, and
switches back; the new runner keeps finishing the debates it started. Restoring the online backup
is a last resort only. After any restore, do §9 "After any restore" before any API starts.

**A drained upgrade** (step 4 answered `DRAINED_PATH`: a new migration is not `n1: expand`, so the
older release cannot run beside the new database). The site is down from D1 to D4. Steps 1 to 3 as
above; the owner's fresh yes (step 5) names the downtime. `$label` is still the older release until
D5 ends.

**D1. The older website and API stop** (no new debate can be admitted from here), then read what is
still open or waiting:

```sh
printf '%s\n' "$label" | grep -Eqx '[a-z0-9]([a-z0-9-]{0,70}[a-z0-9])?' && systemctl stop debateai-ui@$label debateai-api@$label
sudo -u postgres psql -d debateai -c "SELECT (SELECT count(*) FROM core.work_item WHERE state IN ('READY', 'CLAIMED')) AS unfinished, (SELECT count(*) FROM core.run_waiting_v) AS waiting"
```

**D2. The older runner stops, only with nothing open.** Run the read again until `unfinished` and
`waiting` are both 0 (the older runner finishes what it started), then stop it: this is the one
planned stop of a runner, and it has nothing to do. The line stops nothing while anything is open:

```sh
printf '%s\n' "$label" | grep -Eqx '[a-z0-9]([a-z0-9-]{0,70}[a-z0-9])?' && test "$(sudo -u postgres psql -d debateai -XAt -c "SELECT (SELECT count(*) FROM core.work_item WHERE state IN ('READY', 'CLAIMED')) + (SELECT count(*) FROM core.run_waiting_v)")" = 0 && systemctl stop debateai-runner@$label && echo "older runner stopped"
```

**D3. The backup, the migrations, the version, the new release.** Steps 6 to 11 as above: the
online backup (now of a quiet database), the migrations, the publish,
`release.mjs stage --label $new`, the new runner, then the new API and website (not ready: no
release takes traffic yet, the site answers Caddy's own error).

**D4. The switch with the older pair stopped:**
`release.mjs switch --to $new --from $label --old-pair-stopped`. It skips the older edge check and
accepts the older runner stopped; the downtime ends when it returns 0 (the edge answers from the
new release). If it exits 2, read `bad`; after `SWITCH_OUTCOME_UNKNOWN`, once `release.mjs status`
names `$new` current: `release.mjs switch --finish --to $new --from $label --old-pair-stopped`.

**D5. The older release marked retired**: `release.mjs mark-retired --label $label`. It records the
older release `RETIRED` (reason `DRAINED`: its runner was stopped with nothing open, so it never
printed its own retirement line), turns its backstop and check timers off and disables its runner
instance (the switch disabled only its API and website), so nothing of it starts at the next boot.
It refuses while that runner runs or has open work. Then run the "current release" line again
(`$label` is now the new release) and set `REGISTER_VERSION` in both base files, as after step 12.

Going back: before D3's migrations, start the older release again
(`systemctl start debateai-runner@$label debateai-api@$label debateai-ui@$label`; it is still the
current one); after them, the older release cannot run on the new database: restore D3's online
backup (§9), then do §9 "After any restore" before any API starts, and ask the owner.

### Upgrading to the verdict-story release, and rolling it back

> Order: §5 "Side-by-side upgrades": the new checkout is the new release's folder, and this section's pin and restart lines mean that order's steps 3 and 9 to 12 (§5 "A new register version is a new release"). This section adds only what this release needs.

This release (the verdict story and the engine money rule, spec 2026-09-26 §14) changes what the
API hands the runner and the website, and older code reads the new shapes strictly. Keep to this
order in both directions:

- **The runner is never older than the API.** The API now writes a new member,
  `serve_reserve_attempts` (the calls held back for the answer), into every new debate's cost
  receipt (`envelope_basis`). An older runner reads that receipt strictly and fails the debate
  with `RUN_ENVELOPE_BASIS_INVALID`. To upgrade, update the runner first (or both together), then
  the API. To roll back, roll the API back first.
- **Never roll the runner back on its own while debates admitted by the new API are still
  queued or running.** Their receipts carry the new member. Roll the API back first. Right after,
  run the command below and note `newest`. Roll the runner back once `unfinished` is 0, or
  `oldest` is above the number you noted:

```sh
sudo -u postgres psql -d debateai -c "SELECT count(*) AS unfinished, min(created_at_seq) AS oldest, max(created_at_seq) AS newest FROM core.work_item WHERE state IN ('READY', 'CLAIMED')"
```

- **The website and the API ship together**, in both directions. The public list now carries a
  floor label (`floor_verdict`), and an older website refuses the list when its shape is not the
  exact old one. (A newer website reads an older API's list fine.)
- **Rolling the API back past this release hides the debates published under it that carry a
  story, a language or a floor.** Such public snapshots carry at least one new member
  (`story_short`, `language`, `floor`), which the older API's strict reader refuses. Those public
  pages then answer "not found" and drop out of the public list (the older list's total still
  counts them) until you roll forward again. Nothing is deleted.
- After the upgrade, every story is stored as failed with `STORY_NOT_CONFIGURED` until the next
  hosted register publish (§11, "What the runner's log says about answers and stories").

### Upgrading to the model-scorecard release

> Order: §5 "Side-by-side upgrades": the new checkout is the new release's folder, and this section's pin and restart lines mean that order's steps 3 and 9 to 12 (§5 "A new register version is a new release"). This section adds only what this release needs.

This release adds the per-role model picker (spec 2026-09-26 "model scorecard"). The picker chooses no model until a
model scorecard is sealed into the hosted register with `--scorecard`, but two things act from the first restart on
this code, with or without a scorecard and with billing off: every model call's prompt is kept ("The prompt record"
below), and the Premium plan's roster names `grok-4.7-build` instead of `grok-4.6-build`, for every Premium ask.
Five things change at once. Do them in this order:

- **Install and migrate first.** Put the new checkout in place with its dependencies installed (`pnpm install
  --frozen-lockfile`; this release adds the workspace package `@debateai/scorecard`). Open the migrator window (§4
  step 2), run `pnpm db:migrate` — it applies `migrations/0090_model_scorecard.sql` and any other pending migration
  — then `hardening.sql` (§4 step 3), and close the window (§4 step 5). The API and runner already running keep
  working on the migrated database, because every new column is nullable. So do this before either service is
  updated; neither may start on this code without it. A runner started on this code without it records every debate
  it picks up as failed, for good, and an API started without it fails to open every answer page, older debates
  included, until the migration runs.
- **Change the xAI target to `grok-4.7-build` in the same restart that brings the API onto this release.** The id is
  the `model` of the xAI entry in `PROVIDER_DISCOVERY_TARGETS_JSON`, in both `runner.env` and `api.env` (§11 "Adding a
  vendor", step 3), and in the `providerTargets` of `/etc/debateai/register/hosted-register.json`, which must stay
  equal to them. The sealed provider-set row names no model, so no new provider-set version is needed. The older
  API's Premium roster names `grok-4.6-build` and this release's names `grok-4.7-build`, so an API whose target
  serves the other id refuses every Premium ask with `ASK_PLAN_TIER_MODEL_UNAVAILABLE`: with billing on, every paying
  customer's, because every paying plan (Plus, Pro, Max) asks as Premium, on the roster path until a scorecard is
  sealed. Edit the three places before the restart of the next bullet, which reads them.
- **Publish a new hosted register version.** The release edits `packages/serve/src/index.ts`, whose digest is the
  code-owned row `serveContractHash`. Publish the same `/etc/debateai/register/hosted-register.json` again with
  `pnpm register:publish-hosted` (§11; removed, see the notice at the top): the command rebuilds the code-owned rows from this checkout and seals a
  new version. Pin it in both `EnvironmentFile`s and restart both units. Until then, answer-writing calls are
  recorded under the old fingerprint.
- **The runner is never older than the API.** Debates admitted with a runner-up carry a `DR-184-v5` cost receipt
  and a pinned model assignment; an older runner fails such a debate with `RUN_ENVELOPE_BASIS_INVALID`. Update the
  runner first, or both together. To roll back, roll the API back first, and the runner only once no debate the
  newer API admitted is still queued or running: right after the API goes back, run the command in the
  verdict-story section above and note `newest`, then roll the runner back once `unfinished` is 0, or `oldest` is
  above the number you noted.
- **The website ships with, or before, the API.** The session answer gains `model_scorecard_in_force`, which an
  older website's strict reader refuses. To roll back, the website goes back after the API, never before.

**Rolling the API back past this release** makes every answer a backup model helped write fail to open. Such an
answer carries the mark `BACKUP-MODEL-USED` (possible only while a scorecard is in force), which the older API does
not know, so it cannot read the answer until you roll forward again. Nothing is deleted. Put the xAI target back to
`grok-4.6-build` in the same restart that rolls the API back, for the reason in the second bullet.

**The prompt record.** From the first restart on this code, the runner writes the whole prompt of every model call
(up to 256 KiB) to `ledger.call_prompt` before it sends the call: one row per attempt sent, a failed one included,
never changed and never purged (an encrypted debate's prompts are stored encrypted). The database and every nightly
backup grow by roughly the size of every prompt sent; plan disk and backup space by it (§9).

### Upgrading to the publication-check deadline release

> Order: §5 "Side-by-side upgrades": the new checkout is the new release's folder, and this section's pin and restart lines mean that order's steps 3 and 9 to 12 (§5 "A new register version is a new release"). This section adds only what this release needs.

This release moves the deadline of the safety check that runs before a debate is published (60 seconds) out of
the code and into the register, as the code-owned row `publicationCheckPolicy` (owner's ruling 2026-10-04). The API
reads it at start-up and refuses a register version without it (`PUBLICATION_CHECK_POLICY_UNRESOLVED`). No migration.

- **Publish a new hosted register version before the API restarts on this code.** From the new checkout, run
  `pnpm register:publish-hosted` (removed, see the notice at the top) with the same `/etc/debateai/register/hosted-register.json` (§11): it seals this
  checkout's code-owned rows, `publicationCheckPolicy` among them, as a new version and runs the start-up readers
  against it. Pin that version in both `EnvironmentFile`s and restart both units. Do this before any later
  `pnpm hosted:publish-provider-set` (removed, see the notice at the top): that command copies the rows of the version it starts from, so on an older
  version it seals one this API refuses.
- **To change the deadline**, add the optional `publicationCheckPolicy` member to the hosted file
  (`deploy/vps/register/README.md`) and publish again: whole milliseconds from 1000 to 60000.
- **Rolling back** needs no register change: an older API does not read the row.

### Upgrading to the billing-role release (go-live row 41)

> Order: §5 "Side-by-side upgrades": the new checkout is the new release's folder, and this section's pin and restart lines mean that order's steps 3 and 9 to 12 (§5 "A new register version is a new release"). This section adds only what this release needs.

Migration `migrations/0093_billing_runtime_role.sql` moves every billing privilege from `debateai_runtime`, the
role the API, the runner and the liveness sweep all hold, to a new role `debateai_billing_runtime` that only the
API's own login (`debateai_prod_api_runtime`) holds, so the runner and the scheduler can no longer write billing
rows or queue billing jobs. The migration alone takes the billing privileges away from the API too: the API's
login gets the new role only when the provisioner runs again. Until it does, the API cannot write billing, **and
the retention purge fails**: it runs wherever the API runs, whether billing is on or off
(`apps/api/src/retention-purge.ts`), so `billing.purge_expired_records` is refused (`42501`) and the API logs
`[RETENTION_PURGE_PENDING]` at every daily check until it succeeds. With billing on, every checkout, renewal and
billing job would fail the same way. So do these in one sitting, in this order, before the API next starts on
this code:

1. **Open the migrator window** (§4 step 2).
2. **Apply the migration, then hardening** (§4 step 3): `pnpm db:migrate`, then `hardening.sql`, which now also
   opens CONNECT to `debateai_billing_runtime`.
3. **Re-run the provisioner** (§4 step 4, exactly as written: a fresh envelope, each new password copied into
   its `EnvironmentFile` before the envelope is destroyed). It moves `debateai_prod_api_runtime` from
   `debateai_runtime` to `debateai_billing_runtime` and prints `PRODUCTION_DATABASE_PRINCIPALS_READY=19`.
4. **Close the migrator window** (§4 step 5).
5. **Restart the API and the runner**, with `unfinished` at 0 (`systemctl restart debateai-api@$label debateai-runner@$label`) so both connect with the
   passwords step 3 set.

Check: one `retention.purged` line at the API's first purge check after the restart, and no
`[RETENTION_PURGE_PENDING]`. **Rolling back** the code needs nothing: an older API holds the billing role's
privileges through the new membership, because the role inherits `debateai_runtime`.

### Upgrading to the legal-role release (migration 0094)

> Order: §5 "Side-by-side upgrades": the new checkout is the new release's folder, and this section's pin and restart lines mean that order's steps 3 and 9 to 12 (§5 "A new register version is a new release"). This section adds only what this release needs.

Migration `migrations/0094_legal_runtime_api_only.sql` does for the acceptance record what 0093 did for billing. It
moves the legal schema, `legal.acceptance`, the legal retention purge (`legal.purge_expired_acceptance`), sign-up
with consent (`identity.create_pending_account_with_consent`) and the country-gate audit
(`identity.audit_country_gate_refused`) from `debateai_runtime` to `debateai_billing_runtime`. The runner, the
liveness sweep and the authorization pool then can no longer forge an acceptance, create an account or write a
country-gate audit row. It adds no role. Until the API's login holds `debateai_billing_runtime`, every sign-up,
re-acceptance and checkout is refused (`42501`), and so is the legal half of the retention purge. Do it in one
sitting, before the API next starts on this code:

1. **Open the migrator window** (§4 step 2) and **migrate**: `pnpm db:migrate`.
2. **Run `hardening.sql`** (§4 step 3).
3. **Re-run the provisioner** (§4 step 4), exactly as the 0093 section above says.
4. **Close the window** (§4 step 5), then **restart the API**: `systemctl restart debateai-api@$label`. If step 3 set new
   passwords, restart the runner too, as that section says.

If the 0093 steps above have already run on this host, the API's login already holds the role. Then
`pnpm db:migrate` is the only step needed, and the API keeps working throughout: the privileges reach its role the
moment the migration commits. If both migrations are pending, one pass through the 0093 steps covers both. The check is the same: one `retention.purged` line at the API's first purge
check, and a test sign-up that succeeds. **Rolling back** the code needs nothing, for the same reason as 0093.

### Upgrading to the answer-writer prompt v2 release (serve.synthesizer.v2)

> Order: §5 "Side-by-side upgrades": the new checkout is the new release's folder, and this section's pin and restart lines mean that order's steps 3 and 9 to 12 (§5 "A new register version is a new release"). This section adds only what this release needs.

This release supersedes the answer writer's sealed prompt `serve.synthesizer.v1` with `serve.synthesizer.v2`, which
also tells the model the exact name of the one served-number slot (`number:final-strength`) and the identifier form
the runner accepts. Its fingerprint is the code-owned row `composerContractHash`, so it moves. No migration.

- **Publish a new hosted register version** from the new checkout with `pnpm register:publish-hosted` (removed, see the notice at the top) and the same
  `/etc/debateai/register/hosted-register.json` (§11), pin it in both `EnvironmentFile`s and restart both units.
  Until then the runner sends the v2 prompt but records answer-writing calls under the v1 fingerprint the pinned
  version carries. Do this before any later `pnpm hosted:publish-provider-set` (removed, see the notice at the top), for the reason given in the
  publication-check section above.
- **Restart once, with no debate writing its answer.** The fingerprint is also the key under which the runner
  finds a debate's earlier answer-writing attempts. A debate that is writing its answer when the new version is
  pinned no longer sees those attempts: it may ask its writer again (extra paid calls) and its writer-seat
  continuity starts over. So put the checkout in place, publish, pin, and restart both units in one step, at a
  moment when `unfinished` from the command in the verdict-story section above is 0 (or accept that rare repeat).
- Versions already sealed keep the v1 fingerprint; nothing is edited. **Rolling back** the code means pinning the
  register version the older code was running on again.

### Upgrading to the answer writer v3 and answer checker v2 release (serve.synthesizer.v3, serve.evaluator.v2)

> Order: §5 "Side-by-side upgrades": the new checkout is the new release's folder, and this section's pin and restart lines mean that order's steps 3 and 9 to 12 (§5 "A new register version is a new release"). This section adds only what this release needs.

This release supersedes `serve.synthesizer.v2` with `serve.synthesizer.v3` and `serve.evaluator.v1` with
`serve.evaluator.v2` (owner-approved wording, 2026-10-12): the answer writer and its checker are told that the
answer is for the person who asked, with no score, number, field name or engine mechanics in it. Both fingerprints
move: `composerContractHash` and `conformanceContractHash`. No migration, no new environment key.

- **Publish a new hosted register version first**, exactly as for v2 above (`pnpm register:publish-hosted` (removed, see the notice at the top), pin it
  in both `EnvironmentFile`s, restart both units in one step with `unfinished` at 0).
- **New in this release: the runner refuses to start on a register that does not carry the fingerprints of the
  prompts it sends.** It stops at boot with `REGISTER_PROMPT_CONTRACT_HASH_MISMATCH`, naming the row and both
  values (`assertRegisterPromptContractHashes`, `apps/runner/src/index.ts`), instead of recording the new prompts
  under the old fingerprints. So a runner restarted on this code with `REGISTER_VERSION` still pinned to an older
  version does not start: publish and pin, then start.
- **Rolling back** the code means pinning the register version the older code was running on again (the older code
  has no such check, and on the new version it would record its v2 prompts under the v3 fingerprints).

### Upgrading to the debate shape

> Order: §5 "Side-by-side upgrades": the new checkout is the new release's folder, and this section's pin and restart lines mean that order's steps 3 and 9 to 12 (§5 "A new register version is a new release"). This section adds only what this release needs.

This release adds the debate shape: before the debate, the AIs map the question (the points people raise and the
answers worth arguing); then several answers are argued, each by a different AI, and the final answer has a set
length. It adds two migrations: `migrations/0117_debate_shape_map.sql` (the three tables that keep each debate's map)
and `migrations/0118_language_check_spend.sql` (the fast language check's cost, recorded as a site cost in the day's
pot by its one writer, `ledger.record_language_check_spend`). They come after the mail language's
`migrations/0116_mail_locale.sql`; `pnpm db:migrate` applies 0116 first if the host does not have it yet. It also adds new prompts, so two fingerprints move
(`judgeContractHash` and `composerContractHash`) and a new one is sealed (`mapContractHash`). The shape itself stays
off until a register version carries the `debateShapePolicy` member (`deploy/vps/register/README.md`); this upgrade
only makes the hosts ready for it.

The hosted fast language check (the short Claude Haiku call that settles a question's language before a debate
starts) stays off until BOTH hold: 0118 is applied (the API checks at start that the writer exists and that its role
may run it), and `SUPPORT_MODEL_TARGET_JSON` is the Anthropic Messages target (base URL exactly
`https://api.anthropic.com/v1`), whose key it borrows. Until then the language is settled without it (the site
language and the local detector), and the person is never blocked. It is also skipped, never blocking, while the
day's site spend plus its counted holds is at or above the day ceiling (the same test the room makes before new
debates wait), or after the spend-record breaker latches (a refused grant, a missing writer or a check violation, or
three failed records in a row: `api.question_language.spend_record_down` in the API log; a restart checks again). It
is also skipped for one signed-in person who has had their paid checks for a fixed 24-hour window on one API process
(the `languageChecks` admission budget: 120 unless the register version's `admissionPolicy` carries its own
`language_checks`; on the English and Romanian sites, and 11 others, every signed-in ask is a check). Each kind of
skip writes at most one line a minute for each settings version the process has loaded,
`api.question_language.fast_check_skipped` with a `code` only (`OWNER_BUDGET`, `OWNER_BUDGET_CAPACITY`, `DAY_POT` or
`DAY_POT_UNREADABLE`), never the person or the question. In 0118, the trigger `language_check_spend_writer_only` lets
a `LANGUAGE_CHECK` row in only when the inserting role is the writer's owner (`debateai_staff_security_owner`): the check is by role, not by function. It holds because
that role's other definer writers record only RUN or STORY rows; a future definer writer owned by that role must keep
it so.

Do these in this order, with the new checkout in place:

1. **Apply the migrations (0117 and 0118, after 0116 if it is not applied yet).** Open the migrator window (§4 step 2), run `pnpm db:migrate` and then `hardening.sql` as
   §4 step 3 does, and close the window (§4 step 5).
2. **Publish a new hosted register version** from the new checkout (`pnpm register:publish-hosted --file
   /etc/debateai/register/hosted-register.json`, §11; removed, see the notice at the top) and write the printed `REGISTER_VERSION=` line into both
   `api.env` and `runner.env`. Nothing changes yet: the running units read the version only when they start.
3. **Wait until no debate is queued or running.** Run the command from the verdict-story section above and wait
   until `unfinished` is 0:

   ```sh
   sudo -u postgres psql -d debateai -c "SELECT count(*) AS unfinished, min(created_at_seq) AS oldest, max(created_at_seq) AS newest FROM core.work_item WHERE state IN ('READY', 'CLAIMED')"
   ```

   Why: the fingerprints are also the keys under which the runner finds a debate's earlier attempts. A debate still
   running when they change no longer sees those attempts, so it may ask (and pay for) some calls again.
4. **Restart the API and the runner together**, while `unfinished` is still 0:

   ```sh
   systemctl restart debateai-api@$label debateai-runner@$label
   ```

   The runner refuses to start on a register that does not carry the fingerprints of its own prompts
   (`REGISTER_PROMPT_CONTRACT_HASH_MISMATCH`, `MAP_CONTRACT_HASH_MISMATCH`): if it does, the version pinned is not the
   one published in step 2.

**Rolling back** means the older checkout and the register version it was running on, pinned again in both files,
and the same wait for `unfinished` at 0 before the restart. The migration's tables stay; the older code never reads
them.

### Upgrading to length guidance LG-A (reply measures)

> Order: §5 "Side-by-side upgrades": the new checkout is the new release's folder, and this section's pin and restart lines mean that order's steps 3 and 9 to 12 (§5 "A new register version is a new release"). This section adds only what this release needs.

This release adds one migration, `migrations/0120_reply_measures.sql` (after the reclaim resume's `migrations/0119_reclaim_resume.sql`; `pnpm db:migrate` applies 0119 first if the host does not have it yet). Apply it BEFORE the new code runs: the new code writes six new columns of `ledger.raw_artifact` (`reply_repairs`, `reply_failure_class`, `reply_form`, `cached_input_tokens`, `guided_words`, `actual_words`) with every model call it records, so on a database without them every model call fails. The migration also redefines the terminal facts function `core.read_terminal_recorded_facts` (same signature, owner and grants), so that a step whose answer was put into its form by the structure-repair call counts like that step; the older code never writes such rows, so it reads the same counts as before. Apply it as step 1 of the debate-shape upgrade above does (open the migrator window, `pnpm db:migrate`, then `hardening.sql`, close the window), then restart the API and the runner. No register version and no new environment key. The structure-repair call itself is wired only where the preview provider config is set; a hosted production host keeps today's follow-ups. Rolling back the code needs no database step: the six columns and the function stay, and the older code never writes the columns.

### Upgrading to length guidance LG-C (the length row)

> Order: §5 "Side-by-side upgrades": the new checkout is the new release's folder, and this section's pin and restart lines mean that order's steps 3 and 9 to 12 (§5 "A new register version is a new release"). This section adds only what this release needs.

The length row is OFF until a register version carries the `lengthGuidancePolicy` member (`deploy/vps/register/README.md`).

This release changes three sealed prompt fingerprints (the judges', the answer checker's and the map's), so the runner
refuses to start on a register version that does not carry this code's fingerprints
(`REGISTER_PROMPT_CONTRACT_HASH_MISMATCH`; and `MAP_CONTRACT_HASH_MISMATCH` when the version carries the debate-shape
row), with or without the length member. Publish the new version from this release first, whether or not it carries the
member.

**Warning: hosted output limits.** Outside the preview, no gateway clamps a request to the model's own output limit: a
debate step's raised allowance (up to 32,768 tokens) is sent as it is. Before publishing the member on a hosted
deployment, set each hosted target's `maxOutputTokens` to its model's own output limit. The hosted provider targets
(`PROVIDER_DISCOVERY_TARGETS_JSON`) have no such field yet, so until a release adds it, keep the member out of every
hosted version (hosted mode is not deployed anywhere today).

**Switching it on, in this order:**

1. **The website first.** Deploy the website build of this release (the room read's new `answer_words` and
   `length_settings` members) before any version carrying the member is published: an older page open in a browser
   refuses a room read with members it does not know.
2. **The new seals before a runner restart.** Let running debates finish and admit none; publish the new version from
   this release (`pnpm register:publish-hosted` (removed, see the notice at the top), with the member to switch length guidance on, without it to keep
   today's requests) and pin it in `REGISTER_VERSION` in both the API's and the runner's environment. Never restart a
   runner on this code before that version exists: it refuses to start on a version without this code's three seals.
3. **Restart the API, then the runner,** on the pinned version.
4. **No code rollback while lengthed debates run.** Older code refuses a debate whose receipt carries `length`, so a
   debate admitted with the numbers must finish on this code.

**Rollback.** To switch length guidance off: publish a version without the member, pin it in `REGISTER_VERSION` (API
and runner), and restart the API, then the runner: every new debate is asked as today; debates admitted with the
numbers finish with them. To roll the CODE back to the release before this one (R18): wait until no lengthed debate
runs, then re-pin `REGISTER_VERSION` to the version published before the three new seals (on the preview: 14) as well,
and restart both: the older runner refuses this release's seals the other way (`REGISTER_PROMPT_CONTRACT_HASH_MISMATCH`).

### Upgrading to the engine row

> Order: §5 "Side-by-side upgrades": the new checkout is the new release's folder, and this section's pin and restart lines mean that order's steps 3 and 9 to 12 (§5 "A new register version is a new release"). This section adds only what this release needs.

This step waited for the program's switch-on release: engine 2's AI wording (the story v4 texts) awaited the owners'
approval, and the comparing judges, investigations and answer check arrived in R2-R3. No version carried this member
before it.

The engine row (`engineVersionPolicy`, engine redesign spec 2026-10-15 §3) switches new debates to engine 2. The API refuses
a version without it in force, and the runner a version without it (`ENGINE_ROW_REQUIRED`; `deploy/vps/register/README.md`):
a runner on a version whose member carries `"enabled": false` still finishes the debates admitted before. That version
must carry the length row (`lengthGuidancePolicy`) too. Every version this release publishes already seals
`engineContractHash`, the code's engine seal (the runner reads it only beside the engine row), so there is no separate
step for it. In this order, with no debate running across the switch:

1. Let running debates finish and admit none.
2. Publish the new version from this release (`pnpm register:publish-hosted` (removed, see the notice at the top)) with BOTH members, `lengthGuidancePolicy` and
   `engineVersionPolicy`: the plan prints `length_guidance=present` and `engine_version=present`. A file with the engine member
   and without the length member is refused (`HOSTED_REGISTER_ENGINE_REQUIRES_LENGTH`). Pin the version in `REGISTER_VERSION`.
3. Restart the API, then the runner.

Rollback: none by settings. A version whose member carries `"enabled": false`, or a version without the member, is refused
(`ENGINE_ROW_REQUIRED`): the older grading is retired. The way back is the previous release, by the release guide's own
steps (`deploy/preview-release/v1/README.md`: WB2 after a side-by-side switch, rbD-A or rbD-B on the drained path), while
that release has not been archived; on its own settings version it grades debates the new way too.

### Upgrading to the engine redesign R2a (the engine seal and migration 0121)

> Order: §5 "Side-by-side upgrades": the new checkout is the new release's folder, and this section's pin and restart lines mean that order's steps 3 and 9 to 12 (§5 "A new register version is a new release"). This section adds only what this release needs.

A register version for this code carries the code-owned `engineContractHash` row with `bb9e93c372bad372468b03f60eceebf92047889e247b8ccacfb8c949b9da9e7a` (was
`b98a45d5933d82205d5c6514082d4151bfb8f3f45b3677f6319794ae2a885e24`): R2a seals the investigation's prompt contract.
Nothing reads the row without an `engineVersionPolicy` row, so the runner boots either way; publish the new version
from this release as for any release.

This release also adds one migration, `migrations/0121_engine_verdict.sql` (after `0120_reply_measures.sql`): the tables
for the comparing judges' votes and the investigations, and the answer's verdict state and the served-root rule widened
so they accept `SPLIT` and the judges' rule. Apply it BEFORE the new code runs, as step 1 of the debate-shape upgrade
above does (open the migrator window, `pnpm db:migrate`, then `hardening.sql`, close the window), then restart the API
and the runner. No new environment key; nothing a debate does changes (engine 2 stays off while no register version
carries the engine row). Rolling back the code needs no database step: the tables and the widened checks stay, and the
older code never writes them.

The runner's journal gains one line kind, `DEBATEAI_POINT_INVESTIGATION` (engine 2 only), listed with its other lines under "What the runner's log says about answers and stories" below.

### Upgrading to the engine redesign R2b (the engine seal)

> Order: §5 "Side-by-side upgrades": the new checkout is the new release's folder, and this section's pin and restart lines mean that order's steps 3 and 9 to 12 (§5 "A new register version is a new release"). This section adds only what this release needs.

A register version for this code carries the code-owned `engineContractHash` row with `8298e1b36638369d2e1bd58111eec69d1c997f9475965ed183c8750491053473` (was `bb9e93c372bad372468b03f60eceebf92047889e247b8ccacfb8c949b9da9e7a` after R2a, or
`b98a45d5933d82205d5c6514082d4151bfb8f3f45b3677f6319794ae2a885e24` from a release before R2a): R2b appends the comparing
judges' prompt contract. Nothing reads the row without an `engineVersionPolicy` row, so the runner boots either way;
publish the new version from this release as for any release. R2b adds no migration.

The runner's journal gains one line kind, `DEBATEAI_COMPARING_JUDGE` (engine 2 only), listed with its other lines under "What the runner's log says about answers and stories" below.

### Upgrading to the engine redesign R3 (the engine seal and migration 0122)

> Order: §5 "Side-by-side upgrades": the new checkout is the new release's folder, and this section's pin and restart lines mean that order's steps 3 and 9 to 12 (§5 "A new register version is a new release"). This section adds only what this release needs.

A register version for this code carries the code-owned `engineContractHash` row with `ba2f15d5d89b2f7b4c3168e2f7908f5d3130aa55fc4929ad0825b15028500a4d` (was `8298e1b36638369d2e1bd58111eec69d1c997f9475965ed183c8750491053473` after R2b): R3 appends the map's eight engine-2 contracts and the fixed-words position contracts. Nothing reads the row without an `engineVersionPolicy` row, so the runner boots either way; publish the new version from this release as for any release. A practice register saved with an engine row before this seal must be rebuilt: the runner refuses a stale seal at boot. Rebuild it by running the practice with `--register-next` (tools/preview-practice/README.md, "Optional flags"), which composes this code's next version, with this code's own seal, in the throwaway database.

This release adds `migrations/0129_support_answer_scope.sql` (after `0122_engine_map_check.sql`): it empties the support tables and revokes INSERT from the support database role; no chat conversation or model-call row is written afterwards.

This release adds one migration, `migrations/0122_engine_map_check.sql` (after `0121_engine_verdict.sql`): two
append-only code tables, what each engine-2 map point rests on and the answer check's codes. Apply it BEFORE the new
code runs (every map read of the new code joins the first table, engine 1 included), as step 1 of the debate-shape
upgrade above does (open the migrator window, `pnpm db:migrate`, then `hardening.sql`, close the window), then restart
the API and the runner. No new environment key; nothing a debate does changes (engine 2 stays off while no register
version carries the engine row). Rolling back the code needs no database step: the two tables stay, and the older code
never reads them.

### Upgrading to settings activation (migration 0124)

> Order: §5 "Side-by-side upgrades": the new checkout is the new release's folder, and this section's pin and restart lines mean that order's steps 3 and 9 to 12 (§5 "A new register version is a new release"). This section adds only what this release needs.

This release adds one migration, `migrations/0124_settings_activation.sql` (after `0123_side_by_side_releases.sql`; both
`n1: expand`, so §5's migration step applies it while the older release keeps serving). It is the database half of
"Settings activation (Phase 3)" below: three append-only tables in the `register` schema, `settings_activation` (one row
per activation; the newest row is the active settings version), `settings_verdict` (one row per check of a release
against a version: PASS or FAIL and its digest) and `settings_switch_check` (one row per release switch, checked when it
commits), and their functions: `register.settings_version_passed` and `register.read_passed_settings_versions` (a
release always passes its own site version; the runner reads these at start-up), `register.read_active_settings_version`
(the one reader of the active version: the API's admission path and the operator), `register.record_settings_verdict`
and `register.activate_settings_version` (the only writers, compare-and-swap, under the release switch's lock), and the
switch's hook and commit check. Everything is owned by `debateai_release_owner` (no login, no members); the operator
commands act as `debateai_release_operator` (no login: the release writers' principal, `postgres` through the local
socket here, never a runtime login); the API's runtime login may only read the active version, the runner's may only ask
what passed. No new environment key. Until an activation exists, every release runs on its own site version, as before;
on this server nothing activates anything before Phase 3.

### Upgrading to the daily mail limit (migration 0170)

> Order: §5 "Side-by-side upgrades": the new checkout is the new release's folder, and this section's pin and restart lines mean that order's steps 3 and 9 to 12 (§5 "A new register version is a new release"). This section adds only what this release needs.

Every account mail now asks one gate before it goes: is the address on the suppression list, and is there room in today's
shared count? The count is in the database, so it survives restarts and uploads and every API copy shares it.

1. **Register first.** The API refuses to start without the `outboundMailPolicy` row (`OUTBOUND_MAIL_POLICY_UNRESOLVED`). Run
   `pnpm register:publish-hosted` (removed, see the notice at the top) from the new checkout and repin `REGISTER_VERSION` before restarting. **On the live site, add
   `outboundMailPolicy` with `daily_limit` 10000 to the hosted file first** (`deploy/vps/register/README.md`); without it the live
   site seals the preview's 2000.
2. **Then the migration, then the API.** 0170 is an expand step: the release before keeps running beside it.
3. **Alerts.** The API writes `[OUTBOUND_MAIL_ALERT]` to its journal at 50% of the limit, when ordinary mail stops (80%) and when all
   mail stops (100%), once a day each across every copy. It also mails `OWNER_REPORT_EMAIL_PATH`'s address when billing is on. With
   billing off, the journal line is the only alert.
4. **Not built yet: the bounce and complaint feed.** The suppression list stays empty until reports flow back from Amazon. Until
   then, Amazon's own account-level suppression list is what drops mail to those addresses.

### Upgrading to the Italy-specific approval (migration 0125)

> Order: §5 "Side-by-side upgrades": the new checkout is the new release's folder, and this section's pin and restart lines mean that order's steps 3 and 9 to 12 (§5 "A new register version is a new release"). This section adds only what this release needs.

This release adds one migration, `migrations/0125_italy_specific_approval.sql` (after `0124_settings_activation.sql`;
`n1: expand`, so §5's migration step applies it while the older release keeps serving). It is the database half of the
second, unticked sign-up box for the Italian Civil Code arts. 1341-1342, owed when Italy is picked in Region or the
request IP resolves to Italy: two nullable columns on `legal.acceptance`, `clauses` (the Terms clauses approved: 11, 12,
14, 15 and 18) and `leg` (`PICKED`, `IP` or `BOTH`: which test placed the sign-up in Italy); the new acceptance kind
`ITALY_SPECIFIC_APPROVAL` in the two widened CHECKs `acceptance_kind_check` and `acceptance_document_version_shape`, and
the new CHECK `acceptance_italy_fields`; and two functions, `identity.record_signup_italy_approval` (the sign-up writer,
inside the sign-up transaction; EXECUTE for `debateai_billing_runtime`, the API's role, only) and
`identity.read_data_export_snapshot_v2` (0115's export snapshot with `clauses` and `leg` on every acceptance; EXECUTE for
`debateai_data_export_worker` only). Apply it BEFORE the new code runs, as step 1 of the debate-shape upgrade above does
(open the migrator window, `pnpm db:migrate`, then `hardening.sql`, close the window), then restart the API. On a
database without it the new API fails in two ways. Wherever the data-export pool is configured (`DATA_EXPORT_STORE_PATH`
set, as `env/api.env.example` has it), its boot step `database-roles` (`assertDataExportDatabaseRoles`) refuses the
WHOLE API with `DATA_EXPORT_DATABASE_ROLE_MUST_BE_ISOLATED`, because the export worker's function list now names the v2
reader, which only 0125 creates. And every sign-up that owes the Italy approval fails: its transaction calls the missing
writer and is rolled back, account included.

The DB-IP and Tor files (§5 "Country data") now feed the Italy approval's IP leg on every hosted boot, whether or not
the register version in force publishes `countryPolicy`: the API opens them at boot (boot step `geo-lookup`). With a
`countryPolicy` row a missing file still refuses the boot, as before. Without one the API still starts: it writes one
`italy_approval.ip_leg_off` line (its `code` names the refusal, for example `GEOIP_COUNTRY_DB_UNAVAILABLE`), each
sign-up then writes `italy_approval.ip_leg_skipped` with `reason` `NO_LOOKUP`, and the picked Region alone decides. The
IP leg stays off until the API is restarted after the files appear.

No new environment key. This release publishes Terms of Service 2.5 and Privacy Policy 3.6, and re-asks nobody. Rolling
back the code needs no database step: the two columns, the three CHECKs and the two functions stay; the older code never
writes the new kind or the two columns, and its export still calls 0115's `identity.read_data_export_snapshot`, which
0125 calls and does not replace.

### Upgrading to the security fixes of audit run 3 (migrations 0178-0182)

> Order: §5 "Side-by-side upgrades": the new checkout is the new release's folder, and this section's pin and restart lines mean that order's steps 3 and 9 to 12 (§5 "A new register version is a new release"). This section adds only what this release needs.

This release adds five migrations after `0177_erased_owner_unlinked.sql`, all `n1: expand`, so §5's migration step
applies them while the older release keeps serving: `migrations/0178_security_fixes_run3.sql` (the run's new functions,
one section per issue) and four index steps: `0179_password_reset_notice_due.sql`, `0180_backup_email_notice_due.sql`
and `0181_mfa_recovery_notice_due.sql`, the pending-only due indexes of the three recovery mail outboxes (NV-38), and
`0182_mfa_recovery_control_user_started.sql`, the per-account index of the MFA-recovery control table (NV-15, NV-16).

- **Apply 0178 in a quiet window, or with the API, the runner and any scheduler job stopped.** 0178 is one
  transaction, and it holds every lock it takes until its COMMIT. That COMMIT comes only after all of its sections,
  its verifier and postcondition, and every applied step's replay verifier and postcondition. Three sections take
  strong locks on tables the serving release uses all the time:
  - NV-01's new table's foreign key takes SHARE ROW EXCLUSIVE on `identity."user"`;
  - NV-13's trigger swap takes ACCESS EXCLUSIVE on `identity."user"` and `identity.social_identity`;
  - NV-50, the last section, replaces the spend-source CHECK of `ledger.model_spend` and adds one (both
    `NOT VALID`), which takes ACCESS EXCLUSIVE on `ledger.model_spend`.

  Sign-in, sign-up, every money check and every charge wait behind these until the COMMIT. Each lock wait of the step
  lasts at most 2 s and is tried five times; then the run fails with `MIGRATION_LOCK_TIMEOUT 0178_security_fixes_run3.sql`.
  A transaction of the serving release that already holds `ledger.model_spend` (a charge or a money check) and then
  touches `identity."user"` can deadlock with the step. PostgreSQL then ends one side with SQLSTATE 40P01, which is
  not retried (`packages/db/src/migration-transaction.ts` retries only 55P03). Either way the step rolls back whole
  and nothing of 0178 remains: rerun `db:migrate` when traffic is quiet, or stop the API and the runner for the run.
- The four index steps build their indexes concurrently (`CREATE INDEX CONCURRENTLY`) while the serving release keeps
  writing. On a large table a build takes time.
- Each build waits for every transaction that holds an older snapshot. A backup running at the same time, or a long or
  idle-in-transaction session, makes the build run out of its 2 s wait five times. The backup can be the nightly
  `deploy/vps/backup.sh`, or the online backup from §9 "The online backup before side-by-side migrations" if it starts
  late. The run then ends with `MIGRATION_LOCK_TIMEOUT 0179_…` (or `0180_…`, `0181_…`, `0182_…`). Start the migrations after
  `ONLINE_BACKUP_OK` and outside the nightly backup's window. If the run fails, rerun it after that transaction ends:
  the INVALID index is dropped and rebuilt.
- Two runs of this release's `db:migrate` no longer deadlock, because each waits for the migration lock by trying it
  every 50 ms and holds no snapshot between tries. The older release's migrator still waits inside its lock statement,
  holding a snapshot, until this release's run releases the lock after its last step. So do not restart the older
  release while this release's `db:migrate` runs, from its prologue to its last step, not only while 0179-0182 build.
  An older migrator that starts waiting during the prologue, during 0178 or during an earlier build is still waiting
  when the next build reaches its snapshot wait, so it is in that build's cycle. If the older release restarts anyway,
  the deadlock detector ends one side with SQLSTATE 40P01, which is not retried
  (`packages/db/src/migration-transaction.ts` retries only 55P03). For each build, the older migrator is in the cycle
  when it was already waiting as the build's snapshot wait began. Which side fails:
  - the build fails if the older migrator had by then been waiting for `deadlock_timeout` (1 s) or longer. PostgreSQL
    runs one deadlock check per wait, and the older migrator's check has already passed. This is the usual case once a
    build is not the first thing the run does. The run fails and leaves an INVALID index, and the next run of this
    release repairs it;
  - the older migrator fails if it began waiting less than `deadlock_timeout` before that build's snapshot wait began.
    Its restart fails; restart it after this release's run ends.

  An older migrator that starts waiting after one build's snapshot wait has begun is not in that build's cycle. It is
  in the next build's cycle (0180, 0181 or 0182), and by then it has waited longer than `deadlock_timeout`, so that build
  fails. In every case, rerun the side that failed.
- After the run (read-only, as `postgres`): `SELECT indexrelid::regclass, indisvalid FROM pg_index WHERE indexrelid IN
  ('identity.password_reset_notice_due'::regclass,'identity.backup_email_notice_due'::regclass,'identity.mfa_recovery_notice_due'::regclass,'identity.mfa_recovery_control_user_started'::regclass);`
  shows four valid rows. Optionally run `ANALYZE identity.password_reset_notice, identity.backup_email_notice,
  identity.mfa_recovery_notice, identity.mfa_recovery_control;` so the claims and the MFA-recovery counts use the new
  indexes at once rather than after the next autovacuum analyze.

### Upgrading an existing host (paid plans Part 1a)

> Order: §5 "Side-by-side upgrades": the new checkout is the new release's folder, and this section's pin and restart lines mean that order's steps 3 and 9 to 12 (§5 "A new register version is a new release"). This section adds only what this release needs.

This release keeps a record of which Terms of Service and Privacy Policy each person accepted,
sealed under a new key, and ships the country gate switched off. A host that already runs an
earlier release does these, in this order, before the API next starts on this code (the new
checkout in place, with its dependencies installed: this release adds the `mmdb-lib` package):

1. **Apply the migration.** Open the migrator window (§4 step 2), run `pnpm db:migrate` and then
   `hardening.sql` as §4 step 3 does, and close the window (§4 step 5). This release's migration is
   `migrations/0080_legal_acceptance.sql` (numbered 0079 until dev's 0078 and 0079 came first);
   `pnpm db:migrate` applies it, and any other pending migration, in order.
2. **Create the records key and name it in `api.env`.** Run the `records-key.bin` line of §3 "The
   key-file contract": 32 random bytes in `/etc/debateai/api/records-key.bin`, `0600`, owned by
   `debateai-api`. The line begins with `test ! -e`, so it never replaces a key that exists. Then
   add `RECORDS_KEY_PATH=/etc/debateai/api/records-key.bin` to `/etc/debateai/api.env`, as
   `env/api.env.example` has it. The key is required in every mode: without it the API refuses to
   start, and a path that names another key file refuses with `RECORDS_KEY_PATH_MUST_BE_SEPARATE`.
3. **Add the two country-data paths to `api.env`**, as `env/api.env.example` has them:
   `GEOIP_COUNTRY_DB_PATH=/var/lib/debateai-geoip/dbip-country-lite.mmdb` and
   `TOR_EXIT_LIST_PATH=/var/lib/debateai-geoip/tor-exit-list.txt`. Only the paths are needed now: a
   hosted API without them refuses with `GEOIP_PATHS_REQUIRED`. For this release the files themselves
   were needed only once a register version carrying `countryPolicy` is in force; from the
   Italy-specific approval (migration 0125) on, every hosted server needs them (§5 "Country data").
4. **Add `RECORDS_KEY_PATH=/etc/debateai/api/records-key.bin` to `/etc/debateai/backup.conf`**, as
   `backup.conf.example` has it. Without it `backup.sh` stops before it writes anything — the whole
   nightly backup, not only the key — and the restore drill refuses too.
5. **Escrow the records key, and prove it.** The next nightly backup escrows it as the sixth secret,
   in a new escrow envelope (`BACKUP_ESCROW_WRITTEN` in its journal, because the set of secrets
   changed). After that backup the owner runs the drill once: §9 "Owner confirmation — the records
   key in escrow" (OWNER-RUN). Both scripts must be executable on this host; check with
   `ls -l /opt/debateai/dialectical-engine/deploy/vps/backup.sh /opt/debateai/dialectical-engine/deploy/vps/restore-drill.sh`.
   The kit committed them without the execute bit from their first commit through this release;
   the fix that followed it commits both executable. Until both show `x`, `debateai-backup.service`
   cannot start `backup.sh` (`203/EXEC`), so no nightly backup runs at all, and the drill cannot
   start.
6. **Leave the country gate off.** Nothing in this release turns it on: a hosted file without the
   `countryPolicy` member — every file copied from the kit's example — publishes no row. It stays
   off until every condition in §5 "Country data" holds; that section says how to turn it on.
7. **Expect one accept screen for every existing account.** In hosted mode an account with no
   acceptance record owes both documents, and no account created before this release has one. So
   each existing person sees the accept screen once, the next time they open a signed-in page: they
   read the current Terms of Service and Privacy Policy to the end and accept them, and are not
   asked again until a document's re-acceptance floor moves. `/settings` is never behind that
   screen, so account deletion, consent withdrawal and sign-out stay reachable without accepting
   anything.

### Production floors the code itself enforces

`assertProductionFloors` (`packages/register/src/runtime-environment.ts`) refuses to boot when
`NODE_ENV=production` and any of these hold:

| Code | Meaning |
|---|---|
| `DATABASE_URL_TLS_REQUIRED:<KEY>` | an off-box `*_DATABASE_URL` without `sslmode=verify-full` **and** `sslrootcert=`, or carrying `uselibpqcompat`, `sslmode=no-verify` or `ssl=0`. Unix-socket and loopback hosts are exempt, which is why every URL in `api.env.example` uses `?host=/var/run/postgresql`. |
| `CONTENT_ENCRYPTION_REQUIRED_IN_PRODUCTION` | `CONTENT_ENCRYPTION_ENABLED=true` is mandatory. |
| `HATCHET_TLS_REQUIRED` | `HATCHET_TLS_STRATEGY=none` to a non-loopback host. |
| `API_HOST_MUST_BE_LOOPBACK` | the API bound anywhere but loopback. |

The API adds `ERASURE_DATABASE_URL_MUST_BE_SEPARATE`,
`CONTENT_PROVISION_DATABASE_URL_MUST_BE_SEPARATE`, `AUTHORIZATION_DATABASE_URL_MUST_BE_SEPARATE`,
`API_SYSTEM_DATABASE_URL_MUST_BE_SEPARATE`, `API_AUTHORIZATION_SYSTEM_DATABASE_URL_MUST_BE_SEPARATE`,
`PUBLICATION_KEY_DOMAIN_MUST_BE_SEPARATE` and `EVALUATOR_DEV_MENU_PRODUCTION_FORBIDDEN`. None of
these are advisory: the process exits.

**The `DEBATEAI_DEV_*` tooling is not used in production.** `pnpm dev:auth:up` and the whole
`deploy/dev-auth/` stack — the local CA, the sendmail capture, the dev principals, the dev Hatchet
token, `DEBATEAI_DEV_CUSTODY_ROOT` — exist only for a workstation. No `DEBATEAI_DEV_` variable
appears in any file under `/etc/debateai`, and the architecture test pins that.

### Country data — the GeoIP and Tor refresh (paid plans G4)

The country gate and the Italy approval's IP leg (§5 "Upgrading to the Italy-specific approval
(migration 0125)") read two public data files: DB-IP's Lite country database and the Tor exit list.
Their PATHS are required in every hosted `api.env` (`GEOIP_COUNTRY_DB_PATH`, `TOR_EXIT_LIST_PATH`;
without them the API refuses with `GEOIP_PATHS_REQUIRED`). The FILES are needed on every hosted
server, whatever the register version in force publishes, because the IP leg reads them. The API
opens them only at boot (a file it opened is re-read within a minute of being replaced, below; one
missing at boot is not looked for again): without a `countryPolicy` row, a file missing at boot
leaves the IP leg off, with one `italy_approval.ip_leg_off` line, until the API is restarted after
the file appears. From the moment the register version in force publishes a `countryPolicy` row, a
missing file refuses the boot with `GEOIP_COUNTRY_DB_UNAVAILABLE` or `TOR_EXIT_LIST_UNAVAILABLE` (a
malformed one with `GEOIP_COUNTRY_DB_INVALID` or `TOR_EXIT_LIST_INVALID`; what the refresh checks
before it renames a file into place, and where that falls short of the API's own check, is at the
end of this section). A Tor list with no address in it — an
empty file, or only blank lines and `#` comments — counts as malformed: with a `countryPolicy` row
the boot refuses it with `TOR_EXIT_LIST_INVALID` (without one it turns the IP leg off, as a missing
file does), and a running API keeps its last good list and logs the code
(`geo.reload.failed`), because an empty list would let every Tor exit through. So never create the
file by hand to get past a first boot's `TOR_EXIT_LIST_UNAVAILABLE`: run the refresh (below) until
it prints `GEOIP_REFRESH_OK tor-list`. `debateai-geoip-refresh.service` writes
both into `/var/lib/debateai-geoip`, as its own user `debateai-geoip`, which owns nothing else. §5
starts it once, and waits for it, before enabling the API, so the files are there before any
register version turns the gate on. The daily timer then refreshes the Tor list every day and the
country file when it is older than 27 days; the API notices a replaced file within a minute, and a
refused download keeps the previous file. Addresses are looked up on this host: no visitor's
address is ever sent anywhere.

**The country gate is off in this kit, and stays off until the four conditions below hold.** It
runs only once the register version in force publishes a `countryPolicy` row, and a hosted register
file publishes that row only when it carries the `countryPolicy` member. The kit's example
(`deploy/vps/register/hosted-register.example.json`, the file §4 step 4b copies into
`/etc/debateai/register/hosted-register.json`) does NOT carry it, so a register published from it
has no country gate (A14). The §1.5 switches are kept apart, in
`deploy/vps/register/country-policy.example.json`, which holds exactly that one member. Signing in
and reading one's debates are never gated.

Publish no register version that carries `countryPolicy` until ALL of these hold:

1. **The site shows the DB-IP credit.** DB-IP's Lite data is licensed CC BY 4.0, and its licence
   requires the credit `IP Geolocation by DB-IP` linking to `https://db-ip.com` wherever its results
   are used. The full site footer (`apps/ui/components/SiteFooter.tsx`, the footer of the landing
   page, the legal pages and the paid-plan pages) shows it, billing on or off (task P21). Open the
   landing page, signed out, and check that its footer shows `IP Geolocation by DB-IP` linking to
   `https://db-ip.com`. Whether the one-line footer of the other screens must carry it too is
   counsel's open question (P21).
2. **The owner has ruled that the Terms' list of served countries and the `countryPolicy` switches
   match.** The Terms' list is filled from `countryPolicy` (spec §2.12 item 1); the Terms' Annex A
   changed on 2026-09-30 and no longer matches the switches in the example. Whichever side changes,
   a new value of the switches is a new register version, never an edit of a sealed one.
3. **The Privacy Policy says that the address is looked up locally,** in DB-IP's database and
   against the Tor exit list, at sign-up and at each new debate (spec §2.12 item 5). It does not
   say so yet.
4. **The two files are installed and refreshed:** the `debateai-geoip` user exists (§2), the
   refresh unit and timer are installed and enabled (§5), and the last run's journal (below) shows
   `GEOIP_REFRESH_OK tor-list` and, for the country file, `GEOIP_REFRESH_OK` or
   `GEOIP_REFRESH_SKIPPED`.

Then turn the gate on: open a migrator window (§4 steps 2 and 5), copy the `countryPolicy` member
from `deploy/vps/register/country-policy.example.json` into the top-level object of
`/etc/debateai/register/hosted-register.json`, beside `costEnvelopePolicy`, and publish as §11
"Publishing the settings register on this host" says; pin the version it prints (a new release,
§5 "A new register version is a new release"). To turn the gate
off again, remove the member and publish again: that new version has no row.

To check the last refresh:

```sh
journalctl -u debateai-geoip-refresh.service --since yesterday --no-pager
```

Each run prints one line per file: `GEOIP_REFRESH_OK`, `GEOIP_REFRESH_SKIPPED` (the country file is
fresh) or `GEOIP_REFRESH_REFUSED` with the reason. To refresh now:

```sh
systemctl start debateai-geoip-refresh.service
```

**What each side checks.** For the Tor list the refresh applies the API's own rules (every line an
address, as the API's parser reads it) and asks for more (at least 500 addresses), so a list it
installs always opens. The country file it checks less: the download must succeed (https only,
`curl --fail`), decompress cleanly (gzip's checksum), be at least 1 000 000 bytes and carry the MMDB
metadata marker; the script never opens the database. The API does open it, with the real reader,
which also parses the metadata and the first nodes of the search tree, at boot and at each reload;
a file that fails is `GEOIP_COUNTRY_DB_INVALID`. So the refresh can install a country file the API
refuses. A running API keeps its last good data and logs `geo.reload.failed` with that code, but
its next start — a deploy, an unattended reboot — refuses to boot with `GEOIP_COUNTRY_DB_INVALID`,
and then nothing is served, signing in and reading included. Damage deeper in the file passes the
reader's open: a record it cannot read then answers "no country" for that address (sign-up is
refused with `COUNTRY_UNKNOWN`; signing in and reading are untouched), logged once per file as
`geo.reload.failed` with the same code. An address with no country may still start new debates,
because only the always-blocked countries are refused there: if the damaged record covers one of
their ranges, that range can start debates until the file is replaced.

**If the API refuses to boot with `GEOIP_COUNTRY_DB_INVALID` after a refresh:**

1. Decide whether to stay down or to bring the site back without the gate; that is the owner's
   call. While billing is on, bringing the site back without the gate is not possible: a version
   without `countryPolicy` is refused (§14.8), so fetch the file again instead (step 2). Without
   the gate, until step 4, sign-up is open to every country, Tor included, and the always-blocked
   countries (`"blocked": true` in `country-policy.example.json`) can start new
   debates. To bring it back: in a migrator window remove the `countryPolicy` member from
   `/etc/debateai/register/hosted-register.json`, publish (§11), pin the version it prints in both
   `api.env` and `runner.env`, and restart both units. With no row in force the API does not open
   the two files at all. Do not pin an older version instead: every version is a complete register,
   so an older one also rolls back the vendors, ceilings and support rows sealed since, and a
   changed vendor list refuses the boot (`PROVIDER_DISCOVERY_TARGET_SET_MISMATCH`).
2. Remove the refused file and fetch it again; the refresh fetches a missing country file at once:

```sh
rm -f /var/lib/debateai-geoip/dbip-country-lite.mmdb
systemctl start debateai-geoip-refresh.service
journalctl -u debateai-geoip-refresh.service --since '15 minutes ago' --no-pager
```

3. The journal must show `GEOIP_REFRESH_OK country-db`. After `GEOIP_REFRESH_REFUSED`, stay on the
   version of step 1 and run the block again later.
4. Put the gate back: pin the gated version that was in force before step 1 in both files (or copy
   the member back in and publish again) and restart both units. If the API
   refuses again with `GEOIP_COUNTRY_DB_INVALID`, the file DB-IP publishes is itself damaged: go back
   to step 1 and repeat steps 2 to 4 on a later day. The refresh keeps a file for 27 days, so remove
   it each time before you fetch it again.

---

## 6. Caddy

```sh
install -m 0644 deploy/vps/Caddyfile /etc/caddy/Caddyfile
(set -a && . /etc/default/caddy && caddy validate --adapter caddyfile --config /etc/caddy/Caddyfile)
systemctl restart caddy
```

Then check what only a running Caddy shows (as the preview's TB7): that a slot is healthy through
the loopback check site (when none is, the check site answers Caddy's own error with no release
header), and that the public site refuses `/readyz`. The first line prints the current release's
key within 30 s; the second prints `404`:

```sh
H=; for i in $(seq 1 30); do H=$(curl -s -m 15 -o /dev/null -D - http://127.0.0.1:3090/readyz | tr -d '\r' | grep -i '^x-debateai-release:' || true); [ -n "$H" ] && break; sleep 1; done; echo "${H:-NO SLOT HEALTHY: no website is ready}"
(set -a && . /etc/default/caddy && curl -s -o /dev/null -w '%{http_code}\n' "https://$DEBATEAI_PUBLIC_HOSTNAME/readyz")
```

**Restart, never reload.** The Caddyfile sets `admin off`, so Caddy has no admin endpoint and
a reload of the service cannot apply anything: a changed file takes effect only through
`systemctl restart caddy`. A restart drops the connections in flight for a moment and starts the
health checks over, so do it while no switch is running (§5 "Side-by-side upgrades"); the release
check counts a pending Caddy change as infrastructure maintenance. Validate first: a file Caddy
refuses would leave the site down after the restart.

- **Two slots, one front (side-by-side spec §6).** One `reverse_proxy` lists both slots' websites,
  `127.0.0.1:481` (slot A) and `127.0.0.1:482` (slot B), with `lb_policy first`. An active
  health check asks each website's `/readyz` every second, straight at the slot's port, with no
  secret: the website answers its readiness to any peer (NV-55). A website is taken out
  after two failed checks since it last turned healthy and back in on its first pass; a probe may take
  3 s, longer than the website's own 2 s wait for its API (NV-27). A website is ready
  only while its release is the current one, so one slot takes the traffic. The public site
  refuses `/readyz` itself (`respond /readyz 404`), so visitors never read a slot's readiness.
  Readiness is read only by those health checks and through the loopback check site below. A request that arrives while no slot is ready,
  for the few seconds of a switch, is held and retried for up to 12 s (`lb_try_duration`) instead
  of failing.
- **The loopback check site `127.0.0.1:3090`** is the same front without TLS, bound to loopback
  only. The release tool asks it whether Caddy already sends traffic to the new pair. A local
  process reaching it is seen as `127.0.0.1`, exactly as when it opens a website port directly, so
  it cannot forge a client address through it.
- HSTS `max-age=31536000; includeSubDomains; preload`, `tls { protocols tls1.2 tls1.3 }`,
  `-Server`.
- `request_body { max_size 1MB }` in front of the API's own Fastify body limit.
- Compression is bound to `@compressible not path /api/*`. Never compress a response carrying a
  session cookie, a CSRF token or a one-shot verification token (BREACH class).
- **No proxy-trust directive.** Caddy >= 2.5 rewrites a client-supplied `X-Forwarded-For` only when
  such a directive is set; leaving it unset is what keeps "the last hop is the address Caddy
  observed" true for `apps/ui/trusted-client-ip.mjs`.
- `header_up X-Debateai-Edge-Secret {file./etc/debateai/ui-edge.caddy.secret}` — without it, any local
  process able to open `127.0.0.1:481` or `127.0.0.1:482` could forge a client address and evade the per-IP
  admission limits and the audit source IP; and the UI proves its forwarded address to the API with its own
  proof (§3), so a local process that opens the API port cannot forge one either; the website's `/readyz` is
  not ready while its API does not accept that proof (NV-03).
- **What Caddy writes about a request.** Caddy writes a line with the whole request in it when an answer is cut short,
  and an open debate page's live line is cut each time its reader closes the tab. The same happens when no website
  answers. The global option `log default` takes out of every such line the reader's address and all headers (the edge
  secret is one of them), and writes each id, each long token and the query of the path as `-`. What stays: when, which
  kind of page (`/api/v1/public/debates/-/live`), which slot, after how long, the status and the error. Refused live
  lines (`429`) are counted by the API's own journal (`api.live_line.refused`), never by Caddy. A line written before
  this option stays in the journal until it expires (§8). To undo, put the Caddyfile before it back, validate and
  restart as above. After the restart, open a public debate, close the tab, wait ten seconds, and run this read-only
  check: it counts the lines since the restart that hold a reader's address or the edge secret, and prints `0`:

```sh
journalctl "_SYSTEMD_INVOCATION_ID=$(systemctl show -p InvocationID --value caddy)" --no-pager -o cat | awk '/"(remote_ip|client_ip|X-Forwarded-For|X-Debateai-Edge-Secret)"/ { n++ } END { print n + 0 }'
```

- **Payment marks.** The website's footer shows the NETOPIA, Visa and Mastercard marks at
  `/payment-marks/netopia.svg`, `/payment-marks/visa.svg` and `/payment-marks/mastercard.svg`. The
  brands' artwork may not be redistributed, so it is never in the repository or a release folder:
  root keeps the official files in `/etc/debateai/payment-marks/` (§3), and the public site serves
  exactly these three names from there (`handle @paymentMarks`, with `Content-Type image/svg+xml`,
  a `Content-Security-Policy` that runs nothing and `nosniff`) before any request reaches the
  website. Any other path under `/payment-marks/` goes on to the website as before; the loopback
  check site has no such rule. A missing file is Caddy's own `404`. The website shows only the marks
  its `PAYMENT_MARKS_AVAILABLE` setting names (§14.7). The check below prints two fields: the first
  is `200` (with `image/svg+xml`) once `visa.svg` is in the folder, and `404` before (the second field
  may still say `image/svg+xml`, since the rule sets that header on every answer):

```sh
(set -a && . /etc/default/caddy && curl -s -o /dev/null -w '%{http_code} %{content_type}\n' "https://$DEBATEAI_PUBLIC_HOSTNAME/payment-marks/visa.svg")
```

---

## 7. Mail

Verification, recovery and erasure mail go through `MAIL_SENDMAIL_PATH=/usr/sbin/sendmail`
(send-only postfix). `MAIL_FROM` must match `^noreply@` — the API refuses otherwise.

Without SPF, DKIM and DMARC records for the sending domain this mail is silently dropped by most
providers and account verification never completes. Set all three before go-live and send one test
message. `debateai-api` is in the `postdrop` group because `NoNewPrivileges=true` neuters postfix's
setgid binary.

---

## 8. Logs and retention

```text
# /etc/systemd/journald.conf
SystemMaxUse=2G
MaxRetentionSec=90day
```

- PostgreSQL logs to `/var/log/postgresql` with `log_file_mode = 0600`; they contain connections
  and errors, never statements or parameters (§4).
- Caddy keeps no access log: no site in the Caddyfile has a `log`. It writes its own warnings and errors to the journal
  (`journalctl -u caddy`). By itself Caddy hides only `Cookie`, `Authorization` and `Set-Cookie` in them, and would
  write the visitor's address and the edge secret in clear; the Caddyfile's `log default` takes both out (§6). The
  directive that would show the hidden headers is deliberately absent.
- The container is capped at `max-size: 10m`, `max-file: 3`.
- `api.admission.evicting` (an API line, with `scope`, `capacity` and `windowMs`, at most once per
  scope and window per API process; no address or key): a source-keyed admission table is full and
  is giving up its least-evidenced keys, so a flood is arriving from many addresses or networks.
  No new source is refused for capacity; a source that has spent its budget stays refused, and
  other sources are still admitted (NV-19).
- Backup receipts: `journalctl -u debateai-backup.service | grep BACKUP_OK`; a run that did not
  reach the off-host copy logs `BACKUP_REFUSED` or `BACKUP_FAILED` instead and the unit fails (§9).

---

## 9. Backups and the restore drill

`backup.sh` runs nightly as root from `debateai-backup.timer` and reaches PostgreSQL as the
`postgres` OS user over the socket — no DebateAI principal has read-all rights, and the P3-01
manifest forbids minting one a long-lived superuser credential (audit L5-F8).

**Two envelopes, two recipients, both private keys off this host:**

1. **Data recipient** — `pg_dumpall --globals-only`, then `pg_dump --format=custom debateai`, then
   a tar of the custody tree (user-DEK store including `runs/*/content-key.v1.json`, the
   publication-key store, the audit-key store), all in one `age` envelope. The tar leaves out the
   user-DEK store's own `saved-questions/` folder, the keys of questions not started yet, so that a
   question deleted or started after a backup can never be read from it (owner answer S8 A, 5 Nov
   2026). DB first, keys second:
   a key referenced by a dumped row is present in the later snapshot; the reverse order can leave
   a row whose key no longer exists. A dump **alone restores nothing** — every private run is
   ciphertext under keys that live outside PostgreSQL (audit L2-F3).
2. **Escrow recipient** — the six raw 32-byte secrets (`kek`, `corpus-kek`, `blind-index-key`,
   `audit-source-ip-salt`, `support-kek`, `records-key`), written only when their sha256 changed. Held by V,
   offline, on different media from the data key: whoever holds one envelope alone restores
   nothing. The audit source-IP salt is a key, not metadata: bundling it with the dump would let
   one envelope re-identify every hashed source IP in it. The support KEK (`DL2-F5`) remains the
   fifth escrowed secret after migration 0129, but wraps no new key: the chat keeps no
   conversation. The records key is the
   sixth escrowed secret, in this same envelope (paid plans ruling Q-12). It seals the acceptance
   and billing evidence kept for years after an account is erased; without it those rows cannot be
   read, and beside the dump it would open every one, so it rides here and never in the data
   envelope.

**What erasure means for a backup.** A dump taken after migration 0129 holds no support conversations.
Older backups may still hold encrypted chat rows and readable metadata until V destroys those
backups after a restore drill. The post-0129 operator step below rotates the support KEK. Once
step (5) has destroyed every earlier copy of the old key, those old rows cannot be opened; step
(6) then destroys every backup taken before the migration. A private debate still follows its own
key-erasure and backup-retention rules (`DL2-F5`).
A restore brings erased accounts and unpublished debates back until the owner re-applies them, and the
public hold keeps the library closed until then: "After any restore — before any API starts" below.

Retention 14 daily / 8 weekly, then an off-host copy (`rclone copy`, or `scp` — configure exactly
one in `backup.conf`). Encrypted before it leaves the box, so the remote is untrusted by
construction. Receipt: `BACKUP_OK <sha256> <bytes> <utc>`, printed only after the night's artefact
(and its escrow envelope, on a night one is written) has been found on the remote: `rclone check`
for rclone (by hash where the backend keeps one, by size where it does not), a read-back compared
byte for byte for scp — so the scp account must be able to read what it wrote. **Upgrading:** an
scp account set up write-only, as the earlier `backup.conf.example` allowed, now fails every night
at the read-back (`BACKUP_FAILED could not read ...`) until it is given read access. A run with no
destination, or with both, stops before it dumps anything (`BACKUP_REFUSED ...`); a copy that
cannot be proved stops with `BACKUP_FAILED ...`; any other failure (`pg_dump`, `tar`, `age`,
pruning) ends with `BACKUP_FAILED exit=<status> line=<line>`. Either way the service exits nonzero and shows as
failed in `systemctl --failed`. Nothing pages anyone: the unit has no `OnFailure=` hook, so a
missing receipt in the journal is the signal to look for.

**The prompt record makes every backup grow.** Since the model-scorecard release (§5), the database
keeps the whole prompt of every model call a debate makes (`ledger.call_prompt`: one row per call
attempt sent, up to 256 KiB each, never changed or purged), so the dump, every nightly artefact and
the off-host copy grow by roughly the size of every prompt sent: plan disk and remote space by it.

### The online backup before side-by-side migrations

`backup.sh` stays the nightly backup. Before the migrations of a side-by-side upgrade (§5, step 6)
take one more, online, while both releases' services keep running: the same three parts in the
same order as `backup.sh` (cluster globals, the `debateai` database in custom format, then the
custody tree without the user-DEK store's `saved-questions/`, as above), each encrypted to the same
data recipient, and their sha256 sums. Nothing
unencrypted touches the disk: each part streams straight into `age`. It stays on this host, in a
new `0700` folder under `BACKUP_DIR`, with no off-host copy, because it is a last resort for this
upgrade only (§11 of the side-by-side spec): going back is the switch in the other direction, not
a restore. The escrowed secrets do not change in an upgrade, so the nightly escrow envelope still
covers them.

```sh
(
  set -euo pipefail
  umask 077
  . /etc/debateai/backup.conf
  dir="$BACKUP_DIR/before-upgrade/$(date -u +%Y%m%dT%H%M%SZ)"
  install -d -m 0700 -o root -g root "$BACKUP_DIR" "$BACKUP_DIR/before-upgrade"
  test ! -e "$dir"
  install -d -m 0700 -o root -g root "$dir"
  sudo -u postgres pg_dumpall --globals-only | age -r "$BACKUP_DATA_RECIPIENT" > "$dir/globals.sql.age"
  sudo -u postgres pg_dump --format=custom --compress=9 debateai | age -r "$BACKUP_DATA_RECIPIENT" > "$dir/debateai.dump.age"
  tar -cf - --exclude="$(basename "$USER_DEK_STORE_PATH")/saved-questions" -C "$(dirname "$USER_DEK_STORE_PATH")" "$(basename "$USER_DEK_STORE_PATH")" -C "$(dirname "$PUBLICATION_KEY_STORE_PATH")" "$(basename "$PUBLICATION_KEY_STORE_PATH")" -C "$(dirname "$AUDIT_KEY_STORE_PATH")" "$(basename "$AUDIT_KEY_STORE_PATH")" | age -r "$BACKUP_DATA_RECIPIENT" > "$dir/custody.tar.age"
  (cd "$dir" && sha256sum globals.sql.age debateai.dump.age custody.tar.age > SHA256SUMS)
  echo "ONLINE_BACKUP_OK $dir"
)
```

`ONLINE_BACKUP_OK` and the folder name are the pass; without that line, do not start the
migrations.

`restore-drill.sh` does not take this layout: it expects one `*.tar.age` holding all three files. To
restore from this backup, on a machine that holds the data recipient's private key (never this
host), first check the parts with `sha256sum -c SHA256SUMS` in the folder, then decrypt and restore
them in the drill's own order, with the services stopped: `age -d` `globals.sql.age` and apply it
with `psql -v ON_ERROR_STOP=1` **only on a machine whose cluster does not have the roles yet** (on a
host whose cluster already has the roles, this one when going back, skip it: re-applying would put
back the role passwords of the artefact time), then `age -d` `debateai.dump.age` into `pg_restore`,
then `age -d` `custody.tar.age` and unpack it over the custody stores' parent folders. Then do
"After any restore" below before any API starts.

### Restore drill — **quarterly**, and it is not optional

Mount the removable media, then give the drill the two identity files' paths when asked:

```sh
read -rp 'Path of the data identity on the removable medium: ' DATA_IDENTITY && read -rp 'Path of the escrow identity on the removable medium: ' ESCROW_IDENTITY && BACKUP_AGE_IDENTITY="$DATA_IDENTITY" BACKUP_ESCROW_IDENTITY="$ESCROW_IDENTITY" /opt/debateai/dialectical-engine/deploy/vps/restore-drill.sh
```

Both identities are needed, and that is the point: the DEK store rides with the dump, the KEK that
unwraps it is only in the escrow envelope. `restore-drill.sh` restores into `debateai_drill` and a
scratch custody directory, then:

1. `SELECT count(*) FROM core.run`;
2. the audit chain check — recomputes `sha256(prev_hash || canonical payload)` for every row and
   **refuses** unless `broken = 0` with a single root. It prints the boundary it verified
   (`form=post-0040-sql-canonical`): rows written before migration `0040` used the app-side
   canonical form and are not covered by this arm;
3. `drill-decrypt-sample.ts` — opens **one real encrypted run** with the restored keys. This is
   the only assertion worth anything; a row count merely proves the dump parsed. It prints the run
   id, field count and byte length, never plaintext, and fails closed when the dump contains no
   encrypted run.

4. the support KEK — refuses unless a 32-byte `support-kek.bin` came out of the escrow envelope
   (`RESTORE_DRILL_SUPPORT_KEK bytes=32`). This proves the key is in escrow; it does not decrypt a
   support conversation.
5. the records key — refuses unless a 32-byte `records-key.bin` came out of the escrow envelope
   (`RESTORE_DRILL_RECORDS_KEY bytes=32`). This proves the key is in escrow; it does not open an
   acceptance row.

Only then does it print `RESTORE_DRILL_OK` and drop the scratch database and directory. Prefer
running the whole drill on a **separate machine**: that exercises "the VPS is gone" rather than
"a table was dropped". On the live host the globals are verified, not applied, unless you set
`DRILL_APPLY_GLOBALS=true`.

**A restore brings back no question not started yet.** Their keys (the user-DEK store's
`saved-questions/`) are in no backup (owner answer S8 A, 5 Nov 2026), so after a restore each such
question no longer opens and leaves the person's list, and the person asks it again; every debate
keeps its key. The drill reads no question key, so it is unaffected.

Record each drill: date, artefact, `core.run` count, chain totals, and the decrypt line.

**Owner confirmation — the records key in escrow (paid plans ruling Q-12). OWNER-RUN, once, after the first
nightly backup that follows the paid-plans L1 deploy.** Run the restore drill above. It must print
`RESTORE_DRILL_RECORDS_KEY bytes=32` before `RESTORE_DRILL_OK`. Write that line, the date and the artefact name in
the drill record. That record is the owner's confirmation that the records key is the sixth secret in the same
escrow envelope as the other five. If the drill prints `RESTORE_DRILL_REFUSED no restored records key`, check that
`/etc/debateai/backup.conf` names `RECORDS_KEY_PATH` and that the backup ran after it was added, then run the
drill again.

#### The restore rehearsal — before go-live

The quarterly drill is also the go-live rehearsal, run once before real users arrive, on a
**separate machine** built from this kit ("the VPS is gone"), against a real artefact the live
host produced from a database holding at least one private debate — the drill refuses a dump with
no encrypted run. On that machine: copy `/etc/debateai/backup.conf` and the latest artefact and
escrow envelope from `/var/backups/debateai`, bring both age identities on removable media, and
run the drill with `DRILL_APPLY_GLOBALS=true` so the roles are recreated too. Repeat it after every
master-key rotation, because the rotation changes what is in escrow.

### After any restore — before any API starts

Why (NV-07): a restored artefact's sessions, publication keys, account rows and staff rows are those of
the artefact time. Whatever was revoked, unpublished, erased or disabled since then is back, and a
session signed out since then would be accepted again. The restore fence (`RESTORE_FENCE_PATH`, §3) is
the API's automatic half: a file outside every backup, compared with the restored database's own copy
at every start. This block is the operator's half, and it works for any release, also one from before
the fence.

Every `debateai-api@`, `debateai-ui@` and `debateai-runner@` instance must be stopped. The block checks
this itself, right after the revocation. The list goes into a variable rather than a `| grep -q` pipe,
because under `pipefail` a `grep -q` that exits early can make the pipe fail and skip the guard.

On a new machine: rebuild `/etc/debateai` exactly as §3's table and §4 step 1 lay it out, including
owners, modes and `hatchet.env`'s generated admin pair. `backup.sh` does not capture these files, so
never take them from an artefact. After the globals, set every DebateAI login role's password again
(`\password <role>` as postgres) to the value its `*_DATABASE_URL` names in the env files in force, so
that no verifier from the artefact time stays valid.

One root block. The `UPDATE`s come first, so that nothing below can stop the block before the sessions
are revoked. Each later check has its own message, and the fence question is answered in a variable, so
a failing `psql` stops the block instead of falling into the `CLEARED` branch. Running the block again
after a stop is safe: the `UPDATE`s touch only rows still live, and the marker is written again.

```sh
( set -euo pipefail
  F=/var/lib/debateai/api/restore-fence/fence
  sudo -u postgres psql -v ON_ERROR_STOP=1 -d debateai -c "UPDATE identity.session SET revoked_at = GREATEST(clock_timestamp(), created_at) WHERE revoked_at IS NULL" -c "UPDATE staff.privilege_session SET revoked_at = GREATEST(clock_timestamp(), created_at) WHERE revoked_at IS NULL"
  echo "RESTORE_SESSIONS_REVOKED"
  RUNNING=$(systemctl list-units --plain --no-legend --state=active 'debateai-api@*' 'debateai-ui@*' 'debateai-runner@*') || { echo "RESTORE_FENCE_NOT_DONE: systemctl could not list the app instances; the sessions are revoked; look first"; exit 1; }
  [ -z "$RUNNING" ] || { echo "RESTORE_FENCE_NOT_DONE: app instances are running ($RUNNING); the sessions are revoked; stop them, then run this block again"; exit 1; }
  HAS=$(sudo -u postgres psql -v ON_ERROR_STOP=1 -d debateai -XAt -c "SELECT to_regclass('identity.restore_fence') IS NOT NULL") || { echo "RESTORE_FENCE_NOT_DONE: the restored database did not answer the fence question; the sessions are revoked; look first"; exit 1; }
  case "$HAS" in
    t) grep -qx "RESTORE_FENCE_PATH=$F" /etc/debateai/api.env || { echo "RESTORE_FENCE_NOT_DONE: /etc/debateai/api.env does not name $F; the sessions are revoked; fix api.env (§3) before any API starts"; exit 1; }
       [ -d "${F%/*}" ] || { echo "RESTORE_FENCE_NOT_DONE: ${F%/*} is missing; the sessions are revoked; create it as §2 does (0700 debateai-api), then run this block again"; exit 1; }
       install -m 0600 -o debateai-api -g debateai-api /dev/null "$F"; echo "RESTORE_FENCE_MARKED" ;;
    f) if [ -e "$F" ]; then mv "$F" "$F.before-restore-$(date -u +%Y%m%dT%H%M%SZ)"; fi; echo "RESTORE_FENCE_CLEARED" ;;
    *) echo "RESTORE_FENCE_NOT_DONE: the fence answer was '$HAS'; the sessions are revoked; look first"; exit 1 ;;
  esac )
```

Then start the release (§5). With the fence (`RESTORE_FENCE_MARKED`), its journal shows one
`{"event":"api.restore_fence","outcome":"RESTORE_REVOKED","publicHold":true,…}` line: before it answers
anything, the API has revoked every long-lived bearer (sessions, staff privilege sessions, step-up
grants, login challenges, pending staff invitations, open email-change, recovery-address and
backup-address confirmations, password and MFA recoveries, password-only resets), and the public
library is empty until the hold is released.

Owner reconciliation, before releasing the hold. Re-apply what you know happened after the artefact
time, from records outside the restored database (support mail, the off-host mail log, the journal):

- unpublish (as the author, or through support);
- erasure (schedule it again);
- staff disables;
- DB-role rotations (`\password`).

Then tell people to repeat any credential change they made after that time: a new password, a changed
TOTP or new recovery codes, a removed passkey, an unlinked social sign-in, a removed backup or recovery
address. The restore brought the old credential back.

The release of the hold, as postgres (it prints `t`; `f` means there was no hold), and its read. Put
the artefact's date in the note (1 to 200 characters, no control characters):

```sh
sudo -u postgres psql -v ON_ERROR_STOP=1 -d debateai -c "SELECT identity.restore_fence_release_public_hold_v1('restore of the YYYY-MM-DD artefact reconciled')"
sudo -u postgres psql -d debateai -XAt -c "SELECT public_hold_since, last_revoked_at, last_revoked_counts FROM identity.restore_fence"
```

The current release picks the release up at its next settle (within a minute); a staged release when
it becomes current. Then the read shows `public_hold_since` empty and the library lists debates again.

Limits:

- A whole-machine image restore rolls the fence file back too, so this block's marker is what catches
  it.
- Erased keys come back with the custody tree until they are re-erased; see "What erasure means for a
  backup".
- **An artefact from before migration 0178 sets no hold.** The block prints `RESTORE_FENCE_CLEARED`,
  and the next release carrying NV-07 initialises without a hold. The custody restore can still bring
  back the keys of debates unpublished after the artefact time. So with such an artefact, the owner
  reconciles unpublishes and erasures **before any API starts**, and starts the API only once that is
  done.
- Alert on the `api.restore_fence` `RESTORE_REVOKED` journal line (with no restore behind it, check the
  fence folder and the PostgreSQL log) and on repeated `[RESTORE_FENCE_ADVANCE_PENDING]` lines (the
  fence has stopped moving, so a copy taken meanwhile would not be caught by the API alone).

---

## 10. What is deliberately absent

- **There is no compiled artefact for the API or the runner.** `ExecStart` runs `tsx` from the
  release's folder (`pnpm --dir /opt/debateai/releases/<label>/dialectical-engine exec tsx apps/api/src/main.ts`) because
  no build step produces one — the root `build` script only typechecks and builds the UI.
  That is stated plainly rather than papered over with a `dist/` that does not exist. Producing
  real build artefacts is a follow-up task, not a deployment detail.
- **This baseline has never been booted.** Nothing here is an observed receipt. Expect the first
  bring-up to surface at least: whether the Next server needs writable space under
  `ProtectSystem=strict`, whether `SystemCallFilter=@system-service` is tight enough for the maker
  CLIs, and the Hatchet readiness path (the container ships without a healthcheck for that reason).
  Hatchet's container limits: that it starts with its socket directory read-only, without
  `CAP_SETUID`/`CAP_SETGID`, with no new privileges and never as the host `postgres` uid, and
  whether it could also run as a non-root user with a uid of 10000 or more, or with every
  capability dropped (NV-57). Hatchet's admin login: whether the pinned image honours
  `ADMIN_EMAIL`/`ADMIN_PASSWORD` and accepts the generated pair (`deploy/dev-auth/README.md`
  'Checks owed', item 1; NV-51). The Docker engine version the distribution installs, and that the
  raw table and the `multiport` and `comment` matches are available (NV-56).
- **Break-glass and passkeys are Phase 2**, per the mission's non-goals. There is no emergency
  admin path, no recovery ladder beyond what the app already implements, and no second operator
  account. Losing the escrow key loses every encrypted run: that is the accepted design, and it is
  why that key is offline and held separately.
- **Master-key rotation exists; it has never been run on a real host.** `pnpm keys:rotate-kek`
  (V-3) re-wraps every stored key under a new KEK for all three master keys; §3 "Changing a master
  key" is the procedure and its rehearsal. What has been proven is the automated rehearsal on a
  copy, not a changeover on this host.
- **The production maker path is now ruled (V-9, 2026-09-22) — see §11.** This bullet used to say
  the path was undefined and that the relays under `acceptance/` were dev-only code. Both halves
  are superseded. There are TWO supported deployments: this host is the **hosted** one and reaches
  paid vendor APIs over `https:` with a credential file per vendor, and the relays are the
  **local** deployment — a supported product path for anyone running the repository on their own
  computer — which this host refuses in code. What remains open is the vendor list and the real
  spend ceilings: V names the vendors when the accounts exist, and the cost envelopes in force are
  the TEMPORARY ones of §11 until V seals measured values. Until V-28's cost-envelope policy is
  sealed at the register version a hosted deployment runs, that deployment refuses to start with
  `COST_ENVELOPE_POLICY_UNRESOLVED` or `COST_ENVELOPE_POLICY_INVALID`.
- Six P3-01 principals are `REQUIRED_NOT_WIRED` (`evaluator-worker`, `evaluator-api`,
  `evaluator-reader`, `obs-writer`, `obs-listener`, `obs-watchdog`, re-counted 2026-09-25). The
  provisioner reconciles all nineteen and provisions these six with `VALID UNTIL '-infinity'`
  (V-20, §4): present, unusable, and not a live credential for an unused principal.

### Known limitations — what this kit and this tree do NOT do yet

Each is a fact about the tree at this commit, not a plan. Several are go-live items
(`docs/missions/2026-09-01-security-hardening/GO-LIVE-CHECKLIST.md`).

- **Hosted asks are refused until the plan tiers name priced vendors (Task 16, not built).** Every
  ask carries a plan tier, and each tier is a FIXED roster of model names chosen for the local
  command-line tools. An ask is admitted only if every model of its tier is a model of a reachable
  configured target, so on this host an ask whose tier names a model no priced vendor target
  serves is refused with `ASK_PLAN_TIER_MODEL_UNAVAILABLE`. Until a per-deployment tier mapping
  exists, the hosted site cannot serve a debate unless its vendor targets' `model` values are
  exactly the roster's names.
- **A hosted register carries development source refs on its code-owned rows.** `pnpm
  register:publish-hosted` (§11; removed, see the notice at the top) reused the development seeder's row builder byte for byte, because
  the runner's start-up reader (`readDevelopmentRunnerPolicy`) refuses runner and algorithm rows
  whose source ref is not one of its `DEVELOPMENT_*` constants. No hosted-mode check is relaxed by
  it — it is provenance only, and the command's plan says so (`provenance=development-source-refs
  (known limitation)`). Renaming it means changing that reader, which needs its own ruling.
- **Support-chat spend is outside the daily money ceiling.** It is bounded by its own daily call
  cap and per-visitor share (go-live checklist line 2).
- **One API instance only** (§1, go-live checklist line 4).
- **The observation agent does not run on this host** (§12).
- **`support:status` still asks for a support-data credential file**, though after migration 0129
  it reads no support conversation or model-call data (§13).
- **No units for the scheduler's three jobs** (replay self-test, liveness sweep, settlement
  watch), although their principals are provisioned live.
- **Not claimed by this kit:** a test that the schema mirror cannot drift from the database
  (V-17), a tamper check on already-applied migration files (B28), a native vendor adapter for a
  vendor whose own API format is the supported one (Task 13) — only OpenAI-compatible vendors can
  be added today.
- **Caddy's loopback check site `127.0.0.1:3090` is an ordinary port.** A process that bound it
  before Caddy starts would block Caddy's start and could answer root's switch checks. Root's switch
  then fails or reverts; it never routes visitors there.
- **The daemons that hold `CAP_NET_BIND_SERVICE` by design** (Caddy, and on a stock Ubuntu
  `systemd-resolved`, `systemd-networkd` and `chronyd`), and root itself, could bind a slot port
  (§1, NV-55) if one of them were compromised.

---

## 11. Providers and vendors (V-9, ruled 2026-09-22)

There are **two supported deployments**, and the engine must work in both. The choice is
configuration, never an inference from `NODE_ENV`:

| | **hosted** | **local** |
|---|---|---|
| What it is | this commercial site | anyone running the repository on their own computer, the owners before launch included |
| Model access | paid vendor APIs, one credential per vendor | the command-line relays, loopback model servers and, optionally, the user's own API keys |
| Set by | `DEBATEAI_DEPLOYMENT_MODE=hosted` in `runner.env` and `api.env` | the setting absent outside production, or `DEBATEAI_DEPLOYMENT_MODE=local` |

The relays are the LOCAL deployment — a supported product path, **not** development-only code.
What this host does is refuse them, which is a different statement. Local mode's own
instructions are `deploy/dev-auth/README.md`; they say plainly that local mode is meant for a
computer you do not share, and why (V-30(2)).

**The support chat is a provider like any other (V-30(1)).** It reads its own one-entry target,
`SUPPORT_MODEL_TARGET_JSON` in `api.env`, through the same mode decision and the same
credential-file contract as the debate targets: hosted refuses a relay target for support with
the same codes listed below, and the vendor's credential is named by `authorization_file`, never
inline. Its members are `provider_ref`, `base_url` (`https:`, path ending in `/v1`), `model` and
`authorization_file` — the API service's own copy of the key file, from step 2 of the procedure
below. The support model ref published in the support configuration row must equal the
`provider_ref` written here, or the chat has no model, every answer is DEGRADED, and the log
carries `SUPPORT_RELAY_NOT_COMPOSED:` and the ref that could not be composed.

**The support chat's model is Claude Haiku 5.5 (V, 2026-10-12)**, on Anthropic's own API. A
target whose `base_url` is on `api.anthropic.com` is spoken over Anthropic's native Messages
wire, the same one the debate path uses for Anthropic, never the OpenAI-compatible one: its
`base_url` must be exactly `https://api.anthropic.com/v1` (anything else on that host refuses
with `PROVIDER_ADAPTER_HOST_MISMATCH`), and its credential file holds the **bare API key** — no
`Bearer` in front — because the key travels as `x-api-key`. A file written with a scheme word
refuses at start-up with `PROVIDER_GATEWAY_CREDENTIAL_INVALID`, naming nothing of the value. In
step 2 below, type the key itself at the prompt. The `api.env` entry reads
`{"provider_ref":"vendor:anthropic","base_url":"https://api.anthropic.com/v1","model":"claude-haiku-5-5","authorization_file":"/etc/debateai/api/providers/anthropic.header"}`.
Anthropic reports tokens and no money; the next paragraph says what that means for its spend row.

**What the support chat cannot tell you yet.** Its spend row records the tokens a vendor
reports, but most vendors report no money at all, so the `cost_usd` column stays empty and the
deployment still needs sealed cost envelopes (V-28). A hosted deployment reads the `costEnvelopePolicy`
row in force at its own `REGISTER_VERSION` and refuses to start with
`COST_ENVELOPE_POLICY_UNRESOLVED` when that version sealed none, or with
`COST_ENVELOPE_POLICY_INVALID` when the row it sealed is malformed.
`COST_ENVELOPES_NOT_SEALED` is a check on the integrity of the build: it fires only when the
envelope row this build ships was removed, emptied or made invalid, and the shipped source
never reaches it at runtime. A reply that
carries no cost is logged once as `SUPPORT_MODEL_COST_UNREPORTED`, so an empty column is never
mistaken for a call that was free. The cost envelopes below bound DEBATE spend; the support chat's spend is NOT counted in them yet, so for the support chat its own daily call cap and per-visitor share are still the only ceilings (go-live checklist line 2).

**The support chat's prompt tripwires.** Every support hand-off is sent through the same safety
frame the debate steps use: the visitor's message travels inside a per-call boundary marker as
evidence, and the instruction half is the engine's. Two signals are recorded on the way, and both
are signals and never gates — nothing here refuses a call or changes an answer a visitor is
served. A line reading `SUPPORT_PROMPT_TRIPWIRE:PROMPT_MATERIAL_INSTRUCTION_LIKE` means a visitor
wrote something phrased as an order rather than as a question, which is common enough to be
uninteresting on its own. `SUPPORT_PROMPT_TRIPWIRE:PROMPT_CANARY_ECHOED` and
`SUPPORT_PROMPT_TRIPWIRE:PROMPT_FENCE_ECHOED` mean the model's answer repeated a marker it was
told never to repeat, which is worth a look at the case. No line carries the visitor's words, the
answer, or any part of either.

`DEBATEAI_DEPLOYMENT_MODE` is read by the strict environment loader of both services, so neither
can start without answering the question. A production unit that omits it refuses with
`DEPLOYMENT_MODE_UNRESOLVED`; a typo refuses with `DEPLOYMENT_MODE_INVALID`.

The paid-vendor probe spends at most `max_tokens: 512` per target per staleness window (a model that thinks before it answers spends its thinking out of that room; a model that does not answers in a token or two); the window is the `panelDiscoveryPolicy` register row's `probe_freshness_ms`, validated only as a positive integer. The development seed publishes `600000`. Hosted mode enforces no minimum, so the number an operator publishes is the whole control. The hosted publish command (`pnpm register:publish-hosted`, removed, see the notice at the top) published the code-owned `panelDiscoveryPolicy` row with `probe_freshness_ms` set to `600000`, and its file had no member to change it; a different window needed a code change.

### What the hosted mode refuses, in code

| Code | Meaning |
|---|---|
| `DEPLOYMENT_MODE_UNRESOLVED` | `NODE_ENV=production` with no `DEBATEAI_DEPLOYMENT_MODE`. |
| `DEPLOYMENT_MODE_INVALID` | a value that is not exactly `hosted` or `local`, leading or trailing space included. |
| `PROVIDER_BASE_URL_TLS_REQUIRED:` and the provider ref | a target whose `base_url` is not `https:`. |
| `PROVIDER_TARGET_LOOPBACK_REFUSED:` and the provider ref | a base URL that names this machine or any address no public vendor API can live at. One code covers them all for now: the whole `127.0.0.0/8`, `0.0.0.0/8` and `169.254.0.0/16` ranges, `::`, `::1` and `fe80::/10`; the private ranges `10.0.0.0/8`, `172.16.0.0/12` and `192.168.0.0/16`, the CGNAT range `100.64.0.0/10` and the IPv6 unique-local range `fc00::/7`; the IPv4-mapped form of any of those; **this host's own interface addresses**, read at start-up; and the names `localhost`, `localhost.localdomain`, `ip6-localhost`, `ip6-loopback` or anything under `.localhost`. A hostname that RESOLVES to one of these is still admitted — no name resolution is done — so a vendor's hostname being a genuine public endpoint remains the operator's responsibility. |
| `PROVIDER_INLINE_CREDENTIAL_REFUSED:` and the provider ref | a credential written into `PROVIDER_DISCOVERY_TARGETS_JSON` instead of a file. |
| `PROVIDER_COMPANY_NOT_REVIEWED:` and the provider ref | a debate target, never the support chat's address, whose host belongs to no AI company this code knows. Correct or remove that address; a new company needs its Provider Register entry, its place in the code's host table and in the list of companies that may be asked first. |
| `PROVIDER_AUTHORIZATION_FILE_ABSENT:` and the provider ref | nothing is provisioned at that `authorization_file` path. Provision the file; do not go looking at the one that is there, because there is not one. The reader's own code for this, if you meet it in the source, is `PROVIDER_CREDENTIAL_FILE_ABSENT`. |
| `PROVIDER_AUTHORIZATION_FILE_UNUSABLE:` the provider ref, then the reason | the credential file is there but cannot be used: it failed custody (`SECRET_CUSTODY_INVALID`), the custody group could not be resolved (`CUSTODY_GROUP_UNRESOLVED`), or its contents are not one printable header line (`PROVIDER_CREDENTIAL_FILE_INVALID`). Neither the path nor a byte of the credential appears in the message. |
| `COST_ENVELOPE_POLICY_UNRESOLVED` | the register version in force (`REGISTER_VERSION`) carries no `costEnvelopePolicy` row — the one an operator actually meets, by pinning a version published before the envelopes existed. Both services refuse. |
| `COST_ENVELOPE_POLICY_INVALID` | that row exists but is malformed. |
| `STORY_DAILY_CEILING_INSUFFICIENT` | the daily ceiling cannot hold one full debate plus its verdict story: the per-debate ceiling with the answer's overrun, plus the story's own cap with the story's overrun (0.36 USD with the values below). The `costEnvelopePolicy` row alone cannot see the story's row, so this is checked over both, here and when the register is published. Raise `daily_ceiling_micros` in a new register version. Both services refuse. |
| `COST_ENVELOPES_NOT_SEALED` | a check on the integrity of the build: the envelope row this build ships was removed, emptied or made invalid. With the shipped source it is unreachable at runtime. The refusal a hosted operator meets is `COST_ENVELOPE_POLICY_UNRESOLVED` or `COST_ENVELOPE_POLICY_INVALID`, the two rows above. |
| `SUPPORT_ADMISSION_SCOPES_NOT_SEALED` | the API only: the `admissionPolicy` row in force lacks any of the support chat's three budgets (`support_reads`, `support_sessions`, `support_model_calls`). Local mode runs without them; hosted does not. |
| `PROVIDER_TARGET_PRICE_REQUIRED:` and the provider ref | a debate target declares no price. Both `input_price_micros_per_million` and `output_price_micros_per_million` are required in hosted mode. |
| `PROVIDER_TARGET_PRICE_ZERO:` and the provider ref | a declared price of zero, which would bound nothing. The floor is 1. |
| `PROVIDER_DISCOVERY_TARGET_PRICE_INVALID` | a price that is not an integer from 0 through `Number.MAX_SAFE_INTEGER`, or only one of the two price members. |
| `PROVIDER_DISCOVERY_TARGET_THINKING_INVALID` | only one of `thinking_parameter` and `thinking_levels` is written, the parameter is not one of the two names below, or the level list is empty, longer than 16, repeats a name, or holds a name that is not one short lower-case word. |
| `PROVIDER_DISCOVERY_TARGET_CONTEXT_WINDOW_INVALID` | a `context_window_tokens` that is not a whole number of at least 1 (and at most 2 147 483 647). |
| `RUNNER_PRIMARY_PROVIDER_REF_DRIFT` | `PROVIDER_REF` does not name the FIRST entry of `PROVIDER_DISCOVERY_TARGETS_JSON`. |
| `SUPPORT_MODEL_CREDENTIAL_ABSENT` | the support chat's target names a vendor API and declares no credential at all — no `authorization_file`. Every row above but `PROVIDER_COMPANY_NOT_REVIEWED:` applies to `SUPPORT_MODEL_TARGET_JSON` as well; these last two are the support chat's own. A support address of a company the Provider Register does not list stops no start: the support chat's own address is off, nothing is sent to it, and one log line says `COMPANY_NOT_ON_REGISTER` with the host. |
| `SUPPORT_MODEL_PATH_NOT_RATIFIED` | `SUPPORT_MODEL_TARGET_JSON` is neither of the two lawful shapes: a vendor API (`https:`, path ending in `/v1`) or, in LOCAL mode only, the ratified loopback relay. A target that IS an API target but is malformed refuses with the matching `PROVIDER_DISCOVERY_*` code instead, so this one means "this is not a target". |

`PROVIDER_DISCOVERY_TARGET_PRICE_INVALID` is raised while the targets are parsed, before `PROVIDER_TARGET_PRICE_REQUIRED` or `PROVIDER_TARGET_PRICE_ZERO` can be: a target whose price is malformed never reaches the other two.

The API has one more start-up refusal, for the test server's setup only and never on this host: `PREVIEW_PROVIDER_ORIGIN_INVALID`. It means `PREVIEW_PROVIDER_TEST_CONFIG_JSON` is set and `PUBLIC_APP_URL` is neither `https://v3-preview.dezbatere.ro` nor, in hosted mode, `https://dezbatere.ro`. The test server's launcher refuses the same case first, with its own named code (`PREVIEW_ORIGIN_NOT_LISTED` or `PREVIEW_MAIN_ORIGIN_NOT_HOSTED`), so this code shows only when the API is started without the launcher (`deploy/preview-auth-dev/v1/MAIN-SITE.md` part 10).

### The credential-file contract

The file holds the `authorization` header **value** verbatim — the scheme word, a space and the
vendor's token — with at most one trailing newline, and nothing else. It is read under the same
custody contract as every key file (§3): `0600` owned by the service user, one hard link, no
symlink, inside a `0700` directory owned by the same user, and at most 4 KiB. The bytes are zeroed
once the header is built, and the path never reaches a gateway, a log line or an error.

A credential never travels any other way: not in `runner.env`, not on a command line, not in a
process listing.

**Two services read it, so there are two files**, exactly as the KEK has two copies (§3): the
runner calls the vendor, and the API probes it at ask time. Each service gets its own `0600` copy
in its own `0700` tree — one inode per principal, so neither service can replace the other's — and
each `EnvironmentFile` names its own path in `authorization_file`. That is the trade this kit
already made for the KEK, and it carries the same trap: **rotating a vendor key means replacing
both files.** Replace both, then restart both units.

### Adding a vendor — the procedure

Adding an OpenAI-compatible vendor needs **no code**. It is four steps, and the first one is not
optional.

**1. Vet the vendor (V-9(4)).** Read the vendor's API data-use and retention terms and record the
date you read each. Confirm the vendor is named in the published privacy notice. A vendor without
that record cannot be published: the register builder refuses with `PROVIDER_VENDOR_NOT_VETTED`
and the provider ref. Data-processing agreements are V's to arrange, and V names the vendor.

**2. Write the two credential files.** Run these as root on the host. The block asks for the
vendor's short name — lower-case letters, digits and dashes, used as the file name — and then for
the header value, which is typed at a prompt so it never appears on a command line or in shell
history. A file that already exists is never replaced: rotating a vendor key is removing both
files first, on purpose.

```sh
install -d -m 0700 -o debateai-runner -g debateai-runner /etc/debateai/runner/providers
install -d -m 0700 -o debateai-api -g debateai-api /etc/debateai/api/providers
read -rp 'Vendor short name: ' VENDOR && printf '%s' "$VENDOR" | grep -Eqx '[a-z0-9][a-z0-9-]*' && test ! -e "/etc/debateai/runner/providers/$VENDOR.header" && test ! -e "/etc/debateai/api/providers/$VENDOR.header" && (umask 0177 && systemd-ask-password "$VENDOR authorization header value" > "/etc/debateai/runner/providers/$VENDOR.header") && install -m 0600 -o debateai-api -g debateai-api "/etc/debateai/runner/providers/$VENDOR.header" "/etc/debateai/api/providers/$VENDOR.header" && chown debateai-runner:debateai-runner "/etc/debateai/runner/providers/$VENDOR.header"
```

The `umask` runs in a subshell so pasting this block leaves your own shell session's mask
untouched.

Check both trees — the `find` printing nothing is the pass:

```sh
stat -c '%a %U %G %n' /etc/debateai/runner/providers/* /etc/debateai/api/providers/*
find /etc/debateai/runner/providers -type f ! -perm 0600 -print
find /etc/debateai/runner/providers ! -user debateai-runner -print
find /etc/debateai/api/providers -type f ! -perm 0600 -print
find /etc/debateai/api/providers ! -user debateai-api -print
```

**3. Add the target entry.** `PROVIDER_DISCOVERY_TARGETS_JSON` in `runner.env` and `api.env` is a
JSON array; add one object to it. Its members:

| Member | Value |
|---|---|
| `provider_ref` | the vendor's ref, identical in both files and in the register row |
| `base_url` | the vendor's OpenAI-compatible endpoint, `https:`, path ending in `/v1`, no query and no fragment. **It must be a real public name.** The start-up check reads the literal address written here and does no name resolution, so a hostname that resolves to this machine is NOT detected — it is admitted. Checking that the vendor's hostname is a genuine public endpoint is the operator's responsibility until a resolved-address check exists. |
| `model` | the model id to call |
| `authorization_file` | the absolute path from step 2 — **that service's own copy**: the runner's path in `runner.env`, the API's in `api.env` |
| `input_price_micros_per_million` | an integer from 1 through `Number.MAX_SAFE_INTEGER`, in micro-USD per million input tokens. Declaring either price member without the other refuses with `PROVIDER_DISCOVERY_TARGET_PRICE_INVALID`. |
| `output_price_micros_per_million` | an integer from 1 through `Number.MAX_SAFE_INTEGER`, in micro-USD per million output tokens. Declaring either price member without the other refuses with `PROVIDER_DISCOVERY_TARGET_PRICE_INVALID`. |
| `thinking_parameter` | optional, and only with `thinking_levels`: how this vendor's API takes a "thinking level" (how long the model may reason before it answers). `reasoning_effort` for a vendor API; `x_thinking_level` is the local command-line relays' own and has no place on this host. Leave both out and the target runs at its default level only — a model the scorecard wants at a named level is then never seated on it |
| `thinking_levels` | the level names this vendor accepts, in its own words (for example `["low","medium","high"]`): 1 to 16 short lower-case words, no repeats. A call is refused before it is sent if it asks for a level not listed here, never quietly run at another |
| `context_window_tokens` | optional: the most tokens this model can take in one call, prompt and answer together, from the vendor's documentation. A prompt that would not fit is refused before it is sent, and the model picker never seats this vendor for a job whose typical call would not fit. Leave it out if the vendor publishes no limit |

For a vendor whose short name was `acme`, the `runner.env` entry reads `{"provider_ref":"vendor:acme","base_url":"https://api.acme.example/v1","model":"acme-large","authorization_file":"/etc/debateai/runner/providers/acme.header","input_price_micros_per_million":3000000,"output_price_micros_per_million":15000000}`,
and in `api.env` it reads `{"provider_ref":"vendor:acme","base_url":"https://api.acme.example/v1","model":"acme-large","authorization_file":"/etc/debateai/api/providers/acme.header","input_price_micros_per_million":3000000,"output_price_micros_per_million":15000000}`. The prices are the
vendor's published list prices on the day you add it; when the vendor changes them, change both
files and restart both units, or the envelopes count at the old price.
An `authorization_header` member alongside `authorization_file` refuses with
`PROVIDER_DISCOVERY_AUTHORIZATION_CONFLICT` rather than guessing which one is live.

**4. Publish the register row at a new version.** The configured-providers row
(`configuredProviderSet`) is **superseded, never edited**: publish a new register version carrying
the row with one more entry — `providerRef`, `adapterKind` (`openai-compatible-http` for any
OpenAI-compatible vendor), `maker`, and the `vetting` record from step 1. The shape is built and
enforced by `buildConfiguredProviderSetDeploymentRow` in
`packages/register/src/configured-provider-set.ts`, which `publishGeneral` now applies itself: that
call takes the deployment (`"hosted"` or `"local"`) and a hosted publication carrying an unvetted
vendor is refused there rather than at boot.

Publishing it is §11 "Publishing the settings register on this host": add the vendor to
`/etc/debateai/register/hosted-register.json` and run `pnpm register:publish-hosted` (removed, see the notice at the top) inside a
migrator window. The new version then reaches the services as a new release whose overlays name it
(§5 "A new register version is a new release"). Every `provider_ref` in step 3 must appear in this
row and in the same order, or both services refuse at boot with
`PROVIDER_DISCOVERY_TARGET_SET_MISMATCH`.

Restart `debateai-api@$label` and, with `unfinished` at 0, `debateai-runner@$label` after steps 3 and 4. A vendor whose endpoint does not
answer the health probe is reported ABSENT and simply does not join a panel; it does not stop the
service.

### Web search (Perplexity) on a hosted server

The owner asked for the Perplexity setup to be ready on every hosted server, not only on the test site (owner answer
Q21, 2026-10-30; plan `2026-10-30-perplexity-and-dig-map`, task W1-1). Web search is one vendor beside the AI vendors,
but it is not a model and never a debate target: it never joins a panel and has no thinking level.

- **What it is.** Perplexity's Search API: `POST https://api.perplexity.ai/search`, fast search only
  (`search_type` `"fast"`), at **$0.001 per search**, the page text included. Perplexity reports no usage and no cost,
  so the app counts that fixed price for every search it makes. The request and answer rules, the bounds and the price
  are the reviewed ones in `tests/unit/fixtures/preview-search-rows.json`, the same file the test site's spending gate
  (`deploy/preview-gate/v3/README-perplexity.md`) and the app's search adapter both follow.
- **This host has no spending gate**, so there is no Perplexity pot here: the app's own cost limits (the cost
  envelopes below and each person's windows) bound what searches spend, as they bound the AI calls. Set the vendor's own
  monthly spend limit in the Perplexity console as an outside fuse.
- **Vetting.** Perplexity is already named in the published privacy notice and terms (step 1 still applies: record the
  date you read its API data-use and retention terms).
- **The key.** Step 2 above, with the short name `perplexity`: both credential files (the runner's and the API's) hold
  the `authorization` header value, that is the scheme word `Bearer`, a space and the key (it starts with `pplx-`).
  Rotating it means replacing both files, as for every vendor.
- **Switching it on and off.** Web search is turned on or off by the app's settings switch (owner answer Q16), never by
  editing a file here. The member that names the search target in `runner.env` and `api.env` arrives with the app's
  search adapter (plan task W2-1); until a release carries it, this host makes no search.

### The cost envelopes (V-28) — and the temporary values for the first paid run

Every limit here is in money, enforced in code, in the hosted deployment only. Local mode spends no money and has none of them.

- **The site's limits.** **Per run** is what one debate may spend across every vendor it touches. **Per day** is what every debate and every verdict story may spend together in a UTC day.
- **Each person's limits,** once billing is switched on. A monthly allowance comes with a daily and a weekly slice; see "Each person's windows" below.

Every charged call is one row in `ledger.model_spend`, and every limit is a sum over those rows. The operator record is `docs/missions/2026-09-01-security-hardening/COST-ENVELOPES-2026-09-22.md`.

A call that was sent but never answered (it ran out of time, the connection dropped, or its reply could not be stored) is a row too: `RUN_UNANSWERED` or `STORY_UNANSWERED`, at what the vendor reported if a reply arrived, else at the call's largest possible cost. It counts toward its debate's (or story's) limit and the site's day, never toward a person's limits or a withdrawal. A vendor that accepts calls and then hangs can therefore use up the day quickly. A timed-out answer-writing call spends the answer's share as well, so its retry can be refused for money, and the answer then goes to a cheaper model of the debate or is not written. Check the day's split with `sudo -u postgres psql -d debateai -c "SELECT spend_source, count(*), sum(charge_micros) FROM ledger.model_spend WHERE charged_on = current_date GROUP BY 1"`.

**The values in force are temporary and deliberately low**, for the owner's first paid run:

| Row member | Value | Meaning |
|---|---|---|
| `per_run_ceiling_micros` | `440000` | made up: 0.44 USD per debate |
| `daily_ceiling_micros` | `5500000` | made up: 5.50 USD per UTC day |
| `serve_reserve_basis_points` | `3300` | made up: 33% of each debate's money is kept for writing the answer |
| `serve_overrun_basis_points` | `2200` | made up: writing the answer may go 22% over the per-debate ceiling |
| `admission_close_basis_points` | `9500` | from 95% of a limit, the ask page says the limit is close |
| `finish_up_to_basis_points` | `11500` | a debate already running may take the site's day up to 115% so it can finish |
| `waiting_line_per_person` | `1` | one question per person may wait for the reset |

Basis points are hundredths of a percent, so `10000` is the whole limit.

#### Money kept for the answer (engine money rule)

The reserve and the overrun keep money for writing the answer (spec 2026-09-26 §14.4.1).

- **The split.** With the values above, the calls made while a debate is argued may spend up to 67% of the per-debate ceiling. The calls that write the answer may take the same debate's total up to 122% of it. Both count the same running total, so the reserve is simply the part the arguing may not touch.
- **The day must hold one debate at its maximum**, or the row is refused (`COST_ENVELOPE_POLICY_INVALID`).
- **The verdict story** has a code-owned cap that the publication seals for you (`storyCostEnvelopePolicy`). The day must hold one debate AND its story, or publishing and both services refuse (`STORY_DAILY_CEILING_INSUFFICIENT`).
- **Every answered debate charge records its part** (`spend_phase` in `ledger.model_spend`: `BODY` while arguing, `SERVE` while writing the answer); an unanswered one (`RUN_UNANSWERED`) records none.
- **A version without the two members means 0:** no money is kept back and the margin is off (go-live checklist line 12). The file format stays `debateai.hosted-register.v1`.

#### The band, holds and the waiting line (budget rule, spec 2026-09-28)

The last three rows switch on the budget rule of `docs/superpowers/specs/2026-09-28-budget-never-stops-a-debate-design.md`: a debate is almost never stopped for money. A limit bends from −5% to +15%.

- **Used** means what has been spent **plus a hold** for every debate still running.
  - The hold is the debate's estimate, written once when the debate starts.
  - It counts only its unspent part, and stops counting when the debate has no job left.
  - Holds replace the old 30-minute reservation. A debate that dies at birth has no job left, so its hold stops counting at once; one whose first job never reached a runner is handed to the job system again within minutes (below). Neither wedges the day shut.
- **The estimate** is the 75th percentile of the last 20 hosted debates with the same settings that settled in the last 30 days, at today's prices, capped at one debate's maximum.
  - With fewer than 20 such debates, it is that maximum: the careful side.
  - It is never sent to a browser.
- **Asking:**
  - Under 95%, when the question fits, the debate starts.
  - From 95%, or when the question would cross 100%, the debate still starts, and the ask page says the limit is close.
  - From 100%, the question is accepted (`202`, `WAITING`) and **waits in line**. The API's 60-second waker starts it by itself at the reset, oldest first and one per person.
  - A second waiting question from the same person is refused `422 ASK_ALREADY_WAITING`, and the page names the time the first will start.
  - One person runs at most 5 debates at once (of the site's 16 places), so a carry-on to the report can dig five paths together; a wider one starts its further digs as the first ones end (the log line `api.carry_on.waiting_for_place` says it is waiting). A further question is accepted (`202`, `WAITING`) and starts by itself when one of theirs ends. It does not hold anyone else back, except for a moment at each minute until the waker records it again. With `waiting_line_per_person` of 2 or more, that moment can last up to a minute after the waker starts one of the person's questions: the person's other waiting questions are looked at again on the next tick.
- **While a debate runs** it is measured against real spend only, up to the **finish edge** of the site's day (`finish_up_to_basis_points`) and of a person's window.
  - An arguing call that would cross it is retried on the debate's cheaper models first.
  - Only when none fits does the arguing stop, and the answer is still written.
  - The opening position and the answer are exempt.
  - Every swap is one row in `core.run_cost_substitution`. The owner sees it; the person never does.
- **Log lines** (content-free): `api.ask.waiting` (with the wait's `scope`, or its `cause` — `SWITCHING`, `SITE_BUSY` or `PERSON_BUSY` — when that hold alone made the question wait), `api.wait.started`, `api.wait.tick` (with counts) and `runner.body.cheaper_model`.
  - After an upload a question or a dig that waited under the older release starts in the current one **on the same run**: `api.wait.handed_over` with its `runId`, then the usual `api.wait.started`. Nothing about it is made again: its place, its links, its email tick and the small charges made before it started stay as they are. This is the line to look for after an upload.
  - A question that cannot go on as it was admitted (too few of its AIs are still offered, its asker has no account, or a scorecard now picks the AIs) is instead re-admitted as a new debate: `api.wait.readmitted` (with `runId` and the new debate's `newRunId`). A dig never is, since a new run would be no dig: it is closed, `RUN_SETUP_FAILED:CHOICE_UNAVAILABLE`. A dig is also closed when the public debate it was pressed on went while it waited: `RUN_SETUP_FAILED:PUBLIC_DIG_UNDER_REVIEW`, `RUN_SETUP_FAILED:PUBLIC_DIG_NOT_PUBLIC` or `RUN_SETUP_FAILED:PUBLIC_DIG_PARENT_GONE` ([below](#what-the-asker-sees-when-a-debate-fails)). None of these is charged. `api.wait.tick` counts them under `failed`.
  - The lines about a start that is not possible yet, for either way: `api.wait.readmission_not_now` (with `runId` and the refusal `code`) means the current release would not start it now (a model unreachable, the day's limit, the preview gate; for a run that starts on the same run, only settings or lines this release cannot read): it keeps its place and the next tick asks again. Its `code` `READMISSION_PURPOSE_LINES_UNREADABLE` means the lines the person gave with the question could not be read just then (the database or the key store did not answer); while it waits, new questions wait behind it, so if it comes back every minute for the same `runId`, look at the database and the key store. Lines that are damaged for good are never waited for. `api.wait.readmission_ask_again` (with `runId` and the `code` `READMISSION_END_GAME_NOT_KEPT`) means the person had asked for a thing to be written, and the debate could not have written it in this release (their lines are damaged or were never stored, or the step before Start is off for them now): the question leaves the line, recorded failed (`RUN_SETUP_FAILED:CHOICE_UNAVAILABLE`), nothing is charged, and its page asks the person to ask again. `api.wait.readmission_skipped` (with `runId` and `code`) means another re-admission of it is pending or done, it no longer waits, its owner's account is closed, or it was superseded meanwhile: not this tick's to start. `api.wait.readmission_orphan` (with `runId` and `newRunId`) means an earlier re-admission of it was written but never started (the API stopped in between): that copy is recorded failed (`RUN_SETUP_FAILED:READMISSION`), so the question can be re-admitted again. Their failure lines, `api.wait.readmission_failed`, `api.wait.readmission_release_failed` and `api.wait.readmission_orphans_unread`, are in the API's signal table below ("What the runner's log says").
- **A started debate whose first job never reached a runner** (the API stopped between starting it and handing the job over, or the hand-over failed) would keep its hold counting on every later day and window. So each minute the waker also hands every such job that has waited five minutes to the job system again: `api.wait.redispatched` with its `runId`, and `redispatched` in `api.wait.tick`. A runner claims a job once, so a debate handed over twice still runs once.

**All three members absent means today's behaviour, exactly.** A version without them keeps the `429 DAILY_COST_ENVELOPE_REACHED` with `Retry-After` at the next UTC midnight, keeps the 30-minute reservation, and has no waiting line and no running wall.

The three are all or none (`COST_ENVELOPE_POLICY_INVALID` otherwise). Their ranges:
- `admission_close_basis_points` from 5000 to 10000;
- `finish_up_to_basis_points` from 10000 to 20000;
- `waiting_line_per_person` from 1 to 10.

**Publishing them** (go-live checklist line 13):
1. Add them to `costEnvelopePolicy` in `/etc/debateai/register/hosted-register.json`. The kit's example carries `9500`, `11500` and `1`. In the same file, add the top-level `askRoomReads` member too, so the one new version seals the band and the room read's budget together. `askRoomReads` is your budget for the room read (`GET /v1/asks/room`, the "is there room for my question" check), and it is required whenever the band is there. The kit's example carries an EXAMPLE budget: `"key": "owner"`, `"limit": 60`, `"window_ms": 60000`, `"capacity": 65536`; set your own. See "The room read's budget" in `deploy/vps/register/README.md`.
2. Run the dry run. It prints `cost_envelope_band admission_close_basis_points=… finish_up_to_basis_points=… waiting_line_per_person=…`, and `cost_envelope_band absent` while they are missing. It also prints `ask_room_reads key=owner limit=… window_ms=… capacity=…`. While the band is there and the budget is missing, it refuses with `ASK_ROOM_ADMISSION_UNSEALED`.
3. Publish.
4. Pin it: a new release with this version (§5 "A new register version is a new release").
5. Start and switch to it (§5 "Side-by-side upgrades", steps 9 to 12).

Publish them only on a build that runs the whole rule. The waiting line, holds, the waker, the running wall and the boot check ship together.

**Removing them again.** A version without the three members builds no room and therefore no waker, so a question already waiting could never start. The API therefore refuses to boot on such a version while `core.run_waiting_v` lists any run: its `ask-room` boot step stops with `WAITING_LINE_REQUIRES_BAND`, and a waiting debate's page read is refused by the same name instead of promising a start time. So publish such a version only when `sudo -u postgres psql -d debateai -Atc 'SELECT count(*) FROM core.run_waiting_v'` prints `0`. If it does not, wait for the reset that starts the line, check again, then publish. Billing switched on forbids the removal anyway (`BILLING_REQUIRES_ENVELOPE_MEMBERS`).

**The boot check.** Both hosted services refuse to start with `RUN_CEILING_BELOW_ONE_CALL` when the arguing ceiling is below the projected cost of the opening position's call. The arguing ceiling is per run × (10000 − reserve) / 10000. The projected cost uses:
- a question of the maximum size, made of the character that grows most on the way;
- the judge's output token ceiling (the runner policy's `JUDGE` bound);
- the cheapest price among each plan's models; every plan's cheapest must fit (a plan takes part only when every model on its roster is configured).

While a model scorecard is sealed into the register version both services run, every configured model counts for every plan (the model picker may choose any of them), so the check prices the cheapest configured model; without one, each plan is priced on its own models. A misconfigured site then refuses to start instead of failing a person's debate. Raise `per_run_ceiling_micros`, or lower `serve_reserve_basis_points`.

The publish command asks the same question before anything is sealed, a dry run included: it prices the opening call on the file's `providerTargets` (which must equal `PROVIDER_DISCOVERY_TARGETS_JSON`) and on the judge bound it is about to seal, and refuses with the same `RUN_CEILING_BELOW_ONE_CALL`. With `--scorecard`, every configured model counts for every plan, as both services count them while that scorecard is in force; without it, each plan is priced on its own models. Both units still ask at start-up, because the environment can differ from the file.

#### One person's share of the day (billing off)

While billing is off, nobody has windows of their own, so one signed-in account could otherwise fill the site's whole day. The optional member `owner_day_share_basis_points` of `costEnvelopePolicy` caps each account at a share of `daily_ceiling_micros` (from `1` to `10000`; absent means `5000`, half the day). It counts the account's debate and story spend charged that UTC day plus the holds of its debates still running. It applies only while billing is off; with billing on, each person's windows below decide instead. Beyond the share, a new question of that account is accepted (`202`, `WAITING`, `waiting_scope` `PERSON_DAY`) and waits for that account alone: until UTC midnight when its spend fills the share, or until one of its running debates ends when their holds do. Nobody else's question waits for it. Size it at several times the most one debate may spend (0.36 USD, `360000`, with the example's values and the story's cap), and at least twice that. A share below one debate's maximum leaves each account one debate a day: the first question starts (a close limit still starts), its spend then fills the share, and every later question waits until UTC midnight. `10000` is the behaviour before this member. Publish it only once no release older than this one is serving: an older release's parser refuses an unknown member (`COST_ENVELOPE_POLICY_INVALID`).

#### Each person's windows (billing)

**Do not switch `billingPolicy` on before Part 2 (plans and payments) is deployed.** Nothing in this release stops you, but with billing on now:
- every signed-in person becomes Free: the plan's monthly credit, the sealed fixed settings and the Free plan's two models;
- there is no way to subscribe, because checkout is Part 2;
- the "See plans" link under the full-limit sentences (Free's ends "or choose a plan to continue now") goes to `/pricing`, a page that does not exist yet.

Until then, keep `enabled: false`, as the kit's example and the engine's own row have it.

With billing on (hosted, and a published `billingPolicy` saying `enabled: true`), each person also has three windows:
- the **month**, from the day they subscribed (Free: the day they signed up);
- the **week**, in 7-day blocks from the month start;
- the **day**, in 24-hour blocks from the month start.

All are in UTC, and each person sees them in their own time zone.

- **The limits** come from the `billingPlans` row: the plan's monthly credit, and for paid plans a day and a week share of it. Free has its month only.
- **A running debate may finish past a person window's limit.** On a version that sealed billingPlans v3 that is a share past any person window (`finish_bp`). Since billingPlans v4 (owner 2026-10-30) it is a fixed amount past every day, week and month limit on every plan, Free included (`finish_bp` `10000`, `finish_overflow_micros`). Every overflow is spend inside the month too, so the month's own edge holds them all; once the month is full, every new question waits for the new month. The extra is on the site; it is not taken from the next month.
- **The server decides the ask:**
  - the plan's tier;
  - for Free, the sealed fixed gauges;
  - until the model scorecard merges, a paid ask that does not fit the person's room and starts now runs on the Free roster (owner record, reason `PERSON`). One that must wait keeps its plan's models and settings, and starts on them after the reset.
  - A request with no signed-in account is refused `401 ASK_SIGN_IN_REQUIRED`.
  - A running debate that reaches a person's finish edge stops arguing with `PERSON_ALLOWANCE_REACHED` and still writes its answer.
- **Billing needs the budget rule.** A version whose `billingPolicy` says `enabled: true` is refused at publish and at boot:
  - `BILLING_REQUIRES_ENVELOPE_MEMBERS` when `costEnvelopePolicy` lacks the three members above;
  - `BILLING_PLANS_UNRESOLVED` when it seals no `billingPlans`.
- **The publish command warns** `warning=BILLING_PLAN_WINDOW_BELOW_RUN_CEILING:<plan>` when a plan's smallest window (its day cap, or Free's whole month) is below the per-run ceiling.
  - It does not refuse: admission uses the estimate, so a small window still fits a small debate.
  - Publish realistic per-run and daily ceilings before switching billing on.
- **The site's daily ceiling protects the company, not the person.** At launch it must be at least the expected daily spend of all subscribers: subscribers × each plan's day cap × 0.3, or better, the measured figure.

#### The provisional values

The `costEnvelopePolicy` row says so about itself: it carries `provisional: true` and a `provisional_reason` naming V-28. The values are meant to stop things. A normal debate costs dollars, so the first paid run is expected to hit the per-run ceiling partway, and that stop is the measurement.

The real values are sealed afterwards as a **new version** of the row with `provisional: false`:
- per run, about three times the measured cost of one normal debate;
- per day, what the owner is comfortable losing on a bad day.

The provisional row is never edited: it stays as the record of what the first paid run ran under (go-live checklist line 1).

While a debate runs, the refusals are:
- `RUN_COST_ENVELOPE_MONEY_REACHED`: one debate's own ceiling;
- `DAILY_COST_ENVELOPE_REACHED` and `PERSON_ALLOWANCE_REACHED`: the shared walls. With the budget members published they only stop the arguing, never a debate.
- `PROVIDER_USAGE_UNREPORTED`: a vendor answered without usage figures, so its cost cannot be counted.

Set a monthly spending cap on each vendor's own dashboard as well (go-live checklist line 8): the envelopes are the application's ceiling, and the dashboard cap is the vendor's.

#### One answer's record: what money and size did to it

Every answer gets one owner-side record (`serve.serve_disclosure`, engine money rule §14.4.5 of
`docs/superpowers/specs/2026-09-26-verdict-story-design.md`): which models were planned for writing
and checking the answer and which actually did, whether a lower-cost model stood in because the
planned one could not be paid, what cut the arguing or the answer-writing short, how far the
debate's digest was shortened for the answer-writer, and — when no answer could be written at all —
the **floor**: the label the engine derived and the leading position the page shows as the best
answer. The answer's owner reads it through `GET /v1/answers/{id}/disclosure`; you read it with

```sh
# Paste the answer's id, or the run's id, at the prompt.
read -r DEBATE_ID && systemd-run --pipe --wait --collect --uid=debateai-runner --gid=debateai-runner --property=EnvironmentFile=/etc/debateai/runner.env --working-directory=/opt/debateai/dialectical-engine /usr/bin/pnpm ops:serve-disclosure "$DEBATE_ID"
```

`sudo -u` does not read the unit's `EnvironmentFile`; `systemd-run` does, so the command connects
as the runner's own database principal (`runner.env` `DATABASE_URL`) without the credential ever
reaching a command line. It only reads — its one connection is opened read-only, and on this host it
refuses any principal but `debateai_prod_runner_runtime` — the record, the label receipt the floor
was derived from, and the maker and model names of the calls the run recorded. It prints the answer's latest version that has a record (a review catch-up version
has none of its own), one fact per line — ids, codes, counts and model names, never debate text, a
price, an address or a credential:

| Line | Meaning |
|---|---|
| `answer: written by a model and checked` | a model wrote the answer and a checker read it |
| `answer: not written by a model; the floor stands in for it` + `floor: <label>, on the leading position <id>` + `floor reason: <code>` | no answer could be written; the sealed answer stays components-only and the page shows the floor (the reason is the sealed cause: `ENVELOPE_EXHAUSTED`, `DIGEST_CANNOT_EXIST`, `TRANSPORT_DEATH` or `NO_ARTIFACT`) |
| `floor label basis: incomplete (…)` / `complete` | the floor's label was derived without a margin or a disagreement measure (one position, or one voice), which the page notes in plain words |
| `answer writer planned:` / `used:`, `answer checker planned:` / `used:` | maker · model (provider ref); `none` when no checked round was served |
| `a lower-cost model was used: yes, for money` | the planned model could not be paid, and a cheaper one of the run's own models stood in (the only substitution the engine makes) |
| `one model both wrote and checked the answer: yes` | the two-model check was lost to the substitution |
| `arguing cut short by:` / `answer-writing cut short by:` | `money`, `the attempt ceiling`, `a vendor that reported no usage`, `the daily ceiling`, `a dead model connection`, `a draft with nothing to serve`, or `nothing` |
| `digest the answer-writer read: rung N, …` + `points left out of that digest: N` | how far the debate was shortened to fit the answer-writer's input; only the last rung (the spine) leaves points out |

A refusal is one code on stderr: `SERVE_DISCLOSURE_USAGE` (not exactly one id), `SERVE_DISCLOSURE_NOT_FOUND`
(no record for that id: a failed run has none), `SERVE_DISCLOSURE_ENVIRONMENT_INVALID` (no
`DATABASE_URL`: the `EnvironmentFile` was not loaded), `DATABASE_URL_TLS_REQUIRED:DATABASE_URL`,
`SERVE_DISCLOSURE_CONNECTION_NOT_READ_ONLY`, `SERVE_DISCLOSURE_PRINCIPAL_INVALID` (not run as the
runner, with `runner.env`), or `SERVE_DISCLOSURE_REPORT_FAILED`.

#### Where the money went: the cost read-out

Every charge for an AI call or a web search is one row of the spend ledger (`ledger.model_spend`). The
cost read-out adds those rows up for a span of days, or for one run, so you can see which step of a
debate costs the most before you change anything:

```sh
# The last 7 days. Add "--days 30", or "--from 2026-11-01 --to 2026-11-07", after the command for another span.
systemd-run --pipe --wait --collect --uid=debateai-runner --gid=debateai-runner --property=EnvironmentFile=/etc/debateai/runner.env --working-directory=/opt/debateai/dialectical-engine /usr/bin/pnpm ops:cost-readout
# One debate or one dig: paste the run's id at the prompt.
read -r RUN_ID && systemd-run --pipe --wait --collect --uid=debateai-runner --gid=debateai-runner --property=EnvironmentFile=/etc/debateai/runner.env --working-directory=/opt/debateai/dialectical-engine /usr/bin/pnpm ops:cost-readout --run "$RUN_ID"
```

It connects as the runner's own database principal, the way the report above does, on one read-only
connection, and on this host it refuses any principal but `debateai_prod_runner_runtime`. It prints
codes, counts, amounts in US dollars and the names of models, never a question, an answer, an address
or a credential. Add `--json` for the same numbers as one JSON object.

| Part | Meaning |
|---|---|
| `total` | everything charged in the span, and in how many charges. A span counts a charge by the UTC day it was made |
| `seen before by the vendor` | input tokens the vendor reported as already seen and billed at its cheaper rate. It is "at least", because not every vendor reports it; the next line says for how many charges it was reported |
| `runs with a charge` | a run is one debate or one dig. Half of them cost the first amount or less; one in ten cost more than the second |
| `by step` | one line for each step of the flow, dearest first: the words for it, then its code in square brackets. Inside a debate the code is the family of the call site (`PANEL`, `JUDGE:review`, `WEB:read1`); outside it the code is the charge's source (`STORY`, `PATH_REWRITE`, `PRE_START`). A code with no words is a kind of call this report has not been taught yet: it still gets its own line |
| `by job` | the same charges by the seven jobs the model picker chooses a model for, and one line for every call that is none of them |
| `by model` | the same charges by the model that was called |
| `the dearest runs` | the ten runs that cost the most in the span; read one of them with `--run` |

In every table `seen before` says `unknown` when no call of that line reported it. The lines of a table
add up to the total.

A refusal is one code on stderr: `COST_READOUT_USAGE` (the arguments name no span or run this command
can read, or a day that does not exist), `COST_READOUT_RUN_NOT_FOUND` (nothing was charged to that
run), `COST_READOUT_ENVIRONMENT_INVALID` (no `DATABASE_URL`: the `EnvironmentFile` was not loaded),
`DATABASE_URL_TLS_REQUIRED:DATABASE_URL`, `DATABASE_POOL_FAILED` (the database could not be reached),
`COST_READOUT_CONNECTION_NOT_READ_ONLY`, `COST_READOUT_PRINCIPAL_INVALID` (not run as the runner, with
`runner.env`), or `COST_READOUT_FAILED`.

#### Which two texts collided: the collided quotes

Before a prompt goes on record, each web passage in it is swapped for a short reference, and swapping back must give the same
bytes. Before that swap took only whole texts, three shapes made it refuse the prompt (`PROVIDER_PAGE_TEXT_UNPLACED`, or the
frame's own refusal), and the debate failed: a kept text that ends with a straight quotation mark and a whole quote; a quote
that ends with a straight quotation mark and another quote, when the other was held first; a one-word quote equal to a word of
the prompt's envelope. A debate's passages go once nothing runs on it, so the exact prompt cannot be rebuilt. This command
looks for those shapes in what one debate still keeps: each passage's short quote (its first 120 characters), the pages' link,
site, title and date, the readers' notes and the search words; and the debate's own texts that later prompts are built from:
its question, every position and point the AIs wrote, the values of each saved reply, and the start paths' words. A web
reader's saved reply that the passage sweep took is counted as not there.

```sh
# Paste the debate's run id at the prompt. Without --show-texts it prints no word of any text.
read -r RUN_ID && systemd-run --pipe --wait --collect --uid=debateai-runner --gid=debateai-runner --property=SupplementaryGroups=debateai-custody --property=EnvironmentFile=/etc/debateai/runner.env --working-directory=/opt/debateai/dialectical-engine /usr/bin/pnpm ops:collided-quotes "$RUN_ID"
# The same with the candidates' texts, each cut to 120 characters: add --show-texts after "$RUN_ID".
# Only counting what is kept, opening nothing: add --dry-run after "$RUN_ID".
```

It opens the debate's texts under the debate's own key, in memory, so it needs the runner's keys and the custody group, the
way the runner's own unit has them. It connects as the runner's own database principal on two read-only connections, reads in
one read-only transaction, refuses any principal but `debateai_prod_runner_runtime` on this host, and writes nothing: no row,
no file, no log line. It prints counts first (quotes, labels, pages, how many quotes are a whole passage and how many only its
start, which of the debate's own texts were read and which were not there, how many candidates of each kind), then each
candidate with its labels, its pages' ids, the texts' lengths and where the quotation mark stands, and what the real check says
of it. A candidate in the debate's own texts names what it is (the question, a position or point with its node id, the position
it argues and the AI that wrote it, or a saved reply's value with the reply's id), never its words. A person's quotes and
texts are printed only with `--show-texts`; a question, point or reply longer than 120 characters is then shown as a cut of 120
characters around the quotation mark, and the line says it is a cut.

A candidate is **sure** when both texts are whole (a short quote that was not cut is its whole passage, up to spacing) and the
smallest prompt carrying them is refused by the swap as it was before the fix; it is **possible** when one of them is only the
start of its passage. A sure candidate is two kept texts that trip the old swap; nothing kept can show that it was the pair
that stopped that debate. The rest of a passage past its quote is gone, and the map's chosen words and the reviews' reasons are
not read, so finding none does not show that no two texts collided.

A debate that was deleted, or whose key is gone, is one plain line and exit 0. A refusal is one code on stderr:
`COLLIDED_QUOTES_USAGE` (not one run id, or both flags), `COLLIDED_QUOTES_ENVIRONMENT_INVALID`,
`COLLIDED_QUOTES_KEYS_NOT_CONFIGURED` (the runner's key settings are missing), `DATABASE_URL_TLS_REQUIRED:DATABASE_URL`,
`DATABASE_POOL_FAILED`, `COLLIDED_QUOTES_CONNECTION_NOT_READ_ONLY`, `COLLIDED_QUOTES_PRINCIPAL_INVALID`, or
`COLLIDED_QUOTES_FAILED`.

#### What the runner's log says about answers and stories

The runner writes one JSON line per event to its journal. Each line carries ids and codes only,
never debate or model text, and none of these events changes an answer. Today's lines:

```sh
journalctl -u 'debateai-runner@*' --since today -o cat | grep -E 'DEBATEAI_SERVE_DISCLOSURE|DEBATEAI_STORY|DEBATEAI_BODY_COST_FALLBACK|DEBATEAI_SPEND|DEBATEAI_PERSON_WALL|DEBATEAI_POINT_INVESTIGATION|DEBATEAI_COMPARING_JUDGE|DEBATEAI_RUN_FAILURE|DEBATEAI_UNLISTED_CODE|DEBATEAI_REFUSED_PROMPT|DEBATEAI_TEAM_ALARM_ROWS'
```

| Signal | What it means | What to do |
|---|---|---|
| `"kind":"DEBATEAI_RUN_FAILURE"`, `"event":"PARKED"`, `"FAILED"` or `"NOT_RECORDED"`, with `runId`, `workItemId`, `attempt`, `code`, `step`, `pathRef`, `callSiteKey`, `place` and `refusedPromptId` (migration 0254) | One failure of a debate's or a dig's work: parked for its one automatic retry, recorded failed, or neither (`"alarm":"RUNNER_FAILURE_STATE_NOT_RECORDED"`: the failed state could not be written). `code` is the error's own code when that code is on the runner's list of the codes our program throws (`apps/runner/src/recorded-codes.ts`); a typed code that is not on the list is `UNRECOGNIZED_DOMAIN_ERROR`, with a `DEBATEAI_UNLISTED_CODE` line beside it (next row); any other error is the runner's bounded diagnostic (its kind, never its message). `step` and `pathRef` are the step and path it was in (a path debate or a dig), `callSiteKey` the call, `place` up to eight `file:line function` frames of our code, and `refusedPromptId` the id of the prompt one of our own checks refused and kept for it (`identity.refused_prompt`, the `DEBATEAI_REFUSED_PROMPT` row below), or null. The same facts are a row of `core.run_failure`. A debate recorded failed with no error behind it has a row there too, with the reason written as its code and no step, call or place, but no line here: a set-aside or the backstop (`RUN_SET_ASIDE:…`), a step's tries used up (`CALL_BUDGET_EXHAUSTED`), the runner's preview team gate (`RUN_SETUP_FAILED:PREVIEW_TEAM_ONLY`), and a setup that did not finish (`RUN_SETUP_FAILED:…`, whose row the API writes: see `api.run.setup_failure_row_unwritten` in the API's table below). `"event":"ROW_NOT_WRITTEN"` with `code` and `state`: that row could not be written (the park or the failed state was not affected). | Read `place` for where it broke and `code` for what. The same code twice on one debate is a fault of ours that a retry cannot pass: report it with the run id. `NOT_RECORDED`: check the work item's state. |
| `"kind":"DEBATEAI_TEAM_ALARM_ROWS"`, `"event":"DROPPED"`, with `source` (`RUNNER` or `API`) and the counts `full`, `tooLarge`, `closed`, `invalid` and `database` (migration 0258), at most once a minute and once when the process stops; `"event":"RETIRE_FAILED"`, with `sqlstate` (runner only) | Every team alarm line (`DEBATEAI_TEAM_ALARM`) is also kept as a row of `core.team_alarm`, listed on the Team page's AI problems tab under "Team alarms", by a background queue in each process. `DROPPED` counts the rows it could not keep since its last such line, by reason: `full`, its queue already held 1,000 lines (a burst); `tooLarge`, the alarm's facts were over 2 KiB as the database measures them; `closed`, the process was stopping (rows still waiting when the two seconds it gives them before its pools close ran out, or a write the closing pool cut off); `invalid`, the database refused the row's facts (`22023`, which the line's own rules should make impossible: a defect); `database`, any other failed write (the database unreachable, migration 0256 not applied, the grant missing). The journal line of each alarm was written all the same; the work that raised it was never slowed. `RETIRE_FAILED`: the hourly deletion of rows older than 90 days failed; it tries again the next hour. Past 200 rows of one alarm name, or 2,000 in all, in a UTC day, alarms are counted instead of listed, with no line here. | `database` on every alarm: check that migration 0256 is applied and that `debateai_rls_all_accounts` may still run `core.record_team_alarm`. `full`: read the journal's alarm lines for that minute. `closed` at a stop: nothing, unless large. `invalid` or `tooLarge`: report the alarm's name. `RETIRE_FAILED` again and again: check the same grant on `core.retire_team_alarms`. |
| `"kind":"DEBATEAI_UNLISTED_CODE"`, with `runId`, `workItemId`, `length`, `step`, `pathRef`, `callSiteKey` and `place` (migration 0254) | A failure's typed code is not on the runner's list, so it was stored as `UNRECOGNIZED_DOMAIN_ERROR`, as the `DEBATEAI_RUN_FAILURE` line beside it says. The code itself is never printed, nor anything computed from it: only its length (`length`) and where it was thrown, the same `step`, `pathRef`, `callSiteKey` and `place` as that line. The list is checked against the source by a test, so this means a code the check missed, or a code built from data. | Report it with the run id and `place`: the first frame of `place` is the throw. Read the code at that line in the source, and add it to `apps/runner/src/recorded-codes.ts` if it is one of ours (and to the check in `tests/support/typed-code-sites.ts` if the test did not find it). |
| `"kind":"DEBATEAI_REFUSED_PROMPT"`, `"event":"STORED"`, `"COUNTED"`, `"FULL"`, `"NOT_LIVE"` or `"NOT_KEPT"`, with `runId`, `code`, `callSiteKey`, `refusalNo` or `reason` (migration 0254) | One of our own checks refused a prompt before it was sent. `STORED`: the prompt was kept sealed under the debate's key in `identity.refused_prompt` (the first five of a debate); `COUNTED`: only its code and call were kept; `FULL`: 200 already, nothing kept; `NOT_LIVE`: the debate is deleted; `NOT_KEPT`: it could not be kept, `reason` says why. The call failed as it would have anyway. | Nothing for the line itself; the failure line beside it says what happened to the debate. The kept prompt goes with the debate's page texts and with the debate. |
| `"kind":"DEBATEAI_SERVE_DISCLOSURE"`, `"event":"SERVE_DISCLOSURE_WRITE_FAILED"`, with `code`, `sqlState`, `runId`, `answerId` | The answer's owner-side record (above) could not be written. The answer itself is exactly what it would have been. What is lost is the record. **When no model could write the answer, its floor is lost**: the pages say the verdict is unavailable instead of showing "Our best answer:", the answer gets no story, and `pnpm ops:serve-disclosure` answers `SERVE_DISCLOSURE_NOT_FOUND`. For a written answer, the owner's record and the PDF's lower-cost note are missing. | Nothing writes the row later: it is written once, right after the answer. Keep the line. A typed `code` (for example `SERVE_DISCLOSURE_RECORD_INVALID`) is a defect to report. `UNTYPED` with a `sqlState` is the database refusing (for example `23503`) or a lost connection. More than one in a day is worth investigating. |
| A failed debate whose reason is `RUNNER_EXECUTION_FAILED:RUN_CEILING_BELOW_FIRST_CALL`, kept in `core.work_item.terminal_reason` (the asker sees "This debate reached its limit…", see [below](#what-the-asker-sees-when-a-debate-fails)) | The debate's allowance for arguing could not pay for even the first position's own call, so there was nothing to answer from. There are two readings. Either the ceiling for arguing (`per_run_ceiling_micros` less the reserve) is below one call at the vendors' prices, or a re-claim of the same debate found the earlier claim's spend already over it. | Several in a row: publish a register version with a higher `per_run_ceiling_micros` or a lower `serve_reserve_basis_points`. A single one after a runner restart in the middle of a debate is the re-claim reading, and the next debate is unaffected. |
| A failed debate whose reason is `RUN_SETUP_FAILED:ADMISSION_RELEASE`, `RUN_SETUP_FAILED:MODEL_ASSIGNMENT`, `RUN_SETUP_FAILED:ROLE_ROTATION`, `RUN_SETUP_FAILED:MEMORY_QUESTION`, `RUN_SETUP_FAILED:WORK_QUEUE`, `RUN_SETUP_FAILED:DISPATCH`, `RUN_SETUP_FAILED:WAITING_LINE`, `RUN_SETUP_FAILED:ROOM_HOLD`, `RUN_SETUP_FAILED:PLAN_CHANGED` or `RUN_SETUP_FAILED:COST_RECORD`, kept the same way (the asker sees "Something went wrong on our side before this debate began…", or for `PLAN_CHANGED` "Your paid plan ended or was paused while this question waited…", see [below](#what-the-asker-sees-when-a-debate-fails)) | The API accepted the ask and wrote the debate's record, then a later step of starting it failed: letting go of the owner's ask lock, which keeps one owner's asks from colliding (`ADMISSION_RELEASE`, usually a dropped database connection), saving the AI models chosen for the debate (`MODEL_ASSIGNMENT`, only while a model scorecard is in force), saving which AI models take the debate's answer and story writing and checking roles when those roles rotate between debates (`ROLE_ROTATION`, only while role rotation is on, in `core.run_role_rotation`), recording the question for the owner's history (`MEMORY_QUESTION`), putting the debate's first job in the queue (`WORK_QUEUE`), handing that job to the job system (`DISPATCH`), writing the question's place in the waiting line (`WAITING_LINE`), or writing the hold that reserves the debate's cost on the site's day and on its owner's allowance (`ROOM_HOLD`). With the waiting line on, the first job and the hold are written together, so a debate that failed at `ROOM_HOLD` or `WORK_QUEUE` has no job any runner could pick up. The asker got an error at that moment, and the debate never started, so no model argued in it. Before this reason existed, such a debate showed as "generating" forever. If the job system had in fact taken the job and a runner had already started it, the debate is left running and ends normally. `PLAN_CHANGED` is not a fault: the question waited in line on a paid plan, and by the time there was room its owner's plan had ended (back to Free), so it was not started on the paid plan's models; the owner can ask again under the plan they have now. `COST_RECORD` means a paid question that did not fit its owner's remaining allowance was moved to the Free plan's models, and the owner's record of that move (`core.run_cost_substitution`) could not be written, so the debate was stopped before its first job: no debate runs on cheaper models without that record. On the private preview only (see `api.wait.preview_team_only`), `RUN_SETUP_FAILED:PREVIEW_TEAM_ONLY` is kept the same way, and its owner reads the same "Something went wrong on our side before this debate began…": the question's owner is not on the preview's team, so the question was never started. It is not a fault. Three more codes are kept the same way and are not faults either: a dig waited in line, and the public debate it was pressed on was hidden by a review (`RUN_SETUP_FAILED:PUBLIC_DIG_UNDER_REVIEW`, also when it was put back since: the dig's place on the page ended when it was hidden), is gone from the public pages (`RUN_SETUP_FAILED:PUBLIC_DIG_NOT_PUBLIC`: deleted, for example; nobody can make a public debate private again), or, on a private copy, what the dig stands on was hidden by a review (`RUN_SETUP_FAILED:PUBLIC_DIG_PARENT_GONE`). The dig was never started and nothing was charged. | A single one: nothing; the asker can ask again. Several in a row: read the API's `api.request.failed` lines from the same minutes. `DISPATCH` points at the job system, the others at the database. `PLAN_CHANGED` and the three `PUBLIC_DIG_…` codes: nothing to do. |
| `"kind":"DEBATEAI_STORY"`, `"event":"STORY_PACK_INVALID"`, with `reason` (once, when the runner starts) | The story shapes (`story-shapes/`, or the directory `DEBATEAI_STORY_SHAPES_DIR` names) broke a rule or could not be read. `reason` names the rule, for example `STORY_PACK_DIR_UNRESOLVED`. The runner starts anyway, but every story is then stored as failed (`STORY_PACK_INVALID`) and the pages show the answer without one. | Fix the files or the variable, then restart the runner. |
| `"event":"STORY_POLICY_UNREADABLE"`, with `code` (once, when the runner starts) | The register version pinned by `REGISTER_VERSION` holds the story's rows only in part, or malformed. Every story is then stored as failed with `STORY_NOT_CONFIGURED`. | Publish a new register version (the publication seals the story's code-owned rows whole) and pin it (§5 "A new register version is a new release"). |
| `"event":"STORY_STORED"` with `"failureCode":"STORY_NOT_CONFIGURED"` (per debate) | The pinned register version has no story rows at all, as with every version published before the verdict story. **This is expected on this host until the next hosted publish** (`pnpm register:publish-hosted` (removed, see the notice at the top), below), which seals them. No model is called for the story, and the pages show the answer without one. | Publish once and pin the new version: a new release (§5 "A new register version is a new release"). |
| `"event":"STORY_LOOP_FAILED"` or `"STORY_STORED"` with `"failureCode":"STORY_ENVELOPE_EXHAUSTED"` (per debate) | The story's own money cap could not pay for a call on any of the debate's models. **This is expected at premium prices**: the storyteller's output bound of 12,000 tokens can cost more than the whole cap. The answer is untouched, and the page shows it without a story. | Nothing, unless every story fails this way. The cap is a code-owned row, so changing it is a code change and a new publish. |
| `"kind":"DEBATEAI_BODY_COST_FALLBACK"`, `"event":"RUN_COST_SUBSTITUTION_WRITE_FAILED"`, with `code`, `sqlState`, `runId`, `callSiteKey` | An arguing call was moved to one of the debate's cheaper models (the `runner.body.cheaper_model` line just before it), and the owner's record of that move (`core.run_cost_substitution`) could not be written. The debate is exactly what it would have been. What is lost is that one row, so the operator's run report and the owner's read do not show that move. | Nothing writes the row later. A typed `code` is a defect to report. `UNTYPED` with a `sqlState` is the database refusing or a lost connection. More than one in a day is worth investigating. |
| `"kind":"DEBATEAI_SPEND"`, `"event":"UNANSWERED_CHARGE_WRITE_FAILED"`, with `code`, `sqlState`, `runId`, `callSiteKey`, `attemptId` | A call to a model was sent and never answered, and its charge could not be written to `ledger.model_spend`. The runner stopped that call (the debate goes on as after any failed call), so no further attempt was sent on unrecorded money, but that attempt's possible cost is missing from the debate's and the day's totals. | A typed `code` is a defect to report. `UNTYPED` with a `sqlState` is the database refusing or a lost connection. Compare the day's vendor usage with the day's totals if it happens more than once. |
| `{"kind":"DEBATEAI_PERSON_WALL","event":"PLANS_UNRESOLVED"}` (once, when the runner starts) | The pinned register version has a `costEnvelopePolicy` row but no `billingPlans` row, so the runner cannot read a person's windows. A debate pinned to a person (billing on at the API) would then have every walled arguing call refused as that person's month: the arguing stops and the answer is still written. A debate with no person pin, which is every debate while billing is off, is untouched. **This is expected on this host until the next hosted publish** (`pnpm register:publish-hosted` (removed, see the notice at the top), below), which seals the engine's own billing rows (billing off). | While billing is off: nothing; it stops once you publish and pin the new version (a new release, §5 "A new register version is a new release"). After billing is switched on it means the API and the runner are on different register versions, which one release's overlays never allow: check that both overlays of the current release name the same `REGISTER_VERSION`. |
| `"kind":"DEBATEAI_POINT_INVESTIGATION"`, `"event":"INVESTIGATION_UNAVAILABLE"`, with `runId`, `callSiteKey`, `code` (engine 2 only: never while no register version carries the engine row) | Written once per investigation that ended unavailable: one more AI was to look into a point a reviewer could not assess, and no usable answer came back (the call failed or was refused, the money stopped it, or `code` `INVESTIGATOR_SEAT_UNPLANNED`: no investigator was planned). `code` is the error's code or class name, never AI or vendor text. The point keeps its reduced "cannot assess" weight and the debate goes on; the investigation's record says unavailable. | A single one: nothing. Many in a day: read the vendor's status and the runner's other lines from the same minutes. |
| `"kind":"DEBATEAI_COMPARING_JUDGE"`, `"event":"JUDGE_FAILED"`, with `runId`, `callSiteKey`, `code` (engine 2 only: never while no register version carries the engine row) | Written once per comparing judge whose call ended without a usable answer: one of the up to three AIs that compare the debate's answers side by side gave no vote (the call failed or was refused, or the money stopped it). `callSiteKey` names the judge's seat (`VERDICT:judge:<n>`, the judge's seat number). `code` is the error's code or class name, never AI or vendor text. The judge is recorded as failed and its vote is missing; the debate goes on and the other judges' votes decide. With no judge left, the answer is chosen by its honest strength and labelled at most "Close call". | A single one: nothing. Many in a day: read the vendor's status and the runner's other lines from the same minutes. |
| `DEBATEAI_RUNNER_SETTINGS {"releaseKey":…,"siteVersion":…,"loaded":[…],"unsupported":[…]}` (once, right after the runner's ready line; side-by-side §13) | The settings versions the runner preloaded at start-up: its release's own site version, the versions of its open debates and every version its release has passed a check of. `unsupported` lists, as `{"version","code"}`, a version this code cannot run. It never reads which version is active: only the debates' own stamps. | Nothing while `unsupported` is empty. A listed version is a defect to report: its debates are set aside (next row). |
| `"kind":"DEBATEAI_RUNNER_SETTINGS_UNSUPPORTED"`, with `version` and `code` (once per version), then with `runId`, `version`, `code` and `setAside` (once per debate) | A debate's settings version is one this release's code cannot run (`code` names the check that refused it; a detail the owner typed, such as a model name, is left out when it is not plainly a name). The first line comes from the runner's per-version cache; the second is about one debate, taken at its claim before any AI call. `"setAside":true`: this runner set it aside with its waiver: `RUN_SET_ASIDE:SETTINGS_VERSION_UNSUPPORTED` in the [table below](#what-the-asker-sees-when-a-debate-fails), and the asker kept the allowance. `"setAside":false`: nothing was written, because the debate was no longer this runner's (another copy holds it, or it had already ended); it is left to its holder. | Should never happen: a version is activated only after this release passed it. Keep both lines and report them; the asker asks again. |

The API writes these related lines to its own journal (`journalctl -u 'debateai-api@*'`), again with
ids and a bounded diagnostic only:

| Signal | What it means | What to do |
|---|---|---|
| `"event":"api.disclosure.unreadable"`, with `diagnostic` | An answer's owner-side record exists but is corrupt: a floor without its label receipt (`SERVE_DISCLOSURE_ROW_INVALID`) or a stored cause outside the closed list (`SCHEMA_VALIDATION_ERROR`). The owner's page and the PDF then behave as if there were no record: no floor, no lower-cost note. A database outage is not this line; it stays a 500. | A defect to report, with the answer id from `pnpm ops:serve-disclosure`. |
| `"event":"api.story.unreadable"`, with `diagnostic` | The story of an answer the caller owns could not be read, decrypted or derived (a database hiccup included). The route answers "unavailable" rather than an error; the owner's page asks again a few times, then shows the answer without its story. | A single one during a database hiccup is harmless. Repeated ones for the same answer are a defect to report. |
| `"event":"api.ask.role_rotation_counts_unavailable"`, with `diagnostic` | Only while role rotation is on (the register's `answerRoleRotationPolicy` row). A new question needed the per-model role counts (`core.run_role_rotation`) to pick its writing and checking models, and they could not be read, most likely a database fault. The question was refused before any debate record was written, and the asker was asked to try again in a minute ("a model this debate needs cannot be reached right now"); no question is ever started without its picked models. | One: nothing. Several in a row: read the API's `api.request.failed` lines from the same minutes and check the database. |
| `"event":"api.run.setup_failure_unrecorded"`, with `runId`, `reason` and `diagnostic` | A debate's start failed as for `RUN_SETUP_FAILED` above, and marking it failed failed too, most likely in the same database outage. The asker still got the original error. What happens next depends on `reason`. With `RUN_SETUP_FAILED:DISPATCH`, or `RUN_SETUP_FAILED:ADMISSION_RELEASE` while the budget rule's members are published, the debate was started or placed in the waiting line before the failure. A started one has its first job queued, but no runner may have been handed it: with the members published, the API's waker hands it to the job system again once it has waited five minutes (`api.wait.redispatched` with the same `runId`), and without them the next runner start does. A question placed in the line starts by itself when there is room. The debate then runs normally, and only once: a runner claims a job once. With `RUN_SETUP_FAILED:PLAN_CHANGED`, the question stays in the line only until a later tick manages to record it failed: its owner's plan no longer covers it, so it never starts. With any other reason the debate has no job, so nothing will ever start it, and it keeps showing as "generating" on its owner's page. | `DISPATCH` with the budget members published: nothing; the waker hands the job over again within about five minutes (if `api.wait.redispatch_failed` repeats with that `runId`, see that row). `DISPATCH` without them (this host until go-live line 13): `systemctl restart debateai-runner@$label.service` when `unfinished` counts only those queued debates (a restart stops the debates the runner is running); a runner start hands every queued job over. `ADMISSION_RELEASE` with the members published: nothing; the question starts by itself when there is room. `PLAN_CHANGED`: nothing; a later tick records the debate failed, so it never starts. `ADMISSION_RELEASE` without the members, and any other reason: the debate has no job and never starts; rare; report the `runId`. Nothing here closes that debate on its own. |
| `"event":"api.run.setup_failure_row_unwritten"`, with `runId`, `workItemId`, `reason` and `sqlstate` (migration 0254) | A debate's start failed and was recorded failed with `reason` (`RUN_SETUP_FAILED:…`, as for `RUN_SETUP_FAILED` in the runner's table above), and the row that says so in `core.run_failure` could not be written. The API writes that row on its system login once the failed state is saved, so the failed state is as it would have been without the row. `sqlstate` is the database's code: `42501` means the system login may not run `core.record_run_failure` (the cross-account role `debateai_rls_all_accounts` lost its grant), `42883` that migration 0254 is not applied, `UNKNOWN` that the database gave no code (a lost connection). | One: nothing. On every setup failure: check that migration 0254 is applied and that `debateai_rls_all_accounts` may still run `core.record_run_failure`. |
| `"event":"api.wait.redispatch_failed"`, with `runId` and `diagnostic` | The waker tried to hand a started debate's first job to the job system again (the job had waited five minutes, see the row above) and the job system refused. The job stays queued, its hold keeps counting, and the next tick tries again. Nothing is marked failed, because the job may already be on its way. | One: nothing. Every minute: the job system is not taking work. The `diagnostic` names the code; check `debateai-hatchet` and the API's `api.request.failed` lines, as for `RUN_SETUP_FAILED:DISPATCH`. |
| `"event":"api.wait.preview_team_only"`, with `runId` | Private preview only (`PREVIEW_PROVIDER_TEST_CONFIG_JSON` set). The waker found a waiting question, or a started debate's first job still waiting for a runner, whose owner is not on the team (`PREVIEW_TEAM_USER_IDS_JSON`), or that belongs to a legacy asker. It was not started or handed over; it was recorded failed (`RUN_SETUP_FAILED:PREVIEW_TEAM_ONLY`), so its owner reads "Something went wrong on our side before this debate began". With an empty team list nothing is started, handed over or failed, and no such line appears. Never on the real site. | Nothing; the rule worked. Many at once after a cutover: expected, they are the questions that waited from before it. If a team member's question shows here, their identity user id is missing from `PREVIEW_TEAM_USER_IDS_JSON`. The API's rule does not cover the runner's own start-up recovery, which hands every queued job over without a team check: start the runner only with an empty queue. |
| `"event":"api.wait.start_failed"`, with `runId` and `diagnostic` | The waker tried to start a waiting question, and the attempt failed inside its locked transaction (most likely the database): before the room was measured, while starting it, or while recording why it still waits. Nothing of the start was written: no hold, no job, no start mark. The question stays in the line, in its place, and the next tick tries again. | One: nothing. Every minute for the same `runId`: that question cannot start, although the tick goes on to the questions behind it. Read the `diagnostic` and the API's `api.request.failed` lines from the same minutes. A typed code is a defect to report with the `runId`. |
| `"event":"api.wait.release_not_served"`, with `runId`, `releaseKey` and `closed` | Side-by-side uploads. The waker tried to start a waiting question, or to hand a started debate's first job to the job system again, and the release that debate belongs to (`releaseKey`) no longer serves it: it is neither current nor draining (it retired, or root asked it to retire). Nothing was sent. With `closed` true the debate was recorded failed before it began (`RUN_SETUP_FAILED:RELEASE_NOT_SERVED`: its owner reads the "did not start" sentence) and its spend waiver was written, so it used none of the person's allowance. With `closed` false a runner had already taken the job, or it was already settled, and nothing was changed. The API's own `api.dispatch.release_not_served` line and one `DEBATEAI_RELEASE_NOT_SERVED` line per release per half hour come with it. | A few right after an upgrade: nothing, they are the older release's leftovers. Many, or for the current release: run `release.mjs status` and check that the current release is recorded current and its runner is up. |
| `"event":"api.wait.readmission_failed"`, with `runId`, `newRunId` and `diagnostic` | Side-by-side uploads. The waker re-admitted a waiting question under the current release (its new debate `newRunId` was written), and starting that new debate then failed, most likely the database. The new debate never runs: it was recorded failed (`RUN_SETUP_FAILED:READMISSION`). The waiting question (`runId`) was not touched and keeps its place in line; the next tick re-admits it again. | One: nothing. Every minute for the same `runId`: read the `diagnostic` and the API's `api.request.failed` lines from the same minutes; a typed code is a defect to report with both ids. |
| `"event":"api.wait.readmission_release_failed"`, with `runId`, `newRunId` and `diagnostic` | Side-by-side uploads. A waiting question was re-admitted and its new debate (`newRunId`) did start (its hold and first job are written); only letting go of the person's admission lock afterwards failed, most likely the database. Nothing is marked failed: the debate is under way, and if its first job stalls the waker hands it over again after five minutes (`api.wait.redispatched`). | One: nothing. Repeated: read the `diagnostic` and the API's `api.request.failed` lines from the same minutes, and check the database. |
| `"event":"api.wait.readmission_orphans_unread"`, with `runId` and `diagnostic` | Side-by-side uploads. The waker looked for copies of a waiting question that were written but never started (to record them failed, so the question can be re-admitted) and could not read them, most likely the database. Nothing changed; a later tick looks again. | One: nothing. Every minute for the same `runId`: that question cannot be re-admitted; read the `diagnostic` and check the database. |
| `"event":"api.release.no_site_cap"` (once, when the API starts; hosted only) | Side-by-side uploads. The pinned register version gives the API no room for new questions: no `costEnvelopePolicy` row, or one without the band (see [The band, holds and the waiting line](#the-band-holds-and-the-waiting-line-budget-rule-spec-2026-09-28)). Two side-by-side checks are made inside that room, so neither applies: the site's cap of 16 debates across both releases, and the hold that makes a new question wait (`SWITCHING`) while a switch moves the traffic away. New questions start as they did before the room. Nothing is refused. A local API never prints it. | Before an upgrade that runs two releases side by side, publish and pin a register version with the `costEnvelopePolicy` band, so the cap and the switch hold apply. Without the band, expect it at every start. |
| `[ASK_WAITING_LINE_WAKE_PENDING]` (a bare marker, once a minute while it lasts) | A whole tick of the waker failed before it finished, most often because the database refused the line's own read. The marker carries no diagnostic. What the tick had already started stays started, and the next whole minute tries again. While it repeats, waiting questions may not start and stalled first jobs are not handed over again. | One: nothing. Every minute: the line has stopped draining. Check the database, and read the API's other lines from the same minutes. Once the database answers again, the next tick drains the line by itself. |
| `{"kind":"DEBATEAI_ADMISSION_SETTINGS","code":"ADMISSION_SETTINGS_UNSUPPORTED"}`, with `version` and `cause` (side-by-side §13) | The API cannot admit questions on the active settings version (`cause`: the per-version loader's code). With a waiting line the question waits ("switching") and the waker starts it later; without one it gets the plain "try again in a minute" answer, nothing written or charged. | Should never happen after a passed check: report it. |
| `{"kind":"DEBATEAI_ADMISSION_SETTINGS","code":"ADMISSION_SETTINGS_NOT_PASSED"}`, with `version` | A question without a waiting line met a settings version this release has not passed (a switch or an activation landed meanwhile): refused plainly, nothing written or charged. | Nothing: the person asks again. Many in a row: read `pnpm settings:status`. |
| `{"kind":"DEBATEAI_ADMISSION_SETTINGS","code":"ADMISSION_ESTIMATOR_FALLBACK"}`, with `version` and `cause` (once per version) | The cost estimate for another debate's settings version could not be built, so it was priced on the asking version's terms. | Nothing unless it repeats for a version still in use: report it. |
| `{"kind":"DEBATEAI_ADMISSION_SETTINGS","code":"ADMISSION_ACTIVE_VERSION_UNAVAILABLE"}`, with `version` and `reason` (at most once a minute, and once at start when the release is current) | New questions wait ("switching") because the current release has not passed the active settings version (`reason` `NOT_PASSED`) or the API cannot load it (`UNSUPPORTED`). | Activate a settings version this release has passed (deploy/preview-release/v1/README.md, "Settings and uploads"). |
| `{"kind":"DEBATEAI_ADMISSION_SETTINGS","code":"ADMISSION_ACTIVE_VERSION_UNCHECKED"}`, with `version` and `cause` (once at start, current release only) | The start-up look at the active settings version could not finish (`cause` `UNTYPED`, most likely the database; `version` null when the pointer could not be read). The API starts anyway; the first question looks again. | Nothing unless it repeats at every start: check the database. |
| `{"kind":"DEBATEAI_ADMISSION_SETTINGS","code":"ADMISSION_VIEW_FALLBACK"}`, with `version` and `cause` (once per version) | A page read (signing in, the ask form) could not load a newly active settings version or read the pointer (`version` null), most likely the database. The page got the settings it last showed (else the release's site version), never an error. | Nothing unless it repeats: check the database. |

The story's other events carry codes only: `STORY_STORED` (every story, with its outcome),
`STORY_LATER_ROUND_FAILED`, `STORY_MATERIAL_TOO_LARGE`, `STORY_SNAPSHOT_FAILED`,
`STORY_WRITE_FAILED` and `STORY_FAILURE_NOT_RECORDED`.

**`DEBATEAI_STORY_SHAPES_DIR`** (optional, in `runner.env`) names the directory the story shapes
are read from. Left unset, the runner finds `story-shapes/` in its own checkout, here
`/opt/debateai/dialectical-engine/story-shapes`. A value that names no directory holding
`pack.json` is refused when the runner starts: `STORY_PACK_INVALID` with the reason
`STORY_PACK_DIR_UNRESOLVED`. Stories then fail; debates do not.
From pack 2026-10-17.1 (engine redesign R1d) a pack also holds `common-length.md`, `checker-length.md` and one
`shapes-v4/<id>.md` per listed shape; a directory without them is refused (`FILE_MISSING`) and every story then fails,
so copy them in before upgrading.

#### What the asker sees when a debate fails

A failed debate's reason code is for operators. It stays in `core.work_item.terminal_reason`, in
the `terminal_reason` field of `GET /v1/runs/:id` and in the logs above. The pages never show it.
They show one of seven fixed sentences in the reader's language instead, picked by the code's
group (`apps/ui/lib/v3/runFailure.ts`, words in `apps/ui/messages/<locale>/home.json` and
`debateChrome.json` under `runFailure.*`). When an asker quotes a sentence, this table gives the codes
to look for:

| The asker sees (English) | Group | Reason codes |
|---|---|---|
| "Something went wrong on our side before this debate began. Please ask again." | `NOT_STARTED` | `RUN_SETUP_FAILED:<step>`, every step but `PLAN_CHANGED`, `CHOICE_UNAVAILABLE` and the three `PUBLIC_DIG_…` codes (see their rows), `RELEASE_NOT_SERVED` (side-by-side uploads: the release that took the question no longer serves it) and `READMISSION` (a waiting question's re-admission under a new release broke after its new run was made) included, and `RUN_ROLE_ASSIGNMENT_INVALID` (the runner, claiming the debate, found the model scorecard's role assignment pinned at the ask corrupt or unable to seat a debate; its job catch then overwrites it with `RUNNER_EXECUTION_FAILED:RUN_ROLE_ASSIGNMENT_INVALID`, and both forms read the same), and `RUN_ROLE_ROTATION_INVALID` (the same claim-time refusal for the role rotation pinned at the ask: unreadable, beside a scorecard assignment, or naming a model outside the debate's panel; both forms read the same) |
| "Your paid plan ended or was paused while this question waited, so the debate didn't start. You can ask it again." | `PLAN_ENDED` | `RUN_SETUP_FAILED:PLAN_CHANGED` only, the whole code (see the row above): not a fault. With billing on, a paid question waited in line, and by the time there was room its owner was on Free, because the plan ended, was withdrawn or erased, or was paused by a card dispute. Nothing to do; the owner can ask again under the plan they have now. Every other `RUN_SETUP_FAILED:<step>` reads `NOT_STARTED`, except `CHOICE_UNAVAILABLE` (the next row). |
| "The site was updated while your question waited, and one of the options you chose is no longer offered. Please ask it again. It did not use any of your quota." | `CHOICE_GONE` | `RUN_SETUP_FAILED:CHOICE_UNAVAILABLE` only, the whole code: not a fault. Side-by-side uploads: a question waiting in line met a new release that no longer offers one of the choices it was asked with (a model, a depth, a length), so it is closed and nothing was charged (the waiver). A waiting dig is closed so too when too few of its AIs are still offered, or when the settings version it was asked with no longer passes this release's check. The owner asks again. A second cause reads the same: the question was asked for a thing (a recipe, a plan), and the new release could not start it as such a debate. The API's log then has a line `api.wait.readmission_ask_again` with the debate's `runId` and the code `READMISSION_END_GAME_NOT_KEPT`. |
| On a dig: "This debate is under review, so it can't be dug for now.", "This debate is no longer public, so it can't be dug.", or "The dig you wanted to continue from is no longer on this page." | none (`apps/ui/lib/v4/failedRun.ts`, words in `v4.json`) | `RUN_SETUP_FAILED:PUBLIC_DIG_UNDER_REVIEW`, `RUN_SETUP_FAILED:PUBLIC_DIG_NOT_PUBLIC`, `RUN_SETUP_FAILED:PUBLIC_DIG_PARENT_GONE`, each the whole code: not a fault. A dig waited in line and the public debate it was pressed on went meanwhile (see the row above). Nothing was charged. A release from before these codes, after an undo, shows them as `NOT_STARTED`. |
| "This debate could not start because the AI models it needs were unavailable. Please try again in a while." | `MODELS_UNAVAILABLE` | `RUN_DISCOVERED_PANEL_EMPTY_AT_CLAIM`, `SYNTHESIS_ROLE_PROVIDER_ABSENT_AT_CLAIM:<role>`. The runner writes these first, then its job catch overwrites them with `RUNNER_EXECUTION_FAILED:<the same code>` (the role is lost there). Both forms read the same. |
| "This debate reached its limit before it could produce an answer." | `RUN_LIMIT_REACHED` | `RUNNER_EXECUTION_FAILED:RUN_CEILING_BELOW_FIRST_CALL` (see the row above) |
| "We could not finish this debate because of an update on our side. It did not use your quota. Please ask your question again." | `SET_ASIDE` | `RUN_SET_ASIDE:<reason>`, any reason (as written; a wrapped `RUNNER_EXECUTION_FAILED:RUN_SET_ASIDE:<reason>` would read the same, but the runner writes none today): not a fault. Side-by-side uploads: the debate was set aside because of an upload, and each one has a spend waiver (`ledger.model_spend_waiver`) with the same reason, written with its FAILED row, so it used none of the person's allowance (the site's day total still counts the money); one reason differs: a debate graded the older way, `RUN_SET_ASIDE:ENGINE_ONE_RETIRED`, has the waiver `SETTINGS_VERSION_UNSUPPORTED`. `RUN_SET_ASIDE:BACKSTOP` (waiver `BACKSTOP`: the old release's runner, told to retire (the backstop, 7.5 hours after the switch), set aside what it still had open), `RUN_SET_ASIDE:RELEASE_NOT_SERVED` (waiver `RELEASE_NOT_SERVED`: no runner serves the release the debate belongs to), `RUN_SET_ASIDE:OWNER_STOPPED` (waiver `OWNER_STOPPED`: the owner stopped it), `RUN_SET_ASIDE:ONE_COMPANY_AT_PICKUP` (waiver `OWNER_STOPPED`: a path debate admitted with several companies had only one company's AIs left when it was first picked up, before any AI call; the runner stops it, its quota is given back, and Continue is never offered: the person asks again; the page says so in its own sentence, never the update's), `RUN_SET_ASIDE:SETTINGS_VERSION_UNSUPPORTED` (waiver `SETTINGS_VERSION_UNSUPPORTED`: its settings version is one this release cannot run. Settings changes without an upload (side-by-side §13): the runner takes the debate's claim, sets it aside with its waiver before any AI call, and prints one `DEBATEAI_RUNNER_SETTINGS_UNSUPPORTED` journal line with the run id, the settings version and the check that refused it (`code`); the task's catch writes nothing over it, so it never reads `RUNNER_EXECUTION_FAILED:…`). A waiting question the API could not send, `RUN_SETUP_FAILED:RELEASE_NOT_SERVED`, never began and reads `NOT_STARTED`. The owner asks again. |
| "This debate stopped partway because of a problem on our side. Please ask your question again." | `STOPPED` | Everything else: `CALL_BUDGET_EXHAUSTED` (a re-claim found a step's tries already used up), `RUNNER_EXECUTION_FAILED:RUNNER_TIME_LIMIT_REACHED` (the debate was stopped at its next model call because no call had finished for 60 minutes, or it had run past its six-hour ceiling; owner ruling 2026-10-11), `DAILY_COST_ENVELOPE_REACHED` and `PERSON_ALLOWANCE_REACHED` (with the budget members published they stop only the arguing and never end a debate; a question the day holds back waits in line, and its page says when it will start), every other `RUNNER_EXECUTION_FAILED:<diagnostic>`, older codes, and any code the table does not know |

A code added to the engine lands in `STOPPED` until it is given a group of its own. The UI's test
(`apps/ui/lib/v3/runFailure.test.mjs`) reads each code's write site in the runner and the API, and
fails if one named in this table is renamed or stops being written there.

### Publishing the settings register on this host

Both services read their settings from ONE register version in the database, named by
`REGISTER_VERSION` in `api.env` and `runner.env`. A register version is published once and then
never changes; a new setting is a new version (constraint: superseded, never edited). A hosted
version must carry, besides the algorithm's own rows:

| Row key | Without it |
|---|---|
| `costEnvelopePolicy` | both services refuse: `COST_ENVELOPE_POLICY_UNRESOLVED` |
| `publicationCheckPolicy` | the API refuses: `PUBLICATION_CHECK_POLICY_UNRESOLVED`. Every version `pnpm register:publish-hosted` (removed, see the notice at the top) seals from the publication-check deadline release on carries it (the code-owned 60000 ms, or the file's member); a version sealed before that release does not |
| `questionCheckPolicy` | the API refuses: `QUESTION_CHECK_POLICY_UNRESOLVED`. Every version `pnpm register:publish-hosted` (removed, see the notice at the top) seals from S04's release on carries it (the code-owned 15000 ms, or the file's member); a version sealed before that release does not |
| `outboundMailPolicy` | the API refuses: `OUTBOUND_MAIL_POLICY_UNRESOLVED`. Every version `pnpm register:publish-hosted` (removed, see the notice at the top) seals from the mail limit's release on carries it (the code-owned 2000 a day, or the file's member); a version sealed before it does not, so publish first and repin `REGISTER_VERSION` before restarting on that release |
| `billingPlans`, `billingPolicy` | optional: without them in the file, the engine's own rows are sealed (billing OFF); a file that supplies either supersedes it, and a version with `enabled: true` also needs `billingPlans` and the three budget members of `costEnvelopePolicy` |
| `answerRoleRotationPolicy` | optional: without it the engine keeps its fixed roles. The file's `answerRoleRotation` member seals it (`"Upgrading to role rotation"` below); the API reads it at start-up, and a malformed row refuses the boot (`ANSWER_ROLE_ROTATION_POLICY_INVALID`) |
| `lengthGuidancePolicy` | optional: without it every request keeps today's bytes; the API reads it at start-up, and a malformed row refuses the boot (`LENGTH_GUIDANCE_POLICY_INVALID:<path>`) |
| `engineVersionPolicy` | optional, only with `lengthGuidancePolicy`: without it every debate is engine 1; the API reads it at start-up (`ENGINE_VERSION_POLICY_INVALID:<path>`, `ENGINE_REQUIRES_LENGTH_POLICY`), the runner reads it raw with `engineContractHash`. Not before the program's switch-on release ("Upgrading to the engine row" above) |
| `admissionPolicy`, with the three support budgets | the API refuses: `SUPPORT_ADMISSION_SCOPES_NOT_SEALED`; and, with the band, `ask_room_reads` (from the file's `askRoomReads`), else the API refuses with `ASK_ROOM_ADMISSION_UNSEALED` |
| `configuredProviderSet`, every vendor vetted | the publication refuses `PROVIDER_VENDOR_NOT_VETTED`; a target not in it refuses `PROVIDER_DISCOVERY_TARGET_SET_MISMATCH` |
| the support configuration rows (`support_enabled`, `support_model_ref`, the limits) | the support chat has no configuration; §13's commands change these rows, each change a new version |

**The hosted publish command was `pnpm register:publish-hosted` (Task 14b). It is removed**, with its code
(`apps/runner/src/hosted-register-publish.ts`), and so is `pnpm hosted:publish-provider-set`: see the notice at the
top of this guide. What follows records what it did, what it printed and how it refused, for the versions it sealed.
Never use the development seeder (`pnpm dev:auth:seed-register`) here, and never publish by hand. The command:

- reads ONE operator file, `/etc/debateai/register/hosted-register.json` (custody-checked: `0600`
  in a `0700` directory, both root's, no symlink; strict JSON, unknown members refused). Its
  members are described in `deploy/vps/register/README.md`; the kit's example
  (`deploy/vps/register/hosted-register.example.json`) carries the provisional ceilings and two
  clearly fake vendors, and **a file that still carries any example literal is refused on
  publish**;
- checks it with the same functions both services run at start-up (hosted mode: no relay, no
  loopback or private address, TLS only, no inline credential, every target priced, every vendor
  vetted, envelopes well formed) before anything is written — `--dry-run` stops there;
- imports the sealed historical bootstrap first (refusing a database that holds a different one),
  then publishes ONE new version: the engine's code-owned rows plus the rows the file supplies,
  `configuredProviderSet` and `costEnvelopePolicy`, and `billingPlans` / `billingPolicy` when it
  names them. It never edits a sealed version. A changed file is a new version; the same file
  again returns the version that already holds it;
- seals the file's `countryPolicy`, when the file carries it, as that version's `countryPolicy`
  row; a file without it publishes no `countryPolicy` row, so that version has no country gate
  (A14). The kit's example leaves it out; §5 "Country data" says what must hold before you add it;
- seals the file's `answerRoleRotation` member, when the file carries it, as the `answerRoleRotationPolicy`
  row; a file without it publishes no such row (the fixed roles, as before);
- then runs the start-up readers against the new version, and only then prints the version to pin.

`providerTargets` in the file (prices, addresses, credential paths) is never sealed: it is there
so the checks can run, and it must equal `PROVIDER_DISCOVERY_TARGETS_JSON` in `runner.env`.

The first publication is bring-up step 4b (§4), inside the migrator window. A later one — a new
vendor, the real ceilings after the owner's first paid run — opens a migrator window the same way
(§4 steps 2 and 5), edits the file, and runs the same two commands.

| Output line | What to do |
|---|---|
| `HOSTED_REGISTER_PLAN …` | the plan: vendors, ceilings, row count, snapshot hash, `provenance=development-source-refs (known limitation)` (§10); nothing secret is printed |
| `warning=BILLING_PLAN_WINDOW_BELOW_RUN_CEILING:<plan>` | a plan's smallest window is below one debate's ceiling: a warning, never a refusal (see "Each person's windows") |
| `HOSTED_REGISTER_PUBLISHED outcome=CREATED` / `outcome=REPLAYED` | a new version was sealed / this exact content was already sealed and nothing was added |
| `HOSTED_REGISTER_BOOT_READY register_version=N` then `REGISTER_VERSION=N` | both services' start-up readers accept version N in hosted mode: write `REGISTER_VERSION=N` into `api.env` and `runner.env`, restart both units |
| `HOSTED_REGISTER_NOT_BOOT_READY register_version=N` | sealed, but a start-up reader refused it (`HOSTED_REGISTER_BOOT_CHECK_FAILED:` + the reader's code on stderr): pin nothing, correct the file, publish again |

| Refusal code | Meaning |
|---|---|
| `HOSTED_REGISTER_FILE_ABSENT` / `HOSTED_REGISTER_FILE_CUSTODY_INVALID` | no file at that path, or not `0600` in a `0700` directory you own, or a symlink |
| `HOSTED_REGISTER_FILE_INVALID` / `HOSTED_REGISTER_FILE_KEY_UNKNOWN` | not the declared format, not strict JSON (a duplicated member included), or a member the command does not know |
| `HOSTED_REGISTER_ROW_MISSING:` + row | `configuredProviderSet` or `costEnvelopePolicy` absent; a hosted start-up needs both |
| `HOSTED_REGISTER_PROVIDER_TARGETS_MISSING` | the file has no `providerTargets` to check prices and addresses against |
| `HOSTED_REGISTER_MAKER_CAPABILITY_INSUFFICIENT` | fewer distinct makers than the algorithm requires |
| `HOSTED_REGISTER_ROLE_REFS_REQUIRED` / `HOSTED_REGISTER_ROLE_REF_UNCONFIGURED` | with a single maker the synthesis roles must be named, and each must be a configured vendor |
| `PROVIDER_TARGET_PRICE_REQUIRED:` / `PROVIDER_TARGET_PRICE_ZERO:` + ref | the same refusals the units raise at start-up |
| `PROVIDER_TARGET_LOOPBACK_REFUSED:` / `PROVIDER_BASE_URL_TLS_REQUIRED:` / `PROVIDER_INLINE_CREDENTIAL_REFUSED:` + ref | a relay, a local or private address, cleartext, or a credential written into the file |
| `PROVIDER_VENDOR_NOT_VETTED:` + ref | the vendor's V-9(4) record is missing or incomplete |
| `COST_ENVELOPE_POLICY_INVALID` | the ceilings are not whole micro-units; the daily ceiling is below the per-run one plus the answer's overrun; or `serve_reserve_basis_points` is not a whole number from 0 to 9999, or `serve_overrun_basis_points` not one from 0 to 10000; or the budget rule's three members are not all present or all absent, or one is out of range (`admission_close_basis_points` from 5000 to 10000, `finish_up_to_basis_points` from 10000 to 20000, `waiting_line_per_person` from 1 to 10) |
| `STORY_DAILY_CEILING_INSUFFICIENT` | the daily ceiling holds one debate but not its verdict story too (the story's code-owned cap and margin); raise `daily_ceiling_micros` |
| `RUN_CEILING_BELOW_ONE_CALL` | with the budget rule's three members in `costEnvelopePolicy`, the arguing ceiling cannot pay for the opening position's call at the cheapest price among one plan's models, priced on `providerTargets` (the start-up check, "The boot check" under the cost envelopes above); raise `per_run_ceiling_micros` or lower `serve_reserve_basis_points` |
| `HOSTED_REGISTER_ROW_MISSING:billingPlans` / `HOSTED_REGISTER_ROW_MISSING:abuseLimits` | R22 decision 18: the code holds only made-up limits, so the file must carry the real ones. Add the member (`deploy/vps/register/README.md`); keep the file on the server, never in the repository |
| `HOSTED_REGISTER_BILLING_PLANS_MADE_UP` | billing is on and a plan still has a monthly credit of the code's made-up row, as a copy of the example does: put your real limits in the file |
| `ABUSE_LIMITS_INVALID` / `ABUSE_LIMITS_UNRESOLVED` | the `abuseLimits` member is malformed, or the API's register version has no such row, so the API refuses to start: publish a version from a file that carries it |
| `BILLING_PLANS_INVALID` / `BILLING_POLICY_INVALID` | a billing row in the file is not the register's shape: prices in whole cents, plans FREE, PLUS, PRO, MAX in price order; the policy is strict (no payment environment, no owner address: the environment follows `NETOPIA_API_BASE_URL`) |
| `BILLING_REQUIRES_ENVELOPE_MEMBERS` / `BILLING_PLANS_UNRESOLVED` | billing is switched on without the three budget members in `costEnvelopePolicy`, or without plans |
| `ASK_ROOM_ADMISSION_UNSEALED` | the file seals the band (the budget rule's three members in `costEnvelopePolicy`) without `askRoomReads`, the room read's budget. Refused by the plan (a dry run included), by the publish's boot check as `HOSTED_REGISTER_BOOT_CHECK_FAILED:ASK_ROOM_ADMISSION_UNSEALED`, and when the API starts. Add `askRoomReads` to the same file (go-live line 13, "Publishing them" under the cost envelopes above) |
| `PUBLICATION_CHECK_POLICY_INVALID` | the file's optional `publicationCheckPolicy` is not `{"kind": "PUBLICATION_CHECK_POLICY", "deadline_ms": N}` with N whole milliseconds from 1000 to 60000, or the member is `null` |
| `QUESTION_CHECK_POLICY_INVALID` | the file's optional `questionCheckPolicy` is not `{"kind": "QUESTION_CHECK_POLICY", "deadline_ms": N}` with N whole milliseconds from 1000 to 15000, or the member is `null` |
| `OUTBOUND_MAIL_POLICY_INVALID` | the file's optional `outboundMailPolicy` is not `{"kind": "OUTBOUND_MAIL_POLICY", "daily_limit": N, "reserved_for_security_pct": P, "alert_at_pct": A}` within its bounds, leaves no room for one ordinary mail, or the member is `null` |
| `HOSTED_REGISTER_ROLE_ROTATION_INVALID` | the file's optional `answerRoleRotation` (role rotation, spec 2026-10-11) is not exactly `{"enabled": true}` or `{"enabled": false}`: another member, a value that is not `true` or `false`, or the member is `null`. Nothing is sealed |
| `ANSWER_ROLE_ROTATION_POLICY_INVALID` | the sealed `answerRoleRotationPolicy` row does not parse (a hand-made or damaged row). Refused by the publish's boot check as `HOSTED_REGISTER_BOOT_CHECK_FAILED:ANSWER_ROLE_ROTATION_POLICY_INVALID`, and the API refuses to start on that version: pin nothing, publish a corrected file |
| `HOSTED_REGISTER_DEBATE_SHAPE_INVALID` | the file's optional `debateShapePolicy` is not an object, carries `kind`, or the register's own parser refuses it (a size outside its bounds, a missing plan, an unknown field). Nothing was sealed. |
| `HOSTED_REGISTER_CALL_CONCURRENCY_INVALID` | the file's optional `callConcurrencyPolicy` is not an object, carries `kind`, or the register's own parser refuses it (a number outside its bounds, no `default`). Nothing was sealed. |
| `HOSTED_REGISTER_QUESTION_LANGUAGE_INVALID` | the file's optional `questionLanguagePolicy` is not an object, carries `kind`, the register's own parser refuses it, or the hosted API would refuse it at start-up (an instruction carrying a token the safety frame reserves, a fast check whose model is not a priced Anthropic row). Nothing was sealed. The publish's boot check also refuses a sealed version so, while the debate shape is in force |
| `HOSTED_REGISTER_LENGTH_GUIDANCE_INVALID` | the file's optional `lengthGuidancePolicy` is not an object (an array, a string, `null`), carries `kind`, or the register's own parser refuses it (a number outside its bounds, a missing plan, an unknown field). Nothing was sealed. A sealed row that does not parse is refused by the publish's boot check as `HOSTED_REGISTER_BOOT_CHECK_FAILED:LENGTH_GUIDANCE_POLICY_INVALID:<path>`, and the API refuses to start on that version: pin nothing |
| `DEBATE_SHAPE_MAP_HASH_UNSEALED` | the version seals a `debateShapePolicy` row without its `mapContractHash` row (a hand-made version, or one sealed by an older publisher): the runner refuses to start on it, and the publish's boot check refuses it as `HOSTED_REGISTER_BOOT_CHECK_FAILED:DEBATE_SHAPE_MAP_HASH_UNSEALED` after sealing (`HOSTED_REGISTER_NOT_BOOT_READY`): pin nothing; publish again from this code, whose plan seals `mapContractHash`. |
| `MAP_CONTRACT_HASH_MISMATCH` / `MAP_CONTRACT_HASH_INVALID` | the version's sealed `mapContractHash` is not this runner's map prompts (a version published from other code), or is not a 64-character hex hash: the runner refuses to start, and the publish's boot check says so as `HOSTED_REGISTER_BOOT_CHECK_FAILED:<code>`: pin nothing; deploy the runner that matches the version, or publish again from the deployed code. |
| `DEBATE_SHAPE_RUNNER_UNCONFIGURED` | a run admitted with the debate shape was claimed by a runner without the shape settings (no sealed map hash, or no call scheduler): the run is refused. Restart the runner on the register version that seals the `debateShapePolicy` row (with `mapContractHash`), then ask again. |
| `HOSTED_REGISTER_ENGINE_VERSION_INVALID` / `HOSTED_REGISTER_ENGINE_REQUIRES_LENGTH` | the file's optional `engineVersionPolicy` is not an object, carries `kind`, or the register's own parser refuses it; or the file carries it without `lengthGuidancePolicy`. Nothing was sealed. |
| `ENGINE_REQUIRES_LENGTH_POLICY` | the version's engine row has no length row beside it (a hand-made version): the API refuses to start when the row is in force, the runner whenever the row is there, and the publish's boot check refuses it as `HOSTED_REGISTER_BOOT_CHECK_FAILED:ENGINE_REQUIRES_LENGTH_POLICY` after sealing: pin nothing; publish again with both members. |
| `ENGINE_CONTRACT_HASH_UNSEALED` / `ENGINE_CONTRACT_HASH_MISMATCH` / `ENGINE_CONTRACT_HASH_INVALID` | the version seals the engine row without its `engineContractHash` row, with one that is not this runner's engine contracts (a version published from other code), or with one that is not a 64-character hex hash: the runner refuses to start, and the publish's boot check says so as `HOSTED_REGISTER_BOOT_CHECK_FAILED:<code>`: pin nothing; deploy the runner that matches the version, or publish again from the deployed code. |
| `ENGINE_RUNNER_UNCONFIGURED` | a debate admitted with engine 2 met a runner built without the engine settings, or a map call without the engine seal: the debate is refused before that call. A site runner never meets it: its loader refuses a version without the engine row (`ENGINE_ROW_REQUIRED`), so it does not start. Ask. |
| `HOSTED_REGISTER_EXAMPLE_VENDOR_REFUSED:` / `HOSTED_REGISTER_EXAMPLE_SOURCE_REF_REFUSED` | a vendor, maker, vetting date or source ref still comes from the kit's example |
| `HOSTED_REGISTER_PUBLISHER_REQUIRED` | the connection is not the migrator |
| `FX-REG-SEALED_VERSION_MISMATCH` | the database holds a different sealed historical bootstrap: stop and investigate |

**A malformed shaped unfinished receipt** — every preview ask is refused and the API logs `preview.estimate.refused`
with "malformed debate shape": fail that run's job (its work item), which drops it from `PREVIEW_UNFINISHED_RUNS_SQL`;
nothing else is needed.

Before restarting anything on a new version, check that the newest version carries the five
rows a hosted start-up refuses without:

```sh
sudo -u postgres psql -d debateai -c "SELECT register_version, row_key FROM register.register_row WHERE register_version = (SELECT max(register_version) FROM register.register_row) AND row_key IN ('outboundMailPolicy', 'costEnvelopePolicy', 'admissionPolicy', 'configuredProviderSet', 'publicationCheckPolicy', 'questionCheckPolicy') ORDER BY row_key"
```

Five rows is the pass. Then make that version a new release (§5 "A new register version is a new release").

### Settings activation (Phase 3)

**Not used on this host yet.** From Phase 3 on, this server changes debate settings the way the preview does
(`deploy/preview-release/v1/README.md`, "Changing debate settings without an upload"): publish a new settings version,
check it against the live release, and after the owner's fresh yes make it the active version, with no restart and no
new release. Debate settings only (models' roles, thinking levels, lengths, shape, per-debate budgets); a site rule
(logins, rate limits, countries, plan prices, the daily budget, funding) still changes with a new release. Until Phase 3,
`release.mjs switch` passes no expected settings value and activates nothing, `release.mjs switch --activate` refuses
(`SETTINGS_OPERATOR_MISSING`), and `release.mjs check` prints `SETTINGS` as not planned on this server.

The five commands, in this order (each one prints one content-free line):

| Step | Command | Run as, from | Prints |
|---|---|---|---|
| 1 | `pnpm settings:check-runner <version>` | the runner's user, in the current release's runner folder, with its env files | `DEBATEAI_SETTINGS_CHECK {…}`: the runner half's dry boot (no AI call); exit 0 PASS, 1 FAIL, 2 could not check |
| 2 | `pnpm settings:check-api <version>` | the API's user, in the current release's API folder, with its env files | `DEBATEAI_SETTINGS_CHECK {…}`: the API half's |
| 3 | `pnpm settings:verdict --runner <file> --api <file>` (the two lines above, saved) | the release writers' principal (`postgres` through the local socket: libpq's `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`), in the API folder | `DEBATEAI_SETTINGS_VERDICT {…}`: the verdict recorded; exit 0 PASS, 1 FAIL |
| – | the owner's **fresh** yes in the live chat, naming the version and the PASS | | |
| 4 | `pnpm settings:activate <version> --by <owner> --reason "<why>" --seatable-env <file>` | as step 3 | `DEBATEAI_SETTINGS_ACTIVATED {…}`; refusals as `DEBATEAI_SETTINGS_REFUSED {…}` (exit 3 conflict, 4 not passed) |
| 5 | `pnpm settings:status` | as step 3 | `DEBATEAI_SETTINGS_STATUS {…}`: the current release, the active version, what passed |

`--seatable-env` names the release's line-up and target models (a usage error without it, never a silent skip). How
this server, which has no spending gates, answers the gate part of the activation and writes that file is Phase 3's
decision; until then nothing here activates. Going back is step 4 with the version before: a new row, never an edit.

### Upgrading to role rotation

> Order: §5 "Side-by-side upgrades": the new checkout is the new release's folder, and this section's pin and restart lines mean that order's steps 3 and 9 to 12 (§5 "A new register version is a new release"). This section adds only what this release needs.

Per-debate role rotation (spec 2026-10-11) gives each of a debate's four jobs (the answer writer, the answer
checker, the storyteller and the story checker) to a model of that debate's own panel: the one that has done that
job least often so far. The choice is written down for the debate when it is accepted, and it never changes after
that. The rotation is off until the register says otherwise: without the `answerRoleRotation` member the engine keeps
its fixed roles, exactly as before. This release adds migration `migrations/0114_role_rotation.sql` (a new table,
`core.run_role_rotation`, and a new column on `serve.answer_story`), so the migration comes first.

**Step 1 is required on every host that takes this release, even with the rotation left off.** This code reads
and writes the new table and column whatever the register says: the budget estimate's query of unfinished
debates reads the table, the runner reads a debate's pin when it claims the debate, and every story is saved with
the new `storyteller_repairs` column. Without the migration those reads and writes fail and debates do not run.
Steps 2 and 3 only turn the rotation on; skip them to keep it off. In this order, before the API and the runner
next start on this code:

1. **Apply the migration.** Open the migrator window (§4 step 2), run `pnpm db:migrate` and then `hardening.sql` as
   §4 step 3 does, and close the window (§4 step 5).
2. **Publish a register version with the member.** Add `"answerRoleRotation": { "enabled": true }` to the top level of
   `/etc/debateai/register/hosted-register.json` (`deploy/vps/register/README.md`), then run the dry run and the
   publish exactly as above. The plan's `row_keys=` line names `answerRoleRotationPolicy`. Pin the version the publish
   prints as `REGISTER_VERSION` in both `EnvironmentFile`s.
3. **Restart the API and the runner**, with `unfinished` at 0 (`systemctl restart debateai-api@$label debateai-runner@$label`). The API reads the setting at
   start-up; the runner never reads it, and a debate accepted before the restart keeps the roles it was given. A
   debate whose panel has models from two or more companies is rotated once the API runs the new version; a panel
   from one company keeps the fixed roles.

`pnpm hosted:publish-provider-set` (removed, see the notice at the top) copies the rows of the version it starts from, this row included, so a later
vendor change does not switch the rotation off. Pin the newest version that command prints.

**Rolling back** needs no migration step. Remove the `answerRoleRotation` member from the file, publish again (a new
version; the sealed one stays as it is), pin that version in both `EnvironmentFile`s and restart both units. Without
the row the API reads the setting as absent, and the engine keeps its fixed roles. Debates already rotated keep their
pins. An older checkout ignores the new table and column, so nothing needs reverting for the migration.

---

## 12. The observation agent — defined here, NOT enabled

`apps/observation-agent` watches the stack and raises signals. Its unit
(`debateai-observation-agent.service`) and its `EnvironmentFile`
(`env/observation-agent.env.example`) ship with this kit so its inputs are defined and pinned to
its strict environment shape — but **the kit does not enable it**, because the agent has only ever
run on the owners' Macs under launchd. What a Linux host still lacks, measured at this commit:

- **No production targets catalog.** `OBSERVATION_TARGETS_PATH` is a directory of per-module
  fragments; the only fragments that exist (`deploy/observation-agent/targets.dev.d`) name
  development ports, development container names and a plain-`http:` Hatchet. A catalog for this
  host has to be written, and it must declare no docker-backed target: the unit is deliberately not
  given the docker socket, because membership of the `docker` group is root on this host.
- **Its notification channel is macOS-only.** Delivery runs `/usr/bin/osascript`, which does not
  exist here, and its mail channel takes a sendmail path relative to the repository, so it cannot
  name `/usr/sbin/sendmail`. On this host signals would be recorded in its journal and in the
  `observation` schema, and nobody would be told.
- **`oactl` reads development files.** `thresholds show` reads the daemon's
  `observation-agent.env`, and `thresholds apply` reads the threshold operator's credential
  (below), both from the development custody root, not from `/etc/debateai`.
- **The threshold operator's password is the operator's job on this host.** Until `oactl` has a
  production credential path, nothing here sets or rotates `debateai_observation_threshold_operator`'s
  password: set it (and rotate it) by hand with `\password` as for the agent below, or leave it at
  the random value `0071` minted, which nobody knows and which therefore opens nothing.

Its database principal is `debateai_observation_agent`, minted by migration `0057` with a random
password nobody knows; `hardening.sql` and `pg_hba.conf` already admit it on the socket.

**The daemon cannot re-rule its own monitor (`DL7-F9`, closed by migration `0071`).** The threshold
policy the daemon obeys is written only by a second principal,
`debateai_observation_threshold_operator`: SELECT and INSERT on `observation.threshold_policy` and
nothing else (rows stay immutable). The daemon's principal lost its INSERT there and kept SELECT,
so it still reads and reloads every ratified version; `0071` refuses to finish if the daemon can
still insert by any path. `oactl thresholds apply` connects only with the operator's credential,
from its own `0600` file holding exactly one key, `OBSERVATION_THRESHOLD_OPERATOR_DATABASE_URL`,
and never with the daemon's. Like the agent's, its password is random until someone sets one.

The agent's database access (`debateai_observation_agent`) is its own `observation` schema, the `obs` views,
and a narrow statistics window (V-29):
migration `0068` revoked its `pg_monitor` membership and gave it EXECUTE on one definer function,
`obs.postgres_capacity`, which returns ten aggregated numbers (session counts, states and ages,
two database sizes) and never the statement text. `0068` refuses to finish if the agent is still a
member of any `pg_*` role. Nothing in `deploy/` grants it `pg_monitor`, `pg_read_all_stats` or any
other `pg_*` role: either of those two would let it read other sessions' statement text again.

When the gaps above are closed, preparing the host is:

```sh
adduser --system --group --no-create-home --home /nonexistent debateai-observer
install -d -m 0700 -o debateai-observer -g debateai-observer /etc/debateai/observation-agent
test ! -e /etc/debateai/observation-agent.env && install -m 0600 -o debateai-observer -g debateai-observer deploy/vps/env/observation-agent.env.example /etc/debateai/observation-agent.env
sudo -u postgres psql -d debateai -c '\password debateai_observation_agent'
```

The threshold operator's password is set the same way, only when `oactl` has a production path,
and its credential file is never given to `debateai-observer`: whoever runs `apply` holds it.

then filling in the placeholders of `/etc/debateai/observation-agent.env` (the password you just
typed, URL-safe), writing the targets catalog, and only then
`systemctl enable --now debateai-observation-agent`.

---

## 13. The support chat on this host

The support chat is part of the API: there is no separate unit. Its settings are:

| Where | What |
|---|---|
| `api.env` `SUPPORT_KEK_PATH` | its master key, `/etc/debateai/api/support-kek.bin` — single-owner (`0600 debateai-api`), escrowed as the fifth secret (§9), rotated with the others (§3) |
| `api.env` `SUPPORT_DATABASE_URL` | its database principal, `debateai_prod_api_support` (§3) |
| `api.env` `SUPPORT_MODEL_TARGET_JSON` | its one-entry vendor target (§11), with the API's own copy of that vendor's key file |
| the register's support configuration rows | on or off, which model ref, and the limits — published by the operator commands below |
| the register's `admissionPolicy` row | the three support budgets a hosted API refuses to start without (§11) |

**After migration 0129 — once, by V**. Run this after the hosted deploy of 0129 and before
recording the support-data cutover. These steps destroy old copies; keep the go-live record.

(1) Inspect all fifteen tables and see zero rows; run `VACUUM FULL`, then `CHECKPOINT`, outside a
transaction. On this host use these commands, in this order:

```sh
sudo -u postgres psql -XAt -v ON_ERROR_STOP=1 -d debateai -c "SELECT 'rating' AS t, count(*) FROM support.rating UNION ALL SELECT 'case_message', count(*) FROM support.case_message UNION ALL SELECT 'case_event', count(*) FROM support.case_event UNION ALL SELECT 'case_key', count(*) FROM support.case_key UNION ALL SELECT 'case', count(*) FROM support.\"case\" UNION ALL SELECT 'tool_call', count(*) FROM support.tool_call UNION ALL SELECT 'abuse_event', count(*) FROM support.abuse_event UNION ALL SELECT 'message', count(*) FROM support.message UNION ALL SELECT 'session_key', count(*) FROM support.session_key UNION ALL SELECT 'admission_event', count(*) FROM support.admission_event UNION ALL SELECT 'session', count(*) FROM support.session UNION ALL SELECT 'shred_audit', count(*) FROM support.shred_audit UNION ALL SELECT 'relay_waiter_event', count(*) FROM support.relay_waiter_event UNION ALL SELECT 'relay_waiter', count(*) FROM support.relay_waiter UNION ALL SELECT 'relay_call', count(*) FROM support.relay_call"
sudo -u postgres psql -v ON_ERROR_STOP=1 -d debateai -c "VACUUM FULL support.rating, support.case_message, support.case_event, support.case_key, support.\"case\", support.tool_call, support.abuse_event, support.message, support.session_key, support.admission_event, support.session, support.shred_audit, support.relay_waiter_event, support.relay_waiter, support.relay_call"
sudo -u postgres psql -v ON_ERROR_STOP=1 -d debateai -c "CHECKPOINT"
```

(2) Use the procedure in §3 to rotate the support KEK. With empty tables, it re-wraps no key.

(3) Use §3's previous-key procedure to shred its previous copy on the host.

(4) After the next nightly backup, run a restore drill with that backup and its new escrow
envelope; proceed only after the drill has opened it.

(5) Compare each older envelope's other secrets with the new envelope, file by file by SHA-256,
using the escrow identity. Destroy each older envelope on the host, off-host remote and any drill
or rehearsal medium. Where another secret differs, first make and open a replacement envelope
holding that secret but not the old support KEK.

(6) Destroy every backup taken before 0129's hosted deploy, on the host (daily and weekly), on
the off-host remote and on any drill or rehearsal medium, only after step (4)'s restore drill.

(7) Enter the date and the numbers of envelopes and backups destroyed in the go-live record.

**The operator commands need two credentials.** Configuration changes run as the JIT
support-config operator, whose credential the provisioner publishes to
`/run/debateai/support-config/operator.json` and which is valid for at most fifteen minutes (§4;
how to open a new window is P3-02's "Support configuration rollout"). `support:status` still asks
for a one-entry support-data credential file, but reads no support data after 0129. Both URLs must
carry one of the two shapes the host's `pg_hba` admits — the socket or verified TLS (§4,
`DL7-F6`); the URL in `api.env` already does. Run as root from `/opt/debateai/dialectical-engine`.

Name the support model — the `provider_ref` of the target in `SUPPORT_MODEL_TARGET_JSON`, read
from `api.env` itself so the published value is the one the API will compose — then switch the chat
on. Each command publishes a new register version that is never edited afterwards, so the chain
stops before publishing anything if `api.env` does not hold a real target yet:

```sh
SUPPORT_MODEL_REF="$(sed -n 's/^SUPPORT_MODEL_TARGET_JSON=//p' /etc/debateai/api.env | node -e 'let s="";process.stdin.on("data",(d)=>{s+=d;}).on("end",()=>{const r=JSON.parse(s).provider_ref;if(typeof r!=="string"||r===""){process.exit(1);}process.stdout.write(r);});')" && pnpm support:limits set support_model_ref "$SUPPORT_MODEL_REF" --source-ref vps-support-model --credential-file /run/debateai/support-config/operator.json && pnpm support:switch on --source-ref vps-support-on --credential-file /run/debateai/support-config/operator.json
```

Check it, writing the data credential from `api.env` through a pipe so the password never
reaches a command line, and destroying it once the status has printed:

```sh
install -d -m 0700 /run/debateai/support-data
test ! -e /run/debateai/support-data/api-support.json && (umask 0177 && sed -n 's/^SUPPORT_DATABASE_URL=//p' /etc/debateai/api.env | node -e 'let u="";process.stdin.on("data",(d)=>{u+=d;}).on("end",()=>{process.stdout.write(JSON.stringify({format:"debateai.production-database-principal-credentials.v1",credentials:[{principalId:"api-support",databaseUrl:u.trim()}]}));});' > /run/debateai/support-data/api-support.json) && pnpm support:status --credential-file /run/debateai/support-config/operator.json --support-data-credential-file /run/debateai/support-data/api-support.json && shred -u /run/debateai/support-data/api-support.json
```

If `support:status` refuses, the credential stays in `/run/debateai/support-data` (memory only,
`0600`); read the refusal, then destroy it by hand.

`support:switch off` is the emergency stop and takes the same arguments.

**Deleting a person's saved help chat conversations on request** (migration 0252), without closing the account: ask them to
quote a conversation's reference (eight characters, shown under "This conversation"; for all of an account's conversations, one
they had while signed in), then, from `/opt/debateai/dialectical-engine`, run
`install -d -m 0700 secrets && (umask 0177 && sed -n 's/^SUPPORT_DATABASE_URL=//p' /etc/debateai/api.env | node -e 'let u="";process.stdin.on("data",(d)=>{u+=d;}).on("end",()=>{process.stdout.write(JSON.stringify({format:"debateai.production-database-principal-credentials.v1",credentials:[{principalId:"api-support",databaseUrl:u.trim()}]}));});' > secrets/api-support.json) && NODE_ENV=production pnpm support:shred --help-chats-owner <REFERENCE> --yes; shred -u secrets/api-support.json`
(`--help-chat <REFERENCE>` deletes that one conversation instead, the way for a signed-out person; `--help-chats-owner` also takes
the account's `owner_ref`). It prints how many went; the database writes who ran it, when and how many in
`support_chat.erasure_audit`, never a word of them. `SUPPORT_SHRED_REFERENCE_AMBIGUOUS` means two conversations share that
reference: ask for another one.

### Staff independent alerts (v2 source only; activation blocked)

Task5 prepares encrypted producers and a dispatcher under explicit staff policy v2.
Main does not mount Admin routes, register an acknowledgement adapter, publish
readiness, select a target invitation transport, or start a drain/refresher. The
independent recipient, transport, receiver/reader, ACK evidence route and readiness
publication lifecycle are deployment inputs. No real recipient or executable is
supplied by this release. Routine continuous enabling remains unavailable because
**no independent readiness refresher is installed or approved**.

The required configuration file is the operator-selected
`STAFF_ACCESS.independentAlertConfigPath`. It has exact keys `schema`, `generation`,
`executable`, `from`, `recipient`, `ackAdapterId`; schema is
`staff-independent-alert-config-v1`, generation is a UUID, and ackAdapterId selects
an independently configured acknowledgement adapter. The loader accepts a regular
root-UID0 file, no symlinks, root-owned protected ancestors, no group/other write,
no writable parent replacement, and at most4096 bytes. It opens with O_NOFOLLOW and
checks fstat identity. The configured executable and every ancestor receive the
same ownership/write-protection checks. API may read; website/team cannot modify.
Tests inject stat/read fixtures; no actual root ownership or config was changed.

An adapter rehearsal must provide exact configuration SHA256 and generation,
rehearsal UUID and future evidence expiry within five minutes. The rehearsal must
establish usable acknowledged delivery at the independent receiver/operator reader,
including the route that reads the strict nonsecret event metadata and proves the
stable `eventId:purpose` and SHA256 of the exact submitted canonical metadata bytes. A sendmail exit0 proves local queue
submission only (`SUBMITTED`); it cannot become `ACK`/`DELIVERED` without this trusted
route. Inbox/relay acceptance alone is insufficient. Do not grant the receiver
raw customer DEKs, private-content access, or use a fallback key after erasure.
Database outbox storage remains encrypted under the mapped user key and becomes
unreadable after governed key/mapping severance. The dispatcher authenticates and
validates that envelope, then sends only `StaffIndependentAlertMetadata`: schema,
event, operationId, actorStaffId/subjectStaffId (staff references or null), and enum
reason with optional bounded nonsecret ticketRef. The receiver reads this bounded
metadata without any customer key. It never receives userId, audit_token, keyRef,
ciphertext, an invitation bearer, a browser-selected recipient, request body,
password/TOTP/recovery material, or raw WebAuthn data. TLS/MTA delivery and the
independent endpoint/operator reader remain required activation inputs. The target invitation adapter
is separate and must resolve only the verified existing target account's current
channel, honour cancellation, and keep the decrypted bearer out of issuer responses
and logs.

The independently opened existing `debateai_prod_staff_recovery` principal remains
closed except for its approved maximum-five-minute JIT session. Task6 uses
`publishStaffIndependentAlertReadiness(configuration,
PostgresStaffIndependentReadinessPublisher(jitPool))` to re-read protected bytes and
ACK evidence immediately before an intended enabling action/Owner commit. SQL
publication lasts at most30 seconds and never past evidence expiry. Runtime cannot
publish or revoke; it may obtain an operation-specific lease of at most10 seconds
only for the exact published hash/generation. Root/JIT generation-specific revoke
or replacement invalidates prior leases. All publisher/revoke calls check actual
JIT validity again after blocking row writes. No reusable recovery URL, daemon,
scheduled test email, or automatic JIT reopening is supplied.

Before activation the operator must approve the concrete routine publication,
refresh and revocation lifecycle, its independent custody and JIT handoff, and the
chosen evidence lifetime/receiver route. Until then an operator can only publish
immediately before an explicitly intended action within the short window; missing,
stale or mismatched evidence remains `UNAVAILABLE`. File/generation/evidence changes
require fresh matching publication. Enabling audit/outbox writes check readiness
before insert and again in deferred COMMIT guards after blocking insert work. The
final shared publication lock orders enabling commit against root revoke/update.
Emergency `DISABLE`/`COMPROMISE` remains atomic with encrypted audit/outbox during an
alert transport outage; missing encryption/key/audit persistence is a failure.

Delivery uses immutable audit/outbox/receipts plus separate guarded dispatch state:
limit1–100, just-in-time fifteen-second claims, at most three attempts, persisted
one-/five-second retry delays, and a maximum-five-second whole delivery pipeline.
Mapping/claim state is checked again at admission; cancellation reaches protected
config admission and the bounded no-shell child submission. Child stdin carries
headers/body, stdout/stderr are discarded, header injection/payload overbounds are
rejected, and timeout kills/reaps the child. A proven erased/severed mapping records
`SEVERED`; transient key/custody errors retry as metadata-only `KEY_UNAVAILABLE`.
A crash after receiver ACK but before receipt persistence remains ambiguous:
expired claims append `ACK_UNCERTAIN` and can resend the same stable identity. This
is at-least-once delivery, with receiver dedupe by event **and purpose**, not an
exactly-once guarantee across SQL and the transport.

## Independent first Owner and replacement recovery (Task 6, inactive)

The declared `owner:bootstrap` and `owner:recover` commands are operator ceremonies.
No Owner, material, credential, destination, adapter, or deployment has been activated.
Missing operator inputs refuse. First signup, email verification, browser roles and an enrolled
key count grant no staff authority. Recovery designates a reviewed **different existing account**;
it holds the previous live account and leaves its private runs, ciphertext and DEKs in place.
Erasure remains available and severs the previous user mapping. The permanent bootstrap marker
and current opaque lineage survive; an arbitrary former Owner cannot become the predecessor.

A separate activation review must supply and vet every path and adapter below. Do not invent
production paths, install a refresher, run these ceremonies, or mint database credentials from
this runbook. Existing `debateai_prod_staff_recovery` stays `PASSWORD NULL`, expired and without
an exported reusable URI; its sole capability remains `debateai_staff_recovery`. An independently
operated login is bounded to five minutes and every definer checks the actual connected login,
including after waits and at COMMIT. Website/runtime credentials cannot prepare, commit, publish
recovery material, or read its protected tables.

The CLI inputs are `--phase material|prepare|commit`, `--input-file`, `--operator-module`,
`--operator-sha256`, `--jit-fd` (at least 3), and `--proof-fd` for prepare/commit (stdin 0 or a
separate private descriptor; never 1/2 or the JIT descriptor). JIT descriptor JSON is exactly
`{"databaseUrl":"<independent short-lived connection>"}`. The proof descriptor carries exactly
32 raw bytes. Secret-bearing argv/environment inputs refuse. SQL URLs must use the existing
protected socket or verified transport URL rules. Neither proof nor URI is printed or exported.

The pinned, reviewed root-owned module exports `createOwnerOperatorAdapters()` returning exactly
`paths`, `alertConfigPath`, `acknowledgements`, `keys`, `pythonPath`, and `lockHelperPath`.
`paths` contains distinct absolute canonical `materialFile`, `verifierFile`, `nonceFile`,
`journalFile`, `nextMaterialFile`, `nextVerifierFile`, and `lockFile`; material/verifier and their
prepared next counterparts share their respective parent directories for atomic rename. The
module and all its imports must be vetted deployment code. It supplies an independent acknowledged
alert adapter and a target-only external key loader, never a website connection or customer-key
transfer. The CLI constructs actual production custody and its own independent SQL pool; the
module cannot provide a ready/root-owned flag or replace custody validation.

All custodial files are bounded regular files without symlinks, UID 0, exact private 0600 mode,
under canonical root-owned ancestors that are not writable by group/others. Executable/module
inputs are root-owned, protected and vetted; `pythonPath` is the canonical Python executable.
`lockHelperPath` must contain the exact repo-owned `owner-recovery-lock.py` bytes pinned in source.
Python uses only its standard `fcntl.flock` on the inherited private descriptor. Node retains that
same open-file description until completion. The lock inode is retained; never unlink a “stale”
lock file. Actual Mac contender, descriptor retention, SIGKILL/reacquire and cleanup tests pass;
Linux/VPS rehearsal and executable custody remain activation requirements.

The material phase accepts `{}` and creates an exclusive fsynced random offline bundle plus a
separate generation/verifier document, then installs its generation only through JIT. Creation
returns an internal verifier; stdout contains only the installation receipt. The proof hash is
`SHA256("debateai:owner-recovery-proof:v1" + NUL + generation + NUL + raw32bytes)`.
Prepare input is `{commandId,operationId,targetUserId,credentialIds:[first,second],purpose}`;
`RECOVER_OWNER` additionally requires `predecessor:{kind:"LIVE",lineageId,userId}` or
`predecessor:{kind:"ERASED",lineageId}`. Bootstrap accepts neither predecessor form. Both selected
keys must be distinct verified UV/non-BE/non-BS keys on a verified active email/TOTP account.
Prepare fixes the target epoch, purpose, pair, nonce hash, generation and five-minute expiry and
assigns no Owner. Its nonce is written exclusively to the private handoff; stdout is a bounded
command ID/expiry handle. Candidate browser wire fields and ordinary staff context stay unchanged.
The ordinary fresh password/TOTP prerequisite plus two real native key signatures produce the
stored receipt IDs. Uploaded receipt bodies never confer authority.

Commit input is exactly `{commandId,receiptIds:[first,second],receiptFile}`. The CLI independently
checks the stored command and every loaded receipt field, then uses current protected Task 5
configuration plus independent ACK rehearsal evidence to publish readiness immediately before
an owned-command operation lease. Publication lasts at most 30 seconds, the lease at most 10;
audit/outbox COMMIT guards recheck it. Protected encrypted intent uses the existing trusted
factory and AAD; receivers see sanitized staff/operation metadata, no raw proof, key or nonce.

Before SQL, the exclusive lock protects a fsynced prepared next bundle/verifier and a private
fsynced journal. The journal retains bounded operation/command/receipt IDs, paths, generations,
verifier hashes and file digests, not raw proof or customer identity. SQL atomically consumes the
current generation, exact pending command and two fresh protected receipts with Owner designation,
old-account hold, audit/outbox, next generation and one operation receipt. Sorted security subjects
precede lineage/generation/command locks; deferred COMMIT checks include command/receipt expiry,
live ordinary session, fresh rotation, selected active keys and target epoch. Files are then
published by atomic rename and fsynced directory updates. SQL and filesystem are **not atomic**.

At an interruption, preserve current/next files and the journal in private custody. A mismatch
refuses a different ceremony. Retry only the identical command, ordered receipt IDs, paths and
old proof: constrained same-operation committed-state inspection can complete publication and
receipt delivery without designating again, refreshing authority, or reactivating old material.
A partial/unparseable uncommitted file refuses and requires reviewed private reconciliation;
never discard it or change generation blindly. The 0600 security receipt is durable before
nonce/journal cleanup and stdout. If stdout is lost after cleanup, read that protected receipt;
a new CLI replay refuses. Retire obsolete private bundles/journals only after reviewed handoff
and backup/escrow reconciliation. Receipt/stdout contain no proof, verifier, key or nonce.

Task 7 mounts only the implemented ordinary candidate possession routes and restores its full
route/dependency gate. Tasks 9/12 must evaluate dependent cancellation, resource cleanup and
future privileged notification fanout. Actual Owner choice, root offline material, independent
credential operation, external key/destination/ACK setup and Linux/VPS rehearsal stay separate
reviewed activation decisions at the final handoff.
---

## 14. Billing (paid plans)

Billing is **off** until you publish a `billingPolicy` version with `enabled: true`. Until then:

- the billing routes answer 404;
- the pricing page is "not found", and so are `/cancel` and `/withdraw`;
- the full site footer (on the landing and the legal pages) shows no pricing, cancel or withdraw link and no card
  marks; every legal link and the DB-IP credit stay;
- the legal notice (`/legal`) says paid plans are not available yet;
- Settings shows no subscription card;
- the site keeps its site-wide daily limit only.

Local mode never has billing at all. Spec: `docs/superpowers/specs/2026-09-29-paid-plans-and-payments-design.md`, with
the card payments of `docs/superpowers/specs/2026-10-05-netopia-payments-design.md` (NETOPIA Payments).

### 14.1 What you need before you start

- A NETOPIA Payments merchant account with a point of sale (POS) for the site, in the sandbox first. In NETOPIA's admin
  you find the POS signature (five groups of four characters) and you create the API key. NETOPIA also gives you the
  public key that proves its payment messages are genuine; it publishes one in its own shop plugins too.
- Recurring payments switched on for that account by NETOPIA (the monthly renewals charge the saved card).
- A Quaderno account and its API key (Business plan).
- A SmartBill account on the Platinum plan, with its API user and token.
- The company details, filled in (§14.7).
- The official NETOPIA, Visa and Mastercard artwork files (§14.7).
- Nobody but you ever sees a key. You type each key at the guided setup's hidden prompt yourself, and no agent reads it.

### 14.2 The guided setup and the check command

All billing settings and key files are entered with one guided command, run as root. It asks for each value one at a
time, in plain words, and says where to find it. It has four sections, `netopia`, `quaderno`, `smartbill` and
`owner-email`; run them all at once, or one by name.

```sh
bash /opt/debateai/dialectical-engine/deploy/vps/billing-setup.sh
```

What it asks, and what it does with each answer:

- **NETOPIA:** test (sandbox) or live, which sets `NETOPIA_API_BASE_URL` to `https://secure-sandbox.netopia-payments.com`
  or `https://secure.netopia-payments.com/api`; the POS signature (`NETOPIA_POS_SIGNATURE`); the API key, at a hidden
  prompt, into `/etc/debateai/api/billing/netopia-api-key` (`NETOPIA_API_KEY_PATH`); and NETOPIA's public key, into
  `/etc/debateai/api/billing/netopia-ipn-keys.pem` (`NETOPIA_IPN_KEYS_PATH`). For the public key, paste the block or
  blocks NETOPIA gave you (an empty line ends the paste), or choose the key NETOPIA publishes in its shop plugins, which
  this kit carries as `deploy/vps/netopia/published-ipn-key.pem`. The script prints the fingerprint of every key it
  writes; the published key's begins with `eeba3b06`. Check that fingerprint with NETOPIA before you choose it: a wrong
  key means no payment message is ever accepted.
- **Quaderno:** its API address (`QUADERNO_API_BASE_URL`, the sandbox address while testing) and the API key, at a
  hidden prompt, into `/etc/debateai/api/billing/quaderno-api-key` (`QUADERNO_API_KEY_PATH`).
- **SmartBill:** its API address (`SMARTBILL_API_BASE_URL`, as `docs/architecture/smartbill-api-facts.md` records it),
  the invoice series agreed with the accountant (`SMARTBILL_SERIES`), then the API user (the email address you sign in
  to SmartBill with, shown as you type) and, at a hidden prompt, the API token. The setup saves the two as one line,
  `user:token` (the user, a colon, the token), into `/etc/debateai/api/billing/smartbill-credentials`
  (`SMARTBILL_CREDENTIALS_PATH`).
- **The owner's address:** where the quarterly tax summary and every owner email go, into
  `/etc/debateai/api/billing/owner-report-email` (`OWNER_REPORT_EMAIL_PATH`). It is not a secret, so you see what you type.

A key never appears on screen, on a command line, in shell history or in an editor's temporary copy. Each key file is
one line, mode `0600`, owned by `debateai-api`, in the `0700` folder `/etc/debateai/api/billing` (§3 "The key-file
contract"). The public-key file is different on purpose: it is owned by root, mode `0644`, and the API's own user can
never write it, because whoever could change it could forge payment messages. The plain values go into one block of
`/etc/debateai/api.env`, between the lines `# >>> billing settings (billing-setup.sh) >>>` and
`# <<< billing settings <<<`. The script replaces only that block, keeps a dated copy of the file before it changes
it, and turns any line outside the block that sets the same setting into a comment with a note, because systemd would
use the later one. That copy keeps the owner and mode the file had; on a host that once had the older layout, that
owner is `debateai-api`. To put a copy back by hand, install it as a new root-owned file and rename it, as §3's fix-up
line does, then read it through with `sudoedit` (NV-52). Do not `cp -p` or `mv` the copy itself, which would bring its
owner back. The command, in prose:
`install -m 0640 -o root -g debateai-api /etc/debateai/api.env.bak-STAMP /etc/debateai/.api.env.restore && mv -f /etc/debateai/.api.env.restore /etc/debateai/api.env`,
with STAMP the copy's own suffix. Before its first question it refuses with `BILLING_SETUP_UNSAFE_FOLDER` unless
`/etc/debateai/api`, and `/etc/debateai/api/billing` if it exists, is a real folder (not a link) owned by `debateai-api`, as §3 lays them
out. Put them back as §3 says; a link there can be planted by the API's own user, so first find out how it got there.
A key file that exists is never replaced unless you ask for its section by name with `--replace`:

```sh
bash /opt/debateai/dialectical-engine/deploy/vps/billing-setup.sh --replace netopia
```

The setup ends by running the check command. Run it yourself at any time, as the API's own user with the API's
settings, billing on or off:

```sh
systemd-run --pipe --wait --collect --uid=debateai-api --gid=debateai-api --property=EnvironmentFile=/etc/debateai/api.env --working-directory=/opt/debateai/dialectical-engine /usr/bin/pnpm billing:check
```

It prints one line per item, a tick or a cross and a plain sentence: every billing setting present and well formed,
and whether it means the sandbox or live; every key file there, one line, with the right mode and owner; the public-key
file owned by root, every key in it readable and long enough, its fingerprint, and whether it is NETOPIA's published
key; whether NETOPIA accepts the API key (one status read of an order that does not exist: nothing is charged); whether
the notify address reaches the API's notify route without a redirect (§14.5: it posts one empty, unsigned message, which
the route answers "try again" and the API's journal logs as `billing.notice.unverified` with `NOTICE_HEADER_MISSING`;
a `404` means the API does not serve the route yet); the published register version's billing members (§14.4); and
whether the company details are still in square brackets (§14.7). It never prints a key. Restart the API after any
change:

```sh
systemctl restart debateai-api@$label
```

**A renewal NETOPIA refused because of our own setup waits for you.** NETOPIA allows only 3 tries a day on a saved
card, so when it refuses a renewal for our API key or a setting of our account (O3 `CHARGE_CREDENTIALS_REFUSED` or
`CHARGE_CONFIGURATION_REFUSED`), the site does not try that renewal again by itself. The person keeps the plan for 72
hours from the renewal date (for a payment retry, until the grace period ends, 8 days after the first failed payment);
after that the paid features pause until the renewal goes through. Fix the cause as the
O3 says (the key with `--replace netopia` above and a restart, or the setting in NETOPIA's admin), run the check
command until every line shows a tick, then run this, which sends every renewal held like this once more:

```sh
systemd-run --pipe --wait --collect --uid=debateai-api --gid=debateai-api --property=EnvironmentFile=/etc/debateai/api.env --working-directory=/opt/debateai/dialectical-engine /usr/bin/pnpm billing:renewal-resume
```

It prints `Sent again: <n> held renewal(s) will each be tried once more within a minute (later if that card was already
tried twice in the last 24 hours).`, or `Nothing to resume: no
renewal is waiting for you.` when none is held, so running it twice sends nothing twice. Each renewal released gets a
fresh 24 hours: one released after its 72 hours is still sent, and its paid features come back once it is paid. A
`Busy:` line means some renewals were being worked on at that moment: run it again a minute later. If NETOPIA refuses
again, you get a new O3 and the renewal waits again. While any renewal waits for you, the daily owner job reminds you
(O3 `RENEWAL_HELD`, with both commands) every third day, and every day in the last 3 days before one can no longer be
sent: the resume command reaches a renewal only in the 30 days after it was made. One older than that is not sent any
more; the tax summary lists it with the payments to check (`PAYMENT_UNSETTLED`).

The company's tax codes are not `api.env` settings. In `COMPANY` (`apps/ui/lib/legal/pages.ts`), fill `cui` with the
CUI as digits only, never with `RO`, and `vat` with `{ kind: "registered", number: "RO…" }`, the RO VAT code (`RO`
followed by the same digits). Copy the same values into `SELLER_COMPANY` (`packages/billing-core/src/company.ts`) in
the same commit. The legal notice shows them on two rows, and every Romanian invoice carries one of them. Until the
CUI is filled, the API refuses to switch billing on with `BILLING_COMPANY_FACTS_UNVERIFIED:cui`. If SmartBill wants
the RO form (row 16 of `docs/architecture/smartbill-api-facts.md`), it also refuses with
`BILLING_COMPANY_FACTS_UNVERIFIED:vat` until the VAT code is filled. Every billing email prints the company's name,
registered office and general email address, so the API also refuses while one of them is still in square brackets:
`BILLING_COMPANY_FACTS_UNVERIFIED:legalName`, `:registeredOffice` or `:emails.general`. §14.7 says how.

Three more settings billing relies on are **already** in `api.env`, because the API has refused to start without
them since the Terms records and the country gate arrived. Check them; do not add them twice:

- `RECORDS_KEY_PATH`: the records key from §3. It keeps acceptance, billing and location evidence readable for 10
  years, and it seals every saved card, so the nightly backup escrows it as the sixth secret in the same envelope as
  the other five (§9). The restore drill proves it with the line `RESTORE_DRILL_RECORDS_KEY bytes=32`; confirm that line
  once, as §9's owner step says, before billing goes on. The API refuses to start without the key, and with
  `RECORDS_KEY_PATH_MUST_BE_SEPARATE` if it points at another key's file.
- `GEOIP_COUNTRY_DB_PATH` and `TOR_EXIT_LIST_PATH`: the two country files of §14.3. A hosted API refuses to start
  without them (`GEOIP_PATHS_REQUIRED`).

Billing needs no address setting of its own. NETOPIA's return address (`/checkout/return`), its notify address
(§14.5) and every emailed link (`/cancel`, `/terms`, `/settings`, `/settings/card`, `/pricing`) are built from
`PUBLIC_APP_URL`, the site address `api.env` already carries for the sign-up emails.

What the API does at start with these settings:

- Billing on: it refuses to start if any billing setting is missing, and prints `BILLING_CONFIGURATION_INCOMPLETE:`
  followed by the setting's name. The same code with no name means the published register version lacks
  `countryPolicy` (§14.8). It also refuses with `BILLING_REQUIRES_ENVELOPE_MEMBERS` if the published
  `costEnvelopePolicy` lacks the three budget members: `admission_close_basis_points`, `finish_up_to_basis_points` and
  `waiting_line_per_person`.
- A NETOPIA address that is not one of NETOPIA's four is refused with
  `BILLING_CONFIGURATION_INVALID:NETOPIA_API_BASE_URL`, and a POS signature that is not five groups of four letters and
  digits with `BILLING_CONFIGURATION_INVALID:NETOPIA_POS_SIGNATURE`.
- A public-key file that is not owned by root, or that the API's user or anyone but root can write, is refused with
  `BILLING_IPN_KEYS_FILE_UNSAFE`; one whose keys cannot be read, or are shorter than 2,048 bits, with
  `NETOPIA_IPN_KEYS_INVALID`. Run the NETOPIA section of the setup again (with `--replace netopia`).
- Billing off, with all four NETOPIA settings present: the API starts in the **provider-only mode**. It serves only
  NETOPIA's notify address, for the sandbox tool and the small live test of §14.9, and every other payment message is
  stored and answered without any effect. The one other thing that runs is the daily cleanup of what those messages
  leave: a test order's saved card is revoked once it is a day old and deleted a day later, and NETOPIA's raw
  messages and the quarantine are deleted after 14 days (at each start, then once a day). Like billing on, it
  refuses to start with `BILLING_ADMISSION_UNSEALED` if the published register version does not seal the
  `billing_notify` admission scope. With only some of the four, it writes
  `"event":"billing.provider_only.incomplete"` (§14.8) and serves nothing of NETOPIA.
- A setting of the previous card processor still in `api.env` is ignored, and the API writes
  `"event":"billing.setting.retired"` naming it (never its value): delete that line. The website does the same for the
  previous card form's setting left in `/etc/debateai/ui.env` (`"event":"ui.setting.retired"`): delete that line too.

### 14.3 The country files

The country gate reads DB-IP's free country database and the Tor exit list.
§5 "Country data — the GeoIP and Tor refresh" installs them and enables their daily timer; billing needs nothing more.
Before switching billing on, check that the timer is listed and ran:

```sh
systemctl list-timers debateai-geoip-refresh.timer
```

DB-IP's free licence requires a credit link. The full site footer carries it on the landing, on every legal page and
on every billing page, with the exact text "IP Geolocation by DB-IP", linking to db-ip.com. Do not remove it.

### 14.4 Publishing the billing settings

The hosted register file (§11) has four billing members:

- `billingPlans`: the prices and monthly credits. Required (R22 decision 18): the real limits live only in your file on
  the server;
- `billingPolicy`: `enabled`, the retry days and the withdrawal days. Never shorten `dunning_retry_days` while any plan
  is PAST_DUE (a spent dunning then ends at once, before the retry date its last email promised);
- `countryPolicy`: each country's two switches (left out, that version has no country gate at all, and billing
  cannot be switched on);
- `taxAuthorities`: where each tax is paid, for the summary.

The kit's example (`deploy/vps/register/hosted-register.example.json`) carries `billingPlans` and `billingPolicy`
with made-up limits and billing **off**: copy those two into `/etc/debateai/register/hosted-register.json` and write your
real limits over the made-up ones. It
also carries `taxAuthorities`, equal to the code-owned text; copy that member only to correct the text (the register
README's `taxAuthorities` row says what carrying it costs). `countryPolicy` is not in that example: it lives in
`deploy/vps/register/country-policy.example.json`, and goes into the hosted file only once every condition of §5
"Country data" holds (go-live lines 27–30).

**Your price list (Part C).** Every plan has a price in USD, EUR and RON, and `currency_by_country` says which one each
buyer pays, by the country of the billing address: RON for Romania, EUR for the other 26 EU countries and Norway,
Iceland, Liechtenstein, Switzerland and the United Kingdom, USD for everyone else. Set your prices in `net_prices`
(micro-units: 100 lei is `100000000`; whole bani or cents only), keep `credit_currency` at `USD`, dry-run, publish, pin,
restart. A subscription keeps its currency and its price for good; a new price list or a changed country reaches only
new subscriptions. `pnpm billing:check` shows a cross while the published plans are the engine's own row or still carry
its placeholder EUR and RON prices, as a copy of the kit's example does.

Then, inside a migrator window (§4 steps 2 and 5), check and publish:

```sh
# Removed, see the notice at the top of this guide: pnpm register:publish-hosted --dry-run --file /etc/debateai/register/hosted-register.json
```

```sh
# Removed, see the notice at the top of this guide: pnpm register:publish-hosted --file /etc/debateai/register/hosted-register.json
```

Copy the printed `REGISTER_VERSION=` line into both `api.env` and `runner.env`, then restart both. Every change
below is the same: edit the file, dry-run, publish, pin, restart. A published version is never edited. On this
host "pin, restart" is a new release with that version (§5 "A new register version is a new release").

**A price change reaches only new subscriptions.** Each subscription keeps the net price it was sold at (its
`recurring_net_micros`) and renews at that price plus the current tax. So a `billingPlans` version with a new price
reaches only new subscriptions; existing subscribers keep their price until a price-change command with the 30 days'
notice of Terms §12 exists (it is not built yet).

#### Upgrading to Part C (migration 0113)

> Order: §5 "Side-by-side upgrades": the new checkout is the new release's folder, and this section's pin and restart lines mean that order's steps 3 and 9 to 12 (§5 "A new register version is a new release"). This section adds only what this release needs.

Part C prices every plan in RON, EUR and USD at once. Its migration `migrations/0113_billing_price_currencies.sql` adds
each quote's currency and lets a charge be in RON or EUR as well as USD; Part C's code writes and reads that currency,
and the API does not check the schema when it starts, so the migration must be applied before either service starts on
this code. The engine also refuses to start on a register version whose `billingPlans` has one price per plan
(`BILLING_PLANS_INVALID`). A host that runs an earlier release does these, in this order, in one sitting:

1. **Put the new checkout in place**, with its dependencies installed, and restart nothing yet.
2. **Open the migrator window** (§4 step 2).
3. **Migrate**: `pnpm db:migrate`. It applies `migrations/0113_billing_price_currencies.sql` and any other pending
   forward step, in order (on a host older than them, dev's 0110, 0111 and 0112 come first).
4. **Run `hardening.sql`** (§4 step 3).
5. **Close the window** (§4 step 5).
6. **Publish the v2 `billingPlans`**: rewrite the hosted file's `billingPlans` in the new shape (your price list,
   above; or remove the member to seal the engine's own row), then dry-run and publish with the two commands above.
   The publish runs inside a migrator window (§4 steps 2 and 5): open one again for it, or do this step before
   closing the window in step 5.
7. **Pin it**: copy the printed `REGISTER_VERSION=` line into both `api.env` and `runner.env`.
8. **Restart both**, with `unfinished` at 0: `systemctl restart debateai-api@$label debateai-runner@$label`.

**Rolling back** past Part C: before restarting the older code, pin the register version it ran on (the one you
replaced) in both `api.env` and `runner.env`, because the forward migration stays applied and older code refuses a v2
version (`BILLING_PLANS_INVALID`). The applied 0113 is harmless to older code while billing is off.

### 14.5 NETOPIA's message

After each payment NETOPIA posts a signed message to the site. NETOPIA needs no notification setting in its admin: the
address travels with every payment, built from `PUBLIC_APP_URL` as `https://dezbatere.ro/api/v1/billing/netopia/notify`
(your site's own address when it is not dezbatere.ro). The message travels the normal `/api/*` path through Caddy, so
Caddy needs no change. NETOPIA does not follow a redirect, so `PUBLIC_APP_URL` must be the site's exact public address
(the right scheme, no `www.` the site redirects away from); the check command tests it (§14.2).

**How the site trusts it.** The site accepts a message only when it is signed by a key in
`/etc/debateai/api/billing/netopia-ipn-keys.pem`, names this site's POS signature, and matches its own bytes. A message
that passes is stored (with the card the payment saved, if any) before the answer goes back, and its payment is then
checked against NETOPIA's current status, so the order in which messages arrive never matters.

**What the address answers.**

- `200` with `{"errorType":0,"errorCode":0,"errorMessage":"OK"}` once it has stored a message that passed, and again
  for the same message sent twice;
- `503` (try again) for a message that did not pass, and when the database could not store it; NETOPIA then sends it
  again later;
- `429` when one address sends more messages that do not pass than its budget allows (the `billing_notify` row).

A message that does not pass is never answered OK, because NETOPIA sends a saved card only once: if the public key were
wrong, an OK would lose every card of that time. Instead, when the message could be NETOPIA's, it is kept for 14 days
in a quarantine, and every kept message is checked again at every start of the API, so a corrected key (the setup's
`--replace netopia`, then a restart) recovers it. At most 64 such messages about one payment are kept in 14 days, 64
about one person's payments a day, and 2,000 messages or 32 MiB a day in all; a payment's first kept message, and any
message carrying a saved card, is never refused for the last two. An identical copy is kept once, and a message naming
no payment of ours is not kept. With billing on, a message that names one of our open payments
emails you at once (O4, at most one an hour) with the reason, the time and the charge reference; check the key with the
check command. The owner summary (`pnpm billing:tax-summary`, **The tax summary** in §14.8) counts the kept messages by
the day they arrived, and every message that does not pass writes the journal line `billing.notice.unverified` (§14.8).

**When the database cannot store a message that passed.** NETOPIA sends the saved card only in its first message about
a payment; the copies it sends again (5 of them, 5 minutes apart) carry no card. So the API can keep such a message on
disk, sealed with the records key, and store it later: at its next start and every 10 minutes, it checks each kept
message again with its current keys, stores it, and deletes the file; a file it cannot read or check is deleted after
14 days. NETOPIA is still answered `503`, so its copies keep coming as before. To switch this on (once, on the server,
from the checkout as in §5), run these in order:

```sh
install -d -m 0700 -o debateai-api -g debateai-api /var/lib/debateai/api/billing-notice-spool
stat -c '%a %U %G %n' /var/lib/debateai/api/billing-notice-spool
install -m 0644 deploy/vps/systemd/debateai-api@.service /etc/systemd/system/
systemctl daemon-reload
systemctl show -p ReadWritePaths debateai-api@$label
grep -q '^BILLING_NOTICE_SPOOL_PATH=' /etc/debateai/api.env || printf '\nBILLING_NOTICE_SPOOL_PATH=%s\n' /var/lib/debateai/api/billing-notice-spool >> /etc/debateai/api.env
grep -c '^BILLING_NOTICE_SPOOL_PATH=' /etc/debateai/api.env
systemctl restart debateai-api@$label
```

`stat` prints `700 debateai-api debateai-api`. `systemctl show` must list `/var/lib/debateai/api/billing-notice-spool`
(with a leading `-`): the unit installed before this release does not let the API write there, and then the API refuses
to start with `BILLING_NOTICE_SPOOL_PATH_INVALID`. The `printf` line starts on a new line and adds nothing when the line
is already there, so the last `grep` prints `1`. Without the line the API works as before and writes one
`billing.notice.spool_off` line at each start; with a path that is not a folder the API can write, it refuses to start
with `BILLING_NOTICE_SPOOL_PATH_INVALID` (create the folder, or remove the line, then restart). The private test site
(v3-preview) runs from the preview kit, not this unit: its steps are `deploy/preview-release/v1/README.md` H9.

**When the whole site is down.** The spool cannot help when the API itself (or the server) is down: then nothing
answers NETOPIA, and after its 5 copies (about 25 minutes) a first payment's card code is gone. The alarm in
`deploy/notify-alarm/README.md` knocks on this address every 5 minutes and has an outside service (Healthchecks.io)
email you when it stops answering, or when the knocks stop reporting. Set it up the day billing goes on (go-live row
75).

### 14.6 Switching a country's payments on

A country in the "pay off until the tax registration is done" group opens like this:

1. Register for tax there.
2. In the file's `countryPolicy.countries`, set that country's `pay` to `true` and its `reason` to `OFFERED`.
3. Publish as in §14.4.

Signing up stays as it was. A country can never have `pay: true` with `signup: false`; the publish refuses it.

**Opening a region.** Some regions of an open country stay closed for payment until the company registers for tax
there: for example Maryland (`US-MD`), Saskatchewan (`CA-SK`) or the Canary Islands (`ES-CN`). They are listed in
`countryPolicy.regions`; the full launch list is in `deploy/vps/register/README.md`, "Closing payment in a region".
People there can sign up and use Free; only paying is refused. To open one:

1. Register for tax there.
2. In the file's `countryPolicy.regions`, delete that region's entry. (Ohio, `US-OH`, is closed for business buyers
   only; deleting its entry opens it for them too.)
3. Publish as in §14.4. The new version replaces the old one; a sealed version is never edited.

Tennessee (`US-TN`) and Mississippi (`US-MS`), reason `TERMS_EXCLUDED`, are not tax regions: the Terms exclude them. Keep their entries while they do.

The publish refuses a region id the code does not know, and a region entry with `signup` or `blocked`: a region
never closes sign-up.

### 14.7 The company details and the card marks

**The company details.** The legal notice (`/legal`), the footer, the invoices and every email use the company
details (name, registered office, trade register number, CUI, VAT, share capital, the person responsible, phone,
emails) from **one place**: the `COMPANY` constant in `apps/ui/lib/legal/pages.ts`. The values in square brackets are
blanks. They stay visible on the site until you fill them in.

- Fill `cui` with the CUI as digits only, never with `RO` (the legal notice shows it on its CUI row).
- The company is VAT-registered, so replace `[RO…]` in `vat: Object.freeze({ kind: "registered", number: "[RO…]" })`
  with the RO VAT code: `RO` followed by the same digits (the legal notice's VAT row). Every Romanian invoice carries
  one of these two codes.

The API and the emails cannot read the website's files, so they read one copy of these details: `SELLER_COMPANY` in
`packages/billing-core/src/company.ts`. Copy every value you change into it, exactly as you wrote it in `COMPANY`,
and commit both files together. Then run the two checks below from the `dialectical-engine` folder. The first fails
when the copy differs from `COMPANY` or the CUI carries `RO`; the second when the emails would print anything else:

```sh
pnpm exec vitest run tests/unit/billing-seller-company.test.tsx tests/unit/mail-company-facts.test.tsx
```

Until the CUI is filled, the API refuses to switch billing on with `BILLING_COMPANY_FACTS_UNVERIFIED:cui`. If SmartBill
wants the RO form (row 16 of `docs/architecture/smartbill-api-facts.md`), it also refuses with
`BILLING_COMPANY_FACTS_UNVERIFIED:vat` until the VAT code is filled. Every receipt and the model withdrawal form print
the company's name (`legalName`), its registered office (`registeredOffice`) and its general email address
(`emails.general`), so until each is filled the API refuses with `BILLING_COMPANY_FACTS_UNVERIFIED:legalName`,
`BILLING_COMPANY_FACTS_UNVERIFIED:registeredOffice` or `BILLING_COMPANY_FACTS_UNVERIFIED:emails.general`.

**NETOPIA's mark and the card marks.** NETOPIA's shop approval asks for NETOPIA's own mark beside the Visa and
Mastercard marks, in the footer and on the checkout (under its Continue button). Their official files are never in the
repository or a release folder: the repository is public, the brands' terms forbid redistributing their artwork, and a
release folder must equal git exactly. Root keeps them in `/etc/debateai/payment-marks/` as `netopia.svg`, `visa.svg`
and `mastercard.svg`, and Caddy serves them at `/payment-marks/<name>.svg` (§6).

On the public server, as root, create the folder once with
`install -d -m 0755 -o root -g root /etc/debateai/payment-marks`. Then copy each official file in, for example
`install -m 0644 -o root -g root <file> /etc/debateai/payment-marks/visa.svg`, where `<file>` is the official file
you received. Do the same for `/etc/debateai/payment-marks/mastercard.svg` and
`/etc/debateai/payment-marks/netopia.svg`. Once §6's rule is live, Caddy serves a file as soon as it is there, with
no restart. Run §6's check for each file (with its own name in place of `visa.svg`), and add a name to
`PAYMENT_MARKS_AVAILABLE` below only once its check prints `200` as the first field.

Then tell the website which marks to show: add one line to `/etc/debateai/ui.env` that names the marks whose files are
in the folder, separated by commas, for example `PAYMENT_MARKS_AVAILABLE=visa,mastercard`. The website reads this line
only when it starts. So restart the current release's website (`systemctl restart debateai-ui@$label`, §5 "The
current release"; its pages wait a few seconds while it starts), or let the next release pick the line up. Then look
at the footer of any page and at the checkout.

A name in the line whose file is not in the folder shows a broken image, so copy the file in first and add its name
after. The order of the names does not matter: the footer and the checkout always show NETOPIA's mark first, then
Visa and Mastercard. When NETOPIA's official logo arrives, copy it in as `netopia.svg`, then add `netopia` to the
line (`PAYMENT_MARKS_AVAILABLE=netopia,visa,mastercard`) and restart the website as above. All three must show before
NETOPIA checks the site (go-live rows 17 and N-23).

**On the test site** the folder is `/etc/debateai-v3-preview/public/payment-marks/`. The preview release guide
(`deploy/preview-release/v1/README.md`, section "Payment marks: the files and Caddy's rule") has the steps: PM1 copies
the files in, PM2 adds Caddy's rule, and SB5b adds the line to the new release's own ui file. Never add the line to
the ui file of a release older than T+1 (the guide's "Side-by-side release (from T+1)"): its website would refuse to
start.

**What NETOPIA checks on the site before it approves the shop.** NETOPIA looks at the live site (or at the test
server, if it agrees: go-live row N-26) before it lets the POS take real payments. Make sure each of these is there and
true:

- NETOPIA's mark and the Visa and Mastercard marks (above), and the sentence on the checkout that payment happens on
  NETOPIA Payments' secure page;
- the consumer-protection link the law asks for: ANPC's dispute resolution badge (SAL), which the footer of every page
  shows and links to ANPC's page (`https://anpc.ro/ce-este-sal/`). Its artwork is in the repository at
  `apps/ui/public/consumer-protection/anpc-sal.png`, so nothing needs copying. The EU's online dispute platform (SOL)
  closed on 20 July 2025, so the site deliberately does not link it;
- the Terms (prices, the monthly renewal, the 14-day withdrawal), the Privacy Policy naming NETOPIA Payments, and the
  cancellation rules, each reachable from every page;
- the company details on the legal notice (above);
- proof that you own the domain, as NETOPIA asks for it.

**The Terms archive.** Every published Terms and Privacy version is kept, by its fingerprint, under
`apps/ui/legal/archive/` (one folder per language). A change to either text is made in English first; before a
release, every language the release offers (`RELEASE_LEGAL_LOCALES` in `apps/ui/scripts/generate-legal-data.mjs`:
all 35 languages of the site since 24 November 2026) is translated from the current English text and recorded
in `apps/ui/legal/translated-from.json`, and `pnpm run generate:legal:archive` adds the file for each current text of
those languages. `pnpm run legal:release-check`, which step 2 of an upgrade runs before the build, refuses a release
until both are done and names each of those languages that lags. A language taken out of that list keeps its text in
the repository, neither checked nor archived.
Never delete or edit a file there: each is a version someone accepted, and the confirmation email attaches the
version the person accepted from there, even after the Terms change. The site lists them at `/terms/versions` and
`/privacy/versions`, as both documents promise, and shows each one at its own address. One exception, by the owner's decision
of 24 December 2026: texts numbered 1.0 that a newer 1.0 text replaced are no longer there ("Changed texts that stay version
1.0" in `deploy/preview-release/v1/README.md`).

### 14.8 Switching billing on, the tax summary, and disputes

**Switching billing on.** Before this, make sure:

- every row of the go-live checklist from 13 to 77 is proven (its last column holds the proof), the void rows (20, 40
  and 46) excepted. Some proofs can be read only after the switch-on: they are proven right after it, and their Proof
  cells are filled then. These are parts of four rows' "How to prove it" cells: row 17, the footer of `/pricing` on the
  live site; row 18, the API's start with billing on; row 19, the first real payment's message; row 23, the check run
  again after the publish;
- among them, NETOPIA's written approval of the shop for AI subscriptions, with recurring payments switched on (go-live
  row 14);
- the small live test, with billing off, passed on this host (§14.9, "The small live test, with billing off"; go-live
  row 69);
- the sandbox run of §14.9 passed, on its own throwaway server, never on this host.

**Going from NETOPIA's sandbox to live on the same host.** Skip this if this host never ran with the sandbox address
`https://secure-sandbox.netopia-payments.com` (or `https://secure.sandbox.netopia-payments.com`).
**Never take this path on a host that has ever run with `BILLING_STAGE_CLOCK_OFFSET_DAYS`** (the sandbox run of §14.9
sets it, which is why that run has a server of its own). Such a host holds billing rows and queued jobs dated up to a
month ahead, and once it pointed at live those jobs would wait and then run against the live services. Destroy that
server instead (§14.9, step 8), and go live on a host whose billing clock never moved. The API refuses to start
pointed at live while any billing row or open billing job is dated more than one day ahead, and prints
`BILLING_RECORDS_DATED_AHEAD` with two counts (`rows=` and `jobs=`). That is only a safety net: a month after such a
run nothing is ahead any more, so the check cannot replace this rule.

The path is for a host that used NETOPIA's sandbox on the real clock only, for example a quick look at the checkout
before go-live. The sandbox and live are two separate NETOPIA systems, and the live site never renews a sandbox plan,
so a sandbox plan left open would stay active for ever. So, while the host still points at the sandbox:

1. Sign in as each sandbox test account and cancel its plan in Settings (or withdraw it, within 14 days). A cancelled
   plan whose month has not ended yet is fine: it is never renewed.
   If a sandbox withdrawal was handed to you (the quarterly summary lists it as `WITHDRAWAL_BY_OWNER`), settle it now,
   while the host still points at the sandbox, with `pnpm billing:withdraw --owner ... --refund ... --dashboard ...`
   (see "A withdrawal sent by email or on the model form" below).
   After the switch the command refuses a sandbox plan (`NOT_SUBSCRIBED`), and the summary would list it for ever.
2. Wait until every sandbox charge has an outcome, and every refund, invoice and credit note a sandbox charge queued
   has run. The payment checks run every few minutes, and the status reads of §14.8's journal table find a charge
   whose message never came.
   An invoice or credit note that keeps failing is tried again after 1 minute, 5 minutes, 30 minutes, 2 hours and 12 hours, and then given up.
   A payment check is given up after at most about 31 hours.
   A refund handed to you in the sandbox (O2_REFUND_DUE) stays open until you record it: refund it in the sandbox admin and record it, as **A refund handed to you** below says, before the switch.
3. Check that all three of these print 0:

```sh
sudo -u postgres psql -d debateai -c "SELECT count(*) AS open_sandbox_subscriptions FROM billing.subscription_latest_v s JOIN billing.subscription_event c ON c.subscription_id = s.subscription_id AND c.kind = 'CREATED' WHERE jsonb_extract_path_text(c.data, 'payment_environment') = 'sandbox' AND s.kind NOT IN ('ENDED', 'WITHDRAWN', 'ERASURE_STOPPED', 'CANCEL_REQUESTED')"
```

```sh
sudo -u postgres psql -d debateai -c "SELECT count(*) AS open_sandbox_charges FROM billing.charge c WHERE c.payment_environment = 'sandbox' AND NOT EXISTS (SELECT 1 FROM billing.charge_event f WHERE f.charge_id = c.charge_id AND f.kind IN ('SUCCEEDED', 'FAILED')) AND NOT EXISTS (SELECT 1 FROM billing.subscription_latest_v s WHERE s.subscription_id = c.subscription_id AND s.kind IN ('ENDED', 'WITHDRAWN'))"
```

```sh
sudo -u postgres psql -d debateai -c "SELECT count(*) AS open_sandbox_jobs FROM billing.outbox j WHERE j.done_at IS NULL AND j.dead_at IS NULL AND EXISTS (SELECT 1 FROM billing.charge c WHERE c.payment_environment = 'sandbox' AND (c.charge_id = jsonb_extract_path_text(j.payload, 'charge_id') OR c.charge_id = j.ref))"
```

The third counts the sandbox jobs still queued: the refunds, invoices and credit notes of sandbox charges, and the
payment checks that name a sandbox charge. Once the host points at live, the live site would take such a job. It
would end it without calling any service
(the site refuses a refund, invoice, credit note or payment check of another payment system),
but the start-up check below still refuses to start while any is left, so the switch is never made with sandbox work
waiting.

4. Only then move every billing setting and key from the sandbox to live, in one sitting, with the guided setup: its
   NETOPIA section with `--replace netopia` (choose live, then the live POS signature, the live API key and NETOPIA's
   live public key), and its Quaderno section with `--replace quaderno` (Quaderno's live address and live key). If the
   SmartBill line holds a dummy (a host that copied §14.9's settings has `https://smartbill.invalid` there), run the
   SmartBill section with `--replace smartbill` too. Each run of the setup ends with the check command. After the
   NETOPIA run alone, one line shows an expected cross, `BILLING_LIVE_SANDBOX_INVOICER_REFUSED` (Quaderno is still the
   sandbox), until the Quaderno run, and the SmartBill run when it is needed; after the last run every line must show a
   tick, apart from the one cross that **Read the settings back before switching on** allows. Pointed at live beside
   Quaderno's sandbox or a `.invalid` SmartBill address, the API refuses to start with
   `BILLING_LIVE_SANDBOX_INVOICER_REFUSED`. With a sandbox key left in place, every checkout is refused
   (`billing.payment.credentials_refused` in the journal) or every price quote fails.

```sh
bash /opt/debateai/dialectical-engine/deploy/vps/billing-setup.sh --replace netopia
```

```sh
bash /opt/debateai/dialectical-engine/deploy/vps/billing-setup.sh --replace quaderno
```

Only when the SmartBill line holds a dummy:

```sh
bash /opt/debateai/dialectical-engine/deploy/vps/billing-setup.sh --replace smartbill
```

```sh
systemctl restart debateai-api@$label
```

The API checks this itself at start-up: pointed at live while a sandbox plan, charge or queued job is still open, it
refuses to start and prints `BILLING_OTHER_SYSTEM_RECORDS_OPEN` with the three counts. The first query can count a
cancelled plan that had a later event (a card change, say) as open; the start-up check has the last word. If it
refuses, put the sandbox values back (`--replace netopia` again), restart, close what is left, and try again.

It also refuses the other way round: pointed at the sandbox, with billing on, while a live plan has not ended, it
prints the same code, with the number of live plans after `subscriptions=`. Never cancel or end those plans to get
past it: they are live customers. Put the live values back (the NETOPIA section with `--replace netopia`, choosing
live, and the Quaderno and SmartBill sections too if you changed them), restart, and run the sandbox only on its own
server (§14.9).

The sandbox plans and charges stay in the database, but they never count as sales:
the quarterly tax summary and its email read only live charges.

**Read the settings back before switching on.** On every host, the same-host path or not, read back the billing
lines and the key files' dates on the day (go-live row 23). The NETOPIA address must be a live one
(`https://secure.netopia-payments.com/api` or `https://secure.mobilpay.ro/pay`), the POS signature the live POS's, as
NETOPIA's live admin shows it, and the invoicers' addresses the live ones. Each key file must have been written for
live: after the host's last use of the sandbox, if it ever had one. The `grep` line prints the setting lines; the
`stat` line prints each key file's last change, owner and mode, never its content; the check command must show a tick
on every line, with one exception. Until the version that switches billing on is published, the one cross allowed is
the `countryPolicy` line ("has no countryPolicy row"), when that member arrives with that version (below). Then run
the check command again right after that publish, once its `REGISTER_VERSION=` line is in `api.env` (the check reads
the version `api.env` names): every line must then show a tick.

```sh
grep -E '^(NETOPIA_API_BASE_URL|NETOPIA_POS_SIGNATURE|QUADERNO_API_BASE_URL|SMARTBILL_API_BASE_URL)=' /etc/debateai/api.env
```

```sh
stat -c '%y %U %a %n' /etc/debateai/api/billing/netopia-api-key /etc/debateai/api/billing/netopia-ipn-keys.pem /etc/debateai/api/billing/quaderno-api-key /etc/debateai/api/billing/smartbill-credentials
```

```sh
systemd-run --pipe --wait --collect --uid=debateai-api --gid=debateai-api --property=EnvironmentFile=/etc/debateai/api.env --working-directory=/opt/debateai/dialectical-engine /usr/bin/pnpm billing:check
```

**No paid question may be waiting when billing goes on.** Before you publish the version that switches billing on,
check that no question of a paid plan is waiting in line (the waiting line of the budget rule, §11), whatever the
state of its asker's account. The first number it prints must be 0:

```sh
sudo -u postgres psql -d debateai -c "SELECT count(*) AS waiting_premium, count(*) FILTER (WHERE account.state <> 'active') AS of_accounts_not_active FROM core.run_wait w JOIN core.run r ON r.run_id = w.run_id JOIN identity.\"user\" account ON account.owner_ref = COALESCE((SELECT e.owner_ref FROM core.run_ownership_event e WHERE e.run_id = w.run_id ORDER BY e.at_seq DESC LIMIT 1), CASE WHEN r.asker_id LIKE 'owner:%' THEN substr(r.asker_id, 7)::uuid END) WHERE r.plan_tier IS DISTINCT FROM 'free' AND NOT EXISTS (SELECT 1 FROM core.run_wait_start s WHERE s.run_id = w.run_id) AND NOT EXISTS (SELECT 1 FROM core.work_item f WHERE f.run_id = w.run_id AND f.state = 'FAILED') AND NOT EXISTS (SELECT 1 FROM serve.private_run_key_cleanup_intent i WHERE i.run_id = w.run_id) AND NOT EXISTS (SELECT 1 FROM serve.private_run_erasure_tombstone t WHERE t.run_id = w.run_id)"
```

It counts every signed-in person's question that waits in line, has neither started nor failed, and is not recorded
as Free. A question with no recorded plan counts as a paid one, as it does for the site. The second number counts the
questions of accounts that are being deleted or were frozen by the age check. A question of an account being deleted
leaves the count by itself when the deletion finishes, without ever starting. A frozen account's question never
starts, but stays counted. A question whose account or private debate was deleted is not counted, because it never
starts. §11's count of the line, `SELECT count(*) FROM core.run_waiting_v`, does not do here: it leaves out every
question of an account that is not active.

Why: while billing is off, the server takes the plan the browser sends, so a question can wait in line as a paid one.
At the first start with billing on, everyone is on Free, because nobody could pay before. Each such question would
then be ended at once (`RUN_SETUP_FAILED:PLAN_CHANGED`), and its asker would read "Your paid plan ended or was paused
while this question waited…", which is false for someone who never paid. If the count is not 0, wait for the line to
empty, check again, then publish. If only questions of accounts that are not active keep the count above 0, check
again later (for example the next day): a deletion under way finishes by itself. If the second number is still above
0, those questions belong to frozen accounts and never leave by waiting: do not switch billing on, and report the
case.

Run the same check again after the publish, just before you copy its `REGISTER_VERSION=` line into both files and
restart the two services (§14.4): a question can join the line in the minutes between. If it is not 0 then, pin
nothing yet: any restart, including systemd's own after a failure, starts the services on the version the files name.
Wait for the line to empty, check again, then pin and restart. Here, as everywhere on this host, pinning and
restarting is a new release with the published version (§5 "A new register version is a new release").

On a host without the band, you can instead publish the band (the three members of go-live line 13, with
`askRoomReads`, the room read's budget, which every version with the band needs) in the same version that switches
billing on: a host without the band takes no question into the line, so the count cannot grow between the check
and the restart. The count must still print 0.

Then set `billingPolicy.enabled` to `true` in the file and publish as in §14.4. The version that switches billing
on must also carry the `countryPolicy` member, from `deploy/vps/register/country-policy.example.json` with the
switches the owner ruled under go-live line 28 (go-live lines 27–30 hold by then). A dry run does not catch a missing
member: it opens no database. The publish then seals the version and refuses it: it prints
`HOSTED_REGISTER_NOT_BOOT_READY`, and `HOSTED_REGISTER_BOOT_CHECK_FAILED:BILLING_CONFIGURATION_INCOMPLETE` on its
error output. Pin nothing, add the member and publish again (§11). While billing is on, any version without
`countryPolicy` is refused the same way, so the country gate cannot be removed while billing is on. Also check that
the published `costEnvelopePolicy` has real per-run and daily ceilings. The site's daily ceiling protects the company: it must be
at least the expected daily spend of all subscribers. A first estimate is subscribers × day cap × 0.3; better, use
the figure measured after the first paid debates.

With billing on, read the API's start, not the runner's, as the proof that a Free debate's first call fits. The check
that one debate's arguing limit pays for its first call (`RUN_CEILING_BELOW_ONE_CALL`, "The boot check" under the cost
envelopes) is asked by both services. While a model scorecard is in force, the runner's own start-up check prices Free
over every configured model, because the runner never reads `billingPolicy`; with billing on, the API's start-up and
the publish price Free on the Free plan's models only. So they can refuse a version that the runner starts with.

After the first live payment, check that its message reached the site (go-live row 19). The query lists the newest
messages that named one of our own live charges and were applied (outcome `APPLIED`, which is written only with
billing on); `charge_ref` is our charge reference. The newest row must be that payment's, dated when it was made. The
small live test's messages name tool orders, never one of our charges, so they never show here. No row, or only rows
older than that payment, means its message did not reach the site: check `PUBLIC_APP_URL` and the public key with the
check command (§14.5):

```sh
sudo -u postgres psql -d debateai -c "SELECT n.received_at, n.order_id AS charge_ref, n.provider_status, n.payment_environment, o.outcome FROM billing.payment_notice n JOIN billing.charge c ON c.charge_id = n.order_id JOIN billing.payment_notice_outcome o ON o.notice_id = n.notice_id WHERE c.payment_environment = 'live' AND o.outcome = 'APPLIED' ORDER BY n.received_at DESC LIMIT 5"
```

**Stopping sales, and switching billing off.** These are two different things. Almost always, you want the first.

*To stop new sales,* publish a `countryPolicy` version that sets `pay: false` for every country, the default rule
included. Each such row needs a valid reason, such as `TAX_NOT_READY` or `NOT_OFFERED`. Leave every `signup` as it is,
and publish as in §14.4. Nobody can start a new plan then. Everything that looks after existing subscribers keeps
running: renewals, the price-change and yearly emails (M3, M4), cancel in Settings, the emailed cancel link,
withdrawal, NETOPIA's payment messages, refunds and the status reads. In plain words, one thing stops for them
too: upgrades and card changes are refused. So a subscriber whose card is failing cannot replace it, and after the
payment retries their plan ends and they move to Free.

*To switch billing off* (`billingPolicy.enabled: false`): **Switching billing off once plans are live is not
supported.** That is the owner's ruling of 3 October 2026 (P2-M41: unsupported, with a warning). Nothing in the code
refuses it, so this runbook is the only guard. Do it only with no live plan and no open billing job. On the same day,
check that all four of these print 0:

```sh
sudo -u postgres psql -d debateai -c "SELECT count(*) AS live_subscriptions FROM billing.subscription_latest_v WHERE kind NOT IN ('ENDED', 'WITHDRAWN', 'ERASURE_STOPPED')"
```

```sh
sudo -u postgres psql -d debateai -c "SELECT count(*) AS open_billing_jobs FROM billing.outbox WHERE done_at IS NULL AND dead_at IS NULL"
```

```sh
sudo -u postgres psql -d debateai -c "SELECT count(*) AS unsettled_owner_withdrawals FROM billing.subscription_event w WHERE w.kind = 'WITHDRAWN' AND jsonb_extract_path_text(w.data, 'refund_by_owner') = 'true' AND NOT EXISTS (SELECT 1 FROM billing.withdrawal_owner_settlement s WHERE s.subscription_id = w.subscription_id)"
```

```sh
sudo -u postgres psql -d debateai -c "SELECT count(*) AS open_owner_refunds FROM billing.charge_event r WHERE r.kind = 'REFUND_REQUESTED' AND r.payment_provider = 'netopia' AND r.amount_micros > 0 AND COALESCE((SELECT sum(d.amount_micros) FROM billing.charge_event d WHERE d.charge_id = r.charge_id AND d.kind = 'REFUNDED' AND COALESCE(d.refunds_transaction_id, d.provider_payment_id) = r.provider_payment_id), 0) < r.amount_micros AND r.payment_environment = 'live'"
```

The first counts every subscription that is not over yet: created, active (a pending cancel included), past due and
suspended. The second counts the refunds, invoices, credit notes, emails and payment checks still waiting. A refund
handed to you leaves that list once its O2_REFUND_DUE email is sent (**A refund handed to you**, below). The third
counts the withdrawals handed to you that you have not settled yet with `pnpm billing:withdraw --refund` (below): the
first count leaves them out, because a withdrawn plan is over, but their refund is still owed, and the jobs your
settlement writes would never run with billing off. The fourth counts the refunds handed to you that are not recorded
yet: a refund the site asked for on a NETOPIA payment whose recorded refunds do not add up to it yet. A refund a
dispute holds counts too, because it is owed again if the dispute ends for us. The fourth counts only what is owed to
real people. A sandbox refund is test money, and after the same-host move to live the live site refuses to record one
(`BILLING_REFUND_DONE_OTHER_PAYMENT_SYSTEM`), so the query leaves it out. A held refund whose dispute you recorded
lost is never owed (nothing is left to refund). A lost dispute writes nothing that closes it, so the refund stays in
this count for good. From then on, billing cannot be switched off this way: stop new sales instead. With billing off,
no reminder (O2_REFUND_REMINDER) and no status read would come for any of them. Only when all four are 0, publish the
version with `enabled: false`. If any of them is not 0, do not switch billing off: stop new sales instead (above), and
check again later.

Why they must be 0: with billing off, every billing route answers 404, including NETOPIA's payment messages, cancel,
the emailed cancel link and withdraw (a 14-day legal right), and no billing job runs. When billing comes back on, every
subscription whose period ended in between is charged at once, once for each missed period. A refund or a chargeback
NETOPIA reports while billing is off is found by the status reads only within 120 days of its payment, and a payment
only within 30 days. After that, you record it by hand.

**The tax summary.** The owner's quarterly summary is also emailed on the 5th day after each quarter ends. It is
built from our own charge records and shows, for each country or state:

- the net sales;
- the tax collected;
- whether we are registered there;
- where and by when to pay.

To print it on demand for a quarter, run it as the API's own user with the API's settings. `sudo -u` does not read
the unit's `EnvironmentFile`; `systemd-run` does, so the command reaches the database without the credential ever
being on a command line. Change `2026-Q4` to the quarter you want:

```sh
systemd-run --pipe --wait --collect --uid=debateai-api --gid=debateai-api --property=EnvironmentFile=/etc/debateai/api.env --working-directory=/opt/debateai/dialectical-engine /usr/bin/pnpm billing:tax-summary --quarter 2026-Q4
```

**Disputes (chargebacks).** NETOPIA reports a dispute as a status of the payment itself, and it sends a message
only when a dispute is LOST (status 10, "chargeback accepted"). A lost dispute needs no command from you: the site
ends the plan by itself, at once, exactly as `pnpm billing:dispute --outcome lost` would. The person is on Free and
gets one email that the plan has ended because their bank gave the payment back to them (M10_ENDED), and you get one
email (O3 `CHARGEBACK_LOST`) saying what happened. That email also asks you to check with your accountant whether a
cancelling invoice (storno) is needed for that payment. If the payment bought nothing, or its plan had already ended,
no plan changes and only your email is sent. A refund the dispute held stays held: nothing is left to refund. If you
had already refunded that payment in NETOPIA's admin before the dispute, the person got the money twice: the email
gives the `pnpm billing:refund-done … --despite-chargeback` command to record your refund, and you tell NETOPIA. If you
had recorded the dispute as won earlier, the plan is not ended: the email asks you to check the payment in NETOPIA's
admin before making the released refund, and to end the plan by hand if the bank kept the money (no owner command
ends it then).

A dispute NETOPIA reports as opened (status 9) or defended (status 16), if one ever arrives, pauses the paid
features until its outcome is recorded. The command is for the outcomes NETOPIA does not send: a dispute won (you hear
it from NETOPIA, or see it in NETOPIA's admin), or a paused one you learn was lost. Record it with
`pnpm billing:dispute`, giving the charge reference (find it with the command below: the list shows NETOPIA's payment
number of the payment the dispute is about) with `--charge` and the outcome with `--outcome won` or `--outcome lost`:

- `won` gives the plan back; a plan its person cancelled while it was paused comes back only until its period end,
  then ends; nobody is emailed;
- `lost` ends it; after the site has ended it by itself (status 10), `lost` answers that it is already settled and
  changes nothing;
- `won` after a lost dispute ended the plan records the money as won back (`RESOLVED_AFTER_END`); the plan stays
  ended, and the person subscribes again to use a paid plan.

The command below lists the chargebacks not recorded as won, each with its charge reference, the kind of charge,
NETOPIA's payment number, its `error_code`, when it arrived, and the subscription's state now. A charge-back counts as
won only by a `CHARGEBACK_RESOLVED` on its own payment. It is not a list of open disputes: a lost dispute writes
no charge event, so it stays on the list. The state tells you which are still waiting (`SUSPENDED`) and which have
ended (`ENDED`: ended by the site on NETOPIA's lost status 10, recorded as lost, or ended by the period-end sweep;
a won outcome can still be recorded for each).
`CANCEL_REQUESTED` (the person cancelled while the plan was paused) is still waiting for its outcome: record it as
you would a `SUSPENDED` one. The command:

```sh
sudo -u postgres psql -d debateai -c "SELECT e.charge_id, c.kind AS charge_kind, e.provider_payment_id, e.error_code, e.at, s.kind AS subscription_now FROM billing.charge_event e JOIN billing.charge c ON c.charge_id = e.charge_id JOIN billing.subscription_latest_v s ON s.subscription_id = c.subscription_id WHERE e.kind = 'CHARGEBACK' AND NOT EXISTS (SELECT 1 FROM billing.charge_event r WHERE r.charge_id = e.charge_id AND r.kind = 'CHARGEBACK_RESOLVED' AND r.provider_payment_id = e.provider_payment_id) ORDER BY e.at"
```

An `error_code` of `DUPLICATE_PAYMENT` marks the charge-back of a payment that bought nothing (a second or refused
payment of the same person, a card check, or a payment the site never saw paid), which never paused the plan; an
empty one is the plan's own payment. When one charge lists both, the command settles the plan's own charge-back
first, so give the outcome of that dispute first, then run it again for the other payment's.

Then record the outcome. The command asks for the two values at the prompt, so nothing has to be edited inside it:

```sh
# Paste the charge reference (32 characters) and press Enter; then type won or lost and press Enter.
read -r CHARGE_REF && read -r OUTCOME && systemd-run --pipe --wait --collect --uid=debateai-api --gid=debateai-api --property=EnvironmentFile=/etc/debateai/api.env --working-directory=/opt/debateai/dialectical-engine /usr/bin/pnpm billing:dispute --charge "$CHARGE_REF" --outcome "$OUTCOME"
```

It prints one line saying what it did. Two answers need a word:

- `STILL_DISPUTED`: the dispute was won and is recorded, but another payment of the same subscription is still
  charged back, so the paid features stay paused until that dispute's outcome is recorded too.
- `BILLING_DISPUTE_AMBIGUOUS` (a refusal): you recorded `won`, the plan is no longer paused, and the charge still lists
  more than one open charge-back, so the command cannot tell which one you mean. Nothing is written. Check both
  disputes in NETOPIA's admin and report the case: it is settled by hand, not by running the command again.

Status 16 records that the payment was defended (pausing the plan first if no dispute was recorded for it yet), and
changes nothing else.

**A withdrawal sent by email or on the model form.** The Terms (§13) let every paid buyer, wherever they live,
withdraw within 14 days (the owner's decision of 16 November 2026) by the model form attached to their confirmation
email, or by any clear statement, sent to the company's address. You carry it out with `pnpm billing:withdraw`, the
same day it arrives. It works out the refund itself: the price times the share of the plan's credit the person has
not used, so a person who used none gets the whole price back. It records the
withdrawal as of the moment the statement arrived (a statement sent in time counts even if you run the command after
the 14 days), ends the plan, queues the refund, and emails the person at once that their withdrawal was received
(M8_RECEIVED, "We've received your withdrawal"). That email repeats the statement: the date and time it arrived, in
the person's own time zone with the offset named (UTC when their country has several zones), the plan and the day it
started, and their name as the billing details hold it. The confirmation that the money went back (M8) follows once
the refund is done; when nothing is due back, the acknowledgement says so and is the only email. A withdrawal made
in Settings sends the same emails. When the 14th day is a Saturday, a Sunday or a Romanian
public holiday (Labour Code art. 139(1), with Orthodox Good Friday, Easter and Rusalii), the person still has until the
end of the next working day, whatever country they live in; the command counts it the same way. When Parliament adds a
public holiday, it is added in `packages/billing-core/src/romanian-public-holidays.ts`.

First find the person's owner reference from the account address. Send the address on stdin to
`pnpm billing:withdraw --owner-of-email`; it prints `owner_ref: <uuid>` or `owner_ref: none`.
On the host, enter the account address at the prompt; the command runs as the API user with its
environment file:

```sh
read -r ADDRESS && printf '%s\n' "$ADDRESS" | sudo systemd-run --pipe --wait --quiet --uid=debateai-api --gid=debateai-api --property=EnvironmentFile=/etc/debateai/api.env --working-directory=/opt/debateai/dialectical-engine /usr/bin/pnpm billing:withdraw --owner-of-email
```

If it prints `owner_ref: none`, ask the person to send the statement again from their account's
address. Record the arrival time of the first statement, even when the account-address reply comes
later. Never guess an owner reference. Then record the withdrawal; the command asks for the two
values at the prompt:

```sh
# Paste the owner reference and press Enter; then the time the first statement arrived, in UTC (for example 2026-10-12T08:30:00Z), and press Enter.
read -r OWNER_REF && read -r RECEIVED_AT && systemd-run --pipe --wait --collect --uid=debateai-api --gid=debateai-api --property=EnvironmentFile=/etc/debateai/api.env --working-directory=/opt/debateai/dialectical-engine /usr/bin/pnpm billing:withdraw --owner "$OWNER_REF" --received "$RECEIVED_AT"
```

The command records the withdrawal at once, also while a debate the person started is still running, and so does
Settings: the credit used is what had been charged for the calls sent before the statement, and anything the debate
sends after it is not the person's to pay.

**If the plan is paused by a card dispute.** While a plan is paused (`SUSPENDED`), Settings still shows "Withdraw from
contract here" for the whole 14 days, but its panel tells the person to withdraw by email, because neither Settings
nor the command records a withdrawal for a paused plan (the command prints `NOT_SUBSCRIBED` and writes nothing). When
such a statement arrives, reply to the person at once that you have received it, with the date and time it arrived,
and keep that arrival time. The refund is due within 14 days of that arrival, and a card dispute often takes several
weeks, so work out what is due at once, as described below, without waiting for the outcome. Do not refund it in
NETOPIA's admin while the dispute is open: if the dispute is then lost, the person gets the money twice. If the dispute
is still open a few days before those 14 days end, ask NETOPIA how to make the refund.

Once the dispute is decided, record it with `pnpm billing:dispute` (**Disputes (chargebacks)**, above) and go by what
it prints:

- `RESUMED`: the dispute was won before the paid month ended, and the plan is active again. Run the command above
  with `--received` set to that arrival time, and it settles the withdrawal as usual (a statement sent in time counts
  however late you run it).
- `RESOLVED_AFTER_END`: the dispute was won after the paid month ended, so the plan has ended and is not resumed, and
  the command above prints `NOT_SUBSCRIBED`. Settle the withdrawal by hand, as described below for a deleted account.
- `STILL_DISPUTED`: another payment of the plan is still disputed, and the plan stays paused. Wait for that outcome
  too.
- `ENDED_DISPUTE` (lost), or the site ended the plan by itself on a lost dispute (NETOPIA's status 10): the bank has
  given the disputed payment back. Settle anything still due by hand, as described below for a deleted account.

**If the person has scheduled their account deletion.** Scheduling a deletion only stops the renewal. The plan stays
live until the deletion runs (at the earliest seven full days after it was scheduled, unless they cancel it), and so
does the 14-day withdrawal. Settings still shows Withdraw, and the command above takes the statement as usual, so run
it the same day the statement arrives. Once the deletion has run, billing has ended the plan: the command prints
`NOT_SUBSCRIBED` and writes nothing. If a statement arrived in time but was not recorded before that, settle it by
hand: work out what is due exactly as described below, refund it in NETOPIA's admin, and keep the statement with
the payment records. The site sends no confirmation (M8) and issues no credit note for it, so confirm it in your reply
to the person's statement and ask the accountant about the credit note.

If it prints that a refund made in NETOPIA's admin already touched one of the payments, nothing is refunded
automatically. Work out what is still due, then settle it within 14 days of the withdrawal, in this order. Until you
do, the quarterly summary lists the withdrawal as `WITHDRAWAL_BY_OWNER`. You also get an email at once (O2_WITHDRAWAL,
"A withdrawal needs you to settle its refund by hand") with the owner reference, the reason code
`WITHDRAWAL_BY_OWNER`, the day of the withdrawal and the date the refund is due by: 14 days after the withdrawal. The
same email comes when this happens to a withdrawal made in Settings, so you never learn of one only from the summary.
The person's own email says that a refund was already made on one of their payments and that you will email them
within 14 days. What is due is worked out per payment, exactly
as the site does it. The moment that counts is the withdrawal's: for a statement sent by email or on the form, the
time it arrived, as you recorded it. Each payment made up to that moment gives back its amount times the share of the
month's credit not used. The days gone by do not count (the owner's decision of 16 November 2026). A payment made
after it (its `SUCCEEDED` row in `billing.charge_event` is dated after that moment, for example an upgrade paid after
the statement was sent) takes no share: it gives back all it still holds.
- **Its amount** is what it still holds: what it paid, less what was already refunded on it. For the payment the
  refund in NETOPIA's admin touched, the amount already refunded is the amount NETOPIA's admin shows as refunded.
- **The share of credit not used** is the credit not used, divided by the month's credit in force when the person
  withdrew. The credit not used is that credit in force, less the credit used from the start of the period to the
  withdrawal. With no credit used the share is 1, and the payment gives back all it still holds. With all the credit
  used, or more, the share is 0, and the payment gives back nothing. After an upgrade paid up to that moment, the
  credit in force is the prorated credit the upgrade set (`month_credit_override_micros` on the `UPGRADED` row of
  `billing.entitlement_event`), never either plan's full monthly credit; an upgrade paid after that moment does not
  set it.

Add up, unrounded, what the payments made up to that moment give back, round the sum down to the cent once, and add
in full what each payment made after that moment still holds. That is what is due; the two steps below settle it.

1. **First, in NETOPIA's admin,** refund the part due on the payment the refund in NETOPIA's admin touched. The command
   cannot take money back from that payment: it refuses it and writes nothing.
2. **Then run the command** with two amounts: the amount the site refunds on the other payments (`--refund`, `0.00`
   when nothing is due there), and the amount you just refunded in NETOPIA's admin for this withdrawal (`--dashboard`,
   `0.00` when none). The site records both, and the person's confirmation email (M8) names their sum. The site
   sends the part it refunds (`--refund`) to NETOPIA itself; only if it cannot does that part come to you, as
   **A refund handed to you**, below, says.

```sh
# Paste the owner reference and press Enter; then the amount the site refunds (for example 12.10, or 0.00) and press Enter; then the amount you refunded in NETOPIA's admin (for example 5.00, or 0.00) and press Enter.
read -r OWNER_REF && read -r REFUND && read -r DASHBOARD && systemd-run --pipe --wait --collect --uid=debateai-api --gid=debateai-api --property=EnvironmentFile=/etc/debateai/api.env --working-directory=/opt/debateai/dialectical-engine /usr/bin/pnpm billing:withdraw --owner "$OWNER_REF" --refund "$REFUND" --dashboard "$DASHBOARD"
```

A withdrawal is settled once. Running the command a second time for the same withdrawal is refused.

**A refund handed to you.** The site sends every refund it owes (a withdrawal, a card from a blocked country, a second
payment, an upgrade that can no longer be given) to NETOPIA itself, through NETOPIA's refund call (its "credit"
operation), the whole payment or a part of it. When NETOPIA says yes, the site records the refund from that answer and
sends the person's email (M8 or M11) and the credit note by itself: you do nothing. A refund comes to you only when the
site could not finish it:
- NETOPIA could not be reached (or limited our calls), or refused our key, on all six tries (about 15 hours: after 1
  minute, 5 minutes, 30 minutes, 2 hours and 12 hours). Nothing was sent, and the site stops trying.
- NETOPIA refused the refund itself: the site does not try again (the `billing.refund.refused` row, below). You get
  O2 at once, whose reason code names NETOPIA's own code (`PAYMENT_CONFIGURATION_REFUSED:<code>`).
- The outcome stayed unknown: a partial refund whose earlier call may have gone through, while NETOPIA does not show
  it, is never sent twice (the `billing.refund.outcome_unknown` row, below), and you get O2 at once; a whole refund is
  tried again, and you get O2 if every try ends that way.

**Proven in NETOPIA's sandbox on 29 November 2026.** One payment was given back whole and one in two parts through
the call. NETOPIA answered each with "approved" (code `00`), the amount that went back and status 8; the status read
then shows 8 after a part as after the whole, with the payment's own amount, so only the call's own answer names what
went back. A refund of more than the payment still holds, and a second refund of a payment already given back, are
refused (HTTP 400); a payment number NETOPIA does not hold is refused with code 103. The scrubbed answers are in
`tests/fixtures/netopia-credit/`. Not seen yet: the call on the live system, a refund of a payment at status 5, and
whether NETOPIA sends a message after a refund made through the call (the site does not depend on it).

In the first case the site emails you (O2_REFUND_DUE, "A refund to make in NETOPIA's admin"; it opens by saying the
site could not send the refund to NETOPIA, and names the last failure's code) with
the reason, our charge reference, NETOPIA's payment number, the exact amount and currency, whether it is the whole
payment, for a withdrawal the date the law requires it by (14 days after the person withdrew), and the command that
records it (needed for a part of a payment): run as given, it only shows what it would record; run again with
`--confirm` added at the end, it records. Look at that payment in NETOPIA's admin first. If it already shows a
refund of that amount, an earlier refund went through: never refund it again. If it shows a dispute (a chargeback) on
that payment, do not refund it: the site holds that refund while the dispute lasts and has emailed you once (O3
`REFUND_HELD_BY_CHARGEBACK`). If the dispute ends for us, record that with `pnpm billing:dispute --outcome won`, and the
refund comes back into the reminder; if it ends for the person, nothing is left to refund (NETOPIA reports that itself,
status 10: the site ends the plan, and its O3 `CHARGEBACK_LOST` names the held refund). If you had already refunded
it before the dispute, record that refund with `pnpm billing:refund-done … --despite-chargeback`.
If not, refund exactly the amount the email names, on that payment, in one refund. A whole refund is recorded by the
site itself as soon as NETOPIA reports it: the person's email (M8 or M11) and the credit note follow by themselves.
A part of a payment is recorded only when you run the command from the email with `--confirm` added at the end,
because NETOPIA has not said whether it reports the amount of a partial refund.
An O2 for a refund NETOPIA refused, or whose outcome stayed unknown, is settled the same way: look at the payment in
NETOPIA's admin first, refund its amount there only if no such refund is shown, and record a part of a payment with
the command below (the O2 carries no command; use its charge reference and amount).
The command shows first what it will record and what the person will read, and records nothing:

```sh
# Paste the charge reference from the email and press Enter; then the amount you refunded, exactly as the email names it (for example 12.10), and press Enter.
read -r CHARGE_REF && read -r AMOUNT && systemd-run --pipe --wait --collect --uid=debateai-api --gid=debateai-api --property=EnvironmentFile=/etc/debateai/api.env --working-directory=/opt/debateai/dialectical-engine /usr/bin/pnpm billing:refund-done --charge "$CHARGE_REF" --amount "$AMOUNT"
```

Then run it again with `--confirm` to record it:

```sh
# Paste the charge reference from the email and press Enter; then the amount you refunded, exactly as the email names it (for example 12.10), and press Enter.
read -r CHARGE_REF && read -r AMOUNT && systemd-run --pipe --wait --collect --uid=debateai-api --gid=debateai-api --property=EnvironmentFile=/etc/debateai/api.env --working-directory=/opt/debateai/dialectical-engine /usr/bin/pnpm billing:refund-done --charge "$CHARGE_REF" --amount "$AMOUNT" --confirm
```

It prints what it recorded. A smaller amount than the email names records that part and keeps the rest open. A
refusal is one code and nothing is written: `BILLING_REFUND_DONE_USAGE` (run it again as shown),
`BILLING_REFUND_DONE_CHARGE_NOT_FOUND` (paste the reference again exactly as the email names it),
`BILLING_REFUND_DONE_OTHER_PAYMENT_SYSTEM` (the charge was paid in another payment system than this host's: nothing to
record here), `BILLING_REFUND_DONE_NO_OPEN_REQUEST` (no refund is open on that charge: it is already recorded),
`BILLING_REFUND_DONE_EXCEEDS_REQUEST` (the amount is more than the refund still open: check the email and the admin),
`BILLING_REFUND_DONE_HELD_BY_CHARGEBACK` (the payment is under a dispute, so the site holds that refund, as above; only
if you made the refund before the dispute arrived, run the command again with `--despite-chargeback` after
`--confirm`), `BILLING_REFUND_DONE_REGISTER_UNRESOLVED` (the register version `api.env` names has no billing policy:
check `REGISTER_VERSION`, §14.4), `BILLING_REFUND_DONE_FAILED` (the command could not finish; run it again later, and
if it repeats tell whoever runs the server). Until a refund is recorded, the daily owner job emails you a reminder
(O2_REFUND_REMINDER) on the day it becomes due, then every third day, and every day from three days before a
withdrawal's deadline. The reminder lists only refunds the site has stopped working on (handed to you, or ended
without the refund); one the site is still sending to NETOPIA is never listed, so you never refund by hand beside a
call that is still being tried.

**A first order stuck after a refused payment.** NETOPIA may report a first payment as paid although it is not the
order's own: another amount or currency (`PAYMENT_AMOUNT_MISMATCH`), or another customer (`PAYMENT_CUSTOMER_MISMATCH`).
The site records nothing for it and you get O3 (the `billing.payment.mismatch` row, below). The plan stays as it was
ordered, and because NETOPIA's message says paid, every new checkout of that account only shows "Waiting for your bank
to confirm…" until the site ends the order by itself, 24 hours after it was made (sooner, if NETOPIA tells the site
about your refund). Refund that payment in full in NETOPIA's admin first. To end the order at once, run the command
below with the charge reference the O3 names; it only shows what it would do:

```sh
# Paste the charge reference from the email and press Enter.
read -r CHARGE_REF && systemd-run --pipe --wait --collect --uid=debateai-api --gid=debateai-api --property=EnvironmentFile=/etc/debateai/api.env --working-directory=/opt/debateai/dialectical-engine /usr/bin/pnpm billing:order-end --charge "$CHARGE_REF" --refunded-or-never-charged
```

Then run it again with `--confirm` to end the order:

```sh
# Paste the charge reference from the email and press Enter.
read -r CHARGE_REF && systemd-run --pipe --wait --collect --uid=debateai-api --gid=debateai-api --property=EnvironmentFile=/etc/debateai/api.env --working-directory=/opt/debateai/dialectical-engine /usr/bin/pnpm billing:order-end --charge "$CHARGE_REF" --refunded-or-never-charged --confirm
```

`--refunded-or-never-charged` is your word that NETOPIA holds no money for that order any more (you refunded it, or it
was never taken); without it the command refuses. The command ends the order exactly as the site's daily pass ends an
order left open for 24 hours, and charges and refunds nothing; the account can then start a new checkout. A refusal is
one code and nothing is written: `BILLING_ORDER_END_USAGE` (run it again as shown),
`BILLING_ORDER_END_CHARGE_NOT_FOUND` (paste the reference again exactly as the email names it),
`BILLING_ORDER_END_NOT_FIRST_PAYMENT` (the charge is not a plan's first payment, the only kind this command ends),
`BILLING_ORDER_END_OTHER_PAYMENT_SYSTEM` (the order was made in another payment system than this host's),
`BILLING_ORDER_END_NOT_OPEN` (the order is no longer open: the plan started, or the order has ended, for example after
NETOPIA told the site about your refund; nothing to do), `BILLING_ORDER_END_PAYMENT_RECORDED` (a payment is recorded on
that charge: do not end it; tell whoever runs the server), `BILLING_ORDER_END_CHECK_UNDER_WAY` (a payment check of that
order is still running and may yet record it: run the command again in a few minutes), `BILLING_ORDER_END_NOT_STUCK`
(no payment check of that order was refused: the person has not finished it, and it ends by itself),
`BILLING_ORDER_END_BUSY` (the site was working on that plan at that moment: run it again in a minute),
`BILLING_ORDER_END_FAILED` (the command could not finish; run it again later, and if it repeats tell whoever runs the
server).

A refund for another reason code needs no refund on this host. `REFUND_NOT_REQUESTED`: that refund job matches no
refund request our records hold for the payment. `REFUND_CHARGE_MISSING`: the job names a charge we do not have. For
either, do not refund it, and do not treat its amount as owed. Something able to write to the billing database queued
it, so tell whoever runs the server; they check that charge's own refund requests (a request that was never refunded
is still owed). The email says the same for both, and the owner summary lists both as `REFUND_NOT_REQUESTED`.
The reason code `OTHER_PAYMENT_SYSTEM` means the payment was taken in another payment system than the one this host
uses (NETOPIA's other environment, or the previous card processor): nothing was sent and nothing is owed on this host.
Its email has no refund reason and no deadline paragraph, and the owner summary lists it as `REFUND_OTHER_SYSTEM`. If
it was a real customer's payment in the other system, refund it in that system's admin; a sandbox test payment needs
nothing.

**When NETOPIA or the tax service is down at a renewal.** The plan stays active,
and the renewal is retried quietly for up to 3 days (72 hours from the end of the paid month). Nobody is charged
without a fresh price, and no "payment failed" email goes out. Only if there is still no answer after 3 days does the
normal failed-payment path start: retries on days 1, 3 and 7, each with its email, and then the Free plan.

**A renewal whose answer was lost.** If NETOPIA's answer to a renewal's charge never arrives, the site never charges
the card again blind: it reads that order's status at NETOPIA an hour later, and hourly after that, until the order is
paid, refused, or unknown to NETOPIA at the end of its window (3 days for a renewal, 24 hours for a retry). An order
NETOPIA confirms it holds is never closed as failed: the plan stays held and you are emailed (O3
`RENEWAL_OUTCOME_OPEN`); look it up in NETOPIA's admin.

**A first payment that brought no saved card.** NETOPIA sends the saved card only once, in its first message about a
payment. If no card has reached the site 30 minutes after a plan started, the plan still works, and you are emailed
once for that plan (O3 `FIRST_PAYMENT_NO_CARD`). About 10 days before its renewal the person is asked to add a card.
On the test site this is expected until NETOPIA turns on sending the card for our test account; on the live site, do
what the O3 says. A plan is reported only within 7 days of its start, so plans older than that when this check shipped
are not reported.

**What billing writes to the API's journal** (`journalctl -u 'debateai-api@*'`). The renewal pass runs every minute, the
status reads against NETOPIA every 10 minutes (each payment is read at its own times, by the spec's §2.14), the
saved-card upkeep once a day, and the job queue (payment checks, refunds, invoices, credit notes and emails) every 5
seconds. A marker in square brackets carries no detail; a line with `"event"` names what happened in its other
fields, and never a person, an email address or an amount. Each line below asks you to look, or to act, at least
sometimes; a row says so when its line also comes in normal running. The billing lines this table leaves out record normal events (they are listed after it). The
signals that matter:

| Signal | What it means | What to do |
|---|---|---|
| `"event":"billing.renewal.report"`, with `failed`, `taxRefused` and `codes` | One line for a minute's pass that had trouble. `failed` counts the renewals (or the pass's own steps) that failed, and `codes` lists their distinct codes, for example `TAX_SERVICE_UNAVAILABLE` while the tax service is down, which the 3 days above cover (a NETOPIA outage at the renewal's charge is not counted here: it writes `"event":"billing.renewal.unknown"` instead). `taxRefused` counts renewals the tax service refused to price (a wrong or revoked Quaderno key, or a request it rejects): those are not an outage, so nobody is charged, no retry email goes out, and each such renewal also writes `"event":"billing.renewal.tax_refused"` once per period with Quaderno's code. | `failed` during a known outage: nothing. The same code minute after minute with no outage: read the API's other lines from the same minutes, and report the code. Any `taxRefused`: check the Quaderno key file and the Quaderno account at once; fix the key, restart `debateai-api`, and the next pass prices those renewals again. |
| `[BILLING_RENEWAL_PENDING]` (a bare marker) | The renewal pass catches each of its three steps and reports their failures in the `billing.renewal.report` line, so in practice this marker means the billing upkeep stopped before it finished, most often because the database did not answer. The upkeep is the period-end sweep, the payment retries and the reminders, which the renewal timer runs at most every 10 minutes. It carries no diagnostic. Its next try is the next upkeep, 10 minutes later. | One: nothing. Again at each upkeep, usually with a `billing.renewal.report` line every minute: the database is failing. Check it and the API's other lines from the same minutes; once the database answers, the next pass catches up by itself. |
| `"event":"billing.renewal.tax_refused"`, with `code` `TAX_SERVICE_REFUSED` and `reason` | The tax service (Quaderno) refused to price one subscription's renewal: a wrong or revoked Quaderno key (`reason` `QUADERNO_HTTP_401` or `QUADERNO_HTTP_403`), or a request it rejects. One line per subscription and period (again after a restart of the API). That is not an outage: nobody is charged, no "payment failed" email goes out, and the renewal is priced again every minute. An active plan is kept, as in an outage, for up to 3 days past its due time; after that the person is on Free until it prices again. The owner summary lists it as `RENEWAL_BLOCKED`. | At once: check the Quaderno key file and the Quaderno account; fix the key and restart `debateai-api`, and the next pass prices those renewals again (as for `taxRefused` in the `billing.renewal.report` row). |
| `"event":"billing.renewal.unknown"`, with `attempt` and `code` | A renewal's charge (`attempt` 1) or a payment retry's (2 and up) got no clear answer from NETOPIA. `CHARGE_NOT_SENT`: NETOPIA did not answer, or limited our calls, so nothing was charged. `CHARGE_CREDENTIALS_REFUSED`: NETOPIA refused our key (with a `billing.payment.credentials_refused` line). `CHARGE_CONFIGURATION_REFUSED`: NETOPIA refused the request for a setting of our account; nothing was charged, and you get O3 at once. After either refusal the charge is not tried again by itself: it waits for you. `CHARGE_OUTCOME_UNKNOWN`, `CHARGE_ORDER_EXISTS` (NETOPIA said it already holds that order, but gave no payment with it), or `SUBMIT_INTERRUPTED` (the call was cut off, for example by a restart): the card may have been charged. The site reads that order's status at NETOPIA before anything else, so one that went through is never charged a second time. The renewal itself keeps the plan meanwhile, for up to 3 days past its due time; a payment retry runs on the plan's grace. | During a known NETOPIA outage, or a single line: nothing; the site catches up by itself. `CHARGE_CREDENTIALS_REFUSED`: the `billing.payment.credentials_refused` row, below. `CHARGE_CONFIGURATION_REFUSED`: read the O3 and fix the setting in NETOPIA's admin with NETOPIA. After either, run `pnpm billing:renewal-resume` to send the held renewals once more (**A renewal NETOPIA refused because of our own setup waits for you**, §14.2). `CHARGE_NOT_SENT` for hours with no known outage: report it. |
| `"event":"billing.renewal.pending"`, with `code` | Something outside the plan holds up its renewal, so the plan is kept for up to 3 days past its due time, with no email: the tax service is down (`TAX_SERVICE_UNAVAILABLE`), NETOPIA did not answer, refused our key or a setting, or lost a charge's answer (`CHARGE_NOT_SENT`, `CHARGE_CREDENTIALS_REFUSED`, `CHARGE_CONFIGURATION_REFUSED`, `CHARGE_OUTCOME_UNKNOWN`, `CHARGE_ORDER_EXISTS`, `SUBMIT_INTERRUPTED`), the tax service refused the price (`TAX_SERVICE_REFUSED`), an upgrade of the same month is still waiting for its payment (`UPGRADE_UNSETTLED`), the saved card was already tried twice in the last 24 hours (`SAVED_CARD_DAILY_LIMIT`: the `billing.renewal.send_capped` row), or NETOPIA answered the renewal's charge but its payment check has not settled it yet: the payment is still in 3-D Secure or in progress, or NETOPIA could not be read (`PAYMENT_NOT_VERIFIED`). One line per plan and period. | Nothing on its own: **When NETOPIA or the tax service is down at a renewal**, above, says what follows. `PAYMENT_NOT_VERIFIED`: its payment check settles it, and a renewal charge still without an outcome 30 days after it was made is counted by `billing.reconcile.expired`. `TAX_SERVICE_REFUSED`: the `billing.renewal.tax_refused` row. Many lines with no known outage: read the API's other lines from the same minutes, and report the codes. |
| `"event":"billing.renewal.stuck"`, with `attempt` and `code` | A renewal's charge (or a payment retry's) was given up and closed as failed (`NO_TRANSACTION`) past its time (the renewal: 3 days past its due time; a payment retry: 24 hours): it never reached NETOPIA (`CHARGE_NOT_SENT`: NETOPIA did not answer for the whole time), its answer was lost and NETOPIA knew no such order at the end (`CHARGE_OUTCOME_UNKNOWN`), or NETOPIA had answered its charge but knew no such order at its deadline (`PAYMENT_NOT_FOUND`). The normal failed-payment path starts: the plan is past due, the person gets the payment emails, and after the last retry the plan moves to Free. An order NETOPIA confirms it holds is never closed this way (`billing.renewal.outcome_open`), and neither is a charge NETOPIA refused for our key or a setting of our account. `CHARGE_RESUMED`: a renewal the owner's resume command released could not be sent for its whole fresh day. Only with `CHARGE_OUTCOME_UNKNOWN` does the owner summary list it, as `RENEWAL_STUCK`. A `CHARGE_NOT_SENT` one charged nothing and is not listed there. | `CHARGE_OUTCOME_UNKNOWN`: check in NETOPIA's admin that no payment of that order exists, and report what you find with the charge reference the summary's `RENEWAL_STUCK` line names. `PAYMENT_NOT_FOUND`: check in NETOPIA's admin for a renewal payment of that time, and report what you find with the time of the line. `CHARGE_NOT_SENT`: nothing was charged; read the lines before it (a NETOPIA outage) and fix what they say. |
| `"event":"billing.renewal.outcome_open"`, with `attempt` | A renewal's charge (or a retry's) is still open at the end of its window, and it is not closed: NETOPIA holds that order (still pending, or confirmed without its payment), or its status could not be read. The plan stays held, the order is read again every hour, and you got O3 `RENEWAL_OUTCOME_OPEN` once for that charge. It also comes once when a due payment retry finds an earlier attempt of the same month still pending at NETOPIA. | Look the order up in NETOPIA's admin by the charge reference the O3 names, and report what you find. A charge NETOPIA refused for our key or a setting of our account never comes here: it waits for you (**A renewal NETOPIA refused because of our own setup waits for you**, §14.2). |
| `"event":"billing.renewal.retry_held"`, with `code` | A payment retry was not made this pass: an earlier attempt of the same month was found paid (`EARLIER_ATTEMPT_PAID`), NETOPIA still reports it pending or authorised (`EARLIER_ATTEMPT_PENDING`: the retry waits until NETOPIA reports a final status for that order), or its status could not be read (`EARLIER_ATTEMPT_UNREADABLE`), or the saved card was already tried twice in the last 24 hours (`SAVED_CARD_DAILY_LIMIT`). The site never charges a month twice. | `EARLIER_ATTEMPT_PAID`: nothing; the month is settled. `SAVED_CARD_DAILY_LIMIT`: nothing; a later pass tries again. `EARLIER_ATTEMPT_PENDING`: do what the O3 `RENEWAL_OUTCOME_OPEN` email for that charge says. `EARLIER_ATTEMPT_UNREADABLE` again and again: the `billing.reconcile.status_failed` row. |
| `"event":"billing.renewal.send_capped"`, with `attempt` | A charge of the saved card was not sent now because that card was already tried twice in the last 24 hours. NETOPIA allows at most 3 tries of a saved card a day, so the site keeps one spare. A try that never reached NETOPIA (it was down or busy) does not count, and a new card starts from zero. The charge goes out on a later pass, once the older try is more than a day old; until then the line comes again at most once an hour for that plan and try (a restart of the API can bring one more). A renewal's plan stays held meanwhile (`billing.renewal.pending`); a payment retry's plan keeps its usual grace. | Nothing on its own. Many lines for many plans at once: read the lines before them (NETOPIA answers lost again and again), and report the codes. |
| `"event":"billing.renewal.resumed"`, with `resumed` and `busy` | You ran `pnpm billing:renewal-resume`. `resumed` counts the renewals NETOPIA had refused for our key or a setting of our account that were released for one more try (the renewal pass sends each within a minute); `busy` counts open renewals that were being worked on at that moment and were not looked at. One line per run. | Nothing on its own. `busy` above 0: run the command again a minute later. A released renewal NETOPIA refuses again brings a new O3: fix what it says before the next run. |
| `"event":"billing.renewal.refunded_before_seen"`, with `attempt`, and `voided` when NETOPIA reported the payment cancelled | NETOPIA reports a renewal's payment (or a payment retry's) refunded before the site saw it paid: a refund made in NETOPIA's admin before any of the site's reads saw the payment. The site records the money as NETOPIA shows it (paid, then refunded) and takes the refund as you giving that month back. With `voided`, NETOPIA reported the renewal's payment cancelled (status 4) before it was ever seen paid: the money never moved (the charge is closed `VOIDED`), and since NETOPIA cannot yet tell your cancellation in its admin from any other, the site takes it the same way, never as a failed payment to retry: the plan ends now, the account is on Free, the person gets no email from the site and is never charged for that month again. When the plan was no longer renewing that month (it had already ended, a dispute had paused it, or another payment had renewed it), nothing about the plan changes, and the O3 says so. You got O3 `RENEWAL_REFUNDED_BEFORE_SEEN` once for that charge. | Do what the O3 `RENEWAL_REFUNDED_BEFORE_SEEN` for that charge says. If it says the plan has ended, tell the person yourself; if they should keep it, they can subscribe again. If it says no plan changed, look at the plan and the payment in NETOPIA's admin before telling the person anything. |
| `"event":"billing.payment.failed"`, with `chargeKind` and `code` | A charge was closed as failed. `chargeKind` names it: `INITIAL` (a checkout), `RENEWAL` (a renewal or a payment retry), `UPGRADE` or `CARD_CHECK` (a card change). From a payment check: `PAYMENT_DECLINED` (the card was declined), `PAYMENT_FAILED`, `PAYMENT_EXPIRED` (the payment page expired unpaid), `VOIDED` (NETOPIA cancelled a payment that had not gone through) or `CARD_NOT_SAVED` (a card change whose payment saved no card, for example a wallet). From a renewal or a payment retry: `PAYMENT_DECLINED` (the bank declined the saved card), `AUTHENTICATION_REQUIRED` (the bank asked for its 3-D Secure check, which nobody can answer for a monthly payment), `PAYMENT_FAILED`, `PAYMENT_EXPIRED` or `VOIDED` (as NETOPIA reported the charge; a renewal's `VOIDED` never starts the failed-payment path: the `billing.renewal.refunded_before_seen` row, with `voided`), `CARD_NOT_SAVED` (the plan had no usable saved card or billing details, so nothing was sent), or `NO_TRANSACTION`, which follows a `billing.renewal.stuck` line, or closes a renewal charge none of whose calls reached NETOPIA once its plan is no longer to be charged (cancelled, ended, or already moved on). A request NETOPIA refuses for our own setup is never closed as failed: it is the `billing.renewal.unknown` row's `CHARGE_CONFIGURATION_REFUSED`. A declined checkout changes nothing, and the person may try again on NETOPIA's page; a failed renewal starts the normal failed-payment path (the plan is past due, the payment retries with their emails, then Free). | A decline: nothing; the person is told. For a renewal the payment retries follow only after NETOPIA's code 20 (not enough money) or our own failure; otherwise the person is asked to add a card. `CARD_NOT_SAVED` on a renewal: nothing; the person gets the payment emails and can change the card in Settings. `NO_TRANSACTION`: the `billing.renewal.stuck` row; with no `billing.renewal.stuck` line just before it, no call reached NETOPIA, nothing was charged, and nothing is needed. The same code on many renewals at once: report it at once, with the code. |
| `"event":"billing.renewal.dunning_unpriced"`, with `attempt` and `code` | A renewal (`attempt` 1) or a payment retry could not be priced, or (`REFUSAL_NOT_RETRIED`) was not tried because NETOPIA's last refusal is not retried, so that attempt was counted as failed with nothing charged. `TAX_SERVICE_UNAVAILABLE`: the tax service stayed down 3 days past the renewal's due time, or at a payment retry. `RETRY_TOTAL_CHANGED`: a retry was priced again at a total the person was never told about (a tax change). The person gets the payment emails, and after the last retry day the plan moves to Free. The owner summary lists it as `DUNNING_UNPRICED`, or `ENDED_UNPRICED` once the plan has ended. | `TAX_SERVICE_UNAVAILABLE`: check Quaderno's status page and your Quaderno account; the next retry prices again once it answers. `RETRY_TOTAL_CHANGED`: nothing to fix; the person can subscribe again at the new price. `REFUSAL_NOT_RETRIED`: NETOPIA refused the card for a reason other than missing funds, so it was not charged again; the person was emailed to add a card; nothing to do. Any other code: report it. |
| `"event":"billing.renewal.price_missing"` (no other field) | A subscription due for renewal has no recorded net price, so it is not charged at a guessed one. The renewal is tried again every minute, with this line each time (and `BILLING_RECURRING_PRICE_MISSING` among the `billing.renewal.report` codes); nobody is charged, and the plan is not renewed, while it lasts. | Report it at once: that subscription's records are incomplete, and only the developer can find it and repair them. |
| `"event":"billing.renewal.history_invalid"`, with `count` and `code` | `count` subscriptions whose records do not add up (`BILLING_SUBSCRIPTION_EVENTS_INVALID`), so the renewal pass skips them: they are neither charged nor renewed. One line for each minute's pass while any is left. The owner summary lists each as `SUBSCRIPTION_HISTORY_INVALID`. | Print the summary (**The tax summary**, above), check in NETOPIA's admin what each such subscriber was charged, and report it to the developer. |
| `"event":"billing.renewal.owner_stopped"` (no other field) | A charge was due (a renewal, a payment retry, or a second try at one) for an account whose deletion is scheduled or done, or which the age check froze, so it was not made. Scheduling a deletion already stops the renewal; this line is the second guard, and it can come in normal running. | Nothing: nobody was charged. If it comes with `[BILLING_ERASURE_SWEEP_PENDING]` or `[BILLING_ERASURE_STOP_PENDING]`, follow those rows. |
| `"event":"billing.maintenance.report"`, with `failed` and `codes` | One line for an upkeep pass (the period-end sweep, the payment retries and the reminders, at most every 10 minutes) in which some plans could not be looked after: `failed` counts them, and `codes` lists their distinct codes. The others were looked after, and the failed ones are tried again at the next pass. | One: nothing. The same code pass after pass: check the database and the API's other lines from the same minutes, and report the code. |
| `[BILLING_RECONCILIATION_PENDING]` (a bare marker) | The money check stopped before it finished. A status read that fails never causes it (that is `billing.reconcile.status_failed`); it means the database did not answer, or a step outside the per-charge handling failed. The status reads are tried again on the next tick, 10 minutes later, and the daily counts an hour later. | One: nothing. Every hour (or every 10 minutes): check the database and the API's other lines from the same minutes, and report it if the database is fine; once it works again, the next check catches up by itself. |
| `"event":"billing.reconcile.errors"`, with `pass`, `count` and `codes` | The money check could not handle `count` charges in one of its loops (`pass`: `STATUS`, the NETOPIA status check), for example a subscription whose records do not add up, or a lock that timed out. It skipped them and went on with every other charge; they are read again at their next scheduled time at the latest. | One: nothing. The same codes check after check: print the summary (a subscription whose records do not add up is listed as `SUBSCRIPTION_HISTORY_INVALID`) and report the pass and the codes. |
| `"event":"billing.reconcile.expired"`, with `count` | Once a day, the money check counts the upgrade and renewal charges still without an outcome 30 days after they were made; it no longer reads them at NETOPIA. The owner summary lists each as `PAYMENT_UNSETTLED`. | Print the summary, look each such charge up in NETOPIA's admin (was the card charged?), and report what you find. |
| `"event":"billing.reconcile.status_failed"`, with `code` | One status read at NETOPIA failed (`code` says why, for example `PAYMENT_PROVIDER_UNAVAILABLE`: NETOPIA did not answer; `PAYMENT_CREDENTIALS_REFUSED`: our key, with a `billing.payment.credentials_refused` line; `PAYMENT_RESPONSE_INVALID`: an answer the site cannot read); the pass went on with the others, and that payment is read again at its next time. A status that could not be read never closes a charge. | One: nothing. `PAYMENT_CREDENTIALS_REFUSED`: the `billing.payment.credentials_refused` row. The same code pass after pass with no known NETOPIA outage: run the check command (§14.2), and report the code. |
| `[BILLING_OUTBOX_PENDING]` (a bare marker) | A round of the job queue stopped before it finished, almost always because the database did not answer. A single job that fails never raises it: that job is tried again on its own schedule. Queued jobs wait meanwhile and run once the queue works again. | One: nothing. Again and again: check the database and the API's other lines from the same minutes. |
| `[BILLING_ERASURE_SWEEP_PENDING]` (a bare marker) | The sweep that ends the paid plan of an account whose deletion has gone through (or that the age check froze) failed for at least one account. It runs in front of the money check every 10 minutes, the money check still runs, and every such account is tried again on the next sweep. The cause is the database, or one subscription whose history the site cannot read (then the marker repeats every 10 minutes, and the owner summary lists that subscription among the payments to check). | One: nothing. Every 10 minutes while the database is fine: report it, because a deleted account's plan is not being ended. |
| `[BILLING_ERASURE_STOP_PENDING]` (a bare marker) | Someone scheduled their account's deletion, but stopping their plan's renewal at that moment failed, most often because the database did not answer. The deletion is scheduled anyway, and the sweep in front of the money check stops the renewal on its next run, within 10 minutes. | One: nothing. Again and again, or together with `[BILLING_ERASURE_SWEEP_PENDING]`: check the database, and follow that row. |
| `[BILLING_OWNER_JOBS_PENDING]` (a bare marker) | The daily owner job failed at one of its steps, often because the database did not answer. Its steps are: queuing the quarterly tax summary email (O1), the daily refund reminders, the saved-card sweep (it deletes saved cards the site no longer needs), and the two purges (of revoked cards, and of NETOPIA's raw messages and the quarantine). In the provider-only mode (billing off) the job runs only the card sweep and the two purges. Each step is tried even when another one fails. The job runs once a day and at each start, so the next try is a day later. | One: nothing. When O1 has not arrived by the 6th day after a quarter ends: print the summary yourself (**The tax summary**, above). On several days in a row: check the database, then look in the owner summary for a `SUBSCRIPTION_HISTORY_INVALID` item. A subscription whose records do not add up stops the card sweep for its own cards every day, so follow what that item says. |
| `"event":"billing.outbox.dead"`, with `kind`, `code` and `attempts` | A job stopped after its last try (or at once, for a code that no retry can change). For an invoice or credit note (`QUADERNO_RECORD_SALE`, `QUADERNO_RECORD_REFUND`, `SMARTBILL_INVOICE`, `SMARTBILL_STORNO`) or an `EMAIL`, you also get the email O3 with the steps, except when the email that died is O3 itself. A refund (`PAYMENT_REFUND`) does not send O3. Its email O2 does not come from this line: the refund itself sends O2 at each dead end it decides (the refund is handed to you, its charge cannot be found, no request backs it, and the like). O2 is not sent when the refund job's own content cannot be read (`REFUND_PAYLOAD_INVALID`), nor when the job queue stops a refund whose every one of its six tries failed (the code is then the failure's own, usually `OUTBOX_HANDLER_FAILED`). The owner summary (**The tax summary**, above) lists every dead refund job whatever its code, as long as no refund of that payment is recorded. The codes `REFUND_NOT_REQUESTED` and `REFUND_CHARGE_MISSING` (refund jobs) and `CREDIT_NOTE_REFUND_MISSING` (a credit-note job) mean our records do not back the job: no refund request is recorded for that payment, the job names a charge we do not have, or no refund is recorded for that sale, and nothing was sent to NETOPIA or to the invoicer. `OTHER_PAYMENT_SYSTEM` is a job of another payment system (NETOPIA's sandbox or live, or the previous card processor) than this host's (`billing.outbox.other_system`, below). | An invoice, a credit note or an email: **An invoice, a credit note or an email that was never sent**, below. A refund, with or without O2: **A refund handed to you**, above. `REFUND_NOT_REQUESTED`, `REFUND_CHARGE_MISSING` or `CREDIT_NOTE_REFUND_MISSING`: do not refund and do not issue a credit note; there is nothing to issue or re-queue. Tell whoever runs the server, because something able to write to the billing database queued it. `OTHER_PAYMENT_SYSTEM`, whatever the kind (a `RENEWAL_NOTICE` too): nothing to do on this host. `OWNER_TAX_SUMMARY`: print the summary yourself (**The tax summary**, above). `RENEWAL_NOTICE` with any other code: nothing is charged at a changed amount without its notice; the renewal sends the notice itself when it is due. `VERIFY_PAYMENT`: the status reads queue the payment check again while the payment is still within its reading times. Any of these repeating, or any other code: report the kind and the code. |
| `"event":"billing.outbox.alert_failed"`, with `kind` and `code` | A job died (the `billing.outbox.dead` line just before it) but the owner's email about it, O3, could not be queued, usually because the database did not answer. The job stays dead, and the owner summary still lists it. | Print the summary now (**The tax summary**, above) to see the line, and settle it as **An invoice, a credit note or an email that was never sent** says. If it repeats, check the database. |
| `"event":"billing.outbox.settle_failed"`, with `kind`, `outcome` and `attempts` | A job ran, but its result could not be saved (usually the database connection was lost). The job runs again after 5 minutes, so an email may arrive twice. | One: nothing. Many, or the same kind again and again: check the database, and report it if the database is fine. |
| `"event":"billing.outbox.other_system"`, with `kind` and `code` `OTHER_PAYMENT_SYSTEM` | A queued job belongs to another payment system (NETOPIA's sandbox or live, or the previous card processor) than the one this host uses, so it was stopped before any call or price quote: a refund, an invoice, a credit note or a payment check whose payment was taken in the other system, or a renewal notice (`RENEWAL_NOTICE`) of a plan of the other system, or is a job kind only the previous card processor queued. Normally this happens only on a host that went from the sandbox to live (above), or with a job the previous card processor left. A `billing.outbox.dead` line with the same code follows. For a refund you also get O2, saying nothing was sent and nothing is owed on this host, and the owner summary lists it as `REFUND_OTHER_SYSTEM`. | Nothing to do on this host, whatever the kind. For a refund: if it was a real customer's payment in the other system, refund it in that system's admin; a sandbox test payment needs nothing. |
| `"event":"billing.refund.refused"`, with `reason` | NETOPIA refused a refund the site asked for through its refund call (`reason` says what it was for, for example `WITHDRAWAL`). The refund job stops at once, with no retry (a `billing.outbox.dead` line with `PAYMENT_CONFIGURATION_REFUSED` follows), and you get O2 at once, whose reason code names NETOPIA's own code (`PAYMENT_CONFIGURATION_REFUSED:<code>`). The money is still owed. | **A refund handed to you**, above: settle it in NETOPIA's admin, by its deadline for a withdrawal. |
| `"event":"billing.refund.outcome_unknown"`, with `reason` | A partial refund whose earlier attempt may already have moved the money (its call was cut off, or got no clear answer), while NETOPIA does not show it as made. The site never sends it twice: the job stops (`REFUND_OUTCOME_UNKNOWN`), and you get O2 at once. | **A refund handed to you**, above: look at that payment in NETOPIA's admin first, and refund only if no such refund is there. |
| `"event":"billing.refund.dead"`, with `count` | Once a day, the money check counts the refund jobs that stopped for good with no refund recorded since, whatever their code. Not every one is owed: `REFUND_NOT_REQUESTED` and `REFUND_CHARGE_MISSING` (no request of ours backs the job, or it names a charge we do not have) and `OTHER_PAYMENT_SYSTEM` (a payment of another payment system) owe nothing on this host; `REFUND_PAYLOAD_INVALID` (a job whose payload cannot be read, so nothing was sent) is listed with the first two, without the reason the job claims, and whoever runs the server checks that charge's own refund requests (one never refunded is still owed); `REFUND_OUTCOME_UNKNOWN` is checked in NETOPIA's admin first; every other code is still owed. The owner summary lists each one under "Payments to check by hand in NETOPIA's admin", by the summary's own names: `REFUND_REFUSED` (still owed), `REFUND_OUTCOME_UNKNOWN`, `REFUND_NOT_REQUESTED` (which covers `REFUND_CHARGE_MISSING` and `REFUND_PAYLOAD_INVALID` too) and `REFUND_OTHER_SYSTEM`. | Print the summary (**The tax summary**, above) and settle each line as its name says, and as **A refund handed to you**, above, describes. |
| `"event":"billing.refund.owner_due"`, with `reason` | A refund was handed to you (O2_REFUND_DUE): the site could not send it to NETOPIA on any of its six tries (NETOPIA could not be reached, limited our calls, or refused our key), so it stopped trying. | **A refund handed to you**, above. |
| `"event":"billing.refund.seen_partial"`, with `reason` | NETOPIA reported a refund on a payment whose open refund is only a part of it, so the site does not record it from the status. A partial refund the site sent itself is recorded from the call's own answer and never comes here. | Record it with `pnpm billing:refund-done` (**A refund handed to you**, above), once you have made exactly the refund the email names. |
| `"event":"billing.refund.held_by_chargeback"`, with `reason` | A dispute (a chargeback) arrived on a NETOPIA payment for which a refund to the person was still open, or a refund to the person was asked for on a NETOPIA payment already under a dispute (`reason` says what the refund was for). The person's bank is taking the money back, so the site holds that refund while the dispute lasts: it leaves the O2_REFUND_REMINDER emails, and `pnpm billing:refund-done` refuses it (`BILLING_REFUND_DONE_HELD_BY_CHARGEBACK`). You got O3 `REFUND_HELD_BY_CHARGEBACK` once for that payment. | Do not refund it in NETOPIA's admin. If the dispute ends for us, record that with `pnpm billing:dispute --outcome won`, and the refund comes back into the reminder; if it ends for the person, nothing is left to refund. If you had already refunded it before the dispute, record that refund with `pnpm billing:refund-done … --despite-chargeback`: run it as **A refund handed to you**, above, shows (`systemd-run` with the API's `EnvironmentFile`), with `--despite-chargeback` after `--confirm`. |
| `"event":"billing.payment.credentials_refused"`, with `operation` | NETOPIA refused our API key (`operation` says on what: `checkout`, `upgrade`, `card_check`, `verify`, `reconcile`, `charge`, `status` or `refund`). NETOPIA processed nothing, so nothing is counted as failed straight away, and the work is tried again, but not for ever. A renewal whose charge is refused this way is kept, as in a NETOPIA outage, for up to 3 days past its due time (a payment retry: 24 hours), and you get O3 at once. New checkouts fail while it lasts. | At once: run the check command (§14.2); it says whether NETOPIA accepts the key. A revoked or replaced key, or a sandbox key beside the live address (or the reverse): run the setup's NETOPIA section with `--replace netopia` and restart `debateai-api`; the open work then goes on by itself. Fixing the key within that time (3 days past a renewal's due time, 24 hours after a payment retry's call) keeps every renewal. |
| `"event":"billing.payment.answer_rejected"`, with `operation` | NETOPIA answered in a shape the site cannot read (`operation` says on what), so the site took no decision from it and tries again on the call's own schedule. | Report it at once with the operation: NETOPIA's answers may have changed shape. |
| `"event":"billing.notice.unverified"`, with `reason` | A message arrived at NETOPIA's notify address that did not pass (§14.5): `NOTICE_HEADER_MISSING`, `NOTICE_ALG_REFUSED`, `NOTICE_SIGNATURE_INVALID`, `NOTICE_ISSUER_INVALID`, `NOTICE_AUDIENCE_INVALID` or `NOTICE_BODY_HASH_INVALID`. It was answered `503` (try again) and, when it could be NETOPIA's and the quarantine's limits allow (§14.5), kept in the quarantine for 14 days. Anyone can post to that address, so a stray line now and then means nothing; each run of the check command (§14.2), and each knock of the notify alarm (every 5 minutes, `deploy/notify-alarm/README.md`), writes one with `NOTICE_HEADER_MISSING`. Messages over the intake's budget show only as `api.admission.refused` for the route `POST /v1/billing/netopia/notify`, at most once a minute per reason; NETOPIA sends them again, so a later copy is quarantined when the flood passes, within those limits. | A stray line: nothing. With an O4 email, or many lines with `NOTICE_SIGNATURE_INVALID` or `NOTICE_AUDIENCE_INVALID`: run the check command (§14.2); a wrong public key or POS signature is fixed with the setup's `--replace netopia`, then restart `debateai-api`: the quarantine is checked again at that start. |
| `"event":"billing.notice.recheck"`, with `quarantined`, `verified` and `failed`, or `code` | At its start the API checked the quarantined messages of the last 14 days again with its current keys; `verified` counts those that now pass and were stored as if they had just arrived. A `code` instead means the check itself failed. | `verified` above 0 after a key fix: nothing more; their payments are checked now. `failed` above 0 or a `code`: restart once more; if it repeats, report it. |
| `"event":"billing.notice.quarantine_refused"`, with `cause` | A message that did not pass was not kept in the quarantine (§14.5): `UNKNOWN_ORDER` (it names no payment or test order of ours, so it cannot be NETOPIA's), `ORDER_FULL` (64 messages about that payment are already kept from the last 14 days), `OWNER_DAY_FULL` (64 messages about that person's payments were kept today), `DAY_FULL` (2,000 messages or 32 MiB were kept today; a payment's first kept message, and any message carrying a saved card, is never refused for this) or `BUSY` (another copy for the same payment was being kept at that instant). It was still answered `503`, so NETOPIA sends it again. | `UNKNOWN_ORDER` or `BUSY` now and then: nothing. Many `ORDER_FULL` or `OWNER_DAY_FULL`, or any `DAY_FULL`: someone is posting forged messages; check the `api.admission.refused` lines for the notify route, and run the check command (§14.2) in case the key is wrong. An O4 email still arrives (at most one an hour) when such a message names an open payment of ours. |
| `"event":"billing.notice.spooled"` (no other field) | A message that passed could not be stored, and was kept on disk instead (§14.5). It is stored at the next replay (within 10 minutes). | One: nothing. Again and again: check the database. |
| `"event":"billing.notice.spool_failed"` (no other field) | A message that passed could not be stored, and could not be kept on disk either (the spool folder is missing, read-only or full). NETOPIA still sends it again, but its saved card may be lost. | Check the folder with the `stat` line of §14.5 and the free disk space; then check the database. |
| `"event":"billing.notice.spool_replay"`, with `stored`, `kept` and `expired`, or `code` | The API checked the kept messages again (at its start, then every 10 minutes): `stored` were stored and deleted, `kept` could not be read, checked or stored yet and wait for the next try, `expired` were older than 14 days and deleted unread. A `code` instead means the folder itself could not be read. | `stored` only: nothing. `kept` above 0 on several lines in a row: check the database, then run the check command (§14.2); a key fix plus a restart stores them. `expired` above 0 or a `code`: report it. |
| `"event":"billing.notice.spool_off"` (no other field) | At its start the API serves NETOPIA's messages but `BILLING_NOTICE_SPOOL_PATH` is not set, so a message the database cannot store is not kept (§14.5). | Switch it on with the four lines of §14.5. |
| `"event":"billing.notice.store_failed"` (no other field) | A message that passed could not be stored, almost always because the database did not answer. It was answered `503`, so NETOPIA sends it again. | One: nothing. Again and again: check the database. |
| `"event":"billing.notice.parse_failed"` (no other field) | A message that passed could not be read: it is stored as it came, and you get O3. Its payment is still found by the status reads. | Report it at once: NETOPIA's message may have changed shape. |
| `"event":"billing.notice.unknown_order"` (no other field) | A message that passed names an order the site does not know (neither a charge nor a test order). It is stored with no effect. | A single line: nothing. Several: report them; NETOPIA may be sending another shop's messages to this address. |
| `"event":"billing.payment.status_unexpected"`, with `status` | NETOPIA reported a status whose meaning it has not confirmed (for example `17`). Nothing is recorded on the charge; you get O3 naming the status (with a `billing.payment.owner_review` line). | Look the payment up in NETOPIA's admin and decide with the existing commands (`billing:dispute`, a refund); report the status. |
| `"event":"billing.payment.owner_review"`, with `state` | A payment was handed to you, and you got O3. `state` names NETOPIA's state. For `UNCLEAR`, nothing was recorded on the charge. (A lost dispute, status 10, writes `billing.chargeback.lost` instead.) | Do what the O3 says: look the payment up in NETOPIA's admin, then record what happened with the owner commands this section names. |
| `"event":"billing.setting.retired"`, with `key` | At its start the API found a setting of the previous card processor in `api.env` (`key` names it; its value is never printed). The API ignores it and starts normally. | Delete that line from `/etc/debateai/api.env`, and the key file it named if there is one, then restart `debateai-api` at a quiet moment. |
| `"event":"billing.quote.refused"`, with `code` `TAX_SERVICE_REFUSED` and `reason` | The tax service (Quaderno) refused to price a purchase. That is not an outage: most often the Quaderno key is wrong or revoked (`reason` `QUADERNO_HTTP_401` or `QUADERNO_HTTP_403`), or Quaderno rejects the request (`QUADERNO_HTTP_422`). The person is told to try again in a minute, and nothing is charged. The same event with `code` `TAX_SERVICE_UNAVAILABLE` is an outage of the tax service; with any other code it is one person's own refusal (for example `ALREADY_SUBSCRIBED` or `TAX_ID_INVALID`). | `TAX_SERVICE_REFUSED`: every purchase fails until it is fixed. Check the Quaderno key file and the Quaderno account at once; fix the key and restart `debateai-api`. `TAX_SERVICE_UNAVAILABLE`: nothing, unless it lasts; then check Quaderno's status page. |
| `"event":"billing.plans.tax_unavailable"`, with `country`, `code` and sometimes `reason` | The plans list (`/pricing` and the landing's price line) could not price one place's tax (a country, and in the US and Canada a postal code, which the line never names), so visitors from that place see no price at all ("The plans can't be shown right now") instead of the total with their tax that Terms §12 promises; a price before tax is never shown. `code` `TAX_SERVICE_UNAVAILABLE` is an outage of the tax service; `TAX_SERVICE_REFUSED` with `reason` `QUADERNO_HTTP_401` or `QUADERNO_HTTP_403` is a wrong or revoked Quaderno key; `TAX_ANSWER_MISMATCH` is an answer that was not the plan's net price in that country's currency. `TAX_QUESTIONS_SPENT` means the price pages have used their 40 questions for the day (one comes back about every 36 minutes); the checkout is not limited. After a failure the same place is asked again after a minute, then two, then four, up to an hour; the last good answer stays on the cards meanwhile. | `TAX_SERVICE_REFUSED`: as for `billing.quote.refused` above, check the Quaderno key file and account at once, fix the key and restart `debateai-api`. `TAX_SERVICE_UNAVAILABLE`: nothing, unless it lasts; then check Quaderno's status page. `TAX_QUESTIONS_SPENT`: read the `billing.plans.tax_asked` lines below to see which countries and visitors used them. `TAX_ANSWER_MISMATCH` again and again for a country: check that country's currency in the register's `currency_by_country` against what Quaderno answers for it. |
| `"event":"billing.plans.tax_asked"`, with `country`, `source` and `visitor` | The price pages asked Quaderno for one country's tax, which Quaderno counts as one API call. A country open for payment is asked about once a day, and again after a restart; a country closed for payment is never asked. `source` says what named the country: `CHOSEN` (picked on the page, or written in its address), `ACCOUNT`, `CONNECTION` or `DEFAULT`. `visitor` is what the visitor says it is: `BROWSER`, `BOT`, `SCRIPT` or `UNNAMED`; anyone can claim to be a browser. | Nothing. If Quaderno counts more calls than expected, count these lines by day and by `visitor`: the calls beyond them come from checkouts, renewals and invoices. |
| `"event":"billing.invoice.unknown"`, with `issuer`, `kind` and `code` | A legal document the site could not settle itself. `INVOICE_UNKNOWN`: SmartBill did not say whether it issued a Romanian invoice or credit note, and cannot be asked afterwards, so it may exist. `CREDIT_NOTE_MANUAL`: a credit note the site cannot issue itself (a second refund of one sale, or a refund made in NETOPIA's admin whose amount the site does not know). The owner summary lists it under "Invoices and credit notes to check by hand". | `INVOICE_UNKNOWN`: look in SmartBill the same day, because a Romanian document must reach e-Factura in time (your accountant knows the deadline). If it was issued, record it with `pnpm billing:invoice --record`; if not, re-queue it with `--requeue --confirm-not-issued` (**An invoice, a credit note or an email that was never sent**, below). `CREDIT_NOTE_MANUAL`: issue it by hand in SmartBill or Quaderno and record it with `--record`; for a `DASHBOARD_REFUND` line, record it with `--record` and the amount you refunded, `--amount` (**An invoice, a credit note or an email that was never sent**, below). |
| `"event":"billing.payment.mismatch"`, with `code` or `chargeKind` | A payment check found a payment that does not match its charge, so nothing was recorded and nothing moved: `PAYMENT_AMOUNT_MISMATCH` (the amount or the currency NETOPIA reports differs from the charge's) or `PAYMENT_CUSTOMER_MISMATCH` (NETOPIA echoes another client id than our customer's). The card **is** charged, and nothing refunds it by itself. The check ends there (a `billing.outbox.dead` line with the same code) and you get O3. | Look the payment up in NETOPIA's admin by the charge reference the O3 names (it is NETOPIA's order id) and, if no plan was given for it, refund it there by hand. A first payment's order then stays open and the account's next checkout waits for it: once you have refunded it, end it with `pnpm billing:order-end` (**A first order stuck after a refused payment**, above), or it ends by itself 24 hours after it was made. Report every such line: a mismatch on every first payment means NETOPIA reports amounts differently than the site reads them; stop sales (**Stopping sales, and switching billing off**, above) and report it at once. |
| `"event":"billing.chargeback"`, with `chargeKind` | NETOPIA reported a card dispute (status 9, 10 or 16) on a payment, and the site recorded it. For status 9 or 16, an active or past-due plan is paused (`SUSPENDED`): its paid features stop, and the person gets an email (M10). For status 10 (a lost dispute), the plan ends at once (see `billing.chargeback.lost`). With `code` `DUPLICATE_PAYMENT`, the dispute is on a payment that bought nothing (a second or refused payment of the same person, a card check, or a payment the site never saw paid), which never changes the plan. | For status 9 or 16: when NETOPIA tells you the outcome, record it with `pnpm billing:dispute` (**Disputes (chargebacks)**, above). For status 10: nothing. |
| `"event":"billing.chargeback.lost"`, with `chargeKind` and `ended` | NETOPIA reported a dispute as lost (status 10): the person's bank took the payment back. With `ended` `true`, the site has just ended the plan by itself, exactly as `pnpm billing:dispute --outcome lost` would: the person is on Free and was emailed that the plan has ended (M10_ENDED). With `ended` `false`, no plan changed: the payment bought nothing, its plan had already ended or was not active, its dispute was already recorded, or NETOPIA sent the same message again. You get one O3 `CHARGEBACK_LOST` for the payment. | No command is needed. Ask your accountant whether a cancelling invoice (storno) is needed for that payment. If NETOPIA later tells you the dispute was won after all, record that with `pnpm billing:dispute --outcome won`. |
| `"event":"billing.withdrawal.owner_review"`, with `source` | A withdrawal was recorded and the plan ended, but its refund cannot be worked out from our records (a refund made in NETOPIA's admin, or an earlier refund request, already touched one of the payments), so nothing was refunded. You get O2_WITHDRAWAL at once, and the owner summary lists it as `WITHDRAWAL_BY_OWNER` until you settle it. | Within 14 days of the withdrawal, work out what is due and settle it as **A withdrawal sent by email or on the model form**, above, says. |
| `"event":"billing.card.reminder"`, with `line` | Ten days before a renewal, a plan had no usable saved card, and the person was emailed M12 (`line` `EXPIRING`: the card expires first; `MISSING`: no card was kept from the last payment). | Nothing: the person changes the card in Settings. Many `MISSING` lines after first payments: report it; NETOPIA may not be sending the saved card (go-live row N-4). |
| `"event":"billing.cancel_link.failed"`, with `code` | Someone asked on `/cancel` for an emailed cancel link, and finding their plan or queuing the email failed, most often because the database did not answer. The page had already said a link is on its way, so the person gets no email (M9). | One: nothing; the person can ask again. Several, or the same code again and again: check the database and the API's other lines from the same minutes, and report the code. |
| `"event":"billing.mail.attachment_missing"`, with `kind` `ACCEPTED_TERMS` and `code` | A confirmation email (M1) went out without the Terms version the person accepted attached. `MAIL_TERMS_NOT_ARCHIVED`: that version's file is missing from the Terms archive (`apps/ui/legal/archive/`, §14.7); `MAIL_TERMS_NOT_RECORDED`: the site holds no record of which version the person accepted. | Report it the same day: the person is owed the Terms they accepted, so whoever runs the server finds the version and the account's address, and you send it to them. `MAIL_TERMS_NOT_ARCHIVED` also means the archive on this host lacks a version someone accepted (§14.7: never delete a file there): report that too, so the file is put back from the repository before the next confirmation email. Not so when the person accepted a text numbered 1.0 that a newer 1.0 text replaced: that is expected (§14.7). |
| `"event":"billing.provider_only.incomplete"`, with `missing` | Written once at each start of the API on the hosted site while billing is off: some of NETOPIA's four settings (`NETOPIA_API_BASE_URL`, `NETOPIA_POS_SIGNATURE`, `NETOPIA_API_KEY_PATH`, `NETOPIA_IPN_KEYS_PATH`) are in `api.env`, but not all four. `missing` names the first one left out, never a value. Nothing of NETOPIA is set up: the site does not answer NETOPIA's payment messages, so the owner's test orders get no confirmation. | Put the missing line in `api.env` (the guided setup writes all four together), or delete all four lines if NETOPIA is not meant to be set up yet, then restart the API. |
| `"event":"billing.payment.order_reused"`, with `orderId` | NETOPIA answered a renewal's first charge as an order it already knew (its error 56). That should never happen for a new charge. The answer was recorded as that order's payment and its normal check decides it; you get O3 `ORDER_REUSED`. | Look the order (`orderId`, our charge reference) up in NETOPIA's admin and make sure the card was charged only once; report it. |
| `"event":"billing.payment.start_failed"`, with `operation` and `code` | NETOPIA's payment page could not be opened (`operation` says for what: `checkout`, `upgrade` or `card_check`). Nothing was charged and nothing changed; the person was told the payment page could not be opened and may try again (except for `PAYMENT_PAYER_INCOMPLETE`, where the person is asked for the missing billing details instead). `code`: `PAYMENT_PROVIDER_UNAVAILABLE` (NETOPIA did not answer), `PAYMENT_CONFIGURATION_REFUSED` (NETOPIA refused our own setup; you get O3 `CHARGE_CONFIGURATION_REFUSED`, at most once an hour), `PAYMENT_CREDENTIALS_REFUSED` (NETOPIA refused our API key; with a `billing.payment.credentials_refused` line and O3 `CHARGE_CREDENTIALS_REFUSED`), `PAYMENT_OUTCOME_UNKNOWN` (the request may have reached NETOPIA; no page was kept, so nobody can pay it, and the person's next try closes it), `PAYMENT_PAYER_INCOMPLETE` (the billing details lack a name, a phone or a street; the person is asked for them) or `PAYMENT_RESPONSE_INVALID` (NETOPIA's answer could not be read). | One line: nothing. `PAYMENT_CONFIGURATION_REFUSED` or `PAYMENT_CREDENTIALS_REFUSED`: do what the O3 says. The same code again and again: run the check command (§14.2) and report it with the code. |

The payment checks that ended as a mismatch, newest first. Act only on rows of this host's environment (`live` on the
live host, `sandbox` on the sandbox server):

```sh
sudo -u postgres psql -d debateai -c "SELECT j.dead_at, c.payment_environment, j.ref AS charge_id, j.last_error_code FROM billing.outbox j JOIN billing.charge c ON c.charge_id = j.ref WHERE j.kind = 'VERIFY_PAYMENT' AND j.last_error_code IN ('PAYMENT_AMOUNT_MISMATCH', 'PAYMENT_CUSTOMER_MISMATCH') ORDER BY j.dead_at DESC LIMIT 20"
```

**Every other billing line records a normal event and needs nothing from you:** `billing.checkout.started` (a
checkout began), `billing.payment.verified` (a payment went through), `billing.refund` (a refund was made), `billing.refund.recorded_by_owner` (you recorded a NETOPIA refund with
`pnpm billing:refund-done`),
`billing.order.ended_by_owner` (you ended a stuck first order with `pnpm billing:order-end`),
`billing.country.refused` (a purchase the country rules refused), `billing.region.refused` (a purchase refused
because its billing address is in a region closed for payment, §14.6), `billing.cancel` and `billing.cancel.revoked` (a
cancel, and its undo), `billing.downgrade.scheduled`, `billing.upgrade.requested`, `billing.withdrawal` and
`billing.withdrawal.settled` (a withdrawal recorded, and one you settled), `billing.card.change.started`,
`billing.card.refused` (a new card from a blocked country), `billing.card.change.deferred` (a card change that waited
for a renewal's outcome; nothing changed), `billing.card.not_adopted` (a card check NETOPIA accepted whose saved card
could not become the plan's card; nothing changed and the person is asked to try again), `billing.cancel_link.sent`, `billing.erasure.stopped` and `billing.age_frozen.stopped` (the
plan of a deleted or age-frozen account ended), `billing.card.saved` (a saved card that arrived after its payment
was decided became the plan's card), `billing.card.revoked` (saved cards the site no longer needs were deleted, with
the reason and the count: replaced, their plan ended, never used, another system's, a test order's, or an account
erasure), `billing.card.purged` (the daily delete of revoked cards a day after their revocation, and of NETOPIA's raw
messages and the quarantine after 14 days), `billing.renewal.recovered_earlier` (an earlier attempt of a month NETOPIA now
reports paid was sent to its check instead of a new retry), `billing.charge.closed` (an unpaid payment page, such as an
upgrade the person left, was closed; a payment that still arrives for it is still applied, or refunded in full
(`UPGRADE_CLOSED`) through the refund path), and `billing.tax_summary.queued` (the quarterly summary was queued).

**e-Factura.** SmartBill sends each Romanian invoice to ANAF itself, through a setting in your SmartBill account. The
site does not read the e-Factura status back, so check it in SmartBill or in ANAF's SPV, as your accountant advises.
The quarterly summary lists every Romanian invoice and credit note whose acceptance by ANAF is not recorded yet, the
quarter's and any earlier quarter's, under "Romanian e-Factura documents to confirm", as the list to check. Each line names the document as its series and
number joined by a dash (for example `DBAI-0042`).

When you have ANAF's answer for a document, record it with `pnpm billing:efactura-status`, giving the document with
`--invoice` and the answer with `--status ACCEPTED` or `--status REJECTED`. An accepted document leaves the list; a
rejected one stays on it with its status, so you can see what still needs your accountant. The command asks for the
two values at the prompt:

```sh
# Paste the document exactly as the summary prints it (for example DBAI-0042) and press Enter; then type ACCEPTED or REJECTED and press Enter.
read -r INVOICE && read -r STATUS && systemd-run --pipe --wait --collect --uid=debateai-api --gid=debateai-api --property=EnvironmentFile=/etc/debateai/api.env --working-directory=/opt/debateai/dialectical-engine /usr/bin/pnpm billing:efactura-status --invoice "$INVOICE" --status "$STATUS"
```

It prints one line naming the document it recorded. A document the site never issued is refused
(`EFACTURA_DOCUMENT_UNKNOWN`) and nothing is written.

**An invoice, a credit note or an email that was never sent.** When a job that issues an invoice or a credit note,
or that sends an email, stops after its last try, the site emails you at once (O3, "Billing needs your attention (…)",
the brackets holding the code the job stopped with), and the owner summary lists it until it is settled: invoices and
credit notes under "Invoices and credit notes to check by hand", emails under "Emails that never went out". Below
each list the summary says what to do for each kind of line, and the email says it for its job. Typical causes: a wrong or revoked Quaderno key (`TAX_SERVICE_REFUSED`), Quaderno or
SmartBill not answering for more than about 15 hours (`TAX_SERVICE_UNAVAILABLE`, `INVOICE_SERVICE_UNAVAILABLE`), or
SmartBill not saying whether it issued an invoice (`INVOICE_UNKNOWN`: SmartBill cannot be asked afterwards, so the
invoice may be there already).

For an invoice or a credit note, settle the line with `pnpm billing:invoice`, giving the charge reference with
`--charge`, the document with `--kind INVOICE` or `--kind CREDIT_NOTE`, and one of these actions:

- `--record` with a document you issued or found by hand: for SmartBill (a Romanian sale) its series and number
  joined by a dash, as SmartBill prints it (for example `DBAI-0042`); for Quaderno its document id. The site stores
  it and, for an invoice, emails the customer the receipt (M2); a SmartBill document also joins the e-Factura list.
  A SmartBill receipt recorded this way names the invoice number but does not attach the PDF (a number typed by hand
  is never used to fetch a document for a customer); it tells the customer to write to you for a copy.
- `--record` with `--amount`, for a `DASHBOARD_REFUND` line only: a refund made in NETOPIA's admin that NETOPIA
  reported on the payment itself, so the site does not know its amount and queued no credit note. Issue the credit
  note by hand in SmartBill (a Romanian sale) or Quaderno, then record it with `--kind CREDIT_NOTE`, its document as
  above, and the amount you refunded, in the charge's own currency as the tax summary's "up to" line names it (lei for
  a Romanian sale, euro or dollars otherwise), in units and cents or bani (for example `50.00` for 50.00 RON). Never
  convert it to another currency. The amount can be at most what the payment held (the "up to" figure the tax summary
  gives for that charge). The line then leaves the list, and the
  quarter's tax summary subtracts the refund at that amount instead of listing it as "amount unknown". A charge has
  one credit note at most: if it already has one, the command refuses (`BILLING_INVOICE_ALREADY_RECORDED`), and that
  refund goes to your accountant. A refund transaction of a payment whose dashboard-refund credit note is recorded is
  already in the figures: do not take it off again. A `REFUNDED_BEFORE_START` line (a payment refunded in NETOPIA's admin before its plan started) needs no command: no invoice or credit note is owed, and `--record` refuses such a charge (`BILLING_INVOICE_REFUND_AMOUNT_UNKNOWN`, or `BILLING_INVOICE_ORIGINAL_MISSING` with `--amount`); take that sale and its refund out of its quarter's figures by hand.
- `--requeue` to let the site try the job again once the cause is fixed (the Quaderno key replaced, Quaderno or
  SmartBill answering again). A SmartBill job also needs `--confirm-not-issued`: add it only after you have checked
  in SmartBill that the document was NOT issued, because SmartBill would issue a second one. A Quaderno job needs no
  confirmation: Quaderno looks for the payment's document before it creates one.

A credit note that waits for its invoice (`INVOICE_ORIGINAL_MISSING`) comes after the invoice: record or re-queue
the invoice first, then re-queue the credit note. A line that says "nothing to issue or re-queue" (for example
`CREDIT_NOTE_REFUND_MISSING`: no refund is recorded for that sale) is not a document to make: the command refuses it,
and you tell whoever runs the server. The command asks for the values at the prompt. To record a document:

```sh
# Paste the charge reference as the summary prints it and press Enter; type INVOICE or CREDIT_NOTE and press Enter; then paste the document (for example DBAI-0042, or the Quaderno document id) and press Enter.
read -r CHARGE_REF && read -r KIND && read -r DOCUMENT && systemd-run --pipe --wait --collect --uid=debateai-api --gid=debateai-api --property=EnvironmentFile=/etc/debateai/api.env --working-directory=/opt/debateai/dialectical-engine /usr/bin/pnpm billing:invoice --charge "$CHARGE_REF" --kind "$KIND" --record "$DOCUMENT"
```

To record a dashboard refund's credit note with its amount (`DASHBOARD_REFUND` lines only):

```sh
# Paste the charge reference as the summary prints it and press Enter; paste the credit note (for example DBAI-0042, or the Quaderno document id) and press Enter; then type the amount you refunded in NETOPIA's admin, in the charge's own currency as the summary's "up to" line names it, in units and cents or bani (for example 50.00 for 50.00 RON), and press Enter.
read -r CHARGE_REF && read -r DOCUMENT && read -r AMOUNT && systemd-run --pipe --wait --collect --uid=debateai-api --gid=debateai-api --property=EnvironmentFile=/etc/debateai/api.env --working-directory=/opt/debateai/dialectical-engine /usr/bin/pnpm billing:invoice --charge "$CHARGE_REF" --kind CREDIT_NOTE --record "$DOCUMENT" --amount "$AMOUNT"
```

To re-queue a Quaderno job:

```sh
# Paste the charge reference as the summary prints it and press Enter; then type INVOICE or CREDIT_NOTE and press Enter.
read -r CHARGE_REF && read -r KIND && systemd-run --pipe --wait --collect --uid=debateai-api --gid=debateai-api --property=EnvironmentFile=/etc/debateai/api.env --working-directory=/opt/debateai/dialectical-engine /usr/bin/pnpm billing:invoice --charge "$CHARGE_REF" --kind "$KIND" --requeue
```

To re-queue a SmartBill job, only after checking in SmartBill that the document was not issued:

```sh
# Paste the charge reference as the summary prints it and press Enter; then type INVOICE or CREDIT_NOTE and press Enter.
read -r CHARGE_REF && read -r KIND && systemd-run --pipe --wait --collect --uid=debateai-api --gid=debateai-api --property=EnvironmentFile=/etc/debateai/api.env --working-directory=/opt/debateai/dialectical-engine /usr/bin/pnpm billing:invoice --charge "$CHARGE_REF" --kind "$KIND" --requeue --confirm-not-issued
```

It prints one line saying what it recorded or queued; a re-queued job that fails again is listed and emailed again.
A refusal is one code and nothing is written. What each code means, and what to do:

- `BILLING_INVOICE_USAGE`: the command line is not one of the forms above (a missing or repeated value, a kind other
  than INVOICE or CREDIT_NOTE, both `--record` and `--requeue`, or neither, or an `--amount` that is not units and cents
  (or bani) above zero, such as `50.00`, or that comes without `--record` and `--kind CREDIT_NOTE`). Run it again as
  shown.
- `BILLING_INVOICE_CHARGE_UNKNOWN`: no charge has that reference. Paste it again exactly as the summary prints it.
- `BILLING_INVOICE_OTHER_PAYMENT_SYSTEM`: the charge was paid in another payment system than the one this host's
  `NETOPIA_API_BASE_URL` names (NETOPIA's sandbox or live, or the previous card processor). It owes no document here:
  nothing to do on this host.
- `BILLING_INVOICE_CHARGE_NOT_PAID`: our records hold no payment for that charge, so no document is owed. If
  NETOPIA's admin shows it paid, tell whoever runs the server.
- `BILLING_INVOICE_ALREADY_RECORDED`: the charge already has that document. Nothing more to do. A charge has one
  credit note at most, so a credit note for a further refund of the same charge (for example a dashboard refund after
  one already credited) goes to your accountant.
- `BILLING_INVOICE_JOB_OPEN`: the job is already queued. Wait for it; if it fails again, it is listed and emailed again.
- `BILLING_INVOICE_NOTHING_LISTED`: no dead job of that kind is listed for that charge. Check the charge and the kind
  against the summary's line. A `DASHBOARD_REFUND` line (a refund made in NETOPIA's admin, amount unknown) has no
  job to re-queue: issue its credit note by hand and record it with `--record` and `--amount` (above).
- `BILLING_INVOICE_NOTHING_TO_ISSUE`: our records do not back the job (no refund is recorded for the sale, the job is
  malformed, or no payment is recorded), so there is no document to make. Tell whoever runs the server.
- `BILLING_INVOICE_CONFIRM_NOT_ISSUED_REQUIRED`: a SmartBill job is re-queued only with `--confirm-not-issued`. Check in
  SmartBill first; if the document is there, record it with `--record` instead.
- `BILLING_INVOICE_ORIGINAL_MISSING`: a credit note needs its invoice recorded first. Settle the invoice's own line,
  then the credit note.
- `BILLING_INVOICE_REFERENCE_INVALID`: the document does not fit the issuer. SmartBill takes `<series>-<number>` (for
  example `DBAI-0042`), Quaderno its document id.
- `BILLING_INVOICE_DOCUMENT_TAKEN`: that document is already recorded for another charge. Check the number in SmartBill
  or Quaderno and type the right one.
- `BILLING_INVOICE_REFUND_AMOUNT_UNKNOWN`: the credit note is for a refund made in NETOPIA's admin whose amount
  our records do not hold. Run the command again with `--amount` and the amount you refunded (above).
- `BILLING_INVOICE_NO_DASHBOARD_REFUND`: `--amount` is only for a `DASHBOARD_REFUND` line, and that charge holds no
  refund made in NETOPIA's admin of unknown amount. For any other credit note leave `--amount` out: the site
  credits the refund it recorded.
- `BILLING_INVOICE_AMOUNT_ABOVE_PAYMENT`: the amount is more than the payment held (the "up to" figure the tax summary
  gives for that charge). Check the refund in NETOPIA's admin and type its amount again.
- `BILLING_INVOICE_DATA_MISSING`: a paid charge without its quote or customer. Tell whoever runs the server.
- `BILLING_INVOICE_FAILED`, or any other code: the command could not finish (for example, the database did not
  answer) and wrote nothing. Run it again later; if it repeats, tell whoever runs the server and give the code.

An email that never went out is not sent again by itself, with one exception: the notice of a changed renewal amount
(M3). The changed amount is never charged until that notice has gone out; the renewal waits and sends it again when
its 7-business-day wait ends. For the others (the confirmation M1 with the Terms and the withdrawal form, a receipt
M2, a withdrawal's acknowledgement M8_RECEIVED or refund M8), the line says what to tell the customer yourself; ask
whoever runs the server for the account's address and report the code.

### 14.9 The sandbox run, end to end (OWNER-RUN)

Do this on a **separate, throwaway server** before switching billing on for real, never on the production host
(the owner's ruling of 2 October 2026). The run moves the billing clock a month ahead, and a host that ever ran with
that line must never go live (§14.8). Build the server from this kit like a new host, with its own database and no
real accounts, and destroy it at the end (step 8). It needs its own:

- **Domain and `PUBLIC_APP_URL`**: for example a `sandbox.` name of your domain pointing at it, with its own Caddy
  site (§6). NETOPIA's return and notify addresses and every emailed link are built from `PUBLIC_APP_URL` (§14.2), so
  the sandbox's payments and links lead to the sandbox server, never to the live site.
- **Sandbox values, through the guided setup** (§14.2): NETOPIA's sandbox POS signature, sandbox API key and sandbox
  public key, and Quaderno's sandbox address and key.
- **Dummy SmartBill line**: the API still reads `smartbill-credentials`, and it refuses a line that is not an
  email-like user, a colon and a token. At the setup's SmartBill questions, type the address `https://smartbill.invalid`,
  then `sandbox@example.invalid` as the API user and `not-a-token` at the hidden token prompt: the file then holds the
  dummy line `sandbox@example.invalid:not-a-token`. SmartBill has no sandbox: every invoice it issues is a real,
  numbered fiscal document, and e-Factura sends it to ANAF. The `.invalid` name is reserved and never resolves, so an
  accidental Romanian purchase fails harmlessly and issues nothing, and your real SmartBill token never sits on a
  throwaway server.
- **Register version with `countryPolicy`**: publish (§14.4) a version that carries `billingPolicy` with
  `enabled: true` and the `countryPolicy` member, from `deploy/vps/register/country-policy.example.json`. Without the
  member the publish seals the version and refuses it
  (`HOSTED_REGISTER_BOOT_CHECK_FAILED:BILLING_CONFIGURATION_INCOMPLETE`, §14.8), and the server cannot start billing.
  Whether §5's four conditions for that member ("Country data") must hold on a throwaway server that only you use is
  your call; they do hold for the live site. Steps 1–5 buy as a buyer in the United States, and step 4's withdrawal is
  open only to a country in `billingPolicy`'s `withdrawal_countries`. Since the owner's decision of 10 November 2026
  everyone the site serves gets the 14 days, so the code-owned list already names `"US"`: change nothing, on this
  server or the live host. If your hosted file carries its own `billingPolicy`, its `withdrawal_countries` must name
  every country the site serves, or the publish refuses it (`BILLING_POLICY_INVALID`).

The API refuses to start with `BILLING_STAGE_LIVE_INVOICER_REFUSED` if a sandbox NETOPIA address sits beside anything
but Quaderno's sandbox and a `.invalid` SmartBill address. Fill in the company's CUI first (§14.7): the sandbox server
builds the SmartBill connection too, so it also refuses to start with `BILLING_COMPANY_FACTS_UNVERIFIED:cui` while the
CUI is still in square brackets, and likewise while the company's name, registered office or general email address is
(`BILLING_COMPANY_FACTS_UNVERIFIED:registeredOffice`, for example), because the sandbox emails print them too. Run the
check command (§14.2) before step 1: every line must show a tick, except one. The plans line's cross ("…placeholders…")
is expected on this server unless you publish a price list here too; on the live host it must be a tick (go-live row
73). Write down what you see at each step; go-live row 15 needs your notes.

**Before step 1: read the journal of the first start with billing on.** Two minutes after that start, run the command
below. For the API's current start only, it prints the lines that say NETOPIA refused our key, a message did not pass,
or a status read failed, and billing's bracketed markers. It should print nothing except one
`billing.notice.unverified` line with `NOTICE_HEADER_MISSING` for each run of the check command since that start, and
one every 5 minutes when the notify alarm is on (`deploy/notify-alarm/README.md`). That line is the check's (or the
alarm's) own unsigned message (§14.2) and needs nothing:

```sh
journalctl --no-pager -u debateai-api@$label _SYSTEMD_INVOCATION_ID="$(systemctl show --property=InvocationID --value debateai-api@$label)" | grep -E 'credentials_refused|notice\.unverified|status_failed|BILLING_[A-Z_]+_PENDING'
```

Any other line it prints: look it up in the journal table of §14.8 and do what it says before going on. This filter
prints nothing else. To read every billing line of that start, run the command below as well, and look each line up in
the same table; a line the table leaves out is in its sentence "Every other billing line records a normal event", and
needs nothing:

```sh
journalctl --no-pager -u debateai-api@$label _SYSTEMD_INVOCATION_ID="$(systemctl show --property=InvocationID --value debateai-api@$label)" | grep -E '"event":"billing\.|\[BILLING_'
```

**Every purchase in steps 1–5 is made as a buyer in the United States (US)**, which pays in USD under the example's
price list and whose `pay` is on in `deploy/vps/register/country-policy.example.json`. Pick the United States as your
country, answer the "Do you live in …" question with yes, and give a state in the billing details. The invoice goes to
Quaderno's sandbox. NETOPIA's sandbox may refuse EUR and RON until the settlement form is signed, so the EUR and RON
payments come later, in step 7. Step 4's withdrawal needs `"US"` in `withdrawal_countries`, which the code-owned
list has carried since 10 November 2026 (above). The Romanian path (SmartBill, the attached
PDF) is proven only by the fake stack in step 6 and by the SmartBill contract tests, never in this run. For go-live row
74, ask once for a quote as a Romanian buyer and do not pay: on a fresh test account choose Plus, pick Romania, confirm
it, fill in a Romanian address, write down the total the page shows in lei (Quaderno's sandbox calculation in RON), and
leave without pressing **Subscribe and pay**.

**The stage clock only ever goes up.** Step 2 sets `BILLING_STAGE_CLOCK_OFFSET_DAYS=31`, and it stays at 31 through
steps 3, 4 and 5 (to see a second renewal, raise it to 62; never lower it or remove it during the run). While it is
set, the billing jobs record moved times, NETOPIA's reported times are moved forward by the same days, Quaderno's
sandbox invoices carry the moved dates (harmless in a sandbox), and debates are still admitted, and their spend
recorded, on the real clock, so the new plan's debate limits, its usage bars and a withdrawal's credit-used share are
not part of this run (the fake stack in step 6 proves the bars and the share). The owner commands
(`billing:withdraw`, `billing:dispute`, `billing:tax-summary`, `billing:efactura-status`, `billing:invoice`,
`billing:refund-done`) run on the real clock, so do not run them on this host while the line is set, except
`billing:refund-done` in step 4. The line never comes out: at the end the whole server is destroyed, its database with
it (step 8). A host must never go live holding rows written on a moved clock; a live start refuses while any is still
dated ahead (`BILLING_RECORDS_DATED_AHEAD`, §14.8).

1. **Pay.** Sign up from the pricing page, choose Plus, pick the United States as your country, confirm it, fill in the
   billing details, and press **Subscribe and pay**. On NETOPIA's sandbox page pay with the test card
   9900 0048 1022 5098 (any future expiry, CVV 111).
   - Expect: you come back to the site, the plan is active within seconds, and the confirmation (M1) and receipt (M2)
     emails arrive. Settings shows the saved card.
   - Then, on a second test account (the United States again: this account already has Plus, so a second checkout on it
     is refused with `ALREADY_SUBSCRIBED`), pay for Plus with the 3-D Secure test card 9900 0091 8421 4768 and write
     down how the bank's check looked.
2. **Renew.** Move the billing clock forward by a month.
   - Open `api.env` and add the line `BILLING_STAGE_CLOCK_OFFSET_DAYS=31`, then restart the API. Keep the line.
   - Two minutes after the restart, run the journal command from **Before step 1** again; it should print nothing
     except one `billing.notice.unverified` line with `NOTICE_HEADER_MISSING` for each run of the check command since
     the restart (and one every 5 minutes when the notify alarm is on). (Its second command, which reads every billing line, now shows the renewal's own lines too.)
   - Within two minutes, a payment with the saved card appears in NETOPIA's sandbox admin and a second receipt email
     arrives.
   - The API refuses to start with `BILLING_STAGE_CLOCK_LIVE_REFUSED` if the offset is set while
     `NETOPIA_API_BASE_URL` is a live address.

```sh
sudoedit /etc/debateai/api.env
```

```sh
systemctl restart debateai-api@$label
```

3. **Change the card.** In Settings, use Update card: correct a billing detail, press **Check my new card**, and pay
   the 0.00 check on NETOPIA's page with the test card 9900 0048 1022 5098.
   - Expect: Settings shows the new card, and no money is taken or held. Write down whether NETOPIA showed 0.00 and
     whether the card was saved (go-live row N-11).
   - The "we couldn't take the payment" emails (M5a–c) and the move to Free (M6) are proven by the fake stack in step 6.
4. **Withdraw.** On a fresh test account (the United States again), pay for Plus, then in Settings press Withdraw within
   14 days and then **Confirm withdrawal**. No password or authenticator code is asked (the owner's ruling of 4 November 2026).
   - Expect the acknowledgement email (M8_RECEIVED) and the Free plan. The refund is the whole payment: a withdrawal
     gives back the price times the share of the plan's credit not used (the owner's decision of 16 November 2026; the
     days gone by do not count), and on this host's moved clock no credit is counted as used, even if the account ran
     a debate.
   - The site sends that refund to NETOPIA's sandbox itself: expect the refund email (M8) with no command run, and no
     O2_REFUND_DUE. Check in NETOPIA's sandbox admin that the payment shows one refund of the whole amount. If an
     O2_REFUND_DUE or an O2 comes instead, settle it as **A refund handed to you** (§14.8) says, and write down its
     code.
5. **Cancel through the emailed link.** On another test account (the United States again), pay for Plus first: a cancel
   link is sent only for a plan that is paid and not cancelled yet. Then open `/cancel` signed out and enter the
   account's email.
   - Open the link in the email (M9) and press the button.
   - Expect the cancellation email (M7), and Settings saying when the plan ends.
6. **What the sandbox cannot show.** The fake stack proves the rest: a failing card through the retries to Free, a
   card from a blocked country refunded in full and its checkout ended, a renewal whose answer was lost settled by its
   status read without a second charge, the Romanian invoice (its line at 21 % and its PDF attached to the receipt), the
   amount a renewal charges (the plan's price plus tax worked out again on the day) and the amount a withdrawal refunds,
   both checked at the fake NETOPIA, an upgrade paid on NETOPIA's page (the part-month price difference charged, and the
   new plan's extra debate credit for the rest of the month), an account deletion (the renewal stopped at once, the
   paid plan kept until the deletion runs, then ended), a payment whose message never arrived found by its status read,
   the quarter's summary email to you and the email you get at once when an invoice job fails,
   and a card dispute: the plan paused once, with one email, counted once in the quarter summary, and given back by
   `billing:dispute --outcome won`. Run both commands below from the repository's `dialectical-engine` folder on your
   own computer, not on the host (each starts its own database and fakes, and never touches the sandbox keys). Start
   the second only after the first has finished, because each starts its own database:

```sh
pnpm exec vitest run tests/integration/billing-whole-flow.test.ts
```

```sh
pnpm exec vitest run tests/integration/billing-dispute-fake-stack.test.ts
```

After the run, count what the sandbox server's database recorded. You should see one `SUCCEEDED` per paid charge and
one `REFUNDED` per refund:

```sh
sudo -u postgres psql -d debateai -c "SELECT kind, count(*) FROM billing.charge_event GROUP BY kind ORDER BY kind"
```

No charge may be left with an unknown outcome. This lists each charge that has a `SUBMIT_UNKNOWN` and neither a
`SUCCEEDED` nor a `FAILED`; it should print no row:

```sh
sudo -u postgres psql -d debateai -c "SELECT c.charge_id, c.kind, c.created_at FROM billing.charge c WHERE EXISTS (SELECT 1 FROM billing.charge_event u WHERE u.charge_id = c.charge_id AND u.kind = 'SUBMIT_UNKNOWN') AND NOT EXISTS (SELECT 1 FROM billing.charge_event f WHERE f.charge_id = c.charge_id AND f.kind IN ('SUCCEEDED', 'FAILED')) ORDER BY c.created_at"
```

7. **NETOPIA's own test of our flow.** NETOPIA asked to test our checkout before it approves the shop. Give NETOPIA the
   sandbox server's address and a test account, let them pay and renew as in steps 1–4, and write down what they
   report. Then record the facts the build still assumes, with the sandbox tool (spec §2.20.3), into a private folder
   on the server. Make the folder once:

```sh
install -d -m 0700 -o debateai-api -g debateai-api /var/tmp/netopia-capture
```

   Then run its subcommands one by one as the API's user, starting with its own check:

```sh
systemd-run --pipe --wait --collect --uid=debateai-api --gid=debateai-api --property=EnvironmentFile=/etc/debateai/api.env --working-directory=/opt/debateai/dialectical-engine /usr/bin/pnpm billing:netopia-sandbox check
```

   Start a payment of 1.00. It prints the tool order's id (`NETOPIA_SANDBOX_ORDER=`) and a payment address
   (`NETOPIA_SANDBOX_PAY=`): write the id down, open the address and pay with the test card 9900 0048 1022 5098.

```sh
systemd-run --pipe --wait --collect --uid=debateai-api --gid=debateai-api --property=EnvironmentFile=/etc/debateai/api.env --working-directory=/opt/debateai/dialectical-engine /usr/bin/pnpm billing:netopia-sandbox start --capture-dir /var/tmp/netopia-capture --amount 1.00
```

   Once it is paid, read that order's status twice, with NETOPIA's payment number and without it. Each read prints the
   state, NETOPIA's status, the amount and the currency on one line, for example
   `NETOPIA_SANDBOX_STATUS=PAID:3:1.00 USD`: check that the line names the currency the payment was started in. A line
   ending in `NO_CURRENCY` means NETOPIA's answer named none; the site would count such a payment as a mismatch and give
   no plan, so write it down and hand the capture folder to a developer session:

```sh
# Paste the tool order's id the start printed and press Enter.
read -r ORDER && systemd-run --pipe --wait --collect --uid=debateai-api --gid=debateai-api --property=EnvironmentFile=/etc/debateai/api.env --working-directory=/opt/debateai/dialectical-engine /usr/bin/pnpm billing:netopia-sandbox status --capture-dir /var/tmp/netopia-capture --order "$ORDER"
```

```sh
# Paste the tool order's id the start printed and press Enter.
read -r ORDER && systemd-run --pipe --wait --collect --uid=debateai-api --gid=debateai-api --property=EnvironmentFile=/etc/debateai/api.env --working-directory=/opt/debateai/dialectical-engine /usr/bin/pnpm billing:netopia-sandbox status --capture-dir /var/tmp/netopia-capture --order "$ORDER" --no-ntp-id
```

   Read the status of an order NETOPIA does not know. It may print a refusal code and end with an error when NETOPIA's
   answer differs from what the build expects; the capture is written all the same, and that answer is what it is for:

```sh
systemd-run --pipe --wait --collect --uid=debateai-api --gid=debateai-api --property=EnvironmentFile=/etc/debateai/api.env --working-directory=/opt/debateai/dialectical-engine /usr/bin/pnpm billing:netopia-sandbox status --capture-dir /var/tmp/netopia-capture --unknown-order
```

   Start the 0.00 card check. It prints its own tool order's id and payment address: write the id down, open the
   address and pay with the same test card.

```sh
systemd-run --pipe --wait --collect --uid=debateai-api --gid=debateai-api --property=EnvironmentFile=/etc/debateai/api.env --working-directory=/opt/debateai/dialectical-engine /usr/bin/pnpm billing:netopia-sandbox zero --capture-dir /var/tmp/netopia-capture
```

   Charge 1.00 to the card the first payment saved. It prints the charge's own tool order's id: write that down too.

```sh
# Paste the id of the first payment's tool order (the one start printed) and press Enter.
read -r ORDER && systemd-run --pipe --wait --collect --uid=debateai-api --gid=debateai-api --property=EnvironmentFile=/etc/debateai/api.env --working-directory=/opt/debateai/dialectical-engine /usr/bin/pnpm billing:netopia-sandbox charge --capture-dir /var/tmp/netopia-capture --from-order "$ORDER"
```

   **Once NETOPIA's sandbox accepts EUR and RON**, also run `start --currency RON` and `start --currency EUR` (each then
   paid on its page, and `status --order` and `fixture --order` run for each, within the same 14 days), so the
   recording shows a payment's status and message in each currency; check that each status line names RON or EUR, the
   currency that payment was started in. Take each currency's payment all the way to its fixture (start, pay on its
   page, `status --order`, `fixture --order`) before you start the next one, so the newest start, status read and
   first message all belong to one payment: turning the captures into fixtures keeps only the newest of each, and the
   recorded suite compares them. Then, on a fresh test account on the site, buy Plus once as a German buyer, as
   in step 1 but with Germany as your country: it pays in EUR, and it is Quaderno's sandbox calculation and sale in EUR
   for go-live row 74. If NETOPIA's sandbox refuses them before the settlement form is signed, wait for the form.

   Once NETOPIA's messages for the three orders have arrived, and within 14 days (the raw messages are deleted after
   that), store each order's messages: run this once for each of the three ids (the payment's, the card check's and
   the charge's):

```sh
# Paste one of the three tool order ids and press Enter.
read -r ORDER && systemd-run --pipe --wait --collect --uid=debateai-api --gid=debateai-api --property=EnvironmentFile=/etc/debateai/api.env --working-directory=/opt/debateai/dialectical-engine /usr/bin/pnpm billing:netopia-sandbox fixture --capture-dir /var/tmp/netopia-capture --order "$ORDER"
```

   Copy the capture folder to your own computer and keep it private. There, from the repository's `dialectical-engine`
   folder, turn it into fixtures:

```sh
# Paste the path of the copied capture folder and press Enter; then the last day you recorded, as YYYY-MM-DD (for example 2026-10-20), and press Enter.
read -r CAPTURE_DIR && read -r RECORDED_ON && pnpm exec tsx tools/billing/scrub-netopia-fixture.ts --capture-dir "$CAPTURE_DIR" --out tests/fixtures/netopia --recorded-on "$RECORDED_ON"
```

   Read the fixtures it wrote, then run the recorded suite:

```sh
pnpm exec vitest run tests/unit/payments-netopia-recorded-fixtures.test.ts
```

   Commit the scrubbed fixtures only when that suite is green (go-live row for the recording). A red run means: do not
   commit, keep the raw folder private, and hand it to a developer session.
8. **Destroy the sandbox server.** Once your notes are written and both fake-stack runs have passed, delete the server
   and its disks at your hosting provider and remove the sandbox domain's DNS record. Keep the server until step 7's RON
   and EUR runs (`start --currency RON` and `start --currency EUR`) are done, with the German purchase; if NETOPIA's
   sandbox accepts EUR and RON only after you destroyed it, build a sandbox server again as above for those runs
   (go-live row 74). If you set up its nightly
   backup (§9), it must have had its own storage: delete that too. Never copy its database, a backup of it or its
   `api.env` to the live host, and never point the sandbox server at live: go live on the production host, as §14.8
   says.

**The small live test, with billing off.** NETOPIA says monthly payments can only be tested with a real card on live.
Do it on the production host once NETOPIA has switched on recurring payments, before billing goes on (§1.6 item 6 of
the spec). Run the guided setup's NETOPIA section with the **live** values; with billing off the API then starts in the
provider-only mode (§14.2): it serves only NETOPIA's notify address, and runs only the daily cleanup. Make the private
folder as in step 7, and put your own billing details (first and last name, email, phone, country, region, city, postal
code, street) as one JSON object in `/var/tmp/netopia-capture/payer.json`, with the fields `firstName`, `lastName`,
`email`, `phone`, `country`, `region`, `city`, `postalCode` and `street`:

```sh
install -m 0600 -o debateai-api -g debateai-api /dev/null /var/tmp/netopia-capture/payer.json
```

```sh
sudoedit /var/tmp/netopia-capture/payer.json
```

Then pay 1.00 with your own card on NETOPIA's live page. The tool refuses any live payment without both
`--live --i-understand-this-charges-my-card`:

```sh
systemd-run --pipe --wait --collect --uid=debateai-api --gid=debateai-api --property=EnvironmentFile=/etc/debateai/api.env --working-directory=/opt/debateai/dialectical-engine /usr/bin/pnpm billing:netopia-sandbox start --capture-dir /var/tmp/netopia-capture --amount 1.00 --payer /var/tmp/netopia-capture/payer.json --live --i-understand-this-charges-my-card
```

Open the payment address it prints and pay. Then charge 1.00 to the card that payment saved, giving the tool order's
id it printed and the internet address you paid from:

```sh
# Paste the tool order's id the start printed and press Enter; then the internet address you paid from and press Enter.
read -r ORDER && read -r PAYER_IP && systemd-run --pipe --wait --collect --uid=debateai-api --gid=debateai-api --property=EnvironmentFile=/etc/debateai/api.env --working-directory=/opt/debateai/dialectical-engine /usr/bin/pnpm billing:netopia-sandbox charge --capture-dir /var/tmp/netopia-capture --from-order "$ORDER" --payer /var/tmp/netopia-capture/payer.json --payer-ip "$PAYER_IP" --live --i-understand-this-charges-my-card
```

Refund both payments in NETOPIA's live admin, and check that the site stored both messages:

```sh
sudo -u postgres psql -d debateai -c "SELECT n.received_at, n.provider_status, o.outcome FROM billing.payment_notice n JOIN billing.payment_notice_outcome o ON o.notice_id = n.notice_id WHERE n.payment_environment = 'live' AND o.outcome <> 'DUPLICATE' ORDER BY n.received_at DESC LIMIT 10"
```

Every row must say `TOOL_ORDER`. A message NETOPIA sent again adds a `DUPLICATE` row, which the query leaves out.
Write down what you saw for the go-live list. The card this test saved is revoked by
the daily cleanup once it is a day old (so make the charge above on the day you pay), and deleted a day after that.
Then delete the live capture folder: it
holds your own details, and nothing in it is committed:

```sh
rm -r /var/tmp/netopia-capture
```
