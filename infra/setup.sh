#!/usr/bin/env bash
# One-time setup of the Google Cloud project. Safe to rerun: every step checks first and only creates
# what is missing. Run from the repo root:
#   BILLING_ACCOUNT=XXXXXX-XXXXXX-XXXXXX infra/setup.sh
# BILLING_ACCOUNT is needed only the first time, to link billing; the project must already exist.
# VALYU_API_KEY and ANTHROPIC_API_KEY are read from ENV_FILE (default ../.env, outside the repo) the first time only.

source "$(dirname "$0")/config.sh"
check_gcloud_config

ENV_FILE="${ENV_FILE:-../.env}"
BUDGET_AMOUNT="${BUDGET_AMOUNT:-60GBP}"   # an alert, not a limit; currency must match the billing account

# ---------- 1. Billing ----------
say "Billing"
if [ "$(gcloud billing projects describe "$PROJECT" --format='value(billingEnabled)')" != "True" ]; then
  if [ -z "${BILLING_ACCOUNT:-}" ]; then
    echo "Billing is not enabled on $PROJECT. Rerun with BILLING_ACCOUNT=<id> (see: gcloud billing accounts list)." >&2
    exit 1
  fi
  gcloud billing projects link "$PROJECT" --billing-account="$BILLING_ACCOUNT"
fi
BILLING_ACCOUNT_ID="$(gcloud billing projects describe "$PROJECT" --format='value(billingAccountName.basename())')"
echo "billing account: $BILLING_ACCOUNT_ID"

# ---------- 2. APIs ----------
say "APIs"
gcloud services enable \
  cloudresourcemanager.googleapis.com iam.googleapis.com billingbudgets.googleapis.com \
  run.googleapis.com cloudtasks.googleapis.com firestore.googleapis.com storage.googleapis.com \
  secretmanager.googleapis.com \
  cloudbuild.googleapis.com artifactregistry.googleapis.com logging.googleapis.com monitoring.googleapis.com

# ---------- 3. Budget alert ----------
# Counts cost before credits, so the alert still fires while a free-trial credit is paying.
say "Budget alert ($BUDGET_AMOUNT)"
if gcloud billing budgets list --billing-account="$BILLING_ACCOUNT_ID" --format='value(displayName)' \
    | grep -qx "valyu-research alert"; then
  echo "exists"
else
  gcloud billing budgets create --billing-account="$BILLING_ACCOUNT_ID" \
    --display-name="valyu-research alert" --budget-amount="$BUDGET_AMOUNT" \
    --filter-projects="projects/$PROJECT" --credit-types-treatment=exclude-all-credits \
    --threshold-rule=percent=0.5 --threshold-rule=percent=0.9 --threshold-rule=percent=1.0
fi

# ---------- 4. Image repository ----------
say "Artifact Registry repository"
gcloud artifacts repositories describe "$REPO" --location="$REGION" >/dev/null 2>&1 \
  || gcloud artifacts repositories create "$REPO" --repository-format=docker --location="$REGION"

# ---------- 5. Service accounts ----------
say "Service accounts"
for name in $SA_NAMES; do
  gcloud iam service-accounts describe "$name@$SA_DOMAIN" >/dev/null 2>&1 \
    || gcloud iam service-accounts create "$name" --display-name="$name"
done

grant_project() {   # member role
  retry gcloud projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$1" --role="$2" \
    --condition=None --format=none
}
grant_project "$API_SA"     roles/datastore.user
grant_project "$WORKER_SA"  roles/datastore.user
grant_project "$EVALS_SA"   roles/datastore.viewer
grant_project "$BUILDER_SA" roles/logging.logWriter
grant_project "$BUILDER_SA" roles/artifactregistry.writer
grant_project "$BUILDER_SA" roles/storage.objectViewer   # reads the uploaded source

# The api creates queue tasks that carry an identity token for tasks-invoker, so it must be able to act as it.
retry gcloud iam service-accounts add-iam-policy-binding "$INVOKER_SA" \
  --member="serviceAccount:$API_SA" --role=roles/iam.serviceAccountUser --format=none

# Evals read results through a short-lived token for evals-reader (no key file):
#   gcloud auth print-access-token --impersonate-service-account=evals-reader@...
ME="$(gcloud config get-value account)"
retry gcloud iam service-accounts add-iam-policy-binding "$EVALS_SA" \
  --member="user:$ME" --role=roles/iam.serviceAccountTokenCreator --format=none

# ---------- 6. Firestore ----------
say "Firestore (default) in $REGION"
gcloud firestore databases describe --database='(default)' >/dev/null 2>&1 \
  || gcloud firestore databases create --database='(default)' --location="$REGION" \
       --type=firestore-native --edition=standard --format=none

# Two composite indexes on tasks, with the field names apps/api stores:
# the task list (one browser's tasks, newest first), and stale tasks past their 30-minute deadline.
make_index() {   # field-config...
  local out
  if out="$(gcloud firestore indexes composite create --collection-group=tasks --query-scope=collection "$@" --async 2>&1)"; then
    echo "creating"
  elif grep -qi "already exists" <<<"$out"; then
    echo "exists"
  else
    echo "$out" >&2; return 1
  fi
}
say "Firestore indexes"
make_index --field-config=field-path=clientId,order=ascending --field-config=field-path=createdAt,order=descending
make_index --field-config=field-path=status,order=ascending --field-config=field-path=hardDeadlineAt,order=ascending

# ---------- 7. Bucket for raw search responses ----------
say "Bucket gs://$BUCKET"
if ! gcloud storage buckets describe "gs://$BUCKET" >/dev/null 2>&1; then
  gcloud storage buckets create "gs://$BUCKET" --location="$REGION" \
    --uniform-bucket-level-access --public-access-prevention
fi
gcloud storage buckets update "gs://$BUCKET" --lifecycle-file="$(dirname "$0")/bucket-lifecycle.json"
retry gcloud storage buckets add-iam-policy-binding "gs://$BUCKET" \
  --member="serviceAccount:$WORKER_SA" --role=roles/storage.objectUser --format=none
retry gcloud storage buckets add-iam-policy-binding "gs://$BUCKET" \
  --member="serviceAccount:$EVALS_SA" --role=roles/storage.objectViewer --format=none

# ---------- 8. Queue ----------
# 4 at once keeps us under Valyu's lower published rate (5 searches a second): 1 search start a second per task.
# 10 attempts, 10 s doubling to 300 s: retries outlast the worker's 2-minute lease and stop after about
# 25 minutes, inside the task's 30-minute deadline. Max retry duration stays unset: if both limits are set,
# Cloud Tasks stops only when both are met. The dispatch deadline (15 min) is set per task by the api.
say "Queue $QUEUE"
QUEUE_FLAGS=(--location="$REGION" --max-concurrent-dispatches=4 --max-dispatches-per-second=2
  --max-attempts=10 --min-backoff=10s --max-backoff=300s --max-doublings=5 --log-sampling-ratio=1.0)
if gcloud tasks queues describe "$QUEUE" --location="$REGION" >/dev/null 2>&1; then
  gcloud tasks queues update "$QUEUE" "${QUEUE_FLAGS[@]}"
else
  gcloud tasks queues create "$QUEUE" "${QUEUE_FLAGS[@]}"
fi
retry gcloud tasks queues add-iam-policy-binding "$QUEUE" --location="$REGION" \
  --member="serviceAccount:$API_SA" --role=roles/cloudtasks.enqueuer --format=none

# ---------- 9. Secrets ----------
# Values go in through a pipe, never on a command line or to the screen.
say "Secrets"
make_secret() {
  gcloud secrets describe "$1" >/dev/null 2>&1 \
    || gcloud secrets create "$1" --replication-policy=user-managed --locations="$REGION"
}
has_version() { [ -n "$(latest_secret_version "$1")" ]; }

# Copy one KEY=value line from the env file into a secret, the first time only.
secret_from_env_file() {   # env name, secret name
  make_secret "$2"
  if has_version "$2"; then echo "$2: has a version"; return; fi
  if ! grep -q "^$1=" "$ENV_FILE" 2>/dev/null; then
    echo "No $1 line in $ENV_FILE." >&2; exit 1
  fi
  sed -n "s/^$1=//p" "$ENV_FILE" | head -n 1 | tr -d '\r\n"' \
    | gcloud secrets versions add "$2" --data-file=- --format=none
  echo "$2: version added"
}
secret_from_env_file VALYU_API_KEY "$VALYU_SECRET"
secret_from_env_file ANTHROPIC_API_KEY "$ANTHROPIC_SECRET"

make_secret "$API_KEYS_SECRET"
if has_version "$API_KEYS_SECRET"; then
  echo "$API_KEYS_SECRET: has a version"
else
  # Two named keys: 'web' for the Vercel server, 'reviewer' for the submission (revocable on its own).
  printf '{"web":"%s","reviewer":"%s"}' "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" \
    | gcloud secrets versions add "$API_KEYS_SECRET" --data-file=- --format=none
  echo "$API_KEYS_SECRET: version added"
fi
make_secret "$SITE_CODE_SECRET"
if has_version "$SITE_CODE_SECRET"; then
  echo "$SITE_CODE_SECRET: has a version"
else
  # Only people read it (to give the code out); no service account needs it.
  new_access_code | gcloud secrets versions add "$SITE_CODE_SECRET" --data-file=- --format=none
  echo "$SITE_CODE_SECRET: version added"
fi
# The worker reads the two provider keys; the api reads only its own keys.
for secret in "$VALYU_SECRET" "$ANTHROPIC_SECRET"; do
  retry gcloud secrets add-iam-policy-binding "$secret" \
    --member="serviceAccount:$WORKER_SA" --role=roles/secretmanager.secretAccessor --format=none
done
retry gcloud secrets add-iam-policy-binding "$API_KEYS_SECRET" \
  --member="serviceAccount:$API_SA" --role=roles/secretmanager.secretAccessor --format=none

say "Done. By hand:"
echo "- None for Google Cloud. The model's spend limit is set in the Anthropic console; the per-task and"
echo "  per-day caps in the code are the control on our side."
echo "Next: infra/deploy.sh"
