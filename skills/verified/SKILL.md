---
description: Build important logic against a Lean 4 specification through the Fikr pipeline. You approve the rules in plain language, and the code is compared with them on thousands of inputs.
argument-hint: "[the rules or logic that must be right]"
disable-model-invocation: true
allowed-tools:
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" guide)
  - PowerShell(node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" guide)
---

# Fikr: verified logic

The request: $ARGUMENTS

If the request is empty, ask which logic must be right and stop. The kind for `start` is `verified`.

What is special about this job:

- It suits decisions that can be written as "this input gives this answer": prices, balances, limits, permissions, order states. If the request is mostly screens, storage or calls to other services, say so, and offer `/fikr:feature` for that part.
- Launch one `fikr:scout` for how the logic works today, who calls it, and where rules are written down.
- Then follow "Verified rules" in the pipeline rules.
- Rate the risk high unless a mistake here could hurt nobody.
- In the plan message, the examples come first. They are what the user is really approving. You may go over the usual 25 lines for them.

!`node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" guide`

Session id for `start`: ${CLAUDE_SESSION_ID}
