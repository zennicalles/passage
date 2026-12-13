# Shared settings for setup.sh, deploy.sh and smoke.sh. Sourced, never run on its own.
# Every value can be overridden from the environment, so anyone can deploy into their own project:
#   GCP_PROJECT=my-project GCP_CONFIG=my-config infra/setup.sh

set -euo pipefail

# Use one named gcloud configuration for every command, so the machine's default configuration
# (which may point at another project) is never used or changed.
export CLOUDSDK_ACTIVE_CONFIG_NAME="${GCP_CONFIG:-valyu}"
# The project: GCP_PROJECT, else the one set in that configuration.
PROJECT="${GCP_PROJECT:-$(gcloud config get-value project 2>/dev/null || true)}"
[ -n "$PROJECT" ] || { echo "No project: set GCP_PROJECT, or run: gcloud config set project <id> (in configuration $CLOUDSDK_ACTIVE_CONFIG_NAME)" >&2; exit 1; }
REGION="${GCP_REGION:-europe-west1}"
export CLOUDSDK_CORE_PROJECT="$PROJECT"
export CLOUDSDK_CORE_DISABLE_PROMPTS=1

# Service account names must be 6 to 30 characters.
SA_NAMES="research-api research-worker tasks-invoker image-builder evals-reader stale-sweeper"
SA_DOMAIN="$PROJECT.iam.gserviceaccount.com"
API_SA="research-api@$SA_DOMAIN"
WORKER_SA="research-worker@$SA_DOMAIN"
INVOKER_SA="tasks-invoker@$SA_DOMAIN"
BUILDER_SA="image-builder@$SA_DOMAIN"
EVALS_SA="evals-reader@$SA_DOMAIN"
SWEEPER_SA="stale-sweeper@$SA_DOMAIN"   # Cloud Scheduler calls the worker's /sweep as this account

QUEUE="research"
REPO="valyu"
IMAGE_BASE="$REGION-docker.pkg.dev/$PROJECT/$REPO/research"
VALYU_SECRET="valyu-api-key"
ANTHROPIC_SECRET="anthropic-api-key"
# The website's access code (Vercel env SITE_ACCESS_CODE); a copy is kept here so it can be read back and rotated.
SITE_CODE_SECRET="site-access-code"

# The worker's model. Set at deploy so a model change is a config change, not a rebuild.
MODEL_ID="${MODEL_ID:-claude-haiku-5-5}"
API_KEYS_SECRET="api-keys"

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

# A new site access code on stdout: 20 random bytes as 32 lowercase base32 characters, easy to type or paste.
new_access_code() {
  node -e 'const b=require("crypto").randomBytes(20),a="abcdefghijklmnopqrstuvwxyz234567";let bits=0,v=0,o="";
    for(const x of b){v=(v<<8)|x;bits+=8;while(bits>=5){o+=a[(v>>>(bits-5))&31];bits-=5}}process.stdout.write(o)'
}

# The Vercel CLI, at a version Vercel's API still accepts (it refuses old ones), without a global install.
vercel() { npx -y vercel@latest "$@"; }

# Deploy only a commit that passed `pnpm verify:clean` with its own checker: the record must exist, say passed, and
# name as checker the git hash of scripts/verify-clean.mjs at that commit. A missing record, or one made by another
# version of the checker, runs the check now (a few minutes); a failed one stops the deploy. The commit must also be on
# origin/main already: only pushed commits are deployed.   require_verified <full sha>
require_verified() {
  local ref="$1" commit record own free_mb
  free_mb="$(node -e 'const s=require("fs").statfsSync(require("os").tmpdir());console.log(Math.floor(s.bavail*s.bsize/1e6))')"
  [ "$free_mb" -ge 700 ] || { echo "Only $free_mb MB free on this machine (at least 700 MB needed): not deploying. Free some space first." >&2; exit 1; }
  commit="$(git rev-parse --short=12 "$ref")"
  git merge-base --is-ancestor "$ref" origin/main \
    || { echo "$commit is not on origin/main: only pushed commits are deployed. Push it first." >&2; exit 1; }
  export VERIFY_RECORD_DIR="${VERIFY_RECORD_DIR:-${XDG_CACHE_HOME:-$HOME/.cache}/research-service/verify}"
  record="$VERIFY_RECORD_DIR/$ref.json"
  own="$(git rev-parse --verify --quiet "$ref:scripts/verify-clean.mjs")" || { echo "$commit has no scripts/verify-clean.mjs: not deploying." >&2; exit 1; }
  local by_own='const r=require(process.argv[1]);process.exit(r.checker===process.argv[2]?0:1)'
  if [ ! -f "$record" ] || ! node -e "$by_own" "$record" "$own"; then
    mkdir -p "$VERIFY_RECORD_DIR"
    pnpm verify:clean "$ref" || true
  fi
  [ -f "$record" ] || { echo "No check record for $commit: not deploying." >&2; exit 1; }
  node -e "$by_own" "$record" "$own" \
    || { echo "The record for $commit was not made by that commit's own checker: not deploying." >&2; exit 1; }
  node -e 'const r=require(process.argv[1]);console.log(r.totals);process.exit(r.passed===true?0:1)' "$record" \
    || { echo "$commit did not pass the check: not deploying. To check it again (e.g. after a test that failed only" >&2
         echo "because the machine was busy): pnpm verify:clean $ref, or delete $record and rerun this script." >&2; exit 1; }
}

# The api's min instances for this deploy: API_MIN_INSTANCES if given, else the value the live api has now (Cloud Run
# omits it when it is 0), else 0 when there is no api yet. Any other failure to read it stops the deploy, so a
# deploy never turns a warm instance off by accident.   api_min_instances
api_min_instances() {
  if [ -n "${API_MIN_INSTANCES:-}" ]; then
    [[ "$API_MIN_INSTANCES" =~ ^[0-9]+$ ]] || { echo "API_MIN_INSTANCES must be a whole number" >&2; return 1; }
    echo "$API_MIN_INSTANCES"; return
  fi
  local out err
  err="$(mktemp)"
  if out="$(gcloud run services describe api --region="$REGION" \
      --format='value(spec.template.metadata.annotations."autoscaling.knative.dev/minScale")' 2>"$err")"; then
    rm -f "$err"; echo "${out:-0}"; return
  fi
  if grep -q "Cannot find service" "$err"; then rm -f "$err"; echo 0; return; fi
  echo "Could not read the api's current min instances:" >&2; cat "$err" >&2; rm -f "$err"; return 1
}
