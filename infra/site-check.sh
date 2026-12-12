#!/usr/bin/env bash
# Check the website's access gate after a deploy. Costs nothing (creates no task).
#   infra/site-check.sh <site url> [all|submit]
# Without the cookie: in `all`, a page redirects to /access and POST /api/tasks is refused (401 access_required);
# in `submit`, pages open but POST /api/tasks is still refused. A wrong code is refused; the right code gets the
# cookie, and with it the page opens. The code is read from Secret Manager and sent through stdin, never printed.
source "$(dirname "$0")/config.sh"
SITE="${1:?usage: infra/site-check.sh <site url> [all|submit]}"; SITE="${SITE%/}"; MODE="${2:-all}"
fail() { echo "SITE CHECK FAIL: $*" >&2; exit 1; }
code_of() { curl -s -o /dev/null -w '%{http_code}' --max-time 30 "$@"; }
JAR="$(mktemp)"; trap 'rm -f "$JAR"' EXIT

say "1. without the cookie"
PAGE="$(code_of "$SITE/")"
case "$MODE" in
  all)    [ "$PAGE" = 307 ] || fail "GET / answered $PAGE, expected 307 to /access"
          LOCATION="$(curl -s -o /dev/null -w '%{redirect_url}' --max-time 30 "$SITE/")"
          case "$LOCATION" in */access*) ;; *) fail "GET / redirected to $LOCATION" ;; esac ;;
  submit) [ "$PAGE" = 200 ] || fail "GET / answered $PAGE, expected 200 in submit mode" ;;
esac
BODY="$(curl -s --max-time 30 -X POST "$SITE/api/tasks" -H 'Content-Type: application/json' -d '{"question":"gate check"}')"
case "$BODY" in *access_required*) ;; *) fail "POST /api/tasks without the cookie was not refused: $(printf '%s' "$BODY" | head -c 200)" ;; esac
[ "$(code_of "$SITE/access")" = 200 ] || fail "/access is not reachable"
echo "ok: page $PAGE, POST /api/tasks refused, /access open"

say "2. a wrong code is refused"
WRONG="$(code_of -X POST "$SITE/api/access" -H 'Content-Type: application/json' -d '{"code":"not-the-code-000000"}')"
[ "$WRONG" = 401 ] || fail "a wrong code got $WRONG"
echo "ok"

say "3. the right code opens the site"
CODE="$(gcloud secrets versions access latest --secret="$SITE_CODE_SECRET")"
RIGHT="$(printf 'data = "{\\"code\\":\\"%s\\"}"\n' "$CODE" | curl -s -o /dev/null -w '%{http_code}' --max-time 30 \
  --config - -c "$JAR" -X POST "$SITE/api/access" -H 'Content-Type: application/json')"
[ "$RIGHT" = 204 ] || fail "the right code got $RIGHT"
grep -q passage_access "$JAR" || fail "no passage_access cookie was set"
[ "$(code_of -b "$JAR" "$SITE/")" = 200 ] || fail "GET / with the cookie is not 200"
echo "ok"
say "Gate check passed ($MODE)"
