#!/usr/bin/env bash
# Brings up SolPop: cloudflared quick tunnel -> game server (webhook mode) -> menu button.
# Re-run any time (tunnel URL changes on every run). Run with: bash -lc './run-all.sh'
# Needs TELEGRAM_BOT_TOKEN in env (login shell). Never prints the token.
set -uo pipefail
cd "$(dirname "$0")"
ROOT=$(pwd); RUN=$ROOT/run; mkdir -p "$RUN" data logs
export PATH="$HOME/bin:$PATH"
[ -n "${TELEGRAM_BOT_TOKEN:-}" ] || { echo "TELEGRAM_BOT_TOKEN missing (use bash -lc)"; exit 1; }
PORT=${PORT:-8080}

killpid() { # kill only processes we started
  local f=$1
  if [ -f "$f" ]; then local p; p=$(cat "$f"); kill "$p" 2>/dev/null && sleep 1; kill -9 "$p" 2>/dev/null; rm -f "$f"; fi
}
killpid "$RUN/server.pid"; killpid "$RUN/tunnel.pid"

[ -f dist/index.js ] || { npm install --no-audit --no-fund && npm run build; }

# 1) tunnel
: > "$RUN/tunnel.log"
nohup cloudflared tunnel --no-autoupdate --edge-ip-version 4 --protocol http2 --url "http://127.0.0.1:$PORT" > "$RUN/tunnel.log" 2>&1 &
echo $! > "$RUN/tunnel.pid"
URL=""
for i in $(seq 1 60); do
  URL=$(grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' "$RUN/tunnel.log" | head -1)
  [ -n "$URL" ] && break; sleep 1
done
[ -n "$URL" ] || { echo "no tunnel URL, see $RUN/tunnel.log"; exit 1; }
echo "$URL" > "$RUN/url.txt"
OK=""
for i in $(seq 1 45); do grep -q "Registered tunnel connection" "$RUN/tunnel.log" && { OK=1; break; }; sleep 2; done
if [ -z "$OK" ]; then
  echo "ERROR: cloudflared could not connect to the Cloudflare edge from this box (see $RUN/tunnel.log)."
  echo "Menu button NOT changed. Need a different tunnel / a host with a public HTTPS URL."
  killpid "$RUN/tunnel.pid"; exit 2
fi

# 2) server (production: DEV_MODE off, no SEED_DEMO). Webhook mode -> no getUpdates, so the
#    signal bot in /workspace/meme-bot (sendMessage only) is unaffected.
[ -f "$RUN/webhook_secret" ] || { head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n' > "$RUN/webhook_secret"; chmod 600 "$RUN/webhook_secret"; }
export PORT DATA_DIR="$ROOT/data" DEV_MODE=false SEED_DEMO=false \
  WEBAPP_URL="$URL" PUBLIC_URL="$URL" WEBHOOK_URL="$URL" \
  TELEGRAM_WEBHOOK_SECRET="$(cat "$RUN/webhook_secret")" \
  NODE_OPTIONS="--dns-result-order=ipv4first"
unset ADSGRAM_BLOCK_ID ADSGRAM_INTERSTITIAL_BLOCK_ID
nohup node --disable-warning=ExperimentalWarning dist/index.js > logs/server.log 2>&1 &
echo $! > "$RUN/server.pid"
for i in $(seq 1 30); do curl -s -o /dev/null "http://127.0.0.1:$PORT/" && break; sleep 1; done

# 3) wait for the tunnel to serve, then (re)assert the menu button
for i in $(seq 1 30); do [ "$(curl -4 -s -o /dev/null -w '%{http_code}' "$URL/")" = 200 ] && break; sleep 2; done
sleep 3
# register webhook explicitly (the server tried at boot, possibly before DNS for the tunnel host was live)
curl -4 -s -X POST "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/setWebhook" -H 'content-type: application/json' \
  -d "{\"url\":\"$URL/telegram/webhook\",\"secret_token\":\"$(cat "$RUN/webhook_secret")\",\"allowed_updates\":[\"message\"]}" | head -c 120; echo
curl -4 -s -X POST "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/setChatMenuButton" -H 'content-type: application/json' \
  -d "{\"menu_button\":{\"type\":\"web_app\",\"text\":\"Play now\",\"web_app\":{\"url\":\"$URL\"}}}" | sed 's/"ok":\(true\|false\).*/ok=\1/' | head -c 200; echo
echo "SolPop URL: $URL"
