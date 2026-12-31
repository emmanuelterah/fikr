---
description: Refactor through the Fikr pipeline. Make code easier to read, change or scale while it keeps doing exactly the same, proven by tests that do not change.
argument-hint: "[what is hard to work with, and where]"
disable-model-invocation: true
allowed-tools:
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" guide)
  - PowerShell(node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" guide)
---

# Fikr: refactor

What to improve: $ARGUMENTS

If that is empty, ask what is hard to work with and stop. The kind for `start` is `refactor`.

What is special about this job:

- **Nobody outside notices.** Routes, exports of a package, command options, database columns, events, file formats and error messages stay as they are. If the request needs one of them to change, say that this part is a feature or a fix, and leave it out.
- **Say what gets better, and how one can see it**: the rule that is in one place instead of four, the function that can be tested alone, the 51 queries that become 1. If you cannot name it, tell the user that the code is better left alone.
- Launch two `fikr:scout` agents: one for the code, everyone who uses it and what they rely on, one for which tests run this code today and which behaviour no test shows. Odd behaviour counts too, since somebody may rely on it.
- **The old tests are the proof, so they do not change.** The script refuses it, except for imports and new lines. The plan has a line "Proven by:" in the Approach, with the test files that show what the code does today. Where they are not enough, T1 only writes tests, for the code as it is now, and is committed before any code moves.
- Prefer tests that go through the entrance that users of the code take. A test of inner details breaks with every refactor. Only such a test may change, when the plan names it under "Changed tests:" with the reason, and the user approves that.
- Then small steps, one kind of change for each task: rename, move, split, merge, remove what nobody uses. Each leaves the project working. Stop when the goal is met, not when the code is perfect.
- Fewer files, layers and ideas than before, or a good reason in the plan. A refactor that adds an abstraction for a day that may come makes it worse.
- **A bug you find stays**, and so does what it does. Write it in `notes.md` and tell the user at the end, since it needs `/fikr:fix`. Queries in loops, writes that two requests can spoil and errors without a trace in the code you move are the exception that the standards ask for: repair them in a task of their own, with its own test.

!`node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" guide`

Session id for `start`: ${CLAUDE_SESSION_ID}
