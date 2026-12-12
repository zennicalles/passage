#!/usr/bin/env bash
# Deploy the current commit: build one image, deploy the worker, then the api, then run the smoke test.
# Run from the repo root after infra/setup.sh:   infra/deploy.sh
# API_ACCESS=public (default) lets anyone reach the api; every /tasks route still needs one of its bearer keys.
# API_ACCESS=private keeps it behind Cloud Run IAM: only you can call it, with an identity token.
# Optional: API_MIN_INSTANCES=1 (no cold start for the api, about $10 a month), FOLLOW_UP_ARM=off|control|on.
#
# Rollback: send traffic back to the previous revision, e.g.
#   gcloud run revisions list --service=api --region=europe-west1
#   gcloud run services update-traffic api --region=europe-west1 --to-revisions=<previous revision>=100

source "$(dirname "$0")/config.sh"
check_gcloud_config

# The image is built from a commit (git archive), never from uncommitted files, and tagged with it.
# DEPLOY_REF picks the commit (default HEAD), e.g. DEPLOY_REF=964337d infra/deploy.sh
REF="$(git rev-parse --verify "${DEPLOY_REF:-HEAD}^{commit}")"
COMMIT="$(git rev-parse --short=12 "$REF")"

# ---------- 0. Only a commit that passed the full check on a fresh copy is deployed ----------
# `pnpm verify:clean` installs, typechecks, lints and runs every test on a clean clone of the commit, and leaves a
# record per commit. A missing record runs the check now (about 3 minutes); a failed one stops the deploy.
FULL_SHA="$REF"
export VERIFY_RECORD_DIR="${VERIFY_RECORD_DIR:-${XDG_CACHE_HOME:-$HOME/.cache}/research-service/verify}"
RECORD="$VERIFY_RECORD_DIR/$FULL_SHA.json"
say "Check $COMMIT"
if [ ! -f "$RECORD" ]; then
  mkdir -p "$VERIFY_RECORD_DIR"
  pnpm verify:clean "$FULL_SHA" || true
fi
[ -f "$RECORD" ] || { echo "No check record for $COMMIT: not deploying." >&2; exit 1; }
node -e 'const r=require(process.argv[1]);console.log(r.totals);process.exit(r.passed===true?0:1)' "$RECORD" \
  || { echo "$COMMIT did not pass the check: not deploying. To check it again (e.g. after a test that failed only" >&2
       echo "because the machine was busy): pnpm verify:clean $REF, or delete $RECORD and rerun this script." >&2; exit 1; }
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
# Private: ingress internal (Cloud Tasks counts as internal) and only tasks-invoker may call it.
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

# ---------- 3. Api: public by default; every /tasks route checks its own bearer key ----------
export API_ACCESS="${API_ACCESS:-public}"
case "$API_ACCESS" in
  public)  ACCESS_FLAG=--allow-unauthenticated ;;
  private) ACCESS_FLAG=--no-allow-unauthenticated ;;
  *) echo "API_ACCESS must be private or public" >&2; exit 1 ;;
esac
say "Deploy api ($API_ACCESS)"
gcloud run deploy api --image="$IMAGE" --region="$REGION" \
  --service-account="$API_SA" "$ACCESS_FLAG" --ingress=all \
  --cpu=1 --memory=512Mi --concurrency=80 --timeout=30 \
  --min-instances="${API_MIN_INSTANCES:-0}" --max-instances=3 --cpu-boost \
  --command=node --args=dist/api.js \
  --set-secrets="API_KEYS=$API_KEYS_SECRET:$API_KEYS_VERSION" \
  --set-env-vars="GOOGLE_CLOUD_PROJECT=$PROJECT,TASKS_QUEUE=projects/$PROJECT/locations/$REGION/queues/$QUEUE,WORKER_URL=$WORKER_URL/run,TASKS_INVOKER_SA=$INVOKER_SA,TASK_CAP_USD=0.40,DAILY_CAP_USD=5,ALLOW_SIMULATED_FAILURES=true,GIT_COMMIT=$COMMIT"

if [ "$API_ACCESS" = private ]; then
  retry gcloud run services add-iam-policy-binding api --region="$REGION" \
    --member="user:$(gcloud config get-value account 2>/dev/null)" --role=roles/run.invoker --format=none
fi

# ---------- 4. Smoke test ----------
API_URL="$(gcloud run services describe api --region="$REGION" --format='value(status.url)')"
"$(dirname "$0")/smoke.sh" "$API_URL" "$WORKER_URL" "$COMMIT"
say "Deployed $COMMIT. api: $API_URL"
