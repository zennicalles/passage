# Shared settings for setup.sh, deploy.sh and smoke.sh. Sourced, never run on its own.
# Every value can be overridden from the environment, so someone else can deploy into their own project:
#   GCP_PROJECT=my-project GCP_CONFIG=my-config infra/setup.sh

set -euo pipefail

PROJECT="${GCP_PROJECT:-valyu-research-500172}"
REGION="${GCP_REGION:-europe-west1}"

# Use one named gcloud configuration for every command, so the machine's default configuration
# (which may point at another project) is never used or changed.
export CLOUDSDK_ACTIVE_CONFIG_NAME="${GCP_CONFIG:-valyu}"
export CLOUDSDK_CORE_PROJECT="$PROJECT"
export CLOUDSDK_CORE_DISABLE_PROMPTS=1

# Service account names must be 6 to 30 characters.
SA_NAMES="research-api research-worker tasks-invoker image-builder evals-reader"
SA_DOMAIN="$PROJECT.iam.gserviceaccount.com"
API_SA="research-api@$SA_DOMAIN"
WORKER_SA="research-worker@$SA_DOMAIN"
INVOKER_SA="tasks-invoker@$SA_DOMAIN"
BUILDER_SA="image-builder@$SA_DOMAIN"
EVALS_SA="evals-reader@$SA_DOMAIN"

QUEUE="research"
BUCKET="$PROJECT-steps"
REPO="valyu"
IMAGE_BASE="$REGION-docker.pkg.dev/$PROJECT/$REPO/research"
VALYU_SECRET="valyu-api-key"
API_KEYS_SECRET="api-keys"

# Model settings read by the worker. Location `global` is the cheapest and the only one besides us/eu
# that serves current Gemini models; it gives no promise on where the text is processed.
MODEL_ID="${MODEL_ID:-gemini-3.8-flash}"
MODEL_LOCATION="${MODEL_LOCATION:-global}"

say() { printf '\n== %s\n' "$*"; }

# Stop unless the named configuration has a signed-in account. The project always comes from CLOUDSDK_CORE_PROJECT above.
check_gcloud_config() {
  local configured
  configured="$(gcloud config get-value project 2>/dev/null || true)"
  if [ -z "$(gcloud config get-value account 2>/dev/null || true)" ]; then
    echo "gcloud configuration '$CLOUDSDK_ACTIVE_CONFIG_NAME' has no signed-in account." >&2
    echo "Create it with: gcloud config configurations create $CLOUDSDK_ACTIVE_CONFIG_NAME && gcloud auth login" >&2
    exit 1
  fi
  echo "gcloud configuration: $CLOUDSDK_ACTIVE_CONFIG_NAME, project: $configured (using $PROJECT)"
}

# A new service account can take a few seconds to be visible to IAM; retry the binding.
retry() {
  local n
  for n in 1 2 3 4 5; do
    if "$@"; then return 0; fi
    echo "  retrying in $((n * 5)) s: $1 $2 $3" >&2
    sleep $((n * 5))
  done
  return 1
}

project_number() {
  gcloud projects describe "$PROJECT" --format='value(projectNumber)'
}

# Newest enabled version number of a secret, so services pin an exact version.
latest_secret_version() {
  gcloud secrets versions list "$1" --filter='state=ENABLED' --sort-by='~createTime' --limit=1 \
    --format='value(name.basename())'
}
