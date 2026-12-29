---
description: Drop the current Fikr run. Its branch, commits and notes stay.
disable-model-invocation: true
allowed-tools:
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" stop *)
  - PowerShell(node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" stop *)
---

The user typed /fikr:stop. The result:

!`node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" stop now`

Tell the user in one or two sentences what was kept and where. Change nothing else.
