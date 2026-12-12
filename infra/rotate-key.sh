#!/usr/bin/env bash
# Rotate a provider key in one command: put the new key in the env file first, then run
#   infra/rotate-key.sh anthropic     (or: valyu)
# It adds the new value as a secret version (piped, never printed), moves the worker to it with a new
# revision of the same image, then disables the old versions. Revoke the old key at the provider afterwards.
#   infra/rotate-key.sh site
# makes a new website access code itself, sets it on Vercel and redeploys production; every old cookie stops working.
#   infra/rotate-key.sh api-keys
# makes new bearer keys for the website and the reviewer, moves the api to them and sets the website's on Vercel.
source "$(dirname "$0")/config.sh"
check_gcloud_config
ENV_FILE="${ENV_FILE:-$(dirname "$0")/../../.env}"
disable_older() {   # secret, version to keep
  for v in $(gcloud secrets versions list "$1" --filter='state=ENABLED' --format='value(name.basename())'); do
    [ "$v" = "$2" ] || gcloud secrets versions disable "$v" --secret="$1" --format=none
  done
}

if [ "${1:-}" = site ]; then
  say "New site access code"
  new_access_code | gcloud secrets versions add "$SITE_CODE_SECRET" --data-file=- --format=none
  NEW="$(latest_secret_version "$SITE_CODE_SECRET")"; echo "version $NEW"
  "$(dirname "$0")/vercel-env.sh" SITE_ACCESS_CODE
  say "Redeploy production so the new code takes effect"
  PROD="$(vercel list --environment production 2>/dev/null | grep -o 'https://[^ ]*' | head -n 1 || true)"
  if [ -n "$PROD" ]; then vercel redeploy "$PROD" --target production >/dev/null 2>&1
  else echo "No production deployment yet: the next deploy uses the new code."; fi
  disable_older "$SITE_CODE_SECRET" "$NEW"
  say "Done. Give the new code out with: gcloud secrets versions access latest --secret=$SITE_CODE_SECRET"
  exit 0
fi

if [ "${1:-}" = api-keys ]; then
  say "New api keys (web, reviewer)"
  printf '{"web":"%s","reviewer":"%s"}' "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" \
    | gcloud secrets versions add "$API_KEYS_SECRET" --data-file=- --format=none
  NEW="$(latest_secret_version "$API_KEYS_SECRET")"; echo "version $NEW"
  say "Api moves to version $NEW"
  gcloud run services update api --region="$REGION" --update-secrets="API_KEYS=$API_KEYS_SECRET:$NEW" --format=none
  if [ -f "$(dirname "$0")/../.vercel/project.json" ]; then
    "$(dirname "$0")/vercel-env.sh" BACKEND_API_KEY
    PROD="$(vercel list --environment production 2>/dev/null | grep -o 'https://[^ ]*' | head -n 1 || true)"
    [ -z "$PROD" ] || vercel redeploy "$PROD" --target production >/dev/null 2>&1
  fi
  disable_older "$API_KEYS_SECRET" "$NEW"
  say "Done. Old keys no longer work; give the reviewer the new one when submitting."
  exit 0
fi

case "${1:-}" in
  anthropic) VAR=ANTHROPIC_API_KEY; SECRET="$ANTHROPIC_SECRET" ;;
  valyu)     VAR=VALYU_API_KEY;     SECRET="$VALYU_SECRET" ;;
  *) echo "usage: infra/rotate-key.sh anthropic|valyu|site|api-keys" >&2; exit 1 ;;
esac
new_value() { sed -n "s/^$VAR=//p" "$ENV_FILE" | head -n 1 | tr -d '\r\n"'; }
[ -n "$(new_value)" ] || { echo "No $VAR line in $ENV_FILE." >&2; exit 1; }

# Compare digests, never values: refuse if the env file still holds the key already in use.
OLD="$(latest_secret_version "$SECRET")"
if [ -n "$OLD" ] && [ "$(new_value | sha256sum)" = \
     "$(gcloud secrets versions access "$OLD" --secret="$SECRET" | sha256sum)" ]; then
  echo "$VAR in $ENV_FILE is the key already in use (version $OLD). Put the new key there first." >&2; exit 1
fi

say "New version of $SECRET"
new_value | gcloud secrets versions add "$SECRET" --data-file=- --format=none
NEW="$(latest_secret_version "$SECRET")"
echo "version $NEW"

say "Worker moves to version $NEW"
gcloud run services update worker --region="$REGION" --update-secrets="$VAR=$SECRET:$NEW" --format=none

say "Disable older versions"
disable_older "$SECRET" "$NEW"
say "Done. Now revoke the old $VAR in the provider's console."
