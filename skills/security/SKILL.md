---
description: Have the CISO attack this project through the Fikr pipeline. Threat model, local penetration test, ranked findings, then fixes that are retested.
argument-hint: "[area to attack, or nothing for the whole project]"
disable-model-invocation: true
allowed-tools:
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" guide)
  - PowerShell(node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" guide)
---

# Fikr: security test

The focus: $ARGUMENTS

An empty focus means the whole project. The kind for `start` is `security`.

What is special about this job:

- Testing covers this project's code and local copies of it only. If the user asks for an attack on a deployed address or someone else's system, explain that Fikr does not do that, and offer to test the code locally.
- Launch one `fikr:scout` to map entry points, trust boundaries, and how to run the project locally with throwaway data.
- Then launch `fikr:ciso` with that map, the focus and the run folder. For a large project, launch up to three with separate areas, and tell each to write its own `security-<area>.md`. Merge them into `security.md` afterwards, with unique ids.
- Verify each critical and high finding yourself by reading the code. If a real secret is exposed, tell the user at once to replace it; removing it from the code is not enough.
- The plan's risk line is always `Risk: high`.
- The plan fixes critical, high and medium findings, worst first, one root cause per task, with the finding ids in the titles. Each "Done when" includes a regression test that repeats the attack and fails before the fix.
- In the plan message, show the findings as a table: id, severity, what an attacker gains, in the plan or not. Say which attacks held off and what could not be tested. The user can choose other ids, accept a risk, or type `/fikr:stop` to keep only the findings.
- Do not put working attack details in commit messages.

!`node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" guide`

Session id for `start`: ${CLAUDE_SESSION_ID}
