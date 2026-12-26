#!/usr/bin/env bash
# The servers behind the docs pictures, all at once, on a machine with Docker:
#
#   scripts/docs/rig.sh up      # start (fresh data every time)
#   scripts/docs/rig.sh down    # stop and delete
#
# Every webmail is the published image of DOCS_VERSION, reached as
# https://webmail.example.com through Caddy, one port per instance;
# pictures.mjs maps the name to the port. mail.example.com is a throwaway
# Stalwart. Everything lives in DOCS_RIG (default ~/docs-rig).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
RIG=${DOCS_RIG:-$HOME/docs-rig}
VERSION=${DOCS_VERSION:-1.26.0}
OLD=${DOCS_OLD_VERSION:-1.25.2}   # the Updates page runs this one and offers VERSION
IMAGE=${DOCS_IMAGE:-ghcr.io/bulwarkmail/webmail}
NET=docs-pictures
NAMES="docs-caddy stalwart docs-ai docs-demo docs-org docs-setup docs-real docs-updates"

mkdir -p "$RIG"
down() { docker rm -f $NAMES >/dev/null 2>&1 || true; docker network rm $NET >/dev/null 2>&1 || true; docker run --rm -v "$RIG:/r" caddy:2-alpine sh -c 'rm -rf /r/*' 2>/dev/null || true; }
[ "${1:-}" = down ] && { down; exit 0; }
[ "${1:-}" = up ] || { sed -n '2,12p' "$0"; exit 2; }
down
cd "$RIG"
secret() { head -c 24 /dev/urandom | base64 | tr -dc 'a-zA-Z0-9' | head -c 24; }
printf '{"admin":"%s","account":"%s","stalwart":"%s"}\n' "$(secret)" "Nora-$(secret)" "$(secret)" > secrets.json
get() { node -p "JSON.parse(require('fs').readFileSync('$RIG/secrets.json')).$1"; }

docker network create $NET >/dev/null
mkdir -p stalwart caddy
cp "$here"/stalwart/* stalwart/
CLI=${STALWART_CLI_VERSION:-1.0.14}
curl -fsSL "https://github.com/stalwartlabs/cli/releases/download/v$CLI/stalwart-cli-$(uname -m)-unknown-linux-gnu.tar.xz" | tar -xJ --strip-components=1 -C stalwart --wildcards '*/stalwart-cli'
docker build -q -t docs-stalwart stalwart >/dev/null
docker run -d --name stalwart --network $NET -e STALWART_RECOVERY_ADMIN="admin:$(get stalwart)" -e ACCOUNT_PASSWORD="$(get account)" docs-stalwart >/dev/null
docker run -d --name docs-caddy --network $NET --network-alias mail.example.com --network-alias ai.example.com -p 127.0.0.1:8500-8505:8500-8505 \
  -v "$here/Caddyfile:/etc/caddy/Caddyfile:ro" -v "$RIG/caddy:/data" caddy:2-alpine >/dev/null
for _ in $(seq 30); do docker exec docs-caddy test -f /data/caddy/pki/authorities/local/root.crt && break; sleep 1; done
docker exec docs-caddy cat /data/caddy/pki/authorities/local/root.crt > root.crt

docker run -d --name docs-ai --network $NET -v "$here/mock-ai.mjs:/mock-ai.mjs:ro" --entrypoint node $IMAGE:$VERSION /mock-ai.mjs >/dev/null

# The updater's files, as the host's agent would write them.
VERSION=$VERSION OLD=$OLD node "$here/updater-files.mjs" "$RIG/updater"

web() { # name, version, extra docker args
  local name=$1 version=$2; shift 2
  docker run -d --name "docs-$name" --network $NET -v "$RIG/root.crt:/root.crt:ro" \
    -e NODE_EXTRA_CA_CERTS=/root.crt -e APP_NAME="Bulwark Webmail" -e BULWARK_TELEMETRY=off -e TRUSTED_PROXY_DEPTH=1 \
    "$@" $IMAGE:"$version" >/dev/null
}
admin=(-e "ADMIN_PASSWORD=$(get admin)")
web demo    $VERSION "${admin[@]}" -e DEMO_MODE=true -e JMAP_SERVER_URL=https://mail.example.com
web org     $VERSION "${admin[@]}" -e DEMO_MODE=true -e JMAP_SERVER_URL=https://mail.meridianlabs.example
web setup   $VERSION
web real    $VERSION "${admin[@]}" -e JMAP_SERVER_URL=https://mail.example.com -e PLUGIN_PROXY_PRIVATE_ORIGINS=https://ai.example.com
web updates $OLD     "${admin[@]}" -e JMAP_SERVER_URL=https://mail.example.com -e BULWARK_UPDATER_DIR=/run/bulwark-updater -v "$RIG/updater:/run/bulwark-updater"
for n in demo org setup real updates; do
  for _ in $(seq 60); do docker exec docs-$n node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))" 2>/dev/null && { echo "$n up"; break; }; sleep 1; done
done
for _ in $(seq 60); do curl -fsSk -o /dev/null --resolve mail.example.com:8500:127.0.0.1 -u "nora@example.com:$(get account)" https://mail.example.com:8500/jmap/session 2>/dev/null && { echo "stalwart up"; break; }; sleep 1; done
