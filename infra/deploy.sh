#!/usr/bin/env bash
# Deploy the current commit: build one image, deploy the worker, then the api, then run the smoke test.
# Run from the repo root after infra/setup.sh:   infra/deploy.sh
# API_ACCESS=public (default) lets anyone reach the api; every /tasks route still needs one of its bearer keys.
# API_ACCESS=private keeps it behind Cloud Run IAM: only you can call it, with an identity token.
# Optional: FOLLOW_UP_ARM=on|off.
# Min instances: a deploy keeps the api's current value. API_MIN_INSTANCES=1 keeps one api instance warm (no cold
# start, about $0.32 a day); API_MIN_INSTANCES=0 lets it scale to zero again. The worker always scales to zero.
#
# Rollback: send traffic back to the previous revision, e.g.
#   gcloud run revisions list --service=api --region=europe-west1
#   gcloud run services update-traffic api --region=europe-west1 --to-revisions=<previous revision>=100

source "$(dirname "$0")/config.sh"
check_gcloud_config
# Read before anything is built or deployed: if it cannot be read, nothing changes.
API_MIN="$(api_min_instances)" || exit 1
if [ -n "${API_MIN_INSTANCES:-}" ]; then echo "setting min instances = $API_MIN (API_MIN_INSTANCES)"; else echo "keeping min instances = $API_MIN"; fi

# The image is built from a commit (git archive), never from uncommitted files, and tagged with it.
# DEPLOY_REF picks the commit (default HEAD), e.g. DEPLOY_REF=964337d infra/deploy.sh
REF="$(git rev-parse --verify "${DEPLOY_REF:-HEAD}^{commit}")"
COMMIT="$(git rev-parse --short=12 "$REF")"

# ---------- 0. Only a commit that passed the full check on a fresh copy is deployed ----------
# `pnpm verify:clean` installs, typechecks, lints and runs every test on a clean clone of the commit, with that
# commit's own checker, and leaves a record per commit naming that checker (require_verified, in config.sh).
say "Check $COMMIT"
require_verified "$REF"
IMAGE="$IMAGE_BASE:$COMMIT"
NUMBER="$(project_number)"
# Cloud Run's predictable address, so the api knows the worker's address before the worker exists.
WORKER_URL="https://worker-$NUMBER.$REGION.run.app"

# ---------- 1. Image ----------
say "Image $IMAGE"
if gcloud artifacts docker images describe "$IMAGE" >/dev/null 2>&1; then
  echo "already built"
else
  SOURCE="$(mktemp -d)"
  git archive "$REF" | tar -x -C "$SOURCE"
  gcloud builds submit "$SOURCE" --config="$SOURCE/infra/cloudbuild.yaml" --region="${BUILD_REGION:-$REGION}" \
    --service-account="projects/$PROJECT/serviceAccounts/$BUILDER_SA" \
    --substitutions="_IMAGE=$IMAGE"
  rm -rf "$SOURCE"
fi

# Pin secrets to exact versions: they are read once when an instance starts.
VALYU_VERSION="$(latest_secret_version "$VALYU_SECRET")"
ANTHROPIC_VERSION="$(latest_secret_version "$ANTHROPIC_SECRET")"
API_KEYS_VERSION="$(latest_secret_version "$API_KEYS_SECRET")"

# ---------- 2. Worker first: it must understand whatever the new api puts on the queue ----------
# Private: ingress internal (Cloud Tasks and Cloud Scheduler count as internal), and only two accounts may call it:
# tasks-invoker (Cloud Tasks, for POST /run) and stale-sweeper (Cloud Scheduler, for POST /sweep, granted in 2b).
# One task per instance, so a crash hurts one task and the instance's time is that task's compute.
say "Deploy worker"
gcloud run deploy worker --image="$IMAGE" --region="$REGION" \
  --service-account="$WORKER_SA" --no-allow-unauthenticated --ingress=internal \
  --cpu=1 --memory=512Mi --concurrency=1 --timeout=900 --min-instances=0 --max-instances=4 --cpu-boost \
  --command=node --args=dist/worker.js \
  --set-secrets="VALYU_API_KEY=$VALYU_SECRET:$VALYU_VERSION,ANTHROPIC_API_KEY=$ANTHROPIC_SECRET:$ANTHROPIC_VERSION" \
  --set-env-vars="GOOGLE_CLOUD_PROJECT=$PROJECT,MODEL_ID=$MODEL_ID,LEASE_MS=120000,FOLLOW_UP_ARM=${FOLLOW_UP_ARM:-on},GIT_COMMIT=$COMMIT"
retry gcloud run services add-iam-policy-binding worker --region="$REGION" \
  --member="serviceAccount:$INVOKER_SA" --role=roles/run.invoker --format=none

# ---------- 2b. Stale-task sweep: every 5 minutes, Cloud Scheduler calls the worker's POST /sweep ----------
# It fails tasks whose deadline has passed and returns their reserved budget, so nothing waits for a reader to
# look. Its own account may only invoke the worker. Price: no charge per run; 3 jobs per billing account are free.
say "Stale-task sweep"
retry gcloud run services add-iam-policy-binding worker --region="$REGION" \
  --member="serviceAccount:$SWEEPER_SA" --role=roles/run.invoker --format=none
SWEEP_JOB=(--location="$REGION" --schedule="*/5 * * * *" --time-zone=Etc/UTC --uri="$WORKER_URL/sweep"
  --http-method=POST --oidc-service-account-email="$SWEEPER_SA" --oidc-token-audience="$WORKER_URL"
  --attempt-deadline=120s --max-retry-attempts=0)
if gcloud scheduler jobs describe stale-sweep --location="$REGION" >/dev/null 2>&1; then
  gcloud scheduler jobs update http stale-sweep "${SWEEP_JOB[@]}" --format=none
else
  gcloud scheduler jobs create http stale-sweep "${SWEEP_JOB[@]}" --format=none
fi

# ---------- 3. Api: public by default; every /tasks route checks its own bearer key ----------
export API_ACCESS="${API_ACCESS:-public}"
case "$API_ACCESS" in
  public)  ACCESS_FLAG=--allow-unauthenticated ;;
  private) ACCESS_FLAG=--no-allow-unauthenticated ;;
  *) echo "API_ACCESS must be private or public" >&2; exit 1 ;;
esac
say "Deploy api ($API_ACCESS, min instances $API_MIN)"
gcloud run deploy api --image="$IMAGE" --region="$REGION" \
  --service-account="$API_SA" "$ACCESS_FLAG" --ingress=all \
  --cpu=1 --memory=512Mi --concurrency=80 --timeout=30 \
  --min-instances="$API_MIN" --max-instances=3 --cpu-boost \
  --command=node --args=dist/api.js \
  --set-secrets="API_KEYS=$API_KEYS_SECRET:$API_KEYS_VERSION" \
  --set-env-vars="GOOGLE_CLOUD_PROJECT=$PROJECT,TASKS_QUEUE=projects/$PROJECT/locations/$REGION/queues/$QUEUE,WORKER_URL=$WORKER_URL/run,TASKS_INVOKER_SA=$INVOKER_SA,TASK_CAP_USD=0.40,DAILY_CAP_USD=5,MODEL_ID=$MODEL_ID,ALLOW_SIMULATED_FAILURES=true,GIT_COMMIT=$COMMIT"

if [ "$API_ACCESS" = private ]; then
  retry gcloud run services add-iam-policy-binding api --region="$REGION" \
    --member="user:$(gcloud config get-value account 2>/dev/null)" --role=roles/run.invoker --format=none
fi

# ---------- 4. Smoke test ----------
API_URL="$(gcloud run services describe api --region="$REGION" --format='value(status.url)')"
"$(dirname "$0")/smoke.sh" "$API_URL" "$WORKER_URL" "$COMMIT"
say "Deployed $COMMIT. api: $API_URL"
