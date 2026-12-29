---
description: Build a feature through the Fikr pipeline. Plan, approve once, then build, check, review and commit.
argument-hint: "[what you want built]"
disable-model-invocation: true
allowed-tools:
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" guide)
  - PowerShell(node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" guide)
---

# Fikr: build a feature

The request: $ARGUMENTS

If the request is empty, ask what to build and stop. The kind for `start` is `feature`.

What is special about this job:

- Investigate with `fikr:scout` agents, normally two: one for the code the feature touches and its closest existing equivalent, one for how similar things are tested. Read the few files that matter most yourself before you design.
- Reuse what the project has. A new pattern, layer or dependency needs a reason in the plan.
- Cover the unhappy paths in the plan: empty input, failure, missing permission, existing data.
- When the feature has a user interface, one task ends with it being run and looked at, if the tools here allow that. If they do not, tell the user what to look at.

!`node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" guide`

Session id for `start`: ${CLAUDE_SESSION_ID}
