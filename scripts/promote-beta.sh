#!/usr/bin/env bash
# promote-beta.sh — keep https://sigma-beta-sigmasocial.vercel.app current.
#
# Run after every push to fix/audit-remediation (from any session):
#
#   ./scripts/promote-beta.sh
#
# Polls the project's NEWEST deployment (the Git integration creates it a
# few seconds after the push) until it reports Ready, then promotes it to
# the production domain. Exists because the sigma-beta project's production
# branch can't be re-pointed at this branch via the API — once the branch
# merges to main, production deploys happen on their own and this script
# retires.
set -uo pipefail

SCOPE="sigmasocial"
PROJECT="sigma-beta"
DEADLINE=$((SECONDS + 900))

top_line() {
  # First deployment row of `vercel ls` — newest first. 2>&1 is LOAD-BEARING:
  # when piped, the CLI writes the human table (the only place the ● status
  # word appears) to STDERR and bare URLs to stdout — silencing stderr
  # leaves nothing to match Ready/Error against.
  npx vercel ls "$PROJECT" --scope "$SCOPE" 2>&1 |
    grep -E "https://${PROJECT}-" | head -1
}

# Give the Git integration a moment to register the new build so we don't
# promote the PREVIOUS deployment that is already Ready.
sleep 15

while :; do
  LINE="$(top_line)"
  if [ -z "$LINE" ]; then
    echo "no ${PROJECT} deployments visible yet…"
  else
    URL="$(printf '%s' "$LINE" | grep -oE "https://${PROJECT}-[a-z0-9]+-${SCOPE}\.vercel\.app" | head -1)"
    case "$LINE" in
      *Ready*)
        echo "y" | npx vercel promote "$URL" --scope "$SCOPE" || exit 1
        echo "promoted ${URL} -> https://${PROJECT}-${SCOPE}.vercel.app"
        exit 0
        ;;
      *Error*)
        echo "newest deployment errored (${URL}) — not promoting" >&2
        exit 1
        ;;
      *)
        echo "waiting (${URL:-unknown})…"
        ;;
    esac
  fi
  if [ "$SECONDS" -ge "$DEADLINE" ]; then
    echo "timed out waiting for a Ready deployment" >&2
    exit 1
  fi
  sleep 20
done
