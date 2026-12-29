---
description: Show where the current Fikr run stands.
disable-model-invocation: true
allowed-tools:
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" status *)
  - PowerShell(node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" status *)
---

!`node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" status now`

Tell the user where the run stands and what happens next, in a few lines. Do not continue the work.
