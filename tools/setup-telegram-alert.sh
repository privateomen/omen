#!/bin/zsh
# Connects Omen's alerts to a private Telegram bot: asks for the bot token (hidden),
# finds your chat id, sends a test message, and stores the webhook URL as the
# ALERT_WEBHOOK_URL secret on omen-site. The token is never printed.
set -e
cd "$(dirname "$0")/.."

read -rs "TOKEN?Paste the bot token from BotFather (hidden), then Enter: "
echo
API="https://api.telegram.org/bot$TOKEN"

NAME=$(curl -s "$API/getMe" | python3 -I -c 'import json,sys; d=json.load(sys.stdin); print(d["result"]["username"] if d.get("ok") else "")')
if [[ -z "$NAME" ]]; then echo "That token was not accepted by Telegram. Copy it again from BotFather."; exit 1; fi
curl -s "$API/deleteWebhook" >/dev/null

echo "Bot: @$NAME"
echo "Open https://t.me/$NAME in Telegram, press START and send any message. Waiting up to 2 minutes..."
CHAT=""
for i in {1..24}; do
  CHAT=$(curl -s "$API/getUpdates" | python3 -I -c 'import json,sys
r=json.load(sys.stdin).get("result",[])
ids=[u[k]["chat"]["id"] for u in r for k in ("message","my_chat_member") if k in u]
print(ids[-1] if ids else "")')
  [[ -n "$CHAT" ]] && break
  sleep 5
done
if [[ -z "$CHAT" ]]; then echo "No message reached @$NAME. Send it a message and run this again."; exit 1; fi
echo "Chat found."

URL="$API/sendMessage?chat_id=$CHAT"
OK=$(curl -s -X POST "$URL" -H 'content-type: application/json' -d '{"text":"Omen alerts are connected. You will hear from me here if two scans in a row fail or my credits run low."}' | python3 -I -c 'import json,sys; print(json.load(sys.stdin).get("ok"))')
if [[ "$OK" != "True" ]]; then echo "Telegram did not accept the test message."; exit 1; fi
echo "Test message sent. Check Telegram."

printf '%s' "$URL" | ./node_modules/.bin/wrangler secret put ALERT_WEBHOOK_URL
echo "Done: ALERT_WEBHOOK_URL is set on omen-site."
