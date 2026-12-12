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
sensitive() { case "$1" in BACKEND_API_KEY|SITE_ACCESS_CODE) echo sensitive ;; *) echo encrypted ;; esac; }

NAMES="${*:-BACKEND_URL BACKEND_API_KEY SITE_ACCESS_CODE SITE_GATE}"
VERCEL_AUTH="${VERCEL_AUTH:-${APPDATA:-$HOME/.local/share}/com.vercel.cli/Data/auth.json}"
[ -f "$VERCEL_AUTH" ] || VERCEL_AUTH="$HOME/.local/share/com.vercel.cli/auth.json"
[ -f "$VERCEL_AUTH" ] || { echo "No Vercel login found: run npx vercel@latest login first, or set VERCEL_AUTH" >&2; exit 1; }
PROJECT_JSON="$(cd "$(dirname "$0")/.." && pwd)/.vercel/project.json"

# Each value goes to Vercel's API through stdin (an upsert: a new value replaces the old one), never on a command
# line, never printed. The variable's update time is then read back: an unchanged time stops the script.
for name in $NAMES; do
  value_of "$name" | node -e '
const [auth, project, name, type] = process.argv.slice(1);
const { token } = JSON.parse(require("fs").readFileSync(auth, "utf8"));
const { projectId, orgId } = require(project);
const api = (path, init = {}) => fetch(`https://api.vercel.com${path}${path.includes("?") ? "&" : "?"}teamId=${orgId}`,
  { ...init, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" } });
const current = async () => ((await (await api(`/v10/projects/${projectId}/env`)).json()).envs ?? [])
  .find((e) => e.key === name && e.target.includes("production"));
let value = ""; process.stdin.on("data", (d) => (value += d)).on("end", async () => {
  if (!value) { console.error(`${name}: empty value`); process.exit(1); }
  const before = await current();
  const res = await api(`/v10/projects/${projectId}/env?upsert=true`, { method: "POST",
    body: JSON.stringify({ key: name, value, type, target: ["production"] }) });
  if (!res.ok) { console.error(`${name}: Vercel refused (${res.status} ${(await res.json()).error?.code ?? ""})`); process.exit(1); }
  const after = await current();
  if (!after || (before && after.updatedAt <= before.updatedAt)) { console.error(`${name}: NOT updated`); process.exit(1); }
  console.log(`${name}: set for production (${after.type}, ${new Date(after.updatedAt).toISOString()})`);
});' "$VERCEL_AUTH" "$PROJECT_JSON" "$name" "$(sensitive "$name")" || exit 1
done
