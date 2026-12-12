#!/usr/bin/env bash
# Deploy the current commit: build one image, deploy the worker, then the api, then run the smoke test.
# Run from the repo root after infra/setup.sh:   infra/deploy.sh
# Optional: API_MIN_INSTANCES=1 (no cold start for the api, about $10 a month), FOLLOW_UP_ARM=off|control|on.
#
# Rollback: send traffic back to the previous revision, e.g.
#   gcloud run revisions list --service=api --region=europe-west1
#   gcloud run services update-traffic api --region=europe-west1 --to-revisions=<previous revision>=100

source "$(dirname "$0")/config.sh"
check_gcloud_config

# The image is built from the committed tree (git archive), never from uncommitted files, and tagged with the commit.
COMMIT="$(git rev-parse --short=12 HEAD)"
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
  git archive HEAD | tar -x -C "$SOURCE"
  gcloud builds submit "$SOURCE" --config="$SOURCE/infra/cloudbuild.yaml" --region="${BUILD_REGION:-$REGION}" \
    --service-account="projects/$PROJECT/serviceAccounts/$BUILDER_SA" \
    --substitutions="_IMAGE=$IMAGE"
  rm -rf "$SOURCE"
fi

# Pin secrets to exact versions: they are read once when an instance starts.
VALYU_VERSION="$(latest_secret_version "$VALYU_SECRET")"
API_KEYS_VERSION="$(latest_secret_version "$API_KEYS_SECRET")"

# ---------- 2. Worker first: it must understand whatever the new api puts on the queue ----------
# Private: ingress internal (Cloud Tasks counts as internal) and only tasks-invoker may call it.
# One task per instance, so a crash hurts one task and the instance's time is that task's compute.
say "Deploy worker"
gcloud run deploy worker --image="$IMAGE" --region="$REGION" \
  --service-account="$WORKER_SA" --no-allow-unauthenticated --ingress=internal \
  --cpu=1 --memory=512Mi --concurrency=1 --timeout=900 --min-instances=0 --max-instances=4 --cpu-boost \
  --command=node --args=dist/worker.js \
  --set-secrets="VALYU_API_KEY=$VALYU_SECRET:$VALYU_VERSION" \
  --set-env-vars="GOOGLE_CLOUD_PROJECT=$PROJECT,GCS_BUCKET=$BUCKET,MODEL_ID=$MODEL_ID,MODEL_LOCATION=$MODEL_LOCATION,LEASE_MS=120000,FOLLOW_UP_ARM=${FOLLOW_UP_ARM:-on},GIT_COMMIT=$COMMIT"
retry gcloud run services add-iam-policy-binding worker --region="$REGION" \
  --member="serviceAccount:$INVOKER_SA" --role=roles/run.invoker --format=none

# ---------- 3. Api: public, checks the bearer key itself ----------
say "Deploy api"
gcloud run deploy api --image="$IMAGE" --region="$REGION" \
  --service-account="$API_SA" --allow-unauthenticated --ingress=all \
  --cpu=1 --memory=512Mi --concurrency=80 --timeout=30 \
  --min-instances="${API_MIN_INSTANCES:-0}" --max-instances=3 --cpu-boost \
  --command=node --args=dist/api.js \
  --set-secrets="API_KEYS=$API_KEYS_SECRET:$API_KEYS_VERSION" \
  --set-env-vars="GOOGLE_CLOUD_PROJECT=$PROJECT,TASKS_QUEUE=projects/$PROJECT/locations/$REGION/queues/$QUEUE,WORKER_URL=$WORKER_URL/run,TASKS_INVOKER_SA=$INVOKER_SA,TASK_CAP_USD=0.40,DAILY_CAP_USD=5,ALLOW_SIMULATED_FAILURES=true,GIT_COMMIT=$COMMIT"

# ---------- 4. Smoke test ----------
API_URL="$(gcloud run services describe api --region="$REGION" --format='value(status.url)')"
"$(dirname "$0")/smoke.sh" "$API_URL" "$WORKER_URL" "$COMMIT"
say "Deployed $COMMIT. api: $API_URL"
