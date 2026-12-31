---
description: Approve the current Fikr plan and start building, all at once or step by step.
argument-hint: "[nothing, or: step by step]"
disable-model-invocation: true
allowed-tools:
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" approve *)
  - PowerShell(node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" approve *)
---

The user typed /fikr:approve. The result:

!`node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" approve --session ${CLAUDE_SESSION_ID}`

If it says REFUSED, explain why in plain words and do what is needed to submit the plan again.

Otherwise the plan is approved. Read plan.md in the run folder if it is not in your context, then carry out stages 2 and 3 of the pipeline rules without asking again, until the run is finished or stuck. If the result says that the user goes step by step, stop after each task as the rules say. If you do not have those rules in your context, get them with `node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" guide`.

What the user added, if anything: $ARGUMENTS
