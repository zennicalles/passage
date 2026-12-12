#!/usr/bin/env bash
# Deploys the website (apps/web) to Vercel production from a commit, never from uncommitted files.
#   [DEPLOY_REF=<commit>] infra/site-deploy.sh
# Like deploy.sh, it deploys only a commit that passed `pnpm verify:clean` on a fresh copy. The Vercel project must
# be linked first (`vercel link` in this folder writes .vercel/project.json), and its variables set by vercel-env.sh.
source "$(dirname "$0")/config.sh"
cd "$(dirname "$0")/.."
[ -f .vercel/project.json ] || { echo "Not linked to a Vercel project: run 'vercel link' here first." >&2; exit 1; }

REF="$(git rev-parse --verify "${DEPLOY_REF:-HEAD}^{commit}")"
COMMIT="$(git rev-parse --short=12 "$REF")"
export VERIFY_RECORD_DIR="${VERIFY_RECORD_DIR:-${XDG_CACHE_HOME:-$HOME/.cache}/research-service/verify}"
RECORD="$VERIFY_RECORD_DIR/$REF.json"
say "Check $COMMIT"
if [ ! -f "$RECORD" ]; then
  mkdir -p "$VERIFY_RECORD_DIR"
  pnpm verify:clean "$REF" || true
fi
[ -f "$RECORD" ] || { echo "No check record for $COMMIT: not deploying." >&2; exit 1; }
node -e 'const r=require(process.argv[1]);console.log(r.totals);process.exit(r.passed===true?0:1)' "$RECORD" \
  || { echo "$COMMIT did not pass the check: not deploying. To check it again (e.g. after a test that failed only" >&2
       echo "because the machine was busy): pnpm verify:clean $REF, or delete $RECORD and rerun this script." >&2; exit 1; }

# Vercel builds from the uploaded files; the project's root directory (apps/web) picks the app.
SOURCE="$(mktemp -d)"
trap 'rm -rf "$SOURCE" 2>/dev/null || true' EXIT
git archive "$REF" | tar -x -C "$SOURCE"
mkdir -p "$SOURCE/.vercel" && cp .vercel/project.json "$SOURCE/.vercel/"
say "Deploy $COMMIT to Vercel production"
vercel deploy --prod --yes --cwd "$SOURCE"
say "Deployed $COMMIT. Check the gate with: infra/site-check.sh <site url> all"
