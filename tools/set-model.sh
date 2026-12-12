#!/bin/zsh
# Switch Omen's model in OffRouter Studio, then run one short test call.
#   tools/set-model.sh deepseek-v4.1-flash      (try DeepSeek)
#   tools/set-model.sh gemma-4-31b              (back to Gemma)
# Asks for OMEN_KEY hidden; the key is never printed or stored.
# Note: a model change resets Omen's judge score in Studio (HANDOFF.md).
set -e
MODEL="$1"
[[ -z "$MODEL" ]] && { echo "Usage: $0 <model id from offrouter.org/v1/models>"; exit 1; }
AGENT=0x002ab5ca9ce6acc02ba340593a43fe96
STUDIO=https://offrouter.org/v1/studio

curl -s https://offrouter.org/v1/models | python3 -I -c "import json,sys; ids=[m['id'] for m in json.load(sys.stdin)['data']]; sys.exit(0 if sys.argv[1] in ids else 1)" "$MODEL" \
  || { echo "OffRouter has no model called $MODEL."; exit 1; }

BEFORE=$(curl -s "$STUDIO/agents/$AGENT/public" | python3 -I -c "import json,sys; print(json.load(sys.stdin).get('model'))")
echo "Omen now runs on: $BEFORE"

read -rs "KEY?Paste OMEN_KEY (hidden), then Enter: "
echo

echo "Switching to $MODEL..."
curl -s -X POST "$STUDIO/agents/$AGENT/config" -H "x-agent-key: $KEY" -H 'content-type: application/json' \
  -d "{\"model\":\"$MODEL\"}" | python3 -I -c "import json,sys; d=json.load(sys.stdin); d.pop('key',None); d.pop('agent_key',None); print(json.dumps(d,indent=1)[:1500])"

AFTER=$(curl -s "$STUDIO/agents/$AGENT/public" | python3 -I -c "import json,sys; print(json.load(sys.stdin).get('model'))")
echo "Omen's card says: $AFTER"
[[ "$AFTER" != "$MODEL" ]] && { echo "The switch did not take. Nothing else was run."; exit 1; }

echo "Test call on NVDA (takes a minute or two)..."
curl -s -m 200 -X POST "$STUDIO/agents/$AGENT/task" -H "x-agent-key: $KEY" -H 'content-type: application/json' \
  -d '{"task":"Give me your call on NVDA (0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC on Robinhood Chain) right now, in your answer format, with Target and Horizon."}' \
  | python3 -I -c "import json,sys; d=json.load(sys.stdin); print('ok' if d.get('answer') else 'FAILED', (d.get('run') or {}).get('note') or d.get('error') or ''); print(d.get('answer') or json.dumps(d)[:800])"
echo "Done."
