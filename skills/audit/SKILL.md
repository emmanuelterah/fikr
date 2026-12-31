---
description: Audit a project through the Fikr pipeline. Scan it, rank verified problems, then fix the ones the user picks.
argument-hint: "[area or concern, or nothing for the whole project]"
disable-model-invocation: true
allowed-tools:
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" guide)
  - PowerShell(node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" guide)
---

# Fikr: audit and clean up

The focus: $ARGUMENTS

An empty focus means the whole project. The kind for `start` is `audit`.

What is special about this job:

- Get the map first with one `fikr:scout`: size, structure, entry points, the riskiest areas.
- Then launch `fikr:auditor` agents together, one per lens that suits this project: correctness and error handling; data and transactions; tests and checks; structure, mixed responsibilities, duplication and dead code; performance; dependencies and setup. Three or four lenses are usually enough. Security is not an auditor lens: launch `fikr:ciso` for it, alongside them. With a specific focus, use only the lenses it needs.
- Verify every high-severity finding yourself by opening the code. Drop what you cannot confirm. Merge duplicates. Write the rest to `findings.md` in the run folder, each with an id (F1, F2), a place, the consequence, the severity and the effort.
- The plan covers the findings you recommend fixing now: real harm first, then cheap wins. Name the finding ids in the task titles.
- In the plan message, show the ranked findings as a numbered table, mark the ones in the plan, and tell the user they can answer with other ids before approving.
- If nothing serious turns up, say so. Do not pad the list. The user may only want the findings; then they type `/fikr:stop`, and the file stays.
- Cleaning up must not change behaviour. Where tests do not cover code that will be restructured, the first task adds tests that pin down what it does today. For more than a small clean-up, recommend `/fikr:refactor`, where the script keeps the old tests as they are.

!`node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" guide`

Session id for `start`: ${CLAUDE_SESSION_ID}
