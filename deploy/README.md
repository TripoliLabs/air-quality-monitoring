# Runtime deployment

Production runs on one netcup server. Follow the
[production runbook](../docs/production-deployment.md) from bootstrap to recovery.

- `compose/`: the production stack. Images from GHCR, nothing built on the server.
- `caddy/`: HTTPS, the website's files (served by Caddy itself), and `/api` to the live API slot.
- `chirpstack/`: production config, credentials from the environment, uplinks at QoS 1.
- `mqtt/`: Mosquitto with a user and topic permissions per service.
- `scripts/deploy.sh`: no-downtime deploys (website files, blue/green API, ingestion in place).
- `scripts/setup-production-secrets.sh`: writes `/opt/atrigrid/.env` once.
- `scripts/publish-site.sh`: copies a website version into Caddy's folder (inside the site image).
- `backups/`: nightly dumps of both databases, copied off the server.
- `local/`: config for the local development stack.
- `onprem/`: gateway-box notes.

Secrets live only in `/opt/atrigrid/.env` on the server. Data lives in `/mnt/data`.
