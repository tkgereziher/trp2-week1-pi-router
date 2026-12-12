#!/usr/bin/env bash
# Runs inside the container (see Dockerfile), with --network none. Fake keys only.
set -u
export PI_CODING_AGENT_DIR=/work/pi-config
mkdir -p "$PI_CODING_AGENT_DIR" /out
cat > "$PI_CODING_AGENT_DIR/models.json" <<'JSON'
{ "providers": { "mock": {
    "baseUrl": "http://127.0.0.1:8787/v1", "api": "openai-completions", "apiKey": "$MOCK_KEY",
    "models": [
      { "id": "mock-a", "reasoning": true, "cost": { "input": 0.3, "output": 2.5, "cacheRead": 0.03, "cacheWrite": 0 }, "contextWindow": 200000, "maxTokens": 4096 },
      { "id": "mock-b", "reasoning": true, "cost": { "input": 0.025, "output": 0.1, "cacheRead": 0.005, "cacheWrite": 0 }, "contextWindow": 200000, "maxTokens": 4096 }
    ] } } }
JSON
pi --version | tee /out/pi-version.txt
export MOCK_KEY=fake-key-one MOCK_KEY_2=fake-key-two PI_ROUTER_POLICY=/exp/policy-mock.yaml
run() {  # variant scenario extra-env...
  local v=$1 sc=$2; shift 2
  curl -s 127.0.0.1:8787/reset >/dev/null
  mkdir -p /out/$v
  env "$@" PI_ROUTER_TRACE_DIR=/out/$v PI_ROUTER_RUN_ID=$v MOCK_KEY=fake-key-one \
    timeout 180 pi -p --no-session --provider mock --model mock-a --thinking medium \
      --extension /exp/router.js "Run the steps." > /out/$v/pi.out 2>&1
  echo "exit=$? variant=$v"
}
SCENARIO=limits MOCK_LOG=/out/requests.jsonl node /exp/mock_server.mjs & sleep 1
# 1. v3.1 with routing off (configs A/B): key rotation on the daily limit, retry on the per-minute limit
run limits-routing-off limits PI_ROUTER_OFF=1
# 2. the same errors with the v3.1 retry and rotation switched off (v3.0.0 behaviour): Pi ends the task
run limits-v300-behaviour limits PI_ROUTER_OFF=1 PI_ROUTER_POLICY=/exp/policy-mock-v300.yaml
kill %1; sleep 1
SCENARIO=cap MOCK_LOG=/out/requests.jsonl node /exp/mock_server.mjs & sleep 1
# 3. call cap of 3 with routing on: no decision after the cap, the aborted turn not counted as a call
run cap-routing-on cap PI_ROUTER_MAX_CALLS=3
kill %1
