#!/bin/bash
# .claude/hooks/on-stop.sh: runs when Claude wants to end its turn (see .claude/settings.json).
# If scripts/check.sh fails, Claude is sent back with the output. Exit 2 = "not done yet";
# any other non-zero exit would count as a broken hook, and Claude would just stop.

# Only in cloud sessions: on a computer, hooks run outside the sandbox.
[ "$CLAUDE_CODE_REMOTE" = "true" ] || exit 0
cd "$CLAUDE_PROJECT_DIR" || exit 2
tries="/tmp/check-$(basename "$CLAUDE_PROJECT_DIR").tries"
log="/tmp/check-$(basename "$CLAUDE_PROJECT_DIR").log"

# The checks pass, so Claude can stop
if bash scripts/check.sh > "$log" 2>&1 < /dev/null; then
  rm -f "$tries"; exit 0
fi

# Still failing after three tries, so let Claude stop (and say so)
echo try >> "$tries"
if [ "$(wc -l < "$tries")" -gt 3 ]; then
  rm -f "$tries"
  echo '{"systemMessage": "scripts/check.sh is still failing after three tries"}'
  exit 0
fi

# Show Claude what failed, and send it back
echo "scripts/check.sh failed:" >&2
tail -n 80 "$log" | tail -c 8000 >&2
echo "If a check is wrong or you can't reach something, don't work around it. Say what's blocking you." >&2
echo "Checks failed"
exit 2
