---
description: Fix a bug through the Fikr pipeline. Reproduce it, prove the cause, approve the fix, then build, check and review.
argument-hint: "[what goes wrong, or an error message]"
disable-model-invocation: true
allowed-tools:
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" guide)
  - PowerShell(node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" guide)
---

# Fikr: fix a bug

The report: $ARGUMENTS

If the report is empty, ask what goes wrong and stop. The kind for `start` is `fix`.

What is special about this job:

- Launch `fikr:investigator` with the report and the run folder. It reproduces the bug and proves the cause before anyone proposes a fix.
- If it cannot reproduce the bug, do not guess at a fix. Tell the user what was tried and which detail would help most.
- The plan states the cause, the evidence, and why the bug got through. The fix goes where the cause is, not where the symptom shows.
- T1 contains a regression test that fails before the fix and passes after it. The builder must see it fail first. If the project has no tests, say in the plan how the fix will be proven instead.
- Search for the same mistake elsewhere. List what you find; fix it only if it is the same cause.
- Keep the change minimal. Refactoring is a separate run, `/fikr:refactor`.

!`node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" guide`

Session id for `start`: ${CLAUDE_SESSION_ID}
