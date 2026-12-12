#!/usr/bin/env bash
# Switch the website's access gate and prove it, in one command:
#   infra/site-gate.sh submit [commit]   reading is open; starting a new task still needs the access code
#   infra/site-gate.sh all [commit]      every page needs the access code
# Sets SITE_GATE on Vercel (read back by update time), redeploys the site at the commit given (default: origin/main,
# which must have a passing verify:clean record, as for every site deploy), then runs site-check in the new mode.
# Give the commit the site is already on, so a gate change ships nothing else. In either mode a new task costs money
# only after the code is given; the backend's own limits stay in force.
set -euo pipefail
MODE="${1:?usage: infra/site-gate.sh all|submit}"
case "$MODE" in all|submit) ;; *) echo "mode must be all or submit" >&2; exit 1 ;; esac
cd "$(dirname "$0")/.."
source infra/config.sh
check_gcloud_config
SITE="${SITE_URL:-https://passage-tau-nine.vercel.app}"

REF="$(git rev-parse --verify "${2:-origin/main}^{commit}")"
SITE_GATE="$MODE" bash infra/vercel-env.sh SITE_GATE
DEPLOY_REF="$REF" bash infra/site-deploy.sh
bash infra/site-check.sh "$SITE" "$MODE"
echo "Gate is now: $MODE"
