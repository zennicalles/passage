#!/usr/bin/env bash
# Deploys the website (apps/web) to Vercel production from a commit, never from uncommitted files.
#   [DEPLOY_REF=<commit>] infra/site-deploy.sh
# Like deploy.sh, it deploys only a commit that passed `pnpm verify:clean` on a fresh copy with its own checker. The Vercel project must
# be linked first (`vercel link` in this folder writes .vercel/project.json), and its variables set by vercel-env.sh.
# After the deploy it searches the live site's pages and scripts for the real backend key, access code and cookie
# (check-bundle --live), and fails if one is there. verify:clean has already run the same search on a build with
# made-up values.
source "$(dirname "$0")/config.sh"
cd "$(dirname "$0")/.."
[ -f .vercel/project.json ] || { echo "Not linked to a Vercel project: run 'vercel link' here first." >&2; exit 1; }

REF="$(git rev-parse --verify "${DEPLOY_REF:-HEAD}^{commit}")"
COMMIT="$(git rev-parse --short=12 "$REF")"
say "Check $COMMIT"
require_verified "$REF"

# Vercel builds from the uploaded files; the project's root directory (apps/web) picks the app.
SOURCE="$(mktemp -d)"
trap 'rm -rf "$SOURCE" 2>/dev/null || true' EXIT
git archive "$REF" | tar -x -C "$SOURCE"
mkdir -p "$SOURCE/.vercel" && cp .vercel/project.json "$SOURCE/.vercel/"
say "Deploy $COMMIT to Vercel production"
vercel deploy --prod --yes --cwd "$SOURCE"
# The real values reach the check as environment variables, never on a command line, and are never printed.
SITE="${SITE_URL:-https://passage-tau-nine.vercel.app}"
say "Search the live site for the backend key, access code and cookie"
BACKEND_API_KEY="$(gcloud secrets versions access latest --secret="$API_KEYS_SECRET" | node -p 'JSON.parse(require("fs").readFileSync(0,"utf8")).web')" \
SITE_ACCESS_CODE="$(gcloud secrets versions access latest --secret="$SITE_CODE_SECRET")" \
  pnpm --silent --filter web check-bundle --live "$SITE"
say "Deployed $COMMIT. Check the gate with: infra/site-check.sh $SITE all"
