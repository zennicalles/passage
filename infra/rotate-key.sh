#!/usr/bin/env bash
# Rotate a provider key in one command: put the new key in the env file first, then run
#   infra/rotate-key.sh anthropic     (or: valyu)
# It adds the new value as a secret version (piped, never printed), moves the worker to it with a new
# revision of the same image, then disables the old versions. Revoke the old key at the provider afterwards.
source "$(dirname "$0")/config.sh"
check_gcloud_config
ENV_FILE="${ENV_FILE:-$(dirname "$0")/../../.env}"
case "${1:-}" in
  anthropic) VAR=ANTHROPIC_API_KEY; SECRET="$ANTHROPIC_SECRET" ;;
  valyu)     VAR=VALYU_API_KEY;     SECRET="$VALYU_SECRET" ;;
  *) echo "usage: infra/rotate-key.sh anthropic|valyu" >&2; exit 1 ;;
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
for v in $(gcloud secrets versions list "$SECRET" --filter='state=ENABLED' --format='value(name.basename())'); do
  [ "$v" = "$NEW" ] || gcloud secrets versions disable "$v" --secret="$SECRET" --format=none
done
say "Done. Now revoke the old $VAR in the provider's console."
