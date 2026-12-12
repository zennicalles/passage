#!/usr/bin/env bash
# Set the website's production variables on the linked Vercel project (run `vercel link` at the repo root first).
#   infra/vercel-env.sh                    all of them
#   infra/vercel-env.sh SITE_ACCESS_CODE   just the named ones
#   EXAMPLE_TASK_IDS=id1,id2 infra/vercel-env.sh EXAMPLE_TASK_IDS   the home page's finished examples
# Values come from Secret Manager and go to Vercel through stdin: never on a command line, never printed.
# Variables take effect on the next deployment.
source "$(dirname "$0")/config.sh"
check_gcloud_config
NUMBER="$(project_number)"
json_field() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.parse(s)[process.argv[1]]))' "$1"; }

value_of() {
  case "$1" in
    BACKEND_URL)      printf '%s' "https://api-$NUMBER.$REGION.run.app" ;;   # no trailing slash: the app adds /tasks
    BACKEND_API_KEY)  gcloud secrets versions access latest --secret="$API_KEYS_SECRET" | json_field web ;;
    SITE_ACCESS_CODE) gcloud secrets versions access latest --secret="$SITE_CODE_SECRET" ;;
    SITE_GATE)        printf '%s' "${SITE_GATE:-all}" ;;                     # all | submit | off
    EXAMPLE_TASK_IDS) printf '%s' "${EXAMPLE_TASK_IDS:?set EXAMPLE_TASK_IDS to comma-separated task ids}" ;;  # home-page examples, not secret
    *) echo "unknown variable $1" >&2; exit 1 ;;
  esac
}
sensitive() { case "$1" in BACKEND_API_KEY|SITE_ACCESS_CODE) echo --sensitive ;; esac; }

NAMES="${*:-BACKEND_URL BACKEND_API_KEY SITE_ACCESS_CODE SITE_GATE}"
for name in $NAMES; do
  vercel env rm "$name" production --yes >/dev/null 2>&1 || true
  # The trailing newline ends the value: without it the CLI treats stdin as typing and echoes the value back
  # (seen 12 Dec). Nothing the CLI prints is shown; the result is checked through the API below.
  # shellcheck disable=SC2046
  { value_of "$name"; echo; } | vercel env add "$name" production $(sensitive "$name") >/dev/null 2>&1 || true
done

# Read back which variables exist (names and types only; values are never fetched).
PROJECT_JSON="$(dirname "$0")/../.vercel/project.json"
TOKEN_CONFIG() { node -e 'const t=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).token;console.log(`header = "Authorization: Bearer ${t}"`)' "$VERCEL_AUTH"; }
VERCEL_AUTH="${VERCEL_AUTH:-${APPDATA:-$HOME/.local/share}/com.vercel.cli/Data/auth.json}"
[ -f "$VERCEL_AUTH" ] || VERCEL_AUTH="$HOME/.local/share/com.vercel.cli/auth.json"
PID="$(node -e 'console.log(require(process.argv[1]).projectId)' "$(cd "$(dirname "$PROJECT_JSON")" && pwd)/project.json")"
TEAM="$(node -e 'console.log(require(process.argv[1]).orgId)' "$(cd "$(dirname "$PROJECT_JSON")" && pwd)/project.json")"
PRESENT="$(TOKEN_CONFIG | curl -sS --max-time 30 --config - "https://api.vercel.com/v9/projects/$PID/env?teamId=$TEAM" |
  node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{for(const e of JSON.parse(s).envs)
    if(e.target.includes("production"))console.log(e.key+":"+e.type)})')"
for name in $NAMES; do
  line="$(printf '%s\n' "$PRESENT" | grep "^$name:" || true)"
  [ -n "$line" ] || { echo "$name: NOT set" >&2; exit 1; }
  echo "$name: set for production (${line#*:})"
done
