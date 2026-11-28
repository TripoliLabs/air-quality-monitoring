# Infrastructure — netcup

One server, ordered by hand from netcup (VPS 1000, Ubuntu 24.04). There is no staging
server and no OpenTofu: netcup has no official provider and the server is created once.
Changes are tried on the local `docker compose` stack first.

- `bootstrap.sh`: run once as root on the fresh server (safe to run again). Docker,
  automatic security updates, the `admin` and `deploy` users, the firewall, swap, log
  limits, the nightly backup schedule, `/opt/atrigrid` and `/mnt/data`.
  `bootstrap.sh --lock-ssh` then turns off password and root logins.
- `docker-firewall.sh`: installed by bootstrap. Docker's published ports skip UFW, so
  this applies the same allow-list (80, 443, 1700/udp) to them.

Step-by-step instructions: [production runbook](../docs/production-deployment.md).
