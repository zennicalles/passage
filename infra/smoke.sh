#!/usr/bin/env bash
# Smoke test of a deployed revision; costs nothing (no Valyu or model call).
#   infra/smoke.sh <api url> <worker url> [expected commit]
# Checks: the api is up on the expected commit; the worker refuses a call from the internet; the api refuses a
# request without a key; a simulated failure goes api -> queue -> worker -> Firestore and ends as asked.

source "$(dirname "$0")/config.sh"
API_URL="$1"; WORKER_URL="$2"; COMMIT="${3:-}"
fail() { echo "SMOKE FAIL: $*" >&2; exit 1; }
# Print one field of the JSON on stdin, by a dotted path such as task.id.
json() {
  node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{
    const v=process.argv[1].split(".").reduce((o,k)=>o?.[k],JSON.parse(s));console.log(v??"")})' "$1"
}

say "1. api /health"
HEALTH="$(curl -sS --max-time 30 "$API_URL/health")" || fail "api /health unreachable"
[ -z "$COMMIT" ] || [ "$(printf '%s' "$HEALTH" | json commit)" = "$COMMIT" ] || fail "api runs another commit: $HEALTH"
echo "ok"

say "2. worker refuses a call from the internet"
CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 30 -X POST "$WORKER_URL/run" \
  -H 'Content-Type: application/json' -d '{"taskId":"smoke"}')"
case "$CODE" in 403|404) echo "ok ($CODE)" ;; *) fail "worker answered $CODE from outside" ;; esac

say "3. api refuses a request without a key"
CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 30 -X POST "$API_URL/tasks" \
  -H 'Content-Type: application/json' -d '{"question":"smoke test without a key"}')"
[ "$CODE" = "401" ] || fail "api answered $CODE without a key"
echo "ok"

# The reviewer key goes to curl through stdin (--config -), never on a command line or the screen.
REVIEWER_KEY="$(gcloud secrets versions access latest --secret="$API_KEYS_SECRET" | json reviewer)"
authed_curl() {   # curl args...
  printf 'header = "Authorization: Bearer %s"\n' "$REVIEWER_KEY" | curl -sS --max-time 30 --config - "$@"
}

say "4. simulated failure runs end to end"
BODY='{"question":"Smoke test: does the queue reach the worker?","options":{"simulateFailure":"no_sources"}}'
CREATED="$(authed_curl -X POST "$API_URL/tasks" -H 'Content-Type: application/json' -d "$BODY")"
TASK_ID="$(printf '%s' "$CREATED" | json task.id)"
[ -n "$TASK_ID" ] || fail "no task id in: $CREATED"
echo "task $TASK_ID"
for _ in $(seq 1 60); do
  TASK="$(authed_curl "$API_URL/tasks/$TASK_ID")"
  STATUS="$(printf '%s' "$TASK" | json status)"
  case "$STATUS" in completed|failed) break ;; esac
  sleep 3
done
OUTCOME="$(printf '%s' "$TASK" | json outcome)"
SIMULATED="$(printf '%s' "$TASK" | json simulated)"
[ "$STATUS" = "failed" ] && [ "$OUTCOME" = "no_sources" ] && [ "$SIMULATED" = "true" ] \
  || fail "expected failed/no_sources/simulated, got $STATUS/$OUTCOME/$SIMULATED"
echo "ok: failed / no_sources / simulated"

say "Smoke test passed"
