#!/usr/bin/env bash
# promote-beta.sh — keep https://sigma-beta-sigmasocial.vercel.app current.
#
# Run after every push to fix/audit-remediation (from any session):
#
#   ./scripts/promote-beta.sh
#
# Waits for the newest sigma-beta deployment to go Ready (the Git
# integration starts it on push), then promotes it to the production
# domain. Exists because the sigma-beta project's production branch can't
# be re-pointed at this branch via the API — once the branch merges to
# main, production deploys happen on their own and this script retires.
set -euo pipefail

SCOPE="sigmasocial"
PROJECT="sigma-beta"
DEADLINE=$((SECONDS + 900))

latest() {
  npx vercel ls "$PROJECT" --scope "$SCOPE" 2>/dev/null |
    grep -oE "https://${PROJECT}-[a-z0-9]+-${SCOPE}\.vercel\.app" | head -1
}

state_of() {
  npx vercel inspect "$1" --scope "$SCOPE" 2>/dev/null |
    grep -E '^\s+status' | grep -oE 'Ready|Error|Building|Queued' | head -1
}

DEPLOY="$(latest)"
[ -n "$DEPLOY" ] || { echo "no $PROJECT deployments found" >&2; exit 1; }
echo "waiting on $DEPLOY"
while :; do
  S="$(state_of "$DEPLOY")"
  case "$S" in
    Ready) break ;;
    Error) echo "deployment errored — not promoting" >&2; exit 1 ;;
    *) [ $SECONDS -lt $DEADLINE ] || { echo "timed out waiting for Ready" >&2; exit 1; }
       sleep 20 ;;
  esac
done
echo "y" | npx vercel promote "$DEPLOY" --scope "$SCOPE"
echo "promoted $DEPLOY -> https://${PROJECT}-${SCOPE}.vercel.app"
