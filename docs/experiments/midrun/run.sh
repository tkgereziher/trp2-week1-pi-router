#!/usr/bin/env bash
# Runs inside the container (see Dockerfile). No provider keys are needed or present.
set -u
export PI_CODING_AGENT_DIR=/work/pi-config
mkdir -p "$PI_CODING_AGENT_DIR" /out
cat > "$PI_CODING_AGENT_DIR/models.json" <<'EOF'
{ "providers": { "mock": {
    "baseUrl": "http://127.0.0.1:8787/v1", "api": "openai-completions", "apiKey": "not-a-key",
    "models": [
      { "id": "mock-a", "reasoning": true, "cost": { "input": 5, "output": 25, "cacheRead": 0.5, "cacheWrite": 6.25 }, "contextWindow": 200000, "maxTokens": 4096 },
      { "id": "mock-b", "reasoning": true, "cost": { "input": 1, "output": 5,  "cacheRead": 0.1, "cacheWrite": 1.25 }, "contextWindow": 200000, "maxTokens": 4096 }
    ] } } }
EOF
MOCK_LOG=/out/requests.jsonl node /exp/mock_server.mjs &
sleep 1
pi --version | tee /out/pi-version.txt
for hook in turn_start turn_end tool effort; do
  curl -s 127.0.0.1:8787/reset >/dev/null
  echo "{\"variant\":\"$hook\"}" >> /out/requests.jsonl
  MIDRUN_HOOK=$hook SWITCH_LOG=/out/switch-$hook.jsonl \
    timeout 120 pi -p --no-session --provider mock --model mock-a --thinking low \
      --extension /exp/switcher.ts "Run the steps." > /out/pi-$hook.out 2>&1
  echo "exit=$? variant=$hook"
done
