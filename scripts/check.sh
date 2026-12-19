#!/bin/bash
# scripts/check.sh: the checks a change has to pass. Run by the Stop hook in cloud sessions
# (.claude/hooks/on-stop.sh) and by CI on every pull request. Works from a fresh clone on Ubuntu.
cd "$(dirname "$0")/.." || exit 1
[ -d node_modules ] || npm ci --no-audit --no-fund --silent || { echo "npm ci failed"; exit 1; }

failed=()
run() { echo "== $*"; "$@" || failed+=("$*"); }

run npm run lint
run npm test
run npm run test:py

if [ ${#failed[@]} -gt 0 ]; then
  echo; echo "Failed:"; printf '  - %s\n' "${failed[@]}"; exit 1
fi
echo; echo "All checks passed."
