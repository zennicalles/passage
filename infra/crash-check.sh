#!/usr/bin/env bash
# Live crash check: the worker process dies in the middle of a task, and the task still finishes once.
# Runs ONE real task with simulateFailure 'worker_crash' (the api must allow simulated failures), so it costs
# about one task: pass --paid to confirm.
#   [API_ACCESS=private] infra/crash-check.sh --paid
# What the worker does: on its first attempt it exits (process.exit) right after the second paid call returns and
# before the ledger records it. Expected: the queue redelivers; the next attempts get 503 lease_held until the
# 2-minute lease runs out; a second lease generation takes over, replays the steps already done, re-runs only the
# lost call, and the task ends completed, marked simulated, with that call counted as possibly charged.
source "$(dirname "$0")/config.sh"
check_gcloud_config
[ "${1:-}" = --paid ] || { echo "This runs one real, paid task. Rerun with --paid." >&2; exit 1; }
fail() { echo "CRASH CHECK FAIL: $*" >&2; exit 1; }
json() {
  node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{
    const v=process.argv[1].split(".").reduce((o,k)=>o?.[k],JSON.parse(s));console.log(v??"")})' "$1"
}
API_URL="$(gcloud run services describe api --region="$REGION" --format='value(status.url)')"
ID_TOKEN=""
[ "${API_ACCESS:-public}" = private ] && ID_TOKEN="$(gcloud auth print-identity-token)"
REVIEWER_KEY="$(gcloud secrets versions access latest --secret="$API_KEYS_SECRET" | json reviewer)"
api() {
  { [ -z "$ID_TOKEN" ] || printf 'header = "X-Serverless-Authorization: Bearer %s"\n' "$ID_TOKEN"
    printf 'header = "Authorization: Bearer %s"\n' "$REVIEWER_KEY"
  } | curl -sS --max-time 30 --config - "$@"
}
ACCESS_TOKEN="$(gcloud auth print-access-token)"
steps() {
  printf 'header = "Authorization: Bearer %s"\n' "$ACCESS_TOKEN" | curl -sS --max-time 30 --config - \
    "https://firestore.googleapis.com/v1/projects/$PROJECT/databases/(default)/documents/tasks/$TASK_ID/steps?pageSize=300" |
  node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{
    const val=f=>f==null?"":(f.stringValue??f.integerValue??f.doubleValue??f.booleanValue??"");
    for(const d of JSON.parse(s).documents??[]){const f=d.fields;console.log([val(f.key),val(f.kind),val(f.status),
      val(f.attempt),val(f.owner),d.updateTime,val(f.costUsd)].join(" "))}})'
}

say "Create a task whose worker crashes"
BODY='{"question":"What is the evidence that SGLT2 inhibitors slow the decline of kidney function in chronic kidney disease?","options":{"simulateFailure":"worker_crash"}}'
CREATED="$(api -X POST "$API_URL/tasks" -H 'Content-Type: application/json' -H "Idempotency-Key: $(node -e 'console.log(crypto.randomUUID())')" -d "$BODY")"
TASK_ID="$(printf '%s' "$CREATED" | json task.id)"
[ -n "$TASK_ID" ] || fail "no task id in: $CREATED"
STARTED="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
echo "task $TASK_ID"

say "Wait for it to end (the lease takeover alone takes about 2 minutes)"
for _ in $(seq 1 120); do
  TASK="$(api "$API_URL/tasks/$TASK_ID")"
  STATUS="$(printf '%s' "$TASK" | json status)"
  case "$STATUS" in completed|failed) break ;; esac
  sleep 5
done
printf '%s' "$TASK" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const t=JSON.parse(s);
  console.log(`status ${t.status}, outcome ${t.outcome}, simulated ${t.simulated}, spent $${t.cost?.spentUsd}, possibly charged $${t.cost?.possiblyChargedUsd}`)})'
say "Ledger"
steps

say "Worker requests for this task (status, revision)"
gcloud logging read "resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"worker\" AND httpRequest.requestUrl:\"/run\" AND timestamp>=\"$STARTED\"" \
  --order=asc --limit=30 --format='value(timestamp,httpRequest.status,httpRequest.latency)'

[ "$STATUS" = completed ] || fail "task ended $STATUS"
[ "$(printf '%s' "$TASK" | json simulated)" = true ] || fail "task is not marked simulated"
node -e 'process.exit(Number(process.argv[1])>0?0:1)' "$(printf '%s' "$TASK" | json cost.possiblyChargedUsd)" \
  || fail "possiblyChargedUsd is not above 0: the lost call was not counted"
[ "$(steps | awk '{print $5}' | sort -u | wc -l)" -ge 2 ] || fail "every step has one owner: no takeover happened"
echo "ok: the crash was survived; a second lease generation finished the task; the lost call is counted"
say "Crash check passed for task $TASK_ID"
