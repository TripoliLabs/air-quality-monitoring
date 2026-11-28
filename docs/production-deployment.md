# Production deployment — netcup

From nothing to a running production server, then day-to-day operations. Written so
that someone who did not set it up can follow it.

There is **one server** (a netcup VPS 1000: 4 vCPU, 8 GB RAM, Ubuntu 24.04) and **no
staging**. The local `docker compose` stack is where changes are tried first.

| Path | What it does |
| --- | --- |
| `infra/bootstrap.sh` | Sets up a fresh server once: Docker, users, firewall, updates, swap, backup schedule. |
| `deploy/compose/` | The production Compose file. |
| `deploy/caddy/` | HTTPS, the website's files, and `/api` to the live API. |
| `deploy/chirpstack/`, `deploy/mqtt/` | ChirpStack and Mosquitto, with credentials from the server's `.env`. |
| `deploy/scripts/deploy.sh` | Deploys one version with no downtime. |
| `deploy/scripts/setup-production-secrets.sh` | Writes `/opt/atrigrid/.env` and the Mosquitto password file. |
| `deploy/backups/backup-logical.sh` | Nightly dump of both databases, copied off the server. |
| `scripts/db-restore-drill.sh` | Restores a backup into throwaway containers and checks it. |
| `.github/workflows/deploy.yml` | Builds, scans and pushes the images after CI on `main`, then deploys. Also run by hand to roll back. |

## How a deploy works

1. A merge to `main` runs CI.
2. When CI passes, the deploy workflow builds four images (`atrigrid-api`,
   `atrigrid-ingestion`, `atrigrid-migrate`, `atrigrid-site`), scans each with Trivy,
   and only then pushes them to GHCR tagged with the commit SHA. An image that fails
   the scan is never published, so it can never be deployed.
3. The deploy job copies `deploy/` to `/opt/atrigrid/deploy` over SSH and runs
   `deploy.sh <sha>`.

Nothing is built on the server. GitHub holds no application secret, only the deploy key.

## No downtime

A deploy must never take the website offline, and should not fail a single request.

| Part | How it is replaced |
| --- | --- |
| **Website** | It is plain files. The `site` image copies them into a volume that Caddy serves itself. New hashed files are added next to the old ones, and `index.html` is swapped last with an atomic rename. The site never depends on a running container, so it stays up even if the API is down. Old hashed files are kept for 30 days, so a tab opened before a deploy can still load them. |
| **API** | It runs in one of two slots, **blue** or **green**. The new version starts in the idle slot. Caddy checks each slot's `/health/ready` every second and only sends requests to a slot that answered 200, so the new one gets nothing until it is ready. Then the old slot is told to drain (`/tmp/drain` makes its `/health/ready` answer 503, while `/health` stays 200), Caddy stops choosing it within a second, and it is stopped a few seconds later after finishing what it was handling. |
| **Ingestion** | One instance, replaced in place. It keeps a persistent MQTT session with a fixed client id, and ChirpStack publishes at QoS 1, so uplinks that arrive during the few seconds it is down wait in Mosquitto and are delivered when it reconnects. |
| **Postgres, TimescaleDB, Redis, Mosquitto, ChirpStack, Caddy** | Never restarted by a deploy. `deploy.sh` only starts them if they are missing. Caddy is only reloaded, which drops no connection. |

If the new API never becomes healthy, it is removed and the live one carries on
untouched; the job fails and nothing changed for users. If the new ingestion is not
healthy, the previous version is started again and the job fails.
`/opt/atrigrid/.deploy.env` records which slot is live and which version each part runs.

### Phones that installed the site as an app

An installed app keeps the page and its code on the phone, and a service worker
(`/sw.js`) decides when to replace them. Caddy serves `/sw.js` and the manifest with
`no-cache`, and `publish-site.sh` swaps `sw.js` in last, after `index.html`. Every deploy
produces a different `sw.js`, **including a rollback**: the file lists the exact files of
that version, so an older version's `sw.js` differs from the one on the phone and is
picked up like any other update. The app checks for it every hour and each time it is
opened. Old hashed files are kept for 30 days, which also covers a phone that has not
opened the app for a while.

### The rule this depends on

**Migrations must work with the version that is currently live**, because for a few
seconds both API versions use the same database. Add first, remove later: add a column
in one release, use it, drop the old one in a later release. Never rename or drop
something the live code still reads.

### Rehearsing a deploy locally

Build the four images with a fake SHA, then run `deploy.sh` against a local folder with
`SKIP_PULL=1 ATRIGRID_ROOT=<folder> COMPOSE_OVERRIDE=<override.yaml>`, where the override
maps Caddy to free ports and replaces the `/mnt/data` paths. `scripts/test-deployment.sh`
checks the script's failure paths without Docker; it runs in CI.

## First-time setup

### 1. Order the server

Order a **VPS 1000** from netcup with **Ubuntu 24.04**, in Vienna or Nuremberg (closest
to Lebanon). Keep access to the netcup console: it is the way back in if SSH breaks.

### 2. Make two SSH keys

On your own machine:

```bash
ssh-keygen -t ed25519 -f ~/.ssh/atrigrid_admin  -C atrigrid-admin             # yours
ssh-keygen -t ed25519 -f ~/.ssh/atrigrid_deploy -N "" -C atrigrid-deploy      # GitHub's
```

### 3. Bootstrap the server

```bash
scp infra/bootstrap.sh infra/docker-firewall.sh ~/.ssh/atrigrid_admin.pub ~/.ssh/atrigrid_deploy.pub root@SERVER:/root/
ssh root@SERVER 'bash /root/bootstrap.sh /root/atrigrid_admin.pub /root/atrigrid_deploy.pub'
```

This installs Docker and automatic security updates, creates `admin` (sudo, key only)
and `deploy` (Docker, no sudo), opens only 22/tcp, 80/tcp, 443/tcp and 1700/udp (also
for Docker's published ports, which skip UFW otherwise), adds 2 GB of swap, caps
container logs, schedules the nightly backup and creates `/opt/atrigrid` and `/mnt/data`.
It is safe to run again.

In a **new terminal**, check that you can get in as `admin`:

```bash
ssh -i ~/.ssh/atrigrid_admin admin@SERVER 'sudo -n true && echo ok'
```

Only then turn off password and root logins:

```bash
ssh -i ~/.ssh/atrigrid_admin admin@SERVER 'sudo bash /root/bootstrap.sh --lock-ssh'
```

`deploy` has no sudo, but being in the `docker` group is effectively root. That is why
its key lives only in GitHub's secrets.

### 4. Point the domain at the server

Create `A` records for `DOMAIN` and `www.DOMAIN` pointing at the server's IPv4 address.
Caddy gets the certificates by itself on the first start.

### 5. Write the secrets on the server

```bash
scp -r deploy admin@SERVER:/tmp/atrigrid-deploy
ssh admin@SERVER
sudo install -d -o deploy -g deploy /opt/atrigrid/deploy
sudo cp -r /tmp/atrigrid-deploy/. /opt/atrigrid/deploy/ && sudo chown -R deploy:deploy /opt/atrigrid/deploy
sudo -iu deploy bash /opt/atrigrid/deploy/scripts/setup-production-secrets.sh DOMAIN you@example.com
```

This writes `/opt/atrigrid/.env` (owned by `deploy`, mode 600) with random passwords for
both databases, Redis, ChirpStack and the three Mosquitto users, and the hashed Mosquitto
password file. Running it again never changes an existing value.

Then fill in the backup bucket (any S3-compatible storage, such as Cloudflare R2):
`BACKUP_S3_BUCKET`, `BACKUP_S3_ENDPOINT`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`.

```bash
sudo -iu deploy nano /opt/atrigrid/.env
```

**Keep a copy of `.env` in a password manager.** It is not in Git and not in the backups.
A database password is fixed the first time that database starts; changing it later in
`.env` alone locks the apps out, so change it inside the database too.

### 6. Connect GitHub

In the repository's settings, under *Environments*, create `production` (you can require
an approval before each deploy). Add:

| Kind | Name | Value |
| --- | --- | --- |
| Environment secret | `DEPLOY_HOST` | The server's IPv4 address |
| Environment secret | `DEPLOY_SSH_KEY` | The contents of `~/.ssh/atrigrid_deploy` (the private file) |
| Environment secret | `DEPLOY_KNOWN_HOSTS` | The output of `ssh-keyscan -t ed25519 SERVER_IP` |
| Repository variable | `DEPLOY_ENABLED` | `true` |

`DEPLOY_KNOWN_HOSTS` pins the server's identity, so the workflow never trusts whoever
happens to answer on that address. Compare its fingerprint with the netcup console first.
Until `DEPLOY_ENABLED` is `true`, `main` builds and pushes images but skips the deploy.

### 7. First deploy

Run the **CD - Build & Deploy** workflow by hand with the full SHA of the latest `main`
commit (or push to `main`). The first deploy also starts the databases, Mosquitto,
ChirpStack and Caddy.

Then check:

- `https://DOMAIN` shows the site and `https://DOMAIN/api/health` answers `ok`;
- ChirpStack's UI through a tunnel: `ssh -L 8080:127.0.0.1:8080 admin@SERVER`, then
  open http://localhost:8080, change the default `admin` password, and add the gateway
  and the devices;
- readings arrive: `dc logs -f ingestion` (see below).

Then give the API a ChirpStack API key, so it can send config commands to the nodes:

1. In ChirpStack's UI (through the tunnel), open *API keys* and add one; copy the token
   (it is shown only once).
2. Put it in `/opt/atrigrid/.env` as `CHIRPSTACK_API_TOKEN='…'`
   (`sudo -iu deploy nano /opt/atrigrid/.env`).
3. Redeploy (run the workflow again) so the API picks it up. Until then
   `POST /api/sensors/:id/config` answers 502 and the command is kept as `failed`.

## Operating it

On the server, as `admin`:

```bash
cd /opt/atrigrid
alias dc='sudo docker compose --env-file .env --env-file .deploy.env -f deploy/compose/docker-compose.prod.yml --profile blue --profile green'

sudo cat .deploy.env     # which slot is live, and which version each part runs
dc ps                    # what is running, and whether it is healthy
dc logs -f api-blue      # the live API's log (api-green if green is live)
dc logs -f ingestion     # uplinks as they are stored, one JSON line each
```

There is no monitoring stack. Every service logs to stdout, Docker keeps the last
100 MB per container, and `dc logs` reads them.

### Roll back

Run the deploy workflow by hand with the SHA of the last good commit. It is an ordinary
deploy, so it has no downtime either, and it brings back that commit's Compose file and
configs too.

Migrations only go forwards. If a release changed the database in a way older code
cannot read, rolling back the code is not enough: ship a fix forward, or restore the
backup taken before it.

### Change a backing service

A deploy never restarts Postgres, TimescaleDB, Redis, Mosquitto, ChirpStack or Caddy.
To upgrade one or apply a changed config, do it by hand, at a quiet time:

```bash
dc pull mqtt && dc up -d mqtt
```

## Backups

- **Nightly at 02:00 UTC**, `backup-logical.sh` dumps both databases (`pg_dump -Fc`),
  records the image version and a checksum, and uploads them to the bucket under
  `logical/`. A `.complete` marker is uploaded only after both succeed. Seven days are
  kept on the server; keep at least 30 days in the bucket (a lifecycle rule).
- A failure is written to `/mnt/data/backups/logical/last-run.status` and to the
  system log.

```bash
sudo -iu deploy bash /opt/atrigrid/deploy/backups/backup-logical.sh   # run one now
sudo cat /mnt/data/backups/logical/last-run.status
journalctl -t atrigrid-backup --since yesterday
```

Daily dumps mean up to a day of readings can be lost if the server dies. There is no
point-in-time recovery for now.

### Restore drill (monthly)

Download a completed pair with its `.image` and `.sha256` files, then on any machine
with Docker:

```bash
bash scripts/db-restore-drill.sh relational_TIMESTAMP.dump telemetry_TIMESTAMP.dump
```

It restores both into throwaway containers with no network, checks the sensors, the
readings, the hypertable and the hourly aggregate, then deletes them. TimescaleDB needs
`timescaledb_pre_restore()` before a serial `pg_restore` and `timescaledb_post_restore()`
after; the drill does both. Never use `pg_restore -j` for it.

A restore you have never run is not a backup.

### If the server is lost

1. Order a new one and follow steps 1–5, putting `.env` back from the password manager
   instead of running the secrets script.
2. Start the empty databases: `dc up -d postgres timescaledb`.
3. Restore each dump into them as the drill does (`pg_restore --exit-on-error --no-owner
   --no-privileges`, with the TimescaleDB pre/post calls).
4. Update `DEPLOY_HOST` and `DEPLOY_KNOWN_HOSTS` in GitHub, run the deploy workflow,
   and point the DNS at the new address.
