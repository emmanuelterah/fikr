---
description: Tell Fikr that a change made to the project during planning is yours.
argument-hint: "[anything it should know]"
disable-model-invocation: true
allowed-tools:
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" keep *)
  - PowerShell(node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" keep *)
---

The user typed /fikr:keep. The result:

!`node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" keep now`

If it says REFUSED, explain in plain words what the user has to do first, and end your turn.

Otherwise read the files that are part of the project now. If the plan no longer fits them, change it. Then run `baseline` and `submit`, show the user the plan again, and say what is different because of their change. If the plan was not written yet, continue with stage 1.

What the user added, if anything: $ARGUMENTS
