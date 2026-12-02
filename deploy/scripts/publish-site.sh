#!/bin/sh
# Copies one version of the website into the volume Caddy serves. Runs inside the
# site image, started by rollout.sh. Order matters, so no visitor ever gets a page
# whose files are missing:
#   1. hashed build files (assets/) are added next to the old ones, never replaced;
#   2. every other file is copied under a temporary name, then renamed into place
#      (a rename is atomic, so a request sees the old file or the new one, never half);
#   3. index.html goes after them, so it only points at files that are already there;
#   4. sw.js (the installed app's service worker) goes last of all. It lists the
#      version of index.html to keep on the phone, so a phone that checks for an
#      update in the middle of a deploy gets the old worker and the old page, or the
#      new worker and the new page, never the new list with the old page.
# Old hashed files stay for 30 days, for tabs opened before a deploy.
#
# Link previews and search need full addresses, which the build does not know: the
# page, robots.txt and the sitemap carry a placeholder, filled in here from
# SITE_ORIGIN (https://<domain>, set in docker-compose.prod.yml).
set -eu
SRC=/dist
DST=/site

case "${SITE_ORIGIN:-}" in
  http://* | https://*) ;;
  *) echo "SITE_ORIGIN must be set to https://<domain>" >&2; exit 1 ;;
esac
if ! printf '%s' "$SITE_ORIGIN" | grep -Eq '^https?://[A-Za-z0-9.-]+(:[0-9]+)?$'; then
  echo "SITE_ORIGIN must be an origin only (no path): $SITE_ORIGIN" >&2
  exit 1
fi

cd "$SRC"
for f in index.html robots.txt sitemap.xml; do
  if [ -f "$f" ]; then sed -i "s#__SITE_ORIGIN__#$SITE_ORIGIN#g" "$f"; fi
done
# Hashed files: a name never changes content, so an existing one is left alone.
# (Not `cp -rn dir/.`: BusyBox copies nothing with that form.)
find assets -type f | while read -r f; do
  [ -e "$DST/$f" ] && continue
  mkdir -p "$DST/$(dirname "$f")"
  cp "$f" "$DST/$f.next"
  mv -f "$DST/$f.next" "$DST/$f"
done

find . -type f ! -path './assets/*' ! -path ./index.html ! -path ./sw.js | while read -r f; do
  mkdir -p "$DST/$(dirname "$f")"
  cp "$f" "$DST/$f.next"
  mv -f "$DST/$f.next" "$DST/$f"
done
cp index.html "$DST/index.html.next"
mv -f "$DST/index.html.next" "$DST/index.html"
if [ -f sw.js ]; then
  cp sw.js "$DST/sw.js.next"
  mv -f "$DST/sw.js.next" "$DST/sw.js"
fi

find "$DST/assets" -type f -mtime +30 -delete
echo "site published ($(find "$DST/assets" -type f | wc -l) hashed files kept)"
