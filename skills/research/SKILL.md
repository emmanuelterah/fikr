---
description: Research a question in depth with Fikr. Searches every kind of source, checks each quote on its page, and has a second agent doubt the answer.
argument-hint: "[what you want to know, and quick or deep if you want]"
disable-model-invocation: true
allowed-tools:
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" guide research)
  - PowerShell(node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" guide research)
---

# Fikr: research a question

The question: $ARGUMENTS

If the question is empty, ask for it and stop.

What is special about this job:

- It changes nothing in the project and needs no run, no approval and no git. Do not use `start`.
- The depth is `normal`. When the user writes "quick" or "deep", or how much rests on the answer makes it plain, choose that one, and say which.
- When the question can mean things that lead to different answers, ask once, before you search. Otherwise say in one line how you read it, and begin.
- If the question is about this project, or about something to build in it, look at the project first with one `fikr:scout`, so that the researchers know what the answer must fit.
- When the answer leads to work, end with the command for it, such as `/fikr:feature <what to build>`. The plan can then rest on this research by its name.

!`node "${CLAUDE_PLUGIN_ROOT}/scripts/fikr.mjs" guide research`
