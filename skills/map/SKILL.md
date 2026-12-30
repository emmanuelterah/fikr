---
description: Show how this codebase is laid out, or ask where something is, who uses it, and what a change to it reaches.
argument-hint: "[nothing, or what you are looking for]"
disable-model-invocation: true
allowed-tools:
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" map *)
  - PowerShell(node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" map *)
---

# Fikr: the map of this codebase

What the user wants to know: $ARGUMENTS

This changes nothing and needs no run.

!`node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" map`

If the user asked nothing, explain this in under 20 lines and in plain words: what the project seems to be, where its main parts are, what to be careful with, and where to start reading. Open a file or two first where the names do not tell you. Say what you concluded yourself.

If they asked something, answer that. Find the way with the same command, one plain call at a time, and then read the code itself, since the map only points:

- `node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" map find "<words>"`: the likeliest files, and similar work in the past
- `node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" map file <path>`: what is in a file by line, who uses it, its tests, what usually changes with it
- `node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" map uses <name>`: where a function, type or variable is declared and used
- `node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" map impact <path> [<path> ...]`: what a change to these files reaches

Give paths with line numbers. When the map and the code disagree, the code is right.
