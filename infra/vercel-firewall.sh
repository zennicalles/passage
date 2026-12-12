#!/usr/bin/env bash
# Set the website's Vercel firewall from infra/vercel-firewall.json and read it back:
# at most 5 new research tasks (POST /api/tasks) per IP address in 10 minutes; more get 429.
# The backend's own limits (2 running tasks per client, a daily spend cap) stay in force behind it.
# Run from the repo root after the Vercel project is linked (.vercel/project.json):   infra/vercel-firewall.sh
# Uses the Vercel CLI's login; the token is read from its auth file and never printed.
#
# Tested 12 Dec from another address: POSTs 1-5 reached the site (401 without its access cookie), 6 and 7 got 429.
set -euo pipefail
AUTH="${VERCEL_AUTH_FILE:-${APPDATA:-$HOME/.local/share}/com.vercel.cli/Data/auth.json}"
[ -f "$AUTH" ] || AUTH="$HOME/Library/Application Support/com.vercel.cli/auth.json"
[ -f "$AUTH" ] || { echo "No Vercel login found: run npx vercel@latest login first, or set VERCEL_AUTH_FILE" >&2; exit 1; }
PID=$(node -p 'require("./.vercel/project.json").projectId'); TEAM=$(node -p 'require("./.vercel/project.json").orgId')
header() { node -e 'console.log("header = \"Authorization: Bearer "+JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).token+"\"")' "$AUTH"; }
URL="https://api.vercel.com/v1/security/firewall/config"

# Vercel counts a saved rule as a new one even when its id is sent, and the Hobby plan allows one rate-limit rule,
# so a rule that is already live with the same name and settings is left as it is.
STATE="$(header | curl -sS --config - "$URL/active?projectId=$PID&teamId=$TEAM" | node -e '
let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
  const live = JSON.parse(s).rules ?? [];
  const want = JSON.parse(require("fs").readFileSync("infra/vercel-firewall.json", "utf8")).rules;
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const sorted = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
  const norm = (c) => c.map((g) => g.conditions.map(({ type, op, value }) => ({ type, op, value })));
  const ok = want.every((w) => live.some((l) => l.name === w.name && l.active &&
    same(norm(l.conditionGroup), norm(w.conditionGroup)) && same(sorted(l.action.mitigate.rateLimit), sorted(w.action.mitigate.rateLimit))));
  console.log(ok ? "set" : live.length ? "different" : "none");
});')"
case "$STATE" in
  set) echo "Already set." ;;
  none) curl_body() { header | curl -sS --fail-with-body --config - -X PUT -H 'Content-Type: application/json' \
          --data-binary @infra/vercel-firewall.json "$URL?projectId=$PID&teamId=$TEAM" > /dev/null; }; curl_body ;;
  *) echo "The project has other firewall rules: remove them in the Vercel dashboard (Firewall), then rerun." >&2; exit 1 ;;
esac
header | curl -sS --fail-with-body --config - "$URL/active?projectId=$PID&teamId=$TEAM" | node -e '
let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
  const j = JSON.parse(s);
  for (const r of j.rules ?? []) console.log(`${r.active ? "on " : "off"} ${r.name} (valid: ${r.valid})`);
  if (!j.firewallEnabled || !(j.rules ?? []).every((r) => r.active && r.valid)) { console.error("Firewall not as expected"); process.exit(1); }
});'
