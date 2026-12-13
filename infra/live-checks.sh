#!/usr/bin/env bash
# Live reliability checks against the deployed system. Runs ONE real research task, so it costs money
# (Valyu and the model, about one task's cap at most): pass --paid to confirm.
#   [API_ACCESS=private] infra/live-checks.sh --paid ["question"]
# Checks:
#   a. A second enqueue of the same task is refused by Cloud Tasks (ALREADY_EXISTS): one queue message per task.
#   b. Moving the worker's traffic to a new revision and deleting the old one while the task runs does not lose the
#      task, and no paid step that had finished re-runs: every step done before the switch has the same owner, attempt
#      and update time afterwards (ledger read back). Seen 12 Dec: Cloud Run lets the old instance finish the running
#      request (200 after 53 s, no SIGTERM), so this does not exercise a takeover; a crash test needs a crash.
#   c. The worker refuses a call from the internet (also in smoke.sh).
source "$(dirname "$0")/config.sh"
check_gcloud_config
[ "${1:-}" = --paid ] || { echo "This runs one real, paid task. Rerun with --paid." >&2; exit 1; }
QUESTION="${2:-What is the current evidence that GLP-1 receptor agonists reduce major adverse cardiovascular events in people without diabetes?}"
fail() { echo "LIVE CHECK FAIL: $*" >&2; exit 1; }
json() {
  node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{
    const v=process.argv[1].split(".").reduce((o,k)=>o?.[k],JSON.parse(s));console.log(v??"")})' "$1"
}
NUMBER="$(project_number)"
WORKER_URL="https://worker-$NUMBER.$REGION.run.app"
API_URL="$(gcloud run services describe api --region="$REGION" --format='value(status.url)')"

# Secrets reach curl through stdin (--config -), never a command line or the screen.
ID_TOKEN=""
[ "${API_ACCESS:-public}" = private ] && ID_TOKEN="$(gcloud auth print-identity-token)"
REVIEWER_KEY="$(gcloud secrets versions access latest --secret="$API_KEYS_SECRET" | json reviewer)"
api() {
  { [ -z "$ID_TOKEN" ] || printf 'header = "X-Serverless-Authorization: Bearer %s"\n' "$ID_TOKEN"
    printf 'header = "Authorization: Bearer %s"\n' "$REVIEWER_KEY"
  } | curl -sS --max-time 30 --config - "$@"
}
# The task's ledger straight from Firestore (REST), one line per step: key kind status attempt owner updateTime cost.
ACCESS_TOKEN="$(gcloud auth print-access-token)"
steps() {
  printf 'header = "Authorization: Bearer %s"\n' "$ACCESS_TOKEN" | curl -sS --max-time 30 --config - \
    "https://firestore.googleapis.com/v1/projects/$PROJECT/databases/(default)/documents/tasks/$TASK_ID/steps?pageSize=300" |
  node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{
    const docs=JSON.parse(s).documents??[];
    const val=f=>f==null?"":(f.stringValue??f.integerValue??f.doubleValue??f.booleanValue??"");
    for(const d of docs){const f=d.fields;console.log([val(f.key),val(f.kind),val(f.status),val(f.attempt),
      val(f.owner),d.updateTime,val(f.costUsd)].join(" "))}})'
}
task_field() { api "$API_URL/tasks/$TASK_ID" | json "$1"; }

# A new worker revision made up front with no traffic, so the switch mid-task takes seconds, not a minute.
say "Prepare a second worker revision (no traffic yet)"
OLD_REVISION="$(gcloud run services describe worker --region="$REGION" --format='value(status.latestReadyRevisionName)')"
gcloud run services update worker --region="$REGION" --update-env-vars="LIVE_CHECK_AT=$(date +%s)" --no-traffic --format=none
NEW_REVISION="$(gcloud run services describe worker --region="$REGION" --format='value(status.latestCreatedRevisionName)')"
echo "serving $OLD_REVISION, ready $NEW_REVISION"

say "Create one real task"
BODY="$(node -e 'console.log(JSON.stringify({question:process.argv[1]}))' "$QUESTION")"
CREATED="$(api -X POST "$API_URL/tasks" -H 'Content-Type: application/json' -H "Idempotency-Key: $(node -e 'console.log(crypto.randomUUID())')" -d "$BODY")"
TASK_ID="$(printf '%s' "$CREATED" | json task.id)"
[ -n "$TASK_ID" ] || fail "no task id in: $CREATED"
echo "task $TASK_ID"

say "a. Second enqueue of the same task"
NAME="$(printf '%s' "$TASK_ID" | sha256sum | cut -d' ' -f1)"
OUT="$(gcloud tasks create-http-task "$NAME" --queue="$QUEUE" --location="$REGION" --url="$WORKER_URL/run" \
  --method=POST --header=Content-Type:application/json --body-content="{\"taskId\":\"$TASK_ID\"}" \
  --oidc-service-account-email="$INVOKER_SA" --oidc-token-audience="$WORKER_URL" 2>&1)" \
  && fail "the queue accepted a second message for the task: $OUT"
case "$OUT" in *ALREADY_EXISTS*|*"already exists"*) echo "ok: refused as ALREADY_EXISTS" ;;
  *) fail "refused, but not as a duplicate: $OUT" ;; esac

say "b. Redeploy the worker mid-task"
for _ in $(seq 1 90); do
  DONE="$(steps | awk '$3=="done"' | wc -l)"
  STATUS="$(task_field status)"
  [ "$STATUS" = running ] && [ "$DONE" -ge 2 ] && break
  case "$STATUS" in completed|failed) fail "task ended ($STATUS) before the redeploy could happen" ;; esac
  sleep 2
done
BEFORE="$(steps | awk '$3=="done"')"
echo "steps done before the redeploy:"; printf '%s\n' "$BEFORE"
gcloud run services update-traffic worker --region="$REGION" --to-revisions="$NEW_REVISION=100" --format=none
echo "traffic moved to $NEW_REVISION"
[ "$(task_field status)" = running ] || echo "note: the task was no longer running when the old revision went away"
gcloud run revisions delete "$OLD_REVISION" --region="$REGION" --quiet --format=none
echo "deleted $OLD_REVISION"
# Back to "latest gets the traffic", so the next deploy.sh moves traffic as usual.
gcloud run services update-traffic worker --region="$REGION" --to-latest --format=none
for _ in $(seq 1 120); do
  STATUS="$(task_field status)"
  case "$STATUS" in completed|failed) break ;; esac
  sleep 5
done
AFTER="$(steps)"
echo "ledger after:"; printf '%s\n' "$AFTER"
echo "task: status $STATUS, outcome $(task_field outcome), cost \$$(task_field costUsd)"
[ "$STATUS" = completed ] || fail "task did not complete after the redeploy"
while read -r key _; do
  [ -n "$key" ] || continue
  [ "$(printf '%s\n' "$AFTER" | awk -v k="$key" '$1==k')" = "$(printf '%s\n' "$BEFORE" | awk -v k="$key" '$1==k')" ] \
    || fail "step $key changed after the redeploy: it ran again"
done <<< "$BEFORE"
echo "ok: completed; every step done before the redeploy is unchanged"
echo "step owners (lease generations): $(printf '%s\n' "$AFTER" | awk '{print $5}' | sort -u | tr '\n' ' ')"

say "c. Worker refuses a call from the internet"
CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 30 -X POST "$WORKER_URL/run" \
  -H 'Content-Type: application/json' -d "{\"taskId\":\"$TASK_ID\"}")"
case "$CODE" in 403|404) echo "ok ($CODE)" ;; *) fail "worker answered $CODE from outside" ;; esac
say "Live checks passed for task $TASK_ID"
