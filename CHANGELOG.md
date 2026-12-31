# Changelog

## 0.8.0

### Closed
- An agent could approve its own plan, or record a review, by keeping the path of the script in a variable. The script now needs a note that only the hook writes, when it sees the user type the command or the right agent run it. A session started with `claude -p`, a timer, or a mention of the command does not count.
- Tests written during a run could push to a git server, read passwords from the environment, and change branches and tags of the project. Checks now run in a git repository of their own without a server, and see only the variables that tools need and those you approved with `pass-env`. The logins of common command line tools are out of reach.
- Tools of MCP servers passed by the hook. They now meet the same gates as the shell and the edit tools.
- A check that changed a file in `node_modules` changed the real one. The copy now has files of its own.
- A check that took too long left its processes running, and several slow checks together went past the limit of the shell. Everything a check started is now stopped, the limit is for all checks together, and `--long` is for slow projects.
- A review that said only "Nothing found." passed. A pass now says for each task what proves it, and what was not verified or tested.
- The lead could tell the reviewer what to find. The hook now refuses anything but the run folder.
- A reviewer or CISO could end without recording a verdict, and the run would wait for it. In Claude Code it is now sent back once.

### New
- `/fikr:approve step by step`: the run waits after each task until you have looked.
- "Read these first" in the report: the files where your eye is worth most, with the reason.
- `pull-request.md` for people who were not there, and `Fikr-Run`, `Fikr-Task` and `Fikr-Checks` lines in each commit.
- Time and tokens of each run, in the report and in `/fikr:status`.
- `evals/`: 25 changes, 8 of them hard, each with a planted defect and done right, to measure what the reviewer and the CISO find, next to plain Claude Code.
- Tests inside the real Claude Code with a stand-in for the model, a workflow for GitHub on Windows, macOS and Linux, and a linter.

### Changed
- The copy of the installed packages takes as much space as the packages, from the first check of a run to its end.
- Runs that were open before the update: type `/fikr:resume` once.
