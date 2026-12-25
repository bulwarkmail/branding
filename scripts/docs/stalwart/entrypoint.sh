#!/bin/sh
# A throwaway Stalwart for the docs pictures: example.com with Nora, Bob and
# the Support group. Set up once, on the first start of the container.
set -eu
export HOME=/tmp
MARKER=/var/lib/stalwart/.docs-ready
CFG=/etc/stalwart/config.json
export STALWART_URL=http://127.0.0.1:8080 STALWART_USER=admin STALWART_PASSWORD="${STALWART_RECOVERY_ADMIN#*:}"

start() {
  /usr/local/bin/stalwart --config "$CFG" & PID=$!
  for _ in $(seq 1 60); do
    curl -fsS -u "admin:$STALWART_PASSWORD" "$STALWART_URL/jmap/session" >/dev/null 2>&1 && return 0
    sleep 1
  done
  echo "Stalwart did not answer" >&2; exit 1
}
stop() { kill -TERM "$PID"; wait "$PID" 2>/dev/null || true; }

if [ ! -f "$MARKER" ]; then
  start
  stalwart-cli apply --file /plans/plan-bootstrap.ndjson --quiet
  stop; start
  DOMAIN_ID=$(stalwart-cli query Domain --json | head -1 | sed -E 's/.*"id":"([^"]+)".*/\1/')
  sed -e "s/\${DOMAIN_ID}/$DOMAIN_ID/g" -e "s/\${ACCOUNT_PASSWORD}/$ACCOUNT_PASSWORD/g" /plans/plan-accounts.ndjson.tpl > /tmp/accounts.ndjson
  stalwart-cli apply --file /tmp/accounts.ndjson --quiet
  rm -f /tmp/accounts.ndjson
  id_of() { stalwart-cli query Account --json | grep "\"emailAddress\":\"$1\"" | sed -E 's/.*"id":"([^"]+)".*/\1/'; }
  stalwart-cli update Account "$(id_of nora@example.com)" --field "memberGroupIds={\"$(id_of support@example.com)\":true}" >/dev/null
  # The setup's own admin@example.com, for "Set up with Stalwart".
  stalwart-cli update Account "$(id_of admin@example.com)" --field "credentials={\"0\":{\"@type\":\"Password\",\"secret\":\"$STALWART_PASSWORD\"}}" >/dev/null
  stop
  touch "$MARKER"
fi
exec /usr/local/bin/stalwart --config "$CFG"
