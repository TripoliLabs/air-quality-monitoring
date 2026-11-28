#!/usr/bin/env bash
# Run as root on a fresh Ubuntu 24.04 server. Re-running preserves data and keys.
# bootstrap.sh <admin-public-key-file> <deploy-public-key-file>
# bootstrap.sh --lock-ssh (only after testing an independent admin SSH session)
set -euo pipefail
[[ $(id -u) == 0 ]] || { echo 'Run as root.' >&2; exit 1; }
# shellcheck source=/dev/null
source /etc/os-release
[[ "$ID" == ubuntu && "$VERSION_ID" == 24.04 ]] || { echo 'Ubuntu 24.04 required.' >&2; exit 1; }
if [[ "${1:-}" == --lock-ssh ]]; then
  test -s /home/admin/.ssh/authorized_keys
  id admin >/dev/null
  install -d -m 755 /etc/ssh/sshd_config.d
  cat > /etc/ssh/sshd_config.d/00-atrigrid.conf <<'EOF'
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
EOF
  sshd -t
  systemctl reload ssh
  echo 'SSH locked: use admin key access; retain the Netcup console for recovery.'
  exit 0
fi
ADMIN_KEY="${1:?Provide admin public key file}"
DEPLOY_KEY="${2:?Provide deploy public key file}"
ssh-keygen -lf "$ADMIN_KEY" >/dev/null
ssh-keygen -lf "$DEPLOY_KEY" >/dev/null
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get upgrade -y
apt-get install -y docker.io docker-compose-v2 ufw unattended-upgrades \
  ca-certificates curl openssl python3 sudo cron unzip
# The backup upload uses the AWS CLI. Ubuntu 24.04 has no apt package for it, so
# install AWS's own build (v2) once.
if ! command -v aws >/dev/null; then
  aws_tmp=$(mktemp -d)
  curl -fsSL "https://awscli.amazonaws.com/awscli-exe-linux-$(uname -m).zip" -o "$aws_tmp/awscli.zip"
  unzip -q "$aws_tmp/awscli.zip" -d "$aws_tmp"
  "$aws_tmp/aws/install"
  rm -rf "$aws_tmp"
fi
systemctl enable --now docker cron
for account in admin deploy; do
  id "$account" >/dev/null 2>&1 || useradd --create-home --shell /bin/bash "$account"
  install -d -m 700 -o "$account" -g "$account" "/home/$account/.ssh"
done
usermod -aG sudo admin
usermod -aG docker deploy
printf 'admin ALL=(ALL) NOPASSWD: ALL\n' > /etc/sudoers.d/atrigrid-admin
chmod 440 /etc/sudoers.d/atrigrid-admin
visudo -cf /etc/sudoers.d/atrigrid-admin
install -m 600 -o admin -g admin "$ADMIN_KEY" /home/admin/.ssh/authorized_keys
install -m 600 -o deploy -g deploy "$DEPLOY_KEY" /home/deploy/.ssh/authorized_keys
cat > /etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF
ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 1700/udp
ufw --force enable
# Docker-published ports bypass UFW INPUT. Filter new external forwarded traffic too.
install -m 755 "$(dirname "$0")/docker-firewall.sh" /usr/local/sbin/atrigrid-docker-firewall
cat > /etc/systemd/system/atrigrid-docker-firewall.service <<'EOF'
[Unit]
Description=Atrigrid Docker ingress firewall
After=docker.service ufw.service
Requires=docker.service
PartOf=docker.service
[Service]
Type=oneshot
ExecStart=/usr/local/sbin/atrigrid-docker-firewall
RemainAfterExit=yes
[Install]
WantedBy=docker.service
EOF
systemctl daemon-reload
systemctl enable atrigrid-docker-firewall
systemctl restart atrigrid-docker-firewall
install -d -m 750 -o deploy -g deploy /opt/atrigrid
install -d -m 755 /mnt/data
for directory in postgres timescale redis mosquitto caddy/data caddy/config; do
  mkdir -p "/mnt/data/$directory"
done
# Both database images run as uid 70 (postgres) and must be able to enter their folder.
# Only an empty folder is touched: an existing database is never chowned.
for directory in /mnt/data/postgres /mnt/data/timescale; do
  if [[ -z "$(ls -A "$directory")" ]]; then
    chown 70:70 "$directory"
    chmod 700 "$directory"
  fi
done
chown 999:999 /mnt/data/redis
chown 1883:1883 /mnt/data/mosquitto
install -d -m 700 -o deploy -g deploy /mnt/data/backups /mnt/data/backups/logical
cat > /etc/cron.d/atrigrid-backup <<'EOF'
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
# Server timezone is UTC (set below). Failures go to syslog and the status file.
0 2 * * * deploy /bin/bash /opt/atrigrid/deploy/backups/backup-logical.sh 2>&1 | /usr/bin/logger -t atrigrid-backup
EOF
chmod 644 /etc/cron.d/atrigrid-backup
timedatectl set-timezone UTC
# A little swap: a deploy briefly runs two API slots, and an out-of-memory kill is worse than a slow minute.
if ! swapon --show | grep -q .; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile >/dev/null
  swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
# Container logs are capped so they never fill the disk. Read them with `docker compose logs`.
if [[ ! -f /etc/docker/daemon.json ]]; then
  printf '%s\n' '{ "log-driver": "json-file", "log-opts": { "max-size": "20m", "max-file": "5" }, "live-restore": true }' > /etc/docker/daemon.json
  systemctl restart docker
fi
echo 'Bootstrap complete. Test admin SSH + sudo in a NEW session, then run --lock-ssh.'
echo 'Docker membership grants deploy effective root access; protect its SSH key.'
