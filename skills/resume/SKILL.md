---
description: Continue an unfinished Fikr run, in a new session, after it got stuck, or after you looked at a task.
argument-hint: "[what to change first, or: finish the rest]"
disable-model-invocation: true
allowed-tools:
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" resume *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" guide)
  - PowerShell(node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" resume *)
  - PowerShell(node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" guide)
---

# Fikr: continue a run

Where it stands:

!`node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" resume --session ${CLAUDE_SESSION_ID}`

What the user added: $ARGUMENTS

Read plan.md and notes.md in the run folder, and review.md and security.md if they are there. Look at the branch's commits and the uncommitted diff. Then continue from the step named under "Next". Trust the state above over your memory. If what the user added asks for a change, make that first.

!`node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" guide`
