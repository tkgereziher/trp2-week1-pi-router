#!/usr/bin/env bash
# Offline smoke test of the real router plugin against the mock provider (no keys, --network none).
set -u
export PI_CODING_AGENT_DIR=/work/pi-config
mkdir -p "$PI_CODING_AGENT_DIR" /out
cat > "$PI_CODING_AGENT_DIR/models.json" <<'J'
{ "providers": { "mock": { "baseUrl": "http://127.0.0.1:8787/v1", "api": "openai-completions", "apiKey": "not-a-key",
  "models": [
   { "id": "mock-a", "reasoning": true, "cost": { "input": 5, "output": 25, "cacheRead": 0.5, "cacheWrite": 6.25 }, "contextWindow": 200000, "maxTokens": 4096 },
   { "id": "mock-b", "reasoning": true, "cost": { "input": 1, "output": 5, "cacheRead": 0.1, "cacheWrite": 1.25 }, "contextWindow": 200000, "maxTokens": 4096 },
   { "id": "mock-c", "reasoning": true, "cost": { "input": 0.2, "output": 1, "cacheRead": 0.02, "cacheWrite": 0.25 }, "contextWindow": 200000, "maxTokens": 4096 } ] } } }
J
run() { # name engine cmds-json [extra env assignment]
  local w="/tmp/w-$1"
  mkdir -p "$w/payments" && echo "x=1" > "$w/payments/refund.py" && cd "$w"
  MOCK_LOG=/out/$1.requests.jsonl MOCK_CMDS="$3" node /exp/mock_server.mjs & local sp=$!; sleep 0.7
  env PI_ROUTER_POLICY=/smoke/policy-mock.yaml PI_ROUTER_ENGINE=$2 PI_ROUTER_TRACE_DIR=/out/$1 PI_ROUTER_RUN_ID=$1 PI_ROUTER_TASK_ID=smoke ${4:-} \
    timeout 120 pi -p --no-session --provider mock --model mock-a --extension /plugin/router.js "Fix the bug." > /out/$1.pi.out 2>&1
  echo "$1 exit=$?"; kill $sp; wait $sp 2>/dev/null
}
run failing  rules  '["pytest -q tests || false","false","false","echo ok","echo ok","echo ok"]'
run payments logreg '["cat payments/refund.py","echo ok","echo ok","echo ok","echo ok"]'
run clean    logreg '["echo a","echo b","echo c","echo d","echo e","echo f","echo g"]'
run off      rules  '["false","false","false"]' PI_ROUTER_OFF=1
