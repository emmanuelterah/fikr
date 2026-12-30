---
description: Start a new project through the Fikr pipeline. Turn an idea into a spec, a plan and a tested first version.
argument-hint: "[your idea]"
disable-model-invocation: true
allowed-tools:
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" guide)
  - PowerShell(node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" guide)
---

# Fikr: start a new project

The idea: $ARGUMENTS

If the idea is empty, ask for it and stop. The kind for `start` is `new`. It creates a git repository if there is none. If the folder already contains a working project, tell the user `/fikr:feature` fits better and stop.

What is special about this job:

- Interview the user before you plan. Ask at most five questions, together, about what the code cannot tell you: who uses it, the one thing it must do well, what it must run on, stack preferences, and what a useful first version leaves out. Offer concrete choices, with your recommendation first.
- Write `spec.md` in the run folder: users, the core flow step by step, what is in and out, data, constraints, and how you will know it works.
- Research before you choose, as `guide research` says: how comparable products solve the core flow and what their users complain about, and the stack with its current stable versions. A plan for a new project is not accepted without it.
- Choose the most ordinary stack that fits the user, the job and what the research found.
- There are no checks to detect yet. Name them now with `set-check`, as they will exist after T1, for example `set-check test "npm test"` and `set-check lint "npm run lint"`. A linter with the language's recommended rules is part of T1, and so is a folder structure that keeps rules, storage, services and input or output apart. Skip `baseline`.
- T1 is a walking skeleton: the thinnest version that runs from end to end, with .gitignore, a README with the run steps, and every check working with one real test. Later tasks each add one visible piece of the core flow.
- Build the core flow only. Put the rest in a "Later" list in the README.
- Use an `.env.example` for settings. Never write a real secret.
- The last task proves the core flow end to end from a clean install.

!`node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" guide`

Session id for `start`: ${CLAUDE_SESSION_ID}
