#!/usr/bin/env bash
# Run one configuration (A-F) through Harbor on a list of tasks.
#
#   scripts/run_config.sh <A|B|C|D|E|F> [task-list] [samples] [label]
#
#   task-list  file with one task name per line (default: tasks/tuning.txt,
#              or the config's DEFAULT_TASKS, e.g. F uses tasks/tuning-f-subset.txt)
#   samples    runs per task (default 1; the brief asks for 3 on A and the best config)
#   label      added to the job name, e.g. "tuning" or "heldout" (default: list file name)
#
# Settings for each configuration are in configs/<X>.env. Results go to runs/<job>/,
# router traces and receipts to runs/<job>/<trial>/agent/router/.
# Env: DRY_RUN=1 validates without running anything; N_CONCURRENT (default 1: each task
# asks for 8 GB; Docker here has 16 GB, so 2 fit); MAX_TURNS caps model calls per task.
# ENV_FILE (default .env) picks the key file, e.g. to use a second key per provider.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

DATASET="swe-rebench/swe-rebench-leaderboard@sha256:c90d7716b4ab56bd545dd31af46a808ff3ce44c0537fba041524c5dad353a159"
PI_VERSION="1.8.0"

usage() { sed -n '2,14p' "$0" | sed 's/^# \{0,1\}//'; exit 2; }
[ $# -ge 1 ] || usage
CONFIG="$(echo "$1" | tr '[:lower:]' '[:upper:]')"
CFG_FILE="configs/$CONFIG.env"
[ -f "$CFG_FILE" ] || { echo "No such configuration: $CONFIG (expected $CFG_FILE)" >&2; exit 2; }

# shellcheck disable=SC1090
SKIP="" DESCRIPTION="" AGENT="" MODEL="" ROUTER_MODE="" ROUTER_ENGINE="" DEFAULT_TASKS=""
. "$CFG_FILE"
if [ -n "$SKIP" ]; then echo "Config $CONFIG skipped: $SKIP"; exit 0; fi

TASKS="${2:-${DEFAULT_TASKS:-tasks/tuning.txt}}"
SAMPLES="${3:-1}"
LABEL="${4:-$(basename "$TASKS" .txt)}"
[ -f "$TASKS" ] || { echo "Task list not found: $TASKS" >&2; exit 2; }
ENV_FILE="${ENV_FILE:-.env}"
[ -f "$ENV_FILE" ] || { echo "Missing $ENV_FILE with provider keys (see README)" >&2; exit 2; }

# Harbor CLI: Windows venv (Scripts/) or POSIX venv (bin/), else PATH.
if [ -x .venv/Scripts/harbor ]; then HARBOR=.venv/Scripts/harbor
elif [ -x .venv/bin/harbor ]; then HARBOR=.venv/bin/harbor
else HARBOR=harbor; fi

TASK_ARGS=()
while IFS= read -r t || [ -n "$t" ]; do
  t="${t%%#*}"; t="$(echo "$t" | tr -d '[:space:]')"
  [ -n "$t" ] && TASK_ARGS+=(-i "$t")
done < "$TASKS"
[ ${#TASK_ARGS[@]} -gt 0 ] || { echo "No tasks in $TASKS" >&2; exit 2; }

AGENT_ARGS=(-a "$AGENT" -m "$MODEL")
if [[ "$AGENT" == harbor_agent.* ]]; then
  [ -f plugin/dist/router.js ] || { echo "Build the plugin first: npm --prefix plugin run build" >&2; exit 2; }
  [ -f cache/node-v22.21.0-linux-x64.tar.gz ] || { echo "Fetch Node first: scripts/fetch_node.sh" >&2; exit 2; }
  AGENT_ARGS+=(--ak "version=$PI_VERSION" --ak "router_mode=$ROUTER_MODE" --ak "router_engine=$ROUTER_ENGINE")
fi
# MAX_TURNS caps SUCCESSFUL model calls per task, enforced by the router plugin (provider errors
# and Pi's retries do not count; Harbor's own max_turns counted them). Held-out runs use the same cap
# for every config (20) because OpenRouter's free tier allows 50 requests a day (see KNOWN_GAPS.md).
[ -n "${MAX_TURNS:-}" ] && AGENT_ARGS+=(--ak "router_max_calls=$MAX_TURNS")

JOB="$CONFIG-$LABEL-$(date +%Y%m%d-%H%M%S)"
EXTRA=()
[ "${DRY_RUN:-0}" = "1" ] && EXTRA+=(--dry-run)

echo "Config $CONFIG: $DESCRIPTION"
echo "  tasks: $TASKS ($(( ${#TASK_ARGS[@]} / 2 )) tasks) x $SAMPLES sample(s)   job: runs/$JOB"
echo "  plugin: $(git rev-parse --short HEAD 2>/dev/null || echo '?') $(git diff --quiet -- plugin policy harbor_agent 2>/dev/null || echo '(UNCOMMITTED plugin/policy changes)')"

export PYTHONPATH="$ROOT" PYTHONUTF8=1 PYTHONIOENCODING=utf-8
exec "$HARBOR" run -d "$DATASET" "${TASK_ARGS[@]}" "${AGENT_ARGS[@]}" \
  --env-file "$ENV_FILE" -n "${N_CONCURRENT:-1}" -k "$SAMPLES" \
  -o runs --job-name "$JOB" "${EXTRA[@]}"
