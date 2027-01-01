# Changelog

## 0.10.1

Found by taking a feature and a refactor through the whole pipeline, on a small shop with a real PostgreSQL database.

### Changed
- A query that a loop reaches through other functions (N+1) stops the commit too, and the message names the function that holds it. Before, only the review could find it.
- A failed check shows the first places that fail, and not only the last lines. With some test runners those were all tests that passed.
- The standards say how a test for two requests at once passes by luck, and how to prevent it: repeat it, use many records, and see it fail every time without the protection.
- The reviewer and the CISO know that the other one may be using the same test database.

## 0.10.0

### New
- `/fikr:refactor` makes code easier to read, change or scale while it keeps doing the same. The script does not let tests from before change, except for their imports and new lines. New tests are committed before the code changes, so that they ran on the old code. The review must name the test that shows the behaviour, and what failed when it was changed in a copy.

## 0.9.0

### New
- A query inside a loop (N+1) stops the commit. When a change reads from a database, the review must name the test that counts the queries with few records and with many.
- Every plan has a line "At once:" that says what two requests at the same moment could break, and what stops it. When something is shared, the review must name the test that does it twice at once.
- "Written for people" in the standards: the simplest design that meets the plan. The reviewer refuses code when he can show a simpler version that does the same, and a script points out very long functions and deep nesting.
- One kind of comment is allowed inside code: a single line that says why something odd is there, as in `// Why: <the reason>`.

### Changed
- A plan that was not submitted yet needs the line "At once:". Runs that were open before the update: type `/fikr:resume` once.

## 0.8.1

An audit got past several gates of 0.8.0. Each is closed for its whole family, with tests in `tests/families.test.mjs`.

### Closed
- The lead could steer a reviewer or the CISO with a message after the start, with a session of its own (`claude --agent fikr:reviewer`), or by choosing a weaker model. A verdict now counts only from an agent that the lead started once, with the run folder alone, and that nobody spoke to afterwards. This needs what Claude Code tells its hooks, so it holds there only.
- Files that git calls binary were never read: UTF-16, as Windows PowerShell 5 writes it, files with a zero byte, and those marked in `.gitattributes`. Secrets in them were committed, and risky code in them did not call the CISO. They are now read like any other. What cannot be read at all counts as risky, and the reviewer is told which files a diff does not show.
- A command that took the hook longer than ten seconds to judge was let through. The hook now says no after five.
- With `FIKR_KEY_DIR` set to a folder without a key, a script could approve and finish a run. A sealed run without its key is now refused.
- New tools of Claude Code were not seen by the hook until somebody added their name. It now sees every tool except those known to only look.
- `git "push"`, `git \` with `push` on the next line, a command in a variable, and an alias given with `-c` are read as what they are.

### Changed
- The limit of the checks counts from the start of the command, copying of packages included. A check that was stopped or killed keeps the packages it had copied.
- An approval that is killed halfway no longer makes a second branch, and keeps the branch that the run started from.
- Rust's `// SAFETY:` comments are allowed.
- The tests of Fikr pass in a terminal with Node 24 and later, and on a slow computer.
- The workflow for GitHub downloads exact versions and compares their checksums.
- Runs that were open before the update: type `/fikr:resume` once.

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
