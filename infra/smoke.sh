#!/usr/bin/env bash
# Smoke test of a deployed revision; costs nothing (no Valyu or model call).
#   [API_ACCESS=private] infra/smoke.sh <api url> <worker url> [expected commit]
# Checks: the api is up on the expected commit; the worker refuses a call from the internet; the api refuses a
# request without a key; a simulated failure goes api -> queue -> worker -> Firestore and ends as asked; and the
# plain call (a question, no Idempotency-Key) still returns a queued task.

source "$(dirname "$0")/config.sh"
API_URL="$1"; WORKER_URL="$2"; COMMIT="${3:-}"
fail() { echo "SMOKE FAIL: $*" >&2; exit 1; }
# Print one field of the JSON on stdin, by a dotted path such as task.id.
json() {
  node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{
    const v=process.argv[1].split(".").reduce((o,k)=>o?.[k],JSON.parse(s));console.log(v??"")})' "$1"
}

# Secrets go to curl through stdin (--config -), never on a command line or the screen.
# A private api (API_ACCESS=private) also needs your identity token, sent in X-Serverless-Authorization so
# that Authorization stays free for the api's own key.
ID_TOKEN=""
[ "${API_ACCESS:-public}" = private ] && ID_TOKEN="$(gcloud auth print-identity-token)"
REVIEWER_KEY=""
api_curl() {   # with-key|no-key, curl args...
  local mode="$1"; shift
  { [ -z "$ID_TOKEN" ] || printf 'header = "X-Serverless-Authorization: Bearer %s"\n' "$ID_TOKEN"
    [ "$mode" = no-key ] || printf 'header = "Authorization: Bearer %s"\n' "$REVIEWER_KEY"
  } | curl -sS --max-time 30 --config - "$@"
}

say "1. api /health"
HEALTH="$(api_curl no-key "$API_URL/health")" || fail "api /health unreachable"
[ -z "$COMMIT" ] || [ "$(printf '%s' "$HEALTH" | json commit)" = "$COMMIT" ] || fail "api runs another commit: $HEALTH"
echo "ok"

if [ -n "$ID_TOKEN" ]; then
  say "1b. private api refuses a call without an identity token"
  CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 30 "$API_URL/health")"
  [ "$CODE" = "403" ] || fail "private api answered $CODE without a token"
  echo "ok"
fi

say "2. worker refuses a call from the internet"
CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 30 -X POST "$WORKER_URL/run" \
  -H 'Content-Type: application/json' -d '{"taskId":"smoke"}')"
case "$CODE" in 403|404) echo "ok ($CODE)" ;; *) fail "worker answered $CODE from outside" ;; esac

say "3. api refuses a request without a key"
CODE="$(api_curl no-key -o /dev/null -w '%{http_code}' -X POST "$API_URL/tasks" \
  -H 'Content-Type: application/json' -d '{"question":"smoke test without a key"}')"
[ "$CODE" = "401" ] || fail "api answered $CODE without a key"
echo "ok"

REVIEWER_KEY="$(gcloud secrets versions access latest --secret="$API_KEYS_SECRET" | json reviewer)"
authed_curl() { api_curl with-key "$@"; }

say "4. simulated failure runs end to end"
BODY='{"question":"Smoke test: does the queue reach the worker?","options":{"simulateFailure":"provider_error"}}'
CREATED="$(authed_curl -X POST "$API_URL/tasks" -H 'Content-Type: application/json' -H "Idempotency-Key: $(node -e 'console.log(crypto.randomUUID())')" -d "$BODY")"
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
[ "$STATUS" = "failed" ] && [ "$OUTCOME" = "provider_error" ] && [ "$SIMULATED" = "true" ] \
  || fail "expected failed/provider_error/simulated, got $STATUS/$OUTCOME/$SIMULATED"
echo "ok: failed / provider_error / simulated"

say "5. the plain call: a question with no Idempotency-Key gets a queued task"
CREATED="$(authed_curl -X POST "$API_URL/tasks" -H 'Content-Type: application/json' -d "$BODY")"
TASK_ID="$(printf '%s' "$CREATED" | json task.id)"
STATUS="$(printf '%s' "$CREATED" | json task.status)"
[ -n "$TASK_ID" ] || fail "no task id without an Idempotency-Key: $(printf '%s' "$CREATED" | head -c 300)"
case "$STATUS" in queued|running|failed|completed) echo "ok: task $TASK_ID ($STATUS)" ;; *) fail "unexpected status '$STATUS' for $TASK_ID" ;; esac

say "Smoke test passed"
